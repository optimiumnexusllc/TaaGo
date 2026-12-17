import { ConfigService } from '@nestjs/config';
import { isReviewPhone } from '../../common/review-accounts';
import { BadRequestException, ForbiddenException, Injectable, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, In, Repository } from 'typeorm';
import { AuthUser } from '../../common/auth';
import { Driver, DriverStatus, PaymentMethod, Ride, RideStatus, User, VehicleClass, LeaseContract,
} from '../../database/entities';
import { DriverLocationsService } from '../geo/driver-locations.service';
import { PaymentsService } from '../payments/payments.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { RidesService } from '../rides/rides.service';
import { TenantsService } from '../tenants/tenants.service';
import { WalletService } from '../wallet/wallet.service';
import { GrowthService } from '../growth/growth.service';
import { InjectRedis } from '../geo/redis.provider';
import Redis from 'ioredis';
import { DocumentDto, DriverOnboardingDto } from './drivers.dto';
import { licenseCategoryProblem, onboardingChecklist } from './onboarding';
import { PRIORITY_SECONDS_PER_POINT, priorityDetail, priorityPoints } from '../dispatch/ranking';
import { SelfieService } from '../trust/selfie.service';

@Injectable()
export class DriversService implements OnModuleInit {
  constructor(
    @InjectRepository(Driver) private readonly drivers: Repository<Driver>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Ride) private readonly rides: Repository<Ride>,
    @InjectRepository(VehicleClass) private readonly classes: Repository<VehicleClass>,
    private readonly locations: DriverLocationsService,
    private readonly rt: RealtimeGateway,
    private readonly ridesService: RidesService,
    private readonly tenants: TenantsService,
    private readonly wallet: WalletService,
    private readonly payments: PaymentsService,
    private readonly growth: GrowthService,
    @InjectRedis() private readonly redis: Redis,
    private readonly cfg: ConfigService,
    private readonly selfies: SelfieService,
  ) {}

  onModuleInit() {
    // positions GPS reçues par Socket.IO
    this.rt.onDriverLocation = (u, p) => this.location(u, p.lat, p.lng, p.heading).then(() => undefined);
  }

  /** « Mon dossier » : ce qui est fait, ce qui manque, qui doit agir */
  async checklist(user: AuthUser) {
    const d = await this.drivers.findOneOrFail({ where: { id: this.id(user) }, relations: { user: true } });
    const classes = await this.classes.find({ where: { tenantId: d.tenantId, active: true }, select: ['code', 'name', 'licenseCategories'] });
    const features = TenantsService.features(await this.tenants.byId(d.tenantId));
    return onboardingChecklist(d, classes, { licenseCheck: features.licenseCheck, firstName: d.user?.firstName });
  }

  /** Points de priorité du chauffeur, détaillés comme dans l'app (même calcul que la recherche de chauffeurs) */
  async priority(user: AuthUser) {
    const d = await this.drivers.findOneOrFail({ where: { id: this.id(user) }, relations: { user: true } });
    const stats = { ...d, rating: d.user?.rating ?? 5, ratingCount: d.user?.ratingCount ?? 0 };
    return {
      points: priorityPoints(stats),
      secondsPerPoint: PRIORITY_SECONDS_PER_POINT,
      items: priorityDetail(stats),
      rule: 'La course va au chauffeur qui arrivera le plus vite chez le client. Chaque point de priorité vous donne 15 secondes d’avance sur un chauffeur proche.',
    };
  }

  me(user: AuthUser) {
    return this.drivers.findOneOrFail({ where: { id: this.id(user) }, relations: { user: true, fleet: true } });
  }

  async onboarding(user: AuthUser, dto: DriverOnboardingDto) {
    const driver = await this.drivers.findOneByOrFail({ id: this.id(user) });
    const { firstName, lastName, ...rest } = dto;
    if (firstName !== undefined || lastName !== undefined) {
      await this.users.update({ id: user.sub }, { ...(firstName !== undefined && { firstName }), ...(lastName !== undefined && { lastName }) });
    }
    // un permis modifié par le chauffeur doit être revérifié auprès de l'autorité
    const licenseChanged = (['licenseNumber', 'licenseExpiry', 'licenseCategory'] as const).some((k) => rest[k] !== undefined && rest[k] !== driver[k]);
    // cylindrée vérifiée sur la carte grise à la validation : ensuite, seule l'équipe la change
    // (une fausse déclaration ouvrirait les courses hors agglomération, interdites aux 125 cm³ et plus)
    if (rest.vehicleEngineCc !== undefined && rest.vehicleEngineCc !== driver.vehicleEngineCc && driver.status === DriverStatus.APPROVED) {
      throw new BadRequestException({ message: 'Cylindrée vérifiée sur la carte grise : demandez la modification au support', code: 'ENGINE_LOCKED' });
    }
    // chauffeur déjà validé : une nouvelle catégorie (porteur, semi-remorque…) doit être couverte par son permis
    if (driver.status === DriverStatus.APPROVED && rest.vehicleClassCodes) {
      const added = rest.vehicleClassCodes.filter((c) => !driver.vehicleClassCodes.includes(c));
      const classes = added.length ? await this.classes.find({ where: { tenantId: driver.tenantId, code: In(added) } }) : [];
      const problem = licenseCategoryProblem(rest.licenseCategory ?? driver.licenseCategory, classes);
      if (problem) throw new BadRequestException({ message: problem, code: 'LICENSE_CATEGORY' });
    }
    Object.assign(driver, rest);
    if (licenseChanged && driver.licenseVerification === 'verified') driver.licenseVerification = 'unverified';
    // une modification du véhicule repasse le dossier en vérification
    if (driver.status === DriverStatus.REJECTED) driver.status = DriverStatus.PENDING;
    await this.drivers.save(driver);
    return this.me(user);
  }

  async addDocuments(user: AuthUser, docs: DocumentDto[]) {
    const driver = await this.drivers.findOneByOrFail({ id: this.id(user) });
    for (const d of docs) {
      if (d.url.startsWith('file:')) throw new BadRequestException('Utilisez l’envoi de fichier');
      driver.documents = driver.documents.filter((x) => x.type !== d.type);
      driver.documents.push({ ...d, status: 'pending' });
    }
    if (driver.status === DriverStatus.REJECTED) driver.status = DriverStatus.PENDING;
    await this.drivers.save(driver);
    this.rt.toAdmins(driver.tenantId, 'driver:documents', { driverId: driver.id });
    return driver.documents;
  }

  async goOnline(user: AuthUser, lat: number, lng: number) {
    const driver = await this.drivers.findOneByOrFail({ id: this.id(user) });
    const tenant = await this.tenants.byId(driver.tenantId);
    if (driver.status !== DriverStatus.APPROVED) throw new ForbiddenException('Votre dossier n’est pas encore validé');
    if (!driver.vehicleClassCodes.length) throw new BadRequestException('Aucune catégorie de service associée');
    const today = new Date().toISOString().slice(0, 10);
    if (driver.licenseExpiry && driver.licenseExpiry < today) {
      throw new ForbiddenException({ message: 'Votre permis est expiré : envoyez le nouveau permis', code: 'LICENSE_EXPIRED' });
    }
    if (driver.insuranceExpiry && driver.insuranceExpiry < today) {
      throw new ForbiddenException({ message: 'Votre assurance est expirée : envoyez la nouvelle attestation', code: 'INSURANCE_EXPIRED' });
    }
    // permis non reconnu par l'autorité, ou modifié depuis sa vérification : pas de course avant revérification
    if (TenantsService.features(tenant).licenseCheck && driver.licenseVerification !== 'verified') {
      throw new ForbiddenException({ message: 'Votre permis doit être (re)vérifié par notre équipe avant de reprendre', code: 'LICENSE_NOT_VERIFIED' });
    }
    const classProblem = licenseCategoryProblem(driver.licenseCategory, await this.classes.find({ where: { tenantId: driver.tenantId, code: In(driver.vehicleClassCodes) } }));
    if (classProblem) throw new ForbiddenException({ message: classProblem, code: 'LICENSE_CATEGORY' });
    // location-vente : au-delà du délai de grâce, le véhicule loué est immobilisé (plus de courses)
    const lease = await this.drivers.manager.findOne(LeaseContract, { where: { driverId: driver.id, status: 'defaulted' } });
    if (lease) {
      throw new ForbiddenException({ message: `Échéances de location-vente en retard (${lease.overdueDays} jours) : rechargez votre portefeuille`, code: 'LEASE_OVERDUE' });
    }
    // selfie de contrôle : la personne au volant est bien le titulaire du compte
    if (TenantsService.features(tenant).driverSelfie && this.selfies.needsDriverSelfie(driver, tenant.selfieValidityHours)) {
      throw new ForbiddenException({ message: 'Selfie de contrôle requis avant de passer en ligne', code: 'SELFIE_REQUIRED' });
    }
    if (driver.walletBalance < tenant.driverMinBalance) {
      throw new ForbiddenException({ message: 'Solde insuffisant : rechargez votre portefeuille pour régler vos commissions', code: 'LOW_BALANCE' });
    }
    await this.locations.goOnline(driver.tenantId, driver.id, driver.vehicleClassCodes, lat, lng);
    await this.drivers.update({ id: driver.id }, { online: true, lastLat: lat, lastLng: lng, lastSeenAt: new Date() });
    return { online: true };
  }

  async goOffline(user: AuthUser) {
    const driver = await this.drivers.findOneByOrFail({ id: this.id(user) });
    await this.locations.goOffline(driver.tenantId, driver.id);
    await this.drivers.update({ id: driver.id }, { online: false });
    return { online: false };
  }

  async location(user: AuthUser, lat: number, lng: number, heading?: number) {
    const driverId = this.id(user);
    await this.locations.update(user.tenantId!, driverId, lat, lng, heading);
    if (await this.redis.set(`seen:${driverId}`, '1', 'EX', 60, 'NX')) {
      await this.drivers.update({ id: driverId }, { lastLat: lat, lastLng: lng, lastSeenAt: new Date() });
    }
    await this.ridesService.onDriverPosition(driverId, lat, lng, heading);
    return { ok: true };
  }

  async walletSummary(user: AuthUser) {
    const driver = await this.drivers.findOneByOrFail({ id: this.id(user) });
    const tenant = await this.tenants.byId(driver.tenantId);
    return {
      balance: driver.walletBalance,
      currency: tenant.currency,
      minBalance: tenant.driverMinBalance,
      canGoOnline: driver.walletBalance >= tenant.driverMinBalance,
      transactions: await this.wallet.history(driver.id),
    };
  }

  topup(user: AuthUser, amount: number, method: PaymentMethod) {
    return this.payments.initiateDriverTopup(user.tenantId!, this.id(user), method, amount);
  }

  async payout(user: AuthUser, amount: number) {
    // compte d'examen des boutiques : jamais de sortie d'argent réel
    const me = await this.users.findOne({ where: { id: user.sub }, select: ['id', 'phone'] });
    if (isReviewPhone(this.cfg.get<string>('otp.reviewAccounts'), me?.phone)) throw new ForbiddenException("Compte d'examen : les retraits sont désactivés");
    return this.payments.driverPayout(user.tenantId!, this.id(user), amount);
  }

  /** Filtre destination : 2 activations par jour maximum */
  async setDestination(user: AuthUser, lat: number, lng: number) {
    const id = this.id(user);
    const key = `drvdestcount:${id}:${new Date().toISOString().slice(0, 10)}`;
    const n = await this.redis.incr(key);
    await this.redis.expire(key, 86400);
    if (n > 2) throw new BadRequestException('2 utilisations par jour maximum');
    await this.redis.set(`drvdest:${id}`, `${lat},${lng}`, 'EX', 4 * 3600);
    return { active: true, expiresInHours: 4, usesLeftToday: 2 - n };
  }

  async clearDestination(user: AuthUser) {
    await this.redis.del(`drvdest:${this.id(user)}`);
    return { active: false };
  }

  async plans(user: AuthUser) {
    const d = await this.drivers.findOneByOrFail({ id: this.id(user) });
    return { subscriptionUntil: d.subscriptionUntil, plans: await this.growth.listPlans(d.tenantId) };
  }

  buyPlan(user: AuthUser, planId: string) {
    return this.growth.buyPlan(this.id(user), planId);
  }

  incentives(user: AuthUser) {
    return this.growth.driverIncentives(this.id(user));
  }

  /** Gains du jour / de la semaine pour l'écran "Mes revenus" */
  async earnings(user: AuthUser, days = 7) {
    const driverId = this.id(user);
    const from = new Date(Date.now() - days * 86400_000);
    const rides = await this.rides.find({
      where: { driverId, status: RideStatus.COMPLETED, completedAt: Between(from, new Date()) },
      order: { completedAt: 'DESC' },
    });
    const tz = (await this.tenants.byId(user.tenantId!)).timezone;
    const dayOf = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    const byDay = new Map<string, { rides: number; fares: number; earnings: number }>();
    for (const r of rides) {
      const day = dayOf.format(r.completedAt!); // jour LOCAL du pays (et non UTC)
      const e = byDay.get(day) ?? { rides: 0, fares: 0, earnings: 0 };
      e.rides++;
      e.fares += r.finalFare ?? 0;
      e.earnings += r.driverEarning ?? 0;
      byDay.set(day, e);
    }
    const today = byDay.get(dayOf.format(new Date())) ?? { rides: 0, fares: 0, earnings: 0 };
    return {
      // jour en cours dans le fuseau de la marque (bandeau de l'app chauffeur)
      today,
      totalRides: rides.length,
      totalFares: rides.reduce((s, r) => s + (r.finalFare ?? 0), 0),
      totalEarnings: rides.reduce((s, r) => s + (r.driverEarning ?? 0), 0),
      days: [...byDay.entries()].map(([date, v]) => ({ date, ...v })),
    };
  }

  private id(user: AuthUser) {
    if (!user.driverId) throw new ForbiddenException('Réservé aux chauffeurs');
    return user.driverId;
  }
}

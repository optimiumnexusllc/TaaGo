import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import * as bcrypt from 'bcryptjs';
import { FindOptionsWhere, ILike, In, MoreThanOrEqual, Raw, Repository } from 'typeorm';
import { assertTenantAccess, AuthUser, CurrentUser, Roles, scopeTenant, Permissions } from '../../common/auth';
import {
  DriverDocument, ACTIVE_RIDE_STATUSES,
  AuditLog,
  City,
  Driver,
  DriverStatus,
  Fleet,
  IncentivePayout,
  IncentiveProgram,
  Payment,
  PaymentStatus,
  PromoCode,
  Ride,
  RideStatus,
  SosAlert,
  SubscriptionPlan,
  SurgeRule,
  Tenant,
  User,
  UserRole,
  VehicleClass,
  WalletTxType,
} from '../../database/entities';
import { FilesService } from '../files/files.service';
import { licenseCategoryProblem, onboardingChecklist } from '../drivers/onboarding';
import { NotificationsService } from '../notifications/notifications.service';
import { AccessService } from '../access/access.service';
import { PartnerToolsService } from '../partners/partner-tools.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { DriverLocationsService } from '../geo/driver-locations.service';
import { RidesService } from '../rides/rides.service';
import { TenantsService } from '../tenants/tenants.service';
import { WalletService } from '../wallet/wallet.service';
import { SessionsService } from '../../common/sessions.service';

const page = (limit?: string, offset?: string) => ({ take: Math.min(Math.max(Number(limit) || 50, 1), 200), skip: Math.max(Number(offset) || 0, 0) });

/**
 * Corps d'une création : jamais d'identifiant ni de dates fournis par le client. Sans cela, un `id`
 * existant transformerait la création en mise à jour d'une ligne… d'une autre marque.
 */
const fresh = <T extends object>(body: T | undefined): Omit<T, 'id' | 'createdAt' | 'updatedAt'> => {
  const { id, createdAt, updatedAt, ...rest } = (body ?? {}) as any;
  return rest;
};

/** Champs d'une marque modifiables par son administrateur (le reste : super-administrateur ou écran dédié) */
const TENANT_ADMIN_FIELDS = [
  'name', 'branding', 'defaultLocale', 'locales', 'timezone', 'features', 'negotiationMinPct', 'driverMinBalance',
  'referralRewardPassenger', 'referralRewardDriver', 'referralDriverRides', 'supportPhone', 'supportWhatsapp', 'supportEmail',
  'legalName', 'operatorLicenseRef', 'selfieValidityHours', 'ussdCode', 'fuelSurchargePct',
];
const TENANT_SUPERADMIN_FIELDS = [
  ...TENANT_ADMIN_FIELDS, 'countryCode', 'currency', 'currencyDecimals', 'phonePrefix', 'commissionBps', 'codFeeBps', 'codFeeMin',
  'advanceFeeBps', 'advanceMaxBps', 'freightCommissionBps', 'seatCommissionBps', 'active',
];

/** Longueur maximale d'un lien de la marque */
const BRAND_LINK_MAX = 500;
/**
 * Liens de la marque ouverts par les apps ou envoyés par SMS (site, CGU, confidentialité, logo, apps chauffeur et client) :
 * https seulement, sans identifiant caché (https://play.google.com@autre-site…), longueur bornée.
 */
const brandingLinksCheck = (branding: unknown): void => {
  const links = (branding ?? {}) as Record<string, unknown>;
  for (const k of ['website', 'termsUrl', 'privacyUrl', 'logoUrl', 'driverAppUrl', 'passengerAppUrl']) {
    const v = links[k];
    if (v === undefined || v === null || v === '') continue;
    let ok = typeof v === 'string' && v.length <= BRAND_LINK_MAX;
    if (ok) {
      try {
        const u = new URL(v as string);
        // http toléré seulement en développement local (logo servi par l'API sur localhost)
        const local = u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname);
        ok = (u.protocol === 'https:' || local) && !u.username && !u.password;
      } catch {
        ok = false;
      }
    }
    if (!ok) throw new BadRequestException({ message: `Lien « ${k} » : une adresse https:// valide est requise`, code: 'HTTPS_REQUIRED' });
  }
};

/** Attente au départ : 0 à 30 minutes gratuites, prix de la minute positif */
const FREE_WAIT_MAX_MINUTES = 30;
/** Plafond du prix d'une minute d'attente (monnaie de la marque) */
const WAIT_PER_MINUTE_MAX = 1000;
const waitingTermsCheck = (b: Partial<VehicleClass>): void => {
  if (b.freeWaitMinutes !== undefined && !(Number.isInteger(b.freeWaitMinutes) && b.freeWaitMinutes >= 0 && b.freeWaitMinutes <= FREE_WAIT_MAX_MINUTES)) {
    throw new BadRequestException({ message: 'Attente gratuite : entre 0 et 30 minutes', code: 'WAIT_TERMS' });
  }
  if (b.waitPerMinute !== undefined && !(Number.isInteger(b.waitPerMinute) && b.waitPerMinute >= 0 && b.waitPerMinute <= WAIT_PER_MINUTE_MAX)) {
    throw new BadRequestException({ message: `Prix de la minute d’attente : un entier entre 0 et ${WAIT_PER_MINUTE_MAX}`, code: 'WAIT_TERMS' });
  }
};

/** Part maximale d'un parc sur le net d'une course (50 %), comme pour un parc créé depuis une candidature */
const FLEET_SHARE_MAX_BPS = 5000;

/** Champs d'un parc modifiables depuis la console (liste blanche) ; la part reste dans 0..50 % */
const fleetFields = (body: Partial<Fleet>): Partial<Fleet> => {
  if (body.shareBps !== undefined && !(Number.isInteger(body.shareBps) && body.shareBps >= 0 && body.shareBps <= FLEET_SHARE_MAX_BPS)) {
    throw new BadRequestException({ message: 'Part du parc : entre 0 et 50 %', code: 'FLEET_SHARE' });
  }
  const out: Partial<Fleet> = {};
  if (body.name !== undefined) out.name = body.name;
  if (body.phone !== undefined) out.phone = body.phone;
  if (body.active !== undefined) out.active = body.active;
  if (body.shareBps !== undefined) out.shareBps = body.shareBps;
  return out;
};

/**
 * API du back-office. Un ADMIN ne voit que sa marque (tenant) ; le SUPERADMIN
 * gère toutes les marques (module white label) et peut filtrer par ?tenantId=.
 */
@ApiTags('admin')
@ApiBearerAuth()
@Roles(UserRole.ADMIN, UserRole.SUPPORT)
@Controller('admin')
export class AdminController {
  constructor(
    @InjectRepository(Tenant) private readonly tenantsRepo: Repository<Tenant>,
    @InjectRepository(City) private readonly cities: Repository<City>,
    @InjectRepository(VehicleClass) private readonly classes: Repository<VehicleClass>,
    @InjectRepository(SurgeRule) private readonly surges: Repository<SurgeRule>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Driver) private readonly drivers: Repository<Driver>,
    @InjectRepository(Fleet) private readonly fleets: Repository<Fleet>,
    @InjectRepository(Ride) private readonly rides: Repository<Ride>,
    @InjectRepository(Payment) private readonly payments: Repository<Payment>,
    @InjectRepository(PromoCode) private readonly promos: Repository<PromoCode>,
    @InjectRepository(SosAlert) private readonly sos: Repository<SosAlert>,
    @InjectRepository(AuditLog) private readonly audit: Repository<AuditLog>,
    @InjectRepository(SubscriptionPlan) private readonly plans: Repository<SubscriptionPlan>,
    @InjectRepository(IncentiveProgram) private readonly programs: Repository<IncentiveProgram>,
    @InjectRepository(IncentivePayout) private readonly programPayouts: Repository<IncentivePayout>,
    private readonly tenants: TenantsService,
    private readonly locations: DriverLocationsService,
    private readonly ridesService: RidesService,
    private readonly wallet: WalletService,
    private readonly sessions: SessionsService,
    private readonly files: FilesService,
    private readonly notifications: NotificationsService,
    private readonly rt: RealtimeGateway,
    private readonly partnerTools: PartnerToolsService,
    private readonly access: AccessService,
  ) {}

  private log(u: AuthUser, action: string, entity: string, entityId: string, data: Record<string, unknown> = {}, tenantId?: string | null) {
    return this.audit.save(this.audit.create({ tenantId: tenantId ?? u.tenantId, actorId: u.sub, action, entity, entityId, data }));
  }

  private writeAccess(u: AuthUser) {
    if (u.role === UserRole.SUPPORT) throw new ForbiddenException('Accès en lecture seule');
  }

  // ------------------------------------------------------------ tableau de bord
  @Permissions('dashboard.read') @Get('dashboard')
  async dashboard(@CurrentUser() u: AuthUser, @Query('tenantId') tid?: string) {
    const tenantId = scopeTenant(u, tid);
    const t = tenantId ? { tenantId } : {};
    const since = new Date(Date.now() - 24 * 3600_000);
    const [ridesToday, completedToday, activeRides, pendingDrivers, openSos] = await Promise.all([
      this.rides.count({ where: { ...t, createdAt: MoreThanOrEqual(since) } }),
      this.rides
        .createQueryBuilder('r')
        .select('count(*)::int', 'n')
        .addSelect('coalesce(sum(r."finalFare"),0)::int', 'gmv')
        .addSelect('coalesce(sum(r.commission),0)::int', 'commission')
        .where('r.status = :s AND r."completedAt" >= :since', { s: RideStatus.COMPLETED, since })
        .andWhere(tenantId ? 'r."tenantId" = :tenantId' : '1=1', { tenantId })
        .getRawOne<{ n: number; gmv: number; commission: number }>(),
      this.rides.count({ where: { ...t, status: In(ACTIVE_RIDE_STATUSES) } }),
      this.drivers.count({ where: { ...t, status: DriverStatus.PENDING } }),
      this.sos.count({ where: { ...t, resolved: false } }),
    ]);
    const tenantIds = tenantId ? [tenantId] : (await this.tenantsRepo.find({ select: ['id'] })).map((x) => x.id);
    let online = 0;
    let busy = 0;
    for (const id of tenantIds) {
      const list = await this.locations.onlineDrivers(id);
      online += list.length;
      busy += list.filter((d) => d.busy).length;
    }
    // série des 14 derniers jours
    // jours calculés à l'heure locale du pays de la marque
    const tz = tenantId ? (await this.tenantsRepo.findOneBy({ id: tenantId }))?.timezone ?? 'UTC' : 'UTC';
    const qb = this.rides
      .createQueryBuilder('r')
      .select(`to_char(date_trunc('day', r."createdAt" AT TIME ZONE :tz), 'YYYY-MM-DD')`, 'day')
      .setParameter('tz', tz)
      .addSelect('count(*)::int', 'rides')
      .addSelect(`count(*) filter (where r.status = 'completed')::int`, 'completed')
      .addSelect(`coalesce(sum(r."finalFare") filter (where r.status = 'completed'),0)::int`, 'gmv')
      .addSelect(`coalesce(sum(r.commission),0)::int`, 'commission')
      .where(`r."createdAt" >= now() - interval '14 days'`)
      .groupBy('day')
      .orderBy('day');
    if (tenantId) qb.andWhere('r."tenantId" = :tenantId', { tenantId });
    return {
      ridesToday,
      completedToday: completedToday?.n ?? 0,
      gmvToday: completedToday?.gmv ?? 0,
      commissionToday: completedToday?.commission ?? 0,
      activeRides,
      driversOnline: online,
      driversBusy: busy,
      pendingDrivers,
      openSos,
      series: await qb.getRawMany(),
    };
  }

  @Permissions('dashboard.read') @Get('map')
  async map(@CurrentUser() u: AuthUser, @Query('tenantId') tid?: string) {
    const tenantId = scopeTenant(u, tid);
    if (!tenantId) throw new BadRequestException('Choisissez une marque');
    const online = await this.locations.onlineDrivers(tenantId);
    const active = await this.rides.find({ where: { tenantId, status: In(ACTIVE_RIDE_STATUSES) } });
    return { drivers: online, rides: active };
  }

  // ------------------------------------------------------------ marques (white label)
  @Permissions('brand.read') @Get('tenants')
  async listTenants(@CurrentUser() u: AuthUser) {
    if (u.role === UserRole.SUPERADMIN) return this.tenantsRepo.find({ order: { name: 'ASC' } });
    return this.tenantsRepo.find({ where: { id: u.tenantId! } });
  }

  @Roles(UserRole.SUPERADMIN)
  @Post('tenants')
  async createTenant(@CurrentUser() u: AuthUser, @Body() body: Partial<Tenant>) {
    if (!body.slug || !body.name || !body.countryCode || !body.currency || !body.branding) {
      throw new BadRequestException('slug, name, countryCode, currency et branding sont requis');
    }
    brandingLinksCheck(body.branding);
    const t = await this.tenantsRepo.save(this.tenantsRepo.create(body));
    await this.log(u, 'tenant.create', 'tenant', t.id, { slug: t.slug }, t.id);
    return t;
  }

  @Permissions('brand.manage') @Patch('tenants/:id')
  async updateTenant(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: Partial<Tenant>) {
    assertTenantAccess(u, id);
    this.writeAccess(u);
    // liste blanche : un admin de marque ne change pas les paramètres financiers de la plateforme ;
    // les moyens de paiement passent par « Moyens de paiement » (validations, journal)
    const allowed = u.role === UserRole.SUPERADMIN ? TENANT_SUPERADMIN_FIELDS : TENANT_ADMIN_FIELDS;
    const patch = Object.fromEntries(Object.entries(body ?? {}).filter(([k]) => allowed.includes(k)));
    if (!Object.keys(patch).length) throw new BadRequestException('Aucun champ modifiable');
    if ('fuelSurchargePct' in patch && !(Number.isInteger(patch.fuelSurchargePct) && (patch.fuelSurchargePct as number) >= 0 && (patch.fuelSurchargePct as number) <= 30)) {
      throw new BadRequestException('Supplément carburant : un pourcentage entier entre 0 et 30');
    }
    brandingLinksCheck(patch.branding);
    await this.tenantsRepo.update({ id }, patch);
    this.tenants.invalidate();
    await this.log(u, 'tenant.update', 'tenant', id, patch, id);
    return this.tenantsRepo.findOneByOrFail({ id });
  }

  // ------------------------------------------------------------ villes & tarifs
  @Permissions('pricing.read') @Get('cities')
  listCities(@CurrentUser() u: AuthUser, @Query('tenantId') tid?: string) {
    const tenantId = scopeTenant(u, tid);
    return this.cities.find({ where: tenantId ? { tenantId } : {}, order: { name: 'ASC' } });
  }

  @Permissions('pricing.manage') @Post('cities')
  async createCity(@CurrentUser() u: AuthUser, @Body() body: Partial<City>) {
    this.writeAccess(u);
    const tenantId = scopeTenant(u, body.tenantId) ?? body.tenantId;
    if (!tenantId) throw new BadRequestException('tenantId requis');
    return this.cities.save(this.cities.create({ ...fresh(body), tenantId }));
  }

  @Permissions('pricing.manage') @Patch('cities/:id')
  async updateCity(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: Partial<City>) {
    this.writeAccess(u);
    const c = await this.cities.findOneByOrFail({ id });
    assertTenantAccess(u, c.tenantId);
    const { id: _i, tenantId: _t, ...patch } = body as any;
    await this.cities.update({ id }, patch);
    this.tenants.invalidate();
    return this.cities.findOneByOrFail({ id });
  }

  @Permissions('pricing.read') @Get('vehicle-classes')
  listClasses(@CurrentUser() u: AuthUser, @Query('tenantId') tid?: string, @Query('cityId') cityId?: string) {
    const tenantId = scopeTenant(u, tid);
    const where: FindOptionsWhere<VehicleClass> = {};
    if (tenantId) where.tenantId = tenantId;
    if (cityId) where.cityId = cityId;
    return this.classes.find({ where, order: { sortOrder: 'ASC' } });
  }

  @Permissions('pricing.manage') @Post('vehicle-classes')
  async createClass(@CurrentUser() u: AuthUser, @Body() body: Partial<VehicleClass>) {
    this.writeAccess(u);
    if (!body.cityId) throw new BadRequestException('cityId requis');
    waitingTermsCheck(body);
    const city = await this.cities.findOneByOrFail({ id: body.cityId });
    assertTenantAccess(u, city.tenantId);
    const vc = await this.classes.save(this.classes.create({ ...fresh(body), tenantId: city.tenantId }));
    await this.log(u, 'pricing.create', 'vehicle_class', vc.id, body as any, city.tenantId);
    return vc;
  }

  @Permissions('pricing.manage') @Patch('vehicle-classes/:id')
  async updateClass(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: Partial<VehicleClass>) {
    this.writeAccess(u);
    const vc = await this.classes.findOneByOrFail({ id });
    assertTenantAccess(u, vc.tenantId);
    const { id: _i, tenantId: _t, cityId: _c, ...patch } = body as any;
    waitingTermsCheck(patch);
    await this.classes.update({ id }, patch);
    await this.log(u, 'pricing.update', 'vehicle_class', id, patch, vc.tenantId);
    this.tenants.invalidate();
    return this.classes.findOneByOrFail({ id });
  }

  @Permissions('pricing.read') @Get('surge-rules')
  listSurges(@CurrentUser() u: AuthUser, @Query('tenantId') tid?: string) {
    const tenantId = scopeTenant(u, tid);
    return this.surges.find({ where: tenantId ? { tenantId } : {} });
  }

  @Permissions('pricing.manage') @Post('surge-rules')
  async createSurge(@CurrentUser() u: AuthUser, @Body() body: Partial<SurgeRule>) {
    this.writeAccess(u);
    if (!body.cityId) throw new BadRequestException('cityId requis');
    const city = await this.cities.findOneByOrFail({ id: body.cityId });
    assertTenantAccess(u, city.tenantId);
    if (!body.multiplier || body.multiplier < 1 || body.multiplier > 3) throw new BadRequestException('Multiplicateur entre 1 et 3');
    return this.surges.save(this.surges.create({ ...fresh(body), tenantId: city.tenantId }));
  }

  @Permissions('pricing.manage') @Patch('surge-rules/:id')
  async updateSurge(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: Partial<SurgeRule>) {
    this.writeAccess(u);
    const s = await this.surges.findOneByOrFail({ id });
    assertTenantAccess(u, s.tenantId);
    const { id: _i, tenantId: _t, ...patch } = body as any;
    await this.surges.update({ id }, patch);
    return this.surges.findOneByOrFail({ id });
  }

  @Permissions('pricing.manage') @Delete('surge-rules/:id')
  async deleteSurge(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    this.writeAccess(u);
    const s = await this.surges.findOneByOrFail({ id });
    assertTenantAccess(u, s.tenantId);
    await this.surges.delete({ id });
    return { ok: true };
  }

  // ------------------------------------------------------------ chauffeurs
  @Permissions('drivers.read') @Get('drivers')
  async listDrivers(
    @CurrentUser() u: AuthUser,
    @Query('tenantId') tid?: string,
    @Query('status') status?: DriverStatus,
    @Query('q') q?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const tenantId = scopeTenant(u, tid);
    const qb = this.drivers.createQueryBuilder('d').leftJoinAndSelect('d.user', 'u').leftJoinAndSelect('d.fleet', 'f');
    if (tenantId) qb.andWhere('d."tenantId" = :tenantId', { tenantId });
    if (status) qb.andWhere('d.status = :status', { status });
    if (q) qb.andWhere('(u.phone ILIKE :q OR u."firstName" ILIKE :q OR u."lastName" ILIKE :q OR d."vehiclePlate" ILIKE :q)', { q: `%${q}%` });
    const { take, skip } = page(limit, offset);
    const [items, total] = await qb.orderBy('d.createdAt', 'DESC').take(take).skip(skip).getManyAndCount();
    // file de validation : chaque dossier en attente dit s'il est complet et ce qui manque
    const withProgress = await Promise.all(items.map(async (d) => {
      if (d.status !== DriverStatus.PENDING) return d;
      const c = await this.checklistOf(d);
      return { ...d, onboarding: { percent: c.percent, readyForReview: c.readyForReview, readyToApprove: c.readyToApprove, missing: c.steps.filter((s) => !s.done && s.owner === 'driver').map((s) => s.label) } };
    }));
    return { items: withProgress, total };
  }

  /** Le chauffeur apprend la décision tout de suite : notification, SMS et mise à jour de l'app */
  private async notifyDriverStatus(d: Driver, status: DriverStatus, reason?: string) {
    const tenant = await this.tenants.byId(d.tenantId);
    const user = await this.users.findOneBy({ id: d.userId });
    const app = tenant.branding.appName;
    const text: Partial<Record<DriverStatus, string>> = {
      [DriverStatus.APPROVED]: `${app} : votre dossier est validé. Passez « En ligne » dans l’app pour recevoir vos premières courses.`,
      [DriverStatus.REJECTED]: `${app} : votre dossier doit être complété. Motif : ${reason}. Corrigez-le dans l’app (Mon dossier), il sera réexaminé.`,
      [DriverStatus.SUSPENDED]: `${app} : votre compte est suspendu. Motif : ${reason}. Contactez le support.`,
    };
    const msg = text[status];
    if (!msg || !user) return;
    this.rt.toDriver(d.id, 'driver:status', { status, reason: reason ?? null });
    await this.notifications.push(user.pushToken, status === DriverStatus.APPROVED ? 'Dossier validé' : 'Votre dossier', msg, { type: 'driver_status', status });
    if (user.phone) await this.notifications.sendSms(user.phone, msg).catch(() => undefined);
  }

  private async checklistOf(d: Driver) {
    const classes = await this.classes.find({ where: { tenantId: d.tenantId, active: true }, select: ['code', 'name', 'licenseCategories'] });
    const features = TenantsService.features(await this.tenants.byId(d.tenantId));
    return onboardingChecklist(d, classes, { licenseCheck: features.licenseCheck, firstName: d.user?.firstName });
  }

  @Permissions('drivers.read') @Get('drivers/:id')
  async getDriver(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const d = await this.drivers.findOne({ where: { id }, relations: { user: true, fleet: true } });
    if (!d) throw new NotFoundException();
    assertTenantAccess(u, d.tenantId);
    const recentRides = await this.rides.find({ where: { driverId: id }, order: { createdAt: 'DESC' }, take: 20 });
    // documents privés : liens signés temporaires pour l'affichage dans le back-office
    d.documents = d.documents.map((doc) => (doc.url.startsWith('file:') ? { ...doc, url: this.files.signedUrl(doc.url.slice(5)) } : doc));
    return { ...d, recentRides, wallet: await this.wallet.history(id, 30), position: await this.locations.position(id), checklist: await this.checklistOf(d) };
  }

  @Permissions('drivers.write') @Patch('drivers/:id')
  async updateDriver(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: Partial<Driver>) {
    this.writeAccess(u);
    const d = await this.drivers.findOneByOrFail({ id });
    assertTenantAccess(u, d.tenantId);
    const allowed: (keyof Driver)[] = [
      'cityId', 'fleetId', 'vehicleClassCodes', 'licenseNumber', 'vehicleMake', 'vehicleModel',
      'vehicleColor', 'vehiclePlate', 'vehicleYear', 'vehicleEngineCc', 'documents', 'payoutPhone', 'payoutMethod',
    ];
    const patch: any = Object.fromEntries(Object.entries(body).filter(([k]) => allowed.includes(k as keyof Driver)));
    if (Array.isArray(patch.vehicleClassCodes)) {
      const problem = licenseCategoryProblem(d.licenseCategory, await this.classes.find({ where: { tenantId: d.tenantId, code: In(patch.vehicleClassCodes as string[]) } }));
      if (problem) throw new BadRequestException({ message: problem, code: 'LICENSE_CATEGORY' });
    }
    // parc et ville : uniquement ceux de la marque du chauffeur (sinon la part de parc partirait vers une autre marque)
    if (patch.fleetId && !(await this.fleets.exists({ where: { id: patch.fleetId, tenantId: d.tenantId } }))) {
      throw new BadRequestException({ message: 'Parc inconnu pour cette marque', code: 'FOREIGN_REF' });
    }
    if (patch.cityId && !(await this.cities.exists({ where: { id: patch.cityId, tenantId: d.tenantId } }))) {
      throw new BadRequestException({ message: 'Ville inconnue pour cette marque', code: 'FOREIGN_REF' });
    }
    // permis changé par l'équipe : il doit être vérifié de nouveau, comme quand le chauffeur le change
    if (patch.licenseNumber !== undefined && patch.licenseNumber !== d.licenseNumber) patch.licenseVerification = 'unverified';
    if (patch.vehicleEngineCc != null && !(Number.isInteger(patch.vehicleEngineCc) && patch.vehicleEngineCc >= 49 && patch.vehicleEngineCc <= 1500)) {
      throw new BadRequestException('Cylindrée : un nombre entier de cm³ entre 49 et 1500');
    }
    if (patch.documents) {
      // seul le statut des documents est modifiable ici ; l'URL stockée est conservée
      patch.documents = d.documents.map((doc) => {
        const upd = (patch.documents as any[]).find((x) => x.type === doc.type);
        return upd && ['pending', 'approved', 'rejected'].includes(upd.status) ? { ...doc, status: upd.status, note: upd.note } : doc;
      });
    }
    await this.drivers.update({ id }, patch);
    await this.log(u, 'driver.update', 'driver', id, patch, d.tenantId);
    // pièce refusée : le chauffeur sait laquelle et pourquoi, et peut la renvoyer depuis « Mon dossier »
    const newlyRejected = ((patch.documents ?? []) as DriverDocument[]).filter((x) => x.status === 'rejected' && d.documents.find((o) => o.type === x.type)?.status !== 'rejected');
    if (newlyRejected.length) {
      const owner = await this.users.findOneBy({ id: d.userId });
      const labels: Record<string, string> = { id_card: 'pièce d’identité', driving_license: 'permis', vehicle_registration: 'carte grise', insurance: 'assurance', vtc_permit: 'carte VTC', photo: 'photo', other: 'document' };
      const msg = `Pièce à renvoyer : ${newlyRejected.map((x) => `${labels[x.type] ?? x.type}${x.note ? ` (${x.note})` : ''}`).join(', ')}. Ouvrez « Mon dossier » dans l’app.`;
      this.rt.toDriver(d.id, 'driver:status', { status: d.status, documents: 'rejected' });
      await this.notifications.push(owner?.pushToken, 'Pièce à renvoyer', msg, { type: 'document_rejected' });
      if (owner?.phone) await this.notifications.sendSms(owner.phone, msg).catch(() => undefined);
    }
    return this.drivers.findOneByOrFail({ id });
  }

  @Permissions('drivers.status') @Post('drivers/:id/status')
  async setDriverStatus(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { status: DriverStatus; reason?: string },
  ) {
    this.writeAccess(u);
    const d = await this.drivers.findOneByOrFail({ id });
    assertTenantAccess(u, d.tenantId);
    if (!Object.values(DriverStatus).includes(body.status)) throw new BadRequestException('Statut invalide');
    if (body.status === DriverStatus.APPROVED) {
      if (!d.vehicleClassCodes.length || !d.vehiclePlate) throw new BadRequestException('Véhicule et catégorie requis avant validation');
      // permis contrôlé auprès de l'autorité AVANT la mise en service (faux permis : faille connue du secteur)
      const features = TenantsService.features(await this.tenants.byId(d.tenantId));
      if (features.licenseCheck && d.licenseVerification !== 'verified') {
        throw new BadRequestException({ message: 'Vérifiez d’abord le permis auprès de l’autorité (onglet Conformité)', code: 'LICENSE_NOT_VERIFIED' });
      }
      // véhicules lourds : catégorie de permis adaptée (C pour un porteur, CE pour une semi-remorque…)
      const heavy = await this.classes.find({ where: { tenantId: d.tenantId, code: In(d.vehicleClassCodes) } });
      const held = (d.licenseCategory ?? '').toUpperCase().split(/[\s,;/]+/).filter(Boolean);
      for (const vc of heavy) {
        if (vc.licenseCategories?.length && !vc.licenseCategories.some((c) => held.includes(c.toUpperCase()))) {
          throw new BadRequestException({ message: `${vc.name} : permis ${vc.licenseCategories.join(' ou ')} requis (déclaré : ${d.licenseCategory || 'aucun'})`, code: 'LICENSE_CATEGORY' });
        }
      }
      const today = new Date().toISOString().slice(0, 10);
      if (d.licenseExpiry && d.licenseExpiry < today) throw new BadRequestException({ message: 'Permis expiré', code: 'LICENSE_EXPIRED' });
      // dossier complet exigé (pièces, assurance, numéro de retrait…) : la liste dit ce qui manque
      if (features.strictOnboarding) {
        const c = await this.checklistOf(await this.drivers.findOneOrFail({ where: { id }, relations: { user: true } }));
        const missing = c.steps.filter((s) => !s.done && s.owner === 'driver').map((s) => s.label);
        if (missing.length) throw new BadRequestException({ message: `Dossier incomplet : ${missing.join(', ')}`, code: 'ONBOARDING_INCOMPLETE', missing });
      }
      if (d.insuranceExpiry && d.insuranceExpiry < today) throw new BadRequestException({ message: 'Assurance expirée', code: 'INSURANCE_EXPIRED' });
      d.documents = d.documents.map((doc) => ({ ...doc, status: doc.status === 'rejected' ? 'rejected' : 'approved' }));
    }
    // motif contrôlé AVANT la mise hors ligne : un refus sans motif ne doit rien changer
    if ([DriverStatus.REJECTED, DriverStatus.SUSPENDED].includes(body.status) && !body.reason?.trim()) {
      throw new BadRequestException({ message: 'Indiquez le motif : il est envoyé au chauffeur', code: 'REASON_REQUIRED' });
    }
    if (body.status !== DriverStatus.APPROVED && d.online) {
      await this.locations.goOffline(d.tenantId, d.id);
      d.online = false;
    }
    const previous = d.status;
    d.status = body.status;
    d.rejectionReason = body.reason;
    await this.drivers.save(d);
    await this.log(u, 'driver.status', 'driver', id, body as any, d.tenantId);
    if (previous !== body.status) await this.notifyDriverStatus(d, body.status, body.reason);
    return d;
  }

  @Permissions('drivers.wallet') @Post('drivers/:id/wallet')
  async adjustWallet(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { amount: number; type?: WalletTxType; note: string },
  ) {
    if (![UserRole.ADMIN, UserRole.SUPERADMIN].includes(u.role)) throw new ForbiddenException();
    const d = await this.drivers.findOneByOrFail({ id });
    assertTenantAccess(u, d.tenantId);
    if (!Number.isInteger(body.amount) || !body.note) throw new BadRequestException('Montant entier et motif requis');
    // crédit manuel plafonné pour un admin de marque (l'argent peut ensuite être retiré) : au-delà, super-administrateur
    const cap = Number(process.env.ADMIN_WALLET_CREDIT_MAX ?? 50000);
    if (u.role !== UserRole.SUPERADMIN && body.amount > cap) throw new ForbiddenException(`Crédit manuel limité à ${cap} : demandez au super-administrateur`);
    const type = body.type && [WalletTxType.BONUS, WalletTxType.ADJUSTMENT, WalletTxType.TOPUP].includes(body.type) ? body.type : WalletTxType.ADJUSTMENT;
    const tx = await this.wallet.apply(d.tenantId, id, type, body.amount, { note: body.note, createdBy: u.sub });
    await this.log(u, 'wallet.adjust', 'driver', id, body as any, d.tenantId);
    return tx;
  }

  // ------------------------------------------------------------ parcs / flottes
  @Permissions('fleets.read') @Get('fleets')
  async listFleets(@CurrentUser() u: AuthUser, @Query('tenantId') tid?: string) {
    const tenantId = scopeTenant(u, tid);
    const list = await this.fleets.find({ where: tenantId ? { tenantId } : {}, order: { name: 'ASC' } });
    // le code d'invitation vaut une clé d'entrée dans le parc : réservé à qui gère les flottes
    return (await this.access.has(u, 'fleets.manage')) ? list : list.map(({ inviteCode: _code, ...f }) => f);
  }

  @Permissions('fleets.manage') @Post('fleets')
  async createFleet(@CurrentUser() u: AuthUser, @Body() body: Partial<Fleet>) {
    this.writeAccess(u);
    const tenantId = scopeTenant(u, body.tenantId) ?? body.tenantId;
    if (!tenantId || !body.name) throw new BadRequestException('tenantId et name requis');
    const managerUserId = await this.fleetManagerId(tenantId, (body as { managerEmail?: string }).managerEmail);
    const fleet = await this.fleets.save(this.fleets.create({ ...fleetFields(body), name: body.name, tenantId, ...(managerUserId && { managerUserId }) }));
    // code que les chauffeurs saisissent pour rejoindre le parc
    await this.partnerTools.assignCode(this.fleets.manager, fleet);
    return this.fleets.findOneByOrFail({ id: fleet.id });
  }

  /** Gestionnaire du parc désigné par l'e-mail de son compte du back-office (rôle « gestionnaire de parc », même marque) */
  private async fleetManagerId(tenantId: string, email?: string): Promise<string | undefined> {
    if (!email) return undefined;
    const m = await this.users.findOne({ where: { email: email.trim().toLowerCase(), tenantId, role: UserRole.FLEET_MANAGER } });
    if (!m) throw new BadRequestException('Aucun gestionnaire de parc avec cet e-mail dans cette marque (créez-le dans Équipe)');
    return m.id;
  }

  @Permissions('fleets.manage') @Patch('fleets/:id')
  async updateFleet(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: Partial<Fleet>) {
    this.writeAccess(u);
    const f = await this.fleets.findOneByOrFail({ id });
    assertTenantAccess(u, f.tenantId);
    const managerUserId = await this.fleetManagerId(f.tenantId, (body as { managerEmail?: string }).managerEmail);
    const changes = { ...fleetFields(body), ...(managerUserId && { managerUserId }) };
    if (Object.keys(changes).length) await this.fleets.update({ id }, changes);
    return this.fleets.findOneByOrFail({ id });
  }

  // ------------------------------------------------------------ courses
  @Permissions('rides.read') @Get('rides')
  async listRides(
    @CurrentUser() u: AuthUser,
    @Query('tenantId') tid?: string,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const tenantId = scopeTenant(u, tid);
    const where: FindOptionsWhere<Ride> = {};
    if (tenantId) where.tenantId = tenantId;
    if (status === 'active') where.status = In(ACTIVE_RIDE_STATUSES);
    else if (status === 'delivery' || status === 'moving' || status === 'freight') where.serviceType = status;
    else if (status === 'offer') where.pricingMode = 'offer';
    else if (status === 'flagged') where.flags = Raw((a) => `cardinality(${a}) > 0`);
    else if (status) where.status = status as RideStatus;
    const [items, total] = await this.rides.findAndCount({
      where,
      relations: { passenger: true, driver: { user: true } },
      order: { createdAt: 'DESC' },
      ...page(limit, offset),
    });
    return { items, total };
  }

  @Permissions('rides.read') @Get('rides/:id')
  async getRide(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const r = await this.rides.findOne({ where: { id }, relations: { passenger: true, driver: { user: true } } });
    if (!r) throw new NotFoundException();
    assertTenantAccess(u, r.tenantId);
    const payments = await this.payments.find({ where: { rideId: id }, order: { createdAt: 'DESC' } });
    // photos preuves : liens signés à durée limitée, jamais le nom interne du fichier chiffré
    const proofPhotos = (r.proofPhotos ?? []).map((p) => ({ stage: p.stage, at: p.at, url: this.files.signedUrl(p.file) }));
    return { ...r, proofPhotos, payments };
  }

  @Permissions('rides.cancel') @Post('rides/:id/cancel')
  async cancelRide(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: { reason?: string }) {
    this.writeAccess(u);
    const r = await this.ridesService.adminCancel(id, scopeTenant(u), body.reason ?? 'Annulée par le support');
    await this.log(u, 'ride.cancel', 'ride', id, body as any, r.tenantId);
    return r;
  }

  // ------------------------------------------------------------ utilisateurs
  @Permissions('users.read') @Get('users')
  async listUsers(
    @CurrentUser() u: AuthUser,
    @Query('tenantId') tid?: string,
    @Query('role') role?: UserRole,
    @Query('q') q?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const tenantId = scopeTenant(u, tid);
    const base: FindOptionsWhere<User> = {};
    if (tenantId) base.tenantId = tenantId;
    if (role) base.role = role;
    const where = q ? [{ ...base, phone: ILike(`%${q}%`) }, { ...base, firstName: ILike(`%${q}%`) }, { ...base, lastName: ILike(`%${q}%`) }] : base;
    const [items, total] = await this.users.findAndCount({ where, order: { createdAt: 'DESC' }, ...page(limit, offset) });
    return { items, total };
  }

  @Permissions('users.block') @Post('users/:id/block')
  async block(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: { blocked: boolean }) {
    this.writeAccess(u);
    const target = await this.users.findOneByOrFail({ id });
    if (target.tenantId) assertTenantAccess(u, target.tenantId);
    else if (u.role !== UserRole.SUPERADMIN) throw new ForbiddenException();
    // un membre de l'équipe se bloque depuis « Équipe » : mêmes garde-fous (pas soi-même, pas plus puissant que soi)
    if ([UserRole.ADMIN, UserRole.SUPPORT, UserRole.SUPERADMIN].includes(target.role)) {
      if (!(await this.access.has(u, 'team.manage'))) throw new ForbiddenException('Permission requise : team.manage');
      return this.access.setBlocked(u, id, !!body.blocked);
    }
    await this.users.update({ id }, { blocked: !!body.blocked });
    // blocage effectif immédiatement : toutes les sessions sont coupées
    if (body.blocked) await this.sessions.revokeAll(id);
    else await this.sessions.refreshCache(id);
    await this.log(u, 'user.block', 'user', id, body as any, target.tenantId);
    return { ok: true };
  }

  /** Création d'un compte du back-office (admin/support d'une marque) */
  @Permissions('team.manage') @Post('staff')
  async createStaff(
    @CurrentUser() u: AuthUser,
    @Body() body: { email: string; password: string; firstName?: string; lastName?: string; role: UserRole; tenantId?: string },
  ) {
    if (![UserRole.ADMIN, UserRole.SUPERADMIN].includes(u.role)) throw new ForbiddenException();
    const allowed = u.role === UserRole.SUPERADMIN ? [UserRole.ADMIN, UserRole.SUPPORT, UserRole.SUPERADMIN, UserRole.FLEET_MANAGER] : [UserRole.ADMIN, UserRole.SUPPORT, UserRole.FLEET_MANAGER];
    if (!allowed.includes(body.role)) throw new ForbiddenException('Rôle non autorisé');
    // personne ne donne plus de droits qu'il n'en a (un rôle personnalisé ne crée pas d'administrateur complet)
    await this.access.assertCanGrantBuiltIn(u, body.role);
    if (!body.password || body.password.length < 10) throw new BadRequestException('Mot de passe de 10 caractères minimum');
    const email = String(body.email ?? '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('Adresse e-mail invalide');
    if (await this.users.createQueryBuilder('x').where('lower(x.email) = :e', { e: email }).getExists()) throw new BadRequestException('Cette adresse e-mail est déjà utilisée');
    const tenantId = body.role === UserRole.SUPERADMIN ? null : scopeTenant(u, body.tenantId) ?? body.tenantId;
    if (body.role !== UserRole.SUPERADMIN && !tenantId) throw new BadRequestException('tenantId requis');
    const user = await this.users.save(
      this.users.create({
        email,
        passwordHash: await bcrypt.hash(body.password, 12),
        firstName: body.firstName ?? '',
        lastName: body.lastName ?? '',
        role: body.role,
        tenantId,
      }),
    );
    delete user.passwordHash;
    await this.log(u, 'staff.create', 'user', user.id, { role: body.role }, tenantId);
    return user;
  }

  // ------------------------------------------------------------ paiements
  @Permissions('payments.read') @Get('payments')
  async listPayments(
    @CurrentUser() u: AuthUser,
    @Query('tenantId') tid?: string,
    @Query('status') status?: PaymentStatus,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const tenantId = scopeTenant(u, tid);
    const where: FindOptionsWhere<Payment> = {};
    if (tenantId) where.tenantId = tenantId;
    if (status) where.status = status;
    const [items, total] = await this.payments.findAndCount({ where, order: { createdAt: 'DESC' }, ...page(limit, offset) });
    return { items, total };
  }

  // ------------------------------------------------------------ promos
  @Permissions('promos.read') @Get('promos')
  listPromos(@CurrentUser() u: AuthUser, @Query('tenantId') tid?: string) {
    const tenantId = scopeTenant(u, tid);
    return this.promos.find({ where: tenantId ? { tenantId } : {} });
  }

  @Permissions('promos.manage') @Post('promos')
  createPromo(@CurrentUser() u: AuthUser, @Body() body: Partial<PromoCode>) {
    this.writeAccess(u);
    const tenantId = scopeTenant(u, body.tenantId) ?? body.tenantId;
    if (!tenantId || !body.code) throw new BadRequestException('tenantId et code requis');
    return this.promos.save(this.promos.create({ ...fresh(body), code: String(body.code).toUpperCase(), tenantId }));
  }

  @Permissions('promos.manage') @Patch('promos/:id')
  async updatePromo(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: Partial<PromoCode>) {
    this.writeAccess(u);
    const p = await this.promos.findOneByOrFail({ id });
    assertTenantAccess(u, p.tenantId);
    const { id: _i, tenantId: _t, usedCount: _u, ...patch } = body as any;
    await this.promos.update({ id }, patch);
    return this.promos.findOneByOrFail({ id });
  }

  // ------------------------------------------------------------ forfaits chauffeur
  @Permissions('promos.read') @Get('subscription-plans')
  async listPlans(@CurrentUser() u: AuthUser, @Query('tenantId') tid?: string) {
    const tenantId = scopeTenant(u, tid);
    const plans = await this.plans.find({ where: tenantId ? { tenantId } : {}, order: { sortOrder: 'ASC', price: 'ASC' } });
    const subscribed = await this.drivers
      .createQueryBuilder('d')
      .where('d."subscriptionUntil" > now()')
      .andWhere(tenantId ? 'd."tenantId" = :tenantId' : '1=1', { tenantId })
      .getCount();
    return { plans, activeSubscribers: subscribed };
  }

  @Permissions('promos.manage') @Post('subscription-plans')
  createPlan(@CurrentUser() u: AuthUser, @Body() body: Partial<SubscriptionPlan>) {
    this.writeAccess(u);
    const tenantId = scopeTenant(u, body.tenantId) ?? body.tenantId;
    if (!tenantId || !body.name || !body.durationHours || body.price == null) throw new BadRequestException('Nom, durée et prix requis');
    return this.plans.save(this.plans.create({ ...fresh(body), tenantId }));
  }

  @Permissions('promos.manage') @Patch('subscription-plans/:id')
  async updatePlan(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: Partial<SubscriptionPlan>) {
    this.writeAccess(u);
    const p = await this.plans.findOneByOrFail({ id });
    assertTenantAccess(u, p.tenantId);
    const { id: _i, tenantId: _t, ...patch } = body as any;
    await this.plans.update({ id }, patch);
    return this.plans.findOneByOrFail({ id });
  }

  // ------------------------------------------------------------ objectifs chauffeurs
  @Permissions('promos.read') @Get('incentives')
  async listPrograms(@CurrentUser() u: AuthUser, @Query('tenantId') tid?: string) {
    const tenantId = scopeTenant(u, tid);
    const list = await this.programs.find({ where: tenantId ? { tenantId } : {}, order: { startsAt: 'DESC' } });
    return Promise.all(
      list.map(async (p) => {
        const payouts = await this.programPayouts.find({ where: { programId: p.id } });
        return { ...p, winners: payouts.length, paid: payouts.reduce((s, x) => s + x.amount, 0) };
      }),
    );
  }

  @Permissions('promos.manage') @Post('incentives')
  createProgram(@CurrentUser() u: AuthUser, @Body() body: Partial<IncentiveProgram>) {
    this.writeAccess(u);
    const tenantId = scopeTenant(u, body.tenantId) ?? body.tenantId;
    if (!tenantId || !body.name || !body.ridesTarget || !body.bonus || !body.startsAt || !body.endsAt) {
      throw new BadRequestException('Nom, objectif, prime et période requis');
    }
    return this.programs.save(this.programs.create({ ...fresh(body), tenantId }));
  }

  @Permissions('promos.manage') @Patch('incentives/:id')
  async updateProgram(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: Partial<IncentiveProgram>) {
    this.writeAccess(u);
    const p = await this.programs.findOneByOrFail({ id });
    assertTenantAccess(u, p.tenantId);
    const { id: _i, tenantId: _t, ...patch } = body as any;
    await this.programs.update({ id }, patch);
    return this.programs.findOneByOrFail({ id });
  }

  // ------------------------------------------------------------ sécurité
  @Permissions('sos.read') @Get('sos')
  listSos(@CurrentUser() u: AuthUser, @Query('tenantId') tid?: string) {
    const tenantId = scopeTenant(u, tid);
    return this.sos.find({ where: tenantId ? { tenantId } : {}, order: { createdAt: 'DESC' }, take: 100 });
  }

  @Permissions('sos.resolve') @Post('sos/:id/resolve')
  async resolveSos(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: { note?: string }) {
    const s = await this.sos.findOneByOrFail({ id });
    assertTenantAccess(u, s.tenantId);
    await this.sos.update({ id }, { resolved: true, resolutionNote: body.note });
    await this.log(u, 'sos.resolve', 'sos', id, body as any, s.tenantId);
    return { ok: true };
  }

  @Permissions('audit.read') @Get('audit')
  listAudit(@CurrentUser() u: AuthUser, @Query('tenantId') tid?: string) {
    const tenantId = scopeTenant(u, tid);
    return this.audit.find({ where: tenantId ? { tenantId } : {}, order: { createdAt: 'DESC' }, take: 200 });
  }
}

import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomBytes } from 'crypto';
import { Between, IsNull, LessThanOrEqual, MoreThanOrEqual, Repository } from 'typeorm';
import {
  Driver,
  IncentivePayout,
  IncentiveProgram,
  Ride,
  RideStatus,
  SavedPlace,
  SubscriptionPlan,
  User,
  UserRole,
  WalletTxType,
} from '../../database/entities';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { TenantsService } from '../tenants/tenants.service';
import { WalletService } from '../wallet/wallet.service';
import { haversineMeters } from '../../common/geo';
import { KNOWN_ADDRESS_LABEL } from '../v9/ride-extensions.service';

/**
 * Croissance et fidélisation : parrainage, objectifs chauffeurs (primes),
 * forfaits chauffeur sans commission, lieux favoris.
 */
@Injectable()
export class GrowthService {
  private readonly log = new Logger('Growth');

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Driver) private readonly drivers: Repository<Driver>,
    @InjectRepository(Ride) private readonly rides: Repository<Ride>,
    @InjectRepository(SavedPlace) private readonly places: Repository<SavedPlace>,
    @InjectRepository(SubscriptionPlan) private readonly plans: Repository<SubscriptionPlan>,
    @InjectRepository(IncentiveProgram) private readonly programs: Repository<IncentiveProgram>,
    @InjectRepository(IncentivePayout) private readonly payouts: Repository<IncentivePayout>,
    private readonly tenants: TenantsService,
    private readonly wallet: WalletService,
    private readonly rt: RealtimeGateway,
  ) {}

  // ------------------------------------------------------------ parrainage
  async ensureReferralCode(user: User): Promise<string> {
    if (user.referralCode) return user.referralCode;
    // code court, lisible, sans caractères ambigus
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    for (let i = 0; i < 5; i++) {
      const bytes = randomBytes(6);
      const code = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
      const taken = await this.users.findOne({ where: { tenantId: user.tenantId ?? IsNull(), referralCode: code } });
      if (!taken) {
        await this.users.update({ id: user.id }, { referralCode: code });
        return code;
      }
    }
    throw new Error('Impossible de générer un code de parrainage');
  }

  /** Rattache un nouvel inscrit à son parrain (une seule fois, à l'inscription) */
  async attachReferrer(user: User, code?: string) {
    if (!code || user.referredById) return;
    const referrer = await this.users.findOne({ where: { tenantId: user.tenantId!, referralCode: code.trim().toUpperCase() } });
    if (!referrer || referrer.id === user.id) throw new BadRequestException('Code de parrainage invalide');
    await this.users.update({ id: user.id }, { referredById: referrer.id });
  }

  async referralSummary(userId: string) {
    const user = await this.users.findOneByOrFail({ id: userId });
    const tenant = await this.tenants.byId(user.tenantId!);
    const code = await this.ensureReferralCode(user);
    const invited = await this.users.count({ where: { referredById: user.id } });
    const rewarded = await this.users.count({ where: { referredById: user.id, referralRewarded: true } });
    const isDriver = user.role === UserRole.DRIVER;
    return {
      code,
      invited,
      rewarded,
      credit: user.creditBalance,
      currency: tenant.currency,
      reward: isDriver ? tenant.referralRewardDriver : tenant.referralRewardPassenger,
      rule: isDriver
        ? `Gagnez ${tenant.referralRewardDriver} ${tenant.currency} pour chaque chauffeur parrainé qui termine ${tenant.referralDriverRides} courses.`
        : `Gagnez ${tenant.referralRewardPassenger} ${tenant.currency} de crédit quand un ami parrainé termine sa première course.`,
    };
  }

  // ------------------------------------------------------------ après chaque course
  async onRideCompleted(ride: Ride) {
    const tenant = await this.tenants.byId(ride.tenantId);
    // 1) parrainage passager : 1re course terminée du filleul
    const passenger = await this.users.findOneBy({ id: ride.passengerId });
    if (passenger?.referredById && !passenger.referralRewarded && tenant.referralRewardPassenger > 0) {
      const res = await this.users.update({ id: passenger.id, referralRewarded: false }, { referralRewarded: true });
      if (res.affected) {
        const referrer = await this.users.findOneBy({ id: passenger.referredById });
        if (referrer?.role === UserRole.DRIVER) {
          const d = await this.drivers.findOneBy({ userId: referrer.id });
          if (d) await this.wallet.apply(tenant.id, d.id, WalletTxType.REFERRAL, tenant.referralRewardPassenger, { note: 'Parrainage passager' });
        } else if (referrer) {
          await this.users.increment({ id: referrer.id }, 'creditBalance', tenant.referralRewardPassenger);
          this.rt.toUser(referrer.id, 'referral:reward', { amount: tenant.referralRewardPassenger });
        }
      }
    }
    if (!ride.driverId) return;
    const driver = await this.drivers.findOneByOrFail({ id: ride.driverId });
    // 2) parrainage chauffeur : le filleul atteint N courses
    const driverUser = await this.users.findOneBy({ id: driver.userId });
    if (driverUser?.referredById && !driverUser.referralRewarded && driver.completedRides >= tenant.referralDriverRides && tenant.referralRewardDriver > 0) {
      const res = await this.users.update({ id: driverUser.id, referralRewarded: false }, { referralRewarded: true });
      const referrerDriver = await this.drivers.findOneBy({ userId: driverUser.referredById });
      if (res.affected && referrerDriver) {
        await this.wallet.apply(tenant.id, referrerDriver.id, WalletTxType.REFERRAL, tenant.referralRewardDriver, { note: 'Parrainage chauffeur' });
        this.rt.toDriver(referrerDriver.id, 'wallet:update', {});
      }
    }
    // 3) objectifs : prime versée une seule fois par programme
    for (const p of await this.activePrograms(tenant.id, driver.cityId)) {
      const done = await this.ridesInProgram(driver.id, p);
      if (done < p.ridesTarget) continue;
      try {
        await this.payouts.insert({ programId: p.id, driverId: driver.id, amount: p.bonus });
      } catch {
        continue; // déjà versée (contrainte d'unicité)
      }
      await this.wallet.apply(tenant.id, driver.id, WalletTxType.INCENTIVE, p.bonus, { note: `Objectif atteint : ${p.name}` });
      this.rt.toDriver(driver.id, 'incentive:reached', { programId: p.id, name: p.name, bonus: p.bonus });
    }
  }

  // ------------------------------------------------------------ objectifs chauffeurs
  private activePrograms(tenantId: string, cityId?: string | null) {
    const now = new Date();
    return this.programs.find({ where: { tenantId, active: true, startsAt: LessThanOrEqual(now), endsAt: MoreThanOrEqual(now) } }).then((list) =>
      list.filter((p) => !p.cityId || p.cityId === cityId),
    );
  }

  private ridesInProgram(driverId: string, p: IncentiveProgram) {
    return this.rides.count({ where: { driverId, status: RideStatus.COMPLETED, completedAt: Between(p.startsAt, p.endsAt) } });
  }

  async driverIncentives(driverId: string) {
    const d = await this.drivers.findOneByOrFail({ id: driverId });
    const out = [];
    for (const p of await this.activePrograms(d.tenantId, d.cityId)) {
      const done = await this.ridesInProgram(driverId, p);
      const paid = await this.payouts.findOneBy({ programId: p.id, driverId });
      out.push({ id: p.id, name: p.name, description: p.description, ridesTarget: p.ridesTarget, ridesDone: done, bonus: p.bonus, endsAt: p.endsAt, reached: !!paid });
    }
    return out;
  }

  // ------------------------------------------------------------ forfaits chauffeur
  listPlans(tenantId: string) {
    return this.plans.find({ where: { tenantId, active: true }, order: { sortOrder: 'ASC', price: 'ASC' } });
  }

  /** Achat d'un forfait payé depuis le portefeuille : 0 % de commission pendant la durée */
  async buyPlan(driverId: string, planId: string) {
    const d = await this.drivers.findOneByOrFail({ id: driverId });
    const tenant = await this.tenants.byId(d.tenantId);
    if (!tenant.features.driverSubscriptions) throw new BadRequestException('Forfaits non disponibles');
    const plan = await this.plans.findOneBy({ id: planId, tenantId: d.tenantId, active: true });
    if (!plan) throw new NotFoundException('Forfait introuvable');
    // contrôle du solde, débit et prolongation sous le verrou du chauffeur : un double appui ne débite qu'une fois par prolongation
    return this.drivers.manager.transaction(async (m) => {
      const locked = await m.findOneOrFail(Driver, { where: { id: d.id }, lock: { mode: 'pessimistic_write' } });
      if (locked.walletBalance < plan.price) throw new BadRequestException('Solde insuffisant : rechargez votre portefeuille');
      await this.wallet.apply(d.tenantId, d.id, WalletTxType.SUBSCRIPTION, -plan.price, { note: `Forfait ${plan.name}` }, m);
      const base = locked.subscriptionUntil && locked.subscriptionUntil > new Date() ? locked.subscriptionUntil : new Date();
      const until = new Date(base.getTime() + plan.durationHours * 3600_000);
      await m.update(Driver, { id: d.id }, { subscriptionUntil: until });
      return { subscriptionUntil: until };
    });
  }

  // ------------------------------------------------------------ lieux favoris
  listPlaces(userId: string) {
    return this.places.find({ where: { userId }, order: { kind: 'ASC', createdAt: 'DESC' } });
  }

  async savePlace(userId: string, p: { kind?: 'home' | 'work' | 'other'; label: string; address?: string; lat: number; lng: number }) {
    if ((await this.places.count({ where: { userId } })) >= 20) throw new BadRequestException('20 lieux maximum');
    // un seul « Maison » et un seul « Travail »
    if (p.kind === 'home' || p.kind === 'work') await this.places.delete({ userId, kind: p.kind });
    return this.places.save(this.places.create({ userId, kind: p.kind ?? 'other', label: p.label, address: p.address ?? '', lat: p.lat, lng: p.lng }));
  }

  /**
   * Suggestions de destination : favoris, puis les lieux où le passager va souvent (120 derniers jours),
   * ceux de la même heure de la journée comptant double (« Maison » le soir, « Travail » le matin).
   * Les lieux déjà enregistrés et les adresses masquées des destinataires sont exclus.
   */
  async destinations(userId: string) {
    const saved = await this.listPlaces(userId);
    const hour = new Date().getUTCHours();
    const rows: { lat: number; lng: number; address: string; score: string }[] = await this.rides.query(
      `SELECT round("dropoffLat"::numeric, 3)::float AS lat, round("dropoffLng"::numeric, 3)::float AS lng, max("dropoffAddress") AS address,
              sum(CASE WHEN least(abs(extract(hour FROM "createdAt" AT TIME ZONE 'UTC') - $2), 24 - abs(extract(hour FROM "createdAt" AT TIME ZONE 'UTC') - $2)) <= 2 THEN 2 ELSE 1 END) AS score
         FROM rides
        WHERE "passengerId" = $1 AND status = 'completed' AND "createdAt" > now() - interval '120 days' AND "dropoffAddress" <> $3 AND "dropoffAddress" <> ''
        GROUP BY 1, 2 HAVING count(*) >= 2 ORDER BY score DESC LIMIT 6`,
      [userId, hour, KNOWN_ADDRESS_LABEL],
    );
    const near = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => haversineMeters(a.lat, a.lng, b.lat, b.lng) < 150;
    const frequent = rows.filter((r) => !saved.some((p) => near(p, r))).slice(0, 3).map((r) => ({ lat: r.lat, lng: r.lng, address: r.address, score: Number(r.score) }));
    return { saved, frequent };
  }

  async deletePlace(userId: string, id: string) {
    await this.places.delete({ id, userId });
    return { ok: true };
  }
}

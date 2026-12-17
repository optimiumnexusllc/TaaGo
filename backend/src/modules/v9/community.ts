import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Logger, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomInt } from 'crypto';
import { Type } from 'class-transformer';
import { IsDateString, IsInt, IsString, Max, MaxLength, Min } from 'class-validator';
import { DataSource, In, LessThanOrEqual } from 'typeorm';
import { AuthUser, CurrentUser, Roles, scopeTenant, Permissions } from '../../common/auth';
import { normalizePhone } from '../../common/util';
import {
  Driver, DriverStatus, LeaseContract, ProfitShareRun, RewardItem, RewardRedemption, Ride, RideStatus, Tenant, Tontine, TontineMember, TontineRound, User, UserRole, WalletTxType,
} from '../../database/entities';
import { NotificationsService } from '../notifications/notifications.service';
import { AirtimeService } from '../payments/airtime.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { TenantsService } from '../tenants/tenants.service';
import { WalletService } from '../wallet/wallet.service';

export class TontineDto {
  @IsString() @MaxLength(80) name!: string;
  @Type(() => Number) @IsInt() @Min(500) @Max(1_000_000) contribution!: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(31) periodDays!: number;
  @Type(() => Number) @IsInt() @Min(2) @Max(30) maxMembers!: number;
}

export class ProfitShareDto {
  @IsDateString() periodStart!: string;
  @IsDateString() periodEnd!: string;
  @Type(() => Number) @IsInt() @Min(1000) pool!: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(10000) minRides!: number;
}

/** Date du jour (AAAA-MM-JJ) et jour de la semaine (1 = lundi) dans le fuseau de la marque */
export function localDay(tz: string, d = new Date()) {
  const iso = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const wd = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(d);
  const dow = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(wd) + 1;
  return { iso, dow };
}

/**
 * Solidarité et patrimoine des chauffeurs :
 * - tontine numérique (cotisations prélevées sur le portefeuille, cagnotte versée à tour de rôle, ordre tiré au sort) ;
 * - location-vente de motos et tricycles (échéance journalière, immobilisation après le délai de grâce) ;
 * - partage des bénéfices avec les meilleurs chauffeurs ;
 * - récompenses client en crédit téléphonique et forfaits data.
 */
@Injectable()
export class CommunityService {
  private readonly log = new Logger('Community');
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly tenants: TenantsService,
    private readonly wallet: WalletService,
    private readonly notifications: NotificationsService,
    private readonly rt: RealtimeGateway,
    private readonly airtime: AirtimeService,
  ) {}

  private async enabled(tenantId: string, key: 'driverFinance' | 'rewards') {
    const t = await this.tenants.byId(tenantId);
    if (!TenantsService.features(t)[key]) throw new BadRequestException('Service non disponible');
    return t;
  }

  // ---------------------------------------------------------- tontine
  /** Réservé aux chauffeurs validés par l'équipe : un compte créé à la volée ne manipule pas d'argent */
  private async approvedDriver(user: AuthUser) {
    const d = user.driverId ? await this.ds.getRepository(Driver).findOneBy({ id: user.driverId, tenantId: user.tenantId! }) : null;
    if (!d || d.status !== DriverStatus.APPROVED) throw new ForbiddenException('Réservé aux chauffeurs validés');
    return d;
  }

  async createTontine(user: AuthUser, dto: TontineDto) {
    const t = await this.enabled(user.tenantId!, 'driverFinance');
    await this.approvedDriver(user);
    const open = await this.ds.getRepository(TontineMember).createQueryBuilder('m').innerJoin(Tontine, 't', 't.id = m.tontineId')
      .where('m.driverId = :d AND t.status IN (:...s)', { d: user.driverId, s: ['forming', 'active'] }).getCount();
    if (open >= 3) throw new BadRequestException('3 tontines en cours maximum');
    return this.ds.transaction(async (m) => {
      const tontine = await m.save(m.create(Tontine, { ...dto, tenantId: t.id, createdByDriverId: user.driverId! }));
      await m.save(m.create(TontineMember, { tontineId: tontine.id, driverId: user.driverId! }));
      return tontine;
    });
  }

  async tontines(user: AuthUser) {
    const mine = await this.ds.getRepository(TontineMember).find({ where: { driverId: user.driverId! } });
    const forming = await this.ds.getRepository(Tontine).find({ where: { tenantId: user.tenantId!, status: 'forming' }, order: { createdAt: 'DESC' }, take: 30 });
    const ids = [...new Set([...mine.map((x) => x.tontineId), ...forming.map((x) => x.id)])];
    if (!ids.length) return [];
    const [all, members, rounds] = await Promise.all([
      this.ds.getRepository(Tontine).find({ where: { id: In(ids) }, order: { createdAt: 'DESC' } }),
      this.ds.getRepository(TontineMember).find({ where: { tontineId: In(ids) } }),
      this.ds.getRepository(TontineRound).find({ where: { tontineId: In(ids) }, order: { round: 'ASC' } }),
    ]);
    return all.map((t) => {
      const ms = members.filter((x) => x.tontineId === t.id);
      const me = ms.find((x) => x.driverId === user.driverId);
      return {
        ...t, members: ms.length, joined: !!me, myPosition: me?.position ?? null, myReceivedAt: me?.receivedAt ?? null,
        pot: t.contribution * ms.length, rounds: rounds.filter((r) => r.tontineId === t.id).map((r) => ({ round: r.round, mine: r.beneficiaryDriverId === user.driverId, collected: r.collected, paidAt: r.paidAt })),
      };
    });
  }

  async joinTontine(user: AuthUser, id: string) {
    await this.enabled(user.tenantId!, 'driverFinance');
    await this.approvedDriver(user);
    return this.ds.transaction(async (m) => {
      const t = await m.findOne(Tontine, { where: { id, tenantId: user.tenantId! }, lock: { mode: 'pessimistic_write' } });
      if (!t) throw new NotFoundException();
      if (t.status !== 'forming') throw new BadRequestException('La tontine a déjà démarré');
      const n = await m.count(TontineMember, { where: { tontineId: id } });
      if (n >= t.maxMembers) throw new BadRequestException('Tontine complète');
      const exists = await m.findOneBy(TontineMember, { tontineId: id, driverId: user.driverId! });
      if (exists) return exists;
      return m.save(m.create(TontineMember, { tontineId: id, driverId: user.driverId! }));
    });
  }

  /** Démarrage par la créatrice ou le créateur : ordre de passage tiré au sort, publié à tous */
  async startTontine(user: AuthUser, id: string) {
    await this.approvedDriver(user);
    // verrou sur la tontine : une adhésion simultanée ne peut pas se glisser sans place attribuée
    await this.ds.transaction(async (m) => {
      const t = await m.findOne(Tontine, { where: { id, tenantId: user.tenantId! }, lock: { mode: 'pessimistic_write' } });
      if (!t) throw new NotFoundException();
      if (t.createdByDriverId !== user.driverId) throw new ForbiddenException('Seul le créateur démarre la tontine');
      if (t.status !== 'forming') throw new BadRequestException('Déjà démarrée');
      const members = await m.find(TontineMember, { where: { tontineId: id } });
      if (members.length < 2) throw new BadRequestException('2 membres minimum');
      // Fisher-Yates avec un générateur cryptographique : personne ne choisit sa place
      for (let i = members.length - 1; i > 0; i--) {
        const j = randomInt(0, i + 1);
        [members[i], members[j]] = [members[j], members[i]];
      }
      for (let i = 0; i < members.length; i++) await m.update(TontineMember, { id: members[i].id }, { position: i + 1 });
      await m.update(Tontine, { id }, { status: 'active', currentRound: 0, nextRoundAt: new Date() });
    });
    await this.runDueTontines();
    return this.ds.getRepository(Tontine).findOneByOrFail({ id });
  }

  /**
   * Tour de tontine : chaque membre cotise depuis son portefeuille, seulement si son solde couvre
   * la cotisation ; sinon il est noté en défaut pour ce tour. Le bénéficiaire reçoit exactement ce
   * qui a été collecté : la cagnotte ne crée jamais d'argent qui n'existe pas.
   */
  async runDueTontines() {
    const due = await this.ds.getRepository(Tontine).find({ where: { status: 'active', nextRoundAt: LessThanOrEqual(new Date()) } });
    for (const t of due) {
      try {
        await this.ds.transaction(async (m) => {
          const locked = await m.findOne(Tontine, { where: { id: t.id, status: 'active' }, lock: { mode: 'pessimistic_write' } });
          if (!locked || !locked.nextRoundAt || locked.nextRoundAt > new Date()) return;
          const round = locked.currentRound + 1;
          const members = await m.find(TontineMember, { where: { tontineId: t.id }, order: { position: 'ASC' } });
          const beneficiary = members.find((x) => x.position === round);
          if (!beneficiary) {
            await m.update(Tontine, { id: t.id }, { status: 'completed', nextRoundAt: null });
            return;
          }
          let pot = 0;
          const defaulted: string[] = [];
          for (const mb of members) {
            const d = await m.findOne(Driver, { where: { id: mb.driverId, tenantId: t.tenantId }, lock: { mode: 'pessimistic_write' } });
            if (!d || d.walletBalance < t.contribution) {
              defaulted.push(mb.driverId);
              continue;
            }
            await this.wallet.apply(t.tenantId, mb.driverId, WalletTxType.TONTINE_CONTRIBUTION, -t.contribution, { note: `Tontine « ${t.name} », tour ${round}` }, m);
            pot += t.contribution;
          }
          if (pot > 0) await this.wallet.apply(t.tenantId, beneficiary.driverId, WalletTxType.TONTINE_PAYOUT, pot, { note: `Cagnotte tontine « ${t.name} », tour ${round}${defaulted.length ? ` (${defaulted.length} cotisation(s) manquante(s))` : ''}` }, m);
          for (const id of defaulted) this.rt.toDriver(id, 'tontine:defaulted', { tontineId: t.id, round });
          await m.save(m.create(TontineRound, { tontineId: t.id, round, beneficiaryDriverId: beneficiary.driverId, collected: pot }));
          await m.update(TontineMember, { id: beneficiary.id }, { receivedAt: new Date() });
          const last = round >= members.length;
          await m.update(Tontine, { id: t.id }, { currentRound: round, status: last ? 'completed' : 'active', nextRoundAt: last ? null : new Date(Date.now() + t.periodDays * 86400_000) });
          for (const mb of members) this.rt.toDriver(mb.driverId, 'tontine:round', { tontineId: t.id, round, beneficiary: mb.driverId === beneficiary.driverId });
        });
      } catch (e) {
        this.log.error(`tontine ${t.id}: ${(e as Error).message}`);
      }
    }
    return due.length;
  }

  // ----------------------------------------------------- location-vente
  async myLeases(user: AuthUser) {
    return this.ds.getRepository(LeaseContract).find({ where: { driverId: user.driverId! }, order: { createdAt: 'DESC' } });
  }

  /** Prélèvement journalier, une seule fois par jour (fuseau de la marque), jamais le jour de repos */
  async chargeLeases() {
    const leases = await this.ds.getRepository(LeaseContract).find({ where: { status: In(['active', 'defaulted']) } });
    const tenants = new Map<string, Tenant>();
    let charged = 0;
    for (const l of leases) {
      try {
        if (!tenants.has(l.tenantId)) tenants.set(l.tenantId, await this.tenants.byId(l.tenantId));
        const { iso, dow } = localDay(tenants.get(l.tenantId)!.timezone ?? 'UTC');
        if (l.lastChargedOn === iso || l.restDays.includes(dow)) continue;
        await this.ds.transaction(async (m) => {
          const c = await m.findOne(LeaseContract, { where: { id: l.id }, lock: { mode: 'pessimistic_write' } });
          if (!c || c.lastChargedOn === iso || !['active', 'defaulted'].includes(c.status)) return;
          const amount = Math.min(c.dailyInstallment, c.totalPrice - c.deposit - c.paidAmount);
          if (amount <= 0) {
            await m.update(LeaseContract, { id: c.id }, { status: 'completed', lastChargedOn: iso });
            return;
          }
          const tx = await this.wallet.apply(c.tenantId, c.driverId, WalletTxType.LEASE_INSTALLMENT, -amount, { note: `Location-vente ${c.vehicleLabel}` }, m);
          const paid = c.paidAmount + amount;
          // en retard tant que le portefeuille est négatif après l'échéance
          const overdue = tx.balanceAfter < 0 ? c.overdueDays + 1 : 0;
          const done = paid >= c.totalPrice - c.deposit;
          await m.update(LeaseContract, { id: c.id }, {
            paidAmount: paid, lastChargedOn: iso, overdueDays: overdue,
            status: done ? 'completed' : overdue > c.graceDays ? 'defaulted' : 'active',
          });
          charged++;
          if (done) this.rt.toDriver(c.driverId, 'lease:completed', { leaseId: c.id });
        });
      } catch (e) {
        this.log.error(`lease ${l.id}: ${(e as Error).message}`);
      }
    }
    return charged;
  }

  /** Après une recharge, un contrat en défaut redevient actif si le solde est positif */
  async reviveLeases() {
    const defaulted = await this.ds.getRepository(LeaseContract).find({ where: { status: 'defaulted' } });
    for (const l of defaulted) {
      const d = await this.ds.getRepository(Driver).findOneBy({ id: l.driverId });
      if (d && d.walletBalance >= 0) await this.ds.getRepository(LeaseContract).update({ id: l.id, status: 'defaulted' }, { status: 'active', overdueDays: 0 });
    }
  }

  // ------------------------------------------------------- récompenses
  async rewards(user: AuthUser) {
    const t = await this.enabled(user.tenantId!, 'rewards');
    const me = await this.ds.getRepository(User).findOneByOrFail({ id: user.sub });
    const [items, history] = await Promise.all([
      this.ds.getRepository(RewardItem).find({ where: { tenantId: t.id, active: true }, order: { pointsCost: 'ASC' } }),
      this.ds.getRepository(RewardRedemption).find({ where: { userId: user.sub }, order: { createdAt: 'DESC' }, take: 20 }),
    ]);
    return { points: me.loyaltyPoints, earnRate: t.loyaltyPointsPer1000, items, history };
  }

  async redeem(user: AuthUser, itemId: string, phoneRaw?: string) {
    const t = await this.enabled(user.tenantId!, 'rewards');
    const item = await this.ds.getRepository(RewardItem).findOneBy({ id: itemId, tenantId: t.id, active: true });
    if (!item) throw new NotFoundException('Récompense indisponible');
    const me = await this.ds.getRepository(User).findOneByOrFail({ id: user.sub });
    let phone = me.phone!;
    if (phoneRaw) {
      try {
        phone = normalizePhone(phoneRaw, t.phonePrefix);
      } catch {
        throw new BadRequestException('Numéro invalide');
      }
    }
    const created = await this.ds.transaction(async (m) => {
      const res = await m.createQueryBuilder().update(User).set({ loyaltyPoints: () => `"loyaltyPoints" - ${item.pointsCost}` })
        .where('id = :id AND "loyaltyPoints" >= :c', { id: user.sub, c: item.pointsCost }).execute();
      if (!res.affected) throw new BadRequestException({ message: 'Points insuffisants', code: 'NOT_ENOUGH_POINTS' });
      const r = await m.save(m.create(RewardRedemption, { tenantId: t.id, userId: user.sub, itemId: item.id, label: item.label, phone, points: item.pointsCost }));
      this.rt.toAdmins(t.id, 'reward:redeem', { id: r.id });
      return r;
    });
    // envoi automatique par le fournisseur de recharges ; sinon l'équipe envoie
    return this.sendReward(created.id);
  }

  /** Envoi automatique d'une récompense (réservation atomique, envoi incertain = « en cours ») */
  async sendReward(id: string) {
    const repo = this.ds.getRepository(RewardRedemption);
    const r = await repo.findOneBy({ id });
    if (!r || r.status !== 'pending') return r;
    if (!this.airtime.enabled) {
      await repo.update({ id }, { failureReason: 'Envoi automatique non configuré : envoi par l\'équipe' });
      return repo.findOneBy({ id });
    }
    const claim = await repo.update({ id, status: 'pending' }, { status: 'processing', auto: true, attempts: r.attempts + 1, failureReason: null });
    if (!claim.affected) return repo.findOneBy({ id });
    const [item, tenant] = await Promise.all([this.ds.getRepository(RewardItem).findOneBy({ id: r.itemId }), this.tenants.byId(r.tenantId)]);
    const ref = `RW${r.id.replace(/-/g, '').slice(0, 14).toUpperCase()}A${r.attempts + 1}`;
    const res = await this.airtime.send({ reference: ref, countryCode: tenant.countryCode, phone: r.phone, amount: item?.value ?? 0, kind: (item?.kind as 'airtime' | 'data') ?? 'airtime', productId: item?.providerProductId });
    if (res.providerRef) await repo.update({ id }, { reference: res.providerRef.slice(0, 120) });
    return this.applyReward(r, res);
  }

  private async applyReward(r: RewardRedemption, res: { status: string; providerRef?: string; reason?: string }) {
    const repo = this.ds.getRepository(RewardRedemption);
    if (res.status === 'succeeded') {
      const upd = await repo.update({ id: r.id, status: 'processing' }, { status: 'sent', processedAt: new Date(), ...(res.providerRef && { reference: res.providerRef.slice(0, 120) }) });
      if (upd.affected) {
        const t = await this.tenants.byId(r.tenantId);
        await this.notifications.sendSms(r.phone, `${t.branding.appName} : votre récompense « ${r.label} » a été envoyée. Merci de votre fidélité !`).catch(() => undefined);
        this.rt.toUser(r.userId, 'reward:sent', { id: r.id });
      }
    } else if (res.status === 'failed') {
      await repo.update({ id: r.id, status: 'processing' }, { status: 'pending', failureReason: `Envoi automatique refusé : ${res.reason ?? 'erreur'}`.slice(0, 300) });
      this.rt.toAdmins(r.tenantId, 'reward:redeem', { id: r.id });
    }
    return repo.findOneBy({ id: r.id });
  }

  /** Rapprochement des récompenses « en cours » (planificateur) */
  async reconcileRewards() {
    const list = await this.ds.getRepository(RewardRedemption).find({ where: { status: 'processing' }, take: 100 });
    for (const r of list) {
      if (!r.reference) {
        // envoi sans référence du fournisseur (délai dépassé) : rendu à l'équipe après 1 h, avec consigne de
        // vérifier chez le fournisseur avant de relancer (pour ne pas envoyer deux fois)
        if (Date.now() - r.createdAt.getTime() > 3600_000) {
          await this.ds.getRepository(RewardRedemption).update({ id: r.id, status: 'processing' }, { status: 'pending', failureReason: 'Envoi sans confirmation du fournisseur : vérifiez son relevé avant de relancer ou de rembourser' });
          this.rt.toAdmins(r.tenantId, 'reward:redeem', { id: r.id });
        }
        continue;
      }
      await this.applyReward(r, await this.airtime.status(r.reference));
    }
    return list.length;
  }

  async retryReward(admin: AuthUser, id: string) {
    const r = await this.ds.getRepository(RewardRedemption).findOneBy({ id });
    if (!r) throw new NotFoundException();
    if (admin.role !== UserRole.SUPERADMIN && admin.tenantId !== r.tenantId) throw new ForbiddenException();
    if (r.status !== 'pending') throw new BadRequestException('Seule une demande à traiter peut être relancée');
    return this.sendReward(id);
  }

  async adminRedemptions(admin: AuthUser, status?: string, tenantId?: string) {
    const tid = scopeTenant(admin, tenantId);
    return this.ds.getRepository(RewardRedemption).find({ where: { ...(tid && { tenantId: tid }), ...(status && { status }) }, order: { createdAt: 'DESC' }, take: 200 });
  }

  async processRedemption(admin: AuthUser, id: string, body: { status: 'sent' | 'rejected'; reference?: string }) {
    const r = await this.ds.getRepository(RewardRedemption).findOneBy({ id });
    if (!r) throw new NotFoundException();
    if (admin.role !== UserRole.SUPERADMIN && admin.tenantId !== r.tenantId) throw new ForbiddenException();
    if (!['sent', 'rejected'].includes(body.status)) throw new BadRequestException('Décision invalide');
    await this.ds.transaction(async (m) => {
      const res = await m.update(RewardRedemption, { id, status: 'pending' }, { status: body.status, reference: body.reference?.slice(0, 120) ?? null, processedAt: new Date() });
      if (!res.affected) throw new BadRequestException('Déjà traitée');
      if (body.status === 'rejected') await m.increment(User, { id: r.userId }, 'loyaltyPoints', r.points);
    });
    if (body.status === 'sent') {
      const t = await this.tenants.byId(r.tenantId);
      await this.notifications.sendSms(r.phone, `${t.branding.appName} : votre récompense « ${r.label} » a été envoyée. Merci de votre fidélité !`).catch(() => undefined);
    }
    return this.ds.getRepository(RewardRedemption).findOneByOrFail({ id });
  }

  // ----------------------------------------------- partage des bénéfices
  /**
   * Score = courses terminées × facteur de qualité (note ≥ 4,8 : ×1,3 ; ≥ 4,5 : ×1,15 ; < 4 : ×0,5).
   * Les chauffeurs sous le minimum de courses ne participent pas. Arrondi à la centaine inférieure.
   */
  async previewProfitShare(admin: AuthUser, dto: ProfitShareDto, tenantId?: string) {
    const tid = scopeTenant(admin, tenantId) ?? admin.tenantId;
    if (!tid) throw new BadRequestException('Marque requise');
    await this.enabled(tid, 'driverFinance');
    if (dto.periodEnd < dto.periodStart) throw new BadRequestException('Période invalide');
    const rows: { driverId: string; n: string }[] = await this.ds.getRepository(Ride).createQueryBuilder('r').select('r.driverId', 'driverId').addSelect('COUNT(*)', 'n')
      .where('r.tenantId = :tid AND r.status = :st AND r.completedAt BETWEEN :a AND :b', { tid, st: RideStatus.COMPLETED, a: `${dto.periodStart}T00:00:00Z`, b: `${dto.periodEnd}T23:59:59Z` })
      .groupBy('r.driverId').getRawMany();
    const eligible = rows.filter((r) => r.driverId && Number(r.n) >= dto.minRides);
    const drivers = eligible.length ? await this.ds.getRepository(Driver).find({ where: { id: In(eligible.map((e) => e.driverId)) }, relations: { user: true } }) : [];
    const scored = eligible.map((e) => {
      const d = drivers.find((x) => x.id === e.driverId);
      const rating = d?.user?.rating ?? 5;
      const factor = rating >= 4.8 ? 1.3 : rating >= 4.5 ? 1.15 : rating < 4 ? 0.5 : 1;
      return { driverId: e.driverId, name: `${d?.user?.firstName ?? ''} ${d?.user?.lastName ?? ''}`.trim(), rides: Number(e.n), rating, score: Math.round(Number(e.n) * factor * 100) / 100, amount: 0 };
    });
    const total = scored.reduce((a, x) => a + x.score, 0);
    for (const s of scored) s.amount = total ? Math.floor((dto.pool * s.score) / total / 100) * 100 : 0;
    scored.sort((a, b) => b.amount - a.amount);
    return this.ds.getRepository(ProfitShareRun).save({ tenantId: tid, periodStart: dto.periodStart, periodEnd: dto.periodEnd, pool: dto.pool, minRides: dto.minRides, allocations: scored, createdBy: admin.sub });
  }

  async distributeProfitShare(admin: AuthUser, id: string) {
    const run = await this.ds.getRepository(ProfitShareRun).findOneBy({ id });
    if (!run) throw new NotFoundException();
    if (admin.role !== UserRole.SUPERADMIN && admin.tenantId !== run.tenantId) throw new ForbiddenException();
    await this.ds.transaction(async (m) => {
      const res = await m.update(ProfitShareRun, { id, status: 'preview' }, { status: 'distributed', distributedAt: new Date() });
      if (!res.affected) throw new BadRequestException('Déjà distribué');
      for (const a of run.allocations) {
        if (a.amount > 0) await this.wallet.apply(run.tenantId, a.driverId, WalletTxType.PROFIT_SHARE, a.amount, { note: `Partage des bénéfices ${run.periodStart} → ${run.periodEnd}`, createdBy: admin.sub }, m);
      }
    });
    for (const a of run.allocations) if (a.amount > 0) this.rt.toDriver(a.driverId, 'profit:share', { amount: a.amount });
    return this.ds.getRepository(ProfitShareRun).findOneByOrFail({ id });
  }

  async listProfitShares(admin: AuthUser, tenantId?: string) {
    const tid = scopeTenant(admin, tenantId);
    return this.ds.getRepository(ProfitShareRun).find({ where: tid ? { tenantId: tid } : {}, order: { createdAt: 'DESC' }, take: 24 });
  }

  async myProfitShares(user: AuthUser) {
    const runs = await this.ds.getRepository(ProfitShareRun).find({ where: { tenantId: user.tenantId!, status: 'distributed' }, order: { createdAt: 'DESC' }, take: 12 });
    return runs.map((r) => ({ period: `${r.periodStart} → ${r.periodEnd}`, pool: r.pool, mine: r.allocations.find((a) => a.driverId === user.driverId)?.amount ?? 0, beneficiaries: r.allocations.filter((a) => a.amount > 0).length }));
  }
}

@ApiTags('community')
@ApiBearerAuth()
@Controller()
export class CommunityController {
  constructor(private readonly svc: CommunityService) {}

  @Roles(UserRole.DRIVER) @Get('driver/tontines') tontines(@CurrentUser() u: AuthUser) {
    return this.svc.tontines(u);
  }
  @Roles(UserRole.DRIVER) @Post('driver/tontines') createTontine(@CurrentUser() u: AuthUser, @Body() dto: TontineDto) {
    return this.svc.createTontine(u, dto);
  }
  @Roles(UserRole.DRIVER) @Post('driver/tontines/:id/join') join(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.joinTontine(u, id);
  }
  @Roles(UserRole.DRIVER) @Post('driver/tontines/:id/start') start(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.startTontine(u, id);
  }
  @Roles(UserRole.DRIVER) @Get('driver/leases') leases(@CurrentUser() u: AuthUser) {
    return this.svc.myLeases(u);
  }
  @Roles(UserRole.DRIVER) @Get('driver/profit-shares') shares(@CurrentUser() u: AuthUser) {
    return this.svc.myProfitShares(u);
  }
  @Get('me/rewards') rewards(@CurrentUser() u: AuthUser) {
    return this.svc.rewards(u);
  }
  @Post('me/rewards/:id/redeem') redeem(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: { phone?: string }) {
    return this.svc.redeem(u, id, body?.phone);
  }
  @Roles(UserRole.ADMIN, UserRole.SUPPORT) @Permissions('payouts.read') @Get('admin/reward-redemptions') redemptions(@CurrentUser() u: AuthUser, @Query('status') status?: string, @Query('tenantId') t?: string) {
    return this.svc.adminRedemptions(u, status, t);
  }
  @Roles(UserRole.ADMIN) @Permissions('payouts.process') @Post('admin/reward-redemptions/:id/retry') retryReward(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.retryReward(u, id);
  }
  @Roles(UserRole.ADMIN) @Permissions('payouts.process') @Post('admin/reward-redemptions/:id') process(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: any) {
    return this.svc.processRedemption(u, id, body);
  }
  @Roles(UserRole.ADMIN) @Permissions('profitshares.manage') @Get('admin/profit-shares') listShares(@CurrentUser() u: AuthUser, @Query('tenantId') t?: string) {
    return this.svc.listProfitShares(u, t);
  }
  @Roles(UserRole.ADMIN) @Permissions('profitshares.manage') @Post('admin/profit-shares') preview(@CurrentUser() u: AuthUser, @Body() dto: ProfitShareDto, @Query('tenantId') t?: string) {
    return this.svc.previewProfitShare(u, dto, t);
  }
  @Roles(UserRole.ADMIN) @Permissions('profitshares.manage') @Post('admin/profit-shares/:id/distribute') distribute(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.distributeProfitShare(u, id);
  }
}


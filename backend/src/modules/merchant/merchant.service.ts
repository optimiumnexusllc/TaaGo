import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, IsNull, MoreThan } from 'typeorm';
import { AuthUser } from '../../common/auth';
import { normalizePhone } from '../../common/util';
import { MerchantAdvance, MerchantPayout, MerchantTransaction, Ride, RideStatus, Tenant, User, WalletTxType } from '../../database/entities';
import { ConfigService } from '@nestjs/config';
import { NotificationsService } from '../notifications/notifications.service';
import { PaymentsService } from '../payments/payments.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { TenantsService } from '../tenants/tenants.service';
import { WalletService } from '../wallet/wallet.service';

/**
 * Paiement à la livraison (contre-remboursement).
 * - Le commerçant (l'expéditeur) fixe le montant à encaisser auprès du destinataire.
 * - Le livreur l'encaisse en espèces à la remise : son portefeuille est débité du montant
 *   (il le détient pour le compte du commerçant et le reverse par recharge mobile money).
 * - Le commerçant est crédité du montant moins les frais (Tenant.codFeeBps, minimum codFeeMin),
 *   puis demande un reversement vers son compte mobile money, traité par l'équipe.
 * Toutes les écritures sont dans une seule transaction et ne peuvent pas être rejouées.
 */
@Injectable()
export class MerchantService {
  private readonly log = new Logger('Merchant');

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly wallet: WalletService,
    private readonly tenants: TenantsService,
    private readonly rt: RealtimeGateway,
    private readonly notifications: NotificationsService,
    private readonly payments: PaymentsService,
    private readonly cfg: ConfigService,
  ) {}

  static fee(tenant: Tenant, amount: number) {
    return Math.min(amount, Math.max(tenant.codFeeMin ?? 0, Math.round((amount * (tenant.codFeeBps ?? 0)) / 10_000)));
  }

  /** Écriture signée au journal du commerçant, solde verrouillé */
  private async move(m: EntityManager, tenantId: string, userId: string, type: MerchantTransaction['type'], amount: number, extra: Partial<MerchantTransaction> = {}, allowNegative = false) {
    const u = await m.findOneOrFail(User, { where: { id: userId }, lock: { mode: 'pessimistic_write' } });
    if (amount < 0 && !allowNegative && u.merchantBalance + amount < 0) throw new BadRequestException('Solde insuffisant');
    u.merchantBalance += amount;
    await m.update(User, { id: u.id }, { merchantBalance: u.merchantBalance });
    await m.save(m.create(MerchantTransaction, { tenantId, userId, type, amount, balanceAfter: u.merchantBalance, ...extra }));
    return u.merchantBalance;
  }

  /** Encaissement à la remise du colis (appelé une fois la course terminée) */
  async collect(ride: Ride) {
    if (!ride.codAmount || !ride.driverId) return;
    const tenant = await this.tenants.byId(ride.tenantId);
    const fee = MerchantService.fee(tenant, ride.codAmount);
    const merchantId = ride.merchantId ?? ride.passengerId;
    const done = await this.ds.transaction(async (m) => {
      // garde contre le rejeu : une seule fois par course
      const res = await m.update(Ride, { id: ride.id, codCollectedAt: IsNull() }, { codCollectedAt: new Date() });
      if (!res.affected) return false;
      await this.wallet.apply(ride.tenantId, ride.driverId!, WalletTxType.COD_COLLECTED, -ride.codAmount!, { rideId: ride.id, note: 'Contre-remboursement encaissé (à reverser)' }, m);
      await this.move(m, ride.tenantId, merchantId, 'cod', ride.codAmount!, { rideId: ride.id, note: `Encaissé auprès de ${ride.recipientName ?? 'votre client'}` });
      if (fee) await this.move(m, ride.tenantId, merchantId, 'fee', -fee, { rideId: ride.id, note: 'Frais de contre-remboursement' });
      await this.repayAdvances(m, ride.tenantId, merchantId, ride.codAmount! - fee);
      return true;
    });
    if (!done) return;
    this.rt.toUser(merchantId, 'merchant:credited', { rideId: ride.id, amount: ride.codAmount - fee });
    const u = await this.ds.getRepository(User).findOneBy({ id: merchantId });
    await this.notifications.push(u?.pushToken, 'Paiement encaissé', `${ride.codAmount - fee} ${tenant.currency} crédités sur votre solde commerçant`, { rideId: ride.id });
  }

  /**
   * Course couverte par une avance annulée (ou sans chauffeur) : l'argent attendu n'arrivera pas,
   * la part avancée sur ce colis est reprise sur le solde du commerçant (qui peut devenir négatif :
   * il bloque alors les reversements jusqu'aux prochains encaissements).
   */
  async onRideCancelled(ride: Ride) {
    if (!ride.codAmount || ride.codCollectedAt) return;
    const merchantId = ride.merchantId ?? ride.passengerId;
    const tenant = await this.tenants.byId(ride.tenantId);
    await this.ds.transaction(async (m) => {
      const advances = await m.find(MerchantAdvance, { where: { merchantId, status: 'open' }, lock: { mode: 'pessimistic_write' } });
      const a = advances.find((x) => x.rideIds.includes(ride.id));
      if (!a) return;
      const share = Math.min(a.outstanding, Math.round((ride.codAmount! * tenant.advanceMaxBps) / 10_000));
      a.rideIds = a.rideIds.filter((id) => id !== ride.id);
      if (share > 0) {
        a.outstanding -= share;
        await this.move(m, ride.tenantId, merchantId, 'advance_repay', -share, { rideId: ride.id, note: 'Colis annulé : reprise de l’avance' }, true);
      }
      if (!a.outstanding) Object.assign(a, { status: 'settled', settledAt: new Date() });
      await m.save(a);
    });
  }

  /** Remboursement des avances, prélevé sur chaque encaissement (au plus le montant encaissé) */
  private async repayAdvances(m: EntityManager, tenantId: string, merchantId: string, available: number) {
    const open = await m.find(MerchantAdvance, { where: { merchantId, status: 'open' }, order: { createdAt: 'ASC' }, lock: { mode: 'pessimistic_write' } });
    for (const a of open) {
      if (available <= 0) break;
      const pay = Math.min(a.outstanding, available);
      available -= pay;
      a.outstanding -= pay;
      if (!a.outstanding) Object.assign(a, { status: 'settled', settledAt: new Date() });
      await m.save(a);
      await this.move(m, tenantId, merchantId, 'advance_repay', -pay, { note: 'Remboursement d’avance' }, true);
    }
  }

  /**
   * Avance de trésorerie : jusqu'à `advanceMaxBps` des contre-remboursements EN ROUTE (colis acceptés,
   * pas encore encaissés, de moins de 48 h), réservée aux commerçants ayant déjà 5 encaissements réussis.
   */
  async advanceQuote(user: AuthUser) {
    const tenant = await this.tenants.byId(user.tenantId!);
    const history = await this.ds.getRepository(MerchantTransaction).count({ where: { userId: user.sub, type: 'cod' } });
    const inTransit = await this.ds.getRepository(Ride).find({
      where: [
        { passengerId: user.sub, merchantId: IsNull(), codCollectedAt: IsNull(), status: In([RideStatus.ACCEPTED, RideStatus.ARRIVED, RideStatus.IN_PROGRESS]), createdAt: MoreThan(new Date(Date.now() - 48 * 3600_000)) },
        { merchantId: user.sub, codCollectedAt: IsNull(), status: In([RideStatus.ACCEPTED, RideStatus.ARRIVED, RideStatus.IN_PROGRESS]), createdAt: MoreThan(new Date(Date.now() - 48 * 3600_000)) },
      ],
    });
    const covered = new Set((await this.ds.getRepository(MerchantAdvance).find({ where: { merchantId: user.sub } })).flatMap((a) => a.rideIds));
    const rides = inTransit.filter((r) => r.codAmount && !covered.has(r.id));
    const base = rides.reduce((a, r) => a + r.codAmount!, 0);
    const max = Math.floor((base * tenant.advanceMaxBps) / 10_000 / 100) * 100;
    const outstanding = (await this.ds.getRepository(MerchantAdvance).find({ where: { merchantId: user.sub, status: 'open' } })).reduce((a, x) => a + x.outstanding, 0);
    return { eligible: history >= 5 && max >= 1000 && outstanding === 0, history, inTransit: base, max, feeBps: tenant.advanceFeeBps, outstanding, rideIds: rides.map((r) => r.id) };
  }

  async requestAdvance(user: AuthUser, amount?: number) {
    const tenant = await this.tenants.byId(user.tenantId!);
    if (!TenantsService.features(tenant).saleLinks) throw new BadRequestException('Service non disponible');
    const q = await this.advanceQuote(user);
    if (q.history < 5) throw new BadRequestException({ message: 'Avance disponible après 5 paiements à la livraison réussis', code: 'ADVANCE_HISTORY' });
    if (q.outstanding) throw new BadRequestException({ message: 'Une avance est déjà en cours de remboursement', code: 'ADVANCE_OPEN' });
    const want = Math.min(amount ?? q.max, q.max);
    if (want < 1000) throw new BadRequestException({ message: 'Pas assez de colis en route pour une avance', code: 'ADVANCE_TOO_LOW' });
    const fee = Math.max(100, Math.round((want * tenant.advanceFeeBps) / 10_000));
    return this.ds.transaction(async (m) => {
      // verrou du commerçant puis nouvelle vérification : deux demandes simultanées ne donnent qu'une avance
      await m.findOne(User, { where: { id: user.sub }, lock: { mode: 'pessimistic_write' } });
      const open = await m.count(MerchantAdvance, { where: { merchantId: user.sub, status: 'open' } });
      if (open) throw new BadRequestException({ message: 'Une avance est déjà en cours de remboursement', code: 'ADVANCE_OPEN' });
      const a = await m.save(m.create(MerchantAdvance, { tenantId: tenant.id, merchantId: user.sub, amount: want, fee, outstanding: want, rideIds: q.rideIds }));
      await this.move(m, tenant.id, user.sub, 'advance', want, { note: `Avance sur ${q.rideIds.length} colis en route` });
      await this.move(m, tenant.id, user.sub, 'advance_fee', -fee, { note: 'Frais d’avance' }, true);
      return a;
    });
  }

  async summary(user: AuthUser) {
    const u = await this.ds.getRepository(User).findOneByOrFail({ id: user.sub });
    const [transactions, payouts] = await Promise.all([
      this.ds.getRepository(MerchantTransaction).find({ where: { userId: u.id }, order: { createdAt: 'DESC' }, take: 50 }),
      this.ds.getRepository(MerchantPayout).find({ where: { userId: u.id }, order: { createdAt: 'DESC' }, take: 20 }),
    ]);
    const tenant = await this.tenants.byId(u.tenantId!);
    return { balance: u.merchantBalance, currency: tenant.currency, feeBps: tenant.codFeeBps, feeMin: tenant.codFeeMin, transactions, payouts };
  }

  async requestPayout(user: AuthUser, dto: { amount: number; method: string; phone: string }) {
    const tenant = await this.tenants.byId(user.tenantId!);
    if (!TenantsService.features(tenant).cashOnDelivery) throw new BadRequestException('Service non disponible');
    if (!Number.isInteger(dto.amount) || dto.amount < 1000) throw new BadRequestException('Montant minimum : 1 000');
    if (!tenant.paymentProviders.some((p) => p.method === dto.method && p.enabled && dto.method !== 'cash')) throw new BadRequestException('Moyen de reversement non proposé');
    let phone: string;
    try {
      phone = normalizePhone(dto.phone, tenant.phonePrefix);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    const payout = await this.ds.transaction(async (m) => {
      // verrou du commerçant : la limite de 3 demandes ouvertes tient même avec des requêtes simultanées
      await m.findOne(User, { where: { id: user.sub }, lock: { mode: 'pessimistic_write' } });
      const open = await m.count(MerchantPayout, { where: { userId: user.sub, status: In(['pending', 'processing']) } });
      if (open >= 3) throw new BadRequestException('3 demandes de reversement en attente maximum');
      const p = await m.save(m.create(MerchantPayout, { tenantId: tenant.id, userId: user.sub, amount: dto.amount, method: dto.method, phone }));
      // montant retenu immédiatement : il ne peut plus être demandé deux fois
      await this.move(m, tenant.id, user.sub, 'payout', -dto.amount, { payoutId: p.id, note: `Reversement ${dto.method}` });
      return p;
    });
    this.rt.toAdmins(tenant.id, 'merchant:payout', { payoutId: payout.id });
    // envoi automatique immédiat (dans les plafonds) ; sinon l'équipe valide
    await this.sendAuto(payout.id);
    return this.ds.getRepository(MerchantPayout).findOneByOrFail({ id: payout.id });
  }

  /** Référence transmise à l'opérateur : une par tentative, recalculable pour le rapprochement */
  static ref(p: MerchantPayout) {
    return `MP${p.id.replace(/-/g, '').slice(0, 14).toUpperCase()}A${p.attempts}`;
  }

  /**
   * Envoi automatique d'un reversement. Garde-fous : plafond par envoi et par jour (AUTO_PAYOUT_MAX,
   * AUTO_PAYOUT_DAILY_MAX), réservation atomique (jamais deux envois simultanés), un envoi incertain
   * reste « en cours » jusqu'à confirmation par l'opérateur. `force` : décision de l'équipe au-delà du plafond.
   */
  async sendAuto(id: string, force = false) {
    const repo = this.ds.getRepository(MerchantPayout);
    const p = await repo.findOneBy({ id });
    if (!p || p.status !== 'pending') return p;
    const tenant = await this.tenants.byId(p.tenantId);
    const max = this.cfg.get<number>('payments.autoPayoutMax') ?? 0;
    const dailyMax = this.cfg.get<number>('payments.autoPayoutDailyMax') ?? 0;
    if (!force && p.amount > max) return this.toTeam(p, `Au-delà du plafond d'envoi automatique (${max}) : validation par l'équipe`);
    if (!(await this.payments.payoutProviderFor(tenant, p.method))) return this.toTeam(p, 'Envoi automatique non configuré pour ce moyen de paiement');
    // plafond du jour et réservation sous le verrou du commerçant : des envois simultanés ne le dépassent pas
    const claimed = await this.ds.transaction(async (m) => {
      await m.findOne(User, { where: { id: p.userId }, lock: { mode: 'pessimistic_write' } });
      if (!force) {
        const since = new Date();
        since.setUTCHours(0, 0, 0, 0);
        const { sum } = await m.createQueryBuilder(MerchantPayout, 'p').select('COALESCE(SUM(p.amount), 0)', 'sum')
          .where('p.userId = :u AND p.auto = true AND p.status IN (:...s) AND p.processedAt >= :d', { u: p.userId, s: ['paid', 'processing'], d: since }).getRawOne();
        if (Number(sum) + p.amount > dailyMax) return 'team' as const;
      }
      const claim = await m.update(MerchantPayout, { id: p.id, status: 'pending' }, { status: 'processing', auto: true, attempts: p.attempts + 1, processedAt: new Date(), failureReason: null });
      return claim.affected ? m.findOneByOrFail(MerchantPayout, { id }) : null;
    });
    if (claimed === 'team') return this.toTeam(p, "Plafond journalier d'envois automatiques atteint pour ce commerçant : validation par l'équipe");
    if (!claimed) return repo.findOneBy({ id });
    const { provider, result } = await this.payments.sendPayout(tenant, { method: p.method, amount: p.amount, phone: p.phone, reference: MerchantService.ref(claimed) });
    // la référence de l'opérateur sert au rapprochement d'un envoi resté « en cours »
    await repo.update({ id: p.id }, { provider, providerRef: result.providerRef ?? null });
    return this.applyResult(claimed, result);
  }

  private async toTeam(p: MerchantPayout, reason: string) {
    await this.ds.getRepository(MerchantPayout).update({ id: p.id }, { failureReason: reason.slice(0, 300) });
    return this.ds.getRepository(MerchantPayout).findOneBy({ id: p.id });
  }

  private async applyResult(p: MerchantPayout, r: { status: string; providerRef?: string; reason?: string }) {
    const repo = this.ds.getRepository(MerchantPayout);
    if (r.status === 'succeeded') {
      const res = await repo.update({ id: p.id, status: 'processing' }, { status: 'paid', reference: (r.providerRef ?? MerchantService.ref(p)).slice(0, 120), processedAt: new Date(), failureReason: null });
      if (res.affected) {
        const u = await this.ds.getRepository(User).findOneBy({ id: p.userId });
        await this.notifications.push(u?.pushToken, 'Reversement effectué', `${p.amount} envoyés sur votre mobile money`, { payoutId: p.id });
        if (u?.phone) await this.notifications.sendSms(u.phone, `Reversement de ${p.amount} envoyé sur ${p.phone}. Référence ${r.providerRef ?? MerchantService.ref(p)}.`).catch(() => undefined);
        this.rt.toUser(p.userId, 'merchant:payout', { payoutId: p.id, status: 'paid' });
      }
    } else if (r.status === 'failed') {
      // l'argent n'est pas parti : la demande revient à l'équipe (relance ou refus avec restitution)
      await repo.update({ id: p.id, status: 'processing' }, { status: 'pending', failureReason: `Envoi automatique refusé : ${r.reason ?? 'erreur opérateur'}`.slice(0, 300) });
      this.rt.toAdmins(p.tenantId, 'merchant:payout', { payoutId: p.id });
    }
    return repo.findOneBy({ id: p.id });
  }

  /** Rapprochement des envois « en cours » (planificateur) */
  async reconcilePayouts() {
    const list = await this.ds.getRepository(MerchantPayout).find({ where: { status: 'processing' }, take: 100 });
    for (const p of list) {
      const tenant = await this.tenants.byId(p.tenantId);
      const r = await this.payments.payoutStatus(p.provider ?? '', { reference: MerchantService.ref(p), providerRef: p.providerRef, tenant });
      if (r.status === 'processing' && p.processedAt && Date.now() - p.processedAt.getTime() > 24 * 3600_000 && !p.failureReason) {
        await this.ds.getRepository(MerchantPayout).update({ id: p.id }, { failureReason: 'Confirmation de l\'opérateur en attente depuis 24 h : vérifier son relevé' });
      }
      await this.applyResult(p, r);
    }
    return list.length;
  }

  // -------------------------------------------------------------- back-office
  list(tenantId: string | undefined, status?: string) {
    return this.ds.getRepository(MerchantPayout).find({
      where: { ...(tenantId && { tenantId }), ...(status && { status: status as any }) },
      order: { createdAt: 'DESC' },
      take: 200,
    });
  }

  async retry(admin: AuthUser, id: string) {
    const p = await this.ds.getRepository(MerchantPayout).findOneBy({ id });
    if (!p) throw new NotFoundException();
    if (admin.role !== 'superadmin' && admin.tenantId !== p.tenantId) throw new ForbiddenException();
    if (p.status !== 'pending') throw new BadRequestException('Seule une demande à traiter peut être relancée');
    return this.sendAuto(id, true);
  }

  async process(admin: AuthUser, id: string, body: { status: 'paid' | 'rejected'; reference: string }) {
    if (!['paid', 'rejected'].includes(body.status)) throw new BadRequestException('Décision invalide');
    if (!body.reference?.trim()) throw new BadRequestException(body.status === 'paid' ? 'Référence de la transaction mobile money requise' : 'Motif du refus requis');
    const p = await this.ds.getRepository(MerchantPayout).findOneBy({ id });
    if (!p) throw new NotFoundException();
    if (admin.role !== 'superadmin' && admin.tenantId !== p.tenantId) throw new ForbiddenException();
    await this.ds.transaction(async (m) => {
      const res = await m.update(MerchantPayout, { id, status: 'pending' }, { status: body.status, reference: body.reference.trim().slice(0, 120), processedBy: admin.sub, processedAt: new Date() });
      if (!res.affected) throw new BadRequestException('Demande déjà traitée');
      if (body.status === 'rejected') await this.move(m, p.tenantId, p.userId, 'payout_reversal', p.amount, { payoutId: p.id, note: `Reversement refusé : ${body.reference.trim()}` });
    });
    const u = await this.ds.getRepository(User).findOneBy({ id: p.userId });
    await this.notifications.push(u?.pushToken, body.status === 'paid' ? 'Reversement effectué' : 'Reversement refusé', body.status === 'paid' ? `${p.amount} envoyés sur votre mobile money` : 'Consultez le motif dans l’application', { payoutId: p.id });
    this.rt.toUser(p.userId, 'merchant:payout', { payoutId: p.id, status: body.status });
    return this.ds.getRepository(MerchantPayout).findOneByOrFail({ id });
  }
}

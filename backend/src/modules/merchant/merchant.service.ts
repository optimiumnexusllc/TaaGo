import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { AuthUser } from '../../common/auth';
import { normalizePhone } from '../../common/util';
import { MerchantPayout, MerchantTransaction, Ride, Tenant, User, WalletTxType } from '../../database/entities';
import { NotificationsService } from '../notifications/notifications.service';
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
  ) {}

  static fee(tenant: Tenant, amount: number) {
    return Math.min(amount, Math.max(tenant.codFeeMin ?? 0, Math.round((amount * (tenant.codFeeBps ?? 0)) / 10_000)));
  }

  /** Écriture signée au journal du commerçant, solde verrouillé */
  private async move(m: EntityManager, tenantId: string, userId: string, type: MerchantTransaction['type'], amount: number, extra: Partial<MerchantTransaction> = {}) {
    const u = await m.findOneOrFail(User, { where: { id: userId }, lock: { mode: 'pessimistic_write' } });
    if (amount < 0 && u.merchantBalance + amount < 0) throw new BadRequestException('Solde insuffisant');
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
    const done = await this.ds.transaction(async (m) => {
      // garde contre le rejeu : une seule fois par course
      const res = await m.update(Ride, { id: ride.id, codCollectedAt: IsNull() }, { codCollectedAt: new Date() });
      if (!res.affected) return false;
      await this.wallet.apply(ride.tenantId, ride.driverId!, WalletTxType.COD_COLLECTED, -ride.codAmount!, { rideId: ride.id, note: 'Contre-remboursement encaissé (à reverser)' }, m);
      await this.move(m, ride.tenantId, ride.passengerId, 'cod', ride.codAmount!, { rideId: ride.id, note: `Encaissé auprès de ${ride.recipientName ?? 'votre client'}` });
      if (fee) await this.move(m, ride.tenantId, ride.passengerId, 'fee', -fee, { rideId: ride.id, note: 'Frais de contre-remboursement' });
      return true;
    });
    if (!done) return;
    this.rt.toUser(ride.passengerId, 'merchant:credited', { rideId: ride.id, amount: ride.codAmount - fee });
    const u = await this.ds.getRepository(User).findOneBy({ id: ride.passengerId });
    await this.notifications.push(u?.pushToken, 'Paiement encaissé', `${ride.codAmount - fee} ${tenant.currency} crédités sur votre solde commerçant`, { rideId: ride.id });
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
    const phone = normalizePhone(dto.phone, tenant.phonePrefix);
    const open = await this.ds.getRepository(MerchantPayout).count({ where: { userId: user.sub, status: 'pending' } });
    if (open >= 3) throw new BadRequestException('3 demandes de reversement en attente maximum');
    const payout = await this.ds.transaction(async (m) => {
      const p = await m.save(m.create(MerchantPayout, { tenantId: tenant.id, userId: user.sub, amount: dto.amount, method: dto.method, phone }));
      // montant retenu immédiatement : il ne peut plus être demandé deux fois
      await this.move(m, tenant.id, user.sub, 'payout', -dto.amount, { payoutId: p.id, note: `Reversement ${dto.method}` });
      return p;
    });
    this.rt.toAdmins(tenant.id, 'merchant:payout', { payoutId: payout.id });
    return payout;
  }

  // -------------------------------------------------------------- back-office
  list(tenantId: string | undefined, status?: string) {
    return this.ds.getRepository(MerchantPayout).find({
      where: { ...(tenantId && { tenantId }), ...(status && { status: status as any }) },
      order: { createdAt: 'DESC' },
      take: 200,
    });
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
    await this.notifications.push(u?.pushToken, body.status === 'paid' ? 'Reversement effectué' : 'Reversement refusé', body.status === 'paid' ? `${p.amount} envoyés sur ${p.phone}` : body.reference.trim(), {});
    this.rt.toUser(p.userId, 'merchant:payout', { payoutId: p.id, status: body.status });
    return this.ds.getRepository(MerchantPayout).findOneByOrFail({ id });
  }
}

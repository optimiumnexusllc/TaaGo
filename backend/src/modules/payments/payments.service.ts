import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { reference } from '../../common/util';
import {
  Driver,
  Payment,
  PaymentMethod,
  PaymentStatus,
  Ride,
  Tenant,
  User,
  WalletTxType,
} from '../../database/entities';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { TenantsService } from '../tenants/tenants.service';
import { WalletService } from '../wallet/wallet.service';
import { CashProvider } from './providers/cash.provider';
import { AirtelMoneyProvider } from './providers/airtel-money.provider';
import { CinetPayProvider } from './providers/cinetpay.provider';
import { MockProvider } from './providers/mock.provider';
import { OrangeMoneyProvider } from './providers/orange-money.provider';
import { PaymentProvider } from './providers/provider';
import { WaveProvider } from './providers/wave.provider';

/**
 * Orchestration des paiements. Chaque marque (tenant) choisit, pour chaque moyen
 * de paiement, le fournisseur qui le traite (Tenant.paymentProviders) :
 *   orange_money → 'cinetpay' (agrégateur) ou 'orange_money' (contrat direct)
 *   wave         → 'wave' ou 'cinetpay'
 *   moov_money   → 'cinetpay'
 *   mtn_momo / airtel_money / mpesa / card → 'cinetpay' ou un nouveau fournisseur
 * Ajouter un pays = ajouter (si besoin) une classe PaymentProvider + la déclarer ici.
 */
@Injectable()
export class PaymentsService {
  private readonly log = new Logger('Payments');
  private readonly providers = new Map<string, PaymentProvider>();

  constructor(
    @InjectRepository(Payment) private readonly payments: Repository<Payment>,
    @InjectRepository(Ride) private readonly rides: Repository<Ride>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Driver) private readonly drivers: Repository<Driver>,
    @InjectDataSource() private readonly ds: DataSource,
    private readonly cfg: ConfigService,
    private readonly tenants: TenantsService,
    private readonly wallet: WalletService,
    private readonly rt: RealtimeGateway,
  ) {
    const p = cfg.get('payments');
    this.register(new CashProvider());
    this.register(new CinetPayProvider(p.cinetpay));
    this.register(new WaveProvider(p.wave));
    this.register(new OrangeMoneyProvider(p.orangeMoney));
    this.register(new AirtelMoneyProvider(p.airtelMoney));
    if (p.mockEnabled) this.register(new MockProvider(cfg.get('publicUrl')!));
  }

  private register(p: PaymentProvider) {
    this.providers.set(p.name, p);
  }

  providerFor(tenant: Tenant, method: PaymentMethod): PaymentProvider {
    if (method === PaymentMethod.CASH) return this.providers.get('cash')!;
    const conf = tenant.paymentProviders.find((x) => x.method === method && x.enabled);
    if (!conf) throw new BadRequestException(`Moyen de paiement non disponible : ${method}`);
    const name = this.cfg.get('payments.mockEnabled') ? 'mock' : conf.provider;
    const provider = this.providers.get(name);
    if (!provider) throw new BadRequestException(`Fournisseur non configuré : ${name}`);
    return provider;
  }

  assertMethodAllowed(tenant: Tenant, method: PaymentMethod) {
    if (method === PaymentMethod.CASH) {
      if (!tenant.paymentProviders.some((p) => p.method === PaymentMethod.CASH && p.enabled)) {
        throw new BadRequestException('Paiement en espèces non disponible');
      }
      return;
    }
    this.providerFor(tenant, method);
  }

  private urls(ref: string) {
    const base = this.cfg.get<string>('publicUrl');
    return {
      notifyUrl: `${base}/api/v1/payments/webhook/{provider}`,
      returnUrl: `${base}/api/v1/payments/return/${ref}`,
    };
  }

  /** Paiement d'une course terminée (mobile money / carte) */
  async initiateRidePayment(ride: Ride) {
    const tenant = await this.tenants.byId(ride.tenantId);
    const existing = await this.payments.findOne({
      where: { rideId: ride.id, purpose: 'ride', status: PaymentStatus.PENDING },
    });
    if (existing) return existing;
    const user = await this.users.findOneByOrFail({ id: ride.passengerId });
    return this.initiate(tenant, {
      purpose: 'ride',
      method: ride.paymentMethod,
      amount: ride.finalFare ?? ride.estimatedFare,
      userId: user.id,
      rideId: ride.id,
      description: `Course ${tenant.branding.appName}`,
      customer: { phone: user.phone, firstName: user.firstName, lastName: user.lastName, email: user.email },
    });
  }

  /** Pourboire payé en ligne : reversé à 100 % au chauffeur */
  async initiateTip(ride: Ride, amount: number, method: PaymentMethod) {
    const tenant = await this.tenants.byId(ride.tenantId);
    const user = await this.users.findOneByOrFail({ id: ride.passengerId });
    return this.initiate(tenant, {
      purpose: 'tip',
      method,
      amount,
      userId: user.id,
      rideId: ride.id,
      description: `Pourboire ${tenant.branding.appName}`,
      customer: { phone: user.phone, firstName: user.firstName, lastName: user.lastName },
    });
  }

  /** Rechargement du portefeuille chauffeur (pour régler ses commissions) */
  async initiateDriverTopup(tenantId: string, driverId: string, method: PaymentMethod, amount: number) {
    if (amount <= 0) throw new BadRequestException('Montant invalide');
    const tenant = await this.tenants.byId(tenantId);
    const driver = await this.drivers.findOneByOrFail({ id: driverId, tenantId });
    const user = await this.users.findOneByOrFail({ id: driver.userId });
    return this.initiate(tenant, {
      purpose: 'driver_topup',
      method,
      amount,
      userId: user.id,
      description: `Recharge ${tenant.branding.appName}`,
      customer: { phone: user.phone, firstName: user.firstName, lastName: user.lastName },
    });
  }

  /** Paiements hors course (abonnement scolaire, billet de car, colis par car…) : `refId` désigne l'objet payé */
  private static readonly handlers = new Map<string, ((p: Payment) => Promise<void>)[]>();
  static onSucceeded(purpose: string, fn: (p: Payment) => Promise<void>) {
    PaymentsService.handlers.set(purpose, [...(PaymentsService.handlers.get(purpose) ?? []), fn]);
  }

  async initiateFor(tenant: Tenant, p: { purpose: string; method: PaymentMethod; amount: number; userId: string; refId: string; description: string }) {
    if (p.amount <= 0) throw new BadRequestException('Montant invalide');
    if (p.method === PaymentMethod.CASH) throw new BadRequestException('Choisissez un moyen de paiement mobile');
    const user = await this.users.findOneByOrFail({ id: p.userId });
    return this.initiate(tenant, { ...p, customer: { phone: user.phone, firstName: user.firstName, lastName: user.lastName } });
  }

  private async initiate(
    tenant: Tenant,
    p: {
      refId?: string;
      purpose: string;
      method: PaymentMethod;
      amount: number;
      userId: string;
      rideId?: string;
      description: string;
      customer: { phone?: string; firstName?: string; lastName?: string; email?: string };
    },
  ) {
    const provider = this.providerFor(tenant, p.method);
    const ref = reference(tenant.slug.slice(0, 4).toUpperCase());
    let payment = await this.payments.save(
      this.payments.create({
        tenantId: tenant.id,
        rideId: p.rideId,
        userId: p.userId,
        purpose: p.purpose,
        refId: p.refId,
        method: p.method,
        provider: provider.name,
        amount: p.amount,
        currency: tenant.currency,
        reference: ref,
        payerPhone: p.customer.phone,
      }),
    );
    const urls = this.urls(ref);
    try {
      const r = await provider.initiate({
        payment,
        description: p.description,
        customer: p.customer,
        countryCode: tenant.countryCode,
        notifyUrl: urls.notifyUrl.replace('{provider}', provider.name),
        returnUrl: urls.returnUrl,
      });
      payment.providerRef = r.providerRef;
      payment.checkoutUrl = r.checkoutUrl;
      payment.raw = { ...(r.raw ?? {}), instructions: r.instructions };
      payment = await this.payments.save(payment);
      if (r.status === 'failed') return this.markFailed(payment, 'Refusé par le fournisseur');
      if (r.status === 'succeeded') return this.markSucceeded(payment);
    } catch (e) {
      this.log.error(`initiate ${ref}: ${(e as Error).message}`);
      return this.markFailed(payment, 'Fournisseur de paiement injoignable');
    }
    return payment;
  }

  /** Webhook : on identifie le paiement puis on REVÉRIFIE son statut auprès du fournisseur */
  async handleWebhook(providerName: string, headers: Record<string, any>, raw: Buffer, body: any) {
    const provider = this.providers.get(providerName);
    if (!provider) throw new NotFoundException();
    const parsed = await provider.parseWebhook(headers, raw, body);
    if (!parsed) throw new BadRequestException('Webhook invalide');
    if (parsed.secret !== undefined) {
      const p = await this.payments.findOne({ where: { reference: parsed.reference } });
      const expected = (p?.raw as any)?.notif_token;
      if (!p || !expected || expected !== parsed.secret) throw new BadRequestException('Webhook invalide');
    }
    return this.refresh(parsed.reference);
  }

  async refresh(ref: string) {
    const payment = await this.payments.findOne({ where: { reference: ref } });
    if (!payment) throw new NotFoundException('Paiement introuvable');
    if (payment.status !== PaymentStatus.PENDING && payment.status !== PaymentStatus.PROCESSING) return payment;
    const provider = this.providers.get(payment.provider);
    if (!provider) return payment;
    const st = await provider.checkStatus(payment);
    if (st.status === 'succeeded') return this.markSucceeded(payment);
    if (st.status === 'failed' || st.status === 'cancelled') return this.markFailed(payment, st.reason ?? 'Paiement refusé');
    return payment;
  }

  /**
   * Rapprochement : un webhook peut se perdre (réseau, panne). Toutes les 2 min,
   * les paiements en attente sont revérifiés auprès du fournisseur ; après 24 h
   * sans réponse, ils passent en échec.
   */
  async reconcile(limit = 50) {
    const pending = await this.payments
      .createQueryBuilder('p')
      .where('p.status IN (:...s)', { s: [PaymentStatus.PENDING, PaymentStatus.PROCESSING] })
      .andWhere(`p."createdAt" < now() - interval '2 minutes'`)
      .andWhere(`p.provider NOT IN ('cash', 'mock')`)
      .orderBy('p."updatedAt"', 'ASC')
      .take(limit)
      .getMany();
    let settled = 0;
    for (const p of pending) {
      if (Date.now() - p.createdAt.getTime() > 24 * 3600_000) {
        await this.markFailed(p, 'Aucune confirmation du fournisseur en 24 h');
        continue;
      }
      try {
        const r = await this.refresh(p.reference);
        if (r.status !== p.status) settled++;
        else await this.payments.update({ id: p.id }, { updatedAt: new Date() });
      } catch (e) {
        this.log.warn(`Rapprochement ${p.reference} : ${(e as Error).message}`);
      }
    }
    return { checked: pending.length, settled };
  }

  /** Utilisé par le fournisseur de test uniquement */
  async mockConfirm(ref: string, success: boolean) {
    if (!this.cfg.get('payments.mockEnabled')) throw new NotFoundException();
    const payment = await this.payments.findOneByOrFail({ reference: ref });
    if (payment.status !== PaymentStatus.PENDING) return payment;
    return success ? this.markSucceeded(payment) : this.markFailed(payment, 'Refus simulé');
  }

  private async markSucceeded(payment: Payment) {
    // transition atomique pending → succeeded (protège contre les doubles webhooks)
    const res = await this.payments
      .createQueryBuilder()
      .update(Payment)
      .set({ status: PaymentStatus.SUCCEEDED })
      .where('id = :id AND status IN (:...s)', { id: payment.id, s: [PaymentStatus.PENDING, PaymentStatus.PROCESSING] })
      .execute();
    payment.status = PaymentStatus.SUCCEEDED;
    if (!res.affected) return payment;
    const tenant = await this.tenants.byId(payment.tenantId);

    if (payment.purpose === 'ride' && payment.rideId) {
      await this.rides.update({ id: payment.rideId }, { paymentStatus: PaymentStatus.SUCCEEDED });
      const ride = await this.wallet.settleRide(tenant, payment.rideId);
      this.rt.toUser(ride.passengerId, 'payment:update', { rideId: ride.id, status: 'succeeded' });
      if (ride.driverId) this.rt.toDriver(ride.driverId, 'payment:update', { rideId: ride.id, status: 'succeeded' });
    }
    if (payment.purpose === 'tip' && payment.rideId) {
      const ride = await this.rides.findOneByOrFail({ id: payment.rideId });
      await this.rides.update({ id: ride.id }, { tip: payment.amount });
      if (ride.driverId) {
        await this.wallet.apply(tenant.id, ride.driverId, WalletTxType.TIP, payment.amount, { rideId: ride.id, paymentId: payment.id, note: 'Pourboire' });
        this.rt.toDriver(ride.driverId, 'tip:received', { rideId: ride.id, amount: payment.amount });
      }
    }
    for (const h of PaymentsService.handlers.get(payment.purpose) ?? []) {
      await h(payment).catch((e) => this.log.error(`${payment.purpose} ${payment.reference}: ${(e as Error).message}`));
    }
    if (payment.purpose === 'driver_topup') {
      const driver = await this.drivers.findOneByOrFail({ userId: payment.userId, tenantId: payment.tenantId });
      await this.wallet.apply(tenant.id, driver.id, WalletTxType.TOPUP, payment.amount, {
        paymentId: payment.id,
        note: `Recharge ${payment.method}`,
      });
      this.rt.toDriver(driver.id, 'wallet:update', { paymentId: payment.id });
    }
    return payment;
  }

  private async markFailed(payment: Payment, reason: string) {
    payment.status = PaymentStatus.FAILED;
    payment.failureReason = reason;
    await this.payments.save(payment);
    if (payment.purpose === 'ride' && payment.rideId) {
      await this.rides.update({ id: payment.rideId }, { paymentStatus: PaymentStatus.FAILED });
      this.rt.toUser(payment.userId, 'payment:update', { rideId: payment.rideId, status: 'failed', reason });
    }
    return payment;
  }

  /** Le passager n'a pas pu payer en ligne : le chauffeur encaisse en espèces */
  async switchRideToCash(ride: Ride) {
    await this.payments.update(
      { rideId: ride.id, status: PaymentStatus.PENDING },
      { status: PaymentStatus.CANCELLED, failureReason: 'Basculé en espèces' },
    );
    await this.rides.update({ id: ride.id }, { paymentMethod: PaymentMethod.CASH, paymentStatus: PaymentStatus.SUCCEEDED });
    const tenant = await this.tenants.byId(ride.tenantId);
    return this.wallet.settleRide(tenant, ride.id);
  }

  /** Retrait du solde chauffeur vers son portefeuille mobile */
  async driverPayout(tenantId: string, driverId: string, amount: number) {
    const tenant = await this.tenants.byId(tenantId);
    const driver = await this.drivers.findOneByOrFail({ id: driverId, tenantId });
    if (!driver.payoutPhone || !driver.payoutMethod) throw new BadRequestException('Renseignez votre numéro de retrait');
    if (amount <= 0 || amount > driver.walletBalance) throw new BadRequestException('Solde insuffisant');
    const provider = this.providerFor(tenant, driver.payoutMethod);
    if (!provider.payout) throw new BadRequestException('Retrait automatique indisponible pour ce moyen de paiement');
    const ref = reference('PO');
    const payment = await this.payments.save(
      this.payments.create({
        tenantId,
        userId: driver.userId,
        purpose: 'driver_payout',
        method: driver.payoutMethod,
        provider: provider.name,
        amount,
        currency: tenant.currency,
        reference: ref,
        payerPhone: driver.payoutPhone,
        status: PaymentStatus.PROCESSING,
      }),
    );
    // on débite d'abord (évite les doubles retraits), on recrédite si échec
    await this.wallet.apply(tenantId, driverId, WalletTxType.PAYOUT, -amount, { paymentId: payment.id, note: 'Retrait' });
    const r = await provider.payout({ reference: ref, amount, currency: tenant.currency, phone: driver.payoutPhone, countryCode: tenant.countryCode });
    if (r.status === 'failed') {
      await this.wallet.apply(tenantId, driverId, WalletTxType.ADJUSTMENT, amount, { paymentId: payment.id, note: 'Retrait échoué, recrédité' });
      payment.status = PaymentStatus.FAILED;
      payment.failureReason = r.reason;
    } else {
      payment.status = r.status === 'succeeded' ? PaymentStatus.SUCCEEDED : PaymentStatus.PROCESSING;
      payment.providerRef = r.providerRef;
    }
    return this.payments.save(payment);
  }
}

import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Not, Repository } from 'typeorm';
import { reference } from '../../common/util';
import { METHOD_LABELS, providerDef } from './catalog';
import { PaymentConnectionsService } from './payment-connections.service';
import {
  Driver,
  DriverStatus,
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
import { CinetPayTransferProvider } from './providers/cinetpay-transfer.provider';
import { MockProvider } from './providers/mock.provider';
import { OrangeMoneyProvider } from './providers/orange-money.provider';
import { HostedContext, PaymentProvider, StatusResult } from './providers/provider';
import { WaveProvider } from './providers/wave.provider';

/**
 * Orchestration des paiements. Chaque marque (tenant) choisit, pour chaque moyen
 * de paiement, le fournisseur qui le traite et un fournisseur de secours
 * (Tenant.paymentProviders), réglés dans « Moyens de paiement » du back-office :
 *   Mali  : Orange Money, Moov Money, Wave, Sama Money, carte
 *   Niger : Airtel Money, Moov Money (Flooz), Zamani Cash, Wave, carte
 * Les identifiants viennent de la connexion de la marque (chiffrée en base) ou, à
 * défaut, du fichier d'environnement. Le catalogue des fournisseurs est dans catalog.ts.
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
    private readonly connections: PaymentConnectionsService,
  ) {
    const p = cfg.get('payments');
    this.register(new CashProvider());
    this.register(new CinetPayProvider(p.cinetpay));
    this.register(new WaveProvider(p.wave));
    this.register(new OrangeMoneyProvider(p.orangeMoney));
    this.register(new AirtelMoneyProvider(p.airtelMoney));
    this.register(new CinetPayTransferProvider({ ...p.cinetpayTransfer, notifyUrl: `${cfg.get('publicUrl')}/api/v1/payments/webhook/cinetpay_transfer` }));
    if (p.mockEnabled) this.register(new MockProvider(cfg.get('publicUrl')!));
  }

  private register(p: PaymentProvider) {
    this.providers.set(p.name, p);
  }

  /** Instance d'un fournisseur pour une marque : sa connexion, sinon la configuration d'environnement */
  async resolve(tenant: Tenant, name: string): Promise<PaymentProvider | undefined> {
    const own = await this.connections.instance(tenant, name);
    if (own) return own;
    // clés du fichier d'environnement : seulement pour la marque de la plateforme (et les fournisseurs internes)
    if (['cash', 'mock'].includes(name) || this.envAllowed(tenant)) return this.providers.get(name);
    return undefined;
  }

  mockEnabled() {
    return !!this.cfg.get('payments.mockEnabled');
  }

  envAllowed(tenant: Tenant) {
    return (this.cfg.get<string[]>('payments.envTenants') ?? []).includes(tenant.slug);
  }

  /** Espèces acceptées par la marque (désactivées par défaut au Niger : tout passe par le mobile money) */
  static cashAllowed(tenant: Tenant) {
    return tenant.paymentProviders.some((p) => p.method === PaymentMethod.CASH && p.enabled);
  }

  /** Moyens mobiles activés, dans l'ordre choisi par la marque */
  static mobileMethods(tenant: Tenant): PaymentMethod[] {
    return tenant.paymentProviders
      .filter((p) => p.enabled && p.method !== PaymentMethod.CASH && p.method !== PaymentMethod.CARD)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
      .map((p) => p.method);
  }

  /** Moyen par défaut quand le client n'en choisit pas : espèces si acceptées, sinon le premier mobile money */
  static defaultMethod(tenant: Tenant): PaymentMethod {
    if (PaymentsService.cashAllowed(tenant)) return PaymentMethod.CASH;
    const first = PaymentsService.mobileMethods(tenant)[0];
    if (!first) throw new BadRequestException('Aucun moyen de paiement n’est activé');
    return first;
  }

  methodConfig(tenant: Tenant, method: string) {
    return tenant.paymentProviders.find((x) => x.method === method && x.enabled);
  }

  /**
   * Fournisseurs candidats pour un moyen, dans l'ordre : principal puis secours.
   * En mode simulation (PAYMENTS_MOCK), les fournisseurs en ligne sont remplacés par
   * le simulateur ; le code marchand, sans appel réseau, reste réel.
   */
  async candidates(tenant: Tenant, method: PaymentMethod): Promise<PaymentProvider[]> {
    if (method === PaymentMethod.CASH) return [this.providers.get('cash')!];
    const conf = this.methodConfig(tenant, method);
    if (!conf) throw new BadRequestException(`Moyen de paiement non disponible : ${METHOD_LABELS[method] ?? method}`);
    const names = [conf.provider, conf.fallbackProvider].filter((x, i, a): x is string => !!x && a.indexOf(x) === i);
    const out: PaymentProvider[] = [];
    for (const n of names) {
      const manual = providerDef(n)?.kind === 'manual';
      const p = this.cfg.get('payments.mockEnabled') && !manual ? this.providers.get('mock') : await this.resolve(tenant, n);
      if (p && !out.includes(p)) out.push(p);
    }
    if (!out.length) throw new BadRequestException(`${METHOD_LABELS[method] ?? method} : fournisseur non connecté`);
    return out;
  }

  async providerFor(tenant: Tenant, method: PaymentMethod): Promise<PaymentProvider> {
    return (await this.candidates(tenant, method))[0];
  }

  /** Contrôle rapide à la commande : moyen activé pour la marque (la connexion est vérifiée au paiement) */
  assertMethodAllowed(tenant: Tenant, method: PaymentMethod) {
    if (method === PaymentMethod.CASH) {
      if (!tenant.paymentProviders.some((p) => p.method === PaymentMethod.CASH && p.enabled)) {
        throw new BadRequestException('Paiement en espèces non disponible');
      }
      return;
    }
    if (!this.methodConfig(tenant, method)) throw new BadRequestException(`Moyen de paiement non disponible : ${METHOD_LABELS[method] ?? method}`);
  }

  /** Montant hors des limites réglées pour ce moyen */
  private assertAmount(tenant: Tenant, method: PaymentMethod, amount: number) {
    const conf = this.methodConfig(tenant, method);
    const label = conf?.label ?? METHOD_LABELS[method] ?? method;
    if (conf?.minAmount && amount < conf.minAmount) throw new BadRequestException(`${label} : montant minimum ${conf.minAmount} ${tenant.currency}`);
    if (conf?.maxAmount && amount > conf.maxAmount) throw new BadRequestException(`${label} : montant maximum ${conf.maxAmount} ${tenant.currency}`);
  }

  private urls(ref: string) {
    const base = this.cfg.get<string>('publicUrl');
    return {
      notifyUrl: `${base}/api/v1/payments/webhook/{provider}/t/{tenant}`,
      returnUrl: `${base}/api/v1/payments/return/${ref}`,
    };
  }

  /** Paiement d'une course terminée (mobile money / carte) */
  async initiateRidePayment(ride: Ride) {
    const tenant = await this.tenants.byId(ride.tenantId);
    if (await this.payments.exists({ where: { rideId: ride.id, purpose: 'ride', status: PaymentStatus.PROCESSING } })) {
      throw new BadRequestException({ message: 'Un paiement est en cours de vérification pour cette course : attendez sa confirmation', code: 'PAYMENT_PROCESSING' });
    }
    const existing = await this.payments.findOne({
      where: { rideId: ride.id, purpose: 'ride', status: PaymentStatus.PENDING },
      order: { createdAt: 'DESC' },
    });
    // une demande récente est réutilisée ; au-delà de 2 minutes sans réponse, une nouvelle part
    // (l'ancienne reste surveillée : si elle aboutit quand même, l'équipe est alertée)
    if (existing && existing.createdAt.getTime() > Date.now() - 2 * 60_000) return existing;
    if (existing) await this.payments.update({ id: existing.id, status: PaymentStatus.PENDING }, { status: PaymentStatus.CANCELLED, failureReason: 'Relancé' });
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

  /** Demande de paiement de course en attente abandonnée (le passager change de portefeuille) */
  async cancelPendingRidePayment(rideId: string) {
    if (await this.payments.exists({ where: { rideId, purpose: 'ride', status: PaymentStatus.PROCESSING } })) {
      throw new BadRequestException('Un paiement est en cours de vérification pour cette course : attendez sa confirmation');
    }
    await this.payments.update({ rideId, purpose: 'ride', status: PaymentStatus.PENDING }, { status: PaymentStatus.CANCELLED, failureReason: 'Autre moyen choisi' });
  }

  /**
   * Portefeuilles mobiles réellement utilisables : activés ET reliés à un fournisseur (connexion de la
   * marque, configuration du serveur ou mode test). Ce sont ceux proposés à l'USSD et sur la page du colis.
   */
  async usableMobileMethods(tenant: Tenant): Promise<PaymentMethod[]> {
    const methods = PaymentsService.mobileMethods(tenant);
    const ok = await Promise.all(methods.map((m) => this.candidates(tenant, m).then(() => true, () => false)));
    return methods.filter((_, i) => ok[i]);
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

  /**
   * Paiement en ligne pour un usage quelconque. `payer` désigne la personne qui paie quand ce n'est
   * pas le titulaire du compte (ex. le destinataire d'un colis à payer à la livraison) : c'est son
   * numéro qui reçoit la demande de l'opérateur.
   */
  async initiateFor(
    tenant: Tenant,
    p: { purpose: string; method: PaymentMethod; amount: number; userId: string; refId: string; description: string; rideId?: string; payer?: { phone: string; firstName?: string } },
  ) {
    if (p.amount <= 0) throw new BadRequestException('Montant invalide');
    if (p.method === PaymentMethod.CASH) throw new BadRequestException('Choisissez un moyen de paiement mobile');
    const { payer, ...rest } = p;
    if (payer) return this.initiate(tenant, { ...rest, customer: { phone: payer.phone, firstName: payer.firstName } });
    const user = await this.users.findOneByOrFail({ id: p.userId });
    return this.initiate(tenant, { ...rest, customer: { phone: user.phone, firstName: user.firstName, lastName: user.lastName } });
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
    if (p.method !== PaymentMethod.CASH) this.assertAmount(tenant, p.method, p.amount);
    const providers = await this.candidates(tenant, p.method);
    const provider = providers[0];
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
    // principal puis secours : on ne bascule que si le fournisseur est injoignable ou refuse la création
    const tried: string[] = [];
    for (const [i, prov] of providers.entries()) {
      const last = i === providers.length - 1;
      if (i > 0) {
        payment.provider = prov.name;
        payment.raw = { ...payment.raw, fallbackFrom: tried };
        payment = await this.payments.save(payment);
      }
      try {
        const r = await prov.initiate({
          payment,
          description: p.description,
          customer: p.customer,
          countryCode: tenant.countryCode,
          notifyUrl: urls.notifyUrl.replace('{provider}', prov.name).replace('{tenant}', tenant.id),
          returnUrl: urls.returnUrl,
        });
        if (r.status === 'failed' && !last) {
          tried.push(prov.name);
          this.log.warn(`initiate ${ref} : ${prov.name} refuse, bascule sur le secours`);
          continue;
        }
        payment.providerRef = r.providerRef;
        payment.checkoutUrl = r.checkoutUrl;
        payment.raw = { ...payment.raw, ...(r.raw ?? {}), instructions: r.instructions };
        payment = await this.payments.save(payment);
        if (r.status === 'failed') return this.markFailed(payment, String((r.raw as any)?.message ?? 'Refusé par le fournisseur').slice(0, 250));
        if (r.status === 'succeeded') return this.markSucceeded(payment);
        return payment;
      } catch (e) {
        this.log.error(`initiate ${ref} (${prov.name}) : ${(e as Error).message}`);
        tried.push(prov.name);
        if (last) return this.markFailed(payment, 'Fournisseur de paiement injoignable');
      }
    }
    return payment;
  }

  /** Webhook : on identifie le paiement puis on REVÉRIFIE son statut auprès du fournisseur */
  /**
   * Webhook. Avec `tenantId` (URL /webhook/:provider/t/:tenantId), la signature est vérifiée
   * avec les identifiants de la marque. Le statut est ensuite TOUJOURS revérifié auprès du
   * fournisseur, sauf pour un fournisseur sans API de statut dont le webhook signé fait foi.
   */
  async handleWebhook(providerName: string, headers: Record<string, any>, raw: Buffer, body: any, tenantId?: string) {
    const tenant = tenantId ? await this.tenants.byId(tenantId).catch(() => null) : null;
    if (tenantId && !tenant) throw new NotFoundException();
    const provider = tenant ? await this.resolve(tenant, providerName) : this.providers.get(providerName);
    if (!provider) throw new NotFoundException();
    const parsed = await provider.parseWebhook(headers, raw, body);
    if (!parsed) throw new BadRequestException('Webhook invalide');
    const p = parsed.reference
      ? await this.payments.findOne({ where: { reference: parsed.reference } })
      : parsed.providerRef
        ? await this.payments.findOne({ where: { provider: providerName, providerRef: parsed.providerRef } })
        : null;
    if (!p) throw new NotFoundException('Paiement introuvable');
    if (tenant && p.tenantId !== tenant.id) throw new BadRequestException('Webhook invalide');
    if (p.provider !== providerName && !(p.provider === 'mock' && !tenant)) throw new BadRequestException('Webhook invalide');
    if (parsed.secret !== undefined) {
      const expected = (p.raw as any)?.notif_token;
      if (!expected || expected !== parsed.secret) throw new BadRequestException('Webhook invalide');
    }
    if (provider.trustsSignedWebhook && parsed.status) {
      // sans API de statut, le montant ne peut venir que du webhook : un succès sans montant
      // suffisant n'est pas crédité automatiquement, il part dans « À vérifier »
      const amountOk = parsed.amount !== undefined && parsed.amount >= p.amount && (!parsed.currency || parsed.currency === p.currency);
      if (parsed.status === 'succeeded' && !amountOk) {
        const why = parsed.amount === undefined ? 'montant non transmis par le fournisseur' : `montant annoncé ${parsed.amount} ${parsed.currency ?? ''} pour ${p.amount} ${p.currency}`;
        await this.payments
          .createQueryBuilder()
          .update(Payment)
          .set({ status: PaymentStatus.PROCESSING, raw: () => `raw || CAST(:extra AS jsonb)` })
          .setParameter('extra', JSON.stringify({ webhookStatus: 'review', needsReview: why, providerRef: parsed.providerRef ?? null }))
          .where('id = :id AND status = :s', { id: p.id, s: PaymentStatus.PENDING })
          .execute();
        this.rt.toAdmins(p.tenantId, 'payment:to-verify', { reference: p.reference, amount: p.amount, method: p.method });
        return this.payments.findOneByOrFail({ id: p.id });
      }
      await this.payments.update({ id: p.id }, { raw: { ...p.raw, webhookStatus: parsed.status, providerRef: parsed.providerRef } as any });
    }
    return this.refresh(p.reference);
  }

  async refresh(ref: string) {
    const payment = await this.payments.findOne({ where: { reference: ref } });
    if (!payment) throw new NotFoundException('Paiement introuvable');
    if (payment.status === PaymentStatus.CANCELLED) return this.lateSuccess(payment);
    if (payment.status !== PaymentStatus.PENDING && payment.status !== PaymentStatus.PROCESSING) return payment;
    const provider = await this.resolve(await this.tenants.byId(payment.tenantId), payment.provider);
    if (!provider || provider.manual) return payment;
    const st = await provider.checkStatus(payment);
    if (st.status === 'succeeded') return this.markSucceeded(payment);
    if (st.status === 'failed' || st.status === 'cancelled') return this.markFailed(payment, st.reason ?? 'Paiement refusé');
    return payment;
  }

  /** Raisons d'une annulation de notre côté seulement : la demande peut encore être validée chez l'opérateur */
  static readonly SOFT_CANCEL = ['Autre moyen choisi', 'Basculé en espèces', 'Relancé', 'Encaissé en espèces'];

  /**
   * Paiement annulé chez nous (autre portefeuille, espèces, relance) mais validé ensuite par le client
   * chez l'opérateur : l'argent est arrivé, rien n'est réglé une seconde fois. Le paiement passe « à
   * vérifier » et l'équipe rembourse le client.
   */
  private async lateSuccess(payment: Payment, confirmedByProvider = false) {
    if (!PaymentsService.SOFT_CANCEL.includes(payment.failureReason ?? '') || payment.createdAt.getTime() < Date.now() - 24 * 3600_000) return payment;
    if (!confirmedByProvider) {
      const provider = await this.resolve(await this.tenants.byId(payment.tenantId), payment.provider);
      if (!provider || provider.manual) return payment;
      const st = await provider.checkStatus(payment).catch(() => null);
      if (st?.status !== 'succeeded') return payment;
    }
    const res = await this.payments.update(
      { id: payment.id, status: PaymentStatus.CANCELLED },
      { status: PaymentStatus.PROCESSING, raw: { ...payment.raw, needsReview: 'Payé après annulation : rembourser le client' } as any },
    );
    if (res.affected) {
      this.log.warn(`Paiement ${payment.reference} validé après annulation : à rembourser`);
      this.rt.toAdmins(payment.tenantId, 'payment:to-verify', { paymentId: payment.id, reason: 'Payé après annulation : rembourser le client' });
    }
    return this.payments.findOneByOrFail({ id: payment.id });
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
      .andWhere(`p.provider NOT IN ('cash', 'mock', 'merchant_code')`)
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
    // demandes annulées chez nous seulement (autre portefeuille, espèces, relance) : encore validables
    // chez l'opérateur pendant 24 h ; un succès tardif passe « à vérifier » (lateSuccess)
    const soft = await this.payments
      .createQueryBuilder('p')
      .where('p.status = :s', { s: PaymentStatus.CANCELLED })
      .andWhere('p."failureReason" IN (:...r)', { r: PaymentsService.SOFT_CANCEL })
      .andWhere(`p."createdAt" > now() - interval '24 hours'`)
      .andWhere(`p."updatedAt" < now() - interval '2 minutes'`)
      .andWhere(`p.provider NOT IN ('cash', 'mock', 'merchant_code')`)
      .orderBy('p."updatedAt"', 'ASC')
      .take(limit)
      .getMany();
    for (const p of soft) {
      const r = await this.lateSuccess(p).catch(() => p);
      if (r.status === PaymentStatus.CANCELLED) await this.payments.update({ id: p.id }, { updatedAt: new Date() });
    }
    return { checked: pending.length, settled, lateChecked: soft.length };
  }

  /** Utilisé par le fournisseur de test uniquement */
  async mockConfirm(ref: string, success: boolean) {
    if (!this.cfg.get('payments.mockEnabled')) throw new NotFoundException();
    const payment = await this.payments.findOne({ where: { reference: ref } });
    // le simulateur ne confirme que ses propres paiements, jamais ceux d'un vrai fournisseur
    if (!payment || payment.provider !== 'mock') throw new NotFoundException('Paiement introuvable');
    if (payment.status === PaymentStatus.CANCELLED && success) return this.lateSuccess(payment, true);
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
      // course déjà réglée par un autre paiement : celui-ci est un double, à rembourser
      const already = await this.rides.update({ id: payment.rideId, paymentStatus: Not(PaymentStatus.SUCCEEDED) }, { paymentStatus: PaymentStatus.SUCCEEDED });
      if (!already.affected) {
        await this.payments.update({ id: payment.id }, { status: PaymentStatus.PROCESSING, raw: { ...payment.raw, needsReview: 'Course déjà payée : rembourser le client' } as any });
        this.rt.toAdmins(payment.tenantId, 'payment:to-verify', { paymentId: payment.id, reason: 'Course déjà payée : rembourser le client' });
        return payment;
      }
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

  /** Transition atomique pending/processing → failed : ne défait jamais un paiement déjà réussi */
  private async markFailed(payment: Payment, reason: string) {
    const res = await this.payments
      .createQueryBuilder()
      .update(Payment)
      .set({ status: PaymentStatus.FAILED, failureReason: reason.slice(0, 250) })
      .where('id = :id AND status IN (:...s)', { id: payment.id, s: [PaymentStatus.PENDING, PaymentStatus.PROCESSING] })
      .execute();
    if (!res.affected) return this.payments.findOneByOrFail({ id: payment.id });
    payment.status = PaymentStatus.FAILED;
    payment.failureReason = reason;
    if (payment.purpose === 'ride' && payment.rideId) {
      await this.rides.update({ id: payment.rideId }, { paymentStatus: PaymentStatus.FAILED });
      this.rt.toUser(payment.userId, 'payment:update', { rideId: payment.rideId, status: 'failed', reason });
    }
    return payment;
  }

  /** Le passager n'a pas pu payer en ligne : le chauffeur encaisse en espèces */
  async switchRideToCash(ride: Ride) {
    const owner = await this.tenants.byId(ride.tenantId);
    if (!PaymentsService.cashAllowed(owner)) {
      throw new BadRequestException({ message: 'Les espèces ne sont pas acceptées : le passager paie par mobile money', code: 'CASH_DISABLED' });
    }
    // un paiement en ligne déjà en cours de vérification (code marchand déclaré, opérateur qui
    // confirme) pourrait aboutir après coup : le client paierait deux fois
    if (await this.payments.exists({ where: { rideId: ride.id, purpose: 'ride', status: PaymentStatus.PROCESSING } })) {
      throw new BadRequestException('Un paiement en ligne est en cours de vérification pour cette course : attendez sa confirmation');
    }
    await this.payments.update(
      { rideId: ride.id, purpose: 'ride', status: PaymentStatus.PENDING },
      { status: PaymentStatus.CANCELLED, failureReason: 'Basculé en espèces' },
    );
    await this.rides.update({ id: ride.id }, { paymentMethod: PaymentMethod.CASH, paymentStatus: PaymentStatus.SUCCEEDED });
    const tenant = await this.tenants.byId(ride.tenantId);
    return this.wallet.settleRide(tenant, ride.id);
  }

  // ------------------------------------------------------------------ envois d'argent
  /**
   * Canal d'envoi pour un moyen de paiement : l'API d'envoi de son fournisseur si elle est configurée
   * (Wave, Airtel Money), sinon l'API Transfert de CinetPay (Orange Money, Moov Money…), sinon aucun.
   */
  async payoutProviderFor(tenant: Tenant, method: string): Promise<PaymentProvider | null> {
    if (this.cfg.get('payments.mockEnabled')) return this.providers.get('mock') ?? null;
    const conf = this.methodConfig(tenant, method);
    for (const name of [conf?.provider, conf?.fallbackProvider]) {
      const p = name ? await this.resolve(tenant, name) : undefined;
      if (p?.payout && p.canPayout?.() !== false) return p;
    }
    const fallback = await this.resolve(tenant, 'cinetpay_transfer');
    return fallback?.canPayout?.() ? fallback : null;
  }

  /**
   * Envoie de l'argent. Une erreur réseau ne prouve pas l'échec : l'envoi passe « en cours »
   * et sera vérifié par le rapprochement, pour ne jamais payer deux fois.
   */
  async sendPayout(tenant: Tenant, p: { method: string; amount: number; phone: string; reference: string }): Promise<{ provider: string | null; result: StatusResult }> {
    const provider = await this.payoutProviderFor(tenant, p.method);
    if (!provider?.payout) return { provider: null, result: { status: 'failed', reason: 'Envoi automatique non configuré pour ce moyen de paiement' } };
    try {
      const result = await provider.payout({ reference: p.reference, amount: p.amount, currency: tenant.currency, phone: p.phone, countryCode: tenant.countryCode });
      return { provider: provider.name, result };
    } catch (e) {
      this.log.warn(`envoi ${p.reference} incertain : ${(e as Error).message}`);
      return { provider: provider.name, result: { status: 'processing', reason: (e as Error).message } };
    }
  }

  async payoutStatus(providerName: string, p: { reference: string; providerRef?: string | null; tenant: Tenant }): Promise<StatusResult> {
    const provider = this.cfg.get('payments.mockEnabled') ? this.providers.get('mock') : await this.resolve(p.tenant, providerName);
    if (!provider?.payoutStatus) return { status: 'processing' };
    try {
      return await provider.payoutStatus({ reference: p.reference, providerRef: p.providerRef, currency: p.tenant.currency, countryCode: p.tenant.countryCode });
    } catch (e) {
      return { status: 'processing', reason: (e as Error).message };
    }
  }

  /** Rapprochement des retraits chauffeurs restés « en cours » (planificateur) */
  async reconcileDriverPayouts() {
    const list = await this.payments.find({ where: { purpose: 'driver_payout', status: PaymentStatus.PROCESSING }, take: 100 });
    let done = 0;
    for (const p of list) {
      const tenant = await this.tenants.byId(p.tenantId);
      const r = await this.payoutStatus(p.provider, { reference: p.reference, providerRef: p.providerRef, tenant });
      if (r.status === 'succeeded') {
        await this.payments.update({ id: p.id, status: PaymentStatus.PROCESSING }, { status: PaymentStatus.SUCCEEDED, providerRef: r.providerRef ?? p.providerRef });
        done++;
      } else if (r.status === 'failed') {
        const res = await this.payments.update({ id: p.id, status: PaymentStatus.PROCESSING }, { status: PaymentStatus.FAILED, failureReason: r.reason ?? 'Refusé' });
        if (res.affected) {
          const driver = await this.drivers.findOneBy({ userId: p.userId, tenantId: p.tenantId });
          if (driver) await this.wallet.apply(p.tenantId, driver.id, WalletTxType.ADJUSTMENT, p.amount, { paymentId: p.id, note: 'Retrait échoué, recrédité' });
        }
        done++;
      }
    }
    return done;
  }

  /** Retrait du solde chauffeur vers son portefeuille mobile */
  async driverPayout(tenantId: string, driverId: string, amount: number) {
    const tenant = await this.tenants.byId(tenantId);
    const driver = await this.drivers.findOneByOrFail({ id: driverId, tenantId });
    // l'argent ne sort que vers un chauffeur validé par l'équipe (pièces, permis, selfie)
    if (driver.status !== DriverStatus.APPROVED) throw new ForbiddenException('Retrait réservé aux chauffeurs validés');
    if (!driver.payoutPhone || !driver.payoutMethod) throw new BadRequestException('Renseignez votre numéro de retrait');
    if (!Number.isInteger(amount) || amount <= 0 || amount > driver.walletBalance) throw new BadRequestException('Solde insuffisant');
    const provider = await this.payoutProviderFor(tenant, driver.payoutMethod);
    if (!provider?.payout) throw new BadRequestException('Retrait automatique indisponible pour ce moyen de paiement');
    const ref = reference('PO');
    // débit et trace du retrait dans la même transaction : deux retraits simultanés ne passent pas
    // tous les deux, et un débit refusé ne laisse pas de retrait fantôme « en cours »
    const payment = await this.ds.transaction(async (m) => {
      const p = await m.save(
        m.create(Payment, {
          tenantId,
          userId: driver.userId,
          purpose: 'driver_payout',
          method: driver.payoutMethod!,
          provider: provider.name,
          amount,
          currency: tenant.currency,
          reference: ref,
          payerPhone: driver.payoutPhone!,
          status: PaymentStatus.PROCESSING,
        }),
      );
      await this.wallet.apply(tenantId, driverId, WalletTxType.PAYOUT, -amount, { paymentId: p.id, note: 'Retrait' }, m);
      return p;
    });
    const { result: r } = await this.sendPayout(tenant, { method: driver.payoutMethod!, amount, phone: driver.payoutPhone!, reference: ref });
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

  // ------------------------------------------------------------------ pages hébergées et code marchand
  /** Page de paiement servie par l'API (code marchand, iPayMoney) */
  async hostedPage(ref: string): Promise<string | null> {
    const payment = await this.payments.findOne({ where: { reference: ref } });
    if (!payment) return null;
    const tenant = await this.tenants.byId(payment.tenantId);
    const provider = await this.resolve(tenant, payment.provider);
    if (!provider?.hostedPage) return null;
    const base = this.cfg.get<string>('publicUrl');
    const conf = this.methodConfig(tenant, payment.method);
    const ctx: HostedContext = {
      appName: tenant.branding?.appName ?? tenant.name,
      primaryColor: tenant.branding?.primaryColor ?? '#00d69b',
      methodLabel: conf?.label ?? METHOD_LABELS[payment.method] ?? payment.method,
      returnUrl: `${base}/api/v1/payments/return/${ref}`,
      notifyUrl: `${base}/api/v1/payments/webhook/${payment.provider}/t/${tenant.id}`,
      declareUrl: `${base}/api/v1/payments/pay/${ref}/declare`,
      mode: await this.connections.modeOf(tenant.id, payment.provider),
    };
    return provider.hostedPage(payment, ctx);
  }

  /**
   * Le client déclare avoir payé le numéro marchand : la référence de l'opérateur est
   * enregistrée (une seule utilisation par marque) et le paiement passe « à vérifier ».
   */
  async declareManual(ref: string, txIdRaw: string, phoneRaw?: string) {
    const txId = String(txIdRaw ?? '').trim().toUpperCase();
    if (!/^[A-Z0-9.\-]{4,40}$/.test(txId)) throw new BadRequestException('Référence de transaction invalide');
    const payment = await this.payments.findOne({ where: { reference: ref } });
    if (!payment || payment.provider !== 'merchant_code') throw new NotFoundException('Paiement introuvable');
    if (payment.status !== PaymentStatus.PENDING) return payment;
    const phone = String(phoneRaw ?? '').replace(/[^\d+]/g, '').slice(0, 20) || undefined;
    try {
      const res = await this.payments
        .createQueryBuilder()
        .update(Payment)
        .set({ status: PaymentStatus.PROCESSING, raw: () => `raw || CAST(:extra AS jsonb)` })
        .setParameter('extra', JSON.stringify({ declaredTxId: txId, declaredPhone: phone, declaredAt: new Date().toISOString() }))
        .where('id = :id AND status = :s', { id: payment.id, s: PaymentStatus.PENDING })
        .execute();
      if (!res.affected) return this.payments.findOneByOrFail({ id: payment.id });
    } catch (e: any) {
      if ((e?.code ?? e?.driverError?.code) === '23505') throw new BadRequestException('Cette référence de transaction a déjà été utilisée');
      throw e;
    }
    this.rt.toAdmins(payment.tenantId, 'payment:to-verify', { reference: ref, amount: payment.amount, method: payment.method, txId });
    return this.payments.findOneByOrFail({ id: payment.id });
  }

  /** Décision de l'équipe sur un paiement par code marchand */
  async reviewManual(id: string, tenantScope: string | undefined, approve: boolean, actorId: string, note?: string) {
    const payment = await this.payments.findOne({ where: { id } });
    if (!payment || (tenantScope && payment.tenantId !== tenantScope)) throw new NotFoundException('Paiement introuvable');
    if (payment.provider !== 'merchant_code' && !(payment.raw as any)?.needsReview) throw new BadRequestException('Ce paiement ne se valide pas à la main');
    if (payment.status !== PaymentStatus.PROCESSING && payment.status !== PaymentStatus.PENDING) throw new BadRequestException('Paiement déjà traité');
    payment.raw = { ...payment.raw, reviewedBy: actorId, reviewedAt: new Date().toISOString(), reviewNote: note?.slice(0, 200) };
    await this.payments.update({ id }, { raw: payment.raw as any });
    if (approve) return this.markSucceeded(payment);
    return this.markFailed(payment, `Refusé après vérification${note ? ` : ${note.slice(0, 200)}` : ''}`);
  }
}

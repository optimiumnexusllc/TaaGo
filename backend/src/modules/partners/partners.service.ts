import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomBytes } from 'crypto';
import Redis from 'ioredis';
import { DataSource, In } from 'typeorm';
import { AuthUser } from '../../common/auth';
import { openText, sealText } from '../../common/crypto-box';
import {
  AuditLog,
  City,
  Fleet,
  PARTNER_KINDS,
  PartnerApplication,
  PartnerKind,
  PartnerWebhook,
  RelayPoint,
  Ride,
  RideStatus,
  User,
  UserRole,
  WEBHOOK_EVENTS,
  WebhookEvent,
} from '../../database/entities';
import { InjectRedis } from '../geo/redis.provider';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { TenantsService } from '../tenants/tenants.service';
import { PartnerToolsService } from './partner-tools.service';
import { deliverWebhook, webhookUrlProblem } from './webhook-delivery';

export const PARTNER_LABELS: Record<PartnerKind, string> = {
  relay_point: 'Point relais',
  vendor: 'Vendeur du catalogue',
  fleet: 'Gestionnaire de parc',
  line_operator: 'Opérateur de ligne (bus, car)',
  school_transport: 'Transport scolaire',
  carrier_company: 'Société de transport (camions)',
  merchant: 'Commerçant (livraisons)',
  vehicle_dealer: 'Vendeur de véhicules (location-vente)',
  restaurant: 'Restaurant (repas livrés)',
  boutique: 'Boutique de quartier (vitrine de l’app)',
};

export interface ApplyInput {
  readonly kind: PartnerKind;
  readonly businessName: string;
  readonly contactName?: string;
  readonly cityId?: string;
  readonly address?: string;
  readonly lat?: number;
  readonly lng?: number;
  readonly details?: Record<string, string | number | boolean>;
}

export interface DecisionInput {
  readonly decision: 'approved' | 'rejected';
  readonly note?: string;
  /** Point relais : rémunération par colis (sinon la valeur par défaut) */
  readonly feePerParcel?: number;
  /** Parc : part du revenu chauffeur reversée au parc, en points de base */
  readonly shareBps?: number;
}

/** Candidatures en attente par personne */
const MAX_PENDING = 3;
/** Taille d'un secret de signature, en octets */
const SECRET_BYTES = 24;
/** Nouvelles tentatives d'un webhook qui échoue : après 10 s puis 60 s */
const TEN_SECONDS_MS = 10_000;
const ONE_MINUTE_MS = 60_000;
const ONE_MINUTE_S = 60;
const RETRY_DELAYS_MS = [TEN_SECONDS_MS, ONE_MINUTE_MS] as const;
/** Candidatures affichées dans le back-office */
const LIST_LIMIT = 200;
/** Échecs d'affilée avant de mettre le webhook en pause (le partenaire est prévenu) */
const MAX_FAILURES = 20;
const MAX_SHARE_BPS = 5000;
const MAX_FEE = 100_000;
/** Détails libres d'une candidature : clés et valeurs courtes */
const DETAIL_KEYS_MAX = 12;
const DETAIL_VALUE_MAX = 200;

const RIDE_EVENTS: Partial<Record<RideStatus, WebhookEvent>> = {
  [RideStatus.ACCEPTED]: 'ride.accepted',
  [RideStatus.IN_PROGRESS]: 'ride.started',
  [RideStatus.COMPLETED]: 'ride.completed',
  [RideStatus.CANCELLED_BY_PASSENGER]: 'ride.cancelled',
  [RideStatus.CANCELLED_BY_DRIVER]: 'ride.cancelled',
  [RideStatus.CANCELLED_BY_ADMIN]: 'ride.cancelled',
  [RideStatus.NO_DRIVER]: 'ride.cancelled',
};

@Injectable()
export class PartnersService {
  private readonly log = new Logger('Partners');

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @InjectRedis() private readonly redis: Redis,
    private readonly tenants: TenantsService,
    private readonly notifications: NotificationsService,
    private readonly rt: RealtimeGateway,
    private readonly tools: PartnerToolsService,
  ) {}

  // ------------------------------------------------------------------ candidatures
  async apply(user: AuthUser, input: ApplyInput): Promise<PartnerApplication> {
    if (!user.tenantId) throw new ForbiddenException();
    if (!PARTNER_KINDS.includes(input.kind)) throw new BadRequestException('Type de partenaire inconnu');
    const repo = this.ds.getRepository(PartnerApplication);
    const pending = await repo.find({ where: { userId: user.sub, status: 'pending' } });
    if (pending.some((a) => a.kind === input.kind)) throw new BadRequestException({ message: 'Une candidature de ce type est déjà en cours d’examen', code: 'ALREADY_PENDING' });
    if (pending.length >= MAX_PENDING) throw new BadRequestException({ message: 'Trop de candidatures en attente', code: 'TOO_MANY' });
    if (input.kind === 'relay_point' && (input.lat == null || input.lng == null)) {
      throw new BadRequestException({ message: 'Point relais : indiquez son emplacement sur la carte', code: 'LOCATION_REQUIRED' });
    }
    // restaurant et boutique : le livreur vient y chercher les commandes
    if ((input.kind === 'restaurant' || input.kind === 'boutique') && (input.lat == null || input.lng == null)) {
      throw new BadRequestException({ message: 'Indiquez l’emplacement de votre commerce sur la carte : le livreur vient y chercher les commandes', code: 'LOCATION_REQUIRED' });
    }
    // la ville doit appartenir à la marque du candidat (elle est recopiée telle quelle à la validation)
    if (input.cityId && !(await this.ds.getRepository(City).exists({ where: { id: input.cityId, tenantId: user.tenantId } }))) {
      throw new BadRequestException({ message: 'Ville inconnue', code: 'FOREIGN_REF' });
    }
    const details = Object.fromEntries(
      Object.entries(input.details ?? {})
        .slice(0, DETAIL_KEYS_MAX)
        .map(([k, v]) => [k.slice(0, DETAIL_VALUE_MAX), typeof v === 'string' ? v.slice(0, DETAIL_VALUE_MAX) : v]),
    );
    const saved = await repo.save(
      repo.create({
        tenantId: user.tenantId,
        userId: user.sub,
        kind: input.kind,
        businessName: input.businessName.trim(),
        contactName: input.contactName?.trim() || null,
        cityId: input.cityId ?? null,
        address: input.address?.trim() || null,
        lat: input.lat ?? null,
        lng: input.lng ?? null,
        details,
        status: 'pending',
      }),
    );
    this.rt.toAdmins(user.tenantId, 'partner:application', { id: saved.id, kind: saved.kind, businessName: saved.businessName });
    // entreprise démarchée par l'équipe : son prospect passe à « inscrit »
    const me = await this.ds.getRepository(User).findOne({ where: { id: user.sub }, select: ['id', 'phone'] });
    await this.tools.onApplication(saved, me?.phone).catch((e: Error) => this.log.warn(`Prospect de ${saved.id} : ${e.message}`));
    return saved;
  }

  mine(user: AuthUser): Promise<PartnerApplication[]> {
    return this.ds.getRepository(PartnerApplication).find({ where: { userId: user.sub }, order: { createdAt: 'DESC' } });
  }

  async list(tenantId: string | undefined, status?: string): Promise<(PartnerApplication & { applicant: Pick<User, 'id' | 'firstName' | 'lastName' | 'phone'> | null })[]> {
    const items = await this.ds.getRepository(PartnerApplication).find({
      where: { ...(tenantId && { tenantId }), ...(status && { status: status as PartnerApplication['status'] }) },
      order: { createdAt: 'DESC' },
      take: LIST_LIMIT,
    });
    const users = items.length
      ? await this.ds.getRepository(User).find({ where: { id: In([...new Set(items.map((a) => a.userId))]) }, select: ['id', 'firstName', 'lastName', 'phone'] })
      : [];
    return items.map((a) => ({ ...a, applicant: users.find((x) => x.id === a.userId) ?? null }));
  }

  async decide(admin: AuthUser, id: string, input: DecisionInput): Promise<PartnerApplication> {
    if (input.decision === 'rejected' && !input.note?.trim()) throw new BadRequestException({ message: 'Indiquez le motif : il est envoyé au candidat', code: 'REASON_REQUIRED' });
    if (input.shareBps != null && !(Number.isInteger(input.shareBps) && input.shareBps >= 0 && input.shareBps <= MAX_SHARE_BPS)) throw new BadRequestException('Part du parc : 0 à 5000 points de base');
    if (input.feePerParcel != null && !(Number.isInteger(input.feePerParcel) && input.feePerParcel >= 0 && input.feePerParcel <= MAX_FEE)) throw new BadRequestException('Rémunération par colis invalide');
    const result = await this.ds.transaction(async (m) => {
      const app = await m.findOne(PartnerApplication, { where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!app) throw new NotFoundException();
      if (admin.role !== UserRole.SUPERADMIN && admin.tenantId !== app.tenantId) throw new ForbiddenException();
      if (app.status !== 'pending') throw new BadRequestException({ message: 'Candidature déjà traitée', code: 'ALREADY_DECIDED' });
      const user = await m.findOneByOrFail(User, { id: app.userId });
      let resource: { type: string; id: string } | null = null;
      let inviteCode: string | null = null;
      if (input.decision === 'approved' && app.kind === 'relay_point') {
        const rp = await m.save(m.create(RelayPoint, {
          tenantId: app.tenantId, cityId: app.cityId ?? null, ownerUserId: app.userId, name: app.businessName, address: app.address ?? null,
          lat: app.lat!, lng: app.lng!, ...(typeof app.details.hours === 'string' && { hours: app.details.hours }),
          ...(typeof app.details.capacity === 'number' && { capacity: app.details.capacity }),
          ...(input.feePerParcel != null && { feePerParcel: input.feePerParcel }), active: true,
        }));
        resource = { type: 'relay-point', id: rp.id };
      }
      // parc de taxis-motos ou société de transport : un parc avec son code d'invitation des chauffeurs
      if (input.decision === 'approved' && (app.kind === 'fleet' || app.kind === 'carrier_company')) {
        const fleet = await m.save(m.create(Fleet, { tenantId: app.tenantId, name: app.businessName, phone: user.phone, shareBps: input.shareBps ?? 0, active: true }));
        inviteCode = await this.tools.assignCode(m, fleet);
        resource = { type: 'fleet', id: fleet.id };
      }
      // opérateur de ligne et vendeur : brouillon inactif à compléter puis activer par l'équipe
      if (input.decision === 'approved' && app.kind === 'line_operator') {
        const lineId = await this.tools.draftLine(m, app);
        if (lineId) resource = { type: 'line', id: lineId };
      }
      // restaurant et boutique : fiche en brouillon, le commerce ajoute son menu puis l'équipe l'active
      if (input.decision === 'approved' && (app.kind === 'restaurant' || app.kind === 'boutique')) {
        const shopId = await this.tools.draftShop(m, app);
        if (shopId) resource = { type: 'shop', id: shopId };
      }
      if (input.decision === 'approved' && app.kind === 'vendor') {
        const itemId = await this.tools.draftCatalogItem(m, app);
        if (itemId) resource = { type: 'catalog-item', id: itemId };
      }
      await m.update(PartnerApplication, { id }, {
        status: input.decision, reviewNote: input.note?.trim() || null, reviewedBy: admin.sub, reviewedAt: new Date(),
        resourceType: resource?.type ?? null, resourceId: resource?.id ?? null,
      });
      await m.save(m.create(AuditLog, { tenantId: app.tenantId, actorId: admin.sub, action: `partner.${input.decision}`, entity: 'partner_application', entityId: id, data: { kind: app.kind, resource } }));
      return { app: await m.findOneByOrFail(PartnerApplication, { id }), user, inviteCode };
    });
    if (result.app.status === 'approved') await this.tools.onApproval(result.app).catch((e: Error) => this.log.warn(`Prospect de ${result.app.id} : ${e.message}`));
    // la décision est enregistrée : un échec d'envoi de l'avis ne doit pas renvoyer une erreur à l'équipe
    await this.notifyDecision(result.app, result.user, result.inviteCode).catch((e: Error) => this.log.warn(`Avis de décision ${result.app.id} : ${e.message}`));
    return result.app;
  }

  private async notifyDecision(app: PartnerApplication, user: User, inviteCode: string | null): Promise<void> {
    const tenant = await this.tenants.byId(app.tenantId);
    const what = PARTNER_LABELS[app.kind];
    const msg = app.status === 'approved'
      ? `${tenant.branding.appName} : votre candidature « ${what} » (${app.businessName}) est acceptée.${app.reviewNote ? ` ${app.reviewNote}` : ''} Notre équipe vous contacte pour la mise en route.${inviteCode ? ` Code de votre parc à donner à vos chauffeurs : ${inviteCode} (app chauffeur > Mon parc).` : ''}${app.kind === 'vehicle_dealer' ? ' Publiez vos offres dans l’app : Mon compte > Mes offres de véhicules.' : ''}${app.kind === 'restaurant' || app.kind === 'boutique' ? ' Ajoutez votre menu dans l’app : Mon compte > Mon commerce.' : ''}`
      : `${tenant.branding.appName} : votre candidature « ${what} » n’a pas été retenue. Motif : ${app.reviewNote}. Vous pouvez en déposer une nouvelle dans l’app.`;
    this.rt.toUser(user.id, 'partner:decision', { id: app.id, status: app.status });
    // push neutre (il transite par Google et s'affiche sur l'écran verrouillé) : le code du parc et le motif partent par SMS
    await this.notifications.push(user.pushToken, app.status === 'approved' ? 'Candidature acceptée' : 'Votre candidature', 'La réponse à votre candidature est arrivée : ouvrez l’app ou lisez notre SMS.', { type: 'partner_decision', id: app.id });
    if (user.phone) await this.notifications.sendSms(user.phone, msg).catch(() => undefined);
  }

  // ------------------------------------------------------------------ webhooks sortants
  /** Crée ou remplace le webhook du partenaire ; le secret n'est montré qu'une fois */
  async setWebhook(user: AuthUser, url: string, events: readonly string[]): Promise<{ url: string; events: WebhookEvent[]; secret: string }> {
    if (!user.tenantId) throw new ForbiddenException();
    const problem = webhookUrlProblem(url);
    if (problem) throw new BadRequestException({ message: problem, code: 'WEBHOOK_URL' });
    const chosen = events.filter((e): e is WebhookEvent => (WEBHOOK_EVENTS as readonly string[]).includes(e));
    if (!chosen.length) throw new BadRequestException(`Choisissez au moins un événement : ${WEBHOOK_EVENTS.join(', ')}`);
    const secret = `whsec_${randomBytes(SECRET_BYTES).toString('hex')}`;
    const repo = this.ds.getRepository(PartnerWebhook);
    await repo.delete({ userId: user.sub });
    await repo.save(repo.create({ tenantId: user.tenantId, userId: user.sub, url, secretSealed: sealText(secret), events: chosen, active: true }));
    return { url, events: chosen, secret };
  }

  async getWebhook(user: AuthUser): Promise<Omit<PartnerWebhook, 'secretSealed'> | null> {
    const w = await this.ds.getRepository(PartnerWebhook).findOne({ where: { userId: user.sub } });
    if (!w) return null;
    const { secretSealed: _hidden, ...rest } = w;
    return rest;
  }

  async deleteWebhook(user: AuthUser): Promise<{ deleted: boolean }> {
    const r = await this.ds.getRepository(PartnerWebhook).delete({ userId: user.sub });
    return { deleted: !!r.affected };
  }

  /** Envoi d'essai, une fois par minute */
  async testWebhook(user: AuthUser): Promise<{ ok: boolean; detail: string }> {
    const w = await this.ds.getRepository(PartnerWebhook).findOne({ where: { userId: user.sub } });
    if (!w) throw new NotFoundException('Aucun webhook configuré');
    if ((await this.redis.set(`whtest:${user.sub}`, '1', 'EX', ONE_MINUTE_S, 'NX')) !== 'OK') throw new BadRequestException('Un essai par minute');
    const r = await deliverWebhook(w.url, openText(w.secretSealed), 'ping', { message: 'Webhook joignable' });
    await this.record(w, r.ok, r.detail);
    return { ok: r.ok, detail: r.detail };
  }

  /** Événement d'une course : vers le commerçant ou l'expéditeur, s'il a un webhook */
  rideChanged(ride: Pick<Ride, 'id' | 'tenantId' | 'status' | 'serviceType' | 'merchantId' | 'passengerId' | 'codAmount' | 'finalFare' | 'estimatedFare' | 'currency'>): void {
    // seules les courses de partenaires (colis, fret, commerçant) intéressent un système externe
    if (ride.serviceType === 'ride' && !ride.merchantId) return;
    const event = RIDE_EVENTS[ride.status];
    if (!event) return;
    this.emit(ride.merchantId ?? ride.passengerId, event, {
      rideId: ride.id,
      status: ride.status,
      serviceType: ride.serviceType,
      fare: ride.finalFare ?? ride.estimatedFare,
      currency: ride.currency,
      codAmount: ride.codAmount ?? null,
    });
  }

  /** Envoi en arrière-plan : n'échoue jamais pour l'appelant */
  emit(userId: string, event: WebhookEvent, data: Record<string, unknown>): void {
    void this.send(userId, event, data);
  }

  private async send(userId: string, event: WebhookEvent, data: Record<string, unknown>): Promise<void> {
    try {
      const w = await this.ds.getRepository(PartnerWebhook).findOne({ where: { userId, active: true } });
      if (w && w.events.includes(event)) await this.attempt(w, event, data, 0);
    } catch (e) {
      this.log.warn(`Webhook ${event} : ${(e as Error).message}`);
    }
  }

  private async attempt(w: PartnerWebhook, event: WebhookEvent, data: Record<string, unknown>, n: number): Promise<void> {
    const r = await deliverWebhook(w.url, openText(w.secretSealed), event, data);
    const failures = await this.record(w, r.ok, r.detail);
    if (r.ok || failures === null) return;
    const delay: number | undefined = RETRY_DELAYS_MS[n as 0 | 1];
    if (delay !== undefined) setTimeout(() => void this.retry(w.id, event, data, n + 1), delay).unref();
  }

  /** Nouvelle tentative : relit l'abonnement (pause, nouvelle adresse) ; une erreur est journalisée, jamais remontée au processus */
  private async retry(webhookId: string, event: WebhookEvent, data: Record<string, unknown>, n: number): Promise<void> {
    try {
      const w = await this.ds.getRepository(PartnerWebhook).findOne({ where: { id: webhookId, active: true } });
      if (w && w.events.includes(event)) await this.attempt(w, event, data, n);
    } catch (e) {
      this.log.warn(`Webhook ${event} (tentative ${n + 1}) : ${(e as Error).message}`);
    }
  }

  /** Enregistre le résultat ; pause après trop d'échecs (le partenaire est prévenu). Renvoie le nombre d'échecs, ou null si en pause */
  private async record(w: PartnerWebhook, ok: boolean, detail: string): Promise<number | null> {
    const repo = this.ds.getRepository(PartnerWebhook);
    if (ok) {
      await repo.update({ id: w.id }, { consecutiveFailures: 0, lastDeliveryAt: new Date(), lastResult: detail });
      return 0;
    }
    await repo.increment({ id: w.id }, 'consecutiveFailures', 1);
    await repo.update({ id: w.id }, { lastDeliveryAt: new Date(), lastResult: detail });
    const fresh = await repo.findOneBy({ id: w.id });
    if (!fresh || fresh.consecutiveFailures < MAX_FAILURES) return fresh?.consecutiveFailures ?? null;
    // une seule mise en pause (et un seul avis), même si plusieurs tentatives échouent en même temps
    const paused = await repo.update({ id: w.id, active: true }, { active: false });
    if (!paused.affected) return null;
    const user = await this.ds.getRepository(User).findOneBy({ id: w.userId });
    await this.notifications.push(user?.pushToken, 'Webhook en pause', `Votre adresse ${new URL(w.url).hostname} ne répond plus : réactivez-la dans l’app après correction.`, { type: 'webhook_paused' });
    return null;
  }
}

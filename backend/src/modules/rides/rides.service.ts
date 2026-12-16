import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import Redis from 'ioredis';
import { In, LessThan, Not, Repository } from 'typeorm';
import { AuthUser } from '../../common/auth';
import { haversineMeters } from '../../common/geo';
import { randomPin, randomToken } from '../../common/util';
import {
  ACTIVE_RIDE_STATUSES,
  Driver,
  PaymentMethod,
  PaymentStatus,
  PromoCode,
  Ride,
  RideBid,
  RideMessage,
  RideStatus,
  SosAlert,
  User,
  UserRole,
  WalletTxType,
  Tenant,
} from '../../database/entities';
import { DispatchService } from '../dispatch/dispatch.service';
import { DriverLocationsService } from '../geo/driver-locations.service';
import { InjectRedis } from '../geo/redis.provider';
import { FilesService } from '../files/files.service';
import { MerchantService } from '../merchant/merchant.service';
import { approx, KNOWN_ADDRESS_LABEL, recipientKey, RideExtensionsService } from '../v9/ride-extensions.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PartnersService } from '../partners/partners.service';
import { PaymentsService } from '../payments/payments.service';
import { PricingService } from '../pricing/pricing.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { TenantsService } from '../tenants/tenants.service';
import { WalletService } from '../wallet/wallet.service';
import { GrowthService } from '../growth/growth.service';
import { normalizePhone } from '../../common/util';
import { CreateRideDto, QuoteDto } from './rides.dto';
import { etaSeconds } from '../dispatch/ranking';
import { reliabilityOf } from './reliability';

/** Chauffeur en retard de plus de 3 minutes sur l'heure annoncée : le passager annule sans frais */
const DRIVER_LATE_GRACE_MS = 3 * 60_000;
/** Voitures montrées au passager avant la commande : rayon (km) et nombre maximal */
const NEARBY_CARS_KM = 5;
const NEARBY_CARS_MAX = 15;
/** Positions ramenées à une grille de ~220 m sur la carte du passager : on ne suit pas un chauffeur précis */
const NEARBY_GRID_DEG = 0.002;
/** Cap arrondi par pas de 45° */
const HEADING_STEP = 45;
/** Moins de 2 voitures d'une catégorie : aucune position montrée (un chauffeur seul serait reconnaissable) */
const NEARBY_MIN_CARS = 2;
/** Nombre affiché plafonné, réponse mise en cache 10 s par case de ~1 km */
const NEARBY_COUNT_CAP = 10;
const NEARBY_CACHE_S = 10;
const NEARBY_CELL_DEG = 0.01;
const snap = (v: number) => Number((Math.round(v / NEARBY_GRID_DEG) * NEARBY_GRID_DEG).toFixed(3));

/** Transitions autorisées du cycle de vie d'une course */
const TRANSITIONS: Record<string, RideStatus[]> = {
  [RideStatus.SCHEDULED]: [RideStatus.SEARCHING, RideStatus.CANCELLED_BY_PASSENGER, RideStatus.CANCELLED_BY_ADMIN],
  [RideStatus.SEARCHING]: [RideStatus.ACCEPTED, RideStatus.NO_DRIVER, RideStatus.CANCELLED_BY_PASSENGER, RideStatus.CANCELLED_BY_ADMIN],
  [RideStatus.ACCEPTED]: [RideStatus.ARRIVED, RideStatus.CANCELLED_BY_PASSENGER, RideStatus.CANCELLED_BY_DRIVER, RideStatus.CANCELLED_BY_ADMIN],
  [RideStatus.ARRIVED]: [RideStatus.IN_PROGRESS, RideStatus.CANCELLED_BY_PASSENGER, RideStatus.CANCELLED_BY_DRIVER, RideStatus.CANCELLED_BY_ADMIN],
  [RideStatus.IN_PROGRESS]: [RideStatus.COMPLETED, RideStatus.CANCELLED_BY_ADMIN],
};

/**
 * Courses de commerce (vitrine, catalogue) : le départ est le comptoir du commerce, pas le client.
 * Ni « passager absent », ni attente payante, ni dédommagement fondés sur l'attente au départ.
 */
export const COMMERCE_SOURCES: readonly string[] = ['shop', 'catalog'];

@Injectable()
export class RidesService {
  private readonly log = new Logger('Rides');
  constructor(
    @InjectRepository(Ride) private readonly rides: Repository<Ride>,
    @InjectRepository(Driver) private readonly drivers: Repository<Driver>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(PromoCode) private readonly promos: Repository<PromoCode>,
    @InjectRepository(SosAlert) private readonly sos: Repository<SosAlert>,
    @InjectRepository(RideBid) private readonly bids: Repository<RideBid>,
    @InjectRepository(RideMessage) private readonly messages: Repository<RideMessage>,
    private readonly growth: GrowthService,
    @InjectRedis() private readonly redis: Redis,
    private readonly tenants: TenantsService,
    private readonly pricing: PricingService,
    private readonly dispatch: DispatchService,
    private readonly payments: PaymentsService,
    private readonly wallet: WalletService,
    private readonly locations: DriverLocationsService,
    private readonly rt: RealtimeGateway,
    private readonly notifications: NotificationsService,
    private readonly files: FilesService,
    private readonly merchant: MerchantService,
    private readonly ext: RideExtensionsService,
    private readonly cfg: ConfigService,
    private readonly partners: PartnersService,
  ) {
    this.dispatch.onTerminal = (ride) => this.afterTerminal(ride);
  }

  /** Étapes communes à toute course qui se termine sans livraison (annulée, sans chauffeur, expirée) */
  private async afterTerminal(ride: Ride) {
    await this.ext.onCancelled(ride);
    await this.merchant.onRideCancelled(ride).catch((e) => this.log.error(`avance ${ride.id} : ${(e as Error).message}`));
  }

  /**
   * Expiration décidée par le planificateur (recherche trop longue, réservation oubliée) : même
   * chemin que les autres fins de course, pour libérer colis, relais et avances.
   */
  async expire(ride: Ride, to: RideStatus.NO_DRIVER | RideStatus.CANCELLED_BY_ADMIN, reason?: string) {
    try {
      await this.transition(ride, to, reason ? { cancelReason: reason } : {});
      return true;
    } catch {
      return false; // déjà changée entre-temps
    }
  }

  // --------------------------------------------------------------- passager
  private normalizeOptional(tenant: Tenant, raw?: string) {
    if (!raw) return undefined;
    try {
      return normalizePhone(raw, tenant.phonePrefix);
    } catch {
      throw new BadRequestException('Numéro de téléphone invalide');
    }
  }

  async quote(user: AuthUser, dto: QuoteDto) {
    const tenant = await this.tenants.byId(user.tenantId!);
    await this.ext.prepare(tenant, user.sub, dto as any, this.normalizeOptional(tenant, dto.recipientPhone));
    const res = await this.pricing.quotes(tenant, user.sub, dto);
    // « voiture à 4 min » : délai de la voiture libre la plus proche, par catégorie
    const near = await this.nearbySummary(tenant.id, res.quotes.map((q) => q.vehicleClassCode), dto.pickupLat, dto.pickupLng);
    return { ...res, quotes: res.quotes.map((q) => ({ ...q, pickupEtaMin: near.get(q.vehicleClassCode)?.etaMin ?? null })) };
  }

  /** Voitures libres autour d'un point, par catégorie : nombre, délai de la plus proche, positions approchées */
  private async nearbySummary(tenantId: string, codes: string[], lat: number, lng: number) {
    const speed = this.cfg.get<number>('routing.avgSpeedKmh')!;
    const out = new Map<string, { etaMin: number | null; count: number; cars: { lat: number; lng: number; heading: number }[] }>();
    for (const code of [...new Set(codes)]) {
      const list = await this.locations.nearby(tenantId, code, lat, lng, NEARBY_CARS_KM, new Set());
      out.set(code, {
        etaMin: list.length ? Math.max(1, Math.ceil(etaSeconds(list[0].distanceM, speed) / 60)) : null,
        count: list.length,
        cars: list.length < NEARBY_MIN_CARS ? [] : list.map((c) => ({ lat: snap(c.lat), lng: snap(c.lng), heading: (Math.round(c.heading / HEADING_STEP) * HEADING_STEP) % 360 })),
      });
    }
    return out;
  }

  /**
   * Carte du passager avant la commande : voitures libres autour de lui et délai par catégorie.
   * Positions arrondies à ~100 m, sans identifiant : on montre l'offre, pas des chauffeurs précis.
   */
  async nearbyCars(user: AuthUser, lat: number, lng: number, service = 'ride') {
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw new BadRequestException('Position invalide');
    if (!['ride', 'delivery', 'moving', 'freight'].includes(service)) throw new BadRequestException('Service inconnu');
    // une ville desservie par la marque seulement ; même réponse pour toute la case (~1 km) pendant 10 s
    const city = await this.pricing.cityFor(user.tenantId!, lat, lng);
    const cell = `nearby:${user.tenantId}:${service}:${Math.round(lat / NEARBY_CELL_DEG)}:${Math.round(lng / NEARBY_CELL_DEG)}`;
    const cached = await this.redis.get(cell);
    if (cached) return JSON.parse(cached) as unknown;
    const codes = await this.pricing.activeClassCodes(user.tenantId!, city.id, service);
    const near = await this.nearbySummary(user.tenantId!, codes, lat, lng);
    const cars: { lat: number; lng: number; heading: number; vehicleClassCode: string }[] = [];
    const seen = new Set<string>();
    for (const [code, v] of near) {
      for (const c of v.cars) {
        const key = `${c.lat},${c.lng}`;
        if (seen.has(key) || cars.length >= NEARBY_CARS_MAX) continue;
        seen.add(key);
        cars.push({ ...c, vehicleClassCode: code });
      }
    }
    const out = { classes: [...near].map(([code, v]) => ({ vehicleClassCode: code, etaMin: v.etaMin, count: Math.min(v.count, NEARBY_COUNT_CAP) })), cars };
    await this.redis.set(cell, JSON.stringify(out), 'EX', NEARBY_CACHE_S);
    return out;
  }

  /** Attente facturable à cet instant (0 si l'option est coupée pour la marque) */
  private async accruedWaiting(ride: Ride): Promise<number> {
    if (!(await this.waitingCounts(ride))) return 0;
    return this.pricing.waitingFee(ride);
  }

  /** Attente au point de départ, affichée au passager et au chauffeur : fin des minutes gratuites, prix de la minute */
  private async waitingInfo(ride: Ride) {
    if (!ride.arrivedAt || !(await this.waitingCounts(ride))) return null;
    const t = await this.pricing.waitingTerms(ride);
    const from = Math.max(new Date(ride.arrivedAt).getTime(), ride.scheduledAt ? new Date(ride.scheduledAt).getTime() : 0);
    return { freeUntil: new Date(from + t.freeMinutes * 60_000), freeMinutes: t.freeMinutes, perMinute: t.perMinute, accrued: await this.pricing.waitingFee(ride) };
  }

  /**
   * L'attente ne compte que si l'option est active et si le chauffeur s'est déclaré arrivé à moins
   * de 500 m du client : appuyer sur « arrivé » de loin ne fait pas payer d'attente au passager.
   */
  private async waitingCounts(ride: Ride): Promise<boolean> {
    // le retard d'un commerce n'est pas payé par le client
    if (COMMERCE_SOURCES.includes(ride.source)) return false;
    if (TenantsService.features(await this.tenants.byId(ride.tenantId)).paidWaiting === false) return false;
    return (await this.redis.exists(`arrivednear:${ride.id}`)) === 1;
  }

  private async nextRideFor(driverId: string, rideId: string) {
    const next = await this.dispatch.nextRideOf(driverId);
    return next && next !== rideId ? next : null;
  }

  async create(user: AuthUser, dto: CreateRideDto, opts: { source?: string; merchantId?: string; convoyId?: string; discountBps?: number; allowConcurrent?: boolean } = {}) {
    const tenant = await this.tenants.byId(user.tenantId!);
    const f = TenantsService.features(tenant);
    if (f.riderSelfie) {
      const me = await this.users.findOneBy({ id: user.sub });
      if (!me?.selfieVerifiedAt) throw new ForbiddenException({ message: 'Vérifiez votre identité par un selfie avant votre première course', code: 'SELFIE_REQUIRED' });
    }
    const active = await this.rides.findOne({ where: { passengerId: user.sub, status: In(ACTIVE_RIDE_STATUSES) } });
    if (active && !dto.scheduledAt && !opts.allowConcurrent) throw new ConflictException({ message: 'Vous avez déjà une course en cours', rideId: active.id });
    this.payments.assertMethodAllowed(tenant, dto.paymentMethod);

    const serviceType = dto.serviceType ?? 'ride';
    const pricingMode = dto.pricingMode ?? 'fixed';
    if (serviceType === 'delivery' && !f.delivery) throw new BadRequestException('Livraison de colis non disponible');
    if (serviceType === 'moving' && !f.moving) throw new BadRequestException('Déménagement non disponible');
    if (serviceType === 'freight' && !f.freight) throw new BadRequestException('Fret non disponible');
    const heavy = serviceType === 'moving' || serviceType === 'freight';
    if (heavy && !dto.cargo?.description?.trim()) throw new BadRequestException({ message: 'Décrivez ce qu’il faut transporter', code: 'CARGO_REQUIRED' });
    if (dto.codAmount) {
      if (!f.cashOnDelivery) throw new BadRequestException('Paiement à la livraison non disponible');
      if (serviceType !== 'delivery') throw new BadRequestException({ message: 'Le paiement à la livraison concerne les colis', code: 'COD_DELIVERY_ONLY' });
      if (!dto.recipientPhone) throw new BadRequestException('Téléphone du destinataire requis pour le paiement à la livraison');
    }
    if (serviceType === 'freight' && !dto.cargo?.weightKg) throw new BadRequestException({ message: 'Indiquez le poids approximatif du chargement', code: 'CARGO_WEIGHT_REQUIRED' });
    if (pricingMode === 'offer' && !f.negotiation) throw new BadRequestException('Prix proposé non disponible');
    if (dto.stops?.length && !f.multiStop) throw new BadRequestException('Arrêts non disponibles');
    if (serviceType === 'delivery' && (!dto.recipientPhone || !dto.recipientName)) throw new BadRequestException('Nom et téléphone du destinataire requis');

    let scheduledAt: Date | null = null;
    if (dto.scheduledAt) {
      if (!f.scheduled) throw new BadRequestException('Réservation à l’avance non disponible');
      scheduledAt = new Date(dto.scheduledAt);
      const delta = scheduledAt.getTime() - Date.now();
      // déménagements et transports de marchandises se planifient plus longtemps à l'avance
      const maxDays = heavy ? 30 : 7;
      if (delta < 20 * 60_000 || delta > maxDays * 86400_000) throw new BadRequestException(`Réservez entre 20 minutes et ${maxDays} jours à l’avance`);
      if (pricingMode === 'offer') throw new BadRequestException('Le prix proposé n’est pas disponible pour une réservation');
    }

    const phone = (raw?: string) => {
      if (!raw) return undefined;
      try {
        return normalizePhone(raw, tenant.phonePrefix);
      } catch {
        throw new BadRequestException('Numéro de téléphone invalide');
      }
    };

    if (dto.codAmount && dto.relayPointId) throw new BadRequestException({ message: 'Le paiement à la livraison se fait en main propre : pas de point relais', code: 'COD_RELAY' });
    const { relay } = await this.ext.prepare(tenant, user.sub, dto as any, phone(dto.recipientPhone));
    const { cityId, quotes } = await this.pricing.quotes(tenant, user.sub, dto);
    const q = quotes.find((x) => x.vehicleClassCode === dto.vehicleClassCode);
    if (!q) throw new BadRequestException('Catégorie indisponible');

    let fare = q.fare;
    if (pricingMode === 'offer') {
      if (!dto.offeredFare) throw new BadRequestException('Indiquez votre prix');
      if (dto.offeredFare < q.minOffer) throw new BadRequestException(`Prix trop bas : minimum ${q.minOffer} ${tenant.currency}`);
      fare = dto.offeredFare;
    }

    // remise de groupe (convois)
    const groupDiscount = opts.discountBps ? Math.round((fare * Math.min(opts.discountBps, 5000)) / 10_000) : 0;
    const ride = await this.rides.save(
      this.rides.create({
        tenantId: tenant.id,
        cityId,
        passengerId: user.sub,
        vehicleClassCode: q.vehicleClassCode,
        status: scheduledAt ? RideStatus.SCHEDULED : RideStatus.SEARCHING,
        serviceType,
        pricingMode,
        offeredFare: pricingMode === 'offer' ? fare : null,
        recommendedFare: q.fare,
        stops: dto.stops ?? [],
        scheduledAt,
        riderName: dto.riderName,
        riderPhone: phone(dto.riderPhone),
        recipientName: dto.recipientName,
        recipientPhone: phone(dto.recipientPhone),
        packageDescription: dto.packageDescription ?? dto.cargo?.description,
        // code remis à l'arrivée : prouve la livraison (colis, déménagement, fret)
        deliveryCode: serviceType !== 'ride' ? randomPin(4) : undefined,
        cargo: dto.cargo ? { ...dto.cargo, description: dto.cargo.description.trim() } : null,
        extras: q.extras?.total ? q.extras : null,
        codAmount: serviceType === 'delivery' ? dto.codAmount ?? null : null,
        merchantId: opts.merchantId ?? null,
        source: opts.source ?? 'app',
        convoyId: opts.convoyId ?? null,
        dropoffLandmark: dto.dropoffLandmark?.trim() || null,
        relayPointId: relay?.id ?? null,
        offerCode: dto.offerCode?.toLowerCase() ?? null,
        pickupLat: dto.pickupLat,
        pickupLng: dto.pickupLng,
        pickupAddress: dto.pickupAddress ?? '',
        dropoffLat: dto.dropoffLat,
        dropoffLng: dto.dropoffLng,
        dropoffAddress: dto.dropoffAddress ?? '',
        passengerNote: dto.note,
        estimatedDistanceM: q.distanceM,
        estimatedDurationS: q.durationS,
        estimatedFare: fare - groupDiscount,
        // pas de remise promo cumulée avec un prix négocié
        surgeMultiplier: pricingMode === 'offer' ? 1 : q.surgeMultiplier,
        discount: (pricingMode === 'offer' ? 0 : q.discount) + groupDiscount,
        promoCode: pricingMode === 'fixed' && q.discount ? dto.promoCode?.toUpperCase() : undefined,
        currency: tenant.currency,
        paymentMethod: dto.paymentMethod,
        startPin: randomPin(4),
        shareToken: randomToken(12),
      }),
    );
    await this.ext.afterCreate(ride, relay);
    this.rt.toAdmins(tenant.id, 'ride:new', { rideId: ride.id });
    if (!scheduledAt) await this.launchSearch(ride);
    return this.view(ride.id, user);
  }

  /** Démarre la recherche (immédiatement, ou à l'approche d'une réservation) */
  async launchSearch(ride: Ride) {
    if (ride.pricingMode === 'offer') await this.dispatch.broadcast(ride.id);
    // un client qui annule souvent après l'acceptation voit sa recherche démarrer un peu plus tard
    // (sans calcul possible, la recherche part tout de suite : jamais de course créée sans recherche)
    else await this.dispatch.start(ride.id, await this.reliability(ride.passengerId).then((r) => r.searchDelayMs, () => 0));
  }

  /**
   * Fiabilité du client sur ses 30 dernières courses (90 jours) : annulations après l'acceptation
   * d'un chauffeur et absences au départ. Une annulation gratuite pour retard du chauffeur ne compte pas.
   * Gardée 10 minutes en cache.
   */
  async reliability(userId: string) {
    const key = `prel:${userId}`;
    const cached = await this.redis.get(key);
    if (cached) return reliabilityOf(JSON.parse(cached));
    const [row] = await this.rides.query(
      `SELECT count(*) FILTER (WHERE status = 'completed')::int AS completed,
              count(*) FILTER (WHERE status = 'cancelled_by_passenger' AND "acceptedAt" IS NOT NULL
                                 AND NOT ("pickupEtaAt" IS NOT NULL AND "cancelledAt" > "pickupEtaAt" + interval '3 minutes'))::int AS "lateCancels",
              count(*) FILTER (WHERE status = 'cancelled_by_driver' AND "cancelReason" = 'passenger_no_show')::int AS "noShows"
         FROM (SELECT status, "acceptedAt", "pickupEtaAt", "cancelledAt", "cancelReason" FROM rides
                WHERE "passengerId" = $1 AND "createdAt" > now() - interval '90 days'
                  AND status IN ('completed', 'cancelled_by_passenger', 'cancelled_by_driver')
                ORDER BY "createdAt" DESC LIMIT 30) r`,
      [userId],
    );
    const stats = { completed: row?.completed ?? 0, lateCancels: row?.lateCancels ?? 0, noShows: row?.noShows ?? 0 };
    await this.redis.set(key, JSON.stringify(stats), 'EX', 600);
    return reliabilityOf(stats);
  }

  /** Appelé par le planificateur pour les réservations dont l'heure approche */
  async activateScheduled(ride: Ride) {
    const res = await this.rides.update({ id: ride.id, status: RideStatus.SCHEDULED }, { status: RideStatus.SEARCHING });
    if (!res.affected) return;
    ride.status = RideStatus.SEARCHING;
    await this.broadcast(ride);
    await this.launchSearch(ride);
  }

  // ------------------------------------------------------- prix proposé / offres
  async placeBid(user: AuthUser, rideId: string, amount?: number) {
    const driverId = this.driverId(user);
    const ride = await this.load(rideId);
    if (ride.pricingMode !== 'offer' || ride.status !== RideStatus.SEARCHING) throw new BadRequestException('Demande plus disponible');
    if (!(await this.dispatch.wasBroadcastTo(rideId, driverId))) throw new ForbiddenException();
    const price = amount ?? ride.offeredFare!;
    if (price < ride.offeredFare! || price > Math.max(ride.offeredFare! * 2, ride.recommendedFare ?? 0)) {
      throw new BadRequestException('Contre-offre hors limites');
    }
    const pos = await this.locations.position(driverId);
    const dist = pos ? Math.round(haversineMeters(pos.lat, pos.lng, ride.pickupLat, ride.pickupLng)) : 0;
    let bid = await this.bids.findOne({ where: { rideId, driverId } });
    bid = await this.bids.save(Object.assign(bid ?? this.bids.create({ rideId, driverId }), { amount: price, status: 'pending', distanceToPickupM: dist }));
    this.rt.toUser(ride.passengerId, 'ride:bid', { rideId, bidId: bid.id });
    return bid;
  }

  async withdrawBid(user: AuthUser, rideId: string) {
    await this.bids.update({ rideId, driverId: this.driverId(user), status: 'pending' }, { status: 'withdrawn' });
    const ride = await this.load(rideId);
    this.rt.toUser(ride.passengerId, 'ride:bid', { rideId });
    return { ok: true };
  }

  /** Offres en cours, du moins cher au plus cher, avec le profil du chauffeur */
  async listBids(user: AuthUser, rideId: string) {
    const ride = await this.load(rideId);
    if (ride.passengerId !== user.sub) throw new ForbiddenException();
    const bids = await this.bids.find({
      where: { rideId, status: 'pending' },
      relations: { driver: { user: true } },
      order: { amount: 'ASC' },
    });
    return bids.map((b) => ({
      id: b.id,
      amount: b.amount,
      distanceToPickupM: b.distanceToPickupM,
      etaMinutes: Math.max(1, Math.round(b.distanceToPickupM / 1000 / 0.4)), // ~24 km/h en ville
      driver: {
        firstName: b.driver?.user?.firstName,
        rating: b.driver?.user?.rating,
        completedRides: b.driver?.completedRides,
        vehicle: [b.driver?.vehicleMake, b.driver?.vehicleModel, b.driver?.vehicleColor].filter(Boolean).join(' '),
        avatarUrl: b.driver?.user?.avatarUrl,
      },
    }));
  }

  async acceptBid(user: AuthUser, rideId: string, bidId: string) {
    const ride = await this.load(rideId);
    if (ride.passengerId !== user.sub) throw new ForbiddenException();
    const bid = await this.bids.findOne({ where: { id: bidId, rideId, status: 'pending' } });
    if (!bid) throw new NotFoundException('Offre expirée');
    await this.assertCodExposure(rideId, bid.driverId);
    const ok = await this.dispatch.assignFromBid(rideId, bid.driverId, bid.amount);
    if (!ok) {
      await this.bids.update({ id: bid.id }, { status: 'withdrawn' });
      throw new ConflictException('Ce chauffeur vient de prendre une autre course, choisissez une autre offre');
    }
    await this.bids.update({ id: bid.id }, { status: 'accepted' });
    await this.bids.update({ rideId, status: 'pending' }, { status: 'rejected' });
    const accepted = await this.load(rideId);
    await this.afterAccepted(accepted);
    return this.view(rideId, user);
  }

  /** Le passager augmente son prix : nouvelle diffusion */
  async raiseOffer(user: AuthUser, rideId: string, offeredFare: number) {
    const ride = await this.load(rideId);
    if (ride.passengerId !== user.sub || ride.pricingMode !== 'offer') throw new ForbiddenException();
    if (![RideStatus.SEARCHING, RideStatus.NO_DRIVER].includes(ride.status)) throw new BadRequestException();
    if (offeredFare <= (ride.offeredFare ?? 0)) throw new BadRequestException('Le nouveau prix doit être plus élevé');
    const res = await this.rides.update({ id: ride.id, status: In([RideStatus.SEARCHING, RideStatus.NO_DRIVER]) }, { offeredFare, estimatedFare: offeredFare, status: RideStatus.SEARCHING });
    if (!res.affected) throw new ConflictException('La course a changé entre-temps (offre acceptée ?)');
    await this.bids.update({ rideId, status: 'pending', amount: LessThan(offeredFare) }, { status: 'rejected' });
    await this.dispatch.broadcast(ride.id);
    return this.view(rideId, user);
  }

  async retrySearch(user: AuthUser, rideId: string) {
    const ride = await this.load(rideId);
    if (ride.passengerId !== user.sub) throw new ForbiddenException();
    if (ride.status !== RideStatus.NO_DRIVER) throw new BadRequestException('La course n’est pas en échec de recherche');
    ride.status = RideStatus.SEARCHING;
    await this.rides.save(ride);
    await this.launchSearch(ride);
    return this.view(ride.id, user);
  }

  async cancelByPassenger(user: AuthUser, rideId: string, reason?: string) {
    const ride = await this.load(rideId);
    if (ride.passengerId !== user.sub) throw new ForbiddenException();
    // frais d'annulation si le chauffeur est déjà arrivé (ou accepté depuis > 3 min)
    let fee = 0;
    const late = ride.acceptedAt && Date.now() - ride.acceptedAt.getTime() > 3 * 60_000;
    // chauffeur très en retard sur l'heure d'arrivée annoncée : l'annulation reste gratuite
    const driverLate = ride.status === RideStatus.ACCEPTED && !!ride.pickupEtaAt && Date.now() > new Date(ride.pickupEtaAt).getTime() + DRIVER_LATE_GRACE_MS;
    if (!driverLate && (ride.status === RideStatus.ARRIVED || (ride.status === RideStatus.ACCEPTED && late))) {
      // après l'arrivée du chauffeur : frais d'annulation et attente déjà écoulée
      fee = (await this.pricing.cancellationFee(ride)) + (ride.status === RideStatus.ARRIVED ? await this.accruedWaiting(ride) : 0);
    }
    await this.transition(ride, RideStatus.CANCELLED_BY_PASSENGER, { cancelReason: reason, cancellationFeeCharged: fee });
    if (fee && ride.driverId && (await this.compensationAllowed(ride))) {
      // dédommagement du chauffeur, avancé par la plateforme
      await this.wallet.apply(ride.tenantId, ride.driverId, WalletTxType.BONUS, fee, { rideId: ride.id, note: 'Frais d’annulation passager' });
    }
    return this.view(ride.id, user);
  }

  async rateDriver(user: AuthUser, rideId: string, rating: number, comment?: string) {
    const ride = await this.load(rideId);
    if (ride.passengerId !== user.sub || ride.status !== RideStatus.COMPLETED) throw new ForbiddenException();
    if (ride.passengerRating) throw new BadRequestException('Déjà noté');
    ride.passengerRating = rating;
    ride.passengerComment = comment;
    await this.rides.save(ride);
    const driver = await this.drivers.findOneByOrFail({ id: ride.driverId! });
    await this.applyRating(driver.userId, rating);
    return { ok: true };
  }

  // -------------------------------------------------------------- chauffeur
  async accept(user: AuthUser, rideId: string) {
    const driverId = this.driverId(user);
    await this.assertCodExposure(rideId, driverId);
    const ok = await this.dispatch.accept(rideId, driverId);
    if (!ok) throw new ConflictException('Course déjà attribuée ou offre expirée');
    await this.afterAccepted(await this.load(rideId));
    return this.view(rideId, user);
  }

  /** Notifications après attribution : passager, proche transporté, destinataire du colis */
  private async afterAccepted(ride: Ride) {
    await this.broadcast(ride);
    const passenger = await this.users.findOneBy({ id: ride.passengerId });
    await this.notifications.push(passenger?.passengerPushToken ?? passenger?.pushToken, 'Chauffeur trouvé', 'Votre chauffeur est en route', { rideId: ride.id });
    const driver = await this.drivers.findOne({ where: { id: ride.driverId! }, relations: { user: true } });
    const tenant = await this.tenants.byId(ride.tenantId);
    const app = tenant.branding.appName;
    const track = `${this.cfg.get<string>('publicUrl')}/t/${ride.shareToken}`;
    const veh = `${driver?.vehicleMake ?? ''} ${driver?.vehicleModel ?? ''} ${driver?.vehiclePlate ?? ''}`.trim();
    const sms = (to: string | undefined, text: string) => (to ? this.notifications.sendSms(to, text).catch(() => undefined) : undefined);
    // commande sans application (USSD / SMS) : tout passe par SMS
    if (['ussd', 'sms'].includes(ride.source) && passenger?.phone) {
      await sms(passenger.phone, `${app} : chauffeur ${driver?.user?.firstName ?? ''} en route, ${veh}. Code de démarrage : ${ride.startPin}.${ride.deliveryCode ? ` Code de livraison : ${ride.deliveryCode}.` : ''}`);
    }
    if (ride.riderPhone) {
      await sms(ride.riderPhone, `${app} : ${passenger?.firstName || 'Un proche'} vous a commandé une course. Chauffeur ${driver?.user?.firstName ?? ''}, ${veh}. Code de démarrage : ${ride.startPin}. Suivi : ${track}`);
    }
    if (ride.serviceType !== 'ride' && ride.recipientPhone && !(await this.ext.notifyRelay(ride, app))) {
      const cod = !ride.codAmount || ride.codCollectedAt ? ''
        : PaymentsService.cashAllowed(tenant)
          ? ` Montant à régler : ${ride.codAmount} ${ride.currency}, au livreur ou par mobile money : ${this.merchant.codPayLink(ride.id)}.`
          : ` Payez ${ride.codAmount} ${ride.currency} par mobile money avant la remise : ${this.merchant.codPayLink(ride.id)}.`;
      await sms(ride.recipientPhone, `${app} : un colis arrive pour vous (${ride.packageDescription ?? 'colis'}).${cod} Donnez le code ${ride.deliveryCode} au livreur à la remise. Suivi : ${track}?r=${recipientKey(ride.id)}`);
    }
  }

  /**
   * Paiement à la livraison : un livreur qui porte déjà trop d'argent encaissé non reversé
   * n'accepte plus de colis à encaisser (borne la perte si un livreur disparaît avec l'argent).
   */
  private async assertCodExposure(rideId: string, driverId: string) {
    const ride = await this.rides.findOne({ where: { id: rideId }, select: ['id', 'codAmount', 'tenantId'] });
    if (!ride?.codAmount) return;
    // sans espèces, le livreur ne porte jamais l'argent du colis : rien à borner
    if (!PaymentsService.cashAllowed(await this.tenants.byId(ride.tenantId))) return;
    const driver = await this.drivers.findOneByOrFail({ id: driverId });
    const max = this.cfg.get<number>('payments.codDriverMaxExposure') ?? 300000;
    if (driver.walletBalance - ride.codAmount < -max) {
      throw new ForbiddenException({ message: 'Reversez d’abord l’argent encaissé lors de vos livraisons pour accepter ce colis', code: 'COD_EXPOSURE' });
    }
  }

  async decline(user: AuthUser, rideId: string) {
    await this.dispatch.decline(rideId, this.driverId(user));
    return { ok: true };
  }

  async arrived(user: AuthUser, rideId: string) {
    const ride = await this.ownRideAsDriver(user, rideId);
    // course suivante (commande en chaîne) : on termine d'abord celle en cours
    if ((await this.dispatch.nextRideOf(ride.driverId!)) === ride.id) {
      throw new BadRequestException({ message: 'Terminez d’abord votre course en cours', code: 'NEXT_RIDE_PENDING' });
    }
    await this.transition(ride, RideStatus.ARRIVED, { arrivedAt: new Date() });
    const pos = await this.locations.position(ride.driverId!);
    if (pos && haversineMeters(pos.lat, pos.lng, ride.pickupLat, ride.pickupLng) <= 500) await this.redis.set(`arrivednear:${ride.id}`, '1', 'EX', 6 * 3600);
    const passenger = await this.users.findOneBy({ id: ride.passengerId });
    if (COMMERCE_SOURCES.includes(ride.source)) {
      await this.notifications.push(passenger?.passengerPushToken ?? passenger?.pushToken, 'Votre livreur est au commerce', 'Il récupère votre commande puis vient vers vous.', { rideId });
    } else {
      await this.notifications.push(passenger?.passengerPushToken ?? passenger?.pushToken, 'Votre chauffeur est arrivé', 'Ouvrez l’app pour voir votre code de démarrage', { rideId });
    }
    return this.view(rideId, user);
  }

  async start(user: AuthUser, rideId: string, pin: string) {
    const ride = await this.ownRideAsDriver(user, rideId);
    const who = COMMERCE_SOURCES.includes(ride.source) ? 'au commerce (écran de la commande)' : 'au passager';
    await this.checkCode(ride, 'start', pin, ride.startPin, `Code incorrect : demandez le code ${who}`);
    if (this.needsProof(ride) && !ride.proofPhotos?.some((p) => p.stage === 'pickup')) {
      throw new BadRequestException({ message: 'Photographiez le chargement avant de partir', code: 'PROOF_REQUIRED', stage: 'pickup' });
    }
    await this.redis.del(`ridedist:${ride.id}`, `ridelast:${ride.id}`, `rideanchor:${ride.id}`);
    await this.redis.set(`ridemove:${ride.id}`, String(Date.now()), 'EX', 6 * 3600);
    // attente payante : minutes au-delà des minutes gratuites, figées au départ et ajoutées au prix
    await this.transition(ride, RideStatus.IN_PROGRESS, { startedAt: new Date(), waitingFee: await this.accruedWaiting(ride) });
    return this.view(rideId, user);
  }

  /** Déménagement et fret : photo du chargement au départ et à l'arrivée (litiges, assurance) */
  private needsProof(ride: Ride) {
    return ride.serviceType === 'moving' || ride.serviceType === 'freight';
  }

  /** Photo preuve prise par le chauffeur (chiffrée au repos, 8 maximum par course) */
  async addProof(user: AuthUser, rideId: string, stage: 'pickup' | 'dropoff', file?: Express.Multer.File) {
    const ride = await this.ownRideAsDriver(user, rideId);
    if (!file) throw new BadRequestException('Photo manquante');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) throw new BadRequestException('Une photo est attendue');
    const allowed = stage === 'pickup' ? [RideStatus.ARRIVED, RideStatus.IN_PROGRESS] : [RideStatus.IN_PROGRESS];
    if (!allowed.includes(ride.status)) throw new BadRequestException(stage === 'pickup' ? 'Arrivez d’abord au point de chargement' : 'Démarrez d’abord la course');
    if ((ride.proofPhotos?.length ?? 0) >= 8) throw new BadRequestException('8 photos maximum par course');
    const name = await this.files.save(file.buffer, file.mimetype);
    const photos = [...(ride.proofPhotos ?? []), { stage, file: name, at: new Date().toISOString() }];
    await this.rides.update({ id: ride.id }, { proofPhotos: photos });
    this.rt.toUser(ride.passengerId, 'ride:proof', { rideId: ride.id, stage });
    return this.view(ride.id, user);
  }

  async complete(user: AuthUser, rideId: string, deliveryCode?: string, codCash?: boolean) {
    const ride = await this.ownRideAsDriver(user, rideId);
    if (ride.status !== RideStatus.IN_PROGRESS) throw new BadRequestException('La course n’a pas démarré');
    if (this.needsProof(ride) && !ride.proofPhotos?.some((p) => p.stage === 'dropoff')) {
      throw new BadRequestException({ message: 'Photographiez le chargement livré avant de terminer', code: 'PROOF_REQUIRED', stage: 'dropoff' });
    }
    if (ride.serviceType !== 'ride') await this.checkCode(ride, 'delivery', deliveryCode, ride.deliveryCode, 'Code de livraison incorrect : demandez-le au destinataire');
    // destinataire en train de payer par mobile money : on attend l'opérateur (sinon le livreur serait
    // débité d'espèces jamais reçues, ou le destinataire paierait deux fois)
    if (ride.codAmount && !ride.codCollectedAt) ride.codCollectedAt = await this.merchant.settlePendingCod(ride, !!codCash);
    // sans espèces, le colis contre paiement n'est remis qu'une fois payé par mobile money
    if (ride.codAmount && !ride.codCollectedAt && !PaymentsService.cashAllowed(await this.tenants.byId(ride.tenantId))) {
      // le livreur ne peut pas sortir seul d'une livraison impayée : l'équipe est prévenue (une fois par 10 min)
      if (await this.redis.set(`codunpaid:${ride.id}`, '1', 'EX', 600, 'NX')) {
        this.rt.toAdmins(ride.tenantId, 'ride:flagged', { rideId: ride.id, flags: ['cod_unpaid'] });
      }
      throw new BadRequestException({ message: 'Le destinataire n’a pas encore payé : renvoyez-lui le lien de paiement', code: 'COD_UNPAID' });
    }
    const tracked = Number(await this.redis.get(`ridedist:${ride.id}`)) || 0;
    const durationS = Math.round((Date.now() - (ride.startedAt?.getTime() ?? Date.now())) / 1000);
    const pos = await this.locations.position(ride.driverId!);
    const fromDropoff = pos ? haversineMeters(pos.lat, pos.lng, ride.dropoffLat, ride.dropoffLng) : 0;
    const flags: string[] = [];
    const jumps = Number(await this.redis.get(`ridejumps:${ride.id}`)) || 0;
    if (jumps >= 3) flags.push(`gps_jumps:${jumps}`);
    // Distance retenue :
    //  - suivi GPS correct (≥ 50 % de l'estimation) → distance réelle
    //  - suivi faible MAIS chauffeur à destination → trou de GPS, on garde l'estimation
    //  - suivi faible ET chauffeur loin de la destination → fin anticipée : facturée au réel, signalée
    let distanceM: number;
    if (tracked >= ride.estimatedDistanceM * 0.5) distanceM = tracked;
    else if (!pos || fromDropoff <= 1000) distanceM = ride.estimatedDistanceM;
    else {
      distanceM = tracked;
      flags.push(`early_end:${Math.round(fromDropoff)}m_from_dropoff`);
    }
    if (durationS < 60 && tracked < 200 && fromDropoff > 1000) {
      // terminer sur place une course qui vient de démarrer : refusé (fraude la plus courante)
      throw new BadRequestException('Vous n’êtes pas à destination. Si le passager descend ici, annulez avec le support.');
    }
    // prix négocié = prix convenu ; sinon recalcul plafonné (fin anticipée : au réel, sans plancher sur le devis)
    let finalFare = ride.pricingMode === 'offer'
      ? ride.estimatedFare
      : flags.some((f) => f.startsWith('early_end'))
        ? await this.pricing.actualFare(ride, distanceM, durationS)
        : await this.pricing.finalFare(ride, distanceM, durationS);
    // attente payante au départ, hors plafond du devis (le passager l'a vue s'afficher pendant l'attente)
    finalFare += ride.waitingFee ?? 0;
    // crédit passager (parrainage…) : financé par la plateforme comme une remise
    const passenger = await this.users.findOneByOrFail({ id: ride.passengerId });
    const creditUsed = Math.min(passenger.creditBalance, finalFare);
    finalFare -= creditUsed;
    await this.transition(ride, RideStatus.COMPLETED, {
      completedAt: new Date(),
      finalFare,
      actualDistanceM: distanceM,
      creditUsed,
      discount: ride.discount + creditUsed,
      // les drapeaux déjà posés (course en chaîne…) sont conservés
      flags: [...new Set([...(ride.flags ?? []), ...flags])],
    });
    // crédit consommé APRÈS le passage à « terminée » (un double appui ne le prélève pas deux fois),
    // et seulement s'il est toujours disponible
    if (creditUsed > 0) {
      await this.users.createQueryBuilder().update(User).set({ creditBalance: () => `"creditBalance" - ${Number(creditUsed)}` })
        .where('id = :id AND "creditBalance" >= :c', { id: passenger.id, c: creditUsed }).execute();
    }
    const done = await this.load(rideId);
    // paiement à la livraison : montant encaissé par le livreur, crédité au commerçant
    if (done.codAmount) await this.merchant.collect(done);
    await this.ext.onCompleted(done);
    if (done.promoCode) await this.promos.increment({ tenantId: done.tenantId, code: done.promoCode }, 'usedCount', 1);
    if (flags.length) this.rt.toAdmins(done.tenantId, 'ride:flagged', { rideId: done.id, flags });
    if (finalFare === 0 && done.paymentMethod !== PaymentMethod.CASH) {
      // entièrement couverte par le crédit : rien à payer en ligne
      await this.rides.update({ id: done.id }, { paymentMethod: PaymentMethod.CASH });
      done.paymentMethod = PaymentMethod.CASH;
    }

    if (done.paymentMethod === PaymentMethod.CASH) {
      await this.rides.update({ id: done.id }, { paymentStatus: PaymentStatus.SUCCEEDED });
      await this.wallet.settleRide(await this.tenants.byId(done.tenantId), done.id);
    } else {
      const payment = await this.payments.initiateRidePayment(done).catch((e: Error) => {
        // la course est terminée : le chauffeur peut encaisser en espèces (collect-cash)
        this.rt.toUser(done.passengerId, 'payment:required', { rideId: done.id, amount: done.finalFare, currency: done.currency, status: 'failed', reason: e.message });
        return null;
      });
      if (payment) this.rt.toUser(done.passengerId, 'payment:required', {
        rideId: done.id,
        amount: payment.amount,
        currency: payment.currency,
        checkoutUrl: payment.checkoutUrl,
        reference: payment.reference,
        status: payment.status,
      });
    }
    await this.growth.onRideCompleted(done).catch(() => undefined);
    if (done.driverId && this.wallet.lowBalance.delete(done.driverId)) {
      this.rt.toDriver(done.driverId, 'wallet:low', { message: 'Solde insuffisant : rechargez pour recevoir de nouvelles courses' });
      const du = await this.users.findOne({ where: { id: (await this.drivers.findOneByOrFail({ id: done.driverId })).userId }, select: ['id', 'pushToken'] });
      await this.notifications.push(du?.pushToken, 'Solde insuffisant', 'Rechargez votre portefeuille pour recevoir de nouvelles courses', { type: 'wallet_low' });
    }
    return this.view(rideId, user);
  }

  /**
   * Course terminée dont le paiement mobile a échoué (refus, opérateur injoignable) : le passager relance,
   * avec le même portefeuille ou un autre. Sans espèces, c'est la seule issue : le chauffeur doit être payé.
   */
  async retryPayment(user: AuthUser, rideId: string, method?: PaymentMethod) {
    const ride = await this.load(rideId);
    if (ride.passengerId !== user.sub) throw new ForbiddenException();
    if (ride.status !== RideStatus.COMPLETED || ride.paymentStatus === PaymentStatus.SUCCEEDED || ride.paymentMethod === PaymentMethod.CASH) {
      throw new BadRequestException({ message: 'Rien à payer pour cette course', code: 'NOTHING_TO_PAY' });
    }
    const tenant = await this.tenants.byId(ride.tenantId);
    // une relance à la fois (double appui, deux téléphones)
    if ((await this.redis.set(`payretry:${ride.id}`, '1', 'EX', 10, 'NX')) !== 'OK') {
      throw new BadRequestException({ message: 'Relance déjà en cours', code: 'RETRY_PENDING' });
    }
    if (method && method !== ride.paymentMethod) {
      if (method === PaymentMethod.CASH) throw new BadRequestException('Choisissez un moyen de paiement mobile');
      this.payments.assertMethodAllowed(tenant, method);
      // l'ancienne demande en attente est abandonnée : on ne paie qu'avec le nouveau portefeuille
      // (si le client la valide quand même, l'équipe est alertée pour le rembourser)
      await this.payments.cancelPendingRidePayment(ride.id);
      // sous condition : le chauffeur a pu passer la course en espèces entre-temps
      const res = await this.rides.update({ id: ride.id, paymentStatus: Not(PaymentStatus.SUCCEEDED), paymentMethod: Not(PaymentMethod.CASH) }, { paymentMethod: method });
      if (!res.affected) throw new BadRequestException({ message: 'Rien à payer pour cette course', code: 'NOTHING_TO_PAY' });
      ride.paymentMethod = method;
    }
    const p = await this.payments.initiateRidePayment(ride);
    const out = { rideId: ride.id, amount: p.amount, currency: p.currency, checkoutUrl: p.checkoutUrl ?? null, reference: p.reference, status: p.status };
    this.rt.toUser(ride.passengerId, 'payment:required', out);
    return out;
  }

  // ------------------------------------------------------------ pourboire
  async tip(user: AuthUser, rideId: string, amount: number, method: PaymentMethod) {
    const ride = await this.load(rideId);
    const tenant = await this.tenants.byId(ride.tenantId);
    if (!tenant.features.tips) throw new BadRequestException('Pourboires non disponibles');
    if (ride.passengerId !== user.sub || ride.status !== RideStatus.COMPLETED || !ride.driverId) throw new ForbiddenException();
    if (ride.tip > 0) throw new BadRequestException('Pourboire déjà donné');
    if (amount > Math.max(5000, (ride.finalFare ?? 0) * 2)) throw new BadRequestException('Montant trop élevé');
    if (method === PaymentMethod.CASH) {
      // remis de la main à la main : on l'enregistre seulement
      await this.rides.update({ id: ride.id }, { tip: amount });
      this.rt.toDriver(ride.driverId, 'tip:received', { rideId, amount, method });
      return { ok: true };
    }
    return this.payments.initiateTip(ride, amount, method);
  }

  // ------------------------------------------------------------ messagerie
  async sendMessage(user: AuthUser, rideId: string, text: string) {
    const ride = await this.load(rideId);
    await this.assertParticipant(user, ride);
    const tenant = await this.tenants.byId(ride.tenantId);
    if (!tenant.features.chat) throw new BadRequestException('Messagerie non disponible');
    if (!ACTIVE_RIDE_STATUSES.includes(ride.status)) throw new BadRequestException('La messagerie est fermée pour cette course');
    const role = ride.passengerId === user.sub ? 'passenger' : user.driverId && ride.driverId === user.driverId ? 'driver' : 'support';
    const msg = await this.messages.save(this.messages.create({ rideId, senderId: user.sub, senderRole: role, text: text.trim() }));
    // push au destinataire (son app peut être en arrière-plan)
    const toUserId = role === 'passenger' ? (ride.driverId ? (await this.drivers.findOneBy({ id: ride.driverId }))?.userId : undefined) : ride.passengerId;
    if (toUserId) {
      const to = await this.users.findOne({ where: { id: toUserId }, select: ['id', 'pushToken', 'passengerPushToken'] });
      // message pour le client : dans son app client, même s'il est aussi chauffeur
      await this.notifications.push(toUserId === ride.passengerId ? (to?.passengerPushToken ?? to?.pushToken) : to?.pushToken, role === 'passenger' ? 'Message du passager' : 'Message du chauffeur', 'Nouveau message : ouvrez l’app pour le lire', { rideId, type: 'chat' });
    }
    this.rt.toUser(ride.passengerId, 'chat:message', msg);
    if (ride.driverId) this.rt.toDriver(ride.driverId, 'chat:message', msg);
    return msg;
  }

  async listMessages(user: AuthUser, rideId: string) {
    const ride = await this.load(rideId);
    await this.assertParticipant(user, ride);
    return this.messages.find({ where: { rideId }, order: { createdAt: 'ASC' }, take: 200 });
  }

  /** Réponse « tout va bien » à une alerte d'arrêt anormal */
  async safetyOk(user: AuthUser, rideId: string) {
    const ride = await this.load(rideId);
    await this.assertParticipant(user, ride);
    await this.sos.update({ rideId, type: 'long_stop', resolved: false }, { resolved: true, resolutionNote: 'Confirmé « tout va bien » dans l’app' });
    this.rt.toAdmins(ride.tenantId, 'sos:update', { rideId });
    return { ok: true };
  }

  /** Détection d'arrêt anormal (appelée par le planificateur) */
  async checkLongStops(minutes = 8) {
    const rides = await this.rides.find({ where: { status: RideStatus.IN_PROGRESS } });
    for (const ride of rides) {
      const last = Number(await this.redis.get(`ridemove:${ride.id}`)) || ride.startedAt?.getTime() || Date.now();
      if (Date.now() - last < minutes * 60_000) continue;
      if (await this.redis.get(`ridecheck:${ride.id}`)) continue; // déjà signalé
      await this.redis.set(`ridecheck:${ride.id}`, '1', 'EX', 30 * 60);
      const pos = ride.driverId ? await this.locations.position(ride.driverId) : null;
      const alert = await this.sos.save(
        this.sos.create({ tenantId: ride.tenantId, rideId: ride.id, userId: ride.passengerId, type: 'long_stop', lat: pos?.lat, lng: pos?.lng }),
      );
      const payload = { rideId: ride.id, alertId: alert.id, message: 'Le véhicule est arrêté depuis longtemps. Tout va bien ?' };
      this.rt.toUser(ride.passengerId, 'safety:check', payload);
      if (ride.driverId) this.rt.toDriver(ride.driverId, 'safety:check', payload);
      this.rt.toAdmins(ride.tenantId, 'sos:new', { alertId: alert.id, rideId: ride.id, type: 'long_stop' });
    }
  }

  /** Le passager n'arrive pas à payer en ligne : le chauffeur confirme avoir reçu des espèces */
  async collectCash(user: AuthUser, rideId: string) {
    const ride = await this.ownRideAsDriver(user, rideId, true);
    if (ride.status !== RideStatus.COMPLETED || ride.paymentStatus === PaymentStatus.SUCCEEDED) {
      throw new BadRequestException('Rien à encaisser');
    }
    await this.payments.switchRideToCash(ride);
    await this.broadcast(await this.load(rideId));
    return this.view(rideId, user);
  }

  /**
   * Annulation par le chauffeur avant le départ : le passager ne perd pas sa
   * course, elle repart en recherche (sans ce chauffeur). Le désistement est compté.
   */
  async cancelByDriver(user: AuthUser, rideId: string, reason?: string) {
    const ride = await this.ownRideAsDriver(user, rideId);
    if (![RideStatus.ACCEPTED, RideStatus.ARRIVED].includes(ride.status)) {
      throw new BadRequestException('Course déjà démarrée : contactez le support');
    }
    const driverId = ride.driverId!;
    const res = await this.rides
      .createQueryBuilder()
      .update(Ride)
      // nouvelle recherche : ni heure d'arrivée annoncée, ni mention « course en chaîne » du chauffeur parti
      .set({ status: RideStatus.SEARCHING, driverId: null, acceptedAt: null as any, arrivedAt: null as any, pickupEtaAt: null, flags: () => `array_remove("flags", 'chained')` })
      .where('id = :id AND status = :s AND "driverId" = :d', { id: ride.id, s: ride.status, d: driverId })
      .execute();
    if (!res.affected) throw new ConflictException('La course a changé entre-temps');
    await this.dispatch.release(ride);
    this.rt.leaveRide(driverId, rideId);
    await this.drivers.increment({ id: driverId }, 'cancellations', 1);
    await this.messages.save(this.messages.create({ rideId, senderId: user.sub, senderRole: 'driver', text: `[Désistement du chauffeur] ${reason ?? ''}`.trim() })).catch(() => undefined);
    const fresh = await this.load(rideId);
    const payload = { rideId, status: RideStatus.SEARCHING, reason: 'driver_cancelled' };
    this.rt.toUser(ride.passengerId, 'ride:update', payload);
    this.rt.toRide(rideId, 'ride:update', payload);
    this.rt.toAdmins(ride.tenantId, 'ride:update', payload);
    if (fresh.pricingMode === 'offer') {
      await this.bids.update({ rideId, driverId }, { status: 'withdrawn' });
      await this.dispatch.broadcast(rideId);
    } else {
      await this.dispatch.restart(rideId, driverId);
    }
    return { ok: true, status: RideStatus.SEARCHING };
  }

  /**
   * Passager absent : après une attente suffisante au point de départ, le chauffeur
   * clôt la course SANS pénalité (pas de désistement compté) et reçoit les frais
   * d'annulation. Équité : il n'est pas sanctionné pour le comportement du passager.
   */
  async noShow(user: AuthUser, rideId: string) {
    const ride = await this.ownRideAsDriver(user, rideId);
    // course de commerce : le client n'est pas au départ, il n'y a pas de « passager absent »
    if (COMMERCE_SOURCES.includes(ride.source)) throw new BadRequestException({ message: 'Commande d’un commerce : appelez le commerce ou l’équipe', code: 'NO_SHOW_COMMERCE' });
    if (ride.status !== RideStatus.ARRIVED || !ride.arrivedAt) throw new BadRequestException('Signalez d’abord votre arrivée');
    const wait = Number(process.env.NO_SHOW_WAIT_MINUTES ?? 5) * 60_000;
    const waited = Date.now() - ride.arrivedAt.getTime();
    if (waited < wait) {
      throw new BadRequestException({ message: `Patientez encore ${Math.ceil((wait - waited) / 60_000)} min`, code: 'NO_SHOW_TOO_EARLY', retryInS: Math.ceil((wait - waited) / 1000) });
    }
    const fee = (await this.pricing.cancellationFee(ride)) + (await this.accruedWaiting(ride));
    await this.transition(ride, RideStatus.CANCELLED_BY_DRIVER, { cancelReason: 'passenger_no_show', cancellationFeeCharged: fee });
    const paid = fee > 0 && (await this.compensationAllowed(ride));
    if (paid) await this.wallet.apply(ride.tenantId, ride.driverId!, WalletTxType.BONUS, fee, { rideId: ride.id, note: 'Passager absent : frais d’attente' });
    return { ok: true, fee: paid ? fee : 0 };
  }

  /**
   * Dédommagement d'annulation ou d'absence, avancé par la plateforme : versé seulement si le chauffeur
   * a signalé son arrivée près du point de départ (GPS), et au plus une fois par jour pour un même
   * couple chauffeur-passager (sinon un faux passager complice suffirait à le « cultiver »).
   */
  private async compensationAllowed(ride: Ride) {
    if (COMMERCE_SOURCES.includes(ride.source)) return false;
    if (!ride.driverId || !(await this.redis.get(`arrivednear:${ride.id}`))) return false;
    return !!(await this.redis.set(`comp:${ride.driverId}:${ride.passengerId}`, ride.id, 'EX', 86400, 'NX'));
  }

  /** Codes à 4 chiffres (démarrage, livraison) : 5 erreurs par course, puis blocage et alerte */
  private async checkCode(ride: Ride, kind: 'start' | 'delivery', given: string | undefined, expected: string | null | undefined, message: string) {
    const key = `codefail:${kind}:${ride.id}`;
    if (Number(await this.redis.get(key)) >= 5) {
      throw new BadRequestException({ message: 'Trop de codes incorrects : contactez le support', code: 'CODE_LOCKED' });
    }
    if (!expected || given !== expected) {
      const n = await this.redis.incr(key);
      await this.redis.expire(key, 6 * 3600);
      if (n >= 5) this.rt.toAdmins(ride.tenantId, 'ride:flagged', { rideId: ride.id, flags: [`${kind}_code_bruteforce`] });
      throw new BadRequestException(message);
    }
  }

  async ratePassenger(user: AuthUser, rideId: string, rating: number) {
    const ride = await this.ownRideAsDriver(user, rideId, true);
    if (ride.status !== RideStatus.COMPLETED || ride.driverRating) throw new BadRequestException();
    ride.driverRating = rating;
    await this.rides.save(ride);
    await this.applyRating(ride.passengerId, rating);
    return { ok: true };
  }

  /** Appelé à chaque position GPS d'un chauffeur en course : diffusion + cumul de distance */
  async onDriverPosition(driverId: string, lat: number, lng: number, heading?: number) {
    const rideId = await this.dispatch.activeRideOf(driverId);
    if (!rideId) return;
    this.rt.toRide(rideId, 'driver:position', { rideId, lat, lng, heading, ts: Date.now() });
    const status = await this.rides.findOne({ where: { id: rideId }, select: ['id', 'status'] });
    if (status?.status !== RideStatus.IN_PROGRESS) return;
    // ancre de mouvement : mise à jour dès que le véhicule a bougé de plus de 40 m
    const anchor = await this.redis.get(`rideanchor:${rideId}`);
    const [alat, alng] = anchor ? anchor.split(',').map(Number) : [lat, lng];
    if (!anchor || haversineMeters(alat, alng, lat, lng) > 40) {
      await this.redis.set(`rideanchor:${rideId}`, `${lat},${lng}`, 'EX', 6 * 3600);
      await this.redis.set(`ridemove:${rideId}`, String(Date.now()), 'EX', 6 * 3600);
      await this.redis.del(`ridecheck:${rideId}`);
    }
    const last = await this.redis.get(`ridelast:${rideId}`);
    if (last) {
      const [plat, plng, pts] = last.split(',').map(Number);
      const d = haversineMeters(plat, plng, lat, lng);
      const dt = Math.max(1, (Date.now() - (pts || Date.now() - 1000)) / 1000);
      // filtre anti-« téléportation » : au-delà de 150 km/h en ville, le point est faux (GPS ou application truquée)
      if (d / dt > 41.7) {
        await this.redis.incr(`ridejumps:${rideId}`);
        await this.redis.expire(`ridejumps:${rideId}`, 6 * 3600);
        // Auto-correction : si la RÉFÉRENCE était le point aberrant (premier relevé faux au
        // démarrage du GPS, fréquent sur les téléphones d'entrée de gamme), deux points
        // cohérents entre eux la remplacent ; on ne facture pas la distance du saut.
        const cand = await this.redis.get(`ridecand:${rideId}`);
        if (cand) {
          const [clat, clng, cts] = cand.split(',').map(Number);
          const cd = haversineMeters(clat, clng, lat, lng);
          const cdt = Math.max(1, (Date.now() - cts) / 1000);
          if (cd / cdt <= 41.7) {
            await this.redis.set(`ridelast:${rideId}`, `${lat},${lng},${Date.now()}`, 'EX', 6 * 3600);
            await this.redis.del(`ridecand:${rideId}`);
            return;
          }
        }
        await this.redis.set(`ridecand:${rideId}`, `${lat},${lng},${Date.now()}`, 'EX', 600);
        return;
      }
      await this.redis.del(`ridecand:${rideId}`);
      if (d > 5) await this.redis.incrby(`ridedist:${rideId}`, Math.round(d));
    }
    await this.redis.set(`ridelast:${rideId}`, `${lat},${lng},${Date.now()}`, 'EX', 6 * 3600);
  }

  // ------------------------------------------------------------- commun
  async sosAlert(user: AuthUser, rideId: string, lat?: number, lng?: number) {
    const ride = await this.load(rideId);
    await this.assertParticipant(user, ride);
    const alert = await this.sos.save(this.sos.create({ tenantId: ride.tenantId, rideId, userId: user.sub, lat, lng }));
    this.rt.toAdmins(ride.tenantId, 'sos:new', { alertId: alert.id, rideId, lat, lng });
    const u = await this.users.findOneBy({ id: user.sub });
    if (u?.emergencyContactPhone) {
      const tenant = await this.tenants.byId(ride.tenantId);
      await this.notifications
        .sendSms(u.emergencyContactPhone, `${tenant.branding.appName} ALERTE : ${u.firstName || u.phone} a déclenché un SOS pendant une course. Suivi : ${this.cfg.get<string>('publicUrl')}/t/${ride.shareToken}`)
        .catch(() => undefined);
    }
    return { ok: true, alertId: alert.id };
  }

  async current(user: AuthUser) {
    const where = user.driverId
      ? { driverId: user.driverId, status: In(ACTIVE_RIDE_STATUSES) }
      : { passengerId: user.sub, status: In(ACTIVE_RIDE_STATUSES) };
    // chauffeur : la course en cours avant la course suivante déjà acceptée (commande en chaîne)
    const ride = await this.rides.findOne({ where, order: user.driverId ? { acceptedAt: 'ASC' } : { createdAt: 'DESC' } });
    return ride ? this.view(ride.id, user) : null;
  }

  /** Réservations à venir du passager */
  async scheduled(user: AuthUser) {
    const list = await this.rides.find({ where: { passengerId: user.sub, status: RideStatus.SCHEDULED }, order: { scheduledAt: 'ASC' } });
    return list.map((r) => RidesService.listItem(r, false));
  }

  async history(user: AuthUser, limit = 20, offset = 0) {
    const where = user.driverId ? { driverId: user.driverId } : { passengerId: user.sub };
    const list = await this.rides.find({ where, order: { createdAt: 'DESC' }, take: Math.min(Math.max(Number(limit) || 20, 1), 100), skip: Math.max(Number(offset) || 0, 0) });
    return list.map((r) => RidesService.listItem(r, !!user.driverId));
  }

  /**
   * Course dans une liste : mêmes noms de champs que l'entité (compatibilité des apps), sans les
   * secrets (codes, jeton de suivi, numéros, fichiers de preuve) ni, côté passager, les montants internes.
   */
  static listItem(r: Ride, asDriver: boolean) {
    const { startPin, deliveryCode, shareToken, riderPhone, recipientPhone, proofPhotos, flags, commission, fleetShare, driverEarning, ...rest } = r as any;
    const hidden = !asDriver && rest.dropoffAddress === KNOWN_ADDRESS_LABEL;
    return {
      ...rest,
      ...(hidden && { dropoffLat: approx(rest.dropoffLat), dropoffLng: approx(rest.dropoffLng) }),
      proofCount: proofPhotos?.length ?? 0,
      ...(asDriver ? { commission, driverEarning } : {}),
    };
  }

  /** Vue d'une course adaptée à qui la regarde (le passager ne voit pas la commission, etc.) */
  async view(rideId: string, user: AuthUser) {
    const ride = await this.rides.findOne({ where: { id: rideId }, relations: { driver: { user: true }, passenger: true } });
    if (!ride) throw new NotFoundException();
    await this.assertParticipant(user, ride);
    const isPassenger = ride.passengerId === user.sub;
    const isDriver = !!user.driverId && ride.driverId === user.driverId;
    const driver = ride.driver;
    // course suivante (commande en chaîne) : le passager ne suit pas son chauffeur pendant la course d'un autre client
    const queued = isPassenger && !!driver && (await this.dispatch.nextRideOf(driver.id)) === ride.id;
    const pos = driver && !queued ? await this.locations.position(driver.id) : null;
    // numéros masqués : les participants s'appellent via la plateforme (POST /rides/:id/call)
    const masked = TenantsService.features(await this.tenants.byId(ride.tenantId)).maskedCalls && (isPassenger || isDriver);
    const showPhone = (p?: string | null) => (masked ? undefined : p);
    const callTargets = !masked ? [] : isPassenger ? (ride.driverId ? ['driver'] : []) : ['passenger', ...(ride.riderPhone ? ['rider'] : []), ...(ride.recipientPhone ? ['recipient'] : [])];
    return {
      maskedCalls: masked,
      callTargets,
      id: ride.id,
      status: ride.status,
      vehicleClassCode: ride.vehicleClassCode,
      pickup: { lat: ride.pickupLat, lng: ride.pickupLng, address: ride.pickupAddress },
      // adresse mémorisée du destinataire : l'expéditeur n'en voit qu'une position approchée, le livreur la position exacte
      dropoff: isPassenger && ride.dropoffAddress === KNOWN_ADDRESS_LABEL
        ? { lat: approx(ride.dropoffLat), lng: approx(ride.dropoffLng), address: ride.dropoffAddress }
        : { lat: ride.dropoffLat, lng: ride.dropoffLng, address: ride.dropoffAddress },
      estimatedFare: ride.estimatedFare,
      finalFare: ride.finalFare,
      discount: ride.discount,
      currency: ride.currency,
      distanceM: ride.actualDistanceM ?? ride.estimatedDistanceM,
      durationS: ride.estimatedDurationS,
      paymentMethod: ride.paymentMethod,
      paymentStatus: ride.paymentStatus,
      startPin: isPassenger ? ride.startPin : undefined,
      shareToken: isPassenger ? ride.shareToken : undefined,
      driverEarning: !isPassenger ? ride.driverEarning : undefined,
      // transparence chauffeur : ce que la course rapporte et ce que prend la plateforme
      commission: !isPassenger ? ride.commission : undefined,
      note: ride.passengerNote,
      createdAt: ride.createdAt,
      acceptedAt: ride.acceptedAt,
      arrivedAt: ride.arrivedAt,
      // heure d'arrivée annoncée ; chauffeur qui termine une course tout près (commande en chaîne)
      pickupEtaAt: ride.pickupEtaAt ?? null,
      chained: ride.flags?.includes('chained') ?? false,
      waitingFee: ride.waitingFee ?? 0,
      cancellationFeeCharged: ride.cancellationFeeCharged ?? 0,
      waiting: ride.status === RideStatus.ARRIVED ? await this.waitingInfo(ride) : null,
      nextRideId: isDriver && driver ? await this.nextRideFor(driver.id, ride.id) : undefined,
      startedAt: ride.startedAt,
      completedAt: ride.completedAt,
      cancelReason: ride.cancelReason,
      serviceType: ride.serviceType,
      pricingMode: ride.pricingMode,
      offeredFare: ride.offeredFare,
      recommendedFare: ride.recommendedFare,
      stops: ride.stops,
      scheduledAt: ride.scheduledAt,
      riderName: ride.riderName,
      riderPhone: showPhone(ride.riderPhone),
      recipientName: ride.recipientName,
      recipientPhone: showPhone(ride.recipientPhone),
      packageDescription: ride.packageDescription,
      deliveryCode: isPassenger ? ride.deliveryCode : undefined,
      cargo: ride.cargo ?? null,
      extras: ride.extras ?? null,
      codAmount: ride.codAmount ?? null,
      codCollectedAt: ride.codCollectedAt ?? null,
      source: ride.source,
      dropoffLandmark: ride.dropoffLandmark ?? null,
      dropoffVoiceUrl: ride.dropoffVoiceFile ? this.files.signedUrl(ride.dropoffVoiceFile) : null,
      relayPointId: ride.relayPointId ?? null,
      // point relais : lieu, horaires et code de retrait (l'expéditeur peut le transmettre au destinataire)
      relay: ride.relayPointId ? await this.ext.relayInfo(ride.id, isPassenger) : null,
      offerCode: ride.offerCode ?? null,
      convoyId: ride.convoyId ?? null,
      proofPhotos: (ride.proofPhotos ?? []).map((p) => ({ stage: p.stage, at: p.at, url: this.files.signedUrl(p.file) })),
      tip: ride.tip,
      creditUsed: ride.creditUsed,
      driver: driver
        ? {
            id: driver.id,
            firstName: driver.user?.firstName,
            phone: showPhone(driver.user?.phone),
            rating: driver.user?.rating,
            avatarUrl: driver.user?.avatarUrl,
            vehicle: { make: driver.vehicleMake, model: driver.vehicleModel, color: driver.vehicleColor, plate: driver.vehiclePlate },
            position: pos,
          }
        : null,
      passenger: !isPassenger
        ? { firstName: ride.passenger?.firstName, phone: showPhone(ride.passenger?.phone), rating: ride.passenger?.rating, identityVerified: !!ride.passenger?.selfieVerifiedAt }
        : undefined,
    };
  }

  /** Suivi public par lien partagé (sans compte) */
  async publicTrack(token: string) {
    const ride = await this.rides.findOne({ where: { shareToken: token }, relations: { driver: { user: true } } });
    if (!ride) throw new NotFoundException();
    const active = ACTIVE_RIDE_STATUSES.includes(ride.status);
    return {
      status: ride.status,
      serviceType: ride.serviceType,
      // le destinataire peut mémoriser ce lieu pour ses prochaines livraisons (consentement explicite)
      canRemember: ride.serviceType === 'delivery' && ride.status === RideStatus.COMPLETED && !!ride.recipientPhone && !ride.relayPointId,
      pickup: { lat: ride.pickupLat, lng: ride.pickupLng, address: ride.pickupAddress },
      // adresse mémorisée du destinataire : le lien partagé (aussi connu de l'expéditeur) n'en donne qu'une position approchée
      dropoff: ride.dropoffAddress === KNOWN_ADDRESS_LABEL
        ? { lat: approx(ride.dropoffLat), lng: approx(ride.dropoffLng), address: ride.dropoffAddress }
        : { lat: ride.dropoffLat, lng: ride.dropoffLng, address: ride.dropoffAddress },
      driver: ride.driver
        ? {
            firstName: ride.driver.user?.firstName,
            vehicle: `${ride.driver.vehicleMake ?? ''} ${ride.driver.vehicleModel ?? ''} ${ride.driver.vehicleColor ?? ''}`.trim(),
            plate: ride.driver.vehiclePlate,
            position: active ? await this.locations.position(ride.driver.id) : null,
          }
        : null,
    };
  }

  async adminCancel(rideId: string, actorTenant: string | undefined, reason: string) {
    const ride = await this.load(rideId);
    if (actorTenant && ride.tenantId !== actorTenant) throw new ForbiddenException();
    await this.transition(ride, RideStatus.CANCELLED_BY_ADMIN, { cancelReason: reason });
    return this.load(rideId);
  }

  // ------------------------------------------------------------- interne
  private async transition(ride: Ride, to: RideStatus, patch: Partial<Ride> = {}) {
    if (!TRANSITIONS[ride.status]?.includes(to)) {
      throw new BadRequestException(`Action impossible : course « ${ride.status} »`);
    }
    // heure d'annulation écrite avec le statut : jamais d'annulation sans heure (calcul de la fiabilité)
    const cancelledAt = to.startsWith('cancelled') ? new Date() : undefined;
    const res = await this.rides.update({ id: ride.id, status: ride.status }, { ...patch, status: to, ...(cancelledAt && { cancelledAt }) } as any);
    if (!res.affected) throw new ConflictException('La course a changé entre-temps, réessayez');
    Object.assign(ride, patch, { status: to });
    // course terminée ou annulée : la fiabilité du client est recalculée à sa prochaine commande
    if (to.startsWith('cancelled') || to === RideStatus.COMPLETED) await this.redis.del(`prel:${ride.passengerId}`);
    if (to.startsWith('cancelled')) {
      ride.cancelledAt = cancelledAt;
      if (ride.status === RideStatus.CANCELLED_BY_PASSENGER || to === RideStatus.CANCELLED_BY_ADMIN) await this.dispatch.stop(ride);
    }
    if (to.startsWith('cancelled') || to === RideStatus.NO_DRIVER) await this.afterTerminal(ride);
    if (to.startsWith('cancelled') || to === RideStatus.COMPLETED) await this.dispatch.release(ride);
    await this.broadcast(ride);
    // système du commerçant ou de l'expéditeur (webhook signé), en arrière-plan
    this.partners.rideChanged(ride);
  }

  private async broadcast(ride: Ride) {
    const payload = { rideId: ride.id, status: ride.status };
    this.rt.toUser(ride.passengerId, 'ride:update', payload);
    if (ride.driverId) this.rt.toDriver(ride.driverId, 'ride:update', payload);
    this.rt.toRide(ride.id, 'ride:update', payload);
    this.rt.toAdmins(ride.tenantId, 'ride:update', payload);
  }

  private async applyRating(userId: string, rating: number) {
    const u = await this.users.findOneByOrFail({ id: userId });
    u.rating = (u.rating * u.ratingCount + rating) / (u.ratingCount + 1);
    u.ratingCount += 1;
    await this.users.save(u);
  }

  private async load(id: string) {
    const ride = await this.rides.findOne({ where: { id } });
    if (!ride) throw new NotFoundException('Course introuvable');
    return ride;
  }

  private driverId(user: AuthUser) {
    if (!user.driverId) throw new ForbiddenException('Réservé aux chauffeurs');
    return user.driverId;
  }

  private async ownRideAsDriver(user: AuthUser, rideId: string, allowFinished = false) {
    const ride = await this.load(rideId);
    if (ride.driverId !== this.driverId(user)) throw new ForbiddenException();
    if (!allowFinished && !ACTIVE_RIDE_STATUSES.includes(ride.status)) throw new BadRequestException('Course terminée');
    return ride;
  }

  private async assertParticipant(user: AuthUser, ride: Ride) {
    const staff = [UserRole.ADMIN, UserRole.SUPPORT, UserRole.SUPERADMIN].includes(user.role);
    if (staff && (user.role === UserRole.SUPERADMIN || user.tenantId === ride.tenantId)) return;
    if (ride.passengerId === user.sub) return;
    if (user.driverId && ride.driverId === user.driverId) return;
    throw new ForbiddenException();
  }
}

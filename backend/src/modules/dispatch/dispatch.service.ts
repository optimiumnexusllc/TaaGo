import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import Redis from 'ioredis';
import { Repository } from 'typeorm';
import { haversineMeters } from '../../common/geo';
import { City, Driver, Ride, RideStatus, Tenant, User } from '../../database/entities';
import { DriverLocationsService } from '../geo/driver-locations.service';
import { InjectRedis } from '../geo/redis.provider';
import { NotificationsService } from '../notifications/notifications.service';
import { PartnersService } from '../partners/partners.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';

/**
 * Attribution des courses : offre séquentielle au chauffeur disponible le plus proche
 * (catégorie demandée, GPS récent, pas déjà occupé). Chaque offre expire après
 * `offerTimeoutSeconds` ; on passe alors au suivant, en élargissant le rayon.
 *
 * Clés Redis : offer:{rideId} → driverId (TTL) ; tried:{rideId} → set ; drvride:{driverId} → rideId
 *
 * Note d'échelle : les minuteurs sont en mémoire du processus. Pour plusieurs
 * instances API, passez-les dans une file (BullMQ) — l'état, lui, est déjà dans Redis.
 */
@Injectable()
export class DispatchService implements OnModuleDestroy {
  private readonly log = new Logger('Dispatch');
  private timers = new Map<string, NodeJS.Timeout>();

  constructor(
    @InjectRepository(Ride) private readonly rides: Repository<Ride>,
    @InjectRepository(Driver) private readonly drivers: Repository<Driver>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Tenant) private readonly tenantsRepo: Repository<Tenant>,
    @InjectRepository(City) private readonly cities: Repository<City>,
    @InjectRedis() private readonly redis: Redis,
    private readonly locations: DriverLocationsService,
    private readonly rt: RealtimeGateway,
    private readonly cfg: ConfigService,
    private readonly notifications: NotificationsService,
    private readonly partners: PartnersService,
  ) {}

  /** Webhook du partenaire après une acceptation (l'acceptation ne passe pas par RidesService.transition) */
  private async notifyPartner(rideId: string): Promise<void> {
    try {
      this.partners.rideChanged(await this.rides.findOneByOrFail({ id: rideId }));
    } catch (e) {
      this.log.warn(`Webhook acceptation ${rideId} : ${(e as Error).message}`);
    }
  }

  /**
   * Mali, arrêté du 3 juin 2026 : hors des grandes agglomérations (Bamako, chefs-lieux), seules les
   * motos de moins de 125 cm³ circulent. Une course à moto dont le départ ou l'arrivée sort de toutes
   * les zones desservies ne part que vers un chauffeur dont la cylindrée déclarée est inférieure.
   */
  private async engineAllowed(d: Driver, ride: Ride): Promise<boolean> {
    if (ride.vehicleClassCode !== 'moto' && !ride.vehicleClassCode.startsWith('moto_')) return true;
    const key = `outside:${ride.id}`;
    let outside = await this.redis.get(key);
    if (outside === null) {
      const zones = await this.cities.find({ where: { tenantId: ride.tenantId, active: true } });
      const inside = (lat: number, lng: number) => zones.some((c) => haversineMeters(lat, lng, c.centerLat, c.centerLng) <= c.radiusKm * 1000);
      // départ, arrivée et chaque arrêt : un seul point hors agglomération suffit
      const points = [{ lat: ride.pickupLat, lng: ride.pickupLng }, ...(ride.stops ?? []), { lat: ride.dropoffLat, lng: ride.dropoffLng }];
      outside = points.every((pt) => inside(pt.lat, pt.lng)) ? '0' : '1';
      await this.redis.set(key, outside, 'EX', 86400);
    }
    return outside === '0' || (d.vehicleEngineCc != null && d.vehicleEngineCc < 125);
  }

  /** Fin de vie d'une course expirée ici (sans chauffeur) : branchée par RidesService (colis, avances, relais) */
  onTerminal?: (ride: Ride) => Promise<void>;

  onModuleDestroy() {
    this.timers.forEach((t) => clearTimeout(t));
  }

  async start(rideId: string) {
    await this.redis.del(`tried:${rideId}`, `offer:${rideId}`, `retries:${rideId}`);
    await this.offerNext(rideId);
  }

  /** Nouvelle recherche après annulation d'un chauffeur : il est exclu des offres */
  async restart(rideId: string, excludeDriverId: string) {
    await this.redis.del(`offer:${rideId}`, `retries:${rideId}`);
    await this.redis.sadd(`tried:${rideId}`, excludeDriverId);
    await this.redis.expire(`tried:${rideId}`, 3600);
    await this.offerNext(rideId);
  }

  /** Une course en recherche sans offre ni minuteur actif (après un redémarrage) */
  async isOrphan(rideId: string) {
    const [offer, busy] = await Promise.all([this.redis.exists(`offer:${rideId}`), this.redis.exists(`dispatching:${rideId}`)]);
    return !offer && !busy;
  }

  private schedule(rideId: string, ms: number, fn: () => Promise<void>) {
    clearTimeout(this.timers.get(rideId));
    // marqueur partagé : le planificateur relance les courses orphelines (redémarrage, autre instance)
    this.redis.set(`dispatching:${rideId}`, '1', 'PX', ms + 10_000).catch(() => undefined);
    this.timers.set(
      rideId,
      setTimeout(() => {
        this.timers.delete(rideId);
        fn().catch((e) => this.log.error(`Dispatch ${rideId}: ${e.message}`));
      }, ms),
    );
  }

  async offerNext(rideId: string): Promise<void> {
    const ride = await this.rides.findOne({ where: { id: rideId } });
    if (!ride || ride.status !== RideStatus.SEARCHING) return;

    const tried = new Set(await this.redis.smembers(`tried:${rideId}`));
    const maxOffers = this.cfg.get<number>('dispatch.maxOffers')!;
    if (tried.size >= maxOffers) return this.noDriver(ride);

    const r0 = this.cfg.get<number>('dispatch.searchRadiusKm')!;
    const rMax = this.cfg.get<number>('dispatch.maxRadiusKm')!;
    // rayon proche d'abord, puis élargi si personne ne passe les filtres (pas seulement si personne
    // n'est trouvé : hors agglomération, les motos proches peuvent toutes dépasser 125 cm³)
    const seen = new Set<string>();
    for (const radius of rMax > r0 ? [r0, rMax] : [r0]) {
    const candidates = (await this.locations.nearby(ride.tenantId, ride.vehicleClassCode, ride.pickupLat, ride.pickupLng, radius, tried)).filter((x) => !seen.has(x.driverId));
    for (const c of candidates) {
      seen.add(c.driverId);
      // filtre métier : chauffeur approuvé, en ligne, solde suffisant, destination compatible
      const d = await this.drivers.findOne({ where: { id: c.driverId } });
      if (!d || !d.online || d.status !== 'approved') continue;
      if (d.walletBalance < (await this.minBalance(ride.tenantId))) continue; // dette de commissions trop élevée
      if (!(await this.matchesDestination(d.id, ride))) continue;
      if (!(await this.engineAllowed(d, ride))) continue; // moto de 125 cm³ et plus hors agglomération
      if (!(await this.locations.markBusy(ride.tenantId, d.id))) continue; // déjà pris par une autre offre
      const timeout = this.cfg.get<number>('dispatch.offerTimeoutSeconds')!;
      await this.redis.sadd(`tried:${rideId}`, d.id);
      await this.redis.expire(`tried:${rideId}`, 3600);
      await this.redis.set(`offer:${rideId}`, d.id, 'EX', timeout + 5);
      await this.drivers.increment({ id: d.id }, 'offersReceived', 1);
      const offer = {
        rideId: ride.id,
        expiresInSeconds: timeout,
        pickup: { lat: ride.pickupLat, lng: ride.pickupLng, address: ride.pickupAddress },
        dropoff: { lat: ride.dropoffLat, lng: ride.dropoffLng, address: ride.dropoffAddress },
        distanceToPickupM: c.distanceM,
        tripDistanceM: ride.estimatedDistanceM,
        tripDurationS: ride.estimatedDurationS,
        fare: ride.estimatedFare,
        currency: ride.currency,
        paymentMethod: ride.paymentMethod,
        vehicleClassCode: ride.vehicleClassCode,
        note: ride.passengerNote,
        serviceType: ride.serviceType,
        cargo: ride.cargo ?? null,
        scheduledAt: ride.scheduledAt ?? null,
        codAmount: ride.codAmount ?? null,
      };
      this.rt.toDriver(d.id, 'ride:offer', offer);
      const u = await this.users.findOne({ where: { id: d.userId } });
      await this.notifications.push(u?.pushToken, 'Nouvelle course', 'Une course vous attend : ouvrez l’app pour l’accepter', {
        rideId: ride.id,
        type: 'ride_offer',
      });
      this.schedule(rideId, timeout * 1000, () => this.expireOffer(rideId, d.id));
      return;
    }
    }

    // personne de disponible : on réessaie quelques fois avant d'abandonner
    const retries = await this.redis.incr(`retries:${rideId}`);
    await this.redis.expire(`retries:${rideId}`, 3600);
    if (retries > 4) return this.noDriver(ride);
    this.schedule(rideId, 8000, () => this.offerNext(rideId));
  }

  /**
   * Retire l'offre seulement si elle est toujours au nom de ce chauffeur, en une seule opération
   * Redis : l'acceptation et l'expiration ne peuvent plus réussir toutes les deux.
   */
  private takeOffer(rideId: string, driverId: string): Promise<boolean> {
    return this.redis
      .eval(`if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end`, 1, `offer:${rideId}`, driverId)
      .then((n) => Number(n) === 1);
  }

  private async expireOffer(rideId: string, driverId: string) {
    if (!(await this.takeOffer(rideId, driverId))) return; // déjà accepté / refusé
    await this.locations.markFree((await this.rides.findOneByOrFail({ id: rideId })).tenantId, driverId);
    this.rt.toDriver(driverId, 'ride:offer_expired', { rideId });
    await this.offerNext(rideId);
  }

  /**
   * Filtre destination du chauffeur (« je rentre chez moi ») : on ne lui propose
   * que les courses dont l'arrivée le rapproche d'au moins 1 km de sa destination.
   */
  async matchesDestination(driverId: string, ride: Ride): Promise<boolean> {
    const dest = await this.redis.get(`drvdest:${driverId}`);
    if (!dest) return true;
    const [lat, lng] = dest.split(',').map(Number);
    const pos = await this.locations.position(driverId);
    if (!pos) return true;
    const now = haversineMeters(pos.lat, pos.lng, lat, lng);
    const after = haversineMeters(ride.dropoffLat, ride.dropoffLng, lat, lng);
    return after < now - 1000;
  }

  /**
   * Mode « prix proposé » : la demande est diffusée à plusieurs chauffeurs proches
   * en même temps ; chacun peut accepter le prix ou faire une contre-offre.
   */
  async broadcast(rideId: string): Promise<number> {
    const ride = await this.rides.findOne({ where: { id: rideId } });
    if (!ride || ride.status !== RideStatus.SEARCHING) return 0;
    const already = new Set(await this.redis.smembers(`bcast:${rideId}`));
    const rMax = this.cfg.get<number>('dispatch.maxRadiusKm')!;
    const candidates = await this.locations.nearby(ride.tenantId, ride.vehicleClassCode, ride.pickupLat, ride.pickupLng, rMax, new Set());
    let sent = 0;
    // filtres d'abord, puis 15 envois au plus (une moto autorisée peut être la 16e plus proche)
    for (const c of candidates) {
      if (sent >= 15) break;
      const d = await this.drivers.findOne({ where: { id: c.driverId } });
      if (!d || !d.online || d.status !== 'approved') continue;
      if (d.walletBalance < (await this.minBalance(ride.tenantId))) continue;
      if (!(await this.matchesDestination(d.id, ride))) continue;
      if (!(await this.engineAllowed(d, ride))) continue;
      await this.redis.sadd(`bcast:${rideId}`, d.id);
      this.rt.toDriver(d.id, 'ride:request', {
        rideId: ride.id,
        serviceType: ride.serviceType,
        cargo: ride.cargo ?? null,
        scheduledAt: ride.scheduledAt ?? null,
        codAmount: ride.codAmount ?? null,
        offeredFare: ride.offeredFare,
        recommendedFare: ride.recommendedFare,
        currency: ride.currency,
        paymentMethod: ride.paymentMethod,
        vehicleClassCode: ride.vehicleClassCode,
        pickup: { lat: ride.pickupLat, lng: ride.pickupLng, address: ride.pickupAddress },
        dropoff: { lat: ride.dropoffLat, lng: ride.dropoffLng, address: ride.dropoffAddress },
        stops: ride.stops,
        distanceToPickupM: c.distanceM,
        tripDistanceM: ride.estimatedDistanceM,
        note: ride.passengerNote,
        renewed: already.has(d.id),
      });
      if (!already.has(d.id)) {
        await this.drivers.increment({ id: d.id }, 'offersReceived', 1);
        const u = await this.users.findOne({ where: { id: d.userId }, select: ['id', 'pushToken'] });
        await this.notifications.push(u?.pushToken, 'Nouvelle demande à proximité', 'Un passager propose son prix : ouvrez l’app pour répondre', { rideId: ride.id, type: 'ride_offer' });
      }
      sent++;
    }
    await this.redis.expire(`bcast:${rideId}`, 3600);
    return sent;
  }

  async wasBroadcastTo(rideId: string, driverId: string) {
    return (await this.redis.sismember(`bcast:${rideId}`, driverId)) === 1;
  }

  /** Fin de la négociation : on prévient les chauffeurs qui avaient reçu la demande */
  async closeBroadcast(ride: Ride, winnerId?: string) {
    const ids = await this.redis.smembers(`bcast:${ride.id}`);
    for (const id of ids) if (id !== winnerId) this.rt.toDriver(id, 'ride:request_closed', { rideId: ride.id });
    await this.redis.del(`bcast:${ride.id}`);
  }

  /** Attribution après choix d'une offre par le passager */
  async assignFromBid(rideId: string, driverId: string, amount: number): Promise<boolean> {
    const ride = await this.rides.findOneByOrFail({ id: rideId });
    if (!(await this.locations.markBusy(ride.tenantId, driverId))) return false;
    const res = await this.rides
      .createQueryBuilder()
      .update(Ride)
      .set({ status: RideStatus.ACCEPTED, driverId, estimatedFare: amount, acceptedAt: () => 'now()' })
      .where('id = :id AND status = :s', { id: rideId, s: RideStatus.SEARCHING })
      .execute();
    if (!res.affected) {
      await this.locations.markFree(ride.tenantId, driverId);
      return false;
    }
    await this.redis.set(`drvride:${driverId}`, rideId, 'EX', 6 * 3600);
    await this.drivers.increment({ id: driverId }, 'offersAccepted', 1);
    await this.closeBroadcast(ride, driverId);
    await this.notifyPartner(rideId);
    return true;
  }

  private minBalanceCache = new Map<string, { v: number; at: number }>();
  private async minBalance(tenantId: string) {
    const hit = this.minBalanceCache.get(tenantId);
    if (hit && Date.now() - hit.at < 60_000) return hit.v;
    const t = await this.tenantsRepo.findOne({ where: { id: tenantId }, select: ['id', 'driverMinBalance'] });
    const v = t?.driverMinBalance ?? -Infinity;
    this.minBalanceCache.set(tenantId, { v, at: Date.now() });
    return v;
  }

  /** Le chauffeur accepte : retourne true s'il a bien obtenu la course */
  async accept(rideId: string, driverId: string): Promise<boolean> {
    if (!(await this.takeOffer(rideId, driverId))) return false;
    const res = await this.rides
      .createQueryBuilder()
      .update(Ride)
      .set({ status: RideStatus.ACCEPTED, driverId, acceptedAt: () => 'now()' })
      .where('id = :id AND status = :s', { id: rideId, s: RideStatus.SEARCHING })
      .execute();
    clearTimeout(this.timers.get(rideId));
    if (!res.affected) {
      const ride = await this.rides.findOneByOrFail({ id: rideId });
      await this.locations.markFree(ride.tenantId, driverId);
      return false;
    }
    await this.redis.set(`drvride:${driverId}`, rideId, 'EX', 6 * 3600);
    await this.drivers.increment({ id: driverId }, 'offersAccepted', 1);
    await this.notifyPartner(rideId);
    return true;
  }

  async decline(rideId: string, driverId: string) {
    const current = await this.redis.get(`offer:${rideId}`);
    if (current !== driverId) return;
    await this.redis.del(`offer:${rideId}`);
    const ride = await this.rides.findOneByOrFail({ id: rideId });
    await this.locations.markFree(ride.tenantId, driverId);
    await this.offerNext(rideId);
  }

  /** Arrêt de la recherche (annulation passager pendant la recherche) */
  async stop(ride: Ride) {
    clearTimeout(this.timers.get(ride.id));
    if (ride.pricingMode === 'offer') await this.closeBroadcast(ride);
    const offered = await this.redis.get(`offer:${ride.id}`);
    if (offered) {
      await this.locations.markFree(ride.tenantId, offered);
      this.rt.toDriver(offered, 'ride:offer_expired', { rideId: ride.id });
    }
    await this.redis.del(`offer:${ride.id}`, `tried:${ride.id}`, `retries:${ride.id}`);
  }

  /** Libère le chauffeur à la fin (terminée / annulée) */
  async release(ride: Ride) {
    if (!ride.driverId) return;
    await this.locations.markFree(ride.tenantId, ride.driverId);
    await this.redis.del(`drvride:${ride.driverId}`);
  }

  activeRideOf(driverId: string) {
    return this.redis.get(`drvride:${driverId}`);
  }

  private async noDriver(ride: Ride) {
    await this.redis.del(`offer:${ride.id}`);
    const res = await this.rides.update({ id: ride.id, status: RideStatus.SEARCHING }, { status: RideStatus.NO_DRIVER });
    if (res.affected) {
      this.rt.toUser(ride.passengerId, 'ride:update', { rideId: ride.id, status: RideStatus.NO_DRIVER });
      this.rt.toAdmins(ride.tenantId, 'ride:update', { rideId: ride.id, status: RideStatus.NO_DRIVER });
      await this.onTerminal?.({ ...ride, status: RideStatus.NO_DRIVER } as Ride).catch(() => undefined);
      this.partners.rideChanged({ ...ride, status: RideStatus.NO_DRIVER });
    }
  }
}

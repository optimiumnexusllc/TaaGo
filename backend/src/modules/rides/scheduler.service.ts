import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import Redis from 'ioredis';
import { LessThan, LessThanOrEqual, Repository } from 'typeorm';
import { Ride, RideStatus } from '../../database/entities';
import { DispatchService } from '../dispatch/dispatch.service';
import { InjectRedis } from '../geo/redis.provider';
import { SelfieService } from '../trust/selfie.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { RidesService } from './rides.service';
import { PaymentsService } from '../payments/payments.service';
import { DriverLocationsService } from '../geo/driver-locations.service';
import { Driver, Tenant } from '../../database/entities';

/**
 * Tâches périodiques (toutes les 30 s). Un verrou Redis garantit qu'une seule
 * instance de l'API les exécute, même si vous en lancez plusieurs.
 *  - réservations : lancement de la recherche 15 min avant l'heure prévue
 *  - prix proposé : rediffusion aux nouveaux chauffeurs, expiration après 10 min
 *  - sécurité : détection des arrêts anormaux pendant une course
 *  - reprise : courses en recherche orphelines après un redémarrage
 *  - paiements : rapprochement des webhooks perdus (toutes les 2 min)
 *  - chauffeurs fantômes : GPS muet depuis 10 min → hors ligne
 */
@Injectable()
export class SchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Scheduler');
  private timer?: NodeJS.Timeout;

  constructor(
    @InjectRepository(Ride) private readonly rides: Repository<Ride>,
    @InjectRepository(Driver) private readonly drivers: Repository<Driver>,
    @InjectRepository(Tenant) private readonly tenants: Repository<Tenant>,
    private readonly payments: PaymentsService,
    private readonly locations: DriverLocationsService,
    @InjectRedis() private readonly redis: Redis,
    private readonly ridesService: RidesService,
    private readonly dispatch: DispatchService,
    private readonly rt: RealtimeGateway,
    private readonly selfies: SelfieService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    if (process.env.SCHEDULER_DISABLED === 'true') return;
    this.timer = setInterval(() => this.tick().catch((e) => this.log.error(e.message)), 30_000);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async tick() {
    const lock = await this.redis.set('lock:scheduler', '1', 'EX', 25, 'NX');
    if (!lock) return;
    // 1) réservations
    const due = await this.rides.find({ where: { status: RideStatus.SCHEDULED, scheduledAt: LessThanOrEqual(new Date(Date.now() + 15 * 60_000)) } });
    for (const r of due) {
      // réservation dépassée depuis plus d'une heure (serveur arrêté…) : expirée, pas lancée en retard
      if (r.scheduledAt && r.scheduledAt.getTime() < Date.now() - 3600_000) await this.ridesService.expire(r, RideStatus.CANCELLED_BY_ADMIN, 'Réservation expirée');
      else await this.ridesService.activateScheduled(r);
    }
    // 2) prix proposé
    const offers = await this.rides.find({ where: { status: RideStatus.SEARCHING, pricingMode: 'offer' } });
    for (const r of offers) {
      if (Date.now() - r.updatedAt.getTime() > 10 * 60_000) {
        if (await this.ridesService.expire(r, RideStatus.NO_DRIVER)) await this.dispatch.closeBroadcast(r);
      } else {
        await this.dispatch.broadcast(r.id);
      }
    }
    // 3) arrêts anormaux
    await this.ridesService.checkLongStops(Number(process.env.LONG_STOP_MINUTES ?? 8));
    // 5) reprise : courses en recherche sans offre ni minuteur (redémarrage, instance tombée)
    const searching = await this.rides.find({ where: { status: RideStatus.SEARCHING, pricingMode: 'fixed' } });
    for (const r of searching) {
      // une recherche de plus de 10 min n'a plus de sens (le client est parti) : elle expire
      if (Date.now() - r.updatedAt.getTime() > 10 * 60_000) {
        await this.ridesService.expire(r, RideStatus.NO_DRIVER);
        continue;
      }
      if (Date.now() - r.updatedAt.getTime() < 20_000) continue;
      if (await this.dispatch.isOrphan(r.id)) {
        this.log.warn(`Reprise de la recherche pour la course ${r.id}`);
        await this.dispatch.offerNext(r.id);
      }
    }
    // 6) paiements en attente : revérification
    if (await this.redis.set('lock:reconcile', '1', 'EX', 110, 'NX')) await this.payments.reconcile();
    // 7) chauffeurs fantômes
    for (const t of await this.tenants.find({ select: ['id'] })) {
      for (const id of await this.locations.staleDrivers(t.id, 10 * 60_000)) {
        const busy = await this.dispatch.activeRideOf(id);
        if (busy) continue; // jamais pendant une course
        await this.locations.goOffline(t.id, id);
        await this.drivers.update({ id }, { online: false });
        this.rt.toDriver(id, 'driver:offline', { reason: 'gps_silent' });
      }
    }
    // 8) purge horaire : codes SMS de plus de 24 h, messages de course de plus de 180 jours
    if (await this.redis.set('lock:retention', '1', 'EX', 3500, 'NX')) {
      await this.rides.manager.query(`delete from otp_codes where "createdAt" < now() - interval '24 hours'`);
      await this.rides.manager.query(`delete from ride_messages where "createdAt" < now() - interval '180 days'`);
      await this.selfies.purgeOld();
      await this.complianceSweep();
    }
    // 4) réservations oubliées depuis plus d'une heure : annulées (même chemin que les autres annulations)
    for (const r of await this.rides.find({ where: { status: RideStatus.SCHEDULED, scheduledAt: LessThan(new Date(Date.now() - 3600_000)) }, take: 200 })) {
      await this.ridesService.expire(r, RideStatus.CANCELLED_BY_ADMIN, 'Réservation expirée');
    }
  }

  /**
   * Conformité (horaire) : chauffeurs en ligne avec un permis ou une assurance
   * expirés déconnectés ; rappels 30 et 7 jours avant l'échéance (une fois par jour).
   */
  async complianceSweep() {
    const today = new Date().toISOString().slice(0, 10);
    const expired: Driver[] = await this.drivers
      .createQueryBuilder('d')
      .where('d.online = true AND (d."licenseExpiry" < :t OR d."insuranceExpiry" < :t)', { t: today })
      .getMany();
    for (const d of expired) {
      await this.locations.goOffline(d.tenantId, d.id);
      await this.drivers.update({ id: d.id }, { online: false });
      this.rt.toDriver(d.id, 'driver:offline', { reason: 'document_expired' });
    }
    const day = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);
    const soon: Driver[] = await this.drivers
      .createQueryBuilder('d')
      .leftJoinAndSelect('d.user', 'u')
      .where('d.status = :s', { s: 'approved' })
      .andWhere('(d."licenseExpiry" IN (:...days) OR d."insuranceExpiry" IN (:...days))', { days: [day(30), day(7), day(1)] })
      .getMany();
    for (const d of soon) {
      if (!(await this.redis.set(`expiryremind:${d.id}:${today}`, '1', 'EX', 90_000, 'NX'))) continue;
      const what = [day(30), day(7), day(1)].includes(d.licenseExpiry ?? '') ? 'Votre permis' : 'Votre assurance';
      await this.notifications.push(d.user?.pushToken, 'Document bientôt expiré', `${what} arrive à échéance : envoyez le nouveau document pour continuer à rouler`, {});
    }
    return { disconnected: expired.length, reminded: soon.length };
  }
}

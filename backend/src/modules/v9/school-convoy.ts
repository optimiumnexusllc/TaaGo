import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import { Type } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsLatitude, IsLongitude, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { DataSource, In, LessThanOrEqual, MoreThanOrEqual } from 'typeorm';
import { AuthUser, CurrentUser, Roles } from '../../common/auth';
import { normalizePhone } from '../../common/util';
import {
  Convoy, Driver, Payment, PaymentMethod, Ride, RideStatus, SchoolEvent, SchoolRoute, SchoolSubscription, SeasonalOffer, User, UserRole, WalletTxType,
} from '../../database/entities';
import { NotificationsService } from '../notifications/notifications.service';
import { PaymentsService } from '../payments/payments.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { RidesService } from '../rides/rides.service';
import { TenantsService } from '../tenants/tenants.service';
import { WalletService } from '../wallet/wallet.service';

export class SubscribeDto {
  @IsString() routeId!: string;
  @IsString() @MaxLength(80) childName!: string;
  @IsOptional() @IsString() @MaxLength(40) childClass?: string;
  @Type(() => Number) @IsLatitude() pickupLat!: number;
  @Type(() => Number) @IsLongitude() pickupLng!: number;
  @IsOptional() @IsString() @MaxLength(200) pickupAddress?: string;
  @IsOptional() @IsString() @MaxLength(20) guardianPhone?: string;
}

export class SchoolEventDto {
  @IsString() subscriptionId!: string;
  @IsIn(['boarded', 'at_school', 'boarded_return', 'at_home', 'absent']) type!: string;
  @IsOptional() @Type(() => Number) @IsLatitude() lat?: number;
  @IsOptional() @Type(() => Number) @IsLongitude() lng?: number;
}

export class ConvoyDto {
  @IsString() @MaxLength(120) title!: string;
  @IsIn(['mariage', 'bapteme', 'funerailles', 'delegation', 'autre']) eventType!: string;
  @IsString() vehicleClassCode!: string;
  @Type(() => Number) @IsInt() @Min(2) @Max(30) vehicles!: number;
  @IsDateString() scheduledAt!: string;
  @Type(() => Number) @IsLatitude() pickupLat!: number;
  @Type(() => Number) @IsLongitude() pickupLng!: number;
  @Type(() => Number) @IsLatitude() dropoffLat!: number;
  @Type(() => Number) @IsLongitude() dropoffLng!: number;
  @IsOptional() @IsString() @MaxLength(200) pickupAddress?: string;
  @IsOptional() @IsString() @MaxLength(200) dropoffAddress?: string;
  @IsOptional() @IsIn(Object.values(PaymentMethod)) paymentMethod?: PaymentMethod;
}

const EVENT_TEXT: Record<string, string> = {
  boarded: 'est monté(e) dans le véhicule',
  at_school: 'est arrivé(e) à l’école',
  boarded_return: 'est monté(e) pour le retour',
  at_home: 'est bien arrivé(e) à la maison',
  absent: 'était absent(e) au point de ramassage',
};

/** Ajoute un mois à une date ISO (AAAA-MM-JJ), en restant dans le mois suivant */
export function addMonth(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10);
}

/**
 * Transport scolaire : lignes fixes (maison → école), abonnement mensuel payé par mobile money,
 * chaque montée et descente notifiée aux parents par notification et SMS.
 */
@Injectable()
export class SchoolService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly tenants: TenantsService,
    private readonly payments: PaymentsService,
    private readonly notifications: NotificationsService,
    private readonly wallet: WalletService,
    private readonly rt: RealtimeGateway,
  ) {
    PaymentsService.onSucceeded('school', (p) => this.onPaid(p));
  }

  private async enabled(tenantId: string) {
    const t = await this.tenants.byId(tenantId);
    if (!TenantsService.features(t).school) throw new BadRequestException('Transport scolaire non disponible');
    return t;
  }

  async routes(user: AuthUser) {
    await this.enabled(user.tenantId!);
    const routes = await this.ds.getRepository(SchoolRoute).find({ where: { tenantId: user.tenantId!, active: true }, order: { schoolName: 'ASC' } });
    const counts = await this.ds.getRepository(SchoolSubscription).createQueryBuilder('s').select('s.routeId', 'routeId').addSelect('COUNT(*)', 'n')
      .where('s.status IN (:...st)', { st: ['pending', 'active'] }).groupBy('s.routeId').getRawMany();
    return routes.map((r) => ({ ...r, seatsLeft: Math.max(0, r.seats - Number(counts.find((c) => c.routeId === r.id)?.n ?? 0)) }));
  }

  async subscribe(user: AuthUser, dto: SubscribeDto) {
    const tenant = await this.enabled(user.tenantId!);
    const route = await this.ds.getRepository(SchoolRoute).findOneBy({ id: dto.routeId, tenantId: tenant.id, active: true });
    if (!route) throw new NotFoundException('Ligne scolaire introuvable');
    const taken = await this.ds.getRepository(SchoolSubscription).count({ where: { routeId: route.id, status: In(['pending', 'active']) } });
    if (taken >= route.seats) throw new BadRequestException({ message: 'Ligne complète', code: 'ROUTE_FULL' });
    let guardian: string | null = null;
    if (dto.guardianPhone) {
      try {
        guardian = normalizePhone(dto.guardianPhone, tenant.phonePrefix);
      } catch {
        throw new BadRequestException('Numéro du tuteur invalide');
      }
    }
    return this.ds.getRepository(SchoolSubscription).save({ ...dto, guardianPhone: guardian, tenantId: tenant.id, parentId: user.sub, status: 'pending' });
  }

  async mine(user: AuthUser) {
    const subs = await this.ds.getRepository(SchoolSubscription).find({ where: { parentId: user.sub }, order: { createdAt: 'DESC' } });
    const routes = subs.length ? await this.ds.getRepository(SchoolRoute).find({ where: { id: In(subs.map((s) => s.routeId)) } }) : [];
    const events = subs.length
      ? await this.ds.getRepository(SchoolEvent).find({ where: { subscriptionId: In(subs.map((s) => s.id)) }, order: { at: 'DESC' }, take: 50 })
      : [];
    return subs.map((s) => ({ ...s, route: routes.find((r) => r.id === s.routeId), events: events.filter((e) => e.subscriptionId === s.id).slice(0, 10) }));
  }

  /** Paiement du mois par mobile money (le chauffeur de la ligne est crédité à la confirmation) */
  async pay(user: AuthUser, id: string, method: PaymentMethod) {
    const tenant = await this.enabled(user.tenantId!);
    const sub = await this.ds.getRepository(SchoolSubscription).findOneBy({ id, parentId: user.sub });
    if (!sub) throw new NotFoundException();
    if (sub.status === 'cancelled') throw new BadRequestException('Abonnement résilié');
    const route = await this.ds.getRepository(SchoolRoute).findOneByOrFail({ id: sub.routeId });
    return this.payments.initiateFor(tenant, { purpose: 'school', method, amount: route.monthlyPrice, userId: user.sub, refId: sub.id, description: `Transport scolaire ${sub.childName}` });
  }

  private async onPaid(p: Payment) {
    const sub = await this.ds.getRepository(SchoolSubscription).findOneBy({ id: p.refId! });
    if (!sub) return;
    const today = new Date().toISOString().slice(0, 10);
    const from = sub.paidUntil && sub.paidUntil > today ? sub.paidUntil : today;
    await this.ds.getRepository(SchoolSubscription).update({ id: sub.id }, { status: 'active', paidUntil: addMonth(from) });
    const route = await this.ds.getRepository(SchoolRoute).findOneBy({ id: sub.routeId });
    const tenant = await this.tenants.byId(sub.tenantId);
    if (route?.driverId) {
      const commission = Math.round((p.amount * tenant.commissionBps) / 10_000);
      await this.wallet.apply(tenant.id, route.driverId, WalletTxType.SCHOOL_EARNING, p.amount - commission, { paymentId: p.id, note: `Abonnement scolaire ${sub.childName}` });
    }
    this.rt.toUser(sub.parentId, 'school:paid', { subscriptionId: sub.id });
  }

  // ---------------------------------------------------------- chauffeur
  async driverToday(user: AuthUser) {
    const routes = await this.ds.getRepository(SchoolRoute).find({ where: { driverId: user.driverId!, active: true } });
    if (!routes.length) return [];
    const subs = await this.ds.getRepository(SchoolSubscription).find({ where: { routeId: In(routes.map((r) => r.id)), status: 'active' } });
    const since = new Date();
    since.setHours(0, 0, 0, 0);
    const events = subs.length ? await this.ds.getRepository(SchoolEvent).find({ where: { subscriptionId: In(subs.map((s) => s.id)), at: MoreThanOrEqual(since) } }) : [];
    return routes.map((r) => ({
      ...r,
      children: subs.filter((s) => s.routeId === r.id).map((s) => ({
        id: s.id, childName: s.childName, childClass: s.childClass, pickupLat: s.pickupLat, pickupLng: s.pickupLng, pickupAddress: s.pickupAddress,
        today: events.filter((e) => e.subscriptionId === s.id).map((e) => e.type),
      })),
    }));
  }

  async event(user: AuthUser, dto: SchoolEventDto) {
    const sub = await this.ds.getRepository(SchoolSubscription).findOneBy({ id: dto.subscriptionId });
    if (!sub) throw new NotFoundException();
    const route = await this.ds.getRepository(SchoolRoute).findOneByOrFail({ id: sub.routeId });
    if (route.driverId !== user.driverId) throw new ForbiddenException('Cet enfant n’est pas sur votre ligne');
    if (sub.status !== 'active') throw new BadRequestException('Abonnement inactif');
    const since = new Date(Date.now() - 6 * 3600_000);
    const dup = await this.ds.getRepository(SchoolEvent).findOne({ where: { subscriptionId: sub.id, type: dto.type, at: MoreThanOrEqual(since) } });
    if (dup) return dup;
    const ev = await this.ds.getRepository(SchoolEvent).save({ tenantId: sub.tenantId, subscriptionId: sub.id, routeId: route.id, driverId: user.driverId!, type: dto.type, lat: dto.lat ?? null, lng: dto.lng ?? null });
    const tenant = await this.tenants.byId(sub.tenantId);
    const parent = await this.ds.getRepository(User).findOneBy({ id: sub.parentId });
    const hh = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: tenant.timezone ?? 'Africa/Bamako' });
    const text = `${sub.childName} ${EVENT_TEXT[dto.type]} (${hh}).`;
    this.rt.toUser(sub.parentId, 'school:event', { subscriptionId: sub.id, type: dto.type });
    // la notification (écran verrouillé, serveurs Google/Apple) ne nomme pas l'enfant ; le SMS aux parents, si
    await this.notifications.push(parent?.pushToken, 'Transport scolaire', `Nouvel événement sur le trajet scolaire (${hh}) : ouvrez l’app`, { subscriptionId: sub.id });
    for (const to of [parent?.phone, sub.guardianPhone]) if (to) await this.notifications.sendSms(to, `${tenant.branding.appName} : ${text}`).catch(() => undefined);
    return ev;
  }

  /** Abonnements échus depuis plus de 5 jours : suspendus (appelé par le planificateur) */
  async expire() {
    const limit = new Date(Date.now() - 5 * 86400_000).toISOString().slice(0, 10);
    const res = await this.ds.getRepository(SchoolSubscription).update({ status: 'active', paidUntil: LessThanOrEqual(limit) }, { status: 'suspended' });
    return res.affected ?? 0;
  }
}

/**
 * Offres de saison (moutons de Tabaski, navettes de Ramadan…) et convois de plusieurs véhicules
 * réservés ensemble pour un mariage, un baptême, des funérailles, une délégation.
 */
@Injectable()
export class ConvoyService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly tenants: TenantsService,
    private readonly rides: RidesService,
  ) {}

  async offers(user: AuthUser) {
    const t = await this.tenants.byId(user.tenantId!);
    if (!TenantsService.features(t).seasonal) return [];
    const now = new Date();
    return this.ds.getRepository(SeasonalOffer).find({
      where: { tenantId: t.id, active: true, startsAt: LessThanOrEqual(now), endsAt: MoreThanOrEqual(now) },
      order: { endsAt: 'ASC' },
    });
  }

  /** Remise de groupe : 5 % dès 3 véhicules, 10 % dès 6 */
  static discountFor(vehicles: number) {
    return vehicles >= 6 ? 1000 : vehicles >= 3 ? 500 : 0;
  }

  async create(user: AuthUser, dto: ConvoyDto) {
    const t = await this.tenants.byId(user.tenantId!);
    if (!TenantsService.features(t).seasonal) throw new BadRequestException('Convois non disponibles');
    const at = new Date(dto.scheduledAt);
    if (at.getTime() - Date.now() < 2 * 3600_000) throw new BadRequestException({ message: 'Réservez un convoi au moins 2 heures à l’avance', code: 'CONVOY_TOO_SOON' });
    const discountBps = ConvoyService.discountFor(dto.vehicles);
    const convoy = await this.ds.getRepository(Convoy).save({
      tenantId: t.id, organizerId: user.sub, title: dto.title, eventType: dto.eventType, vehicleClassCode: dto.vehicleClassCode,
      vehicles: dto.vehicles, scheduledAt: at, pickupAddress: dto.pickupAddress ?? null, dropoffAddress: dto.dropoffAddress ?? null, discountBps,
    });
    const ids: string[] = [];
    try {
      for (let i = 0; i < dto.vehicles; i++) {
        const r: any = await this.rides.create(user, {
          pickupLat: dto.pickupLat, pickupLng: dto.pickupLng, dropoffLat: dto.dropoffLat, dropoffLng: dto.dropoffLng,
          vehicleClassCode: dto.vehicleClassCode, paymentMethod: dto.paymentMethod ?? PaymentsService.defaultMethod(t),
          pickupAddress: dto.pickupAddress, dropoffAddress: dto.dropoffAddress, scheduledAt: dto.scheduledAt,
          note: `Convoi « ${dto.title} » — véhicule ${i + 1}/${dto.vehicles}`,
        } as any, { source: 'convoy', convoyId: convoy.id, discountBps, allowConcurrent: true });
        ids.push(r.id);
      }
    } catch (e) {
      // tout ou rien : on annule ce qui a été créé
      for (const id of ids) await this.rides.cancelByPassenger(user, id, 'Convoi incomplet').catch(() => undefined);
      await this.ds.getRepository(Convoy).update({ id: convoy.id }, { status: 'cancelled', rideIds: ids });
      throw e;
    }
    await this.ds.getRepository(Convoy).update({ id: convoy.id }, { rideIds: ids });
    return this.view(user, convoy.id);
  }

  async view(user: AuthUser, id: string) {
    const c = await this.ds.getRepository(Convoy).findOneBy({ id, organizerId: user.sub });
    if (!c) throw new NotFoundException();
    const rides = c.rideIds.length ? await this.ds.getRepository(Ride).find({ where: { id: In(c.rideIds) } }) : [];
    return {
      ...c,
      total: rides.reduce((a, r) => a + (r.finalFare ?? r.estimatedFare), 0),
      rides: rides.map((r) => ({ id: r.id, status: r.status, fare: r.finalFare ?? r.estimatedFare, driverId: r.driverId })),
    };
  }

  async mine(user: AuthUser) {
    return this.ds.getRepository(Convoy).find({ where: { organizerId: user.sub }, order: { scheduledAt: 'DESC' }, take: 30 });
  }

  async cancel(user: AuthUser, id: string) {
    const c = await this.ds.getRepository(Convoy).findOneBy({ id, organizerId: user.sub });
    if (!c) throw new NotFoundException();
    for (const rid of c.rideIds) await this.rides.cancelByPassenger(user, rid, 'Convoi annulé').catch(() => undefined);
    await this.ds.getRepository(Convoy).update({ id }, { status: 'cancelled' });
    return { cancelled: true };
  }
}

@ApiTags('school')
@ApiBearerAuth()
@Controller()
export class SchoolConvoyController {
  constructor(private readonly school: SchoolService, private readonly convoys: ConvoyService) {}

  @Get('school/routes') routes(@CurrentUser() u: AuthUser) {
    return this.school.routes(u);
  }
  @Roles(UserRole.PASSENGER) @Post('school/subscriptions') subscribe(@CurrentUser() u: AuthUser, @Body() dto: SubscribeDto) {
    return this.school.subscribe(u, dto);
  }
  @Get('school/subscriptions') mine(@CurrentUser() u: AuthUser) {
    return this.school.mine(u);
  }
  @Roles(UserRole.PASSENGER) @Post('school/subscriptions/:id/pay') pay(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: { method: PaymentMethod }) {
    return this.school.pay(u, id, body?.method);
  }
  @Roles(UserRole.DRIVER) @Get('driver/school') today(@CurrentUser() u: AuthUser) {
    return this.school.driverToday(u);
  }
  @Roles(UserRole.DRIVER) @Post('driver/school/events') event(@CurrentUser() u: AuthUser, @Body() dto: SchoolEventDto) {
    return this.school.event(u, dto);
  }
  @Get('offers/seasonal') offers(@CurrentUser() u: AuthUser) {
    return this.convoys.offers(u);
  }
  @Roles(UserRole.PASSENGER) @Post('convoys') createConvoy(@CurrentUser() u: AuthUser, @Body() dto: ConvoyDto) {
    return this.convoys.create(u, dto);
  }
  @Get('convoys') myConvoys(@CurrentUser() u: AuthUser) {
    return this.convoys.mine(u);
  }
  @Get('convoys/:id') convoy(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.convoys.view(u, id);
  }
  @Roles(UserRole.PASSENGER) @Post('convoys/:id/cancel') cancelConvoy(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.convoys.cancel(u, id);
  }
}


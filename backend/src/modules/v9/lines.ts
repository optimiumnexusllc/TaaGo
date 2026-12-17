import Redis from 'ioredis';
import { InjectRedis } from '../geo/redis.provider';
import { checkCodeWithLimit } from '../../common/code-attempts';
import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { DataSource, In, MoreThanOrEqual } from 'typeorm';
import { assertTenantAccess, AuthUser, CurrentUser, Public, Roles, Permissions } from '../../common/auth';
import { normalizePhone, randomPin } from '../../common/util';
import { BusParcel, Departure, Line, Payment, PaymentMethod, SeatBooking, User, UserRole, WalletTxType } from '../../database/entities';
import { NotificationsService } from '../notifications/notifications.service';
import { PaymentsService } from '../payments/payments.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { TenantsService } from '../tenants/tenants.service';
import { WalletService } from '../wallet/wallet.service';

export class BookSeatsDto {
  @IsUUID() departureId!: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(8) seats!: number;
  @IsOptional() @IsString() @MaxLength(80) fromStop?: string;
  @IsOptional() @IsString() @MaxLength(80) toStop?: string;
  @IsOptional() @IsIn(Object.values(PaymentMethod)) paymentMethod?: PaymentMethod;
}

export class DriverDepartureDto {
  @IsUUID() lineId!: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(70) seats!: number;
  /** Départ dans N minutes (sotrama, taxi collectif) */
  @Type(() => Number) @IsInt() @Min(0) @Max(240) inMinutes!: number;
}

export class BusParcelDto {
  @IsUUID() lineId!: string;
  @IsOptional() @IsUUID() departureId?: string;
  @IsString() @MaxLength(80) recipientName!: string;
  @IsString() @MaxLength(20) recipientPhone!: string;
  @IsString() @MaxLength(200) description!: string;
  @Type(() => Number) @Min(0.1) @Max(500) weightKg!: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100_000_000) declaredValue?: number;
}

const ticket = () => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 6 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
};

const PARCEL_FLOW: Record<string, string[]> = {
  registered: ['deposited', 'cancelled'],
  deposited: ['loaded', 'cancelled'],
  loaded: ['arrived'],
  arrived: ['collected'],
};

/**
 * Lignes à places :
 * - cars interurbains (Bamako–Ségou, Niamey–Zinder…) : horaires, sièges numérotés, billet à code ;
 * - sotramas et taxis collectifs : le chauffeur annonce un départ, les passagers réservent leur place ;
 * - colis par car : dépôt en gare, chargement, arrivée, retrait contre code envoyé par SMS.
 */
@Injectable()
export class LinesService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly tenants: TenantsService,
    private readonly wallet: WalletService,
    private readonly payments: PaymentsService,
    private readonly notifications: NotificationsService,
    private readonly rt: RealtimeGateway,
    @InjectRedis() private readonly redis: Redis,
  ) {
    PaymentsService.onSucceeded('seat', (p) => this.onSeatPaid(p));
  }

  private async enabled(tenantId: string) {
    const t = await this.tenants.byId(tenantId);
    if (!TenantsService.features(t).lines) throw new BadRequestException('Service non disponible');
    return t;
  }

  async lines(user: AuthUser, kind?: string) {
    await this.enabled(user.tenantId!);
    return this.ds.getRepository(Line).find({ where: { tenantId: user.tenantId!, active: true, ...(kind && { kind }) }, order: { kind: 'ASC', name: 'ASC' } });
  }

  async departures(user: AuthUser, lineId: string, date?: string) {
    await this.enabled(user.tenantId!);
    const from = date ? new Date(`${date}T00:00:00Z`) : new Date(Date.now() - 30 * 60_000);
    const list = await this.ds.getRepository(Departure).find({
      where: { lineId, tenantId: user.tenantId!, departsAt: MoreThanOrEqual(from), status: In(['scheduled', 'boarding']) },
      order: { departsAt: 'ASC' },
      take: 30,
    });
    return list.map((d) => ({ ...d, seatsLeft: d.seats - d.seatsSold }));
  }

  /** Réservation sans surréservation : le compteur de sièges est incrémenté sous condition, sièges attribués sous verrou */
  async book(user: AuthUser, dto: BookSeatsDto) {
    const tenant = await this.enabled(user.tenantId!);
    const method = dto.paymentMethod ?? PaymentsService.defaultMethod(tenant);
    this.payments.assertMethodAllowed(tenant, method);
    const booking = await this.ds.transaction(async (m) => {
      const dep = await m.findOne(Departure, { where: { id: dto.departureId, tenantId: tenant.id }, lock: { mode: 'pessimistic_write' } });
      if (!dep) throw new NotFoundException('Départ introuvable');
      if (!['scheduled', 'boarding'].includes(dep.status)) throw new BadRequestException('Ce départ n’est plus ouvert');
      if (dep.departsAt.getTime() < Date.now() - 10 * 60_000) throw new BadRequestException('Ce départ est passé');
      if (dep.seatsSold + dto.seats > dep.seats) throw new BadRequestException({ message: `Plus que ${dep.seats - dep.seatsSold} place(s)`, code: 'SEATS_UNAVAILABLE' });
      const line = await m.findOneByOrFail(Line, { id: dep.lineId });
      const taken = new Set((await m.find(SeatBooking, { where: { departureId: dep.id, status: In(['booked', 'boarded']) } })).flatMap((b) => b.seatNumbers));
      const numbers: number[] = [];
      for (let n = 1; n <= dep.seats && numbers.length < dto.seats; n++) if (!taken.has(n)) numbers.push(n);
      await m.update(Departure, { id: dep.id }, { seatsSold: dep.seatsSold + dto.seats });
      let code = ticket();
      while (await m.findOneBy(SeatBooking, { ticketCode: code })) code = ticket();
      return m.save(m.create(SeatBooking, {
        tenantId: tenant.id, departureId: dep.id, userId: user.sub, seats: dto.seats, seatNumbers: numbers, fromStop: dto.fromStop ?? line.origin,
        toStop: dto.toStop ?? line.destination, amount: line.seatPrice * dto.seats, paymentMethod: method, ticketCode: code,
      }));
    });
    let payment: any = null;
    if (method !== PaymentMethod.CASH) {
      payment = await this.payments.initiateFor(tenant, { purpose: 'seat', method, amount: booking.amount, userId: user.sub, refId: booking.id, description: `Billet ${booking.ticketCode}` });
    }
    const me = await this.ds.getRepository(User).findOneBy({ id: user.sub });
    if (me?.phone) await this.notifications.sendSms(me.phone, `${tenant.branding.appName} : billet ${booking.ticketCode}, place(s) ${booking.seatNumbers.join(', ')}. Montrez ce code à la montée.`).catch(() => undefined);
    return { booking, payment };
  }

  /** Paiement reçu pour un billet : réglé si le billet est toujours valable, sinon à rembourser */
  private async onSeatPaid(p: Payment) {
    const res = await this.ds.getRepository(SeatBooking).update({ id: p.refId!, status: 'booked' }, { paymentStatus: 'paid' });
    if (!res.affected) {
      await this.ds.getRepository(SeatBooking).update({ id: p.refId! }, { paymentStatus: 'refund_due' });
      this.rt.toAdmins(p.tenantId, 'seat:refund_due', { bookingId: p.refId, paymentId: p.id });
    }
  }

  async myBookings(user: AuthUser) {
    const list = await this.ds.getRepository(SeatBooking).find({ where: { userId: user.sub }, order: { createdAt: 'DESC' }, take: 30 });
    const deps = list.length ? await this.ds.getRepository(Departure).find({ where: { id: In(list.map((b) => b.departureId)) } }) : [];
    const lines = deps.length ? await this.ds.getRepository(Line).find({ where: { id: In(deps.map((d) => d.lineId)) } }) : [];
    return list.map((b) => {
      const d = deps.find((x) => x.id === b.departureId);
      return { ...b, departure: d, line: lines.find((l) => l.id === d?.lineId) };
    });
  }

  async cancelBooking(user: AuthUser, id: string) {
    return this.ds.transaction(async (m) => {
      const b = await m.findOne(SeatBooking, { where: { id, userId: user.sub }, lock: { mode: 'pessimistic_write' } });
      if (!b) throw new NotFoundException();
      if (b.status !== 'booked') throw new BadRequestException('Billet non annulable');
      const dep = await m.findOne(Departure, { where: { id: b.departureId }, lock: { mode: 'pessimistic_write' } });
      if (dep && dep.departsAt.getTime() - Date.now() < 30 * 60_000) throw new BadRequestException('Annulation possible jusqu’à 30 minutes avant le départ');
      if (b.paymentStatus === 'paid') throw new BadRequestException('Billet payé en ligne : contactez le support pour le remboursement');
      await m.update(SeatBooking, { id }, { status: 'cancelled' });
      if (dep) await m.update(Departure, { id: dep.id }, { seatsSold: Math.max(0, dep.seatsSold - b.seats) });
      return { cancelled: true };
    });
  }

  // ------------------------------------------------- côté chauffeur / agent
  async driverDeparture(user: AuthUser, dto: DriverDepartureDto) {
    const tenant = await this.enabled(user.tenantId!);
    const line = await this.ds.getRepository(Line).findOneBy({ id: dto.lineId, tenantId: tenant.id, active: true });
    if (!line) throw new NotFoundException('Ligne introuvable');
    if (line.kind !== 'urban') throw new BadRequestException('Les départs des cars sont programmés par la compagnie');
    const open = await this.ds.getRepository(Departure).count({ where: { driverId: user.driverId!, status: In(['scheduled', 'boarding']) } });
    if (open) throw new BadRequestException('Vous avez déjà un départ ouvert');
    return this.ds.getRepository(Departure).save({ tenantId: tenant.id, lineId: line.id, driverId: user.driverId!, seats: dto.seats, departsAt: new Date(Date.now() + dto.inMinutes * 60_000), status: 'boarding' });
  }

  async driverDepartures(user: AuthUser) {
    const list = await this.ds.getRepository(Departure).find({ where: { driverId: user.driverId!, tenantId: user.tenantId!, status: In(['scheduled', 'boarding', 'departed']) }, order: { departsAt: 'ASC' } });
    const bookings = list.length ? await this.ds.getRepository(SeatBooking).find({ where: { departureId: In(list.map((d) => d.id)), status: In(['booked', 'boarded']) } }) : [];
    return list.map((d) => ({ ...d, passengers: bookings.filter((b) => b.departureId === d.id).map((b) => ({ id: b.id, seats: b.seats, seatNumbers: b.seatNumbers, status: b.status, paid: b.paymentStatus === 'paid' })) }));
  }

  /** Montée : contrôle du billet ; le chauffeur doit la commission sur les places payées en espèces */
  async board(user: AuthUser, departureId: string, code: string) {
    const dep = await this.ds.getRepository(Departure).findOneBy({ id: departureId });
    if (!dep) throw new NotFoundException();
    if (dep.driverId !== user.driverId) throw new ForbiddenException('Ce départ n’est pas le vôtre');
    const b = await this.ds.getRepository(SeatBooking).findOneBy({ departureId, ticketCode: code.toUpperCase().trim() });
    if (!b) throw new NotFoundException({ message: 'Billet inconnu pour ce départ', code: 'TICKET_UNKNOWN' });
    if (b.status !== 'booked') throw new BadRequestException({ message: b.status === 'boarded' ? 'Billet déjà utilisé' : 'Billet annulé', code: 'TICKET_USED' });
    const res = await this.ds.getRepository(SeatBooking).update({ id: b.id, status: 'booked' }, { status: 'boarded' });
    if (!res.affected) throw new BadRequestException({ message: 'Billet déjà utilisé', code: 'TICKET_USED' });
    const tenant = await this.tenants.byId(dep.tenantId);
    const commission = Math.round((b.amount * tenant.seatCommissionBps) / 10_000);
    if (b.paymentStatus === 'paid') {
      // payé en ligne : le chauffeur reçoit sa part sur le portefeuille
      await this.wallet.apply(dep.tenantId, dep.driverId!, WalletTxType.RIDE_EARNING, b.amount - commission, { note: `Billet ${b.ticketCode}` });
    } else if (commission) {
      await this.wallet.apply(dep.tenantId, dep.driverId!, WalletTxType.SEAT_COMMISSION, -commission, { note: `Billet ${b.ticketCode} (espèces)` });
    }
    this.rt.toUser(b.userId, 'seat:boarded', { bookingId: b.id });
    return { boarded: true, seats: b.seats, seatNumbers: b.seatNumbers, collect: b.paymentStatus === 'paid' ? 0 : b.amount };
  }

  async setDepartureStatus(user: AuthUser, id: string, status: 'departed' | 'arrived' | 'cancelled') {
    const dep = await this.ds.getRepository(Departure).findOneBy({ id });
    if (!dep) throw new NotFoundException();
    // l'équipe d'une autre marque n'agit pas sur ce départ ; le support consulte sans modifier
    const isStaff = [UserRole.ADMIN, UserRole.SUPERADMIN].includes(user.role);
    if (isStaff) assertTenantAccess(user, dep.tenantId);
    else if (dep.driverId !== user.driverId) throw new ForbiddenException();
    if (!['departed', 'arrived', 'cancelled'].includes(status)) throw new BadRequestException('Statut invalide');
    const from: Record<string, string[]> = { departed: ['scheduled', 'boarding'], arrived: ['departed'], cancelled: ['scheduled', 'boarding'] };
    const res = await this.ds.getRepository(Departure).update({ id, status: In(from[status]) }, { status });
    if (!res.affected) throw new BadRequestException(`Action impossible : départ « ${dep.status} »`);
    if (status === 'departed') await this.ds.getRepository(SeatBooking).update({ departureId: id, status: 'booked' }, { status: 'no_show' });
    if (status === 'cancelled') {
      const bookings = await this.ds.getRepository(SeatBooking).find({ where: { departureId: id, status: 'booked' } });
      // billets déjà payés en ligne : à rembourser, et l'équipe est alertée (comme pour un paiement arrivé trop tard)
      await this.ds.getRepository(SeatBooking).update({ departureId: id, status: 'booked', paymentStatus: 'paid' }, { status: 'cancelled', paymentStatus: 'refund_due' });
      await this.ds.getRepository(SeatBooking).update({ departureId: id, status: 'booked' }, { status: 'cancelled' });
      for (const b of bookings) {
        this.rt.toUser(b.userId, 'seat:cancelled', { bookingId: b.id, refundDue: b.paymentStatus === 'paid' });
        if (b.paymentStatus === 'paid') this.rt.toAdmins(dep.tenantId, 'seat:refund_due', { bookingId: b.id });
      }
    }
    if (status === 'arrived') {
      // les colis chargés sur ce car arrivent : SMS au destinataire avec son code
      const parcels = await this.ds.getRepository(BusParcel).find({ where: { departureId: id, status: 'loaded' } });
      for (const p of parcels) await this.moveParcel(p, 'arrived', user.sub);
    }
    return this.ds.getRepository(Departure).findOneByOrFail({ id });
  }

  // ------------------------------------------------------ colis par car
  static parcelFee(line: Line, weightKg: number) {
    return line.parcelBaseFee + Math.ceil(Math.max(0, weightKg - 1)) * line.parcelPerKg;
  }

  async createParcel(user: AuthUser, dto: BusParcelDto) {
    const tenant = await this.enabled(user.tenantId!);
    const line = await this.ds.getRepository(Line).findOneBy({ id: dto.lineId, tenantId: tenant.id, active: true });
    if (!line) throw new NotFoundException('Ligne introuvable');
    let phone: string;
    try {
      phone = normalizePhone(dto.recipientPhone, tenant.phonePrefix);
    } catch {
      throw new BadRequestException('Numéro du destinataire invalide');
    }
    let tracking = ticket() + randomPin(2);
    while (await this.ds.getRepository(BusParcel).findOneBy({ trackingCode: tracking })) tracking = ticket() + randomPin(2);
    const fee = LinesService.parcelFee(line, dto.weightKg);
    const p = await this.ds.getRepository(BusParcel).save({
      tenantId: tenant.id, lineId: line.id, departureId: dto.departureId ?? null, senderId: user.sub, recipientName: dto.recipientName, recipientPhone: phone,
      description: dto.description, weightKg: dto.weightKg, declaredValue: dto.declaredValue ?? 0, fee, trackingCode: tracking, pickupCode: randomPin(6),
      events: [{ status: 'registered', at: new Date().toISOString(), by: user.sub }],
    });
    return { ...p, pickupCode: undefined, depositAt: line.origin, collectAt: line.destination };
  }

  async myParcels(user: AuthUser) {
    const list = await this.ds.getRepository(BusParcel).find({ where: { senderId: user.sub }, order: { createdAt: 'DESC' }, take: 30 });
    return list.map((p) => ({ ...p, pickupCode: undefined }));
  }

  async trackParcel(code: string) {
    const p = await this.ds.getRepository(BusParcel).findOneBy({ trackingCode: code.toUpperCase() });
    if (!p) throw new NotFoundException('Code de suivi inconnu');
    const line = await this.ds.getRepository(Line).findOneBy({ id: p.lineId });
    return { trackingCode: p.trackingCode, status: p.status, description: p.description, line: line ? `${line.origin} → ${line.destination}` : null, events: p.events.map((e) => ({ status: e.status, at: e.at })) };
  }

  private async moveParcel(p: BusParcel, to: string, by: string) {
    if (!PARCEL_FLOW[p.status]?.includes(to)) throw new BadRequestException(`Étape impossible depuis « ${p.status} »`);
    const res = await this.ds.getRepository(BusParcel).update({ id: p.id, status: p.status }, { status: to, events: [...p.events, { status: to, at: new Date().toISOString(), by }] });
    if (!res.affected) throw new BadRequestException('Le colis a changé entre-temps');
    const tenant = await this.tenants.byId(p.tenantId);
    const line = await this.ds.getRepository(Line).findOneBy({ id: p.lineId });
    if (to === 'arrived') {
      await this.notifications.sendSms(p.recipientPhone, `${tenant.branding.appName} : votre colis (${p.description}) est arrivé à ${line?.destination ?? 'la gare'}. Code de retrait : ${p.pickupCode}. Suivi ${p.trackingCode}.`).catch(() => undefined);
    }
    this.rt.toUser(p.senderId, 'parcel:update', { parcelId: p.id, status: to });
  }

  /** Agent de gare (équipe de la marque) ou chauffeur du car : dépôt, chargement, arrivée, retrait */
  async parcelAction(user: AuthUser, trackingCode: string, body: { action: 'deposit' | 'load' | 'arrive' | 'collect'; departureId?: string; code?: string }) {
    const p = await this.ds.getRepository(BusParcel).findOneBy({ trackingCode: trackingCode.toUpperCase(), ...(user.role !== UserRole.SUPERADMIN && { tenantId: user.tenantId! }) });
    if (!p) throw new NotFoundException('Colis introuvable');
    // le support est en lecture seule : il suit les colis sans les faire avancer
    const isStaff = [UserRole.ADMIN, UserRole.SUPERADMIN].includes(user.role);
    const map = { deposit: 'deposited', load: 'loaded', arrive: 'arrived', collect: 'collected' } as const;
    const to = map[body.action];
    if (!to) throw new BadRequestException('Action inconnue');
    if (body.action === 'load') {
      const depId = body.departureId ?? p.departureId;
      if (!depId) throw new BadRequestException('Indiquez le départ');
      const dep = await this.ds.getRepository(Departure).findOneBy({ id: depId, lineId: p.lineId });
      if (!dep) throw new BadRequestException('Ce départ ne dessert pas la ligne du colis');
      if (!isStaff && dep.driverId !== user.driverId) throw new ForbiddenException();
      await this.ds.getRepository(BusParcel).update({ id: p.id }, { departureId: dep.id });
    } else if (!isStaff) {
      throw new ForbiddenException('Réservé aux agents de gare');
    }
    if (body.action === 'collect') await checkCodeWithLimit(this.redis, `busparcel:${p.id}`, body.code, p.pickupCode, 'Code de retrait incorrect');
    await this.moveParcel({ ...p, departureId: body.departureId ?? p.departureId } as BusParcel, to, user.sub);
    return this.trackParcel(p.trackingCode);
  }
}

@ApiTags('lines')
@Controller()
export class LinesController {
  constructor(private readonly svc: LinesService) {}

  @ApiBearerAuth() @Get('lines') lines(@CurrentUser() u: AuthUser, @Query('kind') kind?: string) {
    return this.svc.lines(u, kind);
  }
  @ApiBearerAuth() @Get('lines/:id/departures') departures(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('date') date?: string) {
    return this.svc.departures(u, id, date);
  }
  @ApiBearerAuth() @Post('seats') book(@CurrentUser() u: AuthUser, @Body() dto: BookSeatsDto) {
    return this.svc.book(u, dto);
  }
  @ApiBearerAuth() @Get('seats') mine(@CurrentUser() u: AuthUser) {
    return this.svc.myBookings(u);
  }
  @ApiBearerAuth() @Post('seats/:id/cancel') cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.cancelBooking(u, id);
  }
  @ApiBearerAuth() @Roles(UserRole.DRIVER) @Post('driver/departures') driverDeparture(@CurrentUser() u: AuthUser, @Body() dto: DriverDepartureDto) {
    return this.svc.driverDeparture(u, dto);
  }
  @ApiBearerAuth() @Roles(UserRole.DRIVER) @Get('driver/departures') driverDepartures(@CurrentUser() u: AuthUser) {
    return this.svc.driverDepartures(u);
  }
  @ApiBearerAuth() @Roles(UserRole.DRIVER) @Post('driver/departures/:id/board') board(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: { code: string }) {
    return this.svc.board(u, id, String(body?.code ?? ''));
  }
  @ApiBearerAuth() @Roles(UserRole.DRIVER, UserRole.ADMIN, UserRole.SUPPORT) @Permissions('services.manage') @Post('departures/:id/status') status(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: { status: any }) {
    return this.svc.setDepartureStatus(u, id, body?.status);
  }
  @ApiBearerAuth() @Post('bus-parcels') parcel(@CurrentUser() u: AuthUser, @Body() dto: BusParcelDto) {
    return this.svc.createParcel(u, dto);
  }
  @ApiBearerAuth() @Get('bus-parcels') myParcels(@CurrentUser() u: AuthUser) {
    return this.svc.myParcels(u);
  }
  @ApiBearerAuth() @Roles(UserRole.DRIVER, UserRole.ADMIN, UserRole.SUPPORT) @Permissions('services.manage') @Post('bus-parcels/:code/action') action(@CurrentUser() u: AuthUser, @Param('code') code: string, @Body() body: any) {
    return this.svc.parcelAction(u, code, body ?? {});
  }
  @Public() @Get('public/bus-parcels/:code') track(@Param('code') code: string) {
    return this.svc.trackParcel(code);
  }
}


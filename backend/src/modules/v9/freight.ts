import Redis from 'ioredis';
import { InjectRedis } from '../geo/redis.provider';
import { checkCodeWithLimit } from '../../common/code-attempts';
import {
  BadRequestException, Body, Controller, ForbiddenException, Get, Header, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Query, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsDateString, IsIn, IsInt, IsLatitude, IsLongitude, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { DataSource, In } from 'typeorm';
import { AuthUser, CurrentUser, Public, Roles } from '../../common/auth';
import { haversineMeters } from '../../common/geo';
import { randomPin, randomToken } from '../../common/util';
import { Corridor, Driver, FreightBid, FreightLoad, FreightTrack, TruckAvailability, User, UserRole, WalletTxType } from '../../database/entities';
import { FilesService } from '../files/files.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { TenantsService } from '../tenants/tenants.service';
import { WalletService } from '../wallet/wallet.service';
import { normalize } from './ussd-texts';

const TRUCKS = ['porteur', 'semi', 'plateau', 'citerne', 'frigo', 'benne'];
const DOCS = ['lettre_voiture', 'facture', 'declaration_douane', 'certificat_origine', 'bon_livraison', 'photo', 'autre'];

export class LoadDto {
  @IsOptional() @IsUUID() corridorId?: string;
  @IsString() @MaxLength(80) originCity!: string;
  @IsString() @MaxLength(80) destCity!: string;
  @IsOptional() @Type(() => Number) @IsLatitude() originLat?: number;
  @IsOptional() @Type(() => Number) @IsLongitude() originLng?: number;
  @IsOptional() @Type(() => Number) @IsLatitude() destLat?: number;
  @IsOptional() @Type(() => Number) @IsLongitude() destLng?: number;
  @IsString() @MaxLength(200) description!: string;
  @IsOptional() @IsString() @MaxLength(30) cargoType?: string;
  @Type(() => Number) @IsInt() @Min(50) @Max(60000) weightKg!: number;
  @IsOptional() @Type(() => Number) @Min(0.1) @Max(150) volumeM3?: number;
  @IsIn(TRUCKS) truckType!: string;
  @IsDateString() pickupDate!: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1000) budget?: number;
}

export class BidDto {
  @Type(() => Number) @IsInt() @Min(1000) @Max(100_000_000) price!: number;
  @IsOptional() @IsString() @MaxLength(300) message?: string;
}

export class AvailabilityDto {
  @IsString() @MaxLength(80) fromCity!: string;
  @IsString() @MaxLength(80) toCity!: string;
  @IsDateString() availableFrom!: string;
  @Type(() => Number) @IsInt() @Min(100) @Max(60000) capacityKg!: number;
  @IsIn(TRUCKS) truckType!: string;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class TrackPointDto {
  @Type(() => Number) @IsLatitude() lat!: number;
  @Type(() => Number) @IsLongitude() lng!: number;
  /** Heure de la mesure sur le téléphone (ISO) */
  @IsDateString() at!: string;
  @IsOptional() @IsIn(['position', 'checkpoint', 'incident']) kind?: string;
  @IsOptional() @IsString() @MaxLength(120) label?: string;
}

export class TrackBatchDto {
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => TrackPointDto) points!: TrackPointDto[];
}

const sameCity = (a: string, b: string) => normalize(a) === normalize(b);
const days = (a: string, b: string) => Math.abs(new Date(a).getTime() - new Date(b).getTime()) / 86400_000;

/**
 * Bourse de fret longue distance :
 * - l'expéditeur publie une charge, les transporteurs font une offre, il choisit ;
 * - retour à vide : le camionneur annonce son trajet retour, les charges compatibles lui sont proposées en premier ;
 * - documents de transport et de douane joints (chiffrés) ;
 * - suivi des positions envoyées EN DIFFÉRÉ quand le camion traverse une zone sans réseau,
 *   avec détection des trous de suivi et points de passage (frontières, péages, postes).
 */
@Injectable()
export class FreightService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly tenants: TenantsService,
    private readonly wallet: WalletService,
    private readonly files: FilesService,
    private readonly notifications: NotificationsService,
    private readonly rt: RealtimeGateway,
    @InjectRedis() private readonly redis: Redis,
  ) {}

  private async enabled(tenantId: string) {
    const t = await this.tenants.byId(tenantId);
    if (!TenantsService.features(t).freightExchange) throw new BadRequestException('Bourse de fret non disponible');
    return t;
  }

  corridors(user: AuthUser) {
    return this.ds.getRepository(Corridor).find({ where: { tenantId: user.tenantId!, active: true }, order: { name: 'ASC' } });
  }

  async createLoad(user: AuthUser, dto: LoadDto) {
    const t = await this.enabled(user.tenantId!);
    if (dto.pickupDate < new Date().toISOString().slice(0, 10)) throw new BadRequestException('Date de chargement passée');
    if (dto.corridorId && !(await this.ds.getRepository(Corridor).findOneBy({ id: dto.corridorId, tenantId: t.id }))) throw new BadRequestException('Corridor inconnu');
    const open = await this.ds.getRepository(FreightLoad).count({ where: { shipperId: user.sub, status: 'open' } });
    if (open >= 20) throw new BadRequestException('20 charges ouvertes maximum');
    const load = await this.ds.getRepository(FreightLoad).save({ ...dto, tenantId: t.id, shipperId: user.sub, deliveryCode: randomPin(6), trackingToken: randomToken(16) });
    this.rt.toAdmins(t.id, 'freight:load', { loadId: load.id });
    return load;
  }

  /** Bourse : charges ouvertes ; pour un camionneur, celles de son trajet retour d'abord */
  async board(user: AuthUser, q: { from?: string; to?: string; truckType?: string }) {
    const t = await this.enabled(user.tenantId!);
    const loads = await this.ds.getRepository(FreightLoad).find({ where: { tenantId: t.id, status: 'open' }, order: { pickupDate: 'ASC' }, take: 200 });
    const avail = user.driverId ? await this.ds.getRepository(TruckAvailability).find({ where: { driverId: user.driverId, active: true } }) : [];
    const myBids = user.driverId ? await this.ds.getRepository(FreightBid).find({ where: { driverId: user.driverId, loadId: In(loads.map((l) => l.id).concat('00000000-0000-0000-0000-000000000000')) } }) : [];
    return loads
      .filter((l) => (!q.from || sameCity(l.originCity, q.from)) && (!q.to || sameCity(l.destCity, q.to)) && (!q.truckType || l.truckType === q.truckType))
      .map((l) => {
        const backhaul = avail.find((a) => sameCity(a.fromCity, l.originCity) && sameCity(a.toCity, l.destCity) && a.capacityKg >= l.weightKg && days(a.availableFrom, l.pickupDate) <= 3);
        return { ...l, deliveryCode: undefined, trackingToken: undefined, documents: undefined, backhaul: !!backhaul, myBid: myBids.find((b) => b.loadId === l.id) ?? null };
      })
      .sort((a, b) => Number(b.backhaul) - Number(a.backhaul));
  }

  async bid(user: AuthUser, loadId: string, dto: BidDto) {
    await this.enabled(user.tenantId!);
    const load = await this.ds.getRepository(FreightLoad).findOneBy({ id: loadId, tenantId: user.tenantId! });
    if (!load) throw new NotFoundException();
    if (load.status !== 'open') throw new BadRequestException('Charge déjà attribuée');
    const driver = await this.ds.getRepository(Driver).findOneByOrFail({ id: user.driverId! });
    if (driver.status !== 'approved') throw new ForbiddenException('Dossier chauffeur non validé');
    const repo = this.ds.getRepository(FreightBid);
    const existing = await repo.findOneBy({ loadId, driverId: user.driverId! });
    const bid = await repo.save({ ...(existing ?? {}), loadId, driverId: user.driverId!, price: dto.price, message: dto.message ?? null, status: 'pending' });
    this.rt.toUser(load.shipperId, 'freight:bid', { loadId, bidId: bid.id, price: dto.price });
    const shipper = await this.ds.getRepository(User).findOneBy({ id: load.shipperId });
    await this.notifications.push(shipper?.pushToken, 'Nouvelle offre de transport', 'Un transporteur a fait une offre : ouvrez l’app pour la voir', { loadId });
    return bid;
  }

  async myLoads(user: AuthUser) {
    const loads = await this.ds.getRepository(FreightLoad).find({ where: { shipperId: user.sub }, order: { createdAt: 'DESC' }, take: 50 });
    const bids = loads.length ? await this.ds.getRepository(FreightBid).find({ where: { loadId: In(loads.map((l) => l.id)) }, order: { price: 'ASC' } }) : [];
    const drivers = bids.length ? await this.ds.getRepository(Driver).find({ where: { id: In(bids.map((b) => b.driverId)) }, relations: { user: true } }) : [];
    return loads.map((l) => ({
      ...l,
      bids: bids.filter((b) => b.loadId === l.id).map((b) => {
        const d = drivers.find((x) => x.id === b.driverId);
        return { ...b, driver: { name: d?.user?.firstName ?? '', rating: d?.user?.rating ?? null, vehicle: `${d?.vehicleMake ?? ''} ${d?.vehicleModel ?? ''}`.trim(), plate: d?.vehiclePlate ?? null } };
      }),
      documents: l.documents.map((d) => ({ kind: d.kind, at: d.at, url: this.files.signedUrl(d.file) })),
      trackUrl: `${process.env.PUBLIC_URL ?? 'http://localhost:3000'}/api/v1/public/freight/${l.trackingToken}`,
    }));
  }

  async acceptBid(user: AuthUser, loadId: string, bidId: string) {
    const t = await this.enabled(user.tenantId!);
    const out = await this.ds.transaction(async (m) => {
      const load = await m.findOne(FreightLoad, { where: { id: loadId, shipperId: user.sub }, lock: { mode: 'pessimistic_write' } });
      if (!load) throw new NotFoundException();
      if (load.status !== 'open') throw new BadRequestException('Charge déjà attribuée');
      const bid = await m.findOneBy(FreightBid, { id: bidId, loadId });
      if (!bid || bid.status !== 'pending') throw new BadRequestException('Offre indisponible');
      await m.update(FreightBid, { id: bid.id }, { status: 'accepted' });
      await m.createQueryBuilder().update(FreightBid).set({ status: 'rejected' }).where('"loadId" = :l AND id <> :b AND status = :s', { l: loadId, b: bid.id, s: 'pending' }).execute();
      const commission = Math.round((bid.price * t.freightCommissionBps) / 10_000);
      await m.update(FreightLoad, { id: loadId }, { status: 'assigned', driverId: bid.driverId, agreedPrice: bid.price, commission });
      return { load, bid };
    });
    this.rt.toDriver(out.bid.driverId, 'freight:assigned', { loadId });
    // le transporteur retenu est prévenu même app fermée
    const winner = await this.ds.getRepository(Driver).findOne({ where: { id: out.bid.driverId }, relations: { user: true } });
    await this.notifications.push(winner?.user?.pushToken, 'Chargement attribué', `${out.load.originCity} → ${out.load.destCity} : votre offre est retenue. Ouvrez l’app pour démarrer.`, { loadId, type: 'freight_assigned' });
    return { assigned: true, driverId: out.bid.driverId, agreedPrice: out.bid.price, deliveryCode: out.load.deliveryCode };
  }

  async cancelLoad(user: AuthUser, loadId: string) {
    const before = await this.ds.getRepository(FreightLoad).findOneBy({ id: loadId, shipperId: user.sub });
    const res = await this.ds.getRepository(FreightLoad).update({ id: loadId, shipperId: user.sub, status: In(['open', 'assigned']) }, { status: 'cancelled' });
    if (!res.affected) throw new BadRequestException('Charge non annulable');
    // transporteur déjà retenu : prévenu tout de suite (il ne se déplace pas pour rien)
    if (before?.status === 'assigned' && before.driverId) {
      this.rt.toDriver(before.driverId, 'freight:cancelled', { loadId });
      const d = await this.ds.getRepository(Driver).findOne({ where: { id: before.driverId }, relations: { user: true } });
      await this.notifications.push(d?.user?.pushToken, 'Chargement annulé', `${before.originCity} → ${before.destCity} : l’expéditeur a annulé.`, { loadId, type: 'freight_cancelled' });
      if (d?.user?.phone) await this.notifications.sendSms(d.user.phone, `Chargement ${before.originCity} → ${before.destCity} annulé par l’expéditeur.`).catch(() => undefined);
    }
    return { cancelled: true };
  }

  async availability(user: AuthUser, dto: AvailabilityDto) {
    await this.enabled(user.tenantId!);
    await this.ds.getRepository(TruckAvailability).update({ driverId: user.driverId!, active: true }, { active: false });
    const a = await this.ds.getRepository(TruckAvailability).save({ ...dto, tenantId: user.tenantId!, driverId: user.driverId! });
    const matches = (await this.board(user, {})).filter((l) => l.backhaul);
    return { availability: a, matches: matches.length };
  }

  /** Camions disponibles (vue expéditeur) */
  async trucks(user: AuthUser, from?: string) {
    await this.enabled(user.tenantId!);
    const list = await this.ds.getRepository(TruckAvailability).find({ where: { tenantId: user.tenantId!, active: true }, order: { availableFrom: 'ASC' }, take: 100 });
    return list.filter((a) => !from || sameCity(a.fromCity, from)).map((a) => ({ id: a.id, fromCity: a.fromCity, toCity: a.toCity, availableFrom: a.availableFrom, capacityKg: a.capacityKg, truckType: a.truckType, note: a.note }));
  }

  async myJobs(user: AuthUser) {
    return (await this.ds.getRepository(FreightLoad).find({ where: { driverId: user.driverId!, status: In(['assigned', 'in_transit', 'delivered']) }, order: { pickupDate: 'DESC' }, take: 30 }))
      .map((l) => ({ ...l, deliveryCode: undefined, documents: l.documents.map((d) => ({ kind: d.kind, at: d.at, url: this.files.signedUrl(d.file) })) }));
  }

  private async ownJob(user: AuthUser, loadId: string) {
    const load = await this.ds.getRepository(FreightLoad).findOneBy({ id: loadId });
    if (!load || load.driverId !== user.driverId) throw new NotFoundException();
    return load;
  }

  async start(user: AuthUser, loadId: string) {
    const load = await this.ownJob(user, loadId);
    const res = await this.ds.getRepository(FreightLoad).update({ id: load.id, status: 'assigned' }, { status: 'in_transit', lastSeenAt: new Date() });
    if (!res.affected) throw new BadRequestException('Transport déjà démarré');
    this.rt.toUser(load.shipperId, 'freight:update', { loadId, status: 'in_transit' });
    return { status: 'in_transit' };
  }

  /**
   * Lot de positions (jusqu'à 500) : les points mesurés hors réseau arrivent en retard et dans le désordre.
   * Doublons ignorés (unicité camion + heure de mesure), heures futures refusées.
   */
  async track(user: AuthUser, loadId: string, dto: TrackBatchDto) {
    const load = await this.ownJob(user, loadId);
    if (load.status !== 'in_transit') throw new BadRequestException('Transport non démarré');
    const now = Date.now();
    const rows = dto.points
      .filter((p) => new Date(p.at).getTime() <= now + 5 * 60_000 && new Date(p.at).getTime() >= now - 7 * 86400_000)
      .map((p) => ({
        loadId, driverId: user.driverId!, lat: p.lat, lng: p.lng, recordedAt: new Date(p.at), kind: p.kind ?? 'position', label: p.label ?? null,
        buffered: now - new Date(p.at).getTime() > 5 * 60_000,
      }));
    if (!rows.length) return { accepted: 0, duplicates: 0 };
    const res = await this.ds.createQueryBuilder().insert().into(FreightTrack).values(rows).orIgnore().execute();
    const accepted = Array.isArray(res.raw) ? res.raw.length : rows.length;
    const latest = rows.reduce((a, r) => (r.recordedAt > a ? r.recordedAt : a), rows[0].recordedAt);
    if (!load.lastSeenAt || latest > load.lastSeenAt) await this.ds.getRepository(FreightLoad).update({ id: load.id }, { lastSeenAt: latest });
    const checkpoints = rows.filter((r) => r.kind !== 'position');
    if (checkpoints.length) this.rt.toUser(load.shipperId, 'freight:checkpoint', { loadId, labels: checkpoints.map((c) => c.label) });
    return { accepted, duplicates: rows.length - accepted, buffered: rows.filter((r) => r.buffered).length };
  }

  /** Itinéraire reconstitué, trous de suivi (> 30 min) et points de passage */
  async timeline(load: FreightLoad) {
    const pts = await this.ds.getRepository(FreightTrack).find({ where: { loadId: load.id }, order: { recordedAt: 'ASC' } });
    const gaps: { from: Date; to: Date; minutes: number; km: number }[] = [];
    let km = 0;
    for (let i = 1; i < pts.length; i++) {
      const d = haversineMeters(pts[i - 1].lat, pts[i - 1].lng, pts[i].lat, pts[i].lng) / 1000;
      km += d;
      const min = (pts[i].recordedAt.getTime() - pts[i - 1].recordedAt.getTime()) / 60_000;
      if (min > 30) gaps.push({ from: pts[i - 1].recordedAt, to: pts[i].recordedAt, minutes: Math.round(min), km: Math.round(d) });
    }
    const last = pts[pts.length - 1];
    return {
      status: load.status, originCity: load.originCity, destCity: load.destCity, lastSeenAt: load.lastSeenAt, distanceKm: Math.round(km),
      last: last ? { lat: last.lat, lng: last.lng, at: last.recordedAt } : null,
      checkpoints: pts.filter((p) => p.kind !== 'position').map((p) => ({ kind: p.kind, label: p.label, at: p.recordedAt, lat: p.lat, lng: p.lng })),
      gaps, bufferedPoints: pts.filter((p) => p.buffered).length, points: pts.length,
      path: pts.filter((_, i) => i % Math.max(1, Math.ceil(pts.length / 300)) === 0).map((p) => [p.lat, p.lng]),
    };
  }

  async shipperTimeline(user: AuthUser, loadId: string) {
    const load = await this.ds.getRepository(FreightLoad).findOneBy({ id: loadId });
    if (!load || (load.shipperId !== user.sub && load.driverId !== user.driverId)) throw new NotFoundException();
    return this.timeline(load);
  }

  async publicTimeline(token: string) {
    const load = await this.ds.getRepository(FreightLoad).findOneBy({ trackingToken: token });
    if (!load) throw new NotFoundException();
    return this.timeline(load);
  }

  async addDocument(user: AuthUser, loadId: string, kind: string, file?: Express.Multer.File) {
    const load = await this.ds.getRepository(FreightLoad).findOneBy({ id: loadId });
    if (!load || (load.shipperId !== user.sub && load.driverId !== user.driverId)) throw new NotFoundException();
    if (!DOCS.includes(kind)) throw new BadRequestException('Type de document inconnu');
    if (!file) throw new BadRequestException('Fichier manquant');
    if (!['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) throw new BadRequestException('PDF ou photo attendus');
    if (load.documents.length >= 20) throw new BadRequestException('20 documents maximum');
    const name = await this.files.save(file.buffer, file.mimetype);
    const documents = [...load.documents, { kind, file: name, at: new Date().toISOString(), by: user.sub }];
    await this.ds.getRepository(FreightLoad).update({ id: load.id }, { documents });
    return { documents: documents.map((d) => ({ kind: d.kind, at: d.at })) };
  }

  /**
   * Surveillance des silences (planificateur) : sans position depuis 2 h, le chauffeur est relancé
   * (le suivi s'est peut-être arrêté) ; depuis 6 h, l'expéditeur est informé, avec les zones sans
   * réseau connues du corridor (le silence y est normal). Une alerte par épisode de silence.
   */
  async watchSilence() {
    const loads = await this.ds.getRepository(FreightLoad).find({ where: { status: 'in_transit' } });
    const now = Date.now();
    // seuils en minutes, réglables (tests, corridors très isolés)
    const driverMin = Number(process.env.FREIGHT_SILENCE_DRIVER_MIN ?? 120);
    const shipperMin = Number(process.env.FREIGHT_SILENCE_SHIPPER_MIN ?? 360);
    let alerts = 0;
    for (const l of loads) {
      const seen = l.lastSeenAt?.getTime() ?? l.createdAt.getTime();
      const silentMin = (now - seen) / 60_000;
      const silentH = silentMin / 60;
      if (silentMin >= driverMin && (!l.driverRemindedAt || l.driverRemindedAt.getTime() < seen)) {
        await this.ds.getRepository(FreightLoad).update({ id: l.id }, { driverRemindedAt: new Date() });
        const d = await this.ds.getRepository(Driver).findOne({ where: { id: l.driverId! }, relations: { user: true } });
        await this.notifications.push(d?.user?.pushToken, 'Suivi du transport interrompu', `Aucune position depuis ${silentH >= 1 ? `${Math.floor(silentH)} h` : `${Math.ceil(silentMin)} min`} . Ouvrez l'application dès que vous avez du réseau.`, { loadId: l.id });
        this.rt.toDriver(l.driverId!, 'freight:silence', { loadId: l.id });
        alerts++;
      }
      if (silentMin >= shipperMin && (!l.shipperAlertedAt || l.shipperAlertedAt.getTime() < seen)) {
        await this.ds.getRepository(FreightLoad).update({ id: l.id }, { shipperAlertedAt: new Date() });
        const cor = l.corridorId ? await this.ds.getRepository(Corridor).findOneBy({ id: l.corridorId }) : null;
        const zones = cor?.blackSpots?.length ? ` Zones sans réseau connues sur ce trajet : ${cor.blackSpots.join(', ')}.` : '';
        const shipper = await this.ds.getRepository(User).findOneBy({ id: l.shipperId });
        const tenant = await this.tenants.byId(l.tenantId);
        const text = `${tenant.branding.appName} : pas de position du camion ${l.originCity} → ${l.destCity} depuis ${silentH >= 1 ? `${Math.floor(silentH)} h` : `${Math.ceil(silentMin)} min`}.${zones} Les positions enregistrées hors réseau arriveront dès son retour.`;
        await this.notifications.push(shipper?.pushToken, 'Camion sans nouvelles', 'Pas de position récente du camion : ouvrez l’app pour le détail', { loadId: l.id });
        if (shipper?.phone) await this.notifications.sendSms(shipper.phone, text).catch(() => undefined);
        this.rt.toAdmins(l.tenantId, 'freight:silence', { loadId: l.id, hours: Math.floor(silentH) });
        alerts++;
      }
    }
    return alerts;
  }

  /** Livraison : code remis par le destinataire ; commission prélevée sur le portefeuille du transporteur */
  async deliver(user: AuthUser, loadId: string, code: string) {
    const load = await this.ownJob(user, loadId);
    if (load.status !== 'in_transit') throw new BadRequestException('Transport non démarré');
    await checkCodeWithLimit(this.redis, `freight:${load.id}`, code, load.deliveryCode, 'Code de livraison incorrect');
    await this.ds.transaction(async (m) => {
      const res = await m.update(FreightLoad, { id: load.id, status: 'in_transit' }, { status: 'delivered', deliveredAt: new Date() });
      if (!res.affected) throw new BadRequestException('Déjà livré');
      if (load.commission) await this.wallet.apply(load.tenantId, load.driverId!, WalletTxType.FREIGHT_COMMISSION, -load.commission, { note: `Fret ${load.originCity} → ${load.destCity}` }, m);
    });
    await this.ds.getRepository(TruckAvailability).update({ driverId: load.driverId!, active: true }, { active: false });
    this.rt.toUser(load.shipperId, 'freight:update', { loadId, status: 'delivered' });
    const shipper = await this.ds.getRepository(User).findOneBy({ id: load.shipperId });
    await this.notifications.push(shipper?.pushToken, 'Marchandise livrée', 'Votre marchandise est livrée : ouvrez l’app pour le détail', { loadId });
    return { delivered: true, commission: load.commission };
  }
}

@ApiTags('freight')
@Controller()
export class FreightController {
  constructor(private readonly svc: FreightService) {}

  @ApiBearerAuth() @Get('freight/corridors') corridors(@CurrentUser() u: AuthUser) {
    return this.svc.corridors(u);
  }
  @ApiBearerAuth() @Post('freight/loads') create(@CurrentUser() u: AuthUser, @Body() dto: LoadDto) {
    return this.svc.createLoad(u, dto);
  }
  @ApiBearerAuth() @Get('freight/loads/mine') mine(@CurrentUser() u: AuthUser) {
    return this.svc.myLoads(u);
  }
  @ApiBearerAuth() @Get('freight/board') board(@CurrentUser() u: AuthUser, @Query('from') from?: string, @Query('to') to?: string, @Query('truckType') truckType?: string) {
    return this.svc.board(u, { from, to, truckType });
  }
  @ApiBearerAuth() @Get('freight/trucks') trucks(@CurrentUser() u: AuthUser, @Query('from') from?: string) {
    return this.svc.trucks(u, from);
  }
  @ApiBearerAuth() @Roles(UserRole.DRIVER) @Post('freight/loads/:id/bids') bid(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: BidDto) {
    return this.svc.bid(u, id, dto);
  }
  @ApiBearerAuth() @Post('freight/loads/:id/bids/:bidId/accept') accept(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('bidId', ParseUUIDPipe) bidId: string) {
    return this.svc.acceptBid(u, id, bidId);
  }
  @ApiBearerAuth() @Post('freight/loads/:id/cancel') cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.cancelLoad(u, id);
  }
  @ApiBearerAuth() @Roles(UserRole.DRIVER) @Post('freight/availability') availability(@CurrentUser() u: AuthUser, @Body() dto: AvailabilityDto) {
    return this.svc.availability(u, dto);
  }
  @ApiBearerAuth() @Roles(UserRole.DRIVER) @Get('freight/jobs') jobs(@CurrentUser() u: AuthUser) {
    return this.svc.myJobs(u);
  }
  @ApiBearerAuth() @Roles(UserRole.DRIVER) @Post('freight/loads/:id/start') start(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.start(u, id);
  }
  @ApiBearerAuth() @Roles(UserRole.DRIVER) @Post('freight/loads/:id/track') track(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TrackBatchDto) {
    return this.svc.track(u, id, dto);
  }
  @ApiBearerAuth() @Roles(UserRole.DRIVER) @Post('freight/loads/:id/deliver') deliver(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: { code: string }) {
    return this.svc.deliver(u, id, String(body?.code ?? ''));
  }
  @ApiBearerAuth() @Get('freight/loads/:id/timeline') timeline(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.shipperTimeline(u, id);
  }
  @ApiBearerAuth() @Post('freight/loads/:id/documents') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  document(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: { kind: string }, @UploadedFile() file: Express.Multer.File) {
    return this.svc.addDocument(u, id, body?.kind, file);
  }
  @Public() @Get('public/freight/:token') @Header('Cache-Control', 'no-store') public(@Param('token') token: string) {
    return this.svc.publicTimeline(token);
  }
}

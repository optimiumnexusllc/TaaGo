import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import Redis from 'ioredis';
import { DataSource, In, Repository } from 'typeorm';
import { AuthUser } from '../../common/auth';
import {
  AuditLog,
  CallLog,
  Dispute,
  Driver,
  Payment,
  Ride,
  RideMessage,
  SavedPlace,
  SelfieCheck,
  User,
  WalletTransaction,
  WalletTxType,
} from '../../database/entities';
import { InjectRedis } from '../geo/redis.provider';
import { DriverLocationsService } from '../geo/driver-locations.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { WalletService } from '../wallet/wallet.service';

/**
 * Équité, conformité et droits des personnes :
 * - contestations (chauffeur ou passager) avec remboursement traçable ;
 * - carte de la demande non servie pour orienter les chauffeurs (liquidité) ;
 * - registre de conformité des chauffeurs (permis, assurance) et export ;
 * - export des données personnelles (droit d'accès, loi malienne n° 2013-015).
 */
@Injectable()
export class TrustService {
  constructor(
    @InjectRepository(Dispute) private readonly disputes: Repository<Dispute>,
    @InjectRepository(Ride) private readonly rides: Repository<Ride>,
    @InjectRepository(Driver) private readonly drivers: Repository<Driver>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(WalletTransaction) private readonly txs: Repository<WalletTransaction>,
    @InjectDataSource() private readonly ds: DataSource,
    @InjectRedis() private readonly redis: Redis,
    private readonly wallet: WalletService,
    private readonly rt: RealtimeGateway,
    private readonly notifications: NotificationsService,
    private readonly locations: DriverLocationsService,
  ) {}

  // ------------------------------------------------------------ contestations
  async openDispute(user: AuthUser, dto: { rideId?: string; walletTransactionId?: string; category: Dispute['category']; message: string }) {
    // rôle tiré de la course (et non de l'app utilisée) : un chauffeur qui a commandé comme client conteste
    // en client, et son remboursement va en crédit de course, pas dans son portefeuille retirable
    let role: Dispute['role'] = user.driverId ? 'driver' : 'passenger';
    if (dto.rideId) {
      const ride = await this.rides.findOneBy({ id: dto.rideId });
      if (ride && ride.passengerId === user.sub) role = 'passenger';
      else if (ride && user.driverId && ride.driverId === user.driverId) role = 'driver';
      else throw new ForbiddenException('Course inconnue');
    }
    if (dto.walletTransactionId) {
      if (!user.driverId) throw new ForbiddenException();
      const tx = await this.txs.findOneBy({ id: dto.walletTransactionId });
      if (!tx || tx.driverId !== user.driverId) throw new ForbiddenException('Opération inconnue');
    }
    const open = await this.disputes.count({ where: { userId: user.sub, status: 'open' } });
    if (open >= 5) throw new BadRequestException('5 contestations en cours maximum');
    // une seule contestation ouverte par course, quelle que soit la catégorie ou l'app utilisée
    const dup = dto.rideId && (await this.disputes.findOneBy({ userId: user.sub, rideId: dto.rideId, status: 'open' }));
    if (dup) throw new BadRequestException('Contestation déjà ouverte pour cette course');
    const d = await this.disputes.save(this.disputes.create({ ...dto, tenantId: user.tenantId!, userId: user.sub, role }));
    this.rt.toAdmins(user.tenantId!, 'dispute:new', { disputeId: d.id });
    return d;
  }

  myDisputes(user: AuthUser) {
    return this.disputes.find({ where: { userId: user.sub }, order: { createdAt: 'DESC' }, take: 50 });
  }

  listDisputes(tenantId: string | undefined, status?: string) {
    return this.disputes.find({ where: { ...(tenantId && { tenantId }), ...(status && { status: status as any }) }, order: { createdAt: 'DESC' }, take: 200 });
  }

  async resolveDispute(admin: AuthUser, id: string, body: { status: 'accepted' | 'rejected'; refundAmount?: number; resolution: string }) {
    if (!['accepted', 'rejected'].includes(body.status)) throw new BadRequestException('Décision invalide');
    if (!body.resolution?.trim()) throw new BadRequestException('Expliquez la décision (elle est envoyée à la personne)');
    const refund = body.status === 'accepted' ? Math.max(0, Math.round(body.refundAmount ?? 0)) : 0;
    if (refund > 500_000) throw new BadRequestException('Montant trop élevé : traitez-le manuellement');
    if (refund) {
      // même plafond qu'un crédit manuel pour l'admin d'une marque ; jamais plus que la course contestée
      const cap = Number(process.env.ADMIN_WALLET_CREDIT_MAX ?? 50000);
      if (admin.role !== 'superadmin' && refund > cap) throw new BadRequestException({ message: `Remboursement au-delà de ${cap} : à faire valider par le superadmin`, code: 'REFUND_CAP' });
      const open = await this.disputes.findOneBy({ id });
      const ride = open?.rideId ? await this.ds.getRepository(Ride).findOneBy({ id: open.rideId }) : null;
      const paid = ride ? (ride.finalFare ?? ride.estimatedFare ?? 0) + (ride.codAmount ?? 0) : null;
      if (paid !== null && refund > paid) throw new BadRequestException({ message: `Remboursement supérieur au montant de la course (${paid})`, code: 'REFUND_ABOVE_FARE' });
    }
    // mise à jour conditionnelle : une contestation n'est jamais remboursée deux fois
    const res = await this.disputes.update(
      { id, status: 'open', ...(admin.role !== 'superadmin' && { tenantId: admin.tenantId! }) },
      { status: body.status, refundAmount: refund, resolution: body.resolution.trim(), resolvedBy: admin.sub, resolvedAt: new Date() },
    );
    if (!res.affected) throw new NotFoundException('Contestation introuvable ou déjà traitée');
    const d = await this.disputes.findOneByOrFail({ id });
    if (refund) {
      if (d.role === 'driver') {
        const drv = await this.drivers.findOneByOrFail({ userId: d.userId });
        await this.wallet.apply(d.tenantId, drv.id, WalletTxType.ADJUSTMENT, refund, { note: `Contestation acceptée`, createdBy: admin.sub, rideId: d.rideId ?? undefined });
      } else {
        await this.users.increment({ id: d.userId }, 'creditBalance', refund);
      }
    }
    await this.ds.getRepository(AuditLog).save({ tenantId: d.tenantId, actorId: admin.sub, action: `dispute.${body.status}`, entity: 'dispute', entityId: d.id, data: { refundAmount: body.refundAmount ?? 0 } });
    const u = await this.users.findOneBy({ id: d.userId });
    const title = d.status === 'accepted' ? 'Contestation acceptée' : 'Contestation examinée';
    await this.notifications.push(u?.pushToken, title, 'Consultez la réponse dans l’application', {});
    this.rt.toUser(d.userId, 'dispute:resolved', { disputeId: d.id, status: d.status });
    return d;
  }

  // --------------------------------------------------- demande non servie
  /**
   * Zones (~550 m) où des passagers attendent ou n'ont pas trouvé de chauffeur
   * depuis une heure : affichées aux chauffeurs pour qu'ils s'y positionnent.
   * Agrégé et anonyme : aucune course individuelle n'est exposée.
   */
  async demand(tenantId: string) {
    const key = `demand:${tenantId}`;
    const hit = await this.redis.get(key);
    if (hit) return JSON.parse(hit);
    const rows: { lat: number; lng: number; waiting: string; unserved: string }[] = await this.ds.query(
      `SELECT round(("pickupLat"/0.005))*0.005 AS lat, round(("pickupLng"/0.005))*0.005 AS lng,
              count(*) FILTER (WHERE status = 'searching') AS waiting,
              count(*) FILTER (WHERE status = 'no_driver' OR (status = 'cancelled_by_passenger' AND "acceptedAt" IS NULL)) AS unserved
         FROM rides
        WHERE "tenantId" = $1 AND "createdAt" > now() - interval '60 minutes'
          AND status IN ('searching','no_driver','cancelled_by_passenger')
        GROUP BY 1, 2
        ORDER BY count(*) DESC
        LIMIT 60`,
      [tenantId],
    );
    const zones = rows
      .map((r) => ({ lat: Number(Number(r.lat).toFixed(4)), lng: Number(Number(r.lng).toFixed(4)), waiting: Number(r.waiting), unserved: Number(r.unserved) }))
      .filter((z) => z.waiting + z.unserved > 0)
      .map((z) => ({ ...z, intensity: Math.min(1, (z.waiting * 2 + z.unserved) / 10) }));
    const out = { updatedAt: new Date().toISOString(), windowMinutes: 60, zones };
    await this.redis.set(key, JSON.stringify(out), 'EX', 60);
    return out;
  }

  // -------------------------------------------------------- conformité
  async compliance(tenantId: string | undefined) {
    const today = new Date().toISOString().slice(0, 10);
    const soon = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
    const all = await this.drivers.find({ where: tenantId ? { tenantId } : {}, relations: { user: true }, order: { createdAt: 'DESC' } });
    const row = (d: Driver) => ({
      id: d.id,
      name: `${d.user?.firstName ?? ''} ${d.user?.lastName ?? ''}`.trim() || d.user?.phone,
      status: d.status,
      plate: d.vehiclePlate,
      licenseNumber: d.licenseNumber,
      licenseCategory: d.licenseCategory,
      licenseExpiry: d.licenseExpiry,
      insuranceExpiry: d.insuranceExpiry,
      licenseVerification: d.licenseVerification,
      licenseVerifiedAt: d.licenseVerifiedAt,
      licenseVerifiedRef: d.licenseVerifiedRef,
      selfieCheckedAt: d.selfieCheckedAt,
    });
    const rows = all.map(row);
    return {
      counts: {
        drivers: rows.length,
        licenseUnverified: rows.filter((r) => r.licenseVerification !== 'verified').length,
        licenseExpired: rows.filter((r) => r.licenseExpiry && r.licenseExpiry < today).length,
        licenseExpiringSoon: rows.filter((r) => r.licenseExpiry && r.licenseExpiry >= today && r.licenseExpiry <= soon).length,
        insuranceExpired: rows.filter((r) => r.insuranceExpiry && r.insuranceExpiry < today).length,
        approvedUnverified: rows.filter((r) => r.status === 'approved' && r.licenseVerification !== 'verified').length,
      },
      drivers: rows,
    };
  }

  async complianceCsv(tenantId: string | undefined) {
    const { drivers } = await this.compliance(tenantId);
    const cols = ['name', 'status', 'plate', 'licenseNumber', 'licenseCategory', 'licenseExpiry', 'insuranceExpiry', 'licenseVerification', 'licenseVerifiedAt', 'licenseVerifiedRef'] as const;
    // neutralise les formules (=, +, -, @) : export ouvert dans Excel par les autorités
    const cell = (v: unknown) => {
      let s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v);
      if (/^[=+\-@]/.test(s)) s = `'${s}`;
      return `"${s.replace(/"/g, '""')}"`;
    };
    const labels = ['Nom', 'Statut', 'Plaque', 'N° permis', 'Catégorie', 'Expiration permis', 'Expiration assurance', 'Vérification permis', 'Vérifié le', 'Référence autorité'];
    return [labels.join(';'), ...drivers.map((d) => cols.map((c) => cell(d[c])).join(';'))].join('\r\n');
  }

  async verifyLicense(admin: AuthUser, driverId: string, body: { result: 'verified' | 'rejected'; reference: string; licenseNumber?: string; licenseExpiry?: string; licenseCategory?: string; insuranceExpiry?: string }) {
    const d = await this.drivers.findOneBy({ id: driverId });
    if (!d) throw new NotFoundException();
    if (admin.role !== 'superadmin' && admin.tenantId !== d.tenantId) throw new ForbiddenException();
    if (!['verified', 'rejected'].includes(body.result)) throw new BadRequestException('Résultat invalide');
    if (!body.reference?.trim()) throw new BadRequestException('Référence de la vérification requise (réponse de l’autorité)');
    const date = (v?: string) => {
      if (v === undefined) return undefined;
      // aller-retour : « 2026-02-31 » (accepté puis décalé au 3 mars par Date.parse) est refusé
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v) throw new BadRequestException('Date invalide (AAAA-MM-JJ)');
      return v;
    };
    const patch: Partial<Driver> = {
      licenseVerification: body.result,
      licenseVerifiedRef: body.reference.trim().slice(0, 120),
      licenseVerifiedAt: new Date(),
      licenseVerifiedBy: admin.sub,
      ...(body.licenseNumber && { licenseNumber: body.licenseNumber.trim() }),
      ...(body.licenseCategory && { licenseCategory: body.licenseCategory.trim() }),
      ...(body.licenseExpiry !== undefined && { licenseExpiry: date(body.licenseExpiry) }),
      ...(body.insuranceExpiry !== undefined && { insuranceExpiry: date(body.insuranceExpiry) }),
    };
    if (body.result === 'verified' && !(patch.licenseExpiry ?? d.licenseExpiry)) throw new BadRequestException('Date d’expiration du permis requise');
    if (body.result === 'verified' && (patch.licenseExpiry ?? d.licenseExpiry)! < new Date().toISOString().slice(0, 10)) {
      throw new BadRequestException({ message: 'Permis expiré : il ne peut pas être déclaré vérifié', code: 'LICENSE_EXPIRED' });
    }
    await this.drivers.update({ id: d.id }, patch);
    await this.ds.getRepository(AuditLog).save({ tenantId: d.tenantId, actorId: admin.sub, action: `license.${body.result}`, entity: 'driver', entityId: d.id, data: { reference: patch.licenseVerifiedRef } });
    if (body.result === 'rejected') {
      // permis non reconnu : le chauffeur cesse de recevoir des courses et sait pourquoi
      if (d.online) {
        await this.locations.goOffline(d.tenantId, d.id);
        await this.drivers.update({ id: d.id }, { online: false });
      }
      this.rt.toDriver(d.id, 'driver:status', { status: d.status, licenseVerification: 'rejected' });
      const u = await this.users.findOneBy({ id: d.userId });
      await this.notifications.push(u?.pushToken, 'Permis non reconnu', 'L’autorité ne reconnaît pas votre permis : contactez le support avec l’original.', { type: 'license_rejected' });
      if (u?.phone) await this.notifications.sendSms(u.phone, 'Votre permis n’a pas été reconnu par l’autorité : vous ne recevez plus de courses. Contactez le support avec l’original.').catch(() => undefined);
    }
    return this.drivers.findOneByOrFail({ id: d.id });
  }

  // ------------------------------------------------------ droit d'accès
  async exportMyData(user: AuthUser) {
    const u = await this.users.findOneByOrFail({ id: user.sub });
    const driver = await this.drivers.findOneBy({ userId: u.id });
    const rides = await this.rides.find({ where: [{ passengerId: u.id }, ...(driver ? [{ driverId: driver.id }] : [])], order: { createdAt: 'DESC' }, take: 2000 });
    const rideIds = rides.map((r) => r.id);
    const [messages, payments, places, disputes, selfies, calls, wallet] = await Promise.all([
      this.ds.getRepository(RideMessage).find({ where: { senderId: u.id }, order: { createdAt: 'DESC' }, take: 2000 }),
      this.ds.getRepository(Payment).find({ where: { userId: u.id }, order: { createdAt: 'DESC' }, take: 2000 }),
      this.ds.getRepository(SavedPlace).find({ where: { userId: u.id } }),
      this.disputes.find({ where: { userId: u.id } }),
      this.ds.getRepository(SelfieCheck).find({ where: { userId: u.id }, select: { id: true, subject: true, status: true, createdAt: true, challenge: true } }),
      rideIds.length ? this.ds.getRepository(CallLog).find({ where: { rideId: In(rideIds), callerUserId: u.id } }) : [],
      driver ? this.txs.find({ where: { driverId: driver.id }, order: { createdAt: 'DESC' }, take: 5000 }) : [],
    ]);
    return {
      generatedAt: new Date().toISOString(),
      legalBasis: 'Droit d’accès — loi n° 2013-015 du 21 mai 2013 (Mali) et textes équivalents des autres pays',
      profile: {
        id: u.id, phone: u.phone, email: u.email, firstName: u.firstName, lastName: u.lastName, locale: u.locale,
        rating: u.rating, emergencyContactPhone: u.emergencyContactPhone, referralCode: u.referralCode,
        creditBalance: u.creditBalance, selfieVerifiedAt: u.selfieVerifiedAt, createdAt: u.createdAt,
      },
      driver: driver && {
        id: driver.id, status: driver.status, vehicle: { make: driver.vehicleMake, model: driver.vehicleModel, color: driver.vehicleColor, plate: driver.vehiclePlate, year: driver.vehicleYear },
        licenseNumber: driver.licenseNumber, licenseExpiry: driver.licenseExpiry, insuranceExpiry: driver.insuranceExpiry,
        licenseVerification: driver.licenseVerification, documents: driver.documents.map((d) => ({ type: d.type, status: d.status })),
        walletBalance: driver.walletBalance, completedRides: driver.completedRides,
      },
      rides: rides.map((r) => ({
        id: r.id, role: r.passengerId === u.id ? 'passenger' : 'driver', status: r.status, createdAt: r.createdAt,
        pickup: r.pickupAddress, dropoff: r.dropoffAddress, fare: r.finalFare ?? r.estimatedFare, currency: r.currency,
        paymentMethod: r.paymentMethod, commission: r.driverId === driver?.id ? r.commission : undefined, driverEarning: r.driverId === driver?.id ? r.driverEarning : undefined,
      })),
      messages: messages.map((m) => ({ rideId: m.rideId, text: m.text, at: m.createdAt })),
      payments: payments.map((p) => ({ id: p.id, purpose: p.purpose, method: p.method, amount: p.amount, currency: p.currency, status: p.status, createdAt: (p as any).createdAt })),
      savedPlaces: places,
      disputes,
      identityChecks: selfies,
      calls: calls.map((c) => ({ rideId: c.rideId, target: c.target, status: c.status, at: c.createdAt })),
      walletTransactions: wallet,
    };
  }
}

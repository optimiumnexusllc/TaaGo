import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { randomInt, randomUUID } from 'crypto';
import Redis from 'ioredis';
import { LessThan, Not, Repository } from 'typeorm';
import { AuthUser } from '../../common/auth';
import { Driver, SelfieCheck, User } from '../../database/entities';
import { FilesService } from '../files/files.service';
import { DriverLocationsService } from '../geo/driver-locations.service';
import { InjectRedis } from '../geo/redis.provider';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { TenantsService } from '../tenants/tenants.service';

/** Gestes demandés au hasard : une photo ancienne ou volée ne peut pas les montrer */
const GESTURES = [
  'Levez le pouce à côté de votre visage',
  'Montrez deux doigts (signe V) à côté de votre visage',
  'Posez une main ouverte à côté de votre visage',
  'Touchez votre oreille gauche',
  'Montrez trois doigts à côté de votre visage',
  'Posez un doigt sur votre menton',
];

/**
 * Contrôle d'identité par selfie.
 * - Chauffeur : avant de passer en ligne, si le dernier contrôle date de plus de
 *   N heures (Tenant.selfieValidityHours). Empêche le prêt ou la location du compte.
 * - Passager : avant la première course, si la marque l'a activé.
 *
 * Fournisseurs (FACE_MATCH_PROVIDER) :
 *   mock   : validé automatiquement (développement) ;
 *   manual : mis en revue, contrôlé dans le back-office (le chauffeur peut
 *            travailler ; un refus le déconnecte immédiatement) ;
 *   http   : service de comparaison faciale + détection du vivant (Smile ID,
 *            Youverify, Amazon Rekognition…) derrière un petit adaptateur HTTP.
 * Les photos sont chiffrées au repos et supprimées après SELFIE_RETENTION_DAYS.
 */
@Injectable()
export class SelfieService {
  private readonly log = new Logger('Selfie');

  constructor(
    @InjectRepository(SelfieCheck) private readonly checks: Repository<SelfieCheck>,
    @InjectRepository(Driver) private readonly drivers: Repository<Driver>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRedis() private readonly redis: Redis,
    private readonly cfg: ConfigService,
    private readonly files: FilesService,
    private readonly tenants: TenantsService,
    private readonly locations: DriverLocationsService,
    private readonly rt: RealtimeGateway,
    private readonly notifications: NotificationsService,
  ) {}

  async challenge(user: AuthUser) {
    const id = randomUUID();
    const instruction = GESTURES[randomInt(GESTURES.length)];
    await this.redis.set(`selfiech:${user.sub}`, JSON.stringify({ id, instruction }), 'EX', 300);
    return { challengeId: id, instruction, expiresInS: 300 };
  }

  async status(user: AuthUser) {
    if (user.driverId) {
      const d = await this.drivers.findOneByOrFail({ id: user.driverId });
      const tenant = await this.tenants.byId(d.tenantId);
      const validUntil = d.selfieCheckedAt ? new Date(d.selfieCheckedAt.getTime() + tenant.selfieValidityHours * 3600_000) : null;
      return { subject: 'driver', required: TenantsService.features(tenant).driverSelfie, validUntil, valid: !!validUntil && validUntil > new Date() };
    }
    const u = await this.users.findOneByOrFail({ id: user.sub });
    return { subject: 'passenger', verified: !!u.selfieVerifiedAt, verifiedAt: u.selfieVerifiedAt ?? null };
  }

  /** Le chauffeur doit-il refaire un selfie avant de passer en ligne ? */
  needsDriverSelfie(driver: Driver, validityHours: number) {
    return !driver.selfieCheckedAt || Date.now() - driver.selfieCheckedAt.getTime() > validityHours * 3600_000;
  }

  async submit(user: AuthUser, file: Express.Multer.File | undefined, challengeId: string) {
    if (!file) throw new BadRequestException('Photo manquante');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) throw new BadRequestException('Une photo est attendue');
    const raw = await this.redis.getdel(`selfiech:${user.sub}`);
    const ch = raw ? JSON.parse(raw) : null;
    if (!ch || ch.id !== challengeId) throw new BadRequestException({ message: 'Consigne expirée : recommencez', code: 'CHALLENGE_EXPIRED' });

    // tentatives limitées (évite d'essayer des photos jusqu'à passer)
    const failKey = `selfiefail:${user.sub}`;
    if (Number(await this.redis.get(failKey)) >= 5) throw new ForbiddenException({ message: 'Trop de tentatives : contactez l’assistance', code: 'SELFIE_LOCKED' });

    const u = await this.users.findOneByOrFail({ id: user.sub });
    const driver = user.driverId ? await this.drivers.findOneByOrFail({ id: user.driverId }) : null;
    const name = await this.files.save(file.buffer, file.mimetype);
    const provider = this.cfg.get<string>('faceMatch.provider')!;
    const verdict = await this.evaluate(provider, file.buffer, driver, ch.instruction);

    const check = await this.checks.save(
      this.checks.create({
        tenantId: u.tenantId!,
        userId: u.id,
        driverId: driver?.id ?? null,
        subject: driver ? 'driver' : 'passenger',
        file: name,
        challenge: ch.instruction,
        status: verdict.status,
        score: verdict.score ?? null,
        provider,
        note: verdict.note ?? null,
      }),
    );
    if (verdict.status === 'failed') {
      const n = await this.redis.incr(failKey);
      if (n === 1) await this.redis.expire(failKey, 86400);
      if (n >= 3) this.rt.toAdmins(u.tenantId!, 'selfie:alert', { userId: u.id, checkId: check.id });
      throw new ForbiddenException({ message: 'Visage non reconnu : réessayez en pleine lumière', code: 'SELFIE_FAILED' });
    }
    if (driver) await this.drivers.update({ id: driver.id }, { selfieCheckedAt: new Date() });
    else await this.users.update({ id: u.id }, { selfieVerifiedAt: new Date() });
    if (verdict.status === 'review') this.rt.toAdmins(u.tenantId!, 'selfie:review', { checkId: check.id });
    return { id: check.id, status: check.status };
  }

  private async evaluate(provider: string, selfie: Buffer, driver: Driver | null, challenge: string): Promise<{ status: SelfieCheck['status']; score?: number; note?: string }> {
    if (provider === 'mock') return { status: 'passed', score: 0.99 };
    if (provider !== 'http') return { status: 'review' };
    // photo de référence : photo d'identité validée du dossier chauffeur
    const ref = driver?.documents.find((d) => d.type === 'photo' && d.status === 'approved' && d.url.startsWith('file:'));
    const reference = ref ? (await this.files.read(ref.url.slice(5))).toString('base64') : null;
    try {
      const res = await fetch(this.cfg.get<string>('faceMatch.url')!, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.cfg.get('faceMatch.apiKey')}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ selfie: selfie.toString('base64'), reference, challenge }),
        signal: AbortSignal.timeout(15_000),
      });
      const j: any = await res.json();
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const threshold = this.cfg.get<number>('faceMatch.threshold')!;
      if (j.liveness === false || j.match === false) return { status: 'failed', score: j.score, note: 'Refus automatique' };
      if (reference && j.match === true && Number(j.score) >= threshold) return { status: 'passed', score: j.score };
      return { status: 'review', score: j.score, note: reference ? 'Score insuffisant' : 'Aucune photo de référence' };
    } catch (e) {
      // service indisponible : on ne bloque pas le travail, contrôle humain
      this.log.warn(`Comparaison faciale indisponible : ${(e as Error).message}`);
      return { status: 'review', note: 'Service de comparaison indisponible' };
    }
  }

  // --------------------------------------------------------------- back-office
  async listForAdmin(tenantId: string | undefined, status = 'review') {
    const rows = await this.checks.find({ where: { ...(tenantId && { tenantId }), status: status as any }, order: { createdAt: 'DESC' }, take: 100 });
    const users = rows.length ? await this.users.findByIds(rows.map((r) => r.userId)) : [];
    return rows.map((r) => {
      const u = users.find((x) => x.id === r.userId);
      return { ...r, file: undefined, photoUrl: r.file ? this.files.signedUrl(r.file) : null, user: u && { id: u.id, firstName: u.firstName, lastName: u.lastName, phone: u.phone } };
    });
  }

  async review(admin: AuthUser, id: string, decision: 'passed' | 'failed', note?: string) {
    const c = await this.checks.findOneBy({ id });
    if (!c) throw new NotFoundException();
    if (admin.role !== 'superadmin' && admin.tenantId !== c.tenantId) throw new ForbiddenException();
    await this.checks.update({ id }, { status: decision, note: note ?? null, reviewedBy: admin.sub, reviewedAt: new Date() });
    if (decision === 'failed') {
      if (c.driverId) {
        const d = await this.drivers.findOneByOrFail({ id: c.driverId });
        await this.locations.goOffline(d.tenantId, d.id);
        await this.drivers.update({ id: d.id }, { online: false, selfieCheckedAt: null });
        this.rt.toDriver(d.id, 'driver:offline', { reason: 'selfie_rejected' });
      } else {
        await this.users.update({ id: c.userId }, { selfieVerifiedAt: null });
      }
      const u = await this.users.findOneBy({ id: c.userId });
      await this.notifications.push(u?.pushToken, 'Vérification d’identité', 'Votre selfie n’a pas été accepté : refaites-le dans l’application', {});
    }
    return { id, status: decision };
  }

  /** Minimisation : photos supprimées après la durée de conservation */
  async purgeOld() {
    const days = this.cfg.get<number>('faceMatch.retentionDays')!;
    const old = await this.checks.find({ where: { createdAt: LessThan(new Date(Date.now() - days * 86400_000)), file: Not('') }, take: 500 });
    for (const c of old) {
      await this.files.remove(c.file);
      await this.checks.update({ id: c.id }, { file: '' });
    }
    return old.length;
  }
}

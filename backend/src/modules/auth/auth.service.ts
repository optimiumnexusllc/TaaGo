import { BadRequestException, ForbiddenException, Injectable, OnModuleInit, UnauthorizedException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { randomInt, randomUUID } from 'crypto';
import { newTotpSecret, otpauthUri, verifyTotp } from '../../common/totp';
import { openText, sealText } from '../../common/crypto-box';
import { MoreThan, Repository } from 'typeorm';
import { AuthUser } from '../../common/auth';
import { normalizePhone } from '../../common/util';
import { Driver, OtpCode, User, UserRole } from '../../database/entities';
import { isReviewPhone, reviewCodeFor } from '../../common/review-accounts';
import { NotificationsService } from '../notifications/notifications.service';
import { GrowthService } from '../growth/growth.service';
import { InjectRedis } from '../geo/redis.provider';
import Redis from 'ioredis';
import { SessionsService } from '../../common/sessions.service';
import { FilesService } from '../files/files.service';
import { DriverLocationsService } from '../geo/driver-locations.service';
import { ACTIVE_RIDE_STATUSES, DriverStatus, Ride } from '../../database/entities';
import { In } from 'typeorm';
import { TenantsService } from '../tenants/tenants.service';

@Injectable()
export class AuthService implements OnModuleInit {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(OtpCode) private readonly otps: Repository<OtpCode>,
    @InjectRepository(Driver) private readonly drivers: Repository<Driver>,
    private readonly tenants: TenantsService,
    private readonly jwt: JwtService,
    private readonly cfg: ConfigService,
    private readonly notifications: NotificationsService,
    private readonly growth: GrowthService,
    private readonly sessions: SessionsService,
    private readonly files: FilesService,
    private readonly locations: DriverLocationsService,
    @InjectRepository(Ride) private readonly rides: Repository<Ride>,
    @InjectRedis() private readonly redis: Redis,
  ) {}

  onModuleInit() {
    this.notifications.onDeadToken = async (token) => {
      await this.users.update({ pushToken: token }, { pushToken: null as any });
      await this.users.update({ passengerPushToken: token }, { passengerPushToken: null });
    };
  }

  async requestOtp(slug: string, rawPhone: string, channel?: 'sms' | 'whatsapp') {
    const tenant = await this.tenants.bySlug(slug);
    const phone = this.phone(rawPhone, tenant.phonePrefix);
    // anti-abus PAR NUMÉRO : 1 code / 45 s et 5 codes / heure (protège aussi contre le pompage de SMS).
    // Réservation atomique dans Redis : des demandes simultanées ne passent pas toutes.
    if (!(await this.redis.set(`otpcool:${tenant.id}:${phone}`, '1', 'EX', 45, 'NX'))) throw new BadRequestException('Patientez avant de redemander un code');
    const perHour = await this.redis.incr(`otphour:${tenant.id}:${phone}`);
    if (perHour === 1) await this.redis.expire(`otphour:${tenant.id}:${phone}`, 3600);
    if (perHour > 5) throw new BadRequestException('Trop de demandes pour ce numéro, réessayez dans une heure');
    const recent = await this.otps.findOne({
      where: { phone, tenantId: tenant.id, createdAt: MoreThan(new Date(Date.now() - 45_000)) },
    });
    if (recent) throw new BadRequestException('Patientez avant de redemander un code');
    const lastHour = await this.otps.count({ where: { phone, tenantId: tenant.id, createdAt: MoreThan(new Date(Date.now() - 3600_000)) } });
    if (lastHour >= 5) throw new BadRequestException('Trop de demandes pour ce numéro, réessayez dans une heure');

    const fixed = this.cfg.get<string>('env') !== 'production' ? this.cfg.get<string>('otp.devFixedCode') : undefined;
    // compte d'examen d'Apple ou de Google : code fixe connu de l'examinateur, rien n'est envoyé
    const review = reviewCodeFor(this.cfg.get<string>('otp.reviewAccounts'), phone);
    const code = review ?? fixed ?? String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.otps.save(
      this.otps.create({
        phone,
        tenantId: tenant.id,
        codeHash: await bcrypt.hash(code, 8),
        expiresAt: new Date(Date.now() + this.cfg.get<number>('otp.ttlSeconds')! * 1000),
      }),
    );
    if (review) return { phone, expiresIn: this.cfg.get<number>('otp.ttlSeconds'), channel: 'sms' };
    const sentBy = await this.notifications.sendOtp(phone, code, `${tenant.branding.appName} : votre code est ${code}. Ne le partagez avec personne.`, channel === 'whatsapp');
    return { phone, expiresIn: this.cfg.get<number>('otp.ttlSeconds'), channel: sentBy };
  }

  async verifyOtp(slug: string, rawPhone: string, code: string, app: 'passenger' | 'driver' = 'passenger', referralCode?: string) {
    const tenant = await this.tenants.bySlug(slug);
    const phone = this.phone(rawPhone, tenant.phonePrefix);
    const otp = await this.otps.findOne({
      where: { phone, tenantId: tenant.id, used: false },
      order: { createdAt: 'DESC' },
    });
    if (!otp || otp.expiresAt < new Date()) throw new UnauthorizedException('Code expiré, redemandez-en un');
    if (otp.attempts >= this.cfg.get<number>('otp.maxAttempts')!) throw new UnauthorizedException('Trop de tentatives');
    if (!(await bcrypt.compare(code, otp.codeHash))) {
      otp.attempts++;
      await this.otps.save(otp);
      throw new UnauthorizedException('Code incorrect');
    }
    otp.used = true;
    await this.otps.save(otp);
    if (isReviewPhone(this.cfg.get<string>('otp.reviewAccounts'), phone)) {
      // trace de chaque connexion d'un examinateur (Apple, Google), sans le numéro complet
      new Logger('Auth').warn(`Connexion d'un compte d'examen des boutiques (${app}, …${phone.slice(-4)}, marque ${tenant.slug})`);
    }

    let user = await this.users.findOne({ where: { tenantId: tenant.id, phone } });
    const isNew = !user;
    if (!user) {
      user = await this.users.save(
        this.users.create({
          tenantId: tenant.id,
          phone,
          role: app === 'driver' ? UserRole.DRIVER : UserRole.PASSENGER,
          locale: tenant.defaultLocale,
        }),
      );
    }
    if (user.blocked) throw new ForbiddenException('Compte suspendu, contactez le support');
    if (isNew && referralCode) await this.growth.attachReferrer(user, referralCode).catch(() => undefined);

    let driver: Driver | null = null;
    if (app === 'driver') {
      if (user.role === UserRole.PASSENGER) {
        // un passager peut devenir chauffeur
        user.role = UserRole.DRIVER;
        await this.users.save(user);
      }
      driver = await this.drivers.findOne({ where: { userId: user.id } });
      if (!driver) driver = await this.drivers.save(this.drivers.create({ userId: user.id, tenantId: tenant.id }));
    }
    // chauffeur qui ouvre l'app client : même compte, jeton « client » (il commande comme tout le monde)
    const actAs = app === 'passenger' && user.role === UserRole.DRIVER ? UserRole.PASSENGER : undefined;
    return { ...(await this.issueTokensRotating(user, driver?.id, actAs)), user, driver, isNew };
  }

  async adminLogin(email: string, password: string, totp?: string, ip = '') {
    // verrouillage : 5 échecs depuis une même adresse → bloquée 15 min pour ce compte ; au-delà de 30 échecs
    // toutes adresses confondues, le compte est verrouillé. Un inconnu ne peut donc plus, avec 5 essais,
    // empêcher l'administrateur légitime de se connecter depuis son propre réseau.
    const key = `adminfail:${email.toLowerCase()}:${ip}`;
    const all = `adminfail:${email.toLowerCase()}:*all`;
    if (Number(await this.redis.get(key)) >= 5 || Number(await this.redis.get(all)) >= 30) throw new UnauthorizedException('Trop de tentatives : compte verrouillé 15 minutes');
    const user = await this.users
      .createQueryBuilder('u')
      .addSelect('u.passwordHash')
      .addSelect('u.totpSecret')
      .where('lower(u.email) = lower(:email)', { email })
      .andWhere('u.role IN (:...roles)', {
        roles: [UserRole.ADMIN, UserRole.SUPERADMIN, UserRole.SUPPORT, UserRole.FLEET_MANAGER],
      })
      .getOne();
    if (!user?.passwordHash || !(await bcrypt.compare(password, user.passwordHash)) || user.blocked) {
      await this.redis.multi().incr(key).expire(key, 900).incr(all).expire(all, 900).exec();
      throw new UnauthorizedException('Identifiants invalides');
    }
    // double authentification : 2e facteur exigé si activé
    if (user.totpEnabled) {
      if (!totp) throw new UnauthorizedException({ message: 'Code de double authentification requis', code: 'TOTP_REQUIRED' });
      const step = verifyTotp(openText(user.totpSecret!), totp);
      // un code déjà utilisé est refusé (anti-rejeu dans sa fenêtre de 30 s)
      if (step === null || !(await this.redis.set(`totpused:${user.id}:${step}`, '1', 'EX', 120, 'NX'))) {
        await this.redis.multi().incr(key).expire(key, 900).incr(all).expire(all, 900).exec();
        throw new UnauthorizedException({ message: 'Code de double authentification invalide', code: 'TOTP_INVALID' });
      }
    }
    await this.redis.del(key, all);
    delete user.passwordHash;
    delete user.totpSecret;
    return { ...(await this.issueTokensRotating(user)), user, mustEnroll2fa: AuthService.mustEnroll(user) };
  }

  async refresh(refreshToken: string) {
    let payload: AuthUser & { typ: string };
    try {
      payload = this.jwt.verify(refreshToken);
    } catch {
      throw new UnauthorizedException('Session expirée');
    }
    if (payload.typ !== 'refresh') throw new UnauthorizedException();
    const user = await this.users.findOne({ where: { id: payload.sub } });
    if (!user || user.blocked || user.deletedAt || (payload.tv ?? 0) !== user.tokenVersion) throw new UnauthorizedException('Session expirée, reconnectez-vous');
    const jti = (payload as any).jti as string | undefined;
    // jeton émis avant la rotation (sans identifiant) : on ne peut pas garantir son usage unique
    if (!jti) throw new UnauthorizedException('Session expirée, reconnectez-vous');
    // Rotation : chaque jeton de renouvellement ne sert qu'UNE fois.
    const live = await this.redis.del(`rt:${jti}`);
    if (!live) {
      // Réutilisé : soit deux requêtes simultanées de la même app (toléré 30 s),
      // soit un jeton volé rejoué → toutes les sessions sont coupées par précaution.
      if (await this.redis.get(`rtused:${jti}`)) throw new UnauthorizedException('Renouvellement déjà effectué');
      await this.sessions.revokeAll(user.id);
      throw new UnauthorizedException({ message: 'Session compromise : reconnectez-vous', code: 'TOKEN_REUSE' });
    }
    await this.redis.set(`rtused:${jti}`, '1', 'EX', 30);
    // le renouvellement garde le rôle de l'app qui l'a demandé (client ou chauffeur)
    const actAs = payload.role === UserRole.PASSENGER && user.role === UserRole.DRIVER ? UserRole.PASSENGER : undefined;
    return this.issueTokensRotating(user, actAs ? undefined : payload.driverId, actAs);
  }

  /** Émet une paire de jetons dont le jeton de renouvellement est à usage unique */
  async issueTokensRotating(user: User, driverId?: string, actAs?: UserRole) {
    const jti = randomUUID();
    const ttlS = 60 * 86400;
    await this.redis.set(`rt:${jti}`, user.id, 'EX', ttlS);
    return this.issueTokens(user, driverId, jti, actAs);
  }

  // ---------------------------------------------------------------- 2FA
  async totpSetup(userId: string) {
    const user = await this.users.findOneByOrFail({ id: userId });
    if (user.totpEnabled) throw new BadRequestException('Double authentification déjà active');
    const secret = newTotpSecret();
    await this.users.update({ id: userId }, { totpSecret: sealText(secret) });
    return { secret, otpauthUri: otpauthUri(secret, user.email ?? user.id, 'Taago') };
  }

  async totpEnable(userId: string, code: string) {
    const user = await this.users.createQueryBuilder('u').addSelect('u.totpSecret').where('u.id = :id', { id: userId }).getOneOrFail();
    if (!user.totpSecret || verifyTotp(openText(user.totpSecret), code) === null) throw new BadRequestException('Code incorrect');
    await this.users.update({ id: userId }, { totpEnabled: true });
    await this.sessions.revokeAll(userId); // les autres sessions doivent se reconnecter avec le 2e facteur
    return { enabled: true };
  }

  /**
   * ADMIN_2FA_REQUIRED=true : un administrateur sans double authentification ne reçoit qu'un
   * jeton restreint (enr) qui n'ouvre que l'activation du 2e facteur (voir AuthGuard).
   */
  static mustEnroll(user: User) {
    return process.env.ADMIN_2FA_REQUIRED === 'true' && !user.totpEnabled && [UserRole.SUPERADMIN, UserRole.ADMIN].includes(user.role);
  }

  /** actAs : rôle porté par le jeton quand il diffère du compte (chauffeur dans l'app client) */
  issueTokens(user: User, driverId?: string, jti?: string, actAs?: UserRole) {
    const base: AuthUser = { sub: user.id, role: actAs ?? user.role, tenantId: user.tenantId ?? null, driverId, tv: user.tokenVersion ?? 0, ...(AuthService.mustEnroll(user) && { enr: true }) };
    return {
      accessToken: this.jwt.sign({ ...base, typ: 'access' }, { expiresIn: this.cfg.get('jwt.accessTtl') }),
      refreshToken: this.jwt.sign({ ...base, typ: 'refresh', ...(jti && { jti }) }, { expiresIn: this.cfg.get('jwt.refreshTtl') }),
    };
  }

  /** Déconnexion de tous les appareils */
  async logoutEverywhere(userId: string) {
    await this.sessions.revokeAll(userId);
    return { ok: true };
  }

  /**
   * Suppression de compte (exigence Apple / Google et protection des données) :
   * les données personnelles sont effacées ; les courses et écritures comptables
   * sont conservées sous forme anonyme (obligations légales et fiscales).
   */
  async deleteAccount(userId: string) {
    const user = await this.users.findOneByOrFail({ id: userId });
    const active = await this.rides.count({ where: [{ passengerId: userId, status: In(ACTIVE_RIDE_STATUSES) }] });
    const driver = await this.drivers.findOne({ where: { userId } });
    if (active || (driver && (await this.rides.count({ where: { driverId: driver.id, status: In(ACTIVE_RIDE_STATUSES) } })))) {
      throw new BadRequestException('Terminez votre course en cours avant de supprimer votre compte');
    }
    if (driver && driver.walletBalance > 0) {
      throw new BadRequestException('Retirez d’abord le solde de votre portefeuille');
    }
    if (driver) {
      await this.locations.goOffline(driver.tenantId, driver.id);
      for (const d of driver.documents) if (d.url.startsWith('file:')) await this.files.remove(d.url.slice(5));
      await this.drivers.update({ id: driver.id }, {
        status: DriverStatus.SUSPENDED, online: false, documents: [], licenseNumber: null as any,
        payoutPhone: null as any, vehiclePlate: null as any, rejectionReason: 'Compte supprimé',
      });
    }
    await this.users.update({ id: userId }, {
      phone: `supprime-${userId.slice(0, 8)}`, email: null as any, firstName: '', lastName: '', avatarUrl: null as any,
      pushToken: null as any, passengerPushToken: null, emergencyContactPhone: null as any, referralCode: null as any, deletedAt: new Date(), blocked: true,
    });
    await this.sessions.revokeAll(userId);
    return { deleted: true };
  }

  private phone(raw: string, prefix: string) {
    try {
      return normalizePhone(raw, prefix);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }
}

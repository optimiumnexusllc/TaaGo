import {
  CanActivate,
  Inject,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { SessionsService } from './sessions.service';
import { ConfigService } from '@nestjs/config';
import { CLIENT_HEADER, assertMobileClient } from './client-version';
import { verifyJwt, webSessionMaxSeconds, webSessionRemaining } from './jwt-keys';
import { UserRole } from '../database/entities';

export interface AuthUser {
  sub: string;
  role: UserRole;
  tenantId: string | null;
  driverId?: string;
  /** version de session */
  tv?: number;
  /** double authentification obligatoire mais pas encore activée : jeton restreint */
  enr?: boolean;
}

/** Seules routes ouvertes à un jeton restreint (activation de la double authentification) */
const ENROLL_ROUTES = /\/auth\/(admin\/2fa\/(setup|enable)|me|logout)$/;

export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);
export const ROLES = 'roles';
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES, roles);

/**
 * Permissions exigées d'un membre de l'équipe (administrateur ou support d'une marque) pour une route
 * du back-office, en plus du rôle. Le super-administrateur les a toutes. `@Permissions()` sans argument :
 * route ouverte à toute l'équipe (ex. « mes droits »). Une route de l'équipe qui n'en déclare aucune
 * est refusée aux membres qui ont un rôle personnalisé (refus par défaut).
 */
export const PERMISSIONS_KEY = 'permissions';
export const Permissions = (...codes: string[]) => SetMetadata(PERMISSIONS_KEY, codes);

/** Calcul des permissions effectives (fourni par le module des accès) */
export interface PermissionResolver {
  permissionsOf(u: AuthUser): Promise<ReadonlySet<string>>;
  hasCustomRole(userId: string): Promise<boolean>;
}
export const PERMISSION_RESOLVER = 'PERMISSION_RESOLVER';
const STAFF = [UserRole.ADMIN, UserRole.SUPPORT];
const MS_PER_SECOND = 1000;
/** App mobile attendue pour chaque rôle connecté par code SMS */
const MOBILE_APP_OF: Partial<Record<UserRole, 'passenger' | 'driver'>> = { [UserRole.PASSENGER]: 'passenger', [UserRole.DRIVER]: 'driver' };

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest().user;
});

/** Garde globale : JWT obligatoire sauf @Public(), puis contrôle des rôles (@Roles). */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
    private readonly sessions: SessionsService,
    @Inject(PERMISSION_RESOLVER) private readonly access: PermissionResolver,
    private readonly cfg: ConfigService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers['authorization'];
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException();
    try {
      const payload = verifyJwt<AuthUser & { typ?: string }>(this.jwt, this.cfg, header.slice(7));
      if (payload.typ !== 'access') throw new Error('bad token type');
      req.user = payload;
    } catch {
      throw new UnauthorizedException('Jeton invalide ou expiré');
    }
    if (!(await this.sessions.isValid(req.user.sub, req.user.tv))) throw new UnauthorizedException('Session expirée, reconnectez-vous');
    // jeton d'une app mobile : l'app et sa version doivent être acceptées (sinon 426, « mettez à jour »)
    // back-office et parcs : jeton d'accès refusé dès la fin de la session web (ses = heure de connexion)
    const ses = (req.user as { ses?: number }).ses;
    if (ses !== undefined && !webSessionRemaining(ses, Math.floor(Date.now() / MS_PER_SECOND), webSessionMaxSeconds(this.cfg))) {
      throw new UnauthorizedException({ message: 'Session terminée : reconnectez-vous', code: 'SESSION_MAX' });
    }
    const app = MOBILE_APP_OF[req.user.role as UserRole];
    if (app) assertMobileClient(this.cfg, req.headers[CLIENT_HEADER], app);
    if (req.user.enr && !ENROLL_ROUTES.test(String(req.originalUrl ?? req.url).split('?')[0])) {
      throw new ForbiddenException({ message: 'Activez la double authentification pour accéder au back-office', code: 'MFA_ENROLL_REQUIRED' });
    }
    const roles = this.reflector.getAllAndOverride<UserRole[]>(ROLES, targets);
    const role: UserRole = req.user.role;
    if (roles?.length) {
      if (role !== UserRole.SUPERADMIN && !roles.includes(role)) throw new ForbiddenException();
    }
    if (!STAFF.includes(role)) return true;
    const needed = this.reflector.getAllAndOverride<string[] | undefined>(PERMISSIONS_KEY, targets);
    if (needed === undefined) {
      // route de l'équipe sans permission déclarée : seuls les rôles intégrés y gardent leur accès historique
      if (roles?.some((r) => STAFF.includes(r)) && (await this.access.hasCustomRole(req.user.sub))) throw new ForbiddenException();
      return true;
    }
    if (!needed.length) return true;
    const mine = await this.access.permissionsOf(req.user);
    const missing = needed.filter((p) => !mine.has(p));
    if (missing.length) throw new ForbiddenException({ message: `Permission requise : ${missing.join(', ')}`, code: 'PERMISSION_REQUIRED', permissions: missing });
    return true;
  }
}

/**
 * Limite une requête admin au tenant de l'utilisateur. Un superadmin peut cibler
 * n'importe quel tenant (paramètre ?tenantId=), sinon il voit tout.
 */
export function scopeTenant(user: AuthUser, requested?: string): string | undefined {
  if (user.role === UserRole.SUPERADMIN) return requested || undefined;
  if (!user.tenantId) throw new ForbiddenException();
  return user.tenantId;
}

export function assertTenantAccess(user: AuthUser, tenantId: string) {
  if (user.role !== UserRole.SUPERADMIN && user.tenantId !== tenantId) throw new ForbiddenException();
}

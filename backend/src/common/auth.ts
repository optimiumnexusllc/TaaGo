import {
  CanActivate,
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

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest().user;
});

/** Garde globale : JWT obligatoire sauf @Public(), puis contrôle des rôles (@Roles). */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly jwt: JwtService, private readonly reflector: Reflector, private readonly sessions: SessionsService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers['authorization'];
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException();
    try {
      const payload = this.jwt.verify<AuthUser & { typ?: string }>(header.slice(7));
      if (payload.typ !== 'access') throw new Error('bad token type');
      req.user = payload;
    } catch {
      throw new UnauthorizedException('Jeton invalide ou expiré');
    }
    if (!(await this.sessions.isValid(req.user.sub, req.user.tv))) throw new UnauthorizedException('Session expirée, reconnectez-vous');
    if (req.user.enr && !ENROLL_ROUTES.test(String(req.originalUrl ?? req.url).split('?')[0])) {
      throw new ForbiddenException({ message: 'Activez la double authentification pour accéder au back-office', code: 'MFA_ENROLL_REQUIRED' });
    }
    const roles = this.reflector.getAllAndOverride<UserRole[]>(ROLES, targets);
    if (roles?.length) {
      const role: UserRole = req.user.role;
      if (role !== UserRole.SUPERADMIN && !roles.includes(role)) throw new ForbiddenException();
    }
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

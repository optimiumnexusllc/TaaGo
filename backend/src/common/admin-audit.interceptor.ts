import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { tap } from 'rxjs';
import { AuditLog } from '../database/entities';

const SECRET_KEY = /pass|secret|token|pin|key|values|totp|code/i;

/** Corps journalisé : valeurs secrètes masquées, profondeur et longueur bornées */
export function redact(v: unknown, depth = 0): unknown {
  if (depth > 3) return '…';
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => redact(x, depth + 1));
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).slice(0, 40).map(([k, x]) => [k, SECRET_KEY.test(k) ? '••••' : redact(x, depth + 1)]));
  }
  return typeof v === 'string' && v.length > 300 ? `${v.slice(0, 300)}…` : v;
}

/**
 * Journal d'audit automatique : toute modification réussie faite depuis le back-office (POST, PUT,
 * PATCH, DELETE sous /admin) est enregistrée avec son auteur, sa marque et son contenu (secrets
 * masqués). Les actions qui écrivent déjà un journal détaillé le complètent ; aucune n'y échappe.
 */
@Injectable()
export class AdminAuditInterceptor implements NestInterceptor {
  private readonly log = new Logger('Audit');
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  intercept(ctx: ExecutionContext, next: CallHandler) {
    if (ctx.getType() !== 'http') return next.handle();
    const req = ctx.switchToHttp().getRequest();
    const path: string = String(req.originalUrl ?? req.url ?? '').split('?')[0];
    const mutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);
    if (!mutating || !/\/api\/v1\/admin\//.test(path) || !req.user) return next.handle();
    return next.handle().pipe(
      tap(() => {
        const route: string = req.route?.path ?? path;
        const segments = route.replace(/^\/?api\/v1\/admin\/?/, '').split('/').filter(Boolean);
        const tenantId = req.user.tenantId ?? (typeof req.body?.tenantId === 'string' ? req.body.tenantId : null) ?? (typeof req.query?.tenantId === 'string' ? req.query.tenantId : null);
        this.ds
          .getRepository(AuditLog)
          .save({
            tenantId: /^[0-9a-f-]{36}$/i.test(String(tenantId ?? '')) ? tenantId : null,
            actorId: req.user.sub,
            action: `admin.${req.method.toLowerCase()}`,
            entity: segments.filter((s) => !s.startsWith(':')).join('/').slice(0, 120) || 'admin',
            entityId: String(req.params?.id ?? req.params?.provider ?? req.params?.resource ?? '').slice(0, 120) || undefined,
            data: { path, body: redact(req.body ?? {}) as Record<string, unknown> },
          })
          .catch((e) => this.log.error(`journal d'audit : ${(e as Error).message}`));
      }),
    );
  }
}

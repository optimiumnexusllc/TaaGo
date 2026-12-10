import { BadRequestException, createParamDecorator, ExecutionContext } from '@nestjs/common';

/**
 * Les apps mobiles white label envoient l'en-tête `X-Tenant: <slug>` (fixé à la
 * compilation de chaque marque). Ce décorateur le récupère.
 */
export const TenantSlug = createParamDecorator((_: unknown, ctx: ExecutionContext): string => {
  const req = ctx.switchToHttp().getRequest();
  const slug = (req.headers['x-tenant'] as string | undefined)?.trim();
  if (!slug) throw new BadRequestException('En-tête X-Tenant manquant');
  return slug;
});

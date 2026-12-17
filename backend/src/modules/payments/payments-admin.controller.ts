import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { AuthUser, CurrentUser, Roles, scopeTenant, Permissions } from '../../common/auth';
import { AuditLog, Payment, PaymentMethod, PaymentProviderConfig, PaymentStatus, Tenant, User, UserRole } from '../../database/entities';
import { TenantsService } from '../tenants/tenants.service';
import { COUNTRY_METHODS, METHOD_LABELS, providerDef, PROVIDERS } from './catalog';
import { PaymentConnectionsService } from './payment-connections.service';
import { PaymentsService } from './payments.service';

const COUNTRY_NAMES: Record<string, string> = { ML: 'Mali', NE: 'Niger', CI: "Côte d'Ivoire", SN: 'Sénégal', BF: 'Burkina Faso' };

/**
 * « Moyens de paiement » du back-office : moyens proposés aux clients, connexions aux
 * opérateurs et agrégateurs (identifiants chiffrés), santé des encaissements et
 * validation des paiements par code marchand. Un SUPPORT consulte, un ADMIN modifie.
 */
@ApiTags('admin-payments')
@ApiBearerAuth()
@Roles(UserRole.ADMIN, UserRole.SUPPORT)
@Controller('admin/payment-settings')
export class PaymentsAdminController {
  constructor(
    @InjectRepository(Tenant) private readonly tenantsRepo: Repository<Tenant>,
    @InjectRepository(Payment) private readonly payments: Repository<Payment>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(AuditLog) private readonly audit: Repository<AuditLog>,
    private readonly connections: PaymentConnectionsService,
    private readonly svc: PaymentsService,
    private readonly tenants: TenantsService,
    private readonly cfg: ConfigService,
  ) {}

  private async tenantOf(u: AuthUser, tid?: string) {
    const id = scopeTenant(u, tid);
    if (!id) throw new BadRequestException('Choisissez une marque');
    return this.tenants.byId(id);
  }

  private write(u: AuthUser) {
    if (u.role === UserRole.SUPPORT) throw new ForbiddenException('Accès en lecture seule');
  }

  private log(u: AuthUser, tenantId: string, action: string, entityId: string, data: Record<string, unknown>) {
    return this.audit.save(this.audit.create({ tenantId, actorId: u.sub, action, entity: 'payment_settings', entityId, data }));
  }

  private webhookUrl(tenantId: string, provider: string) {
    const def = providerDef(provider);
    if (!def?.capabilities.webhook) return null;
    return `${this.cfg.get('publicUrl')}/api/v1/payments/webhook/${provider}/t/${tenantId}`;
  }

  /** Fournisseurs configurés par le fichier d'environnement du serveur, utilisables par cette marque seulement si autorisée */
  private envConfigured(tenant?: Tenant) {
    if (tenant && !this.svc.envAllowed(tenant)) return [];
    const p = this.cfg.get('payments');
    const out: string[] = [];
    if (p.cinetpay?.apiKey && p.cinetpay?.siteId) out.push('cinetpay');
    if (p.wave?.apiKey) out.push('wave');
    if (p.orangeMoney?.clientId && p.orangeMoney?.merchantKey) out.push('orange_money');
    if (p.airtelMoney?.clientId) out.push('airtel_money');
    return out;
  }

  @Permissions('payments.read') @Get()
  async overview(@CurrentUser() u: AuthUser, @Query('tenantId') tid?: string) {
    const t = await this.tenantOf(u, tid);
    const cc = t.countryCode;
    const conns = await this.connections.list(t.id);
    return {
      tenant: { id: t.id, name: t.name, countryCode: cc, country: COUNTRY_NAMES[cc] ?? cc, currency: t.currency },
      encrypted: this.connections.encrypted(),
      mockMode: !!this.cfg.get('payments.mockEnabled'),
      countryMethods: COUNTRY_METHODS[cc] ?? [],
      methodLabels: METHOD_LABELS,
      methods: t.paymentProviders,
      envConfigured: this.envConfigured(t),
      providers: PROVIDERS.map((p) => ({
        id: p.id,
        name: p.name,
        kind: p.kind,
        methodsHere: p.coverage[cc] ?? [],
        coverage: p.coverage,
        fields: p.fields,
        capabilities: p.capabilities,
        docsUrl: p.docsUrl,
        notes: p.notes,
        webhookUrl: this.webhookUrl(t.id, p.id),
      })),
      connections: conns.map((c) => this.connections.masked(c)),
    };
  }

  @Permissions('payments.configure') @Put('connections/:provider')
  async saveConnection(
    @CurrentUser() u: AuthUser,
    @Param('provider') provider: string,
    @Body() body: { mode?: string; enabled?: boolean; values?: Record<string, string | null> },
    @Query('tenantId') tid?: string,
  ) {
    this.write(u);
    const t = await this.tenantOf(u, tid);
    const before = await this.connections.find(t.id, provider);
    const saved = await this.connections.save(t, provider, body ?? {}, u.sub);
    // journal : quels champs ont changé, jamais leurs valeurs
    await this.log(u, t.id, before ? 'payment_connection.update' : 'payment_connection.create', saved.id, {
      provider,
      mode: saved.mode,
      enabled: saved.enabled,
      fields: Object.keys(body?.values ?? {}),
    });
    return this.connections.masked(saved);
  }

  @Permissions('payments.configure') @Post('connections/:provider/test')
  async testConnection(@CurrentUser() u: AuthUser, @Param('provider') provider: string, @Query('tenantId') tid?: string) {
    this.write(u);
    const t = await this.tenantOf(u, tid);
    const c = await this.connections.find(t.id, provider);
    if (!c) throw new BadRequestException("Enregistrez d'abord la connexion");
    const p = this.connections.build(provider, this.connections.values(c), c.mode, t);
    const r = p?.testConnection ? await p.testConnection() : { ok: true, message: 'Pas de test disponible pour ce fournisseur' };
    await this.connections.recordTest(c, r);
    await this.log(u, t.id, 'payment_connection.test', c.id, { provider, ok: r.ok });
    return { ...r, testedAt: new Date() };
  }

  @Permissions('payments.configure') @Delete('connections/:provider')
  async removeConnection(@CurrentUser() u: AuthUser, @Param('provider') provider: string, @Query('tenantId') tid?: string) {
    this.write(u);
    const t = await this.tenantOf(u, tid);
    const used = t.paymentProviders.filter((m) => m.enabled && m.provider === provider);
    if (used.length) {
      throw new BadRequestException(`Utilisée par ${used.map((m) => m.label ?? METHOD_LABELS[m.method]).join(', ')} : changez d'abord de fournisseur`);
    }
    const c = await this.connections.find(t.id, provider);
    await this.connections.remove(t.id, provider);
    if (c) await this.log(u, t.id, 'payment_connection.delete', c.id, { provider });
    return { removed: !!c };
  }

  /** Moyens proposés aux clients : fournisseur, secours, montants, ordre d'affichage */
  @Permissions('payments.configure') @Put('methods')
  async saveMethods(@CurrentUser() u: AuthUser, @Body() body: { methods?: PaymentProviderConfig[] }, @Query('tenantId') tid?: string) {
    this.write(u);
    const t = await this.tenantOf(u, tid);
    const list = Array.isArray(body?.methods) ? body.methods : [];
    if (!list.length) throw new BadRequestException('Aucun moyen de paiement');
    const known = new Set<string>(Object.values(PaymentMethod));
    const mock = !!this.cfg.get('payments.mockEnabled');
    const seen = new Set<string>();
    const warnings: string[] = [];
    const out: PaymentProviderConfig[] = [];
    for (const [i, m] of list.entries()) {
      const method = String(m?.method ?? '');
      if (!known.has(method) || method === PaymentMethod.WALLET) throw new BadRequestException(`Moyen inconnu : ${method}`);
      if (seen.has(method)) throw new BadRequestException(`${METHOD_LABELS[method]} apparaît deux fois`);
      seen.add(method);
      const label = String(m.label ?? METHOD_LABELS[method] ?? method).trim().slice(0, 40) || METHOD_LABELS[method];
      const int = (v: unknown, what: string) => {
        if (v === null || v === undefined || v === '') return null;
        const n = Number(v);
        if (!Number.isInteger(n) || n < 0 || n > 100_000_000) throw new BadRequestException(`${label} : ${what} invalide`);
        return n || null;
      };
      const minAmount = int(m.minAmount, 'montant minimum');
      const maxAmount = int(m.maxAmount, 'montant maximum');
      if (minAmount && maxAmount && minAmount > maxAmount) throw new BadRequestException(`${label} : le minimum dépasse le maximum`);
      if (method === PaymentMethod.CASH) {
        out.push({ method: PaymentMethod.CASH, provider: 'cash', enabled: !!m.enabled, label, sortOrder: i, minAmount: null, maxAmount: null, fallbackProvider: null });
        continue;
      }
      const check = (name: string | null | undefined, role: string) => {
        if (!name) return null;
        if (name === 'mock' && mock) return name;
        const def = providerDef(name);
        if (!def) throw new BadRequestException(`${label} : fournisseur ${role} inconnu (${name})`);
        if (!def.coverage[t.countryCode]?.includes(method)) {
          warnings.push(`${def.name} n'annonce pas ${METHOD_LABELS[method]} au ${COUNTRY_NAMES[t.countryCode] ?? t.countryCode} : vérifiez votre contrat.`);
        }
        return name;
      };
      const provider = check(m.provider, 'principal');
      if (!provider) throw new BadRequestException(`${label} : choisissez un fournisseur`);
      const fallbackProvider = check(m.fallbackProvider, 'de secours');
      if (fallbackProvider === provider) throw new BadRequestException(`${label} : le secours doit être un autre fournisseur`);
      out.push({ method: method as PaymentMethod, provider, enabled: !!m.enabled, label, fallbackProvider, minAmount, maxAmount, sortOrder: i });
    }
    if (!out.some((m) => m.enabled)) throw new BadRequestException('Gardez au moins un moyen de paiement actif');
    // moyen actif dont le fournisseur n'a ni connexion ni configuration serveur : prévenir
    const conns = new Set((await this.connections.list(t.id)).filter((c) => c.enabled).map((c) => c.provider));
    const env = new Set(this.envConfigured(t));
    for (const m of out) {
      if (!m.enabled || m.method === PaymentMethod.CASH || m.provider === 'mock') continue;
      if (!conns.has(m.provider) && !env.has(m.provider)) warnings.push(`${m.label} : ${providerDef(m.provider)?.name} n'est pas encore connecté (onglet Connexions).`);
    }
    await this.tenantsRepo.update({ id: t.id }, { paymentProviders: out });
    this.tenants.invalidate();
    await this.log(u, t.id, 'payment_methods.update', t.id, { methods: out.map((m) => ({ method: m.method, provider: m.provider, enabled: m.enabled, fallback: m.fallbackProvider })) });
    return { methods: out, warnings: [...new Set(warnings)] };
  }

  /** Santé des encaissements par fournisseur et moyen (7 jours par défaut) */
  @Permissions('payments.read') @Get('health')
  async health(@CurrentUser() u: AuthUser, @Query('tenantId') tid?: string, @Query('days') daysQ?: string) {
    const t = await this.tenantOf(u, tid);
    const days = Math.min(Math.max(Number(daysQ) || 7, 1), 90);
    const rows = await this.payments.query(
      `SELECT provider, method::text AS method,
        count(*)::int AS total,
        count(*) FILTER (WHERE status = 'succeeded')::int AS succeeded,
        count(*) FILTER (WHERE status = 'failed')::int AS failed,
        count(*) FILTER (WHERE status IN ('pending','processing') AND "createdAt" < now() - interval '30 minutes')::int AS abandoned,
        count(*) FILTER (WHERE status IN ('pending','processing') AND "createdAt" >= now() - interval '30 minutes')::int AS ongoing,
        COALESCE(sum(amount) FILTER (WHERE status = 'succeeded'), 0)::bigint AS volume,
        max("updatedAt") FILTER (WHERE status = 'succeeded') AS "lastSuccessAt",
        max("updatedAt") FILTER (WHERE status = 'failed') AS "lastFailureAt",
        round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM ("updatedAt" - "createdAt"))) FILTER (WHERE status = 'succeeded'))::numeric)::int AS "medianSeconds"
       FROM payments
       WHERE "tenantId" = $1 AND "createdAt" >= now() - make_interval(days => $2)
         AND provider NOT IN ('cash') AND purpose <> 'driver_payout'
       GROUP BY provider, method ORDER BY total DESC`,
      [t.id, days],
    );
    const reasons = await this.payments.query(
      `SELECT provider, COALESCE("failureReason", 'Sans motif') AS reason, count(*)::int AS n
       FROM payments WHERE "tenantId" = $1 AND "createdAt" >= now() - make_interval(days => $2) AND status = 'failed' AND purpose <> 'driver_payout'
       GROUP BY 1, 2 ORDER BY n DESC LIMIT 30`,
      [t.id, days],
    );
    const fallbacks = await this.payments.query(
      `SELECT count(*)::int AS n FROM payments WHERE "tenantId" = $1 AND "createdAt" >= now() - make_interval(days => $2) AND raw ? 'fallbackFrom'`,
      [t.id, days],
    );
    return {
      days,
      rows: rows.map((r: any) => ({ ...r, volume: Number(r.volume), successRate: r.succeeded + r.failed + r.abandoned ? Math.round((100 * r.succeeded) / (r.succeeded + r.failed + r.abandoned)) : null })),
      reasons,
      fallbackCount: fallbacks[0]?.n ?? 0,
    };
  }

  /** Paiements par code marchand en attente de vérification */
  @Permissions('payments.read') @Get('to-verify')
  async toVerify(@CurrentUser() u: AuthUser, @Query('tenantId') tid?: string) {
    const t = await this.tenantOf(u, tid);
    // code marchand déclaré, ou succès annoncé sans montant vérifiable (iPayMoney)
    const items = await this.payments
      .createQueryBuilder('p')
      .where('p."tenantId" = :t AND p.status = :s', { t: t.id, s: PaymentStatus.PROCESSING })
      .andWhere(`(p.provider = 'merchant_code' OR p.raw ? 'needsReview')`)
      .orderBy('p."updatedAt"', 'ASC')
      .take(200)
      .getMany();
    const users = items.length ? await this.users.find({ where: { id: In([...new Set(items.map((p) => p.userId))]) } }) : [];
    const byId = new Map(users.map((x) => [x.id, x]));
    return items.map((p) => {
      const r = p.raw as any;
      const usr = byId.get(p.userId);
      return {
        id: p.id,
        reference: p.reference,
        purpose: p.purpose,
        method: p.method,
        amount: p.amount,
        currency: p.currency,
        createdAt: p.createdAt,
        declaredAt: r?.declaredAt,
        declaredTxId: r?.declaredTxId,
        declaredPhone: r?.declaredPhone,
        provider: p.provider,
        needsReview: r?.needsReview ?? null,
        providerRef: r?.providerRef ?? p.providerRef ?? null,
        payer: usr ? { name: [usr.firstName, usr.lastName].filter(Boolean).join(' ') || null, phone: usr.phone } : null,
      };
    });
  }

  @Permissions('payments.review') @Post('payments/:id/review')
  async review(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: { approve?: boolean; note?: string }, @Query('tenantId') tid?: string) {
    this.write(u);
    const scope = scopeTenant(u, tid);
    if (typeof body?.approve !== 'boolean') throw new BadRequestException('Indiquez approve: true ou false');
    if (!body.approve && !body.note?.trim()) throw new BadRequestException('Indiquez le motif du refus');
    const p = await this.svc.reviewManual(id, scope, body.approve, u.sub, body.note?.trim());
    await this.log(u, p.tenantId, body.approve ? 'payment.manual_approve' : 'payment.manual_reject', p.id, { reference: p.reference, amount: p.amount, note: body.note });
    return p;
  }
}

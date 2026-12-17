import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import Redis from 'ioredis';
import { InjectRedis } from '../geo/redis.provider';
import { DataSource, EntityTarget, ObjectLiteral } from 'typeorm';
import { AuthUser, CurrentUser, Roles, scopeTenant, Permissions } from '../../common/auth';
import { normalizePhone } from '../../common/util';
import {
  AuditLog, BusParcel, City, CatalogItem, Convoy, Corridor, Departure, Driver, FreightLoad, Landmark, LeaseContract, Line, RelayPoint, RewardItem, SaleOrder, SchoolRoute,
  SchoolSubscription, SeasonalOffer, Tenant, Tontine, User, UserRole,
} from '../../database/entities';
import { TenantsService } from '../tenants/tenants.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CommunityService } from './community';
import { SchoolService } from './school-convoy';
import { FreightService } from './freight';
import { MerchantService } from '../merchant/merchant.service';
import { PaymentsService } from '../payments/payments.service';
import { normalize } from './ussd-texts';

type Resource = {
  entity: EntityTarget<ObjectLiteral>;
  /** Champs modifiables depuis le back-office (liste blanche) */
  fields?: string[];
  readOnly?: boolean;
  order?: Record<string, 'ASC' | 'DESC'>;
  /** Transformation avant écriture (numéro → utilisateur, etc.) */
  prepare?: (body: any, tenant: Tenant) => Promise<any>;
};

/**
 * Back-office de la version 9 : une API d'administration commune, limitée par une liste blanche
 * de champs par ressource, cloisonnée par marque et journalisée.
 */
@Injectable()
export class AdminV9Service {
  readonly resources: Record<string, Resource>;
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly tenants: TenantsService, private readonly notifications: NotificationsService) {
    const userByPhone = async (phone: string | undefined, tenant: Tenant, role?: UserRole) => {
      if (!phone) return undefined;
      let p: string;
      try {
        p = normalizePhone(phone, tenant.phonePrefix);
      } catch {
        throw new BadRequestException('Numéro invalide');
      }
      const repo = this.ds.getRepository(User);
      let u = await repo.findOneBy({ tenantId: tenant.id, phone: p });
      if (!u) u = await repo.save(repo.create({ tenantId: tenant.id, phone: p, role: role ?? UserRole.PASSENGER, locale: tenant.defaultLocale }));
      return u.id;
    };
    const driverByPhone = async (phone: string | undefined, tenant: Tenant) => {
      if (!phone) return undefined;
      const uid = await userByPhone(phone, tenant);
      const d = await this.ds.getRepository(Driver).findOneBy({ userId: uid, tenantId: tenant.id });
      if (!d) throw new BadRequestException('Aucun chauffeur avec ce numéro');
      return d.id;
    };
    this.resources = {
      landmarks: {
        entity: Landmark, fields: ['cityId', 'name', 'aliases', 'kind', 'lat', 'lng', 'sortOrder', 'active'], order: { sortOrder: 'ASC', name: 'ASC' },
        prepare: async (b) => ({ ...b, ...(b.aliases && { aliases: (Array.isArray(b.aliases) ? b.aliases : String(b.aliases).split(',')).map((x: string) => normalize(x)).filter(Boolean) }) }),
      },
      'relay-points': {
        entity: RelayPoint, fields: ['cityId', 'ownerUserId', 'name', 'address', 'lat', 'lng', 'hours', 'feePerParcel', 'capacity', 'active'],
        prepare: async (b, t) => ({ ...b, ...(b.ownerPhone && { ownerUserId: await userByPhone(b.ownerPhone, t) }) }),
      },
      'catalog-items': {
        entity: CatalogItem, fields: ['cityId', 'category', 'name', 'description', 'unitPrice', 'requiresEmptyReturn', 'vendorUserId', 'vendorName', 'pickupLat', 'pickupLng', 'pickupAddress', 'stock', 'active', 'sortOrder'],
        order: { category: 'ASC', sortOrder: 'ASC' },
        prepare: async (b, t) => ({ ...b, ...(b.vendorPhone && { vendorUserId: await userByPhone(b.vendorPhone, t) }) }),
      },
      'school-routes': {
        entity: SchoolRoute, fields: ['cityId', 'name', 'schoolName', 'schoolLat', 'schoolLng', 'driverId', 'morningTime', 'afternoonTime', 'days', 'monthlyPrice', 'seats', 'active'],
        prepare: async (b, t) => ({ ...b, ...(b.driverPhone && { driverId: await driverByPhone(b.driverPhone, t) }) }),
      },
      'school-subscriptions': { entity: SchoolSubscription, fields: ['status', 'paidUntil'], order: { createdAt: 'DESC' } },
      'seasonal-offers': { entity: SeasonalOffer, fields: ['code', 'title', 'description', 'serviceType', 'vehicleClassCodes', 'unitLabel', 'unitFee', 'maxUnits', 'startsAt', 'endsAt', 'active'], order: { startsAt: 'DESC' } },
      lines: { entity: Line, fields: ['cityId', 'kind', 'code', 'name', 'operatorName', 'origin', 'destination', 'stops', 'seatPrice', 'parcelBaseFee', 'parcelPerKg', 'durationMinutes', 'active'], order: { kind: 'ASC', name: 'ASC' } },
      departures: {
        // le statut d'un départ suit sa machine d'états (POST departures/:id/status), jamais une saisie libre
        entity: Departure, fields: ['lineId', 'departsAt', 'driverId', 'vehiclePlate', 'seats'], order: { departsAt: 'DESC' },
        prepare: async (b, t) => ({ ...b, ...(b.driverPhone && { driverId: await driverByPhone(b.driverPhone, t) }) }),
      },
      corridors: { entity: Corridor, fields: ['code', 'name', 'origin', 'destination', 'borderPoints', 'distanceKm', 'typicalDays', 'requiredDocs', 'blackSpots', 'active'], order: { name: 'ASC' } },
      'reward-items': { entity: RewardItem, fields: ['label', 'kind', 'operator', 'pointsCost', 'value', 'providerProductId', 'active'], order: { pointsCost: 'ASC' } },
      'lease-contracts': {
        entity: LeaseContract, fields: ['driverId', 'vehicleLabel', 'plate', 'totalPrice', 'deposit', 'dailyInstallment', 'restDays', 'graceDays', 'status'], order: { createdAt: 'DESC' },
        prepare: async (b, t) => ({ ...b, ...(b.driverPhone && { driverId: await driverByPhone(b.driverPhone, t) }) }),
      },
      tontines: { entity: Tontine, readOnly: true, order: { createdAt: 'DESC' } },
      'freight-loads': { entity: FreightLoad, readOnly: true, order: { createdAt: 'DESC' } },
      'sale-orders': { entity: SaleOrder, readOnly: true, order: { createdAt: 'DESC' } },
      'bus-parcels': { entity: BusParcel, readOnly: true, order: { createdAt: 'DESC' } },
      convoys: { entity: Convoy, readOnly: true, order: { createdAt: 'DESC' } },
    };
  }

  private res(name: string) {
    const r = this.resources[name];
    if (!r) throw new NotFoundException('Ressource inconnue');
    return r;
  }

  private pick(r: Resource, body: any) {
    const out: any = {};
    for (const f of r.fields ?? []) if (body[f] !== undefined) out[f] = body[f];
    return out;
  }

  /** Références d'une autre marque refusées (ville, ligne, chauffeur, propriétaire, vendeur) */
  private async assertRefs(data: Record<string, unknown>, tenantId: string) {
    const refs: [string, EntityTarget<{ id: string; tenantId: string }>][] = [
      ['cityId', City], ['lineId', Line], ['driverId', Driver], ['ownerUserId', User], ['vendorUserId', User],
    ];
    for (const [field, entity] of refs) {
      const id = data[field];
      if (id == null || id === '') continue;
      const ok = await this.ds.getRepository(entity).exists({ where: { id: String(id), tenantId } as any }).catch(() => false);
      if (!ok) throw new BadRequestException(`${field} : introuvable dans cette marque`);
    }
  }

  /** La personne désignée par l'équipe apprend son rôle (point relais, vendeur, chauffeur de ligne ou d'école, location-vente) */
  private async invite(name: string, saved: Record<string, unknown>, tenant: Tenant) {
    const app = tenant.branding.appName;
    const who = async (userId?: unknown) => (typeof userId === 'string' ? this.ds.getRepository(User).findOneBy({ id: userId }) : null);
    const driverUser = async (driverId?: unknown) => {
      if (typeof driverId !== 'string') return null;
      const d = await this.ds.getRepository(Driver).findOneBy({ id: driverId });
      return d ? who(d.userId) : null;
    };
    const texts: Record<string, () => Promise<[User | null, string] | null>> = {
      'relay-points': async () => [await who(saved.ownerUserId), `${app} : votre commerce « ${saved.name} » devient point relais. Retrouvez les colis à remettre dans l’app (Mon point relais).`],
      'catalog-items': async () => [await who(saved.vendorUserId), `${app} : « ${saved.name} » est en vente dans l’app. Vous êtes crédité à chaque livraison.`],
      'school-routes': async () => [await driverUser(saved.driverId), `${app} : vous assurez le transport scolaire « ${saved.name} ». Détails dans l’app chauffeur (Plus > École).`],
      'lease-contracts': async () => [await driverUser(saved.driverId), `${app} : contrat de location-vente « ${saved.vehicleLabel} » : ${saved.dailyInstallment} par jour, prélevés sur votre portefeuille.`],
      departures: async () => [await driverUser(saved.driverId), `${app} : un départ vous est confié le ${new Date(String(saved.departsAt)).toLocaleString('fr-FR')}. Liste des passagers dans l’app chauffeur.`],
    };
    const t = await texts[name]?.();
    if (!t || !t[0]?.phone) return;
    await this.notifications.sendSms(t[0].phone, t[1]).catch(() => undefined);
  }

  private async log(u: AuthUser, action: string, entity: string, entityId: string, data: any, tenantId: string) {
    await this.ds.getRepository(AuditLog).save({ tenantId, actorId: u.sub, action, entity, entityId, data });
  }

  async list(u: AuthUser, name: string, tenantId?: string, q: Record<string, string> = {}) {
    const r = this.res(name);
    const tid = scopeTenant(u, tenantId);
    const filters: any = {};
    for (const k of ['status', 'kind', 'category', 'lineId', 'cityId']) if (q[k] && (r.fields?.includes(k) || r.readOnly)) filters[k] = q[k];
    return this.ds.getRepository(r.entity).find({ where: { ...(tid && { tenantId: tid }), ...filters }, order: r.order as any, take: 300 });
  }

  async create(u: AuthUser, name: string, body: any, tenantId?: string) {
    if (u.role === UserRole.SUPPORT) throw new ForbiddenException('Accès en lecture seule');
    const r = this.res(name);
    if (r.readOnly) throw new BadRequestException('Lecture seule');
    const tid = scopeTenant(u, tenantId ?? body?.tenantId) ?? u.tenantId;
    if (!tid) throw new BadRequestException('Marque requise');
    const tenant = await this.tenants.byId(tid);
    const data = this.pick(r, r.prepare ? await r.prepare(body ?? {}, tenant) : body ?? {});
    await this.assertRefs(data, tid);
    const saved: any = await this.ds.getRepository(r.entity).save({ ...data, tenantId: tid });
    await this.log(u, `${name}.create`, name, saved.id, data, tid);
    await this.invite(name, saved, tenant);
    return saved;
  }

  async update(u: AuthUser, name: string, id: string, body: any) {
    if (u.role === UserRole.SUPPORT) throw new ForbiddenException('Accès en lecture seule');
    const r = this.res(name);
    if (r.readOnly) throw new BadRequestException('Lecture seule');
    const row: any = await this.ds.getRepository(r.entity).findOneBy({ id } as any);
    if (!row) throw new NotFoundException();
    if (u.role !== UserRole.SUPERADMIN && row.tenantId !== u.tenantId) throw new ForbiddenException();
    const tenant = await this.tenants.byId(row.tenantId);
    const data = this.pick(r, r.prepare ? await r.prepare(body ?? {}, tenant) : body ?? {});
    if (!Object.keys(data).length) throw new BadRequestException('Rien à modifier');
    await this.assertRefs(data, row.tenantId);
    // un abonnement scolaire s'active par son paiement, pas à la main
    if (name === 'school-subscriptions' && data.status === 'active') throw new BadRequestException('Un abonnement s’active par son paiement');
    await this.ds.getRepository(r.entity).update({ id } as any, data);
    await this.log(u, `${name}.update`, name, id, data, row.tenantId);
    return this.ds.getRepository(r.entity).findOneBy({ id } as any);
  }
}

/**
 * Tâches périodiques de la version 9 (un seul serveur à la fois grâce au verrou Redis) :
 * tours de tontine, échéances de location-vente, suspension des abonnements scolaires échus.
 */
@Injectable()
export class V9Scheduler implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('V9Scheduler');
  private timer?: NodeJS.Timeout;
  constructor(
    @InjectRedis() private readonly redis: Redis,
    private readonly community: CommunityService,
    private readonly school: SchoolService,
    private readonly merchant: MerchantService,
    private readonly payments: PaymentsService,
    private readonly freight: FreightService,
  ) {}

  onModuleInit() {
    if (process.env.SCHEDULER_DISABLED === 'true') return;
    this.timer = setInterval(() => this.tick().catch((e) => this.log.error(e.message)), 60_000);
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async tick() {
    const lock = await this.redis.set('lock:v9-scheduler', '1', 'EX', 55, 'NX');
    if (!lock) return { skipped: true };
    try {
      const tontines = await this.community.runDueTontines();
      await this.community.reviveLeases();
      const leases = await this.community.chargeLeases();
      const school = await this.school.expire();
      // envois automatiques restés « en cours » : confirmation auprès des opérateurs
      const payouts = await this.merchant.reconcilePayouts().catch(() => 0);
      const driverPayouts = await this.payments.reconcileDriverPayouts().catch(() => 0);
      const rewards = await this.community.reconcileRewards().catch(() => 0);
      const silences = await this.freight.watchSilence().catch(() => 0);
      return { tontines, leases, school, payouts, driverPayouts, rewards, silences };
    } finally {
      await this.redis.del('lock:v9-scheduler');
    }
  }
}

@ApiTags('admin-v9')
@ApiBearerAuth()
@Roles(UserRole.ADMIN, UserRole.SUPPORT)
@Controller('admin/v9')
export class AdminV9Controller {
  constructor(private readonly svc: AdminV9Service, private readonly scheduler: V9Scheduler) {}
  /** Exécute immédiatement les tâches périodiques (exploitation, tests) */
  @Roles(UserRole.ADMIN) @Post('scheduler/run') run(@CurrentUser() u: AuthUser) {
    if (u.role !== UserRole.SUPERADMIN) throw new ForbiddenException('Réservé au super-admin');
    return this.scheduler.tick();
  }
  @Permissions('services.read') @Get('resources') resources() {
    return Object.entries(this.svc.resources).map(([name, r]) => ({ name, fields: r.fields ?? [], readOnly: !!r.readOnly }));
  }
  @Permissions('services.read') @Get(':resource') list(@CurrentUser() u: AuthUser, @Param('resource') name: string, @Query() q: Record<string, string>) {
    return this.svc.list(u, name, q.tenantId, q);
  }
  @Permissions('services.manage') @Post(':resource') create(@CurrentUser() u: AuthUser, @Param('resource') name: string, @Body() body: any, @Query('tenantId') tid?: string) {
    return this.svc.create(u, name, body, tid);
  }
  @Permissions('services.manage') @Patch(':resource/:id') update(@CurrentUser() u: AuthUser, @Param('resource') name: string, @Param('id', ParseUUIDPipe) id: string, @Body() body: any) {
    return this.svc.update(u, name, id, body);
  }
}

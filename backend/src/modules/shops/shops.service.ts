import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomBytes, randomInt } from 'crypto';
import Redis from 'ioredis';
import { Brackets, DataSource, EntityManager, In, LessThan, LessThanOrEqual } from 'typeorm';
import { AuthUser, assertTenantAccess, scopeTenant } from '../../common/auth';
import { haversineMeters } from '../../common/geo';
import { normalizePhone } from '../../common/util';
import { City, PaymentMethod, Ride, RideStatus, Tenant, User, UserRole } from '../../database/entities';
import { OpeningHours, OptionGroup, OrderLine, Shop, ShopKind, ShopOrder, ShopOrderStatus, ShopProduct } from '../../database/entities/shops';
import { InjectRedis } from '../geo/redis.provider';
import { NotificationsService } from '../notifications/notifications.service';
import { PaymentsService } from '../payments/payments.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { CreateRideDto } from '../rides/rides.dto';
import { RidesService } from '../rides/rides.service';
import { TenantsService } from '../tenants/tenants.service';
import { cleanHours, isOpenAt, localClock, nextOpening } from './hours';
import { LIMITS, MINUTE_MS, ORDER_RATE, OPTION_ID_BYTES, ORDER_NUMBER_DIGITS, TIMING, VITRINE } from './shops.constants';
import {
  AdminShopDto,
  CartDto,
  CartLineDto,
  OptionGroupDto,
  OwnerShopDto,
  PlaceOrderDto,
  ProductDto,
  UpdateAdminShopDto,
  UpdateProductDto,
  VitrineQueryDto,
} from './shops.dto';

/** Verrou du planificateur et sa libération sûre (« supprimer seulement si la valeur est la mienne ») */
const TICK_LOCK = 'lock:shops';
const RELEASE_LOCK = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";
/** SMS « nouvelle commande » : un au plus par commerce et par minute (la notification part à chaque fois) */
const OWNER_SMS_SECONDS = 60;
/** Base décimale du numéro court de commande */
const DECIMAL_BASE = 10;
/** Commandes que le planificateur traite à chaque passage */
const TICK_BATCH = 50;
/** Commandes listées pour le commerce, le client et l'équipe */
const LIST_LIMIT = 100;
const CUSTOMER_LIST_LIMIT = 30;
const ADMIN_LIST_LIMIT = 200;
/** Commerces lus avant le tri par distance */
const VITRINE_SCAN = 500;
/** Préparation proposée par défaut à un commerce créé : un restaurant cuisine, une boutique emballe */
const RESTAURANT_PREP_MINUTES = 20;
const BOUTIQUE_PREP_MINUTES = 5;
const DEFAULT_PREP: Record<ShopKind, number> = { restaurant: RESTAURANT_PREP_MINUTES, boutique: BOUTIQUE_PREP_MINUTES };
/** Minutes dans une heure et largeur des heures affichées (« 08:05 ») */
const HOUR_MINUTES = 60;
const PAD = 2;

/** Commandes encore en cours pour le client */
const OPEN_STATUSES: readonly ShopOrderStatus[] = ['placed', 'accepted'];
/** Course en route vers le comptoir : le commerce voit le code de retrait à donner au livreur */
const PICKUP_STATUSES: readonly string[] = [RideStatus.ACCEPTED, RideStatus.ARRIVED];
/** Courses terminées sans livraison */
const RIDE_FAILED: readonly string[] = [RideStatus.CANCELLED_BY_ADMIN, RideStatus.CANCELLED_BY_DRIVER, RideStatus.CANCELLED_BY_PASSENGER, RideStatus.NO_DRIVER];
/** Courses perdues sans que le client l'ait voulu : la commande, déjà préparée, revient au commerce pour être relancée */
const RIDE_LOST: readonly string[] = [RideStatus.NO_DRIVER, RideStatus.CANCELLED_BY_DRIVER];

/** Étape affichée au client, déduite de la commande et de sa course */
type Stage = 'waiting' | 'preparing' | 'delayed' | 'delivering' | 'delivered' | 'cancelled';
const STAGE_OF_STATUS: Record<ShopOrderStatus, Stage> = {
  placed: 'waiting',
  accepted: 'preparing',
  dispatched: 'delivering',
  rejected: 'cancelled',
  cancelled: 'cancelled',
  expired: 'cancelled',
  dispatching: 'preparing',
  dispatch_failed: 'delayed',
};

// Caractères spéciaux d'un motif LIKE : "50%" devient "50\%", "plat_du_jour" devient "plat\_du\_jour".
// Essai : https://regex101.com/?regex=%5B%25_%5C%5C%5D&testString=50%25%20plat_du_jour
const LIKE_SPECIAL = /[%_\\]/g;

/** Résultat d'un essai de lancement de la course */
export type DispatchOutcome = 'dispatched' | 'retry' | 'failed' | 'skipped';

/** Exécute les promesses l'une après l'autre (le planificateur ne doit pas lancer 50 courses à la fois) */
export const sequential = async <T>(items: readonly T[], fn: (item: T) => Promise<unknown>): Promise<void> =>
  items.reduce<Promise<void>>(async (prev, item) => {
    await prev;
    await fn(item);
  }, Promise.resolve());

const plusMinutes = (from: Date, minutes: number): Date => new Date(from.getTime() + minutes * MINUTE_MS);
const optionId = (): string => randomBytes(OPTION_ID_BYTES).toString('hex');
const trimOrNull = (s?: string | null): string | null => s?.trim() || null;

/**
 * Restauration et vitrine des commerces :
 * - le client parcourt les restaurants et boutiques ouverts près de lui, compose un panier (options
 *   comprises) et commande ; la marchandise est réglée au livreur à la remise, la course par le client ;
 * - le commerce accepte avec un temps de préparation, ou refuse ; sans réponse, la commande expire ;
 * - la course de livraison part avant la fin de la préparation pour que le livreur arrive quand c'est
 *   prêt, et le commerce est crédité par le mécanisme du paiement à la livraison (frais compris).
 */
@Injectable()
export class ShopsService {
  private readonly log = new Logger(ShopsService.name);

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly tenants: TenantsService,
    private readonly rides: RidesService,
    private readonly payments: PaymentsService,
    private readonly notifications: NotificationsService,
    private readonly rt: RealtimeGateway,
    @InjectRedis() private readonly redis: Redis,
  ) {}

  // ================================================================== règles communes
  /** Types de commerces ouverts dans la marque (drapeaux « restaurants » et « boutiques ») */
  static kindsEnabled(tenant: Tenant): ShopKind[] {
    const f = TenantsService.features(tenant);
    return [...(f.restaurants ? (['restaurant'] as const) : []), ...(f.shops ? (['boutique'] as const) : [])];
  }

  private async tenantFor(tenantId: string, kind?: ShopKind): Promise<Tenant> {
    const tenant = await this.tenants.byId(tenantId);
    const kinds = ShopsService.kindsEnabled(tenant);
    if (kinds.length === 0 || (kind && !kinds.includes(kind))) throw new BadRequestException({ message: 'Service non disponible', code: 'SHOPS_DISABLED' });
    return tenant;
  }

  /** Ouvert maintenant ? Sinon, quand ? (pause du commerce, puis horaires) */
  static openState(shop: Shop, tenant: Tenant, now: Date = new Date()): { readonly openNow: boolean; readonly opensAt: string | null } {
    const clock = localClock(now, tenant.timezone);
    if (shop.pausedUntil && shop.pausedUntil > now) {
      const back = localClock(shop.pausedUntil, tenant.timezone);
      const hh = String(Math.floor(back.minutes / HOUR_MINUTES)).padStart(PAD, '0');
      const mm = String(back.minutes % HOUR_MINUTES).padStart(PAD, '0');
      return { openNow: false, opensAt: `à ${hh}:${mm}` };
    }
    const openNow = isOpenAt(shop.openingHours, clock.day, clock.minutes);
    return { openNow, opensAt: openNow ? null : nextOpening(shop.openingHours, clock.day, clock.minutes) };
  }

  private presentShop(shop: Shop, tenant: Tenant, from?: { readonly lat: number; readonly lng: number }) {
    const meters = from ? haversineMeters(from.lat, from.lng, shop.lat, shop.lng) : null;
    return {
      id: shop.id,
      kind: shop.kind,
      name: shop.name,
      description: shop.description ?? null,
      category: shop.category,
      imageUrl: shop.imageUrl ?? null,
      address: shop.address ?? null,
      prepMinutes: shop.prepMinutes,
      minOrder: shop.minOrder,
      openingHours: shop.openingHours,
      ...ShopsService.openState(shop, tenant),
      distanceKm: meters == null ? null : Math.round((meters / VITRINE.metersPerKm) * VITRINE.kmDecimals) / VITRINE.kmDecimals,
    };
  }

  // ================================================================== vitrine (client)
  async vitrine(user: AuthUser, q: VitrineQueryDto) {
    const tenant = await this.tenants.byId(user.tenantId!);
    const kinds = ShopsService.kindsEnabled(tenant).filter((k) => !q.kind || k === q.kind);
    if (kinds.length === 0) return [];
    const qb = this.ds.getRepository(Shop).createQueryBuilder('s')
      .where('s.tenantId = :t AND s.status = :st AND s.kind IN (:...kinds)', { t: tenant.id, st: 'active', kinds })
      // un commerce sans aucun article disponible n'apparaît pas
      .andWhere('EXISTS (SELECT 1 FROM shop_products p WHERE p."shopId" = s.id AND p.available = true AND (p.stock IS NULL OR p.stock > 0))')
      .orderBy('s.sortOrder', 'ASC').addOrderBy('s.ordersCount', 'DESC').take(VITRINE_SCAN);
    if (q.category) qb.andWhere('s.category = :c', { c: q.category });
    if (q.q?.trim()) {
      const like = `%${q.q.trim().replace(LIKE_SPECIAL, (c) => `\\${c}`)}%`;
      qb.andWhere(new Brackets((w) => w.where('s.name ILIKE :like', { like }).orWhere('s.category ILIKE :like', { like })
        .orWhere('EXISTS (SELECT 1 FROM shop_products p2 WHERE p2."shopId" = s.id AND p2.available = true AND p2.name ILIKE :like)', { like })));
    }
    const from = q.lat != null && q.lng != null ? { lat: q.lat, lng: q.lng } : undefined;
    const shops = (await qb.getMany())
      .map((s) => this.presentShop(s, tenant, from))
      .filter((s) => s.distanceKm == null || s.distanceKm * VITRINE.metersPerKm <= VITRINE.radiusMeters);
    // ouverts d'abord, puis les plus proches ; l'ordre choisi par l'équipe départage sinon
    return [...shops]
      .sort((a, b) => Number(b.openNow) - Number(a.openNow) || (a.distanceKm ?? 0) - (b.distanceKm ?? 0))
      .slice(0, VITRINE.maxResults);
  }

  async shopDetail(user: AuthUser, shopId: string) {
    const shop = await this.ds.getRepository(Shop).findOneBy({ id: shopId, tenantId: user.tenantId!, status: 'active' });
    if (!shop) throw new NotFoundException('Commerce introuvable');
    const tenant = await this.tenantFor(shop.tenantId, shop.kind);
    const products = await this.ds.getRepository(ShopProduct).find({ where: { shopId: shop.id, available: true }, order: { sortOrder: 'ASC', createdAt: 'ASC' } });
    const visible = products.filter((p) => p.stock == null || p.stock > 0);
    const sections = [...new Set(visible.map((p) => p.section))].map((name) => ({
      name,
      products: visible.filter((p) => p.section === name).map((p) => ({
        id: p.id, name: p.name, description: p.description ?? null, price: p.price, imageUrl: p.imageUrl ?? null, options: p.options, stock: p.stock ?? null,
      })),
    }));
    return { ...this.presentShop(shop, tenant), currency: tenant.currency, sections };
  }

  // ================================================================== panier
  /** Prix calculés par le serveur à partir du menu en vigueur ; les options sont contrôlées une à une */
  private async priceCart(shop: Shop, items: readonly CartLineDto[], m?: EntityManager): Promise<{ readonly lines: OrderLine[]; readonly goods: number }> {
    if (items.length === 0) throw new BadRequestException({ message: 'Votre panier est vide', code: 'CART_EMPTY' });
    const repo = (m ?? this.ds.manager).getRepository(ShopProduct);
    const products = await repo.findBy({ id: In([...new Set(items.map((i) => i.productId))]), shopId: shop.id });
    const lines = items.map((item) => {
      const p = products.find((x) => x.id === item.productId);
      if (!p || !p.available) throw new BadRequestException({ message: 'Un article n’est plus disponible : actualisez le menu', code: 'MENU_CHANGED' });
      const picked = ShopsService.pickOptions(p, item);
      const unitPrice = p.price + picked.reduce((sum, c) => sum + c.price, 0);
      return { productId: p.id, name: p.name, quantity: item.quantity, unitPrice, options: picked.map((c) => c.label), lineTotal: unitPrice * item.quantity };
    });
    return { lines, goods: lines.reduce((sum, l) => sum + l.lineTotal, 0) };
  }

  /** Options choisies pour un article : groupes et choix existants, un seul choix sauf groupe multiple, groupes obligatoires remplis */
  static pickOptions(p: ShopProduct, item: CartLineDto): { readonly label: string; readonly price: number }[] {
    const selected = item.options ?? [];
    // un même groupe ne se choisit qu'une fois (sinon un groupe à choix unique en recevrait deux)
    if (new Set(selected.map((sel) => sel.groupId)).size !== selected.length) {
      throw new BadRequestException({ message: `Options de « ${p.name} » à revoir : actualisez le menu`, code: 'OPTIONS_INVALID' });
    }
    const invalid = (): never => {
      throw new BadRequestException({ message: `Options de « ${p.name} » à revoir : actualisez le menu`, code: 'OPTIONS_INVALID' });
    };
    const chosen = selected.flatMap((sel) => {
      const group = p.options.find((g) => g.id === sel.groupId) ?? invalid();
      const ids = [...new Set(sel.choiceIds)];
      if (!group.multiple && ids.length > 1) invalid();
      return ids.map((id) => {
        const choice = group.choices.find((c) => c.id === id) ?? invalid();
        return { groupId: group.id, label: `${group.name} : ${choice.name}`, price: choice.price };
      });
    });
    const missing = p.options.find((g) => g.required && !chosen.some((c) => c.groupId === g.id));
    if (missing) throw new BadRequestException({ message: `Choisissez « ${missing.name} » pour « ${p.name} »`, code: 'OPTION_REQUIRED' });
    return chosen.map((c) => ({ label: c.label, price: c.price }));
  }

  /** Course la moins chère pour livrer du commerce au client (estimation ; recalculée au départ) */
  private async deliveryQuote(customer: AuthUser, shop: Shop, dto: CartDto): Promise<{ readonly vehicleClassCode: string; readonly fare: number }> {
    const trip = { pickupLat: shop.lat, pickupLng: shop.lng, dropoffLat: dto.dropoffLat, dropoffLng: dto.dropoffLng, serviceType: 'delivery' as const };
    const q = await this.rides.quote(customer, trip);
    const cheapest = [...q.quotes].sort((a, b) => a.fare - b.fare)[0];
    if (!cheapest) throw new BadRequestException({ message: 'Livraison indisponible à cette adresse', code: 'NO_DELIVERY' });
    return { vehicleClassCode: cheapest.vehicleClassCode, fare: cheapest.fare };
  }

  private async activeShop(tenantId: string, shopId: string): Promise<{ readonly shop: Shop; readonly tenant: Tenant }> {
    const shop = await this.ds.getRepository(Shop).findOneBy({ id: shopId, tenantId, status: 'active' });
    if (!shop) throw new NotFoundException('Commerce introuvable');
    return { shop, tenant: await this.tenantFor(tenantId, shop.kind) };
  }

  async quote(user: AuthUser, dto: CartDto) {
    const { shop, tenant } = await this.activeShop(user.tenantId!, dto.shopId);
    const { lines, goods } = await this.priceCart(shop, dto.items);
    const delivery = await this.deliveryQuote(user, shop, dto);
    return {
      lines, goodsAmount: goods, deliveryEstimate: delivery.fare, total: goods + delivery.fare, currency: tenant.currency,
      minOrder: shop.minOrder, belowMinimum: goods < shop.minOrder, ...ShopsService.openState(shop, tenant),
    };
  }

  // ================================================================== commande (client)
  /** Rythme des commandes et annulations d'un compte (boucle « commander, annuler » qui fait sonner un commerce) */
  private async rate(userId: string): Promise<void> {
    const key = `shoprate:${userId}`;
    const n = await this.redis.incr(key);
    if (n === 1) await this.redis.expire(key, ORDER_RATE.seconds);
    if (n > ORDER_RATE.limit) throw new BadRequestException({ message: 'Trop de commandes en peu de temps : réessayez dans une minute', code: 'ORDER_RATE' });
  }

  async placeOrder(user: AuthUser, dto: PlaceOrderDto) {
    const { shop, tenant } = await this.activeShop(user.tenantId!, dto.shopId);
    const f = TenantsService.features(tenant);
    if (!f.cashOnDelivery || !f.delivery) throw new BadRequestException({ message: 'Service non disponible', code: 'SHOPS_DISABLED' });
    const me = await this.ds.getRepository(User).findOneByOrFail({ id: user.sub });
    // contrôles de la course faits dès maintenant : la course ne part qu'après l'acceptation du commerce
    if (f.riderSelfie && !me.selfieVerifiedAt) throw new ForbiddenException({ message: 'Vérifiez votre identité par un selfie avant votre première commande', code: 'SELFIE_REQUIRED' });
    if (!me.phone) throw new BadRequestException('Ajoutez votre numéro de téléphone : le livreur vous appelle à l’arrivée');
    const paymentMethod = dto.paymentMethod ?? PaymentsService.defaultMethod(tenant);
    this.payments.assertMethodAllowed(tenant, paymentMethod);
    if (shop.ownerUserId === user.sub) throw new BadRequestException({ message: 'Vous ne pouvez pas commander dans votre propre commerce', code: 'OWN_SHOP' });
    if (!ShopsService.openState(shop, tenant).openNow) throw new ConflictException({ message: `${shop.name} est fermé pour le moment`, code: 'SHOP_CLOSED' });
    // quantité totale d'un même article bornée (plusieurs lignes aux options différentes comprises)
    const perProduct = [...new Set(dto.items.map((i) => i.productId))].sort().map((id) => ({ id, quantity: dto.items.filter((i) => i.productId === id).reduce((sum, i) => sum + i.quantity, 0) }));
    if (perProduct.some((p) => p.quantity > LIMITS.quantityMax)) throw new BadRequestException({ message: `${LIMITS.quantityMax} exemplaires au plus d’un même article`, code: 'QUANTITY_MAX' });
    await this.priceCart(shop, dto.items);
    const delivery = await this.deliveryQuote(user, shop, dto);
    await this.rate(user.sub);
    const order = await this.ds.transaction(async (m) => {
      // compte du client verrouillé : le nombre de commandes en cours est vérifié sans course possible
      await m.findOne(User, { where: { id: user.sub }, lock: { mode: 'pessimistic_write' } });
      const open = await m.count(ShopOrder, { where: { customerId: user.sub, status: In([...OPEN_STATUSES]) } });
      if (open >= LIMITS.openOrdersPerCustomer) throw new BadRequestException({ message: 'Vous avez déjà des commandes en attente : patientez qu’elles soient traitées', code: 'TOO_MANY_ORDERS' });
      // prix relus dans la transaction : un article retiré entre-temps est refusé
      const priced = await this.priceCart(shop, dto.items, m);
      if (priced.goods < shop.minOrder) throw new BadRequestException({ message: `Commande minimum : ${shop.minOrder} ${tenant.currency}`, code: 'MIN_ORDER' });
      if (priced.goods > LIMITS.orderAmountMax) throw new BadRequestException({ message: 'Montant trop élevé pour un paiement à la livraison', code: 'AMOUNT_TOO_HIGH' });
      // stock décompté sous condition, article par article, dans un ordre fixe (pas d'interblocage)
      await sequential(perProduct, async (p) => {
        const res = await m.createQueryBuilder().update(ShopProduct).set({ stock: () => '"stock" - :q' })
          .where('id = :id AND stock IS NOT NULL AND stock >= :q', { id: p.id, q: p.quantity }).execute();
        if (res.affected) return;
        const product = await m.findOneBy(ShopProduct, { id: p.id });
        if (product?.stock != null) throw new BadRequestException({ message: `Stock insuffisant pour « ${product.name} »`, code: 'OUT_OF_STOCK' });
      });
      await m.increment(Shop, { id: shop.id }, 'ordersCount', 1);
      return m.save(m.create(ShopOrder, {
        tenantId: tenant.id, shopId: shop.id, customerId: user.sub,
        number: String(randomInt(DECIMAL_BASE ** ORDER_NUMBER_DIGITS)).padStart(ORDER_NUMBER_DIGITS, '0'),
        items: priced.lines, goodsAmount: priced.goods, deliveryEstimate: delivery.fare, paymentMethod,
        dropoffLat: dto.dropoffLat, dropoffLng: dto.dropoffLng, dropoffAddress: trimOrNull(dto.dropoffAddress),
        dropoffLandmark: trimOrNull(dto.dropoffLandmark), note: trimOrNull(dto.note), status: 'placed',
      }));
    });
    await this.notifyOwnerNewOrder(shop, tenant, order).catch((e: Error) => this.log.warn(`Avis de commande ${order.id} : ${e.message}`));
    return this.presentCustomerOrder(order, shop, null);
  }

  /** Le commerce est prévenu partout : écran ouvert, notification, SMS (sans aucune donnée du client) */
  private async notifyOwnerNewOrder(shop: Shop, tenant: Tenant, order: ShopOrder): Promise<void> {
    this.rt.toUser(shop.ownerUserId, 'shop:order', { orderId: order.id, status: order.status });
    const owner = await this.ds.getRepository(User).findOneBy({ id: shop.ownerUserId });
    await this.notifications.push(owner?.passengerPushToken ?? owner?.pushToken, 'Nouvelle commande', 'Une commande attend votre réponse : ouvrez l’app.', { orderId: order.id, type: 'shop_order' });
    // SMS limité à un par minute et par commerce (une rafale de commandes n'en coûte pas cinquante)
    if (owner?.phone && (await this.redis.set(`shopsms:${shop.id}`, '1', 'EX', OWNER_SMS_SECONDS, 'NX'))) {
      await this.notifications.sendSms(owner.phone, `${tenant.branding.appName} : nouvelle commande #${order.number} (${order.goodsAmount} ${tenant.currency}). Acceptez-la dans l’app sous ${TIMING.acceptMinutes} minutes, sinon elle sera annulée.`);
    }
  }

  private async notifyCustomer(order: ShopOrder, title: string, body: string): Promise<void> {
    this.rt.toUser(order.customerId, 'shop:order', { orderId: order.id, status: order.status });
    const customer = await this.ds.getRepository(User).findOneBy({ id: order.customerId });
    await this.notifications.push(customer?.passengerPushToken ?? customer?.pushToken, title, body, { orderId: order.id, type: 'shop_order' });
  }

  /** Remet en stock les articles d'une commande qui ne sera pas livrée */
  private async restock(m: EntityManager, order: ShopOrder): Promise<void> {
    await sequential(order.items, async (line) => {
      await m.createQueryBuilder().update(ShopProduct).set({ stock: () => '"stock" + :q' })
        .where('id = :id AND stock IS NOT NULL', { id: line.productId, q: line.quantity }).execute();
    });
  }

  /** Passage d'un état à un autre si personne n'est passé avant ; remise en stock comprise */
  private async close(order: ShopOrder, from: readonly ShopOrderStatus[], to: ShopOrderStatus, reason?: string): Promise<boolean> {
    return this.ds.transaction(async (m) => {
      const res = await m.createQueryBuilder().update(ShopOrder).set({ status: to, reason: reason ?? null })
        .where('id = :id AND status IN (:...from) AND "rideId" IS NULL', { id: order.id, from }).execute();
      if (!res.affected) return false;
      await this.restock(m, order);
      // une commande non livrée ne compte pas dans la popularité du commerce (tri de la vitrine)
      await m.decrement(Shop, { id: order.shopId }, 'ordersCount', 1);
      return true;
    });
  }

  async cancelByCustomer(user: AuthUser, orderId: string) {
    const order = await this.ds.getRepository(ShopOrder).findOneBy({ id: orderId, customerId: user.sub });
    if (!order) throw new NotFoundException();
    await this.rate(user.sub);
    // sans livreur, le client n'est pas obligé d'attendre : il peut annuler
    if (!(await this.close(order, ['placed', 'dispatch_failed'], 'cancelled', 'Annulée par le client'))) {
      throw new ConflictException({ message: 'Le commerce prépare déjà votre commande : appelez-le pour l’annuler', code: 'ORDER_ACCEPTED' });
    }
    const shop = await this.ds.getRepository(Shop).findOneByOrFail({ id: order.shopId });
    this.rt.toUser(shop.ownerUserId, 'shop:order', { orderId: order.id, status: 'cancelled' });
    return { cancelled: true };
  }

  async myOrders(user: AuthUser) {
    const orders = await this.ds.getRepository(ShopOrder).find({ where: { customerId: user.sub }, order: { createdAt: 'DESC' }, take: CUSTOMER_LIST_LIMIT });
    const shops = orders.length ? await this.ds.getRepository(Shop).findBy({ id: In([...new Set(orders.map((o) => o.shopId))]) }) : [];
    const rides = await this.ridesOf(orders);
    return orders.map((o) => this.presentCustomerOrder(o, shops.find((s) => s.id === o.shopId) ?? null, rides.find((r) => r.id === o.rideId) ?? null));
  }

  private async ridesOf(orders: readonly ShopOrder[]): Promise<Ride[]> {
    const ids = orders.map((o) => o.rideId).filter((id): id is string => !!id);
    return ids.length ? this.ds.getRepository(Ride).find({ where: { id: In(ids) }, select: ['id', 'status', 'estimatedFare', 'finalFare', 'startPin'] }) : [];
  }

  static stage(order: ShopOrder, ride: Ride | null): Stage {
    if (order.status !== 'dispatched' || !ride) return STAGE_OF_STATUS[order.status];
    if (ride.status === RideStatus.COMPLETED) return 'delivered';
    return RIDE_FAILED.includes(ride.status) ? 'cancelled' : 'delivering';
  }

  private presentCustomerOrder(o: ShopOrder, shop: Shop | null, ride: Ride | null) {
    return {
      id: o.id, number: o.number, shopId: o.shopId, shopName: shop?.name ?? '', shopKind: shop?.kind ?? null,
      items: o.items, goodsAmount: o.goodsAmount, deliveryEstimate: o.deliveryEstimate, fare: ride?.finalFare ?? ride?.estimatedFare ?? null,
      paymentMethod: o.paymentMethod, status: o.status, stage: ShopsService.stage(o, ride), reason: o.reason ?? null,
      prepMinutes: o.prepMinutes ?? null, readyAt: o.acceptedAt && o.prepMinutes != null ? plusMinutes(o.acceptedAt, o.prepMinutes) : null,
      rideId: o.rideId ?? null, rideStatus: ride?.status ?? null, createdAt: o.createdAt,
    };
  }

  // ================================================================== espace du commerce
  private async ownShop(user: AuthUser, shopId: string): Promise<Shop> {
    const shop = await this.ds.getRepository(Shop).findOneBy({ id: shopId, ownerUserId: user.sub, tenantId: user.tenantId! });
    if (!shop) throw new NotFoundException('Commerce introuvable');
    return shop;
  }

  private async ownOrder(user: AuthUser, orderId: string): Promise<{ readonly order: ShopOrder; readonly shop: Shop }> {
    const order = await this.ds.getRepository(ShopOrder).findOneBy({ id: orderId, tenantId: user.tenantId! });
    if (!order) throw new NotFoundException();
    const shop = await this.ds.getRepository(Shop).findOneBy({ id: order.shopId });
    if (!shop || shop.ownerUserId !== user.sub) throw new NotFoundException();
    return { order, shop };
  }

  async myShops(user: AuthUser) {
    const shops = await this.ds.getRepository(Shop).find({ where: { ownerUserId: user.sub, tenantId: user.tenantId! }, order: { createdAt: 'ASC' } });
    if (shops.length === 0) return [];
    const tenant = await this.tenants.byId(user.tenantId!);
    const waiting = await this.ds.getRepository(ShopOrder).createQueryBuilder('o').select('o."shopId"', 'shopId').addSelect('COUNT(*)::int', 'n')
      .where('o."shopId" IN (:...ids) AND o.status = :st', { ids: shops.map((s) => s.id), st: 'placed' }).groupBy('o."shopId"').getRawMany<{ shopId: string; n: number }>();
    return shops.map((s) => ({
      ...this.presentShop(s, tenant), status: s.status, landmark: s.landmark ?? null, pausedUntil: s.pausedUntil ?? null, currency: tenant.currency,
      waitingOrders: waiting.find((w) => w.shopId === s.id)?.n ?? 0,
    }));
  }

  /** Horaires saisis contrôlés ; une saisie invalide est refusée avec un message lisible */
  private static hours(input: unknown): OpeningHours {
    try {
      return cleanHours(input);
    } catch (e) {
      throw new BadRequestException({ message: (e as Error).message, code: 'HOURS_INVALID' });
    }
  }

  /** Champs que le commerce règle lui-même ; nom, type, position et statut restent à l'équipe */
  private static ownerPatch(dto: OwnerShopDto): Partial<Shop> {
    return {
      ...(dto.description !== undefined && { description: trimOrNull(dto.description) }),
      ...(dto.imageUrl !== undefined && { imageUrl: trimOrNull(dto.imageUrl) }),
      ...(dto.address !== undefined && { address: trimOrNull(dto.address) }),
      ...(dto.landmark !== undefined && { landmark: trimOrNull(dto.landmark) }),
      ...(dto.openingHours !== undefined && { openingHours: ShopsService.hours(dto.openingHours) }),
      ...(dto.prepMinutes !== undefined && { prepMinutes: dto.prepMinutes }),
      ...(dto.minOrder !== undefined && { minOrder: dto.minOrder }),
    };
  }

  async updateMyShop(user: AuthUser, shopId: string, dto: OwnerShopDto) {
    const shop = await this.ownShop(user, shopId);
    await this.ds.getRepository(Shop).update({ id: shop.id }, ShopsService.ownerPatch(dto));
    return (await this.myShops(user)).find((s) => s.id === shop.id);
  }

  /** « Fermé maintenant » pour une durée ; 0 rouvre tout de suite */
  async pause(user: AuthUser, shopId: string, minutes: number) {
    const shop = await this.ownShop(user, shopId);
    await this.ds.getRepository(Shop).update({ id: shop.id }, { pausedUntil: minutes > 0 ? plusMinutes(new Date(), minutes) : null });
    return (await this.myShops(user)).find((s) => s.id === shop.id);
  }

  async myProducts(user: AuthUser, shopId: string) {
    const shop = await this.ownShop(user, shopId);
    return this.products(shop);
  }

  async myCreateProduct(user: AuthUser, shopId: string, dto: ProductDto) {
    return this.createProduct(await this.ownShop(user, shopId), dto);
  }

  async myUpdateProduct(user: AuthUser, productId: string, dto: UpdateProductDto) {
    const product = await this.ds.getRepository(ShopProduct).findOneBy({ id: productId, tenantId: user.tenantId! });
    if (!product) throw new NotFoundException();
    await this.ownShop(user, product.shopId);
    return this.updateProduct(product, dto);
  }

  async myDeleteProduct(user: AuthUser, productId: string) {
    const product = await this.ds.getRepository(ShopProduct).findOneBy({ id: productId, tenantId: user.tenantId! });
    if (!product) throw new NotFoundException();
    await this.ownShop(user, product.shopId);
    await this.ds.getRepository(ShopProduct).delete({ id: product.id });
    return { deleted: true };
  }

  async shopOrders(user: AuthUser, shopId: string, status?: string) {
    const shop = await this.ownShop(user, shopId);
    const orders = await this.ds.getRepository(ShopOrder).find({
      where: { shopId: shop.id, ...(status && { status: status as ShopOrderStatus }) }, order: { createdAt: 'DESC' }, take: LIST_LIMIT,
    });
    const customers = orders.length ? await this.ds.getRepository(User).find({ where: { id: In([...new Set(orders.map((o) => o.customerId))]) }, select: ['id', 'firstName'] }) : [];
    const rides = await this.ridesOf(orders);
    // minimisation : prénom, quartier saisi par le client (« montré au commerce ») et repère ; le numéro et la
    // position exacte restent au livreur. Le code de retrait est donné au comptoir au livreur qui vient chercher.
    return orders.map((o) => {
      const ride = rides.find((r) => r.id === o.rideId) ?? null;
      return {
        id: o.id, number: o.number, items: o.items, goodsAmount: o.goodsAmount, note: o.note ?? null, status: o.status, stage: ShopsService.stage(o, ride),
        customerName: customers.find((c) => c.id === o.customerId)?.firstName || 'Client', dropoffArea: o.dropoffAddress ?? o.dropoffLandmark ?? null,
        prepMinutes: o.prepMinutes ?? null, acceptedAt: o.acceptedAt ?? null, dispatchAt: o.dispatchAt ?? null, reason: o.reason ?? null,
        expiresAt: o.status === 'placed' ? plusMinutes(o.createdAt, TIMING.acceptMinutes) : null, rideStatus: ride?.status ?? null, createdAt: o.createdAt,
        pickupCode: ride && PICKUP_STATUSES.includes(ride.status) ? ride.startPin ?? null : null,
      };
    });
  }

  /** Acceptation : la course partira pour arriver à la fin de la préparation */
  async accept(user: AuthUser, orderId: string, prepMinutes?: number) {
    const { order, shop } = await this.ownOrder(user, orderId);
    const prep = prepMinutes ?? shop.prepMinutes;
    const now = new Date();
    const res = await this.ds.getRepository(ShopOrder).update(
      { id: order.id, status: 'placed' },
      { status: 'accepted', acceptedAt: now, prepMinutes: prep, dispatchAt: plusMinutes(now, Math.max(0, prep - TIMING.driverLeadMinutes)) },
    );
    if (!res.affected) throw new ConflictException({ message: 'Commande déjà traitée', code: 'ALREADY_HANDLED' });
    const accepted = await this.ds.getRepository(ShopOrder).findOneByOrFail({ id: order.id });
    await this.notifyCustomer(accepted, 'Commande acceptée', `Votre commande est en préparation (environ ${prep} min).`).catch(() => undefined);
    if (accepted.dispatchAt && accepted.dispatchAt <= new Date()) await this.tryDispatch(accepted.id);
    return this.ds.getRepository(ShopOrder).findOneByOrFail({ id: order.id });
  }

  async reject(user: AuthUser, orderId: string, reason: string) {
    const { order } = await this.ownOrder(user, orderId);
    // une commande dont la course est en train de partir (« dispatching ») ne peut plus être refusée
    if (!(await this.close(order, ['placed', 'accepted', 'dispatch_failed'], 'rejected', reason.trim()))) {
      const now = await this.ds.getRepository(ShopOrder).findOneByOrFail({ id: order.id });
      if (now.status === 'dispatching') throw new ConflictException({ message: 'La livraison est en train de partir : réessayez dans un instant', code: 'DISPATCHING' });
      throw new ConflictException({ message: 'Commande déjà traitée', code: 'ALREADY_HANDLED' });
    }
    const rejected = await this.ds.getRepository(ShopOrder).findOneByOrFail({ id: order.id });
    await this.notifyCustomer(rejected, 'Commande refusée', 'Le commerce ne peut pas préparer votre commande : rien ne vous est demandé.').catch(() => undefined);
    return rejected;
  }

  /** « C'est prêt » : la course part tout de suite (et un échec de lancement peut être relancé) */
  async ready(user: AuthUser, orderId: string) {
    const { order } = await this.ownOrder(user, orderId);
    const res = await this.ds.getRepository(ShopOrder).createQueryBuilder().update()
      .set({ status: 'accepted', dispatchAt: new Date(), dispatchAttempts: 0 })
      .where('id = :id AND status IN (:...st) AND "rideId" IS NULL', { id: order.id, st: ['accepted', 'dispatch_failed'] }).execute();
    if (!res.affected) throw new ConflictException({ message: 'Acceptez d’abord la commande', code: 'NOT_ACCEPTED' });
    const outcome = await this.tryDispatch(order.id);
    const after = await this.ds.getRepository(ShopOrder).findOneByOrFail({ id: order.id });
    return { outcome, status: after.status, rideId: after.rideId ?? null, reason: after.reason ?? null };
  }

  // ================================================================== lancement de la course
  /**
   * Crée la course de livraison au nom du client (il en règle le prix avec le moyen choisi à la commande) ;
   * la marchandise est encaissée par le livreur pour le commerce. La commande est d'abord réservée en base
   * (« dispatching », mise à jour conditionnelle) : planificateur, bouton « C'est prêt » et instances
   * multiples ne peuvent pas lancer deux courses pour la même commande.
   */
  async tryDispatch(orderId: string): Promise<DispatchOutcome> {
    const claimedAt = new Date();
    const claim = await this.ds.getRepository(ShopOrder).createQueryBuilder().update()
      .set({ status: 'dispatching' })
      .where('id = :id AND status = :st AND "rideId" IS NULL', { id: orderId, st: 'accepted' }).execute();
    if (!claim.affected) return 'skipped';
    const order = await this.ds.getRepository(ShopOrder).findOneByOrFail({ id: orderId });
    try {
      return await this.createRide(order);
    } catch (e) {
      // la course a pu être créée avant l'erreur (recherche du livreur, notification) : on la rattache
      if (await this.bindCreatedRide(order, claimedAt)) return 'dispatched';
      return this.dispatchFailed(order, e as Error);
    }
  }

  /** Description de la course, propre à la commande : sert aussi à retrouver une course créée */
  private static packageOf(order: ShopOrder, shop: Shop): string {
    return `Commande #${order.number} — ${shop.name}`.slice(0, LIMITS.addressLength);
  }

  private async createRide(order: ShopOrder): Promise<DispatchOutcome> {
    const shop = await this.ds.getRepository(Shop).findOneByOrFail({ id: order.shopId });
    const customer = await this.ds.getRepository(User).findOneByOrFail({ id: order.customerId });
    const auth: AuthUser = { sub: order.customerId, role: UserRole.PASSENGER, tenantId: order.tenantId };
    const delivery = await this.deliveryQuote(auth, shop, { shopId: shop.id, items: [], dropoffLat: order.dropoffLat, dropoffLng: order.dropoffLng });
    const dto: CreateRideDto = {
      pickupLat: shop.lat, pickupLng: shop.lng, dropoffLat: order.dropoffLat, dropoffLng: order.dropoffLng, serviceType: 'delivery',
      vehicleClassCode: delivery.vehicleClassCode, paymentMethod: order.paymentMethod as PaymentMethod,
      pickupAddress: [shop.name, shop.address, shop.landmark].filter(Boolean).join(' — ').slice(0, LIMITS.addressLength),
      dropoffAddress: order.dropoffAddress ?? undefined, dropoffLandmark: order.dropoffLandmark ?? undefined,
      recipientName: customer.firstName || 'Client', recipientPhone: customer.phone,
      packageDescription: ShopsService.packageOf(order, shop),
      note: `Retirer la commande #${order.number} au comptoir de ${shop.name}`.slice(0, LIMITS.noteLength),
      codAmount: order.goodsAmount,
    };
    const ride = await this.rides.create(auth, dto, { source: 'shop', merchantId: shop.ownerUserId, allowConcurrent: true });
    await this.bind(order, shop, ride.id);
    return 'dispatched';
  }

  /** Commande liée à sa course ; si la commande a changé entre-temps, la course est annulée (jamais orpheline) */
  private async bind(order: ShopOrder, shop: Shop, rideId: string): Promise<boolean> {
    const res = await this.ds.getRepository(ShopOrder).update({ id: order.id, status: 'dispatching' }, { status: 'dispatched', rideId });
    if (!res.affected) {
      this.log.error(`Commande ${order.id} : course ${rideId} créée mais commande changée entre-temps, course annulée`);
      const ride = await this.ds.getRepository(Ride).findOneBy({ id: rideId });
      if (ride) await this.rides.expire(ride, RideStatus.CANCELLED_BY_ADMIN, 'Commande du commerce déjà traitée');
      return false;
    }
    this.rt.toUser(order.customerId, 'shop:order', { orderId: order.id, status: 'dispatched', rideId });
    this.rt.toUser(shop.ownerUserId, 'shop:order', { orderId: order.id, status: 'dispatched' });
    return true;
  }

  /** Course de cette commande créée depuis la réservation (même client, même commerce, même description) */
  private async bindCreatedRide(order: ShopOrder, since: Date): Promise<boolean> {
    const shop = await this.ds.getRepository(Shop).findOneByOrFail({ id: order.shopId });
    const ride = await this.ds.getRepository(Ride).createQueryBuilder('r')
      .where('r."passengerId" = :c AND r."merchantId" = :m AND r.source = :src AND r."packageDescription" = :d AND r."createdAt" >= :since',
        { c: order.customerId, m: shop.ownerUserId, src: 'shop', d: ShopsService.packageOf(order, shop), since })
      .orderBy('r."createdAt"', 'DESC').getOne();
    return ride ? this.bind(order, shop, ride.id) : false;
  }

  /** Échec de lancement : nouvel essai au prochain passage, puis abandon prévenu des deux côtés */
  private async dispatchFailed(order: ShopOrder, error: Error): Promise<DispatchOutcome> {
    const attempts = order.dispatchAttempts + 1;
    this.log.warn(`Commande ${order.id} : lancement ${attempts}/${TIMING.dispatchAttempts} impossible (${error.message})`);
    if (attempts < TIMING.dispatchAttempts) {
      await this.ds.getRepository(ShopOrder).update({ id: order.id, status: 'dispatching' }, { status: 'accepted', dispatchAttempts: attempts });
      return 'retry';
    }
    const reason = 'Aucun livreur disponible pour le moment';
    const res = await this.ds.getRepository(ShopOrder).update({ id: order.id, status: 'dispatching' }, { status: 'dispatch_failed', dispatchAttempts: attempts, reason });
    if (!res.affected) return 'skipped';
    const failed = await this.ds.getRepository(ShopOrder).findOneByOrFail({ id: order.id });
    const shop = await this.ds.getRepository(Shop).findOneByOrFail({ id: order.shopId });
    this.rt.toUser(shop.ownerUserId, 'shop:order', { orderId: order.id, status: 'dispatch_failed' });
    const owner = await this.ds.getRepository(User).findOneBy({ id: shop.ownerUserId });
    await this.notifications.push(owner?.passengerPushToken ?? owner?.pushToken, 'Livraison en attente', 'Aucun livreur pour une commande : relancez-la depuis l’app.', { orderId: order.id, type: 'shop_order' }).catch(() => undefined);
    await this.notifyCustomer(failed, 'Livraison retardée', 'Aucun livreur pour le moment : le commerce relance la livraison.').catch(() => undefined);
    return 'failed';
  }

  // ================================================================== planificateur
  /** Commandes sans réponse expirées, courses lancées à l'heure prévue */
  async tick(): Promise<{ readonly expired: number; readonly dispatched: number }> {
    const token = randomBytes(OPTION_ID_BYTES).toString('hex');
    if (!(await this.redis.set(TICK_LOCK, token, 'EX', TIMING.tickLockSeconds, 'NX'))) return { expired: 0, dispatched: 0 };
    try {
      return await this.tickLocked();
    } finally {
      // libéré seulement s'il est toujours à nous (expiré puis repris par une autre instance : on n'y touche pas)
      await this.redis.eval(RELEASE_LOCK, 1, TICK_LOCK, token);
    }
  }

  private async tickLocked(): Promise<{ readonly expired: number; readonly dispatched: number }> {
    await this.recoverLostRides();
    await this.recoverStuckDispatches();
    const stale = await this.ds.getRepository(ShopOrder).find({ where: { status: 'placed', createdAt: LessThan(plusMinutes(new Date(), -TIMING.acceptMinutes)) }, take: TICK_BATCH });
    const expired = await Promise.all(stale.map((o) => this.expire(o)));
    const due = await this.ds.getRepository(ShopOrder).find({ where: { status: 'accepted', dispatchAt: LessThanOrEqual(new Date()) }, order: { dispatchAt: 'ASC' }, take: TICK_BATCH });
    const outcomes: DispatchOutcome[] = [];
    await sequential(due, async (o) => {
      outcomes.push(await this.tryDispatch(o.id));
    });
    return { expired: expired.filter(Boolean).length, dispatched: outcomes.filter((x) => x === 'dispatched').length };
  }

  /** Lancement interrompu (instance arrêtée pendant la création de la course) : rattacher la course ou rendre la commande */
  private async recoverStuckDispatches(): Promise<void> {
    const stuck = await this.ds.getRepository(ShopOrder).find({ where: { status: 'dispatching', updatedAt: LessThan(plusMinutes(new Date(), -TIMING.stuckDispatchMinutes)) }, take: TICK_BATCH });
    await sequential(stuck, async (o) => {
      if (await this.bindCreatedRide(o, o.acceptedAt ?? o.createdAt)) return;
      await this.ds.getRepository(ShopOrder).update({ id: o.id, status: 'dispatching' }, { status: 'accepted', dispatchAt: new Date() });
    });
  }

  /**
   * Course partie mais perdue (aucun livreur, livreur qui annule) : la commande est prête au comptoir,
   * elle revient au commerce en « à relancer » et le client est prévenu ; la course perdue reste à l'historique.
   */
  private async recoverLostRides(): Promise<number> {
    const lost = await this.ds.getRepository(ShopOrder).createQueryBuilder('o')
      .innerJoin(Ride, 'r', 'r.id = o."rideId"')
      .where('o.status = :st AND r.status IN (:...lost)', { st: 'dispatched', lost: RIDE_LOST })
      .take(TICK_BATCH).getMany();
    const done = await Promise.all(lost.map(async (o) => {
      const res = await this.ds.getRepository(ShopOrder).update(
        { id: o.id, status: 'dispatched', rideId: o.rideId! },
        { status: 'dispatch_failed', rideId: null, dispatchAttempts: TIMING.dispatchAttempts, reason: 'Le livreur n’a pas pu prendre la commande' },
      );
      if (!res.affected) return false;
      const shop = await this.ds.getRepository(Shop).findOneByOrFail({ id: o.shopId });
      this.rt.toUser(shop.ownerUserId, 'shop:order', { orderId: o.id, status: 'dispatch_failed' });
      const owner = await this.ds.getRepository(User).findOneBy({ id: shop.ownerUserId });
      await this.notifications.push(owner?.passengerPushToken ?? owner?.pushToken, 'Livraison à relancer', 'Une commande attend un livreur : relancez-la depuis l’app.', { orderId: o.id, type: 'shop_order' }).catch(() => undefined);
      const failed = await this.ds.getRepository(ShopOrder).findOneByOrFail({ id: o.id });
      await this.notifyCustomer(failed, 'Livraison retardée', 'Votre livreur a eu un empêchement : le commerce en appelle un autre.').catch(() => undefined);
      return true;
    }));
    return done.filter(Boolean).length;
  }

  private async expire(order: ShopOrder): Promise<boolean> {
    if (!(await this.close(order, ['placed'], 'expired', 'Le commerce n’a pas répondu à temps'))) return false;
    const shop = await this.ds.getRepository(Shop).findOneBy({ id: order.shopId });
    if (shop) this.rt.toUser(shop.ownerUserId, 'shop:order', { orderId: order.id, status: 'expired' });
    const expired = await this.ds.getRepository(ShopOrder).findOneByOrFail({ id: order.id });
    await this.notifyCustomer(expired, 'Commande annulée', 'Le commerce n’a pas répondu à temps : rien ne vous est demandé.').catch(() => undefined);
    return true;
  }

  // ================================================================== menus (commun au commerce et à l'équipe)
  private async products(shop: Shop) {
    return this.ds.getRepository(ShopProduct).find({ where: { shopId: shop.id }, order: { sortOrder: 'ASC', createdAt: 'ASC' } });
  }

  /** Identifiants des options attribués par le serveur ; ceux déjà connus sont conservés */
  static normalizeOptions(groups: readonly OptionGroupDto[] | undefined): OptionGroup[] {
    const keep = (id: string | undefined, used: ReadonlySet<string>): string => (id && !used.has(id) ? id : optionId());
    return (groups ?? []).reduce<OptionGroup[]>((acc, g) => {
      if (g.choices.length === 0) throw new BadRequestException({ message: `Option « ${g.name} » : ajoutez au moins un choix`, code: 'OPTIONS_INVALID' });
      const choices = g.choices.reduce<{ id: string; name: string; price: number }[]>(
        (cs, c) => [...cs, { id: keep(c.id, new Set(cs.map((x) => x.id))), name: c.name.trim(), price: c.price }], [],
      );
      return [...acc, { id: keep(g.id, new Set(acc.map((x) => x.id))), name: g.name.trim(), required: g.required ?? false, multiple: g.multiple ?? false, choices }];
    }, []);
  }

  private async createProduct(shop: Shop, dto: ProductDto) {
    const count = await this.ds.getRepository(ShopProduct).count({ where: { shopId: shop.id } });
    if (count >= LIMITS.productsPerShop) throw new BadRequestException(`${LIMITS.productsPerShop} articles au plus par commerce`);
    return this.ds.getRepository(ShopProduct).save(this.ds.getRepository(ShopProduct).create({
      tenantId: shop.tenantId, shopId: shop.id, section: dto.section?.trim() || 'Menu', name: dto.name.trim(), description: trimOrNull(dto.description),
      price: dto.price, imageUrl: trimOrNull(dto.imageUrl), options: ShopsService.normalizeOptions(dto.options), available: dto.available ?? true,
      stock: dto.stock ?? null, sortOrder: dto.sortOrder ?? 0,
    }));
  }

  private async updateProduct(product: ShopProduct, dto: UpdateProductDto) {
    await this.ds.getRepository(ShopProduct).update({ id: product.id }, {
      ...(dto.section !== undefined && { section: dto.section.trim() || 'Menu' }),
      ...(dto.name !== undefined && { name: dto.name.trim() }),
      ...(dto.description !== undefined && { description: trimOrNull(dto.description) }),
      ...(dto.price !== undefined && { price: dto.price }),
      ...(dto.imageUrl !== undefined && { imageUrl: trimOrNull(dto.imageUrl) }),
      ...(dto.options !== undefined && { options: ShopsService.normalizeOptions(dto.options) }),
      ...(dto.available !== undefined && { available: dto.available }),
      ...(dto.stock !== undefined && { stock: dto.stock }),
      ...(dto.sortOrder !== undefined && { sortOrder: dto.sortOrder }),
    });
    return this.ds.getRepository(ShopProduct).findOneByOrFail({ id: product.id });
  }

  // ================================================================== équipe de la marque
  private async adminShop(admin: AuthUser, shopId: string): Promise<Shop> {
    const shop = await this.ds.getRepository(Shop).findOneBy({ id: shopId });
    if (!shop) throw new NotFoundException();
    assertTenantAccess(admin, shop.tenantId);
    return shop;
  }

  async adminList(admin: AuthUser, q: { readonly tenantId?: string; readonly kind?: string; readonly status?: string }) {
    const tenantId = scopeTenant(admin, q.tenantId);
    const shops = await this.ds.getRepository(Shop).find({
      where: { ...(tenantId && { tenantId }), ...(q.kind && { kind: q.kind as ShopKind }), ...(q.status && { status: q.status as Shop['status'] }) },
      order: { createdAt: 'DESC' }, take: ADMIN_LIST_LIMIT,
    });
    const owners = shops.length ? await this.ds.getRepository(User).find({ where: { id: In([...new Set(shops.map((s) => s.ownerUserId))]) }, select: ['id', 'firstName', 'phone'] }) : [];
    const counts = shops.length
      ? await this.ds.getRepository(ShopProduct).createQueryBuilder('p').select('p."shopId"', 'shopId').addSelect('COUNT(*)::int', 'n')
        .where('p."shopId" IN (:...ids)', { ids: shops.map((s) => s.id) }).groupBy('p."shopId"').getRawMany<{ shopId: string; n: number }>()
      : [];
    return shops.map((s) => {
      const owner = owners.find((o) => o.id === s.ownerUserId);
      return { ...s, ownerName: owner?.firstName ?? '', ownerPhone: owner?.phone ?? null, productsCount: counts.find((c) => c.shopId === s.id)?.n ?? 0 };
    });
  }

  /** Propriétaire retrouvé par son numéro dans la marque, ou compte créé (il se connecte ensuite avec ce numéro) */
  private async ownerByPhone(m: EntityManager, tenant: Tenant, raw: string): Promise<User> {
    const phone = (() => {
      try {
        return normalizePhone(raw, tenant.phonePrefix);
      } catch {
        throw new BadRequestException({ message: 'Numéro du propriétaire invalide', code: 'PHONE_INVALID' });
      }
    })();
    const existing = await m.findOneBy(User, { tenantId: tenant.id, phone });
    if (existing && ![UserRole.PASSENGER, UserRole.DRIVER].includes(existing.role)) throw new BadRequestException({ message: 'Ce numéro appartient à un compte de l’équipe', code: 'OWNER_ROLE' });
    return existing ?? m.save(m.create(User, { tenantId: tenant.id, phone, role: UserRole.PASSENGER }));
  }

  private async assertCity(tenantId: string, cityId?: string | null): Promise<void> {
    if (cityId && !(await this.ds.getRepository(City).exists({ where: { id: cityId, tenantId } }))) throw new BadRequestException({ message: 'Ville inconnue', code: 'FOREIGN_REF' });
  }

  async adminCreate(admin: AuthUser, dto: AdminShopDto) {
    const tenantId = admin.role === UserRole.SUPERADMIN ? dto.tenantId : admin.tenantId;
    if (!tenantId) throw new BadRequestException('Marque requise');
    const tenant = await this.tenants.byId(tenantId);
    await this.assertCity(tenant.id, dto.cityId);
    return this.ds.transaction(async (m) => {
      const owner = await this.ownerByPhone(m, tenant, dto.ownerPhone);
      if ((await m.count(Shop, { where: { ownerUserId: owner.id } })) >= LIMITS.shopsPerOwner) throw new BadRequestException(`${LIMITS.shopsPerOwner} commerces au plus par propriétaire`);
      return m.save(m.create(Shop, {
        ...ShopsService.ownerPatch(dto), tenantId: tenant.id, cityId: dto.cityId ?? null, ownerUserId: owner.id, kind: dto.kind, name: dto.name.trim(),
        category: dto.category?.trim() || 'autre', lat: dto.lat, lng: dto.lng, status: dto.status ?? 'draft', sortOrder: dto.sortOrder ?? 0,
        prepMinutes: dto.prepMinutes ?? DEFAULT_PREP[dto.kind],
      }));
    });
  }

  async adminUpdate(admin: AuthUser, shopId: string, dto: UpdateAdminShopDto) {
    const shop = await this.adminShop(admin, shopId);
    const tenant = await this.tenants.byId(shop.tenantId);
    if (dto.cityId !== undefined) await this.assertCity(tenant.id, dto.cityId);
    await this.ds.transaction(async (m) => {
      const owner = dto.ownerPhone ? await this.ownerByPhone(m, tenant, dto.ownerPhone) : null;
      if (owner && owner.id !== shop.ownerUserId && (await m.count(Shop, { where: { ownerUserId: owner.id } })) >= LIMITS.shopsPerOwner) {
        throw new BadRequestException(`${LIMITS.shopsPerOwner} commerces au plus par propriétaire`);
      }
      await m.update(Shop, { id: shop.id }, {
        ...ShopsService.ownerPatch(dto),
        ...(owner && { ownerUserId: owner.id }),
        ...(dto.cityId !== undefined && { cityId: dto.cityId }),
        ...(dto.kind !== undefined && { kind: dto.kind }),
        ...(dto.name !== undefined && { name: dto.name.trim() }),
        ...(dto.category !== undefined && { category: dto.category.trim() || 'autre' }),
        ...(dto.lat !== undefined && { lat: dto.lat }),
        ...(dto.lng !== undefined && { lng: dto.lng }),
        ...(dto.status !== undefined && { status: dto.status }),
        ...(dto.sortOrder !== undefined && { sortOrder: dto.sortOrder }),
      });
    });
    return this.ds.getRepository(Shop).findOneByOrFail({ id: shop.id });
  }

  async adminProducts(admin: AuthUser, shopId: string) {
    return this.products(await this.adminShop(admin, shopId));
  }

  async adminCreateProduct(admin: AuthUser, shopId: string, dto: ProductDto) {
    return this.createProduct(await this.adminShop(admin, shopId), dto);
  }

  async adminUpdateProduct(admin: AuthUser, productId: string, dto: UpdateProductDto) {
    const product = await this.ds.getRepository(ShopProduct).findOneBy({ id: productId });
    if (!product) throw new NotFoundException();
    assertTenantAccess(admin, product.tenantId);
    return this.updateProduct(product, dto);
  }

  async adminDeleteProduct(admin: AuthUser, productId: string) {
    const product = await this.ds.getRepository(ShopProduct).findOneBy({ id: productId });
    if (!product) throw new NotFoundException();
    assertTenantAccess(admin, product.tenantId);
    await this.ds.getRepository(ShopProduct).delete({ id: product.id });
    return { deleted: true };
  }

  /** Commande bloquée (sans livreur, abandonnée) close par l'équipe : stock rendu, client et commerce prévenus */
  async adminCancelOrder(admin: AuthUser, orderId: string, reason: string) {
    const order = await this.ds.getRepository(ShopOrder).findOneBy({ id: orderId });
    if (!order) throw new NotFoundException();
    assertTenantAccess(admin, order.tenantId);
    if (!(await this.close(order, ['placed', 'accepted', 'dispatch_failed'], 'cancelled', reason.trim()))) {
      throw new ConflictException({ message: 'Commande déjà en livraison ou terminée : annulez la course si besoin', code: 'ALREADY_HANDLED' });
    }
    const shop = await this.ds.getRepository(Shop).findOneBy({ id: order.shopId });
    if (shop) this.rt.toUser(shop.ownerUserId, 'shop:order', { orderId: order.id, status: 'cancelled' });
    const cancelled = await this.ds.getRepository(ShopOrder).findOneByOrFail({ id: order.id });
    await this.notifyCustomer(cancelled, 'Commande annulée', 'Votre commande a été annulée par notre équipe : rien ne vous est demandé.').catch(() => undefined);
    return { cancelled: true };
  }

  async adminOrders(admin: AuthUser, q: { readonly tenantId?: string; readonly shopId?: string; readonly status?: string }) {
    const tenantId = scopeTenant(admin, q.tenantId);
    const orders = await this.ds.getRepository(ShopOrder).find({
      where: { ...(tenantId && { tenantId }), ...(q.shopId && { shopId: q.shopId }), ...(q.status && { status: q.status as ShopOrderStatus }) },
      order: { createdAt: 'DESC' }, take: ADMIN_LIST_LIMIT,
    });
    const shops = orders.length ? await this.ds.getRepository(Shop).findBy({ id: In([...new Set(orders.map((o) => o.shopId))]) }) : [];
    const rides = await this.ridesOf(orders);
    return orders.map((o) => {
      const ride = rides.find((r) => r.id === o.rideId) ?? null;
      return {
        id: o.id, tenantId: o.tenantId, number: o.number, shopId: o.shopId, shopName: shops.find((s) => s.id === o.shopId)?.name ?? '', items: o.items,
        goodsAmount: o.goodsAmount, deliveryEstimate: o.deliveryEstimate, status: o.status, stage: ShopsService.stage(o, ride), reason: o.reason ?? null,
        rideId: o.rideId ?? null, rideStatus: ride?.status ?? null, dispatchAttempts: o.dispatchAttempts, createdAt: o.createdAt,
      };
    });
  }
}

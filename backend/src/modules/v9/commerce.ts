import { BadRequestException, Body, Controller, ForbiddenException, Get, Header, Injectable, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags, PartialType } from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsLatitude, IsLongitude, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { DataSource, In, MoreThan } from 'typeorm';
import { AuthUser, CurrentUser, Public, Roles } from '../../common/auth';
import { normalizePhone, randomToken } from '../../common/util';
import { PaymentsService } from '../payments/payments.service';
import { PartnersService } from '../partners/partners.service';
import { CatalogItem, Landmark, PaymentMethod, Ride, SaleLink, SaleOrder, Tenant, User, UserRole } from '../../database/entities';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { RidesService } from '../rides/rides.service';
import { TenantsService } from '../tenants/tenants.service';

export class SaleLinkDto {
  @IsString() @MaxLength(120) title!: string;
  @IsOptional() @IsString() @MaxLength(600) description?: string;
  @Type(() => Number) @IsInt() @Min(100) @Max(5_000_000) price!: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100000) stock?: number;
  @IsOptional() @IsBoolean() buyerPaysDelivery?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100000) deliveryFee?: number;
  @IsOptional() @IsBoolean() autoDispatch?: boolean;
  @Type(() => Number) @IsLatitude() pickupLat!: number;
  @Type(() => Number) @IsLongitude() pickupLng!: number;
  @IsOptional() @IsString() @MaxLength(200) pickupAddress?: string;
  @IsOptional() @IsString() @MaxLength(300) @Matches(/^https:\/\/[^\s"'<>]+$/, { message: 'Image : adresse https://… attendue' }) imageUrl?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

/** Modification d'un lien : tous les champs facultatifs (activer ou désactiver seul, par exemple) */
export class UpdateSaleLinkDto extends PartialType(SaleLinkDto) {}

export class PublicOrderDto {
  @IsString() @MaxLength(80) buyerName!: string;
  @IsString() @MaxLength(20) buyerPhone!: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(50) quantity!: number;
  /** Position partagée par le navigateur, ou repère choisi dans la liste */
  @IsOptional() @Type(() => Number) @IsLatitude() lat?: number;
  @IsOptional() @Type(() => Number) @IsLongitude() lng?: number;
  @IsOptional() @IsUUID() landmarkId?: string;
  @IsOptional() @IsString() @MaxLength(300) landmark?: string;
  @IsOptional() @IsString() @MaxLength(200) address?: string;
}

export class CatalogOrderDto {
  @IsUUID() itemId!: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(20) quantity!: number;
  @Type(() => Number) @IsLatitude() dropoffLat!: number;
  @Type(() => Number) @IsLongitude() dropoffLng!: number;
  @IsOptional() @IsString() @MaxLength(200) dropoffAddress?: string;
  @IsOptional() @IsString() @MaxLength(300) dropoffLandmark?: string;
  /** Moyen de paiement de la course ; la marchandise est réglée au livreur à la remise */
  @IsOptional() @IsIn(Object.values(PaymentMethod)) paymentMethod?: PaymentMethod;
  /** Gaz : je rends ma bouteille vide au livreur */
  @IsOptional() @IsBoolean() emptyReturn?: boolean;
}

/** « 25000 », « XOF » → « 25 000 FCFA » (affichage lisible sur la page de commande) */
const money = (n: number, currency: string) =>
  `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ${currency === 'XOF' || currency === 'XAF' ? 'FCFA' : currency}`;

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * Commerce de proximité :
 * - liens de vente : le commerçant publie un lien sur WhatsApp, l'acheteur commande sans application,
 *   le livreur encaisse (paiement à la livraison) et le commerçant est crédité ;
 * - catalogue du quotidien (gaz, eau) livré depuis un dépôt, marchandise encaissée pour le dépôt.
 */
@Injectable()
export class CommerceService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly tenants: TenantsService,
    private readonly rides: RidesService,
    private readonly notifications: NotificationsService,
    private readonly rt: RealtimeGateway,
    private readonly partners: PartnersService,
  ) {}

  private async feature(tenantId: string, key: 'saleLinks' | 'catalog') {
    const t = await this.tenants.byId(tenantId);
    if (!TenantsService.features(t)[key]) throw new BadRequestException('Service non disponible');
    return t;
  }

  // ------------------------------------------------------------ liens
  async createLink(user: AuthUser, dto: SaleLinkDto) {
    await this.feature(user.tenantId!, 'saleLinks');
    const count = await this.ds.getRepository(SaleLink).count({ where: { merchantId: user.sub, active: true } });
    if (count >= 200) throw new BadRequestException('200 liens actifs maximum');
    return this.ds.getRepository(SaleLink).save({ ...dto, tenantId: user.tenantId!, merchantId: user.sub, code: randomToken(6).replace(/[-_]/g, 'x').slice(0, 8) });
  }

  async updateLink(user: AuthUser, id: string, dto: Partial<SaleLinkDto>) {
    const link = await this.ds.getRepository(SaleLink).findOneBy({ id, merchantId: user.sub });
    if (!link) throw new NotFoundException();
    await this.ds.getRepository(SaleLink).update({ id }, dto);
    return this.ds.getRepository(SaleLink).findOneByOrFail({ id });
  }

  async myLinks(user: AuthUser) {
    const tenant = await this.tenants.byId(user.tenantId!);
    const links = await this.ds.getRepository(SaleLink).find({ where: { merchantId: user.sub }, order: { createdAt: 'DESC' } });
    const base = process.env.PUBLIC_URL ?? 'http://localhost:3000';
    return links.map((l) => ({
      ...l,
      url: `${base}/s/${l.code}`,
      whatsappText: `${l.title} — ${l.price} ${tenant.currency}. Commandez et payez à la livraison : ${base}/s/${l.code}`,
    }));
  }

  async myOrders(user: AuthUser, status?: string) {
    const orders = await this.ds.getRepository(SaleOrder).find({
      where: { merchantId: user.sub, ...(status && { status }) },
      order: { createdAt: 'DESC' },
      take: 100,
    });
    const rides = orders.some((o) => o.rideId) ? await this.ds.getRepository(Ride).find({ where: { id: In(orders.filter((o) => o.rideId).map((o) => o.rideId!)) } }) : [];
    return orders.map((o) => ({ ...o, rideStatus: rides.find((r) => r.id === o.rideId)?.status ?? null }));
  }

  /** Données publiques d'un lien (aucune donnée du commerçant au-delà du nécessaire) */
  async publicLink(code: string) {
    const link = await this.ds.getRepository(SaleLink).findOneBy({ code, active: true });
    if (!link) throw new NotFoundException('Ce lien n’est plus actif');
    const tenant = await this.feature(link.tenantId, 'saleLinks');
    const merchant = await this.ds.getRepository(User).findOneBy({ id: link.merchantId });
    const landmarks = await this.ds.getRepository(Landmark).find({ where: { tenantId: tenant.id, active: true }, order: { sortOrder: 'ASC', name: 'ASC' }, take: 80 });
    return {
      code: link.code, title: link.title, description: link.description, price: link.price, imageUrl: link.imageUrl,
      deliveryFee: link.buyerPaysDelivery ? link.deliveryFee : 0, inStock: link.stock == null || link.stock > 0,
      currency: tenant.currency, brand: tenant.branding.appName, color: tenant.branding.primaryColor, seller: merchant?.firstName || 'Vendeur',
      cash: PaymentsService.cashAllowed(tenant),
      phonePrefix: tenant.phonePrefix, landmarks: landmarks.map((l) => ({ id: l.id, name: l.name })),
    };
  }

  async publicOrder(code: string, dto: PublicOrderDto) {
    const link = await this.ds.getRepository(SaleLink).findOneBy({ code, active: true });
    if (!link) throw new NotFoundException('Ce lien n’est plus actif');
    const tenant = await this.feature(link.tenantId, 'saleLinks');
    let phone: string;
    try {
      phone = normalizePhone(dto.buyerPhone, tenant.phonePrefix);
    } catch {
      throw new BadRequestException('Numéro de téléphone invalide');
    }
    let lat = dto.lat, lng = dto.lng;
    let address = dto.address;
    if (dto.landmarkId) {
      const lm = await this.ds.getRepository(Landmark).findOneBy({ id: dto.landmarkId, tenantId: tenant.id });
      if (!lm) throw new BadRequestException('Quartier inconnu');
      if (lat == null) ({ lat, lng } = lm);
      address = address || lm.name;
    }
    if (lat == null || lng == null) throw new BadRequestException({ message: 'Partagez votre position ou choisissez votre quartier', code: 'LOCATION_REQUIRED' });
    // anti-abus : 3 commandes en attente maximum par acheteur et par lien
    const pending = await this.ds.getRepository(SaleOrder).count({ where: { linkId: link.id, buyerPhone: phone, status: 'pending' } });
    if (pending >= 3) throw new BadRequestException('Vous avez déjà des commandes en attente pour cet article');
    // commande sans compte : rythme borné par lien (SMS envoyés, livreurs déplacés)
    const lastHour = await this.ds.getRepository(SaleOrder).count({ where: { linkId: link.id, createdAt: MoreThan(new Date(Date.now() - 3600_000)) } });
    if (lastHour >= 30) throw new BadRequestException('Trop de commandes en peu de temps sur ce lien : réessayez plus tard');
    const goods = link.price * dto.quantity;
    const deliveryFee = link.buyerPaysDelivery ? link.deliveryFee : 0;
    if (goods + deliveryFee > 5_000_000) throw new BadRequestException('Montant trop élevé pour un paiement à la livraison');
    const order = await this.ds.transaction(async (m) => {
      if (link.stock != null) {
        const res = await m.createQueryBuilder().update(SaleLink).set({ stock: () => `"stock" - ${dto.quantity}` })
          .where('id = :id AND stock >= :q', { id: link.id, q: dto.quantity }).execute();
        if (!res.affected) throw new BadRequestException({ message: 'Stock insuffisant', code: 'OUT_OF_STOCK' });
      }
      await m.increment(SaleLink, { id: link.id }, 'ordersCount', 1);
      return m.save(m.create(SaleOrder, {
        tenantId: tenant.id, linkId: link.id, merchantId: link.merchantId, buyerName: dto.buyerName.trim(), buyerPhone: phone,
        dropoffLat: lat, dropoffLng: lng, dropoffAddress: address ?? null, landmark: dto.landmark?.trim() || null,
        quantity: dto.quantity, goodsAmount: goods, deliveryFee, codAmount: goods + deliveryFee,
      }));
    });
    this.rt.toUser(link.merchantId, 'sale:order', { orderId: order.id });
    this.partners.emit(link.merchantId, 'sale_order.created', { orderId: order.id, linkCode: link.code, quantity: order.quantity, codAmount: order.codAmount, currency: tenant.currency });
    const merchant = await this.ds.getRepository(User).findOneBy({ id: link.merchantId });
    await this.notifications.push(merchant?.pushToken, 'Nouvelle commande', 'Une commande vous attend : ouvrez l’app pour la voir', { orderId: order.id });
    if (link.autoDispatch) await this.dispatchOrder({ sub: link.merchantId, role: UserRole.PASSENGER, tenantId: tenant.id }, order.id).catch(() => undefined);
    await this.notifications.sendSms(phone, `${tenant.branding.appName} : commande reçue (${link.title} × ${order.quantity}). ${PaymentsService.cashAllowed(tenant) ? `Vous paierez ${order.codAmount} ${tenant.currency} au livreur ou par mobile money.` : `Vous paierez ${order.codAmount} ${tenant.currency} par mobile money avec le lien reçu à l’envoi du colis.`}`).catch(() => undefined);
    return { orderId: order.id, codAmount: order.codAmount, currency: tenant.currency };
  }

  /** Le commerçant confirme : une livraison avec paiement à la livraison part chercher le colis */
  async dispatchOrder(user: AuthUser, orderId: string) {
    const order = await this.ds.getRepository(SaleOrder).findOneBy({ id: orderId, merchantId: user.sub });
    if (!order) throw new NotFoundException();
    if (order.status !== 'pending') throw new BadRequestException('Commande déjà traitée');
    const link = await this.ds.getRepository(SaleLink).findOneByOrFail({ id: order.linkId });
    const trip = { pickupLat: link.pickupLat, pickupLng: link.pickupLng, dropoffLat: order.dropoffLat, dropoffLng: order.dropoffLng, serviceType: 'delivery' as const };
    const q = await this.rides.quote(user, trip as any);
    const cheapest = [...q.quotes].sort((a, b) => a.fare - b.fare)[0];
    if (!cheapest) throw new BadRequestException('Aucun livreur disponible pour ce trajet');
    const ride: any = await this.rides.create(user, {
      ...trip,
      vehicleClassCode: cheapest.vehicleClassCode,
      // le commerçant règle la course : espèces si la marque les accepte, sinon son mobile money
      paymentMethod: PaymentsService.defaultMethod(await this.ds.getRepository(Tenant).findOneByOrFail({ id: link.tenantId })),
      pickupAddress: link.pickupAddress ?? undefined,
      dropoffAddress: order.dropoffAddress ?? undefined,
      dropoffLandmark: order.landmark ?? undefined,
      recipientName: order.buyerName,
      recipientPhone: order.buyerPhone,
      packageDescription: `${link.title} × ${order.quantity}`,
      codAmount: order.codAmount,
    } as any, { source: 'link', allowConcurrent: true });
    const res = await this.ds.getRepository(SaleOrder).update({ id: order.id, status: 'pending' }, { status: 'dispatched', rideId: ride.id });
    if (!res.affected) throw new BadRequestException('Commande déjà traitée');
    return { orderId: order.id, rideId: ride.id, fare: ride.estimatedFare };
  }

  async cancelOrder(user: AuthUser, orderId: string) {
    const order = await this.ds.getRepository(SaleOrder).findOneBy({ id: orderId, merchantId: user.sub });
    if (!order) throw new NotFoundException();
    if (order.status !== 'pending') throw new BadRequestException('Annulez la course depuis son suivi');
    await this.ds.getRepository(SaleOrder).update({ id: order.id }, { status: 'cancelled' });
    const link = await this.ds.getRepository(SaleLink).findOneBy({ id: order.linkId });
    if (link?.stock != null) await this.ds.getRepository(SaleLink).increment({ id: link.id }, 'stock', order.quantity);
    return { cancelled: true };
  }

  // ---------------------------------------------------------- catalogue
  async catalog(user: AuthUser, category?: string) {
    await this.feature(user.tenantId!, 'catalog');
    return this.ds.getRepository(CatalogItem).find({
      where: { tenantId: user.tenantId!, active: true, ...(category && { category }) },
      order: { category: 'ASC', sortOrder: 'ASC', unitPrice: 'ASC' },
    });
  }

  async catalogOrder(user: AuthUser, dto: CatalogOrderDto) {
    const tenant = await this.feature(user.tenantId!, 'catalog');
    const item = await this.ds.getRepository(CatalogItem).findOneBy({ id: dto.itemId, tenantId: tenant.id, active: true });
    if (!item) throw new NotFoundException('Article indisponible');
    if (!item.vendorUserId) throw new BadRequestException('Dépôt non configuré pour cet article');
    if (item.stock != null && item.stock < dto.quantity) throw new BadRequestException({ message: 'Stock insuffisant', code: 'OUT_OF_STOCK' });
    const me = await this.ds.getRepository(User).findOneByOrFail({ id: user.sub });
    const trip = { pickupLat: item.pickupLat, pickupLng: item.pickupLng, dropoffLat: dto.dropoffLat, dropoffLng: dto.dropoffLng, serviceType: 'delivery' as const };
    const q = await this.rides.quote(user, trip as any);
    const cheapest = [...q.quotes].sort((a, b) => a.fare - b.fare)[0];
    if (!cheapest) throw new BadRequestException('Aucun livreur disponible pour ce trajet');
    const goods = item.unitPrice * dto.quantity;
    const ride: any = await this.rides.create(user, {
      ...trip,
      vehicleClassCode: cheapest.vehicleClassCode,
      paymentMethod: dto.paymentMethod ?? PaymentsService.defaultMethod(await this.ds.getRepository(Tenant).findOneByOrFail({ id: user.tenantId! })),
      pickupAddress: `${item.vendorName || 'Dépôt'}${item.pickupAddress ? ` — ${item.pickupAddress}` : ''}`,
      dropoffAddress: dto.dropoffAddress,
      dropoffLandmark: dto.dropoffLandmark,
      recipientName: me.firstName || 'Client',
      recipientPhone: me.phone,
      packageDescription: `${item.name} × ${dto.quantity}${item.requiresEmptyReturn && dto.emptyReturn !== false ? ' (récupérer la bouteille vide)' : ''}`,
      codAmount: goods,
    } as any, { source: 'catalog', merchantId: item.vendorUserId });
    if (item.stock != null) await this.ds.getRepository(CatalogItem).decrement({ id: item.id }, 'stock', dto.quantity);
    return { ride, goodsAmount: goods };
  }
}

@ApiTags('commerce')
@ApiBearerAuth()
@Controller()
export class CommerceController {
  constructor(private readonly svc: CommerceService) {}

  @Get('me/sale-links') links(@CurrentUser() u: AuthUser) {
    return this.svc.myLinks(u);
  }
  @Post('me/sale-links') createLink(@CurrentUser() u: AuthUser, @Body() dto: SaleLinkDto) {
    return this.svc.createLink(u, dto);
  }
  @Patch('me/sale-links/:id') updateLink(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateSaleLinkDto) {
    return this.svc.updateLink(u, id, dto);
  }
  @Get('me/sale-orders') orders(@CurrentUser() u: AuthUser, @Query('status') status?: string) {
    return this.svc.myOrders(u, status);
  }
  @Post('me/sale-orders/:id/dispatch') dispatch(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.dispatchOrder(u, id);
  }
  @Post('me/sale-orders/:id/cancel') cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.cancelOrder(u, id);
  }
  @Public() @Get('public/links/:code') publicLink(@Param('code') code: string) {
    return this.svc.publicLink(code);
  }
  @Public() @Post('public/links/:code/orders') publicOrder(@Param('code') code: string, @Body() dto: PublicOrderDto) {
    return this.svc.publicOrder(code, dto);
  }
  @Roles(UserRole.PASSENGER) @Get('catalog') catalog(@CurrentUser() u: AuthUser, @Query('category') category?: string) {
    return this.svc.catalog(u, category);
  }
  @Roles(UserRole.PASSENGER) @Post('catalog/orders') catalogOrder(@CurrentUser() u: AuthUser, @Body() dto: CatalogOrderDto) {
    return this.svc.catalogOrder(u, dto);
  }
}

/** Page publique de commande ouverte depuis WhatsApp : légère, sans application, fonctionne en 3G */
@Controller('s')
export class SaleLinkPageController {
  constructor(private readonly svc: CommerceService) {}
  @Public() @Get(':code') @Header('Content-Type', 'text/html; charset=utf-8') @Header('Cache-Control', 'no-store')
  async page(@Param('code') code: string) {
    let l: Awaited<ReturnType<CommerceService['publicLink']>>;
    try {
      l = await this.svc.publicLink(code);
    } catch {
      return '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><p style="font-family:sans-serif;padding:24px">Ce lien n’est plus actif.</p>';
    }
    const opts = l.landmarks.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
    return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(l.title)} — ${esc(l.brand)}</title>
<meta property="og:title" content="${esc(l.title)} — ${esc(money(l.price, l.currency))}"><meta property="og:description" content="Paiement à la livraison">
${l.imageUrl ? `<meta property="og:image" content="${esc(l.imageUrl)}">` : ''}
<style>body{font-family:system-ui,sans-serif;margin:0;background:#f5f5f4;color:#1c1917}main{max-width:480px;margin:auto;padding:18px}
.card{background:#fff;border-radius:16px;padding:18px;margin-bottom:14px;box-shadow:0 1px 3px #0001}h1{font-size:22px;margin:4px 0}
.price{font-size:26px;font-weight:800;color:${esc(l.color)}}label{display:block;font-size:13px;margin-top:12px;color:#57534e}
input,select,textarea{width:100%;box-sizing:border-box;padding:12px;border:1px solid #d6d3d1;border-radius:10px;font:inherit;font-size:16px;margin-top:4px;background:#fff}
button{width:100%;padding:14px;border:0;border-radius:12px;background:${esc(l.color)};color:#fff;font:inherit;font-size:17px;font-weight:700;margin-top:16px}
.muted{color:#78716c;font-size:13px}.ok{background:#dcfce7;padding:14px;border-radius:12px}.err{color:#b91c1c}img{width:100%;border-radius:12px}</style></head>
<body><main><div class="card">${l.imageUrl ? `<img src="${esc(l.imageUrl)}" alt="">` : ''}<div class="muted">${esc(l.seller)} · ${esc(l.brand)}</div>
<h1>${esc(l.title)}</h1><div class="price">${esc(money(l.price, l.currency))}</div>${l.description ? `<p>${esc(l.description)}</p>` : ''}
<p class="muted">${l.cash ? '💵 Vous payez à la livraison, en main propre au livreur ou par mobile money' : '📱 Vous payez à la livraison par mobile money, avec le lien reçu par SMS'}${l.deliveryFee ? ` (livraison ${esc(money(l.deliveryFee, l.currency))})` : ''}.</p></div>
${l.inStock ? `<form class="card" id="f"><label>Votre nom<input name="buyerName" required maxlength="80"></label>
<label>Votre téléphone<input name="buyerPhone" type="tel" required placeholder="${esc(l.phonePrefix)} …"></label>
<label>Quantité<input name="quantity" type="number" min="1" max="50" value="1" required></label>
<label>Votre quartier<select name="landmarkId"><option value="">— choisir —</option>${opts}</select></label>
<button type="button" id="geo" style="background:#44403c">📍 Partager ma position exacte</button><div id="pos" class="muted"></div>
<label>Repère pour le livreur<textarea name="landmark" rows="2" maxlength="300" placeholder="Ex. derrière la mosquée, portail vert"></textarea></label>
<button>Commander</button><p id="msg"></p></form>` : '<div class="card">Article épuisé pour le moment.</div>'}
</main><script>
const f=document.getElementById('f');let lat=null,lng=null;
document.getElementById('geo')?.addEventListener('click',()=>{navigator.geolocation.getCurrentPosition(p=>{lat=p.coords.latitude;lng=p.coords.longitude;document.getElementById('pos').textContent='Position enregistrée ✔'},()=>{document.getElementById('pos').textContent='Position refusée : choisissez votre quartier'},{enableHighAccuracy:true,timeout:15000})});
f?.addEventListener('submit',async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(f));d.quantity=Number(d.quantity);if(!d.landmarkId)delete d.landmarkId;if(lat!=null){d.lat=lat;d.lng=lng}
const m=document.getElementById('msg');m.textContent='Envoi…';m.className='';
try{const r=await fetch('/api/v1/public/links/${esc(l.code)}/orders',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)});const j=await r.json();
if(!r.ok)throw new Error(j.message||'Erreur');f.outerHTML='<div class="card ok">✔ Commande envoyée ! Vous paierez <b>'+String(j.codAmount).replace(/\\B(?=(\\d{3})+(?!\\d))/g,' ')+' '+(j.currency==='XOF'?'FCFA':j.currency)+'</b> au livreur. Vous recevrez un SMS avec le code de livraison.</div>'}
catch(err){m.textContent=err.message;m.className='err'}});
</script></body></html>`;
  }
}

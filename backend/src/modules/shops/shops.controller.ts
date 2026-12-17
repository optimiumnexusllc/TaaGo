import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser, Roles, Permissions } from '../../common/auth';
import { UserRole } from '../../database/entities';
import {
  AcceptDto,
  AdminShopDto,
  CartDto,
  OwnerShopDto,
  PauseDto,
  PlaceOrderDto,
  ProductDto,
  RejectDto,
  UpdateAdminShopDto,
  UpdateProductDto,
  VitrineQueryDto,
} from './shops.dto';
import { ShopsService } from './shops.service';

/** Vitrine et commandes du client */
@ApiTags('vitrine')
@ApiBearerAuth()
@Roles(UserRole.PASSENGER)
@Controller()
export class ShopsController {
  constructor(private readonly svc: ShopsService) {}

  @Get('shops') list(@CurrentUser() u: AuthUser, @Query() q: VitrineQueryDto) {
    return this.svc.vitrine(u, q);
  }
  @Get('shops/:id') detail(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.shopDetail(u, id);
  }
  @Post('shop-orders/quote') quote(@CurrentUser() u: AuthUser, @Body() dto: CartDto) {
    return this.svc.quote(u, dto);
  }
  @Post('shop-orders') place(@CurrentUser() u: AuthUser, @Body() dto: PlaceOrderDto) {
    return this.svc.placeOrder(u, dto);
  }
  @Get('me/shop-orders') mine(@CurrentUser() u: AuthUser) {
    return this.svc.myOrders(u);
  }
  @Post('me/shop-orders/:id/cancel') cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.cancelByCustomer(u, id);
  }
}

/** Espace du commerce : réglages, menu, commandes reçues (un chauffeur peut aussi tenir un commerce) */
@ApiTags('mon commerce')
@ApiBearerAuth()
@Roles(UserRole.PASSENGER, UserRole.DRIVER)
@Controller('me/shops')
export class MyShopsController {
  constructor(private readonly svc: ShopsService) {}

  @Get() shops(@CurrentUser() u: AuthUser) {
    return this.svc.myShops(u);
  }
  @Patch(':id') update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: OwnerShopDto) {
    return this.svc.updateMyShop(u, id, dto);
  }
  @Post(':id/pause') pause(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PauseDto) {
    return this.svc.pause(u, id, dto.minutes);
  }
  @Get(':id/products') products(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.myProducts(u, id);
  }
  @Post(':id/products') createProduct(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ProductDto) {
    return this.svc.myCreateProduct(u, id, dto);
  }
  @Patch('products/:pid') updateProduct(@CurrentUser() u: AuthUser, @Param('pid', ParseUUIDPipe) pid: string, @Body() dto: UpdateProductDto) {
    return this.svc.myUpdateProduct(u, pid, dto);
  }
  @Delete('products/:pid') deleteProduct(@CurrentUser() u: AuthUser, @Param('pid', ParseUUIDPipe) pid: string) {
    return this.svc.myDeleteProduct(u, pid);
  }
  @Get(':id/orders') orders(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('status') status?: string) {
    return this.svc.shopOrders(u, id, status);
  }
  @Post('orders/:oid/accept') accept(@CurrentUser() u: AuthUser, @Param('oid', ParseUUIDPipe) oid: string, @Body() dto: AcceptDto) {
    return this.svc.accept(u, oid, dto.prepMinutes);
  }
  @Post('orders/:oid/reject') reject(@CurrentUser() u: AuthUser, @Param('oid', ParseUUIDPipe) oid: string, @Body() dto: RejectDto) {
    return this.svc.reject(u, oid, dto.reason);
  }
  @Post('orders/:oid/ready') ready(@CurrentUser() u: AuthUser, @Param('oid', ParseUUIDPipe) oid: string) {
    return this.svc.ready(u, oid);
  }
}

/** Back-office : l'équipe de la marque crée, active, suspend les commerces et corrige les menus */
@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin')
export class AdminShopsController {
  constructor(private readonly svc: ShopsService) {}

  @Roles(UserRole.ADMIN, UserRole.SUPPORT) @Permissions('shops.read') @Get('shops')
  list(@CurrentUser() u: AuthUser, @Query('tenantId') tenantId?: string, @Query('kind') kind?: string, @Query('status') status?: string) {
    return this.svc.adminList(u, { tenantId, kind, status });
  }
  @Roles(UserRole.ADMIN) @Permissions('shops.manage') @Post('shops') create(@CurrentUser() u: AuthUser, @Body() dto: AdminShopDto) {
    return this.svc.adminCreate(u, dto);
  }
  @Roles(UserRole.ADMIN) @Permissions('shops.manage') @Patch('shops/:id') update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAdminShopDto) {
    return this.svc.adminUpdate(u, id, dto);
  }
  @Roles(UserRole.ADMIN, UserRole.SUPPORT) @Permissions('shops.read') @Get('shops/:id/products') products(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.adminProducts(u, id);
  }
  @Roles(UserRole.ADMIN) @Permissions('shops.manage') @Post('shops/:id/products') createProduct(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ProductDto) {
    return this.svc.adminCreateProduct(u, id, dto);
  }
  @Roles(UserRole.ADMIN) @Permissions('shops.manage') @Patch('shop-products/:pid') updateProduct(@CurrentUser() u: AuthUser, @Param('pid', ParseUUIDPipe) pid: string, @Body() dto: UpdateProductDto) {
    return this.svc.adminUpdateProduct(u, pid, dto);
  }
  @Roles(UserRole.ADMIN) @Permissions('shops.manage') @Delete('shop-products/:pid') deleteProduct(@CurrentUser() u: AuthUser, @Param('pid', ParseUUIDPipe) pid: string) {
    return this.svc.adminDeleteProduct(u, pid);
  }
  @Roles(UserRole.ADMIN) @Permissions('shops.manage') @Post('shop-orders/:id/cancel') cancelOrder(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RejectDto) {
    return this.svc.adminCancelOrder(u, id, dto.reason);
  }
  @Roles(UserRole.ADMIN, UserRole.SUPPORT) @Permissions('shops.read') @Get('shop-orders')
  orders(@CurrentUser() u: AuthUser, @Query('tenantId') tenantId?: string, @Query('shopId') shopId?: string, @Query('status') status?: string) {
    return this.svc.adminOrders(u, { tenantId, shopId, status });
  }
}

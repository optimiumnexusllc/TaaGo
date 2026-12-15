import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser, Roles } from '../../common/auth';
import { PaymentMethod, UserRole } from '../../database/entities';
import { AmountDto, DocumentsDto, DriverOnboardingDto, LocationDto, OnlineDto } from './drivers.dto';
import { DriversService } from './drivers.service';

@ApiTags('driver')
@ApiBearerAuth()
@Roles(UserRole.DRIVER)
@Controller('driver')
export class DriversController {
  constructor(private readonly drivers: DriversService) {}

  /** Mon dossier : étapes faites et manquantes (app chauffeur) */
  @Get('me/checklist') checklist(@CurrentUser() u: AuthUser) {
    return this.drivers.checklist(u);
  }
  /** Ma priorité : points qui font passer en premier pour les commandes, et comment en gagner */
  @Get('me/priority') priority(@CurrentUser() u: AuthUser) {
    return this.drivers.priority(u);
  }
  @Get('me') me(@CurrentUser() u: AuthUser) {
    return this.drivers.me(u);
  }
  @Patch('me') onboarding(@CurrentUser() u: AuthUser, @Body() dto: DriverOnboardingDto) {
    return this.drivers.onboarding(u, dto);
  }
  @Put('documents') documents(@CurrentUser() u: AuthUser, @Body() dto: DocumentsDto) {
    return this.drivers.addDocuments(u, dto.documents);
  }
  @Post('online') online(@CurrentUser() u: AuthUser, @Body() dto: OnlineDto) {
    return this.drivers.goOnline(u, dto.lat, dto.lng);
  }
  @Post('offline') offline(@CurrentUser() u: AuthUser) {
    return this.drivers.goOffline(u);
  }
  /** Repli HTTP si le WebSocket est coupé (réseau mobile instable) */
  @Post('location') location(@CurrentUser() u: AuthUser, @Body() dto: LocationDto) {
    return this.drivers.location(u, dto.lat, dto.lng, dto.heading);
  }
  @Get('wallet') wallet(@CurrentUser() u: AuthUser) {
    return this.drivers.walletSummary(u);
  }
  @Post('wallet/topup') topup(@CurrentUser() u: AuthUser, @Body() dto: AmountDto) {
    return this.drivers.topup(u, dto.amount, dto.method ?? PaymentMethod.ORANGE_MONEY);
  }
  @Post('wallet/payout') payout(@CurrentUser() u: AuthUser, @Body() dto: AmountDto) {
    return this.drivers.payout(u, dto.amount);
  }
  @Post('destination') destination(@CurrentUser() u: AuthUser, @Body() dto: OnlineDto) {
    return this.drivers.setDestination(u, dto.lat, dto.lng);
  }
  @Delete('destination') clearDestination(@CurrentUser() u: AuthUser) {
    return this.drivers.clearDestination(u);
  }
  @Get('plans') plans(@CurrentUser() u: AuthUser) {
    return this.drivers.plans(u);
  }
  @Post('plans/:id/buy') buy(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.drivers.buyPlan(u, id);
  }
  @Get('incentives') incentives(@CurrentUser() u: AuthUser) {
    return this.drivers.incentives(u);
  }
  @Get('earnings') earnings(@CurrentUser() u: AuthUser, @Query('days') days?: string) {
    return this.drivers.earnings(u, Math.min(Number(days) || 7, 90));
  }
}

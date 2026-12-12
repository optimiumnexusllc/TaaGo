import { Body, Controller, Get, Global, Module, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsInt, IsString, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { AuthUser, CurrentUser, Roles, scopeTenant } from '../../common/auth';
import { UserRole } from '../../database/entities';
import { MerchantService } from './merchant.service';

class PayoutDto {
  @Type(() => Number) @IsInt() @Min(1000) @Max(50_000_000) amount!: number;
  @IsString() method!: string;
  @IsString() phone!: string;
}

@ApiTags('merchant')
@ApiBearerAuth()
@Controller()
class MerchantController {
  constructor(private readonly merchant: MerchantService) {}
  @Get('me/merchant') summary(@CurrentUser() u: AuthUser) {
    return this.merchant.summary(u);
  }
  @Get('me/merchant/advance') advanceQuote(@CurrentUser() u: AuthUser) {
    return this.merchant.advanceQuote(u);
  }
  @Post('me/merchant/advance') advance(@CurrentUser() u: AuthUser, @Body() body: { amount?: number }) {
    return this.merchant.requestAdvance(u, body?.amount ? Number(body.amount) : undefined);
  }
  @Post('me/merchant/payouts') payout(@CurrentUser() u: AuthUser, @Body() dto: PayoutDto) {
    return this.merchant.requestPayout(u, dto);
  }
  @Roles(UserRole.ADMIN, UserRole.SUPPORT) @Get('admin/merchant-payouts') list(@CurrentUser() u: AuthUser, @Query('status') status?: string, @Query('tenantId') t?: string) {
    return this.merchant.list(scopeTenant(u, t), status);
  }
  @Roles(UserRole.ADMIN) @Post('admin/merchant-payouts/:id') process(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: any) {
    return this.merchant.process(u, id, body);
  }
}

/** Paiement à la livraison (contre-remboursement) et soldes commerçants */
@Global()
@Module({ controllers: [MerchantController], providers: [MerchantService], exports: [MerchantService] })
export class MerchantModule {}

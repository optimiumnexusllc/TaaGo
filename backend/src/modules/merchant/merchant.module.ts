import { Body, Controller, Get, Global, Module, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsInt, IsString, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { AuthUser, CurrentUser, Roles, scopeTenant, Permissions } from '../../common/auth';
import { UserRole } from '../../database/entities';
import { PaymentsModule } from '../payments/payments.module';
import { MerchantService } from './merchant.service';
import { CodApiController, CodPageController } from './cod-page.controller';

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
  /** Le livreur renvoie au destinataire le lien de paiement mobile money du colis */
  @Roles(UserRole.DRIVER) @Post('rides/:id/cod-link') codLink(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.merchant.resendCodLink(u, id);
  }
  @Roles(UserRole.ADMIN, UserRole.SUPPORT) @Permissions('payouts.read') @Get('admin/merchant-payouts') list(@CurrentUser() u: AuthUser, @Query('status') status?: string, @Query('tenantId') t?: string) {
    return this.merchant.list(scopeTenant(u, t), status);
  }
  /** Relance l'envoi automatique (y compris au-delà du plafond : c'est la décision de l'équipe) */
  @Roles(UserRole.ADMIN) @Permissions('payouts.process') @Post('admin/merchant-payouts/:id/retry') retry(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.merchant.retry(u, id);
  }
  @Roles(UserRole.ADMIN) @Permissions('payouts.process') @Post('admin/merchant-payouts/:id') process(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: any) {
    return this.merchant.process(u, id, body);
  }
}

/** Paiement à la livraison (contre-remboursement) et soldes commerçants */
@Global()
@Module({ imports: [PaymentsModule], controllers: [MerchantController, CodApiController, CodPageController], providers: [MerchantService], exports: [MerchantService] })
export class MerchantModule {}

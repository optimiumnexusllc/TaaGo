import { Body, Controller, Delete, ForbiddenException, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsLatitude, IsLongitude, IsObject, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { AuthUser, CurrentUser, Roles, scopeTenant, Permissions } from '../../common/auth';
import { PARTNER_KINDS, PartnerApplication, PartnerKind, PartnerWebhook, UserRole, WEBHOOK_EVENTS, WebhookEvent } from '../../database/entities';
import { PARTNER_LABELS, PartnersService } from './partners.service';

const NAME_MIN = 2;
const NAME_MAX = 120;
const ADDRESS_MAX = 200;
const NOTE_MAX = 300;
const URL_MAX = 300;

export class ApplyDto {
  @IsIn(PARTNER_KINDS) readonly kind!: PartnerKind;
  @IsString() @MinLength(NAME_MIN) @MaxLength(NAME_MAX) readonly businessName!: string;
  @IsOptional() @IsString() @MaxLength(NAME_MAX) readonly contactName?: string;
  @IsOptional() @IsUUID() readonly cityId?: string;
  @IsOptional() @IsString() @MaxLength(ADDRESS_MAX) readonly address?: string;
  @IsOptional() @Type(() => Number) @IsLatitude() readonly lat?: number;
  @IsOptional() @Type(() => Number) @IsLongitude() readonly lng?: number;
  @IsOptional() @IsObject() readonly details?: Record<string, string | number | boolean>;
}

export class DecisionDto {
  @IsIn(['approved', 'rejected']) readonly decision!: 'approved' | 'rejected';
  @IsOptional() @IsString() @MaxLength(NOTE_MAX) readonly note?: string;
  @IsOptional() @IsInt() readonly feePerParcel?: number;
  @IsOptional() @IsInt() readonly shareBps?: number;
}

export class WebhookDto {
  @IsString() @MaxLength(URL_MAX) readonly url!: string;
  @IsArray() @ArrayMaxSize(WEBHOOK_EVENTS.length) @IsIn(WEBHOOK_EVENTS, { each: true }) readonly events!: WebhookEvent[];
}

/** Côté partenaire (app passager ou chauffeur) : candidater, suivre sa candidature, brancher son système */
@ApiTags('partners')
@ApiBearerAuth()
@Roles(UserRole.PASSENGER, UserRole.DRIVER)
@Controller('me')
export class PartnerSelfController {
  constructor(private readonly partners: PartnersService) {}

  /** Types proposés, avec leur libellé (formulaire « Devenir partenaire ») */
  @Get('partner-kinds') kinds(): { kind: PartnerKind; label: string }[] {
    return PARTNER_KINDS.map((kind) => ({ kind, label: PARTNER_LABELS[kind] }));
  }

  @Post('partner-applications') apply(@CurrentUser() u: AuthUser, @Body() dto: ApplyDto): Promise<PartnerApplication> {
    return this.partners.apply(u, dto);
  }

  @Get('partner-applications') mine(@CurrentUser() u: AuthUser): Promise<PartnerApplication[]> {
    return this.partners.mine(u);
  }

  @Get('webhook') getWebhook(@CurrentUser() u: AuthUser): ReturnType<PartnersService['getWebhook']> {
    return this.partners.getWebhook(u);
  }

  /** Le secret de signature n'est renvoyé qu'ici, une seule fois */
  @Put('webhook') setWebhook(@CurrentUser() u: AuthUser, @Body() dto: WebhookDto): ReturnType<PartnersService['setWebhook']> {
    return this.partners.setWebhook(u, dto.url, dto.events);
  }

  @Delete('webhook') deleteWebhook(@CurrentUser() u: AuthUser): ReturnType<PartnersService['deleteWebhook']> {
    return this.partners.deleteWebhook(u);
  }

  @Post('webhook/test') testWebhook(@CurrentUser() u: AuthUser): ReturnType<PartnersService['testWebhook']> {
    return this.partners.testWebhook(u);
  }
}

/** Back-office : examen des candidatures */
@ApiTags('admin')
@ApiBearerAuth()
@Roles(UserRole.ADMIN, UserRole.SUPPORT, UserRole.SUPERADMIN)
@Controller('admin/partner-applications')
export class PartnerAdminController {
  constructor(private readonly partners: PartnersService) {}

  @Permissions('partners.read') @Get() list(@CurrentUser() u: AuthUser, @Query('status') status?: string, @Query('tenantId') tid?: string): ReturnType<PartnersService['list']> {
    return this.partners.list(scopeTenant(u, tid) ?? undefined, status);
  }

  @Permissions('partners.decide') @Post(':id/decision') decide(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecisionDto): Promise<PartnerApplication> {
    if (u.role === UserRole.SUPPORT) throw new ForbiddenException('Accès en lecture seule');
    return this.partners.decide(u, id, dto);
  }
}

export type { PartnerWebhook };

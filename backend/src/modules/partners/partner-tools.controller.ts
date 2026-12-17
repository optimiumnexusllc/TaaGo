import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { assertTenantAccess, AuthUser, CurrentUser, Roles, scopeTenant, Permissions } from '../../common/auth';
import { LeaseContract, PARTNER_KINDS, Prospect, PROSPECT_STATUSES, UserRole, VehicleOffer, VehicleOfferRequest } from '../../database/entities';
import { ImportReport, InviteResult, PartnerToolsService } from './partner-tools.service';

const CODE_INPUT_MAX = 20;
const NAME_MAX = 120;
const TEXT_MAX = 60;
const NOTES_MAX = 1000;
const NOTE_MAX = 300;
const IMPORT_MAX = 500;
const BULK_MAX = 100;
/** Longueur de la colonne des plaques des contrats */
const PLATE_MAX = 20;
/** Cellules d'un import : bornes larges, le service coupe ou refuse ligne par ligne */
const CELL_MAX = 500;
const GRACE_MAX = 30;

export class JoinFleetDto {
  @IsString() @MinLength(1) @MaxLength(CODE_INPUT_MAX) readonly code!: string;
}

/** Ligne d'un import : valeurs brutes, contrôlées une à une par le service (rapport des lignes refusées) */
export class ProspectRowDto {
  @IsString() @MaxLength(CELL_MAX) readonly kind!: string;
  @IsString() @MaxLength(CELL_MAX) readonly businessName!: string;
  @IsString() @MaxLength(CELL_MAX) readonly phone!: string;
  @IsOptional() @IsString() @MaxLength(CELL_MAX) readonly contactName?: string;
  @IsOptional() @IsString() @MaxLength(CELL_MAX) readonly category?: string;
  @IsOptional() @IsString() @MaxLength(CELL_MAX) readonly district?: string;
  @IsOptional() @IsString() @MaxLength(NOTES_MAX) readonly notes?: string;
}

export class ProspectImportDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(IMPORT_MAX) @ValidateNested({ each: true }) @Type(() => ProspectRowDto) readonly items!: ProspectRowDto[];
  /** Super-administrateur : marque visée */
  @IsOptional() @IsUUID() readonly tenantId?: string;
}

export class ProspectPatchDto {
  @IsOptional() @IsIn(PROSPECT_STATUSES) readonly status?: string;
  @IsOptional() @IsIn(PARTNER_KINDS) readonly kind?: string;
  @IsOptional() @IsString() @MaxLength(NAME_MAX) readonly businessName?: string;
  @IsOptional() @IsString() @MaxLength(NAME_MAX) readonly contactName?: string;
  @IsOptional() @IsString() @MaxLength(TEXT_MAX) readonly category?: string;
  @IsOptional() @IsString() @MaxLength(TEXT_MAX) readonly district?: string;
  @IsOptional() @IsString() @MaxLength(NOTES_MAX) readonly notes?: string;
  @IsOptional() @IsUUID() readonly ownerId?: string | null;
  @IsOptional() @IsBoolean() readonly optOut?: boolean;
}

export class BulkInviteDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(BULK_MAX) @IsUUID('4', { each: true }) readonly ids!: string[];
}

export class OfferDto {
  @IsOptional() @IsString() @MaxLength(NAME_MAX) readonly label?: string;
  @IsOptional() @IsString() @MaxLength(TEXT_MAX) readonly vehicleClassCode?: string;
  @IsOptional() @IsInt() readonly totalPrice?: number;
  @IsOptional() @IsInt() readonly deposit?: number;
  @IsOptional() @IsInt() readonly dailyInstallment?: number;
  @IsOptional() @IsInt() readonly stock?: number | null;
  @IsOptional() @IsString() @MaxLength(NOTE_MAX) readonly description?: string;
  @IsOptional() @IsBoolean() readonly active?: boolean;
}

export class OfferRequestDto {
  @IsOptional() @IsString() @MaxLength(NOTE_MAX) readonly note?: string;
}

export class ContractFromRequestDto {
  @IsOptional() @IsString() @MaxLength(PLATE_MAX) readonly plate?: string;
  @IsOptional() @IsInt() @Min(0) readonly graceDays?: number;
}

export class DeclineDto {
  @IsString() @MinLength(1) @MaxLength(NOTE_MAX) readonly note!: string;
}

/** Support : consultation seulement */
const writer = (u: AuthUser): void => {
  if (u.role === UserRole.SUPPORT) throw new ForbiddenException('Accès en lecture seule');
};

/** App chauffeur : rejoindre un parc avec son code, voir les offres de location-vente */
@ApiTags('driver')
@ApiBearerAuth()
@Roles(UserRole.DRIVER)
@Controller('driver')
export class DriverPartnerToolsController {
  constructor(private readonly tools: PartnerToolsService) {}

  @Get('me/fleet') myFleet(@CurrentUser() u: AuthUser): ReturnType<PartnerToolsService['myFleet']> {
    return this.tools.myFleet(u);
  }

  /** Code donné par le gérant du parc (6 caractères) */
  @Post('me/fleet') join(@CurrentUser() u: AuthUser, @Body() dto: JoinFleetDto): ReturnType<PartnerToolsService['joinFleet']> {
    return this.tools.joinFleet(u, dto.code);
  }

  @Delete('me/fleet') leave(@CurrentUser() u: AuthUser): ReturnType<PartnerToolsService['leaveFleet']> {
    return this.tools.leaveFleet(u);
  }

  @Get('vehicle-offers') offers(@CurrentUser() u: AuthUser): Promise<VehicleOffer[]> {
    return this.tools.offersForDrivers(u);
  }

  @Post('vehicle-offers/:id/request') request(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: OfferRequestDto): Promise<VehicleOfferRequest> {
    return this.tools.requestOffer(u, id, dto.note);
  }

  @Get('vehicle-requests') myRequests(@CurrentUser() u: AuthUser): ReturnType<PartnerToolsService['myRequests']> {
    return this.tools.myRequests(u);
  }
}

/** Vendeur de véhicules accepté : ses offres et les demandes reçues (sans numéro des chauffeurs) */
@ApiTags('partners')
@ApiBearerAuth()
@Roles(UserRole.PASSENGER, UserRole.DRIVER)
@Controller('me')
export class DealerController {
  constructor(private readonly tools: PartnerToolsService) {}

  @Get('vehicle-offers') list(@CurrentUser() u: AuthUser): Promise<VehicleOffer[]> {
    return this.tools.myOffers(u);
  }

  @Post('vehicle-offers') create(@CurrentUser() u: AuthUser, @Body() dto: OfferDto): Promise<VehicleOffer> {
    return this.tools.createOffer(u, dto);
  }

  @Patch('vehicle-offers/:id') update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: OfferDto): Promise<VehicleOffer> {
    return this.tools.updateOffer(u, id, dto);
  }

  @Get('vehicle-offer-requests') requests(@CurrentUser() u: AuthUser): ReturnType<PartnerToolsService['dealerRequests']> {
    return this.tools.dealerRequests(u);
  }
}

/** Back-office : entreprises démarchées, import d'une liste, invitations par SMS */
@ApiTags('admin')
@ApiBearerAuth()
@Roles(UserRole.ADMIN, UserRole.SUPPORT, UserRole.SUPERADMIN)
@Controller('admin/prospects')
export class ProspectAdminController {
  constructor(private readonly tools: PartnerToolsService) {}

  private async own(u: AuthUser, id: string): Promise<Prospect> {
    const p = await this.tools.getProspect(id);
    assertTenantAccess(u, p.tenantId);
    return p;
  }

  @Permissions('prospects.read') @Get() list(
    @CurrentUser() u: AuthUser,
    @Query('status') status?: string,
    @Query('kind') kind?: string,
    @Query('q') q?: string,
    @Query('tenantId') tid?: string,
  ): ReturnType<PartnerToolsService['listProspects']> {
    return this.tools.listProspects(scopeTenant(u, tid), { status, kind, q });
  }

  @Permissions('prospects.manage') @Post('import') import(@CurrentUser() u: AuthUser, @Body() dto: ProspectImportDto): Promise<ImportReport> {
    writer(u);
    const tenantId = scopeTenant(u, dto.tenantId);
    if (!tenantId) throw new BadRequestException('Indiquez la marque (tenantId)');
    return this.tools.importProspects(u, tenantId, dto.items);
  }

  /** Inviter plusieurs prospects d'un coup (au plus 100) */
  @Permissions('prospects.manage') @Post('invite') inviteMany(@CurrentUser() u: AuthUser, @Body() dto: BulkInviteDto, @Query('tenantId') tid?: string): Promise<InviteResult[]> {
    writer(u);
    return this.tools.inviteMany(scopeTenant(u, tid), dto.ids);
  }

  @Permissions('prospects.manage') @Patch(':id') async update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ProspectPatchDto): Promise<Prospect> {
    writer(u);
    return this.tools.updateProspect(await this.own(u, id), dto);
  }

  @Permissions('prospects.manage') @Delete(':id') async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<{ deleted: boolean }> {
    writer(u);
    return this.tools.removeProspect(await this.own(u, id));
  }

  @Permissions('prospects.manage') @Post(':id/invite') async invite(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<InviteResult> {
    writer(u);
    return this.tools.invite(await this.own(u, id));
  }
}

/** Back-office : offres des vendeurs de véhicules et contrats de location-vente créés à partir d'elles */
@ApiTags('admin')
@ApiBearerAuth()
@Roles(UserRole.ADMIN, UserRole.SUPPORT, UserRole.SUPERADMIN)
@Controller('admin')
export class VehicleAdminController {
  constructor(private readonly tools: PartnerToolsService) {}

  @Permissions('vehicles.read') @Get('vehicle-offers') offers(@CurrentUser() u: AuthUser, @Query('tenantId') tid?: string): Promise<VehicleOffer[]> {
    return this.tools.adminOffers(scopeTenant(u, tid));
  }

  @Permissions('vehicles.read') @Get('vehicle-requests') requests(@CurrentUser() u: AuthUser, @Query('status') status?: string, @Query('tenantId') tid?: string): ReturnType<PartnerToolsService['adminRequests']> {
    return this.tools.adminRequests(scopeTenant(u, tid), status);
  }

  @Permissions('vehicles.manage') @Post('vehicle-requests/:id/contract') contract(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ContractFromRequestDto): Promise<LeaseContract> {
    writer(u);
    if (dto.graceDays != null && dto.graceDays > GRACE_MAX) throw new BadRequestException(`Délai de grâce : au plus ${GRACE_MAX} jours`);
    return this.tools.contractFromRequest(u, id, dto, (tenantId) => assertTenantAccess(u, tenantId));
  }

  @Permissions('vehicles.manage') @Post('vehicle-requests/:id/decline') decline(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DeclineDto): Promise<VehicleOfferRequest> {
    writer(u);
    return this.tools.declineRequest(u, id, dto.note, (tenantId) => assertTenantAccess(u, tenantId));
  }
}

import { BadRequestException, Body, Controller, ForbiddenException, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { AuthUser, CurrentUser, Public, Roles, scopeTenant, Permissions } from '../../common/auth';
import { UserRole } from '../../database/entities';
import { CallsService, CallTarget } from './calls.service';
import { SelfieService } from './selfie.service';
import { TrustService } from './trust.service';

class CallDto {
  @IsIn(['driver', 'passenger', 'rider', 'recipient']) target!: CallTarget;
}
class SelfieDto {
  @IsUUID() challengeId!: string;
}
class DisputeDto {
  @IsOptional() @IsUUID() rideId?: string;
  @IsOptional() @IsUUID() walletTransactionId?: string;
  @IsIn(['fare', 'commission', 'cancellation', 'rating', 'penalty', 'passenger_behaviour', 'other']) category!: any;
  @IsString() @MinLength(10) @MaxLength(1000) message!: string;
}

@ApiTags('trust')
@ApiBearerAuth()
@Controller()
export class TrustController {
  constructor(
    private readonly calls: CallsService,
    private readonly selfies: SelfieService,
    private readonly trust: TrustService,
  ) {}

  // ---- appels masqués
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('rides/:id/call') call(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CallDto) {
    return this.calls.call(u, id, dto.target);
  }
  /** URL de rappel à déclarer chez Africa's Talking : {PUBLIC_URL}/api/v1/calls/at/{CALLS_CALLBACK_TOKEN} */
  @Public() @Post('calls/at/:token') @HttpCode(200) @Header('Content-Type', 'application/xml')
  atCallback(@Param('token') token: string, @Body() body: Record<string, string>) {
    return this.calls.atCallback(token, body);
  }

  // ---- selfie
  @Get('me/selfie') selfieStatus(@CurrentUser() u: AuthUser) {
    return this.selfies.status(u);
  }
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('me/selfie/challenge') challenge(@CurrentUser() u: AuthUser) {
    return this.selfies.challenge(u);
  }
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('me/selfie') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 6 * 1024 * 1024 } }))
  selfie(@CurrentUser() u: AuthUser, @UploadedFile() file: Express.Multer.File, @Body() dto: SelfieDto) {
    return this.selfies.submit(u, file, dto.challengeId);
  }

  // ---- contestations
  @Post('me/disputes') dispute(@CurrentUser() u: AuthUser, @Body() dto: DisputeDto) {
    return this.trust.openDispute(u, dto);
  }
  @Get('me/disputes') myDisputes(@CurrentUser() u: AuthUser) {
    return this.trust.myDisputes(u);
  }

  // ---- droit d'accès
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Get('me/export') export(@CurrentUser() u: AuthUser) {
    return this.trust.exportMyData(u);
  }

  // ---- chauffeur : demande non servie
  @Roles(UserRole.DRIVER) @Get('driver/demand') demand(@CurrentUser() u: AuthUser) {
    return this.trust.demand(u.tenantId!);
  }
}

@ApiTags('admin')
@ApiBearerAuth()
@Roles(UserRole.ADMIN, UserRole.SUPPORT)
@Controller('admin')
export class TrustAdminController {
  constructor(
    private readonly selfies: SelfieService,
    private readonly trust: TrustService,
  ) {}

  private write(u: AuthUser) {
    if (u.role === UserRole.SUPPORT) throw new ForbiddenException('Accès en lecture seule');
  }

  @Permissions('drivers.read') @Get('compliance') compliance(@CurrentUser() u: AuthUser, @Query('tenantId') t?: string) {
    return this.trust.compliance(scopeTenant(u, t));
  }
  @Permissions('drivers.read') @Get('compliance/drivers.csv') @Header('Content-Type', 'text/csv; charset=utf-8') @Header('Content-Disposition', 'attachment; filename="conformite-chauffeurs.csv"')
  async csv(@CurrentUser() u: AuthUser, @Query('tenantId') t?: string) {
    return '﻿' + (await this.trust.complianceCsv(scopeTenant(u, t)));
  }
  @Permissions('drivers.write') @Post('drivers/:id/license') license(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: any) {
    this.write(u);
    return this.trust.verifyLicense(u, id, body);
  }
  @Permissions('drivers.read') @Get('selfies') selfiesList(@CurrentUser() u: AuthUser, @Query('status') status?: string, @Query('tenantId') t?: string) {
    return this.selfies.listForAdmin(scopeTenant(u, t), status || 'review');
  }
  @Permissions('drivers.write') @Post('selfies/:id') review(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: { status: 'passed' | 'failed'; note?: string }) {
    this.write(u);
    // décision explicite exigée : un corps vide ou mal formé ne valide jamais un selfie
    if (body?.status !== 'passed' && body?.status !== 'failed') throw new BadRequestException('Décision attendue : passed ou failed');
    return this.selfies.review(u, id, body.status, body.note);
  }
  @Permissions('disputes.read') @Get('disputes') disputes(@CurrentUser() u: AuthUser, @Query('status') status?: string, @Query('tenantId') t?: string) {
    return this.trust.listDisputes(scopeTenant(u, t), status);
  }
  @Permissions('disputes.resolve') @Post('disputes/:id/resolve') resolve(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: any) {
    this.write(u);
    return this.trust.resolveDispute(u, id, body);
  }
}

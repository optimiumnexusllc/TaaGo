import { Ip, Body, Controller, Delete, Get, Headers, Patch, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CLIENT_HEADER, assertMobileClient } from '../../common/client-version';
import { InjectRepository } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Repository } from 'typeorm';
import { AuthUser, CurrentUser, Public, Permissions } from '../../common/auth';
import { User } from '../../database/entities';
import { TenantSlug } from '../tenants/tenant.middleware';
import { AdminLoginDto, RefreshDto, RequestOtpDto, TotpDto, UpdateProfileDto, VerifyOtpDto } from './auth.dto';
import { Roles } from '../../common/auth';
import { UserRole } from '../../database/entities';
import { AuthService } from './auth.service';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService, @InjectRepository(User) private readonly users: Repository<User>, private readonly cfg: ConfigService) {}

  @Public()
  // Plafond par IP volontairement large : au Mali, les opérateurs font partager une même IP
  // à de nombreux abonnés (CGNAT). La vraie protection est par numéro (voir AuthService).
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiHeader({ name: 'X-Tenant', required: true })
  @Post('otp/request')
  request(@TenantSlug() slug: string, @Body() dto: RequestOtpDto, @Headers(CLIENT_HEADER) client?: string) {
    // code SMS demandé par une app mobile : app et version acceptées (sinon 426, « mettez à jour »)
    assertMobileClient(this.cfg, client, dto.app ?? 'passenger');
    return this.auth.requestOtp(slug, dto.phone, dto.channel);
  }

  @Public()
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @ApiHeader({ name: 'X-Tenant', required: true })
  @Post('otp/verify')
  verify(@TenantSlug() slug: string, @Body() dto: VerifyOtpDto, @Headers(CLIENT_HEADER) client?: string) {
    assertMobileClient(this.cfg, client, dto.app ?? 'passenger');
    return this.auth.verifyOtp(slug, dto.phone, dto.code, dto.app, dto.referralCode);
  }

  @Public()
  @Post('refresh')
  refresh(@Body() dto: RefreshDto, @Headers(CLIENT_HEADER) client?: string) {
    return this.auth.refresh(dto.refreshToken, client);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('admin/login')
  adminLogin(@Body() dto: AdminLoginDto, @Ip() ip: string) {
    return this.auth.adminLogin(dto.email, dto.password, dto.totp, ip);
  }

  @ApiBearerAuth()
  @Get('me')
  me(@CurrentUser() u: AuthUser) {
    return this.users.findOneByOrFail({ id: u.sub });
  }

  @ApiBearerAuth()
  @Roles(UserRole.ADMIN, UserRole.SUPPORT, UserRole.FLEET_MANAGER)
  @Permissions() @Post('admin/2fa/setup')
  totpSetup(@CurrentUser() u: AuthUser) {
    return this.auth.totpSetup(u.sub);
  }

  @ApiBearerAuth()
  @Roles(UserRole.ADMIN, UserRole.SUPPORT, UserRole.FLEET_MANAGER)
  @Permissions() @Post('admin/2fa/enable')
  totpEnable(@CurrentUser() u: AuthUser, @Body() dto: TotpDto) {
    return this.auth.totpEnable(u.sub, dto.code);
  }

  @ApiBearerAuth()
  @Post('logout')
  logout(@CurrentUser() u: AuthUser) {
    return this.auth.logoutEverywhere(u.sub);
  }

  @ApiBearerAuth()
  @Delete('me')
  deleteMe(@CurrentUser() u: AuthUser) {
    return this.auth.deleteAccount(u.sub);
  }

  @ApiBearerAuth()
  @Patch('me')
  async update(@CurrentUser() u: AuthUser, @Body() dto: UpdateProfileDto) {
    const { pushToken, ...rest } = dto;
    const me = await this.users.findOneByOrFail({ id: u.sub });
    // chauffeur dans l'app client : son jeton de notification client ne remplace pas celui de l'app chauffeur
    const field = me.role === UserRole.DRIVER && u.role === UserRole.PASSENGER ? 'passengerPushToken' : 'pushToken';
    await this.users.update({ id: u.sub }, { ...rest, ...(pushToken !== undefined && { [field]: pushToken }) });
    return this.users.findOneByOrFail({ id: u.sub });
  }
}

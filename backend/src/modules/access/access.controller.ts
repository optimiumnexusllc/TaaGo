import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags, PartialType } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsEmail, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { AuthUser, CurrentUser, Permissions, Roles } from '../../common/auth';
import { ROLE_DESCRIPTION_MAX, ROLE_NAME_MAX, UserRole } from '../../database/entities';
import { AccessService } from './access.service';
import { ALL_PERMISSION_CODES } from './permissions';

const NAME_MIN = 2;
const PERSON_NAME_MAX = 60;
const EMAIL_MAX = 160;
const PASSWORD_MIN = 10;
const PASSWORD_MAX = 128;
const ACCESS_MAX = 40;
const SEARCH_MAX = 60;

export class RoleDto {
  @IsOptional() @IsUUID() readonly tenantId?: string;
  @IsString() @MinLength(NAME_MIN) @MaxLength(ROLE_NAME_MAX) readonly name!: string;
  @IsOptional() @IsString() @MaxLength(ROLE_DESCRIPTION_MAX) readonly description?: string;
  @IsArray() @ArrayMaxSize(ALL_PERMISSION_CODES.length) @IsString({ each: true }) readonly permissions!: string[];
}

export class UpdateRoleDto extends PartialType(RoleDto) {}

export class MemberDto {
  @IsEmail() @MaxLength(EMAIL_MAX) readonly email!: string;
  @IsString() @MinLength(PASSWORD_MIN, { message: 'Mot de passe de 10 caractères minimum' }) @MaxLength(PASSWORD_MAX) readonly password!: string;
  @IsOptional() @IsString() @MaxLength(PERSON_NAME_MAX) readonly firstName?: string;
  @IsOptional() @IsString() @MaxLength(PERSON_NAME_MAX) readonly lastName?: string;
  /** admin, support, superadmin, ou l'identifiant d'un rôle personnalisé */
  @IsString() @MaxLength(ACCESS_MAX) readonly access!: string;
  @IsOptional() @IsUUID() readonly tenantId?: string;
}

export class MemberPatchDto {
  @IsOptional() @IsString() @MaxLength(PERSON_NAME_MAX) readonly firstName?: string;
  @IsOptional() @IsString() @MaxLength(PERSON_NAME_MAX) readonly lastName?: string;
  @IsOptional() @IsString() @MaxLength(ACCESS_MAX) readonly access?: string;
}

export class BlockDto {
  @IsBoolean() readonly blocked!: boolean;
}

export class PasswordDto {
  @IsString() @MinLength(PASSWORD_MIN, { message: 'Mot de passe de 10 caractères minimum' }) @MaxLength(PASSWORD_MAX) readonly password!: string;
}

/** Équipe du back-office : membres, rôles personnalisés et permissions */
@ApiTags('admin-access')
@ApiBearerAuth()
@Roles(UserRole.ADMIN, UserRole.SUPPORT)
@Controller('admin')
export class AccessController {
  constructor(private readonly access: AccessService) {}

  /** Mes droits : la console affiche seulement ce que je peux faire */
  @Permissions() @Get('me/access') me(@CurrentUser() u: AuthUser) {
    return this.access.me(u);
  }

  @Permissions('roles.read') @Get('permissions') catalog() {
    return this.access.catalog();
  }

  @Permissions('roles.read') @Get('roles') roles(@CurrentUser() u: AuthUser, @Query('tenantId') tenantId?: string) {
    return this.access.listRoles(u, tenantId);
  }
  @Permissions('roles.manage') @Post('roles') createRole(@CurrentUser() u: AuthUser, @Body() dto: RoleDto) {
    return this.access.createRole(u, dto);
  }
  @Permissions('roles.manage') @Patch('roles/:id') updateRole(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRoleDto) {
    return this.access.updateRole(u, id, dto);
  }
  @Permissions('roles.manage') @Delete('roles/:id') deleteRole(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.access.deleteRole(u, id);
  }

  @Permissions('team.read') @Get('team') team(@CurrentUser() u: AuthUser, @Query('tenantId') tenantId?: string, @Query('q') q?: string) {
    return this.access.listTeam(u, tenantId, q?.slice(0, SEARCH_MAX));
  }
  @Permissions('team.manage') @Post('team') add(@CurrentUser() u: AuthUser, @Body() dto: MemberDto) {
    return this.access.createMember(u, dto);
  }
  @Permissions('team.manage') @Patch('team/:id') update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MemberPatchDto) {
    return this.access.updateMember(u, id, dto);
  }
  @Permissions('team.manage') @Post('team/:id/block') @HttpCode(HttpStatus.OK) block(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: BlockDto) {
    return this.access.setBlocked(u, id, dto.blocked);
  }
  @Permissions('team.manage') @Post('team/:id/reset-mfa') @HttpCode(HttpStatus.OK) resetMfa(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.access.resetMfa(u, id);
  }
  @Permissions('team.manage') @Post('team/:id/password') @HttpCode(HttpStatus.OK) password(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PasswordDto) {
    return this.access.setPassword(u, id, dto.password);
  }
}

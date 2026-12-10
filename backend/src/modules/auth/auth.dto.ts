import { IsEmail, IsIn, IsOptional, IsString, Length, MinLength } from 'class-validator';

export class RequestOtpDto {
  @IsString() phone!: string;
  @IsOptional() @IsIn(['passenger', 'driver']) app?: 'passenger' | 'driver';
}

export class VerifyOtpDto {
  @IsString() phone!: string;
  @IsString() @Length(4, 6) code!: string;
  @IsOptional() @IsIn(['passenger', 'driver']) app?: 'passenger' | 'driver';
  /** Code de parrainage saisi à l'inscription */
  @IsOptional() @IsString() referralCode?: string;
}

export class RefreshDto {
  @IsString() refreshToken!: string;
}

export class AdminLoginDto {
  @IsEmail() email!: string;
  @IsString() @MinLength(8) password!: string;
  /** Code de double authentification (6 chiffres) si activée */
  @IsOptional() @IsString() @Length(6, 6) totp?: string;
}

export class TotpDto {
  @IsString() @Length(6, 6) code!: string;
}

export class UpdateProfileDto {
  @IsOptional() @IsString() firstName?: string;
  @IsOptional() @IsString() lastName?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() locale?: string;
  @IsOptional() @IsString() pushToken?: string;
  @IsOptional() @IsString() emergencyContactPhone?: string;
  @IsOptional() @IsString() avatarUrl?: string;
}

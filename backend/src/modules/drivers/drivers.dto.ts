import { Type } from 'class-transformer';
import { IsArray, IsDateString, IsEnum, IsIn, IsInt, IsLatitude, IsLongitude, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { PaymentMethod } from '../../database/entities';

export class DriverOnboardingDto {
  @IsOptional() @IsString() firstName?: string;
  @IsOptional() @IsString() lastName?: string;
  @IsOptional() @IsUUID() cityId?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) vehicleClassCodes?: string[];
  @IsOptional() @IsString() licenseNumber?: string;
  @IsOptional() @IsDateString() licenseExpiry?: string;
  @IsOptional() @IsString() licenseCategory?: string;
  @IsOptional() @IsDateString() insuranceExpiry?: string;
  @IsOptional() @IsString() vehicleMake?: string;
  @IsOptional() @IsString() vehicleModel?: string;
  @IsOptional() @IsString() vehicleColor?: string;
  @IsOptional() @IsString() vehiclePlate?: string;
  @IsOptional() @IsInt() vehicleYear?: number;
  /** Cylindrée de la moto en cm³ (obligatoire au Mali pour rouler hors agglomération) */
  @IsOptional() @IsInt() @Min(49) @Max(1500) vehicleEngineCc?: number;
  @IsOptional() @IsString() payoutPhone?: string;
  @IsOptional() @IsEnum(PaymentMethod) payoutMethod?: PaymentMethod;
}

export class DocumentDto {
  @IsIn(['id_card', 'driving_license', 'vehicle_registration', 'insurance', 'vtc_permit', 'photo', 'other'])
  type!: 'id_card' | 'driving_license' | 'vehicle_registration' | 'insurance' | 'vtc_permit' | 'photo' | 'other';
  /** URL du fichier déjà téléversé (stockage objet S3/R2 via URL pré-signée) : https uniquement */
  @IsString() @MaxLength(2000) @Matches(/^https:\/\/[^\s"'<>]+$/, { message: 'Adresse du document invalide (https://… attendu)' }) url!: string;
  @IsOptional() @IsString() expiresAt?: string;
}

export class OnlineDto {
  @Type(() => Number) @IsLatitude() lat!: number;
  @Type(() => Number) @IsLongitude() lng!: number;
}

export class LocationDto extends OnlineDto {
  @IsOptional() @IsNumber() heading?: number;
}

export class AmountDto {
  @IsInt() @Min(1) amount!: number;
  @IsOptional() @IsEnum(PaymentMethod) method?: PaymentMethod;
}

export class DocumentsDto {
  @IsArray() @ValidateNested({ each: true }) @Type(() => DocumentDto) documents!: DocumentDto[];
}

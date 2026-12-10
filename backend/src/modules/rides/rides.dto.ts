import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaymentMethod } from '../../database/entities';

export class StopDto {
  @Type(() => Number) @IsLatitude() lat!: number;
  @Type(() => Number) @IsLongitude() lng!: number;
  @IsOptional() @IsString() @MaxLength(200) address?: string;
}

export class QuoteDto {
  @Type(() => Number) @IsLatitude() pickupLat!: number;
  @Type(() => Number) @IsLongitude() pickupLng!: number;
  @Type(() => Number) @IsLatitude() dropoffLat!: number;
  @Type(() => Number) @IsLongitude() dropoffLng!: number;
  @IsOptional() @IsString() promoCode?: string;
  /** Arrêts intermédiaires (2 maximum) */
  @IsOptional() @IsArray() @ArrayMaxSize(2) @ValidateNested({ each: true }) @Type(() => StopDto) stops?: StopDto[];
}

export class CreateRideDto extends QuoteDto {
  @IsString() vehicleClassCode!: string;
  @IsEnum(PaymentMethod) paymentMethod!: PaymentMethod;
  @IsOptional() @IsString() @MaxLength(200) pickupAddress?: string;
  @IsOptional() @IsString() @MaxLength(200) dropoffAddress?: string;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
  /** ride (défaut) ou delivery (colis) */
  @IsOptional() @IsIn(['ride', 'delivery']) serviceType?: 'ride' | 'delivery';
  /** fixed (défaut) ou offer (le passager propose son prix) */
  @IsOptional() @IsIn(['fixed', 'offer']) pricingMode?: 'fixed' | 'offer';
  @IsOptional() @IsInt() @Min(1) offeredFare?: number;
  /** Réservation à l'avance (ISO 8601) */
  @IsOptional() @IsDateString() scheduledAt?: string;
  /** Commander pour un proche */
  @IsOptional() @IsString() @MaxLength(80) riderName?: string;
  @IsOptional() @IsString() @MaxLength(20) riderPhone?: string;
  /** Colis */
  @IsOptional() @IsString() @MaxLength(80) recipientName?: string;
  @IsOptional() @IsString() @MaxLength(20) recipientPhone?: string;
  @IsOptional() @IsString() @MaxLength(200) packageDescription?: string;
}

export class RateDto {
  @IsInt() @Min(1) @Max(5) rating!: number;
  @IsOptional() @IsString() @MaxLength(500) comment?: string;
}

export class ReasonDto {
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}

export class StartDto {
  @IsString() pin!: string;
}

export class CompleteDto {
  /** Code de livraison donné par le destinataire (colis) */
  @IsOptional() @IsString() deliveryCode?: string;
}

export class SosDto {
  @IsOptional() @Type(() => Number) @IsLatitude() lat?: number;
  @IsOptional() @Type(() => Number) @IsLongitude() lng?: number;
}

export class BidDto {
  /** Absent = accepter le prix proposé par le passager */
  @IsOptional() @IsInt() @Min(1) amount?: number;
}

export class RaiseDto {
  @IsInt() @Min(1) offeredFare!: number;
}

export class TipDto {
  @IsInt() @Min(1) amount!: number;
  @IsEnum(PaymentMethod) method!: PaymentMethod;
}

export class MessageDto {
  @IsString() @MaxLength(500) text!: string;
}

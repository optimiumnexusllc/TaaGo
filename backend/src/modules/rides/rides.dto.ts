import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsLatitude, IsLongitude, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { PaymentMethod, SERVICE_TYPES, ServiceType } from '../../database/entities';

/** Chargement : déménagement, fret, gros colis */
export class CargoDto {
  @IsString() @MaxLength(300) description!: string;
  @IsOptional() @IsIn(['general', 'fragile', 'palettes', 'materiaux', 'vehicule', 'conteneur', 'refrigere', 'betail']) cargoType?: string;
  /** Offre de saison : nombre d'unités (moutons…) ; le prix unitaire est fixé par le serveur */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) units?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(60000) weightKg?: number;
  @IsOptional() @Type(() => Number) @Min(0.1) @Max(120) volumeM3?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10) helpers?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(30) floorsPickup?: number;
  @IsOptional() @IsBoolean() elevatorPickup?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(30) floorsDropoff?: number;
  @IsOptional() @IsBoolean() elevatorDropoff?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000_000) declaredValue?: number;
}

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
  /** ride (défaut), delivery (colis), moving (déménagement), freight (fret) */
  @IsOptional() @IsIn(SERVICE_TYPES) serviceType?: ServiceType;
  /** Chargement : obligatoire pour moving et freight */
  @IsOptional() @ValidateNested() @Type(() => CargoDto) cargo?: CargoDto;
  /** Offre de saison (moutons de Tabaski…) */
  @IsOptional() @IsString() @MaxLength(40) offerCode?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) units?: number;
  /** Colis déposé dans un point relais de quartier */
  @IsOptional() @IsUUID() relayPointId?: string;
  /** Utiliser l'adresse que le destinataire a mémorisée (sans la révéler à l'expéditeur) */
  @IsOptional() @IsBoolean() useKnownAddress?: boolean;
  @IsOptional() @IsString() @MaxLength(20) recipientPhone?: string;
}

export class CreateRideDto extends QuoteDto {
  @IsString() vehicleClassCode!: string;
  @IsEnum(PaymentMethod) paymentMethod!: PaymentMethod;
  @IsOptional() @IsString() @MaxLength(200) pickupAddress?: string;
  @IsOptional() @IsString() @MaxLength(200) dropoffAddress?: string;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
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
  @IsOptional() @IsString() @MaxLength(200) packageDescription?: string;
  /** Paiement à la livraison : montant que le livreur encaisse auprès du destinataire pour l'expéditeur */
  @IsOptional() @Type(() => Number) @IsInt() @Min(100) @Max(5_000_000) codAmount?: number;
  /** Repère décrit pour l'arrivée (« derrière la mosquée, portail vert ») */
  @IsOptional() @IsString() @MaxLength(300) dropoffLandmark?: string;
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
  /** Le livreur confirme avoir reçu les espèces du colis alors qu'une demande mobile money était en cours */
  @IsOptional() @IsBoolean() codCash?: boolean;
}

export class ProofDto {
  @IsIn(['pickup', 'dropoff']) stage!: 'pickup' | 'dropoff';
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

export class RetryPaymentDto {
  @IsOptional() @IsEnum(PaymentMethod) method?: PaymentMethod;
}

export class TipDto {
  @IsInt() @Min(1) amount!: number;
  @IsEnum(PaymentMethod) method!: PaymentMethod;
}

export class MessageDto {
  @IsString() @MaxLength(500) text!: string;
}

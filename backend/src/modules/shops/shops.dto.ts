import { PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { PaymentMethod } from '../../database/entities';
import { SHOP_KINDS, SHOP_STATUSES } from '../../database/entities/shops';
import { LIMITS } from './shops.constants';

// Lien d'image : "https://exemple.com/plat.jpg" passe ; "http://…" ou une adresse avec espace est refusée.
// Essai : https://regex101.com/?regex=%5Ehttps%3A%5C%2F%5C%2F%5B%5E%5Cs%22'%3C%3E%5D%2B%24&testString=https%3A%2F%2Fexemple.com%2Fplat.jpg
const HTTPS_URL = /^https:\/\/[^\s"'<>]+$/;
const HTTPS_MESSAGE = 'Image : adresse https://… attendue';

/** Choix d'une option envoyé par l'équipe ou le commerce (l'identifiant est attribué par le serveur) */
export class OptionChoiceDto {
  @IsOptional() @IsString() @MaxLength(LIMITS.idLength) readonly id?: string;
  @IsString() @MinLength(1) @MaxLength(LIMITS.optionNameLength) readonly name!: string;
  @Type(() => Number) @IsInt() @Min(0) @Max(LIMITS.optionPriceMax) readonly price!: number;
}

export class OptionGroupDto {
  @IsOptional() @IsString() @MaxLength(LIMITS.idLength) readonly id?: string;
  @IsString() @MinLength(1) @MaxLength(LIMITS.optionNameLength) readonly name!: string;
  @IsOptional() @IsBoolean() readonly required?: boolean;
  @IsOptional() @IsBoolean() readonly multiple?: boolean;
  @IsArray() @ArrayMaxSize(LIMITS.choicesPerGroup) @ValidateNested({ each: true }) @Type(() => OptionChoiceDto) readonly choices!: OptionChoiceDto[];
}

export class ProductDto {
  @IsOptional() @IsString() @MaxLength(LIMITS.sectionLength) readonly section?: string;
  @IsString() @MinLength(1) @MaxLength(LIMITS.nameLength) readonly name!: string;
  @IsOptional() @IsString() @MaxLength(LIMITS.descriptionLength) readonly description?: string;
  @Type(() => Number) @IsInt() @Min(LIMITS.priceMin) @Max(LIMITS.priceMax) readonly price!: number;
  @IsOptional() @IsString() @MaxLength(LIMITS.urlLength) @Matches(HTTPS_URL, { message: HTTPS_MESSAGE }) readonly imageUrl?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(LIMITS.groupsPerProduct) @ValidateNested({ each: true }) @Type(() => OptionGroupDto) readonly options?: OptionGroupDto[];
  @IsOptional() @IsBoolean() readonly available?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(LIMITS.stockMax) readonly stock?: number | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(LIMITS.sortMax) readonly sortOrder?: number;
}
export class UpdateProductDto extends PartialType(ProductDto) {}

/** Réglages que le commerce modifie lui-même */
export class OwnerShopDto {
  @IsOptional() @IsString() @MaxLength(LIMITS.descriptionLength) readonly description?: string;
  @IsOptional() @IsString() @MaxLength(LIMITS.urlLength) @Matches(HTTPS_URL, { message: HTTPS_MESSAGE }) readonly imageUrl?: string;
  @IsOptional() @IsString() @MaxLength(LIMITS.addressLength) readonly address?: string;
  @IsOptional() @IsString() @MaxLength(LIMITS.landmarkLength) readonly landmark?: string;
  @IsOptional() @IsObject() readonly openingHours?: Record<string, unknown>;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(LIMITS.prepMax) readonly prepMinutes?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(LIMITS.minOrderMax) readonly minOrder?: number;
}

/** Fiche complète saisie par l'équipe de la marque */
export class AdminShopDto extends OwnerShopDto {
  @IsOptional() @IsUUID() readonly tenantId?: string;
  @IsOptional() @IsUUID() readonly cityId?: string;
  @IsString() @MaxLength(LIMITS.phoneLength) readonly ownerPhone!: string;
  @IsIn(SHOP_KINDS) readonly kind!: (typeof SHOP_KINDS)[number];
  @IsString() @MinLength(1) @MaxLength(LIMITS.nameLength) readonly name!: string;
  @IsOptional() @IsString() @MaxLength(LIMITS.categoryLength) readonly category?: string;
  @Type(() => Number) @IsLatitude() readonly lat!: number;
  @Type(() => Number) @IsLongitude() readonly lng!: number;
  @IsOptional() @IsIn(SHOP_STATUSES) readonly status?: (typeof SHOP_STATUSES)[number];
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(LIMITS.sortMax) readonly sortOrder?: number;
}
export class UpdateAdminShopDto extends PartialType(AdminShopDto) {}

export class PauseDto {
  /** 0 = rouvrir maintenant */
  @Type(() => Number) @IsInt() @Min(0) @Max(LIMITS.pauseMaxMinutes) readonly minutes!: number;
}

export class CartChoiceDto {
  @IsString() @MaxLength(LIMITS.idLength) readonly groupId!: string;
  @IsArray() @ArrayMaxSize(LIMITS.choicesPerGroup) @IsString({ each: true }) @MaxLength(LIMITS.idLength, { each: true }) readonly choiceIds!: string[];
}

export class CartLineDto {
  @IsUUID() readonly productId!: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(LIMITS.quantityMax) readonly quantity!: number;
  @IsOptional() @IsArray() @ArrayMaxSize(LIMITS.groupsPerProduct) @ValidateNested({ each: true }) @Type(() => CartChoiceDto) readonly options?: CartChoiceDto[];
}

export class CartDto {
  @IsUUID() readonly shopId!: string;
  @IsArray() @ArrayMaxSize(LIMITS.linesPerOrder) @ValidateNested({ each: true }) @Type(() => CartLineDto) readonly items!: CartLineDto[];
  @Type(() => Number) @IsLatitude() readonly dropoffLat!: number;
  @Type(() => Number) @IsLongitude() readonly dropoffLng!: number;
}

export class PlaceOrderDto extends CartDto {
  @IsOptional() @IsString() @MaxLength(LIMITS.addressLength) readonly dropoffAddress?: string;
  @IsOptional() @IsString() @MaxLength(LIMITS.landmarkLength) readonly dropoffLandmark?: string;
  @IsOptional() @IsString() @MaxLength(LIMITS.noteLength) readonly note?: string;
  @IsOptional() @IsIn(Object.values(PaymentMethod)) readonly paymentMethod?: PaymentMethod;
}

export class AcceptDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(LIMITS.prepMax) readonly prepMinutes?: number;
}

export class RejectDto {
  @IsString() @MinLength(1) @MaxLength(LIMITS.reasonLength) readonly reason!: string;
}

export class VitrineQueryDto {
  @IsOptional() @IsIn(SHOP_KINDS) readonly kind?: (typeof SHOP_KINDS)[number];
  @IsOptional() @Type(() => Number) @IsLatitude() readonly lat?: number;
  @IsOptional() @Type(() => Number) @IsLongitude() readonly lng?: number;
  @IsOptional() @IsString() @MaxLength(LIMITS.categoryLength) readonly category?: string;
  @IsOptional() @IsString() @MaxLength(LIMITS.searchLength) readonly q?: string;
}

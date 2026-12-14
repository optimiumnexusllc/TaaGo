import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Post, Query } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsLatitude, IsLongitude, IsString, MaxLength, MinLength } from 'class-validator';
import { randomUUID } from 'crypto';
import Redis from 'ioredis';
import { AuthUser, CurrentUser, Roles } from '../../common/auth';
import { haversineMeters } from '../../common/geo';
import { Driver, DriverStatus, UserRole } from '../../database/entities';
import { DriverLocationsService } from '../geo/driver-locations.service';
import { InjectRedis } from '../geo/redis.provider';

/**
 * Carburant disponible, signalé par les chauffeurs eux-mêmes.
 * Pendant les pénuries (blocus des citernes depuis 2025), un chauffeur peut perdre des heures à
 * chercher une station ouverte. Chacun signale ce qu'il voit ; tous les chauffeurs de la marque
 * voient les signalements des 3 dernières heures autour d'eux.
 */
export type FuelStatus = 'available' | 'queue' | 'empty';
export type FuelKind = 'essence' | 'gasoil';

export interface FuelReport {
  readonly id: string;
  readonly station: string;
  readonly lat: number;
  readonly lng: number;
  readonly status: FuelStatus;
  readonly fuel: FuelKind;
  readonly at: number;
  readonly by: string;
}

const ONE_HOUR_MS = 3_600_000;
const REPORT_TTL_HOURS = 3;
/** Durée de vie d'un signalement */
const REPORT_TTL_MS = REPORT_TTL_HOURS * ONE_HOUR_MS;
/** Longueur d'un nom de station */
const STATION_MIN = 2;
const STATION_MAX = 60;
/** Un signalement par chauffeur toutes les 5 minutes (pas de saturation, pas de fausses alertes en rafale) */
const REPORT_COOLDOWN_S = 300;
/** Signalements gardés par marque */
const MAX_REPORTS = 500;
/** Rayon de recherche autour du chauffeur */
const SEARCH_RADIUS_M = 15_000;
const MAX_RESULTS = 30;
/** Le chauffeur signale ce qu'il voit : à moins de 500 m de sa dernière position connue */
const MAX_DISTANCE_FROM_DRIVER_M = 500;
/** Position GPS assez récente pour juger */
const POSITION_MAX_AGE_MS = 10 * 60_000;
/** Deux signalements d'un même nom à moins de 300 m : la même station */
const SAME_STATION_M = 300;
/** Signalements par chauffeur et par jour */
const DAILY_CAP = 30;
const ONE_DAY_S = 86_400;

// Nom de station sans adresse web ni numéro de téléphone : « Total ACI 2000 » accepté,
// « Appelez 76123456 » ou « www.x.com » refusés (le nom est diffusé à tous les chauffeurs).
// Essai : https://regex101.com/?regex=https%3F%3A%7Cwww%5C.%7C%5Cd%7B6%2C%7D&testString=Appelez%2076123456
const FORBIDDEN_IN_NAME = /https?:|www\.|\d{6,}/i;

const sameName = (a: string, b: string): boolean =>
  a.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().split(/\s+/).join(' ') === b.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().split(/\s+/).join(' ');

export class FuelReportDto {
  @Type(() => Number) @IsLatitude() readonly lat!: number;
  @Type(() => Number) @IsLongitude() readonly lng!: number;
  @IsString() @MinLength(STATION_MIN) @MaxLength(STATION_MAX) readonly station!: string;
  @IsIn(['available', 'queue', 'empty']) readonly status!: FuelStatus;
  @IsIn(['essence', 'gasoil']) readonly fuel!: FuelKind;
}

export class NearDto {
  @Type(() => Number) @IsLatitude() readonly lat!: number;
  @Type(() => Number) @IsLongitude() readonly lng!: number;
}

@Injectable()
export class FuelReportsService {
  constructor(
    @InjectRedis() private readonly redis: Redis,
    @InjectRepository(Driver) private readonly drivers: Repository<Driver>,
    private readonly locations: DriverLocationsService,
  ) {}

  private static key(tenantId: string): string {
    return `fuel:${tenantId}`;
  }

  async report(user: AuthUser, dto: FuelReportDto): Promise<FuelReport> {
    if (!user.tenantId || !user.driverId) throw new ForbiddenException();
    // chauffeurs validés seulement (un compte en attente, refusé ou suspendu ne publie pas)
    const driver = await this.drivers.findOne({ where: { id: user.driverId, tenantId: user.tenantId }, select: ['id', 'status'] });
    if (driver?.status !== DriverStatus.APPROVED) throw new ForbiddenException('Réservé aux chauffeurs validés');
    if (FORBIDDEN_IN_NAME.test(dto.station)) throw new BadRequestException('Nom de station seulement : ni numéro de téléphone ni adresse web');
    const pos = await this.locations.position(user.driverId);
    if (!pos || Date.now() - pos.ts > POSITION_MAX_AGE_MS || haversineMeters(pos.lat, pos.lng, dto.lat, dto.lng) > MAX_DISTANCE_FROM_DRIVER_M) {
      throw new BadRequestException({ message: 'Signalez une station où vous êtes : activez votre position', code: 'FUEL_TOO_FAR' });
    }
    const today = await this.redis.incr(`fuelday:${user.driverId}`);
    if (today === 1) await this.redis.expire(`fuelday:${user.driverId}`, ONE_DAY_S);
    if (today > DAILY_CAP) throw new BadRequestException({ message: 'Limite de signalements atteinte pour aujourd’hui', code: 'FUEL_DAILY' });
    if ((await this.redis.set(`fuelcool:${user.driverId}`, '1', 'EX', REPORT_COOLDOWN_S, 'NX')) !== 'OK') {
      throw new BadRequestException({ message: 'Un signalement toutes les 5 minutes', code: 'FUEL_WAIT' });
    }
    const r: FuelReport = {
      id: randomUUID(),
      station: dto.station.trim().split(/\s+/).join(' '),
      lat: dto.lat,
      lng: dto.lng,
      status: dto.status,
      fuel: dto.fuel,
      at: Date.now(),
      by: user.driverId,
    };
    const key = FuelReportsService.key(user.tenantId);
    await this.redis
      .multi()
      .zadd(key, r.at, JSON.stringify(r))
      .zremrangebyscore(key, 0, r.at - REPORT_TTL_MS)
      .zremrangebyrank(key, 0, -(MAX_REPORTS + 1))
      .pexpire(key, REPORT_TTL_MS)
      .exec();
    return r;
  }

  /** Signalements récents autour d'un point, du plus proche au plus lointain ; l'auteur n'est pas exposé */
  async near(tenantId: string, lat: number, lng: number): Promise<(Omit<FuelReport, 'by'> & { distanceM: number })[]> {
    const raw = await this.redis.zrangebyscore(FuelReportsService.key(tenantId), Date.now() - REPORT_TTL_MS, '+inf');
    return raw
      .map((s) => JSON.parse(s) as FuelReport)
      .map(({ by: _by, ...r }) => ({ ...r, distanceM: Math.round(haversineMeters(lat, lng, r.lat, r.lng)) }))
      .filter((r) => r.distanceM <= SEARCH_RADIUS_M)
      .sort((a, b) => b.at - a.at)
      // une station = même nom (sans casse ni espaces en trop), même carburant, à moins de 300 m : le plus récent l'emporte
      .filter((r, i, all) => all.findIndex((x) => sameName(x.station, r.station) && x.fuel === r.fuel && haversineMeters(x.lat, x.lng, r.lat, r.lng) <= SAME_STATION_M) === i)
      .sort((a, b) => a.distanceM - b.distanceM)
      .slice(0, MAX_RESULTS);
  }
}

@ApiTags('driver')
@ApiBearerAuth()
@Controller('driver/fuel-reports')
export class FuelReportsController {
  constructor(private readonly fuel: FuelReportsService) {}

  @Roles(UserRole.DRIVER) @Post()
  report(@CurrentUser() u: AuthUser, @Body() dto: FuelReportDto): Promise<FuelReport> {
    return this.fuel.report(u, dto);
  }

  /** Le dernier état connu de chaque station (essence et gasoil à part) */
  @Roles(UserRole.DRIVER) @Get()
  near(@CurrentUser() u: AuthUser, @Query() q: NearDto): ReturnType<FuelReportsService['near']> {
    if (!u.tenantId) throw new ForbiddenException();
    return this.fuel.near(u.tenantId, q.lat, q.lng);
  }
}

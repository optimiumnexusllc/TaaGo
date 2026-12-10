import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { haversineMeters } from '../../common/geo';
import { roundTo } from '../../common/util';
import { City, PromoCode, Ride, RideStatus, SurgeRule, Tenant, VehicleClass } from '../../database/entities';
import { RoutingService } from '../routing/routing.service';

export interface Quote {
  vehicleClassCode: string;
  name: string;
  seats: number;
  fare: number;
  fareBeforeDiscount: number;
  discount: number;
  surgeMultiplier: number;
  distanceM: number;
  durationS: number;
  currency: string;
  /** Mode « proposer mon prix » : prix minimum accepté */
  minOffer: number;
}

@Injectable()
export class PricingService {
  constructor(
    @InjectRepository(City) private readonly cities: Repository<City>,
    @InjectRepository(VehicleClass) private readonly classes: Repository<VehicleClass>,
    @InjectRepository(SurgeRule) private readonly surges: Repository<SurgeRule>,
    @InjectRepository(PromoCode) private readonly promos: Repository<PromoCode>,
    @InjectRepository(Ride) private readonly rides: Repository<Ride>,
    private readonly routing: RoutingService,
  ) {}

  /** Trouve la ville desservie qui contient le point de prise en charge */
  async cityFor(tenantId: string, lat: number, lng: number): Promise<City> {
    const cities = await this.cities.find({ where: { tenantId, active: true } });
    const city = cities
      .map((c) => ({ c, d: haversineMeters(lat, lng, c.centerLat, c.centerLng) }))
      .filter(({ c, d }) => d <= c.radiusKm * 1000)
      .sort((a, b) => a.d - b.d)[0]?.c;
    if (!city) throw new BadRequestException("Cette zone n'est pas encore desservie");
    return city;
  }

  computeFare(vc: VehicleClass, distanceM: number, durationS: number, surge: number): number {
    const raw = vc.baseFare + (vc.perKm * distanceM) / 1000 + (vc.perMinute * durationS) / 60;
    const fare = Math.max(vc.minimumFare, raw * surge) + vc.bookingFee;
    return roundTo(fare, vc.roundTo);
  }

  async surgeFor(tenant: Tenant, cityId: string, classCode: string, at = new Date()): Promise<number> {
    const rules = await this.surges.find({ where: { tenantId: tenant.id, cityId, active: true } });
    // heure locale du pays
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: tenant.timezone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(at);
    const hhmm = `${parts.find((p) => p.type === 'hour')!.value}:${parts.find((p) => p.type === 'minute')!.value}`;
    const dow = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.find((p) => p.type === 'weekday')!.value) + 1;
    let m = 1;
    for (const r of rules) {
      if (r.vehicleClassCode && r.vehicleClassCode !== classCode) continue;
      if (r.daysOfWeek.length && !r.daysOfWeek.includes(dow)) continue;
      if (r.startTime && r.endTime && !(hhmm >= r.startTime && hhmm < r.endTime)) continue;
      m = Math.max(m, r.multiplier);
    }
    return m;
  }

  async promoDiscount(tenantId: string, userId: string, code: string | undefined, fare: number) {
    if (!code) return { discount: 0, promo: null as PromoCode | null };
    const promo = await this.promos.findOne({ where: { tenantId, code: code.toUpperCase(), active: true } });
    if (!promo) throw new BadRequestException('Code promo invalide');
    if (promo.validUntil && promo.validUntil < new Date()) throw new BadRequestException('Code promo expiré');
    if (promo.maxUses != null && promo.usedCount >= promo.maxUses) throw new BadRequestException('Code promo épuisé');
    const usedByUser = await this.rides.count({
      where: { tenantId, passengerId: userId, promoCode: promo.code, status: In([RideStatus.SCHEDULED, RideStatus.SEARCHING, RideStatus.ACCEPTED, RideStatus.ARRIVED, RideStatus.IN_PROGRESS, RideStatus.COMPLETED]) },
    });
    if (usedByUser >= promo.maxUsesPerUser) throw new BadRequestException('Code promo déjà utilisé');
    let discount = Math.round((fare * promo.percentOff) / 100) + promo.amountOff;
    if (promo.maxDiscount != null) discount = Math.min(discount, promo.maxDiscount);
    return { discount: Math.min(discount, fare), promo };
  }

  async quotes(
    tenant: Tenant,
    userId: string,
    p: { pickupLat: number; pickupLng: number; dropoffLat: number; dropoffLng: number; promoCode?: string; stops?: { lat: number; lng: number }[] },
  ): Promise<{ cityId: string; quotes: Quote[] }> {
    const city = await this.cityFor(tenant.id, p.pickupLat, p.pickupLng);
    // itinéraire passant par les arrêts éventuels : somme des tronçons
    const points = [{ lat: p.pickupLat, lng: p.pickupLng }, ...(p.stops ?? []), { lat: p.dropoffLat, lng: p.dropoffLng }];
    const route = { distanceM: 0, durationS: 0 };
    for (let i = 0; i < points.length - 1; i++) {
      const leg = await this.routing.estimate(points[i].lat, points[i].lng, points[i + 1].lat, points[i + 1].lng);
      route.distanceM += leg.distanceM;
      route.durationS += leg.durationS;
    }
    // chaque arrêt compte 3 minutes d'attente
    route.durationS += (p.stops?.length ?? 0) * 180;
    const classes = await this.classes.find({ where: { tenantId: tenant.id, cityId: city.id, active: true }, order: { sortOrder: 'ASC' } });
    if (!classes.length) throw new NotFoundException('Aucun service disponible dans cette ville');
    const quotes: Quote[] = [];
    for (const vc of classes) {
      const surge = await this.surgeFor(tenant, city.id, vc.code);
      const before = this.computeFare(vc, route.distanceM, route.durationS, surge);
      const { discount } = await this.promoDiscount(tenant.id, userId, p.promoCode, before);
      quotes.push({
        vehicleClassCode: vc.code,
        name: vc.name,
        seats: vc.seats,
        fare: before - discount,
        fareBeforeDiscount: before,
        discount,
        surgeMultiplier: surge,
        distanceM: route.distanceM,
        durationS: route.durationS,
        currency: tenant.currency,
        minOffer: roundTo((before * tenant.negotiationMinPct) / 100, vc.roundTo),
      });
    }
    return { cityId: city.id, quotes };
  }

  /** Prix final à l'arrivée : recalculé sur la distance/durée réelles, plafonné à +25 % du devis */
  async finalFare(ride: Ride, actualDistanceM: number, actualDurationS: number): Promise<number> {
    const vc = await this.classes.findOneByOrFail({ tenantId: ride.tenantId, cityId: ride.cityId, code: ride.vehicleClassCode });
    const recomputed = this.computeFare(vc, actualDistanceM, actualDurationS, ride.surgeMultiplier) - ride.discount;
    const capped = Math.min(Math.max(recomputed, ride.estimatedFare), Math.round(ride.estimatedFare * 1.25));
    return roundTo(Math.max(capped, 0), vc.roundTo);
  }

  /** Prix sur le trajet réellement parcouru (fin anticipée), sans plancher sur le devis */
  async actualFare(ride: Ride, actualDistanceM: number, actualDurationS: number): Promise<number> {
    const vc = await this.classes.findOneByOrFail({ tenantId: ride.tenantId, cityId: ride.cityId, code: ride.vehicleClassCode });
    const fare = this.computeFare(vc, actualDistanceM, actualDurationS, ride.surgeMultiplier) - ride.discount;
    return roundTo(Math.min(Math.max(fare, 0), ride.estimatedFare), vc.roundTo);
  }

  async cancellationFee(ride: Ride): Promise<number> {
    const vc = await this.classes.findOneBy({ tenantId: ride.tenantId, cityId: ride.cityId, code: ride.vehicleClassCode });
    return vc?.cancellationFee ?? 0;
  }
}

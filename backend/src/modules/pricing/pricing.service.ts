import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { haversineMeters } from '../../common/geo';
import { roundTo } from '../../common/util';
import { Cargo, CargoExtras, City, PromoCode, Ride, RideStatus, ServiceType, SurgeRule, Tenant, VehicleClass } from '../../database/entities';
import { RoutingService } from '../routing/routing.service';

/** Catégorie à deux roues motorisées (motos-taxis, livraison à moto) */
export const isMoto = (vc: Pick<VehicleClass, 'code'>): boolean => vc.code === 'moto' || vc.code.startsWith('moto_');

/** Arrêté interministériel malien du 3 juin 2026 */
export const MOTO_OUTSIDE_NOTICE = 'Trajet hors agglomération : seules les motos de moins de 125 cm³ peuvent circuler (arrêté du 3 juin 2026). Nous vous envoyons un chauffeur dont la moto est autorisée.';

export interface Quote {
  /** Avertissement réglementaire à afficher avec ce prix */
  notice?: string;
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
  description?: string;
  /** Véhicules utilitaires : capacité et suppléments compris dans le prix */
  capacityKg?: number | null;
  volumeM3?: number | null;
  maxHelpers?: number;
  extras?: CargoExtras;
}

/**
 * Suppléments d'un chargement : déménageurs, étages sans ascenseur, assurance.
 * Montants fixes, ajoutés au prix du trajet (et conservés au recalcul final).
 */
export function cargoExtras(vc: VehicleClass, cargo?: Cargo | null): CargoExtras {
  if (!cargo) return { helpers: 0, floors: 0, insurance: 0, total: 0 };
  const helpers = Math.min(cargo.helpers ?? 0, vc.maxHelpers) * vc.helperFee;
  const floorsCount = (cargo.elevatorPickup ? 0 : cargo.floorsPickup ?? 0) + (cargo.elevatorDropoff ? 0 : cargo.floorsDropoff ?? 0);
  const floors = floorsCount * vc.floorFee;
  const insurance = Math.round(((cargo.declaredValue ?? 0) * vc.insuranceRateBps) / 10_000);
  // offre de saison : prix unitaire posé par le serveur, jamais par le client
  const season = Math.max(0, Math.round((cargo.units ?? 0) * (cargo.unitFee ?? 0)));
  return { helpers, floors, insurance, ...(season && { season }), total: helpers + floors + insurance + season };
}

/** La catégorie peut-elle transporter ce chargement ? (sinon : raison, en clair) */
export function cargoFits(vc: VehicleClass, cargo?: Cargo | null): string | null {
  if (!cargo) return null;
  if (cargo.weightKg && vc.capacityKg && cargo.weightKg > vc.capacityKg) return `charge maximale ${vc.capacityKg} kg`;
  if (cargo.volumeM3 && vc.volumeM3 && cargo.volumeM3 > vc.volumeM3) return `volume maximal ${vc.volumeM3} m³`;
  if ((cargo.helpers ?? 0) > vc.maxHelpers) return vc.maxHelpers ? `${vc.maxHelpers} déménageurs maximum` : 'sans déménageurs';
  return null;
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

  /** Supplément carburant d'un trajet, en pourcentage fixé par la marque (0 à 30) */
  static fuelSurcharge(tenant: Tenant, tripFare: number): number {
    const pct = Math.min(Math.max(tenant.fuelSurchargePct ?? 0, 0), 30);
    return pct ? Math.round((tripFare * pct) / 100) : 0;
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
      if (r.startTime && r.endTime) {
        // plage qui passe minuit (22:00–02:00) : avant la fin OU après le début
        const inside = r.startTime <= r.endTime ? hhmm >= r.startTime && hhmm < r.endTime : hhmm >= r.startTime || hhmm < r.endTime;
        if (!inside) continue;
      }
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
    p: {
      pickupLat: number; pickupLng: number; dropoffLat: number; dropoffLng: number; promoCode?: string;
      stops?: { lat: number; lng: number }[]; serviceType?: ServiceType; cargo?: Cargo | null;
    },
  ): Promise<{ cityId: string; quotes: Quote[]; unavailable: { vehicleClassCode: string; name: string; reason: string }[] }> {
    const service = p.serviceType ?? 'ride';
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
    const all = await this.classes.find({ where: { tenantId: tenant.id, cityId: city.id, active: true }, order: { sortOrder: 'ASC' } });
    // arrivée dans une autre zone desservie : une catégorie absente là-bas n'y va pas (ex. une
    // localité où la marque ne propose pas de moto)
    const dest = await this.cityFor(tenant.id, p.dropoffLat, p.dropoffLng).catch(() => null);
    // un arrêt hors de toute zone desservie : trajet hors agglomération (règle des 125 cm³ au Mali)
    const stopOutside = (await Promise.all((p.stops ?? []).map((s) => this.cityFor(tenant.id, s.lat, s.lng).then(() => false, () => true)))).some(Boolean);
    const destCodes = dest && dest.id !== city.id
      ? new Set((await this.classes.find({ where: { tenantId: tenant.id, cityId: dest.id, active: true }, select: ['code'] })).map((c) => c.code))
      : null;
    const classes = all.filter((vc) => (vc.services ?? ['ride', 'delivery']).includes(service) && (!destCodes || destCodes.has(vc.code)));
    if (!classes.length) throw new NotFoundException('Ce service n’est pas disponible dans cette ville');
    const quotes: Quote[] = [];
    const unavailable: { vehicleClassCode: string; name: string; reason: string }[] = [];
    for (const vc of classes) {
      const misfit = cargoFits(vc, p.cargo);
      if (misfit) {
        unavailable.push({ vehicleClassCode: vc.code, name: vc.name, reason: misfit });
        continue;
      }
      const surge = await this.surgeFor(tenant, city.id, vc.code);
      const cargo = cargoExtras(vc, p.cargo);
      // la majoration s'applique au trajet, pas aux déménageurs ni à l'assurance ; le supplément
      // carburant non plus : il est calculé sur le trajet et affiché à part
      const trip = this.computeFare(vc, route.distanceM, route.durationS, surge);
      const fuel = PricingService.fuelSurcharge(tenant, trip);
      const extras = fuel ? { ...cargo, fuel, total: cargo.total + fuel } : cargo;
      const before = roundTo(trip + extras.total, vc.roundTo);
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
        description: vc.description,
        capacityKg: vc.capacityKg ?? null,
        volumeM3: vc.volumeM3 ?? null,
        maxHelpers: vc.maxHelpers,
        extras,
        ...(isMoto(vc) && (!dest || stopOutside) && { notice: MOTO_OUTSIDE_NOTICE }),
      });
    }
    if (!quotes.length && unavailable.length) {
      throw new BadRequestException({ message: 'Aucun véhicule ne peut transporter ce chargement', code: 'CARGO_TOO_LARGE', unavailable });
    }
    return { cityId: city.id, quotes, unavailable };
  }

  /** Prix final à l'arrivée : recalculé sur la distance/durée réelles, plafonné à +25 % du devis */
  async finalFare(ride: Ride, actualDistanceM: number, actualDurationS: number): Promise<number> {
    const vc = await this.classes.findOneByOrFail({ tenantId: ride.tenantId, cityId: ride.cityId, code: ride.vehicleClassCode });
    const recomputed = this.computeFare(vc, actualDistanceM, actualDurationS, ride.surgeMultiplier) + (ride.extras?.total ?? 0) - ride.discount;
    const capped = Math.min(Math.max(recomputed, ride.estimatedFare), Math.round(ride.estimatedFare * 1.25));
    return roundTo(Math.max(capped, 0), vc.roundTo);
  }

  /** Prix sur le trajet réellement parcouru (fin anticipée), sans plancher sur le devis */
  async actualFare(ride: Ride, actualDistanceM: number, actualDurationS: number): Promise<number> {
    const vc = await this.classes.findOneByOrFail({ tenantId: ride.tenantId, cityId: ride.cityId, code: ride.vehicleClassCode });
    const fare = this.computeFare(vc, actualDistanceM, actualDurationS, ride.surgeMultiplier) + (ride.extras?.total ?? 0) - ride.discount;
    return roundTo(Math.min(Math.max(fare, 0), ride.estimatedFare), vc.roundTo);
  }

  /** Catégories actives d'une ville, pour un service (course, livraison…) */
  async activeClassCodes(tenantId: string, cityId: string, service = 'ride'): Promise<string[]> {
    const rows = await this.classes.find({ where: { tenantId, cityId, active: true }, select: ['code', 'services'] });
    return [...new Set(rows.filter((r) => (r.services ?? []).includes(service as never)).map((r) => r.code))];
  }

  /** Attente au point de départ : minutes gratuites de la catégorie, puis prix de la minute */
  async waitingTerms(ride: Pick<Ride, 'tenantId' | 'cityId' | 'vehicleClassCode'>): Promise<{ freeMinutes: number; perMinute: number; roundTo: number }> {
    const vc = await this.classes.findOneBy({ tenantId: ride.tenantId, cityId: ride.cityId, code: ride.vehicleClassCode });
    return { freeMinutes: vc?.freeWaitMinutes ?? 3, perMinute: vc ? vc.waitPerMinute || vc.perMinute : 0, roundTo: vc?.roundTo ?? 1 };
  }

  /**
   * Attente facturée : minutes entières passées au-delà des minutes gratuites, comptées depuis l'arrivée
   * du chauffeur (ou l'heure réservée, si elle est plus tardive), 15 minutes facturées au plus.
   */
  async waitingFee(ride: Ride, at: Date = new Date()): Promise<number> {
    if (!ride.arrivedAt) return 0;
    const t = await this.waitingTerms(ride);
    const from = Math.max(new Date(ride.arrivedAt).getTime(), ride.scheduledAt ? new Date(ride.scheduledAt).getTime() : 0);
    const paid = Math.min(Math.max(Math.floor((at.getTime() - from) / 60_000) - t.freeMinutes, 0), 15);
    return paid ? roundTo(paid * t.perMinute, t.roundTo) : 0;
  }

  async cancellationFee(ride: Ride): Promise<number> {
    const vc = await this.classes.findOneBy({ tenantId: ride.tenantId, cityId: ride.cityId, code: ride.vehicleClassCode });
    return vc?.cancellationFee ?? 0;
  }
}

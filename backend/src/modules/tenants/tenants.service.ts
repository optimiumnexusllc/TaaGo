import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { City, DEFAULT_FEATURES, Tenant, VehicleClass } from '../../database/entities';

@Injectable()
export class TenantsService {
  private cache = new Map<string, { tenant: Tenant; at: number }>();

  constructor(
    @InjectRepository(Tenant) private readonly tenants: Repository<Tenant>,
    @InjectRepository(City) private readonly cities: Repository<City>,
    @InjectRepository(VehicleClass) private readonly classes: Repository<VehicleClass>,
  ) {}

  async bySlug(slug: string): Promise<Tenant> {
    const hit = this.cache.get(slug);
    if (hit && Date.now() - hit.at < 30_000) return hit.tenant;
    const tenant = await this.tenants.findOne({ where: { slug, active: true } });
    if (!tenant) throw new NotFoundException(`Marque inconnue : ${slug}`);
    this.cache.set(slug, { tenant, at: Date.now() });
    return tenant;
  }

  async byId(id: string): Promise<Tenant> {
    const tenant = await this.tenants.findOne({ where: { id } });
    if (!tenant) throw new NotFoundException('Marque introuvable');
    return tenant;
  }

  /** Options de la marque complétées par les valeurs par défaut (anciennes marques) */
  static features(t: Tenant) {
    return { ...DEFAULT_FEATURES, ...t.features };
  }

  invalidate() {
    this.cache.clear();
  }

  /**
   * Configuration publique lue par les apps mobiles au démarrage : c'est le cœur
   * du white label (nom, couleurs, logo, langues, devise, moyens de paiement, villes).
   */
  async publicConfig(slug: string) {
    const t = await this.bySlug(slug);
    // la ville principale (la plus grande zone) d'abord, puis les localités voisines
    const cities = await this.cities.find({ where: { tenantId: t.id, active: true }, order: { radiusKm: 'DESC', name: 'ASC' } });
    const classes = await this.classes.find({
      where: { tenantId: t.id, active: true },
      order: { sortOrder: 'ASC' },
    });
    return {
      slug: t.slug,
      name: t.name,
      countryCode: t.countryCode,
      currency: t.currency,
      currencyDecimals: t.currencyDecimals,
      defaultLocale: t.defaultLocale,
      locales: t.locales,
      timezone: t.timezone,
      phonePrefix: t.phonePrefix,
      branding: t.branding,
      features: { ...DEFAULT_FEATURES, ...t.features },
      negotiationMinPct: t.negotiationMinPct,
      fuelSurchargePct: t.fuelSurchargePct,
      support: { phone: t.supportPhone, whatsapp: t.supportWhatsapp, email: t.supportEmail },
      // conformité et souveraineté, affichées dans les apps (« À propos ») et sur le suivi public
      legal: { name: t.legalName ?? null, operatorLicenseRef: t.operatorLicenseRef ?? null, dataRegion: process.env.DATA_REGION ?? null },
      map: { tilesUrl: process.env.MAP_TILES_URL ?? 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png' },
      paymentMethods: t.paymentProviders
        .filter((p) => p.enabled)
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
        .map((p) => ({ method: p.method, label: p.label ?? p.method, minAmount: p.minAmount ?? null, maxAmount: p.maxAmount ?? null })),
      cities: cities.map((c) => ({
        id: c.id,
        name: c.name,
        center: { lat: c.centerLat, lng: c.centerLng },
        radiusKm: c.radiusKm,
        vehicleClasses: classes
          .filter((v) => v.cityId === c.id)
          .map((v) => ({ code: v.code, name: v.name, description: v.description, seats: v.seats, iconUrl: v.iconUrl })),
      })),
    };
  }
}

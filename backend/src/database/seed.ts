/**
 * Données de démarrage : marque TAAGO Mali (Bamako) + exemple de 2e marque
 * (Côte d'Ivoire) pour illustrer le white label, et comptes du back-office.
 * Les tarifs sont des VALEURS DE DÉPART à calibrer sur le marché local.
 *
 *   SEED_SUPERADMIN_EMAIL / SEED_SUPERADMIN_PASSWORD  (obligatoires en production)
 */
import * as bcrypt from 'bcryptjs';
import dataSource from './data-source';
import { City, IncentiveProgram, PaymentMethod, SubscriptionPlan, SurgeRule, Tenant, User, UserRole, VehicleClass } from './entities';

async function main() {
  const ds = await dataSource.initialize();
  await ds.runMigrations();
  const tenants = ds.getRepository(Tenant);
  const cities = ds.getRepository(City);
  const classes = ds.getRepository(VehicleClass);
  const users = ds.getRepository(User);

  async function upsertTenant(t: Partial<Tenant>) {
    const existing = await tenants.findOneBy({ slug: t.slug! });
    return existing ?? tenants.save(tenants.create(t));
  }

  const mali = await upsertTenant({
    slug: 'taago-ml',
    name: 'Taago Mali',
    countryCode: 'ML',
    currency: 'XOF',
    currencyDecimals: 0,
    defaultLocale: 'fr',
    locales: ['fr', 'bm', 'en'],
    timezone: 'Africa/Bamako',
    phonePrefix: '+223',
    commissionBps: 1500,
    driverMinBalance: -5000,
    supportPhone: '+22300000000',
    supportWhatsapp: '+22300000000',
    branding: {
      appName: 'Taago',
      primaryColor: '#00D69B',
      secondaryColor: '#22D3EE',
      accentColor: '#FFC53D',
      logoUrl: `${process.env.PUBLIC_URL ?? 'http://localhost:3000'}/icon-512.png`,
      legalName: 'Taago SARL',
    },
    paymentProviders: [
      { method: PaymentMethod.CASH, provider: 'cash', enabled: true, label: 'Espèces' },
      { method: PaymentMethod.ORANGE_MONEY, provider: 'cinetpay', enabled: true, label: 'Orange Money' },
      { method: PaymentMethod.MOOV_MONEY, provider: 'cinetpay', enabled: true, label: 'Moov Money' },
      { method: PaymentMethod.WAVE, provider: 'wave', enabled: true, label: 'Wave' },
    ],
  });

  const ci = await upsertTenant({
    slug: 'partenaire-ci',
    name: 'Exemple marque partenaire (CI)',
    countryCode: 'CI',
    currency: 'XOF',
    currencyDecimals: 0,
    defaultLocale: 'fr',
    locales: ['fr', 'en'],
    timezone: 'Africa/Abidjan',
    phonePrefix: '+225',
    commissionBps: 1800,
    driverMinBalance: -10000,
    active: false,
    branding: { appName: 'Partenaire Go', primaryColor: '#1D3557', secondaryColor: '#F1FAEE' },
    paymentProviders: [
      { method: PaymentMethod.CASH, provider: 'cash', enabled: true, label: 'Espèces' },
      { method: PaymentMethod.ORANGE_MONEY, provider: 'cinetpay', enabled: true, label: 'Orange Money' },
      { method: PaymentMethod.MTN_MOMO, provider: 'cinetpay', enabled: true, label: 'MTN MoMo' },
      { method: PaymentMethod.MOOV_MONEY, provider: 'cinetpay', enabled: true, label: 'Moov Money' },
      { method: PaymentMethod.WAVE, provider: 'wave', enabled: true, label: 'Wave' },
    ],
  });

  async function city(tenantId: string, name: string, lat: number, lng: number, radiusKm: number) {
    return (await cities.findOneBy({ tenantId, name })) ?? cities.save(cities.create({ tenantId, name, centerLat: lat, centerLng: lng, radiusKm }));
  }
  const bamako = await city(mali.id, 'Bamako', 12.6392, -8.0029, 30);
  await city(ci.id, 'Abidjan', 5.3600, -4.0083, 35);

  const grid = [
    { code: 'moto', name: 'Moto', description: 'Moto-taxi, rapide dans les embouteillages', seats: 1, baseFare: 200, perKm: 100, perMinute: 10, minimumFare: 500, cancellationFee: 200, sortOrder: 1 },
    { code: 'eco', name: 'Éco', description: 'Voiture économique', seats: 4, baseFare: 500, perKm: 250, perMinute: 20, minimumFare: 1000, cancellationFee: 500, sortOrder: 2 },
    { code: 'confort', name: 'Confort', description: 'Voiture climatisée récente', seats: 4, baseFare: 1000, perKm: 350, perMinute: 30, minimumFare: 2000, cancellationFee: 1000, sortOrder: 3 },
    { code: 'tricycle', name: 'Tricycle', description: 'Petits transports de marchandises', seats: 1, baseFare: 500, perKm: 200, perMinute: 10, minimumFare: 1000, cancellationFee: 300, sortOrder: 4 },
  ];
  for (const g of grid) {
    if (!(await classes.findOneBy({ cityId: bamako.id, code: g.code }))) {
      await classes.save(classes.create({ ...g, tenantId: mali.id, cityId: bamako.id, bookingFee: 0, roundTo: 50 }));
    }
  }
  const surges = ds.getRepository(SurgeRule);
  if (!(await surges.countBy({ cityId: bamako.id }))) {
    await surges.save([
      surges.create({ tenantId: mali.id, cityId: bamako.id, label: 'Pointe du matin', multiplier: 1.2, daysOfWeek: [1, 2, 3, 4, 5], startTime: '07:00', endTime: '09:00' }),
      surges.create({ tenantId: mali.id, cityId: bamako.id, label: 'Pointe du soir', multiplier: 1.3, daysOfWeek: [1, 2, 3, 4, 5], startTime: '17:00', endTime: '20:00' }),
    ]);
  }

  // forfaits chauffeur sans commission (prix indicatifs à calibrer)
  const plans = ds.getRepository(SubscriptionPlan);
  if (!(await plans.countBy({ tenantId: mali.id }))) {
    await plans.save([
      plans.create({ tenantId: mali.id, name: 'Journée', durationHours: 24, price: 2000, sortOrder: 1 }),
      plans.create({ tenantId: mali.id, name: 'Semaine', durationHours: 168, price: 12000, sortOrder: 2 }),
      plans.create({ tenantId: mali.id, name: 'Mois', durationHours: 720, price: 45000, sortOrder: 3 }),
    ]);
  }
  // objectif de lancement
  const programs = ds.getRepository(IncentiveProgram);
  if (!(await programs.countBy({ tenantId: mali.id }))) {
    const start = new Date();
    await programs.save(
      programs.create({
        tenantId: mali.id,
        name: 'Défi de lancement',
        description: '30 courses en 7 jours = prime de 5 000 FCFA',
        ridesTarget: 30,
        bonus: 5000,
        startsAt: start,
        endsAt: new Date(start.getTime() + 7 * 86400_000),
      }),
    );
  }

  const prod = process.env.NODE_ENV === 'production';
  const email = process.env.SEED_SUPERADMIN_EMAIL ?? 'admin@taago.local';
  const password = process.env.SEED_SUPERADMIN_PASSWORD ?? (prod ? undefined : 'ChangezMoi2026!');
  if (!password) throw new Error('SEED_SUPERADMIN_PASSWORD requis en production');
  if (!(await users.findOneBy({ email }))) {
    await users.save(users.create({ email, passwordHash: await bcrypt.hash(password, 12), role: UserRole.SUPERADMIN, firstName: 'Super', lastName: 'Admin', tenantId: null }));
    console.log(`Superadmin créé : ${email}`);
  }
  console.log(`Marques : ${mali.slug}, ${ci.slug} — ville Bamako prête.`);
  await ds.destroy();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

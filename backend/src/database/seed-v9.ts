/**
 * Données de départ de la version 9, par pays (idempotent : rien n'est recréé si déjà présent).
 * Prix et horaires INDICATIFS, à ajuster dans le back-office avant le lancement.
 */
import { DataSource } from 'typeorm';
import { CatalogItem, City, Corridor, Landmark, Line, RelayPoint, RewardItem, SchoolRoute, SeasonalOffer, Tenant, User, UserRole } from './entities';
import { normalize } from '../modules/v9/ussd-texts';

type Place = [name: string, lat: number, lng: number, kind?: string, aliases?: string[]];

const COUNTRY: Record<string, {
  city: string;
  places: Place[];
  lines: Partial<Line>[];
  corridors: Partial<Corridor>[];
  catalog: Partial<CatalogItem>[];
  rewards: Partial<RewardItem>[];
  school: { name: string; schoolName: string; lat: number; lng: number; price: number };
  relay: { name: string; address: string; lat: number; lng: number };
  depot: { lat: number; lng: number; address: string };
  vendorPhone: string;
  relayPhone: string;
}> = {
  ML: {
    city: 'Bamako',
    places: [
      ['Grand marché', 12.6527, -7.9915, 'marche', ['grand marche', 'marche central', 'dabanani']],
      ['Badalabougou', 12.6295, -7.9978, 'quartier'],
      ['Hamdallaye ACI 2000', 12.6363, -8.0261, 'quartier', ['aci', 'aci 2000', 'hamdallaye']],
      ['Hippodrome', 12.6556, -7.9781, 'quartier'],
      ['Kalaban Coura', 12.5866, -7.9967, 'quartier', ['kalaban']],
      ['Lafiabougou', 12.6407, -8.0436, 'quartier'],
      ['Banconi', 12.6773, -7.9727, 'quartier'],
      ['Faladié', 12.6022, -7.9562, 'quartier', ['faladie']],
      ['Sogoniko (gare routière)', 12.6014, -7.9810, 'gare', ['sogoniko', 'gare routiere']],
      ['Magnambougou', 12.6145, -7.9391, 'quartier'],
      ['Aéroport Modibo Keïta', 12.5335, -7.9499, 'repere', ['aeroport', 'senou']],
      ['Hôpital Gabriel Touré', 12.6488, -7.9957, 'hopital', ['gabriel toure']],
      ['Djélibougou', 12.6695, -7.9653, 'quartier', ['djelibougou']],
      ['Niaréla', 12.6455, -7.9775, 'quartier', ['niarela']],
    ],
    lines: [
      { kind: 'intercity', code: 'BKO-SEG', name: 'Bamako – Ségou', operatorName: 'Compagnie partenaire', origin: 'Bamako (Sogoniko)', destination: 'Ségou', seatPrice: 5000, durationMinutes: 240, parcelBaseFee: 1500, parcelPerKg: 150, stops: [{ name: 'Fana', minutes: 120 }] },
      { kind: 'intercity', code: 'BKO-SIK', name: 'Bamako – Sikasso', operatorName: 'Compagnie partenaire', origin: 'Bamako (Sogoniko)', destination: 'Sikasso', seatPrice: 7500, durationMinutes: 360, parcelBaseFee: 2000, parcelPerKg: 150, stops: [{ name: 'Bougouni', minutes: 180 }] },
      { kind: 'intercity', code: 'BKO-MPT', name: 'Bamako – Mopti', operatorName: 'Compagnie partenaire', origin: 'Bamako (Sogoniko)', destination: 'Mopti', seatPrice: 12500, durationMinutes: 600, parcelBaseFee: 2500, parcelPerKg: 200, stops: [{ name: 'Ségou', minutes: 240 }, { name: 'San', minutes: 420 }] },
      { kind: 'intercity', code: 'BKO-KAY', name: 'Bamako – Kayes', operatorName: 'Compagnie partenaire', origin: 'Bamako (Sogoniko)', destination: 'Kayes', seatPrice: 12500, durationMinutes: 600, parcelBaseFee: 2500, parcelPerKg: 200, stops: [{ name: 'Kati', minutes: 30 }, { name: 'Diéma', minutes: 360 }] },
      { kind: 'urban', code: 'SOT-BAN-GM', name: 'Sotrama Banconi – Grand marché', origin: 'Banconi', destination: 'Grand marché', seatPrice: 250, durationMinutes: 35 },
      { kind: 'urban', code: 'SOT-KAL-GM', name: 'Sotrama Kalaban Coura – Grand marché', origin: 'Kalaban Coura', destination: 'Grand marché', seatPrice: 300, durationMinutes: 45 },
    ],
    corridors: [
      { code: 'DKR-BKO', name: 'Dakar – Bamako', origin: 'Dakar', destination: 'Bamako', borderPoints: ['Kidira (Sénégal)', 'Diboli (Mali)'], distanceKm: 1250, typicalDays: 4, requiredDocs: ['lettre_voiture', 'facture', 'declaration_douane'], blackSpots: ['Tambacounda – Kidira', 'Diboli – Kayes'] },
      { code: 'ABJ-BKO', name: 'Abidjan – Bamako', origin: 'Abidjan', destination: 'Bamako', borderPoints: ['Pogo (Côte d’Ivoire)', 'Zégoua (Mali)'], distanceKm: 1150, typicalDays: 3, requiredDocs: ['lettre_voiture', 'facture', 'declaration_douane', 'certificat_origine'], blackSpots: ['Ferkessédougou – Pogo'] },
      { code: 'CKY-BKO', name: 'Conakry – Bamako', origin: 'Conakry', destination: 'Bamako', borderPoints: ['Kourémalé'], distanceKm: 980, typicalDays: 3, requiredDocs: ['lettre_voiture', 'facture', 'declaration_douane'], blackSpots: ['Siguiri – Kourémalé'] },
      { code: 'BKO-GAO', name: 'Bamako – Gao', origin: 'Bamako', destination: 'Gao', borderPoints: [], distanceKm: 1200, typicalDays: 3, requiredDocs: ['lettre_voiture', 'facture'], blackSpots: ['Sévaré – Gao'] },
    ],
    catalog: [
      { category: 'gaz', name: 'Bonbonne de gaz 6 kg (recharge)', unitPrice: 3500, requiresEmptyReturn: true, sortOrder: 1 },
      { category: 'gaz', name: 'Bonbonne de gaz 12 kg (recharge)', unitPrice: 7000, requiresEmptyReturn: true, sortOrder: 2 },
      { category: 'eau', name: 'Pack d’eau minérale 6 × 1,5 L', unitPrice: 2500, sortOrder: 1 },
      { category: 'eau', name: 'Bidon d’eau 19 L', unitPrice: 1500, sortOrder: 2 },
    ],
    rewards: [
      { label: 'Crédit Orange 500 F', kind: 'airtime', operator: 'Orange', pointsCost: 600, value: 500 },
      { label: 'Crédit Moov 1 000 F', kind: 'airtime', operator: 'Moov', pointsCost: 1150, value: 1000 },
      { label: 'Forfait internet Orange 1 Go', kind: 'data', operator: 'Orange', pointsCost: 1500, value: 1000 },
    ],
    school: { name: 'ACI 2000 – Lycée', schoolName: 'Lycée (exemple, à renommer)', lat: 12.6380, lng: -8.0200, price: 17500 },
    relay: { name: 'Boutique relais Hippodrome', address: 'Rue 234, Hippodrome', lat: 12.6560, lng: -7.9790 },
    depot: { lat: 12.6290, lng: -7.9700, address: 'Zone industrielle' },
    vendorPhone: '70000001',
    relayPhone: '70000002',
  },
  NE: {
    city: 'Niamey',
    places: [
      ['Grand marché', 13.5137, 2.1098, 'marche', ['grand marche', 'kasuwa']],
      ['Petit marché', 13.5098, 2.1132, 'marche', ['petit marche']],
      ['Plateau', 13.5200, 2.1015, 'quartier'],
      ['Harobanda', 13.4985, 2.1214, 'quartier'],
      ['Lazaret', 13.5390, 2.0868, 'quartier'],
      ['Koira Kano', 13.5476, 2.1112, 'quartier', ['koirakano']],
      ['Bobiel', 13.5480, 2.1356, 'quartier'],
      ['Talladjé', 13.4973, 2.1540, 'quartier', ['talladje']],
      ['Gamkallé', 13.5034, 2.1335, 'quartier', ['gamkalle']],
      ['Wadata (gare routière)', 13.5250, 2.1370, 'gare', ['wadata', 'gare routiere', 'autogare']],
      ['Aéroport Diori Hamani', 13.4815, 2.1836, 'repere', ['aeroport']],
      ['Hôpital national', 13.5156, 2.1060, 'hopital', ['hopital national']],
      ['Recasement', 13.5312, 2.0791, 'quartier'],
      ['Yantala', 13.5268, 2.0861, 'quartier'],
    ],
    lines: [
      { kind: 'intercity', code: 'NIM-ZIN', name: 'Niamey – Zinder', operatorName: 'Compagnie partenaire', origin: 'Niamey (Wadata)', destination: 'Zinder', seatPrice: 19000, durationMinutes: 840, parcelBaseFee: 2500, parcelPerKg: 200, stops: [{ name: 'Dosso', minutes: 150 }, { name: 'Birni N’Konni', minutes: 360 }, { name: 'Maradi', minutes: 600 }] },
      { kind: 'intercity', code: 'NIM-MAR', name: 'Niamey – Maradi', operatorName: 'Compagnie partenaire', origin: 'Niamey (Wadata)', destination: 'Maradi', seatPrice: 14500, durationMinutes: 600, parcelBaseFee: 2000, parcelPerKg: 200, stops: [{ name: 'Dosso', minutes: 150 }, { name: 'Birni N’Konni', minutes: 360 }] },
      { kind: 'intercity', code: 'NIM-TAH', name: 'Niamey – Tahoua', operatorName: 'Compagnie partenaire', origin: 'Niamey (Wadata)', destination: 'Tahoua', seatPrice: 10500, durationMinutes: 480, parcelBaseFee: 2000, parcelPerKg: 150, stops: [{ name: 'Dosso', minutes: 150 }, { name: 'Birni N’Konni', minutes: 360 }] },
      { kind: 'intercity', code: 'NIM-DOS', name: 'Niamey – Dosso', operatorName: 'Compagnie partenaire', origin: 'Niamey (Wadata)', destination: 'Dosso', seatPrice: 3000, durationMinutes: 150, parcelBaseFee: 1000, parcelPerKg: 100 },
      { kind: 'urban', code: 'TC-GM-AERO', name: 'Taxi collectif Grand marché – Aéroport', origin: 'Grand marché', destination: 'Aéroport', seatPrice: 500, durationMinutes: 25 },
      { kind: 'urban', code: 'TC-HAR-PM', name: 'Taxi collectif Harobanda – Petit marché', origin: 'Harobanda', destination: 'Petit marché', seatPrice: 300, durationMinutes: 15 },
    ],
    corridors: [
      { code: 'COO-NIM', name: 'Cotonou – Niamey', origin: 'Cotonou', destination: 'Niamey', borderPoints: ['Malanville (Bénin)', 'Gaya (Niger)'], distanceKm: 1050, typicalDays: 3, requiredDocs: ['lettre_voiture', 'facture', 'declaration_douane'], blackSpots: ['Kandi – Malanville', 'Gaya – Dosso'] },
      { code: 'LFW-NIM', name: 'Lomé – Niamey', origin: 'Lomé', destination: 'Niamey', borderPoints: ['Cinkassé (Togo / Burkina Faso)', 'Kantchari (Burkina Faso / Niger)'], distanceKm: 1250, typicalDays: 4, requiredDocs: ['lettre_voiture', 'facture', 'declaration_douane', 'certificat_origine'], blackSpots: ['Fada N’Gourma – Kantchari', 'Kantchari – Niamey'] },
      { code: 'NIM-AGZ', name: 'Niamey – Agadez', origin: 'Niamey', destination: 'Agadez', borderPoints: [], distanceKm: 950, typicalDays: 2, requiredDocs: ['lettre_voiture', 'facture'], blackSpots: ['Tahoua – Agadez', 'Abalak – Agadez'] },
      { code: 'NIM-ZIN', name: 'Niamey – Zinder', origin: 'Niamey', destination: 'Zinder', borderPoints: [], distanceKm: 900, typicalDays: 2, requiredDocs: ['lettre_voiture', 'facture'], blackSpots: ['Birni N’Konni – Maradi'] },
    ],
    catalog: [
      { category: 'gaz', name: 'Bonbonne de gaz 6 kg (recharge)', unitPrice: 3000, requiresEmptyReturn: true, sortOrder: 1 },
      { category: 'gaz', name: 'Bonbonne de gaz 12,5 kg (recharge)', unitPrice: 6250, requiresEmptyReturn: true, sortOrder: 2 },
      { category: 'eau', name: 'Pack d’eau minérale 6 × 1,5 L', unitPrice: 2500, sortOrder: 1 },
      { category: 'eau', name: 'Bidon d’eau 20 L', unitPrice: 1500, sortOrder: 2 },
    ],
    rewards: [
      { label: 'Crédit Airtel 500 F', kind: 'airtime', operator: 'Airtel', pointsCost: 600, value: 500 },
      { label: 'Crédit Moov 1 000 F', kind: 'airtime', operator: 'Moov', pointsCost: 1150, value: 1000 },
      { label: 'Forfait internet Airtel 1 Go', kind: 'data', operator: 'Airtel', pointsCost: 1500, value: 1000 },
    ],
    school: { name: 'Plateau – Collège', schoolName: 'Collège (exemple, à renommer)', lat: 13.5210, lng: 2.1030, price: 15000 },
    relay: { name: 'Boutique relais Plateau', address: 'Avenue de la Mairie, Plateau', lat: 13.5195, lng: 2.1020 },
    depot: { lat: 13.5300, lng: 2.1450, address: 'Route de Ouallam' },
    vendorPhone: '90000001',
    relayPhone: '90000002',
  },
};

export async function seedV9(ds: DataSource) {
  const tenants = await ds.getRepository(Tenant).find();
  for (const t of tenants) {
    const c = COUNTRY[t.countryCode];
    if (!c) continue;
    const city = await ds.getRepository(City).findOneBy({ tenantId: t.id, name: c.city });
    if (!city) continue;
    if (await ds.getRepository(Landmark).count({ where: { tenantId: t.id } })) continue;

    await ds.getRepository(Landmark).save(c.places.map(([name, lat, lng, kind, aliases], i) => ({
      tenantId: t.id, cityId: city.id, name, lat, lng, kind: kind ?? 'quartier', sortOrder: i, aliases: (aliases ?? []).map(normalize),
    })));
    await ds.getRepository(Line).save(c.lines.map((l) => ({ ...l, tenantId: t.id, cityId: l.kind === 'urban' ? city.id : null })));
    await ds.getRepository(Corridor).save(c.corridors.map((x) => ({ ...x, tenantId: t.id })));
    await ds.getRepository(RewardItem).save(c.rewards.map((x) => ({ ...x, tenantId: t.id })));

    const users = ds.getRepository(User);
    const prefix = t.phonePrefix;
    const userFor = async (local: string, firstName: string) =>
      (await users.findOneBy({ tenantId: t.id, phone: `${prefix}${local}` })) ??
      users.save(users.create({ tenantId: t.id, phone: `${prefix}${local}`, firstName, role: UserRole.PASSENGER, locale: t.defaultLocale }));
    const vendor = await userFor(c.vendorPhone, 'Dépôt central');
    const relayOwner = await userFor(c.relayPhone, 'Relais');
    await ds.getRepository(CatalogItem).save(c.catalog.map((x) => ({
      ...x, tenantId: t.id, cityId: city.id, vendorUserId: vendor.id, vendorName: 'Dépôt central (exemple)', pickupLat: c.depot.lat, pickupLng: c.depot.lng, pickupAddress: c.depot.address,
    })));
    await ds.getRepository(RelayPoint).save({ tenantId: t.id, cityId: city.id, ownerUserId: relayOwner.id, ...c.relay, hours: '8h-21h', feePerParcel: 200, capacity: 40 });
    await ds.getRepository(SchoolRoute).save({
      tenantId: t.id, cityId: city.id, name: c.school.name, schoolName: c.school.schoolName, schoolLat: c.school.lat, schoolLng: c.school.lng,
      monthlyPrice: c.school.price, seats: 14, morningTime: '06:45', afternoonTime: '17:15', days: [1, 2, 3, 4, 5],
    });
    // offre de saison d'exemple, ouverte 60 jours : à recaler sur les dates de Tabaski
    const now = Date.now();
    await ds.getRepository(SeasonalOffer).save([
      {
        tenantId: t.id, code: 'tabaski', title: 'Tabaski : transport de moutons', description: 'Du marché à bétail jusqu’à la maison, par tricycle ou camionnette.',
        serviceType: 'delivery', vehicleClassCodes: [], unitLabel: 'mouton', unitFee: 1000, maxUnits: 10, startsAt: new Date(now - 86400_000), endsAt: new Date(now + 60 * 86400_000),
      },
      {
        tenantId: t.id, code: 'demenagement-rentree', title: 'Rentrée : déménagements étudiants', description: 'Petits déménagements à prix fixe par carton.',
        serviceType: 'moving', vehicleClassCodes: [], unitLabel: 'carton', unitFee: 500, maxUnits: 30, startsAt: new Date(now - 86400_000), endsAt: new Date(now + 60 * 86400_000),
      },
    ]);
    console.log(`Version 9 : données de départ créées pour ${t.slug} (${c.city})`);
  }
}

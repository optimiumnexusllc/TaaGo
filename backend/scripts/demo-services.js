/* Données de démonstration des services de proximité (présentations, captures d'écran).
 * JAMAIS en production : utilise le code OTP fixe et les paiements simulés.
 *   API lancée avec OTP_DEV_FIXED_CODE=123456 PAYMENTS_MOCK=true AUTO_PAYOUT_MAX=30000
 *   npm run seed && node scripts/demo-services.js && npm run seed:demo   (les chauffeurs de démo en dernier)
 * Crée : boutique WhatsApp et ses commandes, livraisons avec paiement à la livraison, reversements
 * (automatique, en cours, au-delà du plafond, refusé), gaz livré, colis en point relais, Tabaski,
 * convoi de mariage, transport scolaire, cars et sotrama, colis par car, bourse de fret avec suivi
 * hors réseau, tontine, location-vente, récompenses, partage des bénéfices.
 */
const { io } = require('socket.io-client');
const API = process.env.API_URL || 'http://localhost:3000';
const TENANT = process.env.SMOKE_TENANT || 'taago-ml';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@taago.local';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'ChangezMoi2026!';
const H = (t) => ({ 'X-Tenant': TENANT, ...(t && { Authorization: `Bearer ${t}` }) });
async function call(method, p, body, token) {
  const r = await fetch(`${API}/api/v1${p}`, { method, headers: { 'Content-Type': 'application/json', ...H(token) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${p} → ${r.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
const soft = (p) => p.catch((e) => console.warn('  (ignoré)', e.message.slice(0, 160)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sock = (token) => new Promise((r) => { const s = io(`${API}/rt`, { auth: { token }, transports: ['websocket'] }); s.on('connect', () => r(s)); });

const NAMES = {
  ML: {
    shop: ['Awa', 'Diarra', 'Awa Couture'], vendor: 'Dépôt Kalaban Gaz', shipper: ['Comptoir', 'Sahel Négoce'],
    drivers: [['Ibrahim', 'Traoré'], ['Seydou', 'Coulibaly'], ['Bakary', 'Keïta'], ['Mamadou', 'Sangaré'], ['Souleymane', 'Diallo'], ['Adama', 'Konaté']],
    people: [['Fatoumata', 'Touré'], ['Aminata', 'Cissé'], ['Oumar', 'Maïga'], ['Kadiatou', 'Sidibé'], ['Mariam', 'Doumbia'], ['Hawa', 'Kanté']],
    kids: ['Moussa', 'Djeneba', 'Ousmane'],
    items: [['Boubou bazin brodé', 25000, 'Bazin riche teint à Bamako, broderie main.'], ['Pagne wax 6 yards', 12000, 'Wax hollandais, plusieurs motifs.'], ['Sac en cuir de Ségou', 18000, 'Cuir tanné, fait main.']],
    landmarkNotes: ['derrière la mosquée, portail vert', 'à côté de la pharmacie du marché', 'immeuble bleu, 2e étage', 'face à l’école, maison jaune'],
    plates: ['AB-2207-MD', 'AC-5531-MD', 'AA-8412-MD', 'BM-3021-MD', 'BM-7745-MD', 'AF-1190-MD'],
  },
  NE: {
    shop: ['Aïchatou', 'Issoufou', 'Aïcha Mode'], vendor: 'Dépôt Gaz Route de Ouallam', shipper: ['Société', 'Sahel Transit'],
    drivers: [['Moussa', 'Abdou'], ['Hamidou', 'Seyni'], ['Issa', 'Moumouni'], ['Abdoulaye', 'Hamani'], ['Ali', 'Mahamadou'], ['Boubacar', 'Garba']],
    people: [['Mariama', 'Boubacar'], ['Zeinabou', 'Hassane'], ['Ibrahim', 'Saley'], ['Haoua', 'Idrissa'], ['Rakia', 'Oumarou'], ['Fati', 'Amadou']],
    kids: ['Hadiza', 'Souley', 'Nafissa'],
    items: [['Grand boubou brodé', 30000, 'Brodé main, tissu bazin.'], ['Voile en coton tissé', 8000, 'Tissage traditionnel, plusieurs couleurs.'], ['Sandales en cuir d’Agadez', 15000, 'Cuir travaillé par les artisans d’Agadez.']],
    landmarkNotes: ['derrière la grande mosquée, portail vert', 'près de la station Total', 'maison avec un néré devant', 'en face du centre de santé'],
    plates: ['8A-4471-NE', '8B-2210-NE', '8C-9034-NE', '8A-6612-NE', '8D-1188-NE', '8B-7720-NE'],
  },
};

(async () => {
  const sfx = String(Date.now()).slice(-5);
  const admin = (await call('POST', '/auth/admin/login', { email: ADMIN_EMAIL, password: ADMIN_PASSWORD })).accessToken;
  const tenant = (await call('GET', '/admin/tenants', null, admin)).find((t) => t.slug === TENANT);
  const cfg = await call('GET', `/public/tenants/${TENANT}/config`);
  const N = NAMES[tenant.countryCode] ?? NAMES.ML;
  const D = cfg.phonePrefix === '+227' ? ['9', '8'] : ['7', '6'];
  let seq = 0;
  const phone = (i) => `${D[i % 2]}${String(++seq).padStart(2, '0')}${sfx}`.slice(0, 8);
  const mm = tenant.paymentProviders.find((p) => p.enabled && p.method !== 'cash').method;
  const login = async (app, first, last) => {
    const ph = phone(app === 'driver' ? 0 : 1);
    await call('POST', '/auth/otp/request', { phone: ph, app });
    const s = await call('POST', '/auth/otp/verify', { phone: ph, code: '123456', app });
    if (first && app !== 'driver') await soft(call('PATCH', '/auth/me', { firstName: first, lastName: last }, s.accessToken));
    return { ...s, phone: ph };
  };
  const confirmPay = (p) => fetch(`${API}/api/v1/payments/mock/${p.reference}/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  const L = await call('GET', '/landmarks', null, (await login('passenger')).accessToken);
  const today = new Date().toISOString().slice(0, 10);
  const tomorrowAt = (h, m = 0) => { const d = new Date(Date.now() + 86400_000); d.setUTCHours(h, m, 0, 0); return d.toISOString(); };
  console.log(`Démonstration des services : ${tenant.name}`);
  // création accélérée des chauffeurs de démo (contrôles de permis et selfie remis à la fin)
  const features = tenant.features;
  await call('PATCH', `/admin/tenants/${tenant.id}`, { features: { ...features, driverSelfie: false, licenseCheck: false, strictOnboarding: false } }, admin);
  const restore = () => call('PATCH', `/admin/tenants/${tenant.id}`, { features }, admin);
  process.on('exit', () => undefined);

  // ------------------------------------------------------------ chauffeurs
  const mkDriver = async ([first, last], cls, plate, lat, lng, online = true) => {
    const d = await login('driver');
    await call('PATCH', '/driver/me', { firstName: first, lastName: last, vehicleClassCodes: cls, vehicleMake: cls.includes('semi_remorque') ? 'Renault Trucks' : 'Haojue', vehicleModel: cls.includes('semi_remorque') ? 'Kerax 440' : 'HJ125', vehiclePlate: plate, licenseNumber: `PC-${plate}`, licenseCategory: 'A,B,C,CE' }, d.accessToken);
    await call('POST', `/admin/drivers/${d.driver.id}/status`, { status: 'approved' }, admin);
    const s = await sock(d.accessToken);
    if (online) await call('POST', '/driver/online', { lat, lng }, d.accessToken);
    return { ...d, s, name: `${first} ${last}` };
  };
  const moto = await mkDriver(N.drivers[0], ['moto'], N.plates[0], L[0].lat + 0.0003, L[0].lng);
  const moto2 = await mkDriver(N.drivers[1], ['moto'], N.plates[1], L[2].lat, L[2].lng, false);
  const moto3 = await mkDriver(N.drivers[2], ['moto'], N.plates[2], L[3].lat, L[3].lng, false);
  const truck1 = await mkDriver(N.drivers[3], ['semi_remorque'], N.plates[3], 0, 0, false);
  const truck2 = await mkDriver(N.drivers[4], ['semi_remorque'], N.plates[4], 0, 0, false);
  const bus = await mkDriver(N.drivers[5], ['moto'], N.plates[5], 0, 0, false);
  const topUp = async (d) => {
    const w = await call('GET', '/driver/wallet', null, d.accessToken);
    if (w.balance < 0) await call('POST', `/admin/drivers/${d.driver.id}/wallet`, { amount: -w.balance + 10000, type: 'topup', note: 'Reversement des encaissements' }, admin);
  };
  const moveTo = async (d, lat, lng) => {
    await topUp(d);
    await soft(call('POST', '/driver/offline', {}, d.accessToken));
    await call('POST', '/driver/online', { lat: lat + 0.0003, lng }, d.accessToken);
    await sleep(300);
  };
  // déroule une course : offre → acceptation → arrivée → départ → remise
  const runRide = async (ride, passengerToken, drv, dropoff) => {
    const v = await call('GET', `/rides/${ride.id}`, null, passengerToken);
    // l'offre part dès la création de la course : on l'accepte (quelques essais si elle arrive juste après)
    for (let i = 0; ; i++) {
      try {
        await call('POST', `/rides/${ride.id}/accept`, null, drv.accessToken);
        break;
      } catch (e) {
        if (i >= 15) throw e;
        await sleep(1000);
      }
    }
    await call('POST', `/rides/${ride.id}/arrived`, null, drv.accessToken);
    await call('POST', `/rides/${ride.id}/start`, { pin: v.startPin }, drv.accessToken);
    drv.s.emit('driver:location', { lat: dropoff.lat, lng: dropoff.lng });
    await sleep(400);
    await call('POST', `/rides/${ride.id}/complete`, { deliveryCode: v.deliveryCode }, drv.accessToken);
  };

  // ------------------------------------------------------------ boutique WhatsApp
  const shop = await login('passenger', N.shop[0], N.shop[1]);
  const links = [];
  for (const [title, price, description] of N.items) {
    links.push(await call('POST', '/me/sale-links', { title, price, description, stock: 20, deliveryFee: 1000, pickupLat: L[0].lat, pickupLng: L[0].lng, pickupAddress: `${N.shop[2]}, ${L[0].name}` }, shop.accessToken));
  }
  const orders = [];
  for (let i = 0; i < 5; i++) {
    const [first, last] = N.people[i];
    orders.push(await call('POST', `/public/links/${links[i % 3].code}/orders`, { buyerName: `${first} ${last}`, buyerPhone: phone(1), quantity: 1 + (i % 2), landmarkId: L[(i + 1) % L.length].id, landmark: N.landmarkNotes[i % 4] }));
  }
  console.log('  boutique WhatsApp : 3 articles, 5 commandes');
  // une commande livrée de bout en bout (paiement à la livraison)
  await moveTo(moto, L[0].lat, L[0].lng);
  const disp = await call('POST', `/me/sale-orders/${orders[0].orderId}/dispatch`, null, shop.accessToken);
  await runRide({ id: disp.rideId }, shop.accessToken, moto, L[1]);
  // deux autres colis contre remboursement
  for (const [amount, to, who] of [[45000, L[4], N.people[2]], [38000, L[5], N.people[3]]]) {
    await moveTo(moto, L[0].lat, L[0].lng);
    const r = await call('POST', '/rides', { pickupLat: L[0].lat, pickupLng: L[0].lng, dropoffLat: to.lat, dropoffLng: to.lng, pickupAddress: N.shop[2], dropoffAddress: to.name, serviceType: 'delivery', vehicleClassCode: 'moto', paymentMethod: 'cash', codAmount: amount, recipientName: `${who[0]} ${who[1]}`, recipientPhone: phone(1), packageDescription: 'Commande boutique', dropoffLandmark: N.landmarkNotes[2] }, shop.accessToken);
    await runRide(r, shop.accessToken, moto, to);
  }
  // reversements : automatique, en cours, au-delà du plafond, refusé par l'opérateur
  for (const amount of [12500, 15777, 42000, 9666]) await soft(call('POST', '/me/merchant/payouts', { amount, method: mm, phone: shop.phone }, shop.accessToken));
  console.log('  livraisons payées à la livraison et reversements');

  // ------------------------------------------------------------ gaz livré, relais, Tabaski, convoi
  const client = await login('passenger', N.people[4][0], N.people[4][1]);
  const gaz = (await call('GET', '/catalog?category=gaz', null, client.accessToken))[0];
  await call('PATCH', `/admin/v9/catalog-items/${gaz.id}`, { vendorName: N.vendor }, admin);
  await moveTo(moto, gaz.pickupLat, gaz.pickupLng);
  const co = await call('POST', '/catalog/orders', { itemId: gaz.id, quantity: 1, dropoffLat: L[6].lat, dropoffLng: L[6].lng, dropoffAddress: L[6].name, dropoffLandmark: N.landmarkNotes[3] }, client.accessToken);
  await runRide(co.ride, client.accessToken, moto, L[6]);
  const relay = (await call('GET', `/relay-points?lat=${L[3].lat}&lng=${L[3].lng}`, null, shop.accessToken))[0];
  await moveTo(moto, L[0].lat, L[0].lng);
  const rr = await call('POST', '/rides', { pickupLat: L[0].lat, pickupLng: L[0].lng, dropoffLat: 0, dropoffLng: 0, pickupAddress: N.shop[2], serviceType: 'delivery', vehicleClassCode: 'moto', paymentMethod: 'cash', recipientName: `${N.people[5][0]} ${N.people[5][1]}`, recipientPhone: phone(1), packageDescription: 'Pagne wax', relayPointId: relay.id }, shop.accessToken);
  await runRide(rr, shop.accessToken, moto, relay);
  await soft(call('POST', '/rides', { pickupLat: L[0].lat, pickupLng: L[0].lng, dropoffLat: L[7].lat, dropoffLng: L[7].lng, dropoffAddress: L[7].name, serviceType: 'delivery', vehicleClassCode: 'moto', paymentMethod: 'cash', recipientName: `${N.people[1][0]} ${N.people[1][1]}`, recipientPhone: phone(1), offerCode: 'tabaski', units: 2, cargo: { description: 'Deux moutons' }, scheduledAt: tomorrowAt(8) }, client.accessToken));
  await soft(call('POST', '/convoys', { title: `Mariage de ${N.people[0][0]} et ${N.drivers[2][0]}`, eventType: 'mariage', vehicleClassCode: 'moto', vehicles: 4, scheduledAt: tomorrowAt(15), pickupLat: L[1].lat, pickupLng: L[1].lng, dropoffLat: L[2].lat, dropoffLng: L[2].lng, pickupAddress: L[1].name, dropoffAddress: L[2].name }, client.accessToken));
  console.log('  gaz livré, colis en point relais, Tabaski, convoi');

  // ------------------------------------------------------------ transport scolaire
  const route = (await call('GET', '/school/routes', null, client.accessToken))[0];
  await call('PATCH', `/admin/v9/school-routes/${route.id}`, { driverPhone: moto2.phone }, admin);
  for (let i = 0; i < 3; i++) {
    const parent = await login('passenger', N.people[i][0], N.people[i][1]);
    const sub = await call('POST', '/school/subscriptions', { routeId: route.id, childName: `${N.kids[i]} ${N.people[i][1]}`, childClass: ['6e', '5e', '4e'][i], pickupLat: L[i + 3].lat, pickupLng: L[i + 3].lng, pickupAddress: L[i + 3].name }, parent.accessToken);
    if (i < 2) await confirmPay(await call('POST', `/school/subscriptions/${sub.id}/pay`, { method: mm }, parent.accessToken));
    await sleep(300);
    if (i < 2) await soft(call('POST', '/driver/school/events', { subscriptionId: sub.id, type: 'boarded' }, moto2.accessToken));
    if (i === 0) await soft(call('POST', '/driver/school/events', { subscriptionId: sub.id, type: 'at_school' }, moto2.accessToken));
  }
  console.log('  transport scolaire : 3 enfants inscrits');

  // ------------------------------------------------------------ cars, sotrama, colis par car
  const lines = await call('GET', '/lines', null, client.accessToken);
  const inter = lines.filter((l) => l.kind === 'intercity');
  const urban = lines.find((l) => l.kind === 'urban');
  const dep1 = await call('POST', `/admin/v9/departures?tenantId=${tenant.id}`, { lineId: inter[0].id, departsAt: tomorrowAt(7), driverPhone: bus.phone, seats: 60, vehiclePlate: 'CAR-0712' }, admin);
  await call('POST', `/admin/v9/departures?tenantId=${tenant.id}`, { lineId: inter[1].id, departsAt: tomorrowAt(6, 30), seats: 55, vehiclePlate: 'CAR-0420' }, admin);
  for (let i = 0; i < 4; i++) {
    const p = await login('passenger', N.people[i + 1][0], N.people[i + 1][1]);
    const b = await call('POST', '/seats', { departureId: dep1.id, seats: 1 + (i % 2), paymentMethod: i % 2 ? mm : 'cash' }, p.accessToken);
    if (b.payment) await confirmPay(b.payment);
  }
  await soft(call('POST', '/driver/departures', { lineId: urban.id, seats: 14, inMinutes: 10 }, moto3.accessToken));
  for (const [desc, w, steps] of [['Sac de riz 25 kg', 25, ['deposit', 'load', 'arrive']], ['Carton de pièces détachées', 8, ['deposit', 'load']], ['Valise', 12, ['deposit']]]) {
    const [first, last] = N.people[(seq + 1) % 6];
    const parcel = await call('POST', '/bus-parcels', { lineId: inter[0].id, recipientName: `${first} ${last}`, recipientPhone: phone(1), description: desc, weightKg: w }, client.accessToken);
    for (const a of steps) {
      if (a === 'arrive') continue;
      await soft(call('POST', `/bus-parcels/${parcel.trackingCode}/action`, { action: a, ...(a === 'load' && { departureId: dep1.id }) }, admin));
    }
    if (steps.includes('arrive')) await soft(call('POST', `/bus-parcels/${parcel.trackingCode}/action`, { action: 'arrive' }, admin));
  }
  console.log('  cars et sotrama : départs, billets, colis');

  // ------------------------------------------------------------ bourse de fret
  const shipper = await login('passenger', N.shipper[0], N.shipper[1]);
  const corridors = await call('GET', '/freight/corridors', null, shipper.accessToken);
  const byCode = (codes) => corridors.find((c) => codes.includes(c.code)) ?? corridors[0];
  const c1 = byCode(['DKR-BKO', 'COO-NIM']); // en route, suivi hors réseau
  const c2 = byCode(['ABJ-BKO', 'LFW-NIM']); // ouverte, offres
  const c3 = byCode(['CKY-BKO', 'NIM-AGZ']);
  const lOpen = await call('POST', '/freight/loads', { corridorId: c2.id, originCity: c2.origin, destCity: c2.destination, description: 'Ciment CPJ 45, 600 sacs', weightKg: 30000, truckType: 'semi', pickupDate: today, budget: 1500000 }, shipper.accessToken);
  const lTransit = await call('POST', '/freight/loads', { corridorId: c1.id, originCity: c1.origin, destCity: c1.destination, description: 'Riz brisé, 500 sacs de 50 kg', weightKg: 25000, truckType: 'semi', pickupDate: today, budget: 1800000 }, shipper.accessToken);
  await call('POST', '/freight/loads', { corridorId: c3.id, originCity: c3.origin, destCity: c3.destination, description: 'Engrais NPK, palettes', weightKg: 20000, truckType: 'plateau', pickupDate: tomorrowAt(0).slice(0, 10) }, shipper.accessToken);
  await call('POST', `/freight/loads/${lOpen.id}/bids`, { price: 1420000, message: 'Disponible demain matin, camion bâché' }, truck1.accessToken);
  await call('POST', `/freight/loads/${lOpen.id}/bids`, { price: 1350000, message: 'Retour à vide, départ immédiat' }, truck2.accessToken);
  await call('POST', '/freight/availability', { fromCity: c2.origin, toCity: c2.destination, availableFrom: today, capacityKg: 32000, truckType: 'semi', note: 'Retour à vide' }, truck2.accessToken);
  const bid = await call('POST', `/freight/loads/${lTransit.id}/bids`, { price: 1650000 }, truck1.accessToken);
  await call('POST', `/freight/loads/${lTransit.id}/bids/${bid.id}/accept`, null, shipper.accessToken);
  await call('POST', `/freight/loads/${lTransit.id}/start`, null, truck1.accessToken);
  const now = Date.now();
  const path = [[-6, 14.69, -17.44], [-5, 14.15, -16.07], [-4, 13.77, -13.67], [-2.5, 14.45, -12.2], [-2, 14.47, -12.18], [-1, 14.3, -11.0], [0, 13.5, -9.6]];
  const ne = tenant.countryCode === 'NE';
  const neg = ne ? [[-6, 6.37, 2.39], [-5, 7.2, 2.6], [-4, 9.3, 2.6], [-2.5, 11.13, 3.4], [-2, 11.88, 3.44], [-1, 12.9, 3.0], [0, 13.4, 2.4]] : path;
  await call('POST', `/freight/loads/${lTransit.id}/track`, {
    points: neg.map(([h, lat, lng], i) => ({ lat, lng, at: new Date(now + h * 3600_000).toISOString(), ...(i === 3 && { kind: 'checkpoint', label: c1.borderPoints[0] }), ...(i === 4 && { kind: 'checkpoint', label: c1.borderPoints[1] }) })),
  }, truck1.accessToken);
  console.log('  bourse de fret : 3 charges, offres, camion suivi hors réseau');

  // ------------------------------------------------------------ chauffeurs associés
  const t = await call('POST', '/driver/tontines', { name: 'Tontine des motos du marché', contribution: 5000, periodDays: 7, maxMembers: 3 }, moto.accessToken);
  await call('POST', `/driver/tontines/${t.id}/join`, null, moto2.accessToken);
  await call('POST', `/driver/tontines/${t.id}/join`, null, moto3.accessToken);
  for (const d of [moto, moto2, moto3]) await call('POST', `/admin/drivers/${d.driver.id}/wallet`, { amount: 20000, type: 'topup', note: 'Recharge' }, admin);
  await call('POST', `/driver/tontines/${t.id}/start`, null, moto.accessToken);
  await call('POST', `/driver/tontines`, { name: 'Épargne des camionneurs', contribution: 25000, periodDays: 14, maxMembers: 6 }, truck1.accessToken);
  await call('POST', `/admin/v9/lease-contracts?tenantId=${tenant.id}`, { driverPhone: moto3.phone, vehicleLabel: 'Moto Haojue HJ125', plate: N.plates[2], totalPrice: 650000, deposit: 100000, dailyInstallment: 2500, graceDays: 3, restDays: [7] }, admin);
  await call('POST', `/admin/v9/lease-contracts?tenantId=${tenant.id}`, { driverPhone: moto2.phone, vehicleLabel: 'Tricycle de livraison', plate: N.plates[1], totalPrice: 1200000, deposit: 200000, dailyInstallment: 4000, graceDays: 3, restDays: [7] }, admin);
  const since = new Date(Date.now() - 13 * 86400_000).toISOString().slice(0, 10);
  await soft(call('POST', `/admin/profit-shares?tenantId=${tenant.id}`, { periodStart: since, periodEnd: today, pool: 1500000, minRides: 1 }, admin));
  console.log('  tontine, location-vente, partage des bénéfices');

  // ------------------------------------------------------------ récompenses
  const items = [];
  for (const [label, value, op] of [['Crédit 500 F', 500, 'Orange'], ['Crédit 1 000 F', 1077, 'Moov'], ['Forfait internet 1 Go', 1066, 'Orange']]) {
    items.push(await call('POST', `/admin/v9/reward-items?tenantId=${tenant.id}`, { label: `${label}${ne ? '' : ` ${op}`}`, kind: label.includes('internet') ? 'data' : 'airtime', operator: ne ? 'Airtel' : op, pointsCost: 5, value }, admin));
  }
  for (const it of items) await soft(call('POST', `/me/rewards/${it.id}/redeem`, {}, shop.accessToken));
  console.log('  récompenses échangées');

  // une commande WhatsApp en cours de livraison (laissée en recherche de livreur pour la démo)
  await soft(call('POST', `/me/sale-orders/${orders[1].orderId}/dispatch`, null, shop.accessToken));
  for (const d of [moto, moto2, moto3, truck1, truck2, bus]) d.s.close();
  await restore();
  await sleep(500);
  console.log('Démonstration prête.');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

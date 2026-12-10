/* Test de bout en bout du parcours complet d'une course, sur une API démarrée
 * (npm start) avec OTP_DEV_FIXED_CODE=123456 et PAYMENTS_MOCK=true.
 *   API_URL=http://localhost:3000 node test/e2e-ride-flow.js
 */
const { io } = require('socket.io-client');
const API = process.env.API_URL || 'http://localhost:3000';
const TENANT = process.env.TENANT || 'taago-ml';
const assert = (c, m) => { if (!c) { console.error('✗ ' + m); process.exit(1); } console.log('✓ ' + m); };

async function call(method, path, body, token) {
  const res = await fetch(`${API}/api/v1${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Tenant': TENANT, ...(token && { Authorization: `Bearer ${token}` }) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${text}`);
  return json;
}

async function login(phone, app) {
  await call('POST', '/auth/otp/request', { phone, app });
  return call('POST', '/auth/otp/verify', { phone, code: '123456', app });
}

const waitFor = (socket, event, pred = () => true, ms = 20000) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout ${event}`)), ms);
    const h = (d) => { if (pred(d)) { clearTimeout(t); socket.off(event, h); resolve(d); } };
    socket.on(event, h);
  });

(async () => {
  const cfg = await fetch(`${API}/api/v1/public/tenants/${TENANT}/config`).then((r) => r.json());
  assert(cfg.branding.appName && cfg.cities.length, `config white label chargée (${cfg.branding.appName}, ${cfg.cities[0].name})`);

  const suffix = String(Date.now()).slice(-6);
  const pax = await login(`70${suffix}`, 'passenger');
  const drv = await login(`76${suffix}`, 'driver');
  assert(pax.accessToken && drv.driver?.id, 'connexion OTP passager + chauffeur');

  const admin = await call('POST', '/auth/admin/login', { email: 'admin@taago.local', password: 'ChangezMoi2026!' });
  await call('PATCH', '/driver/me', {
    firstName: 'Moussa', vehicleClassCodes: ['eco', 'moto'], vehicleMake: 'Toyota', vehicleModel: 'Corolla',
    vehicleColor: 'Grise', vehiclePlate: `AB-${suffix}-ML`, payoutPhone: `+22376${suffix}`, payoutMethod: 'orange_money',
  }, drv.accessToken);
  await call('POST', `/admin/drivers/${drv.driver.id}/status`, { status: 'approved' }, admin.accessToken);
  assert(true, 'dossier chauffeur validé depuis le back-office');

  // chauffeur en ligne à ~1 km du point de prise en charge (Bamako)
  await call('POST', '/driver/online', { lat: 12.6450, lng: -8.0000 }, drv.accessToken);
  const dSock = io(`${API}/rt`, { auth: { token: drv.accessToken }, transports: ['websocket'] });
  const pSock = io(`${API}/rt`, { auth: { token: pax.accessToken }, transports: ['websocket'] });
  await Promise.all([new Promise((r) => dSock.on('connect', r)), new Promise((r) => pSock.on('connect', r))]);

  const trip = { pickupLat: 12.6392, pickupLng: -8.0029, dropoffLat: 12.6100, dropoffLng: -7.9850 };
  const q = await call('POST', '/rides/quote', trip, pax.accessToken);
  assert(q.quotes.length >= 3, `devis : ${q.quotes.map((x) => `${x.name} ${x.fare} ${x.currency}`).join(' · ')}`);

  async function fullRide(paymentMethod) {
    const offerP = waitFor(dSock, 'ride:offer');
    const ride = await call('POST', '/rides', { ...trip, vehicleClassCode: 'eco', paymentMethod, pickupAddress: 'ACI 2000', dropoffAddress: 'Badalabougou' }, pax.accessToken);
    assert(ride.status === 'searching' && ride.startPin, `[${paymentMethod}] course créée, recherche de chauffeur`);
    const offer = await offerP;
    assert(offer.rideId === ride.id, `[${paymentMethod}] offre reçue en temps réel par le chauffeur (${offer.distanceToPickupM} m)`);
    const acceptedP = waitFor(pSock, 'ride:update', (d) => d.status === 'accepted');
    await call('POST', `/rides/${ride.id}/accept`, null, drv.accessToken);
    await acceptedP;
    assert(true, `[${paymentMethod}] le passager est notifié de l'acceptation`);
    pSock.emit('ride:watch', { rideId: ride.id });
    await call('POST', `/rides/${ride.id}/arrived`, null, drv.accessToken);
    let bad = false;
    try { await call('POST', `/rides/${ride.id}/start`, { pin: '0000' === ride.startPin ? '1111' : '0000' }, drv.accessToken); } catch { bad = true; }
    assert(bad, `[${paymentMethod}] démarrage refusé avec un mauvais code`);
    await call('POST', `/rides/${ride.id}/start`, { pin: ride.startPin }, drv.accessToken);
    const posP = waitFor(pSock, 'driver:position');
    const steps = 8;
    for (let i = 0; i <= steps; i++) {
      const lat = trip.pickupLat + ((trip.dropoffLat - trip.pickupLat) * i) / steps;
      const lng = trip.pickupLng + ((trip.dropoffLng - trip.pickupLng) * i) / steps;
      dSock.emit('driver:location', { lat, lng });
      await new Promise((r) => setTimeout(r, 60));
    }
    await posP;
    assert(true, `[${paymentMethod}] le passager suit la position du chauffeur en direct`);
    const done = await call('POST', `/rides/${ride.id}/complete`, null, drv.accessToken);
    assert(done.status === 'completed' && done.finalFare > 0, `[${paymentMethod}] course terminée, prix final ${done.finalFare} XOF`);
    return done;
  }

  const w0 = (await call('GET', '/driver/wallet', null, drv.accessToken)).balance;
  const cash = await fullRide('cash');
  const w1 = (await call('GET', '/driver/wallet', null, drv.accessToken)).balance;
  assert(w1 < w0, `espèces : commission débitée du portefeuille (${w0} → ${w1})`);

  const payReqP = waitFor(pSock, 'payment:required');
  const om = await fullRide('orange_money');
  const req = await payReqP;
  assert(req.checkoutUrl, `orange money : lien de paiement envoyé au passager (${req.amount} XOF)`);
  await fetch(`${API}/api/v1/payments/mock/${req.reference}/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  const w2 = (await call('GET', '/driver/wallet', null, drv.accessToken)).balance;
  assert(w2 > w1, `orange money : part chauffeur créditée (${w1} → ${w2})`);
  const r2 = await call('GET', `/rides/${om.id}`, null, pax.accessToken);
  assert(r2.paymentStatus === 'succeeded', 'paiement de la course confirmé');

  await call('POST', `/rides/${cash.id}/rate`, { rating: 5, comment: 'Très bien' }, pax.accessToken);
  const track = await fetch(`${API}/api/v1/public/track/${(await call('GET', `/rides/${om.id}`, null, pax.accessToken)).shareToken}`).then((r) => r.json());
  assert(track.status === 'completed', 'lien de suivi partageable fonctionnel');
  const dash = await call('GET', '/admin/dashboard', null, admin.accessToken);
  assert(dash.completedToday >= 2, `tableau de bord : ${dash.completedToday} courses, ${dash.gmvToday} XOF, commission ${dash.commissionToday} XOF`);

  dSock.close(); pSock.close();
  console.log('\nParcours complet validé.');
  process.exit(0);
})().catch((e) => { console.error('✗', e.message); process.exit(1); });

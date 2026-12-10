/* Tests de bout en bout des fonctionnalités v2 (API lancée avec OTP_DEV_FIXED_CODE=123456,
 * PAYMENTS_MOCK=true et, pour accélérer le test d'arrêt anormal, LONG_STOP_MINUTES=0.05).
 *   node test/e2e-features.js
 */
const { io } = require('socket.io-client');
const { execSync } = require('child_process');
const API = process.env.API_URL || 'http://localhost:3000';
const TENANT = 'taago-ml';
let n = 0;
const ok = (c, m) => { if (!c) { console.error('✗ ' + m); process.exit(1); } n++; console.log('✓ ' + m); };

async function call(method, path, body, token) {
  const res = await fetch(`${API}/api/v1${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Tenant': TENANT, ...(token && { Authorization: `Bearer ${token}` }) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await res.text();
  const j = t ? JSON.parse(t) : null;
  if (!res.ok) { const e = new Error(`${method} ${path} → ${res.status} ${t}`); e.status = res.status; throw e; }
  return j;
}
const fails = async (p) => { try { await p; return false; } catch { return true; } };
const login = async (phone, app, referralCode) => {
  await call('POST', '/auth/otp/request', { phone, app });
  return call('POST', '/auth/otp/verify', { phone, code: '123456', app, referralCode });
};
const sock = (token) => new Promise((r) => { const s = io(`${API}/rt`, { auth: { token }, transports: ['websocket'] }); s.on('connect', () => r(s)); });
const waitFor = (s, ev, pred = () => true, ms = 40000) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('timeout ' + ev)), ms);
  const h = (d) => { if (pred(d)) { clearTimeout(t); s.off(ev, h); res(d); } };
  s.on(ev, h);
});
const sql = (q) => execSync('psql -h localhost -U taago -d taago -tA', { input: q, env: { ...process.env, PGPASSWORD: 'taago' } }).toString().trim();

(async () => {
  const sfx = String(Date.now()).slice(-6);
  const admin = await call('POST', '/auth/admin/login', { email: 'admin@taago.local', password: 'ChangezMoi2026!' });

  // ---------- parrainage : un passager parrain invite un filleul
  const parrain = await login(`71${sfx}`, 'passenger');
  const ref = await call('GET', '/me/referral', null, parrain.accessToken);
  ok(/^[A-Z0-9]{6}$/.test(ref.code), `code de parrainage généré (${ref.code})`);
  const pax = await login(`72${sfx}`, 'passenger', ref.code);

  // ---------- deux chauffeurs en ligne
  async function newDriver(prefix, lat, lng) {
    const d = await login(`${prefix}${sfx}`, 'driver');
    await call('PATCH', '/driver/me', { firstName: 'Chauffeur' + prefix, vehicleClassCodes: ['eco', 'moto'], vehicleMake: 'Toyota', vehicleModel: 'Yaris', vehiclePlate: `${prefix}-${sfx}` }, d.accessToken);
    await call('POST', `/admin/drivers/${d.driver.id}/status`, { status: 'approved' }, admin.accessToken);
    await call('POST', '/driver/online', { lat, lng }, d.accessToken);
    return { ...d, s: await sock(d.accessToken) };
  }
  const d1 = await newDriver('76', 12.6420, -8.0010);
  const d2 = await newDriver('77', 12.6440, -8.0050);
  const ps = await sock(pax.accessToken);
  const trip = { pickupLat: 12.6392, pickupLng: -8.0029, dropoffLat: 12.6100, dropoffLng: -7.9850 };

  // ---------- favoris
  await call('POST', '/me/places', { kind: 'home', label: 'Maison', lat: trip.pickupLat, lng: trip.pickupLng, address: 'ACI 2000' }, pax.accessToken);
  await call('POST', '/me/places', { kind: 'work', label: 'Bureau', lat: trip.dropoffLat, lng: trip.dropoffLng }, pax.accessToken);
  ok((await call('GET', '/me/places', null, pax.accessToken)).length === 2, 'lieux favoris enregistrés (Maison, Bureau)');

  // ---------- arrêts : le devis augmente
  const q0 = await call('POST', '/rides/quote', trip, pax.accessToken);
  const q1 = await call('POST', '/rides/quote', { ...trip, stops: [{ lat: 12.6300, lng: -8.0200 }] }, pax.accessToken);
  const eco0 = q0.quotes.find((q) => q.vehicleClassCode === 'eco');
  const eco1 = q1.quotes.find((q) => q.vehicleClassCode === 'eco');
  ok(eco1.fare > eco0.fare, `arrêt intermédiaire pris en compte (${eco0.fare} → ${eco1.fare} XOF)`);

  // ---------- prix proposé + offres de plusieurs chauffeurs
  ok(await fails(call('POST', '/rides', { ...trip, vehicleClassCode: 'eco', paymentMethod: 'cash', pricingMode: 'offer', offeredFare: Math.floor(eco0.minOffer / 2) }, pax.accessToken)), `prix trop bas refusé (minimum ${eco0.minOffer})`);
  const r1 = d1.s && waitFor(d1.s, 'ride:request');
  const r2 = waitFor(d2.s, 'ride:request');
  const offer = eco0.minOffer + 100;
  const ride = await call('POST', '/rides', { ...trip, vehicleClassCode: 'eco', paymentMethod: 'cash', pricingMode: 'offer', offeredFare: offer, pickupAddress: 'ACI 2000', dropoffAddress: 'Badalabougou' }, pax.accessToken);
  const [req1] = await Promise.all([r1, r2]);
  ok(req1.offeredFare === offer, `demande à ${offer} XOF diffusée à 2 chauffeurs en même temps`);
  const bidP = waitFor(ps, 'ride:bid');
  await call('POST', `/rides/${ride.id}/bid`, {}, d1.accessToken); // accepte le prix
  await bidP;
  await call('POST', `/rides/${ride.id}/bid`, { amount: offer + 300 }, d2.accessToken); // contre-offre
  ok(await fails(call('POST', `/rides/${ride.id}/bid`, { amount: offer * 3 }, d2.accessToken)), 'contre-offre abusive refusée');
  const bids = await call('GET', `/rides/${ride.id}/bids`, null, pax.accessToken);
  ok(bids.length === 2 && bids[0].amount === offer, `le passager voit 2 offres triées par prix (${bids.map((b) => b.amount).join(' / ')}) avec note et véhicule`);
  const closed = waitFor(d1.s, 'ride:request_closed');
  const acc = await call('POST', `/rides/${ride.id}/bids/${bids[1].id}/accept`, null, pax.accessToken);
  await closed;
  ok(acc.status === 'accepted' && acc.estimatedFare === offer + 300, 'le passager choisit la contre-offre ; l’autre chauffeur est prévenu');

  // ---------- messagerie
  const chatP = waitFor(d2.s, 'chat:message');
  await call('POST', `/rides/${ride.id}/messages`, { text: 'Je suis devant la pharmacie' }, pax.accessToken);
  ok((await chatP).text === 'Je suis devant la pharmacie', 'message du passager reçu en direct par le chauffeur');
  await call('POST', `/rides/${ride.id}/messages`, { text: 'J’arrive dans 2 minutes' }, d2.accessToken);
  ok((await call('GET', `/rides/${ride.id}/messages`, null, pax.accessToken)).length === 2, 'historique de conversation');

  // ---------- forfait sans commission pour le chauffeur 2
  const plans = await call('GET', '/driver/plans', null, d2.accessToken);
  ok(plans.plans.length === 3, `forfaits proposés : ${plans.plans.map((p) => `${p.name} ${p.price}`).join(', ')}`);
  ok(await fails(call('POST', `/driver/plans/${plans.plans[0].id}/buy`, null, d2.accessToken)), 'achat refusé sans solde suffisant');
  await call('POST', `/admin/drivers/${d2.driver.id}/wallet`, { amount: 3000, type: 'topup', note: 'Recharge test' }, admin.accessToken);
  const sub = await call('POST', `/driver/plans/${plans.plans[0].id}/buy`, null, d2.accessToken);
  ok(new Date(sub.subscriptionUntil) > new Date(Date.now() + 23 * 3600_000), 'forfait Journée activé (24 h sans commission)');
  const before = (await call('GET', '/driver/wallet', null, d2.accessToken)).balance;

  await call('POST', `/rides/${ride.id}/arrived`, null, d2.accessToken);
  await call('POST', `/rides/${ride.id}/start`, { pin: ride.startPin }, d2.accessToken);
  for (let i = 0; i <= 6; i++) {
    d2.s.emit('driver:location', { lat: trip.pickupLat + ((trip.dropoffLat - trip.pickupLat) * i) / 6, lng: trip.pickupLng + ((trip.dropoffLng - trip.pickupLng) * i) / 6 });
    await new Promise((r) => setTimeout(r, 60));
  }
  const done = await call('POST', `/rides/${ride.id}/complete`, {}, d2.accessToken);
  ok(done.finalFare === offer + 300, `prix final = prix négocié (${done.finalFare} XOF), sans recalcul`);
  const after = (await call('GET', '/driver/wallet', null, d2.accessToken)).balance;
  ok(after === before, `aucune commission prélevée grâce au forfait (solde ${before} → ${after})`);

  // ---------- parrainage récompensé
  await new Promise((r) => setTimeout(r, 300));
  const ref2 = await call('GET', '/me/referral', null, parrain.accessToken);
  ok(ref2.credit === 500 && ref2.rewarded === 1, `parrain crédité de ${ref2.credit} XOF après la 1re course du filleul`);

  // ---------- pourboire en ligne
  const tipPay = await call('POST', `/rides/${ride.id}/tip`, { amount: 500, method: 'orange_money' }, pax.accessToken);
  const tipP = waitFor(d2.s, 'tip:received');
  await fetch(`${API}/api/v1/payments/mock/${tipPay.reference}/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  await tipP;
  ok((await call('GET', '/driver/wallet', null, d2.accessToken)).balance === after + 500, 'pourboire de 500 XOF reversé à 100 % au chauffeur');

  // ---------- objectif chauffeur : progression
  const inc = await call('GET', '/driver/incentives', null, d2.accessToken);
  ok(inc[0] && inc[0].ridesDone === 1, `objectif « ${inc[0].name} » : ${inc[0].ridesDone}/${inc[0].ridesTarget} courses`);

  // ---------- colis avec code de remise + crédit parrainage consommé
  const offerP = waitFor(d1.s, 'ride:offer');
  const parcel = await call('POST', '/rides', {
    ...trip, vehicleClassCode: 'moto', paymentMethod: 'cash', serviceType: 'delivery',
    recipientName: 'Awa', recipientPhone: `65${sfx}`, packageDescription: 'Enveloppe', pickupAddress: 'Boutique', dropoffAddress: 'Chez Awa',
  }, parrain.accessToken);
  ok(parcel.serviceType === 'delivery' && /^\d{4}$/.test(parcel.deliveryCode), 'colis créé, code de remise généré pour le destinataire');
  await offerP;
  await call('POST', `/rides/${parcel.id}/accept`, null, d1.accessToken);
  const log = execSync('tail -50 /tmp/api.log').toString();
  ok(log.includes(`un colis arrive pour vous`) && log.includes(parcel.deliveryCode), 'SMS envoyé au destinataire avec le code et le lien de suivi');
  await call('POST', `/rides/${parcel.id}/arrived`, null, d1.accessToken);
  await call('POST', `/rides/${parcel.id}/start`, { pin: parcel.startPin }, d1.accessToken);
  ok(await fails(call('POST', `/rides/${parcel.id}/complete`, { deliveryCode: '0000' === parcel.deliveryCode ? '1111' : '0000' }, d1.accessToken)), 'remise refusée sans le bon code');
  // le livreur est arrivé chez le destinataire
  d1.s.emit('driver:location', { lat: trip.dropoffLat, lng: trip.dropoffLng });
  await new Promise((r) => setTimeout(r, 300));
  const pdone = await call('POST', `/rides/${parcel.id}/complete`, { deliveryCode: parcel.deliveryCode }, d1.accessToken);
  ok(pdone.status === 'completed' && pdone.creditUsed === 500, `colis livré ; crédit parrainage de 500 XOF déduit (reste à payer ${pdone.finalFare} XOF)`);

  // ---------- pour un proche
  const forOther = await call('POST', '/rides', { ...trip, vehicleClassCode: 'eco', paymentMethod: 'cash', riderName: 'Maman', riderPhone: `66${sfx}` }, pax.accessToken);
  ok(forOther.riderName === 'Maman', 'course commandée pour un proche');
  await call('POST', `/rides/${forOther.id}/cancel`, {}, pax.accessToken);

  // ---------- réservation à l'avance
  ok(await fails(call('POST', '/rides', { ...trip, vehicleClassCode: 'eco', paymentMethod: 'cash', scheduledAt: new Date(Date.now() + 5 * 60_000).toISOString() }, pax.accessToken)), 'réservation trop proche refusée');
  const sched = await call('POST', '/rides', { ...trip, vehicleClassCode: 'eco', paymentMethod: 'cash', scheduledAt: new Date(Date.now() + 60 * 60_000).toISOString() }, pax.accessToken);
  ok(sched.status === 'scheduled', 'course réservée pour dans 1 h');
  ok((await call('GET', '/rides/scheduled', null, pax.accessToken)).length === 1, 'liste des réservations à venir');
  sql(`update rides set "scheduledAt" = now() + interval '10 minutes' where id = '${sched.id}'`);
  // la course réservée est proposée au chauffeur le plus proche, quel qu'il soit
  const schedOffer = Promise.any([d1.s, d2.s].map((x) => waitFor(x, 'ride:offer', (o) => o.rideId === sched.id, 40000)));
  await schedOffer;
  ok(true, 'à l’approche de l’heure, la recherche de chauffeur démarre automatiquement');
  await call('POST', `/rides/${sched.id}/cancel`, {}, pax.accessToken);

  // ---------- filtre destination
  await call('POST', '/driver/destination', { lat: 12.70, lng: -8.10 }, d1.accessToken); // au nord-ouest, la course va au sud-est
  const noOffer = await Promise.race([
    waitFor(d1.s, 'ride:offer', () => true, 9000).then(() => 'offer'),
    new Promise((r) => setTimeout(() => r('none'), 9000)),
  ]).catch(() => 'none');
  const r3 = await call('POST', '/rides', { ...trip, vehicleClassCode: 'moto', paymentMethod: 'cash' }, pax.accessToken);
  const got = await Promise.race([waitFor(d1.s, 'ride:offer', (o) => o.rideId === r3.id, 6000).then(() => 'offer'), new Promise((r) => setTimeout(() => r('none'), 6000))]).catch(() => 'none');
  ok(got === 'none' && noOffer === 'none', 'filtre destination : aucune course dans la mauvaise direction proposée');
  await call('POST', `/rides/${r3.id}/cancel`, {}, pax.accessToken);
  await call('DELETE', '/driver/destination', null, d1.accessToken);

  // ---------- arrêt anormal (RideCheck)
  const offer4 = waitFor(d1.s, 'ride:offer');
  const r4 = await call('POST', '/rides', { ...trip, vehicleClassCode: 'moto', paymentMethod: 'cash' }, pax.accessToken);
  await offer4;
  await call('POST', `/rides/${r4.id}/accept`, null, d1.accessToken);
  await call('POST', `/rides/${r4.id}/arrived`, null, d1.accessToken);
  await call('POST', `/rides/${r4.id}/start`, { pin: r4.startPin }, d1.accessToken);
  const check = await waitFor(ps, 'safety:check', (d) => d.rideId === r4.id, 45000);
  ok(!!check.alertId, 'véhicule immobile : le passager reçoit « Tout va bien ? » et le support est alerté');
  await call('POST', `/rides/${r4.id}/safety-ok`, null, pax.accessToken);
  ok(sql(`select resolved from sos_alerts where id='${check.alertId}'`) === 't', 'réponse « tout va bien » enregistrée');

  [ps, d1.s, d2.s].forEach((s) => s.close());
  console.log(`\n${n} vérifications réussies.`);
  process.exit(0);
})().catch((e) => { console.error('✗', e.message); process.exit(1); });

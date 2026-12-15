/* Parcours de course inspirés des grands services de VTC :
 * - avant la commande : voitures libres autour du passager (positions approchées) et délai par catégorie ;
 * - attribution : le chauffeur qui arrivera le plus vite, priorité comprise (note, acceptation, ancienneté) ;
 * - attente au départ : minutes gratuites, puis attente facturée et ajoutée au prix ;
 * - annulation équitable : gratuite si le chauffeur est très en retard sur l'heure annoncée ;
 * - commandes en chaîne : course suivante proposée au chauffeur qui termine tout près, activée à la fin.
 */
const { execSync } = require('child_process');
const { io } = require('socket.io-client');
const API = process.env.API_URL || 'http://localhost:3000';
const TENANT = process.env.SMOKE_TENANT || 'taago-ml';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@taago.local';
let n = 0;
const ok = (c, m) => { if (!c) { console.error('✗ ' + m); process.exit(1); } n++; console.log('✓ ' + m); };
async function call(method, p, body, token) {
  const r = await fetch(`${API}/api/v1${p}`, { method, headers: { 'Content-Type': 'application/json', 'X-Tenant': TENANT, ...(token && { Authorization: `Bearer ${token}` }) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw Object.assign(new Error(`${method} ${p} → ${r.status} ${t}`), { status: r.status, body: t });
  try { return JSON.parse(t); } catch { return t; }
}
const fails = async (f) => { try { await f(); return null; } catch (e) { return e; } };
const code = (e) => { try { return JSON.parse(e.body).code; } catch { return undefined; } };
const login = async (phone, app) => { await call('POST', '/auth/otp/request', { phone, app }); return call('POST', '/auth/otp/verify', { phone, code: '123456', app }); };
const sql = (q) => execSync(`psql "${process.env.DATABASE_URL}" -qtAc "${q.replace(/"/g, '\\"')}"`).toString().trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sock = (token) => new Promise((r) => { const s = io(`${API}/rt`, { auth: { token }, transports: ['websocket'] }); s.on('connect', () => r(s)); });
const waitFor = (s, event, pred = () => true, ms = 20000) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`attente ${event} dépassée`)), ms);
  const h = (d) => { if (pred(d)) { clearTimeout(t); s.off(event, h); resolve(d); } };
  s.on(event, h);
});
const roundTo = (v, step) => (!step || step <= 1 ? Math.round(v) : Math.ceil(v / step) * step);

(async () => {
  const sfx = String(Date.now()).slice(-6);
  const cfg = await call('GET', `/public/tenants/${TENANT}/config`);
  const P = cfg.phonePrefix === '+227' ? '9' : '7';
  const local = (h) => `${P}${h}${sfx}`;
  const admin = (await call('POST', '/auth/admin/login', { email: ADMIN_EMAIL, password: 'ChangezMoi2026!' })).accessToken;
  const t = (await call('GET', '/admin/tenants', null, admin)).find((x) => x.slug === TENANT);
  const city = (await call('GET', '/admin/cities', null, admin)).find((c) => c.tenantId === t.id);
  const eco = (await call('GET', `/admin/vehicle-classes?tenantId=${t.id}&cityId=${city.id}`, null, admin)).find((v) => v.code === 'eco');
  // un quartier à l'écart des autres suites
  const base = { lat: city.centerLat + 0.021, lng: city.centerLng + 0.017 };
  const at = (dLat, dLng = 0) => ({ lat: base.lat + dLat, lng: base.lng + dLng });

  const newDriver = async (h, name) => {
    const d = await login(local(h), 'driver');
    await call('PATCH', '/driver/me', { firstName: name, cityId: city.id, vehicleClassCodes: ['eco'], vehicleMake: 'Toyota', vehicleModel: 'Yaris', vehiclePlate: `${h}-${sfx}`, payoutPhone: local(h) }, d.accessToken);
    await call('POST', `/admin/drivers/${d.driver.id}/status`, { status: 'approved' }, admin);
    return { ...d, s: await sock(d.accessToken) };
  };
  const online = (d, p) => call('POST', '/driver/online', p, d.accessToken);
  const order = (pax, from, to) => call('POST', '/rides', { pickupLat: from.lat, pickupLng: from.lng, dropoffLat: to.lat, dropoffLng: to.lng, vehicleClassCode: 'eco', paymentMethod: 'cash', pickupAddress: 'Départ', dropoffAddress: 'Arrivée' }, pax.accessToken);
  const drive = async (d, from, to) => {
    for (let i = 0; i <= 6; i++) {
      d.s.emit('driver:location', { lat: from.lat + ((to.lat - from.lat) * i) / 6, lng: from.lng + ((to.lng - from.lng) * i) / 6 });
      await sleep(80);
    }
  };

  // ================================================================ avant la commande
  const A = await newDriver('3', 'Awa');
  const B = await newDriver('4', 'Bakary');
  await online(A, at(0.0054)); // ~600 m au nord
  await online(B, at(-0.0045)); // ~500 m au sud
  const pax = await login(local('6'), 'passenger');
  const near = await call('GET', `/rides/nearby?lat=${base.lat}&lng=${base.lng}`, null, pax.accessToken);
  const ecoNear = near.classes.find((c) => c.vehicleClassCode === 'eco');
  ok(ecoNear && ecoNear.count >= 2 && ecoNear.etaMin >= 1, `voitures autour du passager : ${ecoNear?.count} en Éco, la plus proche à ${ecoNear?.etaMin} min`);
  ok(near.cars.length >= 2 && near.cars.every((c) => !('driverId' in c) && String(c.lat).split('.')[1].length <= 3), 'positions approchées (~100 m), sans identifiant de chauffeur');
  const q = await call('POST', '/rides/quote', { pickupLat: base.lat, pickupLng: base.lng, dropoffLat: at(0.006).lat, dropoffLng: base.lng }, pax.accessToken);
  ok(q.quotes.find((x) => x.vehicleClassCode === 'eco')?.pickupEtaMin >= 1, 'devis : « voiture à N min » par catégorie');
  const e0 = await fails(() => call('GET', '/rides/nearby?lat=abc&lng=1', null, pax.accessToken));
  ok(e0 && e0.status === 400, 'position invalide refusée');

  // ================================================================ attribution : arrivée la plus rapide, priorité comprise
  sql(`update drivers set "offersReceived" = 100, "offersAccepted" = 95, "completedRides" = 250, cancellations = 0 where id = '${A.driver.id}'`);
  sql(`update users set rating = 4.95, "ratingCount" = 60 where id = '${A.user.id}'`);
  const prio = await call('GET', '/driver/me/priority', null, A.accessToken);
  ok(prio.points === 8 && prio.items.length === 4, `priorité du chauffeur expliquée dans l’app : ${prio.points} points`);
  const offerA = waitFor(A.s, 'ride:offer');
  const r0 = await order(pax, base, at(0.006));
  const o = await offerA;
  ok(o.rideId === r0.id && o.priorityPoints === 8 && o.etaToPickupS > 0, `offre au chauffeur prioritaire à 600 m plutôt qu’au chauffeur à 500 m (arrivée estimée ${o.etaToPickupS} s)`);
  await call('POST', `/rides/${r0.id}/accept`, null, A.accessToken);
  const v0 = await call('GET', `/rides/${r0.id}`, null, pax.accessToken);
  ok(v0.pickupEtaAt && new Date(v0.pickupEtaAt) > new Date(), 'le passager voit l’heure d’arrivée annoncée');

  // ================================================================ attente au départ
  // le chauffeur rejoint le client avant de se déclarer arrivé
  await drive(A, at(0.0054), base);
  await call('POST', `/rides/${r0.id}/arrived`, null, A.accessToken);
  let w = await call('GET', `/rides/${r0.id}`, null, pax.accessToken);
  ok(w.waiting && w.waiting.freeMinutes === eco.freeWaitMinutes && w.waiting.accrued === 0, `attente gratuite affichée : ${w.waiting?.freeMinutes} min, puis ${w.waiting?.perMinute} par minute`);
  sql(`update rides set "arrivedAt" = now() - interval '${eco.freeWaitMinutes + 3} minutes 10 seconds' where id = '${r0.id}'`);
  const expected = roundTo(3 * (eco.waitPerMinute || eco.perMinute), eco.roundTo); // 0 = prix de la minute de la catégorie
  w = await call('GET', `/rides/${r0.id}`, null, pax.accessToken);
  ok(w.waiting.accrued === expected, `3 minutes au-delà de l’attente gratuite : ${w.waiting.accrued} (attendu ${expected})`);
  await call('POST', `/rides/${r0.id}/start`, { pin: r0.startPin }, A.accessToken);
  await drive(A, base, at(0.006));
  const done = await call('POST', `/rides/${r0.id}/complete`, null, A.accessToken);
  ok(done.waitingFee === expected && done.finalFare >= expected, `attente ajoutée au prix final (${done.finalFare}, dont ${done.waitingFee} d’attente)`);

  // ================================================================ annulation équitable
  await call('POST', '/driver/offline', null, A.accessToken);
  const pax2 = await login(local('8'), 'passenger');
  const offerB = waitFor(B.s, 'ride:offer');
  const r1 = await order(pax2, base, at(0.006));
  await offerB;
  await call('POST', `/rides/${r1.id}/accept`, null, B.accessToken);
  sql(`update rides set "acceptedAt" = now() - interval '9 minutes', "pickupEtaAt" = now() - interval '5 minutes' where id = '${r1.id}'`);
  const c1 = await call('POST', `/rides/${r1.id}/cancel`, { reason: 'trop long' }, pax2.accessToken);
  ok(c1.status === 'cancelled_by_passenger' && c1.cancellationFeeCharged === 0, 'chauffeur très en retard sur l’heure annoncée : annulation gratuite');
  const offerB2 = waitFor(B.s, 'ride:offer');
  const r2 = await order(pax2, base, at(0.006));
  await offerB2;
  await call('POST', `/rides/${r2.id}/accept`, null, B.accessToken);
  // « arrivé » déclaré à 1 km du client : aucune attente n'est comptée
  await drive(B, at(-0.0045), at(-0.01));
  await call('POST', `/rides/${r2.id}/arrived`, null, B.accessToken);
  sql(`update rides set "arrivedAt" = now() - interval '9 minutes' where id = '${r2.id}'`);
  const farView = await call('GET', `/rides/${r2.id}`, null, pax2.accessToken);
  ok(farView.waiting === null, '« arrivé » déclaré loin du client : aucune attente facturée');
  sql(`update rides set "acceptedAt" = now() - interval '5 minutes', "pickupEtaAt" = now() + interval '1 minute' where id = '${r2.id}'`);
  const c2 = await call('POST', `/rides/${r2.id}/cancel`, { reason: 'changement de plan' }, pax2.accessToken);
  ok(c2.cancellationFeeCharged === eco.cancellationFee, `annulation après l’arrivée : frais d’annulation seuls, sans attente (${c2.cancellationFeeCharged})`);

  // ================================================================ commandes en chaîne
  await call('POST', '/driver/offline', null, B.accessToken);
  const C = await newDriver('5', 'Cheick');
  await online(C, at(0, 0.002));
  const pax3 = await login(local('2'), 'passenger');
  const dest = at(0.009); // ~1 km au nord
  const offerC = waitFor(C.s, 'ride:offer');
  const first = await order(pax3, base, dest);
  await offerC;
  await call('POST', `/rides/${first.id}/accept`, null, C.accessToken);
  await call('POST', `/rides/${first.id}/arrived`, null, C.accessToken);
  await call('POST', `/rides/${first.id}/start`, { pin: first.startPin }, C.accessToken);
  await drive(C, base, at(0.0045)); // à mi-chemin : 500 m de la destination
  const pax4 = await login(local('1'), 'passenger');
  const chainedP = waitFor(C.s, 'ride:offer', (d) => d.chained === true);
  const second = await order(pax4, at(0.0145), at(0.02)); // 600 m après la destination de la course en cours
  const co = await chainedP;
  ok(co.rideId === second.id && co.etaToPickupS > 0, `course suivante proposée pendant la course en cours (arrivée estimée ${co.etaToPickupS} s)`);
  await call('POST', `/rides/${second.id}/accept`, null, C.accessToken);
  const sv = await call('GET', `/rides/${second.id}`, null, pax4.accessToken);
  ok(sv.status === 'accepted' && sv.chained === true, 'le passager sait que son chauffeur termine une course tout près');
  const cur = await call('GET', '/rides/current', null, C.accessToken);
  ok(cur.id === first.id && cur.nextRideId === second.id, 'le chauffeur garde sa course en cours, la suivante est annoncée');
  const e1 = await fails(() => call('POST', `/rides/${second.id}/arrived`, null, C.accessToken));
  ok(e1 && code(e1) === 'NEXT_RIDE_PENDING', 'la course suivante ne démarre pas avant la fin de la course en cours');
  const nextActive = waitFor(C.s, 'ride:next-active', (d) => d.rideId === second.id);
  await drive(C, at(0.0045), dest);
  await call('POST', `/rides/${first.id}/complete`, null, C.accessToken);
  await nextActive;
  const cur2 = await call('GET', '/rides/current', null, C.accessToken);
  ok(cur2.id === second.id, 'fin de la course en cours : la course suivante devient la course active');
  const spot = at(0.0145);
  const busy = await call('GET', `/rides/nearby?lat=${spot.lat}&lng=${spot.lng}`, null, pax.accessToken);
  ok((busy.classes.find((c) => c.vehicleClassCode === 'eco')?.count ?? 0) === 0, 'le chauffeur reste occupé : il n’est plus proposé aux autres passagers');
  await call('POST', `/rides/${second.id}/cancel`, { reason: 'test' }, pax4.accessToken);

  // ================================================================ destinations proposées
  const dests = await call('GET', '/me/destinations', null, pax.accessToken);
  ok(Array.isArray(dests.saved) && Array.isArray(dests.frequent), 'destinations proposées : favoris et lieux fréquents');

  // ================================================================ fiabilité du client
  const rel = await call('GET', '/rides/reliability', null, pax2.accessToken);
  ok(rel.considered === 1 && rel.cancelPct === 100 && rel.level === 'new', 'fiabilité : l’annulation gratuite (chauffeur en retard) ne compte pas, l’annulation après l’arrivée compte');
  const e3 = await fails(() => call('GET', '/rides/reliability', null, A.accessToken));
  ok(e3 && e3.status === 403, 'fiabilité : réservée au client');

  // ================================================================ un même compte, client et chauffeur
  const E = await newDriver('7', 'Emile');
  await online(E, at(0, -0.02));
  // délai anti-répétition des codes SMS : levé ici, la même personne se connecte aussitôt à l'autre app
  execSync(`redis-cli -u "${process.env.REDIS_URL || 'redis://localhost:6379'}" --scan --pattern 'otpcool:*' | xargs -r redis-cli -u "${process.env.REDIS_URL || 'redis://localhost:6379'}" del`);
  sql(`update otp_codes set "createdAt" = now() - interval '2 minutes' where phone like '%${local('7')}'`);
  const Epax = await login(local('7'), 'passenger');
  ok(Epax.user.id === E.user.id, 'même numéro, même compte dans l’app client et l’app chauffeur');
  const nearE = await call('GET', `/rides/nearby?lat=${at(0, -0.02).lat}&lng=${at(0, -0.02).lng}`, null, Epax.accessToken);
  ok(Array.isArray(nearE.classes), 'le chauffeur commande comme un client depuis l’app client');
  const e4 = await fails(() => call('GET', `/rides/nearby?lat=${base.lat}&lng=${base.lng}`, null, E.accessToken));
  ok(e4 && e4.status === 403, 'le jeton de l’app chauffeur reste un jeton chauffeur');
  const refreshed = await call('POST', '/auth/refresh', { refreshToken: Epax.refreshToken });
  const nearE2 = await call('GET', `/rides/nearby?lat=${at(0, -0.021).lat}&lng=${at(0, -0.021).lng}`, null, refreshed.accessToken);
  ok(Array.isArray(nearE2.classes), 'le renouvellement de connexion garde le rôle client');
  const selfOffer = waitFor(E.s, 'ride:offer', () => true, 3000).then(() => true, () => false);
  const own = await order(Epax, at(0, -0.02), at(0.006, -0.02));
  ok(!(await selfOffer), 'un chauffeur ne reçoit jamais sa propre commande');
  await call('POST', `/rides/${own.id}/cancel`, { reason: 'test' }, Epax.accessToken);
  const disp = await call('POST', '/me/disputes', { rideId: own.id, category: 'fare', message: 'Contestation de test' }, E.accessToken);
  ok(disp.role === 'passenger', 'contestation d’une course commandée comme client : traitée en client, même depuis l’app chauffeur');
  const eDup = await fails(() => call('POST', '/me/disputes', { rideId: own.id, category: 'other', message: 'Doublon' }, Epax.accessToken));
  ok(eDup && eDup.status === 400, 'une seule contestation ouverte par course');
  await call('PATCH', '/auth/me', { pushToken: `driver-app-${sfx}` }, E.accessToken);
  await call('PATCH', '/auth/me', { pushToken: `client-app-${sfx}` }, Epax.accessToken);
  const tokens = sql(`select "pushToken" || '|' || coalesce("passengerPushToken", '') from users where id = '${E.user.id}'`);
  ok(tokens === `driver-app-${sfx}|client-app-${sfx}`, 'un jeton de notification par app : les offres restent dans l’app chauffeur');
  const eLink = await fails(() => call('PATCH', `/admin/tenants/${t.id}`, { branding: { ...t.branding, driverAppUrl: 'https://play.google.com@exemple.invalid/app' } }, admin));
  ok(eLink && code(eLink) === 'HTTPS_REQUIRED', 'lien de l’app chauffeur : https sans identifiant caché');
  E.s.close();

  // ================================================================ réglages de la console
  const e2 = await fails(() => call('PATCH', `/admin/vehicle-classes/${eco.id}`, { freeWaitMinutes: 90 }, admin));
  ok(e2 && code(e2) === 'WAIT_TERMS', 'console : attente gratuite bornée (0 à 30 minutes)');

  [A, B, C].forEach((d) => d.s.close());
  console.log(`\n${n} vérifications « parcours de course » réussies`);
  process.exit(0);
})().catch((e) => { console.error('✗', e.message); process.exit(1); });

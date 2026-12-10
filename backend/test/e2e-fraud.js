/* Tests du 2e audit : anti-fraude, sécurité, notifications push (faux serveur Firebase local).
 * Lancé par scripts/test-all.sh, qui démarre l'API avec FCM_* et WAVE_WEBHOOK_SECRET de test.
 */
const http = require('http');
const crypto = require('crypto');
const { io } = require('socket.io-client');
const API = process.env.API_URL || 'http://localhost:3000';
const TENANT = 'taago-ml';
let n = 0;
const ok = (c, m) => { if (!c) { console.error('✗ ' + m); process.exit(1); } n++; console.log('✓ ' + m); };
const raw = (method, path, body, token, headers = {}) => fetch(`${API}/api/v1${path}`, { method, headers: { 'Content-Type': 'application/json', 'X-Tenant': TENANT, ...(token && { Authorization: `Bearer ${token}` }), ...headers }, body: body ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined });
async function call(method, path, body, token) {
  const r = await raw(method, path, body, token); const t = await r.text();
  if (!r.ok) throw Object.assign(new Error(`${method} ${path} → ${r.status} ${t}`), { status: r.status, body: t });
  return t ? JSON.parse(t) : null;
}
const status = async (...a) => (await raw(...a)).status;
const login = async (phone, app) => { await call('POST', '/auth/otp/request', { phone, app }); return call('POST', '/auth/otp/verify', { phone, code: '123456', app }); };
const sock = (token) => new Promise((res, rej) => { const s = io(`${API}/rt`, { auth: { token }, transports: ['websocket'] }); s.on('connect', () => res(s)); setTimeout(() => rej(new Error('socket')), 5000); });
const waitFor = (s, ev, pred = () => true, ms = 20000) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout ' + ev)), ms); const h = (d) => { if (pred(d)) { clearTimeout(t); s.off(ev, h); res(d); } }; s.on(ev, h); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const trip = { pickupLat: 12.6392, pickupLng: -8.0029, dropoffLat: 12.6100, dropoffLng: -7.9850 };

// ---------- faux serveur Firebase (OAuth + envoi)
const fcm = { messages: [], jwt: null };
const pub = process.env.FCM_TEST_PUBLIC_KEY;
const fake = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    if (req.url === '/token') {
      fcm.jwt = new URLSearchParams(b).get('assertion');
      res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ access_token: 'fake-oauth', expires_in: 3600 }));
    }
    const msg = JSON.parse(b).message;
    if (msg.token === 'dead-token') { res.writeHead(404); return res.end(JSON.stringify({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } })); }
    fcm.messages.push({ auth: req.headers.authorization, msg }); res.writeHead(200); res.end('{}');
  });
}).listen(4555);

(async () => {
  const sfx = String(Date.now()).slice(-6);
  const admin = await call('POST', '/auth/admin/login', { email: 'admin@taago.local', password: 'ChangezMoi2026!' });

  // ---------- 1) pompage de SMS
  ok((await status('POST', '/auth/otp/request', { phone: '+14155550123' })) === 400, 'numéro américain refusé (pas de SMS vers l’étranger)');
  ok((await status('POST', '/auth/otp/request', { phone: '+33612345678' })) === 400, 'numéro français refusé');
  ok((await status('POST', '/auth/otp/request', { phone: '7012345' })) === 400, 'numéro malien à 7 chiffres refusé (8 attendus)');
  ok((await status('POST', '/auth/otp/request', { phone: `0022371${sfx}` })) === 201, 'numéro malien valide accepté, même saisi au format 00223…');

  // ---------- chauffeur + passager
  const pax = await login(`72${sfx}`, 'passenger');
  const d = await login(`73${sfx}`, 'driver');
  await call('PATCH', '/driver/me', { firstName: 'Seydou', vehicleClassCodes: ['eco'], vehicleMake: 'Toyota', vehicleModel: 'Yaris', vehiclePlate: `F-${sfx}` }, d.accessToken);
  await call('POST', `/admin/drivers/${d.driver.id}/status`, { status: 'approved' }, admin.accessToken);
  await call('PATCH', '/auth/me', { pushToken: `tok-${sfx}` }, d.accessToken);
  await call('POST', '/driver/online', { lat: 12.6400, lng: -8.0020 }, d.accessToken);
  const ds = await sock(d.accessToken);

  // ---------- 2) notification push réellement envoyée et signée
  const offerP = waitFor(ds, 'ride:offer');
  const r1 = await call('POST', '/rides', { ...trip, vehicleClassCode: 'eco', paymentMethod: 'cash', pickupAddress: 'ACI', dropoffAddress: 'Badala' }, pax.accessToken);
  await offerP;
  await sleep(500);
  const pushed = fcm.messages.find((m) => m.msg.token === `tok-${sfx}` && m.msg.data.type === 'ride_offer');
  ok(!!pushed && pushed.msg.android.priority === 'HIGH', 'offre de course envoyée en notification push prioritaire (app fermée)');
  const [h, p, sig] = fcm.jwt.split('.');
  ok(crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), pub, Buffer.from(sig, 'base64url')), 'authentification Google signée correctement (JWT RS256 du compte de service)');
  await call('POST', `/rides/${r1.id}/accept`, null, d.accessToken);
  await call('POST', `/rides/${r1.id}/arrived`, null, d.accessToken);
  await call('POST', `/rides/${r1.id}/start`, { pin: r1.startPin }, d.accessToken);

  // ---------- 3) terminer sur place juste après le départ : refusé
  const instant = await raw('POST', `/rides/${r1.id}/complete`, {}, d.accessToken);
  ok(instant.status === 400, 'course terminée sur place juste après le départ : refusée');

  // ---------- 4) faux GPS (téléportations) + fin anticipée loin de la destination
  for (let i = 0; i < 3; i++) { ds.emit('driver:location', { lat: 12.70, lng: -8.10 }); await sleep(250); ds.emit('driver:location', { lat: 12.6400, lng: -8.0020 }); await sleep(250); }
  // trajet réel et plausible (~36 m/s max) sur ~300 m
  for (let i = 1; i <= 34; i++) { ds.emit('driver:location', { lat: 12.6400 - i * 0.00008, lng: -8.0020 }); await sleep(260); }
  await sleep(400);
  const done = await call('POST', `/rides/${r1.id}/complete`, {}, d.accessToken);
  const flagged = await call('GET', `/admin/rides/${r1.id}`, null, admin.accessToken);
  ok(flagged.flags.some((f) => f.startsWith('gps_jumps')), `sauts GPS impossibles détectés et signalés au support (${flagged.flags.join(', ')})`);
  ok(flagged.flags.some((f) => f.startsWith('early_end')) && done.finalFare < r1.estimatedFare, `fin anticipée loin de la destination : facturée au trajet réel (${done.finalFare} au lieu de ${r1.estimatedFare} XOF)`);
  ok(done.distanceM < 1000, `distance facturée = distance réellement parcourue (${done.distanceM} m), sauts exclus`);

  // ---------- 5) chauffeur endetté : plus d'offres
  await call('POST', `/admin/drivers/${d.driver.id}/wallet`, { amount: -20000, note: 'Test dette' }, admin.accessToken);
  const none = await Promise.race([waitFor(ds, 'ride:offer', () => true, 15000).then(() => 'offer').catch(() => 'none'), (async () => { await sleep(500); const r = await call('POST', '/rides', { ...trip, vehicleClassCode: 'eco', paymentMethod: 'cash' }, pax.accessToken); await sleep(8000); await call('POST', `/rides/${r.id}/cancel`, {}, pax.accessToken); return 'none'; })()]);
  ok(none === 'none', 'chauffeur sous le solde minimum : ne reçoit plus d’offres tant qu’il n’a pas rechargé');
  await call('POST', `/admin/drivers/${d.driver.id}/wallet`, { amount: 30000, type: 'topup', note: 'Remise à niveau' }, admin.accessToken);

  // ---------- 6) code promo non consommé par une course annulée
  const code = `TEST${sfx}`;
  const tenantId = (await call('GET', '/admin/tenants', null, admin.accessToken)).find((t) => t.slug === TENANT).id;
  await call('POST', '/admin/promos', { code, percentOff: 50, maxUses: 1, maxUsesPerUser: 1, tenantId }, admin.accessToken);
  const rp = await call('POST', '/rides', { ...trip, vehicleClassCode: 'eco', paymentMethod: 'cash', promoCode: code }, pax.accessToken);
  await call('POST', `/rides/${rp.id}/cancel`, {}, pax.accessToken);
  const promo = (await call('GET', `/admin/promos?tenantId=${tenantId}`, null, admin.accessToken)).find((x) => x.code === code);
  ok(promo.usedCount === 0, 'course annulée : le code promo n’est pas consommé');
  const q = await call('POST', '/rides/quote', { ...trip, promoCode: code }, pax.accessToken);
  ok(q.quotes[0].discount > 0, 'le client peut réutiliser son code après l’annulation');

  // ---------- 7) jeton push mort (app désinstallée) : effacé
  await call('PATCH', '/auth/me', { pushToken: 'dead-token' }, d.accessToken);
  const rd = await call('POST', '/rides', { ...trip, vehicleClassCode: 'eco', paymentMethod: 'cash' }, pax.accessToken);
  await sleep(2500);
  await call('POST', `/rides/${rd.id}/cancel`, {}, pax.accessToken);
  ok((await call('GET', '/auth/me', null, d.accessToken)).pushToken === null, 'jeton push d’une app désinstallée effacé automatiquement');

  // ---------- 8) verrouillage du back-office
  const email = `support${sfx}@taago.local`;
  await call('POST', '/admin/staff', { email, password: 'MotDePasseSolide1', role: 'support', tenantId }, admin.accessToken);
  for (let i = 0; i < 5; i++) await raw('POST', '/auth/admin/login', { email, password: 'mauvais-mdp-' + i });
  const locked = await raw('POST', '/auth/admin/login', { email, password: 'MotDePasseSolide1' });
  ok(locked.status === 401 && (await locked.text()).includes('verrouillé'), 'back-office : 5 mots de passe faux → compte verrouillé 15 min (même avec le bon)');

  // ---------- 9) webhook Wave rejoué
  const body = JSON.stringify({ type: 'checkout.session.completed', data: { client_reference: 'INCONNU' } });
  const sign = (t) => `t=${t},v1=${crypto.createHmac('sha256', process.env.WAVE_WEBHOOK_SECRET).update(t + body).digest('hex')}`;
  const old = Math.floor(Date.now() / 1000) - 3600;
  ok((await status('POST', '/payments/webhook/wave', body, null, { 'Wave-Signature': sign(old) })) === 400, 'webhook Wave rejoué (signature d’il y a 1 h) : rejeté');
  ok((await status('POST', '/payments/webhook/wave', body, null, { 'Wave-Signature': sign(Math.floor(Date.now() / 1000)) })) === 404, 'webhook Wave frais et signé : accepté (paiement inconnu → 404)');

  ds.close(); fake.close();
  console.log(`\n${n} vérifications réussies.`);
  process.exit(0);
})().catch((e) => { console.error('✗', e.message); process.exit(1); });

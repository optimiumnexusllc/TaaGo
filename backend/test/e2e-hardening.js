/* Tests de non-régression des corrections de l'audit (sécurité, fiabilité, exploitation).
 * L'API doit tourner (OTP_DEV_FIXED_CODE=123456, PAYMENTS_MOCK=true).
 * Le test de reprise redémarre l'API : RESTART_CMD doit la relancer (voir scripts/test-all.sh).
 */
const { io } = require('socket.io-client');
const { execSync } = require('child_process');
const API = process.env.API_URL || 'http://localhost:3000';
const TENANT = 'taago-ml';
let n = 0;
const ok = (c, m) => { if (!c) { console.error('✗ ' + m); process.exit(1); } n++; console.log('✓ ' + m); };
async function raw(method, path, body, token) {
  return fetch(`${API}/api/v1${path}`, { method, headers: { 'Content-Type': 'application/json', 'X-Tenant': TENANT, ...(token && { Authorization: `Bearer ${token}` }) }, body: body ? JSON.stringify(body) : undefined });
}
async function call(method, path, body, token) {
  const r = await raw(method, path, body, token);
  const t = await r.text();
  if (!r.ok) throw Object.assign(new Error(`${method} ${path} → ${r.status} ${t}`), { status: r.status });
  return t ? JSON.parse(t) : null;
}
const status = async (method, path, body, token) => (await raw(method, path, body, token)).status;
const login = async (phone, app) => { await call('POST', '/auth/otp/request', { phone, app }); return call('POST', '/auth/otp/verify', { phone, code: '123456', app }); };
const sock = (token) => new Promise((res, rej) => { const s = io(`${API}/rt`, { auth: { token }, transports: ['websocket'] }); s.on('connect', () => res(s)); s.on('connect_error', rej); setTimeout(() => rej(new Error('connexion')), 5000); });
const waitFor = (s, ev, pred = () => true, ms = 30000) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout ' + ev)), ms); const h = (d) => { if (pred(d)) { clearTimeout(t); s.off(ev, h); res(d); } }; s.on(ev, h); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const redis = (cmd) => execSync(`redis-cli ${cmd}`).toString().trim();
const trip = { pickupLat: 12.6392, pickupLng: -8.0029, dropoffLat: 12.6100, dropoffLng: -7.9850 };

(async () => {
  const sfx = String(Date.now()).slice(-6);
  const admin = await call('POST', '/auth/admin/login', { email: 'admin@taago.local', password: 'ChangezMoi2026!' });

  // ---------- exploitation
  const ready = await (await fetch(`${API}/health/ready`)).json();
  ok(ready.status === 'ok' && ready.database.ok && ready.redis.ok, `sonde de disponibilité : base ${ready.database.ms} ms, Redis ${ready.redis.ms} ms`);
  const rid = (await fetch(`${API}/api/v1/public/tenants/${TENANT}/config`)).headers.get('x-request-id');
  ok(!!rid, 'chaque réponse porte un identifiant de requête (traçabilité des incidents)');

  async function newDriver(prefix, lat, lng) {
    const d = await login(`${prefix}${sfx}`, 'driver');
    await call('PATCH', '/driver/me', { firstName: 'Ch' + prefix, vehicleClassCodes: ['eco'], vehicleMake: 'Kia', vehicleModel: 'Rio', vehiclePlate: `${prefix}-${sfx}` }, d.accessToken);
    await call('POST', `/admin/drivers/${d.driver.id}/status`, { status: 'approved' }, admin.accessToken);
    return d;
  }

  // ---------- 1) suivi en direct réservé aux participants
  const pax = await login(`80${sfx}`, 'passenger');
  const stranger = await login(`81${sfx}`, 'passenger');
  const d1 = await newDriver('82', 12.6420, -8.0010);
  const d2 = await newDriver('83', 12.6440, -8.0050);
  await call('POST', '/driver/online', { lat: 12.6420, lng: -8.0010 }, d1.accessToken);
  await call('POST', '/driver/online', { lat: 12.6440, lng: -8.0050 }, d2.accessToken);
  const s1 = await sock(d1.accessToken), s2 = await sock(d2.accessToken), ps = await sock(pax.accessToken), ss = await sock(stranger.accessToken);
  const firstOffer = Promise.race([waitFor(s1, 'ride:offer').then((o) => ['d1', o]), waitFor(s2, 'ride:offer').then((o) => ['d2', o])]);
  const ride = await call('POST', '/rides', { ...trip, vehicleClassCode: 'eco', paymentMethod: 'cash' }, pax.accessToken);
  const deny = await ss.emitWithAck('ride:watch', { rideId: ride.id });
  ok(deny.ok === false, 'un inconnu ne peut PAS suivre la position d’une course qui n’est pas la sienne');
  const allow = await ps.emitWithAck('ride:watch', { rideId: ride.id });
  ok(allow.ok === true, 'le passager peut suivre sa propre course');

  // ---------- 2) désistement du chauffeur : la course est réattribuée
  const [who] = await firstOffer;
  const [first, second, sFirst, sSecond] = who === 'd1' ? [d1, d2, s1, s2] : [d2, d1, s2, s1];
  await call('POST', `/rides/${ride.id}/accept`, null, first.accessToken);
  const reoffer = waitFor(sSecond, 'ride:offer', (o) => o.rideId === ride.id);
  const back = waitFor(ps, 'ride:update', (d) => d.status === 'searching' && d.reason === 'driver_cancelled');
  await call('POST', `/rides/${ride.id}/cancel`, { reason: 'Crevaison' }, first.accessToken);
  await back;
  ok(true, 'désistement : le passager est prévenu et sa course repart en recherche (non perdue)');
  await reoffer;
  ok(true, 'la course est proposée à un AUTRE chauffeur, jamais au chauffeur qui s’est désisté');
  const fd = await call('GET', `/admin/drivers/${first.driver.id}`, null, admin.accessToken);
  ok(fd.cancellations === 1, 'le désistement est compté dans la fiche du chauffeur');
  await call('POST', `/rides/${ride.id}/accept`, null, second.accessToken);
  await call('POST', `/rides/${ride.id}/cancel`, {}, pax.accessToken);

  // ---------- 3) déconnexion partout = jetons révoqués immédiatement
  const before = await status('GET', '/auth/me', null, stranger.accessToken);
  await call('POST', '/auth/logout', null, stranger.accessToken);
  const after = await status('GET', '/auth/me', null, stranger.accessToken);
  const refresh = await status('POST', '/auth/refresh', { refreshToken: stranger.refreshToken });
  ok(before === 200 && after === 401 && refresh === 401, 'déconnexion : jeton d’accès ET jeton de renouvellement refusés aussitôt');

  // ---------- 4) blocage par le support = effet immédiat
  const victim = await login(`84${sfx}`, 'passenger');
  await call('POST', `/admin/users/${victim.user.id}/block`, { blocked: true }, admin.accessToken);
  ok((await status('GET', '/auth/me', null, victim.accessToken)) === 401, 'compte bloqué : accès coupé immédiatement (avant : jusqu’à 60 jours)');

  // ---------- 5) webhook Orange Money sans jeton secret refusé
  ok((await status('POST', '/payments/webhook/orange_money', { order_id: 'X', status: 'SUCCESS' })) === 400, 'faux webhook Orange Money (sans jeton secret) rejeté');

  // ---------- 6) chauffeur fantôme : GPS muet → mis hors ligne automatiquement
  redis(`hset drv:${first.driver.id} ts ${Date.now() - 11 * 60_000}`);
  let offline = false;
  for (let i = 0; i < 20 && !offline; i++) { await sleep(2500); offline = (await call('GET', '/driver/me', null, first.accessToken)).online === false; }
  ok(offline, 'chauffeur au GPS muet depuis 10 min : mis hors ligne automatiquement');

  // ---------- 7) suppression de compte
  const leaver = await login(`85${sfx}`, 'passenger');
  await call('PATCH', '/auth/me', { firstName: 'Awa', emergencyContactPhone: '+22370000001' }, leaver.accessToken);
  await call('DELETE', '/auth/me', null, leaver.accessToken);
  const u = (await call('GET', `/admin/users?q=supprime`, null, admin.accessToken)).items.find((x) => x.id === leaver.user.id);
  ok(u && u.firstName === '' && !u.emergencyContactPhone && u.phone.startsWith('supprime-'), 'suppression de compte : données personnelles effacées, historique anonymisé');
  ok((await status('GET', '/auth/me', null, leaver.accessToken)) === 401, 'compte supprimé : plus aucun accès');

  // ---------- 8) reprise après redémarrage du serveur
  if (process.env.RESTART_CMD) {
    await call('POST', '/driver/offline', null, second.accessToken);
    await call('POST', '/driver/offline', null, d1.accessToken).catch(() => undefined);
    const r2 = await call('POST', '/rides', { ...trip, vehicleClassCode: 'eco', paymentMethod: 'cash' }, pax.accessToken);
    [s1, s2, ps, ss].forEach((s) => s.close());
    execSync(process.env.RESTART_CMD, { stdio: 'inherit' }); // les minuteurs en mémoire sont perdus
    const s2b = await sock(second.accessToken);
    await call('POST', '/driver/online', { lat: 12.6440, lng: -8.0050 }, second.accessToken);
    await waitFor(s2b, 'ride:offer', (o) => o.rideId === r2.id, 60000);
    ok(true, 'après un redémarrage du serveur, la recherche de chauffeur reprend toute seule');
    await call('POST', `/rides/${r2.id}/cancel`, {}, pax.accessToken);
    s2b.close();
  } else {
    [s1, s2, ps, ss].forEach((s) => s.close());
  }

  console.log(`\n${n} vérifications réussies.`);
  process.exit(0);
})().catch((e) => { console.error('✗', e.message); process.exit(1); });

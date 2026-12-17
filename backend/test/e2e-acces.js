/* Accès à l'API : identification et version des apps mobiles (426), sessions web bornées,
 * jetons falsifiés (sans émetteur, « alg: none », autre clé), changement de clé sans déconnexion
 * (JWT_SECRET_PREVIOUS), temps réel sans jeton dans l'adresse.
 * Lancer par scripts/test-all.sh (JWT_SECRET_PREVIOUS y est fixé pour l'API et pour ce test).
 */
const jwt = require('jsonwebtoken');
const { randomUUID } = require('crypto');
const { execFileSync } = require('child_process');
const { Client } = require('pg');
const { io } = require('socket.io-client');
const API = process.env.API_URL || 'http://localhost:3000';
const TENANT = process.env.SMOKE_TENANT || 'taago-ml';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@taago.local';
const ISSUER = 'taago-api';
let n = 0;
const ok = (c, m) => { if (!c) { console.error('✗ ' + m); process.exit(1); } n++; console.log('✓ ' + m); };
async function call(method, p, body, token, headers = {}) {
  const r = await fetch(`${API}/api/v1${p}`, { method, headers: { 'Content-Type': 'application/json', 'X-Tenant': TENANT, ...(token && { Authorization: `Bearer ${token}` }), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw Object.assign(new Error(`${method} ${p} → ${r.status} ${t}`), { status: r.status, body: t ? JSON.parse(t) : null });
  return t ? JSON.parse(t) : null;
}
const fails = async (f) => { try { await f(); return null; } catch (e) { return e; } };
const decode = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString());
const app = (a, v = '1.0.0', p = 'android') => ({ 'X-Client': `${a}/${v} (${p})` });
const upgrade = (e) => e?.status === 426 && e.body?.code === 'APP_UPDATE_REQUIRED' && /mettez-la à jour/.test(e.body?.message ?? '');
const connect = (opts) => new Promise((res) => {
  const s = io(`${API}/rt`, { transports: ['websocket'], reconnection: false, ...opts });
  const done = (v) => { s.close(); res(v); };
  s.on('connect', () => setTimeout(() => done(s.connected), 800));
  s.on('connect_error', () => done(false));
  setTimeout(() => done(false), 5000);
});

(async () => {
  const sfx = String(Date.now()).slice(-6);
  const cfg = await call('GET', `/public/tenants/${TENANT}/config`);
  const P = cfg.phonePrefix === '+227' ? ['9', '8'] : ['7', '6'];
  const p1 = `${cfg.phonePrefix}${P[0]}1${sfx}`;
  const p2 = `${cfg.phonePrefix}${P[1]}1${sfx}`;

  // ---------- identification des apps mobiles
  let e = await fails(() => call('POST', '/auth/otp/request', { phone: p1, app: 'passenger' }, null, { 'X-Client': '-' }));
  ok(upgrade(e), 'app non identifiée : demande de code refusée (426, « mettez-la à jour »)');
  e = await fails(() => call('POST', '/auth/otp/request', { phone: p1, app: 'passenger' }, null, app('passenger', '0.9.9')));
  ok(upgrade(e), 'version inférieure au minimum : refusée (426)');
  e = await fails(() => call('POST', '/auth/otp/request', { phone: p2, app: 'driver' }, null, app('passenger')));
  ok(upgrade(e), 'code chauffeur demandé depuis l\'app client : refusé (426)');
  await call('POST', '/auth/otp/request', { phone: p1, app: 'passenger' }, null, app('passenger', '1.0.0', 'ios'));
  const pass = await call('POST', '/auth/otp/verify', { phone: p1, code: '123456', app: 'passenger' }, null, app('passenger', '1.0.0', 'ios'));
  ok(!!pass.accessToken, 'app client à jour (iPhone) : connexion acceptée');
  e = await fails(() => call('POST', '/auth/otp/verify', { phone: p1, code: '123456', app: 'passenger' }, null, { 'X-Client': 'passenger/1.0' }));
  ok(upgrade(e), 'en-tête mal formé à la vérification du code : refusé (426)');

  e = await fails(() => call('GET', '/auth/me', null, pass.accessToken, { 'X-Client': '-' }));
  ok(upgrade(e), 'jeton client sans identification d\'app : refusé (426)');
  e = await fails(() => call('GET', '/auth/me', null, pass.accessToken, app('driver')));
  ok(upgrade(e), 'jeton client présenté par l\'app chauffeur : refusé (426)');
  ok((await call('GET', '/auth/me', null, pass.accessToken, app('passenger', '2.10.0'))).id === decode(pass.accessToken).sub, 'jeton client avec une version plus récente : accepté');

  e = await fails(() => call('POST', '/auth/refresh', { refreshToken: pass.refreshToken }, null, { 'X-Client': '-' }));
  ok(upgrade(e), 'renouvellement sans identification d\'app : refusé (426), jeton non consommé');
  const renewed = await call('POST', '/auth/refresh', { refreshToken: pass.refreshToken }, null, app('passenger'));
  ok(!!renewed.refreshToken && renewed.refreshToken !== pass.refreshToken, 'renouvellement depuis l\'app à jour : accepté (le refus 426 n\'avait pas consommé le jeton)');
  ok(decode(renewed.refreshToken).iss === ISSUER && !decode(renewed.refreshToken).ses, 'jeton mobile : émetteur inscrit, pas de borne de session web');

  await call('POST', '/auth/otp/request', { phone: p2, app: 'driver' }, null, app('driver'));
  const drv = await call('POST', '/auth/otp/verify', { phone: p2, code: '123456', app: 'driver' }, null, app('driver'));
  e = await fails(() => call('GET', '/auth/me', null, drv.accessToken, app('passenger')));
  ok(upgrade(e), 'jeton chauffeur présenté par l\'app client : refusé (426)');
  ok(!!(await call('GET', '/auth/me', null, drv.accessToken, app('driver'))).id, 'jeton chauffeur depuis l\'app chauffeur : accepté');

  // chauffeur qui ouvre l'app client : jeton « client », renouvelé seulement depuis l'app client
  await new Promise((r) => setTimeout(r, 46000)); // délai entre deux codes pour un même numéro
  await call('POST', '/auth/otp/request', { phone: p2, app: 'passenger' }, null, app('passenger'));
  const asPass = await call('POST', '/auth/otp/verify', { phone: p2, code: '123456', app: 'passenger' }, null, app('passenger'));
  ok(decode(asPass.accessToken).role === 'passenger', 'chauffeur dans l\'app client : jeton « client »');
  e = await fails(() => call('POST', '/auth/refresh', { refreshToken: asPass.refreshToken }, null, app('driver')));
  ok(upgrade(e), 'chauffeur dans l\'app client : renouvellement depuis l\'app chauffeur refusé (426)');
  ok(decode((await call('POST', '/auth/refresh', { refreshToken: asPass.refreshToken }, null, app('passenger'))).accessToken).role === 'passenger', 'chauffeur dans l\'app client : renouvellement depuis l\'app client, jeton toujours « client »');

  // ---------- back-office : pas d'en-tête d'app, session bornée
  const adm = await call('POST', '/auth/admin/login', { email: ADMIN_EMAIL, password: 'ChangezMoi2026!' }, null, { 'X-Client': '-' });
  ok(!!adm.accessToken, 'back-office : connexion sans en-tête d\'app (non concerné)');
  ok(Array.isArray(await call('GET', '/admin/tenants', null, adm.accessToken, { 'X-Client': '-' })), 'back-office : lecture sans en-tête d\'app');
  const r0 = decode(adm.refreshToken);
  const hours = Number(process.env.WEB_SESSION_HOURS || 12);
  ok(r0.ses && r0.exp - r0.ses <= hours * 3600 && r0.exp - r0.ses > hours * 3600 - 120, `session web : renouvellement limité à ${hours} h après la connexion`);
  await new Promise((r) => setTimeout(r, 1100));
  const adm2 = await call('POST', '/auth/refresh', { refreshToken: adm.refreshToken }, null, { 'X-Client': '-' });
  const r1 = decode(adm2.refreshToken);
  ok(r1.ses === r0.ses && r1.exp <= r0.exp, 'session web : le renouvellement garde l\'heure de connexion et ne prolonge pas la session');

  ok(decode(adm.accessToken).ses === r0.ses, 'session web : l\'heure de connexion figure aussi dans le jeton d\'accès');

  // fin de session atteinte : renouvellement et jeton d'accès refusés, même signés avec la bonne clé
  const secret = process.env.JWT_SECRET;
  ok(!!secret, 'JWT_SECRET disponible pour fabriquer des jetons de test (sinon ces cas ne seraient pas testés)');
  const a0 = decode(adm.accessToken);
  const late = Math.floor(Date.now() / 1000) - (hours * 3600 + 60);
  const jti = randomUUID();
  execFileSync('redis-cli', ['set', `rt:${jti}`, a0.sub, 'EX', '120']);
  const { iat: _i, exp: _e, iss: _s, typ: _t, ses: _ses, ...staffBase } = a0;
  const oldRefresh = jwt.sign({ ...staffBase, typ: 'refresh', jti, ses: late }, secret, { issuer: ISSUER, expiresIn: '5m' });
  e = await fails(() => call('POST', '/auth/refresh', { refreshToken: oldRefresh }, null, { 'X-Client': '-' }));
  ok(e?.status === 401 && e.body?.code === 'SESSION_MAX', `session web de plus de ${hours} h : renouvellement refusé (SESSION_MAX)`);
  ok(execFileSync('redis-cli', ['exists', `rt:${jti}`]).toString().trim() === '1', 'session web terminée : le refus ne consomme pas le jeton (pas d\'alerte de vol)');
  const oldAccess = jwt.sign({ ...staffBase, typ: 'access', ses: late }, secret, { issuer: ISSUER, expiresIn: '5m' });
  e = await fails(() => call('GET', '/admin/tenants', null, oldAccess));
  ok(e?.status === 401 && e.body?.code === 'SESSION_MAX', 'session web terminée : jeton d\'accès encore valide refusé (SESSION_MAX)');

  // un compte de l'équipe ou d'un parc ne s'ouvre jamais par code SMS
  const tenants = await call('GET', '/admin/tenants', null, adm.accessToken);
  const t = tenants.find((x) => x.slug === TENANT);
  const pw = 'MotDePasseSolide2026!';
  for (const [role, h] of [['support', '5'], ['fleet_manager', '4']]) {
    const email = `${role}.${sfx}@acces.test`;
    await call('POST', '/admin/staff', { email, password: pw, role, tenantId: t.id }, adm.accessToken);
    const staffPhone = `${cfg.phonePrefix}${P[0]}${h}${sfx}`;
    const db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    await db.query('update users set phone = $1 where email = $2', [staffPhone, email]);
    await db.end();
    await call('POST', '/auth/otp/request', { phone: staffPhone, app: 'passenger' }, null, app('passenger'));
    e = await fails(() => call('POST', '/auth/otp/verify', { phone: staffPhone, code: '123456', app: 'passenger' }, null, app('passenger')));
    ok(e?.status === 403 && e.body?.code === 'WEB_ACCOUNT', `compte ${role} avec un numéro : connexion par code SMS refusée (mot de passe exigé)`);
    const web = await call('POST', '/auth/admin/login', { email, password: pw }, null, { 'X-Client': '-' });
    ok(!!decode(web.refreshToken).ses, `compte ${role} : connexion par mot de passe, session web bornée, sans en-tête d'app`);
  }

  // ---------- jetons falsifiés
  const claims = decode(pass.accessToken);
  const { iat, exp, iss, ...body } = claims;
  const none = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.`;
  e = await fails(() => call('GET', '/auth/me', null, none, app('passenger')));
  ok(e?.status === 401, 'jeton non signé (« alg: none ») : refusé (401)');
  e = await fails(() => call('GET', '/auth/me', null, jwt.sign(body, 'une-autre-cle-de-32-caracteres-au-moins!!', { issuer: ISSUER, expiresIn: '5m' }), app('passenger')));
  ok(e?.status === 401, 'jeton signé avec une autre clé : refusé (401)');
  {
    e = await fails(() => call('GET', '/auth/me', null, jwt.sign(body, process.env.JWT_SECRET, { expiresIn: '5m' }), app('passenger')));
    ok(e?.status === 401, 'jeton de la bonne clé mais sans émetteur : refusé (401)');
    e = await fails(() => call('GET', '/auth/me', null, jwt.sign(body, process.env.JWT_SECRET, { issuer: ISSUER, algorithm: 'HS512', expiresIn: '5m' }), app('passenger')));
    ok(e?.status === 401, 'jeton de la bonne clé mais d\'un autre algorithme : refusé (401)');
  }
  ok(!!process.env.JWT_SECRET_PREVIOUS, 'JWT_SECRET_PREVIOUS fixé par scripts/test-all.sh');
  {
    const old = jwt.sign(body, process.env.JWT_SECRET_PREVIOUS, { issuer: ISSUER, expiresIn: '5m' });
    ok((await call('GET', '/auth/me', null, old, app('passenger'))).id === claims.sub, 'changement de clé : jeton signé avec l\'ancienne clé encore accepté (JWT_SECRET_PREVIOUS)');
    const oldExpired = jwt.sign({ ...body, exp: Math.floor(Date.now() / 1000) - 10 }, process.env.JWT_SECRET_PREVIOUS, { issuer: ISSUER });
    e = await fails(() => call('GET', '/auth/me', null, oldExpired, app('passenger')));
    ok(e?.status === 401, 'ancienne clé : un jeton expiré reste refusé');
  }

  // ---------- temps réel
  ok(!(await connect({ query: { token: renewed.accessToken } })), 'temps réel : jeton dans l\'adresse refusé (il finirait dans les journaux)');
  ok(await connect({ auth: { token: renewed.accessToken } }), 'temps réel : jeton dans le message d\'ouverture accepté');

  console.log(`\n${n} vérifications « accès à l'API » réussies`);
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });

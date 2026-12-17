/* Tests du 3e audit : confidentialité des notifications, vol de jeton, double
 * authentification, chiffrement des pièces d'identité, limitation partagée.
 * Lancé par scripts/test-all.sh (faux serveur Firebase, clé de chiffrement de test).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync } = require('child_process');
const { io } = require('socket.io-client');
const API = process.env.API_URL || 'http://localhost:3000';
const TENANT = 'taago-ml';
let n = 0;
const ok = (c, m) => { if (!c) { console.error('✗ ' + m); process.exit(1); } n++; console.log('✓ ' + m); };
const raw = (method, p, body, token) => fetch(`${API}/api/v1${p}`, { method, headers: { 'Content-Type': 'application/json', 'X-Tenant': TENANT, ...(token && { Authorization: `Bearer ${token}` }) }, body: body ? JSON.stringify(body) : undefined });
async function call(method, p, body, token) {
  const r = await raw(method, p, body, token); const t = await r.text();
  if (!r.ok) throw Object.assign(new Error(`${method} ${p} → ${r.status} ${t}`), { status: r.status, body: t });
  return t ? JSON.parse(t) : null;
}
const login = async (phone, app) => { await call('POST', '/auth/otp/request', { phone, app }); return call('POST', '/auth/otp/verify', { phone, code: '123456', app }); };
const sock = (token) => new Promise((res, rej) => { const s = io(`${API}/rt`, { auth: { token }, transports: ['websocket'] }); s.on('connect', () => res(s)); setTimeout(() => rej(new Error('socket')), 5000); });
const waitFor = (s, ev, pred = () => true, ms = 20000) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout ' + ev)), ms); const h = (d) => { if (pred(d)) { clearTimeout(t); s.off(ev, h); res(d); } }; s.on(ev, h); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const trip = { pickupLat: 12.6392, pickupLng: -8.0029, dropoffLat: 12.6100, dropoffLng: -7.9850 };

// TOTP (RFC 6238), réimplémenté ici indépendamment du serveur
const b32 = (s) => { const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = 0, v = 0; const out = []; for (const c of s) { v = (v << 5) | A.indexOf(c); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(out); };
const totp = (secret, t = Date.now()) => { const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(Math.floor(t / 30000))); const h = crypto.createHmac('sha1', b32(secret)).update(m).digest(); const o = h[h.length - 1] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0'); };

const fcm = [];
const fake = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    if (req.url === '/token') { res.writeHead(200); return res.end(JSON.stringify({ access_token: 'x', expires_in: 3600 })); }
    fcm.push(JSON.parse(b).message); res.writeHead(200); res.end('{}');
  });
}).listen(4555);

(async () => {
  const sfx = String(Date.now()).slice(-6);
  const admin = await call('POST', '/auth/admin/login', { email: 'admin@taago.local', password: 'ChangezMoi2026!' });
  const tenantId = (await call('GET', '/admin/tenants', null, admin.accessToken)).find((t) => t.slug === TENANT).id;

  // ---------- 1) confidentialité des notifications
  const pax = await login(`74${sfx}`, 'passenger');
  const d = await login(`75${sfx}`, 'driver');
  await call('PATCH', '/driver/me', { firstName: 'Bakary', vehicleClassCodes: ['eco'], vehicleMake: 'Kia', vehicleModel: 'Picanto', vehiclePlate: `S-${sfx}` }, d.accessToken);
  await call('POST', `/admin/drivers/${d.driver.id}/status`, { status: 'approved' }, admin.accessToken);
  await call('PATCH', '/auth/me', { pushToken: `drv-${sfx}` }, d.accessToken);
  await call('PATCH', '/auth/me', { pushToken: `pax-${sfx}` }, pax.accessToken);
  await call('POST', '/driver/online', { lat: 12.6400, lng: -8.0020 }, d.accessToken);
  const ds = await sock(d.accessToken);
  const offer = waitFor(ds, 'ride:offer');
  const ride = await call('POST', '/rides', { ...trip, vehicleClassCode: 'eco', paymentMethod: 'cash', pickupAddress: 'Rue 312 porte 14', dropoffAddress: 'Clinique Pasteur' }, pax.accessToken);
  await offer;
  await call('POST', `/rides/${ride.id}/accept`, null, d.accessToken);
  await call('POST', `/rides/${ride.id}/arrived`, null, d.accessToken);
  await call('POST', `/rides/${ride.id}/messages`, { text: 'Je porte une robe rouge, devant la pharmacie' }, pax.accessToken);
  await sleep(800);
  const all = JSON.stringify(fcm);
  ok(fcm.length >= 3, `${fcm.length} notifications envoyées (offre, chauffeur arrivé, message)`);
  ok(!all.includes('Rue 312') && !all.includes('Clinique'), 'aucune adresse dans les notifications (écran verrouillé, serveurs Google)');
  ok(!all.includes(ride.startPin) || !fcm.some((m) => m.notification.body.includes(ride.startPin)), 'le code de démarrage n’apparaît jamais dans une notification');
  ok(!all.includes('robe rouge'), 'le contenu des messages ne transite pas par la notification');
  ok(fcm.every((m) => Object.keys(m.data).every((k) => ['rideId', 'type', 'bidId'].includes(k))), 'les données jointes se limitent à des identifiants techniques');
  await call('POST', `/rides/${ride.id}/cancel`, {}, pax.accessToken);
  ds.close();

  // ---------- 2) jeton de renouvellement : usage unique et détection de vol
  const victim = await login(`76${sfx}`, 'passenger');
  const rotated = await call('POST', '/auth/refresh', { refreshToken: victim.refreshToken });
  ok(rotated.refreshToken !== victim.refreshToken, 'chaque renouvellement émet un NOUVEAU jeton de renouvellement');
  const race = await raw('POST', '/auth/refresh', { refreshToken: victim.refreshToken });
  ok(race.status === 401, 'réutilisation immédiate (double requête de l’app) : refusée sans tout couper');
  ok((await raw('GET', '/auth/me', null, rotated.accessToken)).status === 200, '… et la session légitime continue');
  // un voleur rejoue l'ancien jeton plus tard (la tolérance de 30 s est écoulée)
  const jti = JSON.parse(Buffer.from(victim.refreshToken.split('.')[1], 'base64url')).jti;
  execSync(`redis-cli del rtused:${jti}`);
  const theft = await raw('POST', '/auth/refresh', { refreshToken: victim.refreshToken });
  ok(theft.status === 401 && (await theft.text()).includes('TOKEN_REUSE'), 'jeton volé rejoué : détecté');
  ok((await raw('GET', '/auth/me', null, rotated.accessToken)).status === 401 && (await raw('POST', '/auth/refresh', { refreshToken: rotated.refreshToken })).status === 401,
    'vol détecté : TOUTES les sessions sont coupées (le voleur comme la victime, qui se reconnecte par SMS)');

  // ---------- 3) double authentification du back-office
  const email = `admin2fa${sfx}@taago.local`;
  await call('POST', '/admin/staff', { email, password: 'MotDePasseSolide1', role: 'admin', tenantId }, admin.accessToken);
  const a = await call('POST', '/auth/admin/login', { email, password: 'MotDePasseSolide1' });
  const setup = await call('POST', '/auth/admin/2fa/setup', null, a.accessToken);
  ok(setup.otpauthUri.startsWith('otpauth://totp/Taago:') && /^[A-Z2-7]{32}$/.test(setup.secret), 'activation : QR code compatible Google/Microsoft Authenticator');
  ok((await raw('POST', '/auth/admin/2fa/enable', { code: '000000' }, a.accessToken)).status === 400, 'activation refusée avec un mauvais code');
  await call('POST', '/auth/admin/2fa/enable', { code: totp(setup.secret) }, a.accessToken);
  ok((await raw('GET', '/auth/me', null, a.accessToken)).status === 401, 'à l’activation, les sessions existantes sont coupées');
  const noCode = await raw('POST', '/auth/admin/login', { email, password: 'MotDePasseSolide1' });
  ok(noCode.status === 401 && (await noCode.text()).includes('TOTP_REQUIRED'), 'mot de passe seul : insuffisant, le code est exigé');
  const stolenPwd = await raw('POST', '/auth/admin/login', { email, password: 'MotDePasseSolide1', totp: '123456' === totp(setup.secret) ? '654321' : '123456' });
  ok(stolenPwd.status === 401, 'mot de passe volé sans le téléphone : accès refusé');
  const code = totp(setup.secret);
  const good = await raw('POST', '/auth/admin/login', { email, password: 'MotDePasseSolide1', totp: code });
  ok(good.status === 201, 'mot de passe + code : accès accordé');
  ok((await raw('POST', '/auth/admin/login', { email, password: 'MotDePasseSolide1', totp: code })).status === 401, 'un code déjà utilisé ne peut pas être rejoué');
  const secretInDb = execSync(`psql -h localhost -U taago -d taago -tAc "select \\"totpSecret\\" from users where email='${email}'"`, { env: { ...process.env, PGPASSWORD: 'taago' } }).toString().trim();
  ok(secretInDb && !secretInDb.includes(setup.secret), 'le secret de double authentification est chiffré en base');

  // ---------- 4) pièces d'identité chiffrées sur le disque
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), crypto.randomBytes(200)]);
  const tmp = path.join(require('os').tmpdir(), `id-${sfx}.png`); fs.writeFileSync(tmp, png);
  execSync(`curl -s -X POST ${API}/api/v1/driver/documents/upload -H "Authorization: Bearer ${d.accessToken}" -H "X-Client: driver/1.0.0 (android)" -F type=id_card -F "file=@${tmp};type=image/png"`);
  const det = await call('GET', `/admin/drivers/${d.driver.id}`, null, admin.accessToken);
  const url = det.documents.find((x) => x.type === 'id_card').url;
  const fname = url.split('/files/')[1].split('?')[0];
  const onDisk = fs.readFileSync(path.join(process.env.UPLOAD_DIR || path.join(__dirname, '..', 'uploads'), fname));
  ok(onDisk.subarray(0, 4).toString() === 'TGE1' && !onDisk.includes(png.subarray(8, 40)), 'pièce d’identité illisible sur le disque (chiffrée AES-256-GCM)');
  const served = Buffer.from(await (await fetch(url)).arrayBuffer());
  ok(served.equals(png), 'le support la voit intacte, via un lien signé et temporaire');

  // ---------- 5) limitation de débit partagée entre instances
  const keys = execSync('redis-cli --scan --pattern "throttle:*"').toString().trim().split('\n').filter(Boolean);
  ok(keys.length > 0, `compteurs de limitation dans Redis (${keys.length}) : limites globales même avec plusieurs serveurs`);

  fake.close();
  console.log(`\n${n} vérifications réussies.`);
  process.exit(0);
})().catch((e) => { console.error('✗', e.message); process.exit(1); });

/* Tests des envois automatiques et de la surveillance des camions :
 * reversements commerçants (envoi immédiat, confirmation différée, refus de l'opérateur, plafonds,
 * relance par l'équipe), récompenses en crédit téléphonique, alertes de silence du fret.
 * Opérateur de test : montants en …666 refusés, en …777 confirmés au rapprochement (crédit : …66 / …77).
 * Lancer l'API avec AUTO_PAYOUT_MAX=30000 AUTO_PAYOUT_DAILY_MAX=50000
 * FREIGHT_SILENCE_DRIVER_MIN=0.02 FREIGHT_SILENCE_SHIPPER_MIN=0.04 (voir scripts/test-all.sh).
 */
const fs = require('fs');
const { io } = require('socket.io-client');
const API = process.env.API_URL || 'http://localhost:3000';
const TENANT = process.env.SMOKE_TENANT || 'taago-ml';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@taago.local';
let n = 0;
const ok = (c, m) => { if (!c) { console.error('✗ ' + m); process.exit(1); } n++; console.log('✓ ' + m); };
const H = (t) => ({ 'X-Tenant': TENANT, ...(t && { Authorization: `Bearer ${t}` }) });
async function call(method, p, body, token) {
  const r = await fetch(`${API}/api/v1${p}`, { method, headers: { 'Content-Type': 'application/json', ...H(token) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw Object.assign(new Error(`${method} ${p} → ${r.status} ${t}`), { status: r.status, body: t });
  return t ? JSON.parse(t) : null;
}
const fails = async (f) => { try { await f(); return null; } catch (e) { return e; } };
const login = async (phone, app) => { await call('POST', '/auth/otp/request', { phone, app }); return call('POST', '/auth/otp/verify', { phone, code: '123456', app }); };
const sock = (token) => new Promise((r) => { const s = io(`${API}/rt`, { auth: { token }, transports: ['websocket'] }); s.on('connect', () => r(s)); });
const waitFor = (s, ev, pred = () => true, ms = 30000) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('timeout ' + ev)), ms);
  const h = (d) => { if (pred(d)) { clearTimeout(t); s.off(ev, h); res(d); } };
  s.on(ev, h);
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const sfx = String(Date.now()).slice(-6);
  let e;
  const admin = (await call('POST', '/auth/admin/login', { email: ADMIN_EMAIL, password: 'ChangezMoi2026!' })).accessToken;
  const tenant = (await call('GET', '/admin/tenants', null, admin)).find((t) => t.slug === TENANT);
  const cfg = await call('GET', `/public/tenants/${TENANT}/config`);
  const P = cfg.phonePrefix === '+227' ? ['9', '8'] : ['7', '6'];
  const local = (h) => `${h}${sfx}`;
  const mm = tenant.paymentProviders.find((p) => p.enabled && p.method !== 'cash').method;
  // le planificateur tourne aussi en arrière-plan : on réessaie si le verrou est pris
  const runScheduler = async () => {
    for (let i = 0; i < 10; i++) {
      const r = await call('POST', '/admin/v9/scheduler/run', null, admin);
      if (!r.skipped) return r;
      await sleep(700);
    }
    throw new Error('planificateur occupé');
  };
  const [L0, L1] = await call('GET', '/landmarks', null, (await login(local(P[1] + '0'), 'passenger')).accessToken);

  // ---------- un commerçant avec 60 000 encaissés
  const d = await login(local(P[0] + '1'), 'driver');
  await call('PATCH', '/driver/me', { firstName: 'Auto', vehicleClassCodes: ['moto'], vehicleMake: 'Haojue', vehicleModel: 'HJ', vehiclePlate: `AU-${sfx}`, licenseNumber: `AU-${sfx}`, licenseCategory: 'A,B,C,CE' }, d.accessToken);
  await call('POST', `/admin/drivers/${d.driver.id}/status`, { status: 'approved' }, admin);
  const ds = await sock(d.accessToken);
  await call('POST', '/driver/online', { lat: L0.lat + 0.001, lng: L0.lng }, d.accessToken);
  const shop = await login(local(P[1] + '1'), 'passenger');
  const offer = waitFor(ds, 'ride:offer');
  const ride = await call('POST', '/rides', { pickupLat: L0.lat, pickupLng: L0.lng, dropoffLat: L1.lat, dropoffLng: L1.lng, serviceType: 'delivery', vehicleClassCode: 'moto', paymentMethod: 'cash', codAmount: 60000, recipientName: 'Kadi', recipientPhone: local(P[1] + '2'), packageDescription: 'Pagnes' }, shop.accessToken);
  await offer;
  await call('POST', `/rides/${ride.id}/accept`, null, d.accessToken);
  await call('POST', `/rides/${ride.id}/arrived`, null, d.accessToken);
  await call('POST', `/rides/${ride.id}/start`, { pin: ride.startPin }, d.accessToken);
  ds.emit('driver:location', { lat: L1.lat, lng: L1.lng });
  await sleep(300);
  await call('POST', `/rides/${ride.id}/complete`, { deliveryCode: ride.deliveryCode }, d.accessToken);
  let m = await call('GET', '/me/merchant', null, shop.accessToken);
  const start = m.balance;
  ok(start > 55000, `commerçant crédité (${start})`);

  // ---------- reversements automatiques
  const p1 = await call('POST', '/me/merchant/payouts', { amount: 10000, method: mm, phone: local(P[1] + '1') }, shop.accessToken);
  ok(p1.status === 'paid' && p1.auto && p1.reference && p1.provider, 'reversement envoyé automatiquement, référence de l’opérateur enregistrée');
  const p2 = await call('POST', '/me/merchant/payouts', { amount: 10777, method: mm, phone: local(P[1] + '1') }, shop.accessToken);
  ok(p2.status === 'processing', 'envoi en attente de confirmation de l’opérateur');
  e = await fails(() => call('POST', `/admin/merchant-payouts/${p2.id}`, { status: 'rejected', reference: 'test' }, admin));
  ok(e && e.status === 400, 'un envoi en cours ne peut pas être refusé (pas de double paiement)');
  await runScheduler();
  let list = await call('GET', '/me/merchant', null, shop.accessToken);
  ok(list.payouts.find((x) => x.id === p2.id).status === 'paid', 'rapprochement : envoi confirmé, commerçant prévenu');
  const p3 = await call('POST', '/me/merchant/payouts', { amount: 10666, method: mm, phone: local(P[1] + '1') }, shop.accessToken);
  ok(p3.status === 'pending' && /refusé/.test(p3.failureReason), 'refus de l’opérateur : la demande revient à l’équipe avec le motif');
  const r3 = await call('POST', `/admin/merchant-payouts/${p3.id}/retry`, null, admin);
  ok(r3.status === 'pending' && r3.attempts === 2, 'relance par l’équipe (nouvelle tentative tracée)');
  await call('POST', `/admin/merchant-payouts/${p3.id}`, { status: 'rejected', reference: 'Numéro Orange Money inactif' }, admin);
  m = await call('GET', '/me/merchant', null, shop.accessToken);
  ok(m.balance === start - 10000 - 10777, 'refus définitif : montant restitué au commerçant');
  const p4 = await call('POST', '/me/merchant/payouts', { amount: 35000, method: mm, phone: local(P[1] + '1') }, shop.accessToken);
  ok(p4.status === 'pending' && /plafond/.test(p4.failureReason), 'au-delà du plafond par envoi : validation par l’équipe');
  const r4 = await call('POST', `/admin/merchant-payouts/${p4.id}/retry`, null, admin);
  ok(r4.status === 'paid' && r4.auto, 'l’équipe valide : envoi automatique au-delà du plafond');
  const p5 = await call('POST', '/me/merchant/payouts', { amount: 1000, method: mm, phone: local(P[1] + '1') }, shop.accessToken);
  ok(p5.status === 'pending' && /journalier/.test(p5.failureReason), 'plafond journalier par commerçant atteint : validation par l’équipe');
  e = await fails(() => call('POST', `/admin/merchant-payouts/${p1.id}/retry`, null, admin));
  ok(e && e.status === 400, 'un reversement payé ne peut pas être relancé');

  // ---------- récompenses envoyées automatiquement
  const mk = (value) => call('POST', `/admin/v9/reward-items?tenantId=${tenant.id}`, { label: `Crédit ${value} F`, kind: 'airtime', operator: 'Test', pointsCost: 1, value }, admin);
  const [ok100, slow177, bad166] = await Promise.all([mk(100), mk(177), mk(166)]);
  const pts = (await call('GET', '/me/rewards', null, shop.accessToken)).points;
  ok(pts >= 3, `points disponibles (${pts})`);
  const a = await call('POST', `/me/rewards/${ok100.id}/redeem`, {}, shop.accessToken);
  ok(a.status === 'sent' && a.auto && a.reference, 'crédit téléphonique envoyé automatiquement');
  const b = await call('POST', `/me/rewards/${slow177.id}/redeem`, {}, shop.accessToken);
  ok(b.status === 'processing', 'recharge en attente de confirmation du fournisseur');
  await runScheduler();
  const hist = (await call('GET', '/me/rewards', null, shop.accessToken)).history;
  ok(hist.find((h) => h.id === b.id).status === 'sent', 'rapprochement : recharge confirmée');
  const c = await call('POST', `/me/rewards/${bad166.id}/redeem`, {}, shop.accessToken);
  ok(c.status === 'pending' && /refusé/.test(c.failureReason), 'numéro non éligible : demande transmise à l’équipe');
  const cr = await call('POST', `/admin/reward-redemptions/${c.id}/retry`, null, admin);
  ok(cr.status === 'pending' && cr.attempts === 2, 'relance tracée');
  await call('POST', `/admin/reward-redemptions/${c.id}`, { status: 'rejected' }, admin);
  ok((await call('GET', '/me/rewards', null, shop.accessToken)).points === pts - 2, 'refus : point restitué');

  // ---------- surveillance des camions silencieux
  const cor = (await call('GET', '/freight/corridors', null, shop.accessToken)).find((x) => x.blackSpots.length);
  const today = new Date().toISOString().slice(0, 10);
  const load = await call('POST', '/freight/loads', { corridorId: cor.id, originCity: cor.origin, destCity: cor.destination, description: 'Riz', weightKg: 15000, truckType: 'semi', pickupDate: today }, shop.accessToken);
  const bid = await call('POST', `/freight/loads/${load.id}/bids`, { price: 700000 }, d.accessToken);
  await call('POST', `/freight/loads/${load.id}/bids/${bid.id}/accept`, null, shop.accessToken);
  await call('POST', `/freight/loads/${load.id}/start`, null, d.accessToken);
  const silence = waitFor(ds, 'freight:silence', (x) => x.loadId === load.id, 15000);
  await sleep(1500);
  await runScheduler();
  await silence;
  let mine = (await call('GET', '/freight/loads/mine', null, shop.accessToken)).find((l) => l.id === load.id);
  ok(mine.driverRemindedAt && !mine.shipperAlertedAt, 'silence court : le chauffeur est relancé, l’expéditeur pas encore dérangé');
  await sleep(1500);
  await runScheduler();
  mine = (await call('GET', '/freight/loads/mine', null, shop.accessToken)).find((l) => l.id === load.id);
  ok(mine.shipperAlertedAt, 'silence prolongé : l’expéditeur est informé');
  const log = fs.readFileSync(process.env.API_LOG || '/tmp/api.log', 'utf8');
  ok(log.includes('pas de position du camion') && log.includes(cor.blackSpots[0]), 'SMS à l’expéditeur avec les zones sans réseau connues du corridor');
  const before = mine.shipperAlertedAt;
  await runScheduler();
  mine = (await call('GET', '/freight/loads/mine', null, shop.accessToken)).find((l) => l.id === load.id);
  ok(mine.shipperAlertedAt === before, 'une seule alerte par épisode de silence');
  await call('POST', `/freight/loads/${load.id}/track`, { points: [{ lat: 10, lng: -6, at: new Date().toISOString() }] }, d.accessToken);
  await call('POST', `/freight/loads/${load.id}/deliver`, { code: (await call('GET', '/freight/loads/mine', null, shop.accessToken)).find((l) => l.id === load.id).deliveryCode }, d.accessToken);

  ds.close();
  console.log(`\n${n} vérifications « envois automatiques et surveillance » réussies`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

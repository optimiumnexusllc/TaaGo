/* Tests paiement à la livraison (contre-remboursement) : encaissement par le livreur,
 * crédit du commerçant moins les frais, reversements (demande, refus, paiement), garde-fous.
 */
const { io } = require('socket.io-client');
const API = process.env.API_URL || 'http://localhost:3000';
const TENANT = process.env.SMOKE_TENANT || 'taago-ml';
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
const code = (e) => { try { return JSON.parse(e.body).code; } catch { return undefined; } };
const login = async (phone, app) => { await call('POST', '/auth/otp/request', { phone, app }); return call('POST', '/auth/otp/verify', { phone, code: '123456', app }); };
const sock = (token) => new Promise((r) => { const s = io(`${API}/rt`, { auth: { token }, transports: ['websocket'] }); s.on('connect', () => r(s)); });
const waitFor = (s, ev, pred = () => true, ms = 30000) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('timeout ' + ev)), ms);
  const h = (d) => { if (pred(d)) { clearTimeout(t); s.off(ev, h); res(d); } };
  s.on(ev, h);
});

(async () => {
  const sfx = String(Date.now()).slice(-6);
  const admin = await call('POST', '/auth/admin/login', { email: process.env.ADMIN_EMAIL || 'admin@taago.local', password: 'ChangezMoi2026!' });
  const tenant = (await call('GET', '/admin/tenants', null, admin.accessToken)).find((t) => t.slug === TENANT);
  const cfg = await call('GET', `/public/tenants/${TENANT}/config`);
  const city = cfg.cities[0].center;
  const trip = { pickupLat: city.lat + 0.004, pickupLng: city.lng - 0.006, dropoffLat: city.lat - 0.025, dropoffLng: city.lng + 0.017 };
  const mm = tenant.paymentProviders.find((p) => p.enabled && p.method !== 'cash').method;

  // livreur moto en ligne près du point de départ
  const d = await login(`68${sfx}`, 'driver');
  await call('PATCH', '/driver/me', { firstName: 'Ali', vehicleClassCodes: ['moto'], vehicleMake: 'Haojue', vehicleModel: 'HJ125', vehiclePlate: `M-${sfx}`, licenseNumber: `ML-${sfx}`, licenseCategory: 'A' }, d.accessToken);
  await call('POST', `/admin/drivers/${d.driver.id}/status`, { status: 'approved' }, admin.accessToken);
  const ds = await sock(d.accessToken);
  await call('POST', '/driver/online', { lat: trip.pickupLat + 0.001, lng: trip.pickupLng }, d.accessToken);

  // ---------- 1) garde-fous à la commande
  const shop = await login(`69${sfx}`, 'passenger');
  let e = await fails(() => call('POST', '/rides', { ...trip, serviceType: 'moving', vehicleClassCode: 'fourgon', paymentMethod: 'cash', cargo: { description: 'Meubles' }, codAmount: 5000 }, shop.accessToken));
  ok(e && code(e) === 'COD_DELIVERY_ONLY', 'paiement à la livraison réservé aux colis');

  // ---------- 2) colis avec paiement à la livraison
  const offerP = waitFor(ds, 'ride:offer');
  const ride = await call('POST', '/rides', { ...trip, serviceType: 'delivery', vehicleClassCode: 'moto', paymentMethod: 'cash', codAmount: 25000, recipientName: 'Fatoumata', recipientPhone: `65${sfx}`, packageDescription: 'Robe wax', pickupAddress: 'Boutique', dropoffAddress: 'Cliente' }, shop.accessToken);
  ok(ride.codAmount === 25000, 'colis commandé avec 25 000 à encaisser auprès de la cliente');
  const offer = await offerP;
  ok(offer.codAmount === 25000, 'le livreur sait avant d’accepter qu’il devra encaisser 25 000');
  await call('POST', `/rides/${ride.id}/accept`, null, d.accessToken);
  await call('POST', `/rides/${ride.id}/arrived`, null, d.accessToken);
  await call('POST', `/rides/${ride.id}/start`, { pin: ride.startPin }, d.accessToken);
  const w0 = (await call('GET', '/driver/wallet', null, d.accessToken)).balance;
  ds.emit('driver:location', { lat: trip.dropoffLat, lng: trip.dropoffLng });
  await new Promise((r) => setTimeout(r, 300));
  const done = await call('POST', `/rides/${ride.id}/complete`, { deliveryCode: ride.deliveryCode }, d.accessToken);
  ok(done.status === 'completed' && done.codCollectedAt, 'remise effectuée : encaissement enregistré');

  // ---------- 3) écritures
  const wallet = await call('GET', '/driver/wallet', null, d.accessToken);
  const codTx = wallet.transactions.find((t) => t.type === 'cod_collected' && t.rideId === ride.id);
  ok(codTx && codTx.amount === -25000, 'portefeuille du livreur débité de 25 000 (espèces détenues pour le commerçant)');
  ok(wallet.balance <= w0 - 25000, 'le solde du livreur reflète l’argent à reverser');
  const fee = Math.min(25000, Math.max(tenant.codFeeMin ?? 100, Math.round((25000 * (tenant.codFeeBps ?? 100)) / 10000)));
  let m = await call('GET', '/me/merchant', null, shop.accessToken);
  ok(m.balance === 25000 - fee, `commerçant crédité de ${25000 - fee} (25 000 moins ${fee} de frais)`);
  ok(m.transactions.some((t) => t.type === 'cod' && t.amount === 25000) && m.transactions.some((t) => t.type === 'fee' && t.amount === -fee), 'journal détaillé : encaissement et frais séparés');

  // ---------- 4) reversements
  e = await fails(() => call('POST', '/me/merchant/payouts', { amount: m.balance + 1000, method: mm, phone: `69${sfx}` }, shop.accessToken));
  ok(e && e.status === 400, 'reversement supérieur au solde refusé');
  e = await fails(() => call('POST', '/me/merchant/payouts', { amount: 5000, method: 'cash', phone: `69${sfx}` }, shop.accessToken));
  ok(e && e.status === 400, 'reversement en espèces refusé (mobile money uniquement)');
  // montant en …666 : l'opérateur de test refuse l'envoi automatique, la demande revient à l'équipe
  const p1 = await call('POST', '/me/merchant/payouts', { amount: 19666, method: mm, phone: `69${sfx}` }, shop.accessToken);
  m = await call('GET', '/me/merchant', null, shop.accessToken);
  ok(p1.status === 'pending' && p1.failureReason && m.balance === 25000 - fee - 19666, 'demande de 19 666 : montant retenu, envoi automatique refusé → équipe');
  e = await fails(() => call('POST', '/me/merchant/payouts', { amount: 10000, method: mm, phone: `69${sfx}` }, shop.accessToken));
  ok(e && e.status === 400, 'impossible de demander deux fois le même argent');
  e = await fails(() => call('POST', `/admin/merchant-payouts/${p1.id}`, { status: 'rejected', reference: '' }, admin.accessToken));
  ok(e && e.status === 400, 'refus sans motif impossible');
  await call('POST', `/admin/merchant-payouts/${p1.id}`, { status: 'rejected', reference: 'Numéro incorrect' }, admin.accessToken);
  m = await call('GET', '/me/merchant', null, shop.accessToken);
  ok(m.balance === 25000 - fee && m.transactions[0].type === 'payout_reversal', 'reversement refusé : montant restitué au commerçant');
  e = await fails(() => call('POST', `/admin/merchant-payouts/${p1.id}`, { status: 'paid', reference: 'X' }, admin.accessToken));
  ok(e && e.status === 400, 'demande déjà traitée : décision définitive');
  const p2 = await call('POST', '/me/merchant/payouts', { amount: 23666, method: mm, phone: `69${sfx}` }, shop.accessToken);
  const paid = await call('POST', `/admin/merchant-payouts/${p2.id}`, { status: 'paid', reference: 'MP260001234' }, admin.accessToken);
  ok(paid.status === 'paid' && paid.reference === 'MP260001234', 'reversement payé avec la référence mobile money');
  const list = await call('GET', '/admin/merchant-payouts?status=paid', null, admin.accessToken);
  ok(list.some((x) => x.id === p2.id), 'le back-office liste les reversements');

  // ---------- 5) option de la marque
  await call('PATCH', `/admin/tenants/${tenant.id}`, { features: { ...tenant.features, cashOnDelivery: false } }, admin.accessToken);
  e = await fails(() => call('POST', '/rides', { ...trip, serviceType: 'delivery', vehicleClassCode: 'moto', paymentMethod: 'cash', codAmount: 5000, recipientName: 'X', recipientPhone: `64${sfx}` }, shop.accessToken));
  ok(e && e.status === 400, 'option désactivée pour la marque : refusé');
  await call('PATCH', `/admin/tenants/${tenant.id}`, { features: { ...tenant.features, cashOnDelivery: true } }, admin.accessToken);
  ds.close();

  console.log(`\n${n} vérifications « paiement à la livraison » réussies`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

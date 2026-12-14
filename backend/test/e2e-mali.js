/* Mali : réglages et innovations propres au marché malien.
 * - portefeuilles : Orange Money, Moov Money, Wave, Sama Money, Coris Money, Wizall Money ;
 * - arrêté du 3 juin 2026 : hors agglomération, seule une moto de moins de 125 cm³ part ;
 * - pénuries de carburant : supplément affiché à part (0 à 30 %), stations signalées par les chauffeurs ;
 * - colis : le destinataire peut payer par mobile money (lien signé), sinon en espèces au livreur ;
 * - SMS avec le portefeuille en dernier mot, relance du paiement d'une course refusée, code par WhatsApp sur demande.
 */
const fs = require('fs');
const { io } = require('socket.io-client');
const API = process.env.API_URL || 'http://localhost:3000';
const TENANT = process.env.SMOKE_TENANT || 'taago-ml';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@taago.local';
let n = 0;
const ok = (c, m) => { if (!c) { console.error('✗ ' + m); process.exit(1); } n++; console.log('✓ ' + m); };
const H = (t) => ({ 'X-Tenant': TENANT, ...(t && { Authorization: `Bearer ${t}` }) });
async function call(method, p, body, token, raw) {
  const r = await fetch(`${API}${raw ? '' : '/api/v1'}${p}`, { method, headers: { 'Content-Type': 'application/json', ...H(token) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw Object.assign(new Error(`${method} ${p} → ${r.status} ${t}`), { status: r.status, body: t });
  try { return JSON.parse(t); } catch { return t; }
}
const fails = async (f) => { try { await f(); return null; } catch (e) { return e; } };
const code = (e) => { try { return JSON.parse(e.body).code; } catch { return undefined; } };
const login = async (phone, app) => { await call('POST', '/auth/otp/request', { phone, app }); return call('POST', '/auth/otp/verify', { phone, code: '123456', app }); };
const sock = (token) => new Promise((r) => { const s = io(`${API}/rt`, { auth: { token }, transports: ['websocket'] }); s.on('connect', () => r(s)); });
const waitFor = (s, ev, pred = () => true, ms = 20000) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('timeout ' + ev)), ms);
  const h = (d) => { if (pred(d)) { clearTimeout(t); s.off(ev, h); res(d); } };
  s.on(ev, h);
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const confirm = (ref, success = true) => fetch(`${API}/api/v1/payments/mock/${ref}/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ success }) });
const lastSms = (re) => {
  const all = [...fs.readFileSync(process.env.API_LOG || '/tmp/api.log', 'utf8').matchAll(re)];
  return all.length ? all[all.length - 1] : null;
};

(async () => {
  const sfx = String(Date.now()).slice(-6);
  const local = (head) => `${head}${sfx}`;
  const admin = (await call('POST', '/auth/admin/login', { email: ADMIN_EMAIL, password: 'ChangezMoi2026!' })).accessToken;
  const tenant = (await call('GET', '/admin/tenants', null, admin)).find((t) => t.slug === TENANT);

  // ================================================================ portefeuilles
  const listed = tenant.paymentProviders.map((p) => p.method);
  const on = tenant.paymentProviders.filter((p) => p.enabled).map((p) => p.method);
  ok(['orange_money', 'moov_money', 'wave', 'cash'].every((m) => on.includes(m)), `Mali : Orange Money, Moov Money, Wave et espèces activés (${on.join(', ')})`);
  ok(['sama_money', 'coris_money', 'wizall'].every((m) => listed.includes(m)), 'Mali : Sama Money, Coris Money et Wizall Money prêts (code marchand)');

  const pax = await login(local('70'), 'passenger');
  const [L0, L1, L2] = await call('GET', '/landmarks', null, pax.accessToken);
  const inside = { pickupLat: L0.lat, pickupLng: L0.lng, dropoffLat: L1.lat, dropoffLng: L1.lng };
  // à environ 60 km du centre de Bamako : hors de toute zone desservie
  const outside = { pickupLat: L0.lat, pickupLng: L0.lng, dropoffLat: L0.lat + 0.55, dropoffLng: L0.lng };

  // ================================================================ supplément carburant
  let e = await fails(() => call('PATCH', `/admin/tenants/${tenant.id}`, { fuelSurchargePct: 50 }, admin));
  ok(e && e.status === 400, 'supplément carburant : au-delà de 30 % refusé');
  const q0 = await call('POST', '/rides/quote', inside, pax.accessToken);
  ok(q0.quotes.every((q) => !q.extras?.fuel), 'sans pénurie déclarée : aucun supplément carburant');
  await call('PATCH', `/admin/tenants/${tenant.id}`, { fuelSurchargePct: 10 }, admin);
  const q1 = await call('POST', '/rides/quote', inside, pax.accessToken);
  const eco0 = q0.quotes.find((q) => q.vehicleClassCode === 'eco');
  const eco1 = q1.quotes.find((q) => q.vehicleClassCode === 'eco');
  ok(eco1.extras.fuel > 0 && eco1.fare > eco0.fare, `pénurie : supplément carburant de 10 % affiché à part (${eco1.extras.fuel} ${eco1.currency})`);
  const cfg = await call('GET', `/public/tenants/${TENANT}/config`);
  ok(cfg.fuelSurchargePct === 10, 'les apps connaissent le supplément en vigueur');
  await call('PATCH', `/admin/tenants/${tenant.id}`, { fuelSurchargePct: 0 }, admin);

  // ================================================================ motos de 125 cm³ et plus hors agglomération
  const qOut = await call('POST', '/rides/quote', outside, pax.accessToken);
  const motoOut = qOut.quotes.find((q) => q.vehicleClassCode === 'moto');
  ok(motoOut && /125 cm³/.test(motoOut.notice ?? ''), 'devis hors agglomération : la moto rappelle la règle des 125 cm³');
  const qIn = await call('POST', '/rides/quote', inside, pax.accessToken);
  ok(!qIn.quotes.find((q) => q.vehicleClassCode === 'moto').notice, 'devis en ville : aucun avertissement');

  const mkDriver = async (head, cc, dLat) => {
    const d = await login(local(head), 'driver');
    await call('PATCH', '/driver/me', { firstName: 'Moussa', vehicleClassCodes: ['moto'], vehicleMake: 'Sanili', vehicleModel: 'SY', vehiclePlate: `ML-${head}-${sfx}`, licenseNumber: `ML-${head}${sfx}`, licenseCategory: 'A', vehicleEngineCc: cc }, d.accessToken);
    await call('POST', `/admin/drivers/${d.driver.id}/status`, { status: 'approved' }, admin);
    const s = await sock(d.accessToken);
    await call('POST', '/driver/online', { lat: L0.lat + dLat, lng: L0.lng }, d.accessToken);
    return { ...d, s };
  };
  const big = await mkDriver('71', 150, 0.0005);
  const small = await mkDriver('72', 110, 0.004);
  const me = await call('GET', '/driver/me', null, big.accessToken);
  ok(me.vehicleEngineCc === 150, 'cylindrée déclarée par le chauffeur');
  e = await fails(() => call('PATCH', '/driver/me', { vehicleEngineCc: 5 }, big.accessToken));
  ok(e && e.status === 400, 'cylindrée invraisemblable refusée');

  const bigOffers = [];
  big.s.on('ride:offer', (o) => bigOffers.push(o.rideId));
  const smallOffer = waitFor(small.s, 'ride:offer');
  const far = await call('POST', '/rides', { ...outside, vehicleClassCode: 'moto', paymentMethod: 'cash' }, pax.accessToken);
  const o1 = await smallOffer;
  ok(o1.rideId === far.id && !bigOffers.includes(far.id), 'hors agglomération : la course va à la moto de 110 cm³, jamais à celle de 150 cm³ pourtant plus proche');
  await call('POST', `/rides/${far.id}/cancel`, { reason: 'test' }, pax.accessToken);
  await sleep(500);

  const bigOffer = waitFor(big.s, 'ride:offer');
  const near = await call('POST', '/rides', { ...inside, vehicleClassCode: 'moto', paymentMethod: 'cash' }, pax.accessToken);
  ok((await bigOffer).rideId === near.id, 'en ville : la moto de 150 cm³ la plus proche reçoit la course');
  await call('POST', `/rides/${near.id}/cancel`, { reason: 'test' }, pax.accessToken);
  await sleep(500);

  // ================================================================ carburant signalé par les chauffeurs
  const rep = await call('POST', '/driver/fuel-reports', { lat: L0.lat, lng: L0.lng, station: 'Station ACI 2000', status: 'available', fuel: 'essence' }, big.accessToken);
  ok(rep.id && rep.status === 'available', 'un chauffeur signale du carburant disponible');
  e = await fails(() => call('POST', '/driver/fuel-reports', { lat: L0.lat, lng: L0.lng, station: 'Autre', status: 'empty', fuel: 'gasoil' }, big.accessToken));
  ok(e && code(e) === 'FUEL_WAIT', 'un signalement toutes les 5 minutes par chauffeur');
  e = await fails(() => call('POST', '/driver/fuel-reports', { lat: L0.lat + 0.05, lng: L0.lng, station: 'Station ACI 2000', status: 'empty', fuel: 'essence' }, small.accessToken));
  ok(e && code(e) === 'FUEL_TOO_FAR', 'signalement loin de la position du chauffeur refusé (fausse alerte)');
  e = await fails(() => call('POST', '/driver/fuel-reports', { lat: L0.lat + 0.004, lng: L0.lng, station: 'Appelez le 76123456', status: 'available', fuel: 'essence' }, small.accessToken));
  ok(e && e.status === 400, 'numéro de téléphone dans le nom de station refusé');
  await call('POST', '/driver/fuel-reports', { lat: L0.lat + 0.0015, lng: L0.lng, station: 'station  ACI 2000', status: 'empty', fuel: 'essence' }, small.accessToken);
  const seen = await call('GET', `/driver/fuel-reports?lat=${L0.lat}&lng=${L0.lng}`, null, small.accessToken);
  const aci = seen.filter((r) => r.station.toLowerCase().split(/\s+/).join(' ') === 'station aci 2000' && r.distanceM <= 300);
  ok(aci.length === 1 && aci[0].status === 'empty', 'une station = son dernier état connu (« plus de carburant »)');
  ok(seen.every((r) => !('by' in r)), 'l’auteur d’un signalement n’est jamais montré');
  e = await fails(() => call('GET', `/driver/fuel-reports?lat=${L0.lat}&lng=${L0.lng}`, null, pax.accessToken));
  ok(e && e.status === 403, 'réservé aux chauffeurs');
  const fresh = await login(local('77'), 'driver');
  e = await fails(() => call('POST', '/driver/fuel-reports', { lat: L0.lat, lng: L0.lng, station: 'Shell', status: 'available', fuel: 'gasoil' }, fresh.accessToken));
  ok(e && e.status === 403, 'chauffeur pas encore validé : pas de signalement');
  e = await fails(() => call('PATCH', '/driver/me', { vehicleEngineCc: 110 }, big.accessToken));
  ok(e && code(e) === 'ENGINE_LOCKED', 'cylindrée verrouillée après validation (vérifiée sur la carte grise)');

  // ================================================================ SMS avec le portefeuille
  const sPhone = local('73');
  let r = await call('POST', `/sms/inbound/${TENANT}`, { from: sPhone, text: `MOTO ${L1.name} > ${L2.name} ORANGE` });
  ok(r.ok && r.rideId, 'SMS : « MOTO départ > arrivée ORANGE » crée la course');
  const pay = lastSms(/Paiement : ([^.]+)\./g);
  ok(pay && pay[1] === 'Orange Money', 'SMS : la confirmation indique Orange Money');
  await call('POST', `/sms/inbound/${TENANT}`, { from: sPhone, text: 'ANNULER' });

  // ================================================================ colis : le destinataire paie par mobile money
  big.s.close();
  await call('POST', '/driver/offline', null, big.accessToken).catch(() => undefined);
  const shop = await login(local('74'), 'passenger');
  const recipient = local('75');
  const parcel = await call('POST', '/rides', { ...inside, serviceType: 'delivery', vehicleClassCode: 'moto', paymentMethod: 'orange_money', codAmount: 15000, recipientName: 'Awa', recipientPhone: recipient, packageDescription: 'Pagne wax' }, shop.accessToken);
  const pv = await call('GET', `/rides/${parcel.id}`, null, shop.accessToken);
  await call('POST', `/rides/${parcel.id}/accept`, null, small.accessToken);
  await sleep(300);
  const link = lastSms(new RegExp(`/c/(${parcel.id})\\?r=([0-9a-f]+)`, 'g'));
  ok(link && lastSms(/(au livreur ou par mobile money)/g), 'SMS au destinataire : payer au livreur ou par mobile money (lien signé)');
  const key = link[2];
  const page = await call('GET', `/c/${parcel.id}?r=${key}`, null, null, true);
  ok(page.includes('Pagne wax') && page.includes('Orange Money'), 'page de paiement du colis');
  const before = (await call('GET', '/me/merchant', null, shop.accessToken)).balance;
  const w0 = (await call('GET', '/driver/wallet', null, small.accessToken)).balance;
  const p1 = await call('POST', `/public/cod/${parcel.id}/pay?r=${key}`, { method: 'orange_money' });
  await confirm(p1.reference);
  await sleep(400);
  ok((await call('GET', `/public/cod/${parcel.id}?r=${key}`)).paid, 'colis payé en ligne par le destinataire');
  ok((await call('GET', '/me/merchant', null, shop.accessToken)).balance === before, 'séquestre : rien versé avant la remise');
  await call('POST', `/rides/${parcel.id}/arrived`, null, small.accessToken);
  await call('POST', `/rides/${parcel.id}/start`, { pin: pv.startPin }, small.accessToken);
  small.s.emit('driver:location', { lat: L1.lat, lng: L1.lng });
  await sleep(300);
  const shopSock = await sock(shop.accessToken);
  const fareReq = waitFor(shopSock, 'payment:required', (x) => x.rideId === parcel.id);
  await call('POST', `/rides/${parcel.id}/complete`, { deliveryCode: pv.deliveryCode }, small.accessToken);
  const after = (await call('GET', '/me/merchant', null, shop.accessToken)).balance;
  ok(after > before && after < before + 15000, `remise : commerçant crédité (${before} → ${after})`);
  const w1 = (await call('GET', '/driver/wallet', null, small.accessToken)).balance;
  ok(w1 > w0 - 15000, 'le livreur n’est pas débité du colis payé en ligne');

  // ================================================================ relance du paiement d'une course refusée
  const fr = await fareReq;
  const retry = await call('POST', `/rides/${parcel.id}/pay`, { method: 'moov_money' }, shop.accessToken);
  ok(retry.reference && retry.reference !== fr.reference, 'demande Orange sans réponse : relancée avec Moov Money');
  const late = await (await confirm(fr.reference)).json();
  ok(late.status === 'processing' && /rembourser/.test(late.raw?.needsReview ?? ''), 'l’ancienne demande validée quand même : « à vérifier », à rembourser (pas de double encaissement silencieux)');
  ok((await call('GET', `/rides/${parcel.id}`, null, shop.accessToken)).paymentStatus !== 'succeeded', 'ce paiement tardif ne règle pas la course une seconde fois');
  await confirm(retry.reference);
  await sleep(300);
  ok((await call('GET', `/rides/${parcel.id}`, null, shop.accessToken)).paymentStatus === 'succeeded', 'course réglée par Moov Money');
  e = await fails(() => call('POST', `/rides/${parcel.id}/pay`, {}, shop.accessToken));
  ok(e && code(e) === 'NOTHING_TO_PAY', 'course réglée : plus rien à relancer');
  shopSock.close();

  // ================================================================ colis : paiement mobile en cours à la remise
  await sleep(1100);
  const p2 = await call('POST', '/rides', { ...inside, serviceType: 'delivery', vehicleClassCode: 'moto', paymentMethod: 'cash', codAmount: 8000, recipientName: 'Fanta', recipientPhone: local('78'), packageDescription: 'Chaussures' }, shop.accessToken);
  const p2v = await call('GET', `/rides/${p2.id}`, null, shop.accessToken);
  await call('POST', `/rides/${p2.id}/accept`, null, small.accessToken);
  await sleep(300);
  const k2 = lastSms(new RegExp(`/c/(${p2.id})\\?r=([0-9a-f]+)`, 'g'))[2];
  const codReq = await call('POST', `/public/cod/${p2.id}/pay?r=${k2}`, { method: 'wave' });
  await call('POST', `/rides/${p2.id}/arrived`, null, small.accessToken);
  await call('POST', `/rides/${p2.id}/start`, { pin: p2v.startPin }, small.accessToken);
  small.s.emit('driver:location', { lat: L1.lat, lng: L1.lng });
  await sleep(300);
  const wA = (await call('GET', '/driver/wallet', null, small.accessToken)).balance;
  e = await fails(() => call('POST', `/rides/${p2.id}/complete`, { deliveryCode: p2v.deliveryCode }, small.accessToken));
  ok(e && code(e) === 'COD_PENDING', 'destinataire en train de payer par Wave : la remise attend (livreur non débité d’espèces non reçues)');
  await call('POST', `/rides/${p2.id}/complete`, { deliveryCode: p2v.deliveryCode, codCash: true }, small.accessToken);
  const wB = (await call('GET', '/driver/wallet', null, small.accessToken)).balance;
  ok(wB <= wA - 8000 + 1000, `espèces confirmées par le livreur : retenues sur son portefeuille (${wA} → ${wB})`);
  const lateCod = await (await confirm(codReq.reference)).json();
  ok(lateCod.status === 'processing', 'le destinataire valide Wave après avoir payé en espèces : « à vérifier », à lui rembourser');

  // ================================================================ code de connexion
  const otp = await call('POST', '/auth/otp/request', { phone: local('76'), app: 'passenger', channel: 'whatsapp' });
  ok(otp.channel === 'sms', 'code demandé par WhatsApp : SMS quand WhatsApp n’est pas configuré');

  small.s.close();
  console.log(`\n${n} vérifications Mali réussies`);
  process.exit(0);
})().catch((e) => { console.error('✗', e.message); process.exit(1); });

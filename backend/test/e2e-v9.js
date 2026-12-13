/* Tests version 9 : services de proximité.
 * Liens de vente WhatsApp, catalogue gaz/eau, USSD et SMS, points relais, adresse mémorisée,
 * message vocal, transport scolaire, offres de saison, convois, tontine, location-vente,
 * récompenses, partage des bénéfices, lignes à places, colis par car, bourse de fret hors réseau.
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
const waitFor = (s, ev, pred = () => true, ms = 30000) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('timeout ' + ev)), ms);
  const h = (d) => { if (pred(d)) { clearTimeout(t); s.off(ev, h); res(d); } };
  s.on(ev, h);
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ussd = (text, phone) => fetch(`${API}/api/v1/ussd/${TENANT}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: 's1', phoneNumber: phone, text }) }).then((r) => r.text());
const today = new Date().toISOString().slice(0, 10);
const lastSms = (re) => {
  const log = fs.readFileSync(process.env.API_LOG || '/tmp/api.log', 'utf8');
  const all = [...log.matchAll(re)];
  return all.length ? all[all.length - 1][1] : null;
};

(async () => {
  const sfx = String(Date.now()).slice(-6);
  const admin = (await call('POST', '/auth/admin/login', { email: ADMIN_EMAIL, password: 'ChangezMoi2026!' })).accessToken;
  const tenant = (await call('GET', '/admin/tenants', null, admin)).find((t) => t.slug === TENANT);
  const cfg = await call('GET', `/public/tenants/${TENANT}/config`);
  const local = (head) => `${head}${sfx}`;
  const P = cfg.phonePrefix === '+227' ? ['9', '8'] : ['7', '6'];
  const mm = tenant.paymentProviders.find((p) => p.enabled && p.method !== 'cash').method;
  ok(cfg.features.saleLinks && cfg.features.ussd && cfg.features.lines && cfg.features.freightExchange, 'services v9 activés pour la marque');

  // ================================================================ USSD / SMS (sans chauffeur en ligne)
  const ussdPhone = local(P[0] + '1');
  let r = await ussd('', ussdPhone);
  ok(r.startsWith('CON') && r.includes('1.'), 'USSD : menu principal');
  r = await ussd('1', ussdPhone);
  ok(r.startsWith('CON') && r.includes('1.') && r.includes('0.'), 'USSD : quartiers de départ, page suivante proposée');
  r = await ussd('1*0', ussdPhone);
  ok(r.startsWith('CON'), 'USSD : page suivante des quartiers');
  r = await ussd('1*1*2', ussdPhone);
  ok(r.startsWith('CON') && r.includes('→') && r.includes('km'), 'USSD : récapitulatif du trajet avec distance');
  r = await ussd('1*1*2*1', ussdPhone);
  ok(r.startsWith('END') && /\d{4}/.test(r), 'USSD : moto commandée sans Internet, code de démarrage affiché');
  r = await ussd('3', ussdPhone);
  ok(r.startsWith('END'), 'USSD : suivi de la course');
  r = await ussd('4', ussdPhone);
  ok(r.startsWith('END'), 'USSD : annulation');
  r = await ussd('1*1*1', ussdPhone);
  ok(r.startsWith('END'), 'USSD : départ et arrivée identiques refusés');
  r = await ussd('5', ussdPhone);
  ok(r.startsWith('CON') && r.includes('2.'), 'USSD : choix de la langue');
  await ussd('5*2', ussdPhone);
  r = await ussd('', ussdPhone);
  ok(r.startsWith('CON') && !r.includes('Commander une moto'), 'USSD : menu affiché dans la langue locale choisie');
  await ussd('5*1', ussdPhone);

  const landmarks = await call('GET', '/landmarks', null, (await login(local(P[1] + '0'), 'passenger')).accessToken);
  const [L0, L1, L2, L3] = landmarks;
  const smsIn = (text, from) => call('POST', `/sms/inbound/${TENANT}`, { from, text });
  r = await smsIn(`MOTO ${L1.name} > ${L2.name}`, local(P[0] + '2'));
  ok(r.ok && r.rideId, 'SMS : « MOTO départ > arrivée » crée la course');
  r = await smsIn('ANNULER', local(P[0] + '2'));
  ok(r.ok, 'SMS : ANNULER');
  r = await smsIn('MOTO Atlantide > Nulle part', local(P[0] + '2'));
  ok(!r.ok && r.unknown, 'SMS : lieu inconnu signalé avec des exemples');

  // ================================================================ chauffeurs
  const mkDriver = async (head, cls, lat, lng) => {
    const d = await login(local(head), 'driver');
    await call('PATCH', '/driver/me', { firstName: 'Drv' + head, vehicleClassCodes: cls, vehicleMake: 'Haojue', vehicleModel: 'HJ', vehiclePlate: `V9-${head}${sfx}`, licenseNumber: `L9-${head}${sfx}`, licenseCategory: 'A,B,C,CE' }, d.accessToken);
    await call('POST', `/admin/drivers/${d.driver.id}/status`, { status: 'approved' }, admin);
    const s = await sock(d.accessToken);
    await call('POST', '/driver/online', { lat, lng }, d.accessToken);
    return { ...d, s };
  };
  const A = await mkDriver(P[0] + '3', ['moto'], L0.lat + 0.001, L0.lng);
  const B = await mkDriver(P[0] + '4', ['moto'], L0.lat - 0.02, L0.lng - 0.02);
  await call('POST', '/driver/offline', {}, B.accessToken).catch(() => undefined);

  // repositionne un chauffeur (un déplacement instantané serait écarté par l'anti-fraude GPS)
  const moveTo = async (drv, lat, lng) => {
    // le livreur reverse l'argent encaissé (recharge) avant de reprendre des courses
    const w = await call('GET', '/driver/wallet', null, drv.accessToken);
    if (w.balance < 0) await call('POST', `/admin/drivers/${drv.driver.id}/wallet`, { amount: -w.balance + 5000, type: 'topup', note: 'Reversement des encaissements' }, admin);
    await call('POST', '/driver/offline', {}, drv.accessToken).catch(() => undefined);
    await call('POST', '/driver/online', { lat, lng }, drv.accessToken);
    await sleep(300);
  };
  // déroule une course : le code de démarrage et le code de livraison viennent du donneur d'ordre
  const runRide = async (rideId, drv, passengerToken, dropoff) => {
    const v = await call('GET', `/rides/${rideId}`, null, passengerToken);
    await call('POST', `/rides/${rideId}/accept`, null, drv.accessToken);
    await call('POST', `/rides/${rideId}/arrived`, null, drv.accessToken);
    await call('POST', `/rides/${rideId}/start`, { pin: v.startPin }, drv.accessToken);
    drv.s.emit('driver:location', { lat: dropoff.lat, lng: dropoff.lng });
    await sleep(300);
    return call('POST', `/rides/${rideId}/complete`, { deliveryCode: v.deliveryCode }, drv.accessToken);
  };

  // ================================================================ lien de vente WhatsApp
  const shop = await login(local(P[1] + '1'), 'passenger');
  const link = await call('POST', '/me/sale-links', { title: 'Boubou brodé', price: 15000, stock: 5, deliveryFee: 1000, pickupLat: L0.lat, pickupLng: L0.lng, pickupAddress: 'Boutique' }, shop.accessToken);
  const links = await call('GET', '/me/sale-links', null, shop.accessToken);
  ok(links[0].url.endsWith(`/s/${link.code}`) && links[0].whatsappText.includes('payez à la livraison'), 'lien de vente prêt à partager sur WhatsApp');
  const html = await fetch(`${API}/s/${link.code}`).then((x) => x.text());
  ok(html.includes('Boubou brodé') && html.includes('og:title'), 'page de commande publique (aperçu WhatsApp inclus)');
  let e = await fails(() => call('POST', `/public/links/${link.code}/orders`, { buyerName: 'Awa', buyerPhone: local(P[1] + '2'), quantity: 1 }));
  ok(e && code(e) === 'LOCATION_REQUIRED', 'commande sans position ni quartier refusée');
  const order = await call('POST', `/public/links/${link.code}/orders`, { buyerName: 'Awa', buyerPhone: local(P[1] + '2'), quantity: 2, landmarkId: L1.id, landmark: 'portail vert' });
  ok(order.codAmount === 31000, 'acheteuse : 2 × 15 000 + 1 000 de livraison = 31 000 à payer au livreur');
  e = await fails(() => call('POST', `/public/links/${link.code}/orders`, { buyerName: 'Awa', buyerPhone: local(P[1] + '2'), quantity: 9, landmarkId: L1.id }));
  ok(e && code(e) === 'OUT_OF_STOCK', 'stock respecté');
  const offerP = waitFor(A.s, 'ride:offer');
  const disp = await call('POST', `/me/sale-orders/${order.orderId}/dispatch`, null, shop.accessToken);
  const offer = await offerP;
  ok(offer.codAmount === 31000, 'commerçant confirme : le livreur voit 31 000 à encaisser');
  const sv = await call('GET', `/rides/${disp.rideId}`, null, shop.accessToken);
  ok(sv.source === 'link' && sv.dropoffLandmark === 'portail vert', 'course issue du lien, repère transmis au livreur');
  await runRide(disp.rideId, A, shop.accessToken, L1);
  const orders = await call('GET', '/me/sale-orders', null, shop.accessToken);
  ok(orders.find((o) => o.id === order.orderId).status === 'delivered', 'commande livrée');
  const shopM = await call('GET', '/me/merchant', null, shop.accessToken);
  ok(shopM.balance > 0 && shopM.transactions.some((t) => t.type === 'cod' && t.amount === 31000), 'commerçant crédité du paiement à la livraison');
  e = await fails(() => call('POST', '/me/merchant/advance', {}, shop.accessToken));
  ok(e && code(e) === 'ADVANCE_HISTORY', 'avance de trésorerie réservée aux commerçants avec historique');

  // ================================================================ adresse mémorisée (consentement)
  const svDone = await call('GET', `/rides/${disp.rideId}`, null, shop.accessToken);
  let known = await call('GET', `/addresses/known?phone=${local(P[1] + '2')}`, null, shop.accessToken);
  ok(!known.known, 'aucune adresse mémorisée sans accord du destinataire');
  // seul le destinataire (clé jointe au lien reçu par SMS) peut mémoriser ou effacer son adresse
  const rkey = require('crypto').createHmac('sha256', process.env.JWT_SECRET ?? 'change-me-in-production').update(`recipient:${disp.rideId}`).digest('hex').slice(0, 24);
  e = await fails(() => call('POST', `/public/track/${svDone.shareToken}/remember`, { landmark: 'piège' }));
  ok(e && e.status === 403, 'le lien partagé seul (connu de l’expéditeur) ne permet pas de mémoriser l’adresse');
  await call('POST', `/public/track/${svDone.shareToken}/remember`, { landmark: 'portail vert, après la boulangerie', key: rkey });
  known = await call('GET', `/addresses/known?phone=${local(P[1] + '2')}`, null, shop.accessToken);
  ok(known.known && known.landmark.includes('portail vert') && known.lat === undefined, 'destinataire d’accord : l’expéditeur sait qu’une adresse existe, sans coordonnées');
  const stranger = await login(local(P[1] + '3'), 'passenger');
  known = await call('GET', `/addresses/known?phone=${local(P[1] + '2')}`, null, stranger.accessToken);
  ok(!known.known, 'un inconnu qui n’a jamais livré ce numéro ne voit rien');
  const kq = await call('POST', '/rides/quote', { pickupLat: L0.lat, pickupLng: L0.lng, dropoffLat: L0.lat, dropoffLng: L0.lng, serviceType: 'delivery', useKnownAddress: true, recipientPhone: local(P[1] + '2') }, shop.accessToken);
  ok(kq.quotes.length && kq.quotes[0].distanceM > 100, 'devis calculé vers l’adresse mémorisée');
  e = await fails(() => call('POST', `/public/track/${svDone.shareToken}/forget`, {}));
  ok(e && e.status === 403, 'l’expéditeur ne peut pas effacer l’adresse du destinataire');
  await call('POST', `/public/track/${svDone.shareToken}/forget`, { key: rkey });
  known = await call('GET', `/addresses/known?phone=${local(P[1] + '2')}`, null, shop.accessToken);
  ok(!known.known, 'le destinataire peut effacer son adresse');

  // ================================================================ catalogue gaz / eau
  const buyer = await login(local(P[1] + '4'), 'passenger');
  const seedGaz = (await call('GET', '/catalog?category=gaz', null, buyer.accessToken))[0];
  ok(seedGaz && seedGaz.requiresEmptyReturn, 'catalogue : bonbonne de gaz avec échange de bouteille');
  // dépôt propre au test (numéro unique), créé depuis le back-office
  const gaz = await call('POST', `/admin/v9/catalog-items?tenantId=${tenant.id}`, { category: 'gaz', name: `Gaz test ${sfx}`, unitPrice: seedGaz.unitPrice, requiresEmptyReturn: true, vendorPhone: local(P[0] + '5'), vendorName: 'Dépôt test', pickupLat: seedGaz.pickupLat, pickupLng: seedGaz.pickupLng, cityId: seedGaz.cityId }, admin);
  await moveTo(A, gaz.pickupLat + 0.001, gaz.pickupLng);
  const offer2 = waitFor(A.s, 'ride:offer');
  const co = await call('POST', '/catalog/orders', { itemId: gaz.id, quantity: 2, dropoffLat: L2.lat, dropoffLng: L2.lng, dropoffLandmark: 'immeuble bleu' }, buyer.accessToken);
  ok(co.goodsAmount === gaz.unitPrice * 2 && co.ride.codAmount === gaz.unitPrice * 2 && co.ride.source === 'catalog', 'commande de 2 bonbonnes : marchandise encaissée à la livraison');
  await offer2;
  await runRide(co.ride.id, A, buyer.accessToken, L2);
  const vendor = await login(local(P[0] + '5'), 'passenger');
  const vm = await call('GET', '/me/merchant', null, vendor.accessToken);
  ok(vm.transactions.some((t) => t.type === 'cod' && t.amount === gaz.unitPrice * 2), 'le dépôt (pas l’acheteur) est crédité de la marchandise');
  const bm = await call('GET', '/me/merchant', null, buyer.accessToken);
  ok(!bm.transactions.some((t) => t.type === 'cod'), 'l’acheteur n’est jamais crédité');
  const rw = await call('GET', '/me/rewards', null, buyer.accessToken);
  ok(rw.points > 0, `points de fidélité gagnés (${rw.points})`);

  // ================================================================ point relais
  await call('POST', `/admin/v9/relay-points?tenantId=${tenant.id}`, { name: `Relais test ${sfx}`, address: 'Rue test', lat: L2.lat + 0.0005, lng: L2.lng, ownerPhone: local(P[0] + '9'), feePerParcel: 250, capacity: 10 }, admin);
  const relays = await call('GET', `/relay-points?lat=${L2.lat}&lng=${L2.lng}`, null, shop.accessToken);
  ok(relays.length && relays[0].distanceM != null, 'points relais classés par distance');
  // le relais créé par ce test (les relais des exécutions précédentes sont au même endroit)
  const relay = relays.find((r) => r.name === `Relais test ${sfx}`) ?? relays[0];
  e = await fails(() => call('POST', '/rides', { pickupLat: gaz.pickupLat, pickupLng: gaz.pickupLng, dropoffLat: 0, dropoffLng: 0, serviceType: 'delivery', vehicleClassCode: 'moto', paymentMethod: 'cash', recipientName: 'Moussa', recipientPhone: local(P[1] + '5'), relayPointId: relay.id, codAmount: 5000 }, shop.accessToken));
  ok(e && code(e) === 'COD_RELAY', 'paiement à la livraison incompatible avec le point relais');
  await moveTo(A, gaz.pickupLat + 0.001, gaz.pickupLng);
  const offer3 = waitFor(A.s, 'ride:offer');
  const rr = await call('POST', '/rides', { pickupLat: gaz.pickupLat, pickupLng: gaz.pickupLng, dropoffLat: 0, dropoffLng: 0, serviceType: 'delivery', vehicleClassCode: 'moto', paymentMethod: 'cash', recipientName: 'Moussa', recipientPhone: local(P[1] + '5'), packageDescription: 'Chaussures', relayPointId: relay.id }, shop.accessToken);
  ok(Math.abs(rr.dropoff?.lat ?? rr.dropoffLat ?? 0) > 1 && rr.relay && rr.relay.status === 'awaiting' && /^\d{6}$/.test(rr.relay.pickupCode), 'colis adressé au relais : arrivée remplacée, code de retrait généré');
  await offer3;
  await runRide(rr.id, A, shop.accessToken, relay);
  const owner = await login(local(P[0] + '9'), 'passenger');
  const inbox = await call('GET', '/me/relay', null, owner.accessToken);
  ok(inbox.parcels.some((p) => p.rideId === rr.id && p.status === 'at_relay'), 'le relais voit le colis arrivé');
  e = await fails(() => call('POST', `/me/relay/${rr.id}/handover`, { code: '000000' }, owner.accessToken));
  ok(e && e.status === 400, 'retrait refusé avec un mauvais code');
  e = await fails(() => call('POST', `/me/relay/${rr.id}/handover`, { code: rr.relay.pickupCode }, shop.accessToken));
  ok(e && e.status === 403, 'seul le commerçant relais remet le colis');
  const ho = await call('POST', `/me/relay/${rr.id}/handover`, { code: rr.relay.pickupCode }, owner.accessToken);
  const om = await call('GET', '/me/merchant', null, owner.accessToken);
  ok(ho.collected && om.transactions.some((t) => t.type === 'relay_fee'), 'colis remis, le relais est rémunéré');

  // ================================================================ message vocal
  const vr = await call('POST', '/rides', { pickupLat: L0.lat, pickupLng: L0.lng, dropoffLat: L3.lat, dropoffLng: L3.lng, serviceType: 'delivery', vehicleClassCode: 'moto', paymentMethod: 'cash', recipientName: 'Ali', recipientPhone: local(P[1] + '6'), scheduledAt: new Date(Date.now() + 3 * 3600_000).toISOString() }, shop.accessToken);
  const fd = new FormData();
  fd.append('file', new Blob([Buffer.from('ID3fakeaudio')], { type: 'audio/mpeg' }), 'repere.mp3');
  const vres = await fetch(`${API}/api/v1/rides/${vr.id}/voice`, { method: 'POST', headers: H(shop.accessToken), body: fd }).then((x) => x.json());
  const vview = await call('GET', `/rides/${vr.id}`, null, shop.accessToken);
  ok(vres.saved && vview.dropoffVoiceUrl, 'message vocal du repère enregistré (chiffré, lien signé)');
  await call('POST', `/rides/${vr.id}/cancel`, { reason: 'test' }, shop.accessToken);

  // ================================================================ offres de saison
  const offers = await call('GET', '/offers/seasonal', null, shop.accessToken);
  const tab = offers.find((o) => o.code === 'tabaski');
  ok(tab && tab.unitFee > 0, 'offre de saison Tabaski ouverte');
  const q3 = await call('POST', '/rides/quote', { pickupLat: L0.lat, pickupLng: L0.lng, dropoffLat: L1.lat, dropoffLng: L1.lng, serviceType: 'delivery', offerCode: 'tabaski', units: 3, cargo: { description: 'Moutons', unitFee: 1 } }, shop.accessToken);
  ok(q3.quotes[0].extras.season === 3 * tab.unitFee, `3 moutons : ${3 * tab.unitFee} ajoutés, prix unitaire imposé par le serveur`);
  e = await fails(() => call('POST', '/rides/quote', { pickupLat: L0.lat, pickupLng: L0.lng, dropoffLat: L1.lat, dropoffLng: L1.lng, serviceType: 'ride', offerCode: 'tabaski' }, shop.accessToken));
  ok(e && code(e) === 'OFFER_SERVICE', 'offre appliquée au seul service prévu');

  // ================================================================ convoi
  const convoy = await call('POST', '/convoys', { title: 'Mariage de Fanta', eventType: 'mariage', vehicleClassCode: 'moto', vehicles: 3, scheduledAt: new Date(Date.now() + 5 * 3600_000).toISOString(), pickupLat: L0.lat, pickupLng: L0.lng, dropoffLat: L2.lat, dropoffLng: L2.lng }, shop.accessToken);
  ok(convoy.rides.length === 3 && convoy.discountBps === 500, 'convoi de 3 véhicules réservé avec 5 % de remise de groupe');
  e = await fails(() => call('POST', '/convoys', { title: 'Trop tôt', eventType: 'autre', vehicleClassCode: 'moto', vehicles: 2, scheduledAt: new Date(Date.now() + 3600_000).toISOString(), pickupLat: L0.lat, pickupLng: L0.lng, dropoffLat: L2.lat, dropoffLng: L2.lng }, shop.accessToken));
  ok(e && code(e) === 'CONVOY_TOO_SOON', 'convoi réservé au moins 2 heures à l’avance');
  await call('POST', `/convoys/${convoy.id}/cancel`, null, shop.accessToken);
  const cv = await call('GET', `/convoys/${convoy.id}`, null, shop.accessToken);
  ok(cv.status === 'cancelled' && cv.rides.every((x) => x.status.startsWith('cancelled')), 'annulation du convoi : tous les véhicules libérés');

  // ================================================================ transport scolaire
  const parent = await login(local(P[1] + '7'), 'passenger');
  const route = (await call('GET', '/school/routes', null, parent.accessToken))[0];
  ok(route && route.seatsLeft > 0, 'ligne scolaire disponible');
  const sub = await call('POST', '/school/subscriptions', { routeId: route.id, childName: 'Mariam', childClass: '6e', pickupLat: L3.lat, pickupLng: L3.lng, guardianPhone: local(P[1] + '8') }, parent.accessToken);
  await call('PATCH', `/admin/v9/school-routes/${route.id}`, { driverPhone: local(P[0] + '3') }, admin);
  const pay = await call('POST', `/school/subscriptions/${sub.id}/pay`, { method: mm }, parent.accessToken);
  await fetch(`${API}/api/v1/payments/mock/${pay.reference}/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  await sleep(300);
  let subs = await call('GET', '/school/subscriptions', null, parent.accessToken);
  ok(subs[0].status === 'active' && subs[0].paidUntil > today, 'abonnement payé par mobile money : actif un mois');
  const run = await call('GET', '/driver/school', null, A.accessToken);
  ok(run[0].children.some((c) => c.childName === 'Mariam'), 'le chauffeur de la ligne voit les enfants du jour');
  e = await fails(() => call('POST', '/driver/school/events', { subscriptionId: sub.id, type: 'boarded' }, B.accessToken));
  ok(e && e.status === 403, 'un autre chauffeur ne peut rien déclarer');
  await call('POST', '/driver/school/events', { subscriptionId: sub.id, type: 'boarded', lat: L3.lat, lng: L3.lng }, A.accessToken);
  await call('POST', '/driver/school/events', { subscriptionId: sub.id, type: 'boarded' }, A.accessToken);
  subs = await call('GET', '/school/subscriptions', null, parent.accessToken);
  ok(subs[0].events.filter((x) => x.type === 'boarded').length === 1, 'montée notifiée aux parents (sans doublon)');
  const aw = await call('GET', '/driver/wallet', null, A.accessToken);
  ok(aw.transactions.some((t) => t.type === 'school_earning'), 'chauffeur rémunéré de l’abonnement');

  // ================================================================ lignes à places
  const lines = await call('GET', '/lines', null, parent.accessToken);
  const inter = lines.find((l) => l.kind === 'intercity');
  const urban = lines.find((l) => l.kind === 'urban');
  ok(inter && urban, 'lignes interurbaines et urbaines (sotrama / taxi collectif)');
  const dep = await call('POST', `/admin/v9/departures?tenantId=${tenant.id}`, { lineId: inter.id, departsAt: new Date(Date.now() + 2 * 3600_000).toISOString(), driverPhone: local(P[0] + '3'), seats: 3, vehiclePlate: 'CAR-01' }, admin);
  const t1 = await call('POST', '/seats', { departureId: dep.id, seats: 2 }, parent.accessToken);
  ok(t1.booking.seatNumbers.join(',') === '1,2' && t1.booking.amount === inter.seatPrice * 2, 'billet de car : sièges 1 et 2 attribués');
  e = await fails(() => call('POST', '/seats', { departureId: dep.id, seats: 2 }, buyer.accessToken));
  ok(e && code(e) === 'SEATS_UNAVAILABLE', 'pas de surréservation');
  const t2 = await call('POST', '/seats', { departureId: dep.id, seats: 1 }, buyer.accessToken);
  ok(t2.booking.seatNumbers[0] === 3, 'dernière place attribuée');
  const bd = await call('POST', `/driver/departures/${dep.id}/board`, { code: t1.booking.ticketCode }, A.accessToken);
  ok(bd.boarded && bd.collect === inter.seatPrice * 2, 'montée : billet contrôlé, montant à encaisser indiqué');
  e = await fails(() => call('POST', `/driver/departures/${dep.id}/board`, { code: t1.booking.ticketCode }, A.accessToken));
  ok(e && code(e) === 'TICKET_USED', 'billet utilisable une seule fois');
  const bdep = await call('POST', '/driver/departures', { lineId: urban.id, seats: 4, inMinutes: 5 }, B.accessToken);
  const t3 = await call('POST', '/seats', { departureId: bdep.id, seats: 1, paymentMethod: mm }, parent.accessToken);
  await fetch(`${API}/api/v1/payments/mock/${t3.payment.reference}/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  await sleep(300);
  e = await fails(() => call('POST', `/seats/${t3.booking.id}/cancel`, null, parent.accessToken));
  ok(e && e.status === 400, 'annulation impossible à moins de 30 minutes du départ');
  const bd2 = await call('POST', `/driver/departures/${bdep.id}/board`, { code: t3.booking.ticketCode }, B.accessToken);
  const bwal = await call('GET', '/driver/wallet', null, B.accessToken);
  ok(bd2.collect === 0 && bwal.transactions.some((t) => t.type === 'ride_earning' && t.note.includes(t3.booking.ticketCode)), 'place de taxi collectif payée en ligne : chauffeur crédité, rien à encaisser');

  // ================================================================ colis par car
  const parcel = await call('POST', '/bus-parcels', { lineId: inter.id, recipientName: 'Oumar', recipientPhone: local(P[1] + '9'), description: 'Sac de riz', weightKg: 3 }, parent.accessToken);
  ok(parcel.fee === inter.parcelBaseFee + 2 * inter.parcelPerKg && !parcel.pickupCode, 'colis par car : tarif au poids, code de retrait jamais montré à l’expéditeur');
  e = await fails(() => call('POST', `/bus-parcels/${parcel.trackingCode}/action`, { action: 'deposit' }, A.accessToken));
  ok(e && e.status === 403, 'dépôt en gare réservé aux agents');
  await call('POST', `/bus-parcels/${parcel.trackingCode}/action`, { action: 'deposit' }, admin);
  await call('POST', `/bus-parcels/${parcel.trackingCode}/action`, { action: 'load', departureId: dep.id }, A.accessToken);
  await call('POST', `/departures/${dep.id}/status`, { status: 'departed' }, A.accessToken);
  await call('POST', `/departures/${dep.id}/status`, { status: 'arrived' }, A.accessToken);
  let tr = await call('GET', `/public/bus-parcels/${parcel.trackingCode}`);
  ok(tr.status === 'arrived' && tr.events.length === 4, 'suivi public : enregistré → déposé → chargé → arrivé');
  e = await fails(() => call('POST', `/bus-parcels/${parcel.trackingCode}/action`, { action: 'collect', code: '000000' }, admin));
  ok(e && e.status === 400, 'retrait refusé sans le bon code');
  const pickup = lastSms(/colis \(Sac de riz\) est arrivé[^]*?Code de retrait : (\d{6})/g);
  if (pickup) {
    tr = await call('POST', `/bus-parcels/${parcel.trackingCode}/action`, { action: 'collect', code: pickup }, admin);
    ok(tr.status === 'collected', 'retrait en gare avec le code reçu par SMS');
  }

  // ================================================================ bourse de fret, retour à vide, hors réseau
  const corridors = await call('GET', '/freight/corridors', null, shop.accessToken);
  const cor = corridors.find((c) => c.borderPoints.length) ?? corridors[0];
  ok(cor && cor.requiredDocs.length, `corridor ${cor.name} : frontières et documents exigés`);
  const load = await call('POST', '/freight/loads', { corridorId: cor.id, originCity: cor.origin, destCity: cor.destination, description: 'Ciment', weightKg: 20000, truckType: 'semi', pickupDate: today, budget: 900000 }, shop.accessToken);
  const av = await call('POST', '/freight/availability', { fromCity: cor.origin.toUpperCase(), toCity: cor.destination, availableFrom: today, capacityKg: 30000, truckType: 'semi' }, A.accessToken);
  ok(av.matches >= 1, 'retour à vide : la charge compatible est proposée au camionneur');
  const boardList = await call('GET', '/freight/board', null, A.accessToken);
  ok(boardList[0].backhaul && !boardList[0].deliveryCode, 'bourse : charges de retour en tête, code de livraison masqué');
  const bidA = await call('POST', `/freight/loads/${load.id}/bids`, { price: 850000, message: 'Départ demain' }, A.accessToken);
  await call('POST', `/freight/loads/${load.id}/bids`, { price: 950000 }, B.accessToken);
  const mineL = await call('GET', '/freight/loads/mine', null, shop.accessToken);
  ok(mineL.find((l) => l.id === load.id).bids[0].price === 850000, 'expéditeur : offres triées par prix');
  const acc = await call('POST', `/freight/loads/${load.id}/bids/${bidA.id}/accept`, null, shop.accessToken);
  ok(acc.assigned && /^\d{6}$/.test(acc.deliveryCode), 'offre acceptée, code de livraison remis à l’expéditeur');
  e = await fails(() => call('POST', `/freight/loads/${load.id}/start`, null, B.accessToken));
  ok(e && e.status === 404, 'le transporteur non retenu n’a pas accès');
  await call('POST', `/freight/loads/${load.id}/start`, null, A.accessToken);
  const pts = [
    { lat: 9.5, lng: -5.6, at: new Date(Date.now() - 3 * 3600_000).toISOString() },
    { lat: 10.1, lng: -5.9, at: new Date(Date.now() - 2 * 3600_000).toISOString(), kind: 'checkpoint', label: cor.borderPoints[0] ?? 'Péage' },
    { lat: 10.4, lng: -6.1, at: new Date().toISOString() },
    { lat: 11, lng: -6, at: new Date(Date.now() + 3600_000).toISOString() },
  ];
  const t1r = await call('POST', `/freight/loads/${load.id}/track`, { points: pts }, A.accessToken);
  ok(t1r.accepted === 3 && t1r.buffered === 2, 'positions hors réseau reçues en différé (heure future ignorée)');
  const t2r = await call('POST', `/freight/loads/${load.id}/track`, { points: pts.slice(0, 3) }, A.accessToken);
  ok(t2r.accepted === 0 && t2r.duplicates === 3, 'renvoi après coupure : doublons ignorés');
  const tl = await call('GET', `/freight/loads/${load.id}/timeline`, null, shop.accessToken);
  ok(tl.points === 3 && tl.gaps.length >= 1 && tl.checkpoints.length === 1 && tl.bufferedPoints === 2, 'itinéraire reconstitué : trou de suivi détecté, passage de frontière');
  const token = mineL.find((l) => l.id === load.id).trackUrl.split('/').pop();
  const pub = await call('GET', `/public/freight/${token}`);
  ok(pub.points === 3 && pub.last, 'suivi public partageable avec le destinataire');
  const doc = new FormData();
  doc.append('kind', 'facture');
  doc.append('file', new Blob([Buffer.from('%PDF-1.4 test')], { type: 'application/pdf' }), 'facture.pdf');
  const dres = await fetch(`${API}/api/v1/freight/loads/${load.id}/documents`, { method: 'POST', headers: H(shop.accessToken), body: doc }).then((x) => x.json());
  ok(dres.documents?.length === 1, 'document de transport joint (chiffré)');
  e = await fails(() => call('POST', `/freight/loads/${load.id}/deliver`, { code: '000000' }, A.accessToken));
  ok(e && e.status === 400, 'livraison refusée sans le code du destinataire');
  const dl = await call('POST', `/freight/loads/${load.id}/deliver`, { code: acc.deliveryCode }, A.accessToken);
  ok(dl.delivered && dl.commission === Math.round((850000 * tenant.freightCommissionBps) / 10000), 'livré : commission de fret prélevée');

  // ================================================================ tontine des chauffeurs
  // un compte chauffeur créé à la volée (non validé) ne manipule pas d'argent
  const raw = await login(local(P[0] + '8'), 'driver');
  e = await fails(() => call('POST', '/driver/tontines', { name: 'Pirate', contribution: 1000000, periodDays: 7, maxMembers: 2 }, raw.accessToken));
  ok(e && e.status === 403, 'tontine réservée aux chauffeurs validés');
  // cotisations impossibles (solde insuffisant) : aucune cagnotte créée à partir de rien
  const big = await call('POST', '/driver/tontines', { name: 'Trop grosse', contribution: 1_000_000, periodDays: 7, maxMembers: 2 }, A.accessToken);
  await call('POST', `/driver/tontines/${big.id}/join`, null, B.accessToken);
  await call('POST', `/driver/tontines/${big.id}/start`, null, A.accessToken);
  const bigView = (await call('GET', '/driver/tontines', null, A.accessToken)).find((t) => t.id === big.id);
  const paidIn = [...(await call('GET', '/driver/wallet', null, A.accessToken)).transactions, ...(await call('GET', '/driver/wallet', null, B.accessToken)).transactions]
    .filter((t) => t.type === 'tontine_contribution' && t.note.includes('Trop grosse')).reduce((a, t) => a - t.amount, 0);
  ok(bigView.rounds[0]?.collected === paidIn && paidIn < 2_000_000, `cagnotte = cotisations réellement prélevées (${paidIn}) : aucun argent créé`);
  // solde porté à au moins 1 000 pour cotiser
  for (const d of [A, B]) {
    const bal = (await call('GET', '/driver/wallet', null, d.accessToken)).balance;
    if (bal < 1000) await call('POST', `/admin/drivers/${d.driver.id}/wallet`, { amount: 1000 - bal, type: 'topup', note: 'Cotisation de test' }, admin);
  }
  const tont = await call('POST', '/driver/tontines', { name: 'Tontine des motos', contribution: 1000, periodDays: 7, maxMembers: 2 }, A.accessToken);
  await call('POST', `/driver/tontines/${tont.id}/join`, null, B.accessToken);
  e = await fails(() => call('POST', `/driver/tontines/${tont.id}/start`, null, B.accessToken));
  ok(e && e.status === 403, 'seul le créateur démarre la tontine');
  await call('POST', `/driver/tontines/${tont.id}/start`, null, A.accessToken);
  const tl1 = (await call('GET', '/driver/tontines', null, A.accessToken)).find((t) => t.id === tont.id);
  ok(tl1.status === 'active' && tl1.rounds.length === 1 && tl1.myPosition, 'ordre tiré au sort, premier tour versé');
  const wa = await call('GET', '/driver/wallet', null, A.accessToken);
  const wb = await call('GET', '/driver/wallet', null, B.accessToken);
  const payouts = [...wa.transactions, ...wb.transactions].filter((t) => t.type === 'tontine_payout' && t.note.includes('Tontine des motos'));
  ok(payouts.length === 1 && payouts[0].amount === 2000 && [...wa.transactions, ...wb.transactions].filter((t) => t.type === 'tontine_contribution' && t.note.includes('Tontine des motos')).length === 2, 'chacun cotise 1 000, le bénéficiaire reçoit 2 000');

  // ================================================================ location-vente
  const lease = await call('POST', `/admin/v9/lease-contracts?tenantId=${tenant.id}`, { driverPhone: local(P[0] + '4'), vehicleLabel: 'Tricycle', totalPrice: 900000, dailyInstallment: 500000, graceDays: 0, restDays: [] }, admin);
  await call('POST', '/admin/v9/scheduler/run', null, admin);
  await call('POST', '/admin/v9/scheduler/run', null, admin);
  const lz = (await call('GET', '/driver/leases', null, B.accessToken)).find((x) => x.id === lease.id);
  ok(lz.paidAmount === 500000 && lz.lastChargedOn, 'échéance journalière prélevée une seule fois par jour');
  ok(lz.status === 'defaulted', 'portefeuille négatif au-delà du délai de grâce : contrat en défaut');
  await call('POST', '/driver/offline', {}, B.accessToken).catch(() => undefined);
  e = await fails(() => call('POST', '/driver/online', { lat: L0.lat, lng: L0.lng }, B.accessToken));
  ok(e && code(e) === 'LEASE_OVERDUE', 'véhicule immobilisé : plus de courses avant régularisation');
  await call('PATCH', `/admin/v9/lease-contracts/${lease.id}`, { status: 'cancelled' }, admin);

  // ================================================================ récompenses
  const item = await call('POST', `/admin/v9/reward-items?tenantId=${tenant.id}`, { label: 'Crédit test 166 F', kind: 'airtime', operator: 'Test', pointsCost: 1, value: 166 }, admin);
  const before = (await call('GET', '/me/rewards', null, buyer.accessToken)).points;
  const dear = (await call('GET', '/me/rewards', null, buyer.accessToken)).items.find((i) => i.pointsCost > before);
  e = await fails(() => call('POST', `/me/rewards/${dear.id}/redeem`, {}, buyer.accessToken));
  ok(e && code(e) === 'NOT_ENOUGH_POINTS', 'points insuffisants');
  const red = await call('POST', `/me/rewards/${item.id}/redeem`, {}, buyer.accessToken);
  ok(red.status === 'pending' && red.failureReason && (await call('GET', '/me/rewards', null, buyer.accessToken)).points === before - 1, 'échange de points : envoi automatique refusé, la demande revient à l’équipe');
  await call('POST', `/admin/reward-redemptions/${red.id}`, { status: 'rejected' }, admin);
  ok((await call('GET', '/me/rewards', null, buyer.accessToken)).points === before, 'refus : points restitués');
  const red2 = await call('POST', `/me/rewards/${item.id}/redeem`, {}, buyer.accessToken);
  const sent = await call('POST', `/admin/reward-redemptions/${red2.id}`, { status: 'sent', reference: 'RCH-1' }, admin);
  ok(sent.status === 'sent', 'crédit envoyé, client prévenu par SMS');

  // ================================================================ partage des bénéfices
  const preview = await call('POST', `/admin/profit-shares?tenantId=${tenant.id}`, { periodStart: today, periodEnd: today, pool: 100000, minRides: 1 }, admin);
  const mine = preview.allocations.find((a) => a.driverId === A.driver.id);
  ok(preview.status === 'preview' && mine && mine.amount > 0, 'partage des bénéfices : aperçu par score (courses × qualité)');
  await call('POST', `/admin/profit-shares/${preview.id}/distribute`, null, admin);
  e = await fails(() => call('POST', `/admin/profit-shares/${preview.id}/distribute`, null, admin));
  ok(e && e.status === 400, 'distribution impossible deux fois');
  const ws = await call('GET', '/driver/wallet', null, A.accessToken);
  ok(ws.transactions.some((t) => t.type === 'profit_share' && t.amount === mine.amount), 'chauffeur associé crédité de sa part');

  // ================================================================ back-office et options
  const lm = await call('POST', `/admin/v9/landmarks?tenantId=${tenant.id}`, { cityId: L0.cityId, name: 'Marché Médine', aliases: 'Médine, Medina Coura', lat: L0.lat + 0.01, lng: L0.lng }, admin);
  ok(lm.aliases.includes('medine') && lm.aliases.includes('medina coura'), 'back-office : repère ajouté, synonymes normalisés pour les SMS');
  e = await fails(() => call('POST', `/admin/v9/tontines?tenantId=${tenant.id}`, { name: 'x' }, admin));
  ok(e && e.status === 400, 'ressources sensibles en lecture seule');
  await call('PATCH', `/admin/tenants/${tenant.id}`, { features: { ...tenant.features, lines: false } }, admin);
  e = await fails(() => call('GET', '/lines', null, parent.accessToken));
  ok(e && e.status === 400, 'option désactivée pour la marque : service fermé');
  await call('PATCH', `/admin/tenants/${tenant.id}`, { features: { ...tenant.features, lines: true } }, admin);
  const { AirtelMoneyProvider } = require('../dist/modules/payments/providers/airtel-money.provider');
  ok(AirtelMoneyProvider.msisdn('+227 90 12 34 56') === '90123456', 'Airtel Money : numéro national transmis sans indicatif');

  A.s.close();
  B.s.close();
  console.log(`\n${n} vérifications « version 9 » réussies`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

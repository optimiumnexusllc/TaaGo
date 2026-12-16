/* Restauration et vitrine des commerces :
 * - candidature « restaurant » : emplacement obligatoire, fiche en brouillon à la validation, hors vitrine tant
 *   qu'elle n'est pas activée par l'équipe ; le commerce gère son menu (options, stock) mais pas son statut ;
 * - vitrine : commerces actifs et ouverts près du client, recherche par plat, pause et horaires respectés ;
 * - panier : prix calculés par le serveur, options obligatoires et choix uniques contrôlés, minimum de commande ;
 * - commande : le commerce est prévenu sans recevoir le numéro du client, acceptation unique sous concurrence,
 *   refus avec motif, expiration sans réponse, annulation par le client avant acceptation, stock rendu ;
 * - livraison : « C'est prêt » lance une course payée par le client, marchandise encaissée par le livreur et
 *   créditée au commerce (frais déduits) ; course annulée = commande annulée pour le client ;
 * - cloisonnement : admin d'une autre marque et support refusés ; ville d'une autre marque refusée ;
 * - stock disputé par 5 clients à la fois : jamais négatif ; drapeau de la marque coupé : service fermé.
 */
const fs = require('fs');
const { io } = require('socket.io-client');
const { Client } = require('pg');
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
  try { return JSON.parse(t); } catch { return t; }
}
const fails = async (f) => { try { await f(); return null; } catch (e) { return e; } };
const code = (e) => { try { return JSON.parse(e.body).code; } catch { return undefined; } };
const login = async (phone, app) => { await call('POST', '/auth/otp/request', { phone, app }); return call('POST', '/auth/otp/verify', { phone, code: '123456', app }); };
const sms = (re) => { const all = [...fs.readFileSync(process.env.API_LOG || '/tmp/api.log', 'utf8').matchAll(re)]; return all.length ? all[all.length - 1] : null; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sock = (token) => new Promise((r) => { const s = io(`${API}/rt`, { auth: { token }, transports: ['websocket'] }); s.on('connect', () => r(s)); });
const waitFor = (s, ev, pred = () => true, ms = 30000) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('timeout ' + ev)), ms);
  const h = (d) => { if (pred(d)) { clearTimeout(t); s.off(ev, h); res(d); } };
  s.on(ev, h);
});
const until = async (f, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await f(); if (v) return v; await sleep(500); } return null; };

(async () => {
  const sfx = String(Date.now()).slice(-5);
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const cfg = await call('GET', `/public/tenants/${TENANT}/config`);
  const P = cfg.phonePrefix === '+227' ? '9' : '7';
  const local = (h) => `${P}${h}${sfx}`;
  const sa = (await call('POST', '/auth/admin/login', { email: ADMIN_EMAIL, password: 'ChangezMoi2026!' })).accessToken;
  const tenants = await call('GET', '/admin/tenants', null, sa);
  const t = tenants.find((x) => x.slug === TENANT);
  const other = tenants.find((x) => x.slug !== TENANT);
  const otherCity = (await db.query('select id from cities where "tenantId" = $1 limit 1', [other.id])).rows[0];
  const center = cfg.cities[0].center;
  const spot = { lat: center.lat + 0.004, lng: center.lng - 0.006 };
  const home = { dropoffLat: center.lat - 0.02, dropoffLng: center.lng + 0.015 };
  const pw = 'Vitrine2026!';
  await call('POST', '/admin/staff', { email: `admin.${sfx}@vitrine.test`, password: pw, role: 'admin', tenantId: t.id }, sa);
  await call('POST', '/admin/staff', { email: `support.${sfx}@vitrine.test`, password: pw, role: 'support', tenantId: t.id }, sa);
  await call('POST', '/admin/staff', { email: `autre.${sfx}@vitrine.test`, password: pw, role: 'admin', tenantId: other.id }, sa);
  const admin = (await call('POST', '/auth/admin/login', { email: `admin.${sfx}@vitrine.test`, password: pw })).accessToken;
  const support = (await call('POST', '/auth/admin/login', { email: `support.${sfx}@vitrine.test`, password: pw })).accessToken;
  const otherAdmin = (await call('POST', '/auth/admin/login', { email: `autre.${sfx}@vitrine.test`, password: pw })).accessToken;
  let e;

  // ================================================================ candidature et brouillon
  const owner = await login(local('20'), 'passenger');
  const O = owner.accessToken;
  e = await fails(() => call('POST', '/me/partner-applications', { kind: 'restaurant', businessName: `Maquis Badala ${sfx}` }, O));
  ok(e && e.status === 400 && code(e) === 'LOCATION_REQUIRED', 'candidature de restaurant sans emplacement refusée');
  const kinds = await call('GET', '/me/partner-kinds', null, O);
  ok(kinds.some((k) => k.kind === 'restaurant') && kinds.some((k) => k.kind === 'boutique'), 'restaurant et boutique proposés dans « Devenir partenaire »');
  const app = await call('POST', '/me/partner-applications', { kind: 'restaurant', businessName: `Maquis Badala ${sfx}`, address: 'Badalabougou', lat: spot.lat, lng: spot.lng, details: { category: 'grillades' } }, O);
  const decided = await call('POST', `/admin/partner-applications/${app.id}/decision`, { decision: 'approved' }, admin);
  ok(decided.resourceType === 'shop' && decided.resourceId, 'validation : fiche de restaurant créée');
  await sleep(200);
  ok(sms(/Mon compte > Mon commerce/g), 'SMS d’acceptation : le restaurant sait où ajouter son menu');
  let mine = await call('GET', '/me/shops', null, O);
  const shopId = decided.resourceId;
  ok(mine.length === 1 && mine[0].id === shopId && mine[0].status === 'draft' && mine[0].category === 'grillades' && mine[0].prepMinutes === 20, 'le restaurant voit sa fiche en brouillon (spécialité reprise, 20 min de préparation)');

  // ================================================================ menu géré par le commerce
  e = await fails(() => call('POST', `/me/shops/${shopId}/products`, { name: 'Brochettes', price: 1000, imageUrl: 'http://x.test/a.jpg' }, O));
  ok(e && e.status === 400, 'image en http refusée (https seulement)');
  e = await fails(() => call('POST', `/me/shops/${shopId}/products`, { name: 'Brochettes', price: 1000, options: [{ name: 'Sauce', choices: [] }] }, O));
  ok(e && code(e) === 'OPTIONS_INVALID', 'option sans aucun choix refusée');
  e = await fails(() => call('POST', `/me/shops/${shopId}/products`, { name: 'Brochettes', price: 50 }, O));
  ok(e && e.status === 400, 'prix sous le minimum refusé');
  const riz = await call('POST', `/me/shops/${shopId}/products`, {
    section: 'Plats', name: 'Riz sauce arachide', price: 1500,
    options: [
      { name: 'Taille', required: true, choices: [{ name: 'Petit', price: 0 }, { name: 'Grand', price: 500 }] },
      { name: 'Suppléments', multiple: true, choices: [{ name: 'Viande', price: 500 }, { name: 'Œuf', price: 200 }] },
    ],
  }, O);
  ok(riz.options.length === 2 && riz.options.every((g) => g.id && g.choices.every((c) => c.id)), 'plat avec options : identifiants attribués par le serveur');
  const bissap = await call('POST', `/me/shops/${shopId}/products`, { section: 'Boissons', name: 'Jus de bissap', price: 500, stock: 3 }, O);
  const taille = riz.options[0];
  const supp = riz.options[1];
  const grand = taille.choices.find((c) => c.name === 'Grand');
  await call('PATCH', `/me/shops/${shopId}`, { status: 'active', name: 'Autre nom', description: 'Grillades et plats du jour' }, O);
  mine = await call('GET', '/me/shops', null, O);
  ok(mine[0].status === 'draft' && mine[0].name.startsWith('Maquis') && mine[0].description === 'Grillades et plats du jour', 'le commerce modifie sa description mais ni son statut ni son nom');
  e = await fails(() => call('PATCH', `/me/shops/${shopId}`, { openingHours: { 1: [['25:00', '14:00']] } }, O));
  ok(e && code(e) === 'HOURS_INVALID', 'horaires invalides refusés avec un message lisible');

  // ================================================================ activation par l'équipe
  const cust = await login(local('21'), 'passenger');
  const C = cust.accessToken;
  let list = await call('GET', `/shops?kind=restaurant&lat=${home.dropoffLat}&lng=${home.dropoffLng}`, null, C);
  ok(!list.some((s) => s.id === shopId), 'fiche en brouillon absente de la vitrine');
  e = await fails(() => call('PATCH', `/admin/shops/${shopId}`, { status: 'active' }, otherAdmin));
  ok(e && e.status === 403, 'admin d’une autre marque : activation refusée');
  e = await fails(() => call('PATCH', `/admin/shops/${shopId}`, { status: 'active' }, support));
  ok(e && e.status === 403, 'support : lecture seule');
  ok((await call('GET', '/admin/shops', null, support)).some((s) => s.id === shopId), 'support : liste des commerces lisible');
  ok(!(await call('GET', '/admin/shops', null, otherAdmin)).some((s) => s.id === shopId), 'admin d’une autre marque : ne voit pas le restaurant');
  await call('PATCH', `/admin/shops/${shopId}`, { status: 'active' }, admin);

  // ================================================================ vitrine
  list = await call('GET', `/shops?kind=restaurant&lat=${home.dropoffLat}&lng=${home.dropoffLng}`, null, C);
  const inList = list.find((s) => s.id === shopId);
  ok(inList && inList.openNow === true && inList.distanceKm > 0, `restaurant actif dans la vitrine, ouvert, à ${inList && inList.distanceKm} km`);
  ok((await call('GET', `/shops?q=bissap`, null, C)).some((s) => s.id === shopId), 'recherche par plat (« bissap ») : le restaurant est trouvé');
  ok(!(await call('GET', `/shops?kind=boutique`, null, C)).some((s) => s.id === shopId), 'filtre « boutiques » : le restaurant n’y est pas');
  const detail = await call('GET', `/shops/${shopId}`, null, C);
  ok(detail.sections.map((s) => s.name).join(',') === 'Plats,Boissons' && detail.currency === 'XOF', 'menu présenté par rubriques');

  // ================================================================ panier
  const line = (opts) => ({ productId: riz.id, quantity: 2, options: opts });
  e = await fails(() => call('POST', '/shop-orders/quote', { shopId, items: [line([])], ...home }, C));
  ok(e && code(e) === 'OPTION_REQUIRED', 'taille non choisie : option obligatoire signalée');
  e = await fails(() => call('POST', '/shop-orders/quote', { shopId, items: [line([{ groupId: taille.id, choiceIds: taille.choices.map((c) => c.id) }])], ...home }, C));
  ok(e && code(e) === 'OPTIONS_INVALID', 'deux tailles à la fois refusées');
  const cart = [line([{ groupId: taille.id, choiceIds: [grand.id] }, { groupId: supp.id, choiceIds: supp.choices.map((c) => c.id) }]), { productId: bissap.id, quantity: 1 }];
  const q = await call('POST', '/shop-orders/quote', { shopId, items: cart, ...home }, C);
  ok(q.goodsAmount === 5900, `prix calculés par le serveur : 2 × (1 500 + 500 + 500 + 200) + 500 = ${q.goodsAmount}`);
  ok(q.deliveryEstimate > 0 && q.total === q.goodsAmount + q.deliveryEstimate, `course estimée à ${q.deliveryEstimate}, total ${q.total}`);
  const foreign = await db.query('select id from catalog_items limit 1');
  e = await fails(() => call('POST', '/shop-orders/quote', { shopId, items: [{ productId: foreign.rows[0]?.id ?? riz.shopId, quantity: 1 }], ...home }, C));
  ok(e && code(e) === 'MENU_CHANGED', 'article d’un autre commerce refusé');
  e = await fails(() => call('POST', '/shop-orders/quote', { shopId, items: [line([{ groupId: taille.id, choiceIds: [grand.id] }, { groupId: taille.id, choiceIds: [taille.choices[0].id] }])], ...home }, C));
  ok(e && code(e) === 'OPTIONS_INVALID', 'même groupe d’options envoyé deux fois : refusé');
  e = await fails(() => call('POST', '/shop-orders', { shopId, items: [0, 1].map(() => ({ productId: bissap.id, quantity: 15 })), ...home }, C));
  ok(e && code(e) === 'QUANTITY_MAX', '20 exemplaires au plus d’un même article, lignes cumulées');
  e = await fails(() => call('POST', '/shop-orders', { shopId, items: cart, ...home }, O));
  ok(e && code(e) === 'OWN_SHOP', 'le restaurant ne peut pas commander chez lui-même (classement, avance de trésorerie)');

  // ================================================================ fermetures
  await call('POST', `/me/shops/${shopId}/pause`, { minutes: 30 }, O);
  e = await fails(() => call('POST', '/shop-orders', { shopId, items: cart, ...home }, C));
  ok(e && e.status === 409 && code(e) === 'SHOP_CLOSED', '« Fermé maintenant » : commande refusée');
  ok((await call('GET', `/shops?kind=restaurant`, null, C)).find((s) => s.id === shopId)?.opensAt, 'vitrine : l’heure de réouverture est affichée');
  await call('POST', `/me/shops/${shopId}/pause`, { minutes: 0 }, O);
  const nowMin = new Date().getUTCHours() * 60 + new Date().getUTCMinutes();
  const slot = (nowMin + 180) % 1440;
  const hh = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const closedAll = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), [[hh(slot), hh((slot + 1) % 1440)]]]));
  await call('PATCH', `/me/shops/${shopId}`, { openingHours: closedAll }, O);
  e = await fails(() => call('POST', '/shop-orders', { shopId, items: cart, ...home }, C));
  ok(e && code(e) === 'SHOP_CLOSED', 'hors des horaires : commande refusée');
  await call('PATCH', `/me/shops/${shopId}`, { openingHours: {}, minOrder: 100000 }, O);
  e = await fails(() => call('POST', '/shop-orders', { shopId, items: cart, ...home }, C));
  ok(e && code(e) === 'MIN_ORDER', 'montant minimum de commande appliqué');
  await call('PATCH', `/me/shops/${shopId}`, { minOrder: 0 }, O);

  // ================================================================ commande, avis au commerce, annulation
  const o1 = await call('POST', '/shop-orders', { shopId, items: cart, ...home, dropoffAddress: 'Hamdallaye', dropoffLandmark: 'portail vert', note: 'Sans piment' }, C);
  ok(o1.status === 'placed' && o1.stage === 'waiting' && o1.goodsAmount === 5900, 'commande passée : en attente du restaurant');
  ok((await db.query('select stock from shop_products where id = $1', [bissap.id])).rows[0].stock === 2, 'stock du bissap décompté (3 → 2)');
  await sleep(200);
  ok(sms(new RegExp(`nouvelle commande #${o1.number} \\(5900`, 'g')), 'SMS au restaurant : numéro de commande et montant');
  const seen = await call('GET', `/me/shops/${shopId}/orders`, null, O);
  const s1 = seen.find((x) => x.id === o1.id);
  ok(s1 && s1.note === 'Sans piment' && s1.dropoffArea === 'Hamdallaye' && s1.expiresAt, 'le restaurant voit la commande, la consigne et le quartier');
  ok(!JSON.stringify(seen).includes(cust.user.phone.slice(-8)), 'le numéro du client n’est jamais montré au restaurant');
  const intruder = await login(local('22'), 'passenger');
  ok((await fails(() => call('POST', `/me/shop-orders/${o1.id}/cancel`, null, intruder.accessToken)))?.status === 404, 'un autre client ne peut pas annuler la commande');
  ok((await fails(() => call('POST', `/me/shops/orders/${o1.id}/accept`, {}, intruder.accessToken)))?.status === 404, 'un autre compte ne peut pas l’accepter');
  await call('POST', `/me/shop-orders/${o1.id}/cancel`, null, C);
  ok((await db.query('select stock from shop_products where id = $1', [bissap.id])).rows[0].stock === 3, 'annulation avant acceptation : stock rendu (2 → 3)');

  // ================================================================ acceptation unique, puis livraison
  const d = await login(local('23'), 'driver');
  await call('PATCH', '/driver/me', { firstName: 'Ali', vehicleClassCodes: ['moto'], vehicleMake: 'Haojue', vehicleModel: 'HJ125', vehiclePlate: `V-${sfx}`, licenseNumber: `LV-${sfx}`, licenseCategory: 'A' }, d.accessToken);
  await call('POST', `/admin/drivers/${d.driver.id}/status`, { status: 'approved' }, sa);
  const ds = await sock(d.accessToken);
  await call('POST', '/driver/online', { lat: spot.lat + 0.001, lng: spot.lng }, d.accessToken);

  const o2 = await call('POST', '/shop-orders', { shopId, items: cart, ...home, paymentMethod: 'cash' }, C);
  const races = await Promise.all([0, 1, 2, 3, 4].map(() => fails(() => call('POST', `/me/shops/orders/${o2.id}/accept`, { prepMinutes: 30 }, O))));
  ok(races.filter((x) => x === null).length === 1 && races.filter((x) => x && x.status === 409).length === 4, '5 acceptations simultanées : une seule passe');
  const acc = (await db.query('select status, "prepMinutes", "dispatchAt", "acceptedAt" from shop_orders where id = $1', [o2.id])).rows[0];
  const lead = Math.round((new Date(acc.dispatchAt) - new Date(acc.acceptedAt)) / 60000);
  ok(acc.status === 'accepted' && acc.prepMinutes === 30 && lead === 22, `préparation 30 min : la course partira ${lead} min après l’acceptation`);
  e = await fails(() => call('POST', `/me/shop-orders/${o2.id}/cancel`, null, C));
  ok(e && code(e) === 'ORDER_ACCEPTED', 'commande en préparation : le client ne peut plus l’annuler seul');
  const offerP = waitFor(ds, 'ride:offer');
  const ready = await call('POST', `/me/shops/orders/${o2.id}/ready`, null, O);
  ok(ready.outcome === 'dispatched' && ready.rideId, '« C’est prêt » : la course de livraison part');
  const offer = await offerP;
  ok(offer.codAmount === 5900, 'le livreur sait qu’il encaisse 5 900 pour le restaurant');
  const ride = (await db.query('select * from rides where id = $1', [ready.rideId])).rows[0];
  ok(ride.passengerId === cust.user.id && ride.merchantId === owner.user.id && ride.source === 'shop' && ride.serviceType === 'delivery', 'course au nom du client, marchandise pour le restaurant');
  ok(ride.packageDescription.includes(`#${o2.number}`), 'le livreur a le numéro de commande à donner au comptoir');
  await call('POST', `/rides/${ride.id}/accept`, null, d.accessToken);
  await call('POST', `/rides/${ride.id}/arrived`, null, d.accessToken);
  await call('POST', `/rides/${ride.id}/start`, { pin: ride.startPin }, d.accessToken);
  ds.emit('driver:location', { lat: home.dropoffLat, lng: home.dropoffLng });
  await sleep(300);
  await call('POST', `/rides/${ride.id}/complete`, { deliveryCode: ride.deliveryCode }, d.accessToken);
  const fee = Math.min(5900, Math.max(t.codFeeMin ?? 100, Math.round((5900 * (t.codFeeBps ?? 100)) / 10000)));
  const merchant = await call('GET', '/me/merchant', null, O);
  ok(merchant.balance === 5900 - fee, `restaurant crédité de ${5900 - fee} (5 900 moins ${fee} de frais)`);
  const done = (await call('GET', '/me/shop-orders', null, C)).find((x) => x.id === o2.id);
  ok(done.stage === 'delivered' && done.rideStatus === 'completed', 'le client voit sa commande livrée');
  await call('POST', '/driver/offline', null, d.accessToken);

  // ================================================================ refus, expiration, course annulée
  const o3 = await call('POST', '/shop-orders', { shopId, items: [{ productId: bissap.id, quantity: 2 }], ...home }, C);
  e = await fails(() => call('POST', `/me/shops/orders/${o3.id}/reject`, {}, O));
  ok(e && e.status === 400, 'refus sans motif impossible');
  await call('POST', `/me/shops/orders/${o3.id}/reject`, { reason: 'Plus de bissap ce soir' }, O);
  const r3 = (await call('GET', '/me/shop-orders', null, C)).find((x) => x.id === o3.id);
  ok(r3.status === 'rejected' && r3.stage === 'cancelled' && r3.reason === 'Plus de bissap ce soir', 'refus : le client voit le motif');
  ok((await db.query('select stock from shop_products where id = $1', [bissap.id])).rows[0].stock === 2, 'refus : stock rendu (le bissap livré reste décompté : 2)');

  const o4 = await call('POST', '/shop-orders', { shopId, items: [{ productId: bissap.id, quantity: 1 }], ...home }, C);
  await db.query(`update shop_orders set "createdAt" = now() - interval '10 minutes' where id = $1`, [o4.id]);
  const expired = await until(async () => (await db.query('select status from shop_orders where id = $1', [o4.id])).rows[0].status === 'expired');
  ok(expired, 'sans réponse du restaurant en 8 minutes : commande expirée automatiquement');
  ok((await db.query('select stock from shop_products where id = $1', [bissap.id])).rows[0].stock === 2, 'expiration : stock rendu');

  // second livreur : le premier porte l'argent encaissé (solde à reverser) et ne prend plus de course
  const d2 = await login(local('32'), 'driver');
  await call('PATCH', '/driver/me', { firstName: 'Issa', vehicleClassCodes: ['moto'], vehicleMake: 'Haojue', vehicleModel: 'HJ125', vehiclePlate: `W-${sfx}`, licenseNumber: `LW-${sfx}`, licenseCategory: 'A' }, d2.accessToken);
  await call('POST', `/admin/drivers/${d2.driver.id}/status`, { status: 'approved' }, sa);
  const ds2 = await sock(d2.accessToken);
  await call('POST', '/driver/online', { lat: spot.lat + 0.001, lng: spot.lng }, d2.accessToken);
  const o5 = await call('POST', '/shop-orders', { shopId, items: [{ productId: bissap.id, quantity: 1 }], ...home, paymentMethod: 'cash' }, C);
  const offer5 = waitFor(ds2, 'ride:offer');
  const a5 = await call('POST', `/me/shops/orders/${o5.id}/accept`, { prepMinutes: 0 }, O);
  ok(a5.status === 'dispatched' && a5.rideId, 'préparation immédiate : la course part dès l’acceptation');
  await offer5;
  await call('POST', `/rides/${a5.rideId}/accept`, null, d2.accessToken);
  const r5 = (await db.query('select "startPin" from rides where id = $1', [a5.rideId])).rows[0];
  const seen5 = (await call('GET', `/me/shops/${shopId}/orders`, null, O)).find((x) => x.id === o5.id);
  ok(seen5.pickupCode && seen5.pickupCode === r5.startPin, `le restaurant voit le code de retrait à donner au livreur (${seen5.pickupCode})`);
  ok(!JSON.stringify((await call('GET', '/me/shop-orders', null, C)).find((x) => x.id === o5.id)).includes('pickupCode'), 'le code de retrait n’est pas dans la vue du client');
  await call('POST', `/rides/${a5.rideId}/arrived`, null, d2.accessToken);
  e = await fails(() => call('POST', `/rides/${a5.rideId}/no-show`, null, d2.accessToken));
  ok(e && code(e) === 'NO_SHOW_COMMERCE', 'course de commerce : pas de « passager absent » (le client n’est pas au comptoir)');
  ok((await db.query('select count(*)::int n from wallet_transactions where "rideId" = $1', [a5.rideId])).rows[0].n === 0, 'aucun dédommagement versé sur cette course');
  const re = await call('POST', `/rides/${a5.rideId}/cancel`, { reason: 'Panne de moto' }, d2.accessToken);
  ok(re.status === 'searching', 'livreur qui se désiste : la course cherche un autre livreur (la commande reste en livraison)');
  // personne ne la reprend : la course finit sans livreur
  await db.query(`update rides set status = 'no_driver' where id = $1`, [a5.rideId]);
  const back = await until(async () => (await db.query('select status, "rideId" from shop_orders where id = $1', [o5.id])).rows[0].status === 'dispatch_failed');
  const o5row = (await db.query('select status, "rideId" from shop_orders where id = $1', [o5.id])).rows[0];
  ok(back && o5row.rideId === null, 'course finie sans livreur : la commande, prête au comptoir, revient au restaurant « à relancer »');
  ok((await call('GET', '/me/shop-orders', null, C)).find((x) => x.id === o5.id).stage === 'delayed', 'le client voit « livraison retardée »');
  const again = await call('POST', `/me/shops/orders/${o5.id}/ready`, null, O);
  ok(again.outcome === 'dispatched' && again.rideId && again.rideId !== a5.rideId, 'le restaurant relance : nouvelle course');
  await call('POST', `/rides/${again.rideId}/cancel`, { reason: 'Je ne suis plus là' }, C);
  ok((await call('GET', '/me/shop-orders', null, C)).find((x) => x.id === o5.id).stage === 'cancelled', 'course annulée par le client : la commande apparaît annulée');
  await call('POST', '/driver/offline', null, d2.accessToken);

  // une seule course par commande, même avec 5 « C'est prêt » simultanés
  const o6 = await call('POST', '/shop-orders', { shopId, items: [{ productId: bissap.id, quantity: 1 }], ...home }, C);
  await call('POST', `/me/shops/orders/${o6.id}/accept`, { prepMinutes: 45 }, O);
  await Promise.all([0, 1, 2, 3, 4].map(() => fails(() => call('POST', `/me/shops/orders/${o6.id}/ready`, null, O))));
  const rides6 = (await db.query(`select count(*)::int n from rides where source = 'shop' and "packageDescription" like $1 and "passengerId" = $2`, [`Commande #${o6.number} —%`, cust.user.id])).rows[0].n;
  ok(rides6 === 1, '5 « C’est prêt » simultanés : une seule course créée');
  const r6 = (await db.query('select "rideId" from shop_orders where id = $1', [o6.id])).rows[0].rideId;
  await call('POST', `/rides/${r6}/cancel`, { reason: 'Test' }, C);

  // ================================================================ limites
  const busy = await login(local('24'), 'passenger');
  await Promise.all([0, 1, 2].map(() => call('POST', '/shop-orders', { shopId, items: [{ productId: riz.id, quantity: 1, options: [{ groupId: taille.id, choiceIds: [grand.id] }] }], ...home }, busy.accessToken)));
  e = await fails(() => call('POST', '/shop-orders', { shopId, items: [{ productId: riz.id, quantity: 1, options: [{ groupId: taille.id, choiceIds: [grand.id] }] }], ...home }, busy.accessToken));
  ok(e && code(e) === 'TOO_MANY_ORDERS', '3 commandes en attente au plus par client');
  const stuck = (await call('GET', '/me/shop-orders', null, busy.accessToken))[0];
  ok((await fails(() => call('POST', `/admin/shop-orders/${stuck.id}/cancel`, { reason: 'Test' }, support)))?.status === 403, 'support : ne peut pas clore une commande');
  ok((await fails(() => call('POST', `/admin/shop-orders/${stuck.id}/cancel`, { reason: 'Test' }, otherAdmin)))?.status === 403, 'admin d’une autre marque : ne peut pas clore une commande');
  await call('POST', `/admin/shop-orders/${stuck.id}/cancel`, { reason: 'Client injoignable' }, admin);
  ok((await call('GET', '/me/shop-orders', null, busy.accessToken)).find((x) => x.id === stuck.id).status === 'cancelled', 'l’équipe clôt une commande bloquée (stock rendu, client prévenu)');

  const flood = await login(local('31'), 'passenger');
  const burst = await Promise.all(Array.from({ length: 8 }, () => fails(() => call('POST', '/shop-orders', { shopId, items: [{ productId: riz.id, quantity: 1, options: [{ groupId: taille.id, choiceIds: [grand.id] }] }], ...home }, flood.accessToken))));
  ok(burst.filter((x) => x === null).length === 3, `8 commandes simultanées d’un même client : 3 acceptées, ${burst.filter((x) => x !== null).length} refusées`);

  await call('PATCH', `/me/shops/products/${bissap.id}`, { stock: 2 }, O);
  const buyers = await Promise.all([25, 26, 27, 28, 29].map((h) => login(local(String(h)), 'passenger')));
  const rush = await Promise.all(buyers.map((b) => fails(() => call('POST', '/shop-orders', { shopId, items: [{ productId: bissap.id, quantity: 1 }], ...home }, b.accessToken))));
  const stockLeft = (await db.query('select stock from shop_products where id = $1', [bissap.id])).rows[0].stock;
  ok(rush.filter((x) => x === null).length === 2 && rush.filter((x) => x && code(x) === 'OUT_OF_STOCK').length === 3 && stockLeft === 0, '5 clients pour 2 bissaps : 2 commandes, 3 refus, stock à 0 (jamais négatif)');
  ok(!(await call('GET', `/shops/${shopId}`, null, C)).sections.flatMap((s) => s.products).some((p) => p.id === bissap.id), 'article épuisé masqué du menu');

  // ================================================================ console : création par l'équipe
  e = await fails(() => call('POST', '/admin/shops', { ownerPhone: local('30'), kind: 'boutique', name: 'Épicerie', lat: spot.lat, lng: spot.lng, cityId: otherCity.id }, admin));
  ok(e && code(e) === 'FOREIGN_REF', 'ville d’une autre marque refusée');
  const bq = await call('POST', '/admin/shops', { ownerPhone: local('30'), kind: 'boutique', name: `Alimentation Hippodrome ${sfx}`, category: 'épicerie', lat: spot.lat, lng: spot.lng, status: 'active', tenantId: other.id }, admin);
  ok(bq.tenantId === t.id && bq.prepMinutes === 5, 'boutique créée dans la console : dans la marque de l’admin (marque du corps ignorée), 5 min de préparation');
  const bqOwner = (await db.query('select role, phone from users where id = $1', [bq.ownerUserId])).rows[0];
  ok(bqOwner && bqOwner.role === 'passenger' && bqOwner.phone.endsWith(local('30')), 'compte du propriétaire créé avec son numéro (il se connecte ensuite)');
  const pr = await call('POST', `/admin/shops/${bq.id}/products`, { name: 'Sac de riz 5 kg', price: 4500, section: 'Épicerie' }, admin);
  e = await fails(() => call('PATCH', `/admin/shop-products/${pr.id}`, { price: 200 }, otherAdmin));
  ok(e && e.status === 403, 'admin d’une autre marque : menu intouchable');
  await call('PATCH', `/admin/shop-products/${pr.id}`, { price: 4800 }, admin);
  ok((await call('GET', `/shops?kind=boutique&q=riz`, null, C)).some((s) => s.id === bq.id), 'boutique visible dans la vitrine « Boutiques »');
  const orders = await call('GET', `/admin/shop-orders?shopId=${shopId}`, null, support);
  ok(orders.length >= 5 && orders.some((o) => o.status === 'expired') && orders.some((o) => o.stage === 'delivered'), 'console : historique des commandes lisible par le support');

  // ================================================================ drapeau de la marque
  const feats = (await call('GET', '/admin/tenants', null, sa)).find((x) => x.id === t.id).features;
  await call('PATCH', `/admin/tenants/${t.id}`, { features: { ...feats, restaurants: false } }, sa);
  const off = await fails(() => call('POST', '/shop-orders', { shopId, items: [{ productId: riz.id, quantity: 1, options: [{ groupId: taille.id, choiceIds: [grand.id] }] }], ...home }, buyers[4].accessToken));
  const offList = await call('GET', '/shops?kind=restaurant', null, C);
  const bqStill = (await call('GET', '/shops', null, C)).some((s) => s.id === bq.id);
  await call('PATCH', `/admin/tenants/${t.id}`, { features: { ...feats, restaurants: true } }, sa);
  ok(off && code(off) === 'SHOPS_DISABLED' && offList.length === 0, 'restauration coupée pour la marque : vitrine des restaurants vide, commande refusée');
  ok(bqStill, 'les boutiques restent ouvertes (drapeaux séparés)');

  ds.close();
  ds2.close();
  await db.end();
  console.log(`\n${n} vérifications réussies (restauration et vitrine)`);
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });

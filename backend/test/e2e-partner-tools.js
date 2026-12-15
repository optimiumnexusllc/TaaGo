/* Outils d'intégration des partenaires :
 * - code d'invitation des parcs : envoyé par SMS à la validation, saisi par le chauffeur, essais limités,
 *   un seul parc à la fois, code renouvelable, chauffeur retiré par le gérant ;
 * - prospects : import d'une liste (lignes refusées expliquées, doublons ignorés), invitation par SMS
 *   (une par jour), rattachement à la candidature puis « actif », STOP par SMS, support en lecture seule ;
 * - créations à la validation : ligne de car et produit du catalogue en brouillon inactif, société de transport = parc ;
 * - vendeur de véhicules : offres réservées aux vendeurs acceptés, demande du chauffeur, contrat de
 *   location-vente aux montants de l'offre, stock décompté, demande traitée une seule fois ;
 * - cloisonnement : un admin d'une autre marque ne touche ni aux prospects, ni aux parcs, ni aux demandes.
 */
const fs = require('fs');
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

(async () => {
  const sfx = String(Date.now()).slice(-5);
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const cfg = await call('GET', `/public/tenants/${TENANT}/config`);
  const P = cfg.phonePrefix === '+227' ? '9' : '7';
  const local = (h) => `${P}${h}${sfx}`;
  const intl = (h) => `${cfg.phonePrefix}${local(h)}`;
  const sa = (await call('POST', '/auth/admin/login', { email: ADMIN_EMAIL, password: 'ChangezMoi2026!' })).accessToken;
  const tenants = await call('GET', '/admin/tenants', null, sa);
  const t = tenants.find((x) => x.slug === TENANT);
  const other = tenants.find((x) => x.slug !== TENANT);
  const city = cfg.cities[0];
  const pw = 'OutilsPartenaires2026!';
  await call('POST', '/admin/staff', { email: `admin.${sfx}@outils.test`, password: pw, role: 'admin', tenantId: t.id }, sa);
  await call('POST', '/admin/staff', { email: `support.${sfx}@outils.test`, password: pw, role: 'support', tenantId: t.id }, sa);
  await call('POST', '/admin/staff', { email: `autre.${sfx}@outils.test`, password: pw, role: 'admin', tenantId: other.id }, sa);
  const admin = (await call('POST', '/auth/admin/login', { email: `admin.${sfx}@outils.test`, password: pw })).accessToken;
  const support = (await call('POST', '/auth/admin/login', { email: `support.${sfx}@outils.test`, password: pw })).accessToken;
  const otherAdmin = (await call('POST', '/auth/admin/login', { email: `autre.${sfx}@outils.test`, password: pw })).accessToken;
  let e;
  let r;

  // ================================================================ code d'invitation des parcs
  const owner = await login(local('10'), 'passenger');
  const fApp = await call('POST', '/me/partner-applications', { kind: 'fleet', businessName: `Parc Kalaban ${sfx}` }, owner.accessToken);
  const fDone = await call('POST', `/admin/partner-applications/${fApp.id}/decision`, { decision: 'approved', shareBps: 500 }, admin);
  await sleep(200);
  const m = sms(/Code de votre parc à donner à vos chauffeurs : ([A-Z0-9]{6})/g);
  const fleet = (await call('GET', '/admin/fleets', null, admin)).find((f) => f.id === fDone.resourceId);
  ok(m && fleet.inviteCode === m[1], `validation d’un parc : code d’invitation créé et envoyé par SMS au gérant (${m && m[1]})`);
  ok(/^[A-HJ-NP-Z2-9]{6}$/.test(fleet.inviteCode), 'code lisible : 6 caractères, sans 0/O ni 1/I');

  const d1 = await login(local('11'), 'driver');
  e = await fails(() => call('POST', '/driver/me/fleet', { code: 'ZZZZZZ' }, d1.accessToken));
  ok(e && e.status === 404 && code(e) === 'FLEET_CODE', 'code inconnu : refus clair');
  const dictated = `${fleet.inviteCode.slice(0, 3).toLowerCase()} ${fleet.inviteCode.slice(3)}`;
  const joined = await call('POST', '/driver/me/fleet', { code: dictated }, d1.accessToken);
  ok(joined.id === fleet.id, 'le chauffeur rejoint le parc avec le code dicté (minuscules, espace)');
  ok((await call('GET', '/driver/me/fleet', null, d1.accessToken))?.name === fleet.name, 'le chauffeur voit son parc');
  const audit = (await db.query(`select count(*)::int n from audit_logs where action = 'fleet.join' and "entityId" = $1`, [d1.driver.id])).rows[0].n;
  ok(audit === 1, 'rattachement tracé dans le journal');

  const f2 = await call('POST', '/admin/fleets', { name: `Parc Sotuba ${sfx}`, tenantId: t.id }, admin);
  ok(/^[A-HJ-NP-Z2-9]{6}$/.test(f2.inviteCode || '') && f2.inviteCode !== fleet.inviteCode, 'parc créé dans la console : il a aussi son code');
  e = await fails(() => call('POST', '/driver/me/fleet', { code: f2.inviteCode }, d1.accessToken));
  ok(e && e.status === 409 && code(e) === 'FLEET_ALREADY', 'un seul parc à la fois : l’autre code est refusé');
  await call('DELETE', '/driver/me/fleet', null, d1.accessToken);
  ok((await call('POST', '/driver/me/fleet', { code: f2.inviteCode }, d1.accessToken)).id === f2.id, 'après l’avoir quitté, le chauffeur rejoint l’autre parc');

  const d2 = await login(local('12'), 'driver');
  for (let i = 0; i < 5; i++) await fails(() => call('POST', '/driver/me/fleet', { code: `BAD${i}XY` }, d2.accessToken));
  e = await fails(() => call('POST', '/driver/me/fleet', { code: fleet.inviteCode }, d2.accessToken));
  ok(e && e.status === 429 && code(e) === 'TOO_MANY_ATTEMPTS', 'codes devinés : 5 essais par heure, puis refus même avec le bon code');

  const old = fleet.inviteCode;
  const renewed = await call('POST', `/admin/fleets/${fleet.id}/invite-code`, null, admin);
  const d3 = await login(local('13'), 'driver');
  e = await fails(() => call('POST', '/driver/me/fleet', { code: old }, d3.accessToken));
  ok(renewed.inviteCode !== old && e && code(e) === 'FLEET_CODE', 'code renouvelé : l’ancien ne marche plus');
  e = await fails(() => call('POST', `/admin/fleets/${fleet.id}/invite-code`, null, support));
  ok(e && e.status === 403, 'support : ne renouvelle pas un code');
  e = await fails(() => call('POST', `/admin/fleets/${fleet.id}/invite-code`, null, otherAdmin));
  ok(e && e.status === 403, 'admin d’une autre marque : ne renouvelle pas le code du parc');

  await call('POST', '/admin/staff', { email: `gerant.${sfx}@outils.test`, password: pw, role: 'fleet_manager', tenantId: t.id }, admin);
  await call('PATCH', `/admin/fleets/${f2.id}`, { managerEmail: `gerant.${sfx}@outils.test` }, admin);
  const fm = (await call('POST', '/auth/admin/login', { email: `gerant.${sfx}@outils.test`, password: pw })).accessToken;
  const mine = await call('GET', '/fleet/me', null, fm);
  ok(mine[0].inviteCode === f2.inviteCode && mine[0].drivers.some((x) => x.id === d1.driver.id), 'le gérant voit son code et le chauffeur arrivé avec');
  const mgrCode = await call('POST', `/fleet/${f2.id}/invite-code`, null, fm);
  ok(mgrCode.inviteCode !== f2.inviteCode, 'le gérant renouvelle lui-même son code');
  e = await fails(() => call('POST', `/fleet/${fleet.id}/invite-code`, null, fm));
  ok(e && e.status === 404, 'le gérant ne touche pas au code d’un autre parc');
  await call('DELETE', `/fleet/${f2.id}/drivers/${d1.driver.id}`, null, fm);
  r = await call('GET', '/driver/me/fleet', null, d1.accessToken);
  ok(r === '' || r === null, 'le gérant retire un chauffeur de son parc');

  e = await fails(() => call('POST', '/driver/me/fleet', { code: renewed.inviteCode }, d1.accessToken));
  ok(e && e.status === 429 && code(e) === 'TOO_MANY_CHANGES', 'rejoindre puis quitter en boucle : 3 changements de parc par jour, pas plus');
  ok((await call('GET', '/admin/fleets', null, support)).every((f) => f.inviteCode === undefined), 'support : les codes d’invitation ne lui sont pas montrés');

  const carrier = await login(local('14'), 'passenger');
  const cApp = await call('POST', '/me/partner-applications', { kind: 'carrier_company', businessName: `Transports Kati ${sfx}` }, carrier.accessToken);
  const cDone = await call('POST', `/admin/partner-applications/${cApp.id}/decision`, { decision: 'approved' }, admin);
  ok(cDone.resourceType === 'fleet', 'société de transport acceptée : un parc avec code est créé pour ses camionneurs');

  // ================================================================ prospects
  const rows = [
    { kind: 'vendor', businessName: `Quincaillerie Bamako ${sfx}`, phone: local('20'), category: 'quincaillerie', district: 'Grand Marché' },
    { kind: 'fleet', businessName: `Parc Lafiabougou ${sfx}`, phone: `+${cfg.phonePrefix.slice(1)} ${local('21').replace(/(\d{2})(?=\d)/g, '$1 ')}`, district: 'Lafiabougou' },
    { kind: 'vendor', businessName: 'Doublon', phone: local('20') },
    { kind: 'relay_point', businessName: 'Numéro faux', phone: '12' },
    { kind: 'boulangerie', businessName: 'Type inconnu', phone: local('22') },
    { kind: 'merchant', businessName: `Boutique déjà inscrite ${sfx}`, phone: local('10') },
    { kind: 'vehicle_dealer', businessName: `Motos Sahel ${sfx}`, phone: local('23') },
  ];
  e = await fails(() => call('POST', '/admin/prospects/import', { items: rows }, support));
  ok(e && e.status === 403, 'support : n’importe pas de liste');
  const rep = await call('POST', '/admin/prospects/import', { items: rows }, admin);
  ok(rep.created === 4 && rep.duplicates === 1 && rep.invalid.length === 2 && rep.invalid.map((x) => x.row).join() === '4,5', `import : ${rep.created} créés, ${rep.duplicates} doublon, lignes 4 et 5 refusées avec leur motif`);
  ok(rep.linked === 1, 'numéro déjà inscrit : prospect rattaché au compte dès l’import');
  const again = await call('POST', '/admin/prospects/import', { items: rows.slice(0, 2) }, admin);
  ok(again.created === 0 && again.duplicates === 2, 'nouvel import de la même liste : rien en double');
  let list = await call('GET', `/admin/prospects?q=${encodeURIComponent(sfx)}`, null, admin);
  const pV = list.items.find((x) => x.phone === intl('20'));
  const pF = list.items.find((x) => x.phone === intl('21'));
  const pD = list.items.find((x) => x.phone === intl('23'));
  ok(pV && pF && pF.phone === intl('21'), 'numéros enregistrés au format international (espaces et indicatif acceptés à l’import)');
  ok(list.items.find((x) => x.phone === intl('10'))?.status === 'active', 'entreprise déjà partenaire : prospect directement « actif »');
  ok(typeof list.counts.to_contact === 'number' && list.counts.to_contact >= 3, 'liste : effectifs par étape');
  ok((await call('GET', '/admin/prospects', null, support)).items.length > 0, 'support : consulte la liste');
  ok(!(await call('GET', '/admin/prospects', null, otherAdmin)).items.some((x) => x.id === pV.id), 'admin d’une autre marque : ne voit pas ces prospects');
  e = await fails(() => call('PATCH', `/admin/prospects/${pV.id}`, { notes: 'piraté' }, otherAdmin));
  ok(e && e.status === 403, 'admin d’une autre marque : ne modifie pas un prospect');
  e = await fails(() => call('POST', `/admin/prospects/${pV.id}/invite`, null, otherAdmin));
  ok(e && e.status === 403, 'admin d’une autre marque : n’envoie pas d’invitation');
  e = await fails(() => call('PATCH', `/admin/prospects/${pV.id}`, { status: 'visited' }, support));
  ok(e && e.status === 403, 'support : ne change pas l’étape');

  const inv = await call('POST', `/admin/prospects/${pV.id}/invite`, null, admin);
  await sleep(200);
  const invSms = sms(new RegExp(`bonjour Quincaillerie Bamako ${sfx}, devenez partenaire[^\\n]*Devenir partenaire\\. Répondez STOP`, 'g'));
  ok(inv.ok && invSms, 'invitation par SMS : lien de l’app, chemin « Devenir partenaire », mention STOP');
  const inv2 = await call('POST', `/admin/prospects/${pV.id}/invite`, null, admin);
  ok(!inv2.ok && inv2.code === 'INVITE_TOO_SOON', 'une seule invitation par jour et par prospect');
  list = await call('GET', `/admin/prospects?q=${encodeURIComponent('Bamako ' + sfx)}`, null, admin);
  ok(list.items[0].status === 'contacted' && list.items[0].inviteCount === 1, 'après l’invitation : étape « contacté », envoi compté');

  await call('PATCH', `/admin/prospects/${pF.id}`, { status: 'visited', notes: 'Rencontré le gérant, 12 motos' }, admin);
  e = await fails(() => call('PATCH', `/admin/prospects/${pF.id}`, { status: 'signé' }, admin));
  ok(e && e.status === 400, 'étape inconnue refusée');

  r = await call('POST', `/sms/inbound/${TENANT}`, { from: intl('21'), text: 'STOP' });
  ok(r.ok && r.optOut, 'SMS « STOP » d’un prospect : plus d’invitation, sans créer de compte');
  ok((await db.query('select count(*)::int n from users where phone = $1', [intl('21')])).rows[0].n === 0, 'STOP : aucun compte créé pour ce numéro');
  const bulk = await call('POST', '/admin/prospects/invite', { ids: [pF.id, pD.id] }, admin);
  ok(bulk.find((x) => x.id === pF.id)?.code === 'OPT_OUT' && bulk.find((x) => x.id === pD.id)?.ok, 'envoi groupé : le prospect qui a dit STOP est sauté, les autres invités');
  e = await fails(() => call('PATCH', `/admin/prospects/${pF.id}`, { optOut: false }, admin));
  ok(e && code(e) === 'OPT_OUT_LOCKED', 'STOP ne s’annule pas depuis la console');
  await call('DELETE', `/admin/prospects/${pF.id}`, null, admin);
  await call('POST', '/admin/prospects/import', { items: [rows[1]] }, admin);
  const back = (await call('GET', `/admin/prospects?q=${encodeURIComponent('Lafiabougou ' + sfx)}`, null, admin)).items[0];
  r = await call('POST', `/admin/prospects/${back.id}/invite`, null, admin);
  ok(back.optOut && !r.ok && r.code === 'OPT_OUT', 'supprimé puis réimporté : le STOP est toujours respecté');

  // la quincaillerie s'inscrit avec le numéro démarché et dépose sa candidature de vendeur
  const shop = await login(local('20'), 'passenger');
  const vApp = await call('POST', '/me/partner-applications', {
    kind: 'vendor', businessName: `Quincaillerie Bamako ${sfx}`, cityId: city.id, address: 'Grand Marché', lat: city.center.lat, lng: city.center.lng,
    details: { product: 'Bouteille de gaz 6 kg', unitPrice: 4500, category: 'gaz' },
  }, shop.accessToken);
  list = await call('GET', `/admin/prospects?q=${encodeURIComponent('Bamako ' + sfx)}`, null, admin);
  ok(list.items[0].status === 'signed_up' && list.items[0].applicationId === vApp.id, 'candidature déposée : le prospect passe à « inscrit », lié à sa candidature');
  const vDone = await call('POST', `/admin/partner-applications/${vApp.id}/decision`, { decision: 'approved' }, admin);
  list = await call('GET', `/admin/prospects?q=${encodeURIComponent('Bamako ' + sfx)}`, null, admin);
  ok(list.items[0].status === 'active', 'candidature acceptée : le prospect devient « actif »');

  // ================================================================ créations à la validation
  ok(vDone.resourceType === 'catalog-item', 'vendeur accepté : son produit est créé dans le catalogue');
  const item = (await db.query('select * from catalog_items where id = $1', [vDone.resourceId])).rows[0];
  ok(item && !item.active && item.unitPrice === 4500 && item.vendorUserId === shop.user.id && item.requiresEmptyReturn === true, 'produit en brouillon inactif, au prix et au vendeur de la candidature (consigne du gaz)');
  const op = await login(local('15'), 'passenger');
  const lApp = await call('POST', '/me/partner-applications', { kind: 'line_operator', businessName: `Bani Transport ${sfx}`, details: { origin: 'Bamako', destination: 'Ségou', seatPrice: 3500 } }, op.accessToken);
  const lDone = await call('POST', `/admin/partner-applications/${lApp.id}/decision`, { decision: 'approved' }, admin);
  const line = lDone.resourceType === 'line' ? (await db.query('select * from lines where id = $1', [lDone.resourceId])).rows[0] : null;
  ok(line && !line.active && line.seatPrice === 3500 && line.operatorUserId === op.user.id && /^OP-\d{4}$/.test(line.code), `opérateur accepté : ligne ${line && line.code} Bamako – Ségou créée inactive, à son nom`);
  const op2 = await login(local('16'), 'passenger');
  const l2 = await call('POST', '/me/partner-applications', { kind: 'line_operator', businessName: `Sans détail ${sfx}`, details: { seatPrice: 'beaucoup' } }, op2.accessToken);
  const l2Done = await call('POST', `/admin/partner-applications/${l2.id}/decision`, { decision: 'approved' }, admin);
  ok(l2Done.status === 'approved' && !l2Done.resourceId, 'candidature incomplète : acceptée sans brouillon, rien d’inventé');

  // ================================================================ vendeur de véhicules
  ok((await call('GET', '/me/partner-kinds', null, shop.accessToken)).some((k) => k.kind === 'vehicle_dealer'), '« Vendeur de véhicules » proposé dans « Devenir partenaire »');
  const dealer = await login(local('23'), 'passenger');
  const offer0 = { label: 'Haojue HJ125 neuve', vehicleClassCode: 'moto', totalPrice: 900000, deposit: 100000, dailyInstallment: 3000, stock: 1 };
  e = await fails(() => call('POST', '/me/vehicle-offers', offer0, dealer.accessToken));
  ok(e && e.status === 403 && code(e) === 'NOT_DEALER', 'offres réservées aux vendeurs acceptés par la marque');
  const dApp = await call('POST', '/me/partner-applications', { kind: 'vehicle_dealer', businessName: `Motos Sahel ${sfx}` }, dealer.accessToken);
  await call('POST', `/admin/partner-applications/${dApp.id}/decision`, { decision: 'approved' }, admin);
  e = await fails(() => call('POST', '/me/vehicle-offers', { ...offer0, vehicleClassCode: 'fusee' }, dealer.accessToken));
  ok(e && code(e) === 'FOREIGN_REF', 'catégorie de véhicule inconnue de la marque refusée');
  e = await fails(() => call('POST', '/me/vehicle-offers', { ...offer0, deposit: 2000000 }, dealer.accessToken));
  ok(e && e.status === 400, 'apport supérieur au prix refusé');
  const offer = await call('POST', '/me/vehicle-offers', offer0, dealer.accessToken);
  ok(offer.dealerName === `Motos Sahel ${sfx}` && offer.active, 'offre publiée au nom du vendeur');
  e = await fails(() => call('PATCH', `/me/vehicle-offers/${offer.id}`, { totalPrice: 1 }, shop.accessToken));
  ok(e && e.status === 403, 'un autre compte ne modifie pas l’offre');

  const offers = await call('GET', '/driver/vehicle-offers', null, d3.accessToken);
  ok(offers.some((o) => o.id === offer.id), 'le chauffeur voit les offres de la marque');
  const req = await call('POST', `/driver/vehicle-offers/${offer.id}/request`, { note: 'Je roule à Bamako' }, d3.accessToken);
  e = await fails(() => call('POST', `/driver/vehicle-offers/${offer.id}/request`, {}, d3.accessToken));
  ok(e && e.status === 409 && code(e) === 'ALREADY_REQUESTED', 'une seule demande en attente par offre');
  const dr = await call('GET', '/me/vehicle-offer-requests', null, dealer.accessToken);
  ok(dr.some((x) => x.id === req.id) && !JSON.stringify(dr).includes(intl('13')), 'le vendeur voit la demande sans le numéro du chauffeur');
  const reqD2 = await call('POST', `/driver/vehicle-offers/${offer.id}/request`, {}, d2.accessToken);
  await call('PATCH', `/me/vehicle-offers/${offer.id}`, { dailyInstallment: 5000 }, dealer.accessToken);
  e = await fails(() => call('PATCH', `/me/vehicle-offers/${offer.id}`, { totalPrice: 4000 }, dealer.accessToken));
  ok(e && e.status === 400, 'prix total baissé sous l’échéance journalière : refusé');

  e = await fails(() => call('POST', `/admin/vehicle-requests/${req.id}/contract`, {}, otherAdmin));
  ok(e && e.status === 403, 'admin d’une autre marque : ne crée pas de contrat');
  e = await fails(() => call('POST', `/admin/vehicle-requests/${req.id}/contract`, {}, support));
  ok(e && e.status === 403, 'support : ne crée pas de contrat');
  e = await fails(() => call('POST', `/admin/vehicle-requests/${req.id}/contract`, { plate: 'NG 1234 AB – Haojue rouge' }, admin));
  ok(e && e.status === 400, 'plaque trop longue : refus clair, pas d’erreur serveur');
  const lease = await call('POST', `/admin/vehicle-requests/${req.id}/contract`, { plate: `NG-${sfx}` }, admin);
  ok(lease.dailyInstallment === 3000, 'offre modifiée après la demande : le contrat garde les montants vus par le chauffeur');
  ok(lease.totalPrice === 900000 && lease.deposit === 100000 && lease.dailyInstallment === 3000 && lease.offerId === offer.id && lease.driverId === d3.driver.id, 'contrat de location-vente aux montants de l’offre, lié au vendeur');
  ok(lease.paidAmount === 0, 'aucun argent créé : rien n’est payé à la signature');
  e = await fails(() => call('POST', `/admin/vehicle-requests/${req.id}/contract`, {}, admin));
  ok(e && code(e) === 'ALREADY_DECIDED', 'une demande ne donne qu’un contrat');
  e = await fails(() => call('POST', `/admin/vehicle-requests/${reqD2.id}/contract`, {}, admin));
  ok(e && code(e) === 'OUT_OF_STOCK', 'stock épuisé : pas de second contrat sur le même véhicule');
  e = await fails(() => call('POST', `/driver/vehicle-offers/${offer.id}/request`, {}, d1.accessToken));
  ok(e && code(e) === 'OUT_OF_STOCK', 'stock épuisé : plus de nouvelle demande');
  e = await fails(() => call('POST', `/admin/vehicle-requests/${reqD2.id}/decline`, { note: '' }, admin));
  ok(e && e.status === 400, 'refus sans motif impossible');
  const declined = await call('POST', `/admin/vehicle-requests/${reqD2.id}/decline`, { note: 'plus de véhicule en stock' }, admin);
  ok(declined.status === 'declined' && declined.decisionNote === 'plus de véhicule en stock' && declined.note === null, 'demande refusée avec motif, sans écraser le message du chauffeur');
  const mineReq = await call('GET', '/driver/vehicle-requests', null, d3.accessToken);
  ok(mineReq[0].status === 'contracted' && mineReq[0].offer.label === offer0.label, 'le chauffeur suit sa demande');
  const ar = await call('GET', '/admin/vehicle-requests?status=contracted', null, admin);
  ok(ar.some((x) => x.id === req.id && x.leaseContractId === lease.id), 'console : demandes et contrat liés');

  await db.end();
  console.log(`\n${n} vérifications « outils partenaires » réussies`);
  process.exit(0);
})().catch((err) => { console.error('✗', err.message); process.exit(1); });

/* Parcours d'inscription et de partenariat (réglages réels : dossier complet exigé) :
 * - chauffeur : « ce qu'il manque », validation refusée tant que le dossier est incomplet, motif
 *   obligatoire et SMS au chauffeur, pièce refusée avec motif, catégorie de permis contrôlée après
 *   validation, permis non vérifié = pas de course ;
 * - partenaires : candidature depuis l'app, examen, point relais et parc créés à la validation ;
 * - gestionnaire de parc : son espace ; reversement de la part du parc plafonné ;
 * - services : références d'une autre marque refusées, invitation SMS ;
 * - webhooks sortants : adresses dangereuses refusées, secret montré une seule fois.
 */
const fs = require('fs');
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
  const sfx = String(Date.now()).slice(-6);
  const cfg = await call('GET', `/public/tenants/${TENANT}/config`);
  const P = cfg.phonePrefix === '+227' ? '9' : '7';
  const local = (h) => `${P}${h}${sfx}`;
  const admin = (await call('POST', '/auth/admin/login', { email: ADMIN_EMAIL, password: 'ChangezMoi2026!' })).accessToken;
  const tenants = await call('GET', '/admin/tenants', null, admin);
  const t = tenants.find((x) => x.slug === TENANT);
  const other = tenants.find((x) => x.slug !== TENANT);
  await call('PATCH', `/admin/tenants/${t.id}`, { features: { ...t.features, strictOnboarding: true, licenseCheck: true } }, admin);
  const city = (await call('GET', '/admin/cities', null, admin)).find((c) => c.tenantId === t.id);

  // ================================================================ chauffeur : dossier
  const d = await login(local('1'), 'driver');
  let c = await call('GET', '/driver/me/checklist', null, d.accessToken);
  ok(!c.readyForReview && c.percent < 30 && c.steps.some((s) => s.key === 'doc-insurance' && !s.done), `nouveau dossier : ${c.percent} %, la liste dit ce qui manque`);
  await call('PATCH', '/driver/me', { firstName: 'Bakary', cityId: city.id, vehicleClassCodes: ['eco'], vehicleMake: 'Toyota', vehicleModel: 'Corolla', vehiclePlate: `AB-${sfx}`, licenseNumber: `L-${sfx}`, licenseCategory: 'B', licenseExpiry: '2030-01-01', insuranceExpiry: '2027-06-30' }, d.accessToken);
  let e = await fails(() => call('POST', `/admin/drivers/${d.driver.id}/status`, { status: 'approved' }, admin));
  ok(e && (code(e) === 'LICENSE_NOT_VERIFIED' || code(e) === 'ONBOARDING_INCOMPLETE'), 'validation refusée : dossier pas prêt');
  await call('POST', `/admin/drivers/${d.driver.id}/license`, { result: 'verified', reference: `DNTT-${sfx}` }, admin);
  e = await fails(() => call('POST', `/admin/drivers/${d.driver.id}/status`, { status: 'approved' }, admin));
  ok(e && code(e) === 'ONBOARDING_INCOMPLETE' && JSON.parse(e.body).missing.includes('Attestation d’assurance'), 'dossier incomplet : la validation nomme les pièces manquantes');
  const list = await call('GET', '/admin/drivers?status=pending&limit=50', null, admin);
  const row = list.items.find((x) => x.id === d.driver.id);
  ok(row?.onboarding && !row.onboarding.readyForReview && row.onboarding.missing.length > 0, 'file de validation : avancement et manques affichés');

  e = await fails(() => call('POST', `/admin/drivers/${d.driver.id}/status`, { status: 'rejected' }, admin));
  ok(e && code(e) === 'REASON_REQUIRED', 'refus sans motif impossible');
  await call('POST', `/admin/drivers/${d.driver.id}/status`, { status: 'rejected', reason: 'photo du permis illisible' }, admin);
  await sleep(200);
  ok(sms(/votre dossier doit être complété\. Motif : photo du permis illisible/g), 'refus : le chauffeur reçoit le motif par SMS');

  const docs = ['id_card', 'driving_license', 'vehicle_registration', 'insurance', 'photo'].map((type) => ({ type, url: `https://files.example.com/${sfx}/${type}.jpg` }));
  await call('PUT', '/driver/documents', { documents: docs }, d.accessToken);
  await call('PATCH', '/driver/me', { payoutPhone: local('1') }, d.accessToken);
  c = await call('GET', '/driver/me/checklist', null, d.accessToken);
  ok(c.readyForReview && c.readyToApprove, `dossier complet : prêt à valider (${c.percent} %)`);
  await call('POST', `/admin/drivers/${d.driver.id}/status`, { status: 'approved' }, admin);
  await sleep(200);
  ok(sms(/votre dossier est validé/g), 'validation : SMS « dossier validé » au chauffeur');

  const full = await call('GET', `/admin/drivers/${d.driver.id}`, null, admin);
  await call('PATCH', `/admin/drivers/${d.driver.id}`, { documents: full.documents.map((x) => (x.type === 'insurance' ? { ...x, status: 'rejected', note: 'attestation périmée' } : x)) }, admin);
  await sleep(200);
  ok(sms(/Pièce à renvoyer : assurance \(attestation périmée\)/g), 'pièce refusée : le chauffeur sait laquelle et pourquoi');

  e = await fails(() => call('PATCH', '/driver/me', { vehicleClassCodes: ['eco', 'semi_remorque'] }, d.accessToken));
  ok(e && code(e) === 'LICENSE_CATEGORY', 'chauffeur validé : semi-remorque refusée sans permis CE');
  e = await fails(() => call('PATCH', `/admin/drivers/${d.driver.id}`, { vehicleClassCodes: ['porteur_10t'] }, admin));
  ok(e && code(e) === 'LICENSE_CATEGORY', 'back-office : même contrôle de la catégorie de permis');

  await call('PATCH', '/driver/me', { licenseNumber: `L2-${sfx}` }, d.accessToken);
  e = await fails(() => call('POST', '/driver/online', { lat: city.centerLat, lng: city.centerLng }, d.accessToken));
  ok(e && code(e) === 'LICENSE_NOT_VERIFIED', 'permis modifié : pas de course avant revérification');
  await call('POST', `/admin/drivers/${d.driver.id}/license`, { result: 'rejected', reference: `DNTT-R-${sfx}` }, admin);
  await sleep(200);
  ok(sms(/permis n’a pas été reconnu/g), 'permis non reconnu : le chauffeur est prévenu');
  const audit = await call('GET', '/admin/audit', null, admin);
  ok(audit.some((a) => a.action === 'license.rejected' && a.entityId === d.driver.id), 'vérification du permis inscrite au journal d’audit');

  // ================================================================ candidatures partenaires
  const shop = await login(local('2'), 'passenger');
  const kinds = await call('GET', '/me/partner-kinds', null, shop.accessToken);
  ok(kinds.length >= 7 && kinds.some((k) => k.kind === 'relay_point'), `${kinds.length} types de partenaires proposés dans l’app`);
  e = await fails(() => call('POST', '/me/partner-applications', { kind: 'relay_point', businessName: 'Boutique Awa' }, shop.accessToken));
  ok(e && code(e) === 'LOCATION_REQUIRED', 'point relais sans emplacement refusé');
  const app1 = await call('POST', '/me/partner-applications', { kind: 'relay_point', businessName: 'Boutique Awa', address: 'Marché de Médina', lat: city.centerLat, lng: city.centerLng, cityId: city.id, details: { hours: '8h-21h', capacity: 40 } }, shop.accessToken);
  ok(app1.status === 'pending', 'candidature point relais déposée');
  e = await fails(() => call('POST', '/me/partner-applications', { kind: 'relay_point', businessName: 'Doublon', lat: 1, lng: 1 }, shop.accessToken));
  ok(e && code(e) === 'ALREADY_PENDING', 'une seule candidature du même type à la fois');
  const pending = await call('GET', '/admin/partner-applications?status=pending', null, admin);
  ok(pending.some((a) => a.id === app1.id && a.applicant?.phone), 'back-office : candidature visible avec le candidat');
  e = await fails(() => call('POST', `/admin/partner-applications/${app1.id}/decision`, { decision: 'rejected' }, admin));
  ok(e && code(e) === 'REASON_REQUIRED', 'refus sans motif impossible');
  const done = await call('POST', `/admin/partner-applications/${app1.id}/decision`, { decision: 'approved', feePerParcel: 250 }, admin);
  ok(done.status === 'approved' && done.resourceType === 'relay-point' && done.resourceId, 'validation : le point relais est créé');
  const relay = await call('GET', '/me/relay', null, shop.accessToken);
  ok(relay && (relay.relayPoint?.name === 'Boutique Awa' || relay.name === 'Boutique Awa' || JSON.stringify(relay).includes('Boutique Awa')), 'le candidat voit « Mon point relais » dans l’app');
  await sleep(200);
  ok(sms(/candidature « Point relais » \(Boutique Awa\) est acceptée/g), 'le candidat est prévenu par SMS');
  e = await fails(() => call('POST', `/admin/partner-applications/${app1.id}/decision`, { decision: 'approved' }, admin));
  ok(e && code(e) === 'ALREADY_DECIDED', 'une candidature ne se décide qu’une fois');

  const fleetApp = await call('POST', '/me/partner-applications', { kind: 'fleet', businessName: `Parc Sahel ${sfx}`, details: { vehicules: 12 } }, shop.accessToken);
  const fleetDone = await call('POST', `/admin/partner-applications/${fleetApp.id}/decision`, { decision: 'approved', shareBps: 1000, note: 'Bienvenue' }, admin);
  ok(fleetDone.resourceType === 'fleet', 'validation : le parc est créé (part 10 %)');

  // ================================================================ gestionnaire de parc
  const email = `parc.${sfx}@taago.test`;
  await call('POST', '/admin/staff', { email, password: 'ParcSahel2026!', role: 'fleet_manager', tenantId: t.id }, admin);
  await call('PATCH', `/admin/fleets/${fleetDone.resourceId}`, { managerEmail: email }, admin);
  e = await fails(() => call('PATCH', `/admin/fleets/${fleetDone.resourceId}`, { managerEmail: 'inconnu@nulle.part' }, admin));
  ok(e && e.status === 400, 'gestionnaire inconnu refusé');
  await call('PATCH', `/admin/drivers/${d.driver.id}`, { fleetId: fleetDone.resourceId }, admin);
  const fm = (await call('POST', '/auth/admin/login', { email, password: 'ParcSahel2026!' })).accessToken;
  const mine = await call('GET', '/fleet/me', null, fm);
  ok(mine[0].name === `Parc Sahel ${sfx}` && mine[0].drivers.some((x) => x.id === d.driver.id), 'le gestionnaire voit son parc et ses chauffeurs');
  e = await fails(() => call('GET', '/admin/drivers', null, fm));
  ok(e && e.status === 403, 'le gestionnaire ne voit pas le reste du back-office');
  e = await fails(() => call('POST', `/admin/fleets/${fleetDone.resourceId}/payout`, { amount: 5000, reference: 'OM-123' }, admin));
  ok(e && code(e) === 'FLEET_BALANCE', 'reversement au parc plafonné à sa part disponible');
  e = await fails(() => call('PATCH', `/admin/fleets/${fleetDone.resourceId}`, { shareBps: 12000 }, admin));
  ok(e && code(e) === 'FLEET_SHARE', 'part de parc au-delà de 50 % refusée (le chauffeur ne peut pas être débité)');
  await call('PATCH', `/admin/fleets/${fleetDone.resourceId}`, { walletBalance: 999999 }, admin);
  const after = (await call('GET', `/admin/fleets?tenantId=${t.id}`, null, admin)).find((f) => f.id === fleetDone.resourceId);
  ok(after.walletBalance === 0, 'le solde d’un parc ne se modifie pas depuis la fiche');
  const foreignFleet = (await call('GET', '/admin/fleets', null, admin)).find((f) => f.tenantId !== t.id);
  if (foreignFleet) {
    e = await fails(() => call('PATCH', `/admin/drivers/${d.driver.id}`, { fleetId: foreignFleet.id }, admin));
    ok(e && code(e) === 'FOREIGN_REF', 'chauffeur rattaché au parc d’une autre marque : refusé');
  }

  // ================================================================ services : cloisonnement et invitation
  const otherCity = (await call('GET', '/admin/cities', null, admin)).find((x) => x.tenantId === other.id);
  if (otherCity) {
    e = await fails(() => call('POST', `/admin/v9/relay-points?tenantId=${t.id}`, { name: 'Intrus', cityId: otherCity.id, ownerPhone: local('3'), lat: 1, lng: 1 }, admin));
    ok(e && e.status === 400, 'service : ville d’une autre marque refusée');
  }
  await call('POST', `/admin/v9/relay-points?tenantId=${t.id}`, { name: `Kiosque ${sfx}`, cityId: city.id, ownerPhone: local('4'), lat: city.centerLat, lng: city.centerLng }, admin);
  await sleep(200);
  ok(sms(new RegExp(`Kiosque ${sfx}» devient point relais|Kiosque ${sfx} » devient point relais`, 'g')), 'point relais créé par l’équipe : le commerçant est prévenu par SMS');

  // ================================================================ webhooks sortants
  for (const [url, why] of [['http://exemple.ml/hook', 'http'], ['https://127.0.0.1/hook', 'adresse IP'], ['https://localhost/hook', 'nom local'], ['https://exemple.ml:8443/hook', 'autre port'], ['https://user:pw@exemple.ml/hook', 'identifiants']]) {
    e = await fails(() => call('PUT', '/me/webhook', { url, events: ['ride.completed'] }, shop.accessToken));
    ok(e && code(e) === 'WEBHOOK_URL', `webhook refusé (${why})`);
  }
  const wh = await call('PUT', '/me/webhook', { url: 'https://hooks.exemple.invalid/taago', events: ['ride.completed', 'cod.paid'] }, shop.accessToken);
  ok(/^whsec_[0-9a-f]{48}$/.test(wh.secret), 'webhook enregistré : secret de signature montré une fois');
  const got = await call('GET', '/me/webhook', null, shop.accessToken);
  ok(got.url === 'https://hooks.exemple.invalid/taago' && !('secretSealed' in got) && !('secret' in got), 'le secret n’est plus jamais renvoyé');
  const test = await call('POST', '/me/webhook/test', null, shop.accessToken);
  ok(test.ok === false && test.detail, `essai vers une adresse injoignable : échec signalé (${test.detail})`);
  e = await fails(() => call('POST', '/me/webhook/test', null, shop.accessToken));
  ok(e && e.status === 400, 'un essai par minute');
  ok((await call('DELETE', '/me/webhook', null, shop.accessToken)).deleted, 'webhook supprimé');

  await call('PATCH', `/admin/tenants/${t.id}`, { features: { ...t.features } }, admin);
  console.log(`\n${n} vérifications « parcours » réussies`);
  process.exit(0);
})().catch((e) => { console.error('✗', e.message); process.exit(1); });

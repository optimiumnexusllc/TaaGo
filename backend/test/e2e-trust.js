/* Tests « confiance » (v7) : appels masqués, selfie chauffeur et passager,
 * vérification des permis, passager absent sans pénalité, contestations,
 * demande non servie, conformité, export des données personnelles.
 * Lancé par scripts/test-all.sh (NO_SHOW_WAIT_MINUTES court, appels simulés).
 */
const { execSync } = require('child_process');
const API = process.env.API_URL || 'http://localhost:3000';
const TENANT = 'taago-ml';
let n = 0;
const ok = (c, m) => { if (!c) { console.error('✗ ' + m); process.exit(1); } n++; console.log('✓ ' + m); };
const headers = (token) => ({ 'X-Tenant': TENANT, ...(token && { Authorization: `Bearer ${token}` }) });
const raw = (method, p, body, token) => fetch(`${API}/api/v1${p}`, { method, headers: { 'Content-Type': 'application/json', ...headers(token) }, body: body ? JSON.stringify(body) : undefined });
async function call(method, p, body, token) {
  const r = await raw(method, p, body, token); const t = await r.text();
  if (!r.ok) throw Object.assign(new Error(`${method} ${p} → ${r.status} ${t}`), { status: r.status, body: t });
  return t ? JSON.parse(t) : null;
}
const fails = async (f) => { try { await f(); return null; } catch (e) { return e; } };
const code = (e) => { try { return JSON.parse(e.body).code; } catch { return undefined; } };
const login = async (phone, app) => { await call('POST', '/auth/otp/request', { phone, app }); return call('POST', '/auth/otp/verify', { phone, code: '123456', app }); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Buffer.from('selfie-test'), 0xff, 0xd9]);
async function upload(p, token, fields, file, mime) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  fd.append('file', new Blob([file], { type: mime }), mime === 'application/pdf' ? 'x.pdf' : 'selfie.jpg');
  const r = await fetch(`${API}/api/v1${p}`, { method: 'POST', headers: headers(token), body: fd });
  const t = await r.text();
  if (!r.ok) throw Object.assign(new Error(`POST ${p} → ${r.status} ${t}`), { status: r.status, body: t });
  return JSON.parse(t);
}
const selfie = async (token) => { const ch = await call('POST', '/me/selfie/challenge', null, token); return upload('/me/selfie', token, { challengeId: ch.challengeId }, JPEG, 'image/jpeg'); };
const trip = { pickupLat: 12.6392, pickupLng: -8.0029, dropoffLat: 12.6100, dropoffLng: -7.9850, vehicleClassCode: 'eco', paymentMethod: 'cash' };

(async () => {
  const sfx = String(Date.now()).slice(-6);
  const admin = await call('POST', '/auth/admin/login', { email: 'admin@taago.local', password: 'ChangezMoi2026!' });
  const tenant = (await call('GET', '/admin/tenants', null, admin.accessToken)).find((t) => t.slug === TENANT);
  const features = { ...tenant.features, maskedCalls: true, driverSelfie: true, licenseCheck: true, riderSelfie: false };
  await call('PATCH', `/admin/tenants/${tenant.id}`, { features, legalName: 'Taago Mali SARL', operatorLicenseRef: 'AUT-TEST-001' }, admin.accessToken);

  const cfg = await call('GET', `/public/tenants/${TENANT}/config`);
  ok(cfg.features.maskedCalls && cfg.legal.operatorLicenseRef === 'AUT-TEST-001' && cfg.map.tilesUrl, 'Config publique : options de confiance, autorisation d’exploiter, serveur de tuiles');

  // ---------- 1) permis vérifié avant validation
  const d = await login(`76${sfx}`, 'driver');
  await call('PATCH', '/driver/me', { firstName: 'Modibo', vehicleClassCodes: ['eco'], vehicleMake: 'Toyota', vehicleModel: 'Yaris', vehiclePlate: `T-${sfx}`, licenseNumber: `ML-${sfx}`, licenseExpiry: '2030-01-31', licenseCategory: 'B' }, d.accessToken);
  let e = await fails(() => call('POST', `/admin/drivers/${d.driver.id}/status`, { status: 'approved' }, admin.accessToken));
  ok(e && code(e) === 'LICENSE_NOT_VERIFIED', 'Validation refusée tant que le permis n’est pas vérifié auprès de l’autorité');
  e = await fails(() => call('POST', `/admin/drivers/${d.driver.id}/license`, { result: 'verified', reference: '' }, admin.accessToken));
  ok(e && e.status === 400, 'Vérification sans référence de l’autorité refusée');
  const v = await call('POST', `/admin/drivers/${d.driver.id}/license`, { result: 'verified', reference: `DNTTMF-${sfx}`, insuranceExpiry: '2030-06-30' }, admin.accessToken);
  ok(v.licenseVerification === 'verified' && v.licenseVerifiedRef === `DNTTMF-${sfx}`, 'Permis vérifié, référence tracée');
  await call('POST', `/admin/drivers/${d.driver.id}/status`, { status: 'approved' }, admin.accessToken);

  // ---------- 2) selfie avant de passer en ligne
  e = await fails(() => call('POST', '/driver/online', { lat: 12.6400, lng: -8.0020 }, d.accessToken));
  ok(e && code(e) === 'SELFIE_REQUIRED', 'Passage en ligne bloqué sans selfie de contrôle');
  e = await fails(() => upload('/me/selfie', d.accessToken, { challengeId: crypto.randomUUID() }, JPEG, 'image/jpeg'));
  ok(e && code(e) === 'CHALLENGE_EXPIRED', 'Selfie sans consigne valide refusé');
  const ch = await call('POST', '/me/selfie/challenge', null, d.accessToken);
  ok(ch.instruction && ch.expiresInS === 300, `Consigne aléatoire : « ${ch.instruction} »`);
  e = await fails(() => upload('/me/selfie', d.accessToken, { challengeId: ch.challengeId }, Buffer.from('%PDF-1.4'), 'application/pdf'));
  ok(e && e.status === 400, 'Un PDF n’est pas accepté comme selfie');
  const s1 = await upload('/me/selfie', d.accessToken, { challengeId: ch.challengeId }, JPEG, 'image/jpeg');
  ok(s1.status === 'passed', 'Selfie validé');
  e = await fails(() => upload('/me/selfie', d.accessToken, { challengeId: ch.challengeId }, JPEG, 'image/jpeg'));
  ok(e && code(e) === 'CHALLENGE_EXPIRED', 'Consigne à usage unique (anti-rejeu)');
  await call('POST', '/driver/online', { lat: 12.6400, lng: -8.0020 }, d.accessToken);
  ok(true, 'Chauffeur en ligne après selfie');

  // ---------- 3) numéros masqués
  const pax = await login(`77${sfx}`, 'passenger');
  const ride = await call('POST', '/rides', { ...trip, riderName: 'Awa', riderPhone: `66${sfx}` }, pax.accessToken);
  await sleep(600);
  await call('POST', `/rides/${ride.id}/accept`, null, d.accessToken);
  const pv = await call('GET', `/rides/${ride.id}`, null, pax.accessToken);
  const dv = await call('GET', `/rides/${ride.id}`, null, d.accessToken);
  const dPhone = `76${sfx}`, pPhone = `77${sfx}`;
  ok(pv.maskedCalls && pv.driver.phone === undefined && !JSON.stringify(pv).includes(dPhone), 'Le passager ne voit pas le numéro du chauffeur');
  ok(dv.passenger.phone === undefined && dv.riderPhone === undefined && !JSON.stringify(dv).includes(pPhone) && !JSON.stringify(dv).includes(`66${sfx}`), 'Le chauffeur ne voit ni le numéro du passager ni celui du proche transporté');
  ok(JSON.stringify(pv.callTargets) === '["driver"]' && JSON.stringify(dv.callTargets) === '["passenger","rider"]', 'Boutons d’appel proposés selon le rôle');
  const c1 = await call('POST', `/rides/${ride.id}/call`, { target: 'driver' }, pax.accessToken);
  ok(c1.status === 'connecting' && !JSON.stringify(c1).includes(dPhone), 'Appel du chauffeur via la plateforme, sans numéro renvoyé');
  const c2 = await call('POST', `/rides/${ride.id}/call`, { target: 'rider' }, d.accessToken);
  ok(c2.status === 'connecting', 'Le chauffeur peut joindre le proche transporté');
  e = await fails(() => call('POST', `/rides/${ride.id}/call`, { target: 'recipient' }, d.accessToken));
  ok(e && e.status === 400, 'Cible absente refusée (pas de destinataire de colis)');
  const stranger = await login(`78${sfx}`, 'passenger');
  e = await fails(() => call('POST', `/rides/${ride.id}/call`, { target: 'driver' }, stranger.accessToken));
  ok(e && e.status === 403, 'Un tiers ne peut pas appeler le chauffeur d’une course');
  e = await fails(() => call('POST', `/calls/at/mauvais-jeton`, { sessionId: 'x', isActive: '1' }));
  ok(e && e.status === 403, 'URL de rappel téléphonique protégée');

  // ---------- 4) passager absent : aucune pénalité pour le chauffeur
  await call('POST', `/rides/${ride.id}/arrived`, null, d.accessToken);
  e = await fails(() => call('POST', `/rides/${ride.id}/no-show`, null, d.accessToken));
  ok(e && code(e) === 'NO_SHOW_TOO_EARLY', 'Absence signalable seulement après le délai d’attente');
  await sleep(1600);
  const before = (await call('GET', '/driver/me', null, d.accessToken)).cancellations;
  const ns = await call('POST', `/rides/${ride.id}/no-show`, null, d.accessToken);
  const after = await call('GET', '/driver/me', null, d.accessToken);
  ok(ns.ok && after.cancellations === before, 'Passager absent : course close sans désistement compté au chauffeur');
  e = await fails(() => call('POST', `/rides/${ride.id}/call`, { target: 'driver' }, pax.accessToken));
  ok(e && code(e) === 'CALL_WINDOW_CLOSED', 'Plus d’appel possible après une course annulée');

  // ---------- 5) contestations
  const disp = await call('POST', '/me/disputes', { rideId: ride.id, category: 'penalty', message: 'Le passager n’est jamais venu, je conteste toute pénalité.' }, d.accessToken);
  ok(disp.status === 'open' && disp.role === 'driver', 'Le chauffeur ouvre une contestation');
  e = await fails(() => call('POST', '/me/disputes', { rideId: ride.id, category: 'penalty', message: 'Deuxième fois la même contestation.' }, d.accessToken));
  ok(e && e.status === 400, 'Pas de doublon de contestation');
  e = await fails(() => call('POST', '/me/disputes', { rideId: ride.id, category: 'fare', message: 'Je ne suis pas sur cette course.' }, stranger.accessToken));
  ok(e && e.status === 403, 'Contestation impossible sur la course d’un autre');
  const w0 = (await call('GET', '/driver/wallet', null, d.accessToken)).balance;
  await call('POST', `/admin/disputes/${disp.id}/resolve`, { status: 'accepted', refundAmount: 1000, resolution: 'Absence confirmée par le GPS' }, admin.accessToken);
  const w1 = (await call('GET', '/driver/wallet', null, d.accessToken)).balance;
  ok(w1 - w0 === 1000, 'Contestation acceptée : 1 000 FCFA crédités au portefeuille');
  e = await fails(() => call('POST', `/admin/disputes/${disp.id}/resolve`, { status: 'accepted', refundAmount: 1000, resolution: 'encore' }, admin.accessToken));
  ok(e && e.status === 404, 'Jamais remboursée deux fois');

  // ---------- 6) demande non servie (liquidité)
  const pax2 = await login(`79${sfx}`, 'passenger');
  const far = await call('POST', '/rides', { ...trip, pickupLat: 12.5600, pickupLng: -7.9200 }, pax2.accessToken);
  await call('POST', `/rides/${far.id}/cancel`, { reason: 'trop long' }, pax2.accessToken);
  const dem = await call('GET', '/driver/demand', null, d.accessToken);
  ok(dem.zones.some((z) => Math.abs(z.lat - 12.56) < 0.01 && z.unserved >= 1) && !JSON.stringify(dem).includes(far.id), 'Carte de la demande non servie, agrégée et anonyme');

  // ---------- 7) refus d'un selfie en revue : déconnexion immédiate
  const checks = await call('GET', '/admin/selfies?status=passed', null, admin.accessToken);
  const mine = checks.find((c) => c.driverId === d.driver.id);
  ok(mine && mine.photoUrl.includes('sig='), 'Selfie consultable par le back-office via lien signé');
  await call('POST', `/admin/selfies/${mine.id}`, { status: 'failed', note: 'Personne différente' }, admin.accessToken);
  ok((await call('GET', '/driver/me', null, d.accessToken)).online === false, 'Selfie refusé : chauffeur déconnecté');
  e = await fails(() => call('POST', '/driver/online', { lat: 12.6400, lng: -8.0020 }, d.accessToken));
  ok(e && code(e) === 'SELFIE_REQUIRED', 'Nouveau selfie exigé');

  // ---------- 8) permis expiré
  e = await fails(() => call('POST', `/admin/drivers/${d.driver.id}/license`, { result: 'verified', reference: `DNTTMF-${sfx}-2`, licenseExpiry: '2020-01-01' }, admin.accessToken));
  ok(e && code(e) === 'LICENSE_EXPIRED', 'Permis déjà expiré : il ne peut pas être déclaré vérifié');
  // un permis vérifié qui expire ensuite : on avance sa date de fin directement en base
  execSync(`psql "${process.env.DATABASE_URL}" -qc "update drivers set \\"licenseExpiry\\" = '2020-01-01' where id = '${d.driver.id}'"`);
  await selfie(d.accessToken);
  e = await fails(() => call('POST', '/driver/online', { lat: 12.6400, lng: -8.0020 }, d.accessToken));
  ok(e && code(e) === 'LICENSE_EXPIRED', 'Permis expiré : passage en ligne refusé');
  const comp = await call('GET', '/admin/compliance', null, admin.accessToken);
  ok(comp.counts.licenseExpired >= 1, 'Tableau de conformité : permis expirés comptés');
  await call('PATCH', '/driver/me', { licenseNumber: '=HYPERLINK("http://x")' }, d.accessToken);
  ok((await call('GET', '/driver/me', null, d.accessToken)).licenseVerification === 'unverified', 'Permis modifié par le chauffeur : à revérifier');
  const buf = Buffer.from(await (await raw('GET', '/admin/compliance/drivers.csv', null, admin.accessToken)).arrayBuffer());
  const csv = buf.toString('utf8');
  ok(buf[0] === 0xef && csv.includes('Nom;Statut;Plaque') && csv.includes(`"'=HYPERLINK`), 'Export CSV pour les autorités (en-têtes en français), protégé contre l’injection de formules');

  // ---------- 9) selfie passager (option de la marque)
  await call('PATCH', `/admin/tenants/${tenant.id}`, { features: { ...features, riderSelfie: true } }, admin.accessToken);
  const pax3 = await login(`80${sfx}`, 'passenger');
  e = await fails(() => call('POST', '/rides', trip, pax3.accessToken));
  ok(e && code(e) === 'SELFIE_REQUIRED', 'Option activée : selfie exigé avant la 1re course');
  await selfie(pax3.accessToken);
  const r3 = await call('POST', '/rides', trip, pax3.accessToken);
  ok(r3.id, 'Course possible après vérification');
  await call('POST', `/rides/${r3.id}/cancel`, { reason: 'test' }, pax3.accessToken);
  await call('PATCH', `/admin/tenants/${tenant.id}`, { features }, admin.accessToken);

  // ---------- 10) droit d'accès
  const exp = await call('GET', '/me/export', null, d.accessToken);
  ok(exp.profile.phone && exp.driver.licenseVerification && exp.rides.length >= 1 && exp.disputes.length === 1 && !JSON.stringify(exp).includes('"file"'), 'Export complet des données personnelles (sans fichiers bruts)');

  console.log(`\n${n} vérifications « confiance » réussies`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

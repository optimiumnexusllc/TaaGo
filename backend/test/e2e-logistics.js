/* Tests logistique : livraison volumineuse, déménagement, fret (camions, semi-remorques).
 * Tarifs (déménageurs, étages, assurance), capacité des véhicules, permis poids lourds,
 * photos preuves, code de livraison, réservation longue, options de la marque.
 */
const { io } = require('socket.io-client');
const API = process.env.API_URL || 'http://localhost:3000';
const TENANT = 'taago-ml';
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
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Buffer.from('chargement'), 0xff, 0xd9]);
async function proof(rideId, stage, token, mime = 'image/jpeg') {
  const fd = new FormData();
  fd.append('stage', stage);
  fd.append('file', new Blob([mime === 'image/jpeg' ? JPEG : Buffer.from('%PDF-1.4')], { type: mime }), mime === 'image/jpeg' ? 'photo.jpg' : 'x.pdf');
  const r = await fetch(`${API}/api/v1/rides/${rideId}/proof`, { method: 'POST', headers: H(token), body: fd });
  const t = await r.text();
  if (!r.ok) throw Object.assign(new Error(`proof → ${r.status} ${t}`), { status: r.status, body: t });
  return JSON.parse(t);
}
const trip = { pickupLat: 12.6392, pickupLng: -8.0029, dropoffLat: 12.6100, dropoffLng: -7.9850 };

(async () => {
  const sfx = String(Date.now()).slice(-6);
  const admin = await call('POST', '/auth/admin/login', { email: 'admin@taago.local', password: 'ChangezMoi2026!' });
  const tenant = (await call('GET', '/admin/tenants', null, admin.accessToken)).find((t) => t.slug === TENANT);
  const pax = await login(`77${sfx}`, 'passenger');

  // ---------- 1) devis : véhicules adaptés et suppléments
  const moving = { description: 'Studio : lit, armoire, frigo, 15 cartons', volumeM3: 10, helpers: 2, floorsPickup: 3, elevatorPickup: false, floorsDropoff: 2, elevatorDropoff: true, declaredValue: 500000 };
  const qm = await call('POST', '/rides/quote', { ...trip, serviceType: 'moving', cargo: moving }, pax.accessToken);
  const codes = qm.quotes.map((q) => q.vehicleClassCode);
  ok(codes.includes('fourgon') && codes.includes('camion_dem') && !codes.includes('eco') && !codes.includes('moto'), `déménagement : ${codes.join(', ')} proposés, voitures et motos exclues`);
  const big = await call('POST', '/rides/quote', { ...trip, serviceType: 'moving', cargo: { ...moving, volumeM3: 15 } }, pax.accessToken);
  ok(!big.quotes.some((q) => q.vehicleClassCode === 'fourgon') && big.unavailable.some((u) => u.vehicleClassCode === 'fourgon' && /12 m³/.test(u.reason)), 'déménagement de 15 m³ : camionnette (12 m³) écartée, raison expliquée');
  const f = qm.quotes.find((q) => q.vehicleClassCode === 'fourgon');
  ok(f.extras.helpers === 6000 && f.extras.floors === 3000 && f.extras.insurance === 5000 && f.extras.total === 14000,
    'suppléments : 2 déménageurs 6 000 + 3 étages sans ascenseur 3 000 + assurance 1 % de 500 000 = 14 000 XOF');
  ok(f.fare >= 10000 + 14000 && f.capacityKg === 1200 && f.volumeM3 === 12, `prix camionnette ${f.fare} XOF (trajet + suppléments), capacité affichée`);

  const qf = await call('POST', '/rides/quote', { ...trip, serviceType: 'freight', cargo: { description: 'Ciment, 400 sacs', weightKg: 20000, cargoType: 'materiaux' } }, pax.accessToken);
  ok(qf.quotes.length === 1 && qf.quotes[0].vehicleClassCode === 'semi_remorque' && qf.unavailable.some((u) => u.vehicleClassCode === 'porteur_10t'),
    'fret 20 t : seule la semi-remorque est proposée, le porteur 10 t est écarté');
  let e = await fails(() => call('POST', '/rides/quote', { ...trip, serviceType: 'freight', cargo: { description: 'Engins', weightKg: 55000 } }, pax.accessToken));
  ok(e && code(e) === 'CARGO_TOO_LARGE', 'chargement trop lourd pour toute la flotte : refus explicite');
  const qr = await call('POST', '/rides/quote', trip, pax.accessToken);
  ok(!qr.quotes.some((q) => ['fourgon', 'camion_dem', 'porteur_10t', 'semi_remorque'].includes(q.vehicleClassCode)), 'courses de passagers : aucun utilitaire proposé');

  // ---------- 2) validations de commande
  e = await fails(() => call('POST', '/rides', { ...trip, serviceType: 'moving', vehicleClassCode: 'fourgon', paymentMethod: 'cash' }, pax.accessToken));
  ok(e && code(e) === 'CARGO_REQUIRED', 'déménagement sans description refusé');
  e = await fails(() => call('POST', '/rides', { ...trip, serviceType: 'freight', vehicleClassCode: 'semi_remorque', paymentMethod: 'cash', cargo: { description: 'Marchandises' } }, pax.accessToken));
  ok(e && code(e) === 'CARGO_WEIGHT_REQUIRED', 'fret sans poids refusé');

  // ---------- 3) permis poids lourd
  const dc = await login(`66${sfx}`, 'driver');
  await call('PATCH', '/driver/me', { firstName: 'Bakary', vehicleClassCodes: ['camion_dem'], vehicleMake: 'Isuzu', vehicleModel: 'NPR', vehiclePlate: `C-${sfx}`, licenseNumber: `CL-${sfx}`, licenseCategory: 'B' }, dc.accessToken);
  e = await fails(() => call('POST', `/admin/drivers/${dc.driver.id}/status`, { status: 'approved' }, admin.accessToken));
  ok(e && code(e) === 'LICENSE_CATEGORY', 'camion avec un simple permis B : validation refusée');
  await call('PATCH', '/driver/me', { licenseCategory: 'B, C' }, dc.accessToken);
  await call('POST', `/admin/drivers/${dc.driver.id}/status`, { status: 'approved' }, admin.accessToken);
  ok(true, 'permis C déclaré : chauffeur de camion validé');

  // ---------- 4) déménagement complet avec preuves
  const dv = await login(`67${sfx}`, 'driver');
  await call('PATCH', '/driver/me', { firstName: 'Seydou', vehicleClassCodes: ['fourgon'], vehicleMake: 'Renault', vehicleModel: 'Master', vehiclePlate: `F-${sfx}`, licenseNumber: `FL-${sfx}`, licenseCategory: 'B' }, dv.accessToken);
  await call('POST', `/admin/drivers/${dv.driver.id}/status`, { status: 'approved' }, admin.accessToken);
  const ds = await sock(dv.accessToken);
  await call('POST', '/driver/online', { lat: 12.6400, lng: -8.0020 }, dv.accessToken);
  const offerP = waitFor(ds, 'ride:offer');
  const ride = await call('POST', '/rides', { ...trip, serviceType: 'moving', vehicleClassCode: 'fourgon', paymentMethod: 'cash', cargo: moving, pickupAddress: 'Hamdallaye', dropoffAddress: 'Kalaban' }, pax.accessToken);
  ok(ride.serviceType === 'moving' && ride.extras.total === 14000 && /^\d{4}$/.test(ride.deliveryCode), 'déménagement commandé : suppléments enregistrés, code de livraison pour le client');
  const offer = await offerP;
  ok(offer.serviceType === 'moving' && offer.cargo.helpers === 2 && /armoire/.test(offer.cargo.description), 'le chauffeur voit le chargement, les déménageurs et les étages avant d’accepter');
  await call('POST', `/rides/${ride.id}/accept`, null, dv.accessToken);
  await call('POST', `/rides/${ride.id}/arrived`, null, dv.accessToken);
  e = await fails(() => call('POST', `/rides/${ride.id}/start`, { pin: ride.startPin }, dv.accessToken));
  ok(e && code(e) === 'PROOF_REQUIRED', 'départ refusé sans photo du chargement');
  e = await fails(() => proof(ride.id, 'pickup', dv.accessToken, 'application/pdf'));
  ok(e && e.status === 400, 'un PDF n’est pas une photo preuve');
  e = await fails(() => proof(ride.id, 'pickup', pax.accessToken));
  ok(e && e.status === 403, 'seul le chauffeur ajoute des photos preuves');
  await proof(ride.id, 'pickup', dv.accessToken);
  await call('POST', `/rides/${ride.id}/start`, { pin: ride.startPin }, dv.accessToken);
  ok(true, 'photo du chargement prise : départ autorisé');
  e = await fails(() => call('POST', `/rides/${ride.id}/complete`, { deliveryCode: ride.deliveryCode }, dv.accessToken));
  ok(e && code(e) === 'PROOF_REQUIRED', 'fin refusée sans photo de livraison');
  await proof(ride.id, 'dropoff', dv.accessToken);
  e = await fails(() => call('POST', `/rides/${ride.id}/complete`, { deliveryCode: ride.deliveryCode === '0000' ? '1111' : '0000' }, dv.accessToken));
  ok(e && e.status === 400, 'mauvais code de livraison refusé');
  ds.emit('driver:location', { lat: trip.dropoffLat, lng: trip.dropoffLng });
  await new Promise((r) => setTimeout(r, 300));
  const done = await call('POST', `/rides/${ride.id}/complete`, { deliveryCode: ride.deliveryCode }, dv.accessToken);
  ok(done.status === 'completed' && done.finalFare >= ride.estimatedFare && done.finalFare >= 14000, `déménagement terminé : ${done.finalFare} XOF, suppléments conservés au prix final`);
  const pv = await call('GET', `/rides/${ride.id}`, null, pax.accessToken);
  ok(pv.proofPhotos.length === 2 && pv.proofPhotos.every((p) => p.url.includes('sig=')) && pv.cargo.helpers === 2, 'le client consulte les deux photos (liens signés) et le détail du chargement');
  ds.close();

  // ---------- 5) fret planifié à l'avance
  const in20 = new Date(Date.now() + 20 * 86400_000).toISOString();
  const sched = await call('POST', '/rides', { ...trip, serviceType: 'freight', vehicleClassCode: 'semi_remorque', paymentMethod: 'cash', scheduledAt: in20, cargo: { description: 'Conteneur 40 pieds', weightKg: 25000, cargoType: 'conteneur' } }, pax.accessToken);
  ok(sched.status === 'scheduled', 'fret réservé 20 jours à l’avance (jusqu’à 30 jours pour les transports lourds)');
  e = await fails(() => call('POST', '/rides', { ...trip, serviceType: 'freight', vehicleClassCode: 'semi_remorque', paymentMethod: 'cash', scheduledAt: new Date(Date.now() + 40 * 86400_000).toISOString(), cargo: { description: 'Conteneur', weightKg: 25000 } }, pax.accessToken));
  ok(e && e.status === 400, 'au-delà de 30 jours : refusé');
  await call('POST', `/rides/${sched.id}/cancel`, { reason: 'test' }, pax.accessToken);

  // ---------- 6) option de la marque
  await call('PATCH', `/admin/tenants/${tenant.id}`, { features: { ...tenant.features, moving: false } }, admin.accessToken);
  e = await fails(() => call('POST', '/rides', { ...trip, serviceType: 'moving', vehicleClassCode: 'fourgon', paymentMethod: 'cash', cargo: moving }, pax.accessToken));
  ok(e && e.status === 400, 'déménagement désactivé pour la marque : refusé');
  await call('PATCH', `/admin/tenants/${tenant.id}`, { features: { ...tenant.features, moving: true, freight: true } }, admin.accessToken);
  const cfg = await call('GET', `/public/tenants/${TENANT}/config`);
  ok(cfg.features.moving && cfg.features.freight, 'configuration publique : déménagement et fret annoncés aux apps');

  console.log(`\n${n} vérifications « logistique » réussies`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

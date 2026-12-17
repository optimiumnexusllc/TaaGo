/* Non-régression de l'audit (sécurité, logique, interfaces) :
 * cloisonnement entre marques, champs protégés, plafonds de l'équipe, retraits chauffeurs (validation,
 * refus de l'opérateur, demandes simultanées), codes à 4 chiffres bloqués après 5 erreurs, historique
 * sans secrets, iPayMoney (montant vérifié, rejeu, statut intermédiaire), simulateur cantonné à ses
 * propres paiements, liens de vente, sonde de santé sans détail interne.
 * Lancer avec PAYMENTS_MOCK=true (voir scripts/test-all.sh).
 */
const { Client } = require('pg');
const { io } = require('socket.io-client');
const API = process.env.API_URL || 'http://localhost:3000';
const TENANT = process.env.SMOKE_TENANT || 'taago-ml';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@taago.local';
let n = 0;
const ok = (c, m) => { if (!c) { console.error('✗ ' + m); process.exit(1); } n++; console.log('✓ ' + m); };
async function call(method, p, body, token, tenant = TENANT, headers = {}) {
  const r = await fetch(`${API}/api/v1${p}`, { method, headers: { 'Content-Type': 'application/json', 'X-Tenant': tenant, ...(token && { Authorization: `Bearer ${token}` }), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw Object.assign(new Error(`${method} ${p} → ${r.status} ${t}`), { status: r.status, body: t });
  return t ? JSON.parse(t) : null;
}
const fails = async (f) => { try { await f(); return null; } catch (e) { return e; } };
const login = async (phone, app) => { await call('POST', '/auth/otp/request', { phone, app }); return call('POST', '/auth/otp/verify', { phone, code: '123456', app }); };
const sock = (token) => new Promise((r) => { const s = io(`${API}/rt`, { auth: { token }, transports: ['websocket'] }); s.on('connect', () => r(s)); });
const waitFor = (s, ev, ms = 20000) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout ' + ev)), ms); s.once(ev, (d) => { clearTimeout(t); res(d); }); });

(async () => {
  const sfx = String(Date.now()).slice(-6);
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  let e;
  const superadmin = (await call('POST', '/auth/admin/login', { email: ADMIN_EMAIL, password: 'ChangezMoi2026!' })).accessToken;
  const tenants = await call('GET', '/admin/tenants', null, superadmin);
  const ml = tenants.find((t) => t.slug === TENANT);
  const other = tenants.find((t) => t.slug !== TENANT);
  const cfg = await call('GET', `/public/tenants/${TENANT}/config`);
  const P = cfg.phonePrefix === '+227' ? ['9', '8'] : ['7', '6'];
  const local = (h) => `${h}${sfx}`;
  const pw = 'MotDePasseSolide2026!';

  // ---------- comptes de l'équipe
  await call('POST', '/admin/staff', { email: `admin.${sfx}@audit.test`, password: pw, role: 'admin', tenantId: ml.id }, superadmin);
  e = await fails(() => call('POST', '/admin/staff', { email: `ADMIN.${sfx}@audit.test`, password: pw, role: 'support', tenantId: ml.id }, superadmin));
  ok(e && e.status === 400 && /déjà utilisée/.test(e.body), 'adresse e-mail du back-office unique (sans tenir compte des majuscules)');
  await call('POST', '/admin/staff', { email: `autre.${sfx}@audit.test`, password: pw, role: 'admin', tenantId: other.id }, superadmin);
  const mlAdmin = (await call('POST', '/auth/admin/login', { email: `admin.${sfx}@audit.test`, password: pw })).accessToken;
  const otherAdmin = (await call('POST', '/auth/admin/login', { email: `autre.${sfx}@audit.test`, password: pw })).accessToken;

  // ---------- cloisonnement entre marques
  const mlCity = cfg.cities[0];
  const created = await call('POST', '/admin/cities', { id: mlCity.id, name: `Piratée ${sfx}`, centerLat: 0, centerLng: 0, radiusKm: 1 }, otherAdmin);
  const after = await call('GET', `/public/tenants/${TENANT}/config`);
  ok(created.id !== mlCity.id && after.cities.find((c) => c.id === mlCity.id)?.name === mlCity.name, 'création avec l’identifiant d’une autre marque : nouvelle ligne, l’autre marque est intacte');
  const ov = await call('GET', `/admin/payment-settings?tenantId=${ml.id}`, null, otherAdmin);
  ok(ov.tenant.id === other.id, 'moyens de paiement : un admin ne voit que sa propre marque');
  e = await fails(() => call('POST', '/admin/v9/scheduler/run', null, mlAdmin));
  ok(e && e.status === 403, 'planificateur réservé au super-administrateur');
  const before = (await call('GET', '/admin/tenants', null, mlAdmin))[0].paymentProviders;
  await call('PATCH', `/admin/tenants/${ml.id}`, { paymentProviders: [{ method: 'wave', provider: 'mock', enabled: true }], commissionBps: 1, supportEmail: `support.${sfx}@audit.test` }, mlAdmin);
  const t2 = (await call('GET', '/admin/tenants', null, mlAdmin))[0];
  ok(JSON.stringify(t2.paymentProviders) === JSON.stringify(before) && t2.commissionBps === ml.commissionBps && t2.supportEmail === `support.${sfx}@audit.test`, 'modification de marque : moyens de paiement et commission ignorés, champs autorisés appliqués');
  const dep = (await db.query(`select id from departures where "tenantId" = $1 and status in ('scheduled','boarding') limit 1`, [ml.id])).rows[0];
  if (dep) {
    e = await fails(() => call('POST', `/departures/${dep.id}/status`, { status: 'cancelled' }, otherAdmin));
    ok(e && e.status === 403, 'départ de car d’une autre marque : annulation refusée');
  }

  // outils partenaires : code de parc et prospects d'une autre marque
  const auditFleet = await call('POST', '/admin/fleets', { name: `Parc audit ${sfx}`, tenantId: ml.id }, superadmin);
  e = await fails(() => call('POST', `/admin/fleets/${auditFleet.id}/invite-code`, null, otherAdmin));
  ok(e && e.status === 403, 'code d’invitation du parc d’une autre marque : renouvellement refusé');
  await call('POST', '/admin/prospects/import', { items: [{ kind: 'merchant', businessName: `Prospect audit ${sfx}`, phone: local(P[0] + '9') }] }, mlAdmin);
  const auditProspect = (await call('GET', `/admin/prospects?q=${encodeURIComponent('audit ' + sfx)}`, null, mlAdmin)).items[0];
  e = await fails(() => call('DELETE', `/admin/prospects/${auditProspect.id}`, null, otherAdmin));
  ok(e && e.status === 403, 'prospect d’une autre marque : suppression refusée');

  // ---------- chauffeur, retraits
  const d = await login(local(P[0] + '1'), 'driver');
  await call('PATCH', '/driver/me', { firstName: 'Audit', vehicleClassCodes: ['moto'], vehicleMake: 'Haojue', vehicleModel: 'HJ', vehiclePlate: `AD-${sfx}`, licenseNumber: `AD-${sfx}`, licenseCategory: 'A,B', payoutPhone: local(P[0] + '1'), payoutMethod: ml.paymentProviders.find((p) => p.enabled && p.method !== 'cash').method }, d.accessToken);
  e = await fails(() => call('POST', `/admin/drivers/${d.driver.id}/wallet`, { amount: 60000, type: 'topup', note: 'test' }, otherAdmin));
  ok(e && e.status === 403, 'portefeuille d’un chauffeur d’une autre marque : refusé');
  e = await fails(() => call('POST', `/admin/drivers/${d.driver.id}/wallet`, { amount: 60000, type: 'topup', note: 'test' }, mlAdmin));
  ok(e && e.status === 403, 'crédit manuel plafonné pour un admin de marque');
  await call('POST', `/admin/drivers/${d.driver.id}/wallet`, { amount: 5000, type: 'topup', note: 'Recette' }, mlAdmin);
  e = await fails(() => call('POST', '/driver/wallet/payout', { amount: 1000 }, d.accessToken));
  ok(e && e.status === 403, 'retrait refusé à un chauffeur non validé');
  await call('POST', `/admin/drivers/${d.driver.id}/status`, { status: 'approved' }, superadmin);
  e = await fails(() => call('POST', '/driver/wallet/payout', { amount: 999999 }, d.accessToken));
  ok(e && e.status === 400, 'retrait supérieur au solde refusé');
  const okPay = await call('POST', '/driver/wallet/payout', { amount: 1000 }, d.accessToken);
  ok(okPay.status === 'succeeded', 'retrait envoyé');
  const ko = await call('POST', '/driver/wallet/payout', { amount: 1666 }, d.accessToken);
  let w = await call('GET', '/driver/wallet', null, d.accessToken);
  ok(ko.status === 'failed' && w.balance === 4000, 'refus de l’opérateur : montant recrédité aussitôt');
  // cinq demandes simultanées du solde entier : une seule passe, jamais de solde négatif ni de retrait fantôme
  const burst = await Promise.all(Array.from({ length: 5 }, () => fails(() => call('POST', '/driver/wallet/payout', { amount: 4000 }, d.accessToken))));
  w = await call('GET', '/driver/wallet', null, d.accessToken);
  const ghosts = (await db.query(`select count(*)::int n from payments p join drivers dr on dr."userId" = p."userId" where dr.id = $1 and p.purpose = 'driver_payout' and p.amount = 4000`, [d.driver.id])).rows[0].n;
  ok(burst.filter((x) => !x).length === 1 && w.balance === 0 && ghosts === 1, 'retraits simultanés : un seul accepté, aucun retrait fantôme');

  // ---------- course : codes bloqués, historique sans secrets
  const ds = await sock(d.accessToken);
  const [L0, L1] = await call('GET', '/landmarks', null, d.accessToken);
  await call('POST', '/driver/online', { lat: L0.lat + 0.0005, lng: L0.lng }, d.accessToken);
  const pax = await login(local(P[1] + '1'), 'passenger');
  const offer = waitFor(ds, 'ride:offer');
  const ride = await call('POST', '/rides', { pickupLat: L0.lat, pickupLng: L0.lng, dropoffLat: L1.lat, dropoffLng: L1.lng, vehicleClassCode: 'moto', paymentMethod: 'cash' }, pax.accessToken);
  await offer;
  await call('POST', `/rides/${ride.id}/accept`, null, d.accessToken);
  await call('POST', `/rides/${ride.id}/arrived`, null, d.accessToken);
  for (let i = 0; i < 5; i++) await fails(() => call('POST', `/rides/${ride.id}/start`, { pin: '0000' === ride.startPin ? '1111' : '0000' }, d.accessToken));
  e = await fails(() => call('POST', `/rides/${ride.id}/start`, { pin: ride.startPin }, d.accessToken));
  ok(e && /CODE_LOCKED/.test(e.body), 'code de démarrage : bloqué après 5 erreurs, même avec le bon code ensuite');
  const hist = await call('GET', '/rides/history', null, d.accessToken);
  const h = hist.find((x) => x.id === ride.id);
  ok(h && h.startPin === undefined && h.shareToken === undefined && h.riderPhone === undefined && h.pickupAddress !== undefined, 'historique chauffeur : ni code, ni jeton de suivi, ni numéro');
  const ph = (await call('GET', '/rides/history', null, pax.accessToken)).find((x) => x.id === ride.id);
  ok(ph && ph.commission === undefined && ph.driverEarning === undefined && ph.flags === undefined && ph.estimatedFare > 0, 'historique passager : sans les montants internes');
  await call('POST', `/admin/rides/${ride.id}/cancel`, { reason: 'audit' }, superadmin).catch(() => undefined);
  ds.close();

  // ---------- iPayMoney : montant vérifié, rejeu sans double crédit, statut intermédiaire ignoré
  // connexion iPayMoney de test ; si la marque en a déjà une (réutilisée par d'autres moyens), elle est restaurée à la fin
  const prevConn = (await db.query(`select * from payment_connections where "tenantId" = $1 and provider = 'ipaymoney'`, [ml.id])).rows[0];
  if (prevConn) await db.query('delete from payment_connections where id = $1', [prevConn.id]);
  await call('PUT', `/admin/payment-settings/connections/ipaymoney?tenantId=${ml.id}`, { mode: 'test', values: { publicKey: 'pk_audit', secretKey: `sk_audit_${sfx}` } }, superadmin);
  const mkPay = async (amount) => {
    const ref = `AUDIT-${sfx}-${Math.random().toString(36).slice(2, 8)}`;
    await db.query(`insert into payments ("tenantId","userId",purpose,method,provider,amount,currency,status,reference,raw) values ($1,$2,'driver_topup','orange_money','ipaymoney',$3,'XOF','pending',$4,'{}')`, [ml.id, d.user.id, amount, ref]);
    return ref;
  };
  const hook = (ref, data, secret = `sk_audit_${sfx}`) => fetch(`${API}/api/v1/payments/webhook/ipaymoney/t/${ml.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-ipaymoney-secret': secret }, body: JSON.stringify({ data: { external_reference: ref, reference: `ip-${ref}`, ...data } }) });
  const status = async (ref) => (await db.query('select status, raw from payments where reference = $1', [ref])).rows[0];
  const bal = async () => (await call('GET', '/driver/wallet', null, d.accessToken)).balance;
  const r1 = await mkPay(5000);
  ok((await hook(r1, { status: 'succeeded' }, 'sk_faux')).status === 400, 'iPayMoney : webhook avec un autre secret rejeté');
  await hook(r1, { status: 'pending' });
  ok((await status(r1)).status === 'pending', 'iPayMoney : statut intermédiaire ignoré (le paiement reste en attente)');
  const b0 = await bal();
  await hook(r1, { status: 'succeeded' });
  const s1 = await status(r1);
  ok(s1.status === 'processing' && s1.raw.needsReview && (await bal()) === b0, 'iPayMoney : succès sans montant annoncé → « À vérifier », rien de crédité');
  const todo = await call('GET', `/admin/payment-settings/to-verify?tenantId=${ml.id}`, null, superadmin);
  ok(todo.some((x) => x.reference === r1 && x.needsReview), 'listé dans « À vérifier » avec le motif');
  const r2 = await mkPay(5000);
  await hook(r2, { status: 'succeeded', amount: 100 });
  ok((await status(r2)).status === 'processing' && (await bal()) === b0, 'iPayMoney : montant annoncé inférieur → « À vérifier », rien de crédité');
  const r3 = await mkPay(3000);
  await hook(r3, { status: 'succeeded', amount: 3000, currency: 'XOF' });
  await hook(r3, { status: 'succeeded', amount: 3000, currency: 'XOF' });
  ok((await status(r3)).status === 'succeeded' && (await bal()) === b0 + 3000, 'iPayMoney : montant complet crédité une seule fois malgré le rejeu');

  // ---------- simulateur, liens de vente, sonde
  const r4 = await mkPay(2000);
  ok((await fetch(`${API}/api/v1/payments/mock/${r4}/confirm`, { method: 'POST' })).status === 404 && (await status(r4)).status === 'pending', 'simulateur : ne confirme jamais le paiement d’un vrai fournisseur');
  const shop = await login(local(P[1] + '2'), 'passenger');
  const link = await call('POST', '/me/sale-links', { title: 'Pagne', price: 5000, pickupLat: L0.lat, pickupLng: L0.lng }, shop.accessToken).catch((x) => x);
  if (link.id) {
    const off = await call('PATCH', `/me/sale-links/${link.id}`, { active: false }, shop.accessToken);
    ok(off.active === false, 'lien de vente désactivable seul (comme le fait l’app)');
    e = await fails(() => call('PATCH', `/me/sale-links/${link.id}`, { imageUrl: 'javascript:alert(1)' }, shop.accessToken));
    ok(e && e.status === 400, 'image de lien de vente : https uniquement');
  }
  e = await fails(() => call('PUT', '/driver/documents', { documents: [{ type: 'id_card', url: 'javascript:alert(document.cookie)' }] }, d.accessToken));
  ok(e && e.status === 400, 'document chauffeur : lien javascript: refusé');
  const sel = (await db.query(`select id from selfie_checks where "tenantId" = $1 limit 1`, [ml.id]).catch(() => ({ rows: [] }))).rows[0];
  if (sel) {
    e = await fails(() => call('POST', `/admin/selfies/${sel.id}`, {}, superadmin));
    ok(e && e.status === 400, 'selfie : un corps vide ne valide jamais');
  }
  const health = await (await fetch(`${API}/health/ready`)).json();
  ok(health.status === 'ok' && !JSON.stringify(health).includes('password'), 'sonde de santé sans détail interne');
  const audit = (await db.query(`select count(*)::int n from audit_logs where "actorId" = (select id from users where email = $1) and action like 'admin.%'`, [`admin.${sfx}@audit.test`])).rows[0].n;
  ok(audit >= 2, `journal d’audit : chaque modification de l’équipe est tracée (${audit})`);

  await db.query(`delete from payment_connections where "tenantId" = $1 and provider = 'ipaymoney'`, [ml.id]);
  if (prevConn) {
    const cols = Object.keys(prevConn);
    const val = (v) => (v !== null && typeof v === 'object' && !(v instanceof Date) ? JSON.stringify(v) : v);
    await db.query(`insert into payment_connections (${cols.map((k) => `"${k}"`).join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, cols.map((k) => val(prevConn[k])));
  }
  // compte d'examen des boutiques (STORE_REVIEW_ACCOUNTS) : code fixe pour ce numéro seulement
  await call('POST', '/auth/otp/request', { phone: '+22370000099', app: 'passenger' });
  const reviewer = await call('POST', '/auth/otp/verify', { phone: '+22370000099', code: '482915', app: 'passenger' });
  const stranger = `+2237${String(Date.now()).slice(-7)}`;
  await call('POST', '/auth/otp/request', { phone: stranger, app: 'passenger' });
  const wrong = await fails(() => call('POST', '/auth/otp/verify', { phone: stranger, code: '482915', app: 'passenger' }));
  ok(!!reviewer.accessToken && wrong?.status === 401, 'compte d’examen Apple/Google : code fixe accepté pour son numéro seulement');
  const again = await fails(() => call('POST', '/auth/otp/request', { phone: '+22370000099', app: 'passenger' }));
  ok(again?.status === 400, 'compte d’examen : les limites de demandes de code s’appliquent toujours');
  // côté chauffeur : connexion possible, mais aucun retrait d'argent réel
  await new Promise((r) => setTimeout(r, 46_000)); // délai entre deux demandes de code pour un même numéro
  await call('POST', '/auth/otp/request', { phone: '+22370000099', app: 'driver' });
  const reviewDriver = await call('POST', '/auth/otp/verify', { phone: '+22370000099', code: '482915', app: 'driver' });
  const payout = await fails(() => call('POST', '/driver/wallet/payout', { amount: 1000 }, reviewDriver.accessToken));
  ok(payout?.status === 403 && /examen/.test(payout.body), 'compte d’examen chauffeur : retrait refusé');

  // racine de l'API : répond 200 (supervision, navigateur) sans rien exposer de sensible
  const root = await fetch(`${API}/`);
  const rootBody = await root.text();
  ok(root.status === 200 && /en ligne/.test(rootBody) && !/(password|secret|DATABASE|tenant)/i.test(rootBody), 'racine de l’API : 200, sans détail sensible');
  await db.end();
  console.log(`\n${n} vérifications « audit » réussies`);
  process.exit(0);
})().catch((err) => { console.error('✗', err.message); process.exit(1); });

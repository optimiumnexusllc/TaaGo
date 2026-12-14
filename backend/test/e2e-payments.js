/* Tests du paramétrage des paiements (back-office « Moyens de paiement ») :
 * connexions par marque avec secrets chiffrés et masqués, test de connexion, webhook signé
 * vérifié avec les identifiants de la marque, moyens proposés (fournisseur, secours, montants),
 * paiement par code marchand de bout en bout (page, référence déclarée une seule fois,
 * validation et refus par l'équipe), bascule sur le fournisseur de secours, santé.
 * S'adapte au pays de la marque testée (Mali ou Niger). Lancer avec PAYMENTS_MOCK=true.
 */
const crypto = require('crypto');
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

(async () => {
  const sfx = String(Date.now()).slice(-6);
  let e;
  const admin = (await call('POST', '/auth/admin/login', { email: ADMIN_EMAIL, password: 'ChangezMoi2026!' })).accessToken;
  const tenant = (await call('GET', '/admin/tenants', null, admin)).find((t) => t.slug === TENANT);
  const q = `?tenantId=${tenant.id}`;
  const NE = tenant.countryCode === 'NE';
  const P = NE ? ['9', '8'] : ['7', '6'];
  const local = (h) => `${h}${sfx}`;
  // moyen sans API servi par code marchand, et moyen « autre opérateur » du pays
  const manualMethod = NE ? 'zamani_cash' : 'sama_money';
  const otherMethod = 'moov_money';
  const original = tenant.paymentProviders;

  // ---------- catalogue par pays
  e = await fails(() => call('GET', '/admin/payment-settings', null, admin));
  ok(e && e.status === 400, 'super-admin : la marque doit être choisie');
  let ov = await call('GET', `/admin/payment-settings${q}`, null, admin);
  ok(ov.countryMethods.some((m) => m.method === manualMethod) && ov.countryMethods.some((m) => m.method === 'wave'), `moyens du ${ov.tenant.country} proposés (${ov.countryMethods.map((m) => m.method).join(', ')})`);
  const prov = (id) => ov.providers.find((p) => p.id === id);
  ok(prov('orange_money') && prov('wave') && prov('moneroo') && prov('fedapay') && prov('paydunya') && prov('ipaymoney') && prov('merchant_code'), 'catalogue : opérateurs directs, agrégateurs et code marchand');
  if (NE) ok(prov('ipaymoney').methodsHere.includes('zamani_cash') && prov('moneroo').methodsHere.includes('airtel_money') && !prov('cinetpay').methodsHere.length, 'Niger : iPayMoney couvre Zamani Cash, Moneroo Airtel Money ; CinetPay absent');
  else ok(prov('cinetpay').methodsHere.includes('moov_money') && prov('moneroo').methodsHere.includes('moov_money') && !prov('ipaymoney').methodsHere.length, 'Mali : Moov Money via CinetPay ou Moneroo ; iPayMoney absent');
  ok(prov('moneroo').webhookUrl.endsWith(`/payments/webhook/moneroo/t/${tenant.id}`), 'URL de notification propre à la marque');

  // ---------- connexion avec secrets
  e = await fails(() => call('PUT', `/admin/payment-settings/connections/moneroo${q}`, { mode: 'test', values: { secretKey: 'sk_test_x' } }, admin));
  ok(e && e.status === 400 && /renseigner/.test(e.body), 'champ obligatoire manquant : refusé');
  const SECRET = `sk_test_secret_${sfx}ABCD`;
  const WH = `whsec_${sfx}_9876`;
  let c = await call('PUT', `/admin/payment-settings/connections/moneroo${q}`, { mode: 'test', values: { secretKey: SECRET, webhookSecret: WH } }, admin);
  ok(c.fields.secretKey.set && c.fields.secretKey.hint === '••••ABCD' && !JSON.stringify(c).includes(SECRET), 'secret enregistré, renvoyé masqué (4 derniers caractères)');
  c = await call('PUT', `/admin/payment-settings/connections/moneroo${q}`, { mode: 'live', values: { secretKey: '' } }, admin);
  ok(c.mode === 'live' && c.fields.secretKey.hint === '••••ABCD', 'champ secret laissé vide : valeur conservée ; passage en production');
  ov = await call('GET', `/admin/payment-settings${q}`, null, admin);
  ok(!JSON.stringify(ov).includes(SECRET) && !JSON.stringify(ov).includes(WH), 'aucun secret dans la vue du back-office');
  e = await fails(() => call('PUT', `/admin/payment-settings/connections/moneroo${q}`, { values: { baseUrl: 'http://evil.test' } }, admin));
  ok(e && e.status === 400, 'URL d’API non HTTPS refusée');

  // ---------- webhook signé avec le secret de la marque
  const raw = JSON.stringify({ event: 'payment.success', data: { id: `py_${sfx}`, metadata: { reference: `INCONNU-${sfx}` } } });
  const post = (sig) => fetch(`${API}/api/v1/payments/webhook/moneroo/t/${tenant.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Moneroo-Signature': sig }, body: raw });
  ok((await post(crypto.createHmac('sha256', 'mauvais').update(raw).digest('hex'))).status === 400, 'webhook signé avec un autre secret : rejeté');
  ok((await post(crypto.createHmac('sha256', WH).update(raw).digest('hex'))).status === 404, 'webhook signé avec le secret déchiffré de la marque : accepté (paiement inconnu → 404)');

  // ---------- test de connexion (clé factice : refusée ou fournisseur injoignable depuis le banc de test)
  const t1 = await call('POST', `/admin/payment-settings/connections/moneroo/test${q}`, null, admin);
  ok(typeof t1.ok === 'boolean' && t1.message, `test de connexion exécuté (${t1.ok ? 'accepté' : 'refusé'} : ${t1.message.slice(0, 60)})`);
  ov = await call('GET', `/admin/payment-settings${q}`, null, admin);
  ok(ov.connections.find((x) => x.provider === 'moneroo').lastTestOk === t1.ok, 'résultat du test mémorisé');

  // ---------- code marchand
  const numbers = NE ? { zamani_cash: '90 11 22 33', moov_money: '96 44 55 66' } : { sama_money: '70 11 22 33', moov_money: '66 44 55 66' };
  e = await fails(() => call('PUT', `/admin/payment-settings/connections/merchant_code${q}`, { values: { instructions: 'x' } }, admin));
  ok(e && e.status === 400, 'code marchand sans aucun numéro : refusé');
  await call('PUT', `/admin/payment-settings/connections/merchant_code${q}`, { mode: 'live', values: { ...numbers, instructions: 'Choisissez « Paiement marchand » dans le menu.' } }, admin);
  ok((await call('POST', `/admin/payment-settings/connections/merchant_code/test${q}`, null, admin)).ok, 'code marchand : test sans appel réseau');

  // ---------- moyens proposés
  const methods = [
    ...original.filter((m) => m.method !== manualMethod && m.method !== 'wave'),
    { method: manualMethod, provider: 'merchant_code', enabled: true, label: NE ? 'Zamani Cash' : 'Sama Money', minAmount: 500, maxAmount: 50000 },
    // pas de numéro Wave au code marchand : le principal échoue, le secours prend le relais
    { method: 'wave', provider: 'merchant_code', fallbackProvider: 'wave', enabled: true, label: 'Wave' },
  ];
  e = await fails(() => call('PUT', `/admin/payment-settings/methods${q}`, { methods: methods.map((m) => (m.method === 'wave' ? { ...m, fallbackProvider: 'merchant_code' } : m)) }, admin));
  ok(e && e.status === 400 && /secours/.test(e.body), 'secours identique au principal : refusé');
  e = await fails(() => call('PUT', `/admin/payment-settings/methods${q}`, { methods: [...methods, { method: 'mpesa', provider: 'inconnu', enabled: true }] }, admin));
  ok(e && e.status === 400, 'fournisseur inconnu : refusé');
  e = await fails(() => call('PUT', `/admin/payment-settings/methods${q}`, { methods: methods.map((m) => (m.method === manualMethod ? { ...m, minAmount: 9000, maxAmount: 100 } : m)) }, admin));
  ok(e && e.status === 400, 'minimum supérieur au maximum : refusé');
  const saved = await call('PUT', `/admin/payment-settings/methods${q}`, { methods: [...methods, { method: 'mtn_momo', provider: 'paydunya', enabled: false }] }, admin);
  ok(saved.warnings.some((w) => /PayDunya n'annonce pas MTN MoMo/.test(w)), 'couverture non annoncée : avertissement, pas de blocage');
  const cfg = await call('GET', `/public/tenants/${TENANT}/config`);
  const pm = cfg.paymentMethods.find((m) => m.method === manualMethod);
  ok(pm && pm.minAmount === 500 && pm.maxAmount === 50000 && !cfg.paymentMethods.some((m) => m.method === 'mtn_momo'), 'apps : moyen activé avec ses montants, moyen désactivé masqué');

  // ---------- paiement par code marchand de bout en bout
  const d = await login(local(P[0] + '7'), 'driver');
  e = await fails(() => call('POST', '/driver/wallet/topup', { amount: 300, method: manualMethod }, d.accessToken));
  ok(e && e.status === 400 && /minimum/.test(e.body), 'montant sous le minimum : refusé avant tout appel');
  const w0 = (await call('GET', '/driver/wallet', null, d.accessToken)).balance;
  const pay = await call('POST', '/driver/wallet/topup', { amount: 2500, method: manualMethod }, d.accessToken);
  ok(pay.provider === 'merchant_code' && pay.status === 'pending' && pay.checkoutUrl.endsWith(`/payments/pay/${pay.reference}`), 'recharge par code marchand : page de paiement créée');
  let html = await (await fetch(pay.checkoutUrl)).text();
  ok(html.includes(numbers[manualMethod]) && html.includes('Référence de la transaction') && html.includes('Paiement marchand'), 'page : numéro marchand, consignes et formulaire de référence');
  ok((await fetch(`${API}/api/v1/payments/pay/INCONNU-${sfx}`)).status === 404, 'page d’un paiement inconnu : 404');
  e = await fails(() => call('POST', `/payments/pay/${pay.reference}/declare`, { txId: 'x' }));
  ok(e && e.status === 400, 'référence trop courte : refusée');
  const TX = `MP${sfx}.A1`;
  // formulaire HTML (navigateur) : redirection vers la page, qui affiche « vérification en cours »
  const form = await fetch(`${API}/api/v1/payments/pay/${pay.reference}/declare`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `txId=${encodeURIComponent(TX.toLowerCase())}&phone=${local(P[0] + '7')}`, redirect: 'manual' });
  ok(form.status === 303, 'formulaire envoyé : redirection vers la page de paiement');
  html = await (await fetch(pay.checkoutUrl)).text();
  ok(html.includes('vérifie le paiement') && html.includes(TX), 'page : référence reçue (normalisée), vérification en cours');
  const pay2 = await call('POST', '/driver/wallet/topup', { amount: 3000, method: manualMethod }, d.accessToken);
  e = await fails(() => call('POST', `/payments/pay/${pay2.reference}/declare`, { txId: TX }));
  ok(e && e.status === 400 && /déjà été utilisée/.test(e.body), 'même référence pour un second paiement : refusée');
  const todo = await call('GET', `/admin/payment-settings/to-verify${q}`, null, admin);
  const item = todo.find((x) => x.reference === pay.reference);
  ok(item && item.declaredTxId === TX && item.payer?.phone, 'liste « À vérifier » : référence déclarée et payeur');
  e = await fails(() => call('POST', `/admin/payment-settings/payments/${pay2.id}/review${q}`, { approve: false }, admin));
  ok(e && e.status === 400, 'refus sans motif : refusé');
  const okd = await call('POST', `/admin/payment-settings/payments/${item.id}/review${q}`, { approve: true }, admin);
  ok(okd.status === 'succeeded', 'paiement validé par l’équipe');
  const w1 = (await call('GET', '/driver/wallet', null, d.accessToken)).balance;
  ok(w1 === w0 + 2500, `portefeuille du chauffeur crédité (${w0} → ${w1})`);
  e = await fails(() => call('POST', `/admin/payment-settings/payments/${item.id}/review${q}`, { approve: true }, admin));
  ok(e && e.status === 400, 'double validation impossible');
  const ko = await call('POST', `/admin/payment-settings/payments/${pay2.id}/review${q}`, { approve: false, note: 'Aucun paiement reçu sur le relevé' }, admin);
  ok(ko.status === 'failed' && /relevé/.test(ko.failureReason), 'paiement refusé avec motif');

  // ---------- bascule sur le secours
  const fb = await call('POST', '/driver/wallet/topup', { amount: 1500, method: 'wave' }, d.accessToken);
  ok(fb.provider !== 'merchant_code' && fb.raw?.fallbackFrom?.includes('merchant_code') && fb.status === 'pending', `principal sans numéro Wave : bascule sur le secours (${fb.provider})`);

  // ---------- santé
  const h = await call('GET', `/admin/payment-settings/health${q}`, null, admin);
  const row = h.rows.find((r) => r.provider === 'merchant_code' && r.method === manualMethod);
  ok(row && row.succeeded >= 1 && row.failed >= 1 && row.volume >= 2500 && typeof row.successRate === 'number', `santé : réussis, refusés, volume, taux (${row?.successRate} %)`);
  ok(h.fallbackCount >= 1 && h.reasons.some((r) => /relevé/.test(r.reason)), 'santé : bascules comptées, motifs de refus');

  // ---------- suppression et remise en état
  e = await fails(() => call('DELETE', `/admin/payment-settings/connections/merchant_code${q}`, null, admin));
  ok(e && e.status === 400 && /changez d'abord/.test(e.body), 'connexion utilisée par un moyen actif : suppression refusée');
  // Sama Money, Coris Money et Wizall passent par le code marchand, d'autres par Moneroo en secours :
  // on les détache le temps de supprimer les connexions de test, puis on rétablit les moyens d'origine
  const tmp = ['moneroo', 'merchant_code'];
  const detached = original.map((m) => (tmp.includes(m.provider) ? { ...m, enabled: false, fallbackProvider: null } : tmp.includes(m.fallbackProvider) ? { ...m, fallbackProvider: null } : m));
  await call('PUT', `/admin/payment-settings/methods${q}`, { methods: detached }, admin);
  await call('DELETE', `/admin/payment-settings/connections/merchant_code${q}`, null, admin);
  await call('DELETE', `/admin/payment-settings/connections/moneroo${q}`, null, admin);
  await call('PUT', `/admin/payment-settings/methods${q}`, { methods: original }, admin);
  ov = await call('GET', `/admin/payment-settings${q}`, null, admin);
  ok(!ov.connections.some((x) => ['moneroo', 'merchant_code'].includes(x.provider)), 'connexions supprimées, moyens d’origine rétablis');
  console.log(`\n${n} vérifications « paramétrage des paiements » réussies`);
  process.exit(0);
})().catch((err) => { console.error('✗', err.message); process.exit(1); });

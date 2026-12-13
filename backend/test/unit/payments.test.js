/* Tests unitaires des connecteurs de paiement (sans API ni base) : signatures des webhooks,
 * correspondance des statuts, contrôles de montant et de devise, échappement des pages
 * hébergées, chiffrement des identifiants. Lancer après `npm run build` : node --test test/unit
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const P = (f) => require(`../../dist/modules/payments/providers/${f}`);
const { WaveProvider } = P('wave.provider');
const { MonerooProvider } = P('moneroo.provider');
const { PayDunyaProvider } = P('paydunya.provider');
const { IPayMoneyProvider } = P('ipaymoney.provider');
const { FedaPayProvider } = P('fedapay.provider');
const { CinetPayProvider } = P('cinetpay.provider');
const { OrangeMoneyProvider } = P('orange-money.provider');
const { MerchantCodeProvider } = P('merchant-code.provider');
const { esc } = P('provider');

const pay = (o = {}) => ({ reference: 'TAAG-REF-1', amount: 5000, currency: 'XOF', method: 'orange_money', status: 'pending', providerRef: 'prov-1', raw: {}, ...o });
/** fetch simulé : renvoie `body` avec le statut HTTP donné, et mémorise les appels */
function mockFetch(body, status = 200) {
  const calls = [];
  global.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return { ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) };
  };
  return calls;
}
const ctx = (o = {}) => ({ payment: pay(), description: 'Course <Taago>', customer: { phone: '+22376000000' }, countryCode: 'ML', notifyUrl: 'https://api/n', returnUrl: 'https://api/r', ...o });

// ------------------------------------------------------------------ Wave
test('Wave : signature valide acceptée, ancienne ou fausse refusée', async () => {
  const w = new WaveProvider({ apiKey: 'k', webhookSecret: 'whs', baseUrl: 'https://w' });
  const raw = Buffer.from(JSON.stringify({ data: { client_reference: 'TAAG-REF-1' } }));
  const sign = (t, secret = 'whs') => `t=${t},v1=${crypto.createHmac('sha256', secret).update(t + raw.toString()).digest('hex')}`;
  const now = Math.floor(Date.now() / 1000);
  assert.deepEqual(await w.parseWebhook({ 'wave-signature': sign(now) }, raw, JSON.parse(raw)), { reference: 'TAAG-REF-1' });
  assert.equal(await w.parseWebhook({ 'wave-signature': sign(now - 3600) }, raw, JSON.parse(raw)), null);
  assert.equal(await w.parseWebhook({ 'wave-signature': sign(now, 'autre') }, raw, JSON.parse(raw)), null);
  assert.equal(await w.parseWebhook({}, raw, JSON.parse(raw)), null);
});

// ------------------------------------------------------------------ Moneroo
test('Moneroo : HMAC du corps brut, référence ou identifiant du fournisseur', async () => {
  const m = new MonerooProvider({ secretKey: 'sk', webhookSecret: 'whs', baseUrl: 'https://m' });
  const raw = Buffer.from(JSON.stringify({ event: 'payment.success', data: { id: 'py_1', metadata: { reference: 'TAAG-REF-1' } } }));
  const sig = crypto.createHmac('sha256', 'whs').update(raw).digest('hex');
  assert.deepEqual(await m.parseWebhook({ 'x-moneroo-signature': sig }, raw, JSON.parse(raw)), { reference: 'TAAG-REF-1', providerRef: 'py_1' });
  assert.equal(await m.parseWebhook({ 'x-moneroo-signature': sig.replace(/.$/, '0') === sig ? sig.replace(/.$/, '1') : sig.replace(/.$/, '0') }, raw, JSON.parse(raw)), null);
  // corps modifié après signature
  assert.equal(await m.parseWebhook({ 'x-moneroo-signature': sig }, Buffer.from(raw.toString().replace('py_1', 'py_2')), {}), null);
});

test('Moneroo : statut « success » refusé si le montant ou la devise ne correspondent pas', async () => {
  const m = new MonerooProvider({ secretKey: 'sk', webhookSecret: 'w', baseUrl: 'https://m' });
  mockFetch({ data: { status: 'success', amount: 5000, currency: { code: 'XOF' } } });
  assert.equal((await m.checkStatus(pay())).status, 'succeeded');
  mockFetch({ data: { status: 'success', amount: 100, currency: { code: 'XOF' } } });
  assert.equal((await m.checkStatus(pay())).status, 'failed');
  mockFetch({ data: { status: 'success', amount: 5000, currency: { code: 'EUR' } } });
  assert.equal((await m.checkStatus(pay())).status, 'failed');
  mockFetch({ data: { status: 'pending' } });
  assert.equal((await m.checkStatus(pay())).status, 'pending');
  mockFetch({ data: { status: 'cancelled' } });
  assert.equal((await m.checkStatus(pay())).status, 'failed');
});

test('Moneroo : moyen du pays transmis (Moov Money Mali, Airtel Money Niger)', async () => {
  const m = new MonerooProvider({ secretKey: 'sk', webhookSecret: 'w', baseUrl: 'https://m' });
  let calls = mockFetch({ data: { id: 'py', checkout_url: 'https://pay' } });
  await m.initiate(ctx({ payment: pay({ method: 'moov_money' }) }));
  assert.deepEqual(JSON.parse(calls[0].init.body).methods, ['moov_ml']);
  calls = mockFetch({ data: { id: 'py', checkout_url: 'https://pay' } });
  await m.initiate(ctx({ countryCode: 'NE', payment: pay({ method: 'airtel_money' }) }));
  assert.deepEqual(JSON.parse(calls[0].init.body).methods, ['airtel_ne']);
});

// ------------------------------------------------------------------ PayDunya
test('PayDunya : empreinte SHA-512 de la clé principale, en JSON ou en formulaire', async () => {
  const p = new PayDunyaProvider({ masterKey: 'MK', privateKey: 'p', token: 't', baseUrl: 'https://pd' });
  const hash = crypto.createHash('sha512').update('MK').digest('hex');
  assert.deepEqual(await p.parseWebhook({}, Buffer.from(''), { data: { hash, invoice: { token: 'tok' }, custom_data: { reference: 'TAAG-REF-1' } } }), { providerRef: 'tok', reference: 'TAAG-REF-1' });
  const form = Buffer.from(`data%5Bhash%5D=${hash}&data%5Binvoice%5D%5Btoken%5D=tok2`);
  assert.deepEqual(await p.parseWebhook({}, form, {}), { providerRef: 'tok2', reference: undefined });
  assert.equal(await p.parseWebhook({}, Buffer.from(''), { data: { hash: 'faux', invoice: { token: 'tok' } } }), null);
});

test('PayDunya : facture payée mais montant inférieur → refus', async () => {
  const p = new PayDunyaProvider({ masterKey: 'MK', privateKey: 'p', token: 't', baseUrl: 'https://pd' });
  mockFetch({ status: 'completed', invoice: { total_amount: 4999 } });
  assert.equal((await p.checkStatus(pay())).status, 'failed');
  mockFetch({ status: 'completed', invoice: { total_amount: 5000 } });
  assert.equal((await p.checkStatus(pay())).status, 'succeeded');
});

// ------------------------------------------------------------------ iPayMoney
test('iPayMoney : secret comparé à temps constant, statut du webhook', async () => {
  const i = new IPayMoneyProvider({ publicKey: 'pk_x', secretKey: 'sk_secret', publicUrl: 'https://api', mode: 'live' });
  const body = { data: { external_reference: 'TAAG-REF-1', reference: 'ip1', status: 'succeeded' } };
  const m = await i.parseWebhook({ 'x-ipaymoney-secret': 'sk_secret' }, Buffer.from(''), body);
  assert.deepEqual([m.reference, m.providerRef, m.status], ['TAAG-REF-1', 'ip1', 'succeeded']);
  assert.equal(await i.parseWebhook({ 'x-ipaymoney-secret': 'sk_secreT' }, Buffer.from(''), body), null);
  assert.equal(await i.parseWebhook({}, Buffer.from(''), body), null);
  assert.equal((await i.checkStatus(pay({ raw: { webhookStatus: 'succeeded' } }))).status, 'succeeded');
  assert.equal((await i.checkStatus(pay())).status, 'pending');
});

// ------------------------------------------------------------------ FedaPay, CinetPay, Orange
test('FedaPay : approuvé, refusé, montant inférieur', async () => {
  const f = new FedaPayProvider({ secretKey: 'sk', baseUrl: 'https://fp' });
  mockFetch({ 'v1/transaction': { status: 'approved', amount: 5000 } });
  assert.equal((await f.checkStatus(pay())).status, 'succeeded');
  mockFetch({ 'v1/transaction': { status: 'approved', amount: 10 } });
  assert.equal((await f.checkStatus(pay())).status, 'failed');
  mockFetch({ 'v1/transaction': { status: 'declined' } });
  assert.equal((await f.checkStatus(pay())).status, 'failed');
});

test('CinetPay : accepté mais montant ou devise incorrects → refus', async () => {
  const c = new CinetPayProvider({ apiKey: 'k', siteId: 's', baseUrl: 'https://cp' });
  mockFetch({ data: { status: 'ACCEPTED', amount: '5000', currency: 'XOF' } });
  assert.equal((await c.checkStatus(pay())).status, 'succeeded');
  mockFetch({ data: { status: 'ACCEPTED', amount: '500', currency: 'XOF' } });
  assert.equal((await c.checkStatus(pay())).status, 'failed');
  mockFetch({ data: { status: 'ACCEPTED', amount: '5000', currency: 'EUR' } });
  assert.equal((await c.checkStatus(pay())).status, 'failed');
});

test('Orange Money : webhook sans jeton secret ignoré', async () => {
  const o = new OrangeMoneyProvider({ baseUrl: 'https://om', tokenUrl: 'https://t' });
  assert.equal(await o.parseWebhook({}, Buffer.from(''), { order_id: 'X', status: 'SUCCESS' }), null);
  assert.deepEqual(await o.parseWebhook({}, Buffer.from(''), { order_id: 'X', notif_token: 'n' }), { reference: 'X', secret: 'n' });
});

// ------------------------------------------------------------------ code marchand et pages
test('Code marchand : sans numéro pour le moyen, la création échoue', async () => {
  const m = new MerchantCodeProvider({ sama_money: '70 11 22 33', publicUrl: 'https://api' });
  assert.equal((await m.initiate(ctx({ payment: pay({ method: 'wave' }) }))).status, 'failed');
  const r = await m.initiate(ctx({ payment: pay({ method: 'sama_money' }) }));
  assert.equal(r.status, 'pending');
  assert.equal(r.checkoutUrl, 'https://api/api/v1/payments/pay/TAAG-REF-1');
});

test('Pages hébergées : toute valeur insérée est échappée', () => {
  const m = new MerchantCodeProvider({ sama_money: '<img src=x onerror=alert(1)>', instructions: '"><script>alert(1)</script>', publicUrl: 'https://api' });
  const html = m.hostedPage(pay({ method: 'sama_money' }), { appName: '<b>X</b>', primaryColor: 'red;}</style><script>', methodLabel: 'Sama', returnUrl: 'r', notifyUrl: 'n', declareUrl: 'd', mode: 'live' });
  assert.ok(!html.includes('<script>alert'), 'script injecté');
  assert.ok(!html.includes('<img src=x'), 'balise injectée');
  assert.ok(!html.includes('</style><script>'), 'couleur non validée');
  assert.equal(esc(`<>&"'`), '&lt;&gt;&amp;&quot;&#39;');
});

// ------------------------------------------------------------------ chiffrement
test('Chiffrement des identifiants : aller-retour, altération détectée, clé obligatoire', () => {
  process.env.FILES_ENCRYPTION_KEY = '11'.repeat(32);
  delete require.cache[require.resolve('../../dist/common/crypto-box')];
  const box = require('../../dist/common/crypto-box');
  const sealed = box.sealText('{"secretKey":"sk_live_123"}');
  assert.ok(!Buffer.from(sealed, 'base64').toString('latin1').includes('sk_live'), 'secret lisible');
  assert.equal(box.openText(sealed), '{"secretKey":"sk_live_123"}');
  const b = Buffer.from(sealed, 'base64');
  b[b.length - 1] ^= 1;
  assert.throws(() => box.openText(b.toString('base64')));
});

// ------------------------------------------------------------------ audit : envois ambigus, domaines, journal
const { AirtelMoneyProvider } = P('airtel-money.provider');
const { CinetPayTransferProvider } = P('cinetpay-transfer.provider');
const { apiUrlAllowed } = require('../../dist/modules/payments/catalog');
const { nationalLength } = require('../../dist/common/util');
const { redact } = require('../../dist/common/admin-audit.interceptor');

test('Envois : erreur serveur ou réponse illisible → « en cours », jamais « refusé » (pas de double envoi)', async () => {
  const w = new WaveProvider({ apiKey: 'k', webhookSecret: 'w', baseUrl: 'https://w' });
  mockFetch({ message: 'Bad gateway' }, 502);
  assert.equal((await w.payout({ reference: 'R', amount: 1000, currency: 'XOF', phone: '+22370000000' })).status, 'processing');
  mockFetch({ message: 'Numéro invalide' }, 400);
  assert.equal((await w.payout({ reference: 'R', amount: 1000, currency: 'XOF', phone: '+22370000000' })).status, 'failed');
  const a = new AirtelMoneyProvider({ clientId: 'c', clientSecret: 's', baseUrl: 'https://a', country: 'NE', disbursementPin: '1234', pinPublicKey: require('crypto').generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ type: 'spki', format: 'pem' }) });
  let n = 0;
  global.fetch = async () => (n++ === 0 ? { ok: true, status: 200, json: async () => ({ access_token: 't', expires_in: 3600 }) } : { ok: false, status: 503, json: async () => { throw new Error('html'); } });
  assert.equal((await a.payout({ reference: 'R', amount: 1000, currency: 'XOF', phone: '+22790000000', countryCode: 'NE' })).status, 'processing');
  const c = new CinetPayTransferProvider({ apiKey: 'k', password: 'p', baseUrl: 'https://c', notifyUrl: 'https://n' });
  n = 0;
  global.fetch = async () => (n++ === 0 ? { ok: true, status: 200, json: async () => ({ code: 0, data: { token: 't' } }) } : { ok: false, status: 504, json: async () => { throw new Error('html'); } });
  assert.equal((await c.payout({ reference: 'R', amount: 1000, currency: 'XOF', phone: '+2250701020304', countryCode: 'CI' })).status, 'processing');
});

test('Numéros : longueur nationale selon le pays (Côte d’Ivoire à 10 chiffres)', () => {
  assert.equal(nationalLength('ML'), 8);
  assert.equal(nationalLength('CI'), 10);
  assert.deepEqual(CinetPayTransferProvider.split('+2250701020304', 'CI'), { prefix: '225', phone: '0701020304' });
  assert.deepEqual(CinetPayTransferProvider.split('+22370123456', 'ML'), { prefix: '223', phone: '70123456' });
});

test('iPayMoney : statut intermédiaire sans effet, montant transmis', async () => {
  const i = new IPayMoneyProvider({ publicKey: 'pk_x', secretKey: 'sk_s', publicUrl: 'https://api', mode: 'live' });
  const m = await i.parseWebhook({ 'x-ipaymoney-secret': 'sk_s' }, Buffer.from(''), { data: { external_reference: 'R', status: 'pending' } });
  assert.equal(m.status, undefined);
  const s = await i.parseWebhook({ 'x-ipaymoney-secret': 'sk_s' }, Buffer.from(''), { data: { external_reference: 'R', status: 'succeeded', amount: '2500', currency: 'XOF' } });
  assert.deepEqual([s.status, s.amount, s.currency], ['succeeded', 2500, 'XOF']);
});

test('Connexions : seuls les domaines officiels des fournisseurs sont acceptés', () => {
  assert.ok(apiUrlAllowed('moneroo', 'https://api.moneroo.io/v1'));
  assert.ok(!apiUrlAllowed('moneroo', 'https://api.moneroo.io.evil.test/v1'));
  assert.ok(!apiUrlAllowed('wave', 'http://api.wave.com/v1'));
  assert.ok(!apiUrlAllowed('cinetpay', 'https://attaquant.example/v2'));
});

test('Journal d’audit : valeurs secrètes masquées', () => {
  const r = redact({ email: 'a@b.c', password: 'x', values: { secretKey: 'sk_live' }, nested: { pin: '1234', name: 'ok' } });
  assert.equal(r.password, '••••');
  assert.equal(r.values, '••••');
  assert.equal(r.nested.pin, '••••');
  assert.equal(r.nested.name, 'ok');
  assert.ok(!JSON.stringify(r).includes('sk_live'));
});

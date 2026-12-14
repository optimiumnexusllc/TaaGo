/* Webhooks sortants (SSRF, signature), limite d'essais des codes, dossier chauffeur.
 * Lancer après `npm run build` : node --test test/unit
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { isPublicAddress, webhookUrlProblem, signPayload, deliverWebhook } = require('../../dist/modules/partners/webhook-delivery');
const { checkCodeWithLimit } = require('../../dist/common/code-attempts');
const { onboardingChecklist, licenseCategoryProblem } = require('../../dist/modules/drivers/onboarding');

test('adresses jamais jointes : privées, locales, métadonnées cloud', () => {
  for (const ip of ['10.1.2.3', '127.0.0.1', '169.254.169.254', '172.16.0.9', '192.168.1.1', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1']) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
  for (const ip of ['41.73.120.10', '8.8.8.8', '2001:4860:4860::8888']) assert.equal(isPublicAddress(ip), true, ip);
});

test('forme de l’adresse d’un webhook', () => {
  assert.equal(webhookUrlProblem('https://hooks.boutique.ml/taago'), null);
  assert.match(webhookUrlProblem('http://hooks.boutique.ml/taago'), /https/);
  assert.match(webhookUrlProblem('https://10.0.0.5/x'), /Nom de domaine/);
  assert.match(webhookUrlProblem('https://[::1]/x'), /Nom de domaine/);
  assert.match(webhookUrlProblem('https://intranet/x'), /public/);
  assert.match(webhookUrlProblem('https://serveur.local/x'), /public/);
  assert.match(webhookUrlProblem('https://a.b:8080/x'), /443/);
  assert.match(webhookUrlProblem('https://u:p@a.b/x'), /Identifiants/);
});

test('signature vérifiable par le partenaire (HMAC-SHA256 de « t.corps »)', () => {
  const body = '{"event":"ride.completed"}';
  const expected = createHmac('sha256', 'whsec_x').update(`1700000000.${body}`).digest('hex');
  assert.equal(signPayload('whsec_x', 1700000000, body), expected);
});

test('aucune connexion vers une adresse refusée', async () => {
  const r = await deliverWebhook('http://hooks.boutique.ml/x', 's', 'ping', {});
  assert.equal(r.ok, false);
  assert.equal(r.status, null);
});

// Redis en mémoire : get / incr / decr / expire, chaque appel rend la main (comme un vrai aller-retour réseau)
const fakeRedis = (store) => ({
  get: async (k) => store.get(k) ?? null,
  incr: async (k) => { await null; store.set(k, (Number(store.get(k)) || 0) + 1); return store.get(k); },
  decr: async (k) => { store.set(k, (Number(store.get(k)) || 0) - 1); return store.get(k); },
  expire: async () => 1,
});

test('code : 5 erreurs en une heure puis blocage, même avec le bon code', async () => {
  const store = new Map();
  const redis = fakeRedis(store);
  await checkCodeWithLimit(redis, 'x', '1234', '1234', 'faux');
  for (let i = 0; i < 5; i++) await assert.rejects(checkCodeWithLimit(redis, 'x', '0000', '1234', 'faux'), /faux/);
  await assert.rejects(checkCodeWithLimit(redis, 'x', '1234', '1234', 'faux'), (e) => e.getResponse().code === 'CODE_LOCKED');
});

test('code : 50 essais simultanés, au plus 5 comparés (le compteur passe avant la comparaison)', async () => {
  const store = new Map();
  const redis = fakeRedis(store);
  const results = await Promise.allSettled(Array.from({ length: 50 }, (_, i) => checkCodeWithLimit(redis, 'y', String(1000 + i), '9999', 'faux')));
  const wrong = results.filter((r) => r.status === 'rejected' && r.reason.getResponse().code === 'CODE_WRONG').length;
  assert.equal(wrong, 5);
});

test('dossier chauffeur : ce qui manque, qui doit agir', () => {
  const d = { status: 'pending', cityId: 'c', vehicleClassCodes: ['moto'], vehicleMake: 'Sanili', vehicleModel: 'X', vehiclePlate: 'AB', licenseNumber: 'L', licenseCategory: 'A', licenseExpiry: '2099-01-01', insuranceExpiry: '2099-01-01', documents: [], payoutPhone: null, licenseVerification: 'unverified', vehicleEngineCc: null };
  const c = onboardingChecklist(d, [{ code: 'moto', name: 'Moto', licenseCategories: [] }], { licenseCheck: true, firstName: 'Awa' });
  const missing = c.steps.filter((s) => !s.done).map((s) => s.key);
  assert.ok(missing.includes('engine') && missing.includes('doc-insurance') && missing.includes('payout') && missing.includes('license-verified'));
  assert.equal(c.readyForReview, false);
  const team = c.steps.filter((s) => s.owner === 'team').map((s) => s.key);
  assert.deepEqual(team, ['license-verified', 'approved']);
});

test('catégorie de permis : semi-remorque exige CE', () => {
  const semi = [{ name: 'Semi-remorque', licenseCategories: ['CE'] }];
  assert.match(licenseCategoryProblem('B', semi), /CE requis/);
  assert.equal(licenseCategoryProblem('B, CE', semi), null);
  assert.equal(licenseCategoryProblem('b/ce', semi), null);
});

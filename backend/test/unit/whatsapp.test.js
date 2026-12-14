/* Code de connexion par WhatsApp : configuration, contenu envoyé à Meta et repli par SMS.
 * Lancer après `npm run build` : node --test test/unit
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { whatsAppConfig, otpPayload, sendWhatsAppOtp } = require('../../dist/modules/notifications/whatsapp');

const env = { WHATSAPP_TOKEN: 'tok', WHATSAPP_PHONE_ID: '1234', WHATSAPP_TEMPLATE: 'code_connexion' };

test('WhatsApp non configuré : aucune configuration (le SMS part seul)', () => {
  assert.equal(whatsAppConfig({}), null);
  assert.equal(whatsAppConfig({ ...env, WHATSAPP_TEMPLATE: ' ' }), null);
});

test('configuration : version et langue par défaut', () => {
  const c = whatsAppConfig(env);
  assert.equal(c.version, 'v21.0');
  assert.equal(c.language, 'fr');
  assert.equal(whatsAppConfig({ ...env, WHATSAPP_API_VERSION: 'v22.0' }).version, 'v22.0');
});

test('message : modèle « authentication », code dans le texte et le bouton, numéro sans « + »', () => {
  const p = otpPayload('+22790123456', '482913', whatsAppConfig(env));
  assert.equal(p.to, '22790123456');
  assert.equal(p.template.name, 'code_connexion');
  assert.equal(p.template.components[0].parameters[0].text, '482913');
  assert.equal(p.template.components[1].sub_type, 'url');
  assert.equal(p.template.components[1].parameters[0].text, '482913');
});

test('envoi accepté par Meta : vrai, avec le jeton et la bonne adresse', async () => {
  const calls = [];
  const ok = await sendWhatsAppOtp('+22790123456', '111111', whatsAppConfig(env), async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, text: async () => '{}' };
  });
  assert.equal(ok, true);
  assert.equal(calls[0].url, 'https://graph.facebook.com/v21.0/1234/messages');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tok');
  assert.equal(JSON.parse(calls[0].init.body).to, '22790123456');
});

test('refus de Meta ou réseau coupé : faux, sans lever (l’appelant passe au SMS)', async () => {
  const cfg = whatsAppConfig(env);
  assert.equal(await sendWhatsAppOtp('+22790123456', '1', cfg, async () => ({ ok: false, status: 400, text: async () => 'bad' })), false);
  assert.equal(await sendWhatsAppOtp('+22790123456', '1', cfg, async () => { throw new Error('ECONNRESET'); }), false);
});

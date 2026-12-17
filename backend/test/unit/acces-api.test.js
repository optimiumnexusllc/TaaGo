/* Accès à l'API : en-tête X-Client des apps, versions minimales, durée des sessions web, clé précédente. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jsonwebtoken = require('jsonwebtoken');
const { JwtService } = require('@nestjs/jwt');
const C = require('../../dist/common/client-version');
const K = require('../../dist/common/jwt-keys');

const cfg = (values) => ({ get: (k, d) => (k in values ? values[k] : d) });

test('en-tête X-Client : forme acceptée et refusée', () => {
  assert.deepEqual(C.parseClient('passenger/1.2.0 (android)'), { app: 'passenger', version: [1, 2, 0], platform: 'android' });
  assert.deepEqual(C.parseClient(' driver/2.0.13 '), { app: 'driver', version: [2, 0, 13], platform: undefined });
  ['passenger/1.2', 'web/1.0.0 (android)', 'driver/1.0.0 (windows)', '', undefined, 42, 'passenger/1.0.0(ios)'].forEach((v) => assert.equal(C.parseClient(v), null, String(v)));
});

test('versions : comparaison partie par partie, minimum mal écrit sans effet', () => {
  assert.equal(C.olderThan([1, 9, 9], [1, 10, 0]), true);
  assert.equal(C.olderThan([2, 0, 0], [1, 10, 0]), false);
  assert.equal(C.olderThan([1, 10, 0], [1, 10, 0]), false);
  assert.deepEqual(C.parseVersion('1.4'), [0, 0, 0]);
  assert.deepEqual(C.parseVersion('1.4.2'), [1, 4, 2]);
});

test('contrôle d\'une app : 426 si absente, ancienne ou mauvaise app ; rien si CLIENT_CHECK=off', () => {
  const strict = cfg({ 'clients.check': 'strict', 'clients.minPassenger': '1.2.0', 'clients.minDriver': '1.0.0' });
  const status = (f) => { try { f(); return 200; } catch (e) { return e.getStatus(); } };
  assert.equal(status(() => C.assertMobileClient(strict, undefined, 'passenger')), 426);
  assert.equal(status(() => C.assertMobileClient(strict, 'passenger/1.1.9 (ios)', 'passenger')), 426);
  assert.equal(status(() => C.assertMobileClient(strict, 'driver/1.0.0', 'passenger')), 426);
  assert.equal(status(() => C.assertMobileClient(strict, 'passenger/1.2.0 (ios)', 'passenger')), 200);
  assert.equal(status(() => C.assertMobileClient(strict, 'driver/1.0.0', 'driver')), 200);
  assert.equal(status(() => C.assertMobileClient(cfg({ 'clients.check': 'off' }), undefined, 'passenger')), 200);
});

test('session web : temps restant borné, jamais négatif, nul sans heure de connexion', () => {
  assert.equal(K.webSessionRemaining(1000, 1000 + 3600, 12 * 3600), 11 * 3600);
  assert.equal(K.webSessionRemaining(1000, 1000 + 13 * 3600, 12 * 3600), 0);
  assert.equal(K.webSessionRemaining(undefined, 5000, 12 * 3600), 0);
  assert.equal(K.webSessionRemaining(9000, 5000, 12 * 3600), 0, 'heure de connexion dans le futur');
  assert.equal(K.webSessionMaxSeconds(cfg({ 'jwt.webSessionHours': 8 })), 8 * 3600);
  assert.equal(K.webSessionMaxSeconds(cfg({})), 12 * 3600);
});

test('changement de clé : l\'ancienne n\'est acceptée que pour une signature, jamais pour un jeton expiré', () => {
  const current = 'cle-actuelle-de-32-caracteres-au-moins!!';
  const previous = 'ancienne-cle-de-32-caracteres-au-moins!!';
  const jwt = new JwtService({ secret: current, signOptions: { issuer: K.JWT_ISSUER }, verifyOptions: { algorithms: ['HS256'], issuer: K.JWT_ISSUER } });
  const old = jsonwebtoken.sign({ sub: 'u1' }, previous, { issuer: K.JWT_ISSUER, expiresIn: '5m' });
  assert.equal(K.verifyJwt(jwt, cfg({ 'jwt.previousSecret': previous }), old).sub, 'u1');
  assert.throws(() => K.verifyJwt(jwt, cfg({}), old), /invalid signature/);
  const expired = jsonwebtoken.sign({ sub: 'u1', exp: Math.floor(Date.now() / 1000) - 5 }, previous, { issuer: K.JWT_ISSUER });
  assert.throws(() => K.verifyJwt(jwt, cfg({ 'jwt.previousSecret': previous }), expired), /expired/);
  const foreign = jsonwebtoken.sign({ sub: 'u1' }, previous, { issuer: 'autre', expiresIn: '5m' });
  assert.throws(() => K.verifyJwt(jwt, cfg({ 'jwt.previousSecret': previous }), foreign), /issuer/);
});

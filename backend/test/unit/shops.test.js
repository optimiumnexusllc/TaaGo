/* Tests unitaires de la restauration (sans API ni base) : horaires d'ouverture (plages de nuit,
 * fuseau de la marque, prochaine ouverture, saisie contrôlée) et options d'un plat (obligatoires,
 * choix unique, suppléments). Lancer après `npm run build` : node --test test/unit/*.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const H = require('../../dist/modules/shops/hours');
const { ShopsService } = require('../../dist/modules/shops/shops.service');

const MIDI = 12 * 60;
const week = (ranges) => Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), ranges]));

test('sans horaires saisis : toujours ouvert', () => {
  assert.equal(H.isOpenAt({}, 3, 2 * 60), true);
});

test('plage simple : ouverture comprise, fermeture exclue', () => {
  const h = week([['08:00', '14:00']]);
  assert.equal(H.isOpenAt(h, 1, 8 * 60), true);
  assert.equal(H.isOpenAt(h, 1, 14 * 60), false);
  assert.equal(H.isOpenAt(h, 1, 7 * 60 + 59), false);
});

test('plage de nuit : le maquis ouvert de 18:00 à 02:00 l’est encore à 01:30 le lendemain', () => {
  const h = { 5: [['18:00', '02:00']] };
  assert.equal(H.isOpenAt(h, 5, 23 * 60), true);
  assert.equal(H.isOpenAt(h, 6, 90), true);
  assert.equal(H.isOpenAt(h, 6, 3 * 60), false);
  assert.equal(H.isOpenAt(h, 5, 17 * 60), false);
});

test('dimanche (0) suivi de lundi, samedi (6) suivi de dimanche', () => {
  const h = { 6: [['20:00', '01:00']] };
  assert.equal(H.isOpenAt(h, 0, 30), true);
});

test('prochaine ouverture lisible', () => {
  const h = { 1: [['08:00', '14:00'], ['18:00', '23:00']], 2: [['08:00', '14:00']] };
  assert.equal(H.nextOpening(h, 1, 15 * 60), 'à 18:00');
  assert.equal(H.nextOpening(h, 1, 23 * 60 + 30), 'demain à 08:00');
  assert.equal(H.nextOpening(h, 3, MIDI), 'lundi à 08:00');
  assert.equal(H.nextOpening({}, 1, MIDI), null);
});

test('heure locale selon le fuseau de la marque (Niamey UTC+1, Bamako UTC+0)', () => {
  const at = new Date('2026-12-16T23:30:00Z'); // mercredi
  assert.deepEqual(H.localClock(at, 'Africa/Bamako'), { day: 3, minutes: 23 * 60 + 30 });
  assert.deepEqual(H.localClock(at, 'Africa/Niamey'), { day: 4, minutes: 30 });
});

test('saisie des horaires contrôlée', () => {
  assert.deepEqual(H.cleanHours({ 1: [['08:00', '14:00']] }), { 1: [['08:00', '14:00']] });
  assert.throws(() => H.cleanHours({ 7: [] }), /jour inconnu/);
  assert.throws(() => H.cleanHours({ 1: [['8:00', '14:00']] }), /format 08:00/);
  assert.throws(() => H.cleanHours({ 1: [['10:00', '10:00']] }), /identiques/);
  assert.throws(() => H.cleanHours({ 1: [['01:00', '02:00'], ['03:00', '04:00'], ['05:00', '06:00'], ['07:00', '08:00']] }), /3 plages/);
  assert.throws(() => H.cleanHours([]), /objet/);
});

const plat = {
  name: 'Riz',
  price: 1500,
  options: [
    { id: 't', name: 'Taille', required: true, multiple: false, choices: [{ id: 'p', name: 'Petit', price: 0 }, { id: 'g', name: 'Grand', price: 500 }] },
    { id: 's', name: 'Suppléments', required: false, multiple: true, choices: [{ id: 'v', name: 'Viande', price: 500 }, { id: 'o', name: 'Œuf', price: 200 }] },
  ],
};

test('options : obligatoire, choix unique, suppléments multiples, identifiants inconnus', () => {
  const pick = (options) => ShopsService.pickOptions(plat, { productId: 'x', quantity: 1, options });
  assert.throws(() => pick([]), (e) => e.response.code === 'OPTION_REQUIRED');
  assert.throws(() => pick([{ groupId: 't', choiceIds: ['p', 'g'] }]), (e) => e.response.code === 'OPTIONS_INVALID');
  assert.throws(() => pick([{ groupId: 't', choiceIds: ['z'] }]), (e) => e.response.code === 'OPTIONS_INVALID');
  assert.throws(() => pick([{ groupId: 'zz', choiceIds: ['p'] }]), (e) => e.response.code === 'OPTIONS_INVALID');
  assert.throws(() => pick([{ groupId: 't', choiceIds: ['p'] }, { groupId: 't', choiceIds: ['g'] }]), (e) => e.response.code === 'OPTIONS_INVALID');
  const ok = pick([{ groupId: 't', choiceIds: ['g'] }, { groupId: 's', choiceIds: ['v', 'o', 'v'] }]);
  assert.equal(ok.reduce((s, c) => s + c.price, 0), 1200);
  assert.deepEqual(ok.map((c) => c.label), ['Taille : Grand', 'Suppléments : Viande', 'Suppléments : Œuf']);
});

test('identifiants d’options : conservés s’ils sont connus et uniques, attribués sinon', () => {
  const groups = ShopsService.normalizeOptions([
    { id: 't', name: ' Taille ', choices: [{ name: 'Petit', price: 0 }, { id: 'g', name: 'Grand', price: 500 }, { id: 'g', name: 'Géant', price: 900 }] },
  ]);
  assert.equal(groups[0].id, 't');
  assert.equal(groups[0].name, 'Taille');
  assert.equal(groups[0].required, false);
  const ids = groups[0].choices.map((c) => c.id);
  assert.equal(ids[1], 'g');
  assert.equal(new Set(ids).size, 3);
});

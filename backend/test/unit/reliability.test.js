/* Fiabilité du client (« Top ! Peu d'annulations ») : seuils et effet sur la recherche.
 * Lancer après `npm run build` : node --test test/unit
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { reliabilityOf } = require('../../dist/modules/rides/reliability');

test('moins de 3 courses : nouveau client, aucun effet', () => {
  const r = reliabilityOf({ completed: 1, lateCancels: 1, noShows: 0 });
  assert.equal(r.level, 'new');
  assert.equal(r.searchDelayMs, 0);
});

test('10 % ou moins : « Top ! », recherche immédiate', () => {
  const r = reliabilityOf({ completed: 19, lateCancels: 1, noShows: 0 });
  assert.equal(r.level, 'top');
  assert.equal(r.cancelPct, 5);
  assert.equal(r.searchDelayMs, 0);
});

test('jusqu’à 25 % : quelques annulations, sans effet', () => {
  const r = reliabilityOf({ completed: 8, lateCancels: 1, noShows: 1 });
  assert.equal(r.level, 'ok');
  assert.equal(r.searchDelayMs, 0);
});

test('au-delà : beaucoup d’annulations, la recherche démarre plus tard', () => {
  const r = reliabilityOf({ completed: 2, lateCancels: 2, noShows: 1 });
  assert.equal(r.level, 'low');
  assert.equal(r.cancelPct, 60);
  assert.ok(r.searchDelayMs > 0);
});

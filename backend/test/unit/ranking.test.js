/* Classement des chauffeurs : temps pour atteindre le client, cap du véhicule, points de priorité.
 * Lancer après `npm run build` : node --test test/unit
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { etaSeconds, bearingDeg, wrongWayPenalty, priorityPoints, priorityDetail, rankScore, PRIORITY_SECONDS_PER_POINT } = require('../../dist/modules/dispatch/ranking');

const nobody = { rating: 5, ratingCount: 0, offersReceived: 0, offersAccepted: 0, completedRides: 0, cancellations: 0 };
const star = { rating: 4.95, ratingCount: 60, offersReceived: 100, offersAccepted: 95, completedRides: 250, cancellations: 0 };

test('temps d’arrivée : croissant avec la distance, détour de la route compris', () => {
  assert.ok(etaSeconds(1000, 22) > etaSeconds(500, 22));
  // 1 km à vol d'oiseau = 1,3 km de route à 22 km/h ≈ 213 s, plus 30 s de prise en charge
  assert.equal(etaSeconds(1000, 22), 243);
});

test('cap : nord = 0°, est = 90°', () => {
  assert.ok(Math.abs(bearingDeg(12.6, -8, 12.7, -8)) < 1);
  assert.ok(Math.abs(bearingDeg(12.6, -8, 12.6, -7.9) - 90) < 1);
});

test('véhicule qui s’éloigne du client : pénalité ; qui s’en approche ou cap inconnu : aucune', () => {
  const pickup = { lat: 12.62, lng: -8 };
  assert.ok(wrongWayPenalty({ lat: 12.6, lng: -8, heading: 180 }, pickup.lat, pickup.lng, 2000) > 0);
  assert.equal(wrongWayPenalty({ lat: 12.6, lng: -8, heading: 5 }, pickup.lat, pickup.lng, 2000), 0);
  assert.equal(wrongWayPenalty({ lat: 12.6, lng: -8, heading: 0 }, pickup.lat, pickup.lng, 2000), 0);
  assert.equal(wrongWayPenalty({ lat: 12.6, lng: -8, heading: 180 }, pickup.lat, pickup.lng, 200), 0);
});

test('priorité : nouveau chauffeur neutre, très bon chauffeur +8, mauvais chauffeur en négatif', () => {
  assert.equal(priorityPoints(nobody), 0);
  assert.equal(priorityPoints(star), 8);
  assert.ok(priorityPoints({ ...star, rating: 4.3, offersAccepted: 30, cancellations: 60 }) < 0);
  assert.equal(priorityDetail(star).length, 4);
});

test('classement : un chauffeur prioritaire un peu plus loin passe devant, pas un chauffeur beaucoup plus loin', () => {
  const near = rankScore(etaSeconds(500, 22), priorityPoints(nobody), 0);
  const prioritized = rankScore(etaSeconds(600, 22), priorityPoints(star), 0);
  const far = rankScore(etaSeconds(4000, 22), priorityPoints(star), 0);
  assert.ok(prioritized < near);
  assert.ok(far > near);
  assert.equal(PRIORITY_SECONDS_PER_POINT, 15);
});

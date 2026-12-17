/* Comptes d'examen des boutiques d'applications (STORE_REVIEW_ACCOUNTS) : lecture de la liste. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../../dist/common/review-accounts');

test('liste lue : numéros avec espaces tolérés, entrées mal formées ignorées', () => {
  const m = R.parseReviewAccounts('+227 90 00 00 01:739214, 90000002:518306, +22370000001:51830, ,+22370000002:518306');
  assert.deepEqual([...m.entries()], [['+22790000001', '739214'], ['+22370000002', '518306']]);
  assert.equal(R.invalidReviewEntries('+227 90 00 00 01:739214, 90000002:518306, +22370000001:51830, ,+22370000002:518306'), 2);
});

test('codes trop simples refusés', () => {
  ['000000', '777777', '123456', '654321'].forEach((c) => assert.equal(R.reviewCodeFor(`+22790000001:${c}`, '+22790000001'), undefined, c));
  assert.equal(R.reviewCodeFor('+22790000001:739214', '+22790000001'), '739214');
});

test('code valable pour son numéro seulement ; vide ou absent : aucun compte', () => {
  assert.equal(R.reviewCodeFor('+22790000001:739214', '+22790000002'), undefined);
  assert.equal(R.isReviewPhone(undefined, '+22790000001'), false);
  assert.equal(R.isReviewPhone('', '+22790000001'), false);
  assert.equal(R.isReviewPhone('+22790000001:739214', null), false);
  assert.equal(R.isReviewPhone('+22790000001:739214', '+22790000001'), true);
});

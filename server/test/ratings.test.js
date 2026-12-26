'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { summarize, forgetUser, score } = require('../ratings');

test('higher ratings score higher, and one vote does not beat many', () => {
  assert.ok(score(1, 0) > score(0, 0));
  assert.ok(score(0, 1) < score(0, 0));
  assert.ok(score(40, 2) > score(1, 0));
});

test('counts only existing accounts and forgets deleted ones', () => {
  const db = { users: { ann: {}, bob: {} }, gameRatings: { g: { ann: 1, bob: -1, gone: 1 } } };
  assert.deepEqual(summarize(db, 'g', 'Ann'), { up: 1, down: 1, score: 0.5, mine: 1 });
  forgetUser(db, 'Bob');
  assert.equal(summarize(db, 'g').down, 0);
});

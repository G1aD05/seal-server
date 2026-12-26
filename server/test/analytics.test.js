'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const a = require('../analytics');

const now = Date.parse('2026-12-24T12:00:00Z');
const fresh = () => ({ users: { ann: { username: 'Ann', createdAt: '2026-12-24' }, bob: { username: 'Bob', ghost: true } }, games: [{ id: 'g', name: 'Game' }] });

test('counts plays and time, skipping the first ping and unknown games', () => {
  const db = fresh();
  a.recordPlay(db, 'g', 'Ann', 90, now);
  a.recordPlay(db, 'g', 'Ann', 60, now + 60000);
  a.recordPlay(db, 'junk', 'Ann', 60, now);
  const r = a.report(db, 1, [], now, false);
  assert.deepEqual(r.games, [{ name: 'Game', plays: 1, seconds: 60, players: 1 }]);
  assert.equal(r.daily[0].signups, 1);
});

test('samples who is online, hides ghosts, writes only on change and forgets users', () => {
  const db = fresh();
  assert.equal(a.sample(db, ['Ann', 'bob'], now), true);
  assert.equal(a.sample(db, ['Ann', 'bob'], now), false);
  const r = a.report(db, 7, ['Ann', 'bob'], now, false);
  assert.equal(r.uniqueUsers, 2);
  assert.equal(r.daily.at(-1).peak, 2);
  assert.deepEqual(r.online, ['Ann']);
  a.forgetUser(db, 'Ann');
  assert.equal(a.report(db, 7, [], now, true).uniqueUsers, 1);
});

test('drops days older than the retention window', () => {
  const db = fresh();
  db['analytics_2020-01-01'] = { users: [], peak: 0, hours: [], games: {} };
  a.sample(db, ['ann'], now);
  assert.equal(db['analytics_2020-01-01'], undefined);
});

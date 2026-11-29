'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const aa = require('../admin-abuse');

test('parseEvent applies defaults and rounds values', () => {
  const rain = aa.parseEvent({ type: 'seal-rain' });
  assert.equal(rain.ok, true);
  assert.equal(rain.event.amount, 10);
  const hour = aa.parseEvent({ type: 'double-seals', minutes: '15.4', multiplier: 3 });
  assert.equal(hour.ok, true);
  assert.equal(hour.event.minutes, 15);
  assert.equal(hour.event.multiplier, 3);
});

test('parseEvent rejects bad input', () => {
  assert.equal(aa.parseEvent({ type: 'nope' }).ok, false);
  assert.equal(aa.parseEvent(null).ok, false);
  assert.equal(aa.parseEvent({ type: 'seal-rain', amount: 0 }).ok, false);
  assert.equal(aa.parseEvent({ type: 'seal-rain', amount: 101 }).ok, false);
  assert.equal(aa.parseEvent({ type: 'jackpot', amount: 'lots' }).ok, false);
  assert.equal(aa.parseEvent({ type: 'double-seals', multiplier: 1 }).ok, false);
  assert.equal(aa.parseEvent({ type: 'double-seals', minutes: 61 }).ok, false);
});

test('shout needs a message and messages are trimmed and capped', () => {
  assert.equal(aa.parseEvent({ type: 'shout' }).ok, false);
  assert.equal(aa.parseEvent({ type: 'shout', message: '   ' }).ok, false);
  const r = aa.parseEvent({ type: 'shout', message: '  hi   there ' });
  assert.equal(r.event.message, 'hi there');
  const long = aa.parseEvent({ type: 'seal-rain', message: 'x'.repeat(500) });
  assert.equal(long.event.message.length, aa.MESSAGE_MAX);
});

test('boost expires lazily and only multiplies base rewards', () => {
  const state = aa.getState({});
  assert.equal(aa.activeBoost(state, 1000), null);
  state.boost = { id: 'b', multiplier: 2, startedBy: 'Boss', startedAt: 0, endsAt: 5000 };
  assert.equal(aa.activeBoost(state, 4999).id, 'b');
  assert.equal(aa.activeBoost(state, 5000), null);
  assert.equal(aa.boostBonus(state.boost, 5), 5);
  assert.equal(aa.boostBonus({ multiplier: 3 }, 5), 10);
  assert.equal(aa.boostBonus(null, 5), 0);
  assert.equal(aa.boostBonus(state.boost, 0), 0);
  assert.equal(aa.boostView(state.boost, 1000).remainingMs, 4000);
  assert.equal(aa.boostView(state.boost, 9000), null);
});

test('activeBoost tolerates a db that never had admin abuse', () => {
  assert.equal(aa.activeBoost(undefined, Date.now()), null);
});

test('cooldown, winner pick and history cap', () => {
  const state = aa.getState({});
  state.lastFiredAt = 1000;
  assert.equal(aa.cooldownLeft(state, 1000 + aa.COOLDOWN_MS), 0);
  assert.equal(aa.cooldownLeft(state, 1000 + 1), aa.COOLDOWN_MS - 1);
  assert.equal(aa.pickWinner([], () => 0), null);
  assert.equal(aa.pickWinner(['a', 'b', 'c'], () => 0), 'a');
  assert.equal(aa.pickWinner(['a', 'b', 'c'], () => 0.999), 'c');
  for (let i = 0; i < aa.HISTORY_MAX + 5; i++) aa.pushHistory(state, { id: i });
  assert.equal(state.history.length, aa.HISTORY_MAX);
  assert.equal(state.history[state.history.length - 1].id, aa.HISTORY_MAX + 4);
});

test('catalog exposes limits for the UI', () => {
  const c = aa.catalog();
  assert.deepEqual(c.map(e => e.type), ['seal-rain', 'jackpot', 'double-seals', 'shout']);
  assert.equal(c[0].amount.max, 100);
  assert.equal(c[3].amount, null);
});

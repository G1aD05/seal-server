'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { claim } = require('../dispenser');
const DAY = 86400000, now = Date.parse('2026-12-26T12:00:00Z');
const db = () => ({ dispenser: { claims: [], settings: { requireApproval: 0, perNetwork: 1 }, types: [{ id: 't', name: 'T', urls: [{ url: 'https://a.test', given: 0 }, { url: 'https://b.test', given: 0 }] }] } });
const who = (user, device, network, age = 30) => ({ user, device, network, record: { createdAt: new Date(now - age * DAY).toISOString(), stats: { lifetimePlaySeconds: 7200 }, devices: [] } });

test('one link per 3 days, across accounts sharing a device or network', () => {
  const d = db();
  const first = claim(d, who('ann', 'd1', 'n1'), 't', now);
  assert.ok(first.link);
  assert.ok(claim(d, who('ann', 'd9', 'n9'), 't', now + DAY).error);
  assert.ok(claim(d, who('alt', 'd1', 'n9'), 't', now + DAY).error);
  assert.ok(claim(d, who('alt2', 'd2', 'n1'), 't', now + DAY).error);
  assert.equal(claim(d, who('alt', 'd1', 'n9'), 't', now + DAY).link, null);
  const later = claim(d, who('ann', 'd1', 'n1'), 't', now + 3 * DAY);
  assert.ok(later.link && later.link !== first.link);
});

test('new accounts and unknown devices get nothing', () => {
  assert.match(claim(db(), who('new', 'd', 'n', 1), 't', now).error, /days old/);
  assert.ok(claim(db(), who('ann', null, 'n'), 't', now).error);
});

test('by default a shared network is fine, but accounts need approval', () => {
  const d = db();
  d.dispenser.settings = {};
  assert.equal(claim(d, who('ann', 'd1', 'school'), 't', now).pending, true);
  d.dispenser.approved = ['ann', 'bob'];
  assert.ok(claim(d, who('ann', 'd1', 'school'), 't', now).link);
  assert.ok(claim(d, who('bob', 'd2', 'school'), 't', now).link);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const g = require('../goat-powers');

const NOW = Date.UTC(2026, 11, 6, 12, 0, 0);
const GOATS = new Set(['gina']);
const SEVS = new Set(['sev']);
const isTier9 = u => SEVS.has(String(u).toLowerCase());
const isTier8 = u => GOATS.has(String(u).toLowerCase()) || isTier9(u);

test('a Goat can veto an admin’s poll but never the owner’s', () => {
  const adminPoll = { id: 'a', question: 'q', createdBy: 'Olly', votes: {} };
  const ownerPoll = { id: 'b', question: 'q', createdBy: 'Sev', votes: {} };
  assert.equal(g.vetoCheck(adminPoll, isTier9).ok, true);
  const r = g.vetoCheck(ownerPoll, isTier9);
  assert.equal(r.ok, false);
  assert.equal(r.status, 403);
  assert.equal(g.vetoCheck(null, isTier9).status, 404);
  g.applyVeto(adminPoll, 'Gina', NOW);
  assert.equal(adminPoll.closed, true);
  assert.equal(adminPoll.vetoed.by, 'Gina');
  assert.equal(g.vetoCheck(adminPoll, isTier9).status, 409); // only once
  assert.equal(g.pollSummary(ownerPoll, isTier9).byOwner, true);
});

test('Goat and Severity are protected from a Goat; a Severity can act on a Goat', () => {
  assert.equal(g.canActOn('Gina', 'Bob', isTier8, isTier9).ok, true);
  assert.equal(g.canActOn('Gina', 'Sev', isTier8, isTier9).ok, false);
  assert.equal(g.canActOn('Gina', 'Gina', isTier8, isTier9).ok, false);
  const other = new Set(['gina', 'gus']);
  const t8 = u => other.has(String(u).toLowerCase()) || isTier9(u);
  assert.equal(g.canActOn('Gus', 'Gina', t8, isTier9).ok, false);
  assert.equal(g.canActOn('Sev', 'Gina', isTier8, isTier9).ok, true);
  assert.equal(g.canActOn('Sev', 'Sev2', isTier8, u => ['sev', 'sev2'].includes(String(u).toLowerCase())).ok, false);
});

test('parseSeize validates the target, the kind and the symbol', () => {
  assert.equal(g.parseSeize({ what: 'shares' }).ok, false);
  assert.equal(g.parseSeize({ username: 'bob', what: 'cash' }).ok, false);
  assert.equal(g.parseSeize({ username: 'bob', what: 'networth', symbol: 'SEAL' }).ok, false);
  assert.equal(g.parseSeize({ username: 'bob', what: 'shares', symbol: 'se al' }).ok, false);
  assert.equal(g.parseSeize({ username: 'bob', what: 'shares', symbol: 'seal' }).symbol, 'SEAL');
  assert.equal(g.parseSeize({ username: 'bob', what: 'shares' }).symbol, '');
});

test('seizing shares leaves Seals; seizing net worth takes both', () => {
  const price = { SEAL: 100, KELP: 10 };
  const valueOf = (db, s) => price[s] || 0;
  const mk = () => ({ seals: 50, portfolio: { SEAL: 3, KELP: 5, ORCA: 0 } });
  let r = mk();
  let took = g.applySeize({}, r, 'shares', '', valueOf);
  assert.deepEqual(took.shares, { SEAL: 3, KELP: 5 });
  assert.equal(took.sharesValue, 350);
  assert.equal(r.seals, 50);
  assert.equal(r.portfolio.SEAL, 0);
  r = mk();
  took = g.applySeize({}, r, 'shares', 'KELP', valueOf);
  assert.deepEqual(took.shares, { KELP: 5 });
  assert.equal(r.portfolio.SEAL, 3);
  r = mk();
  took = g.applySeize({}, r, 'networth', '', valueOf);
  assert.equal(took.seals, 50);
  assert.equal(r.seals, 0);
  assert.equal(r.portfolio.KELP, 0);
});

test('tax runs from 1 to 1 quadrillion', () => {
  assert.equal(g.parseTax({ username: 'bob', amount: 0.5 }).ok, false);
  assert.equal(g.parseTax({ username: 'bob', amount: 1 }).ok, true);
  assert.equal(g.parseTax({ username: 'bob', amount: 1e15 }).ok, true);
  assert.equal(g.parseTax({ username: 'bob', amount: 1e15 + 1e6 }).ok, false);
  assert.equal(g.parseTax({ username: 'bob', amount: 'lots' }).ok, false);
  assert.equal(g.parseTax({ amount: 5 }).ok, false);
});

test('tax stacks, is capped, and can be paid in parts', () => {
  const r = { seals: 30 };
  assert.equal(g.levyTax(r, 100, 'Gina', 'rent', NOW).owed, 100);
  assert.equal(g.levyTax(r, 50, 'Gina', '', NOW).owed, 150);
  assert.equal(g.levyTax({ tax: { owed: 1e15 } }, 1, 'Gina', '', NOW).ok, false);
  assert.deepEqual(g.payTax(r), { paid: 30, owed: 120 });   // only has 30
  assert.equal(r.seals, 0);
  assert.ok(g.payTax(r).error);                              // nothing left to pay with
  r.seals = 500;
  assert.deepEqual(g.payTax(r, 20), { paid: 20, owed: 100 });
  assert.deepEqual(g.payTax(r), { paid: 100, owed: 0 });
  assert.equal(g.taxOwed(r), 0);
  assert.equal(r.tax, undefined);
  assert.deepEqual(g.payTax(r), { paid: 0, owed: 0 });
  assert.ok(g.payTax({ seals: 5, tax: { owed: 10 } }, -3).error);
});

test('unpaid tax blocks games and chat; a chat revoke blocks only chat; waiving clears it', () => {
  const clean = { seals: 1 };
  assert.equal(g.chatBlockReason(clean), '');
  assert.equal(g.gameBlockReason(clean), '');
  const taxed = { seals: 1, tax: { owed: 1234.5 } };
  assert.match(g.chatBlockReason(taxed), /1,234\.5/);
  assert.match(g.gameBlockReason(taxed), /play games/);
  const revoked = { seals: 1, chatRevoked: { by: 'Gina', reason: 'spam' } };
  assert.match(g.chatBlockReason(revoked), /spam/);
  assert.equal(g.gameBlockReason(revoked), '');
  assert.equal(g.waiveTax(taxed), 1234.5);
  assert.equal(g.chatBlockReason(taxed), '');
});

test('enforcement middleware blocks only the right requests', () => {
  const db = { users: { bob: { username: 'Bob', seals: 0, tax: { owed: 10 } }, ann: { username: 'Ann', seals: 0 }, cat: { username: 'Cat', seals: 0, chatRevoked: { reason: '' } } } };
  const mw = g.enforcement(() => db);
  const run = (user, method, path) => {
    const out = { status: 200 };
    const res = { set() { return res; }, status(c) { out.status = c; return res; }, json() { return res; }, type() { return res; }, send() { return res; } };
    let passed = false;
    mw({ session: { user }, method, path }, res, () => { passed = true; });
    return passed ? 200 : out.status;
  };
  assert.equal(run('Bob', 'GET', '/1/game/index.html'), 403);
  assert.equal(run('Bob', 'POST', '/api/seals/playtime-ping'), 403);
  assert.equal(run('Bob', 'POST', '/api/chat/messages'), 403);
  assert.equal(run('Bob', 'GET', '/api/chat/messages'), 200);   // reading is fine
  assert.equal(run('Bob', 'POST', '/api/tax/pay'), 200);         // paying is fine
  assert.equal(run('Bob', 'POST', '/api/seals/daily'), 200);     // earning Seals is fine
  assert.equal(run('Bob', 'GET', '/tools/x/index.html'), 200);
  assert.equal(run('Ann', 'GET', '/1/game/index.html'), 200);
  assert.equal(run('Ann', 'POST', '/api/chat/messages'), 200);
  assert.equal(run('Cat', 'POST', '/api/chat/messages'), 403);
  assert.equal(run('Cat', 'GET', '/1/game/index.html'), 200);
  assert.equal(run(undefined, 'POST', '/api/chat/messages'), 200);
});

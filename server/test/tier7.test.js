'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const t7 = require('../tier7');
const aa = require('../admin-abuse');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const NOW = Date.UTC(2026, 10, 29, 12, 0, 0); // Sun 29 Nov 2026, 12:00 UTC
const noop = () => {};
const mkDb = () => ({ users: { ann: { username: 'Ann', seals: 10 }, bob: { username: 'Bob', seals: 10, muted: true, jailed: true, suspendedUntil: 'x' } } });

test('temporary Frontman expires by itself', () => {
  const db = mkDb();
  const s = t7.getState(db);
  s.tempFrontmen.push({ username: 'Ann', grantedBy: 'root', expiresAt: NOW + HOUR });
  assert.equal(t7.isTempFrontman(db, 'ann', NOW), true);
  assert.equal(t7.isTempFrontman(db, 'ANN', NOW + HOUR - 1), true);
  assert.equal(t7.isTempFrontman(db, 'ann', NOW + HOUR), false);
  const r = t7.sweep(db, NOW + HOUR + 1);
  assert.equal(r.changed, true);
  assert.equal(s.tempFrontmen.length, 0);
  assert.equal(r.notes[0].username, 'Ann');
});

test('parseTempFrontman bounds the hours', () => {
  assert.equal(t7.parseTempFrontman({}).hours, 24);
  assert.equal(t7.parseTempFrontman({ hours: 6 }).hours, 6);
  assert.equal(t7.parseTempFrontman({ hours: 0 }).ok, false);
  assert.equal(t7.parseTempFrontman({ hours: 24 * 31 }).ok, false);
  assert.equal(t7.parseTempFrontman({ hours: 'x' }).ok, false);
});

test('trivia: normalising, several answers, and only the first correct answer wins', () => {
  assert.equal(t7.normalizeAnswer('  Páris!! '), 'paris');
  const p = t7.parseTrivia({ question: 'Capital of France?', answer: 'Paris | the city of light', amount: 20, seconds: 30 });
  assert.equal(p.ok, true);
  assert.deepEqual(p.answers, ['paris', 'the city of light']);
  assert.equal(t7.parseTrivia({ question: '', answer: 'x' }).ok, false);
  assert.equal(t7.parseTrivia({ question: 'q', answer: ' | ' }).ok, false);
  assert.equal(t7.triviaMatches(p, 'PARIS'), true);
  assert.equal(t7.triviaMatches(p, "it's paris, obviously"), true);
  assert.equal(t7.triviaMatches(p, 'parisian'), false);          // whole words only
  assert.equal(t7.triviaMatches(p, 'london'), false);

  const db = mkDb();
  t7.getState(db).trivia = { id: 't', question: 'q', answers: p.answers, display: 'Paris', amount: 20, by: 'Root', endsAt: NOW + MIN, winner: null };
  const ann = db.users.ann;
  assert.equal(t7.checkTrivia(db, ann, 'wrong', NOW, noop, noop), null);
  assert.equal(ann.seals, 10);
  const minted = [];
  const win = t7.checkTrivia(db, ann, 'Paris', NOW, (d, f, k, a) => minted.push([f, k, a]), noop);
  assert.equal(win.winner, 'Ann');
  assert.equal(ann.seals, 30);
  assert.deepEqual(minted, [['minted', 'tier7-trivia', 20]]);
  assert.equal(t7.getState(db).trivia, null);
  assert.equal(t7.checkTrivia(db, db.users.bob, 'Paris', NOW, noop, noop), null); // already won
});

test('trivia: host, shadow-muted players and late answers can not win', () => {
  const db = mkDb();
  const mk = () => { t7.getState(db).trivia = { id: 't', question: 'q', answers: ['x'], display: 'x', amount: 5, by: 'Ann', endsAt: NOW + MIN, winner: null }; };
  mk();
  assert.equal(t7.checkTrivia(db, db.users.ann, 'x', NOW, noop, noop), null); // host
  t7.getState(db).shadowMuted.bob = { by: 'r', at: NOW, until: null };
  assert.equal(t7.checkTrivia(db, db.users.bob, 'x', NOW, noop, noop), null); // shadow muted
  delete t7.getState(db).shadowMuted.bob;
  assert.equal(t7.checkTrivia(db, db.users.bob, 'x', NOW + 2 * MIN, noop, noop), null); // too late
});

test('market crash and boom scale prices only while running', () => {
  const db = mkDb();
  assert.equal(t7.marketFactor(db, NOW), 1);
  const p = t7.parseMarketEvent({ kind: 'crash', percent: 30, minutes: 10 });
  assert.equal(p.ok, true);
  t7.getState(db).marketEvent = { kind: 'crash', percent: 30, factor: 0.7, endsAt: NOW + 10 * MIN };
  assert.equal(t7.marketFactor(db, NOW), 0.7);
  assert.equal(t7.marketFactor(db, NOW + 10 * MIN), 1);
  assert.equal(t7.parseMarketEvent({ kind: 'crash', percent: 95 }).ok, false);
  assert.equal(t7.parseMarketEvent({ kind: 'boom', percent: 150 }).ok, true);
  assert.equal(t7.parseMarketEvent({ kind: 'wobble' }).ok, false);
});

test('shop sale: discounts paid items, keeps free items free, never below 1', () => {
  const db = mkDb();
  assert.equal(t7.salePrice(db, 100, NOW), 100);
  t7.getState(db).sale = { percent: 25, endsAt: NOW + MIN };
  assert.equal(t7.salePrice(db, 100, NOW), 75);
  assert.equal(t7.salePrice(db, 0, NOW), 0);
  assert.equal(t7.salePrice(db, 1, NOW), 1);
  assert.equal(t7.salePrice(db, 100, NOW + 2 * MIN), 100);
  t7.getState(db).sale = { percent: 90, endsAt: NOW + MIN };
  assert.equal(t7.salePrice(db, 3, NOW), 1);
});

test('bounty, crown and theme validation', () => {
  assert.equal(t7.parseBounty({ username: 'x', amount: 100, hours: 2 }).ok, true);
  assert.equal(t7.parseBounty({ username: '', amount: 100 }).ok, false);
  assert.equal(t7.parseBounty({ username: 'x', amount: 0 }).ok, false);
  assert.equal(t7.parseBounty({ username: 'x', amount: 99999 }).ok, false);
  assert.equal(t7.parseCrown({ username: 'x' }).minutes, 60);
  assert.equal(t7.parseCrown({ username: 'x', minutes: 5000 }).ok, false);
  assert.equal(t7.parseTheme({ theme: 'halloween' }).ok, true);
  assert.equal(t7.parseTheme({ theme: 'nope' }).ok, false);
  assert.ok(t7.themeCatalog().some(t => t.id === 'christmas'));
});

test('treasure chest validation', () => {
  const c = t7.parseChest({ amount: '25', seconds: 45, message: '  Look   up! ' });
  assert.deepEqual([c.ok, c.amount, c.seconds, c.message], [true, 25, 45, 'Look up!']);
  assert.equal(t7.parseChest({ amount: 0 }).ok, false);
  assert.equal(t7.parseChest({ seconds: 5 }).ok, false);
});

test('shadow mute: expires, and hides messages from everyone but the author', () => {
  const db = mkDb();
  const p = t7.parseShadowMute({ username: 'ann', minutes: 5 });
  assert.equal(p.ok, true);
  t7.getState(db).shadowMuted.ann = { by: 'r', at: NOW, until: NOW + 5 * MIN };
  assert.equal(t7.isShadowMuted(db, 'ANN', NOW), true);
  assert.equal(t7.isShadowMuted(db, 'ann', NOW + 5 * MIN), false);
  t7.getState(db).shadowMuted.bob = { by: 'r', at: NOW, until: null };
  assert.equal(t7.isShadowMuted(db, 'bob', NOW + 99 * HOUR), true);
  const msg = { id: 1, username: 'Bob', text: 'hi', shadow: true };
  assert.equal(t7.canSeeMessage(msg, 'Bob'), true);
  assert.equal(t7.canSeeMessage(msg, 'ann'), false);
  assert.equal(t7.canSeeMessage(msg, null), false);
  assert.equal(t7.canSeeMessage({ id: 2, username: 'Bob', text: 'hi' }, 'ann'), true);
  assert.equal('shadow' in t7.publicMessage(msg), false); // the flag never reaches a browser
});

test('slow mode and chat freeze', () => {
  const db = mkDb();
  const s = t7.getState(db);
  assert.equal(t7.chatGate(db, 'general', 'ann', false, NOW), null);
  s.rooms.general = { slowSeconds: 10 };
  assert.equal(t7.chatGate(db, 'general', 'ann', false, NOW), null);
  t7.noteChatSent('general', 'ann', NOW);
  const g = t7.chatGate(db, 'general', 'ann', false, NOW + 3000);
  assert.equal(g.status, 429);
  assert.match(g.error, /7s/);
  assert.equal(t7.chatGate(db, 'general', 'ann', false, NOW + 10000), null);
  assert.equal(t7.chatGate(db, 'general', 'ann', true, NOW + 3000), null);            // staff
  assert.equal(t7.chatGate(db, 'dm:a:b', 'ann', false, NOW + 3000), null);            // DMs
  assert.equal(t7.chatGate(db, 'other', 'ann', false, NOW + 3000), null);             // other rooms
  s.rooms.general.frozenUntil = NOW + 5 * MIN;
  const f = t7.chatGate(db, 'general', 'bob', false, NOW);
  assert.equal(f.status, 403);
  assert.equal(t7.chatGate(db, 'general', 'bob', true, NOW), null);
  assert.equal(t7.chatGate(db, 'general', 'bob', false, NOW + 5 * MIN), null);
  const r = t7.sweep(db, NOW + 6 * MIN);
  assert.ok(r.pushes.some(p => p.kind === 'room-mode'));
});

test('signup lock', () => {
  const db = mkDb();
  assert.equal(t7.signupLockError(db, NOW), null);
  t7.getState(db).signupLock = { by: 'r', endsAt: NOW + 30 * MIN, message: '' };
  assert.match(t7.signupLockError(db, NOW), /paused/);
  t7.getState(db).signupLock.message = 'Back soon';
  assert.equal(t7.signupLockError(db, NOW), 'Back soon');
  assert.equal(t7.signupLockError(db, NOW + 30 * MIN), null);
});

test('audit undo: grants, seals, mutes, and what can not be undone', () => {
  const db = mkDb();
  db.tier3Admins = [];
  const deps = { ledger: (d, flow, kind, amt) => (db.led = (db.led || []).concat([[flow, kind, amt]])), actor: 'root' };

  // a revoke is undone by adding the role back
  const revoke = { id: 'a', action: 'revoke-tier3', target: 'Ann', detail: '' };
  assert.equal(t7.undoStatus(db, revoke, NOW).ok, true);
  t7.applyUndo(db, revoke, deps, NOW);
  assert.deepEqual(db.tier3Admins, ['Ann']);
  assert.equal(t7.undoStatus(db, revoke, NOW).ok, false);          // they already have it again

  // a grant is undone by removing it
  const grant = { id: 'b', action: 'grant-tier3', target: 'Ann', detail: '' };
  assert.equal(t7.undoStatus(db, grant, NOW).ok, true);
  t7.applyUndo(db, grant, deps, NOW);
  assert.deepEqual(db.tier3Admins, []);

  // seals
  const give = { id: 'c', action: 'give-seals', target: 'Ann', detail: '+25' };
  t7.applyUndo(db, give, deps, NOW);
  assert.equal(db.users.ann.seals, 0);                            // 10 - min(25, 10): never below zero
  const take = { id: 'd', action: 'revoke-seals', target: 'Ann', detail: '-15' };
  t7.applyUndo(db, take, deps, NOW);
  assert.equal(db.users.ann.seals, 15);
  assert.equal(t7.undoStatus(db, { action: 'give-seals', target: 'Ann', detail: 'oops' }, NOW).ok, false);

  // mute / jail / suspend
  t7.applyUndo(db, { action: 'mute', target: 'Bob' }, deps, NOW);
  t7.applyUndo(db, { action: 'jail', target: 'Bob' }, deps, NOW);
  t7.applyUndo(db, { action: 'suspend', target: 'Bob' }, deps, NOW);
  assert.deepEqual([db.users.bob.muted, db.users.bob.jailed, db.users.bob.suspendedUntil], [false, false, null]);
  assert.equal(t7.undoStatus(db, { action: 'mute', target: 'Bob' }, NOW).ok, false);   // not muted any more

  // things that must refuse
  assert.equal(t7.undoStatus(db, { action: 'ban', target: 'Ann' }, NOW).ok, false);
  assert.equal(t7.undoStatus(db, { action: 'undo', target: 'Ann' }, NOW).ok, false);
  assert.equal(t7.undoStatus(db, { action: 'mute', target: 'Ann', undone: {} }, NOW).ok, false);
  assert.equal(t7.undoStatus(db, { action: 'revoke-tier3', target: 'Ghost' }, NOW).ok, false);
  assert.equal(t7.undoStatus(db, { action: 'revoke-frontman', target: 'Ann', detail: 'temporary access, by Severity' }, NOW).ok, false);
});

test('computeNextRun: once, daily and weekly in the admin\'s own time zone', () => {
  // UTC-8 (getTimezoneOffset = 480). 12:00 UTC is 04:00 local on Sunday 29 Nov.
  const base = { tzOffset: 480 };
  assert.equal(t7.computeNextRun({ repeat: 'once', at: NOW + 1 }, NOW), NOW + 1);
  assert.equal(t7.computeNextRun({ repeat: 'once', at: NOW }, NOW), null);
  const daily = t7.computeNextRun(Object.assign({ repeat: 'daily', hour: 18, minute: 30 }, base), NOW);
  assert.equal(new Date(daily).toISOString(), '2026-11-30T02:30:00.000Z');   // 18:30 local on the 29th
  // 03:00 local today (11:00Z) has already passed at 04:00 local, so it rolls to tomorrow
  const earlier = t7.computeNextRun(Object.assign({ repeat: 'daily', hour: 3, minute: 0 }, base), NOW);
  assert.equal(new Date(earlier).toISOString(), '2026-11-30T11:00:00.000Z');
  // weekly on Wednesday (3) at 09:00 local
  const wed = t7.computeNextRun(Object.assign({ repeat: 'weekly', days: [3], hour: 9, minute: 0 }, base), NOW);
  assert.equal(new Date(wed).toISOString(), '2026-12-02T17:00:00.000Z');
  assert.equal(new Date(wed - 8 * HOUR).getUTCDay(), 3);
});

test('parseSchedule validates, and only Seal Rain and Lucky Hour can be scheduled', () => {
  const ok = t7.parseSchedule({ type: 'seal-rain', amount: 5, repeat: 'daily', hour: 20, minute: 0, tzOffset: 480 }, aa, NOW);
  assert.equal(ok.ok, true);
  assert.ok(ok.schedule.nextRunAt > NOW);
  assert.equal(ok.schedule.event.amount, 5);
  assert.equal(t7.parseSchedule({ type: 'jackpot', repeat: 'daily', hour: 1, minute: 1, tzOffset: 0 }, aa, NOW).ok, false);
  assert.equal(t7.parseSchedule({ type: 'seal-rain', repeat: 'once', at: new Date(NOW - 1000).toISOString() }, aa, NOW).ok, false);
  assert.equal(t7.parseSchedule({ type: 'seal-rain', repeat: 'once', at: 'junk' }, aa, NOW).ok, false);
  assert.equal(t7.parseSchedule({ type: 'seal-rain', repeat: 'weekly', hour: 1, minute: 1, tzOffset: 0, days: [] }, aa, NOW).ok, false);
  assert.equal(t7.parseSchedule({ type: 'seal-rain', amount: 5000, repeat: 'daily', hour: 1, minute: 1, tzOffset: 0 }, aa, NOW).ok, false);
  assert.equal(t7.parseSchedule({ type: 'double-seals', repeat: 'once', at: new Date(NOW + HOUR).toISOString() }, aa, NOW).ok, true);
});

test('game spotlight: bonus is capped per player and only for the featured game', () => {
  const games = [{ id: 'g1', name: 'Game One' }];
  assert.equal(t7.parseSpotlight({ gameId: 'nope' }, games).ok, false);
  const p = t7.parseSpotlight({ gameId: 'g1', bonusPerMinute: 6, maxPerPlayer: 10 }, games);
  assert.equal(p.ok, true);
  const db = mkDb();
  t7.getState(db).spotlight = { gameId: 'g1', bonusPerMinute: 6, maxPerPlayer: 10, endsAt: NOW + HOUR, earned: {} };
  const led = [];
  const ledger = (d, f, k, a) => led.push(a);
  assert.equal(t7.spotlightBonus(db, db.users.ann, 'g2', 60, NOW, ledger), 0);           // wrong game
  assert.equal(t7.spotlightBonus(db, db.users.ann, 'g1', 60, NOW, ledger), 6);           // one minute
  assert.equal(t7.spotlightBonus(db, db.users.ann, 'g1', 60, NOW, ledger), 4);           // cap leaves 4
  assert.equal(t7.spotlightBonus(db, db.users.ann, 'g1', 60, NOW, ledger), 0);           // capped out
  assert.equal(db.users.ann.seals, 20);
  assert.deepEqual(led, [6, 4]);
  assert.equal(t7.spotlightBonus(db, db.users.bob, 'g1', 60, NOW + 2 * HOUR, ledger), 0); // over
});

test('effects snapshot hides ghosts from the bounty "online" flag', () => {
  const db = mkDb();
  t7.getState(db).bounties.push({ id: 'b1', target: 'Ann', amount: 50, placedBy: 'r', expiresAt: NOW + HOUR });
  const on = () => true;
  assert.equal(t7.effectsSnapshot(db, NOW, { online: on, isGhost: () => false }).bounties[0].targetOnline, true);
  assert.equal(t7.effectsSnapshot(db, NOW, { online: on, isGhost: () => true }).bounties[0].targetOnline, false);
  assert.equal(t7.effectsSnapshot(db, NOW + 2 * HOUR, { online: on }).bounties.length, 0);
});

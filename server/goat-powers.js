'use strict';
// Goat (tier 8) powers, on top of the market controls in market.js:
//
//   * veto a poll made by an admin (never one made by the owner: a Severity)
//   * take away a player's shares, or their whole net worth (shares + Seals), in the stock market
//   * tax a player from 1 to 1 quadrillion Seals; until it is paid they can't play games or chat
//   * revoke a player's chat, and give it back
//
// Goat and Severity accounts can't be taxed, seized from or chat-revoked by a Goat (same protection
// as bans); a Severity can act on a Goat. Everything is audit-logged and the target is told.
//
// Same split as tier7.js: pure helpers (covered by test/goat-powers.test.js) and mount(app, deps).
// State lives on existing records: poll.vetoed, record.tax, record.chatRevoked, record.portfolio.

const MIN_TAX = 1;
const MAX_TAX = 1e15;          // 1 quadrillion
const REASON_MAX = 140;

function lower(s) { return String(s || '').toLowerCase(); }
function round2(n) { return Math.round(n * 100) / 100; }
function cleanText(raw, max) { return String(raw || '').replace(/\s+/g, ' ').trim().slice(0, max); }
function money(n) { return Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 }); }

/* ----------------------------------------------------------------- who */

/**
 * Whether `actor` may use these powers on `target`. Goat and Severity accounts are protected from
 * a Goat; a Severity may act on anyone below Severity (another Severity is protected too).
 */
function canActOn(actor, target, isTier8, isTier9) {
  if (lower(actor) === lower(target)) return { ok: false, error: 'You can’t do that to yourself.' };
  if (isTier9(target)) return { ok: false, error: 'A Severity can’t be targeted.' };
  if (isTier8(target) && !isTier9(actor)) return { ok: false, error: 'A Goat can’t be targeted by another Goat.' };
  return { ok: true };
}

/* ---------------------------------------------------------------- polls */

/** Whether a Goat can still veto this poll. The owner's polls (made by a Severity) can't be vetoed. */
function vetoCheck(poll, isTier9) {
  if (!poll) return { ok: false, status: 404, error: 'That poll doesn’t exist.' };
  if (poll.vetoed) return { ok: false, status: 409, error: 'That poll was already vetoed.' };
  if (poll.createdBy && isTier9(poll.createdBy)) return { ok: false, status: 403, error: 'That poll was made by the owner, so it can’t be vetoed.' };
  return { ok: true };
}
function applyVeto(poll, by, now) {
  poll.vetoed = { by, at: new Date(now).toISOString() };
  poll.closed = true; // a vetoed poll closes at once: no more votes, and it leaves everyone's list
}
function pollSummary(p, isTier9) {
  return {
    id: p.id, question: p.question, createdBy: p.createdBy || null, createdAt: p.createdAt,
    closed: !!p.closed, vetoed: !!p.vetoed, vetoedBy: p.vetoed ? p.vetoed.by : null,
    byOwner: !!(p.createdBy && isTier9(p.createdBy)), votes: Object.keys(p.votes || {}).length
  };
}

/* --------------------------------------------------------- seize shares */

function parseSeize(body) {
  const b = body || {};
  const username = String(b.username || '').trim();
  if (!username) return { ok: false, error: 'Username is required.' };
  const what = String(b.what || '');
  if (what !== 'shares' && what !== 'networth') return { ok: false, error: 'Pick shares or net worth.' };
  let symbol = '';
  if (b.symbol !== undefined && b.symbol !== null && String(b.symbol).trim() !== '') {
    if (what !== 'shares') return { ok: false, error: 'A single stock can only be picked when taking shares.' };
    symbol = String(b.symbol).trim().toUpperCase();
    if (!/^[A-Z]{1,8}$/.test(symbol)) return { ok: false, error: 'That isn’t a stock symbol.' };
  }
  return { ok: true, username, what, symbol };
}

/**
 * Removes shares (all, or one symbol) and, for 'networth', the Seals as well. Mutates the record.
 * Returns what was taken. `sharesValue` is the market value of the shares taken (for the log).
 */
function applySeize(db, record, what, symbol, valueOf) {
  const portfolio = record.portfolio && typeof record.portfolio === 'object' ? record.portfolio : (record.portfolio = {});
  const taken = {};
  let sharesValue = 0;
  for (const [sym, shares] of Object.entries(portfolio)) {
    if (!(shares > 0) || (symbol && sym !== symbol)) continue;
    taken[sym] = shares;
    sharesValue += valueOf(db, sym) * shares;
    portfolio[sym] = 0;
  }
  let seals = 0;
  if (what === 'networth') { seals = Math.max(0, record.seals || 0); record.seals = 0; }
  return { shares: taken, sharesValue: round2(sharesValue), seals: round2(seals) };
}

/* ------------------------------------------------------------------ tax */

function parseTax(body) {
  const b = body || {};
  const username = String(b.username || '').trim();
  if (!username) return { ok: false, error: 'Username is required.' };
  const amount = Number(b.amount);
  if (!Number.isFinite(amount) || amount < MIN_TAX || amount > MAX_TAX) {
    return { ok: false, error: `The tax must be between ${money(MIN_TAX)} and ${money(MAX_TAX)} (1 quadrillion).` };
  }
  return { ok: true, username, amount: round2(amount), reason: cleanText(b.reason, REASON_MAX) };
}
function taxOwed(record) {
  const t = record && record.tax;
  return t && t.owed > 0 ? t.owed : 0;
}
/** Adds to what the player owes (taxes stack, up to 1 quadrillion in total). */
function levyTax(record, amount, by, reason, now) {
  const owed = round2(taxOwed(record) + amount);
  if (owed > MAX_TAX) return { ok: false, error: `That would take their unpaid tax over ${money(MAX_TAX)}.` };
  record.tax = { owed, by, at: new Date(now).toISOString(), reason: reason || '' };
  return { ok: true, owed };
}
/** Takes up to `requested` (default: everything owed) from the player's Seals. Returns what was paid. */
function payTax(record, requested) {
  const owed = taxOwed(record);
  if (!owed) return { paid: 0, owed: 0 };
  let want = requested === undefined || requested === null || requested === '' ? owed : Number(requested);
  if (!Number.isFinite(want) || want <= 0) return { error: 'Enter an amount to pay.', paid: 0, owed };
  want = Math.min(want, owed, Math.max(0, record.seals || 0));
  want = round2(want);
  if (!(want > 0)) return { error: 'You don’t have any Seals to pay with.', paid: 0, owed };
  record.seals = round2(record.seals - want);
  record.tax.owed = round2(owed - want);
  if (record.tax.owed <= 0) delete record.tax;
  return { paid: want, owed: record.tax ? record.tax.owed : 0 };
}
function waiveTax(record) {
  const owed = taxOwed(record);
  delete record.tax;
  return owed;
}

/* ------------------------------------------------------------ chat/games */

function chatRevoked(record) { return !!(record && record.chatRevoked); }
/** Why this account can't chat right now, or '' if it can. */
function chatBlockReason(record) {
  if (chatRevoked(record)) return record.chatRevoked.reason ? `Your chat was revoked: ${record.chatRevoked.reason}` : 'Your chat was revoked.';
  const owed = taxOwed(record);
  if (owed > 0) return `You owe ${money(owed)} Seals in tax. Pay it to chat again.`;
  return '';
}
/** Why this account can't play games right now, or '' if it can. Only unpaid tax stops games. */
function gameBlockReason(record) {
  const owed = taxOwed(record);
  return owed > 0 ? `You owe ${money(owed)} Seals in tax. Pay it to play games again.` : '';
}
function parseRevoke(body) {
  const username = String((body && body.username) || '').trim();
  if (!username) return { ok: false, error: 'Username is required.' };
  return { ok: true, username, reason: cleanText(body && body.reason, REASON_MAX) };
}

/* ------------------------------------------------------------ middleware */

const GAME_PREFIX = '/1/';
const GAME_PING = 'POST /api/seals/playtime-ping';

/**
 * Express middleware for signed-in players: unpaid tax blocks the games, and unpaid tax or a chat
 * revoke blocks every chat write (sending, images, reactions, pins, new rooms). Reading chat is
 * left alone, and so is paying the tax, the daily Seals and everything else.
 */
function enforcement(readDB) {
  return function goatEnforcement(req, res, next) {
    const username = req.session && req.session.user;
    if (!username) return next();
    const isGame = req.path.startsWith(GAME_PREFIX) || `${req.method} ${req.path}` === GAME_PING;
    const isChatWrite = req.path.startsWith('/api/chat') && req.method !== 'GET' && req.method !== 'HEAD';
    if (!isGame && !isChatWrite) return next();
    const record = readDB().users[lower(username)];
    if (!record) return next();
    const reason = isGame ? gameBlockReason(record) : chatBlockReason(record);
    if (!reason) return next();
    res.set('Cache-Control', 'no-store');
    if (req.path.startsWith('/api/') || req.method !== 'GET') return res.status(403).json({ error: reason, taxOwed: taxOwed(record) || undefined });
    const safe = reason.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    res.status(403).type('html').send(`<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pay your tax</title><body style="font-family:system-ui,sans-serif;background:#12121a;color:#f2f2f7;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;text-align:center"><div><h2>Games are locked</h2><p>${safe}</p><p><a style="color:#a78bfa" href="/index.html">Go back and pay</a></p></div>`);
  };
}

/* ----------------------------------------------------------------- mount */

function mount(app, deps) {
  const { readDB, writeDB, requireLogin, requireTier8, audit, addNotification, sendToUser, isTier8, isTier9, ledger } = deps;
  const bad = (res, status, error) => res.status(status).json({ error });
  const findUser = (db, name) => db.users[lower(String(name || '').trim())] || null;
  const guard = (req, res, rec) => {
    const c = canActOn(req.session.user, rec.username, isTier8, isTier9);
    if (!c.ok) { bad(res, 403, c.error); return false; }
    return true;
  };
  const push = (name, payload) => sendToUser(name, 'goat', payload);

  /* ---- 1. veto a poll ---- */
  app.get('/api/goat/polls', requireTier8, (req, res) => {
    res.json((readDB().polls || []).slice().reverse().map(p => pollSummary(p, isTier9)));
  });
  app.post('/api/goat/polls/:id/veto', requireTier8, (req, res) => {
    const db = readDB();
    const poll = (db.polls || []).find(p => p.id === req.params.id);
    const c = vetoCheck(poll, isTier9);
    if (!c.ok) return bad(res, c.status, c.error);
    applyVeto(poll, req.session.user, Date.now());
    audit(db, req.session.user, 'poll-veto', poll.createdBy || null, poll.question);
    writeDB(db);
    if (typeof deps.onPollsChanged === 'function') deps.onPollsChanged();
    res.json(pollSummary(poll, isTier9));
  });

  /* ---- 2. take away shares / net worth ---- */
  app.post('/api/goat/market/seize', requireTier8, (req, res) => {
    const p = parseSeize(req.body);
    if (!p.ok) return bad(res, 400, p.error);
    const db = readDB();
    const rec = findUser(db, p.username);
    if (!rec) return bad(res, 404, 'No account with that username exists.');
    if (!guard(req, res, rec)) return;
    if (p.symbol && !(db.market && db.market.stocks && db.market.stocks[p.symbol])) return bad(res, 404, 'No such stock.');
    const valueOf = (d, sym) => (d.market && d.market.stocks && d.market.stocks[sym] ? Number(d.market.stocks[sym].price) || 0 : 0);
    const took = applySeize(db, rec, p.what, p.symbol, valueOf);
    const nothing = !Object.keys(took.shares).length && !(took.seals > 0);
    if (nothing) return bad(res, 409, p.what === 'networth' ? 'They have no shares or Seals to take.' : 'They have no shares to take.');
    if (took.seals > 0) ledger(db, 'burned', 'goat-seize', took.seals);
    const list = Object.entries(took.shares).map(([s, n]) => `${n} ${s}`).join(', ');
    const detail = (p.what === 'networth' ? 'net worth' : 'shares') + (list ? ` (${list}, worth about ${money(took.sharesValue)})` : '') + (took.seals > 0 ? `, ${money(took.seals)} Seals` : '');
    audit(db, req.session.user, p.what === 'networth' ? 'market-seize-networth' : 'market-seize-shares', rec.username, detail);
    addNotification(rec, p.what === 'networth'
      ? 'A Goat took your net worth: all your shares and Seals.'
      : `A Goat took your shares${p.symbol ? ' in ' + p.symbol : ''}.`);
    writeDB(db);
    push(rec.username, { kind: 'seized', what: p.what });
    res.json({ ok: true, shares: took.shares, sharesValue: took.sharesValue, seals: took.seals });
  });

  /* ---- 3. tax ---- */
  const taxList = db => Object.values(db.users).filter(r => taxOwed(r) > 0)
    .map(r => ({ username: r.username, owed: r.tax.owed, by: r.tax.by, at: r.tax.at, reason: r.tax.reason || '' }));
  app.get('/api/goat/tax', requireTier8, (req, res) => res.json(taxList(readDB())));
  app.post('/api/goat/tax', requireTier8, (req, res) => {
    const p = parseTax(req.body);
    if (!p.ok) return bad(res, 400, p.error);
    const db = readDB();
    const rec = findUser(db, p.username);
    if (!rec) return bad(res, 404, 'No account with that username exists.');
    if (!guard(req, res, rec)) return;
    const r = levyTax(rec, p.amount, req.session.user, p.reason, Date.now());
    if (!r.ok) return bad(res, 400, r.error);
    audit(db, req.session.user, 'tax-levy', rec.username, `${money(p.amount)} Seals (owes ${money(r.owed)})` + (p.reason ? ': ' + p.reason : ''));
    addNotification(rec, `A Goat taxed you ${money(p.amount)} Seals${p.reason ? ' (' + p.reason + ')' : ''}. Until you pay it, you can’t play games or chat.`);
    writeDB(db);
    push(rec.username, { kind: 'tax', owed: r.owed });
    res.status(201).json({ ok: true, owed: r.owed, taxed: taxList(db) });
  });
  app.post('/api/goat/tax/waive', requireTier8, (req, res) => {
    const db = readDB();
    const rec = findUser(db, req.body && req.body.username);
    if (!rec) return bad(res, 404, 'No account with that username exists.');
    const owed = waiveTax(rec);
    if (!owed) return bad(res, 409, 'They don’t owe any tax.');
    audit(db, req.session.user, 'tax-waive', rec.username, `${money(owed)} Seals forgiven`);
    addNotification(rec, 'Your tax was waived. You can play games and chat again.');
    writeDB(db);
    push(rec.username, { kind: 'tax', owed: 0 });
    res.json({ ok: true, taxed: taxList(db) });
  });

  // The taxed player's side: see what is owed and pay it (partly or fully) with Seals.
  app.get('/api/tax', (req, res) => {
    const rec = req.session && req.session.user ? readDB().users[lower(req.session.user)] : null;
    res.set('Cache-Control', 'no-store').json({ signedIn: !!rec, owed: rec ? taxOwed(rec) : 0, by: rec && rec.tax ? rec.tax.by : null, reason: rec && rec.tax ? rec.tax.reason || '' : '', seals: rec ? rec.seals : 0 });
  });
  app.post('/api/tax/pay', requireLogin, (req, res) => {
    const db = readDB();
    const rec = findUser(db, req.session.user);
    if (!rec) return bad(res, 404, 'No such account.');
    const r = payTax(rec, req.body && req.body.amount);
    if (r.error) return bad(res, 400, r.error);
    if (!(r.paid > 0)) return bad(res, 409, 'You don’t owe any tax.');
    ledger(db, 'burned', 'tax', r.paid);
    audit(db, rec.username, 'tax-pay', rec.username, `${money(r.paid)} Seals${r.owed > 0 ? ', still owes ' + money(r.owed) : ', paid off'}`);
    writeDB(db);
    res.json({ ok: true, paid: r.paid, owed: r.owed, seals: rec.seals });
  });

  /* ---- 4. revoke chat ---- */
  const revokedList = db => Object.values(db.users).filter(chatRevoked)
    .map(r => ({ username: r.username, by: r.chatRevoked.by, at: r.chatRevoked.at, reason: r.chatRevoked.reason || '' }));
  app.get('/api/goat/chat-revoked', requireTier8, (req, res) => res.json(revokedList(readDB())));
  app.post('/api/goat/chat-revoke', requireTier8, (req, res) => {
    const p = parseRevoke(req.body);
    if (!p.ok) return bad(res, 400, p.error);
    const db = readDB();
    const rec = findUser(db, p.username);
    if (!rec) return bad(res, 404, 'No account with that username exists.');
    if (!guard(req, res, rec)) return;
    if (chatRevoked(rec)) return bad(res, 409, 'Their chat is already revoked.');
    rec.chatRevoked = { by: req.session.user, at: new Date().toISOString(), reason: p.reason };
    audit(db, req.session.user, 'chat-revoke', rec.username, p.reason);
    addNotification(rec, `A Goat revoked your chat${p.reason ? ': ' + p.reason : '.'}`);
    writeDB(db);
    res.status(201).json({ ok: true, revoked: revokedList(db) });
  });
  app.delete('/api/goat/chat-revoke/:username', requireTier8, (req, res) => {
    const db = readDB();
    const rec = findUser(db, req.params.username);
    if (!rec || !chatRevoked(rec)) return bad(res, 404, 'Their chat isn’t revoked.');
    delete rec.chatRevoked;
    audit(db, req.session.user, 'chat-restore', rec.username, '');
    addNotification(rec, 'Your chat was restored.');
    writeDB(db);
    res.json({ ok: true, revoked: revokedList(db) });
  });

}

module.exports = {
  MIN_TAX, MAX_TAX, REASON_MAX,
  canActOn, vetoCheck, applyVeto, pollSummary,
  parseSeize, applySeize,
  parseTax, taxOwed, levyTax, payTax, waiveTax,
  chatRevoked, chatBlockReason, gameBlockReason, parseRevoke,
  enforcement, mount
};

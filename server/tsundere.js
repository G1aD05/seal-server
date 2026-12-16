'use strict';
// Tsundere: a playful badge, not a numbered tier. Set only via TSUNDERE_USERNAMES / data/tsundere.json
// (see isTsundere() in server.js) — like Tier 7/8/9, no tier (Administrator+, Goat or Severity
// included) can grant or revoke it in-app; only whoever controls the deployment can. It carries no
// moderation power over other accounts; what it adds:
//   * a gift: send someone Seals with a flustered preset message
//   * a "baka" pop-up: a harmless cosmetic reaction on someone's screen
//   * flustered site-wide banners (reuses the existing banner system)
//   * grant/revoke Goat (Tier 8) in-app, same pattern as Frontman granting Tier 4 / Overseer
//   * a self-chosen reset code: an admin can't force-reset a Tsundere's own password without it
//     (this only protects the Tsundere's own account; it grants no power over anyone else's)
//   * can't be deleted by anyone (see the delete-account route in server.js)
//   * hidden from the Tier 3 user-management table for everyone below Frontman (see adminUserSummary
//     filtering in server.js); Frontman and up still see it, so it stays auditable.
//
// db.tsundereResetCodes ({ [username]: bcryptHash }) is created lazily; there is no in-app grant
// list anymore (see server.js's isTsundere, which reads the env var / file only).

const crypto = require('crypto');

const GIFT_MESSAGES = [
  "It's not like I wanted to give you these or anything, b-baka!",
  "H-here. Don't get used to it.",
  "I only did this because I had extra. Don't read into it!",
  "Take it and don't say I never did anything for you.",
  "This doesn't mean anything, okay?! Just... take the Seals."
];

const GIFT_AMOUNT = { def: 25, min: 1, max: 500 };
const BANNER_MAX = 200;

function clampAmount(n) {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return GIFT_AMOUNT.def;
  return Math.min(GIFT_AMOUNT.max, Math.max(GIFT_AMOUNT.min, v));
}

// Whether an account holds Tsundere is decided in server.js (TSUNDERE_USERNAMES / data/tsundere.json
// — see isTsundere() there). This module never decides membership itself; every caller here passes
// in that same function so there's exactly one source of truth for who has the badge.

/**
 * Returns true (and should 403) when a Tsundere account's password reset needs a code that wasn't
 * given, or the code given doesn't match. The account holder resetting their own password some
 * other way (e.g. a normal forgot-password flow) isn't affected — this only gates an admin
 * resetting someone else's password, same as the existing reset-password route.
 */
function blockedByMissingResetCode(db, record, suppliedCode, bcrypt, isTsundereFn) {
  if (!isTsundereFn(record.username)) return false;
  const hash = (db.tsundereResetCodes || {})[record.username.toLowerCase()];
  if (!hash) return false; // this Tsundere never set a code, so nothing extra to check
  if (!suppliedCode || !bcrypt.compareSync(String(suppliedCode), hash)) return true;
  return false;
}

function mount(app, deps) {
  const {
    readDB, writeDB, requireLogin, audit, ledger, addNotification, sendToUser,
    isTier6, isTier8, isTsundere, bcrypt, broadcastBanner
  } = deps;

  function requireTsundere(req, res, next) {
    if (!req.session.user || !isTsundere(req.session.user)) {
      return res.status(403).json({ error: 'Tsundere only.' });
    }
    requireLogin(req, res, next);
  }

  // ── Tsundere's own abilities ──────────────────────────────────────
  app.post('/api/tsundere/gift', requireTsundere, (req, res) => {
    const { username, message } = req.body || {};
    const db = readDB();
    const record = db.users[String(username || '').trim().toLowerCase()];
    if (!record) return res.status(404).json({ error: 'No account with that username exists.' });
    if (record.username.toLowerCase() === req.session.user.toLowerCase()) {
      return res.status(400).json({ error: "You can't gift yourself." });
    }
    const amount = clampAmount(req.body && req.body.amount);
    const text = (message && GIFT_MESSAGES.includes(message)) ? message
      : GIFT_MESSAGES[Math.floor(Math.random() * GIFT_MESSAGES.length)];
    record.seals = (Number(record.seals) || 0) + amount;
    ledger(db, 'minted', 'tsundere-gift', amount);
    addNotification(record, `A Tsundere sent you ${amount} Seals: "${text}"`);
    sendToUser(record.username, 'tsundere-gift', { from: req.session.user, amount, message: text });
    audit(db, req.session.user, 'tsundere-gift', record.username, `${amount} Seals`);
    writeDB(db);
    res.json({ ok: true, amount, message: text });
  });

  app.post('/api/tsundere/baka', requireTsundere, (req, res) => {
    const { username } = req.body || {};
    const db = readDB();
    const record = db.users[String(username || '').trim().toLowerCase()];
    if (!record) return res.status(404).json({ error: 'No account with that username exists.' });
    sendToUser(record.username, 'tsundere-baka', { from: req.session.user });
    res.json({ ok: true });
  });

  app.post('/api/tsundere/banner', requireTsundere, (req, res) => {
    const text = String((req.body && req.body.text) || '').trim().slice(0, BANNER_MAX);
    if (!text) return res.status(400).json({ error: 'Banner text is required.' });
    const db = readDB();
    db.banner = { text, style: 'tsundere', setBy: req.session.user, setAt: new Date().toISOString() };
    audit(db, req.session.user, 'tsundere-banner', '', text);
    writeDB(db);
    broadcastBanner(db.banner);
    res.json({ ok: true });
  });

  // ── Grant/revoke Goat (Tier 8) ────────────────────────────────────
  app.get('/api/tsundere/goat', requireTsundere, (req, res) => {
    res.json({ granted: readDB().goatAdmins || [] });
  });
  app.post('/api/tsundere/goat', requireTsundere, (req, res) => {
    const { username } = req.body || {};
    if (!username || !String(username).trim()) return res.status(400).json({ error: 'Username is required.' });
    const db = readDB();
    const record = db.users[String(username).trim().toLowerCase()];
    if (!record) return res.status(404).json({ error: 'No account with that username exists.' });
    if (isTier8(record.username)) return res.status(400).json({ error: 'That account already has Goat or higher.' });
    db.goatAdmins = db.goatAdmins || [];
    const lower = record.username.toLowerCase();
    if (!db.goatAdmins.some(u => u.toLowerCase() === lower)) {
      db.goatAdmins.push(record.username);
      audit(db, req.session.user, 'grant-goat', record.username, 'by Tsundere');
      writeDB(db);
    }
    res.status(201).json({ granted: db.goatAdmins });
  });
  app.delete('/api/tsundere/goat/:username', requireTsundere, (req, res) => {
    const db = readDB();
    const lower = String(req.params.username).toLowerCase();
    const before = (db.goatAdmins || []).length;
    db.goatAdmins = (db.goatAdmins || []).filter(u => u.toLowerCase() !== lower);
    if (db.goatAdmins.length === before) {
      return res.status(404).json({ error: 'That account wasn\u2019t granted Goat here.' });
    }
    audit(db, req.session.user, 'revoke-goat', req.params.username, 'by Tsundere');
    writeDB(db);
    res.json({ granted: db.goatAdmins });
  });

  // ── Self-chosen reset code (protects only the Tsundere's own account) ──
  app.post('/api/tsundere/reset-code', requireTsundere, (req, res) => {
    const code = String((req.body && req.body.code) || '');
    const db = readDB();
    db.tsundereResetCodes = db.tsundereResetCodes || {};
    if (!code) {
      delete db.tsundereResetCodes[req.session.user.toLowerCase()];
      writeDB(db);
      return res.json({ ok: true, set: false });
    }
    if (code.length < 6) return res.status(400).json({ error: 'Code must be at least 6 characters.' });
    db.tsundereResetCodes[req.session.user.toLowerCase()] = bcrypt.hashSync(code, 10);
    writeDB(db);
    res.json({ ok: true, set: true });
  });
}

module.exports = { blockedByMissingResetCode, mount };

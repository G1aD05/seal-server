'use strict';
// Severity (Tier 9) tools, plus Administrator+ (Tier 7: grant/revoke Frontman) and Goat (Tier 8: Market Crash/Boom, see market.js): roles, live events, moderation and quality-of-life.
//
// Everything here is split in two:
//   * pure helpers that take `db` (validation, expiry, price maths, schedules, undo rules). server.js
//     and market.js call these directly, and test/tier7.test.js covers them.
//   * mount(app, deps), which registers the /api/tier7/* routes and the timer that expires and
//     schedules things. It gets everything it needs from server.js through `deps`.
//
// All state lives in db.tier7 (created lazily, so existing databases need no migration).
//
// Live pushes go out as one SSE event named "tier7" on /api/events (the same connection that
// carries the banner), so signed-out visitors get theme changes too. Every push carries a fresh
// `effects` snapshot, so a client never has to patch its own copy.

const crypto = require('crypto');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

/* ------------------------------------------------------------------ limits */

const LIMITS = {
  tempFrontmanHours: { def: 24, min: 1, max: 24 * 30 },
  chestAmount: { def: 50, min: 1, max: 1000 },
  chestSeconds: { def: 60, min: 10, max: 600 },
  triviaAmount: { def: 50, min: 1, max: 1000 },
  triviaSeconds: { def: 60, min: 10, max: 600 },
  crashPercent: { def: 30, min: 5, max: 90 },
  boomPercent: { def: 50, min: 5, max: 200 },
  marketMinutes: { def: 15, min: 1, max: 240 },
  salePercent: { def: 25, min: 5, max: 90 },
  saleMinutes: { def: 60, min: 1, max: 1440 },
  bountyAmount: { def: 100, min: 1, max: 5000 },
  bountyHours: { def: 24, min: 1, max: 168 },
  crownMinutes: { def: 60, min: 1, max: 1440 },
  themeMinutes: { def: 60, min: 1, max: 10080 },
  shadowMinutes: { def: 0, min: 0, max: 10080 }, // 0 = until lifted
  slowSeconds: { def: 5, min: 0, max: 3600 },     // 0 = off
  freezeMinutes: { def: 10, min: 1, max: 1440 },
  signupLockMinutes: { def: 60, min: 1, max: 10080 },
  spotlightBonus: { def: 2, min: 0.5, max: 10 },  // Seals per minute played
  spotlightCap: { def: 25, min: 1, max: 500 },    // Seals per player for the whole spotlight
  spotlightHours: { def: 24, min: 1, max: 168 }
};
const MESSAGE_MAX = 140;
const QUESTION_MAX = 200;
const ANSWER_MAX = 60;
const HISTORY_MAX = 30;
const SCHEDULES_MAX = 30;
const SCHEDULE_LATE_MS = 10 * MIN; // a schedule that is later than this (server was asleep) is skipped, not fired
const COOLDOWN_MS = 5 * 1000;       // between two Severity events

const THEMES = {
  halloween: { label: 'Halloween', particles: ['🎃', '🦇', '👻'] },
  christmas: { label: 'Christmas', particles: ['❄️', '🎄', '⭐'] },
  newyear: { label: 'New Year', particles: ['🎆', '🎉', '✨'] },
  valentines: { label: 'Valentine’s Day', particles: ['💖', '🌹', '💌'] },
  easter: { label: 'Easter', particles: ['🐣', '🥚', '🌷'] },
  summer: { label: 'Summer', particles: ['☀️', '🌴', '🌊'] },
  neon: { label: 'Neon Night', particles: ['✨', '💠', '⚡'] }
};

/* --------------------------------------------------------------- helpers */

function round2(n) { return Math.round(n * 100) / 100; }
function lower(s) { return String(s || '').toLowerCase(); }
function newId() { return crypto.randomBytes(6).toString('hex'); }

function readNumber(raw, spec, label, opts) {
  const v = raw === undefined || raw === null || raw === '' ? spec.def : Number(raw);
  if (!Number.isFinite(v)) return { error: `${label} must be a number.` };
  if (v < spec.min || v > spec.max) return { error: `${label} must be between ${spec.min} and ${spec.max}.` };
  return { value: opts && opts.integer ? Math.round(v) : v };
}
function cleanText(raw, max) {
  return String(raw || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** db.tier7, created and repaired on first use. */
function getState(db) {
  if (!db.tier7 || typeof db.tier7 !== 'object' || Array.isArray(db.tier7)) db.tier7 = {};
  const s = db.tier7;
  for (const k of ['tempFrontmen', 'bounties', 'schedules', 'history']) if (!Array.isArray(s[k])) s[k] = [];
  for (const k of ['shadowMuted', 'rooms']) if (!s[k] || typeof s[k] !== 'object' || Array.isArray(s[k])) s[k] = {};
  for (const k of ['chest', 'trivia', 'marketEvent', 'sale', 'crown', 'theme', 'spotlight', 'signupLock']) if (!(k in s)) s[k] = null;
  if (typeof s.lastFiredAt !== 'number') s.lastFiredAt = 0;
  return s;
}
function pushHistory(s, entry) {
  s.history.push(entry);
  if (s.history.length > HISTORY_MAX) s.history.splice(0, s.history.length - HISTORY_MAX);
}
function cooldownLeft(s, now) { return Math.max(0, s.lastFiredAt + COOLDOWN_MS - now); }
const live = (obj, now) => !!(obj && obj.endsAt > now);
const left = (obj, now) => Math.max(0, obj.endsAt - now);

/* -------------------------------------------------- 1. roles: temp Frontman */

function activeTempFrontman(db, username, now) {
  const s = db && db.tier7;
  if (!s || !Array.isArray(s.tempFrontmen)) return null;
  const l = lower(username);
  const t = s.tempFrontmen.find(x => lower(x.username) === l);
  return t && t.expiresAt > (now || Date.now()) ? t : null;
}
function isTempFrontman(db, username, now) { return !!activeTempFrontman(db, username, now); }

function parseTempFrontman(body) {
  const r = readNumber(body && body.hours, LIMITS.tempFrontmanHours, 'Hours');
  if (r.error) return { ok: false, error: r.error };
  return { ok: true, hours: r.value };
}
function tempFrontmanView(t, now) {
  return { username: t.username, grantedBy: t.grantedBy, expiresAt: t.expiresAt, remainingMs: Math.max(0, t.expiresAt - now) };
}

/* ------------------------------------------------------- 2. events: chest */

function parseChest(body) {
  const a = readNumber(body && body.amount, LIMITS.chestAmount, 'Amount');
  if (a.error) return { ok: false, error: a.error };
  const s = readNumber(body && body.seconds, LIMITS.chestSeconds, 'Seconds', { integer: true });
  if (s.error) return { ok: false, error: s.error };
  return { ok: true, amount: round2(a.value), seconds: s.value, message: cleanText(body && body.message, MESSAGE_MAX) };
}

/* ------------------------------------------------------ 2. events: trivia */

// Lower-case, accents and punctuation removed, single spaces: "  Paris!! " and "paris" compare equal.
function normalizeAnswer(text) {
  return String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim();
}
function parseTrivia(body) {
  const b = body || {};
  const question = cleanText(b.question, QUESTION_MAX);
  if (!question) return { ok: false, error: 'Write a question.' };
  // Several accepted answers can be separated with | (or a new line).
  const answers = [...new Set(String(b.answer || '').split(/[|\n]/).map(a => normalizeAnswer(a.slice(0, ANSWER_MAX))).filter(Boolean))];
  if (!answers.length) return { ok: false, error: 'Write the answer. Separate several accepted answers with |.' };
  const a = readNumber(b.amount, LIMITS.triviaAmount, 'Amount');
  if (a.error) return { ok: false, error: a.error };
  const s = readNumber(b.seconds, LIMITS.triviaSeconds, 'Seconds', { integer: true });
  if (s.error) return { ok: false, error: s.error };
  return {
    ok: true, question, answers, display: cleanText(String(b.answer || '').split(/[|\n]/)[0], ANSWER_MAX),
    amount: round2(a.value), seconds: s.value
  };
}
// True when a chat line is (or, for short lines, contains) one of the accepted answers.
function triviaMatches(trivia, text) {
  const norm = normalizeAnswer(text);
  if (!norm) return false;
  const words = norm.split(' ').length;
  return trivia.answers.some(ans => norm === ans || (words <= 8 && (' ' + norm + ' ').includes(' ' + ans + ' ')));
}

/**
 * Called for every public chat message. Returns the win ({ winner, amount, display, id }) when this
 * message answered the running round correctly, after crediting the Seals; otherwise null.
 */
function checkTrivia(db, record, text, now, ledger, addNotification) {
  const s = getState(db);
  const t = s.trivia;
  if (!t || !(t.endsAt > now) || t.winner) return null;
  if (lower(record.username) === lower(t.by)) return null;       // the host can't win their own round
  if (isShadowMuted(db, record.username, now)) return null;
  if (!triviaMatches(t, text)) return null;
  record.seals = round2(record.seals + t.amount);
  ledger(db, 'minted', 'tier7-trivia', t.amount);
  addNotification(record, `Trivia — you won ${t.amount} Seals!`);
  const win = { id: t.id, winner: record.username, amount: t.amount, display: t.display, question: t.question };
  s.trivia = null;
  pushHistory(s, { id: t.id, type: 'trivia', label: 'Trivia Round', by: t.by, at: new Date(now).toISOString(), detail: `${record.username} won ${t.amount}` });
  return win;
}

/* ------------------------------------------------- 2. events: market crash/boom */

function parseMarketEvent(body) {
  const kind = String(body && body.kind);
  if (kind !== 'crash' && kind !== 'boom') return { ok: false, error: 'Pick crash or boom.' };
  const p = readNumber(body && body.percent, kind === 'crash' ? LIMITS.crashPercent : LIMITS.boomPercent, 'Percent');
  if (p.error) return { ok: false, error: p.error };
  const m = readNumber(body && body.minutes, LIMITS.marketMinutes, 'Minutes', { integer: true });
  if (m.error) return { ok: false, error: m.error };
  return { ok: true, kind, percent: Math.round(p.value), minutes: m.value };
}
/** Multiplier applied to every stock price right now (1 when no crash or boom is running). */
function marketFactor(db, now) {
  const e = db && db.tier7 && db.tier7.marketEvent;
  return live(e, now || Date.now()) ? e.factor : 1;
}
function marketEventView(e, now) {
  return live(e, now) ? { kind: e.kind, percent: e.percent, factor: e.factor, remainingMs: left(e, now), startedBy: e.startedBy } : null;
}

/* ------------------------------------------------------- 2. events: shop sale */

function parseSale(body) {
  const p = readNumber(body && body.percent, LIMITS.salePercent, 'Discount', { integer: true });
  if (p.error) return { ok: false, error: p.error };
  const m = readNumber(body && body.minutes, LIMITS.saleMinutes, 'Minutes', { integer: true });
  if (m.error) return { ok: false, error: m.error };
  return { ok: true, percent: p.value, minutes: m.value, message: cleanText(body && body.message, MESSAGE_MAX) };
}
function saleView(sale, now) {
  return live(sale, now) ? { percent: sale.percent, remainingMs: left(sale, now), startedBy: sale.startedBy } : null;
}
/** The price a player pays right now. Free items stay free; a paid item never drops under 1 Seal. */
function salePrice(db, price, now) {
  const sale = db && db.tier7 && db.tier7.sale;
  if (!(price > 0) || !live(sale, now || Date.now())) return price;
  return Math.max(1, Math.round(price * (100 - sale.percent) / 100));
}

/* ------------------------------------------------------------- 2. bounty */

function parseBounty(body) {
  const username = String((body && body.username) || '').trim();
  if (!username) return { ok: false, error: 'Username is required.' };
  const a = readNumber(body && body.amount, LIMITS.bountyAmount, 'Reward');
  if (a.error) return { ok: false, error: a.error };
  const h = readNumber(body && body.hours, LIMITS.bountyHours, 'Hours', { integer: true });
  if (h.error) return { ok: false, error: h.error };
  return { ok: true, username, amount: round2(a.value), hours: h.value, note: cleanText(body && body.note, MESSAGE_MAX) };
}

/* -------------------------------------------------------------- 2. crown */

function parseCrown(body) {
  const username = String((body && body.username) || '').trim();
  if (!username) return { ok: false, error: 'Username is required.' };
  const m = readNumber(body && body.minutes, LIMITS.crownMinutes, 'Minutes', { integer: true });
  if (m.error) return { ok: false, error: m.error };
  return { ok: true, username, minutes: m.value };
}

/* -------------------------------------------------------------- 2. theme */

function parseTheme(body) {
  const id = String((body && body.theme) || '');
  if (!THEMES[id]) return { ok: false, error: 'Unknown theme.' };
  const m = readNumber(body && body.minutes, LIMITS.themeMinutes, 'Minutes', { integer: true });
  if (m.error) return { ok: false, error: m.error };
  return { ok: true, theme: id, minutes: m.value };
}
function themeCatalog() { return Object.entries(THEMES).map(([id, t]) => ({ id, label: t.label })); }

/* -------------------------------------------------------- 3. shadow mute */

function isShadowMuted(db, username, now) {
  const s = db && db.tier7;
  const e = s && s.shadowMuted && s.shadowMuted[lower(username)];
  return !!(e && (!e.until || e.until > (now || Date.now())));
}
function parseShadowMute(body) {
  const username = String((body && body.username) || '').trim();
  if (!username) return { ok: false, error: 'Username is required.' };
  const m = readNumber(body && body.minutes, LIMITS.shadowMinutes, 'Minutes', { integer: true });
  if (m.error) return { ok: false, error: m.error };
  return { ok: true, username, minutes: m.value, reason: cleanText(body && body.reason, 300) };
}
/** Should `viewer` get this message? A shadow-muted author's messages reach only the author. */
function canSeeMessage(msg, viewer) {
  return !msg.shadow || !!(viewer && lower(msg.username) === lower(viewer));
}
/** What the client is allowed to see: never the shadow flag itself. */
function publicMessage(msg) {
  if (!msg.shadow) return msg;
  const { shadow, ...rest } = msg; // eslint-disable-line no-unused-vars
  return rest;
}

/* ----------------------------------------------- 3. slow mode + chat freeze */

function roomRule(db, roomId, now) {
  const s = db && db.tier7;
  const r = s && s.rooms && s.rooms[roomId];
  if (!r) return { slowSeconds: 0, frozen: false, frozenFor: 0 };
  const frozen = !!(r.frozenUntil && r.frozenUntil > (now || Date.now()));
  return { slowSeconds: r.slowSeconds || 0, frozen, frozenFor: frozen ? r.frozenUntil - (now || Date.now()) : 0 };
}
const slowLast = new Map(); // "user|room" -> last accepted message time
setInterval(() => {
  const cutoff = Date.now() - 2 * HOUR;
  for (const [k, t] of slowLast) if (t < cutoff) slowLast.delete(k);
}, 30 * MIN).unref();
/**
 * Null when the message may be sent, or { status, error }. `exempt` is true for staff (Tier 3 and up),
 * who can always talk. DMs have no rules.
 */
function chatGate(db, roomId, username, exempt, now) {
  if (exempt || String(roomId).startsWith('dm:')) return null;
  const rule = roomRule(db, roomId, now);
  if (rule.frozen) {
    return { status: 403, error: `This room is frozen for another ${humanDuration(rule.frozenFor)}.` };
  }
  if (rule.slowSeconds > 0) {
    const last = slowLast.get(lower(username) + '|' + roomId) || 0;
    const wait = last + rule.slowSeconds * 1000 - now;
    if (wait > 0) return { status: 429, error: `Slow mode is on — wait ${Math.ceil(wait / 1000)}s before your next message.` };
  }
  return null;
}
function noteChatSent(roomId, username, now) {
  slowLast.set(lower(username) + '|' + roomId, now);
}
function humanDuration(ms) {
  const s = Math.max(1, Math.ceil(ms / 1000));
  if (s < 90) return s + 's';
  const m = Math.ceil(s / 60);
  if (m < 90) return m + ' min';
  return Math.ceil(m / 60) + ' h';
}

/* ------------------------------------------------------- 3. signup lock */

function signupLockView(db, now) {
  const l = db && db.tier7 && db.tier7.signupLock;
  return live(l, now || Date.now()) ? { remainingMs: left(l, now || Date.now()), message: l.message || '', by: l.by } : null;
}
function signupLockError(db, now) {
  const v = signupLockView(db, now);
  if (!v) return null;
  return v.message || `New accounts are paused for now. Try again in ${humanDuration(v.remainingMs)}.`;
}

/* ----------------------------------------------------- 3. audit log undo */

// action -> how to reverse it. 'list' ops add/remove a username on a db array (the role and permission
// grants); the rest are described in applyUndo().
const UNDO_LIST = {
  'grant-tier1': ['tier1Admins', 'remove'], 'revoke-tier1': ['tier1Admins', 'add'],
  'grant-tier3': ['tier3Admins', 'remove'], 'revoke-tier3': ['tier3Admins', 'add'],
  'grant-tier4': ['tier4Admins', 'remove'], 'revoke-tier4': ['tier4Admins', 'add'],
  'grant-overseer': ['overseerAdmins', 'remove'], 'revoke-overseer': ['overseerAdmins', 'add'],
  'grant-frontman': ['frontmanAdmins', 'remove'], 'revoke-frontman': ['frontmanAdmins', 'add'],
  'grant-tier2-mod': ['tier2Mods', 'remove'], 'revoke-tier2-mod': ['tier2Mods', 'add'],
  'grant-audio': ['audioSenders', 'remove'], 'revoke-audio': ['audioSenders', 'add'],
  'grant-ring-upload': ['ringUploaders', 'remove'], 'revoke-ring-upload': ['ringUploaders', 'add'],
  'grant-image-perms': ['imageUploaders', 'remove'], 'revoke-image-perms': ['imageUploaders', 'add']
};
const UNDO_OTHER = new Set(['give-seals', 'revoke-seals', 'mute', 'unmute', 'jail', 'unjail', 'suspend', 'shadow-mute', 'shadow-unmute']);
// The roles that can't be handed out by undoing: Severity is never granted in-app.
function undoSealsAmount(entry) {
  const m = /^[+-]?(\d+(?:\.\d+)?)/.exec(String(entry.detail || '').trim());
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 0;
}
function userRecord(db, name) { return db.users && db.users[lower(name)]; }

/**
 * Whether an entry can still be reversed, and why not. Used by the audit log list (to show the button)
 * and again by the undo route (so a stale button can't do the wrong thing).
 */
function undoStatus(db, entry, now) {
  if (!entry || !entry.action) return { ok: false, reason: 'Unknown entry.' };
  if (entry.undone) return { ok: false, reason: 'Already undone.' };
  if (entry.action === 'undo') return { ok: false, reason: 'An undo can’t be undone. Repeat the original action instead.' };
  const list = UNDO_LIST[entry.action];
  if (!list && !UNDO_OTHER.has(entry.action)) return { ok: false, reason: 'This kind of action can’t be undone.' };
  // A temporary Frontman grant ends by itself; undoing its revoke would make it permanent.
  if (entry.action === 'revoke-frontman' && /temporary/i.test(entry.detail || '')) return { ok: false, reason: 'That was a temporary grant. Grant it again instead.' };
  const target = entry.target && userRecord(db, entry.target);
  if (!target && !(list && list[1] === 'remove')) return { ok: false, reason: 'That account no longer exists.' };
  if (list) {
    const [key, op] = list;
    const has = (db[key] || []).some(u => lower(u) === lower(entry.target));
    if (op === 'remove' && !has) return { ok: false, reason: 'They no longer have it.' };
    if (op === 'add' && has) return { ok: false, reason: 'They already have it again.' };
    return { ok: true };
  }
  switch (entry.action) {
    case 'give-seals': case 'revoke-seals':
      return undoSealsAmount(entry) > 0 ? { ok: true } : { ok: false, reason: 'The amount wasn’t recorded.' };
    case 'mute': return target.muted ? { ok: true } : { ok: false, reason: 'They aren’t muted any more.' };
    case 'unmute': return target.muted ? { ok: false, reason: 'They are muted again.' } : { ok: true };
    case 'jail': return target.jailed ? { ok: true } : { ok: false, reason: 'They aren’t jailed any more.' };
    case 'unjail': return target.jailed ? { ok: false, reason: 'They are jailed again.' } : { ok: true };
    case 'suspend': return target.suspendedUntil ? { ok: true } : { ok: false, reason: 'The suspension is already over.' };
    case 'shadow-mute': return isShadowMuted(db, entry.target, now) ? { ok: true } : { ok: false, reason: 'No longer shadow-muted.' };
    case 'shadow-unmute': return isShadowMuted(db, entry.target, now) ? { ok: false, reason: 'They are shadow-muted again.' } : { ok: true };
    default: return { ok: false, reason: 'This kind of action can’t be undone.' };
  }
}

/** Reverses one entry (call undoStatus first). Returns a one-line description for the new audit entry. */
function applyUndo(db, entry, deps, now) {
  const list = UNDO_LIST[entry.action];
  const record = userRecord(db, entry.target);
  if (list) {
    const [key, op] = list;
    db[key] = db[key] || [];
    if (op === 'add') db[key].push(record ? record.username : entry.target);
    else db[key] = db[key].filter(u => lower(u) !== lower(entry.target));
    return `${op === 'add' ? 'restored' : 'removed'} ${key}`;
  }
  switch (entry.action) {
    case 'give-seals': {
      const take = Math.min(undoSealsAmount(entry), Math.max(0, record.seals));
      record.seals = round2(record.seals - take);
      deps.ledger(db, 'burned', 'admin', take);
      return `took back ${take} Seals`;
    }
    case 'revoke-seals': {
      const back = undoSealsAmount(entry);
      record.seals = round2(record.seals + back);
      deps.ledger(db, 'minted', 'admin', back);
      return `returned ${back} Seals`;
    }
    case 'mute': record.muted = false; record.mutedUntil = null; record.muteReason = ''; return 'unmuted';
    case 'unmute': record.muted = true; record.mutedUntil = null; record.muteReason = 'Restored by an undo'; return 'muted again';
    case 'jail': record.jailed = false; record.jailReason = ''; return 'released from jail';
    case 'unjail': record.jailed = true; record.jailReason = 'Restored by an undo'; return 'jailed again';
    case 'suspend': record.suspendedUntil = null; record.banReason = ''; return 'suspension lifted';
    case 'shadow-mute': delete getState(db).shadowMuted[lower(entry.target)]; return 'shadow mute lifted';
    case 'shadow-unmute':
      getState(db).shadowMuted[lower(entry.target)] = { by: deps.actor, at: now, until: null, reason: 'Restored by an undo' };
      return 'shadow-muted again';
    default: return '';
  }
}

/* ----------------------------------------------------- 4. scheduled events */

const SCHEDULABLE = { 'seal-rain': true, 'double-seals': true };

/**
 * The next time a schedule is due after `after` (ms), or null. Recurring schedules are written in the
 * admin's local time: `tzOffset` is the browser's Date#getTimezoneOffset() (minutes, UTC minus local),
 * taken when the schedule was made, so it does not follow a later daylight-saving change.
 */
function computeNextRun(s, after) {
  if (s.repeat === 'once') return s.at > after ? s.at : null;
  const off = Number(s.tzOffset) || 0;
  const local = new Date(after - off * MIN);
  const y = local.getUTCFullYear(), mo = local.getUTCMonth(), d = local.getUTCDate();
  for (let i = 0; i <= 8; i++) {
    const at = Date.UTC(y, mo, d + i, s.hour, s.minute) + off * MIN;
    const weekday = new Date(Date.UTC(y, mo, d + i)).getUTCDay();
    if (at > after && (s.repeat === 'daily' || (s.days || []).includes(weekday))) return at;
  }
  return null;
}
function parseSchedule(body, adminAbuse, now) {
  const b = body || {};
  const type = String(b.type || '');
  if (!SCHEDULABLE[type]) return { ok: false, error: 'Only Seal Rain and Lucky Hour can be scheduled.' };
  const parsed = adminAbuse.parseEvent(Object.assign({}, b, { message: b.message }));
  if (!parsed.ok) return parsed;
  const repeat = String(b.repeat || 'once');
  if (!['once', 'daily', 'weekly'].includes(repeat)) return { ok: false, error: 'Repeat must be once, daily or weekly.' };
  const s = { id: newId(), type, event: parsed.event, repeat, enabled: true, createdAt: now };
  if (repeat === 'once') {
    const at = Date.parse(b.at);
    if (!Number.isFinite(at)) return { ok: false, error: 'Pick a date and time.' };
    if (at <= now) return { ok: false, error: 'That time has already passed.' };
    if (at > now + 366 * 24 * HOUR) return { ok: false, error: 'Pick a time within the next year.' };
    s.at = at;
  } else {
    const hour = Number(b.hour), minute = Number(b.minute);
    if (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59) {
      return { ok: false, error: 'Pick a time of day.' };
    }
    const tz = Number(b.tzOffset);
    if (!Number.isFinite(tz) || Math.abs(tz) > 14 * 60) return { ok: false, error: 'Missing time zone.' };
    s.hour = hour; s.minute = minute; s.tzOffset = Math.round(tz);
    if (repeat === 'weekly') {
      const days = [...new Set((Array.isArray(b.days) ? b.days : []).map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 6))].sort();
      if (!days.length) return { ok: false, error: 'Pick at least one day of the week.' };
      s.days = days;
    }
  }
  s.nextRunAt = computeNextRun(s, now);
  return { ok: true, schedule: s };
}
function scheduleView(s, now) {
  return {
    id: s.id, type: s.type, label: s.type === 'seal-rain' ? 'Seal Rain' : 'Lucky Hour', event: s.event, repeat: s.repeat,
    at: s.at || null, hour: s.hour, minute: s.minute, days: s.days || null, tzOffset: s.tzOffset,
    enabled: !!s.enabled, nextRunAt: s.enabled ? s.nextRunAt : null, lastRunAt: s.lastRunAt || null, lastResult: s.lastResult || '',
    createdBy: s.createdBy
  };
}

/* ------------------------------------------------------ 4. game spotlight */

function parseSpotlight(body, games) {
  const gameId = String((body && body.gameId) || '');
  const game = (games || []).find(g => g.id === gameId);
  if (!game) return { ok: false, error: 'Pick a game from the library.' };
  const rate = readNumber(body && body.bonusPerMinute, LIMITS.spotlightBonus, 'Bonus per minute');
  if (rate.error) return { ok: false, error: rate.error };
  const cap = readNumber(body && body.maxPerPlayer, LIMITS.spotlightCap, 'Max per player');
  if (cap.error) return { ok: false, error: cap.error };
  const hours = readNumber(body && body.hours, LIMITS.spotlightHours, 'Hours', { integer: true });
  if (hours.error) return { ok: false, error: hours.error };
  return { ok: true, gameId, gameName: game.name || game.id, bonusPerMinute: round2(rate.value), maxPerPlayer: round2(cap.value), hours: hours.value };
}
function spotlightView(sp, now) {
  return live(sp, now)
    ? { gameId: sp.gameId, gameName: sp.gameName, bonusPerMinute: sp.bonusPerMinute, maxPerPlayer: sp.maxPerPlayer, remainingMs: left(sp, now), startedBy: sp.startedBy }
    : null;
}
/**
 * Extra Seals for playing the spotlight game, from the seconds the server itself measured between
 * two pings. Capped per player for the whole spotlight. Returns the amount credited (0 if none).
 */
function spotlightBonus(db, record, gameId, elapsedSeconds, now, ledger) {
  const sp = db && db.tier7 && db.tier7.spotlight;
  if (!live(sp, now) || !gameId || sp.gameId !== gameId || !(elapsedSeconds > 0)) return 0;
  sp.earned = sp.earned && typeof sp.earned === 'object' ? sp.earned : {};
  const key = lower(record.username);
  const room = Math.max(0, sp.maxPerPlayer - (sp.earned[key] || 0));
  const amount = round2(Math.min(room, sp.bonusPerMinute * (elapsedSeconds / 60)));
  if (!(amount > 0)) return 0;
  sp.earned[key] = round2((sp.earned[key] || 0) + amount);
  record.seals = round2(record.seals + amount);
  ledger(db, 'minted', 'tier7-spotlight', amount);
  return amount;
}

/* -------------------------------------------------------------- snapshot */

/** Everything a browser needs to draw the current effects. Durations are "remaining", so clocks don't matter. */
function effectsSnapshot(db, now, opts) {
  const s = getState(db);
  const online = (opts && opts.online) || (() => false);
  const isGhost = (opts && opts.isGhost) || (() => false);
  return {
    theme: live(s.theme, now) ? { id: s.theme.id, label: THEMES[s.theme.id].label, particles: THEMES[s.theme.id].particles, remainingMs: left(s.theme, now) } : null,
    crown: live(s.crown, now) ? { username: s.crown.username, remainingMs: left(s.crown, now) } : null,
    market: marketEventView(s.marketEvent, now),
    sale: saleView(s.sale, now),
    spotlight: spotlightView(s.spotlight, now),
    bounties: s.bounties.filter(b => b.expiresAt > now).map(b => ({
      id: b.id, target: b.target, amount: b.amount, note: b.note || '', placedBy: b.placedBy,
      remainingMs: b.expiresAt - now, targetOnline: online(b.target) && !isGhost(b.target)
    })),
    chest: s.chest && s.chest.endsAt > now && !s.chest.claimedBy ? { id: s.chest.id, remainingMs: left(s.chest, now), by: s.chest.by, message: s.chest.message || '' } : null,
    trivia: s.trivia && s.trivia.endsAt > now ? { id: s.trivia.id, question: s.trivia.question, amount: s.trivia.amount, remainingMs: left(s.trivia, now), by: s.trivia.by } : null,
    signupLocked: !!signupLockView(db, now)
  };
}

/**
 * Removes everything that has run out and returns what to tell people. Pure apart from mutating db:
 * the caller saves it and sends the pushes. Called by the timer and lazily by the routes.
 */
function sweep(db, now) {
  const s = getState(db);
  const pushes = [];
  const notes = []; // { username, text } personal notices
  let changed = false;

  if (s.chest && !(s.chest.endsAt > now)) {
    if (!s.chest.claimedBy) pushes.push({ kind: 'chest-end', id: s.chest.id, winner: null, text: 'Nobody found the Treasure Chest in time.' });
    s.chest = null; changed = true;
  }
  if (s.trivia && !(s.trivia.endsAt > now)) {
    pushes.push({ kind: 'trivia-end', id: s.trivia.id, winner: null, answer: s.trivia.display, text: `Time’s up! The answer was “${s.trivia.display}”.` });
    pushHistory(s, { id: s.trivia.id, type: 'trivia', label: 'Trivia Round', by: s.trivia.by, at: new Date(now).toISOString(), detail: 'nobody answered' });
    s.trivia = null; changed = true;
  }
  for (const key of ['marketEvent', 'sale', 'crown', 'theme', 'spotlight', 'signupLock']) {
    if (s[key] && !(s[key].endsAt > now)) {
      pushes.push({ kind: 'effects-ended', what: key });
      s[key] = null; changed = true;
    }
  }
  const bountiesBefore = s.bounties.length;
  s.bounties = s.bounties.filter(b => b.expiresAt > now);
  if (s.bounties.length !== bountiesBefore) { pushes.push({ kind: 'effects-ended', what: 'bounty' }); changed = true; }

  for (const [roomId, r] of Object.entries(s.rooms)) {
    if (r.frozenUntil && !(r.frozenUntil > now)) {
      r.frozenUntil = 0; changed = true;
      pushes.push({ kind: 'room-mode', roomId });
    }
    if (!r.slowSeconds && !r.frozenUntil) delete s.rooms[roomId];
  }
  for (const [k, e] of Object.entries(s.shadowMuted)) {
    if (e.until && !(e.until > now)) { delete s.shadowMuted[k]; changed = true; }
  }
  const expired = s.tempFrontmen.filter(t => !(t.expiresAt > now));
  if (expired.length) {
    s.tempFrontmen = s.tempFrontmen.filter(t => t.expiresAt > now);
    for (const t of expired) notes.push({ username: t.username, text: 'Your temporary Frontman access has ended.', audit: ['frontman-expired', t.username, `temporary access from ${t.grantedBy} ended`] });
    changed = true;
  }
  return { changed, pushes, notes };
}

/* ----------------------------------------------------------------- routes */

const clients = new Set(); // every /api/events connection, signed in or not: { write(chunk) }
function addClient(c) { clients.add(c); }
function removeClient(c) { clients.delete(c); }

/**
 * @param {import('express').Express} app
 * @param {object} deps everything comes from server.js
 */
function mount(app, deps) {
  const {
    readDB, writeDB, requireTier7, requireTier8, requireTier9, requireLogin, audit, ledger, addNotification, sendToUser,
    isOnline, onlineNames, isTier6, isTier7, isTier8, isTier9, isJailed, accountBlockReason, adminAbuse, fireAbuse, configuredFrontmen, isReady
  } = deps;

  const snapshot = db => effectsSnapshot(db, Date.now(), {
    online: isOnline,
    isGhost: name => !!((db.users[lower(name)] || {}).ghost)
  });
  function broadcast(db, payload) {
    const line = `data: ${JSON.stringify(Object.assign({}, payload, { effects: snapshot(db) }))}\n\n`;
    for (const c of clients) { try { c.write(line); } catch { /* a dropped connection removes itself */ } }
  }
  const announce = (db, title, text, by, extra) => broadcast(db, Object.assign({ kind: 'announce', title, text, by }, extra));
  function finish(db, actor, type, label, detail, now) {
    const s = getState(db);
    s.lastFiredAt = now;
    pushHistory(s, { id: newId(), type, label, by: actor, at: new Date(now).toISOString(), detail });
    audit(db, actor, 'tier7-' + type, label, detail);
    writeDB(db);
  }
  const bad = (res, status, error) => res.status(status).json({ error });
  const throttle = (db, res, now) => {
    const wait = cooldownLeft(getState(db), now);
    if (wait > 0) { bad(res, 429, `Easy — wait ${Math.ceil(wait / 1000)}s before the next event.`); return true; }
    return false;
  };
  const findUser = (db, name) => db.users[lower(String(name || '').trim())] || null;

  // Runs a timer pass: expiry, then any schedule that is due.
  function tick() {
    if (isReady && !isReady()) return; // storage is still loading
    const db = readDB();
    const now = Date.now();
    const r = sweep(db, now);
    let changed = r.changed;
    for (const n of r.notes) {
      const rec = findUser(db, n.username);
      if (rec) addNotification(rec, n.text);
      if (n.audit) audit(db, null, n.audit[0], n.audit[1], n.audit[2]);
      sendToUser(n.username, 'admin-notify', { kind: 'role', text: n.text });
    }
    const s = getState(db);
    for (const sch of s.schedules) {
      if (!sch.enabled || !(sch.nextRunAt <= now)) continue;
      const late = now - sch.nextRunAt;
      let result;
      if (late > SCHEDULE_LATE_MS) result = 'missed (server was busy or asleep)';
      else {
        const out = fireAbuse(db, 'Scheduler', Object.assign({ type: sch.type }, sch.event), { scheduled: true, scheduledBy: sch.createdBy });
        result = out.ok ? `fired for ${out.recipients} online` : out.error;
      }
      sch.lastRunAt = now;
      sch.lastResult = result;
      sch.nextRunAt = sch.repeat === 'once' ? null : computeNextRun(sch, now);
      if (sch.repeat === 'once' || sch.nextRunAt === null) sch.enabled = false;
      changed = true;
    }
    if (changed) writeDB(db);
    for (const p of r.pushes) broadcast(db, p);
  }
  const timer = setInterval(() => { try { tick(); } catch (e) { console.error('tier7 tick failed:', e); } }, 5000);
  timer.unref();
  // Lazy sweep so a route never acts on something that has already run out.
  const sweepNow = db => { const r = sweep(db, Date.now()); if (r.changed) writeDB(db); return r; };

  /* ---- public + signed-in reads ---- */
  app.get('/api/site-effects', (req, res) => {
    const db = readDB();
    sweepNow(db);
    res.set('Cache-Control', 'no-store').json(snapshot(db));
  });
  app.get('/api/bounties', requireLogin, (req, res) => {
    const db = readDB();
    sweepNow(db);
    res.set('Cache-Control', 'no-store').json(snapshot(db).bounties);
  });

  /* ---- 1. roles: grant, revoke and temporary Frontman ---- */
  // Same shape as the Overseer grant routes ({ granted, configured }), plus the temporary list.
  const roleName = u => (isTier9(u) ? 'Severity' : isTier8(u) ? 'Goat' : 'Administrator+');
  const frontmenPayload = (db, now) => ({
    granted: db.frontmanAdmins || [],
    configured: configuredFrontmen() || [],
    temporary: getState(db).tempFrontmen.filter(t => t.expiresAt > now).map(t => tempFrontmanView(t, now))
  });
  for (const base of ['/api/tier7/frontmen', '/api/owner/frontmen']) { // /api/owner/... is the original path, kept working
    app.get(base, requireTier7, (req, res) => {
      const db = readDB();
      sweepNow(db);
      res.json(frontmenPayload(db, Date.now()));
    });
    app.post(base, requireTier7, (req, res) => {
      const { username } = req.body || {};
      if (!username || !String(username).trim()) return bad(res, 400, 'Username is required.');
      const db = readDB();
      const now = Date.now();
      const rec = findUser(db, username);
      if (!rec) return bad(res, 404, 'No account with that username exists.');
      if (isTier6(rec.username) && !isTempFrontman(db, rec.username, now)) return bad(res, 400, 'That account already has Frontman or higher.');
      const s = getState(db);
      const wasTemp = s.tempFrontmen.some(t => lower(t.username) === lower(rec.username));
      s.tempFrontmen = s.tempFrontmen.filter(t => lower(t.username) !== lower(rec.username)); // a permanent grant replaces a temporary one
      db.frontmanAdmins = db.frontmanAdmins || [];
      if (!db.frontmanAdmins.some(u => lower(u) === lower(rec.username))) {
        db.frontmanAdmins.push(rec.username);
        audit(db, req.session.user, 'grant-frontman', rec.username, 'by ' + roleName(req.session.user) + (wasTemp ? ' (replaces temporary access)' : ''));
      }
      writeDB(db);
      res.status(201).json(frontmenPayload(db, now));
    });
    app.delete(base + '/:username', requireTier7, (req, res) => {
      const db = readDB();
      const now = Date.now();
      const l = lower(req.params.username);
      const s = getState(db);
      const tempBefore = s.tempFrontmen.length;
      s.tempFrontmen = s.tempFrontmen.filter(t => lower(t.username) !== l);
      const permBefore = (db.frontmanAdmins || []).length;
      db.frontmanAdmins = (db.frontmanAdmins || []).filter(u => lower(u) !== l);
      const removedTemp = s.tempFrontmen.length !== tempBefore, removedPerm = db.frontmanAdmins.length !== permBefore;
      if (!removedTemp && !removedPerm) {
        if ((configuredFrontmen() || []).some(a => lower(a) === l)) return bad(res, 400, 'That Frontman is set by the site owner (env var / data file) — remove them there.');
        return bad(res, 404, 'That account was not granted Frontman here.');
      }
      audit(db, req.session.user, 'revoke-frontman', req.params.username, removedTemp && !removedPerm ? 'temporary access, by ' + roleName(req.session.user) : 'by ' + roleName(req.session.user));
      writeDB(db);
      res.json(frontmenPayload(db, now));
    });
  }
  app.post('/api/tier7/frontmen/temp', requireTier7, (req, res) => {
    const p = parseTempFrontman(req.body);
    if (!p.ok) return bad(res, 400, p.error);
    const db = readDB();
    const now = Date.now();
    const rec = findUser(db, req.body && req.body.username);
    if (!rec) return bad(res, 404, 'No account with that username exists.');
    if (isTier6(rec.username) && !isTempFrontman(db, rec.username, now)) return bad(res, 400, 'That account already has Frontman or higher.');
    const s = getState(db);
    const entry = { username: rec.username, grantedBy: req.session.user, grantedAt: now, expiresAt: now + p.hours * HOUR };
    s.tempFrontmen = s.tempFrontmen.filter(t => lower(t.username) !== lower(rec.username)).concat(entry);
    addNotification(rec, `You were given Frontman for ${p.hours} hour${p.hours === 1 ? '' : 's'}.`);
    audit(db, req.session.user, 'grant-temp-frontman', rec.username, `${p.hours}h, by ${roleName(req.session.user)}`);
    writeDB(db);
    sendToUser(rec.username, 'admin-notify', { kind: 'role', text: `You were given Frontman for ${p.hours} hour${p.hours === 1 ? '' : 's'}. Reload to see the new tools.` });
    res.status(201).json(frontmenPayload(db, now));
  });

  /* ---- 2. events ---- */
  app.get('/api/tier7/state', requireTier9, (req, res) => {
    const db = readDB();
    sweepNow(db);
    const now = Date.now();
    const s = getState(db);
    const me = findUser(db, req.session.user);
    res.json({
      effects: snapshot(db),
      themes: themeCatalog(),
      limits: LIMITS,
      history: s.history.slice().reverse(),
      cooldownMs: cooldownLeft(s, now),
      ghost: !!(me && me.ghost),
      shadowMuted: Object.entries(s.shadowMuted).map(([user, e]) => ({ username: (findUser(db, user) || { username: user }).username, by: e.by, reason: e.reason || '', until: e.until || null })),
      rooms: (db.chatRooms || []).map(r => Object.assign({ id: r.id, name: r.name }, roomRule(db, r.id, now))),
      signupLock: signupLockView(db, now),
      games: (db.games || []).map(g => ({ id: g.id, name: g.name || g.id })).sort((a, b) => String(a.name).localeCompare(String(b.name))),
      schedules: s.schedules.map(x => scheduleView(x, now)),
      online: onlineNames().filter(n => !((db.users[lower(n)] || {}).ghost)).length
    });
  });

  app.post('/api/tier7/chest', requireTier9, (req, res) => {
    const p = parseChest(req.body);
    if (!p.ok) return bad(res, 400, p.error);
    const db = readDB();
    sweepNow(db);
    const now = Date.now();
    if (throttle(db, res, now)) return;
    const s = getState(db);
    if (s.chest) return bad(res, 409, 'A Treasure Chest is already out there.');
    s.chest = { id: newId(), amount: p.amount, by: req.session.user, message: p.message, endsAt: now + p.seconds * 1000, claimedBy: null };
    finish(db, req.session.user, 'chest', 'Treasure Chest', `${p.amount} Seals, ${p.seconds}s`, now);
    broadcast(db, { kind: 'chest', id: s.chest.id, title: 'Treasure Chest!', text: p.message || 'A chest just appeared. First to click it wins Seals!', by: req.session.user });
    res.status(201).json({ ok: true, id: s.chest.id });
  });
  app.post('/api/tier7/chest/:id/claim', requireLogin, (req, res) => {
    const db = readDB();
    sweepNow(db);
    const s = getState(db);
    const c = s.chest;
    if (!c || c.id !== req.params.id) return bad(res, 410, 'Too late — that chest is gone.');
    if (c.claimedBy) return bad(res, 409, `${c.claimedBy} got there first.`);
    const rec = findUser(db, req.session.user);
    if (!rec) return bad(res, 404, 'No such account.');
    c.claimedBy = rec.username;
    rec.seals = round2(rec.seals + c.amount);
    ledger(db, 'minted', 'tier7-chest', c.amount);
    addNotification(rec, `Treasure Chest — you won ${c.amount} Seals!`);
    pushHistory(s, { id: c.id, type: 'chest', label: 'Treasure Chest', by: c.by, at: new Date().toISOString(), detail: `${rec.username} won ${c.amount}` });
    const amount = c.amount, id = c.id;
    s.chest = null;
    writeDB(db);
    broadcast(db, { kind: 'chest-end', id, winner: rec.username, amount, text: `${rec.username} opened the chest and won ${amount} Seals!` });
    res.json({ ok: true, amount, seals: rec.seals });
  });

  app.post('/api/tier7/trivia', requireTier9, (req, res) => {
    const p = parseTrivia(req.body);
    if (!p.ok) return bad(res, 400, p.error);
    const db = readDB();
    sweepNow(db);
    const now = Date.now();
    if (throttle(db, res, now)) return;
    const s = getState(db);
    if (s.trivia) return bad(res, 409, 'A trivia round is already running.');
    s.trivia = { id: newId(), question: p.question, answers: p.answers, display: p.display, amount: p.amount, by: req.session.user, endsAt: now + p.seconds * 1000, winner: null };
    finish(db, req.session.user, 'trivia', 'Trivia Round', `${p.amount} Seals, ${p.seconds}s: ${p.question}`, now);
    broadcast(db, { kind: 'trivia', id: s.trivia.id, title: 'Trivia Round', text: p.question, by: req.session.user, amount: p.amount });
    res.status(201).json({ ok: true, id: s.trivia.id });
  });
  app.delete('/api/tier7/trivia', requireTier9, (req, res) => {
    const db = readDB();
    const s = getState(db);
    if (!s.trivia) return bad(res, 404, 'No trivia round is running.');
    const t = s.trivia;
    s.trivia = null;
    audit(db, req.session.user, 'tier7-trivia-cancel', 'Trivia Round', 'cancelled');
    writeDB(db);
    broadcast(db, { kind: 'trivia-end', id: t.id, winner: null, answer: t.display, text: 'The trivia round was cancelled.' });
    res.json({ ok: true });
  });

  function timedEffect(key, label, parse, build, textFor) {
    return (req, res) => {
      const p = parse(req.body);
      if (!p.ok) return bad(res, 400, p.error);
      const db = readDB();
      sweepNow(db);
      const now = Date.now();
      if (throttle(db, res, now)) return;
      const s = getState(db);
      const extra = build(p, db, res, req, now);
      if (!extra) return; // build() already answered
      s[key] = Object.assign({ startedBy: req.session.user, startedAt: now, endsAt: now + extra.minutes * MIN }, extra.state);
      finish(db, req.session.user, key, label, extra.detail, now);
      broadcast(db, { kind: 'announce', title: label, text: textFor(p, extra), by: req.session.user });
      res.status(201).json({ ok: true, effects: snapshot(db) });
    };
  }
  const stopEffect = (key, label) => (req, res) => {
    const db = readDB();
    const s = getState(db);
    if (!s[key]) return bad(res, 404, `No ${label} is running.`);
    s[key] = null;
    audit(db, req.session.user, `tier7-${key}-stop`, label, 'ended early');
    writeDB(db);
    broadcast(db, { kind: 'effects-ended', what: key });
    res.json({ ok: true });
  };

  app.post('/api/tier7/market-event', requireTier8, timedEffect('marketEvent', 'Market Event', parseMarketEvent,
    p => ({ minutes: p.minutes, detail: `${p.kind} ${p.percent}% for ${p.minutes}m`, state: { kind: p.kind, percent: p.percent, factor: p.kind === 'crash' ? round2(1 - p.percent / 100) : round2(1 + p.percent / 100) } }),
    (p, e) => p.kind === 'crash' ? `Market Crash! Every stock is ${p.percent}% cheaper for ${p.minutes} minute${p.minutes === 1 ? '' : 's'}.` : `Market Boom! Every stock is ${p.percent}% pricier for ${p.minutes} minute${p.minutes === 1 ? '' : 's'}.`));
  app.delete('/api/tier7/market-event', requireTier8, stopEffect('marketEvent', 'market event'));

  app.post('/api/tier7/sale', requireTier9, timedEffect('sale', 'Shop Sale', parseSale,
    p => ({ minutes: p.minutes, detail: `${p.percent}% off for ${p.minutes}m`, state: { percent: p.percent } }),
    (p) => p.message || `Shop Sale! Everything is ${p.percent}% off for ${p.minutes} minute${p.minutes === 1 ? '' : 's'}.`));
  app.delete('/api/tier7/sale', requireTier9, stopEffect('sale', 'shop sale'));

  app.post('/api/tier7/theme', requireTier9, timedEffect('theme', 'Theme Takeover', parseTheme,
    p => ({ minutes: p.minutes, detail: `${THEMES[p.theme].label} for ${p.minutes}m`, state: { id: p.theme } }),
    p => `The site has gone ${THEMES[p.theme].label}.`));
  app.delete('/api/tier7/theme', requireTier9, stopEffect('theme', 'theme'));

  app.post('/api/tier7/crown', requireTier9, (req, res) => {
    const p = parseCrown(req.body);
    if (!p.ok) return bad(res, 400, p.error);
    const db = readDB();
    sweepNow(db);
    const now = Date.now();
    if (throttle(db, res, now)) return;
    const rec = findUser(db, p.username);
    if (!rec) return bad(res, 404, 'No account with that username exists.');
    if (isJailed(rec) || accountBlockReason(rec)) return bad(res, 400, 'That account can’t be crowned right now.');
    const s = getState(db);
    s.crown = { username: rec.username, startedBy: req.session.user, startedAt: now, endsAt: now + p.minutes * MIN };
    addNotification(rec, `You were crowned for ${p.minutes} minute${p.minutes === 1 ? '' : 's'}!`);
    finish(db, req.session.user, 'crown', 'Crown', `${rec.username} for ${p.minutes}m`, now);
    broadcast(db, { kind: 'announce', title: 'A new crown', text: `${rec.username} is wearing the crown!`, by: req.session.user });
    res.status(201).json({ ok: true, effects: snapshot(db) });
  });
  app.delete('/api/tier7/crown', requireTier9, stopEffect('crown', 'crown'));

  app.post('/api/tier7/bounties', requireTier9, (req, res) => {
    const p = parseBounty(req.body);
    if (!p.ok) return bad(res, 400, p.error);
    const db = readDB();
    sweepNow(db);
    const now = Date.now();
    if (throttle(db, res, now)) return;
    const rec = findUser(db, p.username);
    if (!rec) return bad(res, 404, 'No account with that username exists.');
    if (isTier9(rec.username)) return bad(res, 400, 'You can’t put a bounty on a Severity.');
    if (isJailed(rec) || accountBlockReason(rec)) return bad(res, 400, 'That account can’t be hunted right now.');
    const s = getState(db);
    if (s.bounties.some(b => lower(b.target) === lower(rec.username))) return bad(res, 409, 'They already have a bounty. Remove it first.');
    if (s.bounties.length >= 10) return bad(res, 409, 'There are already 10 bounties out.');
    const b = { id: newId(), target: rec.username, amount: p.amount, note: p.note, placedBy: req.session.user, placedAt: now, expiresAt: now + p.hours * HOUR };
    s.bounties.push(b);
    addNotification(rec, `A ${p.amount} Seal bounty was placed on you!`);
    finish(db, req.session.user, 'bounty', 'Bounty', `${p.amount} Seals on ${rec.username} for ${p.hours}h`, now);
    sendToUser(rec.username, 'admin-notify', { kind: 'bounty', text: `A ${p.amount} Seal bounty was placed on you. Everyone can see it.` });
    broadcast(db, { kind: 'announce', title: 'Wanted', text: `${rec.username} has a ${p.amount} Seal bounty. Catch them while they’re online!`, by: req.session.user });
    res.status(201).json({ ok: true, id: b.id });
  });
  app.delete('/api/tier7/bounties/:id', requireTier9, (req, res) => {
    const db = readDB();
    const s = getState(db);
    const b = s.bounties.find(x => x.id === req.params.id);
    if (!b) return bad(res, 404, 'No such bounty.');
    s.bounties = s.bounties.filter(x => x.id !== b.id);
    audit(db, req.session.user, 'tier7-bounty-remove', b.target, `${b.amount} Seals`);
    writeDB(db);
    broadcast(db, { kind: 'effects-ended', what: 'bounty' });
    res.json({ ok: true });
  });
  const lastCatchTry = new Map();
  app.post('/api/bounties/:id/catch', requireLogin, (req, res) => {
    const db = readDB();
    sweepNow(db);
    const now = Date.now();
    const me = req.session.user;
    if (now - (lastCatchTry.get(lower(me)) || 0) < 1000) return bad(res, 429, 'Slow down a little.');
    lastCatchTry.set(lower(me), now);
    const s = getState(db);
    const b = s.bounties.find(x => x.id === req.params.id);
    if (!b) return bad(res, 410, 'Too late — that bounty is gone.');
    if (lower(b.target) === lower(me)) return bad(res, 400, 'You can’t catch yourself.');
    const target = findUser(db, b.target);
    const hidden = !isOnline(b.target) || !!(target && target.ghost);
    if (hidden) return bad(res, 409, `${b.target} is hiding right now. Try again when they’re online.`);
    const rec = findUser(db, me);
    if (!rec) return bad(res, 404, 'No such account.');
    rec.seals = round2(rec.seals + b.amount);
    ledger(db, 'minted', 'tier7-bounty', b.amount);
    addNotification(rec, `You caught ${b.target} — +${b.amount} Seals!`);
    if (target) addNotification(target, `${rec.username} caught you and collected the bounty.`);
    pushHistory(s, { id: b.id, type: 'bounty', label: 'Bounty', by: b.placedBy, at: new Date(now).toISOString(), detail: `${rec.username} caught ${b.target} (+${b.amount})` });
    s.bounties = s.bounties.filter(x => x.id !== b.id);
    writeDB(db);
    broadcast(db, { kind: 'announce', title: 'Bounty collected', text: `${rec.username} caught ${b.target} and won ${b.amount} Seals!`, by: null });
    res.json({ ok: true, amount: b.amount, seals: rec.seals });
  });

  /* ---- 3. moderation ---- */
  app.post('/api/tier7/shadow-mutes', requireTier9, (req, res) => {
    const p = parseShadowMute(req.body);
    if (!p.ok) return bad(res, 400, p.error);
    const db = readDB();
    const rec = findUser(db, p.username);
    if (!rec) return bad(res, 404, 'No account with that username exists.');
    if (isTier9(rec.username)) return bad(res, 400, 'You can’t shadow-mute a Severity.');
    const now = Date.now();
    getState(db).shadowMuted[lower(rec.username)] = { by: req.session.user, at: now, until: p.minutes ? now + p.minutes * MIN : null, reason: p.reason };
    audit(db, req.session.user, 'shadow-mute', rec.username, (p.minutes ? p.minutes + 'm' : 'until lifted') + (p.reason ? ': ' + p.reason : ''));
    writeDB(db);
    res.status(201).json({ ok: true });
  });
  app.delete('/api/tier7/shadow-mutes/:username', requireTier9, (req, res) => {
    const db = readDB();
    const s = getState(db);
    const key = lower(req.params.username);
    if (!s.shadowMuted[key]) return bad(res, 404, 'They aren’t shadow-muted.');
    delete s.shadowMuted[key];
    audit(db, req.session.user, 'shadow-unmute', (findUser(db, key) || { username: req.params.username }).username, '');
    writeDB(db);
    res.json({ ok: true });
  });

  const roomOr404 = (db, res, id) => {
    const room = (db.chatRooms || []).find(r => r.id === id);
    if (!room) bad(res, 404, 'That room doesn’t exist.');
    return room;
  };
  const roomPush = (db, roomId) => broadcast(db, Object.assign({ kind: 'room-mode', roomId }, roomRule(db, roomId, Date.now())));
  app.post('/api/tier7/rooms/:id/slow', requireTier9, (req, res) => {
    const r = readNumber(req.body && req.body.seconds, LIMITS.slowSeconds, 'Seconds', { integer: true });
    if (r.error) return bad(res, 400, r.error);
    const db = readDB();
    const room = roomOr404(db, res, req.params.id);
    if (!room) return;
    const s = getState(db);
    s.rooms[room.id] = Object.assign(s.rooms[room.id] || {}, { slowSeconds: r.value });
    audit(db, req.session.user, r.value ? 'slow-mode' : 'slow-mode-off', '#' + room.name, r.value ? r.value + 's' : '');
    writeDB(db);
    roomPush(db, room.id);
    res.json({ ok: true });
  });
  app.post('/api/tier7/rooms/:id/freeze', requireTier9, (req, res) => {
    const r = readNumber(req.body && req.body.minutes, LIMITS.freezeMinutes, 'Minutes', { integer: true });
    if (r.error) return bad(res, 400, r.error);
    const db = readDB();
    const room = roomOr404(db, res, req.params.id);
    if (!room) return;
    const s = getState(db);
    s.rooms[room.id] = Object.assign(s.rooms[room.id] || {}, { frozenUntil: Date.now() + r.value * MIN, frozenBy: req.session.user });
    audit(db, req.session.user, 'chat-freeze', '#' + room.name, r.value + 'm');
    writeDB(db);
    roomPush(db, room.id);
    res.json({ ok: true });
  });
  app.delete('/api/tier7/rooms/:id/freeze', requireTier9, (req, res) => {
    const db = readDB();
    const room = roomOr404(db, res, req.params.id);
    if (!room) return;
    const s = getState(db);
    if (!roomRule(db, room.id, Date.now()).frozen) return bad(res, 404, 'That room isn’t frozen.');
    s.rooms[room.id].frozenUntil = 0;
    audit(db, req.session.user, 'chat-unfreeze', '#' + room.name, '');
    writeDB(db);
    roomPush(db, room.id);
    res.json({ ok: true });
  });

  app.post('/api/tier7/signup-lock', requireTier9, (req, res) => {
    const r = readNumber(req.body && req.body.minutes, LIMITS.signupLockMinutes, 'Minutes', { integer: true });
    if (r.error) return bad(res, 400, r.error);
    const db = readDB();
    const now = Date.now();
    const s = getState(db);
    s.signupLock = { by: req.session.user, at: now, endsAt: now + r.value * MIN, message: cleanText(req.body && req.body.message, MESSAGE_MAX) };
    audit(db, req.session.user, 'signup-lock', 'registration', r.value + 'm');
    writeDB(db);
    res.status(201).json({ ok: true, signupLock: signupLockView(db, now) });
  });
  app.delete('/api/tier7/signup-lock', requireTier9, (req, res) => {
    const db = readDB();
    const s = getState(db);
    if (!signupLockView(db, Date.now())) return bad(res, 404, 'Sign-ups aren’t locked.');
    s.signupLock = null;
    audit(db, req.session.user, 'signup-unlock', 'registration', '');
    writeDB(db);
    res.json({ ok: true });
  });

  app.post('/api/tier7/audit/:id/undo', requireTier9, (req, res) => {
    const db = readDB();
    const entry = (db.auditLog || []).find(e => e.id === req.params.id);
    if (!entry) return bad(res, 404, 'That log entry no longer exists.');
    const now = Date.now();
    const st = undoStatus(db, entry, now);
    if (!st.ok) return bad(res, 409, st.reason);
    const what = applyUndo(db, entry, { ledger, actor: req.session.user }, now);
    entry.undone = { by: req.session.user, at: new Date(now).toISOString() };
    audit(db, req.session.user, 'undo', entry.target, `undid ${entry.action} (${entry.id}): ${what}`);
    writeDB(db);
    res.json({ ok: true, what });
  });

  /* ---- 4. quality of life ---- */
  app.post('/api/tier7/ghost', requireTier9, (req, res) => {
    const db = readDB();
    const rec = findUser(db, req.session.user);
    if (!rec) return bad(res, 404, 'No such account.');
    rec.ghost = !!(req.body && req.body.enabled);
    writeDB(db);
    res.json({ ok: true, ghost: rec.ghost });
  });

  app.post('/api/tier7/schedule', requireTier9, (req, res) => {
    const db = readDB();
    const now = Date.now();
    const s = getState(db);
    if (s.schedules.length >= SCHEDULES_MAX) return bad(res, 409, `You can keep up to ${SCHEDULES_MAX} schedules. Delete one first.`);
    const p = parseSchedule(req.body, adminAbuse, now);
    if (!p.ok) return bad(res, 400, p.error);
    p.schedule.createdBy = req.session.user;
    s.schedules.push(p.schedule);
    audit(db, req.session.user, 'schedule-event', p.schedule.type, `${p.schedule.repeat}`);
    writeDB(db);
    res.status(201).json({ ok: true, schedules: s.schedules.map(x => scheduleView(x, now)) });
  });
  app.post('/api/tier7/schedule/:id/toggle', requireTier9, (req, res) => {
    const db = readDB();
    const now = Date.now();
    const s = getState(db);
    const sch = s.schedules.find(x => x.id === req.params.id);
    if (!sch) return bad(res, 404, 'No such schedule.');
    const enable = !sch.enabled;
    if (enable) {
      sch.nextRunAt = computeNextRun(sch, now);
      if (sch.nextRunAt === null) return bad(res, 409, 'That one-time schedule has already passed. Make a new one.');
    }
    sch.enabled = enable;
    writeDB(db);
    res.json({ ok: true, schedules: s.schedules.map(x => scheduleView(x, now)) });
  });
  app.delete('/api/tier7/schedule/:id', requireTier9, (req, res) => {
    const db = readDB();
    const s = getState(db);
    const before = s.schedules.length;
    s.schedules = s.schedules.filter(x => x.id !== req.params.id);
    if (s.schedules.length === before) return bad(res, 404, 'No such schedule.');
    audit(db, req.session.user, 'schedule-delete', req.params.id, '');
    writeDB(db);
    res.json({ ok: true, schedules: s.schedules.map(x => scheduleView(x, Date.now())) });
  });

  app.post('/api/tier7/spotlight', requireTier9, (req, res) => {
    const db = readDB();
    sweepNow(db);
    const p = parseSpotlight(req.body, db.games);
    if (!p.ok) return bad(res, 400, p.error);
    const now = Date.now();
    const s = getState(db);
    s.spotlight = { gameId: p.gameId, gameName: p.gameName, bonusPerMinute: p.bonusPerMinute, maxPerPlayer: p.maxPerPlayer, startedBy: req.session.user, startedAt: now, endsAt: now + p.hours * HOUR, earned: {} };
    finish(db, req.session.user, 'spotlight', 'Game Spotlight', `${p.gameName}: +${p.bonusPerMinute}/min, up to ${p.maxPerPlayer}, ${p.hours}h`, now);
    broadcast(db, { kind: 'announce', title: 'Game Spotlight', text: `${p.gameName} is in the spotlight: +${p.bonusPerMinute} bonus Seals per minute played!`, by: req.session.user });
    res.status(201).json({ ok: true, effects: snapshot(db) });
  });
  app.delete('/api/tier7/spotlight', requireTier9, stopEffect('spotlight', 'game spotlight'));

  return { broadcast: payload => broadcast(readDB(), payload), snapshot, tick, announce };
}

module.exports = {
  LIMITS, THEMES, MESSAGE_MAX, COOLDOWN_MS,
  getState, mount, addClient, removeClient, sweep, effectsSnapshot,
  isTempFrontman, activeTempFrontman, parseTempFrontman,
  parseChest, parseTrivia, normalizeAnswer, triviaMatches, checkTrivia,
  parseMarketEvent, marketFactor, parseSale, salePrice,
  parseBounty, parseCrown, parseTheme, themeCatalog,
  isShadowMuted, parseShadowMute, canSeeMessage, publicMessage,
  roomRule, chatGate, noteChatSent,
  signupLockView, signupLockError,
  undoStatus, applyUndo, UNDO_LIST,
  computeNextRun, parseSchedule,
  parseSpotlight, spotlightBonus
};

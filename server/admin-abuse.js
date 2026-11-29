'use strict';
// "Admin abuse" events, in the style of Steal a Brainrot / Steal an Egg / Grow a Garden:
// a Tier 6 (Frontman) fires an event and everyone who currently has the site open gets
// the effect live. Pure helpers only (validation, boost maths, winner picking); the
// routes, DB writes and live pushes live in server.js.
//
//   seal-rain     every online player gets N Seals
//   jackpot       one random online player (never the Frontman who fired it) wins N Seals
//   double-seals  "Lucky Hour": daily + playtime Seals are multiplied for a few minutes
//   shout         announcement only, no Seals involved

const EVENTS = {
  'seal-rain': {
    label: 'Seal Rain',
    description: 'Every player online right now gets Seals.',
    amount: { def: 10, min: 1, max: 100 }
  },
  'jackpot': {
    label: 'Jackpot',
    description: 'One random online player (not you) wins a big pile of Seals.',
    amount: { def: 100, min: 1, max: 1000 }
  },
  'double-seals': {
    label: 'Lucky Hour',
    description: 'Daily and playtime Seals are multiplied for a while.',
    minutes: { def: 10, min: 1, max: 60 },
    multiplier: { def: 2, min: 2, max: 5 }
  },
  'shout': {
    label: 'Shout',
    description: 'Show a message to everyone online. No Seals involved.'
  }
};

const MESSAGE_MAX = 140;
const HISTORY_MAX = 20;
const COOLDOWN_MS = 10 * 1000;

function round2(n) { return Math.round(n * 100) / 100; }

function readNumber(raw, spec, label) {
  const v = raw === undefined || raw === null || raw === '' ? spec.def : Number(raw);
  if (!Number.isFinite(v)) return { error: `${label} must be a number.` };
  if (v < spec.min || v > spec.max) return { error: `${label} must be between ${spec.min} and ${spec.max}.` };
  return { value: v };
}

// Public catalogue for the Frontman panel (limits + defaults, so the UI never hard-codes them).
function catalog() {
  return Object.entries(EVENTS).map(([type, e]) => ({
    type, label: e.label, description: e.description,
    amount: e.amount || null, minutes: e.minutes || null, multiplier: e.multiplier || null
  }));
}

// Validates a request body. Returns { ok: true, event } or { ok: false, error }.
function parseEvent(body) {
  const b = body || {};
  const type = String(b.type || '');
  const def = EVENTS[type];
  if (!def) return { ok: false, error: 'Unknown event type.' };
  const message = String(b.message || '').replace(/\s+/g, ' ').trim().slice(0, MESSAGE_MAX);
  const event = { type, message };
  if (def.amount) {
    const r = readNumber(b.amount, def.amount, 'Amount');
    if (r.error) return { ok: false, error: r.error };
    event.amount = round2(r.value);
  }
  if (def.minutes) {
    const r = readNumber(b.minutes, def.minutes, 'Minutes');
    if (r.error) return { ok: false, error: r.error };
    event.minutes = Math.round(r.value);
  }
  if (def.multiplier) {
    const r = readNumber(b.multiplier, def.multiplier, 'Multiplier');
    if (r.error) return { ok: false, error: r.error };
    event.multiplier = Math.round(r.value);
  }
  if (type === 'shout' && !message) return { ok: false, error: 'Write a message to shout.' };
  return { ok: true, event };
}

// db.adminAbuse is created lazily so existing databases need no migration.
function getState(db) {
  if (!db.adminAbuse || typeof db.adminAbuse !== 'object') db.adminAbuse = {};
  const s = db.adminAbuse;
  if (!('boost' in s)) s.boost = null;
  if (!Array.isArray(s.history)) s.history = [];
  if (typeof s.lastFiredAt !== 'number') s.lastFiredAt = 0;
  return s;
}

// The running Lucky Hour, or null once it has run out (expiry is lazy, no timers).
function activeBoost(state, now) {
  const b = state && state.boost;
  if (!b || !(b.endsAt > now)) return null;
  return b;
}

// Extra Seals on top of a normal reward while a boost is running (0 when there is none).
function boostBonus(boost, base) {
  if (!boost || !(base > 0)) return 0;
  return round2(base * (boost.multiplier - 1));
}

// Public view of a boost for clients: remainingMs avoids trusting the browser's clock.
function boostView(boost, now) {
  if (!boost || !(boost.endsAt > now)) return null;
  return { id: boost.id, multiplier: boost.multiplier, endsAt: boost.endsAt, remainingMs: boost.endsAt - now, startedBy: boost.startedBy };
}

function cooldownLeft(state, now) {
  return Math.max(0, state.lastFiredAt + COOLDOWN_MS - now);
}

function pickWinner(candidates, rng) {
  if (!candidates.length) return null;
  const r = typeof rng === 'function' ? rng() : Math.random();
  return candidates[Math.min(candidates.length - 1, Math.floor(r * candidates.length))];
}

function pushHistory(state, entry) {
  state.history.push(entry);
  if (state.history.length > HISTORY_MAX) state.history.splice(0, state.history.length - HISTORY_MAX);
}

module.exports = {
  EVENTS, MESSAGE_MAX, HISTORY_MAX, COOLDOWN_MS,
  catalog, parseEvent, getState, activeBoost, boostBonus, boostView, cooldownLeft, pickWinner, pushHistory
};

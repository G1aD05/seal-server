'use strict';
// Proxy link dispenser. A claim is remembered with the account, device and network that made it,
// and is deliberately NOT removed when an account is deleted.
const crypto = require('crypto');
const DAY = 86400000;
const DEFAULTS = { cooldownDays: 3, minAccountDays: 7, minPlayHours: 1, perNetwork: 0, requireApproval: 1 };
const LIMITS = { cooldownDays: [1, 30], minAccountDays: [0, 365], minPlayHours: [0, 100], perNetwork: [0, 1000], requireApproval: [0, 1] };

function state(db) {
  if (!db.dispenser) db.dispenser = { types: [], claims: [], settings: {} };
  return db.dispenser;
}
const settingsOf = d => ({ ...DEFAULTS, ...d.settings });

// who: { user, record, device (hash or null), network (hash or null) }
function check(db, who, now) {
  const d = state(db), s = settingsOf(d), window = s.cooldownDays * DAY;
  const devices = new Set([who.device, ...(who.record.devices || []).map(x => x.h)].filter(Boolean));
  const recent = d.claims.filter(c => now - c.at < window);
  const mine = recent.filter(c => c.user === who.user || c.devices.some(h => devices.has(h)));
  const last = mine.length ? mine.reduce((a, b) => (a.at > b.at ? a : b)) : null;
  const link = last && last.user === who.user ? last.url : null;
  if (last) return { error: 'You already got a link. Come back later.', nextAt: last.at + window, link };
  const age = now - Date.parse(who.record.createdAt || 0);
  if (!(age >= s.minAccountDays * DAY)) return { error: `Your account must be ${s.minAccountDays} days old.` };
  const played = ((who.record.stats || {}).lifetimePlaySeconds || 0) / 3600;
  if (played < s.minPlayHours) return { error: `Play games for ${s.minPlayHours} hour(s) first.` };
  if (s.requireApproval && !(d.approved || []).includes(who.user)) return { error: 'Waiting for staff to approve your account.', pending: true };
  const near = who.network && s.perNetwork ? recent.filter(c => c.network === who.network).sort((a, b) => a.at - b.at) : [];
  if (s.perNetwork && near.length >= s.perNetwork) return { error: 'Your network has reached its limit.', nextAt: near[near.length - s.perNetwork].at + window };
  return null;
}

function claim(db, who, typeId, now) {
  const d = state(db);
  if (!who.device) return { error: 'Could not identify this device. Reload and try again.' };
  const blocked = check(db, who, now);
  if (blocked) return blocked;
  const type = d.types.find(t => t.id === typeId);
  if (!type || !type.urls.length) return { error: 'No links of that type right now.' };
  const had = new Set(d.claims.filter(c => c.user === who.user).map(c => c.url));
  const fresh = type.urls.filter(u => !had.has(u.url));
  if (!fresh.length) return { error: 'You have had every link of this type. Try another.' };
  const least = Math.min(...fresh.map(u => u.given));
  const pool = fresh.filter(u => u.given === least);
  const pick = pool[crypto.randomInt(pool.length)];
  pick.given++;
  who.record.proxyHistory = [{ url: pick.url, at: now }, ...history(db, who)].slice(0, 100);
  d.claims = d.claims.filter(c => now - c.at < 90 * DAY);
  d.claims.push({
    user: who.user, url: pick.url, at: now, network: who.network,
    devices: [...new Set([who.device, ...(who.record.devices || []).map(x => x.h)])]
  });
  return { link: pick.url, nextAt: now + settingsOf(d).cooldownDays * DAY };
}

// Newest first. Claims made before history was kept are filled in from the claim list.
function history(db, who) {
  const kept = who.record.proxyHistory || [];
  const seen = new Set(kept.map(h => h.url));
  const older = state(db).claims.filter(c => c.user === who.user && !seen.has(c.url)).map(c => ({ url: c.url, at: c.at }));
  return [...kept, ...older].sort((a, b) => b.at - a.at);
}

function mountDispenser(app, { readDB, writeDB, requireLogin, requireTier3, requestDevice, requestIp }) {
  const whoIs = (req, db) => {
    const user = req.session.user.toLowerCase(), ip = requestIp(req);
    return { user, record: db.users[user], device: requestDevice(req).id, network: ip && !ip.private ? ip.h : null };
  };
  // Anyone who is only missing approval joins the staff queue.
  const queue = (db, who) => {
    const status = check(db, who, Date.now()), d = state(db);
    if (status && status.pending && !(d.pending || []).includes(who.user)) {
      d.pending = [...(d.pending || []), who.user];
      writeDB(db);
    }
    return status;
  };
  app.get('/api/dispenser', requireLogin, (req, res) => {
    const db = readDB(), d = state(db);
    res.set('Cache-Control', 'no-store');
    res.json({
      types: d.types.map(t => ({ id: t.id, name: t.name, available: t.urls.length > 0 })),
      status: queue(db, whoIs(req, db)),
      history: history(db, whoIs(req, db))
    });
  });
  app.post('/api/dispenser/claim', requireLogin, (req, res) => {
    const db = readDB();
    const out = claim(db, whoIs(req, db), String((req.body || {}).typeId), Date.now());
    if (out.error) return res.status(429).json(out);
    writeDB(db);
    res.json(out);
  });
  // Each request shows what staff need to spot a second account.
  const view = db => {
    const d = state(db);
    const pending = (d.pending || []).filter(u => Object.hasOwn(db.users, u)).map(u => {
      const r = db.users[u], mine = new Set((r.devices || []).map(x => x.h));
      return {
        user: u,
        days: Math.floor((Date.now() - Date.parse(r.createdAt || 0)) / DAY),
        hours: Math.floor(((r.stats || {}).lifetimePlaySeconds || 0) / 360) / 10,
        sharesDeviceWith: Object.keys(db.users).filter(o => o !== u && (db.users[o].devices || []).some(x => mine.has(x.h)))
      };
    });
    return { types: d.types, settings: settingsOf(d), pending, approved: d.approved || [] };
  };
  app.get('/api/admin/dispenser', requireTier3, (req, res) => res.json(view(readDB())));
  // One endpoint, one action per call.
  app.post('/api/admin/dispenser', requireTier3, (req, res) => {
    const db = readDB(), d = state(db), b = req.body || {};
    const type = d.types.find(t => t.id === b.typeId);
    const fail = error => res.status(400).json({ error });
    if (b.action === 'addType') {
      const name = String(b.name || '').trim().slice(0, 40);
      if (!name) return fail('Enter a name.');
      d.types.push({ id: crypto.randomUUID(), name, urls: [] });
    } else if (b.action === 'removeType') {
      d.types = d.types.filter(t => t !== type);
    } else if (b.action === 'addUrls') {
      if (!type) return fail('Unknown type.');
      const lines = String(b.urls || '').split(/\s+/).filter(Boolean).slice(0, 200);
      if (!lines.length || !lines.every(u => /^https?:\/\/[^\s"'<>]+$/i.test(u))) return fail('Each URL must start with http:// or https://');
      for (const url of new Set(lines)) if (!type.urls.some(u => u.url === url)) type.urls.push({ url, given: 0 });
    } else if (b.action === 'removeUrl') {
      if (!type) return fail('Unknown type.');
      type.urls = type.urls.filter(u => u.url !== b.url);
    } else if (b.action === 'settings') {
      for (const [k, [min, max]] of Object.entries(LIMITS)) {
        const n = Number((b.settings || {})[k]);
        if (!Number.isFinite(n) || n < min || n > max) return fail(`${k} must be ${min} to ${max}.`);
        d.settings[k] = n;
      }
    } else if (['approve', 'deny', 'revoke'].includes(b.action)) {
      const user = String(b.user || '').trim().toLowerCase();
      if (b.action === 'approve' && !Object.hasOwn(db.users, user)) return fail('No such user.');
      d.pending = (d.pending || []).filter(u => u !== user);
      d.approved = (d.approved || []).filter(u => u !== user);
      if (b.action === 'approve') d.approved.push(user);
    } else if (b.action === 'reset') {
      const user = String(b.user || '').trim().toLowerCase();
      d.claims = d.claims.filter(c => c.user !== user);
    } else return fail('Unknown action.');
    writeDB(db);
    res.json(view(db));
  });
}

function forgetUser(db, username) {
  const d = state(db), u = username.toLowerCase();
  d.pending = (d.pending || []).filter(x => x !== u);
  d.approved = (d.approved || []).filter(x => x !== u);
}

module.exports = { mountDispenser, claim, check, forgetUser };

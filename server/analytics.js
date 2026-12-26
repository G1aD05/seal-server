'use strict';
// Site analytics for staff. Each UTC day is its own top-level key, db['analytics_YYYY-MM-DD'],
// so the Mongo writer only re-uploads today's data, not the whole history.
//   { users: [name], peak, hours: [24 peaks], games: { id: { plays, seconds, players: { name: seconds } } } }
// Only signed-in accounts are counted.
const PREFIX = 'analytics_';
const KEEP_DAYS = 90;
const RECENT_MS = 5 * 60 * 1000; // "online" = a request in the last 5 minutes, or a live connection
const NEW_PLAY_GAP_MS = 150 * 1000; // pings come every 60 s

const dayKey = now => new Date(now).toISOString().slice(0, 10);
const lastSeen = new Map(); // username -> time
const playing = new Map();  // username -> { gameId, at }

function dayOf(db, now) {
  const key = PREFIX + dayKey(now);
  if (!db[key]) {
    db[key] = { users: [], peak: 0, hours: Array(24).fill(0), games: {} };
    const cutoff = PREFIX + dayKey(now - (KEEP_DAYS - 1) * 86400000);
    for (const k of Object.keys(db)) if (k.startsWith(PREFIX) && k < cutoff) delete db[k];
  }
  return db[key];
}

function onlineNames(live, now) {
  const names = new Set([...live].map(n => String(n).toLowerCase()));
  for (const [n, at] of lastSeen) {
    if (now - at > RECENT_MS) lastSeen.delete(n); else names.add(n);
  }
  return [...names];
}

// Returns true if anything changed, so an idle site never writes.
function sample(db, live, now) {
  const names = onlineNames(live, now).filter(n => Object.hasOwn(db.users, n));
  if (!names.length) return false;
  const day = dayOf(db, now), hour = new Date(now).getUTCHours();
  let changed = false;
  for (const n of names) if (!day.users.includes(n)) { day.users.push(n); changed = true; }
  if (names.length > day.peak) { day.peak = names.length; changed = true; }
  if (names.length > day.hours[hour]) { day.hours[hour] = names.length; changed = true; }
  return changed;
}

// Called from the playtime ping. The caller saves the database.
function recordPlay(db, gameId, username, seconds, now) {
  if (!(db.games || []).some(g => g.id === gameId)) return;
  const user = username.toLowerCase(), last = playing.get(user);
  const isNew = !last || last.gameId !== gameId || now - last.at > NEW_PLAY_GAP_MS;
  playing.set(user, { gameId, at: now });
  const day = dayOf(db, now);
  const games = day.games;
  const g = Object.hasOwn(games, gameId) ? games[gameId] : (games[gameId] = { plays: 0, seconds: 0, players: {} });
  // The first ping of a play carries time left over from before it, so it isn't counted.
  const add = isNew ? 0 : seconds;
  if (isNew) g.plays++;
  g.seconds += add;
  g.players[user] = (Object.hasOwn(g.players, user) ? g.players[user] : 0) + add;
}

function forgetUser(db, username) {
  const u = username.toLowerCase();
  lastSeen.delete(u); playing.delete(u);
  for (const k of Object.keys(db)) {
    if (!k.startsWith(PREFIX)) continue;
    db[k].users = db[k].users.filter(n => n !== u);
    for (const g of Object.values(db[k].games)) delete g.players[u];
  }
}

function report(db, days, live, now, seeGhosts) {
  const shown = n => seeGhosts || !(db.users[n] && db.users[n].ghost);
  const name = n => (db.users[n] && db.users[n].username) || n;
  const unique = new Set(), games = new Map(), players = new Map(), hours = Array(24).fill(0);
  const signups = {};
  for (const u of Object.values(db.users)) {
    const d = String(u.createdAt || '').slice(0, 10);
    signups[d] = (signups[d] || 0) + 1;
  }
  const daily = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = dayKey(now - i * 86400000), d = db[PREFIX + date];
    const row = { date, users: 0, peak: 0, seconds: 0, plays: 0, signups: signups[date] || 0 };
    if (d) {
      row.users = d.users.length; row.peak = d.peak;
      d.users.forEach(u => unique.add(u));
      d.hours.forEach((v, h) => { hours[h] = Math.max(hours[h], v); });
      for (const [id, g] of Object.entries(d.games)) {
        row.plays += g.plays; row.seconds += g.seconds;
        const t = games.get(id) || { plays: 0, seconds: 0, players: new Set() };
        t.plays += g.plays; t.seconds += g.seconds;
        for (const [u, s] of Object.entries(g.players)) {
          t.players.add(u);
          players.set(u, (players.get(u) || 0) + s);
        }
        games.set(id, t);
      }
    }
    daily.push(row);
  }
  const titles = new Map((db.games || []).map(g => [g.id, g.name]));
  return {
    online: onlineNames(live, now).filter(n => db.users[n] && shown(n)).map(name).sort(),
    uniqueUsers: unique.size,
    daily, hours,
    games: [...games].map(([id, g]) => ({ name: titles.get(id) || id, plays: g.plays, seconds: Math.round(g.seconds), players: g.players.size }))
      .sort((a, b) => b.seconds - a.seconds || b.plays - a.plays),
    topPlayers: [...players].filter(([n]) => shown(n)).sort((a, b) => b[1] - a[1]).slice(0, 10)
      .map(([n, s]) => ({ name: name(n), seconds: Math.round(s) }))
  };
}

// Mount before the routes, after the session and ban checks.
const seen = (req, res, next) => {
  const user = req.session && req.session.user;
  if (user) lastSeen.set(user.toLowerCase(), Date.now());
  next();
};

function mountAnalytics(app, { readDB, writeDB, requireTier3, isTier9, live }) {
  setInterval(() => {
    const db = readDB();
    if (sample(db, live(), Date.now())) writeDB(db);
  }, 60000).unref();
  app.get('/api/admin/analytics', requireTier3, (req, res) => {
    const days = Math.max(1, Math.min(parseInt(req.query.days, 10) || 7, KEEP_DAYS));
    res.set('Cache-Control', 'no-store');
    res.json(report(readDB(), days, live(), Date.now(), isTier9(req.session.user)));
  });
}

module.exports = { mountAnalytics, seen, sample, recordPlay, forgetUser, report };

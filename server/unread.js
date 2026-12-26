// Unread chat counts. Each account keeps chatRead { roomId: ms } plus chatReadSince, the moment
// it first asked, so old history doesn't all show up as unread.
const servers = require('./servers');

const lower = s => String(s || '').toLowerCase();

/** Ids of every room this person can read: public rooms, their DMs, channels of their servers. */
function roomsFor(db, username) {
  const me = lower(username);
  const ids = new Set((db.chatRooms || []).map(r => r.id));
  for (const m of db.chat || []) {
    if (String(m.roomId).startsWith('dm:') && m.roomId.slice(3).split(':').includes(me)) ids.add(m.roomId);
  }
  for (const server of db.servers || []) {
    if (servers.isMember(server, username)) server.channels.forEach(c => ids.add(c.id));
  }
  return ids;
}

/** { roomId: { count, mentions } } — a DM counts every message as a mention. */
function unreadFor(db, record, canSee) {
  const me = lower(record.username);
  const rooms = roomsFor(db, record.username);
  const out = {};
  for (const m of db.chat || []) {
    if (!rooms.has(m.roomId) || lower(m.username) === me || !canSee(m, record.username)) continue;
    const seen = (record.chatRead && record.chatRead[m.roomId]) || record.chatReadSince || 0;
    if (m.ts <= seen) continue;
    const entry = out[m.roomId] || (out[m.roomId] = { count: 0, mentions: 0 });
    entry.count++;
    if (m.roomId.startsWith('dm:') || (m.mentions || []).some(u => lower(u) === me)) entry.mentions++;
  }
  return out;
}

function mount(app, { readDB, writeDB, requireLogin, canSee }) {
  app.get('/api/chat/unread', requireLogin, (req, res) => {
    const db = readDB();
    const record = db.users[lower(req.session.user)];
    if (!record) return res.json({ rooms: {} });
    if (!record.chatReadSince) { record.chatReadSince = Date.now(); writeDB(db); }
    res.json({ rooms: unreadFor(db, record, canSee) });
  });

  app.post('/api/chat/read', requireLogin, (req, res) => {
    const db = readDB();
    const record = db.users[lower(req.session.user)];
    const room = String((req.body && req.body.room) || '');
    if (!record || !roomsFor(db, req.session.user).has(room)) return res.json({ ok: true });
    // Only write when there is something new in the room.
    if (unreadFor(db, record, canSee)[room]) {
      record.chatRead = record.chatRead || {};
      record.chatRead[room] = Date.now();
      writeDB(db);
    }
    res.json({ ok: true });
  });
}

module.exports = { mount, unreadFor, roomsFor };

'use strict';
// Servers: user-made Discord-style communities.
//
// A server has an owner, members, text channels and invites. Chat messages in a server channel are
// ordinary chat messages (db.chat) whose roomId is the channel's id, so reactions, replies, pins,
// editing, GIFs, images, typing indicators and the live stream all work unchanged — server.js only
// has to ask this module "may this person see that room?" (see findChannel / isMember).
//
// Like tier7.js, this file is split in two:
//   * pure helpers that take `db` (limits, validation, membership, invites). test/servers.test.js covers them.
//   * mount(app, deps), which registers the /api/servers, /api/invites and /api/server-invites routes.
//
// State lives in two lists on the db (created lazily, so existing databases need no migration):
//   db.servers        [{ id, name, color, owner, createdAt, members:[{username,joinedAt}],
//                        channels:[{id,name,createdAt}], invites:[{code,createdBy,createdAt,expiresAt,maxUses,uses}],
//                        bans:[lowercase username] }]
//   db.serverInvites  [{ id, serverId, from, to, createdAt }]     direct invites, waiting for an answer
//
// Two ways to invite someone:
//   * an invite LINK (chat.html?invite=<code>) that anyone signed in can use until it expires or runs out;
//   * a DIRECT invite to one username, which shows up for them live and in their notifications.

const crypto = require('crypto');

const MIN = 60 * 1000;

const LIMITS = {
  serverName: { min: 2, max: 40 },
  channelName: { min: 1, max: 32 },
  maxOwned: 10,            // servers one person can own
  maxJoined: 50,           // servers one person can be in (owned ones count)
  maxMembers: 500,         // people in one server
  maxChannels: 25,         // channels in one server
  maxInvites: 50,          // live invite links in one server
  maxDirectPerUser: 50,    // direct invites waiting for one person at a time
  inviteMaxDays: 30,
  inviteMaxUses: 1000
};
const DEFAULT_INVITE_SECONDS = 7 * 24 * 60 * 60;
const SERVER_COLORS = ['#5865f2', '#3ba55c', '#eb459e', '#f0a232', '#ed4245', '#1abc9c', '#9b59b6', '#e67e22', '#2d9cdb', '#7289da'];
const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no look-alikes (0/O, 1/l/I)
const CODE_LENGTH = 8;
const CODE_RE = /^[A-Za-z0-9]{6,16}$/;

const lower = s => String(s || '').toLowerCase();
const fail = (status, error) => ({ ok: false, status, error });

/* ------------------------------------------------------------- state */

function ensure(db) {
  let changed = false;
  if (!Array.isArray(db.servers)) { db.servers = []; changed = true; }
  if (!Array.isArray(db.serverInvites)) { db.serverInvites = []; changed = true; }
  return changed;
}

function findServer(db, id) {
  return (db.servers || []).find(s => s.id === id) || null;
}

/** The server a chat room belongs to, or null when `roomId` isn't a server channel. */
function findChannel(db, roomId) {
  if (typeof roomId !== 'string' || !roomId) return null;
  for (const server of db.servers || []) {
    const channel = server.channels.find(c => c.id === roomId);
    if (channel) return { server, channel };
  }
  return null;
}

function isMember(server, username) {
  const u = lower(username);
  return !!u && server.members.some(m => lower(m.username) === u);
}
function isOwner(server, username) { return !!username && lower(server.owner) === lower(username); }
function isBanned(server, username) { return (server.bans || []).includes(lower(username)); }
function memberCount(server) { return server.members.length; }

function serversOf(db, username) {
  return (db.servers || []).filter(s => isMember(s, username));
}

/* -------------------------------------------------------- validation */

function cleanText(value, max) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, '') // control + invisible/bidi characters
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function parseServerName(value) {
  const name = cleanText(value, 200);
  if (name.length < LIMITS.serverName.min) return { error: `Server names need at least ${LIMITS.serverName.min} characters.` };
  if (name.length > LIMITS.serverName.max) return { error: `Server names are limited to ${LIMITS.serverName.max} characters.` };
  return { name };
}

/** "General Chat!" -> "general-chat", the way Discord does it. */
function normalizeChannelName(value) {
  return cleanText(value, 200)
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, LIMITS.channelName.max)
    .replace(/-$/, '');
}
function parseChannelName(value) {
  const name = normalizeChannelName(value);
  if (!name) return { error: 'Give the channel a name (letters, numbers and dashes).' };
  return { name };
}

function colorFor(seed) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return SERVER_COLORS[h % SERVER_COLORS.length];
}

/* ------------------------------------------------------------ servers */

function createServer(db, username, rawName, now) {
  ensure(db);
  const parsed = parseServerName(rawName);
  if (parsed.error) return fail(400, parsed.error);
  if (db.servers.filter(s => isOwner(s, username)).length >= LIMITS.maxOwned) {
    return fail(400, `You can own up to ${LIMITS.maxOwned} servers.`);
  }
  if (serversOf(db, username).length >= LIMITS.maxJoined) {
    return fail(400, `You can be in up to ${LIMITS.maxJoined} servers. Leave one first.`);
  }
  const id = crypto.randomUUID();
  const createdAt = new Date(now || Date.now()).toISOString();
  const server = {
    id,
    name: parsed.name,
    color: colorFor(id),
    owner: username,
    createdAt,
    members: [{ username, joinedAt: createdAt }],
    channels: [{ id: crypto.randomUUID(), name: 'general', createdAt }],
    invites: [],
    bans: []
  };
  db.servers.push(server);
  return { ok: true, server };
}

function renameServer(server, rawName) {
  const parsed = parseServerName(rawName);
  if (parsed.error) return fail(400, parsed.error);
  server.name = parsed.name;
  return { ok: true, server };
}

/**
 * Removes the server, its channels' messages and every invite pointing at it.
 * Returns the channel ids, the members to tell, and the images that were in its messages
 * (so server.js can release the stored files).
 */
function deleteServer(db, server) {
  const channelIds = server.channels.map(c => c.id);
  const gone = new Set(channelIds);
  const members = server.members.map(m => m.username);
  const images = (db.chat || []).filter(m => gone.has(m.roomId) && m.imageUrl).map(m => m.imageUrl);
  db.chat = (db.chat || []).filter(m => !gone.has(m.roomId));
  db.servers = db.servers.filter(s => s.id !== server.id);
  db.serverInvites = (db.serverInvites || []).filter(i => i.serverId !== server.id);
  return { channelIds, members, images };
}

function leaveServer(db, server, username) {
  if (!isMember(server, username)) return fail(404, 'You’re not in that server.');
  if (isOwner(server, username)) return fail(400, 'Owners can’t leave. Transfer ownership first, or delete the server.');
  server.members = server.members.filter(m => lower(m.username) !== lower(username));
  return { ok: true };
}

function transferOwnership(server, from, toUsername) {
  const target = server.members.find(m => lower(m.username) === lower(toUsername));
  if (!target) return fail(404, 'That person isn’t in this server.');
  if (isOwner(server, target.username)) return fail(400, 'They already own this server.');
  server.owner = target.username;
  return { ok: true, owner: target.username };
}

/* ----------------------------------------------------------- channels */

function createChannel(server, rawName, now) {
  const parsed = parseChannelName(rawName);
  if (parsed.error) return fail(400, parsed.error);
  if (server.channels.length >= LIMITS.maxChannels) return fail(400, `A server can have up to ${LIMITS.maxChannels} channels.`);
  if (server.channels.some(c => c.name === parsed.name)) return fail(400, 'This server already has a channel with that name.');
  const channel = { id: crypto.randomUUID(), name: parsed.name, createdAt: new Date(now || Date.now()).toISOString() };
  server.channels.push(channel);
  return { ok: true, channel };
}

function renameChannel(server, channelId, rawName) {
  const channel = server.channels.find(c => c.id === channelId);
  if (!channel) return fail(404, 'That channel doesn’t exist.');
  const parsed = parseChannelName(rawName);
  if (parsed.error) return fail(400, parsed.error);
  if (server.channels.some(c => c.id !== channelId && c.name === parsed.name)) return fail(400, 'This server already has a channel with that name.');
  channel.name = parsed.name;
  return { ok: true, channel };
}

/** Removes the channel and its messages. A server always keeps at least one channel. */
function deleteChannel(db, server, channelId) {
  const channel = server.channels.find(c => c.id === channelId);
  if (!channel) return fail(404, 'That channel doesn’t exist.');
  if (server.channels.length <= 1) return fail(400, 'A server needs at least one channel.');
  server.channels = server.channels.filter(c => c.id !== channelId);
  const images = (db.chat || []).filter(m => m.roomId === channelId && m.imageUrl).map(m => m.imageUrl);
  db.chat = (db.chat || []).filter(m => m.roomId !== channelId);
  return { ok: true, channel, images };
}

/* ----------------------------------------------------------- members */

function addMember(db, server, username, now) {
  if (isMember(server, username)) return { ok: true, already: true };
  if (isBanned(server, username)) return fail(403, 'You’re banned from that server.');
  if (memberCount(server) >= LIMITS.maxMembers) return fail(400, 'That server is full.');
  if (serversOf(db, username).length >= LIMITS.maxJoined) return fail(400, `You can be in up to ${LIMITS.maxJoined} servers. Leave one first.`);
  server.members.push({ username, joinedAt: new Date(now || Date.now()).toISOString() });
  // Anything still waiting for this person from this server is now pointless.
  db.serverInvites = (db.serverInvites || []).filter(i => !(i.serverId === server.id && lower(i.to) === lower(username)));
  return { ok: true, already: false };
}

function removeMember(server, targetName, { ban } = {}) {
  const target = server.members.find(m => lower(m.username) === lower(targetName));
  if (!target) return fail(404, 'That person isn’t in this server.');
  if (isOwner(server, target.username)) return fail(400, 'You can’t remove the owner.');
  server.members = server.members.filter(m => m !== target);
  if (ban && !isBanned(server, target.username)) server.bans.push(lower(target.username));
  return { ok: true, username: target.username };
}

function unban(server, username) {
  const before = server.bans.length;
  server.bans = server.bans.filter(u => u !== lower(username));
  return server.bans.length === before ? fail(404, 'They aren’t banned.') : { ok: true };
}

/** A deleted account leaves every server; servers it owned pass to the longest-standing member, or go away if empty. */
function removeUser(db, username) {
  ensure(db);
  const out = { deleted: [], transferred: [], left: [], images: [], channelIds: [] };
  for (const server of [...db.servers]) {
    if (!isMember(server, username)) continue;
    if (isOwner(server, username)) {
      const next = server.members.find(m => lower(m.username) !== lower(username));
      if (!next) {
        const r = deleteServer(db, server);
        out.deleted.push(server.id);
        out.images.push(...r.images);
        out.channelIds.push(...r.channelIds);
        continue;
      }
      server.owner = next.username;
      out.transferred.push({ id: server.id, owner: next.username });
    }
    server.members = server.members.filter(m => lower(m.username) !== lower(username));
    out.left.push(server.id);
  }
  db.serverInvites = db.serverInvites.filter(i => lower(i.to) !== lower(username) && lower(i.from) !== lower(username));
  return out;
}

/* ----------------------------------------------------- invite links */

function parseInviteOptions(body) {
  let seconds = DEFAULT_INVITE_SECONDS;
  if (body && body.expiresIn !== undefined && body.expiresIn !== null && body.expiresIn !== '') {
    const n = Number(body.expiresIn);
    if (!Number.isFinite(n) || n < 0 || n > LIMITS.inviteMaxDays * 86400) return { error: `Invites can last up to ${LIMITS.inviteMaxDays} days.` };
    seconds = Math.floor(n); // 0 = never expires
  }
  let maxUses = 0;
  if (body && body.maxUses !== undefined && body.maxUses !== null && body.maxUses !== '') {
    const n = Number(body.maxUses);
    if (!Number.isInteger(n) || n < 0 || n > LIMITS.inviteMaxUses) return { error: `Max uses must be a whole number up to ${LIMITS.inviteMaxUses} (0 = unlimited).` };
    maxUses = n;
  }
  return { seconds, maxUses };
}

function inviteState(invite, now) {
  if (invite.expiresAt && invite.expiresAt <= now) return 'expired';
  if (invite.maxUses && invite.uses >= invite.maxUses) return 'used-up';
  return 'valid';
}
function liveInvites(server, now) {
  return server.invites.filter(i => inviteState(i, now) === 'valid');
}

function newInviteCode(db) {
  const taken = new Set();
  for (const s of db.servers || []) for (const i of s.invites) taken.add(i.code);
  for (let attempt = 0; attempt < 20; attempt++) {
    let code = '';
    for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    if (!taken.has(code)) return code;
  }
  return null;
}

function createInvite(db, server, username, body, now) {
  now = now || Date.now();
  const opts = parseInviteOptions(body);
  if (opts.error) return fail(400, opts.error);
  server.invites = liveInvites(server, now); // sweep dead ones while we're here
  if (server.invites.length >= LIMITS.maxInvites) return fail(400, `A server can have up to ${LIMITS.maxInvites} live invite links. Delete one first.`);
  const code = newInviteCode(db);
  if (!code) return fail(500, 'Couldn’t make an invite code. Try again.');
  const invite = {
    code, createdBy: username, createdAt: now,
    expiresAt: opts.seconds ? now + opts.seconds * 1000 : null,
    maxUses: opts.maxUses || null,
    uses: 0
  };
  server.invites.push(invite);
  return { ok: true, invite };
}

function findInvite(db, code) {
  if (!CODE_RE.test(String(code || ''))) return null;
  for (const server of db.servers || []) {
    const invite = server.invites.find(i => i.code === code);
    if (invite) return { server, invite };
  }
  return null;
}

/** Joins through an invite link. Someone already in the server is let through without using up the invite. */
function useInvite(db, code, username, now) {
  now = now || Date.now();
  const found = findInvite(db, code);
  if (!found) return fail(404, 'That invite is invalid or has been deleted.');
  const { server, invite } = found;
  if (isBanned(server, username)) return fail(403, 'You’re banned from that server.');
  if (isMember(server, username)) return { ok: true, already: true, server };
  const state = inviteState(invite, now);
  if (state === 'expired') return fail(410, 'That invite has expired.');
  if (state === 'used-up') return fail(410, 'That invite has been used up.');
  const joined = addMember(db, server, username, now);
  if (!joined.ok) return joined;
  invite.uses += 1;
  return { ok: true, already: false, server };
}

/* ------------------------------------------------------ direct invites */

function sendDirectInvite(db, server, from, toRecord, now) {
  ensure(db);
  if (!isMember(server, from)) return fail(403, 'Only members can invite people.');
  const to = toRecord.username;
  if (lower(to) === lower(from)) return fail(400, 'You’re already in this server.');
  if (isMember(server, to)) return fail(400, `${to} is already in this server.`);
  if (isBanned(server, to)) return fail(400, `${to} is banned from this server.`);
  if (db.serverInvites.some(i => i.serverId === server.id && lower(i.to) === lower(to))) return fail(400, `${to} already has an invite to this server.`);
  if (db.serverInvites.filter(i => lower(i.to) === lower(to)).length >= LIMITS.maxDirectPerUser) return fail(400, `${to} has too many pending invites.`);
  const invite = { id: crypto.randomUUID(), serverId: server.id, from, to, createdAt: new Date(now || Date.now()).toISOString() };
  db.serverInvites.push(invite);
  return { ok: true, invite };
}

function directInvitesFor(db, username) {
  return (db.serverInvites || [])
    .filter(i => lower(i.to) === lower(username))
    .map(i => ({ invite: i, server: findServer(db, i.serverId) }))
    .filter(x => x.server && !isBanned(x.server, username));
}

function answerDirectInvite(db, id, username, accept, now) {
  const invite = (db.serverInvites || []).find(i => i.id === id && lower(i.to) === lower(username));
  if (!invite) return fail(404, 'That invite is gone.');
  const server = findServer(db, invite.serverId);
  db.serverInvites = db.serverInvites.filter(i => i !== invite);
  if (!server) return fail(404, 'That server no longer exists.');
  if (!accept) return { ok: true, declined: true, server };
  const joined = addMember(db, server, username, now);
  if (!joined.ok) return joined;
  return { ok: true, joined: true, server };
}

/* -------------------------------------------------------------- views */

function channelView(c) { return { id: c.id, name: c.name }; }

/** What a member's client is allowed to see about a server (never invites or bans — those are owner-only routes). */
function serverView(server, viewer) {
  return {
    id: server.id,
    name: server.name,
    color: server.color,
    owner: server.owner,
    isOwner: isOwner(server, viewer),
    memberCount: memberCount(server),
    createdAt: server.createdAt,
    channels: server.channels.map(channelView)
  };
}

function inviteView(invite, now) {
  return {
    code: invite.code,
    createdBy: invite.createdBy,
    createdAt: invite.createdAt,
    expiresAt: invite.expiresAt,
    maxUses: invite.maxUses,
    uses: invite.uses,
    state: inviteState(invite, now || Date.now())
  };
}

/* -------------------------------------------------------------- routes */

function mount(app, deps) {
  const { readDB, writeDB, requireLogin, broadcastChat, sendToUser, addNotification, onlineNames, isAdmin, releaseChatImages, memberCard } = deps || {};
  if ([readDB, writeDB, requireLogin, broadcastChat, sendToUser, addNotification].some(f => typeof f !== 'function')) {
    throw new Error('servers.mount needs { readDB, writeDB, requireLogin, broadcastChat, sendToUser, addNotification } from server.js');
  }
  const release = typeof releaseChatImages === 'function' ? releaseChatImages : () => {};

  // Tell every member's open tabs that something about a server changed, so their sidebar refreshes at once.
  function tellMembers(server, kind, extra, skip) {
    for (const m of server.members) {
      if (skip && lower(skip) === lower(m.username)) continue;
      sendToUser(m.username, 'server-update', Object.assign({ kind, serverId: server.id }, extra || {}));
    }
  }
  function reply(res, r) { return res.status(r.status || 400).json({ error: r.error }); }

  // Loads the server and checks the caller is in it (404 rather than 403, so ids can't be probed).
  function memberServer(req, res, db) {
    const server = findServer(db, String(req.params.id || ''));
    if (!server || !isMember(server, req.session.user)) { res.status(404).json({ error: 'That server doesn’t exist.' }); return null; }
    return server;
  }
  function ownerServer(req, res, db) {
    const server = memberServer(req, res, db);
    if (!server) return null;
    if (!isOwner(server, req.session.user)) { res.status(403).json({ error: 'Only the server’s owner can do that.' }); return null; }
    return server;
  }

  // Small per-person throttle for anything that writes, and per-address for invite lookups.
  const hits = new Map();
  function throttle(key, limit, windowMs) {
    const now = Date.now();
    const list = (hits.get(key) || []).filter(t => now - t < windowMs);
    if (list.length >= limit) { hits.set(key, list); return false; }
    list.push(now);
    hits.set(key, list);
    return true;
  }
  setInterval(() => { const cutoff = Date.now() - 10 * MIN; for (const [k, v] of hits) if (!v.length || v[v.length - 1] < cutoff) hits.delete(k); }, 5 * MIN).unref();
  const writeLimit = (req, res, next) => {
    if (throttle('w|' + lower(req.session.user), 40, MIN)) return next();
    res.status(429).json({ error: 'Slow down a little.' });
  };

  /* ---- my servers ---- */

  app.get('/api/servers', requireLogin, (req, res) => {
    const db = readDB();
    ensure(db);
    res.json(serversOf(db, req.session.user).map(s => serverView(s, req.session.user)));
  });

  app.post('/api/servers', requireLogin, writeLimit, (req, res) => {
    const db = readDB();
    const r = createServer(db, req.session.user, req.body && req.body.name, Date.now());
    if (!r.ok) return reply(res, r);
    writeDB(db);
    res.status(201).json(serverView(r.server, req.session.user));
  });

  app.get('/api/servers/:id', requireLogin, (req, res) => {
    const db = readDB();
    const server = memberServer(req, res, db);
    if (!server) return;
    const online = new Set((typeof onlineNames === 'function' ? onlineNames() : []).map(lower));
    const members = server.members.map(m => {
      const card = typeof memberCard === 'function' ? memberCard(db, m.username) : null;
      return Object.assign({ username: m.username }, card || {}, {
        joinedAt: m.joinedAt,
        isOwner: isOwner(server, m.username),
        online: online.has(lower(m.username))
      });
    });
    res.json(Object.assign(serverView(server, req.session.user), { members }));
  });

  app.patch('/api/servers/:id', requireLogin, writeLimit, (req, res) => {
    const db = readDB();
    const server = ownerServer(req, res, db);
    if (!server) return;
    const r = renameServer(server, req.body && req.body.name);
    if (!r.ok) return reply(res, r);
    writeDB(db);
    tellMembers(server, 'renamed');
    res.json(serverView(server, req.session.user));
  });

  app.delete('/api/servers/:id', requireLogin, writeLimit, (req, res) => {
    const db = readDB();
    const server = findServer(db, String(req.params.id || ''));
    if (!server || !(isMember(server, req.session.user) || (isAdmin && isAdmin(req.session.user)))) {
      return res.status(404).json({ error: 'That server doesn’t exist.' });
    }
    if (!isOwner(server, req.session.user) && !(isAdmin && isAdmin(req.session.user))) {
      return res.status(403).json({ error: 'Only the server’s owner can delete it.' });
    }
    const members = server.members.map(m => m.username);
    const r = deleteServer(db, server);
    writeDB(db);
    release(db, r.images);
    r.channelIds.forEach(id => broadcastChat(id, 'room-deleted', { id }));
    members.forEach(u => sendToUser(u, 'server-update', { kind: 'deleted', serverId: server.id }));
    res.json({ ok: true });
  });

  app.post('/api/servers/:id/leave', requireLogin, writeLimit, (req, res) => {
    const db = readDB();
    const server = memberServer(req, res, db);
    if (!server) return;
    const r = leaveServer(db, server, req.session.user);
    if (!r.ok) return reply(res, r);
    writeDB(db);
    sendToUser(req.session.user, 'server-update', { kind: 'left', serverId: server.id });
    tellMembers(server, 'members');
    res.json({ ok: true });
  });

  app.post('/api/servers/:id/transfer', requireLogin, writeLimit, (req, res) => {
    const db = readDB();
    const server = ownerServer(req, res, db);
    if (!server) return;
    const r = transferOwnership(server, req.session.user, req.body && req.body.username);
    if (!r.ok) return reply(res, r);
    writeDB(db);
    tellMembers(server, 'owner');
    res.json({ ok: true, owner: r.owner });
  });

  /* ---- channels ---- */

  app.post('/api/servers/:id/channels', requireLogin, writeLimit, (req, res) => {
    const db = readDB();
    const server = ownerServer(req, res, db);
    if (!server) return;
    const r = createChannel(server, req.body && req.body.name, Date.now());
    if (!r.ok) return reply(res, r);
    writeDB(db);
    tellMembers(server, 'channels');
    res.status(201).json(channelView(r.channel));
  });

  app.patch('/api/servers/:id/channels/:cid', requireLogin, writeLimit, (req, res) => {
    const db = readDB();
    const server = ownerServer(req, res, db);
    if (!server) return;
    const r = renameChannel(server, String(req.params.cid || ''), req.body && req.body.name);
    if (!r.ok) return reply(res, r);
    writeDB(db);
    tellMembers(server, 'channels');
    res.json(channelView(r.channel));
  });

  app.delete('/api/servers/:id/channels/:cid', requireLogin, writeLimit, (req, res) => {
    const db = readDB();
    const server = ownerServer(req, res, db);
    if (!server) return;
    const r = deleteChannel(db, server, String(req.params.cid || ''));
    if (!r.ok) return reply(res, r);
    writeDB(db);
    release(db, r.images);
    broadcastChat(r.channel.id, 'room-deleted', { id: r.channel.id });
    tellMembers(server, 'channels');
    res.json({ ok: true });
  });

  /* ---- members, kicks and bans ---- */

  app.delete('/api/servers/:id/members/:username', requireLogin, writeLimit, (req, res) => {
    const db = readDB();
    const server = ownerServer(req, res, db);
    if (!server) return;
    const ban = /^(1|true|yes)$/i.test(String(req.query.ban || ''));
    const r = removeMember(server, req.params.username, { ban });
    if (!r.ok) return reply(res, r);
    writeDB(db);
    sendToUser(r.username, 'server-update', { kind: 'removed', serverId: server.id, banned: ban, name: server.name });
    tellMembers(server, 'members');
    res.json({ ok: true });
  });

  app.get('/api/servers/:id/bans', requireLogin, (req, res) => {
    const db = readDB();
    const server = ownerServer(req, res, db);
    if (!server) return;
    res.json(server.bans.map(u => (db.users[u] ? db.users[u].username : u)));
  });

  app.delete('/api/servers/:id/bans/:username', requireLogin, writeLimit, (req, res) => {
    const db = readDB();
    const server = ownerServer(req, res, db);
    if (!server) return;
    const r = unban(server, req.params.username);
    if (!r.ok) return reply(res, r);
    writeDB(db);
    res.json({ ok: true });
  });

  /* ---- invite links ---- */

  app.get('/api/servers/:id/invites', requireLogin, (req, res) => {
    const db = readDB();
    const server = memberServer(req, res, db);
    if (!server) return;
    const now = Date.now();
    // The owner sees everyone's links; members only see the ones they made.
    const mine = liveInvites(server, now).filter(i => isOwner(server, req.session.user) || lower(i.createdBy) === lower(req.session.user));
    res.json(mine.map(i => inviteView(i, now)));
  });

  app.post('/api/servers/:id/invites', requireLogin, writeLimit, (req, res) => {
    const db = readDB();
    const server = memberServer(req, res, db);
    if (!server) return;
    const r = createInvite(db, server, req.session.user, req.body, Date.now());
    if (!r.ok) return reply(res, r);
    writeDB(db);
    res.status(201).json(inviteView(r.invite));
  });

  app.delete('/api/servers/:id/invites/:code', requireLogin, writeLimit, (req, res) => {
    const db = readDB();
    const server = memberServer(req, res, db);
    if (!server) return;
    const invite = server.invites.find(i => i.code === req.params.code);
    if (!invite) return res.status(404).json({ error: 'That invite is already gone.' });
    if (!isOwner(server, req.session.user) && lower(invite.createdBy) !== lower(req.session.user)) {
      return res.status(403).json({ error: 'You can only delete invites you made.' });
    }
    server.invites = server.invites.filter(i => i !== invite);
    writeDB(db);
    res.json({ ok: true });
  });

  // What someone sees before deciding to join. Works signed out, so a link can say who invited you
  // before you sign in; it only reveals the server's name, colour and size.
  app.get('/api/invites/:code', (req, res) => {
    if (!throttle('i|' + (req.ip || ''), 60, MIN)) return res.status(429).json({ error: 'Slow down a little.' });
    const db = readDB();
    const found = findInvite(db, req.params.code);
    const state = found ? inviteState(found.invite, Date.now()) : 'invalid';
    if (!found || state !== 'valid') {
      return res.status(found ? 410 : 404).json({ error: state === 'expired' ? 'That invite has expired.' : state === 'used-up' ? 'That invite has been used up.' : 'That invite is invalid or has been deleted.' });
    }
    const me = req.session && req.session.user;
    res.json({
      code: found.invite.code,
      invitedBy: found.invite.createdBy,
      server: { id: found.server.id, name: found.server.name, color: found.server.color, memberCount: memberCount(found.server) },
      alreadyIn: !!(me && isMember(found.server, me)),
      banned: !!(me && isBanned(found.server, me))
    });
  });

  app.post('/api/invites/:code/accept', requireLogin, (req, res) => {
    if (!throttle('a|' + lower(req.session.user), 20, MIN)) return res.status(429).json({ error: 'Slow down a little.' });
    const db = readDB();
    const r = useInvite(db, String(req.params.code || ''), req.session.user, Date.now());
    if (!r.ok) return reply(res, r);
    if (!r.already) {
      writeDB(db);
      tellMembers(r.server, 'members', null, req.session.user);
    }
    res.json({ ok: true, already: !!r.already, server: serverView(r.server, req.session.user) });
  });

  /* ---- direct invites ---- */

  app.post('/api/servers/:id/invite-user', requireLogin, (req, res) => {
    if (!throttle('d|' + lower(req.session.user), 20, 10 * MIN)) return res.status(429).json({ error: 'You’ve sent a lot of invites. Try again in a bit.' });
    const db = readDB();
    const server = memberServer(req, res, db);
    if (!server) return;
    const name = String((req.body && req.body.username) || '').trim();
    if (!name) return res.status(400).json({ error: 'Type a username to invite.' });
    const target = db.users[name.toLowerCase()];
    if (!target) return res.status(404).json({ error: 'No account with that username exists.' });
    const r = sendDirectInvite(db, server, req.session.user, target, Date.now());
    if (!r.ok) return reply(res, r);
    addNotification(target, `${req.session.user} invited you to join “${server.name}”.`);
    writeDB(db);
    sendToUser(target.username, 'server-invite', { id: r.invite.id, serverId: server.id, serverName: server.name, from: req.session.user });
    res.status(201).json({ ok: true, to: target.username });
  });

  app.get('/api/server-invites', requireLogin, (req, res) => {
    const db = readDB();
    res.json(directInvitesFor(db, req.session.user).map(({ invite, server }) => ({
      id: invite.id, from: invite.from, createdAt: invite.createdAt,
      server: { id: server.id, name: server.name, color: server.color, memberCount: memberCount(server) }
    })));
  });

  function answer(accept) {
    return (req, res) => {
      const db = readDB();
      const r = answerDirectInvite(db, String(req.params.id || ''), req.session.user, accept, Date.now());
      if (!r.ok) { writeDB(db); return reply(res, r); }
      writeDB(db);
      if (r.joined) tellMembers(r.server, 'members', null, req.session.user);
      res.json({ ok: true, server: r.joined ? serverView(r.server, req.session.user) : null });
    };
  }
  app.post('/api/server-invites/:id/accept', requireLogin, answer(true));
  app.post('/api/server-invites/:id/decline', requireLogin, answer(false));
}

module.exports = {
  LIMITS, ensure, findServer, findChannel, isMember, isOwner, isBanned, serversOf,
  parseServerName, normalizeChannelName, parseChannelName,
  createServer, renameServer, deleteServer, leaveServer, transferOwnership,
  createChannel, renameChannel, deleteChannel,
  addMember, removeMember, unban, removeUser,
  parseInviteOptions, inviteState, liveInvites, createInvite, findInvite, useInvite,
  sendDirectInvite, directInvitesFor, answerDirectInvite,
  serverView, inviteView, mount
};

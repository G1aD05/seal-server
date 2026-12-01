'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const sv = require('../servers');

const NOW = Date.UTC(2026, 10, 29, 12, 0, 0); // Sun 29 Nov 2026, 12:00 UTC
const HOUR = 60 * 60 * 1000;
const mkDb = () => ({
  chat: [],
  users: { ann: { username: 'Ann' }, bob: { username: 'Bob' }, cy: { username: 'Cy' } }
});
const mk = (db, owner = 'Ann', name = 'Cool Club') => {
  sv.ensure(db);
  const r = sv.createServer(db, owner, name, NOW);
  assert.equal(r.ok, true);
  return r.server;
};

test('creating a server makes the owner a member and adds a #general channel', () => {
  const db = mkDb();
  const s = mk(db);
  assert.equal(s.owner, 'Ann');
  assert.equal(sv.isMember(s, 'ann'), true);
  assert.equal(sv.isOwner(s, 'ANN'), true);
  assert.deepEqual(s.channels.map(c => c.name), ['general']);
  assert.equal(sv.findChannel(db, s.channels[0].id).server, s);
  assert.equal(sv.findChannel(db, 'general'), null); // the public General room is not a server channel
});

test('server names are trimmed, cleaned and bounded', () => {
  const db = mkDb();
  assert.equal(sv.createServer(db, 'Ann', ' ', NOW).ok, false);
  assert.equal(sv.createServer(db, 'Ann', 'x', NOW).ok, false);
  assert.equal(sv.createServer(db, 'Ann', 'y'.repeat(41), NOW).ok, false);
  const r = sv.createServer(db, 'Ann', '  My‮   Club \n', NOW);
  assert.equal(r.server.name, 'My Club');
});

test('people can only own 10 servers', () => {
  const db = mkDb();
  for (let i = 0; i < 10; i++) mk(db, 'Ann', 'Server ' + i);
  const r = sv.createServer(db, 'Ann', 'One too many', NOW);
  assert.equal(r.ok, false);
  assert.match(r.error, /own up to 10/);
});

test('channel names are normalised like Discord', () => {
  assert.equal(sv.normalizeChannelName('  General Chat!! '), 'general-chat');
  assert.equal(sv.normalizeChannelName('a__b  c'), 'a-b-c');
  assert.equal(sv.normalizeChannelName('---'), '');
  assert.equal(sv.normalizeChannelName('x'.repeat(50)).length, 32);
});

test('channels: duplicate names refused, rename, and the last channel can never be deleted', () => {
  const db = mkDb();
  const s = mk(db);
  assert.equal(sv.createChannel(s, 'general', NOW).ok, false);
  const ch = sv.createChannel(s, 'Off Topic', NOW);
  assert.equal(ch.channel.name, 'off-topic');
  assert.equal(sv.renameChannel(s, ch.channel.id, 'general').ok, false);
  assert.equal(sv.renameChannel(s, ch.channel.id, 'memes').channel.name, 'memes');

  db.chat.push({ id: 'm1', roomId: ch.channel.id, text: 'hi', imageUrl: '/uploads/chat/a.png' }, { id: 'm2', roomId: s.channels[0].id, text: 'yo' });
  const del = sv.deleteChannel(db, s, ch.channel.id);
  assert.equal(del.ok, true);
  assert.deepEqual(del.images, ['/uploads/chat/a.png']);
  assert.deepEqual(db.chat.map(m => m.id), ['m2']); // only that channel's messages went
  assert.equal(sv.deleteChannel(db, s, s.channels[0].id).ok, false);
});

test('channel count is capped', () => {
  const db = mkDb();
  const s = mk(db);
  for (let i = 1; i < sv.LIMITS.maxChannels; i++) assert.equal(sv.createChannel(s, 'c' + i, NOW).ok, true);
  assert.equal(sv.createChannel(s, 'overflow', NOW).ok, false);
});

test('invite link: join, count a use, and stop at the limit', () => {
  const db = mkDb();
  const s = mk(db);
  const inv = sv.createInvite(db, s, 'Ann', { expiresIn: 3600, maxUses: 1 }, NOW).invite;
  assert.match(inv.code, /^[A-Za-z0-9]{8}$/);
  assert.equal(inv.expiresAt, NOW + HOUR);

  const joined = sv.useInvite(db, inv.code, 'Bob', NOW);
  assert.equal(joined.ok, true);
  assert.equal(joined.already, false);
  assert.equal(sv.isMember(s, 'bob'), true);
  assert.equal(inv.uses, 1);

  const second = sv.useInvite(db, inv.code, 'Cy', NOW);
  assert.equal(second.ok, false);
  assert.equal(second.status, 410);
  assert.equal(sv.isMember(s, 'cy'), false);
});

test('someone already in the server does not burn an invite use', () => {
  const db = mkDb();
  const s = mk(db);
  const inv = sv.createInvite(db, s, 'Ann', { maxUses: 1 }, NOW).invite;
  const r = sv.useInvite(db, inv.code, 'Ann', NOW);
  assert.equal(r.ok, true);
  assert.equal(r.already, true);
  assert.equal(inv.uses, 0);
});

test('invite links expire, and "never" really never expires', () => {
  const db = mkDb();
  const s = mk(db);
  const timed = sv.createInvite(db, s, 'Ann', { expiresIn: 60 }, NOW).invite;
  const forever = sv.createInvite(db, s, 'Ann', { expiresIn: 0 }, NOW).invite;
  assert.equal(forever.expiresAt, null);
  assert.equal(sv.useInvite(db, timed.code, 'Bob', NOW + 61 * 1000).status, 410);
  assert.equal(sv.useInvite(db, forever.code, 'Bob', NOW + 400 * 24 * HOUR).ok, true);
});

test('invite options are validated and default to 7 days, unlimited uses', () => {
  const db = mkDb();
  const s = mk(db);
  const def = sv.createInvite(db, s, 'Ann', {}, NOW).invite;
  assert.equal(def.expiresAt, NOW + 7 * 24 * HOUR);
  assert.equal(def.maxUses, null);
  assert.equal(sv.createInvite(db, s, 'Ann', { expiresIn: -5 }, NOW).ok, false);
  assert.equal(sv.createInvite(db, s, 'Ann', { expiresIn: 31 * 24 * 3600 }, NOW).ok, false);
  assert.equal(sv.createInvite(db, s, 'Ann', { maxUses: 2.5 }, NOW).ok, false);
});

test('unknown or malformed codes are just "invalid"', () => {
  const db = mkDb();
  mk(db);
  assert.equal(sv.useInvite(db, 'nope', 'Bob', NOW).status, 404);
  assert.equal(sv.findInvite(db, '../../etc'), null);
  assert.equal(sv.findInvite(db, undefined), null);
});

test('banned people cannot rejoin by link or by direct invite', () => {
  const db = mkDb();
  const s = mk(db);
  const inv = sv.createInvite(db, s, 'Ann', {}, NOW).invite;
  sv.useInvite(db, inv.code, 'Bob', NOW);
  assert.equal(sv.removeMember(s, 'Bob', { ban: true }).ok, true);
  assert.equal(sv.isMember(s, 'Bob'), false);
  assert.equal(sv.useInvite(db, inv.code, 'Bob', NOW).status, 403);
  assert.equal(sv.sendDirectInvite(db, s, 'Ann', db.users.bob, NOW).ok, false);
  assert.equal(sv.unban(s, 'Bob').ok, true);
  assert.equal(sv.useInvite(db, inv.code, 'Bob', NOW).ok, true);
});

test('a plain kick (no ban) lets them come back; the owner can never be removed', () => {
  const db = mkDb();
  const s = mk(db);
  sv.addMember(db, s, 'Bob', NOW);
  assert.equal(sv.removeMember(s, 'Bob').ok, true);
  assert.equal(sv.isBanned(s, 'Bob'), false);
  assert.equal(sv.removeMember(s, 'Ann').ok, false);
  assert.equal(sv.removeMember(s, 'Nobody').status, 404);
});

test('server size is capped', () => {
  const db = mkDb();
  const s = mk(db);
  for (let i = 1; i < sv.LIMITS.maxMembers; i++) s.members.push({ username: 'u' + i, joinedAt: 'x' });
  assert.equal(sv.addMember(db, s, 'Bob', NOW).ok, false);
});

test('people can only be in 50 servers', () => {
  const db = mkDb();
  for (let i = 0; i < sv.LIMITS.maxJoined; i++) {
    const s = mk(db, 'Owner' + i, 'Srv ' + i); // one owner each, so the owner cap doesn't interfere
    sv.addMember(db, s, 'Bob', NOW);
  }
  const extra = mk(db, 'Ann', 'Extra');
  assert.equal(sv.addMember(db, extra, 'Bob', NOW).ok, false);
});

test('direct invites: send, accept, decline, and no duplicates', () => {
  const db = mkDb();
  const s = mk(db);
  const sent = sv.sendDirectInvite(db, s, 'Ann', db.users.bob, NOW);
  assert.equal(sent.ok, true);
  assert.equal(sv.sendDirectInvite(db, s, 'Ann', db.users.bob, NOW).ok, false); // already pending
  assert.equal(sv.sendDirectInvite(db, s, 'Ann', db.users.ann, NOW).ok, false); // yourself
  assert.equal(sv.sendDirectInvite(db, s, 'Cy', db.users.bob, NOW).status, 403); // non-members can't invite
  assert.equal(sv.directInvitesFor(db, 'bob').length, 1);
  assert.equal(sv.directInvitesFor(db, 'cy').length, 0);

  assert.equal(sv.answerDirectInvite(db, sent.invite.id, 'Cy', true, NOW).ok, false); // someone else's invite
  const yes = sv.answerDirectInvite(db, sent.invite.id, 'Bob', true, NOW);
  assert.equal(yes.joined, true);
  assert.equal(sv.isMember(s, 'bob'), true);
  assert.equal(db.serverInvites.length, 0);

  const toCy = sv.sendDirectInvite(db, s, 'Bob', db.users.cy, NOW).invite;
  assert.equal(sv.answerDirectInvite(db, toCy.id, 'Cy', false, NOW).declined, true);
  assert.equal(sv.isMember(s, 'cy'), false);
  assert.equal(sv.answerDirectInvite(db, toCy.id, 'Cy', true, NOW).ok, false); // already answered
});

test('joining by link clears a waiting direct invite for the same server', () => {
  const db = mkDb();
  const s = mk(db);
  sv.sendDirectInvite(db, s, 'Ann', db.users.bob, NOW);
  const inv = sv.createInvite(db, s, 'Ann', {}, NOW).invite;
  sv.useInvite(db, inv.code, 'Bob', NOW);
  assert.equal(db.serverInvites.length, 0);
});

test('leaving: members can leave, the owner has to transfer or delete', () => {
  const db = mkDb();
  const s = mk(db);
  sv.addMember(db, s, 'Bob', NOW);
  assert.equal(sv.leaveServer(db, s, 'Ann').ok, false);
  assert.equal(sv.leaveServer(db, s, 'Bob').ok, true);
  assert.equal(sv.leaveServer(db, s, 'Bob').status, 404);
  sv.addMember(db, s, 'Bob', NOW);
  assert.equal(sv.transferOwnership(s, 'Ann', 'Cy').status, 404); // not a member
  assert.equal(sv.transferOwnership(s, 'Ann', 'bob').owner, 'Bob');
  assert.equal(sv.isOwner(s, 'Bob'), true);
  assert.equal(sv.leaveServer(db, s, 'Ann').ok, true);
});

test('deleting a server removes its messages, invites and pending direct invites', () => {
  const db = mkDb();
  const s = mk(db);
  const other = mk(db, 'Cy', 'Other');
  sv.sendDirectInvite(db, s, 'Ann', db.users.bob, NOW);
  sv.sendDirectInvite(db, other, 'Cy', db.users.bob, NOW);
  db.chat.push({ id: 'a', roomId: s.channels[0].id, imageUrl: '/uploads/chat/x.png' }, { id: 'b', roomId: other.channels[0].id }, { id: 'c', roomId: 'general' });
  const r = sv.deleteServer(db, s);
  assert.deepEqual(r.channelIds, [s.channels[0].id]);
  assert.deepEqual(r.images, ['/uploads/chat/x.png']);
  assert.deepEqual(db.chat.map(m => m.id), ['b', 'c']);
  assert.equal(sv.findServer(db, s.id), null);
  assert.deepEqual(db.serverInvites.map(i => i.serverId), [other.id]);
});

test('deleting an account: owned servers pass on to a member, or disappear when empty', () => {
  const db = mkDb();
  const shared = mk(db, 'Ann', 'Shared');
  sv.addMember(db, shared, 'Bob', NOW);
  const solo = mk(db, 'Ann', 'Solo');
  const bobs = mk(db, 'Bob', 'Bobs');
  sv.addMember(db, bobs, 'Ann', NOW);
  sv.sendDirectInvite(db, bobs, 'Bob', db.users.cy, NOW);
  sv.sendDirectInvite(db, bobs, 'Bob', db.users.ann, NOW + 1); // no-op: she's a member, so refused
  const r = sv.removeUser(db, 'Ann');
  assert.deepEqual(r.deleted, [solo.id]);
  assert.equal(shared.owner, 'Bob');
  assert.equal(sv.isMember(shared, 'Ann'), false);
  assert.equal(sv.isMember(bobs, 'Ann'), false);
  assert.equal(sv.findServer(db, solo.id), null);
});

test('serverView hides invites and bans', () => {
  const db = mkDb();
  const s = mk(db);
  sv.createInvite(db, s, 'Ann', {}, NOW);
  s.bans.push('bob');
  const v = sv.serverView(s, 'Ann');
  assert.equal(v.isOwner, true);
  assert.equal(v.memberCount, 1);
  assert.equal('invites' in v, false);
  assert.equal('bans' in v, false);
  assert.equal(sv.serverView(s, 'Bob').isOwner, false);
});

test('only live invites are listed, and the cap counts only live ones', () => {
  const db = mkDb();
  const s = mk(db);
  for (let i = 0; i < sv.LIMITS.maxInvites; i++) assert.equal(sv.createInvite(db, s, 'Ann', { expiresIn: 60 }, NOW).ok, true);
  assert.equal(sv.createInvite(db, s, 'Ann', {}, NOW).ok, false);
  // a minute later they have all expired, so there is room again
  assert.equal(sv.createInvite(db, s, 'Ann', {}, NOW + 2 * 60 * 1000).ok, true);
  assert.equal(s.invites.length, 1);
});

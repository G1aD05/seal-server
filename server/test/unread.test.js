const test = require('node:test');
const assert = require('node:assert');
const { unreadFor } = require('../unread');

const db = {
  chatRooms: [{ id: 'general' }],
  servers: [{ members: [{ username: 'Bob' }], channels: [{ id: 'secret' }] }],
  chat: [
    { roomId: 'general', username: 'bob', ts: 50 },                        // older than baseline
    { roomId: 'general', username: 'bob', ts: 200, mentions: ['Amy'] },
    { roomId: 'general', username: 'amy', ts: 201 },                       // own message
    { roomId: 'general', username: 'bob', ts: 202, shadow: true },         // hidden
    { roomId: 'dm:amy:bob', username: 'bob', ts: 300 },
    { roomId: 'dm:bob:cat', username: 'bob', ts: 300 },                    // someone else's DM
    { roomId: 'secret', username: 'bob', ts: 300 }                         // not a member
  ]
};
const canSee = m => !m.shadow;

test('counts only what this person can see and has not read', () => {
  const amy = { username: 'Amy', chatReadSince: 100 };
  assert.deepStrictEqual(unreadFor(db, amy, canSee), {
    general: { count: 1, mentions: 1 },
    'dm:amy:bob': { count: 1, mentions: 1 }
  });
  amy.chatRead = { general: 250 };
  assert.deepStrictEqual(Object.keys(unreadFor(db, amy, canSee)), ['dm:amy:bob']);
});

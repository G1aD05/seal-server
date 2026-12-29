// End to end: boots the real server, signs in two accounts and plays Connect Four over HTTP.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { start, PASSWORD } = require('../local');

test('two accounts can play Connect Four, and the chat stream hears about it', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'seal-test-'));
  const { child, url } = await start({ port: 3900 + Math.floor(Math.random() * 90), dataDir, quiet: true });
  const abort = new AbortController();
  t.after(() => { abort.abort(); child.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

  const login = async username => {
    const r = await fetch(url + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: PASSWORD }) });
    assert.strictEqual(r.status, 200, 'login ' + username);
    const cookie = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
    return async body => {
      const res = await fetch(url + '/api/chat/game', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ room: 'general', ...body }) });
      return { status: res.status, ...(await res.json()) };
    };
  };
  const one = await login('tester1');
  const two = await login('tester2');

  const stream = await fetch(url + '/api/chat/stream?room=general', { signal: abort.signal });
  const reader = stream.body.getReader();
  await reader.read(); // ": connected"

  const { game } = await one({ action: 'start', kind: 'c4' });
  assert.match(new TextDecoder().decode((await reader.read()).value), /^event: game/);
  await two({ action: 'join', id: game.id });
  assert.strictEqual((await two({ action: 'move', id: game.id, move: 0 })).status, 400, 'out of turn is refused');

  let last;
  for (const [i, column] of [0, 1, 0, 1, 0, 1, 0].entries()) last = await (i % 2 ? two : one)({ action: 'move', id: game.id, move: column });
  assert.strictEqual(last.game.winner, 'tester1');
  assert.strictEqual(last.game.line.length, 4);
});

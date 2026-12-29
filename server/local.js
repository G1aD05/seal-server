// Run the real server on your own computer with throwaway data:  npm run local  (--reset wipes it).
// Cloud settings (MongoDB, storage keys) are deliberately not passed on, so your live site can't be touched.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const PASSWORD = 'testpass123';

async function start({ port = 3000, dataDir, quiet = false }) {
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, SystemRoot: process.env.SystemRoot,
    PORT: String(port), DATA_DIR: dataDir, ADMIN_USERNAMES: 'tester1' };
  if (process.env.STATIC_DIR) env.STATIC_DIR = process.env.STATIC_DIR;
  const child = spawn(process.execPath, ['server.js'], { cwd: __dirname, env, stdio: quiet ? 'ignore' : 'inherit' });
  const url = `http://localhost:${port}`;
  for (let i = 0; ; i++) {
    if (child.exitCode !== null || i > 150) { child.kill(); throw new Error('The server did not start (is the port already in use?)'); }
    try { await fetch(url + '/api/chat/rooms'); break; } catch { await new Promise(r => setTimeout(r, 200)); }
  }
  for (const username of ['tester1', 'tester2']) {
    const r = await fetch(url + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: PASSWORD }) });
    if (!r.ok && r.status !== 409) console.warn(`Couldn't create ${username}:`, await r.text());
  }
  return { child, url };
}
module.exports = { start, PASSWORD };

if (require.main === module) {
  const dataDir = path.join(__dirname, '.local-data');
  if (process.argv.includes('--reset')) fs.rmSync(dataDir, { recursive: true, force: true });
  const port = Number(process.env.PORT) || 3000;
  start({ port, dataDir }).then(({ child }) => {
    console.log(`
Local server is running. Password for both accounts: ${PASSWORD}
  tester1 (admin):  http://localhost:${port}/chat.html
  tester2:          http://127.0.0.1:${port}/chat.html
The two addresses keep separate logins, so open both and play against yourself.
Ctrl+C stops it.
`);
    child.on('exit', code => process.exit(code || 0));
  }).catch(err => { console.error(err.message); process.exit(1); });
}

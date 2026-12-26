/* Download / restore a backup of favorites, settings and game saves.
   Needs api.js, cookieSync.js and idbSync.js loaded first. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  // Never in a backup (and never restored from one): the device ID, login-like and
  // per-device sync state, and anything the proxy engines stored for other websites.
  const SETTING = k => k === 'seal-theme' || k === 'seal_autoplay_audio' || k === 'seal_panic' || (/^seal\./.test(k) && k !== 'seal.cmdbar.recent');
  const PROXY_KEY = /^(gust|gi_|__uv|dtoken$|wisp$|skin$)|^[a-z0-9.-]+(:\d+)?@/i;
  const okKey = k => SETTING(k) || (shouldSyncStorageKey(k) && !PROXY_KEY.test(k));
  const okCookie = k => shouldSyncCookie(k) && !/^seal_/.test(k) && !PROXY_KEY.test(k);
  const okDb = n => !/^(seal[_-]|__|gust|gi_|screenlink|firebase|workbox|google|gtm)|scramjet|proxy|gustsite|cache/i.test(n);
  const pick = (obj, ok) => Object.fromEntries(Object.entries(obj || {}).filter(([k, v]) => ok(k) && typeof v === 'string'));

  let user = null;
  const who = API.session().then(s => { user = (s && (s.username || s.user)) || null; }, () => {});
  const status = text => { $('status').textContent = text; };

  const localStore = () => {
    const out = {};
    for (let i = 0; i < localStorage.length; i++) out[localStorage.key(i)] = localStorage.getItem(localStorage.key(i));
    return out;
  };
  async function accountDbs() {
    const res = await fetch('/api/idb-sync', { credentials: 'same-origin', cache: 'no-store' });
    if (res.status === 204) return {};
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const stream = res.body.pipeThrough(new DecompressionStream('gzip'));
    return (await new Response(stream).json()).dbs || {};
  }
  const pendingSaves = () => {
    try { return JSON.parse(localStorage.getItem('seal_idb_pending_' + user.toLowerCase())).dirty || []; } catch (e) { return []; }
  };
  const favIds = r => (Array.isArray(r) ? r : (r && r.items) || []);

  async function makeBackup() {
    await who;
    const problems = [];
    let storage = localStore(), cookies = readLiveCookies(), favorites = [];
    const dbs = {};
    if (indexedDB.databases) {
      for (const { name } of await indexedDB.databases()) {
        if (!okDb(name)) continue;
        try { dbs[name] = await IDBSync._t.encodeDb(name); } catch (e) { problems.push('save database “' + name + '”'); }
      }
    } else problems.push('large game saves (this browser can’t list them)');

    if (user) {   // the account's saves are what the play page treats as current
      try { Object.assign(storage, (await API.getStorageSync() || {}).data); } catch (e) { problems.push('account saves'); }
      try { Object.assign(cookies, (await API.getCookieSync() || {}).data); } catch (e) { problems.push('account cookie saves'); }
      try {
        const unsent = pendingSaves();
        for (const [n, db] of Object.entries(await accountDbs())) if (okDb(n) && !unsent.includes(n)) dbs[n] = db;
      } catch (e) { problems.push('account game databases'); }
      try { favorites = favIds(await API.getFavorites()); } catch (e) { problems.push('favorites'); }
    }
    return { data: { app: 'severe-backup', v: 1, made: new Date().toISOString(), favorites,
      storage: pick(storage, okKey), cookies: pick(cookies, okCookie), dbs }, problems };
  }

  async function download() {
    status('Collecting your data…');
    const { data, problems } = await makeBackup();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    a.download = 'severe-backup-' + data.made.slice(0, 10) + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    status('Downloaded: ' + data.favorites.length + ' favorites, ' +
      (Object.keys(data.storage).length + Object.keys(data.cookies).length) + ' settings and save entries, ' +
      Object.keys(data.dbs).length + ' game databases.' + (user ? '' : ' Sign in to include favorites.') +
      (problems.length ? ' Could not include: ' + problems.join(', ') + '.' : ''));
  }

  async function restore(data) {
    if (!data || data.app !== 'severe-backup' || data.v !== 1) throw new Error('That isn’t a Severe backup file.');
    await who;
    const problems = [];
    const storage = pick(data.storage, okKey), cookies = pick(data.cookies, okCookie);
    for (const [k, v] of Object.entries(storage)) {
      try { localStorage.setItem(k, v); } catch (e) { problems.push(k); }
    }
    applyCookies(Object.fromEntries(Object.entries(cookies).filter(([k, v]) => !/[;=]/.test(k) && !v.includes(';'))));
    const restored = [];
    for (const [name, spec] of Object.entries(data.dbs || {})) {
      if (!okDb(name)) continue;
      try { await IDBSync._t.restoreDb(name, spec); restored.push(name); } catch (e) { problems.push('database “' + name + '” (close any open game and retry)'); }
    }
    backupCookiesLocal(user || 'guest');   // or an older copy would be put back on the next page load

    if (user) {   // otherwise the play page would overwrite all this with the account's older copy
      try {
        const cur = (await API.getStorageSync() || {}).data;
        await API.setStorageSync({ ...cur, ...pick(storage, shouldSyncStorageKey) });
      } catch (e) { problems.push('uploading saves to your account'); }
      try {
        const cur = (await API.getCookieSync() || {}).data;
        await API.setCookieSync({ ...cur, ...cookies });
      } catch (e) { problems.push('uploading cookie saves to your account'); }
      // mark restored databases as unsent: the play page keeps them and uploads them
      const key = u => 'seal_idb_' + u + '_' + user.toLowerCase();
      localStorage.setItem(key('pending'), JSON.stringify({ dirty: [...new Set([...pendingSaves(), ...restored])], removed: [] }));
      localStorage.removeItem(key('etag'));
      for (const id of favIds(data.favorites)) {
        try { await API.addFavorite(id); } catch (e) { problems.push('a favorite'); }
      }
    }
    return 'Restored.' + (!user && favIds(data.favorites).length ? ' Sign in and restore again to get your favorites back.' : '') +
      (problems.length ? ' Could not restore: ' + problems.join(', ') + '.' : ' Reload any open Severe tabs.');
  }

  $('download').onclick = () => download().catch(e => status('Backup failed: ' + e.message));
  $('file').onchange = async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file || !await SealDialog.confirm('Restore “' + file.name + '”? Saves in it replace the ones you have now. Only use a file you made yourself.')) return;
    status('Restoring…');
    try { status(await restore(JSON.parse(await file.text()))); }
    catch (err) { status('Restore failed: ' + err.message); }
  };
})();

/* Browser extensions for the Scramjet engine in proxy.html (unpacking, matching and rules follow GustExt in gust.html).
   Supported: CRX/ZIP packages, content scripts and CSS, storage, i18n, getURL, in-page messaging, and
   declarativeNetRequest block/allow rules, popup and options pages. Not supported: background pages / service workers,
   and the rest of chrome.*. Content scripts share the page's JavaScript world (there is no isolated world). */
(function () {
'use strict';

/* ── storage ── */
let dbP = null;
function db() {
  return dbP || (dbP = new Promise((res, rej) => {
    const r = indexedDB.open('seal_extensions', 1);
    r.onupgradeneeded = () => { for (const s of ['extensions', 'files', 'storage']) r.result.createObjectStore(s); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => { dbP = null; rej(r.error); };
  }));
}
async function idb(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const tx = d.transaction(store, mode), rq = fn(tx.objectStore(store));
    tx.oncomplete = () => res(rq && rq.result);
    tx.onerror = tx.onabort = () => rej(tx.error);
  });
}

/* ── CRX / ZIP ── */
function crxToZip(buffer) {
  if (buffer.byteLength < 16) return buffer;
  const dv = new DataView(buffer);
  if (dv.getUint32(0, false) !== 0x43723234) return buffer;          // "Cr24"
  const version = dv.getUint32(4, true);
  if (version === 2) return buffer.slice(16 + dv.getUint32(8, true) + dv.getUint32(12, true));
  if (version === 3) return buffer.slice(12 + dv.getUint32(8, true));
  throw new Error('Unknown CRX version ' + version);
}
async function inflate(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function unzip(buffer) {
  const zip = crxToZip(buffer), bytes = new Uint8Array(zip), dv = new DataView(zip);
  const u16 = o => dv.getUint16(o, true), u32 = o => dv.getUint32(o, true);
  let end = -1;
  for (let i = bytes.length - 22; i >= 0 && i >= bytes.length - 22 - 65536; i--) if (u32(i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error('This file is not a .zip or .crx');
  const out = new Map();
  for (let n = 0, p = u32(end + 16); n < u16(end + 10); n++) {
    if (u32(p) !== 0x02014b50) throw new Error('The archive is damaged');
    const method = u16(p + 10), size = u32(p + 20), nameLen = u16(p + 28), local = u32(p + 42);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + u16(p + 30) + u16(p + 32);
    if (name.endsWith('/') || name.startsWith('__MACOSX/')) continue;
    const start = local + 30 + u16(local + 26) + u16(local + 28), data = bytes.subarray(start, start + size);
    out.set(name, method === 0 ? data.slice() : await inflate(data));
  }
  return out;
}

/* ── manifest helpers ── */
const norm = p => String(p || '').split(/[?#]/)[0].replace(/^(\.\/|\/)+/, '');
const text = b => b ? new TextDecoder().decode(b).replace(/^\uFEFF/, '') : null;
function json(bytes, what) {
  const s = text(bytes);
  try { return JSON.parse(s); } catch (e) {}
  // Chrome allows comments in these files
  try { return JSON.parse(s.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, str) => str || '')); }
  catch (e) { throw new Error(what + ' is not valid JSON'); }
}
const MIME = { js: 'application/javascript', css: 'text/css', html: 'text/html', json: 'application/json', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', mp3: 'audio/mpeg' };
function dataUrl(path, bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return 'data:' + (MIME[path.split('.').pop().toLowerCase()] || 'application/octet-stream') + ';base64,' + btoa(s);
}
const escapeRe = s => s.replace(/[.+^${}()|[\]\\?*]/g, '\\$&');
function matchPattern(pattern, url) {
  if (pattern === '<all_urls>') return /^https?:/.test(url);
  const m = /^(\*|https?):\/\/([^/]*)(\/.*)$/.exec(pattern);
  if (!m) return false;
  let u; try { u = new URL(url); } catch (e) { return false; }
  const scheme = u.protocol.slice(0, -1);
  if (m[1] === '*' ? !/^https?$/.test(scheme) : scheme !== m[1]) return false;
  const host = m[2].replace(/:(\d+|\*)$/, '');
  if (host.startsWith('*.')) { const h = host.slice(2); if (u.hostname !== h && !u.hostname.endsWith('.' + h)) return false; }
  else if (host !== '*' && u.hostname !== host) return false;
  return new RegExp('^' + m[3].split('*').map(escapeRe).join('.*') + '$').test(u.pathname + u.search);
}
const glob = (g, url) => new RegExp('^' + g.split('*').map(x => x.split('?').map(escapeRe).join('.')).join('.*') + '$').test(url);
function scriptApplies(cs, url) {
  if (!(cs.matches || []).some(p => matchPattern(p, url))) return false;
  if ((cs.exclude_matches || []).some(p => matchPattern(p, url))) return false;
  if (cs.include_globs && !cs.include_globs.some(g => glob(g, url))) return false;
  if (cs.exclude_globs && cs.exclude_globs.some(g => glob(g, url))) return false;
  return true;
}

/* ── declarativeNetRequest (block / allow) ── */
function filterRegex(f) {
  let head = '', tail = '';
  if (f.startsWith('||')) { head = '^[a-z]+://([^/?#]*\\.)?'; f = f.slice(2); }
  else if (f.startsWith('|')) { head = '^'; f = f.slice(1); }
  if (f.endsWith('|')) { tail = '$'; f = f.slice(0, -1); }
  const body = f.replace(/[.+?${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\^/g, '(?:[^A-Za-z0-9_.%-]|$)');
  return head + body + tail;
}
const onDomain = (host, list) => list.some(d => host === d || host.endsWith('.' + d));
const siteOf = h => h.split('.').slice(-2).join('.');          // rough: treats co.uk-style suffixes as one site
const hostOf = u => { try { return new URL(u).hostname.toLowerCase(); } catch (e) { return ''; } };
const TYPES = { script: 'script', image: 'image', style: 'stylesheet', iframe: 'sub_frame', frame: 'sub_frame', document: 'main_frame', font: 'font', audio: 'media', video: 'media', object: 'object', embed: 'object', '': 'xmlhttprequest' };

function indexRules(rules) {
  const byHost = new Map(), rest = [];
  for (const rule of rules) {
    const action = rule.action && rule.action.type, c = rule.condition || {};
    if (!['block', 'allow', 'allowAllRequests'].includes(action)) continue;
    const entry = { rule, c, action, re: undefined };
    let hosts = c.requestDomains;
    if (!hosts && c.urlFilter) { const m = /^\|\|([a-z0-9.-]+\.[a-z]{2,})(?=[\/^:?]|$)/i.exec(c.urlFilter); if (m) hosts = [m[1].toLowerCase()]; }
    if (hosts) for (const h of hosts) { if (!byHost.has(h)) byHost.set(h, []); byHost.get(h).push(entry); }
    else rest.push(entry);
  }
  return { byHost, rest };
}
function ruleMatches(e, req) {
  const c = e.c;
  if (c.resourceTypes ? !c.resourceTypes.includes(req.type)
    : (c.excludedResourceTypes ? c.excludedResourceTypes.includes(req.type) : req.type === 'main_frame')) return false;
  if (c.requestDomains && !onDomain(req.host, c.requestDomains)) return false;
  if (c.excludedRequestDomains && onDomain(req.host, c.excludedRequestDomains)) return false;
  if (c.initiatorDomains && !onDomain(req.from, c.initiatorDomains)) return false;
  if (c.excludedInitiatorDomains && onDomain(req.from, c.excludedInitiatorDomains)) return false;
  if (c.domainType && (siteOf(req.host) === siteOf(req.from)) !== (c.domainType === 'firstParty')) return false;
  if (c.requestMethods && !c.requestMethods.includes(req.method)) return false;
  if (c.excludedRequestMethods && c.excludedRequestMethods.includes(req.method)) return false;
  if (e.re === undefined) {
    try {
      const src = c.regexFilter || (c.urlFilter && filterRegex(c.urlFilter));
      e.re = src ? new RegExp(src, c.isUrlFilterCaseSensitive ? '' : 'i') : null;
    } catch (err) { e.re = false; }
  }
  return e.re === null || (e.re !== false && e.re.test(req.url));
}
// highest priority wins; on a tie, allow beats block
function decide(url, pageUrl, type, method) {
  const req = { url, host: hostOf(url), from: hostOf(pageUrl), type, method: String(method || 'get').toLowerCase() };
  let best = null, score = -1;
  const consider = e => {
    const s = (e.rule.priority || 1) * 2 + (e.action === 'block' ? 0 : 1);
    if (s > score && ruleMatches(e, req)) { best = e; score = s; }
  };
  for (const ext of registry.values()) {
    if (!ext.enabled || !ext.index) continue;
    const labels = req.host.split('.');
    labels.forEach((_, i) => (ext.index.byHost.get(labels.slice(i).join('.')) || []).forEach(consider));
    ext.index.rest.forEach(consider);
  }
  return best && best.action;
}

/* ── registry ── */
const registry = new Map();
const listeners = new Set();
const notify = () => listeners.forEach(f => f());

async function load(meta) {
  const ext = { ...meta, files: new Map(), messages: {}, scripts: [], index: null, warnings: [], ruleCount: 0 };
  const keys = await idb('files', 'readonly', s => s.getAllKeys(IDBKeyRange.bound(meta.id + '/', meta.id + '/\uffff')));
  const vals = await idb('files', 'readonly', s => s.getAll(IDBKeyRange.bound(meta.id + '/', meta.id + '/\uffff')));
  keys.forEach((k, i) => ext.files.set(k.slice(meta.id.length + 1), vals[i]));
  const m = ext.manifest = json(ext.files.get('manifest.json'), 'manifest.json');

  const locales = [String(navigator.language || 'en').replace('-', '_'), String(navigator.language || 'en').split('-')[0], m.default_locale, 'en'];
  for (const loc of locales.reverse()) {             // least preferred first, so better ones overwrite
    const b = loc && ext.files.get('_locales/' + loc + '/messages.json');
    if (b) try { for (const [k, v] of Object.entries(json(b, 'messages'))) ext.messages[k.toLowerCase()] = v; } catch (e) {}
  }
  const msg = s => String(s || '').replace(/^__MSG_(.+)__$/, (all, k) => (ext.messages[k.toLowerCase()] || {}).message || all);
  ext.name = msg(m.name); ext.description = msg(m.description); ext.version = m.version || '';

  // web accessible files, ready for chrome.runtime.getURL
  const war = (m.web_accessible_resources || []).flatMap(w => typeof w === 'string' ? [w] : w.resources || []).map(norm);
  ext.resources = {};
  for (const [path, bytes] of ext.files) if (war.some(g => glob(g, path))) ext.resources[path] = dataUrl(path, bytes);

  // toolbar icon: the action's own, else the extension's; the smallest that is still sharp at 2x
  const action = m.action || m.browser_action || m.page_action || {};
  for (let icons of [action.default_icon, m.icons]) {
    if (!icons) continue;
    if (typeof icons === 'string') icons = { 32: icons };
    const sizes = Object.keys(icons).map(Number).sort((a, b) => a - b);
    const path = norm(icons[sizes.find(n => n >= 32) || sizes[sizes.length - 1]]);
    if (ext.files.has(path)) { ext.icon = dataUrl(path, ext.files.get(path)); break; }
  }
  ext.title = msg(action.default_title) || ext.name;

  for (const cs of m.content_scripts || []) {
    const read = list => (list || []).map(f => text(ext.files.get(norm(f)))).filter(t => t != null);
    const css = read(cs.css).join('\n').replace(/chrome-extension:\/\/__MSG_@@extension_id__\/([^'")\s]+)/g,
      (all, p) => ext.files.has(p) ? dataUrl(p, ext.files.get(p)) : all);
    ext.scripts.push({ ...cs, cssText: css, code: read(cs.js).join('\n;\n') });
  }

  const sets = ((m.declarative_net_request || {}).rule_resources || []).filter(r => r.enabled !== false);
  const rules = [];
  for (const r of sets) {
    const b = ext.files.get(norm(r.path));
    if (b) try { for (const rule of json(b, r.path)) rules.push(rule); } catch (e) { ext.warnings.push(e.message); }
  }
  if (rules.length) {
    ext.index = indexRules(rules);
    ext.ruleCount = rules.filter(r => ['block', 'allow', 'allowAllRequests'].includes(r.action && r.action.type)).length;
    if (ext.ruleCount < rules.length) ext.warnings.push((rules.length - ext.ruleCount) + ' redirect or header rules are ignored');
  }
  if (m.background) ext.warnings.push('Its background script will not run, so some features may not work');
  if (!ext.scripts.length && !ext.index && !pagesOf(ext).popup && !pagesOf(ext).options) ext.warnings.push('It has no content scripts, blocking rules or pages, so it will do nothing here');
  registry.set(meta.id, ext);
}

const ready = (async () => {
  try {
    const metas = await idb('extensions', 'readonly', s => s.getAll());
    for (const meta of metas.sort((a, b) => a.installedAt - b.installedAt)) await load(meta).catch(e => console.warn('[seal-ext]', meta.id, e));
  } catch (e) { console.warn('[seal-ext] storage unavailable', e); }
  notify();
})();

function makeId(seed) {
  let a = 0x811c9dc5, id = '';
  for (let i = 0; i < 32; i++) {
    for (let j = 0; j < seed.length; j++) a = Math.imul(a ^ seed.charCodeAt(j), 0x01000193);
    a = Math.imul(a ^ i, 0x01000193);
    id += String.fromCharCode(97 + ((a >>> 8) & 15));
  }
  return id;
}
async function removeKeys(id) {
  for (const s of ['files', 'storage']) await idb(s, 'readwrite', o => o.delete(IDBKeyRange.bound(id + '/', id + '/\uffff')));
}

async function install(buffer, storeId) {
  await ready;
  let files = await unzip(buffer);
  // a zipped folder has the manifest one level down
  const manifestPath = [...files.keys()].filter(k => /(^|\/)manifest\.json$/.test(k)).sort((a, b) => a.length - b.length)[0];
  if (manifestPath == null) throw new Error('There is no manifest.json in this package');
  const root = manifestPath.slice(0, -'manifest.json'.length);
  if (root) files = new Map([...files].filter(([k]) => k.startsWith(root)).map(([k, v]) => [k.slice(root.length), v]));
  const manifest = json(files.get('manifest.json'), 'manifest.json');
  if (manifest.theme) throw new Error('Themes are not supported');
  if (!manifest.name) throw new Error('The manifest has no name');
  // same name (or store id) = an update: keeps its saved settings
  const id = storeId || makeId(manifest.name);
  await idb('files', 'readwrite', s => {
    s.delete(IDBKeyRange.bound(id + '/', id + '/\uffff'));
    for (const [path, bytes] of files) s.put(bytes, id + '/' + path);
  });
  const meta = { id, storeId: storeId || null, manifest, enabled: true, installedAt: Date.now() };
  await idb('extensions', 'readwrite', s => s.put(meta, id));
  await load(meta);
  notify();
  return registry.get(id);
}

const storeIdOf = s => (/(?:^|[/=%])([a-p]{32})(?![a-z])/.exec(String(s || '').trim()) || [])[1] || null;

/* transport: the Scramjet controller's (a plain page fetch would be refused by CORS) */
async function installFromStore(idOrUrl, transport) {
  const id = storeIdOf(idOrUrl);
  if (!id) throw new Error('Paste a Chrome Web Store link or a 32-letter extension ID');
  let url = new URL('https://clients2.google.com/service/update2/crx?response=redirect&acceptformat=crx2,crx3&prodversion=9999.0.0.0&x=id%3D' + id + '%26installsource%3Dondemand%26uc');
  // the transport sets itself up on first use (Scramjet does this before loading a page); nothing may have used it yet
  if (!transport.ready) await transport.init();
  for (let hop = 0; hop < 5; hop++) {
    const r = await transport.request(url, 'GET', null, [], undefined);
    const location = [...r.headers].find(([k]) => k.toLowerCase() === 'location');
    if (r.status >= 300 && r.status < 400 && location) { url = new URL(location[1], url); continue; }
    if (r.status !== 200) throw new Error('The store answered ' + r.status + '. Try installing from a file instead.');
    const buf = await new Response(r.body).arrayBuffer();
    if (!buf.byteLength) throw new Error('The store sent an empty file. Try installing from a file instead.');
    return install(buf, id);
  }
  throw new Error('Too many redirects from the store');
}

/* ── popup and settings pages ──
   Rendered from the package into one HTML string, shown in a sandboxed iframe (opaque origin, so extension
   code can't reach this page or its storage). chrome.* in there talks to us with postMessage. */
function pagesOf(ext) {
  const m = ext.manifest, has = p => p && ext.files.has(norm(p)) ? norm(p) : '';
  const action = m.action || m.browser_action || m.page_action || {};
  return { popup: has(action.default_popup), options: has((m.options_ui || {}).page || m.options_page) };
}
const resolvePath = (base, ref) => {
  if (/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref)) return null;
  try { return decodeURIComponent(new URL(ref, 'http://x/' + base).pathname.slice(1)); } catch (e) { return null; }
};
const asset = (ext, base, ref) => { const p = resolvePath(base, ref); return p && ext.files.has(p) ? dataUrl(p, ext.files.get(p)) : null; };
function inlineCss(ext, path, css, seen = new Set([path])) {
  css = css.replace(/@import\s+(?:url\()?\s*['"]?([^'")\s;]+)['"]?\s*\)?([^;]*);/g, (all, ref, media) => {
    const p = resolvePath(path, ref);
    if (!p || !ext.files.has(p)) return all;
    if (seen.has(p)) return '';
    seen.add(p);
    const inner = inlineCss(ext, p, text(ext.files.get(p)), seen);
    return media.trim() ? '@media ' + media.trim() + '{' + inner + '}' : inner;
  });
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (all, q, ref) => { const d = asset(ext, path, ref); return d ? 'url("' + d + '")' : all; });
}

/* runs inside the sandbox; it is sent as source, so it must not use anything from this file */
function pageClient(d, i18n) {
  const send = m => parent.postMessage({ sealExt: 1, ...m }, '*');
  const waiting = new Map(); let seq = 0;
  const call = (op, args, cb) => {
    const p = new Promise((res, rej) => { waiting.set(++seq, [res, rej]); send({ op, args, seq }); });
    if (typeof cb === 'function') { p.then(cb, e => console.error(e)); return; }
    return p;
  };
  const event = set => ({ addListener: f => set.add(f), removeListener: f => set.delete(f), hasListener: f => set.has(f) });
  const changed = new Set(), areaChanged = {};
  addEventListener('message', e => {
    const m = e.data;
    if (e.source !== parent || !m) return;
    if (m.changed) { changed.forEach(f => f(m.changed, m.area)); (areaChanged[m.area] || []).forEach(f => f(m.changed)); return; }
    const w = waiting.get(m.seq); if (!w) return;
    waiting.delete(m.seq);
    m.error ? w[1](new Error(m.error)) : w[0](m.value);
  });
  const area = name => {
    const own = areaChanged[name] = new Set();
    return {
      get: (keys, cb) => typeof keys === 'function' ? call('get', [name, null], keys) : call('get', [name, keys === undefined ? null : keys], cb),
      set: (items, cb) => call('set', [name, items], cb),
      remove: (keys, cb) => call('remove', [name, keys], cb),
      clear: cb => call('clear', [name], cb),
      onChanged: event(own)
    };
  };
  const url = p => { const k = String(p).replace(/^(\.\/|\/)+/, ''); return d.assets[k] || 'chrome-extension://' + d.id + '/' + k; };
  const last = a => typeof a[a.length - 1] === 'function' ? a.pop() : undefined;
  const chrome = window.chrome = window.browser = {
    runtime: {
      id: d.id, lastError: undefined, getURL: url, getManifest: () => d.manifest,
      sendMessage: (...a) => { const cb = last(a); if (cb) setTimeout(cb, 0); else return Promise.resolve(); },   // no background page to answer
      openOptionsPage: cb => call('options', [], cb),
      onMessage: event(new Set())
    },
    storage: { local: area('local'), sync: area('sync'), session: area('session'), onChanged: event(changed) },
    i18n: { getMessage: (n, s) => i18n(d.messages, d.id, n, s), getUILanguage: () => navigator.language },
    tabs: {
      query: (q, cb) => call('query', [], cb),
      sendMessage: (tabId, message, ...a) => call('send', [message], last(a)),
      create: (o, cb) => call('create', [o && o.url], cb),
      update: (...a) => { const cb = last(a); return call('update', [(a[a.length - 1] || {}).url], cb); },
      reload: (...a) => call('reload', [], last(a))
    }
  };
  // the sandbox has no localStorage, and many popups expect it
  const mem = new Map(Object.entries(d.local));
  const keep = () => send({ op: 'keep', args: [Object.fromEntries(mem)] });
  Object.defineProperty(window, 'localStorage', { value: {
    getItem: k => mem.has(String(k)) ? mem.get(String(k)) : null,
    setItem: (k, v) => { mem.set(String(k), String(v)); keep(); },
    removeItem: k => { mem.delete(String(k)); keep(); },
    clear: () => { mem.clear(); keep(); },
    key: i => [...mem.keys()][i] ?? null,
    get length() { return mem.size; }
  } });
  window.close = () => send({ op: 'close', args: [] });
  addEventListener('keydown', e => { if (e.key === 'Escape') window.close(); });
  addEventListener('click', e => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || e.defaultPrevented) return;
    const href = a.getAttribute('href');
    if (href.startsWith('#') || href.startsWith('javascript:')) return;
    e.preventDefault();
    send({ op: 'link', args: [href] });
  });
  // images that the page's own script adds with a package path
  const fix = () => document.querySelectorAll('img[src]').forEach(i => {
    const k = i.getAttribute('src').replace(/^(\.\/|\/)+/, '');
    if (d.assets[k]) i.src = d.assets[k]; else if (d.assets[d.dir + k]) i.src = d.assets[d.dir + k];
  });
  addEventListener('DOMContentLoaded', () => {
    fix();
    new MutationObserver(fix).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });
    const size = () => send({ op: 'size', args: [Math.ceil(document.documentElement.getBoundingClientRect().width), Math.ceil(document.documentElement.getBoundingClientRect().height)] });
    new ResizeObserver(size).observe(document.documentElement);
    size();
  });
}

function buildPage(ext, path, fit, local) {
  const doc = new DOMParser().parseFromString(text(ext.files.get(path)), 'text/html');
  const later = [];
  doc.querySelectorAll('meta[http-equiv], base').forEach(n => n.remove());
  doc.querySelectorAll('link[rel~="stylesheet"][href]').forEach(l => {
    const p = resolvePath(path, l.getAttribute('href'));
    if (!p || !ext.files.has(p)) return;
    const st = doc.createElement('style');
    if (l.media) st.media = l.media;
    st.textContent = inlineCss(ext, p, text(ext.files.get(p)));
    l.replaceWith(st);
  });
  doc.querySelectorAll('style').forEach(st => { st.textContent = inlineCss(ext, path, st.textContent); });
  doc.querySelectorAll('[style]').forEach(n => n.setAttribute('style', inlineCss(ext, path, n.getAttribute('style'))));
  doc.querySelectorAll('img[src], input[type="image"][src], source[src], audio[src], video[src]').forEach(n => {
    const d = asset(ext, path, n.getAttribute('src')); if (d) n.setAttribute('src', d);
  });
  doc.querySelectorAll('script[src]').forEach(sc => {
    const p = resolvePath(path, sc.getAttribute('src'));
    if (!p || !ext.files.has(p)) return;
    const delayed = sc.defer || sc.type === 'module';
    sc.removeAttribute('src'); sc.removeAttribute('defer'); sc.removeAttribute('async');
    sc.textContent = text(ext.files.get(p)).replace(/<\/script/gi, '<\\/script');
    if (delayed) later.push(sc);
  });
  later.forEach(sc => doc.body.appendChild(sc));       // keeps "after the document" timing

  const assets = {};
  for (const [p, bytes] of ext.files) if (/\.(png|jpe?g|gif|svg|webp|ico|json|woff2?|ttf)$/i.test(p) && bytes.length < 1e6) assets[p] = dataUrl(p, bytes);
  const messages = {};
  for (const [k, v] of Object.entries(ext.messages)) messages[k] = v;
  const data = { id: ext.id, manifest: { ...ext.manifest, name: ext.name, description: ext.description }, messages, assets, local, dir: path.slice(0, path.lastIndexOf('/') + 1) };

  const boot = doc.createElement('script');
  boot.textContent = '(' + pageClient + ')(' + JSON.stringify(data).replace(/</g, '\\u003c') + ',' + i18n + ')';
  const base = doc.createElement('style');
  // Chrome sizes a popup to its content and gives it a white background
  base.textContent = ':root{color-scheme:light}html{background:#fff}body{font:13px system-ui,sans-serif}' + (fit ? 'html{width:fit-content;min-width:25px}' : '');
  doc.head.prepend(boot, base);
  return '<!DOCTYPE html>' + doc.documentElement.outerHTML;
}

/* host: { post(msg), tab(), openTab(url), navigate(url), reload(), openPage(path), close(), size(w, h) } */
async function openPage(id, path, fit, host) {
  await ready;
  const ext = registry.get(id); if (!ext || !ext.files.has(path)) throw new Error('That page is not in the extension');
  const localKey = id + '/pageLocalStorage';
  const local = await idb('storage', 'readonly', s => s.get(localKey)) || {};
  const session = { win: null, extId: id, changed: new Set([(diff, area) => host.post({ changed: diff, area })]), onMessage: new Set() };
  frames.add(session);
  const web = u => /^https?:\/\//i.test(u || '') ? u : null;
  const inTab = (win, top) => { try { for (let w = win; w; w = w.parent) { if (w === top) return true; if (w.parent === w) break; } } catch (e) {} return false; };
  const sendToTab = message => new Promise(resolve => {
    const top = host.tab().win; let pending = false;
    for (const f of frames) {
      if (f.extId !== id || !f.win || !inTab(f.win, top)) continue;
      for (const fn of f.onMessage) {
        try {
          const copy = v => v === undefined ? undefined : f.win.JSON.parse(JSON.stringify(v));
          const r = fn(copy(message), copy({ id }), v => resolve(v));
          if (r && typeof r.then === 'function') { pending = true; r.then(resolve, () => resolve()); }
          else if (r === true) pending = true;
        } catch (e) { console.error('[seal-ext]', e); }
      }
    }
    if (!pending) resolve(undefined); else setTimeout(resolve, 5000);
  });
  const ops = {
    get: (a, keys) => storageArea(ext, a).get(keys),
    set: (a, items) => storageArea(ext, a).set(items),
    remove: (a, keys) => storageArea(ext, a).remove(keys),
    clear: a => storageArea(ext, a).clear(),
    keep: data => idb('storage', 'readwrite', s => s.put(data, localKey)),
    query: () => { const t = host.tab(); return [{ id: 1, index: 0, windowId: 1, active: true, url: t.url, title: t.title }]; },
    send: sendToTab,
    create: u => { if (web(u)) host.openTab(u); },
    update: u => { if (web(u)) host.navigate(u); },
    reload: () => host.reload(),
    options: () => { const p = pagesOf(ext).options; if (p) host.openPage(p); },
    link: href => { if (web(href)) return host.openTab(href); const p = resolvePath(path, href); if (p && ext.files.has(p)) host.openPage(p); },
    close: () => host.close(),
    size: (w, h) => host.size(w, h)
  };
  return {
    html: buildPage(ext, path, fit, local),
    async handle(m) {
      if (!m || m.sealExt !== 1 || !Object.hasOwn(ops, m.op)) return;
      try { const value = await ops[m.op](...(m.args || [])); if (m.seq) host.post({ seq: m.seq, value }); }
      catch (e) { if (m.seq) host.post({ seq: m.seq, error: String(e.message || e) }); }
    },
    dispose: () => frames.delete(session)
  };
}

/* ── chrome.* for content scripts ── */
const frames = new Set();   // every live injected frame: { win, extId, changed: Set, onMessage: Set }

let writeQueue = Promise.resolve();
function storageArea(ext, area) {
  const key = ext.id + '/' + area;
  const readAll = () => idb('storage', 'readonly', s => s.get(key)).then(v => v || {});
  const write = change => (writeQueue = writeQueue.catch(() => {}).then(async () => {
    const before = await readAll(), after = change({ ...before }), diff = {};
    await idb('storage', 'readwrite', s => s.put(after, key));
    for (const k of new Set([...Object.keys(before), ...Object.keys(after)]))
      if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) diff[k] = { oldValue: before[k], newValue: after[k] };
    if (Object.keys(diff).length) for (const f of frames) if (f.extId === ext.id) f.changed.forEach(fn => fn(diff, area));
  }));
  return {
    get: async keys => {
      await writeQueue.catch(() => {});
      const all = await readAll();
      if (keys == null) return all;
      const out = {};
      if (typeof keys === 'string') keys = [keys];
      if (Array.isArray(keys)) { for (const k of keys) if (k in all) out[k] = all[k]; }
      else for (const k of Object.keys(keys)) out[k] = k in all ? all[k] : keys[k];
      return out;
    },
    set: items => { const copy = JSON.parse(JSON.stringify(items || {})); return write(data => Object.assign(data, copy)); },
    remove: keys => write(data => { for (const k of [].concat(keys)) delete data[k]; return data; }),
    clear: () => write(() => ({}))
  };
}

function i18n(messages, id, name, subs) {
  if (name === '@@extension_id') return id;
  if (name === '@@ui_locale') return String(navigator.language).replace('-', '_');
  const e = messages[String(name).toLowerCase()];
  if (!e) return '';
  const list = [].concat(subs == null ? [] : subs);
  const arg = s => s.replace(/\$(\d)/g, (_, n) => list[n - 1] ?? '');
  const places = {};
  for (const [k, v] of Object.entries(e.placeholders || {})) places[k.toLowerCase()] = v.content || '';
  return arg(e.message.replace(/\$(\w+)\$/g, (all, k) => places[k.toLowerCase()] ?? all)).replace(/\$\$/g, '$');
}

function makeChrome(ext, win) {
  const frame = { win, extId: ext.id, changed: new Set(), onMessage: new Set() };
  frames.add(frame);
  win.addEventListener('pagehide', () => frames.delete(frame));
  // values handed to the page must belong to its realm
  const give = v => v === undefined ? undefined : win.JSON.parse(JSON.stringify(v));
  const safe = (fn, ...a) => { try { fn(...a); } catch (e) { console.error('[seal-ext ' + ext.name + ']', e); } };
  // callback or promise, like chrome.*
  const reply = (promise, cb) => {
    if (typeof cb === 'function') { promise.then(v => safe(cb, give(v)), e => console.error('[seal-ext]', e)); return undefined; }
    return new win.Promise((res, rej) => promise.then(v => res(give(v)), rej));
  };
  const event = set => ({ addListener: f => { set.add(f); }, removeListener: f => { set.delete(f); }, hasListener: f => set.has(f) });
  const changedAll = new Set();
  frame.changed.add((diff, area) => changedAll.forEach(f => safe(f, give(diff), area)));
  const area = name => {
    const a = storageArea(ext, name), own = new Set();
    frame.changed.add((diff, from) => { if (from === name) own.forEach(f => safe(f, give(diff))); });
    return {
      get: (keys, cb) => typeof keys === 'function' ? reply(a.get(null), keys) : reply(a.get(keys), cb),
      set: (items, cb) => reply(a.set(items), cb),
      remove: (keys, cb) => reply(a.remove(keys), cb),
      clear: cb => reply(a.clear(), cb),
      onChanged: event(own)
    };
  };
  const getMessage = (name, subs) => i18n(ext.messages, ext.id, name, subs);

  // there is no background page, so a message only reaches this extension's own listeners in this frame
  function sendMessage(...args) {
    const cb = typeof args[args.length - 1] === 'function' ? args.pop() : null;
    if (args.length > 1 && (args[0] === ext.id || args[0] == null)) args.shift();
    const message = args[0];
    return reply(new Promise(resolve => {
      let waiting = false;
      for (const fn of frame.onMessage) {
        try {
          const r = fn(give(message), give({ id: ext.id }), v => resolve(v));
          if (r === true || (r && typeof r.then === 'function')) { waiting = true; if (r !== true) r.then(resolve, () => resolve()); }
        } catch (e) { console.error('[seal-ext]', e); }
      }
      if (!waiting) resolve(undefined);
    }), cb);
  }

  return {
    runtime: {
      id: ext.id,
      getManifest: () => give({ ...ext.manifest, name: ext.name, description: ext.description }),
      getURL: p => { const path = norm(p); if (ext.resources[path]) return ext.resources[path]; const b = ext.files.get(path); return b ? dataUrl(path, b) : 'chrome-extension://' + ext.id + '/' + path; },
      sendMessage,
      onMessage: event(frame.onMessage),
      lastError: undefined
    },
    storage: { local: area('local'), sync: area('sync'), session: area('session'), onChanged: event(changedAll) },
    i18n: { getMessage, getUILanguage: () => navigator.language }
  };
}

function inject(win, ext, cs) {
  const doc = win.document;
  if (cs.cssText) {
    const style = doc.createElement('style');
    style.textContent = cs.cssText;
    (doc.head || doc.documentElement).appendChild(style);
  }
  if (!cs.code) return;
  // one chrome object per extension per frame, shared by its script entries
  const key = '__seal_' + Math.random().toString(36).slice(2);
  let byExt = win.__sealChrome;
  if (!byExt) Object.defineProperty(win, '__sealChrome', { value: byExt = new Map(), configurable: false, enumerable: false });
  if (!byExt.has(ext.id)) byExt.set(ext.id, makeChrome(ext, win));
  win[key] = byExt.get(ext.id);
  const script = doc.createElement('script');
  script.textContent = '(function(){var chrome=window.' + key + ';delete window.' + key + ';var browser=chrome;try{\n' + cs.code +
    '\n}catch(e){console.error("[seal-ext]",e)}})();';
  doc.documentElement.appendChild(script);       // Scramjet rewrites it like a page script, then it runs at once
  script.remove();
  delete win[key];
}

function runContentScripts(win, url, isTop) {
  const doc = win.document;
  for (const ext of registry.values()) {
    if (!ext.enabled) continue;
    for (const cs of ext.scripts) {
      if ((!isTop && !cs.all_frames) || !scriptApplies(cs, url)) continue;
      const go = () => { try { inject(win, ext, cs); } catch (e) { console.warn('[seal-ext]', ext.name, e); } };
      const at = cs.run_at || 'document_idle';
      if (at === 'document_start') go();
      else {
        const later = at === 'document_end' ? go : () => win.setTimeout(go, 0);
        if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', later, { once: true }); else later();
      }
    }
  }
}

/* ── controller plugin, one per proxy frame (list it after the ad blocker's) ── */
const pages = new WeakMap();   // tab -> { url, allowAll }
function plugin(tab) {
  const p = new $scramjetController.ManagedPlugin('seal-ext', []);
  const install_ = p.install.bind(p);
  p.install = frame => {
    install_(frame);
    p.tap(frame.hooks.fetch.request, (ctx, out) => {
      const url = String(out.url), req = ctx.request, dest = req.rawDestination || '';
      let top = dest === 'document';
      if (dest === 'iframe') try { top = !new URL(req.rawUrl).searchParams.has('$iframe'); } catch (e) {}
      if (top) { pages.set(tab, { url, allowAll: decide(url, url, 'main_frame', req.method) === 'allowAllRequests' }); return; }
      const page = pages.get(tab) || { url: '' };
      if (out.earlyResponse || page.allowAll) return;
      if (decide(url, page.url, TYPES[dest] || 'other', req.method) === 'block') out.earlyResponse = SealAdblock.emptyResponse(dest);
    });
    p.tap(frame.hooks.init.post, ctx => {
      try {
        const url = ctx.client.url.href;
        if (/^https?:/i.test(url)) runContentScripts(ctx.window, url, ctx.isTopLevel);
      } catch (e) { console.warn('[seal-ext] page setup failed', e); }
    });
  };
  return p;
}

window.SealExt = {
  ready, plugin, install, installFromStore, openPage,
  onChange: f => listeners.add(f),
  list: () => [...registry.values()].map(e => ({ id: e.id, icon: e.icon || '', title: e.title, name: e.name, version: e.version, description: e.description, enabled: e.enabled, warnings: e.warnings, ...pagesOf(e), scripts: e.scripts.length, rules: e.ruleCount })),
  async setEnabled(id, on) {
    const ext = registry.get(id); if (!ext) return;
    ext.enabled = !!on;
    const meta = await idb('extensions', 'readonly', s => s.get(id));
    if (meta) { meta.enabled = ext.enabled; await idb('extensions', 'readwrite', s => s.put(meta, id)); }
    notify();
  },
  async uninstall(id) {
    registry.delete(id);
    await idb('extensions', 'readwrite', s => s.delete(id));
    await removeKeys(id);
    notify();
  }
};
})();

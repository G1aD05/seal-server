/* Severe command bar.
   Open it from any page with  /  or  Ctrl/⌘+K, or by swiping down (from the top of the page, on touch screens).
   Type to:  open a URL in the proxy  ·  ask the AI a question  ·  jump to a page on the site.
     ?question   forces "ask AI"      >name   forces "go to a page"      :name   forces "actions"      Tab   cycles the mode
     Enter runs the highlighted row;  Shift/Ctrl/⌘+Enter opens a URL in a new proxy tab.
     Also: recent searches/questions (Shift+Delete forgets the highlighted one), a calculator (type 2*(3+4)),
     search shortcuts (yt cats · w rust · gh luau · so · mdn · npm · r · ddg), switching between open proxy tabs,
     and actions (theme, copy address, new/close/reload tab, switch proxy engine).
   Self-contained: injects its own markup (in a shadow root, so page CSS can't touch it) and styles.
   Skip a page with <html data-no-cmdbar>.  API: SealCmdBar.open() / .close() / .toggle() */
(function () {
  'use strict';
  if (window.SealCmdBar) return;
  /* ───────────── panic key: leave the site at once (set up on panic.html) ─────────────
     Runs before the "not inside frames" check, so it also works in the cloak tab, and it
     listens in every same-origin frame (games, proxied pages). Saved as seal_* so it stays
     on this device. */
  (function () {
    var add = EventTarget.prototype.addEventListener;
    function onPanic(e) {
      var cfg = { key: '`', url: 'https://www.google.com/' };
      try { var s = JSON.parse(localStorage.getItem('seal_panic')); if (s) cfg = s; } catch (err) { /* defaults */ }
      if (!cfg.key || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || String(e.key).toLowerCase() !== cfg.key.toLowerCase()) return;
      var t = (e.composedPath && e.composedPath()[0]) || e.target;   // don't fire while someone is typing that character
      if (cfg.key.length === 1 && t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (!/^https?:\/\//i.test(cfg.url)) return;
      e.preventDefault(); e.stopImmediatePropagation();
      var w = window;
      try { if (window.top.location.href) w = window.top; } catch (err) { /* embedded by another site */ }
      w.location.replace(cfg.url);
    }
    function listen(w) {
      try {
        add.call(w, 'keydown', onPanic, true);   // adding the same function twice does nothing
        var frames = w.document.querySelectorAll('iframe');
        for (var i = 0; i < frames.length; i++) listen(frames[i].contentWindow);
      } catch (err) { /* another website's frame: its keys can't be seen */ }
    }
    function scan() {
      var root = window;
      try { if (window.top.document) root = window.top; } catch (err) { /* keep this window */ }
      listen(root);
      if (root !== window) listen(window);
    }
    add.call(window, 'keydown', onPanic, true);
    setInterval(scan, 700);
  })();

  var de = document.documentElement;
  if (de.hasAttribute('data-no-cmdbar')) return;

  var IN_CHROME = false;           // proxy.html's toolbar strip inside gust.html: forwards keys to the page above it
  try { IN_CHROME = !!window.__SEAL_CHROME || new URLSearchParams(location.search).get('chrome') === '1'; } catch (e) { /* ignore */ }
  var framed = false;
  try { framed = window.top !== window; } catch (e) { framed = true; }
  if (framed && !IN_CHROME) return; // never run inside embedded frames (games, previews, ...)

  var ADD = EventTarget.prototype.addEventListener;
  // Uses the top page's own addEventListener so it also works on a proxied page whose window methods are rewritten.
  function on(target, type, fn, opts) { try { ADD.call(target, type, fn, opts); } catch (e) { /* ignore */ } }

  function isTyping(e) {
    var t = (e.composedPath && e.composedPath()[0]) || e.target;
    if (!t || t.nodeType !== 1) return false;
    var tag = t.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable) return true;
    var role = t.getAttribute && t.getAttribute('role');
    return role === 'textbox' || role === 'combobox' || role === 'searchbox';
  }

  /* ───────────── input: keyboard + swipe, attached to the page and to proxied pages ───────────── */
  function hotkeys(allowSlash, api) {
    return function (e) {
      var k = e.key;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (k === 'k' || k === 'K')) {
        e.preventDefault(); e.stopPropagation(); api.toggle(); return;
      }
      if (allowSlash && k === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing && !isTyping(e) && !api.isOpen()) {
        e.preventDefault(); api.open();
      }
    };
  }

  if (IN_CHROME) {
    var up = function () { try { return window.parent.SealCmdBar; } catch (e) { return null; } };
    on(window, 'keydown', hotkeys(true, {
      toggle: function () { var p = up(); if (p) p.toggle(); },
      open: function () { var p = up(); if (p) p.open(); },
      isOpen: function () { var p = up(); return !!(p && p.isOpen()); }
    }), true);
    return;
  }

  function blockedSwipeTarget(t) {
    return !!(t && t.closest && t.closest('input,textarea,select,canvas,video,iframe,[contenteditable="true"],[data-no-swipe]'));
  }
  function atTop(t, doc) {
    var se = doc.scrollingElement || doc.documentElement;
    if ((se && se.scrollTop > 0) || (doc.body && doc.body.scrollTop > 0)) return false;
    var view = doc.defaultView;
    for (var el = t; el && el.nodeType === 1 && el !== doc.body && el !== doc.documentElement; el = el.parentElement) {
      var oy; try { oy = view.getComputedStyle(el).overflowY; } catch (e) { break; }
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1 && el.scrollTop > 0) return false;
    }
    return true;
  }
  function swipe(win, doc, api) {
    var sx = 0, sy = 0, tracking = false, fired = false;
    function stop() { tracking = false; }
    on(win, 'touchstart', function (e) {
      tracking = false; fired = false;
      if (e.touches.length !== 1 || api.isOpen()) return;
      var t = e.target;
      if (blockedSwipeTarget(t) || !atTop(t, doc)) return;
      sx = e.touches[0].clientX; sy = e.touches[0].clientY; tracking = true;
    }, { passive: true, capture: true });
    on(win, 'touchmove', function (e) {
      if (!tracking || fired) return;
      var t = e.touches[0], dy = t.clientY - sy, dx = t.clientX - sx;
      if (dy < -12 || (Math.abs(dx) > 24 && Math.abs(dx) > dy * 0.8)) { tracking = false; return; }   // scrolling up / sideways
      if (dy >= 90 && Math.abs(dx) < dy * 0.6) { fired = true; tracking = false; api.open(); }
    }, { passive: true, capture: true });
    on(win, 'touchend', stop, { passive: true, capture: true });
    on(win, 'touchcancel', stop, { passive: true, capture: true });
  }
  /* On touch screens a pull-down at the top of a page would otherwise reload it. */
  function noPullToRefresh(doc) {
    try {
      if (!window.matchMedia || !window.matchMedia('(pointer: coarse)').matches) return;
      var s = doc.createElement('style');
      s.textContent = 'html{overscroll-behavior-y:contain}';
      (doc.head || doc.documentElement).appendChild(s);
    } catch (e) { /* ignore */ }
  }

  /* ───────────── what the bar can do ───────────── */
  var PAGES = [
    { id: 'home',     label: 'Home',          href: '/',                 file: 'index.html',       kw: 'start main landing' },
    { id: 'backup',   label: 'Backup',        href: '/backup.html',      file: 'backup.html',      kw: 'export import restore saves download data' },
    { id: 'panic',    label: 'Panic key',     href: '/panic.html',       file: 'panic.html',       kw: 'boss hide escape quick exit' },
    { id: 'games',    label: 'Games',         href: '/1.html',           file: '1.html',           kw: 'play arcade' },
    { id: 'tools',    label: 'Tools',         href: '/tools.html',       file: 'tools.html',       kw: 'utilities' },
    { id: 'browser',  label: 'Browser',       href: '/proxy.html',       file: 'proxy.html',       kw: 'proxy web browse tabs' },
    { id: 'ai',       label: 'AI',            href: '/ai.html',          file: 'ai.html',          kw: 'assistant ask chatbot' },
    { id: 'chat',     label: 'Chat',          href: '/chat.html',        file: 'chat.html',        kw: 'messages talk rooms' },
    { id: 'shop',     label: 'Shop',          href: '/shop.html',        file: 'shop.html',        kw: 'store rings coins buy' },
    { id: 'market',   label: 'Market',        href: '/market.html',      file: 'market.html',      kw: 'trade marketplace' },
    { id: 'ideas',    label: 'Ideas',         href: '/suggestions.html', file: 'suggestions.html', kw: 'suggestions feedback requests' },
    { id: 'profile',  label: 'Profile',       href: '/profile.html',     file: 'profile.html',     kw: 'account me avatar settings' },
    { id: 'screenlink', label: 'ScreenLink',  href: '/screenlink.html',  file: 'screenlink.html',  kw: 'screen share remote', tier6: true },
    { id: 'proxies',  label: 'Proxies',       href: '/dispenser.html',   file: 'dispenser.html',   kw: 'proxy links dispenser unblock', signedIn: true },
    { id: 'analytics', label: 'Analytics',    href: '/analytics.html',   file: 'analytics.html',   kw: 'stats traffic visitors admin', tier3: true }
  ];
  var curFile = (location.pathname.split('/').pop() || 'index.html').toLowerCase();

  // Some pages don't load main.js, so ask the server who is signed in as well.
  var session = null;
  fetch('/api/session').then(function (r) { return r.ok ? r.json() : null; }).then(function (u) { session = u; }).catch(function () { /* signed out */ });
  function pageList() {
    var me = null;
    try { me = typeof CURRENT_USER !== 'undefined' ? CURRENT_USER : null; } catch (e) { /* ignore */ }
    me = me || session || {};
    return PAGES.filter(function (p) {
      return (!p.tier6 || me.isTier6) && (!p.tier3 || me.isTier3) && (!p.signedIn || me.username);
    });
  }
  function subseq(q, t) { var i = 0; for (var k = 0; k < t.length && i < q.length; k++) if (t.charAt(k) === q.charAt(i)) i++; return i === q.length; }
  function matchPages(q) {
    q = q.toLowerCase().trim();
    var list = pageList();
    if (!q) return list;
    var scored = [];
    list.forEach(function (p) {
      var label = p.label.toLowerCase(), words = (label + ' ' + p.kw).split(/\s+/), s = 0;
      if (label === q) s = 100;
      else if (label.indexOf(q) === 0) s = 80;
      else if (words.some(function (w) { return w.indexOf(q) === 0; })) s = 50;
      else if (q.length > 1 && (label + ' ' + p.kw).indexOf(q) >= 0) s = 20;
      else if (q.length > 2 && subseq(q, label)) s = 8;          // "mrk" -> Market
      if (s) scored.push({ p: p, s: s });
    });
    scored.sort(function (a, b) { return b.s - a.s; });
    return scored.map(function (x) { return x.p; });
  }

  /* ───────────── games ───────────── */
  var games = null, gamesLoading = false;
  function loadGames() {            // fetched the first time someone types, then kept for this page
    if (games || gamesLoading) return;
    gamesLoading = true;
    fetch('/api/games', { credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (list) { games = Array.isArray(list) ? list : []; gamesLoading = false; if (api.isOpen()) refresh(); })
      .catch(function () { setTimeout(function () { gamesLoading = false; }, 5000); });   // try again on a later keystroke
  }
  function plain(s) { return String(s || '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }
  /* ── typo tolerance, saved pages, recently played, ranking, notices ── */
  function edits(a, b) {                       // edit distance, a swapped pair counts as one
    var d = [], i, j;
    for (i = 0; i <= a.length; i++) { d[i] = [i]; for (j = 1; j <= b.length; j++) {
      if (!i) { d[0][j] = j; continue; }
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    } }
    return d[a.length][b.length];
  }
  function typo(q, name) {
    if (q.length < 4) return false;
    var max = q.length >= 7 ? 2 : 1;
    return name.split(' ').concat(name.replace(/ /g, '')).some(function (w) {
      return edits(q, w) <= max || (w.length > q.length && edits(q, w.slice(0, q.length)) <= max);
    });
  }
  function stored(key) { try { var a = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function store(key, a) { try { localStorage.setItem(key, JSON.stringify(a)); } catch (e) { /* ignore */ } }
  var PKEY = 'seal.cmdbar.games';
  function played(id) { id = String(id); store(PKEY, [id].concat(stored(PKEY).filter(function (x) { return x !== id; })).slice(0, 5)); }
  if (/\/play(\.html)?$/.test(location.pathname)) {   // games opened from anywhere count, not only from here
    var at = new URLSearchParams(location.search);
    if (at.get('c') === 'games' && at.get('g')) played(at.get('g'));
  }
  function score(q, title) {
    var n = plain(title), p = plain(q);
    return n === p ? 100 : n.indexOf(p) === 0 ? 80 : (' ' + n).indexOf(' ' + p) >= 0 ? 60 : 30;
  }
  function notice(text) {
    var n = document.createElement('div'); n.textContent = text; n.setAttribute('role', 'status');
    n.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;background:#222;color:#fff;padding:8px 16px;border-radius:8px;font:14px sans-serif';
    document.documentElement.appendChild(n); setTimeout(function () { n.remove(); }, 1600);
  }
  function toggleBookmark() {
    var url = currentAddress(); if (!url) return notice('No page to bookmark');
    var a = stored('seal.bookmarks'), rest = a.filter(function (b) { return b.url !== url; });
    var tab = tabList().filter(function (t) { return t.active; })[0];
    if (rest.length === a.length) rest.unshift({ url: url, title: (tab && tab.title) || url, at: Date.now() });
    store('seal.bookmarks', rest); notice(rest.length > a.length ? 'Bookmarked' : 'Bookmark removed');
  }

  function matchGames(query) {
    var q = plain(query), tight = q.replace(/ /g, '');
    if (!tight) return [];
    loadGames();
    return (games || []).map(function (g) {
      var n = plain(g.name), t = n.replace(/ /g, ''), s = 0;
      if (t === tight) s = 100;
      else if (n.indexOf(q) === 0 || t.indexOf(tight) === 0) s = 80;
      else if ((' ' + n).indexOf(' ' + q) >= 0) s = 60;
      else if (tight.length > 2 && t.indexOf(tight) >= 0) s = 20;
      else if (tight.length > 2 && subseq(tight, t)) s = 8;
      else if (typo(tight, n)) s = 30;
      return { g: g, s: s };
    }).filter(function (x) { return x.s; }).sort(function (a, b) { return b.s - a.s; }).slice(0, 6);
  }
  function playGame(g, newTab) {
    api.close(true);
    var href = '/play.html?c=games&g=' + encodeURIComponent(g.id);
    played(g.id);
    if (newTab) window.open(href, '_blank'); else location.href = href;
  }

  function looksLikeUrl(s) {
    s = (s || '').trim();
    if (!s) return false;
    if (/^(about|data|blob|javascript|file|vbscript):/i.test(s)) return false;
    if (/^[a-z][a-z0-9+.-]*:\/\/\S+$/i.test(s)) return true;
    if (/\s/.test(s)) return false;
    if (/^\d+\.\d+$/.test(s)) return false;   // 10.5 is a number, not an address
    return /^localhost(:\d+)?([\/?#].*)?$/i.test(s) ||
      /^[\w-]+(\.[\w-]+)+(:\d+)?([\/?#].*)?$/.test(s) ||
      /^\d{1,3}(\.\d{1,3}){3}(:\d+)?([\/?#].*)?$/.test(s);
  }
  function canNewProxyTab() { return !!(window.__sealGust || window.__sealProxy); }

  /* Open an address (or search terms) in the proxy: this page's own tab when it is the browser, else the browser page. */
  function openInProxy(raw, newTab) {
    raw = (raw || '').trim();
    if (!raw) return;
    api.close(true);
    var g = window.__sealGust;
    if (g) {                                   // GUST engine
      if (newTab) { g.newTab(); setTimeout(function () { g.go(raw); }, 90); } else g.go(raw);
      return;
    }
    if (window.__sealProxy) { window.__sealProxy.go(raw, !!newTab); return; }   // Scramjet engine (proxy.html)
    var to = '/proxy.html?url=' + encodeURIComponent(raw);
    if (newTab) window.open(to, '_blank'); else location.href = to;
  }
  function gotoPage(p, newTab) {
    api.close(true);
    if (newTab) { window.open(p.href, '_blank'); return; }
    if (p.file === curFile) return;
    location.href = p.href;
  }

  /* ───────────── recents (searches, addresses and AI questions, kept in this browser) ───────────── */
  var RKEY = 'seal.cmdbar.recent', RMAX = 30;
  function recents() { try { var a = JSON.parse(localStorage.getItem(RKEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function saveRecents(a) { try { localStorage.setItem(RKEY, JSON.stringify(a.slice(0, RMAX))); } catch (e) { /* ignore */ } }
  function remember(k, v) {
    v = (v || '').trim(); if (!v || v.length > 300) return;
    var a = recents().filter(function (r) { return !(r.k === k && r.v === v); });
    a.unshift({ k: k, v: v, t: Date.now() }); saveRecents(a);
  }
  function forget(k, v) { saveRecents(recents().filter(function (r) { return !(r.k === k && r.v === v); })); }

  /* ───────────── calculator (a tiny parser; nothing is ever eval'd) ───────────── */
  var FN = { sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, tan: Math.tan, log: Math.log10, ln: Math.log, abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil };
  function calc(src) {
    var s = String(src || '').replace(/×/g, '*').replace(/÷/g, '/').replace(/\s+/g, '').toLowerCase(), i = 0;
    if (!s || s.length > 120 || !/^[0-9a-z+\-*\/%^().]+$/.test(s)) return null;
    if (!/[\d.)][+\-*\/%^]|\*\*|sqrt|sin|cos|tan|log|ln|abs|round|floor|ceil/.test(s)) return null;
    function fail() { throw new Error('x'); }
    function expr() { var v = term(); while (s.charAt(i) === '+' || s.charAt(i) === '-') { var o = s.charAt(i++), r = term(); v = o === '+' ? v + r : v - r; } return v; }
    function term() {
      var v = pow();
      for (;;) {
        var c = s.charAt(i);
        if (c === '*' && s.charAt(i + 1) !== '*') { i++; v *= pow(); }
        else if (c === '/') { i++; v /= pow(); }
        else if (c === '%') { i++; v %= pow(); }
        else return v;
      }
    }
    function pow() { var b = unary(); if (s.charAt(i) === '^') { i++; return Math.pow(b, pow()); } if (s.substr(i, 2) === '**') { i += 2; return Math.pow(b, pow()); } return b; }
    function unary() { var c = s.charAt(i); if (c === '-') { i++; return -unary(); } if (c === '+') { i++; return unary(); } return atom(); }
    function atom() {
      var c = s.charAt(i), m;
      if (c === '(') { i++; var v = expr(); if (s.charAt(i++) !== ')') fail(); return v; }
      if ((m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/.exec(s.slice(i)))) { i += m[0].length; return parseFloat(m[0]); }
      if ((m = /^[a-z]+/.exec(s.slice(i)))) {
        var n = m[0]; i += n.length;
        if (n === 'pi') return Math.PI; if (n === 'e') return Math.E;
        if (FN[n] && s.charAt(i) === '(') { i++; var a = expr(); if (s.charAt(i++) !== ')') fail(); return FN[n](a); }
      }
      return fail();
    }
    try { var r = expr(); if (i !== s.length || typeof r !== 'number' || !isFinite(r)) return null; return String(parseFloat(r.toPrecision(12))); } catch (e) { return null; }
  }
  function copyText(t, done) {
    var fin = function () { if (done) done(); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(fin, function () { notice('Could not copy'); }); else notice('Could not copy');
  }

  /* ───────────── search shortcuts: "yt lofi" opens that site's own search in the proxy ───────────── */
  var BANGS = {
    yt: ['YouTube', 'https://www.youtube.com/results?search_query='], w: ['Wikipedia', 'https://en.wikipedia.org/w/index.php?search='],
    gh: ['GitHub', 'https://github.com/search?q='], so: ['Stack Overflow', 'https://stackoverflow.com/search?q='],
    mdn: ['MDN', 'https://developer.mozilla.org/en-US/search?q='], npm: ['npm', 'https://www.npmjs.com/search?q='],
    r: ['Reddit', 'https://www.reddit.com/search/?q='], ddg: ['DuckDuckGo', 'https://html.duckduckgo.com/html/?q='],
    g: ['Google', 'https://www.google.com/search?q='], br: ['Brave', 'https://search.brave.com/search?q=']
  };
  function bangMatch(q) {
    var m = /^(\S+)\s+(.+)$/.exec(q); if (!m) return null;
    var b = BANGS[m[1].toLowerCase()]; return b ? { name: b[0], url: b[1] + encodeURIComponent(m[2].trim()), term: m[2].trim() } : null;
  }

  /* ───────────── open proxy tabs and actions ───────────── */
  function tabList() {
    try {
      var g = window.__sealGust;
      if (g) { var st = g.state(); return st.tabs.map(function (t) { return { title: t.title, url: t.url, active: t.id === st.active, go: function () { g.switchTab(t.id); } }; }); }
      var p = window.__sealProxy;
      if (p && p.tabs) return p.tabs();
    } catch (e) { /* ignore */ }
    return [];
  }
  function currentAddress() {
    try {
      var g = window.__sealGust; if (g) return g.state().url || '';
      var p = window.__sealProxy; if (p && p.state) return p.state().url || '';
    } catch (e) { /* ignore */ }
    return location.href;
  }
  function engineNow() { try { return localStorage.getItem('seal.proxyEngine') || 'scramjet'; } catch (e) { return 'scramjet'; } }
  function switchEngine(name) {
    api.close(true);
    var btn = window.__sealProxy && document.querySelector('#eng button[data-eng="' + name + '"]');
    if (btn) { btn.click(); return; }
    var u = currentAddress();
    try { localStorage.setItem('seal.proxyEngine', name); } catch (e) { /* ignore */ }
    location.href = '/proxy.html?engine=' + name + (u && /^https?:/i.test(u) ? '&url=' + encodeURIComponent(u) : '');
  }
  function actionList() {
    var a = [], inProxy = !!(window.__sealGust || window.__sealProxy), eng = engineNow();
    a.push({ title: 'Toggle light / dark theme', kw: 'theme dark light mode appearance', run: function () {
      var cur = de.getAttribute('data-theme') || (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
      var nx = cur === 'light' ? 'dark' : 'light';
      de.setAttribute('data-theme', nx); try { localStorage.setItem('seal-theme', nx); } catch (e) { /* ignore */ }
      api.close(true); } });
    a.push({ title: inProxy ? 'Copy this page’s address' : 'Copy this address', kw: 'copy url link address', run: function () { var u = currentAddress(); api.close(true); if (u) copyText(u, function () { notice('Address copied'); }); } });
    if (window.__sealProxy) a.push({ title: 'Bookmark this page', kw: 'bookmark save star favourite remove', run: function () { api.close(true); toggleBookmark(); } });
    if (inProxy) {
      a.push({ title: 'New proxy tab', kw: 'tab new open', run: function () { api.close(true); var g = window.__sealGust, p = window.__sealProxy; if (g) g.newTab(); else if (p && p.newTab) p.newTab(); } });
      a.push({ title: 'Close this tab', kw: 'tab close', run: function () { api.close(true); var g = window.__sealGust, p = window.__sealProxy; if (g) { var st = g.state(); g.closeTab(st.active); } else if (p && p.closeTab) p.closeTab(); } });
      a.push({ title: 'Reload this tab', kw: 'tab reload refresh', run: function () { api.close(true); var g = window.__sealGust, p = window.__sealProxy; if (g) g.reload(); else if (p && p.reload) p.reload(); } });
    }
    [['scramjet', 'Scramjet'], ['ultraviolet', 'Ultraviolet'], ['gust', 'GUST']].forEach(function (e) {
      if (e[0] === eng && inProxy) return;
      a.push({ title: 'Switch proxy engine to ' + e[1], kw: 'engine proxy backend ' + e[0], run: function () { switchEngine(e[0]); } });
    });
    if (window.__sealProxy) a.push({ title: 'Proxy settings (server, search engine)', kw: 'settings wisp bare server search', run: function () { api.close(true); var b = document.getElementById('open-settings'); if (b) b.click(); } });
    if (window.__sealGust) a.push({ title: 'Browser settings (GUST)', kw: 'settings proxy gust preferences', run: function () { api.close(true); window.__sealGust.click('settingsBtn'); } });
    return a;
  }
  function matchActions(q) {
    q = q.toLowerCase().trim(); var list = actionList();
    if (!q) return list;
    return list.filter(function (x) { var t = (x.title + ' ' + x.kw).toLowerCase(); return q.split(/\s+/).every(function (w) { return t.indexOf(w) >= 0; }); });
  }

  /* ───────────── icons ───────────── */
  var IC = {
    globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    sparkles: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>',
    arrow: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    back: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
    calc: '<rect width="16" height="20" x="4" y="2" rx="2"/><path d="M8 6h8M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01"/>',
    tab: '<rect width="18" height="14" x="3" y="6" rx="2"/><path d="M3 10h18M8 6V4"/>',
    cmd: '<path d="M15 6v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3"/>'
  };
  function icon(name, size) {
    return '<svg width="' + (size || 18) + '" height="' + (size || 18) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + IC[name] + '</svg>';
  }

  /* ───────────── styles ───────────── */
  var CSS =
    ':host{all:initial;--cb-spring:cubic-bezier(.16,1,.3,1);--cb-bg:var(--bg-2,#1a1320);--cb-surface:var(--surface,#221829);--cb-hover:var(--bg-4,#2c2136);' +
      '--cb-border:var(--border-2,rgba(255,255,255,.16));--cb-text:var(--text,#f3ebf5);--cb-text2:var(--text-2,#cdbfd2);--cb-text3:var(--text-3,#93849a);' +
      '--cb-accent:var(--accent,#ff7ab8);--cb-glow:var(--accent-glow,rgba(255,122,184,.28));' +
      'font-family:var(--font-display,"Bricolage Grotesque",system-ui,-apple-system,"Segoe UI",sans-serif);}' +
    '@supports (animation-timing-function:linear(0,1)){:host{--cb-spring:linear(0,.032,.114,.227,.355,.488,.615,.731,.831,.914,.98,1.028,1.062,1.083,1.093,1.095,1.09,1.081,1.07,1.058,1.045,1.033,1.023,1.014,1.006,1.001,.996,.993,.992,.991,.991,.992,.993,.994,.995,.996,.997,.998,.999,1,1)}}' +
    '*{box-sizing:border-box}' +
    '.layer{position:fixed;inset:0;z-index:2147483000;display:flex;justify-content:center;align-items:flex-start;' +
      'padding:calc(env(safe-area-inset-top,0px) + 10vh) 14px 14px;opacity:0;transition:opacity .3s ease}' +
    '.layer[hidden]{display:none}' +
    '.layer.on{opacity:1}' +
    '.mask{position:absolute;inset:0;background:rgba(8,5,12,.55);backdrop-filter:blur(3px);-webkit-backdrop-filter:blur(3px)}' +
    '.panel{position:relative;width:100%;max-width:640px;max-height:min(620px,calc(100vh - 14vh));max-height:min(620px,calc(100dvh - 14vh));' +
      'display:flex;flex-direction:column;background:var(--cb-bg);color:var(--cb-text);border:1px solid var(--cb-border);border-radius:18px;' +
      'box-shadow:0 24px 70px rgba(0,0,0,.5),0 0 0 4px var(--cb-glow);overflow:hidden;transform:translateY(-30px) scale(.94);filter:blur(6px);transition:transform .3s cubic-bezier(.5,0,.9,.4),filter .3s ease}' +
    '.layer.on .panel{transform:none;filter:none;animation:cb-pop .8s var(--cb-spring) backwards}' +
    '@keyframes cb-pop{0%{opacity:0;transform:translateY(-44px) scale(.88);filter:blur(10px)}35%{opacity:1;filter:none}100%{transform:none;filter:none}}' +
    '@keyframes cb-item{from{opacity:0;transform:translateY(16px) scale(.96)}}' +
    '@keyframes cb-view{from{opacity:0;transform:translateX(28px)}}' +
    '@keyframes cb-msg{from{opacity:0;transform:translateY(18px) scale(.97)}}' +
    '@media (prefers-reduced-motion:reduce){.layer,.panel{transition:none}*{animation:none!important;transition:none!important}}' +
    '.row{display:flex;align-items:center;gap:10px;padding:12px 12px 12px 16px;border-bottom:1px solid var(--cb-border)}' +
    '.lead{flex:none;display:inline-flex;color:var(--cb-accent)}' +
    '.in{flex:1;min-width:0;background:transparent;border:0;outline:0;box-shadow:none;color:var(--cb-text);font:inherit;font-size:17px;padding:6px 0;appearance:none;-webkit-appearance:none}' +
    '.in::placeholder{color:var(--cb-text3)}' +
    '.kbd{flex:none;font:600 11px ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--cb-text3);border:1px solid var(--cb-border);border-radius:6px;padding:3px 6px;background:transparent;cursor:pointer}' +
    '.kbd:hover{color:var(--cb-text)}' +
    '.chips{display:flex;gap:6px;padding:9px 12px 0;flex-wrap:wrap}' +
    '.chip{font-size:12.5px;font-weight:600;font-family:inherit;color:var(--cb-text2);background:transparent;border:1px solid var(--cb-border);border-radius:99px;padding:5px 11px;cursor:pointer;transition:background-color .3s,color .3s,border-color .3s,transform .5s var(--cb-spring)}' +
    '.chip:hover{background:var(--cb-hover);color:var(--cb-text);transform:translateY(-2px)}.chip:active{transform:scale(.92)}' +
    '.chip[aria-pressed="true"]{background:var(--cb-accent);border-color:var(--cb-accent);color:#1a0f1e;transform:scale(1.06)}' +
    '.list{position:relative;overflow:auto;padding:8px;display:flex;flex-direction:column;gap:2px;min-height:0}' +
    '.list:not([hidden]),.chips:not([hidden]){animation:cb-view .55s var(--cb-spring) backwards}' +
    '.hl{position:absolute;left:8px;right:8px;top:0;height:0;border-radius:11px;background:var(--cb-hover);pointer-events:none;opacity:0;transition:transform .5s var(--cb-spring),height .35s var(--cb-spring),opacity .25s}' +
    '.hl.on{opacity:1}.hl.snap{transition:none}' +
    '.item.in{animation:cb-item .55s var(--cb-spring) calc(var(--i,0)*34ms) backwards}' +
    '.item{display:flex;align-items:center;gap:12px;width:100%;text-align:left;font:inherit;color:var(--cb-text);background:transparent;border:0;border-radius:11px;padding:10px 12px;cursor:pointer;position:relative;z-index:1}' +
    '.item .ic{flex:none;display:inline-flex;color:var(--cb-text3);transition:color .3s,transform .5s var(--cb-spring)}' +
    '.item .tx{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}' +
    '.item .t{font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.item .s{font-size:12.5px;color:var(--cb-text3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.item .tag{flex:none;font-size:11.5px;color:var(--cb-text3);border:1px solid var(--cb-border);border-radius:99px;padding:2px 8px}' +
    '.item.sel .ic{color:var(--cb-accent);transform:scale(1.18) rotate(-6deg)}' +
    '.item .tag{transition:transform .5s var(--cb-spring)}.item.sel .tag{transform:translateX(-3px)}' +
    '.empty{padding:22px 16px;text-align:center;color:var(--cb-text3);font-size:14px}' +
    '.ai{display:flex;flex-direction:column;min-height:0;flex:1}' +
    '.ai:not([hidden]){animation:cb-view .55s var(--cb-spring) backwards}' +
    '.ai[hidden],.list[hidden],.chips[hidden]{display:none}' +
    '.aihead{display:flex;align-items:center;gap:6px;padding:8px 12px;border-bottom:1px solid var(--cb-border)}' +
    '.aihead .sp{flex:1}' +
    '.btn{font-size:12.5px;font-weight:600;font-family:inherit;display:inline-flex;align-items:center;gap:6px;color:var(--cb-text2);background:transparent;border:1px solid var(--cb-border);border-radius:9px;padding:5px 10px;cursor:pointer}' +
    '.btn{transition:background-color .3s,color .3s,transform .5s var(--cb-spring)}.btn:hover{background:var(--cb-hover);color:var(--cb-text);transform:translateY(-1px)}.btn:active{transform:scale(.93)}' +
    '.btn[hidden]{display:none}' +
    '.log{overflow:auto;padding:14px 16px;display:flex;flex-direction:column;gap:14px;min-height:80px}' +
    '.msg{font-size:15px;line-height:1.55;word-wrap:break-word;overflow-wrap:anywhere;animation:cb-msg .6s var(--cb-spring) backwards}' +
    '.msg.user{align-self:flex-end;max-width:88%;background:var(--cb-hover);border-radius:14px 14px 4px 14px;padding:8px 12px;white-space:pre-wrap}' +
    '.msg.bot{color:var(--cb-text)}' +
    '.msg.bot.pending{color:var(--cb-text3)}' +
    '.msg.err{color:#ff8a8a;background:rgba(255,90,90,.1);border:1px solid rgba(255,90,90,.3);border-radius:10px;padding:8px 12px;display:flex;gap:10px;align-items:center;flex-wrap:wrap}' +
    '.msg .tool{font-size:12.5px;color:var(--cb-text3);margin-bottom:4px}' +
    '.msg code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.9em;background:var(--cb-hover);border-radius:5px;padding:1px 5px}' +
    '.code{margin:8px 0;border:1px solid var(--cb-border);border-radius:10px;overflow:hidden;background:var(--cb-surface)}' +
    '.code .bar{display:flex;align-items:center;justify-content:space-between;padding:4px 6px 4px 10px;font-size:11.5px;color:var(--cb-text3);border-bottom:1px solid var(--cb-border)}' +
    '.code pre{margin:0;padding:10px 12px;overflow:auto;font-size:12.5px;line-height:1.5}' +
    '.code pre code{background:none;padding:0;font-size:inherit}' +
    '.foot{display:flex;gap:14px;flex-wrap:wrap;padding:9px 16px;border-top:1px solid var(--cb-border);font-size:12px;color:var(--cb-text3)}' +
    '.foot b{font-weight:600;color:var(--cb-text2)}.foot.aiv .desk{display:none}' +
    '*{scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--sv-lilac,#c58bea) 60%,transparent) transparent}' +
    '::-webkit-scrollbar{width:12px;height:12px}::-webkit-scrollbar-track,::-webkit-scrollbar-corner{background:transparent}::-webkit-scrollbar-button{display:none}' +
    '::-webkit-scrollbar-thumb{background:color-mix(in srgb,var(--sv-lilac,#c58bea) 60%,transparent);background-clip:padding-box;border:3px solid transparent;border-radius:999px;min-height:36px}' +
    '::-webkit-scrollbar-thumb:hover{background:var(--sv-lilac,#c58bea);background-clip:padding-box}' +
    '::-webkit-scrollbar-thumb:active{background:var(--sv-pink,#f49bc8);background-clip:padding-box}' +
    '@media (max-width:520px){.layer{padding-top:calc(env(safe-area-inset-top,0px) + 8px)}.panel{border-radius:16px}.foot .desk{display:none}}' +
    '@media (hover:none){.foot .desk{display:none}}' +
    '@media (hover:hover) and (min-width:521px){.foot .touch{display:none}}' +
    '.foot b,button.kbd{display:inline-block;min-width:20px;box-sizing:border-box;text-align:center;font:700 11px/1 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--cb-text);padding:4px 6px;margin-right:3px;border:1px solid var(--cb-border);border-radius:6px;background:linear-gradient(rgba(255,255,255,.1),rgba(255,255,255,.02));box-shadow:0 3px 0 var(--cb-border),inset 0 1px 0 rgba(255,255,255,.14);vertical-align:1px}' +
    'button.kbd{margin:0;cursor:pointer;transition:transform .08s,box-shadow .08s}' +
    'button.kbd:active{transform:translateY(3px);box-shadow:0 0 0 var(--cb-border),inset 0 1px 0 rgba(255,255,255,.14)}';

  /* ───────────── the bar ───────────── */
  var host = null, root = null, el = {};
  var S = { open: false, mode: 'auto', view: 'cmd', items: [], sel: 0 };
  var prevKeys = {}, stag = true;
  var aiHistory = [], aiBusy = false, aiCtl = null, prevFocus = null, hideTimer = null;
  var MODES = [['auto', 'All'], ['url', 'Open URL'], ['ai', 'Ask AI'], ['page', 'Go to page'], ['action', 'Actions']];

  function build() {
    if (host) return;
    host = document.createElement('div');
    host.setAttribute('data-seal-cmdbar', '');
    root = host.attachShadow({ mode: 'open' });
    var style = document.createElement('style'); style.textContent = CSS;
    var layer = document.createElement('div'); layer.className = 'layer'; layer.hidden = true;
    layer.innerHTML =
      '<div class="mask"></div>' +
      '<div class="panel" role="dialog" aria-modal="true" aria-label="Command bar">' +
        '<div class="row"><span class="lead">' + icon('cmd', 20) + '</span>' +
          '<input class="in" type="text" enterkeyhint="go" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" aria-label="Command" placeholder="Find a game, open a URL, ask AI, or do a sum…">' +
          '<button class="kbd" type="button" aria-label="Close">esc</button></div>' +
        '<div class="chips" role="group" aria-label="Mode"></div>' +
        '<div class="list" role="listbox"></div>' +
        '<div class="ai" hidden>' +
          '<div class="aihead">' +
            '<button class="btn b-back" type="button">' + icon('back', 14) + ' Commands</button><span class="sp"></span>' +
            '<button class="btn b-stop" type="button" hidden>Stop</button>' +
            '<button class="btn b-new" type="button">New chat</button>' +
            '<button class="btn b-page" type="button">Open on AI page ' + icon('arrow', 14) + '</button>' +
          '</div>' +
          '<div class="log" aria-live="polite"></div>' +
        '</div>' +
        '<div class="foot"><span class="desk"><b>↑</b><b>↓</b> choose</span><span class="desk"><b>Tab</b> switch mode</span>' +
          '<span><b>Enter</b> <span class="lbl">run</span></span><span class="desk newtab"><b>Shift</b><b>Enter</b> new proxy tab</span>' +
          '<span class="desk"><b>:</b> actions</span><span class="touch">Swipe down from the top of any page to open this</span></div>' +
      '</div>';
    root.append(style, layer);
    var q = function (s) { return layer.querySelector(s); };
    el = { layer: layer, panel: q('.panel'), hl: document.createElement('div'), input: q('.in'), chips: q('.chips'), list: q('.list'), ai: q('.ai'), log: q('.log'),
           stop: q('.b-stop'), foot: q('.foot'), newtab: q('.newtab'), lbl: q('.lbl') };

    MODES.forEach(function (m) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'chip'; b.textContent = m[1]; b.setAttribute('data-mode', m[0]);
      b.addEventListener('click', function () { setMode(m[0]); el.input.focus(); });
      el.chips.appendChild(b);
    });
    q('.mask').addEventListener('click', function () { api.close(); });
    q('.kbd').addEventListener('click', function () { api.close(); });
    q('.b-back').addEventListener('click', function () { showView('cmd'); el.input.focus(); });
    q('.b-new').addEventListener('click', function () { aiAbort(); aiHistory = []; el.log.textContent = ''; el.input.focus(); });
    el.stop.addEventListener('click', aiAbort);
    q('.b-page').addEventListener('click', function () {
      try { sessionStorage.setItem('seal.cmdbar.ai', JSON.stringify(aiHistory)); } catch (e) { /* ignore */ }
      api.close(true); location.href = '/ai.html';
    });
    el.list.addEventListener('mousemove', function (e) {
      var it = e.target.closest && e.target.closest('.item'); if (!it) return;
      var i = +it.getAttribute('data-i'); if (i !== S.sel) { S.sel = i; markSel(false); }
    });
    el.list.addEventListener('click', function (e) {
      var it = e.target.closest && e.target.closest('.item'); if (!it) return;
      runItem(+it.getAttribute('data-i'), e.shiftKey || e.ctrlKey || e.metaKey);
    });
    el.input.addEventListener('input', refresh);
    el.layer.addEventListener('keydown', onKey);
    host.addEventListener('keydown', function (e) { e.stopPropagation(); });   // keep typing out of the page's own shortcuts
    host.addEventListener('keyup', function (e) { e.stopPropagation(); });
    host.addEventListener('keypress', function (e) { e.stopPropagation(); });
    el.hl.className = 'hl';
    de.appendChild(host);
    if (!window.SealMD) { var md = document.createElement('script'); md.src = '/js/seal-md.js'; document.head.appendChild(md); }
    if (window.SealFx) SealFx.fit(el.panel);   // glide to the new height when the results / view change (seal-fx.js)
  }

  function setMode(m) { S.mode = m; stag = true; refresh(); if (S.view === 'ai') showView('cmd'); }
  function showView(v) {
    S.view = v;
    var ai = v === 'ai';
    el.ai.hidden = !ai; el.list.hidden = ai; el.chips.hidden = ai;
    el.foot.classList.toggle('aiv', ai); el.lbl.textContent = ai ? 'send' : 'run'; if (!ai) stag = true;
    el.input.placeholder = ai ? 'Ask a follow-up…' : 'Open a URL, ask AI, do a sum, or go to a page…';
    if (!ai) refresh();
  }
  function effective() {
    var raw = el.input.value, m = S.mode;
    if (m === 'auto') {
      if (/^\s*\?/.test(raw)) return { mode: 'ai', q: raw.replace(/^\s*\?\s*/, '') };
      if (/^\s*>/.test(raw)) return { mode: 'page', q: raw.replace(/^\s*>\s*/, '') };
      if (/^\s*:/.test(raw)) return { mode: 'action', q: raw.replace(/^\s*:\s*/, '') };
    }
    return { mode: m, q: raw.trim() };
  }

  function buildItems() {
    var e = effective(), q = e.q, items = [];
    var urlItem = function () {
      var isUrl = looksLikeUrl(q);
      return { icon: isUrl ? 'globe' : 'search', title: isUrl ? q : 'Search the web for “' + q + '”', sub: isUrl ? 'Open in the proxy' : 'Opens search results in the proxy', tag: 'Proxy',
        rec: { k: 'url', v: q }, run: function (nt) { openInProxy(q, nt); } };
    };
    var newTabItem = function () {
      return canNewProxyTab() ? { icon: 'plus', title: 'Open in a new proxy tab', sub: q, tag: 'Proxy', rec: { k: 'url', v: q }, run: function () { openInProxy(q, true); } } : null;
    };
    var aiItem = function () { return { icon: 'sparkles', title: 'Ask AI: ' + q, sub: 'Get an answer without leaving this page', tag: 'AI', rec: { k: 'ai', v: q }, run: function () { ask(q); } }; };
    var pageItems = function (query) {
      return matchPages(query).map(function (p) {
        var here = p.file === curFile;
        return { icon: 'arrow', title: p.label, sub: here ? 'You are here' : p.href.replace(/^\//, '') || 'Home', tag: 'Page', run: function (nt) { gotoPage(p, nt); } };
      });
    };
    var bangItem = function () {
      var b = bangMatch(q); if (!b) return null;
      return { icon: 'search', title: 'Search ' + b.name + ' for “' + b.term + '”', sub: 'Opens in the proxy', tag: 'Proxy', rec: { k: 'url', v: q }, run: function (nt) { openInProxy(b.url, nt); } };
    };
    var calcItem = function () {
      var r = calc(q); if (r == null) return null;
      return { icon: 'calc', title: '= ' + r, sub: 'Calculator · Enter copies the result', tag: 'Calc', run: function () { api.close(); copyText(r, function () { notice('Copied ' + r); }); } };
    };
    var actionItems = function (query) {
      return matchActions(query).map(function (a) { return { icon: 'zap', title: a.title, sub: 'Action', tag: 'Action', run: a.run }; });
    };
    var tabItems = function (query) {
      query = query.toLowerCase(); if (query.length < 2) return [];
      return tabList().filter(function (t) { return !t.active && ((t.title || '') + ' ' + (t.url || '')).toLowerCase().indexOf(query) >= 0; }).slice(0, 4)
        .map(function (t) { return { icon: 'tab', title: t.title || t.url || 'Tab', sub: 'Switch to this tab' + (t.url ? ' · ' + t.url : ''), tag: 'Tab', run: function () { api.close(true); t.go(); } }; });
    };
    var recentItems = function (query, max) {
      query = query.toLowerCase();
      return recents().filter(function (r) { return !query || r.v.toLowerCase().indexOf(query) >= 0; }).filter(function (r) { return r.v.toLowerCase() !== query; }).slice(0, max)
        .map(function (r) {
          return { icon: 'clock', title: r.v, sub: r.k === 'ai' ? 'Ask AI again' : 'Open in the proxy', tag: 'Recent', forget: r,
            run: function (nt) { if (r.k === 'ai') ask(r.v); else openInProxy(r.v, nt); remember(r.k, r.v); } };
        });
    };
    var savedItems = function (query) {
      var low = query.toLowerCase(), seen = {}; if (low.length < 2) return [];
      var from = function (key, tag) {
        return stored(key).filter(function (b) {
          if (seen[b.url] || (b.title + ' ' + b.url).toLowerCase().indexOf(low) < 0) return false;
          return (seen[b.url] = true);
        }).slice(0, 4).map(function (b) { return { icon: 'clock', title: b.title || b.url, sub: b.url, tag: tag, run: function (nt) { openInProxy(b.url, nt); } }; });
      };
      return from('seal.bookmarks', 'Bookmark').concat(from('seal.history', 'History'));
    };
    var playedItems = function () {
      var ids = stored(PKEY); if (ids.length) loadGames();
      return ids.map(function (id) {
        var g = (games || []).filter(function (x) { return String(x.id) === id; })[0];
        return g && { icon: 'zap', title: g.name, sub: 'Play again', tag: 'Recent game', run: function (nt) { playGame(g, nt); } };
      }).filter(Boolean);
    };
    var compact = function (arr) { return arr.filter(Boolean); };

    if (e.mode === 'ai') { if (q) items.push(aiItem()); return items.concat(recentItems(q, q ? 3 : 6).filter(function (r) { return r.sub === 'Ask AI again'; })); }
    if (e.mode === 'action') return actionItems(q);
    if (e.mode === 'url') {
      if (q) { items.push(bangItem() || urlItem()); var nt = newTabItem(); if (nt) items.push(nt); }
      return items.concat(savedItems(q), recentItems(q, q ? 4 : 8).filter(function (r) { return r.sub !== 'Ask AI again'; }), tabItems(q));
    }
    if (e.mode === 'page') return pageItems(q);
    // auto
    if (!q) return playedItems().concat(recentItems('', 5), pageItems(''));
    var found = matchGames(q), asGame = function (x) { return { icon: 'zap', title: x.g.name, sub: 'Play this game', tag: 'Game', run: function (nt) { playGame(x.g, nt); } }; };
    var pick = function (min, max) { return found.filter(function (x) { return x.s >= min && x.s <= max; }).map(asGame); };
    var exact = pick(100, 100), close = pick(50, 99), loose = pick(1, 49);
    items = items.concat(exact);   // a game called exactly this wins, even if it looks like an address (slither.io)
    var calcI = calcItem(), bang = bangItem();
    if (calcI) items.push(calcI);
    if (bang) items.push(bang);
    var saved = savedItems(q), tabs = tabItems(q), pages = pageItems(q);
    if (looksLikeUrl(q)) { items.push(urlItem()); var n2 = newTabItem(); if (n2) items.push(n2); return items.concat(close, tabs, saved, recentItems(q, 3), pages, loose); }
    var sentence = q.split(/\s+/).length >= 4 || /\?\s*$/.test(q), acts = q.length > 1 && !sentence ? actionItems(q) : [];
    var ranked = close.concat(pages, acts, saved).map(function (it, i) { return { it: it, s: score(q, it.title), i: i }; })
      .sort(function (a, b) { return b.s - a.s || a.i - b.i; }).map(function (x) { return x.it; });
    if (sentence) return items.concat([aiItem(), urlItem()], tabs, ranked, recentItems(q, 3), loose);
    return items.concat(ranked, tabs, loose, recentItems(q, 3), [urlItem(), aiItem()]);
  }

  function refresh() {
    if (S.view !== 'cmd') return;
    el.chips.querySelectorAll('.chip').forEach(function (c) { c.setAttribute('aria-pressed', String(c.getAttribute('data-mode') === S.mode)); });
    el.newtab.hidden = !canNewProxyTab();
    S.items = buildItems(); S.sel = 0;
    el.list.textContent = ''; el.list.appendChild(el.hl);
    if (!S.items.length) {
      var em = document.createElement('div'); em.className = 'empty';
      var em_m = effective().mode; em.textContent = em_m === 'page' ? 'No page matches that.' : em_m === 'action' ? 'No action matches that.' : 'Type a URL, a question, a page name, or a sum.';
      el.hl.classList.remove('on'); el.list.appendChild(em); return;
    }
    var keys = {};
    S.items.forEach(function (it, i) {
      var key = (it.tag || '') + '|' + it.title; keys[key] = 1;
      var b = document.createElement('button'); b.type = 'button'; b.className = 'item' + (stag || !prevKeys[key] ? ' in' : ''); b.style.setProperty('--i', stag ? Math.min(i, 9) : Math.min(i, 3)); b.setAttribute('role', 'option'); b.setAttribute('data-i', i);
      b.innerHTML = '<span class="ic">' + icon(it.icon) + '</span><span class="tx"><span class="t"></span><span class="s"></span></span><span class="tag"></span>';
      b.querySelector('.t').textContent = it.title; b.querySelector('.s').textContent = it.sub || ''; b.querySelector('.tag').textContent = it.tag || '';
      el.list.appendChild(b);
    });
    prevKeys = keys; stag = false;
    markSel(true);
  }
  function markSel(scroll) {
    var nodes = el.list.querySelectorAll('.item'), cur = null;
    nodes.forEach(function (n, i) { var on_ = i === S.sel; n.classList.toggle('sel', on_); n.setAttribute('aria-selected', String(on_)); if (on_) cur = n; if (on_ && scroll) n.scrollIntoView({ block: 'nearest' }); });
    if (!cur) { el.hl.classList.remove('on'); return; }
    var fresh = !el.hl.classList.contains('on');          // first placement jumps, later ones slide
    if (fresh) el.hl.classList.add('snap');
    el.hl.style.height = cur.offsetHeight + 'px'; el.hl.style.transform = 'translateY(' + cur.offsetTop + 'px)';
    if (fresh) { void el.hl.offsetWidth; el.hl.classList.remove('snap'); el.hl.classList.add('on'); }
  }
  function runItem(i, newTab) { var it = S.items[i]; if (!it) return; if (it.rec) remember(it.rec.k, it.rec.v); it.run(newTab); }

  function onKey(e) {
    if (e.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); api.close(); return; }
    if (S.view === 'ai') {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); var t = el.input.value.trim(); if (t) { el.input.value = ''; ask(t); } }
      return;
    }
    if (e.key === 'Delete' && e.shiftKey) {
      var cur = S.items[S.sel];
      if (cur && cur.forget) { e.preventDefault(); forget(cur.forget.k, cur.forget.v); var keep = S.sel; refresh(); S.sel = Math.min(keep, S.items.length - 1); markSel(true); }
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); if (!S.items.length) return;
      S.sel = (S.sel + (e.key === 'ArrowDown' ? 1 : -1) + S.items.length) % S.items.length; markSel(true);
    } else if (e.key === 'Enter') {
      e.preventDefault(); runItem(S.sel, e.shiftKey || e.ctrlKey || e.metaKey);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      var ids = MODES.map(function (m) { return m[0]; }), i = ids.indexOf(S.mode);
      setMode(ids[(i + (e.shiftKey ? ids.length - 1 : 1)) % ids.length]);
    }
  }

  /* ───────────── ask the AI (same endpoint and line protocol as the AI page) ───────────── */
  function renderInline(parent, text) {
    text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g).forEach(function (part) {
      if (!part) return;
      var n;
      if (part.length > 2 && part[0] === '`' && part[part.length - 1] === '`') { n = document.createElement('code'); n.textContent = part.slice(1, -1); }
      else if (part.length > 4 && part.slice(0, 2) === '**' && part.slice(-2) === '**') { n = document.createElement('strong'); n.textContent = part.slice(2, -2); }
      else n = document.createTextNode(part);
      parent.appendChild(n);
    });
  }
  function codeBlock(lang, body) {
        var wrap = document.createElement('div'); wrap.className = 'code';
        var bar = document.createElement('div'); bar.className = 'bar';
        var lab = document.createElement('span'); lab.textContent = lang || 'code';
        var copy = document.createElement('button'); copy.type = 'button'; copy.className = 'btn'; copy.textContent = 'Copy';
        var pre = document.createElement('pre'), code = document.createElement('code'); code.textContent = body; pre.appendChild(code);
        copy.addEventListener('click', function () {
          var done = function () { copy.textContent = 'Copied'; setTimeout(function () { copy.textContent = 'Copy'; }, 1200); };
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code.textContent).then(done, function () {});
        });
        bar.append(lab, copy); wrap.append(bar, pre); return wrap;
  }
  function renderMd(target, text) {
    if (window.SealMD) window.SealMD.render(target, text, codeBlock);
    else target.textContent = text;          // plain until js/seal-md.js arrives
  }
  function addMsg(kind, text) {
    var d = document.createElement('div'); d.className = 'msg ' + kind;
    if (text) d.textContent = text;
    el.log.appendChild(d); el.log.scrollTop = el.log.scrollHeight;
    return d;
  }
  function setBusy(on) { aiBusy = on; el.stop.hidden = !on; }
  function aiAbort() { if (aiCtl) aiCtl.abort(); }

  async function ask(text) {
    text = (text || '').trim();
    if (!text) return;
    if (aiBusy) { aiAbort(); setTimeout(function () { ask(text); }, 60); return; }
    el.input.value = '';
    showView('ai');
    aiHistory.push({ role: 'user', content: text });
    addMsg('user', text);
    var row = addMsg('bot pending', 'Thinking…'), answer = '', toolNote = null;
    setBusy(true); aiCtl = new AbortController();
    try {
      var res = await fetch('/api/ai/chat', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ messages: aiHistory.slice(-24) }), signal: aiCtl.signal });
      if (!res.ok) {
        var j = {}; try { j = await res.json(); } catch (x) { /* no body */ }
        var err = new Error(j.error || 'The AI could not answer (' + res.status + ').'); err.status = res.status; throw err;
      }
      var reader = res.body.getReader(), dec = new TextDecoder(), buf = '';
      for (;;) {
        var r = await reader.read(); if (r.done) break;
        buf += dec.decode(r.value, { stream: true });
        var i;
        while ((i = buf.indexOf('\n')) >= 0) {
          var line = buf.slice(0, i); buf = buf.slice(i + 1);
          if (!line.trim()) continue;
          var m; try { m = JSON.parse(line); } catch (x) { continue; }
          if (m.type === 'content') { answer += m.text; row.classList.remove('pending'); renderMd(row, answer); if (toolNote) row.insertBefore(toolNote, row.firstChild); el.log.scrollTop = el.log.scrollHeight; }
          else if (m.type === 'tool') {
            row.classList.remove('pending'); if (!answer) row.textContent = '';
            if (!toolNote) { toolNote = document.createElement('div'); toolNote.className = 'tool'; }
            toolNote.textContent = m.phase === 'start' ? 'Testing in the sandbox…' : (m.ok ? '✓ ' : '✗ ') + (m.summary || 'Sandbox test');
            if (!toolNote.parentNode) row.insertBefore(toolNote, row.firstChild);
          } else if (m.type === 'error') throw new Error(m.error);
        }
      }
      if (!answer) throw new Error('The AI sent an empty answer. Try again.');
      aiHistory.push({ role: 'assistant', content: answer });
    } catch (err) {
      if (err && err.name === 'AbortError') {
        if (answer) aiHistory.push({ role: 'assistant', content: answer }); else { aiHistory.pop(); row.remove(); }
      } else {
        aiHistory.pop(); row.remove();
        var box = addMsg('err'); var span = document.createElement('span'); span.textContent = (err && err.message) || 'Something went wrong.'; box.appendChild(span);
        if (err && (err.status === 401 || err.status === 403)) {
          var si = document.createElement('button'); si.type = 'button'; si.className = 'btn'; si.textContent = 'Sign in';
          si.addEventListener('click', function () {
            api.close(true);
            var a = document.getElementById('auth-btn');
            if (a) a.click(); else location.href = '/';
          });
          box.appendChild(si);
        }
      }
    } finally {
      row.classList.remove('pending'); setBusy(false); aiCtl = null;
      if (S.open) el.input.focus();
    }
  }

  /* ───────────── public API ───────────── */
  var api = {
    isOpen: function () { return S.open; },
    open: function (opts) {
      build();
      if (S.open) { el.input.focus(); return; }
      clearTimeout(hideTimer);
      try { prevFocus = document.activeElement; } catch (e) { prevFocus = null; }
      S.open = true; stag = true; prevKeys = {}; if (el.hl) el.hl.classList.remove('on');
      el.layer.hidden = false;
      void el.layer.offsetWidth;
      el.layer.classList.add('on');
      var preset = !!(opts && typeof opts.query === 'string');
      if (preset) { el.input.value = opts.query; S.mode = 'auto'; }   // a preset query always shows as a command
      if (!preset && S.view === 'ai' && aiHistory.length) showView('ai'); else showView('cmd');
      el.input.focus(); el.input.select();
      if (el.log) el.log.scrollTop = el.log.scrollHeight;
    },
    close: function (leaving) {
      if (!S.open) return;
      S.open = false;
      el.layer.classList.remove('on');
      hideTimer = setTimeout(function () { el.layer.hidden = true; }, 320);
      el.input.blur();
      if (!leaving && prevFocus && prevFocus.focus) { try { prevFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
      prevFocus = null;
    },
    toggle: function () { S.open ? api.close() : api.open(); }
  };
  window.SealCmdBar = api;

  /* ───────────── wire it up ───────────── */
  on(window, 'keydown', hotkeys(true, api), true);
  swipe(window, document, api);
  noPullToRefresh(document);

  /* The proxy shows pages in same-origin frames (Scramjet: .pframe, GUST: #frame). Keys and swipes made while one of
     those has focus never reach this page, so give each loaded document the same listeners. Only Ctrl/⌘+K and the
     swipe work there: "/" is left alone because websites use it for their own shortcuts. */
  var seen = typeof WeakSet === 'function' ? new WeakSet() : null;
  function hookFrames() {
    var frames = document.querySelectorAll('iframe.pframe, iframe#frame');
    for (var i = 0; i < frames.length; i++) {
      var w, d;
      try { w = frames[i].contentWindow; d = w && w.document; } catch (e) { continue; }   // cross-origin: nothing to do
      if (!d || (seen && seen.has(d))) continue;
      if (seen) seen.add(d);
      on(w, 'keydown', hotkeys(false, api), true);
      swipe(w, d, api);
      noPullToRefresh(d);
    }
  }
  setInterval(hookFrames, 700);
  hookFrames();
})();

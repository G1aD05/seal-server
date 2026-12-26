/* Ad blocking for the Scramjet engine in proxy.html. Needs js/seal-filters.js and /controller/controller.api.js.
   - requests: a controller plugin answers blocked ones with an empty response before they reach the network
   - page: hides ad elements with a stylesheet added at document start, removes "disable your ad blocker" walls
   - cookie banners: hidden (never clicked, so nothing is accepted for the user); has its own switch
   Settings live in localStorage under seal:adblock:*. */
(function () {
'use strict';
const K_ON = 'seal:adblock:v1', K_ALLOW = 'seal:adblock:allowlist:v1', K_FILTERS = 'seal:adblock:filters:v1', K_COOKIES = 'seal:adblock:cookies:v1';
const get = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };

let enabled = get(K_ON) !== '0';
let cookies = get(K_COOKIES) !== '0';
let allow = [];
try { const a = JSON.parse(get(K_ALLOW) || '[]'); if (Array.isArray(a)) allow = a; } catch (e) {}
let filterText = get(K_FILTERS) || '';
let engine = SealFilters.create(filterText);

const tabs = new WeakMap();          // tab -> { site, count, pages:Set<refresh fn> }
const listeners = new Set();
const info = tab => { let s = tabs.get(tab); if (!s) tabs.set(tab, s = { site: '', count: 0, pages: new Set() }); return s; };
const changed = tab => listeners.forEach(f => f(tab));
const hostOf = u => { try { return new URL(u).hostname.toLowerCase(); } catch (e) { return ''; } };
const activeFor = site => enabled && !allow.includes(site);
const cookiesFor = site => cookies && !allow.includes(site);

// 1x1 transparent GIF, so a blocked <img> loads instead of showing a broken icon
const GIF = Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'), c => c.charCodeAt(0));
function emptyResponse(dest) {
  const [body, type] =
    dest === 'image' ? [GIF.slice(), 'image/gif'] :
    dest === 'script' || dest === 'worker' || dest === 'sharedworker' ? ['', 'application/javascript'] :
    dest === 'style' ? ['', 'text/css'] :
    dest === 'iframe' || dest === 'frame' || dest === 'document' ? ['<!doctype html><title></title>', 'text/html'] :
    ['', 'text/plain'];
  return new Response(body, { status: 200, headers: { 'content-type': type, 'access-control-allow-origin': '*', 'cache-control': 'no-store' } });
}

/* ── page side ── */
// banners from unknown providers: a floating box that talks about cookies and asks for an answer
const MAYBE_BANNER = 'body>*,[id*="cookie" i],[class*="cookie" i],[id*="consent" i],[class*="consent" i],[id*="gdpr" i],[class*="gdpr" i],[role="dialog"],[role="alertdialog"],[aria-modal="true"],dialog';
const ANSWER = /\b(accept|agree|allow|reject|decline|got it|okay|ok|consent|preferences|manage)\b/i;
function looksLikeBanner(win, el) {
  if (/^(HTML|BODY|MAIN|HEADER|NAV|ARTICLE|SCRIPT|STYLE|IFRAME)$/.test(el.tagName)) return false;
  const text = el.textContent || '';
  if (text.length > 4000 || !/cookie/i.test(text) || !ANSWER.test(text)) return false;
  // never hide a box the user has to type into (sign-in, checkout...)
  if (el.querySelector('input[type="password"],input[type="email"],input[type="text"],textarea,main')) return false;
  const pos = win.getComputedStyle(el).position;
  return pos === 'fixed' || pos === 'sticky' || (el.tagName === 'DIALOG' && el.open);
}
// banners often lock scrolling until answered
function unlockScroll(win) {
  for (const el of [win.document.documentElement, win.document.body]) {
    if (!el) continue;
    const cs = win.getComputedStyle(el);
    if (cs.overflowY === 'hidden') el.style.setProperty('overflow', 'auto', 'important');
    if (el.tagName === 'BODY' && cs.position === 'fixed') el.style.setProperty('position', 'static', 'important');
  }
}

const WALL = /(?:disable your adblocker|ads keep every game free|please disable your ad\s*blocker|turn off your ad\s*blocker)/i;

function dress(win, tab) {
  const doc = win.document, state = info(tab), seen = new WeakSet();
  let sheet = null, timer = 0, bannerHidden = false;

  function applySheet() {
    const selectors = [
      ...(activeFor(state.site) ? engine.selectors : []),
      ...(cookiesFor(state.site) ? ['[data-seal-cookie]', ...SealFilters.COOKIE_SELECTORS] : [])
    ];
    if (!sheet) {
      if (!selectors.length) return;
      sheet = new win.CSSStyleSheet();
      doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    }
    sheet.replaceSync('');
    for (const sel of selectors) {
      // one rule each: a bad user selector must not take the others down with it
      try { sheet.insertRule(sel + '{display:none!important}', sheet.cssRules.length); } catch (e) {}
    }
  }

  function scan() {
    timer = 0;
    let n = 0;
    if (cookiesFor(state.site)) n += scanCookies();
    if (activeFor(state.site)) n += scanAds();
    if (n) { state.count += n; changed(tab); }
  }

  function scanCookies() {
    let n = 0;
    for (const sel of SealFilters.COOKIE_SELECTORS) {
      doc.querySelectorAll(sel).forEach(el => { if (!seen.has(el)) { seen.add(el); n++; bannerHidden = true; } });
    }
    doc.querySelectorAll(MAYBE_BANNER).forEach(el => {
      if (seen.has(el) || !looksLikeBanner(win, el)) return;
      seen.add(el); n++; bannerHidden = true;
      // a modal <dialog> keeps the page frozen while open, even if hidden
      if (el.tagName === 'DIALOG' && el.open) el.close();
      // mark it and let our stylesheet hide it: the page can overwrite inline styles, not this
      el.setAttribute('data-seal-cookie', '');
    });
    if (bannerHidden) unlockScroll(win);
    return n;
  }

  function scanAds() {
    let n = 0;
    for (const sel of engine.selectors) {
      try { doc.querySelectorAll(sel).forEach(el => { if (!seen.has(el)) { seen.add(el); n++; } }); } catch (e) {}
    }
    // anti-adblock walls: a fixed, top-most child of <body> asking to turn the blocker off
    for (const el of doc.body ? [...doc.body.children] : []) {
      if (el.tagName === 'IFRAME') continue;
      const cs = win.getComputedStyle(el);
      if (cs.position !== 'fixed' || !(parseInt(cs.zIndex, 10) >= 2147483600) || !WALL.test(el.textContent || '')) continue;
      el.remove(); n++;
      for (const root of [doc.body, doc.documentElement]) if (root.style.overflow === 'hidden') root.style.overflow = '';
    }
    return n;
  }
  const later = () => { if (!timer) timer = setTimeout(scan, 300); };

  const refresh = () => { applySheet(); later(); };
  applySheet();
  state.pages.add(refresh);
  win.addEventListener('pagehide', () => state.pages.delete(refresh));
  // attributes too: many banners sit in the page from the start and are switched on later
  new MutationObserver(later).observe(doc, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'open'] });
  later();
}

/* ── controller plugin, one per proxy frame ── */
function plugin(tab) {
  const p = new $scramjetController.ManagedPlugin('seal-adblock', []);
  const install = p.install.bind(p);
  p.install = frame => {
    install(frame);
    const state = info(tab);

    p.tap(frame.hooks.fetch.request, (ctx, out) => {
      const url = String(out.url), req = ctx.request;
      const dest = req.rawDestination || '';
      // the tab's own page is never blocked; it decides which site the rest of the requests belong to
      if (isTopNavigation(req)) {
        state.site = hostOf(url); state.count = 0; state.pages.clear(); changed(tab);
        return;
      }
      if (!activeFor(state.site) || !engine.shouldSkip(url)) return;
      out.earlyResponse = emptyResponse(dest);
      state.count++; changed(tab);
    });

    p.tap(frame.hooks.init.post, ctx => {
      try {
        if (ctx.isTopLevel) { const h = hostOf(ctx.client.url.href); if (h) state.site = h; }
        dress(ctx.window, tab);
      } catch (e) { console.warn('[seal-adblock] page setup failed', e); }
    });
  };
  return p;
}

// A navigation of the tab's frame itself. Scramjet marks iframes *inside* a page with $iframe=1.
function isTopNavigation(req) {
  if (req.rawDestination === 'document') return true;
  if (req.rawDestination !== 'iframe') return false;
  try { return !new URL(req.rawUrl).searchParams.has('$iframe'); } catch (e) { return false; }
}

window.SealAdblock = {
  plugin, emptyResponse,
  onChange: f => listeners.add(f),
  state: tab => { const s = info(tab); return { enabled, cookies, site: s.site, paused: allow.includes(s.site), count: s.count }; },
  get filters() { return filterText; },
  setEnabled(v) { enabled = !!v; set(K_ON, enabled ? '1' : '0'); },
  setCookies(v) { cookies = !!v; set(K_COOKIES, cookies ? '1' : '0'); },
  togglePause(site) {
    if (!site) return;
    allow = allow.includes(site) ? allow.filter(h => h !== site) : [...allow, site];
    set(K_ALLOW, JSON.stringify(allow));
  },
  setFilters(text) { filterText = String(text || ''); set(K_FILTERS, filterText); engine = SealFilters.create(filterText); },
  refresh(tab) { info(tab).pages.forEach(f => { try { f(); } catch (e) {} }); changed(tab); }
};
})();

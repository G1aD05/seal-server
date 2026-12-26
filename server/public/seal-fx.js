/* Severe FX: the heavy motion layer.
   Loaded (deferred) on every page except gust.html, before js/cmdbar.js.

   What it does
   ────────────
   1. FIT   Any panel whose size changes because its content changed (modals, the Admin Panel, the command bar, settings
            panels, customize / ring-studio / add panels, dropdowns, anything with data-fx-fit) glides to its new size on a
            spring instead of snapping. Content that changes mid-glide re-targets the glide smoothly.
   2. FLIP  Lists that filter or reorder (the Admin Panel's sections when you search or switch tier tabs, the granted-user
            lists, anything with data-fx-flip) slide each item to its new place, bring new ones in with a staggered pop and
            fade removed ones out as ghosts.
   3. API   window.SealFx = { spring, fit(el), unfit(el), flip(container, itemSelector), reduced() } so other scripts
            (js/cmdbar.js uses it for its shadow-DOM panel) can opt in.

   Everything is skipped under prefers-reduced-motion, while the window itself is being resized, and when the browser has no
   Web Animations / ResizeObserver. Nothing here changes layout permanently: all animation is WAAPI and leaves no inline styles. */
(function () {
  'use strict';
  if (window.SealFx) return;
  var mq = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  function reduced() { return mq.matches; }
  var canAnim = typeof Element !== 'undefined' && !!Element.prototype.animate && typeof ResizeObserver === 'function' && typeof MutationObserver === 'function';
  if (!canAnim) { window.SealFx = { reduced: function () { return true; }, spring: function () { return 'ease'; }, fit: function () {}, unfit: function () {}, flip: function () {} }; return; }

  /* ───────────── spring easing (damped oscillator sampled into a CSS linear() curve) ───────────── */
  var HAS_LINEAR = !!(window.CSS && CSS.supports && CSS.supports('animation-timing-function', 'linear(0, 1)'));
  var FALLBACK = 'cubic-bezier(0.22, 1, 0.36, 1)';
  var springCache = {};
  /* zeta: damping ratio. ~0.55 bouncy, ~0.75 lively, ~0.9 almost no overshoot. Returns a timing-function string. */
  function spring(zeta) {
    zeta = zeta || 0.75;
    if (!HAS_LINEAR) return FALLBACK;
    var key = zeta.toFixed(2);
    if (springCache[key]) return springCache[key];
    var w0 = 6.4 / zeta, wd = w0 * Math.sqrt(Math.max(0.0001, 1 - zeta * zeta)), pts = [], N = 48;
    for (var i = 0; i <= N; i++) {
      var t = i / N, v = i === N ? 1 : 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + (zeta * w0 / wd) * Math.sin(wd * t));
      pts.push(Math.round(v * 1000) / 1000);
    }
    return (springCache[key] = 'linear(' + pts.join(', ') + ')');
  }
  var SMOOTH = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

  var lastWinResize = 0;
  window.addEventListener('resize', function () { lastWinResize = performance.now(); }, { passive: true });
  function resizing() { return performance.now() - lastWinResize < 220; }

  /* ═════════════════════════════ 1. FIT ═════════════════════════════ */
  var FIT_SEL = '.modal,.settings-modal,.mod-modal,.wl-panel,.customize-panel,.add-panel,.ring-studio-panel,.notif-dropdown,.chat-picker,.chat-actions,' +
                '.granted-user-list,.ring-manage-list,[data-fx-fit]';
  var fits = typeof WeakMap === 'function' ? new WeakMap() : null;

  function boxAdj(el, axis) {
    var cs = getComputedStyle(el);
    if (cs.boxSizing === 'border-box') return 0;
    var a = axis === 'h' ? ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth'] : ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'];
    return a.reduce(function (s, k) { return s + (parseFloat(cs[k]) || 0); }, 0);
  }
  function size(el) { var r = el.getBoundingClientRect(); return { w: r.width, h: r.height }; }

  function fit(el, opts) {
    if (!el || !fits || fits.has(el)) return;
    opts = opts || {};
    var st = { h: 0, w: 0, anim: null, prevOverflow: null, opts: opts, ro: null, mo: null, axes: opts.axes || 'both', raf: 0 };
    var s0 = size(el); st.h = s0.h; st.w = s0.w;
    fits.set(el, st);

    function settle() {   // drop any running glide and remember what is on screen now
      if (st.anim) { try { st.anim.cancel(); } catch (e) { /* ignore */ } st.anim = null; }
      if (st.prevOverflow !== null) { el.style.overflow = st.prevOverflow; st.prevOverflow = null; }
    }
    function check() {
      st.raf = 0;
      if (!el.isConnected) return;
      var now = size(el), fromH, fromW, running = !!st.anim;
      if (!now.w && !now.h) { settle(); st.h = st.w = 0; return; }        // hidden
      if (running) {                                                          // content changed mid-glide: start from where we are
        fromH = now.h; fromW = now.w;
        settle();
        now = size(el);                                                       // natural size again
      } else { fromH = st.h; fromW = st.w; }
      var dh = st.axes === 'w' ? 0 : now.h - fromH, dw = st.axes === 'h' ? 0 : now.w - fromW;
      st.h = now.h; st.w = now.w;
      if (!fromH && !fromW) return;                                           // just appeared: the open animation owns that
      if (Math.abs(dh) < 2 && Math.abs(dw) < 2) return;
      if (reduced() || resizing() || el.hasAttribute('data-fx-nofit')) return;
      glide(fromH, fromW, now, dh, dw, running);
    }
    function glide(fromH, fromW, to, dh, dw, retarget) {
      var a = {}, b = {};
      if (Math.abs(dh) >= 2) { var ah = boxAdj(el, 'h'); a.height = Math.max(0, fromH - ah) + 'px'; b.height = Math.max(0, to.h - ah) + 'px'; }
      if (Math.abs(dw) >= 2) { var aw = boxAdj(el, 'w'); a.width = Math.max(0, fromW - aw) + 'px'; b.width = Math.max(0, to.w - aw) + 'px'; }
      var d = Math.abs(dh) + Math.abs(dw);
      var dur = retarget ? 360 : Math.min(820, Math.max(460, 400 + d * 1.1));
      st.prevOverflow = el.style.overflow;
      el.style.overflow = 'hidden';
      var anim = el.animate([a, b], { duration: dur, easing: retarget ? SMOOTH : spring(st.opts.zeta || 0.78) });
      st.anim = anim;
      var done = function () {
        if (st.anim !== anim) return;
        st.anim = null;
        if (st.prevOverflow !== null) { el.style.overflow = st.prevOverflow; st.prevOverflow = null; }
        schedule();                                                           // pick up anything that changed during the glide
      };
      anim.onfinish = done; anim.oncancel = function () { /* settle() handles state */ };
    }
    function schedule() { if (!st.raf) st.raf = requestAnimationFrame(check); }
    function onMut() { check(); }                                             // microtask after the mutation, before paint

    st.ro = new ResizeObserver(function () { if (!st.anim) check(); });
    st.ro.observe(el);
    st.mo = new MutationObserver(onMut);
    st.mo.observe(el, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'class'] });
    st.settle = settle;
  }
  function unfit(el) {
    var st = fits && fits.get(el); if (!st) return;
    st.ro.disconnect(); st.mo.disconnect(); if (st.settle) st.settle(); fits.delete(el);
  }

  /* ═════════════════════════════ 2. FLIP lists ═════════════════════════════ */
  /* c: container selector, i: item selector (":scope > *" = direct children), ghostRemoved: also fade out items that were removed
     from the DOM (not just hidden). */
  var FLIP = [
    { c: '#admin-groups', i: '.admin-section', ghostRemoved: true },
    { c: '.granted-user-list, .ring-manage-list', i: ':scope > *', ghostRemoved: true },
    { c: '[data-fx-flip]', i: ':scope > *', ghostRemoved: false }
  ];
  var FLIP_ANY = FLIP.map(function (f) { return f.c; }).join(',');
  var snap = null;

  function visible(el) { return el.isConnected && el.getClientRects().length > 0; }
  function clipRectFor(c) {
    for (var p = c.parentElement; p; p = p.parentElement) {
      var o = getComputedStyle(p).overflowY;
      if (o !== 'visible') { var r = p.getBoundingClientRect(); return { t: r.top, l: r.left, b: r.bottom, r: r.right }; }
    }
    return { t: 0, l: 0, b: innerHeight, r: innerWidth };
  }
  function takeSnap() {
    var conts = document.querySelectorAll(FLIP_ANY);
    if (!conts.length) { snap = null; return; }
    var s = { t: performance.now(), groups: [] };
    FLIP.forEach(function (cfg) {
      var list = document.querySelectorAll(cfg.c);
      for (var k = 0; k < list.length; k++) {
        var c = list[k];
        if (!visible(c)) continue;
        var items = c.querySelectorAll(cfg.i), map = new Map(), vh = innerHeight;
        for (var n = 0; n < items.length; n++) {
          var it = items[n];
          if (!visible(it)) continue;
          var r = it.getBoundingClientRect();
          if (r.bottom < -400 || r.top > vh + 400) continue;                  // far off-screen: not worth animating
          map.set(it, { t: r.top, l: r.left, w: r.width, h: r.height });
        }
        s.groups.push({ cfg: cfg, c: c, map: map, clip: clipRectFor(c) });
      }
    });
    snap = s.groups.length ? s : null;
  }

  var flipRaf = 0;
  function runFlip() {
    flipRaf = 0;
    var s = snap; snap = null;
    if (!s || performance.now() - s.t > 600 || reduced() || resizing()) return;
    var ghosts = 0, enter = 0, moved = 0;
    s.groups.forEach(function (g) {
      if (!g.c.isConnected) return;
      var cur = g.c.querySelectorAll(g.cfg.i), now = new Set();
      var stag = 0;
      for (var n = 0; n < cur.length; n++) {
        var el = cur[n];
        if (!visible(el)) continue;
        now.add(el);
        var old = g.map.get(el), r = el.getBoundingClientRect();
        if (old) {
          var dx = old.l - r.left, dy = old.t - r.top;
          if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
            if (moved++ < 60) el.animate([{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'translate(0,0)' }],
              { duration: 620, easing: spring(0.72), composite: 'add' });
          }
        } else if (g.map.size && enter < 40 && r.bottom > -200 && r.top < innerHeight + 200) {   // newly shown (or newly added)
          enter++;
          el.animate([
            { opacity: 0, transform: 'translateY(22px) scale(.93)', filter: 'blur(7px)' },
            { opacity: 1, transform: 'none', filter: 'blur(0)' }
          ], { duration: 640, delay: Math.min(stag++ * 45, 360), easing: spring(0.66), fill: 'backwards' });
        }
      }
      g.map.forEach(function (old, el) {                                      // visible before, gone now
        if (now.has(el) || ghosts >= 28) return;
        if (!el.isConnected || !visible(el)) {
          if (!el.isConnected && !g.cfg.ghostRemoved) return;
          ghosts++; ghostOut(el, old, g.clip);
        }
      });
    });
  }
  function ghostOut(el, o, clip) {
    var gh;
    try { gh = el.cloneNode(true); } catch (e) { return; }
    gh.removeAttribute('id'); gh.hidden = false; gh.removeAttribute('hidden');
    var ids = gh.querySelectorAll('[id]'); for (var i = 0; i < ids.length; i++) ids[i].removeAttribute('id');
    gh.setAttribute('aria-hidden', 'true'); gh.inert = true;
    var cs = gh.style;
    cs.position = 'fixed'; cs.top = o.t + 'px'; cs.left = o.l + 'px'; cs.width = o.w + 'px'; cs.height = o.h + 'px';
    cs.margin = '0'; cs.pointerEvents = 'none'; cs.zIndex = '2147482000'; cs.boxSizing = 'border-box'; cs.overflow = 'hidden';
    var ct = Math.max(0, clip.t - o.t), cb = Math.max(0, o.t + o.h - clip.b), cl = Math.max(0, clip.l - o.l), cr = Math.max(0, o.l + o.w - clip.r);
    cs.clipPath = 'inset(' + ct + 'px ' + cr + 'px ' + cb + 'px ' + cl + 'px)';
    document.body.appendChild(gh);
    var a = gh.animate([
      { opacity: 1, transform: 'none', filter: 'blur(0)' },
      { opacity: 0, transform: 'scale(.9) translateY(-14px)', filter: 'blur(6px)' }
    ], { duration: 300, easing: 'cubic-bezier(0.5, 0, 0.9, 0.4)', fill: 'forwards' });
    a.onfinish = a.oncancel = function () { if (gh.parentNode) gh.parentNode.removeChild(gh); };
  }
  function queueFlip() { if (snap && !flipRaf) flipRaf = requestAnimationFrame(runFlip); }

  /* A user action snapshots positions *before* the page's own handler reshuffles the list (capture phase runs first);
     the first DOM change that follows plays the FLIP in the next frame, before it is painted. */
  ['click', 'input', 'change', 'keydown', 'submit'].forEach(function (ev) {
    document.addEventListener(ev, function () { if (!reduced()) takeSnap(); }, true);
  });

  function flip(container) {                    // opt-in for scripts: SealFx.flip(el) animates its direct children
    container.setAttribute('data-fx-flip', '');
  }

  /* ═════════════════════════════ discovery ═════════════════════════════ */
  function scan(root) {
    if (!root || root.nodeType !== 1) return;
    if (root.matches && root.matches(FIT_SEL)) fit(root);
    if (root.querySelectorAll) { var l = root.querySelectorAll(FIT_SEL); for (var i = 0; i < l.length; i++) fit(l[i]); }
  }
  /* ═════════════ 3. one-shot entrances (modals, sub-tabs) ═════════════
     These used to be CSS animations on :not(.hidden) / .active, which some browsers can restart when something inside
     (focusing or typing in a field, autofill) triggers a style update. Web Animations only run when we start them,
     i.e. exactly when the class that shows the element is added. */
  var OVERLAY = '.modal-overlay,.mod-modal-overlay,.poll-modal-overlay';
  function playOpen(ov) {
    if (reduced()) return;
    ov.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 380, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
    var kids = ov.children;
    for (var i = 0; i < kids.length; i++) {
      var k = kids[i];
      if (ov.classList.contains('modal-overlay') && !/(^|\s)(modal|mod-modal|settings-modal)(\s|$)/.test(k.className)) continue;
      k.animate([
        { opacity: 0, transform: 'translateY(56px) scale(.86) rotateX(10deg)', filter: 'blur(10px)', offset: 0 },
        { opacity: 1, filter: 'none', offset: .35 },
        { opacity: 1, transform: 'none', filter: 'none', offset: 1 }
      ], { duration: 800, easing: spring(0.6) });
    }
  }
  function playTab(t) {
    if (reduced()) return;
    t.animate([
      { opacity: 0, transform: 'translateX(26px) scale(.985)', filter: 'blur(5px)' },
      { opacity: 1, transform: 'none', filter: 'none' }
    ], { duration: 600, easing: spring(0.7) });
  }
  function onClassChange(rec) {
    var t = rec.target, was = ' ' + (rec.oldValue || '') + ' ', now = performance.now();
    if (rec.attributeName !== 'class' || t.nodeType !== 1) return;
    if (t.__fxAt && now - t.__fxAt < 60) return;           // several class writes in one handler = one entrance

    if (t.matches(OVERLAY)) { if (was.indexOf(' hidden ') >= 0 && !t.classList.contains('hidden')) { t.__fxAt = now; playOpen(t); } }
    else if (t.matches('.tab-content')) { if (was.indexOf(' active ') < 0 && t.classList.contains('active') && t.getClientRects().length) { t.__fxAt = now; playTab(t); } }
  }

  var pending = [], scanRaf = 0;
  function flushScan() { scanRaf = 0; var p = pending; pending = []; p.forEach(scan); }
  try {
    new MutationObserver(function (muts) {
      var touched = false;
      for (var m = 0; m < muts.length; m++) {
        var rec = muts[m];
        if (rec.type === 'attributes') onClassChange(rec);
        if (rec.type === 'childList') {
          for (var i = 0; i < rec.addedNodes.length; i++) if (rec.addedNodes[i].nodeType === 1) { pending.push(rec.addedNodes[i]); touched = true; }
        }
      }
      if (touched && !scanRaf) scanRaf = requestAnimationFrame(flushScan);
      if (snap) queueFlip();
    }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['hidden', 'class'] });
  } catch (e) { /* ignore */ }

  function boot() { scan(document.body); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  window.SealFx = { reduced: reduced, spring: spring, fit: fit, unfit: unfit, flip: flip, smooth: SMOOTH };
})();

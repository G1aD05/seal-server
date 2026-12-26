/* Seal motion helpers: animate the auth modal's height when switching Sign In / Register
   (instead of snapping), and fade/scale it out on close. Wraps the page's own functions. */
(function () {
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var openedAt = 0;
  function wrap(name, make) { var orig = window[name]; if (typeof orig === 'function' && !orig.__sm) { var w = make(orig); w.__sm = true; window[name] = w; } }

  wrap('openAuth', function (orig) { return function () { openedAt = Date.now(); return orig.apply(this, arguments); }; });

  // (switching Sign In / Register changes the modal's height: seal-fx.js glides it, so nothing to do here)

  wrap('closeAuth', function (orig) {
    return function () {
      var ov = document.getElementById('auth-overlay'), self = this, args = arguments;
      if (reduce || !ov || ov.classList.contains('hidden') || ov.classList.contains('sm-closing')) return orig.apply(self, args);
      ov.classList.add('sm-closing');
      setTimeout(function () { ov.classList.remove('sm-closing'); orig.apply(self, args); }, 160);
    };
  });

  /* ───────── scroll reveal ─────────
     Cards fade/rise in as they come into view, and ones that appear later (loaded from the API, switched tabs)
     animate in too. Only touches elements below the fold; nothing is hidden when reduced motion is on or
     IntersectionObserver is missing. The CSS lives in seal-anim.css (.sm-pre / .sm-in). */
  if (reduce || !('IntersectionObserver' in window)) return;
  var SEL = '.game-card,.tool-card,.shop-item,.sg-card,.feature-card,.mkt-card,.wl-card,.trend-card,.profile-card,.shop-section-title,.t7-spotlight-card,.home-section,.page-section,.ring-studio-panel,.customize-panel,.wl-panel,.add-panel,.pager';
  var seen = typeof WeakSet === 'function' ? new WeakSet() : null, ready = false, queue = [], raf = 0;
  var io = new IntersectionObserver(function (entries) {
    var n = 0;
    entries.forEach(function (en) {
      if (!en.isIntersecting) return;
      var el = en.target; io.unobserve(el);
      el.style.setProperty('--sm-d', Math.min(n++ * 55, 330) + 'ms');
      el.classList.remove('sm-pre'); el.classList.add('sm-in');
      setTimeout(function () { el.classList.remove('sm-in'); el.style.removeProperty('--sm-d'); }, 1100);
    });
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.06 });

  function consider(el) {
    if (!el || el.nodeType !== 1 || (seen && seen.has(el))) return;
    if (seen) seen.add(el);
    var r = el.getBoundingClientRect(), vh = window.innerHeight || 800;
    if (!r.width && !r.height) { el.classList.add('sm-pre'); io.observe(el); return; }   // hidden for now: reveal when shown
    if (r.top > vh * 0.92) { el.classList.add('sm-pre'); io.observe(el); }               // below the fold: wait for it
    else if (ready) { el.classList.add('sm-in'); setTimeout(function () { el.classList.remove('sm-in'); }, 1100); }   // appeared on screen after load
  }
  function scan(root) {
    if (!root || root.nodeType !== 1) return;
    if (root.matches && root.matches(SEL)) consider(root);
    if (root.querySelectorAll) { var l = root.querySelectorAll(SEL); for (var i = 0; i < l.length; i++) consider(l[i]); }
  }
  function flush() { raf = 0; var q = queue; queue = []; q.forEach(scan); }
  try {
    new MutationObserver(function (muts) {
      muts.forEach(function (m) { for (var i = 0; i < m.addedNodes.length; i++) if (m.addedNodes[i].nodeType === 1) queue.push(m.addedNodes[i]); });
      if (queue.length && !raf) raf = requestAnimationFrame(flush);
    }).observe(document.documentElement, { childList: true, subtree: true });
  } catch (e) { /* ignore */ }

  // start once the page is there and the loading screen is gone, so entrances aren't played behind it
  function start() { scan(document.body); setTimeout(function () { ready = true; }, 700); }
  function whenLoaderGone(cb) {
    var L = document.getElementById('seal-loader');
    if (!L || L.style.display === 'none' || L.classList.contains('sl-out')) return cb();
    var done = false, fin = function () { if (done) return; done = true; mo.disconnect(); cb(); };
    var mo = new MutationObserver(function () { if (L.style.display === 'none' || L.classList.contains('sl-out')) fin(); });
    mo.observe(L, { attributes: true, attributeFilter: ['class', 'style'] });
    setTimeout(fin, 9000);
  }
  function boot() { scan(document.body); whenLoaderGone(function () { ready = false; start(); }); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();

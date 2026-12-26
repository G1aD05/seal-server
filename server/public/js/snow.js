/* Christmas theme snow: dot flakes fall and settle on the tops of boxes. Drag across settled snow to
 * roll a snowball, lift it to carry it, drop one onto another and a face appears that watches the cursor.
 * Everything is drawn on one canvas that ignores the pointer, so the page under it keeps working. */
(function () {
  'use strict';
  var BOXES = '.game-card,.tool-card,.shop-item,.feature-card,.sg-card,.trend-card,.wl-card,.mkt-card,.sl-card,' +
    '.t7-spotlight-card,.profile-card,.add-panel,.ring-studio-panel,.customize-panel,.wl-panel,.shop-balance,' +
    '.mkt-stat,.sg-form,.search-box,.hero-search,.btn-cta,.btn-cta-secondary,.dc-input-row,.page-main input[type="text"],' +
    '.page-main textarea,.modal,.mod-modal,.settings-modal';
  var MIN_R = 7, MAX_R = 56, BIN = 4, DEEP = 18, FLOOR_DEEP = 26, GROW = 0.7, MAX_BALLS = 14;
  var canvas, ctx, raf = 0, last = 0, scanAt = 0, spawnDue = 0, running = false, still = false;
  var surfaces = [], known = new Map(), falling = [], balls = [], held = null, pending = null;
  var mouse = { x: innerWidth / 2, y: innerHeight / 3 };

  function rand(a, b) { return a + Math.random() * (b - a); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  /* ---- surfaces: the floor plus the top edge of every visible box ---- */
  var floor = { el: null, pile: [], left: 0, right: 0, top: 0 };
  function scan() {
    var modal = document.querySelector('.modal-overlay:not(.hidden),.mod-modal-overlay:not(.hidden),.poll-modal-overlay:not(.hidden)');
    var found = [floor];
    (modal || document).querySelectorAll(BOXES).forEach(function (el) {
      var s = known.get(el);
      if (!s) {
        s = { el: el, pile: [] };
        known.set(el, s);
        fit(s, el.offsetWidth);
        // a thin uneven layer so there is something to roll straight away
        var p = rand(0, 6);
        for (var i = 0; i < s.pile.length; i++) s.pile[i] = Math.max(0, 3.5 + 1.8 * Math.sin(i / 5 + p) + rand(-0.8, 0.8)) * Math.min(1, (i + 1) / 4, (s.pile.length - i) / 4);
      }
      found.push(s);
    });
    known.forEach(function (s, el) { if (!el.isConnected) known.delete(el); });
    surfaces = found;
  }
  function measure() {
    var header = document.querySelector('.site-header');
    var minTop = header ? header.getBoundingClientRect().bottom : 0;
    floor.left = 0; floor.right = innerWidth; floor.top = innerHeight - 3;
    surfaces.forEach(function (s) {
      if (!s.el) { s.on = true; fit(s, innerWidth); return; }
      var r = s.el.getBoundingClientRect();
      s.left = r.left; s.right = r.right; s.top = r.top;
      fit(s, r.width);
      s.on = r.width > 30 && r.height > 0 && r.top < innerHeight && (r.top > minTop || !!s.el.closest('.modal,.mod-modal,.settings-modal'));
    });
  }
  /* ---- piles: one snow depth per BIN-wide column along each surface ---- */
  function fit(s, width) {
    var n = Math.max(1, Math.ceil(width / BIN)), old = s.pile;
    if (old.length === n) return;
    s.pile = [];
    for (var i = 0; i < n; i++) s.pile.push(old.length ? old[Math.floor(i * old.length / n)] : 0);
  }
  /* drop a flake's worth of snow at column i; it slides downhill so piles form soft slopes, not spikes */
  function settle(s, i) {
    var p = s.pile, n = p.length, max = s.el ? DEEP : FLOOR_DEEP;
    for (var k = -2; k <= 2; k++) {
      var j = i + k;
      if (j < 0 || j >= n) continue;
      for (var hop = 0; hop < 8; hop++) {
        // the ends of a box hold less, so the pile rounds off over the edge
        var l = j > 0 ? p[j - 1] : p[j] - 2.5, r = j < n - 1 ? p[j + 1] : p[j] - 2.5;
        if (p[j] - Math.min(l, r) <= 2) break;
        var next = l < r ? j - 1 : j + 1;
        if (next < 0 || next >= n) break;
        j = next;
      }
      p[j] = Math.min(max, p[j] + (k === 0 ? 1.4 : Math.abs(k) === 1 ? 0.9 : 0.4));
    }
  }
  function column(s, x) { return clamp(Math.floor((x - s.left) / (s.right - s.left) * s.pile.length), 0, s.pile.length - 1); }
  function depth(s, x, reach) {
    var most = 0;
    for (var i = column(s, x - reach), end = column(s, x + reach); i <= end; i++) most = Math.max(most, s.pile[i]);
    return most;
  }

  /* ---- lumpy outlines ---- */
  function shape() { return [rand(0, 6), rand(0, 6), rand(0, 6)]; }
  function bump(sh, a) { return 1 + 0.065 * Math.sin(3 * a + sh[0]) + 0.045 * Math.sin(5 * a + sh[1]) + 0.022 * Math.sin(9 * a + sh[2]); }
  function headY(b) { return b.y - b.r * 0.92 - b.head * 0.7; }

  /* ---- balls ---- */
  function rest(b, s, x) { b.on = s; b.u = (x - s.left) / (s.right - s.left); b.x = x; b.y = s.top - b.r; b.vy = 0; }
  function collect(b) {
    var s = b.on;
    if (!s) return;
    var taken = 0;
    for (var i = column(s, b.x - b.r * 0.8), end = column(s, b.x + b.r * 0.8); i <= end; i++) {
      taken += s.pile[i] * BIN;
      s.pile[i] = 0;
    }
    if (b.r < MAX_R) b.r = Math.min(MAX_R, Math.sqrt(b.r * b.r + taken * GROW));
    b.y = s.top - b.r;
  }
  /* both balls keep their own size and shape; the top one just gets a face */
  function stack(top, base) {
    base.head = top.r; base.headShape = top.shape; base.headSpin = top.spin;
    balls.splice(balls.indexOf(top), 1);
  }
  function step(b, dt) {
    if (b === held) return;
    if (b.on) {
      var s = b.on;
      if (!s.on || (s.el && !s.el.isConnected)) {
        // scrolled out of sight: ride along with the box; removed from the page: fall
        if (s.el && s.el.isConnected) { var r = s.el.getBoundingClientRect(); b.x = r.left + b.u * r.width; b.y = r.top - b.r; return; }
        b.on = null;
      } else { b.x = s.left + b.u * (s.right - s.left); b.y = s.top - b.r; return; }
    }
    var was = b.y + b.r;
    b.vy = Math.min(900, b.vy + 1400 * dt);
    b.y += b.vy * dt;
    var bottom = b.y + b.r;
    if (!b.head) {
      for (var i = 0; i < balls.length; i++) {
        var o = balls[i];
        if (o === b || o === held || o.head || !o.on) continue;
        if (Math.abs(o.x - b.x) < (o.r + b.r) * 0.7 && was <= o.y && bottom >= o.y - o.r) { stack(b, o); return; }
      }
    }
    var hit = null;
    surfaces.forEach(function (t) {
      if (t.on && b.x >= t.left && b.x <= t.right && was <= t.top + 6 && bottom >= t.top && (!hit || t.top < hit.top)) hit = t;
    });
    if (hit) rest(b, hit, b.x);
    else if (bottom >= floor.top) rest(b, floor, clamp(b.x, b.r, innerWidth - b.r));
  }

  /* ---- the mouse ---- */
  function ballAt(x, y) {
    for (var i = balls.length - 1; i >= 0; i--) {
      var b = balls[i];
      if (Math.hypot(x - b.x, y - b.y) <= b.r + 6) return b;
      if (b.head && Math.hypot(x - b.x, y - headY(b)) <= b.head + 6) return b;
    }
    return null;
  }
  function snowAt(x, y) {
    for (var i = 0; i < surfaces.length; i++) {
      var s = surfaces[i];
      if (!s.on || y > s.top + 8 || x < s.left || x > s.right) continue;
      var deep = depth(s, x, 14);
      if (deep > 1 && y >= s.top - deep - 12) return s;
    }
    return null;
  }
  function drag(x, y) {
    var b = held, under = null;
    // close to the top of a box: the ball rolls along it. Anywhere else: it is being carried.
    if (!b.head) surfaces.forEach(function (s) {
      if (s.on && x >= s.left && x <= s.right && y > s.top - b.r * 2 - 18 && y < s.top + 16 && (!under || Math.abs(y - s.top) < Math.abs(y - under.top))) under = s;
    });
    if (under) {
      var from = b.on === under ? b.x : x;
      b.spin += (x - from) / b.r;
      var steps = Math.max(1, Math.ceil(Math.abs(x - from) / 6));
      for (var i = 1; i <= steps; i++) { rest(b, under, from + (x - from) * i / steps); collect(b); }
      b.u = (b.x - under.left) / (under.right - under.left);
    } else { b.on = null; b.vy = 0; b.x = x; b.y = y; }
  }
  function down(e) {
    if (e.button > 0 || e.target.closest && e.target.closest('input,textarea,select') && !ballAt(e.clientX, e.clientY)) return;
    var ball = ballAt(e.clientX, e.clientY), s = ball ? null : snowAt(e.clientX, e.clientY);
    if (!ball && !s) return;
    pending = { x: e.clientX, y: e.clientY, ball: ball, s: s };
    if (ball) e.stopPropagation();
    e.preventDefault(); // no text selection or link dragging while rolling
  }
  function move(e) {
    mouse.x = e.clientX; mouse.y = e.clientY;
    if (pending && !held && Math.hypot(e.clientX - pending.x, e.clientY - pending.y) > 4) {
      held = pending.ball;
      if (!held) {
        held = { x: pending.x, y: pending.s.top - MIN_R, r: MIN_R, head: 0, vy: 0, spin: 0, shape: shape(), on: pending.s };
        balls.push(held);
        if (balls.length > MAX_BALLS) balls.shift();
      }
      document.documentElement.style.cursor = 'grabbing';
    }
    if (held) { e.preventDefault(); drag(e.clientX, e.clientY); if (still) draw(); }
  }
  function up() {
    if (held) {
      // a drag that moved snow must not also click the link underneath
      var eat = function (ev) { ev.stopPropagation(); ev.preventDefault(); };
      addEventListener('click', eat, true);
      setTimeout(function () { removeEventListener('click', eat, true); }, 50);
      document.documentElement.style.cursor = '';
    }
    held = null; pending = null;
  }
  function touch(e) { var t = e.touches[0]; if (t && (ballAt(t.clientX, t.clientY) || snowAt(t.clientX, t.clientY))) e.preventDefault(); }
  function noDrag(e) { if (pending || held) e.preventDefault(); }

  /* ---- drawing ---- */
  function circle(x, y, r, fill) { ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }
  function lump(x, y, r, sh, spin) {
    ctx.beginPath();
    for (var i = 0; i < 40; i++) {
      var a = i / 40 * Math.PI * 2, d = r * bump(sh, a - spin);
      ctx[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * d, y + Math.sin(a) * d);
    }
    ctx.closePath();
    var g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.2, x, y, r * 1.1);
    g.addColorStop(0, '#fff'); g.addColorStop(1, '#d3d9e3');
    ctx.fillStyle = g; ctx.fill();
    // packed clumps that turn with the ball, so you can see it rolling
    for (var k = 0; k < 6; k++) {
      var t = spin + sh[k % 3] + k * 1.9, q = r * (0.25 + 0.1 * (k % 5));
      circle(x + Math.cos(t) * q, y + Math.sin(t) * q, r * (0.07 + 0.02 * (k % 3)), 'rgba(176,186,204,0.2)');
    }
  }
  function snowman(b) {
    var x = b.x, h = b.head, hy = headY(b);
    lump(x, b.y, b.r, b.shape, b.spin);
    lump(x, hy, h, b.headShape, b.headSpin);
    // the face slides toward the cursor, and the carrot points at it
    var dx = mouse.x - x, dy = mouse.y - hy, len = Math.hypot(dx, dy) || 1, pull = Math.min(1, len / (h * 5));
    var lx = dx / len * pull, ly = dy / len * pull;
    var fx = x + lx * h * 0.4, fy = hy + ly * h * 0.32;
    circle(fx - h * 0.34, fy - h * 0.2, Math.max(1.6, h * 0.11), '#2b2b2e');
    circle(fx + h * 0.34, fy - h * 0.2, Math.max(1.6, h * 0.11), '#2b2b2e');
    var ny = fy + h * 0.12, a = Math.atan2(ly, lx), n = h * (0.3 + 0.5 * pull), w = h * 0.13;
    ctx.fillStyle = '#e0754f'; ctx.beginPath();
    ctx.moveTo(fx - Math.sin(a) * w, ny + Math.cos(a) * w);
    ctx.lineTo(fx + Math.cos(a) * n, ny + Math.sin(a) * n);
    ctx.lineTo(fx + Math.sin(a) * w, ny - Math.cos(a) * w);
    ctx.fill();
    circle(fx, ny, w, '#e0754f');
  }
  function mound(s) {
    var p = s.pile, w = (s.right - s.left) / p.length, base = s.el ? s.top + 1.5 : innerHeight;
    var sit = s.top;
    for (var i = 0; i < p.length;) {
      if (p[i] < 0.3) { i++; continue; }
      var j = i;
      while (j < p.length && p[j] >= 0.3) j++;
      ctx.beginPath();
      ctx.moveTo(s.left + i * w, base);
      ctx.lineTo(s.left + i * w, sit);
      for (var k = i; k < j; k++) {
        var x = s.left + (k + 0.5) * w, y = sit - p[k];
        var nx = k + 1 < j ? x + w / 2 : s.left + j * w, ny = k + 1 < j ? sit - (p[k] + p[k + 1]) / 2 : sit;
        ctx.quadraticCurveTo(x, y, nx, ny);
      }
      ctx.lineTo(s.left + j * w, base);
      ctx.closePath();
      ctx.fillStyle = '#e9edf4';
      ctx.fill();
      i = j;
    }
  }
  function draw() {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    surfaces.forEach(function (s) { if (s.on) mound(s); });
    falling.forEach(function (f) { circle(f.x, f.y, f.r, 'rgba(232,237,245,0.8)'); });
    balls.forEach(function (b) { if (b.head) snowman(b); else lump(b.x, b.y, b.r, b.shape, b.spin); });
  }

  function frame(t) {
    if (!running) return;
    var dt = Math.min(0.05, (t - last) / 1000 || 0);
    last = t;
    if (t > scanAt) { scan(); scanAt = t + 700; }
    measure();
    if (!still) {
      for (spawnDue += dt * innerWidth / 35; spawnDue >= 1; spawnDue--) falling.push({ x: rand(0, innerWidth), y: -4, r: rand(1.2, 2.6), v: rand(35, 75), p: rand(0, 6) });
      for (var i = falling.length - 1; i >= 0; i--) {
        var f = falling[i], was = f.y;
        f.y += f.v * dt;
        f.x += Math.sin(t / 900 + f.p) * 12 * dt;
        for (var j = 0; j < surfaces.length; j++) {
          var s = surfaces[j];
          // about half the flakes drift past a box, so ones lower down the page get snow too
          if (!s.on || was > s.top || f.y < s.top || f.x < s.left || f.x > s.right || (s.el && Math.random() < 0.5)) continue;
          // snow doesn't fall through a ball that is sitting there
          if (!balls.some(function (b) { return b.on === s && Math.abs(b.x - f.x) < b.r; })) settle(s, column(s, f.x));
          f.y = Infinity;
          break;
        }
        if (f.y > innerHeight) falling.splice(i, 1);
      }
    }
    balls.slice().forEach(function (b) { if (balls.indexOf(b) !== -1) step(b, dt); });
    draw();
    raf = requestAnimationFrame(frame);
  }
  function resize() {
    var d = window.devicePixelRatio || 1;
    canvas.width = innerWidth * d; canvas.height = innerHeight * d;
    ctx.setTransform(d, 0, 0, d, 0, 0);
  }
  var LISTEN = [['pointerdown', down, true], ['pointermove', move, false], ['pointerup', up, true], ['pointercancel', up, true],
    ['touchstart', touch, { passive: false, capture: true }], ['dragstart', noDrag, true], ['resize', resize, false]];

  window.SealSnow = {
    start: function () {
      if (running) return;
      running = true;
      still = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      canvas = document.createElement('canvas');
      canvas.id = 'seal-snow';
      canvas.setAttribute('aria-hidden', 'true');
      canvas.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:1400';
      document.body.appendChild(canvas);
      ctx = canvas.getContext('2d');
      resize();
      LISTEN.forEach(function (l) { window.addEventListener(l[0], l[1], l[2]); });
      scanAt = 0; last = 0;
      raf = requestAnimationFrame(frame);
    },
    stop: function () {
      if (!running) return;
      running = false;
      cancelAnimationFrame(raf);
      LISTEN.forEach(function (l) { window.removeEventListener(l[0], l[1], l[2]); });
      canvas.remove();
      surfaces = []; known.clear(); falling = []; balls = []; held = pending = null; floor.pile = [];
      document.documentElement.style.cursor = '';
    },
    // read-only peek, used by tests
    state: function () { return { balls: balls, surfaces: surfaces }; }
  };
})();

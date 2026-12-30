// Personal colour themes. Loaded in <head> so the page never flashes the default first.
// A site-wide theme (data-site-theme) still wins over a personal one.
window.SealThemes = (() => {
  const KEY = 'seal.palette';
  // bg, surface, raised, border, text, muted, main accent, second accent
  const THEMES = {
    severe: { name: 'Severe' },
    ocean:  { name: 'Ocean',  c: ['#08121a', '#0f1e29', '#1a303f', '#2d4c60', '#e6fbff', '#98b9c6', '#63d4e8', '#6f9cf5'] },
    forest: { name: 'Forest', c: ['#0a120d', '#122019', '#1e3227', '#345241', '#f1f8e4', '#a5bca8', '#9bdc7c', '#e6c86e'] },
    sunset: { name: 'Sunset', c: ['#140b0a', '#211311', '#341f1b', '#573329', '#fff1e0', '#c9a899', '#ff9d6c', '#f46d8f'] },
    mono:   { name: 'Mono',   c: ['#0c0c0d', '#161618', '#242427', '#424247', '#f4f4f5', '#a7a7ad', '#e4e4e7', '#8f8f97'] },
    // Shop themes: `fx` is the effect, `shop` marks them as something to buy
    matrix:  { name: 'Matrix',     shop: true, fx: 'binary',  c: ['#020a04', '#07140a', '#0d2313', '#1c4a28', '#d2ffdc', '#79b88a', '#35ff6b', '#12b84a'] },
    space:   { name: 'Deep Space', shop: true, fx: 'stars',   c: ['#06061a', '#0d0d28', '#17173d', '#2e2e68', '#eeeaff', '#a5a0cc', '#a99bff', '#62c8ff'] },
    blossom: { name: 'Blossom',    shop: true, fx: 'petals',  c: ['#170c12', '#24131c', '#38202c', '#60364b', '#fff0f5', '#d3a9ba', '#ff9ec4', '#ffc9a8'] },
    abyss:   { name: 'Abyss',      shop: true, fx: 'bubbles', c: ['#031218', '#072029', '#0d3340', '#1a586b', '#e0fbff', '#8ebcc5', '#4fe0d0', '#4aa8ff'] },
    embers:  { name: 'Embers',     shop: true, fx: 'embers',  c: ['#120806', '#1f0e0a', '#341710', '#5c2a1a', '#fff0e2', '#caa08c', '#ff8a3d', '#ff4d4d'] },
    terminal: { name: 'Terminal',   shop: true, c: ['#0b0802', '#141004', '#221b07', '#5a4610', '#ffd98a', '#c49a45', '#ffb000', '#ff7a00'] },
    arcade:   { name: 'Arcade',     shop: true, fx: 'pixels', c: ['#0b0630', '#140c45', '#22156a', '#4a32c4', '#ffffff', '#b7aef5', '#ffe234', '#ff2fb3'] },
    paper:    { name: 'Sketchbook', shop: true, light: true,  c: ['#fbf7ec', '#fffdf6', '#efe8d6', '#4b5468', '#232838', '#565e74', '#2f5fd0', '#d8483e'] },
    vapor:    { name: 'Vaporwave',  shop: true, c: ['#1a0b33', '#26114a', '#371a66', '#6d37a8', '#fdf0ff', '#c9a6e8', '#ff71ce', '#01cdfe'] },
    storm:    { name: 'Thunderstorm', shop: true, fx: 'rain', c: ['#0b0f16', '#141a25', '#202a3a', '#3b4b66', '#e8eefb', '#97a6c0', '#8fb4ff', '#c9d6f5'] }
  };
  const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(',');

  const MONO = 'ui-monospace, Menlo, Consolas, monospace';
  const HAND = '"Bradley Hand", "Segoe Print", "Comic Sans MS", cursive';
  const fonts = (P, f) => `${P} { --font-display: ${f}; --font-serif: ${f}; --font-mono: ${f}; }
    ${P} body, ${P} body :is(h1,h2,h3,h4,p,a,span,div,button,input,textarea,select,label) { font-family: ${f} !important; }`;
  const square = P => `${P} body *:not([class*="avatar"]):not([class*="-av"]):not([class*="dot"]) { border-radius: 0 !important; }`;
  const overlay = (P, rules) => `${P} body::after { content: ""; position: fixed; inset: 0; pointer-events: none; z-index: 899; ${rules} }`;
  const LOOKS = {
    terminal: P => fonts(P, MONO) + square(P) + overlay(P, 'background: repeating-linear-gradient(transparent 0 2px, rgba(0,0,0,.28) 2px 4px);') +
      `${P} body { text-shadow: 0 0 6px rgba(255,176,0,.45); }`,
    arcade: P => fonts(P, MONO) + square(P) + overlay(P, 'background: linear-gradient(rgba(255,255,255,.05) 1px, transparent 1px) 0 0/8px 8px, linear-gradient(90deg, rgba(255,255,255,.05) 1px, transparent 1px) 0 0/8px 8px;') +
      `${P} body :is(h1,h2,h3) { text-transform: uppercase; font-style: normal !important; text-shadow: 4px 4px 0 #ff2fb3; }
       ${P} body button:not(.game-cell) { text-transform: uppercase; border-width: 3px !important; }`,
    paper: P => `${P} :is(.logo, .brand, [class*="logo"], [class*="brand"]) { filter: brightness(.55) saturate(1.4); }` + fonts(P, HAND) + overlay(P, 'mix-blend-mode: multiply; background: repeating-linear-gradient(transparent 0 27px, rgba(47,95,208,.18) 27px 28px);') +
      `${P} body :is(button, input, textarea, .shop-item, .game-card, .tool-card, .modal) { border: 2px dashed #4b5468 !important; box-shadow: none !important; }
       ${P} body :is(.shop-item, .game-card, .tool-card):nth-child(odd) { rotate: -.6deg; }
       ${P} body :is(.shop-item, .game-card, .tool-card):nth-child(even) { rotate: .6deg; }`,
    vapor: P => overlay(P, 'top: 62%; opacity: .35; background: linear-gradient(90deg, #01cdfe 2px, transparent 2px) 50% 0/60px 100%, linear-gradient(#ff71ce 2px, transparent 2px) 0 0/100% 32px; transform: perspective(300px) rotateX(55deg) scale(1.8); transform-origin: top;') +
      `${P} body :is(h1,h2) { letter-spacing: .08em; text-shadow: 3px 0 #01cdfe, -3px 0 #ff71ce; }`,
    storm: P => overlay(P, 'background: #dfe9ff; opacity: 0; animation: storm-flash 11s linear infinite;') +
      `@keyframes storm-flash { 0%, 91%, 93%, 95%, 100% { opacity: 0; } 92% { opacity: .18; } 94% { opacity: .1; } }
       @media (prefers-reduced-motion: reduce) { ${P} body::after { animation: none !important; } }`
  };

  const css = Object.entries(THEMES).filter(([, t]) => t.c).map(([id, t]) => {
    const [bg, surface, raised, border, text, muted, a, b] = t.c;
    const P = `:root:root:root:root:root[data-palette="${id}"]:not([data-site-theme])`;
    return (LOOKS[id] ? LOOKS[id](P) : '') + `${P} {
      color-scheme: ${t.light ? 'light' : 'dark'};
      --sv-cream: ${text}; --sv-pink: ${a}; --sv-lilac: ${b};
      --bg: ${bg}; --bg-2: ${surface}; --bg-3: ${raised}; --bg-4: ${border}; --surface: ${surface}; --field-bg: ${surface};
      --border: ${raised}; --border-2: ${border}; --surf-edge: ${border};
      --text: ${text}; --text-2: ${muted}; --text-3: ${muted};
      --accent: ${a}; --accent-2: ${a}; --accent-dim: ${border}; --accent-glow: rgba(${rgb(a)},.28);
      --on-accent: ${bg}; --ink: ${bg}; --link: ${a}; --pop: ${b}; --info: ${b};
      --cf-orange: ${a}; --cf-orange-2: ${a}; --cf-orange-dim: rgba(${rgb(a)},.18); --warm: ${a};
      --shadow-xs: 2px 2px 0 rgba(${rgb(b)},.3); --shadow-md: 4px 4px 0 rgba(${rgb(b)},.3); --shadow-lg: 8px 8px 0 rgba(${rgb(b)},.32);
      --btn-grad: ${a}; --btn-grad-hover: ${a}; --btn-edge: ${bg}; --btn-shadow: 3px 3px 0 ${b};
    }`;
  }).join('\n');
  const style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);

  const get = () => { try { const v = localStorage.getItem(KEY); return THEMES[v] ? v : 'severe'; } catch { return 'severe'; } };
  const apply = id => { document.documentElement.dataset.palette = id; effect(THEMES[id]); };

  // ── effects: a see-through canvas over the page that never catches clicks ──
  let canvas = null, frame = 0;
  function effect(theme) {
    cancelAnimationFrame(frame);
    canvas?.remove();
    canvas = null;
    // Not while playing a game, inside frames, or for people who asked for less motion.
    if (!theme.fx || window.top !== window || /\/play(\.html)?$/.test(location.pathname) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (!document.body) return addEventListener('DOMContentLoaded', () => apply(get()), { once: true });
    canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:900;opacity:.45';
    document.body.appendChild(canvas);
    const g = canvas.getContext('2d'), fx = theme.fx, [a, b] = theme.c.slice(6);
    const up = fx === 'binary' || fx === 'bubbles' || fx === 'embers' || fx === 'pixels';
    let w = 0, h = 0, bits = [], last = 0;
    const spawn = anywhere => {
      const size = Math.random();
      return { x: Math.random() * w, y: anywhere ? Math.random() * h : up ? h + 20 : -20, size,
        speed: fx === 'stars' ? 2 + size * 6 : fx === 'rain' ? 500 + size * 400 : 18 + size * 45, phase: Math.random() * 7,
        color: Math.random() < 0.6 ? a : b, char: Math.random() < 0.5 ? '0' : '1' };
    };
    function draw(now) {
      frame = requestAnimationFrame(draw);
      if (now - last < 32) return; // ~30 fps is plenty, and kinder to laptops
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (w !== innerWidth || h !== innerHeight) {
        w = canvas.width = innerWidth; h = canvas.height = innerHeight;
        bits = Array.from({ length: Math.min(90, Math.round(w * h / 14000)) }, () => spawn(true));
      }
      g.clearRect(0, 0, w, h);
      bits.forEach((p, i) => {
        p.y += (up ? -p.speed : p.speed) * dt;
        if (p.y < -30 || p.y > h + 30) p = bits[i] = spawn(false);
        const sway = ['binary', 'stars', 'rain', 'pixels'].includes(fx) ? 0 : Math.sin(now / 900 + p.phase) * 14;
        const x = p.x + sway;
        g.globalAlpha = fx === 'stars' ? 0.35 + 0.65 * Math.abs(Math.sin(now / 700 + p.phase)) : 0.4 + p.size * 0.6;
        g.fillStyle = g.strokeStyle = p.color;
        g.beginPath();
        if (fx === 'binary') {
          g.font = `700 ${11 + p.size * 11}px ui-monospace, Menlo, monospace`;
          g.fillText(p.char, x, p.y);
          if (Math.random() < 0.02) p.char = p.char === '0' ? '1' : '0';
        } else if (fx === 'rain') { g.moveTo(x, p.y); g.lineTo(x - 3, p.y + 12 + p.size * 14); g.lineWidth = 1.2; g.stroke(); }
        else if (fx === 'pixels') { const s = 4 + Math.round(p.size * 2) * 4; g.fillRect(x, p.y, s, s); }
        else if (fx === 'bubbles') { g.arc(x, p.y, 3 + p.size * 9, 0, 7); g.lineWidth = 1.5; g.stroke(); }
        else if (fx === 'petals') { g.ellipse(x, p.y, 4 + p.size * 5, 2 + p.size * 3, now / 800 + p.phase, 0, 7); g.fill(); }
        else { g.arc(x, p.y, 0.8 + p.size * (fx === 'embers' ? 2.6 : 1.6), 0, 7); g.fill(); }
      });
    }
    frame = requestAnimationFrame(draw);
  }

  // A shop theme only stays on if this account owns it. If the check can't be made (offline), leave it.
  addEventListener('load', async () => {
    const id = get();
    if (!THEMES[id].shop) return;
    try {
      const items = typeof API === 'undefined' ? null : await API.getShop();
      if (items && !items.some(i => i.kind === 'theme' && i.value === id && i.owned)) { set('severe'); }
    } catch {}
  });
  const set = id => { if (!THEMES[id]) return; try { localStorage.setItem(KEY, id); } catch {} apply(id); };
  apply(get());
  addEventListener('storage', e => { if (e.key === KEY) apply(get()); }); // other tabs follow along

  return { list: THEMES, get, set };
})();

// Animated username effects. Each player picks one in Edit Profile.
(() => {
  const FX = ['void', 'gold', 'holo', 'neon', 'ember', 'frost', 'toxic', 'glitch', 'retro'];
  const NAMES = '#user-label,.profile-name,.leaderboard-name,.chat-username,.dc-mem-name,.dc-pop-name,.dc-item-label,.guestbook-author';
  let map = {};

  // Texture clipped to the letters. Each one scrolls by exactly one tile, so the loop has no seam.
  const tex = (name, size, x, y, secs, glow) => `.nfx-${name}{background:url(/nfx/${name}.jpg) 0 0/${size}px ${size}px;-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;--x:${x * size}px;--y:${y * size}px;animation:nfx-flow ${secs}s linear infinite;filter:${glow}}`;
  const style = document.createElement('style');
  style.textContent = `
.nfx{display:inline-block;position:relative;font-weight:700;text-shadow:none}
${tex('void', 192, 1, 1, 24, 'drop-shadow(0 0 3px #a855f7) drop-shadow(0 0 9px #7c3aed)')}
${tex('gold', 64, 1, 0, 2.6, 'drop-shadow(0 0 4px #eab30899)')}
${tex('holo', 96, 1, 1, 4, 'drop-shadow(0 0 3px #ffffff66)')}
${tex('neon', 64, 1, 0, 2, 'drop-shadow(0 0 4px #d946ef) drop-shadow(0 0 8px #06b6d4)')}
${tex('ember', 64, 0, -1, 2.2, 'drop-shadow(0 -2px 5px #f97316cc)')}
${tex('frost', 80, 1, 1, 9, 'drop-shadow(0 0 5px #38bdf8aa)')}
${tex('toxic', 64, 1, -1, 5, 'drop-shadow(0 0 6px #84cc16)')}
${tex('glitch', 64, 0, 1, 1.4, 'drop-shadow(2px 0 #f0f) drop-shadow(-2px 0 #0ff)')}
.nfx-retro{background:url(/nfx/retro.png) 0 0/16px 16px;-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;--x:16px;--y:16px;animation:nfx-flow 1.2s steps(5) infinite;filter:brightness(1.35) drop-shadow(2px 2px 0 #333)}
.nfx-glitch{animation:nfx-flow 1.4s steps(9) infinite,nfx-jolt 2.2s steps(1) infinite}
.nfx-void::after,.nfx-gold::after,.nfx-frost::after{content:'✦';position:absolute;right:-.5em;top:-.4em;font-size:.6em;-webkit-text-fill-color:#e9d5ff;animation:nfx-twinkle 1.8s ease-in-out infinite;pointer-events:none}
.nfx-gold::after{-webkit-text-fill-color:#fde68a}.nfx-frost::after{-webkit-text-fill-color:#e0f2fe}
@keyframes nfx-flow{to{background-position:var(--x) var(--y)}}
@keyframes nfx-jolt{0%,100%{transform:none}88%{transform:translateX(2px)}94%{transform:translateX(-3px) skewX(-10deg)}}
@keyframes nfx-twinkle{0%,100%{opacity:0;transform:scale(.4)}50%{opacity:1;transform:scale(1) rotate(45deg)}}
.nfx-host{background:none!important;filter:none!important;animation:none!important;text-shadow:none!important}
.nfx-pick{display:flex;flex-wrap:wrap;gap:8px}
.nfx-pick button{background:#14101f;border:1px solid #ffffff22;border-radius:8px;padding:7px 12px;cursor:pointer;color:#ddd}
.nfx-pick button[aria-pressed=true]{border-color:#fff}
@media (prefers-reduced-motion:reduce){.nfx,.nfx::after{animation:none!important}}`;
  document.head.appendChild(style);

  // Wrap just the name text, so crowns and other icons beside it stay as they are.
  function paint(el) {
    let span = el.querySelector(':scope > .nfx');
    if (!span) {
      const text = [...el.childNodes].find(n => n.nodeType === 3 && n.textContent.trim());
      const fx = text && map[text.textContent.trim().toLowerCase()];
      if (!fx) return;
      span = document.createElement('span');
      text.replaceWith(span);
      span.appendChild(text);
    }
    const fx = map[span.textContent.trim().toLowerCase()];
    el.classList.toggle('nfx-host', !!fx); // switches off the admin look underneath
    const cls = fx ? `nfx nfx-${fx}` : 'nfx-off';
    if (span.className !== cls) span.className = cls;
  }
  const paintAll = () => document.querySelectorAll(NAMES).forEach(paint);

  async function load() {
    try {
      const res = await fetch('/api/name-effects');
      if (res.ok) { map = await res.json(); paintAll(); }
    } catch {}
  }

  function addPicker() {
    const panel = document.querySelector('#edit-profile-overlay .edit-options');
    if (!panel) return;
    const row = document.createElement('div');
    row.className = 'customize-row';
    row.innerHTML = '<label class="field-label">Name effect (saves when you tap it)</label><div class="nfx-pick"></div>';
    const box = row.lastChild;
    const mine = () => (typeof CURRENT_USER !== 'undefined' && CURRENT_USER) ? map[CURRENT_USER.username.toLowerCase()] || '' : '';
    const mark = () => box.childNodes.forEach(b => b.setAttribute('aria-pressed', b.dataset.fx === mine()));
    for (const fx of ['', ...FX]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.fx = fx;
      const label = document.createElement('span');
      label.textContent = fx ? fx[0].toUpperCase() + fx.slice(1) : 'None';
      if (fx) label.className = `nfx nfx-${fx}`;
      b.appendChild(label);
      b.onclick = async () => {
        const res = await fetch('/api/name-effects', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ effect: fx }) }).catch(() => null);
        if (!res || !res.ok) {
          const data = res ? await res.json().catch(() => ({})) : {};
          const msg = data.error || `Couldn’t save your name effect (${res ? 'error ' + res.status : 'no connection'}).`;
          return window.SealDialog ? window.SealDialog.alert(msg) : alert(msg);
        }
        await load(); mark();
      };
      box.appendChild(b);
    }
    panel.prepend(row);
    // CURRENT_USER arrives after page load, so mark the choice when the modal opens.
    new MutationObserver(mark).observe(document.getElementById('edit-profile-overlay'), { attributes: true });
  }

  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; paintAll(); });
  }).observe(document.body, { childList: true, subtree: true });
  addPicker();
  load();
  setInterval(load, 60000);
})();

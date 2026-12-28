// Decorated name effects sold in the Shop. name-fx.js sets the class; this adds the moving parts.
(() => {
  const FX = { royal: '♛', galaxy: '●', inferno: '•', sakura: '✿', storm: '⚡\uFE0E', lovestruck: '♥' };
  const grad = c => `background:linear-gradient(100deg,${c});background-size:200% 100%;-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;animation:dx-flow 3s linear infinite;`;
  const n = k => `.nfx-${k}>i`;
  const style = document.createElement('style');
  style.textContent = `
.nfx-royal{${grad('#b45309,#fde047,#fffbeb,#fde047,#b45309')}filter:drop-shadow(0 0 5px #f59e0b)}
.nfx-galaxy{${grad('#818cf8,#f0abfc,#38bdf8,#f0abfc,#818cf8')}filter:drop-shadow(0 0 6px #6366f1)}
.nfx-inferno{${grad('#dc2626,#fb923c,#fef08a,#fb923c,#dc2626')}filter:drop-shadow(0 -2px 6px #ea580c)}
.nfx-sakura{${grad('#f9a8d4,#fff1f2,#f472b6,#fff1f2,#f9a8d4')}filter:drop-shadow(0 0 5px #f472b6)}
.nfx-storm{${grad('#64748b,#e0f2fe,#38bdf8,#e0f2fe,#64748b')}animation:dx-flow 2s linear infinite,dx-flash 2.6s steps(1) infinite}
.nfx-lovestruck{${grad('#e11d48,#fda4af,#fb7185,#fda4af,#e11d48')}filter:drop-shadow(0 0 5px #fb7185)}
.nfx>i{position:absolute;font-style:normal;font-size:.55em;line-height:1;pointer-events:none;left:calc(var(--i) * 23% - 4%);top:0}
.nfx>i::before{-webkit-text-fill-color:var(--c);color:var(--c);content:var(--g)}
${n('royal')}{--c:#fde68a;--g:'✦';top:calc(var(--i) * 17% - 20%);animation:dx-twinkle 1.6s calc(var(--i) * -.33s) infinite}
${n('royal')}:first-child{--g:'♛';left:calc(50% - .5em);top:-.75em;font-size:.8em;animation:dx-bob 2s ease-in-out infinite}
${n('galaxy')}{--c:#c4b5fd;--g:'✦';left:calc(50% - .3em);top:30%;animation:dx-orbit 3.5s calc(var(--i) * -.7s) linear infinite}
${n('galaxy')}:nth-child(odd){--c:#67e8f9;--g:'•'}
${n('inferno')}{--c:#fdba74;--g:'•';font-size:.95em;animation:dx-rise 1.4s calc(var(--i) * -.37s) ease-out infinite}
${n('sakura')}{--c:#fbcfe8;--g:'✿';animation:dx-fall 2.8s calc(var(--i) * -.71s) linear infinite}
${n('storm')}{--c:#fde047;--g:'⚡\uFE0E';font-size:.8em;top:-.4em;opacity:0;animation:dx-zap 2.6s calc(var(--i) * -.53s) steps(1) infinite}
${n('lovestruck')}{--c:#fb7185;--g:'♥';animation:dx-rise 2.2s calc(var(--i) * -.55s) ease-in infinite}
@keyframes dx-flow{to{background-position:-200% 0}}
@keyframes dx-twinkle{0%,100%{opacity:0;transform:scale(.3)}50%{opacity:1;transform:scale(1.1) rotate(90deg)}}
@keyframes dx-bob{50%{transform:translateY(-3px) rotate(8deg)}}
@keyframes dx-orbit{0%{transform:translate(2.6em,0) scale(1.1)}25%{transform:translate(0,.9em)}50%{transform:translate(-2.6em,0) scale(.6)}75%{transform:translate(0,-.9em) scale(.6)}100%{transform:translate(2.6em,0) scale(1.1)}}
@keyframes dx-rise{0%{opacity:0;transform:translateY(1.2em)}30%{opacity:1}100%{opacity:0;transform:translateY(-1.4em) scale(.4)}}
@keyframes dx-fall{0%{opacity:0;transform:translate(0,-.9em)}25%{opacity:1}100%{opacity:0;transform:translate(.9em,2em) rotate(260deg)}}
@keyframes dx-zap{0%,100%{opacity:0}8%,16%{opacity:1}12%{opacity:.2}}
@keyframes dx-flash{0%,100%{filter:drop-shadow(0 0 3px #38bdf8)}8%{filter:drop-shadow(0 0 12px #fff) brightness(1.6)}14%{filter:drop-shadow(0 0 3px #38bdf8)}}
@media (prefers-reduced-motion:reduce){.nfx>i{animation:none!important}}`;
  document.head.appendChild(style);

  function decorate() {
    // Shop previews
    document.querySelectorAll('[data-nfx]').forEach(el => { const c = `nfx nfx-${el.dataset.nfx}`; if (el.className !== c) el.className = c; });
    document.querySelectorAll('.nfx').forEach(el => {
      const fx = Object.keys(FX).find(k => el.classList.contains(`nfx-${k}`)) || '';
      if ((el.dataset.deco || '') === fx) return;
      el.dataset.deco = fx;
      el.querySelectorAll(':scope > i').forEach(i => i.remove());
      if (!fx) return;
      for (let k = 0; k < 5; k++) { const i = document.createElement('i'); i.style.setProperty('--i', k); i.setAttribute('aria-hidden', 'true'); el.appendChild(i); }
    });
  }

  // Effects you own also show up in Edit Profile.
  async function addOwned() {
    const box = document.querySelector('.nfx-pick');
    if (!box) return;
    const items = await fetch('/api/shop').then(r => r.json()).catch(() => []);
    for (const item of items.filter(i => i.kind === 'namefx' && i.owned)) {
      const b = document.createElement('button'), label = document.createElement('span');
      b.type = 'button'; b.dataset.fx = item.value; label.dataset.nfx = item.value; label.textContent = item.label; b.appendChild(label);
      b.onclick = async () => {
        const res = await fetch('/api/name-effects', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ effect: item.value }) });
        if (res.ok) location.reload(); else window.SealDialog?.alert('Couldn’t equip that effect.');
      };
      box.appendChild(b);
    }
  }

  new MutationObserver(decorate).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  decorate();
  setTimeout(addOwned, 800); // after name-fx.js has built the picker
})();

// deluxe-textures
document.head.appendChild(Object.assign(document.createElement('style'), { textContent: `
.nfx.nfx-royal{background:url(/nfx/royal.jpg) 0 0/64px 64px;-webkit-background-clip:text;background-clip:text;--x:64px;--y:0px}
.nfx.nfx-royal{animation:dt-move 5s linear infinite}
.nfx.nfx-galaxy{background:url(/nfx/galaxy.jpg) 0 0/96px 96px;-webkit-background-clip:text;background-clip:text;--x:96px;--y:96px}
.nfx.nfx-galaxy{animation:dt-move 14s linear infinite}
.nfx.nfx-storm{background:url(/nfx/storm.jpg) 0 0/72px 72px;-webkit-background-clip:text;background-clip:text;--x:0px;--y:72px}
.nfx.nfx-storm{animation:dt-move 3s linear infinite,dx-flash 2.6s steps(1) infinite}
.nfx.nfx-inferno{background:url(/nfx/inferno.jpg) 0 0/80px 80px;-webkit-background-clip:text;background-clip:text;--x:80px;--y:-80px}
.nfx.nfx-inferno{animation:dt-move 7s linear infinite}
.nfx.nfx-sakura{background:url(/nfx/sakura.jpg) 0 0/64px 64px;-webkit-background-clip:text;background-clip:text;--x:64px;--y:64px}
.nfx.nfx-sakura{animation:dt-move 8s linear infinite}
.nfx.nfx-lovestruck{background:url(/nfx/lovestruck.jpg) 0 0/64px 64px;-webkit-background-clip:text;background-clip:text;--x:0px;--y:-64px}
.nfx.nfx-lovestruck{animation:dt-move 5s linear infinite}
@keyframes dt-move{to{background-position:var(--x) var(--y)}}
@media (prefers-reduced-motion:reduce){.nfx.nfx-royal,.nfx.nfx-galaxy,.nfx.nfx-storm,.nfx.nfx-inferno,.nfx.nfx-sakura,.nfx.nfx-lovestruck{animation:none}}` }));

document.head.appendChild(Object.assign(document.createElement('script'), { src: 'js/name-fx-extra.js' }));

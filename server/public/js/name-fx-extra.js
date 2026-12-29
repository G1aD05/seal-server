// More Shop name effects. Loaded after name-fx-deluxe.js.
(() => {
  const FX = { matrix: ['1', '0'], ocean: ['○', '°'], aurora: ['✦', '·'], candy: ['●', '▬'], snow: ['❄\uFE0E', '•'], eclipse: ['✦', '●'] };
  const tex = (k, layers, size, x, y, secs, glow) => `.nfx.nfx-${k}{background:${layers};background-size:${size};-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;--x:${x};--y:${y};animation:mx-move ${secs}s linear infinite;filter:${glow}}`;
  const i = k => `.nfx-${k}>i`;
  const style = document.createElement('style');
  style.textContent = [
    tex('matrix', 'repeating-linear-gradient(180deg,#16a34a 0 2px,#4ade80 4px 7px,#f0fdf4 8px,#22c55e 9px 12px),#22c55e', '100% 24px', '0', '24px', 1, 'drop-shadow(0 0 5px #22c55e)'),
    tex('ocean', 'radial-gradient(ellipse at 50% 0,#e0f2fe 0 18%,#38bdf8 40%,transparent 70%),linear-gradient(#0ea5e9,#0ea5e9)', '28px 16px,28px 16px', '28px', '0', 2, 'drop-shadow(0 0 6px #0284c7)'),
    tex('aurora', 'linear-gradient(115deg,#34d399,#22d3ee 25%,#a78bfa 50%,#f472b6 70%,#34d399)', '220% 100%', '-220%', '0', 5, 'drop-shadow(0 -3px 7px #34d399)'),
    tex('candy', 'linear-gradient(45deg,#fb7185 25%,#fff 25% 50%,#38bdf8 50% 75%,#fff 75%)', '22px 22px', '22px', '0', 1.4, 'drop-shadow(0 0 4px #fb7185)'),
    tex('snow', 'radial-gradient(circle,#fff 0 22%,transparent 30%),radial-gradient(circle,#fff 0 14%,transparent 22%),linear-gradient(#93c5fd,#93c5fd)', '17px 17px,11px 11px,40px 40px', '0', '187px', 14, 'drop-shadow(0 0 5px #bfdbfe)'),
    tex('eclipse', 'linear-gradient(100deg,#f59e0b,#7c2d12 35%,#1c1917 50%,#7c2d12 65%,#f59e0b)', '200% 100%', '-200%', '0', 4, 'drop-shadow(0 0 2px #fde68a) drop-shadow(0 0 9px #f97316)'),
    `.nfx>i.mx{position:absolute;font-style:normal;font-size:.5em;line-height:1;pointer-events:none;left:calc(var(--i) * 23% - 4%);top:0}`,
    `.nfx>i.mx::before{content:var(--g);color:var(--c);-webkit-text-fill-color:var(--c)}`,
    `${i('matrix')}{--c:#4ade80;font-family:monospace;animation:mx-fall 1.3s calc(var(--i) * -.29s) linear infinite}`,
    `${i('ocean')}{--c:#bae6fd;font-size:.65em;animation:mx-rise 2.4s calc(var(--i) * -.53s) ease-in infinite}`,
    `${i('aurora')}{--c:#a7f3d0;top:-.3em;animation:mx-twinkle 1.9s calc(var(--i) * -.41s) infinite}`,
    `${i('candy')}{--c:#f9a8d4;animation:mx-fall 2.2s calc(var(--i) * -.47s) linear infinite}`,
    `${i('candy')}:nth-child(odd){--c:#7dd3fc}`,
    `${i('snow')}{--c:#fff;font-size:.6em;animation:mx-fall 2.9s calc(var(--i) * -.61s) linear infinite}`,
    `${i('eclipse')}{--c:#fde68a;left:calc(50% - .3em);top:30%;animation:mx-orbit 4s calc(var(--i) * -.8s) linear infinite}`,
    `@keyframes mx-move{to{background-position:var(--x) var(--y)}}`,
    `@keyframes mx-fall{0%{opacity:0;transform:translateY(-1em)}30%{opacity:1}100%{opacity:0;transform:translateY(2.2em)}}`,
    `@keyframes mx-rise{0%{opacity:0;transform:translateY(1.6em)}40%{opacity:1}100%{opacity:0;transform:translateY(-1.4em)}}`,
    `@keyframes mx-twinkle{0%,100%{opacity:0;transform:scale(.3)}50%{opacity:1;transform:scale(1.2)}}`,
    `@keyframes mx-orbit{0%{transform:translate(2.8em,0)}25%{transform:translate(0,1em)}50%{transform:translate(-2.8em,0) scale(.5)}75%{transform:translate(0,-1em) scale(.5)}100%{transform:translate(2.8em,0)}}`,
    `@media (prefers-reduced-motion:reduce){.nfx>i.mx,${Object.keys(FX).map(k => `.nfx.nfx-${k}`)}{animation:none}}`
  ].join('\n');
  document.head.appendChild(style);

  function decorate() {
    document.querySelectorAll('.nfx').forEach(el => {
      const fx = Object.keys(FX).find(k => el.classList.contains(`nfx-${k}`)) || '';
      if ((el.dataset.mx || '') === fx) return;
      el.dataset.mx = fx;
      el.querySelectorAll(':scope > i.mx').forEach(n => n.remove());
      if (!fx) return;
      for (let k = 0; k < 5; k++) {
        const n = document.createElement('i');
        n.className = 'mx';
        n.style.setProperty('--i', k);
        n.style.setProperty('--g', `'${FX[fx][k % 2]}'`);
        n.setAttribute('aria-hidden', 'true');
        el.appendChild(n);
      }
    });
  }
  new MutationObserver(decorate).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  decorate();
})();

document.head.appendChild(Object.assign(document.createElement('script'), { src: 'js/name-fx-new.js' }));

// extra-textures
document.head.appendChild(Object.assign(document.createElement('style'), { textContent: `
.nfx.nfx-eclipse{background:url(/nfx/eclipse.jpg) 0 0/80px 80px;-webkit-background-clip:text;background-clip:text;--x:80px;--y:0px;animation:mx-move 9s linear infinite}
.nfx.nfx-aurora{background:url(/nfx/aurora.jpg) 0 0/96px 96px;-webkit-background-clip:text;background-clip:text;--x:96px;--y:0px;animation:mx-move 6s linear infinite}
.nfx.nfx-matrix{background:url(/nfx/matrix.jpg) 0 0/48px 48px;-webkit-background-clip:text;background-clip:text;--x:0px;--y:48px;animation:mx-move 1.6s linear infinite}
.nfx.nfx-ocean{background:url(/nfx/ocean.jpg) 0 0/56px 56px;-webkit-background-clip:text;background-clip:text;--x:56px;--y:0px;animation:mx-move 4s linear infinite}
.nfx.nfx-snow{background:url(/nfx/snow.jpg) 0 0/72px 72px;-webkit-background-clip:text;background-clip:text;--x:0px;--y:72px;animation:mx-move 6s linear infinite}
.nfx.nfx-candy{background:url(/nfx/candy.jpg) 0 0/56px 56px;-webkit-background-clip:text;background-clip:text;--x:56px;--y:56px;animation:mx-move 6s linear infinite}
@media (prefers-reduced-motion:reduce){.nfx.nfx-eclipse,.nfx.nfx-aurora,.nfx.nfx-matrix,.nfx.nfx-ocean,.nfx.nfx-snow,.nfx.nfx-candy{animation:none}}` }));

// Third set of Shop name effects. Loaded after name-fx-extra.js.
(() => {
  // [particle glyphs, tile px, scroll x, scroll y (in tiles), seconds per tile, glow]
  const FX = {
    frostfire: [['•', '✦'], 80, 1, -1, 3, 'drop-shadow(0 -2px 6px #38bdf8)'],
    autumn:    [['\u{1F341}\uFE0E', '•'], 64, 1, 1, 9, 'drop-shadow(0 0 4px #ea580c99)'],
    koi:       [['○', '°'], 96, 1, 0, 7, 'drop-shadow(0 0 5px #22b8cf)'],
    synthwave: [['✦', '·'], 48, 0, 1, 2.4, 'drop-shadow(2px 0 5px #ff2bd6) drop-shadow(-2px 0 5px #22d3ee)'],
    lava:      [['•', '●'], 96, 1, 1, 11, 'drop-shadow(0 0 5px #ef4444)'],
    fireflies: [['•', '•'], 96, 1, -1, 12, 'drop-shadow(0 0 4px #84cc1699)']
  };
  const names = Object.keys(FX);
  const i = k => `.nfx-${k}>i.nx`;
  const style = document.createElement('style');
  style.textContent = [
    ...names.map(k => {
      const [, size, x, y, secs, glow] = FX[k];
      return `.nfx.nfx-${k}{background:url(/nfx/${k}.jpg) 0 0/${size}px ${size}px;-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;--x:${x * size}px;--y:${y * size}px;animation:nx-move ${secs}s linear infinite;filter:${glow}}`;
    }),
    `.nfx>i.nx{position:absolute;font-style:normal;font-size:.5em;line-height:1;pointer-events:none;left:calc(var(--i) * 23% - 4%);top:0}`,
    `.nfx>i.nx::before{content:var(--g);color:var(--c);-webkit-text-fill-color:var(--c)}`,
    `${i('frostfire')}{--c:#bae6fd;font-size:.7em;animation:nx-rise 1.3s calc(var(--i) * -.31s) ease-out infinite}`,
    `${i('autumn')}{--c:#fb923c;font-size:.6em;animation:nx-fall 3.2s calc(var(--i) * -.73s) linear infinite}`,
    `${i('autumn')}:nth-of-type(odd){--c:#fbbf24}`,
    `${i('koi')}{--c:#a5f3fc;animation:nx-rise 2.8s calc(var(--i) * -.61s) ease-in infinite}`,
    `${i('synthwave')}{--c:#f0abfc;top:-.3em;animation:nx-twinkle 1.6s calc(var(--i) * -.37s) infinite}`,
    `${i('synthwave')}:nth-of-type(odd){--c:#67e8f9}`,
    `${i('lava')}{--c:#fb923c;top:60%;animation:nx-fall 1.9s calc(var(--i) * -.43s) ease-in infinite}`,
    `${i('fireflies')}{--c:#fef08a;font-size:.65em;text-shadow:0 0 6px #facc15;top:calc(var(--i) * 19% - 10%);animation:nx-drift 3.4s calc(var(--i) * -.83s) ease-in-out infinite}`,
    `@keyframes nx-move{to{background-position:var(--x) var(--y)}}`,
    `@keyframes nx-rise{0%{opacity:0;transform:translateY(1.4em)}35%{opacity:1}100%{opacity:0;transform:translateY(-1.5em) scale(.4)}}`,
    `@keyframes nx-fall{0%{opacity:0;transform:translate(0,-.8em)}25%{opacity:1}100%{opacity:0;transform:translate(.8em,2em) rotate(220deg)}}`,
    `@keyframes nx-twinkle{0%,100%{opacity:0;transform:scale(.3)}50%{opacity:1;transform:scale(1.2)}}`,
    `@keyframes nx-drift{0%,100%{opacity:0;transform:translate(0,0)}30%{opacity:1;transform:translate(.7em,-.6em)}60%{opacity:.3;transform:translate(-.3em,-.2em)}80%{opacity:1;transform:translate(.2em,.5em)}}`,
    `@media (prefers-reduced-motion:reduce){.nfx>i.nx,${names.map(k => `.nfx.nfx-${k}`)}{animation:none}}`
  ].join('\n');
  document.head.appendChild(style);

  function decorate() {
    document.querySelectorAll('.nfx').forEach(el => {
      const fx = names.find(k => el.classList.contains(`nfx-${k}`)) || '';
      if ((el.dataset.nx || '') === fx) return;
      el.dataset.nx = fx;
      el.querySelectorAll(':scope > i.nx').forEach(n => n.remove());
      if (!fx) return;
      for (let k = 0; k < 5; k++) {
        const n = document.createElement('i');
        n.className = 'nx';
        n.style.setProperty('--i', k);
        n.style.setProperty('--g', `'${FX[fx][0][k % 2]}'`);
        n.setAttribute('aria-hidden', 'true');
        el.appendChild(n);
      }
    });
  }
  new MutationObserver(decorate).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  decorate();
})();

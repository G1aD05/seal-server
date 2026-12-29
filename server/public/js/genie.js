// Liquid "genie" open/close: the popup is cut into thin vertical slices that pour out of (or back into)
// the thing you clicked. Far slices lag behind and ripple, then the real popup settles with a jelly wobble.
window.SealGenie = (() => {
  const N = 48;
  let live = null; // { pop, from, stop }
  const clamp = v => Math.max(0, Math.min(1, v));
  const smooth = v => v * v * (3 - 2 * v);
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  function run(pop, from, start, end, ms, done) {
    const box = pop.getBoundingClientRect();
    const right = from.left + from.width / 2 > box.left + box.width / 2; // which side the source is on
    const ax = right ? Math.max(from.left, box.right) : Math.min(from.right, box.left);
    const ay = from.top + from.height / 2;
    const gap = right ? ax - box.right : box.left - ax;
    const sw = box.width / N;
    const layer = document.createElement('div');
    layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:1001';
    const slices = Array.from({ length: N }, (_, i) => { // slice 0 is nearest the source
      const slice = document.createElement('div');
      const left = right ? box.width - (i + 1) * sw : i * sw;
      slice.style.cssText = `position:absolute;left:0;top:0;width:${sw}px;height:${box.height}px;overflow:hidden;transform-origin:0 0;will-change:transform`;
      const copy = pop.cloneNode(true);
      for (const [k, v] of Object.entries({ position: 'absolute', left: -left + 'px', top: '0px', width: box.width + 'px', margin: '0', visibility: 'visible', 'box-shadow': 'none' })) copy.style.setProperty(k, v, 'important');
      slice.append(copy);
      layer.append(slice);
      return slice;
    });
    document.body.append(layer);
    let frame, t0;
    function draw(p) {
      const edge = d => (gap + d * box.width) * (1 - Math.pow(1 - clamp(p * 1.7 - d * 0.7), 3));
      slices.forEach((s, i) => {
        const d = (i + 0.5) / N, a = edge(i / N), b = edge((i + 1) / N);
        const open = smooth(clamp(p * 1.6 - (1 - clamp((a + b) / 2 / (gap + box.width))) * 0.6));
        const height = from.height * 0.5 + (box.height - from.height * 0.5) * open;
        const ripple = Math.sin(d * 7 - p * 10) * 14 * p * (1 - p);
        const mid = ay + (box.top + box.height / 2 - ay) * open + ripple;
        const x = right ? ax - b : ax + a;
        s.style.transform = `translate(${x}px,${mid - height / 2}px) scale(${(b - a + 0.6) / sw},${height / box.height})`;
        s.style.opacity = clamp(p * 6);
      });
    }
    draw(start);
    frame = requestAnimationFrame(function tick(now) {
      t0 ??= now;
      const k = clamp((now - t0) / ms);
      draw(start + (end - start) * k);
      if (k < 1) frame = requestAnimationFrame(tick);
      else { layer.remove(); done && done(); }
    });
    return () => { cancelAnimationFrame(frame); layer.remove(); };
  }

  return {
    open(pop, from) {
      live?.stop?.();
      live = { pop, from };
      if (still()) return;
      const stop = run(pop, from, 0, 1, 520, () => {
        pop.style.visibility = '';
        pop.animate([{ transform: 'scale(1.035,.965)' }, { transform: 'scale(.98,1.02)' }, { transform: 'scale(1.008,.994)' }, { transform: 'none' }], { duration: 300, easing: 'ease-out' });
      });
      pop.style.visibility = 'hidden';
      live.stop = stop;
    },
    close() {
      const cur = live;
      live = null;
      if (!cur) return;
      cur.stop?.();
      if (!cur.pop.isConnected) return;
      cur.pop.style.visibility = '';
      if (!still()) run(cur.pop, cur.from, 1, 0, 400);
      cur.pop.remove();
    }
  };
})();

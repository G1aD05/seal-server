// Liquid "genie" open/close. One element only (no copies, so no seams): a transform pours it out of the
// thing you clicked while its clip-path outline forms a rippling funnel. Frames are computed once per open.
window.SealGenie = (() => {
  let live = null; // { pop, from, anim }
  const clamp = v => Math.max(0, Math.min(1, v));
  const smooth = v => v * v * (3 - 2 * v);
  const out = v => 1 - Math.pow(1 - v, 3);
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  function frames(pop, from) {
    const box = pop.getBoundingClientRect();
    const right = from.left + from.width / 2 > box.left + box.width / 2; // which side the source is on
    const edge = right ? box.width : 0;
    const gap = (right ? Math.max(from.left, box.right) - box.right : Math.min(from.right, box.left) - box.left);
    const cy = Math.max(0, Math.min(box.height, from.top + from.height / 2 - box.top));
    const neck = Math.min(1, from.height / box.height) * 0.6;
    pop.style.transformOrigin = `${edge}px ${cy}px`;
    const STEPS = 30, POINTS = 16;
    return Array.from({ length: STEPS + 1 }, (_, n) => {
      const p = n / STEPS;
      const open = smooth(clamp(p * 1.35 - 0.35)); // the neck widens after the body has started pouring
      const top = [], bottom = [];
      for (let i = 0; i <= POINTS; i++) {
        const x = i / POINTS;
        const near = smooth(right ? x : 1 - x); // 1 at the source side
        const half = 1 - (1 - (neck + (1 - neck) * open)) * near;
        const wave = Math.sin(x * 7 - p * 9) * 0.09 * p * (1 - p) * 4 * (1 - open * 0.5);
        const y = side => ((cy + (side - cy) * half) / box.height + wave) * 100;
        // Overshoot the box by a few px when flat so the border and offset shadow aren't shaved off.
        top.push(`${x * 100}% ${y(-6 * p)}%`);
        bottom.unshift(`${x * 100}% ${y(box.height + 6 * p)}%`);
      }
      return {
        transform: `translateX(${gap * (1 - out(p))}px) scale(${0.04 + 0.96 * out(p)}, ${0.35 + 0.65 * smooth(p)})`,
        clipPath: `polygon(${top.concat(bottom).join(',')})`,
        opacity: clamp(p * 5)
      };
    });
  }

  return {
    open(pop, from) {
      this.close();
      live = { pop, from };
      if (still()) return;
      live.anim = pop.animate(frames(pop, from), { duration: 420, easing: 'linear' });
      live.anim.onfinish = () => pop.animate(
        [{ transform: 'scale(1.03,.97)' }, { transform: 'scale(.985,1.015)' }, { transform: 'none' }],
        { duration: 220, easing: 'ease-out' });
    },
    close() {
      const cur = live;
      live = null;
      if (!cur) return;
      const { pop, from } = cur;
      cur.anim?.cancel();
      if (!pop.isConnected || still()) return pop.remove();
      document.body.append(pop); // out of the popover root, which may be cleared or reused right away
      pop.style.pointerEvents = 'none';
      const anim = pop.animate(frames(pop, from).reverse(), { duration: 300, easing: 'linear', fill: 'forwards' });
      anim.onfinish = () => pop.remove();
    }
  };
})();

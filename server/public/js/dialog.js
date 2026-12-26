/* Site popups in place of alert / confirm / prompt. Unlike those, these don't freeze the page, so await them:
     await SealDialog.alert('Saved.');
     if (await SealDialog.confirm('Delete this?')) …
     const name = await SealDialog.prompt('New name:', old);   // null when cancelled */
(function () {
'use strict';
// Pages with the site stylesheet get the moderation popup's own classes; others (GUST, its chat) get the .plain look
const CSS = `
.seal-dlg{box-sizing:border-box;position:fixed;inset:0;width:calc(100vw - 32px);max-width:440px;height:fit-content;
  max-height:calc(100vh - 32px);margin:auto;overflow:auto;color:var(--text,#f5f5f5);text-align:left;animation:none}
.seal-dlg::backdrop{background:var(--overlay,rgba(0,0,0,.6))}
.seal-dlg p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
.seal-dlg h2{margin:0 0 10px}
.seal-dlg input{box-sizing:border-box;width:100%;margin:12px 0 0}
.seal-dlg .mod-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:18px}
.seal-dlg .mod-actions button{width:auto;min-width:88px;margin:0}
.seal-dlg.plain{padding:24px;background:var(--bg-2,#1c1c1c);border:1px solid var(--border-2,#404040);border-radius:12px;
  box-shadow:0 30px 80px rgba(0,0,0,.6);font:14px/1.5 var(--font-display,system-ui,sans-serif)}
.seal-dlg.plain h2{font-size:18px}
.seal-dlg.plain input{padding:8px 10px;font:inherit;color:inherit;background:var(--bg-3,#262626);border:1px solid var(--border-2,#404040);border-radius:6px}
.seal-dlg.plain button{padding:8px 16px;font:600 13px inherit;cursor:pointer;color:inherit;background:transparent;border:1px solid var(--border-2,#404040);border-radius:6px}
.seal-dlg.plain .btn-primary{background:var(--accent,#2563eb);border-color:var(--accent,#2563eb);color:var(--on-accent,#fff)}
.seal-dlg.plain .mod-danger{background:var(--danger,#dc2626);border-color:var(--danger,#dc2626);color:#fff}`;

/* the same motion as the site's other modals (seal-fx): spring up out of a blur, and drop away on close */
const reduced = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
const OUT = 'cubic-bezier(0.16, 1, 0.3, 1)';
function move(el, frames, opts) { try { return el.animate(frames, opts); } catch (e) { return null; } }
function animateIn(back, box, pseudo) {
  if (reduced()) return;
  move(back, [{ opacity: 0 }, { opacity: 1 }], { duration: 380, easing: OUT, pseudoElement: pseudo });
  move(box, [
    { opacity: 0, transform: 'translateY(56px) scale(.86) rotateX(10deg)', filter: 'blur(10px)', offset: 0 },
    { opacity: 1, filter: 'none', offset: .35 },
    { opacity: 1, transform: 'none', filter: 'none', offset: 1 }
  ], { duration: 800, easing: window.SealFx && window.SealFx.spring ? window.SealFx.spring(0.6) : OUT });
}
function animateOut(back, box, done, pseudo) {
  if (reduced()) return done();
  const timing = { duration: 320, easing: 'cubic-bezier(0.5, 0, 0.9, 0.4)', fill: 'forwards' };   // ease-in, so the drop is visible
  move(back, [{ opacity: 1 }, { opacity: 0 }], { ...timing, pseudoElement: pseudo });
  move(box, [{ opacity: 1, transform: 'none', filter: 'none' }, { opacity: 0, transform: 'translateY(34px) scale(.92)', filter: 'blur(8px)' }], timing);
  setTimeout(done, 320);        // a timer, so it still closes in a hidden tab
}

let queue = Promise.resolve();                 // one at a time, in the order asked
function show(kind, message, value) {
  const run = () => new Promise(resolve => {
    if (!document.getElementById('seal-dlg-css')) {
      const s = document.createElement('style'); s.id = 'seal-dlg-css'; s.textContent = CSS;
      document.head.appendChild(s);
    }
    const make = (tag, text) => { const e = document.createElement(tag); if (text != null) e.textContent = text; return e; };
    const d = make('dialog'), form = make('div'), msg = make('p', String(message ?? '')), row = make('div');
    const title = make('h2', kind === 'confirm' ? 'Are you sure?' : kind === 'prompt' ? 'Enter a value' : 'Notice');
    const site = !!document.querySelector('link[rel="stylesheet"][href$="style.css"]');
    const danger = kind === 'confirm' && /^(delete|remove|ban|reset|release|lock out|sign .* out|permanently)/i.test(String(message));
    row.className = 'mod-actions';
    const ok = make('button', 'OK'), cancel = make('button', 'Cancel');
    const input = kind === 'prompt' ? make('input') : null;
    if (input) { input.type = 'text'; input.autocomplete = 'off'; input.spellcheck = false; }   // the site styles inputs by type
    d.className = 'seal-dlg ' + (site ? 'modal mod-modal' : 'plain'); msg.id = 'seal-dlg-msg'; d.setAttribute('aria-labelledby', msg.id);
    ok.type = cancel.type = 'button'; ok.className = 'btn-primary' + (danger ? ' mod-danger' : ''); cancel.className = 'btn-ghost';
    form.append(title, msg);
    if (input) { input.value = value ?? ''; input.setAttribute('aria-labelledby', msg.id); form.appendChild(input); }
    if (kind !== 'alert') row.appendChild(cancel);
    row.appendChild(ok); form.appendChild(row); d.appendChild(form);
    const back = document.activeElement;
    let closing = false;
    const done = accepted => {
      if (closing) return;
      closing = true;
      const result = kind === 'prompt' ? (accepted ? input.value : null) : kind === 'confirm' ? accepted : undefined;
      animateOut(d, d, () => {
        d.close(); d.remove();
        if (back && back.focus) back.focus();
        resolve(result);
      }, '::backdrop');
    };
    ok.onclick = () => done(true);
    if (input) input.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); done(true); } };
    cancel.onclick = () => done(false);
    d.oncancel = e => { e.preventDefault(); done(false); };        // Esc
    // keep the page's own shortcuts and click-outside handlers from reacting
    for (const type of ['click', 'mousedown', 'keydown', 'keyup']) d.addEventListener(type, e => e.stopPropagation());
    document.body.appendChild(d);
    d.showModal();
    animateIn(d, d, '::backdrop');
    (input || ok).focus();
    if (input) input.select();
  });
  // a short delay, so the Enter or click that asked can't also answer
  const next = queue.then(() => new Promise(r => setTimeout(r, 0))).then(run);
  queue = next.catch(() => {});
  return next;
}
window.SealDialog = {
  animateIn, animateOut,
  alert: m => show('alert', m),
  confirm: m => show('confirm', m),
  prompt: (m, v) => show('prompt', m, v)
};
})();

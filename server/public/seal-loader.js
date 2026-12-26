/* Severe loading screen — the site logo, swaying. Self-contained: injects its own
   CSS + markup, shows until the page (and iframes) finish loading, then fades out.
   Manual use:  SealLoader.show()  /  SealLoader.hide()
   Skip on a page with <html data-no-loader>. */
(function () {
  if (window.SealLoader || document.documentElement.hasAttribute('data-no-loader')) return;
  // Severe loader: the site logo, gently swaying.
  var svg = '<img class="sl-logo" src="/images/severe-logo.png" width="96" height="96" alt="" aria-hidden="true" draggable="false">';

  var css =
    '#seal-loader{position:fixed;inset:0;z-index:99999;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;' +
      'background:#0e0a12;color:#d0c0cd;transition:opacity .35s ease,visibility .35s}' +
    '@media (prefers-color-scheme:light){html[data-theme="light"] #seal-loader{background:#fff0cf;color:#5d3f6b}}' +
    'html[data-theme="light"] #seal-loader{background:#fff0cf;color:#5d3f6b}' +
    '#seal-loader.sl-out{opacity:0;visibility:hidden;pointer-events:none}' +
    '#seal-loader .sl-logo{display:block;object-fit:contain;transform-origin:50% 90%;animation:sl-sway 2.4s ease-in-out infinite}' +
    '#seal-loader .sl-label{font:600 15px "Bricolage Grotesque",system-ui,sans-serif;letter-spacing:.01em}' +
    '@keyframes sl-sway{0%,100%{transform:rotate(-3deg)}50%{transform:rotate(3.5deg)}}' +
    '@media (prefers-reduced-motion:reduce){#seal-loader .sl-logo{animation:none}}' +
    '.sl-inline{display:inline-flex;flex-direction:column;align-items:center}';

  var style = document.createElement('style'); style.id = 'seal-loader-css'; style.textContent = css;
  var el = document.createElement('div'); el.id = 'seal-loader'; el.setAttribute('role', 'status');
  el.innerHTML = svg + '<div class="sl-label">just a sec…</div>';
  (document.head || document.documentElement).appendChild(style);
  document.documentElement.appendChild(el);

  var t0 = Date.now(), done = false;
  function hide() {
    if (done) return; done = true;
    var wait = Math.max(0, 500 - (Date.now() - t0));
    window.__slT = setTimeout(function () { el.classList.add('sl-out'); setTimeout(function () { el.style.display = 'none'; }, 400); }, wait);
  }
  function show() { done = false; clearTimeout(window.__slT); el.style.display = ''; void el.offsetWidth; el.classList.remove('sl-out'); }
  window.SealLoader = { show: show, hide: hide, svg: svg };
  if (document.readyState === 'complete') hide(); else window.addEventListener('load', hide);
  setTimeout(hide, 8000); // never trap the page
})();

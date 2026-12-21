/* Severe loading screen — the palm from the logo, swaying. Self-contained: injects its own
   CSS + markup, shows until the page (and iframes) finish loading, then fades out.
   Manual use:  SealLoader.show()  /  SealLoader.hide()
   Skip on a page with <html data-no-loader>. */
(function () {
  if (window.SealLoader || document.documentElement.hasAttribute('data-no-loader')) return;
  // Severe loader: the palm from the logo, swaying, with a dotted shadow underneath.
  var svg =
    '<svg class="sl-svg" viewBox="0 0 72 80" width="150" height="166" aria-hidden="true">' +
      '<defs><linearGradient id="sl-pg" x1="0.1" y1="0" x2="0.9" y2="1"><stop offset="0" stop-color="#fff0cf"/><stop offset=".42" stop-color="#f49bc8"/><stop offset="1" stop-color="#c58bea"/></linearGradient></defs>' +
      '<g class="sl-palm" fill="url(#sl-pg)">' +
        '<path d="M40 29C27 15 10 17 3 29c12-6 25-5 37 0z"/><path d="M40 29C33 13 39 3 53 0c-7 9-9 19-13 29z"/>' +
        '<path d="M40 29C52 15 66 17 71 28c-12-5-22-4-31 1z"/><path d="M40 29C25 31 14 42 15 54c8-12 16-20 25-25z"/>' +
        '<path d="M40 29c14 5 22 16 19 27-6-12-12-21-19-27z"/><circle cx="37.5" cy="33" r="3"/><circle cx="43.5" cy="34" r="2.7"/>' +
        '<path d="M29 78C26 60 32 44 40 31" fill="none" stroke="url(#sl-pg)" stroke-width="5.2" stroke-linecap="round"/>' +
      '</g>' +
      '<g class="sl-birds" fill="none" stroke="#f49bc8" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M57 10q2.5-3 5 0q2.5-3 5 0"/><path d="M63.5 4.5q2-2.4 4 0q2-2.4 4 0"/></g>' +
    '</svg>';

  var css =
    '#seal-loader{position:fixed;inset:0;z-index:99999;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;' +
      'background:#0e0a12;color:#d0c0cd;transition:opacity .35s ease,visibility .35s}' +
    '@media (prefers-color-scheme:light){html[data-theme="light"] #seal-loader{background:#fff0cf;color:#5d3f6b}}' +
    'html[data-theme="light"] #seal-loader{background:#fff0cf;color:#5d3f6b}' +
    '#seal-loader.sl-out{opacity:0;visibility:hidden;pointer-events:none}' +
    '#seal-loader .sl-svg{overflow:visible}' +
    '#seal-loader .sl-palm{transform-origin:29px 78px;animation:sl-sway 2.4s ease-in-out infinite}' +
    '#seal-loader .sl-birds{animation:sl-fly 2.4s ease-in-out infinite}' +
    '#seal-loader .sl-label{font:600 15px "Bricolage Grotesque",system-ui,sans-serif;letter-spacing:.01em}' +
    '@keyframes sl-sway{0%,100%{transform:rotate(-3deg)}50%{transform:rotate(3.5deg)}}' +
    '@keyframes sl-fly{0%,100%{transform:translate(0,0)}50%{transform:translate(3px,-2px)}}' +
    '@media (prefers-reduced-motion:reduce){#seal-loader .sl-palm,#seal-loader .sl-birds{animation:none}}' +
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

/* Loading screen for the game frame: steps, elapsed time, download details, and Reload / Keep waiting if it stalls. */
(function () {
  var frame = document.getElementById('play-frame'), title = document.getElementById('play-title');
  if (!frame || !title) return;
  var STEPS = ['Signing in and syncing your save', 'Finding the game', 'Downloading the game', 'Loading game files'];
  var STALL = 15000;
  var wrap = frame.parentNode, box = document.createElement('div');
  wrap.style.position = 'relative';
  box.className = 'pl-box';
  box.innerHTML = '<style>' +
    '.pl-box{position:absolute;inset:0;z-index:5;display:flex;flex-direction:column;align-items:center;justify-content:safe center;padding:16px;overflow:auto;background:var(--bg,#0e0a12);color:var(--text,#fff0cf);font-family:var(--font-display,system-ui,sans-serif);text-align:center}' +
    '.pl-card{flex:none;box-sizing:border-box;width:min(380px,100%);display:flex;flex-direction:column;align-items:center;gap:14px;padding:24px;background:var(--surface,#181120);border:1px solid var(--border-2,#4a3860);border-radius:var(--radius-lg,18px);box-shadow:var(--shadow-md,4px 4px 0 #c58bea4d)}' +
    '.pl-logo{object-fit:contain;transform-origin:50% 90%;animation:pl-sway 2.4s ease-in-out infinite}' +
    '.pl-still{animation:none}' +
    '@keyframes pl-sway{0%,100%{transform:rotate(-3deg)}50%{transform:rotate(3.5deg)}}' +
    '@media (prefers-reduced-motion:reduce){.pl-logo{animation:none}}' +
    '.pl-text{font-size:17px;font-weight:700;overflow-wrap:anywhere}' +
    '.pl-steps{list-style:none;margin:0;padding:0;text-align:left;line-height:1.9;font-size:14px}' +
    '.pl-steps li{color:var(--text-3,#a592af)}' +
    '.pl-steps li span{display:inline-block;width:1.5em}' +
    '.pl-steps .pl-done{color:var(--text-2,#d0c0cd)}.pl-done span{color:var(--success,#9be7b8)}' +
    '.pl-steps .pl-now{color:var(--text,#fff0cf);font-weight:600}.pl-now span{color:var(--link,#e3b9f6)}' +
    '.pl-detail{align-self:stretch;border-top:1px solid var(--border,#33263f);padding-top:10px;color:var(--text-3,#a592af);font-size:13px;overflow-wrap:anywhere;white-space:pre-line}' +
    '.pl-detail:empty{display:none}' +
    '.pl-actions{display:flex;gap:10px;flex-wrap:wrap;justify-content:center}.pl-actions button{width:auto}' +
    '</style><div class="pl-card">' +
    '<img class="pl-logo" src="/images/severe-logo.png" width="72" height="72" alt="">' +
    '<div class="pl-text" role="status"></div><ol class="pl-steps"></ol><div class="pl-detail"></div>' +
    '<div class="pl-actions"><button type="button" class="btn-primary pl-retry">Reload</button><button type="button" class="btn-ghost pl-wait"></button></div></div>';
  wrap.appendChild(box);
  function q(c) { return box.querySelector(c); }
  var logo = q('.pl-logo'), text = q('.pl-text'), list = q('.pl-steps'), detail = q('.pl-detail'),
      retry = q('.pl-retry'), wait = q('.pl-wait');

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/game-cache-sw.js', { scope: '/games/' }).catch(function () {});
  }
  // Drops the saved copy of one game, so Reload fetches it again.
  function forget(target) {
    if (!window.caches) return Promise.resolve();
    var dir = target.pathname.replace(/[^/]*$/, '');
    return caches.open('severe-games-v1').then(function (cache) {
      return cache.keys().then(function (keys) {
        return Promise.all(keys.filter(function (k) {
          var path = new URL(k.url).pathname;
          return dir === '/games/' ? path === target.pathname : path.indexOf(dir) === 0;
        }).map(function (k) { return cache.delete(k); }));
      });
    }).catch(function () {});
  }

  var saved, step, started, lastProgress, ticker, run = 0, url, oldDoc, pageSize, fileCount, problem;

  function size(b) { return b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB'; }
  function show(message, busy, canRetry, waitLabel) {
    if (text.textContent !== message) text.textContent = message;
    logo.classList.toggle('pl-still', !busy);
    retry.style.display = canRetry ? '' : 'none';
    wait.style.display = waitLabel ? '' : 'none'; wait.textContent = waitLabel || '';
    box.style.display = 'flex';
  }
  function setStep(n) {
    if (n !== step) lastProgress = Date.now();
    step = n;
    list.style.display = '';
    list.innerHTML = STEPS.map(function (label, i) {
      return '<li class="' + (i < n ? 'pl-done' : i === n ? 'pl-now' : '') + '"><span aria-hidden="true">' + (i < n ? '✓' : i === n ? '▸' : '○') + '</span>' + label + '</li>';
    }).join('');
  }
  function stop() { clearInterval(ticker); }
  function hide() { stop(); box.style.display = 'none'; }

  // Reads progress from inside the frame. Only possible when the game is on this site.
  function inspect() {
    try {
      var doc = frame.contentDocument, win = frame.contentWindow;
      if (!doc || doc === oldDoc || doc.URL === 'about:blank') return null;
      win.performance.setResourceTimingBufferSize(3000);
      var files = win.performance.getEntriesByType('resource');
      var bytes = files.reduce(function (sum, f) { return sum + (f.decodedBodySize || 0); }, 0);
      var last = files.length ? files[files.length - 1].name.split('?')[0].split('/').pop() : '';
      return { count: files.length, bytes: bytes, last: last.slice(0, 60) };
    } catch (e) { return null; }
  }

  function tick() {
    var lines = [], info = null;
    if (saved) lines.push('Using your saved copy');
    if (url) {
      if (url.origin !== location.origin) {
        lines.push('Hosted on ' + url.host + ' (file progress isn’t visible for external games)');
      } else {
        if (pageSize) lines.push('Game page: ' + size(pageSize));
        info = inspect();
        if (info) {
          if (step < 3) setStep(3);
          if (info.count !== fileCount) { fileCount = info.count; lastProgress = Date.now(); }
          if (info.count) lines.push(info.count + (info.count === 1 ? ' file loaded' : ' files loaded') + (info.bytes ? ' · ' + size(info.bytes) : ''));
          if (info.last) lines.push('Latest: ' + info.last);
        }
      }
    }
    lines.push('Elapsed: ' + Math.floor((Date.now() - started) / 1000) + 's');

    var name = url ? title.textContent : 'your game';
    if (!navigator.onLine && !saved) show('You’re offline. Check your connection.', false, true);
    else if (problem) show(problem, false, true, 'Show anyway');
    else if (Date.now() - lastProgress > STALL) {
      var why = step === 0 ? 'Sign-in and save sync are slow. The server may be waking up.'
        : step === 1 ? 'The game library is slow to respond.'
        : 'No new progress for a while.';
      show(why, true, true, 'Keep waiting');
    } else show('Loading ' + name + '…', true, false);
    detail.textContent = lines.join('\n');
  }

  function begin(n) {
    stop(); run++;
    started = lastProgress = Date.now();
    url = null; saved = false; pageSize = 0; fileCount = -1; problem = ''; step = -1;
    setStep(n); tick(); ticker = setInterval(tick, 250);
  }

  function loading() {
    var src = frame.getAttribute('src');
    if (!src) return;
    if (url || box.style.display === 'none') begin(2); // reload; a first load keeps its timer
    else setStep(2);
    try { oldDoc = frame.contentDocument; url = new URL(src, location.href); } catch (e) { return; }
    if (url.origin === location.origin) {
      var mine = run;
      if (window.caches) {
        caches.open('severe-games-v1').then(function (c) { return c.match(url.href); })
          .then(function (hit) { if (mine === run) saved = !!hit; }).catch(function () {});
      }
      fetch(url.href, { method: 'HEAD' }).then(function (r) {
        if (mine !== run) return;
        pageSize = Number(r.headers.get('content-length')) || 0;
        if (r.status === 404 || r.status === 410 || r.status >= 500) {
          problem = 'The server returned an error for this game (HTTP ' + r.status + ').';
          stop(); ticker = setInterval(tick, 250); tick();
        }
      }).catch(function () {});
    }
    tick();
  }

  frame.addEventListener('load', function () {
    if (!frame.getAttribute('src') || problem) return; // the empty frame's own load, or a known error
    hide();
  });
  new MutationObserver(loading).observe(frame, { attributes: true, attributeFilter: ['src'] });
  // the page gave up before the frame got an address: show why, with a way to try again
  new MutationObserver(function () {
    if (!frame.getAttribute('src') && /^(No game|That one|Could not)/.test(title.textContent)) {
      stop(); list.style.display = 'none'; detail.textContent = '';
      show(title.textContent, false, true);
    }
  }).observe(title, { childList: true, characterData: true, subtree: true });
  retry.onclick = function () {
    var src = frame.getAttribute('src');
    if (!src) { location.reload(); return; }
    var target = new URL(src, location.href);
    begin(2); url = target;
    forget(target).then(function () { frame.src = src; });
  };
  wait.onclick = function () {
    if (problem) { hide(); return; }
    lastProgress = Date.now(); tick();
  };
  window.playLoader = { step: setStep };
  begin(0);
})();

/* Severity (Tier 7): the admin-panel tools and everyone's live view of the events.
 *
 * Loaded after main.js / api.js on every page. Two halves:
 *   Tier7Live  - runs for every visitor: theme takeover, crown, chest, trivia, bounties, sale and
 *                spotlight chips, toasts. Fed by one SSE event ("tier7") plus GET /api/site-effects.
 *   Tier7Admin - the "Severity" group in the Admin Panel (main.js calls Tier7Admin.setup()).
 * Server side: server/tier7.js.
 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var req = function (path, method, body) {
    return API._req(path, { method: method || 'GET', body: body === undefined ? undefined : JSON.stringify(body) });
  };
  function fmtMs(ms) {
    var s = Math.max(0, Math.round(ms / 1000));
    if (s < 90) return s + 's';
    var m = Math.round(s / 60);
    if (m < 120) return m + ' min';
    var h = Math.round(m / 60);
    return h < 48 ? h + ' h' : Math.round(h / 24) + ' d';
  }

  /* ===================================================================== */
  /*  Live half                                                             */
  /* ===================================================================== */
  var Live = (function () {
    var effects = null;            // last snapshot; every *.remainingMs is turned into *.endsAt on arrival
    var strip, particles, chestEl, chestTimer, clockTimer;
    var listeners = [];

    function stamp(e) {
      var now = Date.now();
      ['theme', 'crown', 'market', 'sale', 'spotlight', 'chest', 'trivia'].forEach(function (k) { if (e[k]) e[k].endsAt = now + e[k].remainingMs; });
      (e.bounties || []).forEach(function (b) { b.endsAt = now + b.remainingMs; });
      return e;
    }
    function toast(title, text, ms) {
      if (typeof showToast !== 'function') return;
      showToast(function (t) {
        t.classList.add('abuse-toast');
        t.innerHTML = '<div class="abuse-toast-head">' + esc(title).toUpperCase() + '</div><div class="toast-text">' + esc(text) + '</div>';
      }, ms || 7000);
    }

    /* ---- theme takeover ---- */
    function applyTheme(t) {
      var root = document.documentElement;
      if (t) root.setAttribute('data-site-theme', t.id); else root.removeAttribute('data-site-theme');
      if (!particles) {
        particles = document.createElement('div');
        particles.id = 't7-particles';
        particles.setAttribute('aria-hidden', 'true');
        document.body.appendChild(particles);
      }
      particles.textContent = '';
      if (!t || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
      for (var i = 0; i < 18; i++) {
        var p = document.createElement('span');
        p.textContent = t.particles[i % t.particles.length];
        p.style.left = Math.round(Math.random() * 100) + '%';
        p.style.animationDuration = (9 + Math.random() * 10).toFixed(1) + 's';
        p.style.animationDelay = (-Math.random() * 14).toFixed(1) + 's';
        p.style.fontSize = (14 + Math.round(Math.random() * 16)) + 'px';
        particles.appendChild(p);
      }
    }

    /* ---- crown: a badge next to the crowned player's name wherever names are drawn ---- */
    function crownName() { return effects && effects.crown ? effects.crown.username.toLowerCase() : null; }
    function decorate(root) {
      var who = crownName();
      var scope = root && root.querySelectorAll ? root : document;
      scope.querySelectorAll('.chat-username, .t7-crownable').forEach(function (a) {
        var name = (a.dataset.t7name || a.textContent.replace(/^👑\s*/, '')).trim();
        a.dataset.t7name = name;
        var crowned = who && name.toLowerCase() === who;
        a.classList.toggle('t7-crowned', !!crowned);
        var has = a.dataset.t7crown === '1';
        if (crowned && !has) { a.textContent = '👑 ' + name; a.dataset.t7crown = '1'; }
        else if (!crowned && has) { a.textContent = name; a.dataset.t7crown = '0'; }
      });
    }

    /* ---- status chips (sale, spotlight, market, bounties) ---- */
    function chip(cls, html, href) {
      var el = document.createElement(href ? 'a' : 'div');
      el.className = 't7-chip ' + cls;
      if (href) el.href = href;
      el.innerHTML = html;
      return el;
    }
    function drawStrip() {
      if (!effects) return;
      if (!strip) {
        strip = document.createElement('div');
        strip.id = 't7-strip';
        document.body.appendChild(strip);
      }
      var now = Date.now();
      strip.textContent = '';
      var e = effects;
      if (e.sale) strip.appendChild(chip('t7-sale', '🏷️ ' + e.sale.percent + '% off the shop <small>' + fmtMs(e.sale.endsAt - now) + '</small>', 'shop.html'));
      if (e.spotlight) strip.appendChild(chip('t7-spot', '🎮 Spotlight: <b>' + esc(e.spotlight.gameName) + '</b> +' + e.spotlight.bonusPerMinute + '/min <small>' + fmtMs(e.spotlight.endsAt - now) + '</small>', 'play.html?c=games&g=' + encodeURIComponent(e.spotlight.gameId)));
      if (e.market) strip.appendChild(chip(e.market.kind === 'crash' ? 't7-crash' : 't7-boom', (e.market.kind === 'crash' ? '📉 Market Crash' : '📈 Market Boom') + ' ' + e.market.percent + '% <small>' + fmtMs(e.market.endsAt - now) + '</small>', 'market.html'));
      var me = (window.CURRENT_USER && CURRENT_USER.username || '').toLowerCase();
      (e.bounties || []).forEach(function (b) {
        var mine = b.target.toLowerCase() === me;
        var c = chip('t7-bounty', '🎯 <b>' + esc(b.target) + '</b> ' + b.amount + ' Seals' + (b.targetOnline ? '' : ' <small>(hiding)</small>') + (mine ? ' <small>(you!)</small>' : ''));
        if (!mine && window.CURRENT_USER) {
          c.style.cursor = 'pointer';
          c.title = 'Click to try to catch them';
          c.addEventListener('click', function () {
            req('/api/bounties/' + encodeURIComponent(b.id) + '/catch', 'POST', {}).then(function (r) {
              toast('Bounty collected', 'You caught ' + b.target + ' and won ' + r.amount + ' Seals!');
              if (typeof refreshUI === 'function') refreshUI();
            }).catch(function (err) { toast('Bounty', err.message); });
          });
        }
        strip.appendChild(c);
      });
      strip.classList.toggle('hidden', !strip.children.length);
    }
    function tickClock() {
      if (!effects) return;
      var now = Date.now();
      // Drop anything that has run out locally; the server will confirm with an effects push.
      ['theme', 'crown', 'market', 'sale', 'spotlight'].forEach(function (k) { if (effects[k] && effects[k].endsAt <= now) { effects[k] = null; applyAll(); } });
      drawStrip();
    }

    /* ---- treasure chest ---- */
    function removeChest() { if (chestEl) { chestEl.remove(); chestEl = null; } clearTimeout(chestTimer); }
    function showChest(d, secondsLeft) {
      removeChest();
      var b = document.createElement('button');
      b.type = 'button';
      b.id = 't7-chest';
      b.setAttribute('aria-label', 'Treasure chest - click to claim');
      b.innerHTML = '<span>🧰</span><small>Click me!</small>';
      b.style.left = (8 + Math.random() * 78) + '%';
      b.style.top = (18 + Math.random() * 60) + '%';
      b.addEventListener('click', function () {
        if (!window.CURRENT_USER) { toast('Treasure Chest', 'Sign in to open chests.'); return; }
        b.disabled = true;
        req('/api/tier7/chest/' + encodeURIComponent(d.id) + '/claim', 'POST', {}).then(function (r) {
          toast('Treasure Chest', 'You got there first! +' + r.amount + ' Seals');
          if (typeof refreshUI === 'function') refreshUI();
        }).catch(function (err) { toast('Treasure Chest', err.message); }).then(removeChest);
      });
      document.body.appendChild(b);
      chestEl = b;
      chestTimer = setTimeout(removeChest, (secondsLeft || 60) * 1000);
    }

    /* ---- applying a snapshot ---- */
    function applyAll() {
      if (!effects) return;
      applyTheme(effects.theme);
      decorate(document);
      drawStrip();
      listeners.forEach(function (fn) { try { fn(effects); } catch (e) { /* ignore */ } });
      if (effects.chest && !chestEl) showChest(effects.chest, effects.chest.remainingMs / 1000);
      if (!effects.chest && chestEl) removeChest();
    }
    function setEffects(e) { effects = stamp(e); applyAll(); }
    function refetch() { return fetch('/api/site-effects', { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(setEffects).catch(function () {}); }

    function onPush(d) {
      if (!d || !d.kind) return;
      if (d.effects) { var keepChest = chestEl; setEffects(d.effects); if (keepChest && !d.effects.chest) removeChest(); }
      switch (d.kind) {
        case 'announce': toast(d.title || 'Event', d.text || '', 8000); break;
        case 'chest': toast(d.title, d.text, 9000); break;
        case 'trivia':
          toast('Trivia Round - ' + d.amount + ' Seals', d.text + '  (answer in the public chat)', 15000);
          break;
        case 'trivia-end': case 'chest-end': toast(d.kind === 'chest-end' ? 'Treasure Chest' : 'Trivia Round', d.text || '', 9000); removeChest(); break;
        case 'room-mode': window.dispatchEvent(new CustomEvent('t7-room-mode', { detail: d })); break;
        default: break;
      }
    }

    function start() {
      refetch();
      if (typeof SiteEvents !== 'undefined') SiteEvents.on('tier7', function (e) { try { onPush(JSON.parse(e.data)); } catch (x) { /* ignore */ } });
      clockTimer = setInterval(tickClock, 1000);
      // New chat rows are drawn after load; keep the crown on them.
      new MutationObserver(function (muts) {
        if (!crownName()) return;
        muts.forEach(function (m) { m.addedNodes.forEach(function (n) { if (n.nodeType === 1) decorate(n); }); });
      }).observe(document.body, { childList: true, subtree: true });
    }
    return { start: start, get: function () { return effects; }, refetch: refetch, onChange: function (fn) { listeners.push(fn); if (effects) { try { fn(effects); } catch (e) { /* ignore */ } } }, toast: toast };
  })();

  /* ===================================================================== */
  /*  Admin half                                                            */
  /* ===================================================================== */
  var Admin = (function () {
    var STATE = null;
    var T = 'Severity — ';

    function sec(title, desc, inner) {
      return '<div class="admin-divider"></div><label class="field-label">' + T + title + '</label>' +
        (desc ? '<p class="modal-subtitle" style="margin-bottom:12px;">' + desc + '</p>' : '') +
        '<div class="overseer-box">' + inner + '<p class="form-error hidden" data-err></p><p class="form-success hidden" data-ok></p></div>';
    }
    var inp = function (id, ph, extra) { return '<input type="' + ((extra && extra.type) || 'text') + '" id="t7-' + id + '" placeholder="' + ph + '"' + (extra && extra.value !== undefined ? ' value="' + extra.value + '"' : '') + (extra && extra.min !== undefined ? ' min="' + extra.min + '"' : '') + ' style="flex:1;min-width:110px;">'; };
    var num = function (id, ph, value, min) { return inp(id, ph, { type: 'number', value: value, min: min === undefined ? 1 : min }); };
    var row = function () { return '<div class="overseer-row" style="flex-wrap:wrap;gap:8px;margin-bottom:8px;">' + Array.prototype.join.call(arguments, '') + '</div>'; };
    var btn = function (id, text, ghost) { return '<button class="' + (ghost ? 'btn-ghost' : 'btn-primary') + '" style="width:auto;" id="t7-' + id + '" type="button">' + text + '</button>'; };
    var sel = function (id, opts) { return '<select id="t7-' + id + '" style="flex:1;min-width:130px;">' + opts.map(function (o) { return '<option value="' + esc(o[0]) + '">' + esc(o[1]) + '</option>'; }).join('') + '</select>'; };
    var val = function (id) { var el = $('t7-' + id); return el ? el.value : ''; };

    // Runs fn, shows the result under the section that holds `id`, refreshes the state.
    function wire(id, fn, okText) {
      var b = $('t7-' + id);
      if (!b) return;
      b.addEventListener('click', function () {
        var box = b.closest('.overseer-box');
        var err = box.querySelector('[data-err]'), ok = box.querySelector('[data-ok]');
        err.classList.add('hidden'); ok.classList.add('hidden');
        b.disabled = true;
        Promise.resolve().then(fn).then(function (r) {
          var msg = typeof okText === 'function' ? okText(r) : okText;
          if (msg) { ok.textContent = msg; ok.classList.remove('hidden'); }
          return refresh();
        }).catch(function (e) { err.textContent = e.message || String(e); err.classList.remove('hidden'); })
          .then(function () { b.disabled = false; });
      });
    }
    function setList(id, items, empty) {
      var el = $(id);
      if (!el) return;
      el.innerHTML = items.length ? items.join('') : '<p class="modal-subtitle">' + empty + '</p>';
    }
    var userRow = function (name, tag, btnHtml) { return '<div class="granted-user-row"><span>' + esc(name) + '</span>' + (tag ? '<span class="owner-tag">' + tag + '</span>' : '') + btnHtml + '</div>'; };

    function setup() {
      var panel = $('tier3-panel');
      if (!panel || $('t7-chest-amount')) return;
      var wrap = document.createElement('div');
      wrap.innerHTML =
        sec('Frontman access', 'Grant or revoke Frontman, or give it for a set number of hours — it ends by itself. Accounts marked “owner” come from TIER6_USERNAMES / tier6.json and can only be removed there.',
          row(inp('fm-user', 'Username'), num('fm-hours', 'Hours (temporary)', 24)) +
          row(btn('fm-grant', 'Grant Frontman'), btn('fm-temp', 'Grant for hours', true)) +
          '<div id="t7-fm-list" class="granted-user-list"></div>') +
        sec('Treasure Chest', 'Puts a chest on everyone’s screen. The first person to click it wins the Seals (they are minted and logged).',
          row(num('chest-amount', 'Seals', 50), num('chest-seconds', 'Seconds it stays', 60)) +
          row(inp('chest-msg', 'Message (optional)')) + btn('chest-go', 'Drop chest')) +
        sec('Trivia Round', 'Ask a question. The first correct answer typed in a public chat room wins. Separate several accepted answers with |.',
          row(inp('trivia-q', 'Question')) + row(inp('trivia-a', 'Answer (or answer1 | answer2)')) +
          row(num('trivia-amount', 'Seals', 50), num('trivia-seconds', 'Seconds', 60)) +
          row(btn('trivia-go', 'Start trivia'), btn('trivia-stop', 'Cancel round', true))) +
        sec('Market Crash / Boom', 'Scales every stock price for a while. It is applied to what players see and trade at; the underlying prices keep moving as usual.',
          row(sel('mk-kind', [['crash', 'Market Crash (cheaper)'], ['boom', 'Market Boom (pricier)']]), num('mk-percent', 'Percent', 30), num('mk-minutes', 'Minutes', 15)) +
          row(btn('mk-go', 'Start'), btn('mk-stop', 'End early', true)) + '<div id="t7-mk-status" class="modal-subtitle"></div>') +
        sec('Shop Sale', 'Discounts every paid shop item for everyone.',
          row(num('sale-percent', 'Percent off', 25), num('sale-minutes', 'Minutes', 60)) +
          row(inp('sale-msg', 'Message (optional)')) + row(btn('sale-go', 'Start sale'), btn('sale-stop', 'End early', true)) + '<div id="t7-sale-status" class="modal-subtitle"></div>') +
        sec('Bounty', 'Put a Seal reward on a player. Whoever clicks the bounty while that player is online collects it. Hidden (Ghost Mode) players can’t be caught.',
          row(inp('bounty-user', 'Player'), num('bounty-amount', 'Reward', 100), num('bounty-hours', 'Hours', 24)) +
          row(inp('bounty-note', 'Note (optional)')) + btn('bounty-go', 'Place bounty') + '<div id="t7-bounty-list" class="granted-user-list" style="margin-top:10px;"></div>') +
        sec('Crown', 'Gives one player a crown next to their name for a while.',
          row(inp('crown-user', 'Player'), num('crown-minutes', 'Minutes', 60)) + row(btn('crown-go', 'Crown'), btn('crown-stop', 'Remove crown', true)) + '<div id="t7-crown-status" class="modal-subtitle"></div>') +
        sec('Theme Takeover', 'Reskins the whole site for everyone (colors and falling emoji) until it runs out.',
          row(sel('theme-id', []), num('theme-minutes', 'Minutes', 60)) + row(btn('theme-go', 'Apply theme'), btn('theme-stop', 'Restore normal', true)) + '<div id="t7-theme-status" class="modal-subtitle"></div>') +
        sec('Shadow Mute', 'Their messages show up for them, and for nobody else. They aren’t told, and nobody is pinged by what they write.',
          row(inp('sm-user', 'Username'), num('sm-minutes', 'Minutes (0 = until lifted)', 0, 0)) + row(inp('sm-reason', 'Reason (staff only)')) + btn('sm-go', 'Shadow mute') + '<div id="t7-sm-list" class="granted-user-list" style="margin-top:10px;"></div>') +
        sec('Slow mode & chat freeze', 'Slow mode adds a cooldown between each person’s messages in a room. A freeze stops everyone talking for a while. Tier 3 and up can always talk, and DMs are never affected.',
          row(sel('room', [])) + row(num('slow-seconds', 'Cooldown seconds (0 = off)', 5, 0), btn('slow-go', 'Set slow mode')) +
          row(num('freeze-minutes', 'Freeze minutes', 10), btn('freeze-go', 'Freeze room'), btn('unfreeze-go', 'Unfreeze', true)) + '<div id="t7-room-status" class="modal-subtitle"></div>') +
        sec('Signup lock', 'Pauses new account registration. Existing accounts can still sign in.',
          row(num('lock-minutes', 'Minutes', 60), inp('lock-msg', 'Message shown (optional)')) + row(btn('lock-go', 'Lock sign-ups'), btn('lock-stop', 'Unlock', true)) + '<div id="t7-lock-status" class="modal-subtitle"></div>') +
        sec('Ghost mode', 'Hides you from the online-users list for everyone except other Severity accounts, and stops you being catchable.',
          '<label class="overseer-check"><input type="checkbox" id="t7-ghost"> Hide me from the online list</label>') +
        sec('Scheduled events', 'Run a Seal Rain or Lucky Hour at a set time, once or on a repeat. Times are in your own time zone. If the server is asleep for more than 10 minutes past the time, that run is skipped instead of firing late.',
          row(sel('sch-type', [['seal-rain', 'Seal Rain'], ['double-seals', 'Lucky Hour']]), num('sch-amount', 'Seals each', 10), num('sch-minutes', 'Lucky Hour minutes', 30), num('sch-mult', 'Multiplier', 2, 2)) +
          row(sel('sch-repeat', [['once', 'Once'], ['daily', 'Every day'], ['weekly', 'On days of the week']]), '<input type="datetime-local" id="t7-sch-at" style="flex:1;min-width:190px;">', '<input type="time" id="t7-sch-time" class="hidden" value="18:00" style="min-width:110px;">') +
          '<div id="t7-sch-days" class="overseer-row hidden" style="gap:10px;margin-bottom:8px;">' + ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(function (d, i) { return '<label class="overseer-check"><input type="checkbox" data-day="' + i + '"> ' + d + '</label>'; }).join('') + '</div>' +
          btn('sch-go', 'Add schedule') + '<div id="t7-sch-list" class="granted-user-list" style="margin-top:10px;"></div>') +
        sec('Game spotlight', 'Features a game on the homepage and gives players bonus Seals for the time they play it (measured by the server), up to a cap per player.',
          row(sel('sp-game', [])) + row(num('sp-rate', 'Bonus Seals per minute', 2, 0.5), num('sp-cap', 'Max per player', 25), num('sp-hours', 'Hours', 24)) +
          row(btn('sp-go', 'Start spotlight'), btn('sp-stop', 'End early', true)) + '<div id="t7-sp-status" class="modal-subtitle"></div>') +
        sec('Recent events', '', '<div id="t7-history" class="granted-user-list"></div>');
      panel.appendChild(wrap);
      bind();
      refresh();
      setInterval(function () { if ($('t7-chest-amount') && $('admin-overlay') && !$('admin-overlay').classList.contains('hidden')) refresh(); }, 15000);
    }

    function bind() {
      wire('fm-grant', function () { return req('/api/tier7/frontmen', 'POST', { username: val('fm-user') }); }, 'Frontman granted.');
      wire('fm-temp', function () { return req('/api/tier7/frontmen/temp', 'POST', { username: val('fm-user'), hours: val('fm-hours') }); }, 'Temporary Frontman granted.');
      wire('chest-go', function () { return req('/api/tier7/chest', 'POST', { amount: val('chest-amount'), seconds: val('chest-seconds'), message: val('chest-msg') }); }, 'Chest dropped.');
      wire('trivia-go', function () { return req('/api/tier7/trivia', 'POST', { question: val('trivia-q'), answer: val('trivia-a'), amount: val('trivia-amount'), seconds: val('trivia-seconds') }); }, 'Trivia started.');
      wire('trivia-stop', function () { return req('/api/tier7/trivia', 'DELETE'); }, 'Round cancelled.');
      wire('mk-go', function () { return req('/api/tier7/market-event', 'POST', { kind: val('mk-kind'), percent: val('mk-percent'), minutes: val('mk-minutes') }); }, 'Market event started.');
      wire('mk-stop', function () { return req('/api/tier7/market-event', 'DELETE'); }, 'Ended.');
      wire('sale-go', function () { return req('/api/tier7/sale', 'POST', { percent: val('sale-percent'), minutes: val('sale-minutes'), message: val('sale-msg') }); }, 'Sale started.');
      wire('sale-stop', function () { return req('/api/tier7/sale', 'DELETE'); }, 'Sale ended.');
      wire('bounty-go', function () { return req('/api/tier7/bounties', 'POST', { username: val('bounty-user'), amount: val('bounty-amount'), hours: val('bounty-hours'), note: val('bounty-note') }); }, 'Bounty placed.');
      wire('crown-go', function () { return req('/api/tier7/crown', 'POST', { username: val('crown-user'), minutes: val('crown-minutes') }); }, 'Crowned.');
      wire('crown-stop', function () { return req('/api/tier7/crown', 'DELETE'); }, 'Crown removed.');
      wire('theme-go', function () { return req('/api/tier7/theme', 'POST', { theme: val('theme-id'), minutes: val('theme-minutes') }); }, 'Theme applied.');
      wire('theme-stop', function () { return req('/api/tier7/theme', 'DELETE'); }, 'Theme removed.');
      wire('sm-go', function () { return req('/api/tier7/shadow-mutes', 'POST', { username: val('sm-user'), minutes: val('sm-minutes'), reason: val('sm-reason') }); }, 'Shadow muted.');
      wire('slow-go', function () { return req('/api/tier7/rooms/' + encodeURIComponent(val('room')) + '/slow', 'POST', { seconds: val('slow-seconds') }); }, 'Slow mode updated.');
      wire('freeze-go', function () { return req('/api/tier7/rooms/' + encodeURIComponent(val('room')) + '/freeze', 'POST', { minutes: val('freeze-minutes') }); }, 'Room frozen.');
      wire('unfreeze-go', function () { return req('/api/tier7/rooms/' + encodeURIComponent(val('room')) + '/freeze', 'DELETE'); }, 'Room unfrozen.');
      wire('lock-go', function () { return req('/api/tier7/signup-lock', 'POST', { minutes: val('lock-minutes'), message: val('lock-msg') }); }, 'Sign-ups locked.');
      wire('lock-stop', function () { return req('/api/tier7/signup-lock', 'DELETE'); }, 'Sign-ups unlocked.');
      wire('sp-go', function () { return req('/api/tier7/spotlight', 'POST', { gameId: val('sp-game'), bonusPerMinute: val('sp-rate'), maxPerPlayer: val('sp-cap'), hours: val('sp-hours') }); }, 'Spotlight started.');
      wire('sp-stop', function () { return req('/api/tier7/spotlight', 'DELETE'); }, 'Spotlight ended.');

      $('t7-ghost').addEventListener('change', function (e) {
        var box = e.target;
        req('/api/tier7/ghost', 'POST', { enabled: box.checked }).catch(function (err) { box.checked = !box.checked; alert(err.message); });
      });

      var syncRepeat = function () {
        var r = val('sch-repeat');
        $('t7-sch-at').classList.toggle('hidden', r !== 'once');
        $('t7-sch-time').classList.toggle('hidden', r === 'once');
        $('t7-sch-days').classList.toggle('hidden', r !== 'weekly');
      };
      var syncType = function () {
        var rain = val('sch-type') === 'seal-rain';
        $('t7-sch-amount').classList.toggle('hidden', !rain);
        $('t7-sch-minutes').classList.toggle('hidden', rain);
        $('t7-sch-mult').classList.toggle('hidden', rain);
      };
      $('t7-sch-repeat').addEventListener('change', syncRepeat);
      $('t7-sch-type').addEventListener('change', syncType);
      syncRepeat(); syncType();
      wire('sch-go', function () {
        var type = val('sch-type'), repeat = val('sch-repeat');
        var body = { type: type, repeat: repeat };
        if (type === 'seal-rain') body.amount = val('sch-amount'); else { body.minutes = val('sch-minutes'); body.multiplier = val('sch-mult'); }
        if (repeat === 'once') {
          var at = val('sch-at');
          if (!at) throw new Error('Pick a date and time.');
          body.at = new Date(at).toISOString(); // datetime-local is the admin's local time
        } else {
          var t = (val('sch-time') || '').split(':');
          body.hour = Number(t[0]); body.minute = Number(t[1]);
          body.tzOffset = new Date().getTimezoneOffset();
          if (repeat === 'weekly') body.days = Array.prototype.map.call(document.querySelectorAll('#t7-sch-days input:checked'), function (c) { return Number(c.dataset.day); });
        }
        return req('/api/tier7/schedule', 'POST', body);
      }, 'Schedule added.');
    }

    function fillSelect(id, opts, keep) {
      var s = $('t7-' + id);
      if (!s) return;
      var prev = s.value;
      s.innerHTML = opts.map(function (o) { return '<option value="' + esc(o[0]) + '">' + esc(o[1]) + '</option>'; }).join('');
      if (keep && opts.some(function (o) { return o[0] === prev; })) s.value = prev;
    }
    function act(selector, fn) {
      document.querySelectorAll(selector).forEach(function (b) {
        b.addEventListener('click', function () {
          b.disabled = true;
          Promise.resolve(fn(b)).then(refresh).catch(function (e) { alert(e.message); b.disabled = false; });
        });
      });
    }
    function status(id, text) { var el = $(id); if (el) el.textContent = text; }

    function refresh() {
      return Promise.all([req('/api/tier7/state'), req('/api/tier7/frontmen')]).then(function (r) {
        STATE = r[0]; var fm = r[1];
        var now = Date.now();
        var ef = STATE.effects;
        if (!ef) return;

        var rows = [];
        (fm.granted || []).forEach(function (u) { rows.push(userRow(u, '', '<button class="chip-btn" data-fm-revoke="' + esc(u) + '">Revoke</button>')); });
        (fm.temporary || []).forEach(function (t) { rows.push(userRow(t.username, 'temp · ' + fmtMs(t.remainingMs) + ' left', '<button class="chip-btn" data-fm-revoke="' + esc(t.username) + '">Revoke</button>')); });
        var granted = new Set((fm.granted || []).map(function (u) { return u.toLowerCase(); }));
        (fm.configured || []).filter(function (u) { return !granted.has(u.toLowerCase()); }).forEach(function (u) { rows.push(userRow(u, 'owner', '')); });
        setList('t7-fm-list', rows, 'Nobody has been granted Frontman here.');
        act('[data-fm-revoke]', function (b) { return req('/api/tier7/frontmen/' + encodeURIComponent(b.dataset.fmRevoke), 'DELETE'); });

        fillSelect('theme-id', STATE.themes.map(function (t) { return [t.id, t.label]; }), true);
        fillSelect('room', STATE.rooms.map(function (r) { return [r.id, '# ' + r.name]; }), true);
        fillSelect('sp-game', STATE.games.map(function (g) { return [g.id, g.name]; }), true);
        $('t7-ghost').checked = !!STATE.ghost;

        status('t7-mk-status', ef.market ? (ef.market.kind === 'crash' ? 'Crash' : 'Boom') + ' ' + ef.market.percent + '% — ' + fmtMs(ef.market.remainingMs) + ' left.' : 'No market event running.');
        status('t7-sale-status', ef.sale ? ef.sale.percent + '% off — ' + fmtMs(ef.sale.remainingMs) + ' left.' : 'No sale running.');
        status('t7-crown-status', ef.crown ? ef.crown.username + ' is crowned — ' + fmtMs(ef.crown.remainingMs) + ' left.' : 'Nobody is crowned.');
        status('t7-theme-status', ef.theme ? ef.theme.label + ' — ' + fmtMs(ef.theme.remainingMs) + ' left.' : 'Normal theme.');
        status('t7-lock-status', STATE.signupLock ? 'Locked — ' + fmtMs(STATE.signupLock.remainingMs) + ' left.' : 'Sign-ups are open.');
        status('t7-sp-status', ef.spotlight ? ef.spotlight.gameName + ' — ' + fmtMs(ef.spotlight.remainingMs) + ' left.' : 'No spotlight running.');

        var room = STATE.rooms.find(function (r) { return r.id === val('room'); });
        status('t7-room-status', room ? (room.slowSeconds ? 'Slow mode: ' + room.slowSeconds + 's. ' : 'Slow mode off. ') + (room.frozen ? 'Frozen for ' + fmtMs(room.frozenFor) + ' more.' : 'Not frozen.') : '');

        setList('t7-bounty-list', ef.bounties.map(function (b) {
          return userRow(b.target + ' — ' + b.amount + ' Seals', fmtMs(b.remainingMs) + ' left', '<button class="chip-btn" data-bounty-rm="' + esc(b.id) + '">Remove</button>');
        }), 'No bounties out.');
        act('[data-bounty-rm]', function (b) { return req('/api/tier7/bounties/' + encodeURIComponent(b.dataset.bountyRm), 'DELETE'); });

        setList('t7-sm-list', STATE.shadowMuted.map(function (m) {
          return userRow(m.username, m.until ? fmtMs(m.until - now) + ' left' : 'until lifted', '<button class="chip-btn" data-sm-rm="' + esc(m.username) + '">Lift</button>');
        }), 'Nobody is shadow-muted.');
        act('[data-sm-rm]', function (b) { return req('/api/tier7/shadow-mutes/' + encodeURIComponent(b.dataset.smRm), 'DELETE'); });

        var days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        setList('t7-sch-list', STATE.schedules.map(function (s) {
          var what = s.label + (s.type === 'seal-rain' ? ' (+' + s.event.amount + ')' : ' (x' + s.event.multiplier + ', ' + s.event.minutes + 'm)');
          var when = s.repeat === 'once' ? new Date(s.at).toLocaleString()
            : (s.repeat === 'daily' ? 'daily' : (s.days || []).map(function (d) { return days[d]; }).join(' ')) + ' at ' + String(s.hour).padStart(2, '0') + ':' + String(s.minute).padStart(2, '0') + ' (local to whoever set it)';
          var next = s.enabled && s.nextRunAt ? 'next ' + new Date(s.nextRunAt).toLocaleString() : (s.enabled ? '' : 'off');
          return userRow(what + ' — ' + when, next + (s.lastResult ? ' · last: ' + s.lastResult : ''),
            '<button class="chip-btn" data-sch-toggle="' + esc(s.id) + '">' + (s.enabled ? 'Pause' : 'Resume') + '</button><button class="chip-btn" data-sch-del="' + esc(s.id) + '">Delete</button>');
        }), 'Nothing scheduled.');
        act('[data-sch-toggle]', function (b) { return req('/api/tier7/schedule/' + encodeURIComponent(b.dataset.schToggle) + '/toggle', 'POST', {}); });
        act('[data-sch-del]', function (b) { return req('/api/tier7/schedule/' + encodeURIComponent(b.dataset.schDel), 'DELETE'); });

        setList('t7-history', STATE.history.slice(0, 12).map(function (h) { return userRow(h.label + (h.detail ? ' — ' + h.detail : ''), new Date(h.at).toLocaleTimeString() + ' · ' + esc(h.by || ''), ''); }), 'Nothing yet.');
      }).catch(function () { /* the panel keeps its last state */ });
    }

    return { setup: setup, refresh: refresh };
  })();

  window.Tier7Admin = Admin;
  window.Tier7Live = Live;

  // Sign-up lock and chat rules reach the page as plain API errors, which the existing forms already show.
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', Live.start); else Live.start();
})();

// Homepage "Game Spotlight" card (index.html only).
(function () {
  function draw(e) {
    var card = document.getElementById('t7-spotlight-card');
    if (!card) return;
    var sp = e && e.spotlight;
    card.classList.toggle('hidden', !sp);
    if (!sp) return;
    card.href = 'play.html?c=games&g=' + encodeURIComponent(sp.gameId);
    card.innerHTML = '<span class="t7-spot-tag">GAME SPOTLIGHT</span><b></b><span>Play it for <b>+' + sp.bonusPerMinute + '</b> bonus Seals per minute (up to ' + sp.maxPerPlayer + ').</span>';
    card.querySelector('b').textContent = sp.gameName;
  }
  window.addEventListener('DOMContentLoaded', function () { if (window.Tier7Live) Tier7Live.onChange(draw); });
})();

/* Goat powers: the "Goat" group in the Admin Panel (poll veto, take shares / net worth, tax, revoke chat)
 * and the taxed player's "pay up" bar. Server side: server/goat-powers.js. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var req = function (path, method, body) {
    return API._req(path, { method: method || 'GET', body: body === undefined ? undefined : JSON.stringify(body) });
  };
  var fmt = function (n) { return Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 }); };

  /* ---- the taxed player: a bar with a Pay button ---- */
  var bar = null;
  function drawTax(t) {
    if (!t || !(t.owed > 0)) { if (bar) { bar.remove(); bar = null; } return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'goat-tax-bar';
      bar.innerHTML = '<span class="goat-tax-text"></span><button type="button" class="btn-primary goat-tax-pay">Pay</button><span class="goat-tax-err"></span>';
      document.body.appendChild(bar);
      bar.querySelector('.goat-tax-pay').addEventListener('click', function () {
        var err = bar.querySelector('.goat-tax-err');
        err.textContent = '';
        req('/api/tax/pay', 'POST', {}).then(function (r) { drawTax({ owed: r.owed }); if (r.owed > 0) loadTax(); })
          .catch(function (e) { err.textContent = e.message || String(e); });
      });
    }
    bar.querySelector('.goat-tax-text').textContent = 'You owe ' + fmt(t.owed) + ' Seals in tax' + (t.reason ? ' (' + t.reason + ')' : '') + '. Until it is paid you can’t play games or chat.';
  }
  function loadTax() {
    return fetch('/api/tax', { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(drawTax).catch(function () {});
  }
  function onGoat(e) {
    var d; try { d = JSON.parse(e.data); } catch (x) { return; }
    if (d && d.kind === 'tax') loadTax();
  }
  function startTax() {
    loadTax();
    if (typeof SiteEvents !== 'undefined') SiteEvents.on('goat', onGoat);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startTax); else startTax();

  /* ---- admin panel group ---- */
  var T = 'Goat — ';
  function sec(title, desc, inner) {
    return '<div class="admin-divider"></div><label class="field-label">' + T + title + '</label>' +
      (desc ? '<p class="modal-subtitle" style="margin-bottom:12px;">' + desc + '</p>' : '') +
      '<div class="overseer-box">' + inner + '<p class="form-error hidden" data-err></p><p class="form-success hidden" data-ok></p></div>';
  }
  var inp = function (id, ph, type, extra) { return '<input type="' + (type || 'text') + '" id="gt-' + id + '" placeholder="' + ph + '" ' + (extra || '') + ' style="flex:1;min-width:110px;">'; };
  var row = function () { return '<div class="overseer-row" style="flex-wrap:wrap;gap:8px;margin-bottom:8px;">' + Array.prototype.join.call(arguments, '') + '</div>'; };
  var btn = function (id, text, ghost) { return '<button class="' + (ghost ? 'btn-ghost' : 'btn-primary') + '" style="width:auto;" id="gt-' + id + '" type="button">' + text + '</button>'; };
  var val = function (id) { var el = $('gt-' + id); return el ? el.value : ''; };
  var userRow = function (left, right) { return '<div class="granted-user-row"><span>' + left + '</span>' + right + '</div>'; };

  function box(id) { var b = $('gt-' + id); return b ? b.closest('.overseer-box') : null; }
  function say(id, ok, text) {
    var b = box(id); if (!b) return;
    var err = b.querySelector('[data-err]'), good = b.querySelector('[data-ok]');
    err.classList.add('hidden'); good.classList.add('hidden');
    var el = ok ? good : err; el.textContent = text; el.classList.remove('hidden');
  }
  function wire(id, fn, okText, after) {
    var b = $('gt-' + id);
    if (!b) return;
    b.addEventListener('click', function () {
      b.disabled = true;
      Promise.resolve().then(fn).then(function (r) { say(id, true, typeof okText === 'function' ? okText(r) : okText); if (after) after(r); })
        .catch(function (e) { say(id, false, e.message || String(e)); })
        .then(function () { b.disabled = false; });
    });
  }

  function loadPolls() {
    return req('/api/goat/polls').then(function (list) {
      var el = $('gt-polls');
      if (!el) return;
      el.innerHTML = list.slice(0, 15).map(function (p) {
        var state = p.vetoed ? 'vetoed by ' + esc(p.vetoedBy) : p.closed ? 'closed' : 'open';
        var action = p.vetoed ? '' : p.byOwner ? '<span class="owner-tag">owner’s poll</span>' : '<button type="button" class="btn-ghost" data-gt-veto="' + esc(p.id) + '" style="width:auto;">Veto</button>';
        return userRow('<b>' + esc(p.question) + '</b> <small>by ' + esc(p.createdBy || '?') + ' · ' + state + ' · ' + p.votes + ' votes</small>', action);
      }).join('') || '<p class="modal-subtitle">No polls.</p>';
    }).catch(function () {});
  }
  function loadTaxed() {
    return req('/api/goat/tax').then(function (list) {
      var el = $('gt-taxed'); if (!el) return;
      el.innerHTML = list.map(function (t) { return userRow(esc(t.username) + ' owes <b>' + fmt(t.owed) + '</b> <small>' + esc(t.reason) + '</small>', '<button type="button" class="btn-ghost" data-gt-waive="' + esc(t.username) + '" style="width:auto;">Waive</button>'); }).join('') || '<p class="modal-subtitle">Nobody owes tax.</p>';
    }).catch(function () {});
  }
  function loadRevoked() {
    return req('/api/goat/chat-revoked').then(function (list) {
      var el = $('gt-revoked'); if (!el) return;
      el.innerHTML = list.map(function (t) { return userRow(esc(t.username) + ' <small>' + esc(t.reason) + '</small>', '<button type="button" class="btn-ghost" data-gt-restore="' + esc(t.username) + '" style="width:auto;">Give chat back</button>'); }).join('') || '<p class="modal-subtitle">Nobody’s chat is revoked.</p>';
    }).catch(function () {});
  }

  function setup() {
    var panel = $('tier3-panel');
    if (!panel || $('gt-polls')) return;
    var wrap = document.createElement('div');
    wrap.innerHTML =
      sec('Veto polls', 'Cancel a poll an admin made: it closes at once and disappears for everyone. A poll made by the owner (a Severity) can’t be vetoed.', '<div id="gt-polls" class="granted-user-list"></div>') +
      sec('Take shares or net worth', 'Takes a player’s shares (all of them, or just one stock), or their whole net worth: every share and all their Seals. It can’t be undone.',
        row(inp('seize-user', 'Username'), inp('seize-symbol', 'Stock symbol (optional, shares only)')) +
        row('<select id="gt-seize-what" style="flex:1;min-width:130px;"><option value="shares">Take shares</option><option value="networth">Take net worth (shares + Seals)</option></select>', btn('seize-go', 'Take'))) +
      sec('Tax', 'Tax a player from 1 to 1,000,000,000,000,000 Seals. Until they pay it they can’t play games or chat. You can waive it.',
        row(inp('tax-user', 'Username'), inp('tax-amount', 'Amount (1 to 1 quadrillion)', 'number', 'min="1" max="1000000000000000" step="any"')) +
        row(inp('tax-reason', 'Reason (optional)')) + row(btn('tax-go', 'Levy tax')) + '<div id="gt-taxed" class="granted-user-list"></div>') +
      sec('Revoke chat', 'Takes a player’s chat away until you give it back. They can still read.',
        row(inp('rv-user', 'Username'), inp('rv-reason', 'Reason (optional)')) + row(btn('rv-go', 'Revoke chat')) + '<div id="gt-revoked" class="granted-user-list"></div>');
    panel.appendChild(wrap);

    wire('seize-go', function () {
      var what = val('seize-what');
      if (what === 'networth' && !confirm('Take ' + val('seize-user') + '’s entire net worth (all shares and Seals)?')) return Promise.reject(new Error('Cancelled.'));
      return req('/api/goat/market/seize', 'POST', { username: val('seize-user'), what: what, symbol: what === 'shares' ? val('seize-symbol') : '' });
    }, function (r) { return 'Taken: ' + (Object.keys(r.shares).length ? Object.keys(r.shares).map(function (k) { return r.shares[k] + ' ' + k; }).join(', ') : 'no shares') + (r.seals > 0 ? ' and ' + fmt(r.seals) + ' Seals' : '') + '.'; });
    wire('tax-go', function () { return req('/api/goat/tax', 'POST', { username: val('tax-user'), amount: val('tax-amount'), reason: val('tax-reason') }); }, function (r) { return 'Taxed. They now owe ' + fmt(r.owed) + '.'; }, loadTaxed);
    wire('rv-go', function () { return req('/api/goat/chat-revoke', 'POST', { username: val('rv-user'), reason: val('rv-reason') }); }, 'Chat revoked.', loadRevoked);

    // The panel organizer moves these sections around, so listen on the document rather than the panel.
    document.addEventListener('click', function (e) {
      var t = e.target; if (!t || !t.getAttribute) return;
      var id;
      if ((id = t.getAttribute('data-gt-veto'))) {
        if (!confirm('Veto this poll? It closes now and can’t be brought back.')) return;
        req('/api/goat/polls/' + encodeURIComponent(id) + '/veto', 'POST', {}).then(loadPolls).catch(function (err) { alert(err.message || String(err)); });
      } else if ((id = t.getAttribute('data-gt-waive'))) {
        req('/api/goat/tax/waive', 'POST', { username: id }).then(loadTaxed).catch(function (err) { alert(err.message || String(err)); });
      } else if ((id = t.getAttribute('data-gt-restore'))) {
        req('/api/goat/chat-revoke/' + encodeURIComponent(id), 'DELETE').then(loadRevoked).catch(function (err) { alert(err.message || String(err)); });
      }
    });
    loadPolls(); loadTaxed(); loadRevoked();
  }
  window.GoatAdmin = { setup: setup };
})();

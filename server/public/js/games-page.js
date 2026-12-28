// ── GAME/TOOL GRID PAGE ─────────────────────────────────────────
// COLLECTION is set inline in 1.html ("games") / tools.html ("tools")
let ITEMS = [];
let TRENDING = []; // [{ id, rank, players, minutes }] — Games page only
let FAVORITES = new Set(); // game ids the signed-in user has starred — Games page only

// ── PAGINATION ───────────────────────────────────────────────────
// Only one page of cards is built at a time, so the browser never has to
// fetch every thumbnail up front. Images below are also lazy-loaded.
let RATINGS = {}; // { gameId: { up, down, score, mine } } — Games page only
let UNRATED = 0.5;

// Best rated first. Ties (including every unrated game) keep the library's order.
function byRating(list) {
  if (COLLECTION !== 'games') return list;
  const s = g => (RATINGS[g.id] ? RATINGS[g.id].score : UNRATED);
  return [...list].sort((a, b) => s(b) - s(a));
}

async function loadRatings() {
  if (COLLECTION !== 'games') return;
  try {
    const res = await API.getRatings();
    RATINGS = res.items || {};
    UNRATED = res.unrated;
  } catch { RATINGS = {}; } // offline or older server: library order
}

const rateIcon = d => `<svg class="rate-icon" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="vertical-align:-3px"><path d="${d}"/></svg>`;
const RATE_UP = rateIcon('M9 13a1 1 0 0 0-1-1H5.061a1 1 0 0 1-.75-1.811l6.836-6.835a1.207 1.207 0 0 1 1.707 0l6.835 6.835a1 1 0 0 1-.75 1.811H16a1 1 0 0 0-1 1v6a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1z');
const RATE_DOWN = rateIcon('M15 11a1 1 0 0 0 1 1h2.939a1 1 0 0 1 .75 1.811l-6.835 6.836a1.207 1.207 0 0 1-1.707 0L4.31 13.81a1 1 0 0 1 .75-1.811H8a1 1 0 0 0 1-1V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1z');
document.head.appendChild(Object.assign(document.createElement('style'), { textContent: '.rate-btn[aria-pressed="true"] .rate-icon { fill: currentColor; }' }));

function rateButtons(id) {
  const r = RATINGS[id] || { up: 0, down: 0, mine: 0 };
  const btn = (vote, emoji, count, label) =>
    `<button type="button" class="rate-btn" data-id="${escapeHtml(id)}" data-vote="${vote}" aria-pressed="${r.mine === vote}" aria-label="${label}, ${count} so far" title="${label}">${emoji} ${count}</button>`;
  return `<div class="rate-row">${btn(1, RATE_UP, r.up, 'Like')}${btn(-1, RATE_DOWN, r.down, 'Dislike')}</div>`;
}

// Updates the buttons in place; the new order applies on the next search, page turn or load,
// so a card never jumps away from under the pointer.
async function rate(id, vote) {
  if (!CURRENT_USER) return openAuth();
  const mine = RATINGS[id] ? RATINGS[id].mine : 0;
  try {
    RATINGS[id] = await API.rateGame(id, mine === vote ? 0 : vote);
  } catch (err) {
    return SealDialog.alert(err.message || 'Could not save your rating.');
  }
  // the grid may have been redrawn while saving, so look the buttons up now
  document.querySelectorAll('.rate-btn').forEach(btn => {
    if (btn.dataset.id !== id) return;
    const v = Number(btn.dataset.vote), count = v === 1 ? RATINGS[id].up : RATINGS[id].down;
    const label = v === 1 ? 'Like' : 'Dislike';
    btn.innerHTML = `${v === 1 ? RATE_UP : RATE_DOWN} ${count}`;
    btn.setAttribute('aria-pressed', RATINGS[id].mine === v);
    btn.setAttribute('aria-label', `${label}, ${count} so far`);
  });
}

const PAGE_SIZE = 24;
let page = 1;
let lastQuery = '';

(function injectPagerStyles() {
  const st = document.createElement('style');
  st.textContent = `
    :root:root:root:root .pager { display:flex; flex-wrap:wrap; align-items:center; justify-content:center; gap:8px; margin:28px 0 8px; }
    :root:root:root:root .pager-btn { min-width:42px; height:42px; padding:0 14px; border-radius:999px; cursor:pointer;
      font:inherit; font-weight:600; font-size:14.5px; color:var(--text); background:transparent;
      border:2px dashed var(--border-2); transition:border-color .12s, color .12s, transform .08s; }
    :root:root:root:root .pager-btn:hover:not(:disabled):not(.on) { border-color:#f49bc8; color:#f49bc8; }
    :root:root:root:root .pager-btn.on { background:#f49bc8; color:#25102f; border:2px solid #0e0a12; box-shadow:3px 3px 0 #c58bea; cursor:default; }
    :root:root:root:root .pager-btn:disabled { opacity:.35; cursor:not-allowed; }
    :root:root:root:root .pager-gap { color:var(--text-3); padding:0 2px; }
    :root:root:root:root .pager-count { flex-basis:100%; text-align:center; font-size:13px; color:var(--text-3); margin-top:4px; }
    :root:root:root:root #game-grid { scroll-margin-top:90px; }
    :root:root:root:root .rate-row { display:flex; gap:8px; margin-top:10px; }
    :root:root:root:root .rate-btn { font:inherit; font-size:13px; cursor:pointer; padding:4px 12px; border-radius:999px; color:var(--text); background:transparent; border:2px solid var(--border-2); }
    :root:root:root:root .rate-btn[aria-pressed="true"] { background:#f49bc8; color:#25102f; border-color:#0e0a12; }
  `;
  document.head.appendChild(st);
})();

function pageNumbers(cur, total) {
  // 1 … 4 5 [6] 7 8 … 20
  const out = [];
  for (let n = 1; n <= total; n++) {
    if (n === 1 || n === total || Math.abs(n - cur) <= 1 || (cur <= 3 && n <= 4) || (cur >= total - 2 && n >= total - 3)) out.push(n);
    else if (out[out.length - 1] !== '…') out.push('…');
  }
  return out;
}

function renderPager(total, pages) {
  let nav = $('pager');
  if (!nav) {
    nav = document.createElement('nav');
    nav.id = 'pager';
    nav.className = 'pager';
    nav.setAttribute('aria-label', 'Pages');
    $('game-grid').insertAdjacentElement('afterend', nav);
  }
  if (pages <= 1) { nav.innerHTML = ''; nav.classList.add('hidden'); return; }
  nav.classList.remove('hidden');
  const from = (page - 1) * PAGE_SIZE + 1;
  const to = Math.min(page * PAGE_SIZE, total);
  nav.innerHTML =
    `<button class="pager-btn" data-page="${page - 1}" ${page === 1 ? 'disabled' : ''} aria-label="Previous page">Prev</button>` +
    pageNumbers(page, pages).map(n => n === '…'
      ? '<span class="pager-gap">…</span>'
      : `<button class="pager-btn${n === page ? ' on' : ''}" data-page="${n}" ${n === page ? 'aria-current="page"' : ''}>${n}</button>`).join('') +
    `<button class="pager-btn" data-page="${page + 1}" ${page === pages ? 'disabled' : ''} aria-label="Next page">Next</button>` +
    `<span class="pager-count">Showing ${from}\u2013${to} of ${total}</span>`;
  nav.querySelectorAll('button[data-page]').forEach(b => {
    b.addEventListener('click', () => {
      const n = Number(b.dataset.page);
      if (!n || n === page || n < 1 || n > pages) return;
      page = n;
      renderItems(applyCurrentFilter());
      $('game-grid').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
}

function renderItems(list) {
  const grid = $('game-grid');
  grid.innerHTML = '';
  const admin = CURRENT_USER && CURRENT_USER.isAdmin;

  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  if (page > pages) page = pages;
  if (page < 1) page = 1;
  const shown = list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  shown.forEach(item => {
    const card = document.createElement('a');
    card.href = COLLECTION === 'games'
      ? `play.html?c=${encodeURIComponent(COLLECTION)}&g=${encodeURIComponent(item.id)}`
      : item.url;
    card.className = 'game-card';
    card.innerHTML = `
      ${admin ? `<button class="card-remove" data-id="${item.id}" title="Remove">${sealIcon('x', { size: 14 })}</button>` : ''}
      ${COLLECTION === 'games' && CURRENT_USER ? `<button class="card-fav${FAVORITES.has(item.id) ? ' on' : ''}" data-id="${escapeHtml(item.id)}" title="${FAVORITES.has(item.id) ? 'Remove from favorites' : 'Add to favorites'}" aria-pressed="${FAVORITES.has(item.id)}">${sealIcon('star', { size: 14 })}</button>` : ''}
      <div class="game-thumb">
        ${item.thumb
          ? `<img src="${item.thumb}" alt="${item.name}" loading="lazy" decoding="async" onerror="this.parentElement.innerHTML='<span class=game-icon>'+sealIcon('gamepad-2',{size:34,stroke:1.5})+'</span>'">`
          : `<span class="game-icon">${item.icon || sealIcon('gamepad-2', { size: 34, stroke: 1.5 })}</span>`}
      </div>
      <div class="game-info">
        <div class="game-top">
          <span class="game-name">${item.name}</span>
          <span class="game-tag">${item.tag}</span>
          ${item.new ? '<span class="game-new">New</span>' : ''}
          ${trendBadge(item.id)}
        </div>
        <p class="game-desc">${item.desc}</p>
        ${COLLECTION === 'games' ? rateButtons(item.id) : ''}
      </div>
    `;
    grid.appendChild(card);
  });

  grid.querySelectorAll('.card-remove').forEach(btn => {
    btn.addEventListener('click', async e => {
      e.preventDefault(); e.stopPropagation();
      if (!await SealDialog.confirm('Remove this from the library?')) return;
      await API.remove(COLLECTION, btn.dataset.id);
      await loadItems();
    });
  });

  grid.querySelectorAll('.rate-btn').forEach(btn => {
    btn.addEventListener('click', e => {
      e.preventDefault(); e.stopPropagation(); // the whole card is a link
      rate(btn.dataset.id, Number(btn.dataset.vote));
    });
  });

  grid.querySelectorAll('.card-fav').forEach(btn => {
    btn.addEventListener('click', e => {
      e.preventDefault(); e.stopPropagation();
      toggleFavorite(btn.dataset.id);
    });
  });

  $('no-results').classList.toggle('hidden', list.length > 0);
  renderPager(list.length, pages);
}

// ── FAVORITES (Games page) ───────────────────────────────────────
// Optimistic: the star flips immediately and is rolled back if the server says no.
async function toggleFavorite(id) {
  const had = FAVORITES.has(id);
  if (had) FAVORITES.delete(id); else FAVORITES.add(id);
  refreshFavoritesUI();
  try {
    const res = had ? await API.removeFavorite(id) : await API.addFavorite(id);
    FAVORITES = new Set((res && res.items) || []);
  } catch (err) {
    if (had) FAVORITES.add(id); else FAVORITES.delete(id);
    await SealDialog.alert(err.message || 'Could not update favorites.');
  }
  refreshFavoritesUI();
}

function refreshFavoritesUI() {
  renderFavorites();
  renderItems(applyCurrentFilter());
}

function renderFavorites() {
  const box = $('favorites');
  if (!box) return;
  const q = $('search-input') ? $('search-input').value.trim() : '';
  const items = ITEMS.filter(g => FAVORITES.has(g.id));
  box.classList.toggle('hidden', !CURRENT_USER || !items.length || !!q);
  const row = $('favorites-row');
  row.innerHTML = '';
  items.forEach(item => {
    const a = document.createElement('a');
    a.className = 'trend-card fav-card';
    a.href = `play.html?c=games&g=${encodeURIComponent(item.id)}`;
    const thumb = item.thumb
      ? `<img src="${escapeHtml(item.thumb)}" alt="" loading="lazy" decoding="async" onerror="this.remove()">`
      : sealIcon('gamepad-2', { size: 20, stroke: 1.5 });
    a.innerHTML = `
      <span class="trend-thumb">${thumb}</span>
      <span class="trend-info">
        <span class="trend-name">${escapeHtml(item.name)}</span>
        <span class="trend-meta">${escapeHtml(item.tag || '')}</span>
      </span>`;
    row.appendChild(a);
  });
}

async function loadFavorites() {
  if (COLLECTION !== 'games' || !CURRENT_USER) return;
  try {
    const res = await API.getFavorites();
    FAVORITES = new Set((res && res.items) || []);
  } catch { FAVORITES = new Set(); }
  refreshFavoritesUI();
}


// ── TRENDING (Games page) ────────────────────────────────────────
// The server tallies playtime pings per game per day; /api/trending returns
// the top games for the last week, newer days weighted more. Nothing shows
// until someone has actually played something.
function trendBadge(id) {
  const t = TRENDING.find(x => x.id === id);
  return t && t.rank <= 3
    ? `<span class="game-trending" title="#${t.rank} trending this week">${sealIcon('flame', { size: 11 })} Trending</span>`
    : '';
}

function trendMeta(t) {
  const players = t.players === 1 ? '1 player' : `${t.players} players`;
  const mins = t.minutes;
  const played = mins >= 60 ? `${Math.round(mins / 6) / 10}h played` : `${mins}m played`;
  return `${players} \u00b7 ${played}`;
}

function renderTrending() {
  const box = $('trending');
  if (!box) return;
  const q = $('search-input') ? $('search-input').value.trim() : '';
  const cards = TRENDING
    .map(t => ({ t, item: ITEMS.find(g => g.id === t.id) }))
    .filter(x => x.item);
  // Hide while searching so results aren't pushed down the page.
  box.classList.toggle('hidden', !cards.length || !!q);
  const row = $('trending-row');
  row.innerHTML = '';
  cards.forEach(({ t, item }) => {
    const a = document.createElement('a');
    a.className = 'trend-card';
    a.href = `play.html?c=games&g=${encodeURIComponent(item.id)}`;
    const thumb = item.thumb
      ? `<img src="${escapeHtml(item.thumb)}" alt="" loading="lazy" decoding="async" onerror="this.remove()">`
      : sealIcon('gamepad-2', { size: 20, stroke: 1.5 });
    a.innerHTML = `
      <span class="trend-rank">${t.rank}</span>
      <span class="trend-thumb">${thumb}</span>
      <span class="trend-info">
        <span class="trend-name">${escapeHtml(item.name)}</span>
        <span class="trend-meta">${trendMeta(t)}</span>
      </span>`;
    row.appendChild(a);
  });
}

async function loadTrending() {
  if (COLLECTION !== 'games') return;
  try {
    const res = await API.getTrending(6);
    TRENDING = (res && res.items) || [];
  } catch { TRENDING = []; }
  renderTrending();
  renderItems(applyCurrentFilter()); // refresh the badges in the main grid
}

function filterItems() {
  const q = $('search-input').value.toLowerCase();
  if (q !== lastQuery) { page = 1; lastQuery = q; }
  renderItems(applyCurrentFilter());
  renderTrending();
  renderFavorites();
}

// ── OFFLINE: the Games page lists only what storage.html has saved ──
let LIBRARY = []; // everything the server (or the saved copy of its answer) lists
let OFFLINE = false;

function downloadedOnly(list) {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('seal_offline_index')).items || {}; } catch {}
  return list.filter(g => saved[COLLECTION + ':' + g.id]);
}

function showLibrary() {
  const limit = OFFLINE && COLLECTION === 'games';
  ITEMS = limit ? downloadedOnly(LIBRARY) : LIBRARY;
  const none = $('no-results');
  none.dataset.text = none.dataset.text || none.textContent;
  none.textContent = limit && !ITEMS.length ? 'You’re offline and haven’t downloaded any games yet.' : none.dataset.text;
  filterItems();
}

// navigator.onLine stays true when there is Wi-Fi but the site can't be reached, so ask the
// server too. The service worker never answers /api/trending from its saved copies.
async function checkOffline() {
  let offline = !navigator.onLine;
  if (!offline) {
    try { await fetch('/api/trending?limit=1', { cache: 'no-store' }); } catch { offline = true; }
  }
  if (offline !== OFFLINE) { OFFLINE = offline; showLibrary(); }
}
window.addEventListener('online', checkOffline);
window.addEventListener('offline', checkOffline);

async function loadItems() {
  OFFLINE = !navigator.onLine;
  [LIBRARY] = await Promise.all([API.list(COLLECTION), loadRatings()]);
  showLibrary();
  if (COLLECTION === 'games') checkOffline(); // not awaited, so online loading is no slower
}

// ── ADMIN: add-to-library form ───────────────────────────────────
function setupAddForm() {
  const panel = $('add-panel');
  const form = $('add-form');
  if (!panel || !form) return;

  document.addEventListener('seal:user-ready', e => {
    const admin = e.detail && e.detail.isAdmin;
    panel.classList.toggle('hidden', !admin);
    renderItems(ITEMS.length ? applyCurrentFilter() : ITEMS);
    // signing in or out changes which thumb is highlighted
    loadRatings().then(() => { if (ITEMS.length) renderItems(applyCurrentFilter()); });
  });

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('add-form-error');
    err.classList.add('hidden');
    try {
      await API.add(COLLECTION, {
        name: $('add-name').value.trim(),
        url: $('add-url').value.trim(),
        desc: $('add-desc').value.trim(),
        tag: $('add-tag').value.trim() || 'Misc',
        thumb: $('add-thumb').value.trim(),
        isNew: $('add-new').checked
      });
      form.reset();
      await loadItems();
    } catch (ex) {
      err.textContent = ex.message;
      err.classList.remove('hidden');
    }
  });
}

function applyCurrentFilter() {
  const q = $('search-input').value.toLowerCase();
  return byRating(ITEMS.filter(g =>
    g.name.toLowerCase().includes(q) || g.desc.toLowerCase().includes(q) || g.tag.toLowerCase().includes(q)
  ));
}

async function initGridPage() {
  setupAddForm();
  await initSealPage();
  await loadItems();
  loadTrending(); // not awaited — the grid is already on screen
  loadFavorites(); // same: stars appear once the list arrives (needs CURRENT_USER from initSealPage)
}

// Like / favorite animation
document.addEventListener('click', e => {
  const btn = e.target.closest('.rate-btn[data-vote="1"], .card-fav');
  if (!btn || typeof CURRENT_USER === 'undefined' || !CURRENT_USER || !CURRENT_USER.username) return;
  const fav = btn.classList.contains('card-fav');
  // only when turning it on, not when taking it back
  if (fav ? btn.classList.contains('on') : btn.getAttribute('aria-pressed') === 'true') return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  btn.animate([{ scale: '1' }, { scale: '.7' }, { scale: '1.4', rotate: '-12deg' }, { scale: '.92', rotate: '6deg' }, { scale: '1', rotate: '0deg' }], { duration: 550, easing: 'ease-out' });
  const box = btn.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
  const add = (css, frames, timing) => {
    const n = document.createElement('span');
    n.setAttribute('aria-hidden', 'true');
    n.style.cssText = `position:fixed;left:${x}px;top:${y}px;z-index:9999;pointer-events:none;translate:-50% -50%;line-height:1;${css}`;
    document.body.appendChild(n);
    n.animate(frames, { fill: 'both', ...timing }).onfinish = () => n.remove();
    return n;
  };
  const colors = ['#f49bc8', '#c58bea', '#ffd65a', '#7dd3fc'];
  add('width:44px;height:44px;border-radius:50%;border:3px solid #f49bc8', [{ transform: 'scale(.2)', opacity: 1 }, { transform: 'scale(1.7)', opacity: 0 }], { duration: 450, easing: 'ease-out' });
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * Math.PI * 2, d = 30 + (i % 3) * 10;
    const n = add(`font-size:${11 + (i % 3) * 3}px;color:${colors[i % 4]}`, [
      { transform: 'translate(0,0) scale(.4)', opacity: 1 },
      { transform: `translate(${Math.cos(a) * d}px,${Math.sin(a) * d}px) scale(1.2)`, opacity: 1, offset: .6 },
      { transform: `translate(${Math.cos(a) * d * 1.3}px,${Math.sin(a) * d * 1.3 + 14}px) scale(.2)`, opacity: 0 }
    ], { duration: 700, delay: 60, easing: 'ease-out' });
    n.textContent = fav ? '★' : i % 2 ? '♥' : '✦';
  }
}, true); // capture: the buttons stop the click from bubbling

// Dislike / undo animation
document.addEventListener('click', e => {
  const btn = e.target.closest('.rate-btn');
  if (!btn || typeof CURRENT_USER === 'undefined' || !CURRENT_USER || !CURRENT_USER.username) return;
  const like = btn.dataset.vote === '1', undo = btn.getAttribute('aria-pressed') === 'true';
  if (like && !undo) return; // the like animation handles this one
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const box = btn.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
  const add = (text, css, frames, timing) => {
    const n = document.createElement('span');
    n.setAttribute('aria-hidden', 'true');
    n.textContent = text;
    n.style.cssText = `position:fixed;left:${x}px;top:${y}px;z-index:9999;pointer-events:none;translate:-50% -50%;line-height:1;${css}`;
    document.body.appendChild(n);
    n.animate(frames, { fill: 'both', ...timing }).onfinish = () => n.remove();
  };
  const ring = (color, from, to) => add('', `width:44px;height:44px;border-radius:50%;border:3px solid ${color}`,
    [{ transform: `scale(${from})`, opacity: 1 }, { transform: `scale(${to})`, opacity: 0 }], { duration: 420, easing: 'ease-out' });

  if (undo) {
    // deflate, while the pieces get pulled back into the button
    btn.animate([{ scale: '1' }, { scale: '1.15' }, { scale: '.75' }, { scale: '1.04' }, { scale: '1' }], { duration: 450, easing: 'ease-in-out' });
    ring('#9b8fb0', 1.6, .3);
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * Math.PI * 2;
      add(like ? '♡' : '✕', 'font-size:12px;color:#b4a9c8', [
        { transform: `translate(${Math.cos(a) * 36}px,${Math.sin(a) * 36}px) scale(1.2)`, opacity: 0 },
        { opacity: 1, offset: .3 },
        { transform: 'translate(0,0) scale(.2)', opacity: 0 }
      ], { duration: 480, delay: i * 15, easing: 'ease-in' });
    }
    return;
  }
  // dislike: head shake, red ring, and things dropping off
  btn.animate([0, -7, 6, -5, 4, -2, 0].map((px, i) => ({ translate: `${px}px ${i && i < 6 ? 2 : 0}px`, rotate: `${px}deg` })), { duration: 520 });
  ring('#f87171', .3, 1.5);
  for (let i = 0; i < 9; i++) {
    const side = (i - 4) * 9;
    add(i % 3 === 0 ? '💔' : i % 3 === 1 ? '▼' : '•', `font-size:${11 + (i % 3) * 2}px;color:${i % 2 ? '#f87171' : '#94a3b8'}`, [
      { transform: 'translate(0,0) scale(.5)', opacity: 1 },
      { transform: `translate(${side * .7}px,${-14 - (i % 2) * 8}px) scale(1.1)`, opacity: 1, offset: .25 },
      { transform: `translate(${side}px,${44 + (i % 3) * 10}px) rotate(${side * 3}deg) scale(.8)`, opacity: 0 }
    ], { duration: 750, delay: (i % 4) * 30, easing: 'cubic-bezier(.4,0,.7,1)' });
  }
}, true);

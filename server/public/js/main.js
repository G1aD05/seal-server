// ── SHARED PAGE LOGIC ──────────────────────────────────────────
const $ = id => document.getElementById(id);
// Inside the about:blank cloak tab the cloak's own bar does the page navigation,
// so the site's nav dock is hidden (see html.in-cloak in style.css). Set as
// early as possible so the dock never flashes.
try { if (window.parent !== window && window.parent.SEAL_CLOAKED) document.documentElement.classList.add('in-cloak'); } catch (e) {}

let CURRENT_USER = null; // { username, isAdmin } | null

// Name color by tier, highest wins: Tier 3 (red, owner-granted) beats
// Tier 1 (blue, granted by Tier 3) beats Tier 2 (yellow, cosmetic-only,
// claimed with the Admin Panel button). Takes either a profile-
// shaped object (isTier3/isTier1/isTier2) or a comment-shaped one
// (authorIsTier3/authorIsTier1/authorIsTier2).
function sealTierClassFor(obj) {
  if (!obj) return '';
  if (obj.isTier9 || obj.authorIsTier9) return 'tier9-name';
  if (obj.isTier8 || obj.authorIsTier8) return 'tier8-name';
  if (obj.isTier7 || obj.authorIsTier7) return 'tier7-name';
  if (obj.isTier6 || obj.authorIsTier6) return 'tier6-name';
  if (obj.isOverseer || obj.authorIsOverseer) return 'overseer-name';
  if (obj.isTier4 || obj.authorIsTier4) return 'tier4-name';
  if (obj.isTier3 || obj.authorIsTier3) return 'tier3-name';
  if (obj.isTier1 || obj.authorIsTier1) return 'tier1-name';
  if (obj.isTier2 || obj.authorIsTier2) return 'tier2-name';
  return '';
}

// ── AUTH MODAL ──────────────────────────────────────────────────
function openAuth() { $('auth-overlay').classList.remove('hidden'); }
function closeAuth() { $('auth-overlay').classList.add('hidden'); clearAuthErrors(); }

function switchTab(tab) {
  document.querySelectorAll('.tab-btn').forEach((b, i) => b.classList.toggle('active', (tab === 'login' ? 0 : 1) === i));
  document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
  $('tab-' + tab).classList.add('active');
}

function clearAuthErrors() {
  ['login-error', 'reg-error'].forEach(id => { $(id).classList.add('hidden'); $(id).textContent = ''; });
}
function showError(id, msg) { $(id).textContent = msg; $(id).classList.remove('hidden'); }

async function login() {
  const user = $('login-user').value.trim();
  const pass = $('login-pass').value;
  if (!user || !pass) return showError('login-error', 'Please fill in all fields.');
  try {
    CURRENT_USER = await API.login(user, pass);
    if (CURRENT_USER && CURRENT_USER.jailed) { window.location.reload(); return; }
    await refreshUI();
    if (typeof restoreCookies === 'function') restoreCookies();
    closeAuth();
  } catch (e) { showError('login-error', e.message); }
}

async function register() {
  const user = $('reg-user').value.trim();
  const pass = $('reg-pass').value;
  const pass2 = $('reg-pass2').value;
  if (!user || !pass || !pass2) return showError('reg-error', 'Please fill in all fields.');
  if (pass !== pass2) return showError('reg-error', 'Passwords do not match.');
  try {
    CURRENT_USER = await API.register(user, pass);
    await refreshUI();
    closeAuth();
  } catch (e) { showError('reg-error', e.message); }
}

async function logout() {
  await API.logout();
  CURRENT_USER = null;
  refreshUI();
}

async function refreshUI() {
  try { CURRENT_USER = await API.session(); }
  catch { CURRENT_USER = { user: null }; }

  const user = CURRENT_USER && (CURRENT_USER.username || CURRENT_USER.user);
  window.SEAL_USER = user || 'guest';
  if (user) {
    $('user-info').classList.remove('hidden');
    $('auth-btn').classList.add('hidden');
    $('user-label').textContent = user;
    $('user-label').classList.remove('tier9-name', 'tier8-name', 'tier7-name', 'tier6-name', 'overseer-name', 'tier4-name', 'tier3-name', 'tier1-name', 'tier2-name');
    const tierClass = sealTierClassFor(CURRENT_USER);
    if (tierClass) $('user-label').classList.add(tierClass);
    applyAvatarVisual($('user-avatar'), user, CURRENT_USER.avatarColor, CURRENT_USER.avatarImage, CURRENT_USER.avatarPosition, CURRENT_USER.ringImage);
    $('admin-btn').classList.toggle('hidden', !CURRENT_USER.isAdmin);
    if (CURRENT_USER.isTier4) { refreshEscalationBadge(); startEscalationBadgePolling(); }
    else setEscalationBadge(0);
    ensureSettingsButton();
    ensureWalletChip();
    updateWalletChip(CURRENT_USER.seals);
    ensureNotificationBell();
    refreshNotifDot();
    startNotifPolling();
    ensureProfileNavLink();
  } else {
    $('user-info').classList.add('hidden');
    $('auth-btn').classList.remove('hidden');
    setEscalationBadge(0);
    ensureProfileNavLink();
  }

  // Tier 6-only nav links (ScreenLink). Hidden in the markup so nobody else
  // ever sees them; the server also refuses to serve the page to anyone else.
  // Analytics sits in the sidebar for Tier 3 and up (the server checks again).
  const analyticsDock = document.querySelector('.dock');
  let analyticsLink = document.getElementById('dock-analytics');
  if (analyticsDock && !analyticsLink && CURRENT_USER && CURRENT_USER.isTier3) {
    analyticsLink = document.createElement('a');
    analyticsLink.id = 'dock-analytics';
    analyticsLink.href = '/analytics.html';
    analyticsLink.className = 'dock-item' + (/\/analytics(\.html)?$/.test(location.pathname) ? ' active' : '');
    analyticsLink.innerHTML = `<span class="dock-icon">${sealIcon('chart-column', { size: 17 })}</span><span class="dock-label">Analytics</span>`;
    analyticsDock.appendChild(analyticsLink);
  }
  if (analyticsLink) analyticsLink.classList.toggle('hidden', !(CURRENT_USER && CURRENT_USER.isTier3));
  // Proxy links sit in the sidebar for anyone signed in.
  const dispenserDock = document.querySelector('.dock');
  let dispenserLink = document.getElementById('dock-dispenser');
  if (dispenserDock && !dispenserLink && CURRENT_USER) {
    dispenserLink = document.createElement('a');
    dispenserLink.id = 'dock-dispenser';
    dispenserLink.href = '/dispenser.html';
    dispenserLink.className = 'dock-item' + (/\/dispenser(\.html)?$/.test(location.pathname) ? ' active' : '');
    dispenserLink.innerHTML = `<span class="dock-icon">${sealIcon('link', { size: 17 })}</span><span class="dock-label">Proxies</span>`;
    dispenserDock.appendChild(dispenserLink);
  }
  if (dispenserLink) dispenserLink.classList.toggle('hidden', !CURRENT_USER);
  document.querySelectorAll('[data-tier6-only]').forEach(el => {
    el.classList.toggle('hidden', !(CURRENT_USER && CURRENT_USER.isTier6));
  });

  document.dispatchEvent(new CustomEvent('seal:user-ready', { detail: CURRENT_USER }));
  setupSealCustomizeButton();
}

// Renders an avatar onto any element consistently across the site —
// a custom uploaded image (respecting its saved crop position) when
// one is equipped, otherwise a colored circle with the user's initial.
// Rings render as an overlay sized relative to the avatar's own box, not
// the ring image's native resolution — this MUST match RING_HOLE_RATIO in
// server.js (see the downloadable ring template) so uploaded rings line up
// correctly at every avatar size across the site.
const RING_HOLE_RATIO = 0.72;

function applyAvatarVisual(el, username, avatarColor, avatarImage, avatarPosition, ringImage) {
  el.style.position = 'relative';
  if (avatarImage) {
    const pos = avatarPosition || { x: 50, y: 50 };
    el.style.backgroundImage = `url(${avatarImage})`;
    el.style.backgroundSize = 'cover';
    el.style.backgroundPosition = `${pos.x}% ${pos.y}%`;
    el.textContent = '';
  } else {
    el.style.backgroundImage = '';
    el.style.background = avatarColor || '';
    el.textContent = username ? username[0].toUpperCase() : '';
  }

  if (ringImage) {
    const ring = document.createElement('img');
    ring.src = ringImage;
    ring.alt = '';
    ring.className = 'avatar-ring-overlay';
    const scalePct = (100 / RING_HOLE_RATIO).toFixed(2);
    Object.assign(ring.style, {
      position: 'absolute',
      left: '50%', top: '50%',
      width: scalePct + '%', height: scalePct + '%',
      transform: 'translate(-50%, -50%)',
      pointerEvents: 'none'
    });
    el.appendChild(ring);
  }
}

// ── SEALS WALLET (header chip showing the current balance) ───────
const SEAL_ICON_SRC = 'images/seal-coin.png';
const SHOP_ICON_SRC = 'images/shop.png'

function ensureWalletChip() {
  if ($('wallet-chip')) return;
  const chip = document.createElement('a');
  chip.id = 'wallet-chip';
  chip.className = 'chip-btn wallet-chip';
  chip.href = 'shop.html';
  chip.title = 'Visit the Shop';
  chip.innerHTML = `<img src="${SEAL_ICON_SRC}" class="seal-icon" alt=""><span id="wallet-amount">0</span>`;
  const label = $('user-label');
  label.parentNode.insertBefore(chip, label.nextSibling);
}
function updateWalletChip(amount) {
  const el = $('wallet-amount');
  if (el) el.textContent = (typeof amount === 'number') ? amount : '—';
}

// ── NOTIFICATIONS (bell icon in the header) ───────────────────────
let notifPollTimer = null;

function ensureNotificationBell() {
  if ($('notif-bell-wrap')) return;
  const wrap = document.createElement('div');
  wrap.id = 'notif-bell-wrap';
  wrap.className = 'notif-bell-wrap';
  wrap.innerHTML = `
    <button class="chip-btn notif-bell-btn" id="notif-bell" title="Notifications" type="button">
      ${sealIcon('bell', { size: 18 })}<span class="notif-dot hidden" id="notif-dot"></span>
    </button>
    <div class="notif-dropdown hidden" id="notif-dropdown">
      <div class="notif-dropdown-title">Notifications</div>
      <div class="notif-list" id="notif-list"><p class="admin-hint" style="padding:14px;">Loading\u2026</p></div>
    </div>
  `;
  const chip = $('wallet-chip');
  chip.parentNode.insertBefore(wrap, chip.nextSibling);

  $('notif-bell').addEventListener('click', e => {
    e.stopPropagation();
    toggleNotifDropdown();
  });
  document.addEventListener('click', e => {
    if (!wrap.contains(e.target)) $('notif-dropdown').classList.add('hidden');
  });
}

async function refreshNotifDot() {
  try {
    const list = await API.getNotifications();
    const dot = $('notif-dot');
    if (dot) dot.classList.toggle('hidden', !list.some(n => !n.read));
  } catch {}
}

function startNotifPolling() {
  if (notifPollTimer) return;
  notifPollTimer = setInterval(refreshNotifDot, 45000);
}

async function toggleNotifDropdown() {
  const dd = $('notif-dropdown');
  const opening = dd.classList.contains('hidden');
  dd.classList.toggle('hidden');
  if (!opening) return;

  try {
    const list = await API.getNotifications();
    renderNotifList(list);
    if (list.some(n => !n.read)) {
      await API.markNotificationsRead();
      $('notif-dot').classList.add('hidden');
    }
  } catch {
    $('notif-list').innerHTML = '<p class="admin-hint" style="padding:14px;">Couldn\u2019t load notifications.</p>';
  }
}

function renderNotifList(list) {
  const el = $('notif-list');
  if (!list.length) {
    el.innerHTML = '<p class="admin-hint" style="padding:14px;">No notifications yet.</p>';
    return;
  }
  el.innerHTML = list.slice(0, 25).map(n => `
    <div class="notif-row${n.read ? '' : ' notif-unread'}">
      <div class="notif-text">${escapeHtml(n.text)}</div>
      <div class="notif-time">${timeAgo(n.createdAt)}</div>
    </div>
  `).join('');
}

function timeAgo(iso) {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

// Adds a "Profile" link to the nav dock once, pointing at the signed-in
// user's own profile (or generically to profile.html if signed out —
// the page itself prompts sign-in).
function ensureProfileNavLink() {
  const dock = document.querySelector('.dock');
  if (!dock || dock.dataset.hasProfileLink) return;
  const shopLink = document.createElement('a');
  shopLink.href = 'shop.html';
  shopLink.className = 'dock-item' + (location.pathname.endsWith('shop.html') ? ' active' : '');
  shopLink.innerHTML = `<span class="dock-icon">${sealIcon('shopping-bag', { size: 17 })}</span><span class="dock-label">Shop</span>`;

  const offlineLink = document.createElement('a');
  offlineLink.href = 'storage.html';
  offlineLink.className = 'dock-item' + (/\/storage(\.html)?$/.test(location.pathname) ? ' active' : '');
  offlineLink.innerHTML = `<span class="dock-icon">${sealIcon('download', { size: 17 })}</span><span class="dock-label">Offline</span>`;

  const profileLink = document.createElement('a');
  profileLink.className = 'dock-item' + (location.pathname.endsWith('profile.html') ? ' active' : '');
  profileLink.innerHTML = `<span class="dock-icon">${sealIcon('user', { size: 17 })}</span><span class="dock-label">Profile</span>`;
  profileLink.href = 'profile.html';

  const ideasLink = document.createElement('a');
  ideasLink.href = 'suggestions.html';
  ideasLink.className = 'dock-item' + (location.pathname.endsWith('suggestions.html') ? ' active' : '');
  ideasLink.innerHTML = `<span class="dock-icon">${sealIcon('sparkles', { size: 17 })}</span><span class="dock-label">Ideas</span>`;

  const chatLink = document.createElement('a');
  chatLink.href = 'chat.html';
  chatLink.className = 'dock-item' + (location.pathname.endsWith('chat.html') ? ' active' : '');
  chatLink.innerHTML = `<span class="dock-icon">${sealIcon('message-square', { size: 17 })}</span><span class="dock-label">Chat</span>`;
  dock.appendChild(chatLink);
  dock.appendChild(shopLink);
  dock.appendChild(ideasLink);
  dock.appendChild(offlineLink);
  dock.appendChild(profileLink);
  dock.dataset.hasProfileLink = '1';
}

// Settings only makes sense once signed in (sending audio/uploading
// needs an account), so the button is added to the DOM here instead
// of living in every page's static HTML.
function ensureSettingsButton() {
  if ($('settings-btn')) return;
  const btn = document.createElement('button');
  btn.id = 'settings-btn';
  btn.className = 'chip-btn';
  btn.innerHTML = sealIcon('settings', { size: 14 }) + ' Settings';
  btn.onclick = openSettings;
  const adminBtn = $('admin-btn');
  adminBtn.parentNode.insertBefore(btn, adminBtn);
}

// ── ADMIN PANEL (global banner + update popup) ────────────────────
// Visible to any admin who can open the Admin Panel (Tier 1 or Tier 3) —
// Tier 2 carries no permissions of its own, it's just a name color, so
// there's no password: any signed-in user can claim it with one click.
async function claimTier2() {
  const status = $('tier2-status');
  status.classList.remove('hidden');
  status.textContent = 'Working…';
  try {
    await API.unlockTier2();
    status.textContent = 'Done — your name is now yellow site-wide.';
    if (CURRENT_USER) CURRENT_USER.isTier2 = true;
    refreshUI();
  } catch (ex) {
    status.textContent = ex.message;
  }
}
function setupTier2Box() {
  if ($('tier2-claim-btn')) return;
  const heading = document.querySelector('#admin-overlay h2');
  if (!heading) return;
  const wrap = document.createElement('div');
  wrap.innerHTML =
    '<div class="admin-divider"></div>' +
    '<label class="field-label">Tier 2</label>' +
    '<p class="modal-subtitle" style="margin-bottom:12px;">Cosmetic only — no features, just a yellow name.</p>' +
    '<div class="banner-row">' +
    '<button class="btn-primary" style="width:auto;" id="tier2-claim-btn">Get Tier 2</button>' +
    '</div>' +
    '<p class="admin-hint hidden" id="tier2-status"></p>';
  heading.closest('.modal').appendChild(wrap); // position is decided by organizeAdminPanel()
  $('tier2-claim-btn').addEventListener('click', claimTier2);
}

// ── ADMIN PANEL ORGANIZER ─────────────────────────────────────────
// The panel is a long stack of sections: some are static HTML (duplicated on
// every page), others are injected by the setup* functions when the panel
// opens. Rather than touch every page, this regroups whatever is in the modal
// into per-tier groups, adds tier tabs and a search bar, and hides the tiers
// you don't have access to. Nodes are MOVED (never recreated), so every id and
// event listener the rest of the code relies on keeps working. Safe to call
// repeatedly: it only picks up sections that aren't organized yet.
const ADMIN_GROUPS = [
  { id: 't1', name: 'Tier 1',   sub: 'Admin tools',               color: '#60a5fa', access: u => !!u.isAdmin },
  { id: 't2', name: 'Tier 2',   sub: 'Cosmetic',                  color: '#f5b942', access: () => true },
  { id: 't3', name: 'Tier 3',   sub: 'Moderation & economy',      color: '#f87171', access: u => !!u.isTier3 },
  { id: 't4', name: 'Tier 4',   sub: 'Senior admin',              color: '#c77dff', access: u => !!u.isTier4 },
  { id: 'ov', name: 'Overseer', sub: 'Site-wide controls',        color: '#ffd166', access: u => !!u.isOverseer },
  { id: 't6', name: 'Frontman', sub: 'Owner controls',            color: '#22c55e', access: u => !!u.isTier6 },
  { id: 't7', name: 'Administrator+', sub: 'Frontman roles & School-safe',         color: '#ff9f43', access: u => !!u.isTier7 },
  { id: 't8', name: 'Goat', sub: 'Stock market',                   color: '#2dd4bf', access: u => !!u.isTier8 },
  { id: 't9', name: 'Severity', sub: 'Events, moderation & more', color: '#ff6b9d', access: u => !!u.isTier9 }
];
// Order here = order inside each group. `kw` are extra search words.
const ADMIN_SECTIONS = [
  { re: /^global banner/i,        g: 't1', kw: 'announcement message alert publish clear' },
  { re: /^update popup/i,         g: 't1', kw: 'announcement news changelog whats new' },
  { re: /^sound permissions/i,    g: 't1', kw: 'audio send grant access' },
  { re: /^ring upload/i,          g: 't1', kw: 'shop rings grant access publish' },
  { re: /^image perms/i,          g: 't1', kw: 'gif images upload chat grant access' },
  { re: /^add game/i,             g: 't1', kw: 'zip upload folder thumbnail files games tools' },
  { re: /^tier 2$/i,              g: 't2', kw: 'yellow name color cosmetic' },
  { re: /^user management/i,      g: 't3', kw: 'ban suspend mute escalate password logout users accounts moderate jail' },
  { re: /^tier 1 admins/i,        g: 't3', kw: 'grant revoke admin promote' },
  { re: /^give seals/i,           g: 't3', kw: 'currency coins balance money add' },
  { re: /^seal customize/i,       g: 't3', kw: 'reset layout drag background undo' },
  { re: /^admin usernames/i,      g: 't3', kw: 'environment variable admins.json env top admin' },
  { re: /^tier 3 admins/i,        g: 't4', kw: 'grant revoke admin promote' },
  { re: /^audit log/i,            g: 't4', kw: 'history actions record who did' },
  { re: /^overseer\W+maintenance/i, g: 'ov', kw: 'lockout lock down downtime offline' },
  { re: /^overseer\W+site polls/i,  g: 'ov', kw: 'poll vote question survey' },
  { re: /^frontman\W+admin abuse/i, g: 't6', kw: 'event seal rain jackpot lucky hour boost multiplier shout announce fire everyone online' },
  { re: /^frontman\W+revoke seals/i, g: 't6', kw: 'take remove currency coins balance money deduct' },
  { re: /^frontman\W+tier 4/i,      g: 't6', kw: 'grant revoke admin promote senior' },
  { re: /^frontman\W+overseers/i,   g: 't6', kw: 'grant revoke admin promote owner' },
  { re: /^frontman\W+chat monitor/i, g: 't6', kw: 'messages dm read view rooms conversations' },
  { re: /^administrator\W+frontman access/i, g: 't7', kw: 'grant revoke temporary frontman expire hours promote' },
  { re: /^administrator\W+school-safe/i,      g: 't7', kw: 'school safe filter profanity swear words block chat usernames lockdown' },
  { re: /^severity\W+treasure chest/i,   g: 't9', kw: 'event chest click first seals win drop' },
  { re: /^severity\W+trivia/i,           g: 't9', kw: 'event question answer chat first correct win quiz' },
  { re: /^goat\W+market crash/i,         g: 't8', kw: 'event stocks prices boom crash cheaper pricier' },
  { re: /^goat\W+stock market/i,         g: 't8', kw: 'set price freeze pause volatility swing shares stocks' },
  { re: /^severity\W+shop sale/i,        g: 't9', kw: 'event discount percent off items' },
  { re: /^severity\W+bounty/i,           g: 't9', kw: 'event reward catch player hunt' },
  { re: /^severity\W+crown/i,            g: 't9', kw: 'event badge name effect player' },
  { re: /^severity\W+theme takeover/i,   g: 't9', kw: 'event reskin halloween christmas holiday colors' },
  { re: /^severity\W+shadow mute/i,      g: 't9', kw: 'moderation mute hidden messages' },
  { re: /^severity\W+slow mode/i,        g: 't9', kw: 'moderation chat cooldown freeze room disable messaging' },
  { re: /^severity\W+signup lock/i,      g: 't9', kw: 'moderation registration new accounts pause' },
  { re: /^severity\W+ghost mode/i,       g: 't9', kw: 'hide online list invisible' },
  { re: /^severity\W+scheduled events/i, g: 't9', kw: 'schedule seal rain lucky hour recurring time' },
  { re: /^severity\W+game spotlight/i,   g: 't9', kw: 'feature homepage game bonus seals playing' },
  { re: /^severity\W+recent events/i,    g: 't9', kw: 'history log' },
  { re: /^data backup/i,          g: 't6', kw: 'restore download json save database db' },
  { re: /^export full site/i,     g: 't6', kw: 'zip migrate download host database db' }
];
let ADMIN_ACTIVE_TAB = 'all';

function adminSectionConfig(title) {
  const i = ADMIN_SECTIONS.findIndex(c => c.re.test(title));
  return i === -1 ? null : { ...ADMIN_SECTIONS[i], order: i };
}

// Flatten the modal's direct content into a list of nodes in document order,
// looking through the plain wrapper <div>s the setup functions create.
function collectAdminNodes(root, fromT3, out) {
  Array.from(root.children).forEach(el => {
    if (el.classList.contains('modal-close') || el.tagName === 'H2' ||
        el.id === 'admin-toolbar' || el.id === 'admin-groups') return;
    if (el.classList.contains('admin-divider')) { el.remove(); return; }
    const isWrapper = el.tagName === 'DIV' && !el.className && (!el.id || el.id === 'tier3-panel');
    if (isWrapper) {
      collectAdminNodes(el, fromT3 || el.id === 'tier3-panel', out);
      if (el.id !== 'tier3-panel' && !el.children.length) el.remove();
      return;
    }
    out.push({ el, fromT3 });
  });
}

function ensureAdminGroup(id) {
  const holder = $('admin-groups');
  let group = holder.querySelector(`.admin-group[data-group="${id}"]`);
  if (group) return group;
  const def = ADMIN_GROUPS.find(g => g.id === id);
  group = document.createElement('section');
  group.className = 'admin-group';
  group.dataset.group = id;
  group.style.setProperty('--tier-color', def.color);
  group.innerHTML =
    '<header class="admin-group-head">' +
      '<span class="admin-group-dot"></span>' +
      '<span class="admin-group-name">' + def.name + '</span>' +
      '<span class="admin-group-sub">' + def.sub + '</span>' +
      '<span class="admin-group-count"></span>' +
    '</header><div class="admin-group-body"></div>';
  // keep groups in tier order
  const rank = gid => ADMIN_GROUPS.findIndex(g => g.id === gid);
  const after = Array.from(holder.querySelectorAll('.admin-group')).find(g => rank(g.dataset.group) > rank(id));
  holder.insertBefore(group, after || $('admin-no-results'));
  return group;
}

function buildAdminToolbar() {
  if ($('admin-toolbar')) return;
  const modal = document.querySelector('#admin-overlay .modal');
  const heading = modal.querySelector('h2');
  const bar = document.createElement('div');
  bar.id = 'admin-toolbar';
  bar.innerHTML =
    '<div class="admin-search">' +
      '<span class="admin-search-icon">' + sealIcon('search', { size: 15 }) + '</span>' +
      '<input type="text" id="admin-search-input" placeholder="Search admin tools\u2026" autocomplete="off" spellcheck="false">' +
      '<button type="button" id="admin-search-clear" class="admin-search-clear hidden" title="Clear search">' + sealIcon('x', { size: 14 }) + '</button>' +
    '</div>' +
    '<div class="admin-tabs" id="admin-tabs" role="tablist"></div>' +
    '<div class="admin-search-meta hidden" id="admin-search-meta"></div>';
  const groups = document.createElement('div');
  groups.id = 'admin-groups';
  groups.innerHTML = '<p class="admin-no-results hidden" id="admin-no-results"></p>';
  heading.after(bar);
  bar.after(groups);

  const input = $('admin-search-input');
  input.addEventListener('input', applyAdminFilter);
  input.addEventListener('keydown', e => { if (e.key === 'Escape' && input.value) { e.stopPropagation(); input.value = ''; applyAdminFilter(); } });
  $('admin-search-clear').addEventListener('click', () => { input.value = ''; applyAdminFilter(); input.focus(); });
  $('admin-tabs').addEventListener('click', e => {
    const b = e.target.closest('button[data-tab]');
    if (!b) return;
    ADMIN_ACTIVE_TAB = b.dataset.tab;
    if (input.value) { input.value = ''; }
    applyAdminFilter();
  });
}

function adminSectionSearchText(sec) {
  const parts = [sec.dataset.title, sec.dataset.kw || ''];
  sec.querySelectorAll('label, p, button, option, a, th, li, .granted-user, span').forEach(n => {
    if (!n.closest('#admin-users-tbody')) parts.push(n.textContent);
  });
  sec.querySelectorAll('[placeholder]').forEach(n => parts.push(n.getAttribute('placeholder')));
  return parts.join(' ').toLowerCase();
}

function organizeAdminPanel() {
  const modal = document.querySelector('#admin-overlay .modal');
  if (!modal || !CURRENT_USER) return;
  buildAdminToolbar();

  // 1. Turn any not-yet-organized content into sections (one per field label).
  const nodes = [];
  collectAdminNodes(modal, false, nodes);
  const chunks = [];
  let lead = [];
  nodes.forEach(({ el, fromT3 }) => {
    if (el.classList.contains('field-label')) {
      chunks.push({ title: el.textContent.trim(), fromT3, items: [el, ...lead] });
      lead = [];
    } else if (chunks.length) {
      chunks[chunks.length - 1].items.push(el);
    } else {
      lead.push(el); // intro text that sits above the first label
    }
  });
  chunks.forEach(ch => {
    const cfg = adminSectionConfig(ch.title);
    const gid = cfg ? cfg.g : (ch.fromT3 ? 't3' : 't1');
    const sec = document.createElement('div');
    sec.className = 'admin-section';
    sec.dataset.title = ch.title;
    sec.dataset.kw = cfg ? cfg.kw : '';
    sec.dataset.order = cfg ? cfg.order : 999;
    ch.items.forEach(el => sec.appendChild(el));
    // The group header already says "Overseer", so drop the repeated prefix.
    const label = sec.querySelector('.field-label');
    if (label) label.textContent = ch.title.replace(/^(overseer|administrator|goat|severity)\W+/i, '');
    const body = ensureAdminGroup(gid).querySelector('.admin-group-body');
    body.appendChild(sec);
    // keep config order inside the group
    Array.from(body.children)
      .sort((a, b) => (+a.dataset.order) - (+b.dataset.order))
      .forEach(n => body.appendChild(n));
  });

  // 2. Hide whole tiers the signed-in admin can't use; build the tab row.
  const tabs = $('admin-tabs');
  const visibleIds = ADMIN_GROUPS.filter(g => g.access(CURRENT_USER) && $('admin-groups').querySelector(`.admin-group[data-group="${g.id}"]`)).map(g => g.id);
  document.querySelectorAll('#admin-groups .admin-group').forEach(g => { g.dataset.allowed = visibleIds.includes(g.dataset.group) ? '1' : '0'; });
  if (ADMIN_ACTIVE_TAB !== 'all' && !visibleIds.includes(ADMIN_ACTIVE_TAB)) ADMIN_ACTIVE_TAB = 'all';
  tabs.innerHTML = '';
  const mkTab = (id, text, color, count) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'admin-tab'; b.dataset.tab = id;
    b.setAttribute('role', 'tab');
    if (color) b.style.setProperty('--tier-color', color);
    b.innerHTML = (color ? '<span class="admin-tab-dot"></span>' : '') + text + '<span class="admin-tab-count">' + count + '</span>';
    tabs.appendChild(b);
  };
  let total = 0;
  const counts = {};
  visibleIds.forEach(id => { counts[id] = $('admin-groups').querySelector(`.admin-group[data-group="${id}"]`).querySelectorAll('.admin-section').length; total += counts[id]; });
  mkTab('all', 'All', null, total);
  visibleIds.forEach(id => { const d = ADMIN_GROUPS.find(g => g.id === id); mkTab(id, d.name, d.color, counts[id]); });

  const input = $('admin-search-input');
  input.value = '';
  applyAdminFilter();
  if (window.matchMedia && window.matchMedia('(pointer: fine)').matches) setTimeout(() => input.focus(), 50);
}

function applyAdminFilter() {
  const input = $('admin-search-input');
  const q = (input.value || '').trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  $('admin-search-clear').classList.toggle('hidden', !q);
  const tab = q ? 'all' : ADMIN_ACTIVE_TAB;   // searching always looks everywhere
  document.querySelectorAll('#admin-tabs .admin-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));

  let shown = 0, total = 0;
  document.querySelectorAll('#admin-groups .admin-group').forEach(group => {
    const allowed = group.dataset.allowed === '1';
    const inTab = tab === 'all' || group.dataset.group === tab;
    let groupShown = 0;
    group.querySelectorAll('.admin-section').forEach(sec => {
      if (allowed) total++;
      const match = !words.length || (() => { const t = adminSectionSearchText(sec); return words.every(w => t.includes(w)); })();
      const show = allowed && inTab && match;
      sec.hidden = !show;
      if (show) groupShown++;
    });
    group.hidden = !allowed || !inTab || groupShown === 0;
    group.querySelector('.admin-group-count').textContent = groupShown + (groupShown === 1 ? ' section' : ' sections');
    shown += groupShown;
  });

  const meta = $('admin-search-meta');
  const none = $('admin-no-results');
  meta.classList.toggle('hidden', !q);
  if (q) meta.textContent = shown + ' of ' + total + ' sections match \u201c' + input.value.trim() + '\u201d';
  none.classList.toggle('hidden', shown !== 0);
  if (shown === 0) none.textContent = q ? 'Nothing matches \u201c' + input.value.trim() + '\u201d. Try a shorter word, like \u201cban\u201d, \u201cbackup\u201d or \u201cpoll\u201d.' : 'Nothing to show here yet.';
}

// The panel opens straight away: the layout is built synchronously, then the data for each
// section loads in the background, one request at a time (see loadAdminPanelData), instead of
// the panel waiting for every check to finish before it appears.
function openAdmin() {
  setupTier2Box();
  const isT3 = !!(CURRENT_USER && CURRENT_USER.isTier3);
  $('tier3-panel').classList.toggle('hidden', !isT3);
  if (isT3) {
    setupResetSealButton();
    setupUserManagement();
    if (CURRENT_USER.isTier4) setupTier4Tools();
    if (CURRENT_USER.isOverseer) setupOverseerTools();
    if (CURRENT_USER.isTier6) setupFrontmanTools();
    if (CURRENT_USER.isTier7 && window.Tier7Admin) Tier7Admin.setup();
  }
  organizeAdminPanel();
  if (isT3 && !$('admin-analytics-link')) {
    const link = document.createElement('a');
    link.id = 'admin-analytics-link';
    link.href = '/analytics.html';
    link.textContent = 'Open analytics →';
    link.style.cssText = 'display:inline-block;margin:0 0 12px;color:inherit;font-weight:600;';
    $('admin-groups').before(link);
  }
  $('admin-overlay').classList.remove('hidden');
  loadAdminPanelData();
}

let ADMIN_LOAD_RUN = 0;
async function loadAdminPanelData() {
  const run = ++ADMIN_LOAD_RUN; // reopening the panel cancels a load that's still going
  const steps = [
    async () => {
      const banner = await API.getBanner();
      $('admin-banner-text').value = banner.text || '';
      $('admin-banner-type').value = banner.type || 'info';
    },
    async () => {
      const popup = await API.getPopup();
      $('admin-popup-title').value = popup.title || '';
      $('admin-popup-text').value = popup.text || '';
    },
    refreshAudioSenders, refreshRingUploaders, refreshImageUploaders
  ];
  if (CURRENT_USER && CURRENT_USER.isTier3) {
    // The user list is the main thing people open this panel for, so it goes first.
    steps.unshift(refreshAdminUsers);
    steps.push(refreshTier1Admins);
    if (CURRENT_USER.isTier4) steps.push(refreshTier3Admins);
    if (CURRENT_USER.isOverseer) steps.push(refreshMaintenance, refreshOverseerPolls);
    if (CURRENT_USER.isTier6) steps.push(refreshAdminAbuse, refreshFrontmanGrants, refreshFrontmanChatRooms);
  }
  for (const step of steps) {
    // Stop if the panel was closed or reopened while we were loading.
    if (run !== ADMIN_LOAD_RUN || $('admin-overlay').classList.contains('hidden')) return;
    try { await step(); } catch { /* each section shows its own error; keep loading the rest */ }
    await new Promise(r => setTimeout(r, 30)); // let the browser paint between requests
  }
}
function closeAdmin() { $('admin-overlay').classList.add('hidden'); }

async function publishBanner() {
  const text = $('admin-banner-text').value.trim();
  const type = $('admin-banner-type').value;
  if (!text) return;
  await API.setBanner(text, type);
  await loadBanner();
  closeAdmin();
}
async function clearBanner() {
  await API.clearBanner();
  $('global-banner').className = 'global-banner hidden';
  document.body.classList.remove('has-banner');
  syncBannerHeight();
  closeAdmin();
}

// ── ADMIN: sound-sending permissions (admins always have access;
// this grants it to specific ordinary users without making them admins) ──
async function refreshAudioSenders() {
  const listEl = $('audio-senders-list');
  if (!listEl) return;
  listEl.textContent = 'Loading…';
  try {
    const users = await API.getAudioSenders();
    listEl.innerHTML = '';
    if (!users.length) {
      const empty = document.createElement('p');
      empty.className = 'admin-hint';
      empty.textContent = 'No one\u2019s been granted access yet.';
      listEl.appendChild(empty);
      return;
    }
    users.forEach(u => {
      const row = document.createElement('div');
      row.className = 'granted-user-row';
      const name = document.createElement('span');
      name.textContent = u;
      const revoke = document.createElement('button');
      revoke.className = 'chip-btn';
      revoke.textContent = 'Revoke';
      revoke.addEventListener('click', async () => {
        try { await API.revokeAudioSender(u); await refreshAudioSenders(); } catch {}
      });
      row.appendChild(name);
      row.appendChild(revoke);
      listEl.appendChild(row);
    });
  } catch {
    listEl.textContent = 'Couldn\u2019t load the list.';
  }
}

async function grantAudioAccess() {
  const input = $('audio-grant-username');
  const err = $('audio-grant-error');
  err.classList.add('hidden');
  const username = input.value.trim();
  if (!username) return;
  try {
    await API.grantAudioSender(username);
    input.value = '';
    await refreshAudioSenders();
  } catch (ex) {
    err.textContent = ex.message;
    err.classList.remove('hidden');
  }
}

async function refreshRingUploaders() {
  const listEl = $('ring-uploaders-list');
  if (!listEl) return;
  listEl.textContent = 'Loading…';
  try {
    const users = await API.getRingUploaders();
    listEl.innerHTML = '';
    if (!users.length) {
      const empty = document.createElement('p');
      empty.className = 'admin-hint';
      empty.textContent = 'No one\u2019s been granted access yet.';
      listEl.appendChild(empty);
      return;
    }
    users.forEach(u => {
      const row = document.createElement('div');
      row.className = 'granted-user-row';
      const name = document.createElement('span');
      name.textContent = u;
      const revoke = document.createElement('button');
      revoke.className = 'chip-btn';
      revoke.textContent = 'Revoke';
      revoke.addEventListener('click', async () => {
        try { await API.revokeRingUploader(u); await refreshRingUploaders(); } catch {}
      });
      row.appendChild(name);
      row.appendChild(revoke);
      listEl.appendChild(row);
    });
  } catch {
    listEl.textContent = 'Couldn\u2019t load the list.';
  }
}

async function grantRingAccess() {
  const input = $('ring-grant-username');
  const err = $('ring-grant-error');
  err.classList.add('hidden');
  const username = input.value.trim();
  if (!username) return;
  try {
    await API.grantRingUploader(username);
    input.value = '';
    await refreshRingUploaders();
  } catch (ex) {
    err.textContent = ex.message;
    err.classList.remove('hidden');
  }
}

async function refreshImageUploaders() {
  const listEl = $('image-uploaders-list');
  if (!listEl) return;
  listEl.textContent = 'Loading\u2026';
  try {
    const users = await API.getImageUploaders();
    listEl.innerHTML = '';
    if (!users.length) {
      const empty = document.createElement('p');
      empty.className = 'admin-hint';
      empty.textContent = 'No one\u2019s been granted access yet.';
      listEl.appendChild(empty);
      return;
    }
    users.forEach(u => {
      const row = document.createElement('div');
      row.className = 'granted-user-row';
      const name = document.createElement('span');
      name.textContent = u;
      const revoke = document.createElement('button');
      revoke.className = 'chip-btn';
      revoke.textContent = 'Revoke';
      revoke.addEventListener('click', async () => {
        try { await API.revokeImageUploader(u); await refreshImageUploaders(); } catch {}
      });
      row.appendChild(name);
      row.appendChild(revoke);
      listEl.appendChild(row);
    });
  } catch {
    listEl.textContent = 'Couldn\u2019t load the list.';
  }
}

async function grantImageAccess() {
  const input = $('image-grant-username');
  const err = $('image-grant-error');
  err.classList.add('hidden');
  const username = input.value.trim();
  if (!username) return;
  try {
    await API.grantImageUploader(username);
    input.value = '';
    await refreshImageUploaders();
  } catch (ex) {
    err.textContent = ex.message;
    err.classList.remove('hidden');
  }
}

// ── ADMIN (Tier 3 only): grant/revoke Tier 1 admin ─────────────────
async function refreshTier1Admins() {
  const listEl = $('tier1-admins-list');
  if (!listEl) return;
  listEl.textContent = 'Loading…';
  try {
    const users = await API.getTier1Admins();
    listEl.innerHTML = '';
    if (!users.length) {
      const empty = document.createElement('p');
      empty.className = 'admin-hint';
      empty.textContent = 'No Tier 1 admins yet.';
      listEl.appendChild(empty);
      return;
    }
    users.forEach(u => {
      const row = document.createElement('div');
      row.className = 'granted-user-row';
      const name = document.createElement('span');
      name.textContent = u;
      const revoke = document.createElement('button');
      revoke.className = 'chip-btn';
      revoke.textContent = 'Revoke';
      revoke.addEventListener('click', async () => {
        try { await API.revokeTier1Admin(u); await refreshTier1Admins(); } catch {}
      });
      row.appendChild(name);
      row.appendChild(revoke);
      listEl.appendChild(row);
    });
  } catch {
    listEl.textContent = 'Couldn\u2019t load the list.';
  }
}

async function grantTier1Admin() {
  const input = $('tier1-grant-username');
  const err = $('tier1-grant-error');
  err.classList.add('hidden');
  const username = input.value.trim();
  if (!username) return;
  try {
    await API.grantTier1Admin(username);
    input.value = '';
    await refreshTier1Admins();
  } catch (ex) {
    err.textContent = ex.message;
    err.classList.remove('hidden');
  }
}

// ── ADMIN (Tier 3 only): give Seals directly to an account ─────────
async function giveSealsSubmit() {
  const userInput = $('give-seals-username');
  const amountInput = $('give-seals-amount');
  const err = $('give-seals-error');
  const success = $('give-seals-success');
  err.classList.add('hidden');
  success.classList.add('hidden');
  const username = userInput.value.trim();
  const amount = parseFloat(amountInput.value);
  if (!username || !amount || amount <= 0) {
    err.textContent = 'Enter a username and a positive amount.';
    err.classList.remove('hidden');
    return;
  }
  try {
    const result = await API.giveSeals(username, amount);
    success.textContent = `Gave ${amount} Seals to ${result.username} \u2014 new balance: ${result.seals}.`;
    success.classList.remove('hidden');
    userInput.value = '';
    amountInput.value = '';
  } catch (ex) {
    err.textContent = ex.message;
    err.classList.remove('hidden');
  }
}

async function publishPopup() {
  const title = $('admin-popup-title').value.trim();
  const text = $('admin-popup-text').value.trim();
  if (!text) return;
  await API.setPopup(title, text);
  closeAdmin();
}
async function clearPopup() {
  await API.clearPopup();
  $('popup-overlay').classList.add('hidden');
  closeAdmin();
}

// ── DATA BACKUP (download is a plain link to /api/admin/backup — this
// just handles the restore side, since that needs a file read + POST) ──
async function restoreBackup(file) {
  const err = $('admin-restore-error');
  err.classList.add('hidden');
  if (!file) return;
  if (!await SealDialog.confirm('This replaces ALL current data (accounts, games, tools, chat, banner, popup) with what\'s in this file. Continue?')) {
    $('admin-restore-file').value = '';
    return;
  }
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    await API._req('/api/admin/restore', { method: 'POST', body: JSON.stringify(parsed) });
    await SealDialog.alert('Restored. Reloading…');
    location.reload();
  } catch (e) {
    err.textContent = e.message || 'Could not restore that file.';
    err.classList.remove('hidden');
  } finally {
    $('admin-restore-file').value = '';
  }
}

// ── BANNER (pulled from the server, so every visitor sees the same one) ──
// Keep --banner-h in sync with the banner's real rendered height (it grows
// when the text wraps on narrow screens), so the header, nav and page content
// are always pushed down by exactly as much as the banner covers.
function syncBannerHeight() {
  const el = $('global-banner');
  const visible = el && !el.classList.contains('hidden');
  document.documentElement.style.setProperty('--banner-h', visible ? el.offsetHeight + 'px' : '0px');
}
let bannerObserver;
function watchBannerHeight() {
  const el = $('global-banner');
  if (!el || bannerObserver || typeof ResizeObserver === 'undefined') return;
  bannerObserver = new ResizeObserver(syncBannerHeight);
  bannerObserver.observe(el);
  window.addEventListener('resize', syncBannerHeight);
}
function showGlobalBanner({ text, type, locked }) {
  $('banner-text').textContent = text;
  $('global-banner').className = 'global-banner banner-' + (type || 'info');
  const x = $('global-banner').querySelector('.banner-close');
  if (x) x.classList.toggle('hidden', !!locked); // the School-safe notice can't be dismissed
  document.body.classList.add('has-banner');
  watchBannerHeight();
  syncBannerHeight();
}
function closeBanner() {
  $('global-banner').classList.add('hidden');
  document.body.classList.remove('has-banner');
  syncBannerHeight();
}
async function loadBanner() {
  try {
    const banner = await API.getBanner();
    if (banner && banner.active && banner.text) showGlobalBanner(banner);
  } catch {}
}

// ── ONE SHARED LIVE STREAM ───────────────────────────────────────
// Browsers allow only 6 open connections per site over HTTP, and the page used to hold four
// permanent streams per tab, so two tabs froze logout and navigation. Now one tab (chosen with the
// Web Locks API) holds a single /api/events connection and relays every event to the other tabs
// over a BroadcastChannel. When that tab closes, another tab takes over. Without those APIs each
// tab simply opens its own single connection.
const SiteEvents = (function () {
  const NAMES = ['banner', 'popup', 'customize', 'incoming-audio', 'chat-notify', 'admin-notify', 'poll-new', 'poll-update', 'maintenance', 'jailed', 'admin-abuse', 'tier7'];
  const SNAPSHOT = ['banner', 'popup', 'customize'];
  const handlers = {}, cache = {};
  let started = false, channel = null, leader = false;

  function emit(name, data) { (handlers[name] || []).forEach(fn => { try { fn({ data }); } catch {} }); }
  function openStream() {
    const es = new EventSource('/api/events');
    NAMES.forEach(name => es.addEventListener(name, e => {
      if (SNAPSHOT.includes(name)) cache[name] = e.data;
      emit(name, e.data);
      if (channel) channel.postMessage({ t: 'ev', name, data: e.data });
    }));
  }
  function start() {
    if (started) return; started = true;
    if (!window.BroadcastChannel || !navigator.locks) { openStream(); return; }
    channel = new BroadcastChannel('seal-events');
    channel.onmessage = e => {
      const m = e.data || {};
      if (m.t === 'ev') emit(m.name, m.data);
      else if (m.t === 'hello' && leader) SNAPSHOT.forEach(k => { if (cache[k] !== undefined) channel.postMessage({ t: 'ev', name: k, data: cache[k] }); });
    };
    channel.postMessage({ t: 'hello' });
    // The lock is held (by never settling) until this tab closes; then the next waiting tab becomes the leader.
    navigator.locks.request('seal-events-leader', () => new Promise(() => { leader = true; openStream(); }));
  }
  return { on(name, fn) { (handlers[name] = handlers[name] || []).push(fn); start(); } };
})();

// Live updates: the server pushes the banner down this connection
// the instant an admin changes it, so every open tab updates with
// no refresh and no polling. Falls back to a one-off fetch if the
// browser doesn't support SSE (effectively none in practice).
function subscribeBanner() {
  if (typeof EventSource === 'undefined') return loadBanner();

  const applyBanner = banner => {
    if (banner && banner.active && banner.text) showGlobalBanner(banner);
    else closeBanner();
  };

  SiteEvents.on('banner', e => {
    try { applyBanner(JSON.parse(e.data)); } catch {}
  });
  // EventSource auto-reconnects on drop; nothing else to do here.
}

// ── UPDATE POPUP (dismissible — once closed, that specific update
// never shows again on this browser, until the admin publishes a new one) ──
const POPUP_DISMISSED_KEY = 'seal_dismissed_popup_id';

// Markdown for the pop-up, using the same safe renderer as the AI page (text only, no raw HTML).
// It's loaded on first use; the plain text shows until then, or if it fails to load.
function renderPopupText(text) {
  const box = $('popup-text');
  box.classList.remove('md');
  box.textContent = text;
  box.dataset.source = text;
  const draw = () => { if (window.SealMD && box.dataset.source === text) window.SealMD.render(box, text); };
  if (window.SealMD) return draw();
  const script = document.createElement('script');
  script.src = '/js/seal-md.js';
  script.onload = draw;
  document.head.appendChild(script);
}

function showPopupModal(popup) {
  $('popup-title').textContent = popup.title || 'Update';
  renderPopupText(popup.text);
  $('popup-overlay').classList.remove('hidden');
}
function dismissPopup() {
  const id = $('popup-overlay').dataset.popupId;
  if (id) localStorage.setItem(POPUP_DISMISSED_KEY, id);
  $('popup-overlay').classList.add('hidden');
}
function maybeShowPopup(popup) {
  if (!popup || !popup.active || !popup.id || !popup.text) return;
  if (localStorage.getItem(POPUP_DISMISSED_KEY) === popup.id) return;
  $('popup-overlay').dataset.popupId = popup.id;
  showPopupModal(popup);
}

function subscribePopup() {
  if (typeof EventSource === 'undefined') {
    API.getPopup().then(maybeShowPopup).catch(() => {});
    return;
  }
  SiteEvents.on('popup', e => {
    try { maybeShowPopup(JSON.parse(e.data)); } catch {}
  });
}

// ── CLOAK ───────────────────────────────────────────────────────
// Opens the site inside an about:blank tab. The old version floated a "Home"
// button over the page, which sat on top of the Admin / Sign out buttons.
// This one gives the cloaked tab its own slim navigation bar *above* the site
// (the site gets the remaining height, so nothing is ever covered), styled
// like the real header/dock, with page links, back / forward / reload, and a
// button to tuck the bar away when you want the whole screen.
const CLOAK_NAV = [
  { href: 'index.html',       match: ['', 'index.html'], icon: 'house',        label: 'Home'    },
  { href: '1.html',           match: ['1.html'],         icon: 'gamepad-2',    label: 'Games'   },
  { href: 'tools.html',       match: ['tools.html'],     icon: 'wrench',       label: 'Tools'   },
  { href: 'chat.html',        match: ['chat.html'],      icon: 'message-square', label: 'Chat'  },
  { href: 'shop.html',        match: ['shop.html'],      icon: 'shopping-bag', label: 'Shop'    },
  { href: 'storage.html',     match: ['storage.html', 'storage'], icon: 'download', label: 'Offline' },
  { href: 'suggestions.html', match: ['suggestions.html'], icon: 'sparkles',   label: 'Ideas'   },
  { href: 'profile.html',     match: ['profile.html'],   icon: 'user',         label: 'Profile' }
];
// Icons the shared icon set doesn't ship (Lucide paths).
const CLOAK_EXTRA_ICONS = {
  'arrow-left': '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  'rotate-cw':  '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>'
};
function cloakIcon(name, size) {
  if (CLOAK_EXTRA_ICONS[name]) {
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + CLOAK_EXTRA_ICONS[name] + '</svg>';
  }
  return sealIcon(name, { size });
}
function buildCloakHTML() {
  const base = location.href;
  const url = path => new URL(path, base).href;
  const links = CLOAK_NAV.map(n =>
    '<button class="nav-item" type="button" data-href="' + url(n.href) + '" data-match="' + n.match.join('|') + '">' +
      '<span class="nav-icon">' + cloakIcon(n.icon, 16) + '</span><span class="nav-label">' + n.label + '</span></button>'
  ).join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
  <style>
    :root { --bg:#0a0a0b; --bg-2:#0f0f11; --bg-4:#1c1c1f; --border:rgba(255,255,255,0.07); --border-2:rgba(255,255,255,0.12);
            --text:#fafafa; --text-2:#a1a1aa; --text-3:#71717a; --bar-h:46px; }
    *,*::before,*::after { box-sizing:border-box; margin:0; padding:0; }
    html,body { height:100%; background:var(--bg); overflow:hidden; font-family:'Inter',system-ui,-apple-system,'Segoe UI',sans-serif; color:var(--text); }
    body { display:flex; flex-direction:column; }
    button { font-family:inherit; color:inherit; background:none; border:none; cursor:pointer; }
    svg { display:block; }

    #bar { flex:0 0 var(--bar-h); height:var(--bar-h); display:flex; align-items:center; gap:14px; padding:0 14px;
           background:var(--bg-2); border-bottom:1px solid var(--border); overflow:hidden; transition:flex-basis .2s ease, height .2s ease, opacity .2s ease, border-color .2s ease; }
    body.collapsed #bar { flex-basis:0; height:0; opacity:0; border-bottom-color:transparent; pointer-events:none; }

    .logo { display:flex; align-items:center; gap:8px; flex:0 0 auto; user-select:none; }
    .logo-mark { width:26px; height:26px; display:grid; place-items:center; border-radius:8px; background:rgba(255,255,255,0.06); border:1px solid var(--border-2); }
    .logo-text { font-weight:600; font-size:14px; letter-spacing:-0.01em; }

    #nav { display:flex; align-items:center; gap:2px; height:34px; padding:3px; background:rgba(255,255,255,0.03); border:1px solid var(--border); border-radius:999px; min-width:0; flex:0 1 auto; overflow-x:auto; scrollbar-width:none; }
    #nav::-webkit-scrollbar { display:none; }
    .nav-item { flex:0 0 auto; display:flex; align-items:center; gap:7px; height:26px; padding:0 12px; border-radius:999px; color:var(--text-2); font-size:13px; font-weight:500; white-space:nowrap; transition:background .15s,color .15s; }
    .nav-item:hover { background:rgba(255,255,255,0.06); color:var(--text); }
    .nav-item.active { background:rgba(255,255,255,0.10); color:var(--text); }
    .nav-icon { display:inline-flex; }

    .spacer { flex:1; }
    .tools { display:flex; align-items:center; gap:2px; flex:0 0 auto; }
    .icon-btn { width:30px; height:30px; display:grid; place-items:center; border-radius:8px; color:var(--text-2); transition:background .15s,color .15s; }
    .icon-btn:hover:not(:disabled) { background:rgba(255,255,255,0.07); color:var(--text); }
    .icon-btn:disabled { opacity:.35; cursor:default; }
    .sep { width:1px; height:18px; background:var(--border-2); margin:0 6px; }

    #gameFrame { flex:1 1 auto; min-height:0; width:100%; border:none; background:var(--bg); }

    /* small pull-tab shown only while the bar is tucked away */
    #reveal { display:none; position:fixed; top:0; left:50%; transform:translateX(-50%); z-index:5; width:40px; height:16px; place-items:center;
              background:rgba(15,15,17,0.88); border:1px solid var(--border-2); border-top:none; border-radius:0 0 10px 10px; color:var(--text-2); }
    #reveal:hover { color:var(--text); background:var(--bg-4); }
    body.collapsed #reveal { display:grid; }

    @media (max-width: 760px) { .nav-label, .logo-text { display:none; } .nav-item { padding:0 10px; } #bar { gap:8px; padding:0 8px; } }
    @media (max-width: 520px) { .logo, .sep, #fwd { display:none; } .spacer { display:none; } .tools { margin-left:auto; } }
  </style></head><body>
  <header id="bar">
    <nav id="nav">${links}</nav>
    <div class="spacer"></div>
    <div class="tools">
      <button class="icon-btn" id="back" title="Back" type="button">${cloakIcon('arrow-left', 16)}</button>
      <button class="icon-btn" id="fwd" title="Forward" type="button">${cloakIcon('arrow-right', 16)}</button>
      <button class="icon-btn" id="reload" title="Reload" type="button">${cloakIcon('rotate-cw', 15)}</button>
      <span class="sep"></span>
      <button class="icon-btn" id="hide" title="Hide bar" type="button">${cloakIcon('chevron-up', 16)}</button>
    </div>
  </header>
  <button id="reveal" title="Show bar" type="button" style="transform:translateX(-50%) rotate(180deg)">${cloakIcon('chevron-up', 14)}</button>
  <iframe id="gameFrame" src="${url('index.html')}"></iframe>
  <script>
    window.SEAL_CLOAKED = true;
    (function () {
      var frame = document.getElementById('gameFrame');
      var items = [].slice.call(document.querySelectorAll('.nav-item'));
      items.forEach(function (b) { b.addEventListener('click', function () { frame.src = b.getAttribute('data-href'); }); });
      function win() { try { return frame.contentWindow; } catch (e) { return null; } }
      document.getElementById('back').onclick   = function () { var w = win(); if (w) w.history.back(); };
      document.getElementById('fwd').onclick    = function () { var w = win(); if (w) w.history.forward(); };
      document.getElementById('reload').onclick = function () { var w = win(); if (w) w.location.reload(); };
      function setCollapsed(c) { document.body.classList.toggle('collapsed', c); }
      document.getElementById('hide').onclick   = function () { setCollapsed(true); };
      document.getElementById('reveal').onclick = function () { setCollapsed(false); };
      // Highlight whichever page the site is on, and strip the in-site Cloak
      // button so cloaking can't nest.
      frame.addEventListener('load', function () {
        try {
          var path = frame.contentWindow.location.pathname.split('/').pop();
          items.forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-match').split('|').indexOf(path) !== -1); });
          var inner = frame.contentDocument.querySelector('#cloak');
          if (inner) inner.remove();
        } catch (e) {}
      });
    })();
  <\/script></body></html>`;
}
function setupCloak() {
  const btn = $('cloak');
  if (!btn) return;
  btn.addEventListener('click', () => {
    const win = window.open('about:blank', '_blank');
    if (!win) return;
    win.document.open();
    win.document.write(buildCloakHTML());
    win.document.close();
  });
}

// ── escaping helper — anything from another user (usernames, filenames)
// goes through here before it's ever inserted via innerHTML ──────
function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

// ── SETTINGS: send audio to an online user + public file library +
// personal preferences. The modal is built once, on demand, and
// appended to <body> — so it doesn't need to be duplicated into
// every page's HTML. ──────────────────────────────────────────────
const AUTOPLAY_KEY = 'seal_autoplay_audio';

function buildSettingsModal() {
  if ($('settings-overlay')) return;
  const wrap = document.createElement('div');
  wrap.id = 'settings-overlay';
  wrap.className = 'modal-overlay hidden';
  wrap.innerHTML = `
    <div class="modal settings-modal">
      <button class="modal-close" onclick="closeSettings()">${sealIcon('x', { size: 16 })}</button>
      <h2>Settings</h2>
      <div class="modal-tabs">
        <button class="tab-btn active" data-tab="audio" onclick="switchSettingsTab('audio')">Send Audio</button>
        <button class="tab-btn" data-tab="files" onclick="switchSettingsTab('files')">Files</button>
        <button class="tab-btn" data-tab="prefs" onclick="switchSettingsTab('prefs')">Preferences</button>
      </div>

      <div id="settings-tab-audio" class="tab-content active">
        <div id="audio-permitted">
          <label class="field-label">Send a sound to someone online</label>
          <select id="audio-target"></select>
          <select id="audio-file"></select>
          <p class="admin-hint">Only audio files show up here — upload one on the Files tab first if you don't see it.</p>
          <p class="form-error hidden" id="audio-send-error"></p>
          <button class="btn-primary" onclick="sendAudioNow()">Send Sound</button>
        </div>
        <p id="audio-denied" class="admin-hint hidden">Sending sounds is admin-only right now. Ask an admin to grant you access from their Admin Panel → Sound Permissions.</p>
      </div>

      <div id="settings-tab-files" class="tab-content">
        <label class="field-label">Upload a file</label>
        <input type="file" id="file-upload-input">
        <p class="admin-hint">Max 25MB. Shared publicly — anyone visiting the site can see and download it.</p>
        <p class="form-error hidden" id="file-upload-error"></p>
        <div class="admin-divider"></div>
        <label class="field-label">Library</label>
        <div id="file-list" class="file-list"></div>
      </div>

      <div id="settings-tab-prefs" class="tab-content">
        <label class="field-label">Theme</label>
        <div class="theme-picks">${Object.entries(window.SealThemes ? SealThemes.list : {}).filter(([id, t]) => !t.shop || id === SealThemes.get()).map(([id, t]) =>
          `<button type="button" class="theme-pick" data-pick="${id}" aria-pressed="${id === SealThemes.get()}" onclick="pickTheme('${id}')"><i style="background:linear-gradient(135deg, ${t.c ? t.c[6] + ' 50%, ' + t.c[7] : '#f49bc8 50%, #c58bea'} 50%)"></i>${t.name}</button>`).join('')}</div>
        <div class="admin-divider"></div>
        <label class="check settings-check">
          <input type="checkbox" id="autoplay-toggle" checked onchange="toggleAutoplay()">
          Auto-play sounds people send me (skips the confirmation prompt)
        </label>
        <p class="admin-hint">This only affects your own browser — no one else can turn this on for you.</p>
        <div class="admin-divider"></div>
        <a class="btn-ghost" href="backup.html">Back up or restore your data</a>
        <a class="btn-ghost" href="panic.html">Set up the panic key</a>
      </div>
    </div>
  `;
  document.body.appendChild(wrap);
  wrap.addEventListener('click', e => { if (e.target === wrap) closeSettings(); });
  if (localStorage.getItem(AUTOPLAY_KEY) === null) {
  localStorage.setItem(AUTOPLAY_KEY, '1');
}

$('autoplay-toggle').checked =
  localStorage.getItem(AUTOPLAY_KEY) === '1';
  $('file-upload-input').addEventListener('change', handleFileUploadChange);
}

// Bought themes join the free ones once the shop says they're owned.
async function addOwnedThemes() {
  const box = document.querySelector('.theme-picks');
  if (!box) return;
  try {
    for (const item of await API.getShop()) {
      if (item.kind !== 'theme' || !item.owned || box.querySelector(`[data-pick="${item.value}"]`)) continue;
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'theme-pick'; b.dataset.pick = item.value;
      b.setAttribute('aria-pressed', 'false');
      b.onclick = () => pickTheme(item.value);
      const dot = document.createElement('i');
      dot.style.background = SealThemes.list[item.value].c[6];
      b.append(dot, item.label);
      box.appendChild(b);
    }
  } catch {}
}

function pickTheme(id) {
  SealThemes.set(id);
  document.querySelectorAll('.theme-pick').forEach(b => b.setAttribute('aria-pressed', b.dataset.pick === id));
}

function switchSettingsTab(tab) {
  document.querySelectorAll('#settings-overlay .tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('#settings-overlay .tab-content').forEach(t => t.classList.remove('active'));
  $('settings-tab-' + tab).classList.add('active');
}

async function openSettings() {
  buildSettingsModal();
  $('settings-overlay').classList.remove('hidden');
  addOwnedThemes();

  const permitted = !!(CURRENT_USER && (CURRENT_USER.isAdmin || CURRENT_USER.canSendAudio));
  $('audio-permitted').classList.toggle('hidden', !permitted);
  $('audio-denied').classList.toggle('hidden', permitted);

  const tasks = [refreshFileList()];
  if (permitted) tasks.push(refreshOnlineUsers());
  await Promise.all(tasks);
}
function closeSettings() {
  const el = $('settings-overlay');
  if (el) el.classList.add('hidden');
}

async function refreshOnlineUsers() {
  const sel = $('audio-target');
  const current = sel.value;
  sel.innerHTML = '<option value="">Loading…</option>';
  try {
    const users = await API.onlineUsers();
    sel.innerHTML = users.length
      ? users.map(u => `<option value="${escapeHtml(u)}">${escapeHtml(u)}</option>`).join('')
      : '<option value="">No one else is online right now</option>';
    if (users.includes(current)) sel.value = current;
  } catch {
    sel.innerHTML = '<option value="">Couldn\u2019t load online users</option>';
  }
}

function formatBytes(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}

function renderFileRow(f) {
  const row = document.createElement('div');
  row.className = 'file-item';

  const meta = document.createElement('div');
  meta.className = 'file-meta';
  const name = document.createElement('span');
  name.className = 'file-name';
  name.textContent = f.name;
  const sub = document.createElement('span');
  sub.className = 'file-sub';
  sub.textContent = `${formatBytes(f.size)} · ${f.uploader}`;
  meta.appendChild(name);
  meta.appendChild(sub);

  const actions = document.createElement('div');
  actions.className = 'file-actions';
  const dl = document.createElement('a');
  dl.className = 'btn-ghost file-download';
  dl.href = API.fileDownloadUrl(f.id);
  dl.textContent = 'Download';
  actions.appendChild(dl);

  const canDelete = CURRENT_USER && (CURRENT_USER.username === f.uploader || CURRENT_USER.isAdmin);
  if (canDelete) {
    const del = document.createElement('button');
    del.className = 'chip-btn file-delete';
    del.innerHTML = sealIcon('x', { size: 14 });
    del.addEventListener('click', async () => {
      if (!await SealDialog.confirm(`Remove "${f.name}"?`)) return;
      try { await API.deleteFile(f.id); await refreshFileList(); } catch {}
    });
    actions.appendChild(del);
  }

  row.appendChild(meta);
  row.appendChild(actions);
  return row;
}

async function refreshFileList() {
  const listEl = $('file-list');
  const audioSel = $('audio-file');
  listEl.textContent = 'Loading…';
  try {
    const files = await API.listFiles();
    listEl.innerHTML = '';
    if (!files.length) {
      const empty = document.createElement('p');
      empty.className = 'admin-hint';
      empty.textContent = 'No files shared yet.';
      listEl.appendChild(empty);
    } else {
      files.slice().reverse().forEach(f => listEl.appendChild(renderFileRow(f)));
    }
    const audioFiles = files.filter(f => f.mime && f.mime.startsWith('audio/'));
    audioSel.innerHTML = audioFiles.length
      ? audioFiles.map(f => `<option value="${f.id}">${escapeHtml(f.name)}</option>`).join('')
      : '<option value="">Upload an audio file first</option>';
  } catch {
    listEl.textContent = 'Couldn\u2019t load the file library.';
  }
}

async function handleFileUploadChange(e) {
  const file = e.target.files[0];
  if (!file) return;
  const err = $('file-upload-error');
  err.classList.add('hidden');
  if (file.size > 25 * 1024 * 1024) {
    err.textContent = 'That file is over 25MB.';
    err.classList.remove('hidden');
    e.target.value = '';
    return;
  }
  try {
    await API.uploadFile(file);
    e.target.value = '';
    await refreshFileList();
  } catch (ex) {
    err.textContent = ex.message;
    err.classList.remove('hidden');
  }
}

async function sendAudioNow() {
  const to = $('audio-target').value;
  const fileId = $('audio-file').value;
  const err = $('audio-send-error');
  err.classList.add('hidden');
  if (!to) { err.textContent = 'Pick someone online first.'; err.classList.remove('hidden'); return; }
  if (!fileId) { err.textContent = 'Pick an audio file first.'; err.classList.remove('hidden'); return; }
  try {
    await API.sendAudio(to, fileId);
  } catch (ex) {
    err.textContent = ex.message;
    err.classList.remove('hidden');
  }
}

function toggleAutoplay() {
  localStorage.setItem(AUTOPLAY_KEY, $('autoplay-toggle').checked ? '1' : '0');
}

// ── TOASTS (incoming-sound prompts, and quick confirmations) ─────
function ensureToastContainer() {
  let c = $('toast-container');
  if (!c) {
    c = document.createElement('div');
    c.id = 'toast-container';
    c.className = 'toast-container';
    document.body.appendChild(c);
  }
  return c;
}
function showToast(build, autoDismissMs) {
  const c = ensureToastContainer();
  const t = document.createElement('div');
  t.className = 'toast';
  build(t);
  c.appendChild(t);
  if (autoDismissMs) setTimeout(() => t.remove(), autoDismissMs);
  return t;
}

function playIncomingAudio(data) {
  const audio = new Audio(data.url);
  audio.play().catch(() => {});
  showToast(t => {
    t.textContent = '';
    const span = document.createElement('span');
    span.className = 'toast-text';
    span.appendChild(sealIconEl('play', { size: 13 }));
    span.appendChild(document.createTextNode(` Playing a sound from ${data.from}`));
    t.appendChild(span);
  }, 4000);
}

function handleIncomingAudio(data) {
  if (localStorage.getItem(AUTOPLAY_KEY) === '1') { playIncomingAudio(data); return; }

  const t = showToast(el => {
    const text = document.createElement('span');
    text.className = 'toast-text';
    const strong = document.createElement('strong');
    strong.textContent = data.from;
    text.appendChild(strong);
    text.appendChild(document.createTextNode(` sent you a sound: ${data.fileName}`));

    const actions = document.createElement('div');
    actions.className = 'toast-actions';
    const play = document.createElement('button');
    play.className = 'btn-primary toast-play';
    play.textContent = 'Play';
    const dismiss = document.createElement('button');
    dismiss.className = 'btn-ghost toast-dismiss';
    dismiss.textContent = 'Dismiss';
    actions.appendChild(play);
    actions.appendChild(dismiss);

    el.appendChild(text);
    el.appendChild(actions);

    play.addEventListener('click', () => { playIncomingAudio(data); el.remove(); });
    dismiss.addEventListener('click', () => el.remove());
  });
  return t;
}

// Only signed-in users get a notification channel — it's how a
// targeted "someone sent you a sound" reaches this specific browser.
function subscribeNotify() {
  const user = CURRENT_USER && (CURRENT_USER.username || CURRENT_USER.user);
  if (!user || typeof EventSource === 'undefined') return;
  SiteEvents.on('incoming-audio', e => {
    try { handleIncomingAudio(JSON.parse(e.data)); } catch {}
  });
  SiteEvents.on('chat-notify', e => {
    try { handleChatNotify(JSON.parse(e.data)); } catch {}
  });
  SiteEvents.on('admin-notify', e => {
    try { handleAdminNotify(JSON.parse(e.data)); } catch {}
  });
  SiteEvents.on('poll-new', () => { refreshPolls(); });
  SiteEvents.on('poll-update', () => { refreshPolls(); if (OVERSEER_READY) refreshOverseerPolls(); });
  // An Overseer just locked the site: reload so the server shows the
  // maintenance page right away instead of on this tab's next request.
  SiteEvents.on('maintenance', () => { window.location.reload(); });
  // A Tier 4 just jailed this account: reload so the server swaps in the seal page.
  SiteEvents.on('jailed', () => { window.location.reload(); });
  // A Frontman fired an admin abuse event (Seal Rain, Jackpot, Lucky Hour, Shout).
  SiteEvents.on('admin-abuse', e => {
    try { handleAdminAbuse(JSON.parse(e.data)); } catch {}
  });
  API.getAdminAbuseBoost().then(r => setBoostChip(r && r.boost)).catch(() => {});
}

// ── Admin abuse (players' side): live toast, wallet update, Lucky Hour chip ──
let BOOST_TIMER = null;
function setBoostChip(boost) {
  clearInterval(BOOST_TIMER);
  BOOST_TIMER = null;
  let chip = $('boost-chip');
  const endsAt = boost && Date.now() + (boost.remainingMs || 0);
  if (!boost || !(boost.remainingMs > 0)) { if (chip) chip.remove(); return; }
  if (!chip) {
    const anchor = $('wallet-chip');
    if (!anchor || !anchor.parentNode) return;
    chip = document.createElement('span');
    chip.id = 'boost-chip';
    chip.className = 'boost-chip';
    chip.title = 'Lucky Hour: daily and playtime Seals are boosted';
    anchor.parentNode.insertBefore(chip, anchor.nextSibling);
  }
  const tick = () => {
    const left = endsAt - Date.now();
    if (left <= 0) { setBoostChip(null); return; }
    const s = Math.ceil(left / 1000);
    chip.textContent = `x${boost.multiplier} Seals · ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  tick();
  BOOST_TIMER = setInterval(tick, 1000);
}

function handleAdminAbuse(d) {
  if (typeof d.seals === 'number' && d.awarded > 0) updateWalletChip(d.seals);
  if (d.kind === 'double-seals') setBoostChip({ multiplier: d.multiplier, remainingMs: d.remainingMs });
  if (d.kind === 'boost-ended') setBoostChip(null);

  showToast(t => {
    t.classList.add('abuse-toast');
    const head = document.createElement('div');
    head.className = 'abuse-toast-head';
    head.textContent = 'ADMIN ABUSE';
    const title = document.createElement('div');
    title.className = 'abuse-toast-title';
    title.textContent = d.title || 'Event';
    const text = document.createElement('span');
    text.className = 'toast-text';
    text.textContent = d.text || '';
    t.appendChild(head);
    t.appendChild(title);
    t.appendChild(text);
    if (d.awarded > 0) {
      const won = document.createElement('div');
      won.className = 'abuse-toast-won';
      won.textContent = `+${d.awarded} Seal${d.awarded === 1 ? '' : 's'} for you`;
      t.appendChild(won);
    }
    if (d.by) {
      const by = document.createElement('div');
      by.className = 'abuse-toast-by';
      by.textContent = `fired by ${d.by}`;
      t.appendChild(by);
    }
  }, 9000);
}

// ── Site-wide polls (voting side) ─────────────────────────────────
// One poll modal at a time; dismissing it (without voting) is remembered
// for this browser session so it doesn't nag on every page, and a "Vote"
// chip stays in the header until the poll is answered or closed.
let OPEN_POLLS = [];
let OVERSEER_READY = false;
const pollSeenKey = id => 'seal_poll_seen_' + id;

function ensurePollChip() {
  let chip = $('poll-chip');
  if (!chip) {
    const anchor = $('notif-bell-wrap') || $('wallet-chip');
    if (!anchor || !anchor.parentNode) return null;
    chip = document.createElement('button');
    chip.id = 'poll-chip';
    chip.type = 'button';
    chip.className = 'chip-btn poll-chip hidden';
    chip.innerHTML = sealIcon('chart-column', { size: 15 }) + ' Vote';
    chip.addEventListener('click', () => {
      const next = OPEN_POLLS.find(p => !p.myVote);
      if (next) showPollModal(next);
    });
    anchor.parentNode.insertBefore(chip, anchor.nextSibling);
  }
  return chip;
}
function updatePollChip() {
  const chip = ensurePollChip();
  if (chip) chip.classList.toggle('hidden', !OPEN_POLLS.some(p => !p.myVote));
}
async function refreshPolls() {
  const user = CURRENT_USER && (CURRENT_USER.username || CURRENT_USER.user);
  if (!user) { OPEN_POLLS = []; updatePollChip(); return; }
  try { OPEN_POLLS = await API.getPolls(); } catch { return; }
  updatePollChip();
  // A poll that was closed/deleted while its modal was open should vanish.
  const openModal = document.querySelector('.poll-modal-overlay');
  if (openModal && !OPEN_POLLS.some(p => p.id === openModal.dataset.pollId)) openModal.remove();
  const next = OPEN_POLLS.find(p => !p.myVote && !sessionStorage.getItem(pollSeenKey(p.id)));
  if (next && !document.querySelector('.poll-modal-overlay')) showPollModal(next);
}

function renderPollResults(box, poll) {
  const total = poll.totalVotes || 0;
  const list = document.createElement('div');
  list.className = 'poll-options';
  poll.options.forEach(o => {
    const pct = total ? Math.round((o.count / total) * 100) : 0;
    const row = document.createElement('div');
    row.className = 'poll-option result' + (poll.myVote === o.id ? ' mine' : '');
    const bar = document.createElement('div');
    bar.className = 'poll-bar';
    bar.style.width = pct + '%';
    const line = document.createElement('div');
    line.className = 'poll-row';
    const label = document.createElement('span');
    label.textContent = o.text;
    if (poll.myVote === o.id) label.appendChild(sealIconEl('check', { size: 14, stroke: 2.5 }));
    const num = document.createElement('span');
    num.className = 'poll-pct';
    num.textContent = `${pct}% \u00b7 ${o.count}`;
    line.appendChild(label);
    line.appendChild(num);
    row.appendChild(bar);
    row.appendChild(line);
    list.appendChild(row);
  });
  box.appendChild(list);
}

function showPollModal(poll) {
  const existing = document.querySelector('.poll-modal-overlay');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay poll-modal-overlay';
  overlay.dataset.pollId = poll.id;
  const box = document.createElement('div');
  box.className = 'modal';
  overlay.appendChild(box);

  const render = p => {
    box.textContent = '';
    const close = document.createElement('button');
    close.className = 'modal-close';
    close.type = 'button';
    close.innerHTML = sealIcon('x', { size: 16 });
    close.addEventListener('click', dismiss);
    box.appendChild(close);

    const h2 = document.createElement('h2');
    h2.textContent = 'Site poll';
    box.appendChild(h2);
    const q = document.createElement('p');
    q.className = 'poll-question';
    q.textContent = p.question;
    box.appendChild(q);

    if (p.myVote) {
      renderPollResults(box, p);
      const meta = document.createElement('p');
      meta.className = 'poll-meta';
      meta.textContent = `Thanks for voting! ${p.totalVotes} vote${p.totalVotes === 1 ? '' : 's'} so far.`;
      box.appendChild(meta);
      const actions = document.createElement('div');
      actions.className = 'poll-actions';
      const done = document.createElement('button');
      done.className = 'btn-primary';
      done.type = 'button';
      done.textContent = 'Done';
      done.addEventListener('click', fadeAway);
      actions.appendChild(done);
      box.appendChild(actions);
      return;
    }

    const err = document.createElement('p');
    err.className = 'form-error hidden';
    const list = document.createElement('div');
    list.className = 'poll-options';
    p.options.forEach(o => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'poll-option';
      b.textContent = o.text;
      b.addEventListener('click', async () => {
        list.querySelectorAll('button').forEach(x => { x.disabled = true; });
        try {
          const updated = await API.votePoll(p.id, o.id);
          const i = OPEN_POLLS.findIndex(x => x.id === p.id);
          if (i >= 0) OPEN_POLLS[i] = updated;
          updatePollChip();
          render(updated);
        } catch (ex) {
          list.querySelectorAll('button').forEach(x => { x.disabled = false; });
          err.textContent = ex.message;
          err.classList.remove('hidden');
          refreshPolls();
        }
      });
      list.appendChild(b);
    });
    box.appendChild(list);
    box.appendChild(err);
    const meta = document.createElement('p');
    meta.className = 'poll-meta';
    meta.textContent = p.closesAt
      ? 'One vote per account \u00b7 closes ' + new Date(p.closesAt).toLocaleString()
      : 'One vote per account.';
    box.appendChild(meta);
  };

  function dismiss() {
    if (!poll.myVote) sessionStorage.setItem(pollSeenKey(poll.id), '1');
    fadeAway();
  }
  function fadeAway() {
    overlay.style.pointerEvents = 'none';
    SealDialog.animateOut(overlay, box, () => overlay.remove());
  }
  overlay.addEventListener('click', e => { if (e.target === overlay) dismiss(); });
  render(poll);
  document.body.appendChild(overlay);
  SealDialog.animateIn(overlay, box);
}

// ── DM / @mention pop-ups ──────────────────────────────────────────
// Same toast style as the incoming-sound prompt. Rapid-fire messages from
// the same person in the same place collapse into one toast with a count
// instead of stacking up. Skipped when you're already looking at that
// conversation (the bell still records it either way).
const CHAT_TOAST_BY_KEY = new Map();
const CHAT_TOAST_MS = 9000;

function openChatRoomFromToast(roomId) {
  if (typeof openRoom === 'function' && typeof CHAT_ROOM !== 'undefined') { openRoom(roomId); return; }
  location.href = 'chat.html?room=' + encodeURIComponent(roomId);
}

function handleChatNotify(data) {
  refreshNotifDot();
  const viewing = typeof CHAT_ROOM !== 'undefined' && CHAT_ROOM === data.roomId && !document.hidden && document.hasFocus();
  if (viewing) return;

  const key = `${data.kind}:${data.roomId}:${data.from}`;
  const prev = CHAT_TOAST_BY_KEY.get(key);
  if (prev && prev.el.isConnected) {
    prev.count += 1;
    prev.render(data);
    clearTimeout(prev.timer);
    prev.timer = setTimeout(() => { prev.el.remove(); CHAT_TOAST_BY_KEY.delete(key); }, CHAT_TOAST_MS);
    return;
  }

  const state = { count: 1, el: null, timer: null, render: null };
  const toast = showToast(el => {
    const text = document.createElement('span');
    text.className = 'toast-text';
    const excerpt = document.createElement('span');
    excerpt.className = 'toast-excerpt';

    const actions = document.createElement('div');
    actions.className = 'toast-actions';
    const open = document.createElement('button');
    open.className = 'btn-primary toast-play';
    open.textContent = data.kind === 'dm' ? 'Open DM' : 'Open chat';
    const dismiss = document.createElement('button');
    dismiss.className = 'btn-ghost toast-dismiss';
    dismiss.textContent = 'Dismiss';
    actions.appendChild(open);
    actions.appendChild(dismiss);

    el.appendChild(text);
    el.appendChild(excerpt);
    el.appendChild(actions);

    state.render = d => {
      text.textContent = '';
      const strong = document.createElement('strong');
      strong.textContent = d.from;
      text.appendChild(strong);
      const where = d.roomName ? ` in # ${d.roomName}` : '';
      text.appendChild(document.createTextNode(
        d.kind === 'dm' ? ' sent you a DM' : ` mentioned you${where}`
      ));
      if (state.count > 1) text.appendChild(document.createTextNode(` \u00b7 ${state.count} new`));
      excerpt.textContent = '\u201c' + d.excerpt + '\u201d';
    };
    state.render(data);

    const close = () => { clearTimeout(state.timer); el.remove(); CHAT_TOAST_BY_KEY.delete(key); };
    open.addEventListener('click', () => { openChatRoomFromToast(data.roomId); close(); });
    dismiss.addEventListener('click', close);
  });
  state.el = toast;
  state.timer = setTimeout(() => { toast.remove(); CHAT_TOAST_BY_KEY.delete(key); }, CHAT_TOAST_MS);
  CHAT_TOAST_BY_KEY.set(key, state);

  // Never let a flood of conversations bury the page.
  const c = ensureToastContainer();
  while (c.children.length > 4) c.firstElementChild.remove();
}

function quickToast(text, ms) {
  return showToast(t => {
    const span = document.createElement('span');
    span.className = 'toast-text';
    span.textContent = text;
    t.appendChild(span);
  }, ms || 4000);
}

// ── Admin pop-ups + the open-escalations badge ─────────────────────
function handleAdminNotify(data) {
  const adminOpen = $('admin-overlay') && !$('admin-overlay').classList.contains('hidden');
  if (data.kind === 'escalations-changed') {
    refreshEscalationBadge();
    if (adminOpen && CURRENT_USER && CURRENT_USER.isTier4) refreshAdminUsers();
    return;
  }
  if (data.kind === 'escalation-new') {
    refreshEscalationBadge();
    if (adminOpen) refreshAdminUsers();
    showToast(el => {
      const text = document.createElement('span');
      text.className = 'toast-text';
      text.appendChild(sealIconEl('flag', { size: 14 }));
      text.appendChild(document.createTextNode(' ' + data.text));
      const actions = document.createElement('div');
      actions.className = 'toast-actions';
      const review = document.createElement('button');
      review.className = 'btn-primary toast-play';
      review.textContent = 'Review';
      const dismiss = document.createElement('button');
      dismiss.className = 'btn-ghost toast-dismiss';
      dismiss.textContent = 'Dismiss';
      actions.appendChild(review);
      actions.appendChild(dismiss);
      el.appendChild(text);
      el.appendChild(actions);
      review.addEventListener('click', () => { el.remove(); openAdmin(); });
      dismiss.addEventListener('click', () => el.remove());
    }, 12000);
    return;
  }
  if (data.kind === 'reports-changed') {
    if (adminOpen) refreshReports();
    return;
  }
  if (data.kind === 'report-new') {
    if (adminOpen) refreshReports();
    showToast(el => {
      const text = document.createElement('span');
      text.className = 'toast-text';
      text.appendChild(sealIconEl('flag', { size: 14 }));
      text.appendChild(document.createTextNode(' ' + data.text));
      const actions = document.createElement('div');
      actions.className = 'toast-actions';
      const review = document.createElement('button');
      review.className = 'btn-primary toast-play';
      review.textContent = 'Review';
      const dismiss = document.createElement('button');
      dismiss.className = 'btn-ghost toast-dismiss';
      dismiss.textContent = 'Dismiss';
      actions.appendChild(review);
      actions.appendChild(dismiss);
      el.appendChild(text);
      el.appendChild(actions);
      review.addEventListener('click', () => { el.remove(); openAdmin(); });
      dismiss.addEventListener('click', () => el.remove());
    }, 12000);
    return;
  }
  if (data.kind === 'escalation-resolved') {
    refreshNotifDot();
    quickToast(data.text, 9000);
  }
}

function ensureEscalationBadge() {
  const btn = $('admin-btn');
  if (!btn) return null;
  let b = $('admin-badge');
  if (!b) {
    b = document.createElement('span');
    b.id = 'admin-badge';
    b.className = 'admin-badge hidden';
    btn.appendChild(b);
  }
  return b;
}
function setEscalationBadge(n) {
  const b = ensureEscalationBadge();
  if (!b) return;
  b.textContent = n > 9 ? '9+' : String(n);
  b.title = n === 1 ? '1 open escalation' : `${n} open escalations`;
  b.classList.toggle('hidden', !(n > 0));
}
async function refreshEscalationBadge() {
  if (!(CURRENT_USER && CURRENT_USER.isTier4)) { setEscalationBadge(0); return; }
  try {
    const { open } = await API.getEscalationCount();
    setEscalationBadge(open);
  } catch { /* keep whatever it showed */ }
}
let escBadgeTimer = null;
function startEscalationBadgePolling() {
  if (escBadgeTimer) return;
  escBadgeTimer = setInterval(refreshEscalationBadge, 60000); // fallback; live updates arrive over the notify stream
}

// ── Moderation dialog (replaces the old prompt()/confirm() chain) ──
// Resolves { reason, hours } on confirm or null on cancel/Esc/backdrop.
const MOD_REASON_TEMPLATES = [
  'Spam', 'Harassment or bullying', 'Inappropriate content',
  'Cheating or exploiting', 'Impersonation', 'Evading a previous ban', 'Breaking site rules'
];
const MOD_DURATION_PRESETS = [
  { label: '1h', hours: 1 }, { label: '6h', hours: 6 }, { label: '24h', hours: 24 },
  { label: '3d', hours: 72 }, { label: '7d', hours: 168 }, { label: '30d', hours: 720 }
];

function openModerationModal(opts) {
  return new Promise(resolve => {
    let hours = opts.duration ? (opts.defaultHours || 24) : null;

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay mod-modal-overlay';
    const box = document.createElement('div');
    box.className = 'modal mod-modal';
    overlay.appendChild(box);

    const h2 = document.createElement('h2');
    h2.textContent = opts.title;
    box.appendChild(h2);
    if (opts.subtitle) {
      const sub = document.createElement('p');
      sub.className = 'modal-subtitle';
      sub.textContent = opts.subtitle;
      box.appendChild(sub);
    }

    const label = text => {
      const l = document.createElement('label');
      l.className = 'field-label';
      l.textContent = text;
      return l;
    };

    if (opts.duration) {
      box.appendChild(label('Duration'));
      const row = document.createElement('div');
      row.className = 'mod-chip-row';
      const custom = document.createElement('input');
      custom.type = 'number';
      custom.min = '1';
      custom.step = '1';
      custom.placeholder = 'Custom (hours)';
      custom.className = 'mod-custom-hours';
      const presetBtns = MOD_DURATION_PRESETS.map(p => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'mod-chip' + (p.hours === hours ? ' selected' : '');
        b.textContent = p.label;
        b.addEventListener('click', () => {
          hours = p.hours;
          custom.value = '';
          presetBtns.forEach(x => x.classList.toggle('selected', x === b));
        });
        row.appendChild(b);
        return b;
      });
      custom.addEventListener('input', () => {
        const v = parseFloat(custom.value);
        hours = v > 0 ? v : null;
        presetBtns.forEach(x => x.classList.remove('selected'));
      });
      box.appendChild(row);
      box.appendChild(custom);
    }

    box.appendChild(label(opts.reasonLabel || 'Reason'));
    const textarea = document.createElement('textarea');
    textarea.rows = 3;
    textarea.maxLength = 300;
    textarea.placeholder = opts.reasonRequired ? 'Required' : 'Optional';
    if (opts.templates !== false) {
      const chips = document.createElement('div');
      chips.className = 'mod-chip-row';
      MOD_REASON_TEMPLATES.forEach(t => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'mod-chip';
        b.textContent = t;
        b.addEventListener('click', () => {
          // Templates stack ("Spam; Harassment or bullying"); clicking one
          // that's already in the box does nothing.
          const cur = textarea.value.trim();
          if (!cur) textarea.value = t;
          else if (!cur.includes(t)) textarea.value = (cur + '; ' + t).slice(0, 300);
          textarea.focus();
        });
        chips.appendChild(b);
      });
      box.appendChild(chips);
    }
    box.appendChild(textarea);
    if (opts.reasonHint) {
      const hint = document.createElement('p');
      hint.className = 'admin-hint';
      hint.textContent = opts.reasonHint;
      box.appendChild(hint);
    }

    const err = document.createElement('p');
    err.className = 'form-error hidden';
    box.appendChild(err);

    const actions = document.createElement('div');
    actions.className = 'mod-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn-ghost';
    cancel.textContent = 'Cancel';
    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = 'btn-primary' + (opts.danger ? ' mod-danger' : '');
    confirmBtn.textContent = opts.confirmLabel || 'Confirm';
    actions.appendChild(cancel);
    actions.appendChild(confirmBtn);
    box.appendChild(actions);

    function close(result) {
      document.removeEventListener('keydown', onKey, true);
      overlay.style.pointerEvents = 'none';
      SealDialog.animateOut(overlay, box, () => { overlay.remove(); resolve(result); });
    }
    function submit() {
      const reason = textarea.value.trim();
      err.classList.add('hidden');
      if (opts.duration && !(hours > 0)) {
        err.textContent = 'Pick a duration or enter a positive number of hours.';
        err.classList.remove('hidden');
        return;
      }
      if (opts.reasonRequired && !reason) {
        err.textContent = 'Add a short reason first.';
        err.classList.remove('hidden');
        return;
      }
      close({ reason, hours });
    }
    function onKey(e) {
      if (e.key === 'Escape') { e.stopPropagation(); close(null); }
      else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); }
    }

    cancel.addEventListener('click', () => close(null));
    confirmBtn.addEventListener('click', submit);
    overlay.addEventListener('click', e => { if (e.target === overlay) close(null); });
    document.addEventListener('keydown', onKey, true);

    document.body.appendChild(overlay);
    SealDialog.animateIn(overlay, box);
    textarea.focus();
  });
}

// ── SEAL CUSTOMIZE ──────────────────────────────────────────────────
// A Tier 3-only, site-wide WYSIWYG layer: drag any element around, set
// a background, and it's live for every visitor (same broadcast-to-
// everyone SSE pattern as the banner) until a Tier 3 admin resets it.
//
// Elements are addressed by an nth-child CSS path built from <body>
// down to the exact element that was grabbed — e.g.
// "body > main:nth-child(3) > div:nth-child(2)" — which is also a
// valid document.querySelector() string, so applying a saved layout is
// just "for each key, querySelector it and translate() it". This
// only works reliably for elements whose position in the DOM doesn't
// change between edits (headers, sections, cards) — dragging something
// inside a list that grows/shrinks (chat messages, live stock cards)
// can drift if the list's length differs later.
let SEAL_CUSTOM_STATE = { background: null, elements: {} };
let SEAL_EDIT_ACTIVE = false;
let SEAL_DRAG = null; // { el, key, startX, startY, baseDx, baseDy, dx, dy }

// Some elements (the nav dock, the chat scroll-to-bottom button) already
// have their own CSS transform — usually translateX(-50%) to center
// themselves. Overwriting that with our drag offset would un-center
// them, so this captures each element's original transform exactly once
// (before we ever touch it) and every offset we apply afterward gets
// layered on top of it instead of replacing it.
function sealBaseTransform(el) {
  if (el.dataset.sealBaseTransform === undefined) {
    const computed = getComputedStyle(el).transform;
    el.dataset.sealBaseTransform = (computed && computed !== 'none') ? computed : '';
  }
  return el.dataset.sealBaseTransform;
}
function sealApplyOffset(el, dx, dy) {
  const base = sealBaseTransform(el);
  el.style.transform = (base ? base + ' ' : '') + `translate(${dx}px, ${dy}px)`;
}

function sealPathFor(el) {
  if (!el || el === document.body) return 'body';
  const parts = [];
  let node = el;
  while (node && node.parentElement && node !== document.body) {
    const parent = node.parentElement;
    const index = Array.prototype.indexOf.call(parent.children, node) + 1;
    parts.unshift(node.tagName.toLowerCase() + ':nth-child(' + index + ')');
    node = parent;
  }
  return 'body > ' + parts.join(' > ');
}

function applySealCustomize(state) {
  SEAL_CUSTOM_STATE = (state && typeof state === 'object')
    ? { background: state.background || null, elements: (state.elements && typeof state.elements === 'object') ? state.elements : {} }
    : { background: null, elements: {} };

  const bg = SEAL_CUSTOM_STATE.background;
  if (bg && bg.value) {
    if (bg.type === 'image') {
      document.body.style.backgroundImage = `url("${bg.value}")`;
      document.body.style.backgroundSize = 'cover';
      document.body.style.backgroundPosition = 'center';
      document.body.style.backgroundAttachment = 'fixed';
      document.body.style.backgroundColor = '';
    } else {
      document.body.style.backgroundImage = '';
      document.body.style.backgroundColor = bg.value;
    }
  } else {
    document.body.style.backgroundImage = '';
    document.body.style.backgroundColor = '';
  }

  document.querySelectorAll('.seal-custom-el').forEach(el => {
    el.style.transform = '';
    el.classList.remove('seal-custom-el');
  });
  Object.entries(SEAL_CUSTOM_STATE.elements).forEach(([key, offset]) => {
    if (!offset || (!offset.dx && !offset.dy)) return;
    try {
      const el = document.querySelector(key);
      if (el) {
        sealApplyOffset(el, offset.dx, offset.dy);
        el.classList.add('seal-custom-el');
      }
    } catch { /* saved selector doesn't resolve on this page/DOM state — skip it */ }
  });
}

// Everyone — signed in or not — gets this, so Seal Customize changes
// show up for any visitor, live, with no refresh needed.
function subscribeCustomize() {
  if (typeof EventSource === 'undefined') {
    API.getCustomize().then(applySealCustomize).catch(() => {});
    return;
  }
  SiteEvents.on('customize', e => {
    try { applySealCustomize(JSON.parse(e.data)); } catch {}
  });
}

function sealSetStatus(text) {
  const status = $('seal-tb-status');
  if (status) status.textContent = text;
}

function sealEditMouseDown(e) {
  if (!SEAL_EDIT_ACTIVE) return;
  const target = e.target;
  if (target.closest && target.closest('.seal-customize-ui')) return;
  if (target === document.body || target === document.documentElement) return;

  // The nav dock (Home / Games / Tools / etc.) is made entirely of <a>
  // links — drag it as one unit whenever the click lands anywhere
  // inside it, rather than grabbing whichever individual link/icon got
  // clicked.
  const dockEl = target.closest && target.closest('.dock');
  const el = dockEl || target;

  e.preventDefault();
  const key = sealPathFor(el);
  const existing = SEAL_CUSTOM_STATE.elements[key] || { dx: 0, dy: 0 };
  SEAL_DRAG = { el, key, startX: e.clientX, startY: e.clientY, baseDx: existing.dx || 0, baseDy: existing.dy || 0, dx: existing.dx || 0, dy: existing.dy || 0 };
  el.classList.add('seal-dragging');
}
function sealEditMouseMove(e) {
  if (!SEAL_DRAG) return;
  SEAL_DRAG.dx = SEAL_DRAG.baseDx + (e.clientX - SEAL_DRAG.startX);
  SEAL_DRAG.dy = SEAL_DRAG.baseDy + (e.clientY - SEAL_DRAG.startY);
  sealApplyOffset(SEAL_DRAG.el, SEAL_DRAG.dx, SEAL_DRAG.dy);
}
function sealEditMouseUp() {
  if (!SEAL_DRAG) return;
  SEAL_DRAG.el.classList.remove('seal-dragging');
  SEAL_DRAG.el.classList.add('seal-custom-el');
  SEAL_CUSTOM_STATE.elements[SEAL_DRAG.key] = { dx: SEAL_DRAG.dx, dy: SEAL_DRAG.dy };
  SEAL_DRAG = null;
  sealSetStatus('Unsaved changes — click Save changes to publish them.');
}

// Registered on the *capture* phase so it runs before any link's
// navigation, any button's onclick, or any other listener on the page —
// while editing, nothing on the site should do its normal thing except
// our own toolbar. This is what actually stops "click a thing while
// dragging, get redirected" — preventDefault() on mousedown alone
// doesn't reliably stop the click's own default action.
function sealEditClickGuard(e) {
  if (!SEAL_EDIT_ACTIVE) return;
  if (e.target.closest && e.target.closest('.seal-customize-ui')) return;
  e.preventDefault();
  e.stopPropagation();
}

// Offsets are saved against a DOM path, so after the page's markup changes
// (a new button is added, a hidden one appears) an old saved offset can end
// up nudging a different element than the one that was originally dragged.
// These two buttons clear saved offsets so the layout snaps back to the
// stylesheet's. Nothing is published until "Save changes" is clicked.
function sealResetHeaderPositions() {
  const header = document.querySelector('.site-header');
  let cleared = 0;
  Object.keys(SEAL_CUSTOM_STATE.elements).forEach(key => {
    let el = null;
    try { el = document.querySelector(key); } catch { /* unresolvable selector — leave it */ }
    if (el && header && header.contains(el)) { delete SEAL_CUSTOM_STATE.elements[key]; cleared++; }
  });
  applySealCustomize(SEAL_CUSTOM_STATE);
  sealSetStatus(cleared
    ? `Header reset (${cleared} moved item${cleared === 1 ? '' : 's'} cleared) — click Save changes to publish it.`
    : 'Nothing in the header has been moved.');
}
async function sealResetAllPositions() {
  const n = Object.keys(SEAL_CUSTOM_STATE.elements).length;
  if (n && !await SealDialog.confirm(`Put all ${n} moved element${n === 1 ? '' : 's'} back in their original spots?`)) return;
  SEAL_CUSTOM_STATE.elements = {};
  applySealCustomize(SEAL_CUSTOM_STATE);
  sealSetStatus(n ? 'All positions reset — click Save changes to publish it.' : 'Nothing has been moved.');
}

async function sealSaveCustomize() {
  sealSetStatus('Saving…');
  try {
    await API.saveCustomize(SEAL_CUSTOM_STATE.background, SEAL_CUSTOM_STATE.elements);
    sealSetStatus('Saved — everyone sees this now.');
  } catch (ex) {
    sealSetStatus('Save failed: ' + ex.message);
  }
}
function sealApplyColorBg() {
  const input = $('seal-tb-color');
  SEAL_CUSTOM_STATE.background = { type: 'color', value: input.value };
  applySealCustomize(SEAL_CUSTOM_STATE);
  sealSetStatus('Background updated — click Save changes to publish it.');
}
function sealApplyImageBg() {
  const input = $('seal-tb-image');
  const url = input.value.trim();
  if (!url) return;
  SEAL_CUSTOM_STATE.background = { type: 'image', value: url };
  applySealCustomize(SEAL_CUSTOM_STATE);
  sealSetStatus('Background updated — click Save changes to publish it.');
}
function sealClearBg() {
  SEAL_CUSTOM_STATE.background = null;
  applySealCustomize(SEAL_CUSTOM_STATE);
  sealSetStatus('Background cleared — click Save changes to publish it.');
}

function buildCustomizeToolbar() {
  const bar = document.createElement('div');
  bar.className = 'seal-customize-toolbar seal-customize-ui';
  bar.id = 'seal-customize-toolbar';
  bar.innerHTML =
    '<span class="seal-tb-label">Drag anything to move it</span>' +
    '<input type="color" id="seal-tb-color" value="#12161d">' +
    '<button type="button" id="seal-tb-color-btn">Set color</button>' +
    '<input type="text" id="seal-tb-image" placeholder="Background image URL">' +
    '<button type="button" id="seal-tb-image-btn">Set image</button>' +
    '<button type="button" id="seal-tb-clear-btn">Clear background</button>' +
    '<button type="button" id="seal-tb-reset-header-btn" title="Put the top bar buttons (Admin, Cloak, Sign out, etc.) back where they belong">Reset header</button>' +
    '<button type="button" id="seal-tb-reset-all-btn" title="Undo every moved element on the site">Reset all positions</button>' +
    '<button type="button" class="seal-tb-save" id="seal-tb-save-btn">Save changes</button>' +
    '<button type="button" class="seal-tb-exit" id="seal-tb-exit-btn">Exit</button>' +
    '<span class="seal-tb-status" id="seal-tb-status"></span>';
  document.body.appendChild(bar);
  $('seal-tb-color-btn').addEventListener('click', sealApplyColorBg);
  $('seal-tb-image-btn').addEventListener('click', sealApplyImageBg);
  $('seal-tb-clear-btn').addEventListener('click', sealClearBg);
  $('seal-tb-reset-header-btn').addEventListener('click', sealResetHeaderPositions);
  $('seal-tb-reset-all-btn').addEventListener('click', sealResetAllPositions);
  $('seal-tb-save-btn').addEventListener('click', sealSaveCustomize);
  $('seal-tb-exit-btn').addEventListener('click', toggleSealEditMode);
}

function toggleSealEditMode() {
  SEAL_EDIT_ACTIVE = !SEAL_EDIT_ACTIVE;
  document.body.classList.toggle('seal-edit-mode', SEAL_EDIT_ACTIVE);
  const btn = $('seal-customize-btn');
  if (btn) btn.classList.toggle('active', SEAL_EDIT_ACTIVE);

  if (SEAL_EDIT_ACTIVE) {
    if (!$('seal-customize-toolbar')) buildCustomizeToolbar();
    $('seal-customize-toolbar').classList.remove('hidden');
  } else {
    const bar = $('seal-customize-toolbar');
    if (bar) bar.classList.add('hidden');
  }
}

// Called on every refreshUI() so the button appears/disappears the
// instant someone signs in/out as Tier 3 — no page reload needed.
function setupSealCustomizeButton() {
  const isTier3 = !!(CURRENT_USER && CURRENT_USER.isTier3);
  let btn = $('seal-customize-btn');
  if (!isTier3) {
    if (btn) btn.remove();
    const bar = $('seal-customize-toolbar');
    if (bar) bar.remove();
    if (SEAL_EDIT_ACTIVE) toggleSealEditMode();
    return;
  }
  if (btn) return;
  btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'seal-customize-btn';
  btn.className = 'seal-customize-btn seal-customize-ui';
  btn.innerHTML = sealIcon('palette', { size: 15 }) + ' Seal Customize';
  btn.addEventListener('click', toggleSealEditMode);
  document.body.appendChild(btn);

  document.addEventListener('mousedown', sealEditMouseDown);
  document.addEventListener('mousemove', sealEditMouseMove);
  document.addEventListener('mouseup', sealEditMouseUp);
  document.addEventListener('click', sealEditClickGuard, true);
}

// Tier 3 only: injects the "Reset Seal" button into the Admin Panel's
// Tier 3 section (same #tier3-panel container the give-Seals form lives
// in) the first time the panel opens for a Tier 3 admin.
async function resetSealCustomize() {
  const status = $('reset-seal-status');
  if (status) { status.textContent = 'Resetting…'; status.classList.remove('hidden'); }
  try {
    await API.resetCustomize();
    if (status) status.textContent = 'Site is back to normal.';
  } catch (ex) {
    if (status) { status.textContent = ex.message; status.classList.remove('hidden'); }
  }
}
function setupResetSealButton() {
  const panel = $('tier3-panel');
  if (!panel || $('reset-seal-btn')) return;
  const wrap = document.createElement('div');
  wrap.innerHTML =
    '<div class="admin-divider"></div>' +
    '<label class="field-label">Seal Customize</label>' +
    '<p class="modal-subtitle" style="margin-bottom:12px;">Undo every drag and background change made with Seal Customize and put the site back to normal for everyone.</p>' +
    '<button class="btn-primary" style="width:auto;" id="reset-seal-btn">Reset Seal</button>' +
    '<p class="admin-hint hidden" id="reset-seal-status"></p>';
  panel.appendChild(wrap);
  $('reset-seal-btn').addEventListener('click', resetSealCustomize);
}

// ── User Management (Tier 3 only) ──────────────────────────────────
// A searchable, sortable table of every account plus per-row actions:
// ban, temporarily suspend, mute (chat + guestbook), force sign-out
// everywhere, and set a new password for someone. Backend enforces all
// of this (this is just the UI for it) and refuses to ban/suspend a
// Tier 3 account.
let ADMIN_USERS_CACHE = [];
let ADMIN_USERS_SORT = { key: 'username', dir: 'asc' };
let ADMIN_USERS_FILTER = '';
// Lower-cased usernames ticked in the table's checkboxes (bulk moderation). Kept across
// search / sort / refresh so a selection isn't lost when the table re-renders.
let ADMIN_USERS_SELECTED = new Set();

function setupUserManagement() {
  const panel = $('tier3-panel');
  if (!panel || $('admin-users-search')) return;
  const wrap = document.createElement('div');
  wrap.innerHTML =
    '<div class="admin-divider"></div>' +
    '<label class="field-label">User Management</label>' +
    '<p class="modal-subtitle" style="margin-bottom:12px;">Search, sort, and moderate any account. Tier 3 admins can mute users and escalate problem users (including other Tier 3s) to a Tier 4 admin, who handles bans and suspensions. Tier 4 accounts can\u2019t be banned or suspended.</p>' +
    '<div id="admin-reports" class="admin-escalations"></div>' +
    '<div id="admin-escalations" class="admin-escalations"></div>' +
    '<input type="text" id="admin-users-search" class="admin-users-search" placeholder="Search by username\u2026">' +
    '<div id="admin-users-bulk" class="admin-users-bulk hidden"></div>' +
    '<div class="admin-users-table-wrap">' +
    '<table class="admin-users-table">' +
    '<thead><tr>' +
    '<th class="admin-users-select"><input type="checkbox" id="admin-users-select-all" title="Select all shown" aria-label="Select all shown accounts"></th>' +
    '<th data-key="username">User</th>' +
    '<th data-key="isAdmin">Tier</th>' +
    '<th data-key="seals">Seals</th>' +
    '<th data-key="netWorth">Net worth</th>' +
    '<th data-key="createdAt">Joined</th>' +
    '<th data-key="status">Status</th>' +
    '<th>Actions</th>' +
    '</tr></thead>' +
    '<tbody id="admin-users-tbody"></tbody>' +
    '</table>' +
    '</div>';
  panel.appendChild(wrap);

  $('admin-users-search').addEventListener('input', e => {
    ADMIN_USERS_FILTER = e.target.value.trim().toLowerCase();
    renderAdminUsersTable();
  });
  $('admin-users-select-all').addEventListener('change', e => {
    // Applies to the rows currently shown (respects the search box), not the whole site.
    for (const u of visibleAdminUsers()) {
      if (e.target.checked) ADMIN_USERS_SELECTED.add(u.username.toLowerCase());
      else ADMIN_USERS_SELECTED.delete(u.username.toLowerCase());
    }
    renderAdminUsersTable();
  });
  wrap.querySelectorAll('th[data-key]').forEach(th => {
    th.addEventListener('click', () => {
      const key = th.dataset.key;
      if (ADMIN_USERS_SORT.key === key) {
        ADMIN_USERS_SORT.dir = ADMIN_USERS_SORT.dir === 'asc' ? 'desc' : 'asc';
      } else {
        ADMIN_USERS_SORT = { key, dir: 'asc' };
      }
      renderAdminUsersTable();
    });
  });
}

async function refreshAdminUsers() {
  try {
    ADMIN_USERS_CACHE = await API.getAdminUsers();
    const still = new Set(ADMIN_USERS_CACHE.map(u => u.username.toLowerCase()));
    for (const n of [...ADMIN_USERS_SELECTED]) if (!still.has(n)) ADMIN_USERS_SELECTED.delete(n);
    renderAdminUsersTable();
    // The table is already on screen; the queues below fill in afterwards, one after another.
    (async () => {
      await refreshReports();
      await refreshEscalations();
      if (CURRENT_USER && CURRENT_USER.isTier4) { await refreshDeviceBans(); await refreshIpBans(); await refreshAuditLog(); }
    })().catch(() => {});
  } catch { /* table just stays empty — the rest of the admin panel still works */ }
}

function adminUserStatusLabel(u) {
  if (u.banned) return 'banned';
  if (u.suspendedUntil && new Date(u.suspendedUntil).getTime() > Date.now()) return 'suspended';
  if (u.jailed) return 'jailed';
  if (u.muted) return 'muted';
  return 'active';
}
function adminUserSortValue(u, key) {
  if (key === 'isAdmin') return (u.isTier9 ? 9 : u.isTier8 ? 8 : u.isTier7 ? 7 : u.isTier6 ? 6 : u.isOverseer ? 5 : u.isTier4 ? 4 : u.isTier3 ? 3 : u.isTier1 ? 2 : u.isTier2 ? 1 : 0);
  if (key === 'status') return adminUserStatusLabel(u);
  if (key === 'createdAt') return u.createdAt || '';
  return u[key];
}

function visibleAdminUsers() {
  return ADMIN_USERS_CACHE.filter(u => !ADMIN_USERS_FILTER || u.username.toLowerCase().includes(ADMIN_USERS_FILTER));
}

function renderAdminUsersTable() {
  const tbody = $('admin-users-tbody');
  if (!tbody) return;

  let rows = visibleAdminUsers();
  const { key, dir } = ADMIN_USERS_SORT;
  rows = rows.slice().sort((a, b) => {
    const av = adminUserSortValue(a, key), bv = adminUserSortValue(b, key);
    const cmp = typeof av === 'number' ? av - bv : String(av).localeCompare(String(bv));
    return dir === 'asc' ? cmp : -cmp;
  });

  document.querySelectorAll('.admin-users-table th[data-key]').forEach(th => {
    th.classList.toggle('sorted', th.dataset.key === key);
    th.dataset.dir = dir === 'asc' ? '\u2191' : '\u2193';
  });

  tbody.innerHTML = rows.map(u => {
    const tierClass = sealTierClassFor(u);
    const status = adminUserStatusLabel(u);
    const joined = u.createdAt ? new Date(u.createdAt).toLocaleDateString() : '\u2014';
    const viewerIsTier4 = !!(CURRENT_USER && CURRENT_USER.isTier4);
    const viewerIsOverseer = !!(CURRENT_USER && CURRENT_USER.isOverseer);
    const tierLabel = u.isTier9 ? 'Severity' : u.isTier8 ? 'Goat' : u.isTier7 ? 'Administrator+' : u.isTier6 ? 'Frontman' : u.isOverseer ? 'Overseer' : u.isTier4 ? 'Tier 4' : u.isTier3 ? 'Tier 3' : u.isTier1 ? 'Tier 1' : u.isTier2 ? 'Tier 2' : '\u2014';

    const actions = [];
    const btn = (action, label, cls) => `<button type="button"${cls ? ` class="${cls}"` : ''} data-action="${action}" data-user="${escapeAdminAttr(u.username)}">${label}</button>`;
    // Bans and suspensions are Tier 4 only; Tier 3 escalates instead
    // (and can escalate another Tier 3 too). Banning/suspending a Tier 4
    // takes an Overseer, and nobody can ban or suspend an Overseer.
    const isSelf = !!(CURRENT_USER && CURRENT_USER.username && CURRENT_USER.username.toLowerCase() === u.username.toLowerCase());
    const canModerate = viewerIsTier4 && !u.isOverseer && (!u.isTier4 || viewerIsOverseer);
    if (canModerate) {
      actions.push(u.banned ? btn('unban', 'Unban') : btn('ban', 'Ban', 'danger'));
      actions.push(status === 'suspended' ? btn('unsuspend', 'Unsuspend') : btn('suspend', 'Suspend'));
      if (!isSelf) actions.push(u.jailed ? btn('unjail', 'Release') : btn('jail', 'Jail'));
      if (!isSelf && u.devices > 0 && !u.deviceBanned) actions.push(btn('device-ban', 'Ban device', 'danger'));
      if (!isSelf && u.ips > 0 && !u.ipBanned) actions.push(btn('ip-ban', 'Ban IP', 'danger'));
    }
    if (viewerIsTier4) {
      actions.push(btn('signup-ip', 'Signup IP'));
    } else if (!viewerIsTier4 && !u.isTier4 && !u.banned && !isSelf) {
      if (u.escalated) actions.push('<span class="esc-status">Escalated</span>');
      else {
        actions.push(btn('escalate-suspend', 'Escalate suspension'));
        actions.push(btn('escalate-ban', 'Escalate ban'));
      }
    }
    if (isSelf || !u.isTier4 || viewerIsOverseer) {
      actions.push(u.muted ? btn('unmute', 'Unmute') : btn('mute', 'Mute'));
      actions.push(btn('force-logout', 'Force logout'));
      actions.push(btn('reset-password', 'Reset password'));
    }
    // Permanently deleting an account is Frontman-only (the server enforces it too).
    if (CURRENT_USER && CURRENT_USER.isTier6 && !isSelf && !u.isTier6) actions.push(btn('delete', 'Delete', 'danger'));

    const checked = ADMIN_USERS_SELECTED.has(u.username.toLowerCase());
    return `<tr${checked ? ' class="selected"' : ''}>
      <td class="admin-users-select"><input type="checkbox" data-select="${escapeAdminAttr(u.username)}"${checked ? ' checked' : ''} aria-label="Select ${escapeAdminAttr(u.username)}"></td>
      <td class="${tierClass}">${escapeAdminHtml(u.username)}</td>
      <td>${tierLabel}</td>
      <td>${u.seals}</td>
      <td>${u.netWorth}</td>
      <td>${joined}</td>
      <td><span class="admin-status-badge ${status}">${status}</span>${u.deviceBanned ? ' <span class="admin-status-badge banned" title="This account\u2019s devices are banned">device</span>' : ''}${u.ipBanned ? ' <span class="admin-status-badge banned" title="This account\u2019s IP addresses are banned">ip</span>' : ''}</td>
      <td><div class="admin-users-actions">${actions.join('')}</div></td>
    </tr>`;
  }).join('');

  tbody.querySelectorAll('button[data-action]').forEach(btn => {
    btn.addEventListener('click', () => handleAdminUserAction(btn.dataset.action, btn.dataset.user));
  });
  tbody.querySelectorAll('input[data-select]').forEach(box => {
    box.addEventListener('change', () => {
      const n = box.dataset.select.toLowerCase();
      if (box.checked) ADMIN_USERS_SELECTED.add(n); else ADMIN_USERS_SELECTED.delete(n);
      box.closest('tr').classList.toggle('selected', box.checked);
      updateAdminBulkBar();
    });
  });
  updateAdminBulkBar();
}

// ── Bulk moderation ────────────────────────────────────────────────
// Runs the same per-account endpoints the row buttons use, one account at a time, so every
// permission rule (Tier 4 protection, no self-actions, etc.) is still enforced by the
// server for each account. Accounts the server refuses are listed at the end.
let ADMIN_BULK_BUSY = false;

function selectedAdminUsers() {
  return ADMIN_USERS_CACHE.filter(u => ADMIN_USERS_SELECTED.has(u.username.toLowerCase()));
}

function adminBulkActionsForViewer() {
  const viewerIsTier4 = !!(CURRENT_USER && CURRENT_USER.isTier4);
  const list = [
    { action: 'mute', label: 'Mute' },
    { action: 'unmute', label: 'Unmute' },
    { action: 'force-logout', label: 'Force logout' }
  ];
  if (viewerIsTier4) {
    list.push(
      { action: 'ban', label: 'Ban', danger: true }, { action: 'unban', label: 'Unban' },
      { action: 'suspend', label: 'Suspend' }, { action: 'unsuspend', label: 'Unsuspend' },
      { action: 'jail', label: 'Jail', danger: true }, { action: 'unjail', label: 'Release' },
      { action: 'device-ban', label: 'Ban device', danger: true },
      { action: 'ip-ban', label: 'Ban IP', danger: true }
    );
  } else {
    list.push({ action: 'escalate-suspend', label: 'Escalate suspension' }, { action: 'escalate-ban', label: 'Escalate ban' });
  }
  if (CURRENT_USER && CURRENT_USER.isTier6) list.push({ action: 'delete', label: 'Delete', danger: true });
  return list;
}

function updateAdminBulkBar() {
  const bar = $('admin-users-bulk');
  if (!bar) return;
  const count = selectedAdminUsers().length;

  const all = $('admin-users-select-all');
  if (all) {
    const shown = visibleAdminUsers();
    const ticked = shown.filter(u => ADMIN_USERS_SELECTED.has(u.username.toLowerCase())).length;
    all.checked = shown.length > 0 && ticked === shown.length;
    all.indeterminate = ticked > 0 && ticked < shown.length;
  }

  if (!count) { bar.classList.add('hidden'); bar.innerHTML = ''; return; }
  bar.classList.remove('hidden');
  bar.innerHTML =
    `<span class="admin-bulk-count">${count} selected</span>` +
    '<div class="admin-users-actions">' +
    adminBulkActionsForViewer().map(a => `<button type="button"${a.danger ? ' class="danger"' : ''} data-bulk="${a.action}"${ADMIN_BULK_BUSY ? ' disabled' : ''}>${a.label}</button>`).join('') +
    `<button type="button" data-bulk="clear"${ADMIN_BULK_BUSY ? ' disabled' : ''}>Clear</button>` +
    '</div>';
  bar.querySelectorAll('button[data-bulk]').forEach(b => {
    b.addEventListener('click', () => {
      if (b.dataset.bulk === 'clear') { ADMIN_USERS_SELECTED.clear(); renderAdminUsersTable(); return; }
      handleBulkAdminAction(b.dataset.bulk);
    });
  });
}

async function handleBulkAdminAction(action) {
  if (ADMIN_BULK_BUSY) return;
  const me = (CURRENT_USER && CURRENT_USER.username || '').toLowerCase();
  const picked = selectedAdminUsers();
  // Never run a bulk action on your own account (a bulk ban/jail/delete that includes
  // yourself would lock you out); use the row buttons if you really mean it.
  const targets = picked.filter(u => u.username.toLowerCase() !== me).map(u => u.username);
  const skippedSelf = picked.length - targets.length;
  if (!targets.length) { await SealDialog.alert('Nothing to do \u2014 bulk actions skip your own account.'); return; }
  const n = targets.length;
  const who = n === 1 ? targets[0] : `${n} accounts`;
  const preview = targets.slice(0, 8).join(', ') + (n > 8 ? `, and ${n - 8} more` : '');

  let res = {};
  let run;
  if (action === 'ban') {
    res = await openModerationModal({ title: `Ban ${who}`, subtitle: 'They\u2019ll be signed out everywhere and can\u2019t log back in. ' + preview, reasonHint: 'Shown to them when they try to log in.', confirmLabel: 'Ban', danger: true });
    if (!res) return;
    run = u => API.banUser(u, res.reason);
  } else if (action === 'unban') {
    if (!await SealDialog.confirm(`Unban ${who}?\n${preview}`)) return;
    run = u => API.unbanUser(u);
  } else if (action === 'suspend') {
    res = await openModerationModal({ title: `Suspend ${who}`, subtitle: 'They\u2019ll be signed out now and can sign back in when it ends. ' + preview, duration: true, defaultHours: 24, reasonHint: 'Shown to them when they try to log in.', confirmLabel: 'Suspend' });
    if (!res) return;
    run = u => API.suspendUser(u, res.reason, res.hours);
  } else if (action === 'unsuspend') {
    if (!await SealDialog.confirm(`Unsuspend ${who}?\n${preview}`)) return;
    run = u => API.unsuspendUser(u);
  } else if (action === 'jail') {
    res = await openModerationModal({ title: `Jail ${who}`, subtitle: 'They can still sign in, but will only see a picture of a seal until released. ' + preview, reasonLabel: 'Reason (optional)', reasonHint: 'Only staff see this \u2014 it goes in the audit log.', confirmLabel: 'Jail', danger: true });
    if (!res) return;
    run = u => API.jailUser(u, res.reason);
  } else if (action === 'device-ban') {
    res = await openModerationModal({ title: `Ban ${who} and their devices`, subtitle: 'Bans each account and blocks every device it has signed in from. Anyone else on those browsers or computers is blocked too (staff are exempt). Accounts with no device on file are listed as failed \u2014 use Ban for those. ' + preview, reasonHint: 'Shown to them when they try to sign in.', confirmLabel: 'Ban devices', danger: true });
    if (!res) return;
    run = u => API.deviceBanUser(u, res.reason);
  } else if (action === 'ip-ban') {
    res = await openModerationModal({ title: `Ban ${who} and their IP addresses`, subtitle: 'Bans each account and blocks the IP addresses it has signed in from (up to its 8 most recent). Everyone else on those networks \u2014 a school, a household, a phone carrier \u2014 is blocked too (staff are exempt). Accounts with no IP on file are listed as failed \u2014 use Ban for those. ' + preview, reasonHint: 'Staff only \u2014 the person blocked just sees a generic message.', confirmLabel: 'Ban IPs', danger: true });
    if (!res) return;
    run = u => API.ipBanUser(u, res.reason);
  } else if (action === 'unjail') {
    if (!await SealDialog.confirm(`Release ${who} from jail?\n${preview}`)) return;
    run = u => API.unjailUser(u);
  } else if (action === 'mute') {
    res = await openModerationModal({ title: `Mute ${who}`, subtitle: 'They can\u2019t post in chat or the guestbook until unmuted. ' + preview, confirmLabel: 'Mute' });
    if (!res) return;
    run = u => API.muteUser(u, res.reason);
  } else if (action === 'unmute') {
    if (!await SealDialog.confirm(`Unmute ${who}?\n${preview}`)) return;
    run = u => API.unmuteUser(u);
  } else if (action === 'force-logout') {
    if (!await SealDialog.confirm(`Sign ${who} out everywhere right now?\n${preview}`)) return;
    run = u => API.forceLogoutUser(u);
  } else if (action === 'escalate-ban' || action === 'escalate-suspend') {
    const kind = action === 'escalate-ban' ? 'ban' : 'suspension';
    res = await openModerationModal({ title: `Escalate ${who} for a ${kind}`, subtitle: 'A Tier 4 admin will review each one. ' + preview, reasonLabel: 'Why?', reasonRequired: true, reasonHint: 'Briefly describe what they did \u2014 Tier 4 sees this.', confirmLabel: 'Escalate' });
    if (!res) return;
    run = u => API.escalateUser(u, res.reason, action === 'escalate-ban' ? 'ban' : 'suspend');
  } else if (action === 'delete') {
    const typed = await SealDialog.prompt(`PERMANENTLY DELETE ${who}?\n${preview}\n\nThis can\u2019t be undone. Type the word DELETE to confirm:`, '');
    if (typed === null) return;
    if (typed.trim().toLowerCase() !== 'delete') { await SealDialog.alert('That wasn\u2019t \u201cDELETE\u201d \u2014 nothing was deleted.'); return; }
    run = u => API.deleteUser(u);
  } else {
    return;
  }

  ADMIN_BULK_BUSY = true;
  const failures = [];
  let done = 0;
  try {
    for (const u of targets) {
      updateAdminBulkBarProgress(done, n);
      try { await run(u); done++; }
      catch (ex) { failures.push(`${u}: ${ex.message}`); }
    }
  } finally {
    ADMIN_BULK_BUSY = false;
  }
  // Clear whatever succeeded from the selection; failures stay ticked so they're easy to retry or inspect.
  const failedNames = new Set(failures.map(f => f.split(': ')[0].toLowerCase()));
  for (const u of targets) if (!failedNames.has(u.toLowerCase())) ADMIN_USERS_SELECTED.delete(u.toLowerCase());
  await refreshAdminUsers();
  if (!failures.length) {
    quickToast(`Done \u2014 ${done} account${done === 1 ? '' : 's'} updated${skippedSelf ? ' (your own account was skipped)' : ''}.`);
  } else {
    await SealDialog.alert(`${done} of ${n} succeeded. ${failures.length} failed:\n\n` + failures.slice(0, 12).join('\n') + (failures.length > 12 ? `\n\u2026and ${failures.length - 12} more` : ''));
  }
}
function updateAdminBulkBarProgress(done, total) {
  const bar = $('admin-users-bulk');
  if (!bar) return;
  const c = bar.querySelector('.admin-bulk-count');
  if (c) c.textContent = `Working\u2026 ${done}/${total}`;
  bar.querySelectorAll('button').forEach(b => { b.disabled = true; });
}

function escapeAdminHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function escapeAdminAttr(s) { return escapeAdminHtml(s); }

async function handleAdminUserAction(action, username) {
  try {
    if (action === 'ban') {
      const res = await openModerationModal({
        title: `Ban ${username}`,
        subtitle: 'They\u2019ll be signed out everywhere and can\u2019t log back in.',
        reasonHint: 'Shown to them when they try to log in.',
        confirmLabel: 'Ban', danger: true
      });
      if (!res) return;
      await API.banUser(username, res.reason);
    } else if (action === 'device-ban') {
      const res = await openModerationModal({
        title: `Ban ${username} and their device`,
        subtitle: 'Bans the account and blocks every device it has signed in from, so they can\u2019t just make a new account there. Anyone else using the same browser or computer is blocked too (staff are exempt). Lift it any time under Device Bans.',
        reasonHint: 'Shown to them when they try to sign in.',
        confirmLabel: 'Ban device', danger: true
      });
      if (!res) return;
      const out = await API.deviceBanUser(username, res.reason);
      quickToast(`${username} and ${out.devicesBanned} device${out.devicesBanned === 1 ? '' : 's'} banned.` +
        (out.linked && out.linked.length ? ` Also seen on those devices: ${out.linked.slice(0, 5).join(', ')}${out.linked.length > 5 ? '\u2026' : ''}.` : ''), 9000);
    } else if (action === 'signup-ip') {
      const out = await API.getSignupIp(username);
      await SealDialog.alert(out.ip ? `${username} created their account from ${out.ip}${out.at ? ' on ' + new Date(out.at).toLocaleString() : ''}.` : `No signup IP was recorded for ${username} (accounts made before signup logging was added don\u2019t have one).`);
    } else if (action === 'ip-ban') {
      const res = await openModerationModal({
        title: `Ban ${username} and their IP addresses`,
        subtitle: 'Bans the account and blocks the IP addresses it has signed in from (up to its 8 most recent). Anyone else on those networks \u2014 a school, a household, a phone carrier \u2014 is blocked too (staff are exempt). Lift it any time under IP Bans.',
        reasonHint: 'Staff only \u2014 the person blocked just sees a generic message.',
        confirmLabel: 'Ban IPs', danger: true
      });
      if (!res) return;
      const out = await API.ipBanUser(username, res.reason);
      quickToast(`${username} and ${out.ipsBanned} IP address${out.ipsBanned === 1 ? '' : 'es'} banned.` +
        (out.linked && out.linked.length ? ` Heads up \u2014 also seen on those IPs: ${out.linked.slice(0, 5).join(', ')}${out.linked.length > 5 ? '\u2026' : ''}.` : ''), 9000);
    } else if (action === 'escalate-ban' || action === 'escalate-suspend') {
      const kind = action === 'escalate-ban' ? 'ban' : 'suspension';
      const res = await openModerationModal({
        title: `Escalate ${username} for a ${kind}`,
        subtitle: 'A Tier 4 admin will review this.',
        reasonLabel: 'Why?', reasonRequired: true,
        reasonHint: 'Briefly describe what they did \u2014 Tier 4 sees this.',
        confirmLabel: 'Escalate'
      });
      if (!res) return;
      await API.escalateUser(username, res.reason, action === 'escalate-ban' ? 'ban' : 'suspend');
      quickToast(`${username} was escalated to Tier 4 for a ${kind}.`);
    } else if (action === 'unban') {
      await API.unbanUser(username);
    } else if (action === 'suspend') {
      const res = await openModerationModal({
        title: `Suspend ${username}`,
        subtitle: 'They\u2019ll be signed out now and can sign back in when it ends.',
        duration: true, defaultHours: 24,
        reasonHint: 'Shown to them when they try to log in.',
        confirmLabel: 'Suspend'
      });
      if (!res) return;
      await API.suspendUser(username, res.reason, res.hours);
    } else if (action === 'jail') {
      const res = await openModerationModal({
        title: `Jail ${username}`,
        subtitle: 'They can still sign in, but the only thing they\u2019ll see is a picture of a seal until you release them.',
        reasonLabel: 'Reason (optional)',
        reasonHint: 'Only staff see this \u2014 it goes in the audit log.',
        confirmLabel: 'Jail', danger: true
      });
      if (!res) return;
      await API.jailUser(username, res.reason);
      quickToast(`${username} is in jail.`);
    } else if (action === 'unjail') {
      await API.unjailUser(username);
      quickToast(`${username} was released.`);
    } else if (action === 'unsuspend') {
      await API.unsuspendUser(username);
    } else if (action === 'mute') {
      const res = await openModerationModal({
        title: `Mute ${username}`,
        subtitle: 'They can\u2019t post in chat or the guestbook until unmuted.',
        confirmLabel: 'Mute'
      });
      if (!res) return;
      await API.muteUser(username, res.reason);
    } else if (action === 'unmute') {
      await API.unmuteUser(username);
    } else if (action === 'force-logout') {
      if (!await SealDialog.confirm(`Sign ${username} out everywhere right now?`)) return;
      await API.forceLogoutUser(username);
    } else if (action === 'delete') {
      const typed = await SealDialog.prompt(`PERMANENTLY DELETE ${username}?\n\nTheir account, Seals, and roles are removed and this can\u2019t be undone.\n\nType either DELETE or ${username} to confirm:`, '');
      if (typed === null) return;
      const t = typed.trim().toLowerCase();
      if (t !== 'delete' && t !== username.trim().toLowerCase()) {
        await SealDialog.alert('That didn\u2019t match \u201cDELETE\u201d or \u201c' + username + '\u201d \u2014 nothing was deleted.');
        return;
      }
      await API.deleteUser(username);
      ADMIN_USERS_SELECTED.delete(username.toLowerCase());
      quickToast(`${username} was deleted.`);
    } else if (action === 'reset-password') {
      const newPassword = await SealDialog.prompt(`New password for ${username} (min 6 characters):`, '');
      if (!newPassword) return;
      await API.resetUserPassword(username, newPassword);
      await SealDialog.alert(`Password updated for ${username}. They've been signed out everywhere and will need the new password next time.`);
    }
    await refreshAdminUsers();
  } catch (ex) {
    await SealDialog.alert(ex.message);
  }
}

// Reports queue (chat messages that users flagged). Tier 3+ can delete the message, mute the author,
// then resolve or dismiss the report; the reported text is kept with the report.
const REPORT_REASON_LABELS = { spam: 'Spam', harassment: 'Harassment or bullying', inappropriate: 'Inappropriate content', other: 'Something else' };
async function refreshReports() {
  const box = $('admin-reports');
  if (!box) return;
  let list = [];
  try { list = await API.getReports(); } catch { box.innerHTML = ''; return; }
  const open = list.filter(r => r.status === 'open');
  box.innerHTML = '<label class="field-label">Reports' + (open.length ? ' (' + open.length + ' open)' : '') + '</label>' +
    (open.length ? open.map(r => `
    <div class="admin-report">
      <div class="rep-head"><b>${escapeAdminHtml(r.target)}</b> \u2014 ${escapeAdminHtml(REPORT_REASON_LABELS[r.reason] || r.reason)} \u00b7 reported by ${escapeAdminHtml(r.reporter)} \u00b7 ${new Date(r.createdAt).toLocaleString()}</div>
      <div class="rep-quote">${escapeAdminHtml(r.excerpt || (r.hadImage ? '[image]' : '(no text)'))}</div>
      ${r.note ? `<div class="rep-note">Note: ${escapeAdminHtml(r.note)}</div>` : ''}
      <div class="admin-users-actions">
        <button type="button" class="danger" data-rep="delete" data-id="${escapeAdminAttr(r.id)}" data-msg="${escapeAdminAttr(r.messageId)}">Delete message</button>
        <button type="button" data-rep="mute" data-user="${escapeAdminAttr(r.target)}">Mute user</button>
        <button type="button" data-rep="resolved" data-id="${escapeAdminAttr(r.id)}">Resolve</button>
        <button type="button" data-rep="dismissed" data-id="${escapeAdminAttr(r.id)}">Dismiss</button>
      </div>
    </div>`).join('') : '<p class="modal-subtitle">No open reports.</p>');
  box.querySelectorAll('button[data-rep]').forEach(b => {
    b.addEventListener('click', async () => {
      try {
        const act = b.dataset.rep;
        if (act === 'delete') {
          if (!await SealDialog.confirm('Delete this message for everyone?')) return;
          try { await API.chatDelete(b.dataset.msg); } catch { /* already gone */ }
          return;
        }
        if (act === 'mute') { await handleAdminUserAction('mute', b.dataset.user); return; }
        await API.resolveReport(b.dataset.id, act, '');
        await refreshReports();
      } catch (ex) { await SealDialog.alert(ex.message); }
    });
  });
}

// Escalation queue. Tier 4 sees every open escalation with Ban / Dismiss;
// Tier 3 sees the status of the ones they filed.
async function refreshEscalations() {
  const box = $('admin-escalations');
  if (!box) return;
  let list = [];
  try { list = await API.getEscalations(); } catch { box.innerHTML = ''; return; }
  const isT4 = !!(CURRENT_USER && CURRENT_USER.isTier4);
  if (isT4) setEscalationBadge(list.filter(e => e.status === 'open').length);
  const shown = isT4 ? list.filter(e => e.status === 'open') : list.slice(0, 10);
  if (!shown.length) {
    box.innerHTML = isT4 ? '<p class="modal-subtitle">No open escalations.</p>' : '';
    return;
  }
  box.innerHTML = '<label class="field-label">' + (isT4 ? 'Escalations' : 'Your escalations') + '</label>' + shown.map(e => `
    <div class="admin-escalation">
      <div class="esc-head"><b>${escapeAdminHtml(e.target)}</b> \u2014 by ${escapeAdminHtml(e.escalatedBy)} \u00b7 ${new Date(e.createdAt).toLocaleString()} \u00b7 <span class="esc-status">${escapeAdminHtml(e.status)}</span> \u00b7 requests: <b>${e.action === 'suspend' ? 'suspension' : 'ban'}</b></div>
      <div class="esc-reason">${escapeAdminHtml(e.reason)}</div>
      ${isT4 && e.status === 'open' ? `<div class="admin-users-actions">
        <button type="button" class="danger" data-esc-action="ban" data-user="${escapeAdminAttr(e.target)}">Ban</button>
        <button type="button" data-esc-action="suspend" data-user="${escapeAdminAttr(e.target)}">Suspend</button>
        <button type="button" data-esc-action="dismiss" data-id="${escapeAdminAttr(e.id)}">Dismiss</button>
      </div>` : ''}
    </div>`).join('');
  box.querySelectorAll('button[data-esc-action]').forEach(b => {
    b.addEventListener('click', async () => {
      try {
        if (b.dataset.escAction === 'ban' || b.dataset.escAction === 'suspend') {
          await handleAdminUserAction(b.dataset.escAction, b.dataset.user);
          return;
        }
        const res = await openModerationModal({
          title: 'Dismiss escalation',
          subtitle: 'The Tier 3 who filed it will be told it was dismissed.',
          reasonLabel: 'Note (optional)', templates: false,
          confirmLabel: 'Dismiss'
        });
        if (!res) return;
        await API.dismissEscalation(b.dataset.id, res.reason);
        await refreshAdminUsers();
      } catch (ex) { await SealDialog.alert(ex.message); }
    });
  });
}

// ── Overseer tools: maintenance lockout + site polls ───────────────
// ── FRONTMAN (Tier 6): revoke Seals, grant Tier 4 / Overseer, read chat ──
function setupFrontmanTools() {
  const panel = $('tier3-panel');
  if (!panel || $('frontman-revoke-username')) return;
  const wrap = document.createElement('div');
  wrap.innerHTML =
    '<div class="admin-divider"></div>' +
    '<label class="field-label">Frontman \u2014 Revoke Seals</label>' +
    '<p class="modal-subtitle" style="margin-bottom:12px;">Take Seals away from an account. The balance never goes below 0, and every use is written to the audit log.</p>' +
    '<div class="banner-row">' +
    '<input type="text" id="frontman-revoke-username" placeholder="Username" style="flex:1">' +
    '<input type="number" id="frontman-revoke-amount" placeholder="Amount" min="1" step="1" style="width:110px;">' +
    '<button class="btn-primary" style="width:auto;" id="frontman-revoke-btn" type="button">Revoke</button>' +
    '</div>' +
    '<p class="form-error hidden" id="frontman-revoke-error" style="margin-bottom:10px;"></p>' +
    '<p class="form-success hidden" id="frontman-revoke-success"></p>' +

    '<div class="admin-divider"></div>' +
    '<label class="field-label">Frontman \u2014 Admin Abuse</label>' +
    '<p class="modal-subtitle" style="margin-bottom:12px;">Fire a live event for everyone who has the site open right now. Seals handed out are logged as minted, and every use is written to the audit log.</p>' +
    '<div class="banner-row"><select id="abuse-type" style="flex:1"></select></div>' +
    '<p class="admin-hint" id="abuse-desc" style="margin:6px 0 10px;"></p>' +
    '<div class="banner-row">' +
    '<input type="number" id="abuse-amount" class="hidden" step="1" style="width:130px;">' +
    '<input type="number" id="abuse-minutes" class="hidden" step="1" style="width:130px;">' +
    '<input type="number" id="abuse-multiplier" class="hidden" step="1" style="width:130px;">' +
    '</div>' +
    '<div class="banner-row">' +
    '<input type="text" id="abuse-message" maxlength="140" placeholder="Message (optional, shown to everyone)" style="flex:1">' +
    '<button class="btn-primary" style="width:auto;" id="abuse-fire" type="button">Fire</button>' +
    '</div>' +
    '<p class="form-error hidden" id="abuse-error" style="margin:8px 0;"></p>' +
    '<p class="form-success hidden" id="abuse-success" style="margin:8px 0;"></p>' +
    '<div class="banner-row" id="abuse-boost-row" style="margin-top:8px;">' +
    '<span class="admin-hint" id="abuse-boost-status" style="flex:1;"></span>' +
    '<button class="chip-btn hidden" id="abuse-stop" type="button">Stop Lucky Hour</button>' +
    '</div>' +
    '<div id="abuse-history" class="granted-user-list"></div>' +

    '<div class="admin-divider"></div>' +
    '<label class="field-label">Frontman \u2014 Tier 4 Admins</label>' +
    '<p class="modal-subtitle" style="margin-bottom:12px;">Grant or revoke Tier 4 here without a redeploy. Accounts marked \u201cowner\u201d come from TIER4_USERNAMES / tier4.json and can only be removed there.</p>' +
    '<div class="banner-row">' +
    '<input type="text" id="frontman-t4-username" placeholder="Username" style="flex:1">' +
    '<button class="btn-primary" style="width:auto;" id="frontman-t4-btn" type="button">Grant</button>' +
    '</div>' +
    '<p class="form-error hidden" id="frontman-t4-error" style="margin-bottom:10px;"></p>' +
    '<div id="frontman-t4-list" class="granted-user-list"></div>' +

    '<div class="admin-divider"></div>' +
    '<label class="field-label">Frontman \u2014 Overseers</label>' +
    '<p class="modal-subtitle" style="margin-bottom:12px;">Grant or revoke Overseer here without a redeploy. Overseers can ban Tier 4s, run polls and turn on maintenance mode, so grant it carefully. Accounts marked \u201cowner\u201d come from OVERSEER_USERNAMES / overseer.json.</p>' +
    '<div class="banner-row">' +
    '<input type="text" id="frontman-ov-username" placeholder="Username" style="flex:1">' +
    '<button class="btn-primary" style="width:auto;" id="frontman-ov-btn" type="button">Grant</button>' +
    '</div>' +
    '<p class="form-error hidden" id="frontman-ov-error" style="margin-bottom:10px;"></p>' +
    '<div id="frontman-ov-list" class="granted-user-list"></div>' +

    '<div class="admin-divider"></div>' +
    '<label class="field-label">Frontman \u2014 Chat Monitor</label>' +
    '<p class="modal-subtitle" style="margin-bottom:12px;">Read-only view of any chat room or DM thread. Opening a DM thread is recorded in the audit log.</p>' +
    '<div class="banner-row">' +
    '<select id="frontman-chat-room" style="flex:1"></select>' +
    '<button class="btn-primary" style="width:auto;" id="frontman-chat-load" type="button">Load</button>' +
    '</div>' +
    '<p class="form-error hidden" id="frontman-chat-error" style="margin:8px 0;"></p>' +
    '<div id="frontman-chat-log" class="granted-user-list" style="max-height:320px;overflow-y:auto;margin-top:10px;"></div>';
  panel.appendChild(wrap);

  $('frontman-revoke-btn').addEventListener('click', frontmanRevokeSeals);
  $('abuse-type').addEventListener('change', syncAbuseFields);
  $('abuse-fire').addEventListener('click', fireAbuseEvent);
  $('abuse-message').addEventListener('keydown', e => { if (e.key === 'Enter') fireAbuseEvent(); });
  $('abuse-stop').addEventListener('click', stopAbuseBoost);
  $('frontman-t4-btn').addEventListener('click', () => frontmanGrant('t4'));
  $('frontman-t4-username').addEventListener('keydown', e => { if (e.key === 'Enter') frontmanGrant('t4'); });
  $('frontman-ov-btn').addEventListener('click', () => frontmanGrant('ov'));
  $('frontman-ov-username').addEventListener('keydown', e => { if (e.key === 'Enter') frontmanGrant('ov'); });
  $('frontman-chat-load').addEventListener('click', loadFrontmanChat);
}

async function frontmanRevokeSeals() {
  const err = $('frontman-revoke-error');
  const ok = $('frontman-revoke-success');
  err.classList.add('hidden');
  ok.classList.add('hidden');
  const username = $('frontman-revoke-username').value.trim();
  const amount = parseFloat($('frontman-revoke-amount').value);
  if (!username || !amount || amount <= 0) {
    err.textContent = 'Enter a username and a positive amount.';
    err.classList.remove('hidden');
    return;
  }
  try {
    const r = await API.revokeSeals(username, amount);
    ok.textContent = `Removed ${r.removed} Seals from ${r.username} \u2014 new balance: ${r.seals}.`;
    ok.classList.remove('hidden');
    $('frontman-revoke-username').value = '';
    $('frontman-revoke-amount').value = '';
  } catch (ex) {
    err.textContent = ex.message;
    err.classList.remove('hidden');
  }
}

// ── Frontman: Admin Abuse panel ──
let ABUSE_CATALOG = [];
const ABUSE_FIELDS = [
  { key: 'amount', id: 'abuse-amount', label: 'Seals' },
  { key: 'minutes', id: 'abuse-minutes', label: 'Minutes' },
  { key: 'multiplier', id: 'abuse-multiplier', label: 'Multiplier' }
];

function syncAbuseFields() {
  const def = ABUSE_CATALOG.find(e => e.type === $('abuse-type').value);
  $('abuse-desc').textContent = def ? def.description : '';
  ABUSE_FIELDS.forEach(f => {
    const el = $(f.id);
    const spec = def && def[f.key];
    el.classList.toggle('hidden', !spec);
    if (spec) {
      el.value = spec.def;
      el.min = spec.min;
      el.max = spec.max;
      el.placeholder = `${f.label} (${spec.min}–${spec.max})`;
      el.title = `${f.label}, ${spec.min} to ${spec.max}`;
    }
  });
  $('abuse-message').placeholder = def && def.type === 'shout' ? 'Message (required)' : 'Message (optional, shown to everyone)';
}

async function refreshAdminAbuse() {
  const sel = $('abuse-type');
  if (!sel) return;
  const data = await API.getAdminAbuse();
  ABUSE_CATALOG = data.events || [];
  if (!sel.options.length) {
    ABUSE_CATALOG.forEach(e => {
      const o = document.createElement('option');
      o.value = e.type;
      o.textContent = e.label;
      sel.appendChild(o);
    });
    syncAbuseFields();
  }
  const boostStatus = $('abuse-boost-status');
  const stop = $('abuse-stop');
  if (data.boost) {
    boostStatus.textContent = `Lucky Hour running: x${data.boost.multiplier}, ${Math.ceil(data.boost.remainingMs / 60000)} min left (started by ${data.boost.startedBy}).`;
    stop.classList.remove('hidden');
  } else {
    boostStatus.textContent = `${data.online} player${data.online === 1 ? '' : 's'} online right now.`;
    stop.classList.add('hidden');
  }
  const list = $('abuse-history');
  list.innerHTML = '';
  (data.history || []).slice(0, 6).forEach(h => {
    const row = document.createElement('div');
    row.className = 'granted-user-row';
    const name = document.createElement('span');
    name.textContent = `${h.label} — ${h.detail || 'no details'}`;
    const by = document.createElement('span');
    by.className = 'owner-tag';
    by.textContent = h.by;
    row.appendChild(name);
    row.appendChild(by);
    list.appendChild(row);
  });
}

async function fireAbuseEvent() {
  const err = $('abuse-error');
  const ok = $('abuse-success');
  err.classList.add('hidden');
  ok.classList.add('hidden');
  const type = $('abuse-type').value;
  const body = { type, message: $('abuse-message').value.trim() };
  ABUSE_FIELDS.forEach(f => { if (!$(f.id).classList.contains('hidden')) body[f.key] = $(f.id).value; });
  const btn = $('abuse-fire');
  btn.disabled = true;
  try {
    const r = await API.fireAdminAbuse(body);
    ok.textContent = r.winner
      ? `Fired — ${r.winner} won the jackpot.`
      : `Fired — ${r.recipients} player${r.recipients === 1 ? '' : 's'} online.`;
    ok.classList.remove('hidden');
    $('abuse-message').value = '';
    await refreshAdminAbuse();
    // Same cooldown the server enforces, so the button doesn't just bounce 429s.
    setTimeout(() => { btn.disabled = false; }, r.cooldownMs || 10000);
  } catch (ex) {
    err.textContent = ex.message;
    err.classList.remove('hidden');
    btn.disabled = false;
  }
}

async function stopAbuseBoost() {
  const err = $('abuse-error');
  err.classList.add('hidden');
  try { await API.stopAdminAbuseBoost(); await refreshAdminAbuse(); }
  catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
}

const FRONTMAN_GRANTS = {
  t4: { label: 'Tier 4', list: 'frontman-t4-list', input: 'frontman-t4-username', error: 'frontman-t4-error',
        get: () => API.getFrontmanTier4(), grant: u => API.grantFrontmanTier4(u), revoke: u => API.revokeFrontmanTier4(u) },
  ov: { label: 'Overseer', list: 'frontman-ov-list', input: 'frontman-ov-username', error: 'frontman-ov-error',
        get: () => API.getFrontmanOverseers(), grant: u => API.grantFrontmanOverseer(u), revoke: u => API.revokeFrontmanOverseer(u) }
};

async function refreshFrontmanGrants() {
  for (const key of Object.keys(FRONTMAN_GRANTS)) {
    const cfg = FRONTMAN_GRANTS[key];
    const listEl = $(cfg.list);
    if (!listEl) continue;
    try {
      const { granted, configured } = await cfg.get();
      listEl.innerHTML = '';
      const grantedLower = new Set(granted.map(u => u.toLowerCase()));
      const ownerOnly = configured.filter(u => !grantedLower.has(u.toLowerCase()));
      if (!granted.length && !ownerOnly.length) {
        const hint = document.createElement('p');
        hint.className = 'admin-hint';
        hint.textContent = `No ${cfg.label} accounts yet.`;
        listEl.appendChild(hint);
        continue;
      }
      granted.forEach(u => {
        const row = document.createElement('div');
        row.className = 'granted-user-row';
        const name = document.createElement('span');
        name.textContent = u;
        const revoke = document.createElement('button');
        revoke.className = 'chip-btn';
        revoke.textContent = 'Revoke';
        revoke.addEventListener('click', async () => {
          if (!await SealDialog.confirm(`Remove ${cfg.label} from ${u}?`)) return;
          try { await cfg.revoke(u); await refreshFrontmanGrants(); await refreshAdminUsers(); }
          catch (ex) { await SealDialog.alert(ex.message); }
        });
        row.appendChild(name);
        row.appendChild(revoke);
        listEl.appendChild(row);
      });
      ownerOnly.forEach(u => {
        const row = document.createElement('div');
        row.className = 'granted-user-row';
        const name = document.createElement('span');
        name.textContent = u;
        const tag = document.createElement('span');
        tag.className = 'owner-tag';
        tag.textContent = 'owner';
        row.appendChild(name);
        row.appendChild(tag);
        listEl.appendChild(row);
      });
    } catch {
      listEl.textContent = 'Couldn\u2019t load the list.';
    }
  }
}

async function frontmanGrant(key) {
  const cfg = FRONTMAN_GRANTS[key];
  const input = $(cfg.input);
  const err = $(cfg.error);
  err.classList.add('hidden');
  const username = input.value.trim();
  if (!username) return;
  if (key === 'ov' && !await SealDialog.confirm(`Give Overseer to ${username}? Overseers can ban Tier 4 admins and lock the site for maintenance.`)) return;
  try {
    await cfg.grant(username);
    input.value = '';
    await refreshFrontmanGrants();
    await refreshAdminUsers();
  } catch (ex) {
    err.textContent = ex.message;
    err.classList.remove('hidden');
  }
}

async function refreshFrontmanChatRooms() {
  const sel = $('frontman-chat-room');
  if (!sel) return;
  try {
    const { rooms, dms } = await API.getFrontmanChatRooms();
    sel.innerHTML = '';
    const addGroup = (label, items) => {
      if (!items.length) return;
      const g = document.createElement('optgroup');
      g.label = label;
      items.forEach(it => {
        const o = document.createElement('option');
        o.value = it.id;
        o.textContent = it.text;
        g.appendChild(o);
      });
      sel.appendChild(g);
    };
    addGroup('Public rooms', rooms.map(r => ({ id: r.id, text: `# ${r.name} (${r.count})` })));
    addGroup('Direct messages', dms.map(d => ({ id: d.id, text: `${d.participants.join(' \u2194 ')} (${d.count})` })));
  } catch {
    sel.innerHTML = '';
  }
}

async function loadFrontmanChat() {
  const sel = $('frontman-chat-room');
  const log = $('frontman-chat-log');
  const err = $('frontman-chat-error');
  err.classList.add('hidden');
  if (!sel || !sel.value) return;
  log.textContent = 'Loading\u2026';
  try {
    const msgs = await API.getFrontmanChatMessages(sel.value);
    log.innerHTML = '';
    if (!msgs.length) { log.textContent = 'No messages in this thread.'; return; }
    msgs.forEach(m => {
      const row = document.createElement('div');
      row.className = 'granted-user-row';
      row.style.cssText = 'align-items:flex-start;gap:8px;';
      const when = document.createElement('span');
      when.className = 'admin-hint';
      when.style.whiteSpace = 'nowrap';
      when.textContent = new Date(m.ts).toLocaleString();
      const who = document.createElement('b');
      const cls = sealTierClassFor(m);
      if (cls) who.className = cls;
      who.textContent = m.username;
      const text = document.createElement('span');
      text.style.cssText = 'flex:1;word-break:break-word;';
      text.textContent = (m.text || '') + (m.imageUrl ? ' [image]' : '');
      row.appendChild(when);
      row.appendChild(who);
      row.appendChild(text);
      log.appendChild(row);
    });
    log.scrollTop = log.scrollHeight;
  } catch (ex) {
    log.textContent = '';
    err.textContent = ex.message;
    err.classList.remove('hidden');
  }
}

function setupOverseerTools() {
  const panel = $('tier3-panel');
  if (!panel || $('maintenance-toggle')) return;
  OVERSEER_READY = true;
  const wrap = document.createElement('div');
  wrap.innerHTML =
    '<div class="admin-divider"></div>' +
    '<label class="field-label">Overseer \u2014 Maintenance mode</label>' +
    '<p class="modal-subtitle" style="margin-bottom:12px;">Locks everyone out of the site except Overseers (you always get in). Locked-out visitors see your message and the page reloads itself when you switch it off.</p>' +
    '<div class="overseer-box">' +
    '<div class="overseer-status" id="maintenance-status">Loading\u2026</div>' +
    '<textarea id="maintenance-message" rows="2" maxlength="300" placeholder="Message shown to visitors (e.g. Back in about 20 minutes)"></textarea>' +
    '<label class="overseer-check"><input type="checkbox" id="maintenance-tier4"> Let Tier 4 admins stay in too</label>' +
    '<p class="form-error hidden" id="maintenance-error"></p>' +
    '<button class="btn-primary" style="width:auto;" id="maintenance-toggle" type="button">Enable maintenance</button>' +
    '</div>' +
    '<div class="admin-divider"></div>' +
    '<label class="field-label">Overseer \u2014 Site polls</label>' +
    '<p class="modal-subtitle" style="margin-bottom:12px;">Signed-in users get a pop-up with the poll; one vote per account.</p>' +
    '<div class="overseer-box">' +
    '<input type="text" id="poll-question" maxlength="200" placeholder="Question" style="margin-bottom:8px;">' +
    '<div id="poll-option-inputs"></div>' +
    '<div class="overseer-row">' +
    '<button class="btn-ghost" style="width:auto;" id="poll-add-option" type="button">+ Add option</button>' +
    '<input type="number" id="poll-hours" min="1" max="2160" placeholder="Closes after (hours, optional)">' +
    '</div>' +
    '<p class="form-error hidden" id="poll-error"></p>' +
    '<button class="btn-primary" style="width:auto;" id="poll-create" type="button">Create poll</button>' +
    '</div>' +
    '<div id="overseer-polls-list"></div>';
  panel.appendChild(wrap);

  const optBox = $('poll-option-inputs');
  const addOption = () => {
    if (optBox.children.length >= 8) return;
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.maxLength = 80;
    inp.placeholder = 'Option ' + (optBox.children.length + 1);
    inp.style.marginBottom = '6px';
    optBox.appendChild(inp);
  };
  addOption(); addOption();
  $('poll-add-option').addEventListener('click', addOption);
  $('poll-create').addEventListener('click', createPollFromForm);
  $('maintenance-toggle').addEventListener('click', toggleMaintenance);
}

let MAINTENANCE_STATE = { enabled: false };
async function refreshMaintenance() {
  const status = $('maintenance-status');
  if (!status) return;
  try {
    MAINTENANCE_STATE = await API.getMaintenance();
    const m = MAINTENANCE_STATE;
    status.classList.toggle('on', m.enabled);
    status.textContent = m.enabled
      ? `ON \u2014 since ${new Date(m.startedAt).toLocaleString()} by ${m.startedBy}` + (m.forcedOff ? ' (currently overridden by DISABLE_MAINTENANCE)' : '')
      : 'Off \u2014 the site is open to everyone.';
    $('maintenance-message').value = m.message || '';
    $('maintenance-tier4').checked = !!m.exemptTier4;
    $('maintenance-toggle').textContent = m.enabled ? 'Update message / settings' : 'Enable maintenance';
    $('maintenance-toggle').classList.remove('btn-danger-solid');
    // A second button for turning it off only appears while it's on.
    let off = $('maintenance-off');
    if (m.enabled && !off) {
      off = document.createElement('button');
      off.id = 'maintenance-off';
      off.type = 'button';
      off.className = 'btn-ghost';
      off.style.cssText = 'width:auto;margin-left:8px;';
      off.textContent = 'Disable maintenance';
      off.addEventListener('click', () => applyMaintenance(false));
      $('maintenance-toggle').after(off);
    } else if (!m.enabled && off) off.remove();
  } catch { status.textContent = 'Couldn\u2019t load maintenance state.'; }
}
async function toggleMaintenance() {
  if (!MAINTENANCE_STATE.enabled) {
    const t4 = $('maintenance-tier4').checked;
    const who = t4 ? 'everyone except Overseers and Tier 4 admins' : 'everyone except Overseers';
    if (!await SealDialog.confirm(`Lock out ${who} right now? Anyone on the site will be sent to the maintenance page immediately.`)) return;
  }
  applyMaintenance(true);
}
async function applyMaintenance(enabled) {
  const err = $('maintenance-error');
  err.classList.add('hidden');
  try {
    await API.setMaintenance(enabled, $('maintenance-message').value, $('maintenance-tier4').checked);
    await refreshMaintenance();
    if (typeof refreshAuditLog === 'function') refreshAuditLog();
  } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
}

async function createPollFromForm() {
  const err = $('poll-error');
  err.classList.add('hidden');
  const options = [...$('poll-option-inputs').querySelectorAll('input')].map(i => i.value.trim()).filter(Boolean);
  const hours = $('poll-hours').value.trim();
  try {
    await API.createPoll($('poll-question').value.trim(), options, hours ? Number(hours) : null);
    $('poll-question').value = '';
    $('poll-hours').value = '';
    $('poll-option-inputs').querySelectorAll('input').forEach(i => { i.value = ''; });
    await refreshOverseerPolls();
    if (typeof refreshAuditLog === 'function') refreshAuditLog();
  } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
}

async function refreshOverseerPolls() {
  const listEl = $('overseer-polls-list');
  if (!listEl) return;
  let polls = [];
  try { polls = await API.getOverseerPolls(); } catch { return; }
  listEl.textContent = '';
  if (!polls.length) {
    const p = document.createElement('p');
    p.className = 'admin-hint';
    p.textContent = 'No polls yet.';
    listEl.appendChild(p);
    return;
  }
  polls.forEach(poll => {
    const item = document.createElement('div');
    item.className = 'poll-admin-item';
    const head = document.createElement('div');
    head.className = 'poll-admin-head';
    head.textContent = poll.question;
    const sub = document.createElement('div');
    sub.className = 'poll-admin-sub';
    sub.textContent = `${poll.closed ? 'Closed' : 'Open'} \u00b7 ${poll.totalVotes} vote${poll.totalVotes === 1 ? '' : 's'} \u00b7 by ${poll.createdBy}` +
      (!poll.closed && poll.closesAt ? ` \u00b7 closes ${new Date(poll.closesAt).toLocaleString()}` : '');
    item.appendChild(head);
    item.appendChild(sub);
    renderPollResults(item, poll);
    const actions = document.createElement('div');
    actions.className = 'admin-users-actions';
    if (!poll.closed) {
      const close = document.createElement('button');
      close.type = 'button';
      close.textContent = 'Close poll';
      close.addEventListener('click', async () => {
        try { await API.closePoll(poll.id); await refreshOverseerPolls(); refreshAuditLog && refreshAuditLog(); } catch (ex) { await SealDialog.alert(ex.message); }
      });
      actions.appendChild(close);
    }
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'danger';
    del.textContent = 'Delete';
    del.addEventListener('click', async () => {
      if (!await SealDialog.confirm('Delete this poll and its votes?')) return;
      try { await API.deletePoll(poll.id); await refreshOverseerPolls(); refreshAuditLog && refreshAuditLog(); } catch (ex) { await SealDialog.alert(ex.message); }
    });
    actions.appendChild(del);
    item.appendChild(actions);
    listEl.appendChild(item);
  });
}

// ── Tier 4 tools: in-app Tier 3 management + audit log ─────────────
function setupTier4Tools() {
  const panel = $('tier3-panel');
  if (!panel || $('tier3-grant-username')) return;
  const wrap = document.createElement('div');
  wrap.innerHTML =
    '<div class="admin-divider"></div>' +
    '<label class="field-label">Tier 3 Admins</label>' +
    '<p class="modal-subtitle" style="margin-bottom:12px;">Tier 4 only. Grant or revoke Tier 3 here without a redeploy. Admins marked \u201cowner\u201d come from ADMIN_USERNAMES / admins.json and can only be removed there.</p>' +
    '<div class="banner-row">' +
    '<input type="text" id="tier3-grant-username" placeholder="Username" style="flex:1">' +
    '<button class="btn-primary" style="width:auto;" id="tier3-grant-btn">Grant</button>' +
    '</div>' +
    '<p class="form-error hidden" id="tier3-grant-error" style="margin-bottom:10px;"></p>' +
    '<div id="tier3-admins-list" class="granted-user-list"></div>' +
    '<div class="admin-divider"></div>' +
    '<label class="field-label">Device Bans</label>' +
    '<p class="modal-subtitle" style="margin-bottom:12px;">Devices blocked from signing in or making accounts. A \u201cdevice\u201d is the browser\u2019s stored device ID, not a real hardware serial \u2014 clearing all site data or using a new browser profile gets around it. Place one with \u201cBan device\u201d on an account above; unbanning the account lifts its device bans too.</p>' +
    '<div id="device-bans-list" class="granted-user-list"></div>' +
    '<div class="admin-divider"></div>' +
    '<label class="field-label">IP Bans</label>' +
    '<p class="modal-subtitle" style="margin-bottom:12px;">Blocks every request from an IP address, signed in or not (staff are exempt). Everyone on the same network shares an IP, and people can change it with a VPN or a new network, so use it sparingly. Place one with \u201cBan IP\u201d on an account above, or type an address here (IPv6 bans the whole /64). Unbanning an account lifts its IP bans too.</p>' +
    '<div class="banner-row">' +
    '<input type="text" id="ip-ban-address" placeholder="IP address" style="flex:1">' +
    '<input type="text" id="ip-ban-reason" placeholder="Reason (optional)" style="flex:1">' +
    '<button class="btn-primary" style="width:auto;" id="ip-ban-add-btn">Ban</button>' +
    '</div>' +
    '<p class="form-error hidden" id="ip-ban-error" style="margin-bottom:10px;"></p>' +
    '<div class="banner-row" style="margin-bottom:10px;"><button class="chip-btn" id="ip-debug-btn" type="button">Check detected IP</button></div>' +
    '<div id="ip-bans-list" class="granted-user-list"></div>' +
    '<div class="admin-divider"></div>' +
    '<label class="field-label">Audit Log</label>' +
    '<p class="modal-subtitle" style="margin-bottom:12px;">Every moderation and permission action, newest first (latest 200).</p>' +
    '<div class="banner-row">' +
    '<input type="text" id="audit-log-search" class="admin-users-search" placeholder="Filter by who, action, target\u2026" style="flex:1;margin-bottom:0;">' +
    '<button class="btn-primary" style="width:auto;" id="audit-log-refresh">Refresh</button>' +
    '</div>' +
    '<div class="admin-users-table-wrap" style="margin-top:10px;">' +
    '<table class="admin-users-table"><thead><tr>' +
    '<th>When</th><th>Who</th><th>Action</th><th>Target</th><th>Details</th>' +
    '</tr></thead><tbody id="audit-log-tbody"></tbody></table>' +
    '</div>';
  panel.appendChild(wrap);

  $('tier3-grant-btn').addEventListener('click', grantTier3Admin);
  $('tier3-grant-username').addEventListener('keydown', e => { if (e.key === 'Enter') grantTier3Admin(); });
  $('ip-ban-add-btn').addEventListener('click', addManualIpBan);
  $('ip-debug-btn').addEventListener('click', async () => {
    try {
      const d = await API.getIpDebug();
      await SealDialog.alert('What the server sees for your request:\n\n' + Object.entries(d).map(([k, v]) => k + ': ' + (v === null ? '(none)' : v)).join('\n'));
    } catch (ex) { await SealDialog.alert(ex.message); }
  });
  $('ip-ban-address').addEventListener('keydown', e => { if (e.key === 'Enter') addManualIpBan(); });
  $('audit-log-refresh').addEventListener('click', refreshAuditLog);
  let auditTimer = null;
  $('audit-log-search').addEventListener('input', () => {
    clearTimeout(auditTimer);
    auditTimer = setTimeout(refreshAuditLog, 250);
  });
}

async function refreshTier3Admins() {
  const listEl = $('tier3-admins-list');
  if (!listEl) return;
  try {
    const { granted, configured } = await API.getTier3Admins();
    listEl.innerHTML = '';
    const grantedLower = new Set(granted.map(u => u.toLowerCase()));
    const ownerOnly = configured.filter(u => !grantedLower.has(u.toLowerCase()));
    if (!granted.length && !ownerOnly.length) {
      listEl.innerHTML = '<p class="admin-hint">No Tier 3 admins yet.</p>';
      return;
    }
    granted.forEach(u => {
      const row = document.createElement('div');
      row.className = 'granted-user-row';
      const name = document.createElement('span');
      name.textContent = u;
      const revoke = document.createElement('button');
      revoke.className = 'chip-btn';
      revoke.textContent = 'Revoke';
      revoke.addEventListener('click', async () => {
        if (!await SealDialog.confirm(`Remove Tier 3 from ${u}?`)) return;
        try { await API.revokeTier3Admin(u); await refreshTier3Admins(); await refreshAdminUsers(); }
        catch (ex) { await SealDialog.alert(ex.message); }
      });
      row.appendChild(name);
      row.appendChild(revoke);
      listEl.appendChild(row);
    });
    ownerOnly.forEach(u => {
      const row = document.createElement('div');
      row.className = 'granted-user-row';
      const name = document.createElement('span');
      name.textContent = u;
      const tag = document.createElement('span');
      tag.className = 'owner-tag';
      tag.textContent = 'owner';
      row.appendChild(name);
      row.appendChild(tag);
      listEl.appendChild(row);
    });
  } catch {
    listEl.textContent = 'Couldn\u2019t load the list.';
  }
}

async function grantTier3Admin() {
  const input = $('tier3-grant-username');
  const err = $('tier3-grant-error');
  err.classList.add('hidden');
  const username = input.value.trim();
  if (!username) return;
  try {
    await API.grantTier3Admin(username);
    input.value = '';
    await refreshTier3Admins();
    await refreshAdminUsers();
  } catch (ex) {
    err.textContent = ex.message;
    err.classList.remove('hidden');
  }
}

async function refreshDeviceBans() {
  const listEl = $('device-bans-list');
  if (!listEl) return;
  let list = [];
  try { list = await API.getDeviceBans(); } catch { listEl.textContent = 'Couldn\u2019t load the list.'; return; }
  listEl.innerHTML = '';
  if (!list.length) {
    const empty = document.createElement('p');
    empty.className = 'admin-hint';
    empty.textContent = 'No devices are banned.';
    listEl.appendChild(empty);
    return;
  }
  list.forEach(b => {
    const row = document.createElement('div');
    row.className = 'granted-user-row';
    const name = document.createElement('span');
    name.textContent = `${b.username} \u2014 ${b.devices} device${b.devices === 1 ? '' : 's'}` +
      (b.reason ? ` \u00b7 ${b.reason}` : '') + ` \u00b7 by ${b.bannedBy} \u00b7 ${new Date(b.createdAt).toLocaleDateString()}`;
    const lift = document.createElement('button');
    lift.className = 'chip-btn';
    lift.textContent = 'Lift';
    lift.addEventListener('click', async () => {
      if (!await SealDialog.confirm(`Lift the device ban from ${b.username}? Their account ban is not changed.`)) return;
      try { await API.liftDeviceBan(b.batch); await refreshAdminUsers(); } catch (ex) { await SealDialog.alert(ex.message); }
    });
    row.appendChild(name);
    row.appendChild(lift);
    listEl.appendChild(row);
  });
}

async function refreshIpBans() {
  const listEl = $('ip-bans-list');
  if (!listEl) return;
  let list = [];
  try { list = await API.getIpBans(); } catch { listEl.textContent = 'Couldn\u2019t load the list.'; return; }
  listEl.innerHTML = '';
  if (!list.length) {
    const empty = document.createElement('p');
    empty.className = 'admin-hint';
    empty.textContent = 'No IP addresses are banned.';
    listEl.appendChild(empty);
    return;
  }
  list.forEach(b => {
    const row = document.createElement('div');
    row.className = 'granted-user-row';
    const label = b.username || b.masks.join(', ');
    const name = document.createElement('span');
    name.textContent = `${b.username ? b.username + ' \u2014 ' : ''}${b.masks.join(', ')}` +
      (b.reason ? ` \u00b7 ${b.reason}` : '') + ` \u00b7 by ${b.bannedBy} \u00b7 ${new Date(b.createdAt).toLocaleDateString()}`;
    const lift = document.createElement('button');
    lift.className = 'chip-btn';
    lift.textContent = 'Lift';
    lift.addEventListener('click', async () => {
      if (!await SealDialog.confirm(`Lift the IP ban${b.username ? ' from ' + label : ' on ' + label}?${b.username ? ' Their account ban is not changed.' : ''}`)) return;
      try { await API.liftIpBan(b.batch); await refreshAdminUsers(); } catch (ex) { await SealDialog.alert(ex.message); }
    });
    row.appendChild(name);
    row.appendChild(lift);
    listEl.appendChild(row);
  });
}

async function addManualIpBan() {
  const addr = $('ip-ban-address');
  const why = $('ip-ban-reason');
  const err = $('ip-ban-error');
  err.classList.add('hidden');
  const ip = addr.value.trim();
  if (!ip) return;
  try {
    const out = await API.addIpBan(ip, why.value.trim());
    addr.value = ''; why.value = '';
    quickToast(`${out.mask} banned.` + (out.linked && out.linked.length ? ` Heads up \u2014 accounts seen there: ${out.linked.slice(0, 5).join(', ')}${out.linked.length > 5 ? '\u2026' : ''}.` : ''), 9000);
    await refreshIpBans();
  } catch (ex) {
    err.textContent = ex.message;
    err.classList.remove('hidden');
  }
}

async function refreshAuditLog() {
  const tbody = $('audit-log-tbody');
  if (!tbody) return;
  const search = $('audit-log-search');
  try {
    const rows = await API.getAuditLog(search ? search.value.trim() : '');
    tbody.innerHTML = rows.length ? rows.map(e => `<tr>
      <td>${new Date(e.at).toLocaleString()}</td>
      <td>${escapeAdminHtml(e.actor || '\u2014')}</td>
      <td>${escapeAdminHtml(e.action)}</td>
      <td>${escapeAdminHtml(e.target || '\u2014')}</td>
      <td class="audit-detail">${escapeAdminHtml(e.detail || '')}${e.undone ? ' <em>(undone)</em>' : ''}${e.undoable ? ` <button class="chip-btn" data-undo="${escapeAdminAttr(e.id)}" title="Reverse this action">Undo</button>` : ''}</td>
    </tr>`).join('') : '<tr><td colspan="5">Nothing logged yet.</td></tr>';
    // Audit Log Undo (Severity, tier 9): the server only marks an entry undoable if it can still be reversed.
    tbody.querySelectorAll('[data-undo]').forEach(b => b.addEventListener('click', async () => {
      if (!await SealDialog.confirm('Reverse this action?')) return;
      b.disabled = true;
      try { await API._req('/api/tier7/audit/' + encodeURIComponent(b.dataset.undo) + '/undo', { method: 'POST', body: '{}' }); }
      catch (ex) { await SealDialog.alert(ex.message); }
      refreshAuditLog();
    }));
  } catch { /* leave the table as-is */ }
}

// ── ADMIN: upload a game/tool folder (.zip) or icon straight onto
// the server, from the Admin Panel ────────────────────────────────
async function handleSiteFileUpload(e) {
  const file = e.target.files[0];
  if (!file) return;
  const err = $('sitefile-error');
  const ok = $('sitefile-success');
  err.classList.add('hidden');
  ok.classList.add('hidden');
  try {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('type', $('sitefile-type').value);
    const name = $('sitefile-name').value.trim();
    if (name) fd.append('name', name);

    const res = await fetch('/api/admin/site-files', { method: 'POST', credentials: 'same-origin', body: fd });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Upload failed.');

    ok.textContent = `Added at: ${data.path} — paste this into the Add Game/Tool form's URL or Thumbnail field.`;
    ok.classList.remove('hidden');
    e.target.value = '';
    $('sitefile-name').value = '';
  } catch (ex) {
    err.textContent = ex.message;
    err.classList.remove('hidden');
  }
}
function setupSiteFileUpload() {
  const input = $('sitefile-input');
  if (!input || input.dataset.wired) return;
  input.dataset.wired = '1';
  input.addEventListener('change', handleSiteFileUpload);
}

// ── MODAL DISMISS ─────────────────────────────────────────────
function setupOverlayDismiss() {
  ['auth-overlay', 'admin-overlay'].forEach(id => {
    const el = $(id);
    if (!el) return;
    el.addEventListener('click', e => { if (e.target === el) el.classList.add('hidden'); });
  });
  // The popup overlay dismisses through dismissPopup() (records it as seen)
  // rather than the generic hide-on-outside-click used by the other modals.
  const popupEl = $('popup-overlay');
  if (popupEl) popupEl.addEventListener('click', e => { if (e.target === popupEl) dismissPopup(); });
}

// ── INIT (call once per page) ────────────────────────────────────
async function initSealPage() {
  setupCloak();
  setupOverlayDismiss();
  setupSiteFileUpload();
  await refreshUI();
  if (typeof initCookieSync === 'function') {
    // The play page sets SEAL_COOKIE_REPLACE: it must finish pulling the
    // account's cookies from the server BEFORE the game loads.
    const cookiesReady = initCookieSync({ replace: !!window.SEAL_COOKIE_REPLACE });
    if (window.SEAL_COOKIE_REPLACE) await cookiesReady;
  }
  subscribeBanner();
  subscribePopup();
  subscribeNotify();
  subscribeCustomize();
  refreshPolls();
}
// Animated username effects
document.head.appendChild(Object.assign(document.createElement('script'), { src: 'js/name-fx.js' }));

document.head.appendChild(Object.assign(document.createElement('script'), { src: 'js/name-fx-deluxe.js' }));

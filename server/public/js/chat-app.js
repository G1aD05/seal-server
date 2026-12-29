/* Chat page (chat.html): Discord-style layout.
   Rooms, DMs and user-made servers all share one message view — a server channel is just a chat room
   the server only lets that server's members into (see servers.js on the server side).
   Uses globals from main.js / api.js / icons.js: $, API, CURRENT_USER, applyAvatarVisual, sealTierClassFor,
   sealIcon, sealIconEl, initSealPage, quickToast, openAuth, SiteEvents. */
(function () {
  'use strict';

  /* ─────────────────────────── small helpers ─────────────────────────── */

  const AVATAR_COLORS = ['#45d6c8', '#ff8a5c', '#7ce8dd', '#f2b33d', '#4fa7e0', '#2ecb71'];
  function colorFor(name) {
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
    return AVATAR_COLORS[h % AVATAR_COLORS.length];
  }
  const LS = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode etc. */ } }
  };

  // Tiny DOM builder. Text always goes in as text nodes, never as HTML; only `html` (used for our own icon SVGs) is parsed.
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'html') el.innerHTML = v;
        else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    kids.flat(Infinity).forEach(c => { if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c))); });
    return el;
  }
  const icon = (name, size, stroke) => sealIconEl(name, { size: size || 18, stroke });
  const me = () => ((typeof CURRENT_USER !== 'undefined' && CURRENT_USER && (CURRENT_USER.username || CURRENT_USER.user)) || '');
  const meLower = () => me().toLowerCase();
  const signedIn = () => !!me();
  const isDm = id => String(id || '').startsWith('dm:');
  const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

  function initials(name) {
    const words = String(name || '?').trim().split(/\s+/).filter(Boolean);
    if (words.length > 1) return (words[0][0] + words[1][0]).toUpperCase();
    return Array.from(words[0] || '?').slice(0, 2).join('').toUpperCase();
  }
  function stamp(ts) {
    const d = new Date(ts), now = new Date();
    const t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const dayStart = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((dayStart(now) - dayStart(d)) / 86400000);
    if (diff === 0) return 'Today at ' + t;
    if (diff === 1) return 'Yesterday at ' + t;
    return d.toLocaleDateString([], { year: 'numeric', month: '2-digit', day: '2-digit' });
  }
  const shortTime = ts => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const dayKey = ts => new Date(ts).toDateString();
  const dayLabel = ts => new Date(ts).toLocaleDateString([], { year: 'numeric', month: 'long', day: 'numeric' });
  function toast(text) { if (typeof quickToast === 'function') quickToast(text); }
  function avatarFor(user, cls) {
    const el = h('span', { class: 'dc-avatar' + (cls ? ' ' + cls : '') });
    const name = (user && user.username) || '?';
    applyAvatarVisual(el, name, (user && user.avatarColor) || colorFor(name), user && user.avatarImage, user && user.avatarPosition, user && user.ringImage);
    return el;
  }

  /* ─────────────────────────────── state ─────────────────────────────── */

  const S = {
    room: 'general',
    rooms: [],                                   // public rooms
    friends: { friends: [], incoming: [], outgoing: [] },
    servers: [],                                 // servers I'm in (summaries: id, name, color, owner, isOwner, channels…)
    server: null,                                // the open server, with its member list once loaded
    serverId: null,                              // null = Home
    directInvites: [],                           // invites to servers, waiting for me
    unread: {},                                  // roomId -> { count, mentions }
    onlineHome: [],                              // who's online (shown beside public rooms)
    pendingInvite: null,                         // invite code from ?invite= still to be shown
    lastChannel: {},                             // serverId -> channelId
    stream: null,
    openToken: 0,
    enabled: false,
    roomsLoadedAt: Date.now(),
    lastDay: ''
  };
  try { S.lastChannel = JSON.parse(LS.get('seal-chat-last-channel') || '{}') || {}; } catch { S.lastChannel = {}; }

  // main.js (toasts) looks these up by name to decide whether you're already looking at a conversation.
  Object.defineProperty(window, 'CHAT_ROOM', { get: () => S.room, configurable: true });
  window.openRoom = openRoom;

  const serverOfRoom = id => S.servers.find(s => s.channels.some(c => c.id === id)) || null;
  const currentServer = () => serverOfRoom(S.room);

  /* ───────────────────────── modals, menus, popovers ───────────────────────── */

  const modalStack = [];
  function makeModal(opts) {
    opts = opts || {};
    const overlay = h('div', { class: 'dc-overlay' });
    const box = h('div', { class: 'dc-modal' + (opts.wide ? ' dc-modal-wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.title || 'Dialog' });
    const head = h('div', { class: 'dc-modal-head' + (opts.left ? ' left' : '') },
      h('h2', { text: opts.title || '' }),
      opts.subtitle ? h('p', { text: opts.subtitle }) : null);
    const body = h('div', { class: 'dc-modal-body' });
    const foot = h('div', { class: 'dc-modal-foot' + (opts.footEnd ? ' end' : '') });
    const ctx = { overlay, box, head, body, foot, closed: false, close };
    const x = h('button', { type: 'button', class: 'dc-modal-x', title: 'Close', 'aria-label': 'Close', onclick: () => close() }, icon('x', 20));
    head.prepend(x);
    box.append(head, body);
    if (opts.foot !== false) box.append(foot);
    overlay.append(box);
    let downOnOverlay = false;
    overlay.addEventListener('mousedown', e => { downOnOverlay = e.target === overlay; });
    overlay.addEventListener('click', e => { if (downOnOverlay && e.target === overlay) close(); });
    $('dc-modal-root').append(overlay);
    modalStack.push(ctx);
    function close(result) {
      if (ctx.closed) return;
      ctx.closed = true;
      overlay.remove();
      const i = modalStack.indexOf(ctx);
      if (i >= 0) modalStack.splice(i, 1);
      if (opts.onClose) opts.onClose(result);
    }
    return ctx;
  }
  function confirmModal({ title, body, confirmText, danger }) {
    return new Promise(resolve => {
      let answer = false;
      const m = makeModal({ title, subtitle: body, onClose: () => resolve(answer), footEnd: true });
      m.body.remove();
      const yes = h('button', { type: 'button', class: 'dc-btn ' + (danger ? 'danger' : 'primary'), text: confirmText || 'Confirm', onclick: () => { answer = true; m.close(); } });
      m.foot.append(h('button', { type: 'button', class: 'dc-btn link', text: 'Cancel', onclick: () => m.close() }), yes);
      yes.focus();
    });
  }
  function errLine() { return h('p', { class: 'dc-err hidden' }); }
  function showErr(el, msg) { el.textContent = msg || ''; el.classList.toggle('hidden', !msg); }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
    const t = h('textarea', { style: 'position:fixed;opacity:0;left:-999px' }); t.value = text; document.body.append(t); t.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch { /* ignore */ }
    t.remove(); return ok;
  }

  function closeFloating() {
    $('server-menu').classList.add('hidden');
    $('server-menu-btn').setAttribute('aria-expanded', 'false');
    window.SealGenie.close();
    $('dc-popover-root').textContent = '';
    document.querySelectorAll('.chat-picker').forEach(p => p.remove());
    setPins(false);
  }
  document.addEventListener('mousedown', e => {
    if (!e.target.closest('#server-menu, #server-menu-btn, .dc-pop, .dc-mem')) { $('server-menu').classList.add('hidden'); $('server-menu-btn').setAttribute('aria-expanded', 'false'); window.SealGenie.close(); }
    if (!e.target.closest('.chat-picker, .chat-actions')) document.querySelectorAll('.chat-picker').forEach(p => p.remove());
    if (!e.target.closest('#chat-pinbar, #chat-pinbar-toggle')) setPins(false);
    if (!e.target.closest('#gif-picker, #chat-gif-btn')) closeGifPicker();
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (modalStack.length) { modalStack[modalStack.length - 1].close(); return; }
    closeFloating(); closeGifPicker(); closeNav();
  });

  /* ─────────────────────── layout: nav drawer, member panel ─────────────────────── */

  function closeNav() { $('dc-app').classList.remove('nav-open'); $('dc-scrim').classList.add('hidden'); }
  $('nav-toggle').addEventListener('click', () => {
    const open = $('dc-app').classList.toggle('nav-open');
    $('dc-scrim').classList.toggle('hidden', !open);
  });
  $('dc-scrim').addEventListener('click', closeNav);

  const narrowMembers = window.matchMedia('(max-width: 1100px)');
  function applyMembersState() {
    const panel = $('dc-members');
    const wantOpen = LS.get('seal-chat-members') !== 'closed';
    if (narrowMembers.matches) { panel.classList.remove('collapsed'); if (!panel.dataset.userOpened) panel.classList.remove('open'); }
    else { panel.classList.remove('open'); panel.classList.toggle('collapsed', !wantOpen); }
    const visible = narrowMembers.matches ? panel.classList.contains('open') : wantOpen;
    $('members-toggle').classList.toggle('active', visible);
    $('members-toggle').setAttribute('aria-pressed', visible ? 'true' : 'false');
  }
  $('members-toggle').addEventListener('click', () => {
    const panel = $('dc-members');
    if (narrowMembers.matches) {
      const open = panel.classList.toggle('open');
      panel.dataset.userOpened = open ? '1' : '';
    } else {
      LS.set('seal-chat-members', LS.get('seal-chat-members') === 'closed' ? 'open' : 'closed');
    }
    applyMembersState();
  });
  (narrowMembers.addEventListener ? narrowMembers.addEventListener('change', applyMembersState) : narrowMembers.addListener(applyMembersState));
  applyMembersState();

  /* ───────────────────────────── messages ───────────────────────────── */

  const MESSAGES = new Map(); // id -> message (rooms I've opened)
  const PINNED = new Map();   // id -> message (pinned only)
  const REACTION_EMOJI = ['👍', '❤️', '😂', '😮', '😢', '🔥'];
  let REPLY_TO = null;

  function scrollToBottom() { const el = $('chat-messages'); el.scrollTop = el.scrollHeight; }
  function isNearBottom() { const el = $('chat-messages'); return el.scrollHeight - el.scrollTop - el.clientHeight < 80; }
  $('chat-messages').addEventListener('scroll', () => { if (isNearBottom()) $('scroll-bottom-btn').classList.add('hidden'); });
  // A notice unfolding above the input shrinks the list: stay at the newest message if we were there.
  let pinned = true;
  $('chat-messages').addEventListener('scroll', () => { pinned = isNearBottom(); }, { passive: true });
  if (window.ResizeObserver) new ResizeObserver(() => { if (pinned) scrollToBottom(); }).observe($('chat-messages'));
  $('scroll-bottom-btn').addEventListener('click', () => { scrollToBottom(); $('scroll-bottom-btn').classList.add('hidden'); });

  function showChatError(msg) { $('chat-error').textContent = msg; $('chat-error').classList.remove('hidden'); }

  function canPinHere() {
    if (!signedIn()) return false;
    if (isDm(S.room)) return true;
    const srv = currentServer();
    if (srv) return !!srv.isOwner;
    if (CURRENT_USER.isAdmin) return true;
    const room = S.rooms.find(r => r.id === S.room);
    return !!(room && room.createdBy && same(room.createdBy, me()));
  }
  function canDelete(msg) {
    if (!signedIn()) return false;
    if (CURRENT_USER.isAdmin || same(msg.username, me())) return true;
    const srv = serverOfRoom(msg.roomId || S.room);
    return !!(srv && srv.isOwner);
  }
  const pinExcerpt = m => (m.text || (m.imageUrl ? '[image]' : '')).slice(0, 140);

  function jumpToMessage(id) {
    const target = $('chat-messages').querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (!target) return;
    target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    target.classList.add('chat-flash');
    setTimeout(() => target.classList.remove('chat-flash'), 1400);
  }

  // Splits on @word tokens and only wraps the ones the server validated as real usernames (msg.mentions).
  // Never innerHTML, so message content can't inject markup.
  function renderMessageText(container, text, mentions) {
    container.textContent = '';
    if (!mentions || !mentions.length) { container.textContent = text; return; }
    const set = new Set(mentions.map(m => m.toLowerCase()));
    String(text).split(/(@[a-zA-Z0-9_]{1,32})/g).forEach(part => {
      if (part.startsWith('@') && set.has(part.slice(1).toLowerCase())) container.append(h('span', { class: 'chat-mention', text: part }));
      else if (part) container.append(document.createTextNode(part));
    });
  }

  /* GIF links → pictures. Links on well-known GIF hosts show right away; a .gif link from any other site gets a
     "Load GIF" button instead, because loading it from a random server tells that server your IP address. */
  const TRUSTED_GIF_HOSTS = [/^(?:media\d*|i)\.giphy\.com$/, /^(?:media\d*|c)\.tenor\.com$/, /^i\.imgur\.com$/, /^(?:cdn\.discordapp\.com|media\.discordapp\.net)$/];
  function gifFromUrl(raw) {
    let u; try { u = new URL(raw); } catch { return null; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const host = u.hostname.toLowerCase();
    if (host === 'giphy.com' || host === 'www.giphy.com') {
      const m = u.pathname.match(/^\/gifs\/(?:[^/]*-)?([A-Za-z0-9]+)\/?$/);
      return m ? { src: `https://media.giphy.com/media/${m[1]}/giphy.gif`, trusted: true, host: 'giphy.com' } : null;
    }
    if (!/\.gif$/i.test(u.pathname)) return null;
    const trusted = TRUSTED_GIF_HOSTS.some(re => re.test(host));
    if (u.protocol === 'http:') { if (!trusted) return null; u.protocol = 'https:'; }
    return { src: u.href, trusted, host };
  }
  function findGifLinks(text) {
    const found = [], seen = new Set();
    (String(text || '').match(/https?:\/\/[^\s<>"']+/g) || []).forEach(raw => {
      const g = gifFromUrl(raw.replace(/[.,!?)\]]+$/, ''));
      if (g && !seen.has(g.src) && found.length < 3) { seen.add(g.src); found.push(g); }
    });
    return found;
  }
  function buildGifImage(src, who, onFail) {
    const stick = isNearBottom();
    const link = h('a', { href: src, target: '_blank', rel: 'noopener noreferrer' });
    const img = h('img', { class: 'chat-image chat-gif', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer', alt: 'GIF from ' + who });
    img.addEventListener('load', () => { if (stick) scrollToBottom(); });
    img.addEventListener('error', () => { link.remove(); if (onFail) onFail(); });
    img.src = src;
    link.append(img);
    return link;
  }
  function renderGifLinks(body, text, msg) {
    const gifs = findGifLinks(text);
    if (!gifs.length) return;
    const textEl = body.querySelector('.chat-text');
    const onlyLink = !!textEl && /^https?:\/\/\S+$/.test(String(text).trim());
    if (onlyLink && gifs.length === 1) textEl.classList.add('hidden'); // a message that is just a GIF link shows only the GIF
    const restore = () => textEl && textEl.classList.remove('hidden');
    gifs.forEach(g => {
      if (g.trusted) { body.append(buildGifImage(g.src, msg.username, restore)); return; }
      const btn = h('button', { type: 'button', class: 'chat-gif-load' }, icon('play', 12), ' Load GIF from ' + g.host);
      btn.addEventListener('click', () => btn.replaceWith(buildGifImage(g.src, msg.username, restore)));
      body.append(btn);
    });
  }

  function paintReactions(el, id, reactions) {
    el.textContent = '';
    Object.entries(reactions || {}).forEach(([emoji, users]) => {
      if (!users || !users.length) return;
      const mine = signedIn() && users.some(u => same(u, me()));
      const chip = h('button', { type: 'button', class: 'chat-reaction' + (mine ? ' mine' : ''), title: users.join(', '), text: `${emoji} ${users.length}` });
      chip.addEventListener('click', () => { if (signedIn()) API.chatReact(id, emoji).catch(err => showChatError(err.message)); });
      el.append(chip);
    });
  }

  function buildActionBar(msg, row) {
    const bar = h('div', { class: 'chat-actions' });
    const mk = (name, title, fn, cls) => {
      const b = h('button', { type: 'button', title, 'aria-label': title, class: cls || null });
      b.append(icon(name, 16));
      b.addEventListener('click', fn);
      bar.append(b);
      return b;
    };
    mk('smile-plus', 'Add reaction', () => {
      const old = bar.querySelector('.chat-picker');
      if (old) { old.remove(); return; }
      const pick = h('div', { class: 'chat-picker' });
      REACTION_EMOJI.forEach(em => {
        pick.append(h('button', { type: 'button', text: em, onclick: () => { pick.remove(); API.chatReact(msg.id, em).catch(err => showChatError(err.message)); } }));
      });
      bar.append(pick);
    });
    mk('reply', 'Reply', () => setReply(msg));
    if (canPinHere()) {
      const pb = mk('pin', msg.pinned ? 'Unpin' : 'Pin', () => { API.chatPin(msg.id, !PINNED.has(msg.id)).catch(err => showChatError(err.message)); }, 'chat-pin-btn');
      if (msg.pinned) pb.classList.add('is-pinned');
    }
    if (same(msg.username, me()) && Date.now() - msg.ts < 15 * 60 * 1000) mk('pencil', 'Edit', () => startEdit(msg, row));
    if (signedIn() && !same(msg.username, me())) {
      mk('flag', 'Report', () => {
        const old = bar.querySelector('.chat-picker');
        if (old) { old.remove(); return; }
        const pick = h('div', { class: 'chat-picker chat-report-picker' }, h('div', { class: 'chat-report-head', text: 'Report this message' }));
        [['spam', 'Spam'], ['harassment', 'Harassment or bullying'], ['inappropriate', 'Inappropriate content'], ['other', 'Something else']].forEach(([key, label]) => {
          pick.append(h('button', {
            type: 'button', text: label,
            onclick: async () => {
              pick.textContent = 'Sending…';
              try { await API.reportMessage(msg.id, key); pick.textContent = 'Thanks — a moderator will take a look.'; }
              catch (err) { pick.textContent = err.message || 'Could not send the report.'; }
              setTimeout(() => pick.remove(), 2500);
            }
          }));
        });
        bar.append(pick);
      });
    }
    if (canDelete(msg)) {
      mk('trash-2', 'Delete message', async () => {
        const mine = same(msg.username, me());
        if (!await confirmModal({ title: 'Delete message', body: mine ? 'Are you sure you want to delete this message?' : `Delete ${msg.username}’s message? This can’t be undone.`, confirmText: 'Delete', danger: true })) return;
        try { await API.chatDelete(msg.id); } catch (err) { showChatError(err.message); }
      }, 'danger');
    }
    return bar;
  }

  function setReply(msg) {
    REPLY_TO = { id: msg.id, username: msg.username, excerpt: (msg.text || (msg.imageUrl ? '[image]' : '')).slice(0, 100) };
    const slot = $('reply-slot');
    slot.textContent = '';
    slot.append(h('div', { class: 'chat-reply-bar', id: 'reply-bar' },
      h('span', {}, 'Replying to ', h('b', { text: REPLY_TO.username }), ' — ' + REPLY_TO.excerpt),
      h('button', { type: 'button', title: 'Cancel reply', 'aria-label': 'Cancel reply', onclick: clearReply }, icon('x', 16))));
    syncComposerShape();
    $('chat-input').focus();
  }
  function clearReply() { REPLY_TO = null; $('reply-slot').textContent = ''; syncComposerShape(); }
  function syncComposerShape() { $('chat-form').classList.toggle('has-reply', !!REPLY_TO || !!PENDING_IMAGE); }

  function startEdit(msg, row) {
    const textEl = row.querySelector('.chat-text');
    if (!textEl || row.querySelector('.chat-edit-box')) return;
    const box = h('input', { type: 'text', class: 'chat-edit-box', maxlength: '500' });
    box.value = msg.text || '';
    textEl.classList.add('hidden');
    textEl.parentNode.insertBefore(box, textEl);
    box.focus();
    const done = () => { box.remove(); textEl.classList.remove('hidden'); };
    box.addEventListener('keydown', async e => {
      if (e.key === 'Escape') { e.stopPropagation(); return done(); }
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const next = box.value.trim();
      if (next === (msg.text || '')) return done();
      try { await API.chatEdit(msg.id, next); done(); } catch (err) { showChatError(err.message); }
    });
    box.addEventListener('blur', () => setTimeout(done, 150));
  }

  function renderMessage(msg) {
    const list = $('chat-messages');
    const prev = list.lastElementChild;
    const replied = !!msg.replyTo;

    // Day divider, like Discord's "November 30, 2026" line.
    const key = dayKey(msg.ts);
    if (key !== S.lastDay) { list.append(h('div', { class: 'dc-divider', role: 'separator' }, h('span', { text: dayLabel(msg.ts) }))); S.lastDay = key; }
    const prevRow = list.lastElementChild;
    const grouped = !replied && !!(prevRow && prevRow.classList.contains('dc-msg') && !prevRow.classList.contains('has-reply') &&
      same(prevRow.dataset.username, msg.username) && (msg.ts - Number(prevRow.dataset.ts)) < 5 * 60 * 1000);

    const row = h('div', { class: 'dc-msg' + (grouped ? ' grouped' : ' first') + (replied ? ' has-reply' : ''), 'data-id': msg.id, 'data-username': msg.username, 'data-ts': msg.ts });
    MESSAGES.set(msg.id, msg);

    const srv = serverOfRoom(msg.roomId || S.room);
    const body = h('div', { class: 'dc-msg-body' });
    const name = h('a', { class: 'chat-username', href: `profile.html?u=${encodeURIComponent(msg.username)}`, style: 'text-decoration:none', text: msg.username });
    if (msg.isAdmin) name.classList.add('is-admin');
    const tier = sealTierClassFor(msg);
    if (tier) name.classList.add(tier);
    if (srv && same(srv.owner, msg.username)) name.classList.add('is-owner');
    const head = h('div', { class: 'dc-msg-head' }, name);
    if (msg.title) head.append(h('span', { class: 'chat-title-badge', text: msg.title }));
    if (msg.nowPlaying) head.append(h('span', { class: 'chat-playing-badge' }, icon('gamepad-2', 12), ' ' + msg.nowPlaying.gameName));
    head.append(h('span', { class: 'chat-time', text: stamp(msg.ts) }));
    head.append(h('span', { class: 'chat-pin-flag hidden', html: sealIcon('pin', { size: 13 }) }));
    body.append(head);

    if (signedIn() && msg.mentions && msg.mentions.some(m => same(m, me()))) row.classList.add('chat-mentions-me');

    if (replied) {
      const quote = h('div', { class: 'chat-reply-quote' }, h('strong', { text: '@' + msg.replyTo.username }), h('span', { class: 'chat-reply-text', text: msg.replyTo.excerpt || '' }));
      quote.addEventListener('click', () => jumpToMessage(msg.replyTo.id));
      body.append(quote);
    }
    const text = h('p', { class: 'chat-text' });
    renderMessageText(text, msg.text || '', msg.mentions);
    if (msg.text || !msg.imageUrl) body.append(text);
    if (msg.edited) { text.append(document.createTextNode(' '), h('span', { class: 'chat-edited', text: '(edited)' })); }
    if (msg.imageUrl) {
      const stick = isNearBottom();
      const img = h('img', { class: 'chat-image', loading: 'lazy', alt: 'Image from ' + msg.username, src: msg.imageUrl });
      img.addEventListener('load', () => { if (stick) scrollToBottom(); });
      body.append(h('a', { href: msg.imageUrl, target: '_blank', rel: 'noopener noreferrer' }, img));
    }
    renderGifLinks(body, msg.text, msg);
    const reactions = h('div', { class: 'chat-reactions' });
    body.append(reactions);
    paintReactions(reactions, msg.id, msg.reactions);

    if (signedIn()) row.append(buildActionBar(msg, row));
    row.append(h('span', { class: 'dc-avatar-wrap' }, avatarFor(msg)), h('span', { class: 'dc-gutter-time', text: shortTime(msg.ts) }), body);
    list.append(row);
    if (msg.pinned) { applyPinToRow(row, msg.pinned); renderPinBar(); }
  }

  function removeMessage(id) {
    const el = $('chat-messages').querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (el) {
      // A grouped follower now sits directly under whatever was above; if we removed a "first" row, promote the next one.
      const next = el.nextElementSibling;
      if (el.classList.contains('first') && next && next.classList.contains('grouped') && !next.classList.contains('has-reply')) {
        next.classList.remove('grouped'); next.classList.add('first');
      }
      el.remove();
    }
    MESSAGES.delete(id);
    if (PINNED.delete(id)) renderPinBar();
  }

  /* ───────────────────────────── pinned messages ───────────────────────────── */

  function setPins(open) {
    const pop = $('chat-pinbar'), btn = $('chat-pinbar-toggle');
    const show = typeof open === 'boolean' ? open : pop.classList.contains('hidden');
    pop.classList.toggle('hidden', !show);
    btn.setAttribute('aria-expanded', show ? 'true' : 'false');
    btn.classList.toggle('active', show);
  }
  $('chat-pinbar-toggle').addEventListener('click', () => setPins());

  function applyPinToRow(row, pinned) {
    row.classList.toggle('chat-msg-pinned', !!pinned);
    const flag = row.querySelector('.chat-pin-flag');
    if (flag) { flag.classList.toggle('hidden', !pinned); flag.title = pinned ? 'Pinned by ' + pinned.by : ''; }
    const btn = row.querySelector('.chat-pin-btn');
    if (btn) { const t = pinned ? 'Unpin' : 'Pin'; btn.title = t; btn.setAttribute('aria-label', t); btn.classList.toggle('is-pinned', !!pinned); }
    const id = row.dataset.id, m = MESSAGES.get(id);
    if (m) { m.pinned = pinned || null; if (pinned) PINNED.set(id, m); else PINNED.delete(id); }
  }
  function renderPinBar() {
    const list = $('chat-pinlist');
    const pins = [...PINNED.values()].sort((a, b) => ((b.pinned && b.pinned.at) || 0) - ((a.pinned && a.pinned.at) || 0));
    list.textContent = '';
    const badge = $('pins-count');
    badge.textContent = pins.length; badge.classList.toggle('hidden', !pins.length);
    $('chat-pinbar-label').textContent = pins.length ? '· ' + pins.length : '';
    if (!pins.length) { list.append(h('div', { class: 'dc-pins-empty', text: 'This channel doesn’t have any pinned messages… yet.' })); return; }
    pins.forEach(m => {
      const item = h('div', { class: 'chat-pinitem' },
        h('span', { class: 'pin-who', text: m.username }), h('span', { class: 'pin-text', text: pinExcerpt(m) }));
      if (canPinHere()) {
        item.append(h('button', { type: 'button', title: 'Unpin', 'aria-label': 'Unpin', onclick: e => { e.stopPropagation(); API.chatPin(m.id, false).catch(err => showChatError(err.message)); } }, icon('x', 14)));
      }
      item.addEventListener('click', () => { setPins(false); jumpToMessage(m.id); });
      list.append(item);
    });
  }

  /* ─────────────────── chat enabled / slow mode / freeze ─────────────────── */

  function roomRule() {
    const r = S.rooms.find(x => x.id === S.room);
    return r ? { slow: r.slowSeconds || 0, frozenUntil: r.frozenFor ? S.roomsLoadedAt + r.frozenFor : 0 } : { slow: 0, frozenUntil: 0 };
  }
  function roomFrozenForMe() {
    const staff = !!(CURRENT_USER && CURRENT_USER.isTier3);
    return !staff && !isDm(S.room) && roomRule().frozenUntil > Date.now();
  }
  function chatPlaceholder() {
    const srv = currentServer();
    if (isDm(S.room)) { const f = currentDmFriend(); return 'Message @' + (f ? f.username : 'friend'); }
    if (srv) { const c = srv.channels.find(x => x.id === S.room); return 'Message #' + (c ? c.name : 'channel'); }
    const r = S.rooms.find(x => x.id === S.room);
    return 'Message #' + (r ? r.name : 'general');
  }
  function setChatEnabled(enabled) {
    S.enabled = enabled;
    const locked = enabled && roomFrozenForMe();
    $('chat-input').disabled = !enabled || locked;
    $('chat-send').disabled = !enabled || locked;
    $('chat-input').placeholder = locked ? 'This room is frozen' : (enabled ? chatPlaceholder() : 'Sign in to chat…');
  }
  function updateRoomNote() {
    const el = $('t7-room-note');
    const rule = (isDm(S.room) || currentServer()) ? { slow: 0, frozenUntil: 0 } : roomRule();
    const frozen = rule.frozenUntil > Date.now();
    const bits = [];
    if (frozen) bits.push('This room is frozen for about ' + Math.max(1, Math.ceil((rule.frozenUntil - Date.now()) / 60000)) + ' more minute(s).');
    if (rule.slow) bits.push('Slow mode: one message every ' + rule.slow + ' seconds.');
    if (bits.length) el.textContent = bits.join(' '); // old text stays while it animates away
    el.classList.toggle('hidden', !bits.length);
    setChatEnabled(S.enabled);
  }
  window.addEventListener('t7-room-mode', () => loadRooms());
  setInterval(updateRoomNote, 15000);

  /* ───────────────────────── header + welcome banner ───────────────────────── */

  function currentDmFriend() { return S.friends.friends.find(f => f.dmRoomId === S.room) || null; }

  function updateChatHeader() {
    const iconEl = $('chat-icon'), title = $('chat-title'), sub = $('chat-sub');
    const srv = currentServer();
    let heading, blurb, symbol = '#';
    if (isDm(S.room)) {
      const other = S.room.slice(3).split(':').find(u => u !== meLower()) || 'someone';
      const friend = currentDmFriend();
      symbol = '@';
      heading = friend ? friend.username : other;
      sub.textContent = friend ? 'Only you and ' + friend.username + ' can see this.' : 'You’re no longer friends — you can read this thread but not send messages.';
      blurb = friend ? `This is the beginning of your direct message history with ${friend.username}.` : 'This is your direct message history.';
    } else if (srv) {
      const ch = srv.channels.find(c => c.id === S.room);
      heading = ch ? ch.name : 'channel';
      sub.textContent = `${srv.name} · ${srv.memberCount} member${srv.memberCount === 1 ? '' : 's'}`;
      blurb = `This is the start of the #${heading} channel in ${srv.name}.`;
    } else {
      const room = S.rooms.find(r => r.id === S.room);
      heading = room ? room.name : 'General';
      sub.textContent = 'Everyone on the site sees this, live.';
      blurb = `This is the start of the #${heading} room.`;
    }
    iconEl.textContent = symbol;
    title.textContent = heading;
    document.title = `${symbol}${heading}${srv ? ' | ' + srv.name : ''} — Severe Chat`;
    $('head-invite').classList.toggle('hidden', !(srv && signedIn()));

    const w = $('chat-empty');
    if (w) {
      w.textContent = '';
      w.append(h('div', { class: 'dc-welcome-icon', text: symbol }),
        h('h2', { text: isDm(S.room) ? heading : `Welcome to ${symbol}${heading}!` }),
        h('p', { text: blurb }));
      if (srv && signedIn()) {
        w.append(h('div', { class: 'dc-welcome-actions' },
          h('button', { type: 'button', class: 'dc-btn primary small', onclick: () => inviteModal(srv) }, icon('user-plus', 14), ' Invite people')));
      }
    }
    $('chat-input').placeholder = S.enabled ? chatPlaceholder() : 'Sign in to chat…';
  }

  function resetMessages() {
    const el = $('chat-messages');
    el.textContent = '';
    el.append(h('div', { class: 'dc-welcome', id: 'chat-empty' }));
    $('scroll-bottom-btn').classList.add('hidden');
    MESSAGES.clear(); PINNED.clear(); S.lastDay = '';
    renderPinBar();
  }

  /* ───────────────────────────── opening rooms ───────────────────────────── */

  async function openRoom(roomId) {
    const token = ++S.openToken;
    const owner = serverOfRoom(roomId);
    if (owner) {
      if (S.serverId !== owner.id) { S.serverId = owner.id; S.server = Object.assign({}, owner); loadServerDetail(owner.id); }
      S.lastChannel[owner.id] = roomId;
      LS.set('seal-chat-last-channel', JSON.stringify(S.lastChannel));
    } else if (S.serverId) { S.serverId = null; S.server = null; }
    S.room = roomId;
    LS.set('seal-chat-room', roomId);
    if (S.stream) { S.stream.close(); S.stream = null; }
    window.SealGames?.clear();
    stopMyTyping(); clearTypingUsers(); clearReply(); setPins(false); closeNav();
    resetMessages();
    updateChatHeader(); setChatEnabled(S.enabled); updateRoomNote();
    renderAll();
    $('chat-error').classList.add('hidden');

    try {
      const history = await API.chatHistory(roomId);
      if (token !== S.openToken) return; // switched away while loading
      history.forEach(renderMessage);
      scrollToBottom();
      markRead();
    } catch {
      if (token !== S.openToken) return;
      return recoverFromMissingRoom(roomId);
    }
    if (token !== S.openToken) return;
    subscribeChat(roomId);
  }

  // The room we were in is gone (deleted, or we were removed from that server): land somewhere sensible.
  async function recoverFromMissingRoom(roomId) {
    await Promise.all([loadServers(), loadRooms()]);
    const srv = S.servers.find(s => s.id === S.serverId);
    if (srv && !srv.channels.some(c => c.id === roomId)) return openRoom(srv.channels[0].id);
    if (roomId !== 'general') return openRoom('general');
  }

  function subscribeChat(roomId) {
    const es = new EventSource('/api/chat/stream?room=' + encodeURIComponent(roomId));
    S.stream = es;
    window.SealGames?.attach(es, roomId);
    es.addEventListener('typing', e => { const { username, typing } = JSON.parse(e.data); setTypingUser(username, typing); });
    es.addEventListener('message', e => {
      const msg = JSON.parse(e.data);
      if (msg.roomId !== S.room) return;
      setTypingUser(msg.username, false);
      const wasAtBottom = isNearBottom() || same(msg.username, me());
      renderMessage(msg);
      markRead();
      if (wasAtBottom) scrollToBottom(); else $('scroll-bottom-btn').classList.remove('hidden');
    });
    es.addEventListener('delete', e => removeMessage(JSON.parse(e.data).id));
    es.addEventListener('reaction', e => {
      const { id, reactions } = JSON.parse(e.data);
      const el = $('chat-messages').querySelector(`[data-id="${CSS.escape(id)}"] .chat-reactions`);
      if (el) paintReactions(el, id, reactions);
    });
    es.addEventListener('pin', e => {
      const { id, pinned } = JSON.parse(e.data);
      const row = $('chat-messages').querySelector(`[data-id="${CSS.escape(id)}"]`);
      if (!row) return;
      applyPinToRow(row, pinned);
      renderPinBar();
    });
    es.addEventListener('edit', e => {
      const { id, text, mentions } = JSON.parse(e.data);
      const known = MESSAGES.get(id);
      if (known) { known.text = text; known.mentions = mentions; if (PINNED.has(id)) renderPinBar(); }
      const row = $('chat-messages').querySelector(`[data-id="${CSS.escape(id)}"]`);
      const t = row && row.querySelector('.chat-text');
      if (!t) return;
      renderMessageText(t, text, mentions);
      t.append(document.createTextNode(' '), h('span', { class: 'chat-edited', text: '(edited)' }));
    });
    es.addEventListener('room-deleted', () => recoverFromMissingRoom(roomId));
  }

  /* ───────────────────────────── sidebar: home ───────────────────────────── */

  /* ───────────────────────────── unread ───────────────────────────── */

  let readTimer = null;
  // Looking at a room reads it. Hidden tabs don't count as looking.
  function markRead() {
    if (!signedIn() || document.hidden) return;
    const room = S.room;
    delete S.unread[room];
    renderUnread();
    clearTimeout(readTimer);
    readTimer = setTimeout(() => API._req('/api/chat/read', { method: 'POST', body: JSON.stringify({ room }) }).catch(() => {}), 500);
  }
  async function loadUnread() {
    if (!signedIn()) { S.unread = {}; renderUnread(); return; }
    let out;
    try { out = await API._req('/api/chat/unread'); } catch { return; }
    S.unread = out.rooms || {};
    if (!document.hidden && S.unread[S.room]) markRead(); else renderUnread();
  }
  const countText = n => (n > 99 ? '99+' : String(n));
  function renderUnread() {
    renderRoomList(); renderFriends(); renderServerPane(); renderRail(); renderRailBadge();
    const elsewhere = Object.entries(S.unread).some(([id]) => id !== S.room);
    $('nav-toggle').classList.toggle('has-unread', elsewhere);
  }
  function addBadge(el, n, cls) {
    if (n) el.append(h('span', { class: cls, text: countText(n) }));
  }

  function sideItem({ icon: glyph, label, active, onClick, actions, labelClass, roomId }) {
    const row = h('div', { class: 'dc-item' + (active ? ' active' : ''), role: 'button', tabindex: '0' },
      h('span', { class: 'dc-item-icon', text: glyph }),
      h('span', { class: 'dc-item-label' + (labelClass ? ' ' + labelClass : ''), text: label }));
    const u = S.unread[roomId];
    if (u) {
      row.classList.add('unread');
      addBadge(row, u.count, 'dc-count' + (u.mentions ? ' mention' : ''));
    }
    (actions || []).forEach(a => {
      row.append(h('button', { type: 'button', class: 'dc-item-x', title: a.title, 'aria-label': a.title, onclick: e => { e.stopPropagation(); a.fn(); } }, icon(a.icon, 14)));
    });
    row.addEventListener('click', onClick);
    row.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } });
    return row;
  }

  function renderRoomList() {
    const list = $('room-list');
    list.textContent = '';
    S.rooms.forEach(room => {
      const canDeleteRoom = room.id !== 'general' && signedIn() && (CURRENT_USER.isAdmin || (room.createdBy && same(room.createdBy, me())));
      list.append(sideItem({
        icon: '#', label: room.name, roomId: room.id, active: room.id === S.room, onClick: () => openRoom(room.id),
        actions: canDeleteRoom ? [{ icon: 'x', title: 'Delete room', fn: () => deleteRoom(room) }] : null
      }));
    });
  }

  function renderFriends() {
    const on = signedIn();
    $('friends-signed-out').classList.toggle('hidden', on);
    $('friends-signed-in').classList.toggle('hidden', !on);
    $('new-room-btn').classList.toggle('hidden', !on);
    if (!on) return;

    const reqBox = $('friend-requests');
    reqBox.textContent = '';
    S.friends.incoming.forEach(u => {
      reqBox.append(h('div', { class: 'dc-req' },
        h('span', { class: 'dc-item-label ' + sealTierClassFor(u), text: u.username }),
        h('button', { type: 'button', class: 'accept', title: 'Accept', onclick: () => friendAction(() => API.acceptFriend(u.username)) }, icon('check', 15, 2.25)),
        h('button', { type: 'button', class: 'decline', title: 'Decline', onclick: () => friendAction(() => API.declineFriend(u.username)) }, icon('x', 15, 2.25))));
    });
    S.friends.outgoing.forEach(u => reqBox.append(h('div', { class: 'dc-req pending' }, h('span', { class: 'dc-item-label', text: u.username + ' — pending' }))));

    const list = $('friend-list');
    list.textContent = '';
    if (!S.friends.friends.length && !S.friends.incoming.length && !S.friends.outgoing.length) {
      list.append(h('p', { class: 'dc-side-note', text: 'No friends yet — add someone by username.' }));
    }
    S.friends.friends.forEach(f => {
      list.append(sideItem({
        icon: '@', label: f.username, roomId: f.dmRoomId, labelClass: sealTierClassFor(f), active: f.dmRoomId === S.room, onClick: () => openRoom(f.dmRoomId),
        actions: [{ icon: 'x', title: 'Remove friend', fn: () => removeFriend(f) }]
      }));
    });
  }

  function renderDirectInvites() {
    const box = $('server-invites');
    box.textContent = '';
    S.directInvites.forEach(inv => {
      box.append(h('div', { class: 'dc-invite-card' },
        h('div', { class: 'dc-invite-from' }, h('b', { text: inv.from }), ' invited you to join'),
        h('div', { class: 'dc-invite-who' }, h('span', { class: 'dc-avatar dc-avatar-sm', style: `background:${inv.server.color};border-radius:10px`, text: initials(inv.server.name) }),
          h('span', { text: inv.server.name })),
        h('div', { class: 'dc-invite-actions' },
          h('button', { type: 'button', class: 'yes', text: 'Join', onclick: () => answerInvite(inv, true) }),
          h('button', { type: 'button', class: 'no', text: 'Ignore', onclick: () => answerInvite(inv, false) }))));
    });
  }
  async function answerInvite(inv, accept) {
    try {
      const out = await API.answerDirectInvite(inv.id, accept);
      await Promise.all([loadDirectInvites(), loadServers()]);
      if (accept && out.server) openRoom(out.server.channels[0].id);
    } catch (err) { toast(err.message || 'That invite is gone.'); await loadDirectInvites(); }
  }

  async function loadRooms() {
    try { S.rooms = await API.getChatRooms(); } catch { return; }
    S.roomsLoadedAt = Date.now();
    renderRoomList(); updateChatHeader(); updateRoomNote();
  }
  async function loadFriends() {
    if (!signedIn()) { S.friends = { friends: [], incoming: [], outgoing: [] }; renderFriends(); renderRailBadge(); return; }
    try { S.friends = await API.getFriends(); } catch { return; }
    renderFriends(); updateChatHeader(); renderRailBadge();
  }
  async function loadDirectInvites() {
    if (!signedIn()) S.directInvites = [];
    else { try { S.directInvites = await API.getDirectInvites(); } catch { return; } }
    renderDirectInvites(); renderRailBadge();
  }
  function renderRailBadge() {
    const homeRooms = new Set(S.rooms.map(r => r.id));
    const waiting = Object.entries(S.unread).reduce((t, [id, u]) => t + (isDm(id) || homeRooms.has(id) ? u.mentions : 0), 0);
    const n = S.directInvites.length + S.friends.incoming.length + waiting;
    const b = $('rail-home-badge');
    b.textContent = n > 99 ? '99+' : String(n);
    b.classList.toggle('hidden', !n);
  }

  function showFriendError(msg) { const el = $('friend-error'); el.textContent = msg; el.classList.toggle('hidden', !msg); }
  async function friendAction(fn) {
    showFriendError('');
    try { await fn(); } catch (err) { showFriendError(err.message); }
    await loadFriends();
  }
  async function removeFriend(f) {
    if (!await confirmModal({ title: 'Remove friend', body: `Remove ${f.username} from your friends? You’ll lose your DM with them.`, confirmText: 'Remove', danger: true })) return;
    await friendAction(() => API.removeFriend(f.username));
  }
  async function deleteRoom(room) {
    if (!await confirmModal({ title: 'Delete room', body: `Delete #${room.name} and all its messages? This can’t be undone.`, confirmText: 'Delete', danger: true })) return;
    try { await API.deleteChatRoom(room.id); await loadRooms(); if (S.room === room.id) openRoom('general'); }
    catch (err) { toast(err.message); }
  }
  $('new-room-btn').addEventListener('click', () => nameModal({
    title: 'Create a room', subtitle: 'Anyone on the site can read and post in a room.', label: 'Room name', placeholder: 'new-room', button: 'Create room', max: 32,
    submit: async name => { const room = await API.createChatRoom(name); await loadRooms(); openRoom(room.id); }
  }));
  $('add-friend-form').addEventListener('submit', async e => {
    e.preventDefault();
    const input = $('add-friend-input'), name = input.value.trim();
    if (!name) return;
    await friendAction(async () => { await API.sendFriendRequest(name); input.value = ''; });
  });

  /* ─────────────────────────────── servers ─────────────────────────────── */

  async function loadServers() {
    if (!signedIn()) { S.servers = []; renderRail(); return; }
    try { S.servers = await API.getServers(); } catch { return; }
    const active = S.servers.find(s => s.id === S.serverId);
    if (S.serverId && !active) { S.serverId = null; S.server = null; }
    else if (active) S.server = Object.assign({}, S.server && S.server.id === active.id ? S.server : {}, active);
    renderRail(); renderServerPane(); updateChatHeader();
  }
  async function loadServerDetail(id) {
    try {
      const detail = await API.getServer(id);
      if (S.serverId !== id) return;
      S.server = detail;
      const i = S.servers.findIndex(s => s.id === id);
      if (i >= 0) S.servers[i] = Object.assign({}, S.servers[i], detail, { members: undefined });
      renderServerPane(); renderMembers(); updateChatHeader();
    } catch { /* removed from it meanwhile — the server-update event handles that */ }
  }

  function renderRail() {
    const list = $('rail-servers');
    list.textContent = '';
    S.servers.forEach(s => {
      const btn = h('button', { type: 'button', class: 'dc-rail-btn has-color' + (s.id === S.serverId ? ' active' : ''), title: s.name, 'aria-label': s.name, text: initials(s.name), style: `--srv-color:${s.color}` });
      btn.addEventListener('click', () => selectServer(s.id));
      const n = s.channels.reduce((t, c) => t + ((S.unread[c.id] || {}).count || 0), 0);
      addBadge(btn, n, 'dc-badge');
      list.append(btn);
    });
    $('rail-home').classList.toggle('active', !S.serverId);
  }

  function selectServer(id) {
    const srv = S.servers.find(s => s.id === id);
    if (!srv) return showHome();
    const want = S.lastChannel[id];
    openRoom(srv.channels.some(c => c.id === want) ? want : srv.channels[0].id);
  }
  function showHome() {
    const last = LS.get('seal-chat-home-room');
    const ok = last && (S.rooms.some(r => r.id === last) || S.friends.friends.some(f => f.dmRoomId === last));
    openRoom(ok ? last : 'general');
  }
  $('rail-home').addEventListener('click', showHome);
  $('rail-add').addEventListener('click', () => { if (!signedIn()) { openAuth(); return; } addServerModal(); });

  function renderServerPane() {
    const srv = S.servers.find(s => s.id === S.serverId);
    $('side-home').classList.toggle('hidden', !!srv);
    $('side-server').classList.toggle('hidden', !srv);
    if (!srv) return;
    $('server-name').textContent = srv.name;
    $('new-channel-btn').classList.toggle('hidden', !srv.isOwner);
    const list = $('channel-list');
    list.textContent = '';
    srv.channels.forEach(c => {
      list.append(sideItem({
        icon: '#', label: c.name, roomId: c.id, active: c.id === S.room, onClick: () => openRoom(c.id),
        actions: srv.isOwner ? [
          { icon: 'pencil', title: 'Rename channel', fn: () => channelModal(srv, c) },
          srv.channels.length > 1 ? { icon: 'trash-2', title: 'Delete channel', fn: () => deleteChannel(srv, c) } : null
        ].filter(Boolean) : null
      }));
    });
  }

  $('server-menu-btn').addEventListener('click', () => {
    const srv = S.servers.find(s => s.id === S.serverId);
    const menu = $('server-menu');
    if (!srv) return;
    if (!menu.classList.contains('hidden')) { menu.classList.add('hidden'); $('server-menu-btn').setAttribute('aria-expanded', 'false'); return; }
    menu.textContent = '';
    const item = (label, iconName, fn, cls) => menu.append(h('button', { type: 'button', role: 'menuitem', class: 'dc-menu-item' + (cls ? ' ' + cls : ''), onclick: () => { menu.classList.add('hidden'); $('server-menu-btn').setAttribute('aria-expanded', 'false'); fn(); } },
      h('span', { text: label }), icon(iconName, 16)));
    item('Invite People', 'user-plus', () => inviteModal(srv), 'accent');
    if (srv.isOwner) {
      item('Server Settings', 'settings', () => settingsModal(srv));
      item('Create Channel', 'plus', () => channelModal(srv));
    }
    menu.append(h('div', { class: 'dc-menu-sep' }));
    if (srv.isOwner) item('Delete Server', 'trash-2', () => deleteServer(srv), 'danger');
    else item('Leave Server', 'log-out', () => leaveServer(srv), 'danger');
    menu.classList.remove('hidden');
    $('server-menu-btn').setAttribute('aria-expanded', 'true');
  });
  $('new-channel-btn').addEventListener('click', () => { const srv = S.servers.find(s => s.id === S.serverId); if (srv) channelModal(srv); });
  $('head-invite').addEventListener('click', () => { const srv = currentServer(); if (srv) inviteModal(srv); });

  async function leaveServer(srv) {
    if (!await confirmModal({ title: `Leave ${srv.name}`, body: `Are you sure you want to leave ${srv.name}? You won’t be able to rejoin unless you’re invited again.`, confirmText: 'Leave Server', danger: true })) return;
    try { await API.leaveServer(srv.id); await loadServers(); showHome(); } catch (err) { toast(err.message); }
  }
  async function deleteServer(srv) {
    if (!await confirmModal({ title: `Delete ${srv.name}`, body: `Are you sure you want to delete ${srv.name}? Every channel and message in it will be gone for good. This can’t be undone.`, confirmText: 'Delete Server', danger: true })) return;
    try { await API.deleteServer(srv.id); await loadServers(); showHome(); } catch (err) { toast(err.message); }
  }
  async function deleteChannel(srv, ch) {
    if (!await confirmModal({ title: 'Delete channel', body: `Delete #${ch.name} and all its messages? This can’t be undone.`, confirmText: 'Delete Channel', danger: true })) return;
    try { await API.deleteChannel(srv.id, ch.id); await loadServers(); if (S.room === ch.id) { const s = S.servers.find(x => x.id === srv.id); if (s) openRoom(s.channels[0].id); } }
    catch (err) { toast(err.message); }
  }

  // Live changes pushed from the server: someone joined, a channel was added, we were removed…
  let refreshTimer = null;
  function onServerUpdate(raw) {
    let d; try { d = JSON.parse(raw); } catch { return; }
    const wasIn = d.serverId === S.serverId;
    if (d.kind === 'deleted' || d.kind === 'left' || d.kind === 'removed') {
      const name = (S.servers.find(s => s.id === d.serverId) || {}).name || d.name || 'that server';
      if (d.kind === 'deleted') toast(`${name} was deleted.`);
      if (d.kind === 'removed') toast(d.banned ? `You were banned from ${name}.` : `You were removed from ${name}.`);
      loadServers().then(() => { if (wasIn) showHome(); });
      return;
    }
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(async () => {
      await loadServers();
      if (S.serverId) {
        const srv = S.servers.find(s => s.id === S.serverId);
        if (srv && !srv.channels.some(c => c.id === S.room)) return openRoom(srv.channels[0].id);
        loadServerDetail(S.serverId);
      }
    }, 150);
  }
  function onServerInvite(raw) {
    let d; try { d = JSON.parse(raw); } catch { return; }
    toast(`${d.from} invited you to join ${d.serverName}.`);
    loadDirectInvites();
  }

  /* ───────────────────────────── member list ───────────────────────────── */

  function memberRow(m, opts) {
    opts = opts || {};
    const row = h('button', { type: 'button', class: 'dc-mem' + (opts.offline ? ' offline' : '') });
    const av = avatarFor(m);
    if (opts.presence !== undefined) av.append(h('span', { class: 'presence' + (opts.presence ? ' on' : '') }));
    row.append(av, h('span', { class: 'dc-mem-name ' + sealTierClassFor(m), text: m.username }));
    if (m.isOwner) row.append(h('span', { class: 'dc-mem-crown', title: 'Server owner' }, icon('crown', 16)));
    row.addEventListener('click', e => { e.stopPropagation(); openMemberPop(row, m); });
    return row;
  }
  function renderMembers() {
    const box = $('member-list');
    box.textContent = '';
    const srv = currentServer();
    if (srv && S.server && S.server.id === srv.id && Array.isArray(S.server.members)) {
      const members = S.server.members.slice().sort((a, b) => (b.isOwner - a.isOwner) || a.username.localeCompare(b.username));
      const on = members.filter(m => m.online), off = members.filter(m => !m.online);
      if (on.length) { box.append(h('div', { class: 'dc-mem-cat', text: `Online — ${on.length}` })); on.forEach(m => box.append(memberRow(m, { presence: true }))); }
      if (off.length) { box.append(h('div', { class: 'dc-mem-cat', text: `Offline — ${off.length}` })); off.forEach(m => box.append(memberRow(m, { presence: false, offline: true }))); }
    } else if (srv) {
      box.append(h('div', { class: 'dc-mem-empty', text: 'Loading members…' }));
    } else if (isDm(S.room)) {
      const friend = currentDmFriend();
      box.append(h('div', { class: 'dc-mem-cat', text: 'In this conversation' }));
      if (signedIn()) box.append(memberRow(Object.assign({}, CURRENT_USER, { username: me() })));
      if (friend) box.append(memberRow(friend));
    } else {
      box.append(h('div', { class: 'dc-mem-cat', text: `Online — ${S.onlineHome.length}` }));
      S.onlineHome.forEach(name => box.append(memberRow({ username: name }, { presence: true })));
      if (!S.onlineHome.length) box.append(h('div', { class: 'dc-mem-empty', text: 'Nobody else is online right now.' }));
    }
  }
  async function loadOnlineHome() {
    try { S.onlineHome = await API.onlineUsers(); } catch { S.onlineHome = []; }
    if (!currentServer()) renderMembers();
  }

  function openMemberPop(anchor, m) {
    const root = $('dc-popover-root');
    root.textContent = '';
    const srv = currentServer();
    const friend = S.friends.friends.find(f => same(f.username, m.username));
    const actions = h('div', { class: 'dc-pop-actions' }, h('a', { href: `profile.html?u=${encodeURIComponent(m.username)}`, text: 'View profile' }));
    if (friend && friend.dmRoomId !== S.room) actions.append(h('button', { type: 'button', text: 'Message', onclick: () => { root.textContent = ''; openRoom(friend.dmRoomId); } }));
    if (signedIn() && !same(m.username, me()) && !friend && !S.friends.outgoing.some(f => same(f.username, m.username))) {
      actions.append(h('button', { type: 'button', text: 'Add friend', onclick: async () => { root.textContent = ''; await friendAction(() => API.sendFriendRequest(m.username)); toast('Friend request sent.'); } }));
    }
    if (srv && srv.isOwner && !same(m.username, me()) && !m.isOwner && S.server && S.server.members) {
      actions.append(
        h('button', { type: 'button', text: 'Make server owner', onclick: async () => {
          root.textContent = '';
          if (!await confirmModal({ title: 'Transfer ownership', body: `Make ${m.username} the owner of ${srv.name}? You’ll lose the owner powers.`, confirmText: 'Transfer', danger: true })) return;
          try { await API.transferServer(srv.id, m.username); await loadServers(); loadServerDetail(srv.id); } catch (err) { toast(err.message); }
        } }),
        h('button', { type: 'button', class: 'danger', text: `Kick ${m.username}`, onclick: async () => {
          root.textContent = '';
          if (!await confirmModal({ title: `Kick ${m.username}`, body: `${m.username} will be removed from the server but can rejoin with a new invite.`, confirmText: 'Kick', danger: true })) return;
          try { await API.kickMember(srv.id, m.username, false); loadServerDetail(srv.id); } catch (err) { toast(err.message); }
        } }),
        h('button', { type: 'button', class: 'danger', text: `Ban ${m.username}`, onclick: async () => {
          root.textContent = '';
          if (!await confirmModal({ title: `Ban ${m.username}`, body: `${m.username} will be removed and can’t rejoin until you unban them in Server Settings.`, confirmText: 'Ban', danger: true })) return;
          try { await API.kickMember(srv.id, m.username, true); loadServerDetail(srv.id); } catch (err) { toast(err.message); }
        } }));
    }
    const pop = h('div', { class: 'dc-pop' },
      h('div', { class: 'dc-pop-cover', style: `background:${m.avatarColor || colorFor(m.username)}` }),
      h('div', { class: 'dc-pop-body' }, avatarFor(m),
        h('div', { class: 'dc-pop-name ' + sealTierClassFor(m), text: m.username }),
        h('div', { class: 'dc-pop-sub', text: m.isOwner ? 'Server owner' : (m.title || (m.joinedAt ? 'Joined ' + new Date(m.joinedAt).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' }) : '')) }),
        actions));
    root.append(pop);
    const r = anchor.getBoundingClientRect();
    const w = 240, hgt = pop.offsetHeight;
    pop.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left - w - 8 >= 8 ? r.left - w - 8 : r.right + 8)) + 'px';
    pop.style.top = Math.max((document.querySelector('.site-header')?.getBoundingClientRect().bottom || 0) + 8, Math.min(window.innerHeight - hgt - 8, r.top)) + 'px';
    window.SealGenie.open(pop, r);
  }

  /* ───────────────────────────────── modals ───────────────────────────────── */

  // A one-field "name it" dialog, used for rooms, channels and server creation/rename.
  function nameModal({ title, subtitle, label, placeholder, button, value, max, submit, hint, transform }) {
    const m = makeModal({ title, subtitle, footEnd: true });
    const input = h('input', { type: 'text', maxlength: String(max || 40), placeholder: placeholder || '', autocomplete: 'off' });
    input.value = value || '';
    const err = errLine();
    const go = h('button', { type: 'submit', class: 'dc-btn primary', text: button || 'Save' });
    const form = h('form', { class: 'dc-field' }, h('label', { class: 'dc-label', text: label || 'Name' }), input, hint ? h('p', { class: 'dc-hint', text: hint }) : null, err);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const v = input.value.trim();
      if (!v) { showErr(err, 'Please enter a name.'); return; }
      go.disabled = true; showErr(err, '');
      try { await submit(v); m.close(); } catch (ex) { showErr(err, ex.message || 'Something went wrong.'); go.disabled = false; }
    });
    if (transform) input.addEventListener('input', () => { const pos = input.selectionStart; const t = transform(input.value); if (t !== input.value) { input.value = t; try { input.setSelectionRange(pos, pos); } catch { /* ignore */ } } });
    m.body.append(form);
    m.foot.append(h('button', { type: 'button', class: 'dc-btn link', text: 'Cancel', onclick: () => m.close() }), h('button', { type: 'button', class: 'dc-btn primary', text: button || 'Save', onclick: () => form.requestSubmit() }));
    go.remove();
    input.focus(); input.select();
    return m;
  }

  function addServerModal() {
    const m = makeModal({ title: 'Create or join a server', subtitle: 'A server is your own space to talk with friends, with channels you control.', foot: false });
    const choice = (iconName, cls, title, sub, fn) => h('button', { type: 'button', class: 'dc-choice', onclick: () => { m.close(); fn(); } },
      h('span', { class: 'dc-choice-ic ' + cls }, icon(iconName, 22)),
      h('span', {}, h('b', { text: title }), h('span', { class: 'sub', text: sub })),
      h('span', { class: 'go' }, icon('arrow-right', 18)));
    m.body.append(
      choice('plus', '', 'Create My Own', 'Make a server, add channels, invite people.', createServerModal),
      h('div', { class: 'dc-or', text: 'Have an invite already?' }),
      choice('link', 'green', 'Join a Server', 'Paste an invite link or code.', () => joinModal()));
  }

  function createServerModal() {
    nameModal({
      title: 'Customize your server', subtitle: 'Give your new server a name. You can change it later.', label: 'Server name', button: 'Create', max: 40,
      value: `${me()}’s server`,
      submit: async name => { const s = await API.createServer(name); await loadServers(); openRoom(s.channels[0].id); inviteModalSoon(s.id); }
    });
  }
  function inviteModalSoon(id) { setTimeout(() => { const s = S.servers.find(x => x.id === id); if (s) inviteModal(s); }, 350); }

  function parseInviteCode(raw) {
    raw = String(raw || '').trim();
    if (!raw) return '';
    try {
      const u = new URL(raw);
      const q = u.searchParams.get('invite');
      if (q) return q;
      const m = u.pathname.match(/\/invite\/([A-Za-z0-9]+)\/?$/);
      if (m) return m[1];
    } catch { /* not a URL — maybe a bare code */ }
    const m = raw.match(/([A-Za-z0-9]{6,16})\s*$/);
    return m ? m[1] : raw;
  }

  // Step 1: paste a link. Step 2 (or straight from an ?invite= link): see the server, then accept.
  function joinModal(prefill) {
    const m = makeModal({ title: 'Join a server', subtitle: 'Enter an invite below to join an existing server.', footEnd: true });
    const input = h('input', { type: 'text', placeholder: location.origin + '/chat.html?invite=hTKzmak3', autocomplete: 'off' });
    input.value = prefill || '';
    const err = errLine();
    const form = h('form', { class: 'dc-field' }, h('label', { class: 'dc-label', text: 'Invite link or code' }), input, err);
    form.addEventListener('submit', e => { e.preventDefault(); const code = parseInviteCode(input.value); if (!code) return showErr(err, 'Paste an invite link or code first.'); m.close(); invitePreviewModal(code); });
    m.body.append(form);
    m.foot.append(h('button', { type: 'button', class: 'dc-btn link', text: 'Back', onclick: () => { m.close(); addServerModal(); } }),
      h('button', { type: 'button', class: 'dc-btn primary', text: 'Join Server', onclick: () => form.requestSubmit() }));
    input.focus();
  }

  async function invitePreviewModal(code) {
    const m = makeModal({ title: 'You’ve been invited', footEnd: true });
    m.body.append(h('p', { class: 'dc-hint', text: 'Checking invite…' }));
    let info;
    try { info = await API.previewInvite(code); }
    catch (err) {
      m.head.querySelector('h2').textContent = 'Invite invalid';
      m.body.textContent = '';
      m.body.append(h('p', { text: err.message || 'That invite is invalid or has expired.' }), h('p', { class: 'dc-hint', text: 'Ask the person who sent it for a new one.' }));
      m.foot.append(h('button', { type: 'button', class: 'dc-btn primary', text: 'Continue', onclick: () => m.close() }));
      return;
    }
    m.head.querySelector('h2').textContent = info.alreadyIn ? 'You’re already in this server' : `${info.invitedBy} invited you to join`;
    m.body.textContent = '';
    m.body.append(h('div', { class: 'dc-previewcard' },
      h('span', { class: 'dc-avatar', style: `background:${info.server.color}`, text: initials(info.server.name) }),
      h('div', {}, h('b', { text: info.server.name }), h('span', { text: `${info.server.memberCount} member${info.server.memberCount === 1 ? '' : 's'}` }))));
    const err = errLine();
    m.body.append(err);
    const joinBtn = h('button', { type: 'button', class: 'dc-btn primary' });
    if (info.banned) { showErr(err, 'You’re banned from this server.'); joinBtn.remove(); }
    else if (!signedIn()) { joinBtn.textContent = 'Sign in to join'; joinBtn.addEventListener('click', () => { S.pendingInvite = code; m.close(); openAuth(); }); }
    else if (info.alreadyIn) { joinBtn.textContent = 'Open server'; joinBtn.addEventListener('click', async () => { m.close(); await loadServers(); const s = S.servers.find(x => x.id === info.server.id); if (s) selectServer(s.id); }); }
    else {
      joinBtn.textContent = 'Accept Invite';
      joinBtn.addEventListener('click', async () => {
        joinBtn.disabled = true; showErr(err, '');
        try { const out = await API.acceptInvite(code); await loadServers(); m.close(); openRoom(out.server.channels[0].id); }
        catch (ex) { showErr(err, ex.message || 'Couldn’t join.'); joinBtn.disabled = false; }
      });
    }
    m.foot.append(h('button', { type: 'button', class: 'dc-btn link', text: 'No thanks', onclick: () => m.close() }));
    if (joinBtn.isConnected !== false && joinBtn.parentNode !== null || !info.banned) m.foot.append(joinBtn);
    joinBtn.focus();
  }

  const EXPIRY_OPTIONS = [[1800, '30 minutes'], [3600, '1 hour'], [21600, '6 hours'], [43200, '12 hours'], [86400, '1 day'], [604800, '7 days'], [2592000, '30 days'], [0, 'Never']];
  const USES_OPTIONS = [[0, 'No limit'], [1, '1 use'], [5, '5 uses'], [10, '10 uses'], [25, '25 uses'], [50, '50 uses'], [100, '100 uses']];
  function inviteUrl(code) { return new URL('chat.html?invite=' + encodeURIComponent(code), location.href).href; }
  function describeInvite(i) {
    let when = 'never expires';
    if (i.expiresAt) {
      const mins = Math.max(1, Math.round((i.expiresAt - Date.now()) / 60000));
      when = mins < 90 ? `expires in ${mins} min` : mins < 60 * 36 ? `expires in ${Math.round(mins / 60)} h` : `expires in ${Math.round(mins / 1440)} days`;
    }
    return `${when} · ${i.maxUses ? `${i.uses}/${i.maxUses} uses` : `${i.uses} use${i.uses === 1 ? '' : 's'}`}`;
  }

  async function inviteModal(srv) {
    const m = makeModal({ title: `Invite people to ${srv.name}`, subtitle: 'Send an invite straight to someone, or share a link.', wide: true, left: true, footEnd: true });
    let detail = S.server && S.server.id === srv.id && S.server.members ? S.server : null;
    if (!detail) { try { detail = await API.getServer(srv.id); } catch { /* fall back to what we have */ } }
    const memberNames = new Set(((detail && detail.members) || []).map(x => x.username.toLowerCase()));

    // — direct invite by username —
    const userIn = h('input', { type: 'text', placeholder: 'Type a username', maxlength: '32', autocomplete: 'off' });
    const sendBtn = h('button', { type: 'submit', class: 'dc-btn primary', text: 'Send Invite' });
    const dmsg = h('p', { class: 'dc-err hidden' });
    const say = (text, ok) => { dmsg.className = ok ? 'dc-ok' : 'dc-err'; dmsg.textContent = text; dmsg.classList.toggle('hidden', !text); };
    const direct = h('form', { class: 'dc-field' }, h('label', { class: 'dc-label', text: 'Invite someone by username' }),
      h('div', { class: 'dc-copyrow' }, userIn, sendBtn), dmsg);
    async function sendTo(name, btn) {
      if (btn) btn.disabled = true;
      say('');
      try { const r = await API.inviteUserToServer(srv.id, name); say(`Invite sent to ${r.to}.`, true); userIn.value = ''; if (btn) btn.textContent = 'Sent'; }
      catch (ex) { say(ex.message || 'Couldn’t send that invite.'); if (btn) btn.disabled = false; }
    }
    direct.addEventListener('submit', e => { e.preventDefault(); const n = userIn.value.trim(); if (n) sendTo(n); });
    m.body.append(direct);

    // — friends who aren't in yet —
    const candidates = S.friends.friends.filter(f => !memberNames.has(f.username.toLowerCase())).slice(0, 8);
    if (candidates.length) {
      const box = h('div', { class: 'dc-linklist' });
      candidates.forEach(f => {
        const b = h('button', { type: 'button', class: 'dc-btn green small', text: 'Invite' });
        b.addEventListener('click', () => sendTo(f.username, b));
        box.append(h('div', { class: 'dc-linkrow' }, avatarFor(f, 'dc-avatar-sm'), h('span', { class: 'meta', style: 'color:var(--dc-text)', text: f.username }), b));
      });
      m.body.append(h('div', { class: 'dc-field' }, h('div', { class: 'dc-label', text: 'Friends' }), box));
    }

    // — invite link —
    const linkIn = h('input', { type: 'text', readonly: 'readonly', placeholder: 'No link yet — make one below' });
    const copyBtn = h('button', { type: 'button', class: 'dc-btn primary', text: 'Copy' });
    copyBtn.addEventListener('click', async () => {
      if (!linkIn.value) return;
      linkIn.select();
      copyBtn.textContent = (await copyText(linkIn.value)) ? 'Copied!' : 'Press Ctrl+C';
      setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1800);
    });
    linkIn.addEventListener('focus', () => linkIn.select());
    const expSel = h('select', {}, EXPIRY_OPTIONS.map(([v, l]) => h('option', { value: String(v), text: l, selected: v === 604800 ? true : null })));
    const useSel = h('select', {}, USES_OPTIONS.map(([v, l]) => h('option', { value: String(v), text: l })));
    const genBtn = h('button', { type: 'button', class: 'dc-btn secondary small', text: 'Generate a new link' });
    const lmsg = errLine();
    const links = h('div', { class: 'dc-linklist' });

    async function refreshLinks() {
      let list = [];
      try { list = await API.getServerInvites(srv.id); } catch { /* ignore */ }
      list.sort((a, b) => b.createdAt - a.createdAt);
      links.textContent = '';
      if (list.length && !linkIn.value) linkIn.value = inviteUrl(list[0].code);
      list.forEach(i => {
        links.append(h('div', { class: 'dc-linkrow' },
          h('code', { text: i.code }), h('span', { class: 'meta', text: describeInvite(i) + (i.createdBy ? ' · by ' + i.createdBy : '') }),
          h('button', { type: 'button', title: 'Show this link', 'aria-label': 'Show this link', onclick: () => { linkIn.value = inviteUrl(i.code); linkIn.select(); } }, icon('link', 15)),
          h('button', { type: 'button', class: 'del', title: 'Delete this link', 'aria-label': 'Delete this link', onclick: async () => {
            try { await API.deleteServerInvite(srv.id, i.code); if (linkIn.value === inviteUrl(i.code)) linkIn.value = ''; refreshLinks(); } catch (ex) { showErr(lmsg, ex.message); }
          } }, icon('trash-2', 15))));
      });
      links.classList.toggle('hidden', !list.length);
    }
    genBtn.addEventListener('click', async () => {
      genBtn.disabled = true; showErr(lmsg, '');
      try {
        const inv = await API.createServerInvite(srv.id, { expiresIn: Number(expSel.value), maxUses: Number(useSel.value) });
        linkIn.value = inviteUrl(inv.code); linkIn.select();
        await refreshLinks();
      } catch (ex) { showErr(lmsg, ex.message || 'Couldn’t make a link.'); }
      genBtn.disabled = false;
    });
    m.body.append(h('div', { class: 'dc-field' }, h('label', { class: 'dc-label', text: 'Or send a server invite link' }),
      h('div', { class: 'dc-copyrow' }, linkIn, copyBtn)));
    m.body.append(h('div', { class: 'dc-two' },
      h('div', { class: 'dc-field' }, h('label', { class: 'dc-label', text: 'Expire after' }), expSel),
      h('div', { class: 'dc-field' }, h('label', { class: 'dc-label', text: 'Max uses' }), useSel)),
      h('div', {}, genBtn), lmsg, links,
      h('p', { class: 'dc-hint', text: 'Anyone with a link who has a Severe account can join until it expires or runs out.' }));
    m.foot.append(h('button', { type: 'button', class: 'dc-btn primary', text: 'Done', onclick: () => m.close() }));
    userIn.focus();
    refreshLinks();
  }

  function channelModal(srv, existing) {
    nameModal({
      title: existing ? 'Rename channel' : 'Create channel', subtitle: existing ? '#' + existing.name : `in ${srv.name} — text channel`, label: 'Channel name', placeholder: 'new-channel',
      button: existing ? 'Save' : 'Create Channel', max: 32, value: existing ? existing.name : '', hint: 'Lowercase letters, numbers and dashes. Spaces turn into dashes.',
      transform: v => v.toLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, ''),
      submit: async name => {
        if (existing) { await API.renameChannel(srv.id, existing.id, name); await loadServers(); }
        else { const c = await API.createChannel(srv.id, name); await loadServers(); openRoom(c.id); }
      }
    });
  }

  async function settingsModal(srv) {
    const m = makeModal({ title: 'Server settings', subtitle: srv.name, wide: true, left: true, footEnd: true });
    const nameIn = h('input', { type: 'text', maxlength: '40', autocomplete: 'off' });
    nameIn.value = srv.name;
    const nmsg = errLine();
    const save = h('button', { type: 'submit', class: 'dc-btn primary', text: 'Save' });
    const nameForm = h('form', { class: 'dc-field' }, h('label', { class: 'dc-label', text: 'Server name' }), h('div', { class: 'dc-copyrow' }, nameIn, save), nmsg);
    nameForm.addEventListener('submit', async e => {
      e.preventDefault(); showErr(nmsg, '');
      try { await API.renameServer(srv.id, nameIn.value.trim()); await loadServers(); m.head.querySelector('p').textContent = nameIn.value.trim(); save.textContent = 'Saved'; setTimeout(() => { save.textContent = 'Save'; }, 1500); }
      catch (ex) { showErr(nmsg, ex.message); }
    });
    const bansBox = h('div', { class: 'dc-linklist' });
    async function loadBans() {
      let bans = [];
      try { bans = await API.getServerBans(srv.id); } catch { /* ignore */ }
      bansBox.textContent = '';
      if (!bans.length) bansBox.append(h('p', { class: 'dc-hint', text: 'Nobody is banned.' }));
      bans.forEach(u => bansBox.append(h('div', { class: 'dc-banned' }, h('span', { text: u }),
        h('button', { type: 'button', class: 'dc-btn secondary small', text: 'Unban', onclick: async () => { try { await API.unbanMember(srv.id, u); } catch (ex) { toast(ex.message); } loadBans(); } }))));
    }
    m.body.append(nameForm,
      h('div', { class: 'dc-field' }, h('div', { class: 'dc-section-title', text: 'Bans' }), bansBox),
      h('div', { class: 'dc-field' }, h('div', { class: 'dc-section-title', text: 'Danger zone' }),
        h('div', {}, h('button', { type: 'button', class: 'dc-btn danger', text: 'Delete Server', onclick: () => { m.close(); deleteServer(srv); } })),
        h('p', { class: 'dc-hint', text: 'To hand the server to someone else, click their name in the member list and choose “Make server owner”.' })));
    m.foot.append(h('button', { type: 'button', class: 'dc-btn primary', text: 'Done', onclick: () => m.close() }));
    loadBans();
  }

  /* ───────────────────────────── GIF picker ───────────────────────────── */

  let GIF_ENABLED = null, GIF_QUERY = '', GIF_NEXT = null, GIF_BUSY = false, GIF_REQ = 0, GIF_TIMER = null;
  async function initGifPicker(on) {
    if (GIF_ENABLED === null) {
      try {
        const st = await API.gifStatus();
        GIF_ENABLED = !!st.enabled;
        $('gif-credit').textContent = st.provider === 'giphy' ? 'Powered by GIPHY' : st.provider === 'tenor' ? 'Powered by Tenor' : '';
      } catch { GIF_ENABLED = false; }
    }
    const show = !!(on && GIF_ENABLED);
    $('chat-gif-btn').classList.toggle('hidden', !show);
    if (!show) closeGifPicker();
  }
  function closeGifPicker() { $('gif-picker').classList.add('hidden'); }
  function openGifPicker() { $('gif-picker').classList.remove('hidden'); $('gif-search').focus(); if (!$('gif-grid').children.length) loadGifs(true); }
  async function loadGifs(reset) {
    if (GIF_BUSY && !reset) return;
    const req = ++GIF_REQ;
    GIF_BUSY = true;
    if (reset) { $('gif-grid').textContent = ''; GIF_NEXT = null; $('gif-grid-wrap').scrollTop = 0; }
    $('gif-status').textContent = 'Loading…';
    try {
      const out = await API.gifSearch(GIF_QUERY, reset ? '' : GIF_NEXT);
      if (req !== GIF_REQ) return;
      out.results.forEach(g => {
        const im = h('img', { src: g.preview, alt: g.title || 'GIF', loading: 'lazy', referrerpolicy: 'no-referrer' });
        if (g.w && g.h) im.style.aspectRatio = g.w + ' / ' + g.h;
        $('gif-grid').append(h('button', { type: 'button', class: 'gif-item', title: g.title || 'GIF', onclick: () => sendGif(g.url) }, im));
      });
      GIF_NEXT = out.next;
      $('gif-status').textContent = $('gif-grid').children.length ? (GIF_NEXT ? '' : 'That’s everything.') : 'No GIFs found.';
    } catch (err) {
      if (req === GIF_REQ) $('gif-status').textContent = err.message || 'Couldn’t load GIFs.';
    } finally { if (req === GIF_REQ) GIF_BUSY = false; }
  }
  async function sendGif(url) {
    $('chat-error').classList.add('hidden');
    try { await API.chatSend(url, S.room); } catch (err) { showChatError(err.message); }
    closeGifPicker();
  }
  $('chat-gif-btn').addEventListener('click', () => { if ($('gif-picker').classList.contains('hidden')) openGifPicker(); else closeGifPicker(); });
  $('gif-search').addEventListener('input', e => { clearTimeout(GIF_TIMER); GIF_TIMER = setTimeout(() => { GIF_QUERY = e.target.value.trim(); loadGifs(true); }, 350); });
  $('gif-grid-wrap').addEventListener('scroll', e => { const el = e.target; if (GIF_NEXT && !GIF_BUSY && el.scrollTop + el.clientHeight >= el.scrollHeight - 80) loadGifs(false); });

  /* ───────────────────── image / GIF attachments (Image Perms) ───────────────────── */

  const MAX_CHAT_IMAGE_BYTES = 8 * 1024 * 1024;
  const CHAT_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
  let PENDING_IMAGE = null, PENDING_IMAGE_URL = null;
  function clearPendingImage() {
    PENDING_IMAGE = null;
    if (PENDING_IMAGE_URL) URL.revokeObjectURL(PENDING_IMAGE_URL);
    PENDING_IMAGE_URL = null;
    $('chat-image-input').value = '';
    $('chat-attach-preview').classList.add('hidden');
    syncComposerShape();
  }
  function setPendingImage(file) {
    if (!file) return;
    if (!CHAT_IMAGE_TYPES.includes(file.type)) return showChatError('Please choose a PNG, JPG, GIF, or WEBP image.');
    if (file.size > MAX_CHAT_IMAGE_BYTES) return showChatError('Images are limited to 8MB.');
    $('chat-error').classList.add('hidden');
    clearPendingImage();
    PENDING_IMAGE = file;
    PENDING_IMAGE_URL = URL.createObjectURL(file);
    $('chat-attach-thumb').src = PENDING_IMAGE_URL;
    $('chat-attach-name').textContent = file.name;
    $('chat-attach-preview').classList.remove('hidden');
    syncComposerShape();
  }
  $('chat-attach').addEventListener('click', () => $('chat-image-input').click());
  $('chat-image-input').addEventListener('change', e => setPendingImage(e.target.files[0]));
  $('chat-attach-clear').addEventListener('click', clearPendingImage);
  $('chat-input').addEventListener('paste', e => {
    if ($('chat-attach').classList.contains('hidden')) return;
    const item = Array.from((e.clipboardData && e.clipboardData.items) || []).find(i => i.kind === 'file' && CHAT_IMAGE_TYPES.includes(i.type));
    if (item) { e.preventDefault(); setPendingImage(item.getAsFile()); }
  });

  $('chat-form').addEventListener('submit', async e => {
    e.preventDefault();
    const input = $('chat-input'), text = input.value.trim();
    if (!text && !PENDING_IMAGE) return;
    $('chat-error').classList.add('hidden');
    hideMentionAutocomplete();
    const sendBtn = $('chat-send');
    sendBtn.disabled = true;
    try {
      let imageUrl = null;
      if (PENDING_IMAGE) imageUrl = await API.chatUploadImage(PENDING_IMAGE);
      await API.chatSend(text, S.room, imageUrl, REPLY_TO && REPLY_TO.id);
      input.value = '';
      clearPendingImage();
      clearReply();
    } catch (err) { showChatError(err.message); }
    finally { sendBtn.disabled = !S.enabled || roomFrozenForMe(); input.focus(); }
  });

  /* ─────────────────────────── typing indicators ─────────────────────────── */

  const TYPING_SEND_EVERY_MS = 3000, TYPING_EXPIRE_MS = 5000;
  const typingUsers = new Map(); // lowercase username -> { name, timer }
  let typingSentAt = 0, typingSentRoom = null;

  function renderTypingLine() {
    const line = $('typing-line'), text = $('typing-text');
    const names = Array.from(typingUsers.values()).map(t => t.name);
    if (!names.length) { line.classList.add('idle'); return; } // keep the text so it can fade out
    text.textContent = '';
    const bold = n => h('strong', { text: n });
    const plain = t => document.createTextNode(t);
    if (names.length === 1) text.append(bold(names[0]), plain(' is typing…'));
    else if (names.length === 2) text.append(bold(names[0]), plain(' and '), bold(names[1]), plain(' are typing…'));
    else if (names.length === 3) text.append(bold(names[0]), plain(', '), bold(names[1]), plain(' and '), bold(names[2]), plain(' are typing…'));
    else text.append(plain('Several people are typing…'));
    line.classList.remove('idle');
  }
  function setTypingUser(username, typing) {
    if (!username) return;
    const key = username.toLowerCase();
    if (key === meLower()) return;
    const existing = typingUsers.get(key);
    if (existing) clearTimeout(existing.timer);
    if (!typing) { typingUsers.delete(key); renderTypingLine(); return; }
    typingUsers.set(key, { name: username, timer: setTimeout(() => { typingUsers.delete(key); renderTypingLine(); }, TYPING_EXPIRE_MS) });
    renderTypingLine();
  }
  function clearTypingUsers() { typingUsers.forEach(t => clearTimeout(t.timer)); typingUsers.clear(); renderTypingLine(); }
  function stopMyTyping() {
    if (typingSentRoom) API.chatTyping(typingSentRoom, false).catch(() => {});
    typingSentRoom = null; typingSentAt = 0;
  }
  $('chat-input').addEventListener('input', () => {
    if (!meLower()) return;
    if (!$('chat-input').value.trim()) { stopMyTyping(); return; }
    const now = Date.now();
    if (typingSentRoom === S.room && now - typingSentAt < TYPING_SEND_EVERY_MS) return;
    typingSentAt = now; typingSentRoom = S.room;
    API.chatTyping(S.room, true).catch(() => {});
  });
  $('chat-form').addEventListener('submit', () => { typingSentRoom = null; typingSentAt = 0; });
  $('chat-input').addEventListener('blur', () => { if (!$('chat-input').value.trim()) stopMyTyping(); });
  window.addEventListener('pagehide', () => {
    if (typingSentRoom) { try { navigator.sendBeacon('/api/chat/typing', new Blob([JSON.stringify({ room: typingSentRoom, typing: false })], { type: 'application/json' })); } catch { /* ignore */ } }
  });

  /* ─────────────────────────── @mention autocomplete ─────────────────────────── */

  // Inside a server we suggest its members (only they can be mentioned there); elsewhere, people who are online.
  let mentionCandidates = [], mentionIndex = 0;
  async function mentionPool() {
    const srv = currentServer();
    if (srv) return S.server && S.server.id === srv.id && S.server.members ? S.server.members.map(m => m.username) : [];
    if (isDm(S.room)) return [];
    return API.onlineUsers();
  }
  $('chat-input').addEventListener('input', async () => {
    const input = $('chat-input');
    const match = input.value.slice(0, input.selectionStart).match(/(?:^|\s)@([a-zA-Z0-9_]{0,32})$/);
    if (!match) { hideMentionAutocomplete(); return; }
    const query = match[1].toLowerCase();
    try {
      const pool = await mentionPool();
      mentionCandidates = pool.filter(u => !same(u, me()) && u.toLowerCase().startsWith(query)).slice(0, 8);
      mentionIndex = 0;
      if (!mentionCandidates.length) { hideMentionAutocomplete(); return; }
      showMentionAutocomplete();
    } catch { hideMentionAutocomplete(); }
  });
  $('chat-input').addEventListener('keydown', e => {
    const open = !$('mention-autocomplete').classList.contains('hidden');
    if (e.key === 'Escape') { hideMentionAutocomplete(); return; }
    if (!open) {
      if (e.key === 'ArrowUp' && !$('chat-input').value && signedIn()) { // Up arrow in an empty box edits your last message, like Discord
        const mine = [...$('chat-messages').querySelectorAll('.dc-msg')].reverse().find(r => same(r.dataset.username, me()));
        const m = mine && MESSAGES.get(mine.dataset.id);
        if (m && Date.now() - m.ts < 15 * 60 * 1000) { e.preventDefault(); startEdit(m, mine); }
      }
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      mentionIndex = (mentionIndex + (e.key === 'ArrowDown' ? 1 : -1) + mentionCandidates.length) % mentionCandidates.length;
      showMentionAutocomplete();
    } else if (e.key === 'Tab' || e.key === 'Enter') { e.preventDefault(); insertMention(mentionCandidates[mentionIndex]); }
  });
  document.addEventListener('click', e => { if (e.target !== $('chat-input') && !$('mention-autocomplete').contains(e.target)) hideMentionAutocomplete(); });
  function showMentionAutocomplete() {
    const dd = $('mention-autocomplete');
    dd.textContent = '';
    mentionCandidates.forEach((u, i) => dd.append(h('div', { class: 'mention-option' + (i === mentionIndex ? ' on' : ''), text: u, onmousedown: e => { e.preventDefault(); insertMention(u); } })));
    dd.classList.remove('hidden');
  }
  function hideMentionAutocomplete() { $('mention-autocomplete').classList.add('hidden'); }
  function insertMention(username) {
    const input = $('chat-input'), cursor = input.selectionStart;
    const before = input.value.slice(0, cursor).replace(/(?:^|\s)@([a-zA-Z0-9_]{0,32})$/, m => (m[0] === ' ' ? ' ' : '') + `@${username} `);
    input.value = before + input.value.slice(cursor);
    hideMentionAutocomplete();
    input.focus();
    input.setSelectionRange(before.length, before.length);
  }

  /* ───────────────────────── signed-in strip + startup ───────────────────────── */

  function renderUserbar() {
    const bar = $('dc-userbar');
    bar.classList.toggle('hidden', !signedIn());
    if (!signedIn()) return;
    const slot = $('userbar-avatar');
    slot.textContent = '';
    slot.append(avatarFor(Object.assign({}, CURRENT_USER, { username: me() }), 'dc-avatar-sm'));
    $('userbar-name').textContent = me();
    $('userbar-link').href = 'profile.html?u=' + encodeURIComponent(me());
  }

  function renderAll() {
    renderRail(); renderRoomList(); renderFriends(); renderDirectInvites(); renderServerPane(); renderMembers(); renderUserbar();
    if (!S.serverId && !isDm(S.room)) LS.set('seal-chat-home-room', S.room);
    if (isDm(S.room)) LS.set('seal-chat-home-room', S.room);
  }

  async function showPendingInvite() {
    const code = S.pendingInvite;
    if (!code) return;
    S.pendingInvite = null;
    try { const u = new URL(location.href); if (u.searchParams.has('invite')) { u.searchParams.delete('invite'); history.replaceState(null, '', u.pathname + (u.search || '') + u.hash); } } catch { /* ignore */ }
    invitePreviewModal(code);
  }

  document.addEventListener('seal:user-ready', async e => {
    const on = !!(e.detail && (e.detail.username || e.detail.user));
    setChatEnabled(on);
    $('chat-attach').classList.toggle('hidden', !(on && e.detail.canPostImages));
    await initGifPicker(on);
    if (!(on && e.detail.canPostImages)) clearPendingImage();
    await Promise.all([loadFriends(), loadServers(), loadDirectInvites()]);
    renderUserbar(); updateChatHeader(); await loadUnread(); markRead();
    // Signed out (or switched accounts) while in a DM or a server: that conversation isn't theirs anymore.
    if (!on && (isDm(S.room) || currentServer())) { S.servers = []; S.serverId = null; S.server = null; renderRail(); openRoom('general'); }
    else if (on && S.pendingInvite) showPendingInvite();
  });

  (async function initChatPage() {
    await initSealPage();
    S.pendingInvite = new URLSearchParams(location.search).get('invite');
    await Promise.all([loadRooms(), loadFriends(), loadServers(), loadDirectInvites()]);
    const params = new URLSearchParams(location.search);
    const remembered = LS.get('seal-chat-room');
    const valid = id => id && (S.rooms.some(r => r.id === id) || serverOfRoom(id) || S.friends.friends.some(f => f.dmRoomId === id));
    await openRoom(params.get('room') || (valid(remembered) ? remembered : 'general'));
    loadOnlineHome();
    if (S.pendingInvite) showPendingInvite();
    if (typeof SiteEvents !== 'undefined') {
      SiteEvents.on('server-update', e => onServerUpdate(e.data));
      SiteEvents.on('server-invite', e => onServerInvite(e.data));
      SiteEvents.on('chat-notify', () => loadUnread()); // DMs and @mentions show at once
    }
    loadUnread();
    setInterval(() => { if (!document.hidden) loadUnread(); }, 15000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { markRead(); loadUnread(); } });
    // Friend requests, new rooms and presence come from other people, so keep the sidebar fresh without a reload.
    setInterval(() => {
      loadRooms(); loadFriends(); loadOnlineHome();
      if (signedIn()) { loadDirectInvites(); if (S.serverId) loadServerDetail(S.serverId); }
    }, 30000);
  })();
})();

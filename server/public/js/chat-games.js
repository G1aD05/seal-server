// Chat minigames panel. chat-app.js calls clear() on room switch and attach() on each new stream.
window.SealGames = (() => {
  const NAMES = { ttt: 'Tic-Tac-Toe', c4: 'Connect Four', rps: 'Rock Paper Scissors' };
  const MARKS = { ttt: ['✕', '○'], c4: ['●', '●'] };
  const ICONS = { ttt: '❌', c4: '🔴', rps: '✂️' };
  let room = null, game = null, error = '', menu = false, version = 0;
  let drawn = []; // board as last painted, so only new pieces animate

  const me = () => (typeof CURRENT_USER !== 'undefined' && CURRENT_USER && (CURRENT_USER.username || CURRENT_USER.user)) || '';
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const button = (text, fn, cls = 'game-btn') => { const b = el('button', cls, text); b.type = 'button'; b.onclick = fn; return b; };

  async function send(action, extra) {
    const at = room;
    error = '';
    try {
      const r = await fetch('/api/chat/game', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ room: at, action, id: game && game.id, ...extra }) });
      const data = await r.json();
      if (at !== room) return;
      if (r.ok) game = data.game; else error = data.error || 'That didn’t work.';
    } catch { error = 'Couldn’t reach the server.'; }
    menu = false;
    render();
  }

  async function refresh() {
    const at = room, seen = version;
    try {
      const r = await fetch('/api/chat/game?room=' + encodeURIComponent(at));
      if (!r.ok) return;
      const data = await r.json();
      if (at === room && seen === version) { game = data.game; render(); }
    } catch {}
  }

  function status() {
    if (game.status === 'waiting') return 'Waiting for a second player…';
    if (game.status === 'over') return game.winner ? game.winner + ' wins!' : 'It’s a draw.';
    if (game.kind === 'rps') return 'Choose your move';
    return game.players[game.turn] === me() ? 'Your turn' : game.players[game.turn] + '’s turn';
  }

  function board() {
    const mine = game.players.includes(me());
    if (game.kind === 'rps') {
      const row = el('div', 'game-row');
      const can = mine && game.status === 'playing' && !game.picked.includes(me());
      for (const m of ['rock', 'paper', 'scissors']) {
        const b = button({ rock: '✊ Rock', paper: '✋ Paper', scissors: '✌️ Scissors' }[m], () => send('move', { move: m }));
        b.disabled = !can;
        row.append(b);
      }
      return row;
    }
    const cols = game.kind === 'c4' ? 7 : 3;
    const grid = el('div', 'game-grid ' + game.kind);
    const myTurn = game.status === 'playing' && game.players[game.turn] === me();
    game.board.forEach((v, i) => {
      const b = button(v === null ? '' : MARKS[game.kind][v], () => send('move', { move: game.kind === 'c4' ? i % cols : i }), 'game-cell' + (v === null ? '' : ' p' + v));
      if (v !== null && drawn[i] !== game.id + v) b.classList.add('new');
      if (game.line?.includes(i)) b.classList.add('win');
      b.style.setProperty('--row', Math.floor(i / cols) + 1);
      b.setAttribute('aria-label', `Row ${Math.floor(i / cols) + 1}, column ${i % cols + 1}${v === null ? '' : ', ' + game.players[v]}`);
      b.disabled = !myTurn || (game.kind === 'ttt' && v !== null);
      grid.append(b);
    });
    drawn = game.board.map(v => v === null ? null : game.id + v);
    return grid;
  }

  // Morph the panel between states (closed, picker, board) instead of letting it snap.
  let shownView = '', shownState = '', morph = null, folded = false;
  const SPRING = 'cubic-bezier(.34,1.3,.5,1)';
  function render(instant) {
    const panel = document.getElementById('game-panel');
    if (!panel) return;
    const view = game ? 'game:' + game.id + (folded ? ':folded' : '') : menu ? 'menu' : error ? 'error' : '';
    // The mover gets each update twice (request reply, then live stream). Redrawing the same
    // board would replace the falling disc and cut its animation short.
    const state = JSON.stringify([view, game, menu, error]);
    if (state === shownState && !instant) return;
    shownState = state;
    if (view === shownView && !instant) { if (view) paint(panel); return; } // don't cut off a morph in progress
    const from = panel.classList.contains('hidden') ? null : { width: panel.offsetWidth, height: panel.offsetHeight };
    morph?.cancel(); // measured first, so an interrupted morph carries on from where it was
    morph = null;
    shownView = view;
    const animate = !instant && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    const size = s => ({ width: s.width + 'px', minWidth: s.width + 'px', height: s.height + 'px', overflow: 'hidden' });
    const shut = { height: '0px', paddingTop: '0px', paddingBottom: '0px', marginTop: '0px', marginBottom: '0px', borderTopWidth: '0px', borderBottomWidth: '0px', opacity: 0, overflow: 'hidden', transform: 'scale(.9)' };
    if (!view && from && animate) { // closing: fold the old contents away, then empty it
      const anim = morph = panel.animate([{ height: from.height + 'px', overflow: 'hidden', opacity: 1 }, shut], { duration: 260, easing: 'ease-in', fill: 'forwards' });
      anim.onfinish = () => { panel.classList.add('hidden'); panel.replaceChildren(); anim.cancel(); };
      return;
    }
    paint(panel);
    if (!view || !animate) return;
    const to = { width: panel.offsetWidth, height: panel.offsetHeight };
    morph = panel.animate(from ? [size(from), size(to)] : [shut, { height: to.height + 'px', overflow: 'hidden', opacity: 1, transform: 'none' }], { duration: 420, easing: SPRING });
    for (const child of panel.children) {
      child.animate([{ opacity: 0, transform: 'translateY(8px) scale(.96)', filter: 'blur(4px)' }, { opacity: 1, transform: 'none', filter: 'none' }], { duration: 320, delay: 60, easing: 'ease-out', fill: 'backwards' });
    }
  }

  function paint(panel) {
    panel.replaceChildren();
    panel.classList.toggle('hidden', !game && !menu && !error);
    if (menu && (!game || game.status === 'over')) {
      const row = el('div', 'game-row');
      row.append(el('strong', '', 'Start a game:'));
      for (const [kind, name] of Object.entries(NAMES)) row.append(button(ICONS[kind] + ' ' + name, () => send('start', { kind }), 'game-btn game-pick'));
      panel.append(row);
    }
    if (game) {
      const mine = game.players.includes(me());
      const head = el('div', 'game-row');
      head.append(el('strong', '', NAMES[game.kind]), el('span', '', status()));
      const who = el('div', 'game-row');
      who.append(el('span', '', `In game (${game.players.length}/2):`));
      game.players.forEach((p, i) => {
        let extra = '';
        if (game.kind === 'ttt') extra = ' ' + MARKS.ttt[i];
        if (game.kind === 'rps' && game.picks) extra = ' · ' + game.picks[p];
        else if (game.kind === 'rps' && game.picked.includes(p)) extra = ' · ready';
        who.append(el('span', 'game-player' + (game.kind === 'c4' ? ' p' + i : ''), p + extra));
      });
      const actions = el('div', 'game-row');
      if (!mine && me() && game.players.length < 2) actions.append(button('Join game', () => send('join')));
      if (mine && game.status === 'over') actions.append(button('Rematch', () => send('rematch')));
      if (mine) actions.append(button(game.status === 'over' ? 'Close' : 'End game', () => send('leave')));
      actions.append(button(folded ? 'Show board' : 'Hide board', () => { folded = !folded; render(); }));
      panel.append(head, who);
      if (!folded) panel.append(board());
      panel.append(actions);
    }
    if (error) panel.append(el('p', 'dc-error', error));
  }

  function setup() {
    const tools = document.querySelector('.dc-head-tools');
    const wrap = document.querySelector('.dc-messages-wrap');
    if (!tools || !wrap) return;
    const panel = el('section', 'game-panel hidden');
    panel.id = 'game-panel';
    wrap.before(panel);
    const b = button('', () => {
      error = '';
      if (!me()) error = 'Sign in to play.';
      else if (game && game.status !== 'over') error = 'A game is already open in this chat.';
      else menu = !menu;
      render();
    }, 'dc-icon-btn');
    b.title = 'Start a game';
    b.setAttribute('aria-label', 'Start a game');
    if (window.sealIcon) b.innerHTML = sealIcon('gamepad-2', { size: 20 }); else b.textContent = '🎮';
    tools.prepend(b);
  }
  setup();

  return {
    clear() { room = null; game = null; error = ''; menu = false; render(true); },
    attach(stream, roomId) {
      room = roomId;
      stream.addEventListener('open', refresh); // also catches up after a reconnect
      stream.addEventListener('game', e => { version++; game = JSON.parse(e.data).game; error = ''; render(); });
    }
  };
})();

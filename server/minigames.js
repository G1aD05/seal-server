// Chat minigames: one game per chat room, kept in memory (a restart just ends them).
// Every change is pushed to the room's existing chat stream as a 'game' event.
const crypto = require('crypto');

const KINDS = { ttt: { cols: 3, rows: 3, line: 3 }, c4: { cols: 7, rows: 6, line: 4 }, rps: {} };
const IDLE_MS = 10 * 60 * 1000;
const games = new Map(); // roomId -> game

function current(roomId) {
  const g = games.get(roomId);
  if (g && Date.now() - g.touched > IDLE_MS) { games.delete(roomId); return null; }
  return g || null;
}

// Rock Paper Scissors picks stay secret until both are in.
function view(g) {
  if (!g) return null;
  const { picks, touched, ...out } = g;
  if (g.kind === 'rps') {
    out.picked = g.players.filter(p => picks[p]);
    if (g.status === 'over') out.picks = picks;
  }
  return out;
}

function wins(board, i, { cols, rows, line }) {
  const x = i % cols, y = Math.floor(i / cols);
  for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
    const cells = [i];
    for (const s of [1, -1]) {
      for (let k = 1; ; k++) {
        const a = x + dx * k * s, b = y + dy * k * s;
        if (a < 0 || b < 0 || a >= cols || b >= rows || board[b * cols + a] !== board[i]) break;
        cells.push(b * cols + a);
      }
    }
    if (cells.length >= line) return cells;
  }
  return null;
}

function reset(g) {
  const size = KINDS[g.kind];
  g.board = size.cols ? Array(size.cols * size.rows).fill(null) : null;
  g.picks = {};
  g.turn = 0;
  g.winner = null;
  g.line = null;
  g.status = g.players.length === 2 ? 'playing' : 'waiting';
}

// Returns an error string, or null after applying the move.
function play(g, seat, move) {
  if (g.status !== 'playing') return 'The game isn\u2019t running.';
  if (g.kind === 'rps') {
    const me = g.players[seat];
    if (!['rock', 'paper', 'scissors'].includes(move)) return 'Pick rock, paper or scissors.';
    if (g.picks[me]) return 'You already picked.';
    g.picks[me] = move;
    const [a, b] = g.players.map(p => g.picks[p]);
    if (a && b) {
      const beats = { rock: 'scissors', paper: 'rock', scissors: 'paper' };
      g.status = 'over';
      g.winner = a === b ? null : g.players[beats[a] === b ? 0 : 1];
    }
    return null;
  }
  if (seat !== g.turn) return 'It isn\u2019t your turn.';
  const size = KINDS[g.kind];
  let i = Number(move);
  if (!Number.isInteger(i) || i < 0) return 'Bad move.';
  if (g.kind === 'c4') { // move is a column; the disc falls to the lowest empty row
    if (i >= size.cols) return 'Bad move.';
    let y = size.rows - 1;
    while (y >= 0 && g.board[y * size.cols + i] !== null) y--;
    if (y < 0) return 'That column is full.';
    i += y * size.cols;
  } else if (i >= g.board.length || g.board[i] !== null) return 'That square is taken.';
  g.board[i] = seat;
  g.line = wins(g.board, i, size);
  if (g.line) { g.status = 'over'; g.winner = g.players[seat]; }
  else if (g.board.every(c => c !== null)) g.status = 'over';
  else g.turn = 1 - seat;
  return null;
}

function mount(app, { requireLogin, broadcastChat, accessError, postError, isAdmin }) {
  app.get('/api/chat/game', (req, res) => {
    const roomId = String(req.query.room || 'general').slice(0, 120);
    const denied = accessError(roomId, req.session.user);
    if (denied) return res.status(denied.status).json({ error: denied.error });
    res.json({ game: view(current(roomId)) });
  });

  app.post('/api/chat/game', requireLogin, (req, res) => {
    const body = req.body || {};
    const roomId = String(body.room || 'general').slice(0, 120);
    const user = req.session.user;
    const denied = accessError(roomId, user) || postError(roomId, user);
    if (denied) return res.status(denied.status).json({ error: denied.error });
    const fail = error => res.status(400).json({ error });
    let g = current(roomId);

    if (body.action === 'start') {
      if (g && g.status !== 'over') return fail('A game is already open in this chat.');
      if (!Object.hasOwn(KINDS, body.kind)) return fail('Unknown game.');
      g = { id: crypto.randomUUID(), kind: body.kind, host: user, players: [user] };
      reset(g);
      games.set(roomId, g);
    } else {
      if (!g || g.id !== body.id) return fail('That game has ended.');
      const seat = g.players.indexOf(user);
      if (body.action === 'join') {
        if (seat >= 0 || g.players.length >= 2) return fail('You can\u2019t join this game.');
        g.players.push(user);
        reset(g);
      } else if (body.action === 'move') {
        if (seat < 0) return fail('You\u2019re watching this one.');
        const error = play(g, seat, body.move);
        if (error) return fail(error);
      } else if (body.action === 'rematch') {
        if (seat < 0 || g.status !== 'over') return fail('No rematch available.');
        g.players.reverse(); // the other person goes first
        reset(g);
      } else if (body.action === 'leave') {
        if (seat < 0 && !isAdmin(user)) return fail('You aren\u2019t in this game.');
        games.delete(roomId);
        broadcastChat(roomId, 'game', { game: null });
        return res.json({ game: null });
      } else return fail('Unknown action.');
    }
    g.touched = Date.now();
    broadcastChat(roomId, 'game', { game: view(g) });
    res.json({ game: view(g) });
  });
}

module.exports = { mount };

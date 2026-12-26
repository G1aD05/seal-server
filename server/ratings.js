'use strict';
// Game ratings: one thumbs up or down per account, stored as
// db.gameRatings = { gameId: { lowercaseUsername: 1 | -1 } }.

// Unrated games sit at 0.5, so liked games rise above them and disliked ones sink.
// The 5 "neutral votes" stop a single thumbs-up from beating a 40-to-2 game.
const PRIOR_VOTES = 5;
const score = (up, down) => (up + PRIOR_VOTES / 2) / (up + down + PRIOR_VOTES);

function summarize(db, gameId, username) {
  const votes = (db.gameRatings || {})[gameId] || {};
  let up = 0, down = 0;
  for (const [name, v] of Object.entries(votes)) {
    if (!Object.hasOwn(db.users, name)) continue; // deleted accounts don't count
    if (v === 1) up++; else down++;
  }
  const me = username ? username.toLowerCase() : null;
  return { up, down, score: score(up, down), mine: me && Object.hasOwn(votes, me) ? votes[me] : 0 };
}

function forgetUser(db, username) {
  for (const votes of Object.values(db.gameRatings || {})) delete votes[username.toLowerCase()];
}

function mountRatings(app, { readDB, writeDB, requireLogin }) {
  app.get('/api/ratings', (req, res) => {
    const db = readDB();
    const user = req.session && req.session.user;
    const items = {};
    for (const g of db.games || []) {
      if (db.gameRatings && Object.hasOwn(db.gameRatings, g.id)) items[g.id] = summarize(db, g.id, user);
    }
    res.json({ items, unrated: score(0, 0) });
  });

  // vote: 1 (up), -1 (down) or 0 (take it back)
  app.post('/api/ratings/:id', requireLogin, (req, res) => {
    const db = readDB();
    const id = String(req.params.id);
    const vote = req.body && req.body.vote;
    if (![1, -1, 0].includes(vote)) return res.status(400).json({ error: 'Vote must be 1, -1 or 0.' });
    if (!(db.games || []).some(g => g.id === id)) return res.status(404).json({ error: 'Game not found.' });
    db.gameRatings = db.gameRatings || {};
    if (!Object.hasOwn(db.gameRatings, id)) db.gameRatings[id] = {};
    const me = req.session.user.toLowerCase();
    if (vote) db.gameRatings[id][me] = vote; else delete db.gameRatings[id][me];
    writeDB(db);
    res.json(summarize(db, id, me));
  });
}

module.exports = { mountRatings, forgetUser, summarize, score };

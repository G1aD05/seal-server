'use strict';

/**
 * Seal Market — a fake-currency stock market for Seal.
 *
 * Mounted from server.js with:
 *   require('./market')(app, { readDB, writeDB, requireLogin });
 *
 * Written to match server.js exactly: db.users is an object keyed by
 * lowercase username, req.session.user is the username string, readDB()/
 * writeDB() are synchronous (the Mongo mirroring happens in the background
 * inside writeDB itself), and express.json() is already mounted globally —
 * so this file adds no body-parser middleware of its own.
 *
 * Prices move on a server-side random walk. There's no background timer —
 * instead, whichever request touches the market first after some time has
 * passed advances every stock by however many whole "ticks" have elapsed,
 * using crypto's RNG, and that new price is what everyone sees from then
 * on. Buys and sells are validated and settled the same way /api/shop/buy
 * handles Seals — the client only ever displays state it's given.
 *
 * No real money anywhere — Seals cannot be bought, and shares can only
 * ever be cashed back into Seals, never anything else.
 */

const crypto = require('crypto');
const tier7 = require('./tier7'); // Market Crash / Market Boom (Severity) scales every price for a while

/* ---------------------------------------------------------------- tuning */

const TICK_MS = 60 * 1000;      // one price step per simulated minute
const MAX_CATCHUP_TICKS = 720;  // cap a long-idle server's catch-up (12h of ticks)
const HISTORY_LENGTH = 120;     // points kept per stock, for a sparkline
const MIN_PRICE = 1;
const MAX_SET_PRICE = 1000000; // the highest price a Goat can set by hand
const MAX_VOLATILITY_PERCENT = 20; // the most a stock may swing per tick, set by hand

// Starting roster. `volatility` is the max magnitude of a single tick's
// random percent move (applied as ±volatility, uniformly).
const LISTINGS = [
  { symbol: 'SEAL', name: 'Seal Inc.',     startPrice: 240, volatility: 0.018 },
  { symbol: 'KELP', name: 'Kelp Co-op',    startPrice: 38,  volatility: 0.030 },
  { symbol: 'TIDE', name: 'Tide Energy',   startPrice: 96,  volatility: 0.022 },
  { symbol: 'ORCA', name: 'Orca Holdings', startPrice: 610, volatility: 0.015 },
  { symbol: 'PNGN', name: 'Pengu Corp',    startPrice: 14,  volatility: 0.045 },
  { symbol: 'CRAB', name: 'Crab Systems',  startPrice: 72,  volatility: 0.028 }
];

/* --------------------------------------------------------------- helpers */

/** A fair float in [0, 1) from the crypto RNG, not Math.random. */
function roll() {
  return crypto.randomInt(0, 1000000) / 1000000;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

/** Creates db.market (and any missing listings) on first use or after an update. */
function ensureMarket(db) {
  let changed = false;
  if (!db.market || typeof db.market !== 'object') {
    db.market = { stocks: {}, lastTick: Date.now() };
    changed = true;
  }
  if (!db.market.stocks || typeof db.market.stocks !== 'object') {
    db.market.stocks = {};
    changed = true;
  }
  for (const listing of LISTINGS) {
    if (!db.market.stocks[listing.symbol]) {
      db.market.stocks[listing.symbol] = {
        symbol: listing.symbol,
        name: listing.name,
        volatility: listing.volatility,
        price: listing.startPrice,
        prevClose: listing.startPrice,
        history: [listing.startPrice]
      };
      changed = true;
    }
  }
  if (typeof db.market.lastTick !== 'number') { db.market.lastTick = Date.now(); changed = true; }
  return changed;
}

function stepStock(stock) {
  const pct = (roll() - 0.5) * 2 * stock.volatility;
  const next = Math.max(MIN_PRICE, stock.price * (1 + pct));
  stock.price = round2(next);
  stock.history.push(stock.price);
  if (stock.history.length > HISTORY_LENGTH) stock.history.shift();
}

/** Advances every stock by however many whole ticks have elapsed, in one shot. */
function advanceMarket(db) {
  const now = Date.now();
  // A Goat can pause the market: prices hold still, and no catch-up happens when it resumes.
  if (db.market.paused) { db.market.lastTick = now; return false; }
  let ticks = Math.floor((now - db.market.lastTick) / TICK_MS);
  if (ticks <= 0) return false;
  ticks = Math.min(ticks, MAX_CATCHUP_TICKS);

  for (const stock of Object.values(db.market.stocks)) {
    stock.prevClose = stock.price;
    for (let i = 0; i < ticks; i++) stepStock(stock);
  }
  db.market.lastTick = now;
  return true;
}

/**
 * The price players actually see and trade at: the stored random-walk price times the Market Crash /
 * Market Boom multiplier while one is running (1 otherwise). Never below the minimum price.
 */
function livePrice(db, stock) {
  const f = tier7.marketFactor(db);
  return f === 1 ? stock.price : Math.max(MIN_PRICE, round2(stock.price * f));
}

/** Total current value of a user's shares, using whatever prices are in db.market right now. */
function holdingsValue(db, record) {
  if (!record.portfolio) return 0;
  return round2(Object.entries(record.portfolio).reduce((sum, [symbol, shares]) => {
    const stock = db.market.stocks[symbol];
    return sum + (stock ? livePrice(db, stock) * shares : 0);
  }, 0));
}

/** Cash + current holdings value — what other pages (profile, leaderboard) show. */
function netWorth(db, record) {
  return round2((record.seals || 0) + holdingsValue(db, record));
}

function ensurePortfolio(record) {
  if (!record.portfolio || typeof record.portfolio !== 'object') {
    record.portfolio = {};
    return true;
  }
  return false;
}

function publicMarket(db) {
  return Object.values(db.market.stocks).map(s => {
    const price = livePrice(db, s);
    return {
      symbol: s.symbol,
      name: s.name,
      price,
      prevClose: s.prevClose,
      // Measured against the close, so a crash shows up as a big red move.
      changePercent: s.prevClose ? Number((((price - s.prevClose) / s.prevClose) * 100).toFixed(2)) : 0,
      history: s.history
    };
  });
}

/** The running crash or boom, for the market page's banner (null when there is none). */
function marketEvent(db) {
  const e = db.tier7 && db.tier7.marketEvent;
  return e && e.endsAt > Date.now() ? { kind: e.kind, percent: e.percent, factor: e.factor, remainingMs: e.endsAt - Date.now() } : null;
}

function publicPortfolio(db, record) {
  const holdings = Object.entries(record.portfolio)
    .filter(([, shares]) => shares > 0)
    .map(([symbol, shares]) => {
      const stock = db.market.stocks[symbol];
      const price = stock ? livePrice(db, stock) : 0;
      return { symbol, shares, price, value: round2(price * shares) };
    });
  const holdingsValue = round2(holdings.reduce((sum, h) => sum + h.value, 0));
  return {
    seals: record.seals,
    holdings,
    holdingsValue,
    netWorth: round2(record.seals + holdingsValue)
  };
}

/* ----------------------------------------------------------------- mount */

/**
 * @param {import('express').Express} app
 * @param {{ readDB: Function, writeDB: Function, requireLogin: Function }} deps
 */
module.exports = function mountMarket(app, deps) {
  const { readDB, writeDB, requireLogin, requireTier8, audit } = deps || {};
  // Optional: { feeRate, burn(db, kind, amount) } — a cut of every trade is removed from the economy.
  const econ = (deps && deps.economy) || {};
  const feeRate = Number(econ.feeRate) > 0 ? Number(econ.feeRate) : 0;
  const burn = typeof econ.burn === 'function' ? econ.burn : () => {};
  if (typeof readDB !== 'function' || typeof writeDB !== 'function' || typeof requireLogin !== 'function') {
    throw new Error('mountMarket needs { readDB, writeDB, requireLogin } from server.js');
  }

  // Public: anyone can watch prices move. Portfolio is only included
  // when signed in.
  app.get('/api/market/state', (req, res) => {
    const db = readDB();
    const marketChanged = ensureMarket(db);
    const ticked = advanceMarket(db);
    const record = req.session.user ? db.users[req.session.user.toLowerCase()] : null;
    const portfolioChanged = record ? ensurePortfolio(record) : false;
    if (marketChanged || ticked || portfolioChanged) writeDB(db);

    res.json({
      stocks: publicMarket(db),
      portfolio: record ? publicPortfolio(db, record) : null,
      tickMs: TICK_MS,
      event: marketEvent(db),
      paused: !!db.market.paused
    });
  });

  // ── Goat (tier 8) and above: control the market ──────────────────────────
  // Set a price, change how jumpy a stock is, or freeze everything. (Market Crash / Boom lives in
  // tier7.js and is open to Goat too.) All of it is written to the audit log.
  if (typeof requireTier8 === 'function') {
    const log = (db, req, action, target, detail) => { if (typeof audit === 'function') audit(db, req.session.user, action, target, detail); };
    const goatView = db => ({
      stocks: Object.values(db.market.stocks).map(s => ({ symbol: s.symbol, name: s.name, price: s.price, volatilityPercent: Number((s.volatility * 100).toFixed(2)) })),
      paused: !!db.market.paused,
      event: marketEvent(db)
    });
    const prepare = () => { const db = readDB(); ensureMarket(db); advanceMarket(db); return db; };

    app.get('/api/goat/market', requireTier8, (req, res) => res.json(goatView(prepare())));

    app.post('/api/goat/market/price', requireTier8, (req, res) => {
      const db = prepare();
      const stock = db.market.stocks[String((req.body && req.body.symbol) || '').toUpperCase()];
      if (!stock) return res.status(404).json({ error: 'No such stock.' });
      const price = Number(req.body && req.body.price);
      if (!Number.isFinite(price) || price < MIN_PRICE || price > MAX_SET_PRICE) {
        return res.status(400).json({ error: `Price must be between ${MIN_PRICE} and ${MAX_SET_PRICE}.` });
      }
      const before = stock.price;
      stock.price = round2(price);
      stock.history.push(stock.price);
      if (stock.history.length > HISTORY_LENGTH) stock.history.shift();
      log(db, req, 'market-set-price', stock.symbol, `${before} -> ${stock.price}`);
      writeDB(db);
      res.json(goatView(db));
    });

    app.post('/api/goat/market/volatility', requireTier8, (req, res) => {
      const db = prepare();
      const stock = db.market.stocks[String((req.body && req.body.symbol) || '').toUpperCase()];
      if (!stock) return res.status(404).json({ error: 'No such stock.' });
      const pct = Number(req.body && req.body.percent);
      if (!Number.isFinite(pct) || pct < 0 || pct > MAX_VOLATILITY_PERCENT) {
        return res.status(400).json({ error: `Volatility must be between 0 and ${MAX_VOLATILITY_PERCENT} percent per tick.` });
      }
      const before = Number((stock.volatility * 100).toFixed(2));
      stock.volatility = pct / 100;
      log(db, req, 'market-set-volatility', stock.symbol, `${before}% -> ${pct}%`);
      writeDB(db);
      res.json(goatView(db));
    });

    app.post('/api/goat/market/pause', requireTier8, (req, res) => {
      const db = prepare();
      const paused = !!(req.body && req.body.paused);
      if (!!db.market.paused !== paused) {
        db.market.paused = paused;
        db.market.lastTick = Date.now(); // resuming starts a fresh tick, not a catch-up
        log(db, req, paused ? 'market-pause' : 'market-resume', 'market', '');
        writeDB(db);
      }
      res.json(goatView(db));
    });
  }

  app.post('/api/market/buy', requireLogin, (req, res) => {
    const { symbol: rawSymbol, shares: rawShares } = req.body || {};
    const symbol = String(rawSymbol || '').toUpperCase();
    const shares = Math.floor(Number(rawShares));

    const db = readDB();
    ensureMarket(db);
    advanceMarket(db);

    const stock = db.market.stocks[symbol];
    if (!stock) return res.status(404).json({ error: 'Unknown stock.' });
    if (!Number.isFinite(shares) || shares < 1) {
      return res.status(400).json({ error: 'Enter a whole number of shares.' });
    }

    const record = db.users[req.session.user.toLowerCase()];
    ensurePortfolio(record);

    const price = livePrice(db, stock);
    const base = round2(price * shares);
    const fee = round2(base * feeRate);
    const cost = round2(base + fee); // what is actually taken from the player
    if (cost > record.seals) {
      return res.status(400).json({ error: fee > 0
        ? `You don't have enough Seals for that — it costs ${cost} including a ${fee} trading fee.`
        : "You don't have enough Seals for that." });
    }

    record.seals = round2(record.seals - cost);
    burn(db, 'marketFee', fee);
    record.portfolio[symbol] = (record.portfolio[symbol] || 0) + shares;

    writeDB(db);
    res.json({
      symbol, shares, price, cost, fee,
      stocks: publicMarket(db),
      portfolio: publicPortfolio(db, record)
    });
  });

  app.post('/api/market/sell', requireLogin, (req, res) => {
    const { symbol: rawSymbol, shares: rawShares } = req.body || {};
    const symbol = String(rawSymbol || '').toUpperCase();
    const shares = Math.floor(Number(rawShares));

    const db = readDB();
    ensureMarket(db);
    advanceMarket(db);

    const stock = db.market.stocks[symbol];
    if (!stock) return res.status(404).json({ error: 'Unknown stock.' });
    if (!Number.isFinite(shares) || shares < 1) {
      return res.status(400).json({ error: 'Enter a whole number of shares.' });
    }

    const record = db.users[req.session.user.toLowerCase()];
    ensurePortfolio(record);
    const owned = record.portfolio[symbol] || 0;
    if (shares > owned) {
      return res.status(400).json({ error: `You only own ${owned} share${owned === 1 ? '' : 's'} of ${symbol}.` });
    }

    const price = livePrice(db, stock);
    const gross = round2(price * shares);
    const fee = round2(gross * feeRate);
    const proceeds = round2(gross - fee); // what the player actually receives
    record.seals = round2(record.seals + proceeds);
    burn(db, 'marketFee', fee);
    record.portfolio[symbol] = owned - shares;
    if (record.portfolio[symbol] <= 0) delete record.portfolio[symbol];

    writeDB(db);
    res.json({
      symbol, shares, price, proceeds, fee,
      stocks: publicMarket(db),
      portfolio: publicPortfolio(db, record)
    });
  });
};

// Exposed so other parts of the server (readDB's init pass, profile pages,
// the leaderboard) can read market data without re-implementing this logic.
module.exports.ensureMarket = ensureMarket;
module.exports.holdingsValue = holdingsValue;
module.exports.netWorth = netWorth;

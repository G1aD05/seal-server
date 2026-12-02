'use strict';

/**
 * School-safe mode (Administrator+ and above can switch it on/off).
 *
 * While it is on:
 *   - chat messages (and edits) that contain a blocked word are refused,
 *   - new accounts can't be registered with a blocked word in the username.
 *
 * The blocked list is a built-in set of profanity/slurs/sexual terms plus any words an
 * Administrator+ adds. Matching is forgiving of the usual tricks (capitals, l33t numbers,
 * f.u.c.k, f u c k, stretched letters) but works on whole words in chat so ordinary words
 * ("class", "Scunthorpe") are left alone. Usernames have no spaces, so they're matched as
 * substrings. State lives in db.schoolSafe = { enabled, words:[custom], changedBy, changedAt }.
 */

const DEFAULT_WORDS = [
  'fuck', 'fucker', 'fucking', 'motherfucker', 'shit', 'shitty', 'bullshit', 'bitch', 'bastard', 'asshole',
  'ass', 'dick', 'cock', 'pussy', 'cunt', 'whore', 'slut', 'piss', 'wank', 'wanker', 'tits', 'boobs',
  'penis', 'vagina', 'porn', 'porno', 'sex', 'sexy', 'nude', 'nudes', 'horny', 'cum', 'dildo', 'blowjob',
  'rape', 'rapist', 'nigger', 'nigga', 'faggot', 'fag', 'retard', 'retarded', 'tranny', 'spic', 'chink', 'kike',
  'nazi', 'hitler', 'kys', 'kill yourself', 'suicide'
];
const MAX_CUSTOM = 200;
const MIN_WORD = 2;
const MAX_WORD = 32;
const SUFFIXES = '(?:s|es|ed|ing|er|ers|y|in|z)?';

function ensure(db) {
  if (!db.schoolSafe || typeof db.schoolSafe !== 'object') db.schoolSafe = { enabled: false, words: [], changedBy: null, changedAt: 0 };
  if (!Array.isArray(db.schoolSafe.words)) db.schoolSafe.words = [];
  return db.schoolSafe;
}
const isOn = db => !!(db && db.schoolSafe && db.schoolSafe.enabled);

const LEET = { '0': 'o', '1': 'i', '!': 'i', '|': 'i', '3': 'e', '4': 'a', '@': 'a', '5': 's', '$': 's', '7': 't', '8': 'b', '+': 't' };
function fold(text) {
  let s = String(text || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  s = s.replace(/[01!|34@5$78+]/g, c => LEET[c]);
  return s;
}
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function normalizeWord(raw) {
  return fold(raw).replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
}
function allWords(db) {
  const set = new Set(DEFAULT_WORDS);
  ensure(db).words.forEach(w => set.add(w));
  return [...set];
}

// Terms that are never part of an innocent word, so they're caught even when glued to other
// letters ("fuckyou", "xXshitXx"). Everything else only counts as a whole word.
const STRONG = ['fuck', 'shit', 'bitch', 'nigger', 'nigga', 'faggot', 'pussy', 'porn', 'whore', 'slut'];

// A word as a pattern that survives stretched letters: a letter that appears once may repeat
// ("fuuuck"), a doubled letter needs at least two ("ass" -> "asss" but never plain "as").
function stretchy(letters) {
  let out = '';
  for (let i = 0; i < letters.length;) {
    let j = i; while (j < letters.length && letters[j] === letters[i]) j++;
    out += escapeRe(letters[i]) + (j - i === 1 ? '+' : `{${j - i},}`);
    i = j;
  }
  return out;
}

// Compiled matchers are cached per word-list so a busy chat doesn't rebuild regexes per message.
let cacheKey = '', cache = null;
function matchers(db) {
  const words = allWords(db);
  const custom = new Set(ensure(db).words);
  const key = words.join('|');
  if (cacheKey === key && cache) return cache;
  const spaced = [], glued = [], exact = [], inside = [];
  for (const w of words) {
    const n = normalizeWord(w);
    if (!n) continue;
    const parts = n.split(' ').map(stretchy);
    // Whole word / phrase, with common endings, on the word-separated text.
    spaced.push(new RegExp('(?:^|[^a-z])' + parts.join('[^a-z]+') + SUFFIXES + '(?![a-z])'));
    const letters = n.replace(/ /g, '');
    if (STRONG.includes(letters)) glued.push(new RegExp(stretchy(letters)));
    // In usernames an admin's own words also count when glued to other letters.
    if (STRONG.includes(letters) || (custom.has(w) && letters.length >= 4)) inside.push(new RegExp(stretchy(letters)));
    exact.push(new RegExp('^' + stretchy(letters) + '(?:s|es|ed|ing|er|ers|y|z)?$'));
  }
  cache = { spaced, glued, exact, inside };
  cacheKey = key;
  return cache;
}

// "f u c k" / "f.u.c.k" / "f-u-c-k": a run of single letters split by separators is joined back up.
const joinSpelledOut = s => s.replace(/(?:^|(?<=[^a-z]))(?:[a-z][\s._*-]+){2,}[a-z](?![a-z])/g, m => m.replace(/[^a-z]/g, ''));

/** Does this chat text contain a blocked word? */
function textBlocked(db, text) {
  if (!isOn(db) || !text) return false;
  const { spaced, glued } = matchers(db);
  const folded = joinSpelledOut(fold(text));
  const words = ' ' + folded.replace(/[^a-z]+/g, ' ').trim() + ' ';
  if (spaced.some(re => re.test(words))) return true;
  const squashed = folded.replace(/[^a-z]/g, '');
  return glued.some(re => re.test(squashed));
}

/** Does this username contain a blocked word? Usernames have no spaces, so we look inside them,
 *  but only strong terms (and words an admin added) count when glued to other letters. */
function nameBlocked(db, username) {
  if (!isOn(db) || !username) return false;
  const { exact, inside } = matchers(db);
  const folded = fold(username);
  const squashed = folded.replace(/[^a-z]/g, '');
  if (inside.some(re => re.test(squashed))) return true;
  // Otherwise a blocked word has to be a whole part of the name ("the_ass", "Nazi-Guy", but not "class").
  const parts = folded.split(/[^a-z]+/).filter(Boolean);
  return parts.some(p => exact.some(re => re.test(p)));
}

const CHAT_ERROR = "School-safe mode is on: that message has a word that isn't allowed here.";
const NAME_ERROR = "School-safe mode is on: that username isn't allowed. Please pick another one.";

function cleanCustomWord(raw) {
  const w = String(raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (w.length < MIN_WORD || w.length > MAX_WORD) return { error: `Words must be ${MIN_WORD}–${MAX_WORD} characters.` };
  if (!/^[a-z0-9 ]+$/.test(w)) return { error: 'Words can only use letters, numbers and spaces.' };
  return { word: w };
}

function mount(app, deps) {
  const { readDB, writeDB, requireTier7, audit, onToggle } = deps;

  const view = db => {
    const s = ensure(db);
    const flagged = s.enabled
      ? Object.values(db.users || {}).map(u => u.username).filter(n => nameBlocked(db, n)).slice(0, 100)
      : [];
    return { enabled: !!s.enabled, defaultWords: DEFAULT_WORDS.length, words: s.words.slice(), flaggedUsers: flagged, changedBy: s.changedBy, changedAt: s.changedAt };
  };

  // Anyone can ask whether it's on (so the sign-up / chat UI can say so). The list itself stays private.
  app.get('/api/school-safe', (req, res) => res.json({ enabled: isOn(readDB()) }));

  app.get('/api/tier7/school-safe', requireTier7, (req, res) => res.json(view(readDB())));

  app.post('/api/tier7/school-safe', requireTier7, (req, res) => {
    const db = readDB();
    const s = ensure(db);
    const enabled = !!(req.body && req.body.enabled);
    if (s.enabled !== enabled) {
      s.enabled = enabled; s.changedBy = req.session.user; s.changedAt = Date.now();
      audit(db, req.session.user, enabled ? 'school-safe-on' : 'school-safe-off', 'site', '');
      writeDB(db);
      if (typeof onToggle === 'function') onToggle(enabled); // lets the site banner appear/disappear live
    }
    res.json(view(db));
  });

  app.post('/api/tier7/school-safe/words', requireTier7, (req, res) => {
    const c = cleanCustomWord(req.body && req.body.word);
    if (c.error) return res.status(400).json({ error: c.error });
    const db = readDB();
    const s = ensure(db);
    if (s.words.includes(c.word) || DEFAULT_WORDS.includes(c.word)) return res.status(409).json({ error: 'That word is already blocked.' });
    if (s.words.length >= MAX_CUSTOM) return res.status(400).json({ error: `You can add up to ${MAX_CUSTOM} words.` });
    s.words.push(c.word);
    audit(db, req.session.user, 'school-safe-add-word', c.word, '');
    writeDB(db);
    res.status(201).json(view(db));
  });

  app.delete('/api/tier7/school-safe/words/:word', requireTier7, (req, res) => {
    const db = readDB();
    const s = ensure(db);
    const w = String(req.params.word || '').toLowerCase();
    const i = s.words.indexOf(w);
    if (i < 0) return res.status(404).json({ error: DEFAULT_WORDS.includes(w) ? 'Built-in words can’t be removed.' : 'No such word.' });
    s.words.splice(i, 1);
    audit(db, req.session.user, 'school-safe-remove-word', w, '');
    writeDB(db);
    res.json(view(db));
  });
}

module.exports = { ensure, isOn, textBlocked, nameBlocked, normalizeWord, cleanCustomWord, mount, CHAT_ERROR, NAME_ERROR, DEFAULT_WORDS };

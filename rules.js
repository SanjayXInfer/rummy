// rules.js — pure 13-card Indian Rummy logic. No DOM, no network.
// Card ids are 3 chars: rank + suit + copy, e.g. "TH1" = 10♥ from deck 1.
// Printed jokers are "XJ0".."XJ3".

export const SUITS = ['S', 'H', 'D', 'C'];
export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K'];
export const SUIT_SYMBOL = { S: '♠', H: '♥', D: '♦', C: '♣' };
export const HAND_SIZE = 13;
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;

export const isPrinted = (c) => c[0] === 'X';
export const rankNum = (r) => RANKS.indexOf(r) + 1; // A=1 … K=13
export const isRed = (c) => c[1] === 'H' || c[1] === 'D';
export const isJoker = (c, wildRank) => isPrinted(c) || (!!wildRank && c[0] === wildRank);
export const rankLabel = (r) => (r === 'T' ? '10' : r);
export const cardLabel = (c) => (isPrinted(c) ? 'Joker' : rankLabel(c[0]) + SUIT_SYMBOL[c[1]]);
export const decksFor = (nPlayers) => (nPlayers <= 2 ? 1 : 2);

export function makeDeck(numDecks, jokers) {
  const deck = [];
  for (let k = 0; k < numDecks; k++) {
    for (const s of SUITS) for (const r of RANKS) deck.push(r + s + k);
    if (jokers) deck.push('XJ' + 2 * k, 'XJ' + (2 * k + 1));
  }
  return deck;
}

export function shuffle(arr, rng = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Can `naturals` (non-joker cards) plus `nJokers` jokers form a run?
function runFits(naturals, nJokers) {
  const n = naturals.length + nJokers;
  if (n < 3 || naturals.length === 0) return false;
  const suit = naturals[0][1];
  if (!naturals.every((c) => c[1] === suit)) return false;
  for (const aceHigh of [false, true]) {
    const vals = naturals.map((c) => {
      const v = rankNum(c[0]);
      return aceHigh && v === 1 ? 14 : v;
    });
    if (new Set(vals).size !== vals.length) return false;
    // Jokers fill the gaps and extend the ends; the window never wraps (K-A-2).
    if (Math.max(...vals) - Math.min(...vals) + 1 <= n) return true;
  }
  return false;
}

// Can `naturals` plus `nJokers` jokers form a set (3–4 cards, same rank, different suits)?
function setFits(naturals, nJokers) {
  const n = naturals.length + nJokers;
  if (n < 3 || n > 4 || naturals.length === 0) return false;
  const r = naturals[0][0];
  if (!naturals.every((c) => c[0] === r)) return false;
  return new Set(naturals.map((c) => c[1])).size === naturals.length;
}

const RESULT = {
  pure: { kind: 'pure', label: 'Pure life ✓', valid: true, life: true, pure: true },
  impure: { kind: 'impure', label: 'Life with joker ✓', valid: true, life: true, pure: false },
  set: { kind: 'set', label: 'Set ✓', valid: true, life: false, pure: false },
  jokers: { kind: 'jokers', label: 'Jokers ✓', valid: true, life: false, pure: false },
  invalid: { kind: 'invalid', label: 'Not valid', valid: false, life: false, pure: false },
};

// Classify one group of cards.
export function analyzeGroup(cards, wildRank = null) {
  if (!Array.isArray(cards) || cards.length < 3) return RESULT.invalid;
  const printed = cards.filter(isPrinted);
  const plain = cards.filter((c) => !isPrinted(c)); // wild-rank cards count as natural here
  // Pure: no substitutes. A wild-rank card in its natural place is fine.
  if (printed.length === 0 && runFits(cards, 0)) return RESULT.pure;
  const jokers = cards.filter((c) => isJoker(c, wildRank));
  const naturals = cards.filter((c) => !isJoker(c, wildRank));
  if (runFits(naturals, jokers.length)) return RESULT.impure;
  if (setFits(plain, printed.length) || setFits(naturals, jokers.length)) return RESULT.set;
  // A group made only of jokers is valid filler, but never counts as a life.
  if (naturals.length === 0) return RESULT.jokers;
  return RESULT.invalid;
}

// Check a full declaration: `groups` must hold exactly the 13 cards kept.
export function validateShow(groups, wildRank = null) {
  const count = groups.reduce((n, g) => n + g.length, 0);
  if (count !== HAND_SIZE) return { ok: false, reason: `All ${HAND_SIZE} cards must be in groups` };
  const results = groups.map((g) => analyzeGroup(g, wildRank));
  const missing = [];
  if (!results.some((r) => r.pure)) missing.push('Need a pure life');
  if (results.filter((r) => r.life).length < 2) missing.push('Need a second life');
  const bad = results.filter((r) => !r.valid).length;
  if (bad) missing.push(bad === 1 ? '1 group is not valid' : `${bad} groups are not valid`);
  return missing.length ? { ok: false, reason: missing.join(' · ') } : { ok: true, reason: '' };
}

// Check a declaration made with slots: [1st life, 2nd life, group 3, group 4].
// Slot 1 must be a pure sequence, slot 2 any sequence, slots 3–4 a set or sequence (or empty).
export const SLOT_NAMES = ['1st life', '2nd life', 'Group 3', 'Group 4'];
export function validateDeclare(slots, wildRank = null) {
  const g = [0, 1, 2, 3].map((i) => (Array.isArray(slots[i]) ? slots[i] : []));
  const count = g.reduce((n, x) => n + x.length, 0);
  if (count !== HAND_SIZE) return { ok: false, reason: `Place all ${HAND_SIZE} cards in the slots` };
  const problems = [];
  if (!analyzeGroup(g[0], wildRank).pure) problems.push('1st life must be a pure sequence (no joker)');
  if (!analyzeGroup(g[1], wildRank).life) problems.push('2nd life must be a sequence');
  for (const i of [2, 3]) {
    if (g[i].length && !analyzeGroup(g[i], wildRank).valid) problems.push(`${SLOT_NAMES[i]} is not a valid set or sequence`);
  }
  return problems.length ? { ok: false, reason: problems.join(' · ') } : { ok: true, reason: '' };
}

// Sort order for display: by suit, then rank; jokers last.
export function sortCards(cards, wildRank = null) {
  const key = (c) => (isJoker(c, wildRank) ? 1000 : SUITS.indexOf(c[1]) * 100 + rankNum(c[0]));
  return cards.slice().sort((a, b) => key(a) - key(b) || (a < b ? -1 : 1));
}

// Split cards into one group per suit, plus one group of jokers.
export function suitGroups(cards, wildRank = null) {
  const by = { S: [], H: [], D: [], C: [], J: [] };
  for (const c of sortCards(cards, wildRank)) by[isJoker(c, wildRank) ? 'J' : c[1]].push(c);
  return ['S', 'H', 'C', 'D', 'J'].map((k) => by[k]).filter((g) => g.length);
}

// ---------- Host-side game engine ----------

const nameOf = (st, uid) => (st.names && st.names[uid]) || 'Someone';
function addLog(st, text) {
  st.log = (st.log || []).concat(text).slice(-12);
}

export function newRound({ players, names, jokers, round = 1, rng = Math.random }) {
  if (players.length < MIN_PLAYERS || players.length > MAX_PLAYERS) throw new Error('Need 2–6 players');
  const deck = shuffle(makeDeck(decksFor(players.length), jokers), rng);
  let wild = null;
  if (jokers) wild = deck.splice(deck.findIndex((c) => !isPrinted(c)), 1)[0];
  const hands = {};
  for (const p of players) hands[p] = deck.splice(0, HAND_SIZE);
  const open = [deck.pop()];
  const st = {
    round, players: players.slice(), names: { ...names }, jokers: !!jokers, wild,
    deck, open, hands, turn: Math.floor(rng() * players.length), phase: 'draw',
    tookOpen: null, winner: null, winGroups: null, log: [], seq: 1,
  };
  addLog(st, `Round ${round} dealt — ${nameOf(st, players[st.turn])} goes first`);
  return st;
}

// Firebase drops empty arrays; restore them after loading saved state.
export function normalizeState(st) {
  if (!st) return st;
  st.deck = st.deck || [];
  st.open = st.open || [];
  st.log = st.log || [];
  st.hands = st.hands || {};
  for (const p of st.players || []) st.hands[p] = st.hands[p] || [];
  st.names = st.names || {};
  st.tookOpen = st.tookOpen || null;
  st.wild = st.wild || null;
  st.winner = st.winner || null;
  st.wrong = st.wrong || null;
  st.wrongReason = st.wrongReason || null;
  st.winGroups = st.winGroups || null;
  // Firebase may return a list with an empty slot as an object or with holes.
  if (st.winGroups && !Array.isArray(st.winGroups)) st.winGroups = [0, 1, 2, 3].map((i) => st.winGroups[i] || []);
  if (Array.isArray(st.winGroups)) st.winGroups = st.winGroups.map((g) => g || []);
  return st;
}

export const wildRankOf = (st) => (st.jokers && st.wild ? st.wild[0] : null);

// Apply a player's intent. Returns { state, error }; on error state is unchanged.
export function applyMove(state, uid, move, rng = Math.random) {
  const fail = (error) => ({ state, error });
  if (!move || typeof move.type !== 'string') return fail('Unknown move');
  if (state.phase === 'ended') return fail('The round is over');
  if (state.players[state.turn] !== uid) return fail("It's not your turn");
  const st = structuredClone(state);
  const hand = st.hands[uid];
  const who = nameOf(st, uid);

  if (move.type === 'draw') {
    if (st.phase !== 'draw') return fail('You already took a card — throw one');
    let card;
    if (move.src === 'open') {
      if (!st.open.length) return fail('The open pile is empty');
      card = st.open.pop();
      st.tookOpen = card;
      addLog(st, `${who} took the open card ${cardLabel(card)}`);
    } else {
      if (!st.deck.length && st.open.length > 1) {
        const top = st.open.pop();
        st.deck = shuffle(st.open, rng);
        st.open = [top];
        addLog(st, 'Deck ran out — open pile reshuffled');
      }
      if (!st.deck.length) return fail('The deck is empty — take the open card');
      card = st.deck.pop();
      st.tookOpen = null;
      addLog(st, `${who} took a card from the deck`);
    }
    hand.push(card);
    st.phase = 'discard';
  } else if (move.type === 'discard') {
    if (st.phase !== 'discard') return fail('Take a card first');
    const i = hand.indexOf(move.card);
    if (i < 0) return fail("That card isn't in your hand");
    if (move.card === st.tookOpen) return fail("You can't throw the card you just took from the open pile");
    hand.splice(i, 1);
    st.open.push(move.card);
    st.tookOpen = null;
    st.phase = 'draw';
    st.turn = (st.turn + 1) % st.players.length;
    addLog(st, `${who} threw ${cardLabel(move.card)}`);
  } else if (move.type === 'show') {
    if (st.phase !== 'discard') return fail('Take a card first, then Show');
    const slotMode = move.slots != null;
    const pick = (x) => (Array.isArray(x) ? x.filter((c) => typeof c === 'string') : []);
    const groups = slotMode
      ? [0, 1, 2, 3].map((i) => pick(move.slots[i]))
      : (Array.isArray(move.groups) ? move.groups.filter(Array.isArray) : []);
    const used = [...groups.flat(), move.discard];
    const handSet = new Set(hand);
    if (used.length !== hand.length || new Set(used).size !== used.length || !used.every((c) => handSet.has(c)))
      return fail('Your groups do not match your hand — try again');
    if (move.discard === st.tookOpen) return fail("You can't throw the card you just took from the open pile");
    const v = slotMode ? validateDeclare(groups, wildRankOf(st)) : validateShow(groups, wildRankOf(st));
    if (!v.ok && slotMode) {
      // Declaring is final: a wrong declaration ends the round with no winner.
      st.winGroups = groups;
      st.winSlots = true;
      st.winner = null;
      st.wrong = uid;
      st.wrongReason = v.reason;
      st.phase = 'ended';
      addLog(st, `🙈 ${who} made a wrong show`);
      st.seq = (st.seq || 0) + 1;
      return { state: st, error: null };
    }
    if (!v.ok) return fail('Not a valid show yet — ' + v.reason);
    hand.splice(hand.indexOf(move.discard), 1);
    st.open.push(move.discard);
    st.winner = uid;
    st.winGroups = groups;
    st.winSlots = slotMode;
    st.phase = 'ended';
    addLog(st, `🎉 ${who} made a valid show and won!`);
  } else if (move.type === 'wrongshow') {
    // "Sorry, wrong show": the round ends with no winner; everyone sees the attempt.
    if (st.phase !== 'discard') return fail('Take a card first');
    const pick = (x) => (Array.isArray(x) ? x.filter((c) => typeof c === 'string' && hand.includes(c)) : []);
    const raw = move.slots || {};
    st.winGroups = [0, 1, 2, 3].map((i) => pick(raw[i]));
    st.winSlots = true;
    st.winner = null;
    st.wrong = uid;
    st.phase = 'ended';
    addLog(st, `🙈 ${who} made a wrong show`);
  } else {
    return fail('Unknown move');
  }
  st.seq = (st.seq || 0) + 1;
  return { state: st, error: null };
}

// What every player may see (no hidden cards, except all hands once the round ends).
export function publicView(st) {
  const counts = {};
  for (const p of st.players) counts[p] = st.hands[p].length;
  const view = {
    round: st.round, players: st.players, names: st.names, jokers: st.jokers, wild: st.wild,
    turn: st.players[st.turn], phase: st.phase, openTop: st.open[st.open.length - 1] || null,
    openCount: st.open.length, deckCount: st.deck.length, counts, log: st.log.slice(-6),
    winner: st.winner, wrong: st.wrong || null, wrongReason: st.wrongReason || null, seq: st.seq,
  };
  if (st.phase === 'ended') {
    const hands = {};
    for (const p of st.players) hands[p] = sortCards(st.hands[p], wildRankOf(st));
    view.reveal = { groups: st.winGroups, hands, slots: !!st.winSlots };
  }
  return view;
}

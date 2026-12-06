import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeGroup, validateShow, validateDeclare, makeDeck, newRound, applyMove, publicView, normalizeState, suitGroups,
} from './rules.js';

const kind = (cards, wild = null) => analyzeGroup(cards, wild).kind;

test('ace low A-2-3 is a pure life', () => {
  assert.equal(kind(['AS0', '2S0', '3S0']), 'pure');
});

test('ace high Q-K-A is a pure life', () => {
  assert.equal(kind(['QH0', 'KH0', 'AH0']), 'pure');
});

test('K-A-2 wrap-around is invalid', () => {
  assert.equal(kind(['KD0', 'AD0', '2D0']), 'invalid');
});

test('K-A-2 stays invalid even with a joker making 4 cards', () => {
  assert.equal(kind(['KD0', 'AD0', '2D0', 'XJ0']), 'invalid');
});

test('mixed suits or gaps are not a sequence', () => {
  assert.equal(kind(['4H0', '5S0', '6H0']), 'invalid');
  assert.equal(kind(['4H0', '5H0', '7H0']), 'invalid');
});

test('wild-joker card in its natural place keeps the life pure', () => {
  // 5s are wild; 4♥ 5♥ 6♥ is still pure.
  assert.equal(kind(['4H0', '5H0', '6H0'], '5'), 'pure');
});

test('wild-joker card used as a substitute makes it a life with joker', () => {
  // 5♠ stands in for 5♥.
  assert.equal(kind(['4H0', '5S0', '6H0'], '5'), 'impure');
  assert.equal(kind(['4H0', '5S0', '7H0'], '5'), 'invalid'); // one joker can't fill two gaps
});

test('printed joker is never pure', () => {
  assert.equal(kind(['4H0', 'XJ0', '6H0'], null), 'impure');
  assert.equal(kind(['4H0', 'XJ0', '6H0'], '9'), 'impure');
});

test('sets: 3 and 4 different suits are valid; 5 cards are not', () => {
  assert.equal(kind(['7H0', '7S0', '7D0']), 'set');
  assert.equal(kind(['7H0', '7S0', '7D0', '7C0']), 'set');
  assert.equal(kind(['7H0', '7S0', '7D0', '7C0', '7H1']), 'invalid');
});

test('set with duplicate suits from two decks is invalid', () => {
  assert.equal(kind(['7H0', '7H1', '7S0']), 'invalid');
  assert.equal(kind(['7H0', '7H1', '7S0', '7D0']), 'invalid');
});

test('set with jokers', () => {
  assert.equal(kind(['7H0', '7S0', 'XJ0']), 'set');
  assert.equal(kind(['7H0', '7S0', '3D0'], '3'), 'set');
  assert.equal(kind(['5H0', '5S0', '5D0'], '5'), 'set'); // natural set of the wild rank
});

test('joker-only edge cases', () => {
  // A group made only of jokers is valid filler but not a life.
  const g = analyzeGroup(['XJ0', 'XJ1', 'XJ2']);
  assert.equal(g.kind, 'jokers');
  assert.equal(g.valid, true);
  assert.equal(g.life, false);
  assert.equal(kind(['XJ0', '5S0', '5C1'], '5'), 'set'); // two natural 5s + joker
  assert.equal(kind(['XJ0', '5S0', '5S1'], '5'), 'jokers'); // all wild, same suit
  // One natural card plus two jokers is a life with joker.
  assert.equal(kind(['9C0', 'XJ0', 'XJ1']), 'impure');
  // Fewer than 3 cards is never valid, even all jokers.
  assert.equal(kind(['XJ0', 'XJ1']), 'invalid');
  // Jokers OFF (no wild rank): rank 5 cards are just normal cards.
  assert.equal(kind(['5S0', '5C0', '5H0']), 'set');
});

test('valid show: pure + life with joker + sets', () => {
  const groups = [
    ['AS0', '2S0', '3S0'],
    ['4H0', 'XJ0', '6H0', '7H0'],
    ['9C0', '9D0', '9H0'],
    ['KS0', 'KD0', 'KC0'],
  ];
  assert.deepEqual(validateShow(groups, null), { ok: true, reason: '' });
});

test('show without a pure life is rejected with a clear reason', () => {
  const groups = [
    ['AS0', 'XJ1', '3S0'],
    ['4H0', 'XJ0', '6H0', '7H0'],
    ['9C0', '9D0', '9H0'],
    ['KS0', 'KD0', 'KC0'],
  ];
  const r = validateShow(groups, null);
  assert.equal(r.ok, false);
  assert.match(r.reason, /Need a pure life/);
});

test('show with only one life needs a second life', () => {
  const groups = [
    ['AS0', '2S0', '3S0'],
    ['4H0', '4D0', '4C0'],
    ['9C0', '9D0', '9H0'],
    ['KS0', 'KD0', 'KC0', 'XJ0'],
  ];
  const r = validateShow(groups, null);
  assert.equal(r.ok, false);
  assert.match(r.reason, /second life/);
});

test('jokers-only group does not count as the second life', () => {
  const groups = [
    ['AS0', '2S0', '3S0', '4S0'],
    ['XJ0', 'XJ1', 'XJ2'],
    ['9C0', '9D0', '9H0'],
    ['KS0', 'KD0', 'KC0'],
  ];
  assert.match(validateShow(groups, null).reason, /second life/);
});

test('two pure lives with jokers OFF', () => {
  const groups = [
    ['AS0', '2S0', '3S0'],
    ['5H0', '6H0', '7H0', '8H0'],
    ['9C0', '9D0', '9H0'],
    ['KS0', 'KD0', 'KC0'],
  ];
  assert.equal(validateShow(groups, null).ok, true);
});

test('show must use exactly 13 cards and all groups valid', () => {
  assert.equal(validateShow([['AS0', '2S0', '3S0']], null).ok, false);
  const groups = [
    ['AS0', '2S0', '3S0'],
    ['5H0', '6H0', '7H0', '8H0'],
    ['9C0', '9D0', '2H0'],
    ['KS0', 'KD0', 'KC0'],
  ];
  assert.match(validateShow(groups, null).reason, /1 group is not valid/);
});

test('deck sizes', () => {
  assert.equal(makeDeck(1, true).length, 54);
  assert.equal(makeDeck(2, true).length, 108);
  assert.equal(makeDeck(2, false).length, 104);
  assert.equal(new Set(makeDeck(2, true)).size, 108);
});

test('suitGroups puts jokers in their own group', () => {
  const g = suitGroups(['XJ0', '3H0', 'AS0', '5C0', '5D0'], '5');
  assert.deepEqual(g, [['AS0'], ['3H0'], ['5C0', '5D0', 'XJ0']]);
});

// Deterministic RNG for engine tests.
function seeded(seed) {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
}

test('dealing: 13 cards each, 2 decks for 3 players, open card and wild joker', () => {
  const st = newRound({ players: ['a', 'b', 'c'], names: { a: 'A', b: 'B', c: 'C' }, jokers: true, rng: seeded(7) });
  for (const p of ['a', 'b', 'c']) assert.equal(st.hands[p].length, 13);
  assert.equal(st.open.length, 1);
  assert.ok(st.wild && st.wild[0] !== 'X');
  assert.equal(st.deck.length + 39 + 1 + 1, 108);
  const two = newRound({ players: ['a', 'b'], names: {}, jokers: false, rng: seeded(3) });
  assert.equal(two.deck.length + 26 + 1, 52);
  assert.equal(two.wild, null);
});

test('turns: draw, no throwing the open card just taken, discard, next player', () => {
  let st = newRound({ players: ['a', 'b', 'c'], names: { a: 'A', b: 'B', c: 'C' }, jokers: true, rng: seeded(11) });
  const cur = st.players[st.turn];
  const other = st.players[(st.turn + 1) % 3];
  assert.match(applyMove(st, other, { type: 'draw', src: 'deck' }).error, /not your turn/);
  assert.match(applyMove(st, cur, { type: 'discard', card: st.hands[cur][0] }).error, /Take a card/);
  const top = st.open[0];
  let r = applyMove(st, cur, { type: 'draw', src: 'open' });
  assert.equal(r.error, null);
  st = r.state;
  assert.equal(st.hands[cur].length, 14);
  assert.match(applyMove(st, cur, { type: 'discard', card: top }).error, /just took/);
  assert.match(applyMove(st, cur, { type: 'draw', src: 'deck' }).error, /already/);
  const throwCard = st.hands[cur].find((c) => c !== top);
  r = applyMove(st, cur, { type: 'discard', card: throwCard });
  assert.equal(r.error, null);
  assert.equal(r.state.players[r.state.turn], other);
  assert.equal(publicView(r.state).openTop, throwCard);
  assert.equal(publicView(r.state).counts[cur], 13);
});

test('empty deck reshuffles the open pile except its top card', () => {
  let st = newRound({ players: ['a', 'b'], names: {}, jokers: false, rng: seeded(5) });
  st.open = st.open.concat(st.deck.slice(0, 10));
  st.deck = [];
  const top = st.open[st.open.length - 1];
  const p = st.players[st.turn];
  const r = applyMove(st, p, { type: 'draw', src: 'deck' }, seeded(9));
  assert.equal(r.error, null);
  assert.deepEqual(r.state.open, [top]);
  assert.equal(r.state.deck.length, 9);
});

test('show: invalid keeps the turn, valid ends the round', () => {
  let st = newRound({ players: ['a', 'b'], names: { a: 'A', b: 'B' }, jokers: false, rng: seeded(2) });
  const p = st.players[st.turn];
  st.hands[p] = ['AS0', '2S0', '3S0', '5H0', '6H0', '7H0', '8H0', '9C0', '9D0', '9H0', 'KS0', 'KD0', 'KC0', '4D0'];
  st.phase = 'discard';
  const bad = [['AS0', '2S0', '3S0'], ['5H0', '6H0', '7H0', '8H0'], ['9C0', '9D0', '9H0'], ['KS0', 'KD0', '4D0']];
  let r = applyMove(st, p, { type: 'show', groups: bad, discard: 'KC0' });
  assert.match(r.error, /Not a valid show yet/);
  assert.equal(r.state, st);
  const good = [['AS0', '2S0', '3S0'], ['5H0', '6H0', '7H0', '8H0'], ['9C0', '9D0', '9H0'], ['KS0', 'KD0', 'KC0']];
  assert.match(applyMove(st, p, { type: 'show', groups: good, discard: 'QH0' }).error, /do not match/);
  r = applyMove(st, p, { type: 'show', groups: good, discard: '4D0' });
  assert.equal(r.error, null);
  assert.equal(r.state.winner, p);
  const view = publicView(r.state);
  assert.equal(view.phase, 'ended');
  assert.deepEqual(view.reveal.groups, good);
  assert.match(applyMove(r.state, p, { type: 'draw', src: 'deck' }).error, /over/);
});

test('normalizeState restores arrays Firebase drops', () => {
  const st = normalizeState({ players: ['a'], hands: {}, names: {} });
  assert.deepEqual(st.deck, []);
  assert.deepEqual(st.open, []);
  assert.deepEqual(st.hands.a, []);
});

test('declare with slots: 1st pure, 2nd any life, rest sets or sequences', () => {
  const ok = [['AS0', '2S0', '3S0'], ['4H0', 'XJ0', '6H0', '7H0'], ['9C0', '9D0', '9H0'], ['KS0', 'KD0', 'KC0']];
  assert.deepEqual(validateDeclare(ok, null), { ok: true, reason: '' });
  // Lives swapped: the 1st slot must be the pure one.
  const swapped = [ok[1], ok[0], ok[2], ok[3]];
  assert.match(validateDeclare(swapped, null).reason, /1st life must be a pure sequence/);
  // A set in the 2nd-life slot is not a life.
  assert.match(validateDeclare([ok[0], ok[2], ok[1], ok[3]], null).reason, /2nd life must be a sequence/);
  // Bad group 4.
  assert.match(validateDeclare([ok[0], ok[1], ok[2], ['KS0', 'KD0', '2C0']], null).reason, /Group 4 is not a valid/);
  // Long lives can leave slots empty.
  const long = [['AS0', '2S0', '3S0', '4S0', '5S0', '6S0', '7S0'], ['9H0', 'TH0', 'JH0'], ['QD0', 'QC0', 'QH0'], []];
  assert.equal(validateDeclare(long, null).ok, true);
  assert.match(validateDeclare([ok[0], ok[1], ok[2], []], null).reason, /Place all 13/);
});

test('show move with slots goes through the engine', () => {
  let st = newRound({ players: ['a', 'b'], names: { a: 'A', b: 'B' }, jokers: false, rng: seeded(4) });
  const p = st.players[st.turn];
  st.hands[p] = ['AS0', '2S0', '3S0', '5H0', '6H0', '7H0', '8H0', '9C0', '9D0', '9H0', 'KS0', 'KD0', 'KC0', '4D0'];
  st.phase = 'discard';
  const slots = [['5H0', '6H0', '7H0', '8H0'], ['AS0', '2S0', '3S0'], ['9C0', '9D0', '9H0'], ['KS0', 'KD0', 'KC0']];
  // Both pure, so either order is fine.
  let r = applyMove(st, p, { type: 'show', slots, discard: '4D0' });
  assert.equal(r.error, null);
  assert.equal(publicView(r.state).reveal.slots, true);
  // Pair of 9s plus a stray card in group 3: invalid, turn continues.
  const bad = [['5H0', '6H0', '7H0', '8H0'], ['AS0', '2S0', '3S0'], ['9C0', '9D0', 'KC0'], ['KS0', 'KD0', '9H0']];
  // Declaring is final: a wrong declaration ends the round as a wrong show.
  r = applyMove(st, p, { type: 'show', slots: bad, discard: '4D0' });
  assert.equal(r.error, null);
  let v = publicView(r.state);
  assert.equal(v.phase, 'ended');
  assert.equal(v.winner, null);
  assert.equal(v.wrong, p);
  assert.match(v.wrongReason, /Group 3 is not a valid/);
  // Firebase drops empty slots: an object with a missing key still works.
  const sparse = { 0: ['AS0', '2S0', '3S0'], 1: ['5H0', '6H0', '7H0', '8H0'], 3: ['9C0', '9D0', '9H0', 'KS0', 'KD0', 'KC0'] };
  r = applyMove(st, p, { type: 'show', slots: sparse, discard: '4D0' });
  assert.match(publicView(r.state).wrongReason, /Group 4 is not a valid/);
  // Cards that don't match the hand are refused without ending the round.
  assert.match(applyMove(st, p, { type: 'show', slots: [['AS0']], discard: '4D0' }).error, /do not match/);
});

test('sorry, wrong show: round ends with no winner and the attempt is revealed', () => {
  const st = newRound({ players: ['a', 'b'], names: { a: 'A', b: 'B' }, jokers: true, rng: seeded(8) });
  const p = st.players[st.turn];
  assert.match(applyMove(st, p, { type: 'wrongshow', slots: [] }).error, /Take a card first/);
  const drawn = applyMove(st, p, { type: 'draw', src: 'deck' }).state;
  const h = drawn.hands[p];
  const r = applyMove(drawn, p, { type: 'wrongshow', slots: [h.slice(0, 3), h.slice(3, 6), ['NOTMINE'], []] });
  assert.equal(r.error, null);
  const v = publicView(r.state);
  assert.equal(v.phase, 'ended');
  assert.equal(v.winner, null);
  assert.equal(v.wrong, p);
  assert.deepEqual(v.reveal.groups[2], []); // cards not in the hand are ignored
  assert.equal(v.reveal.hands[p].length, 14);
  assert.match(v.log[v.log.length - 1], /wrong show/);
});

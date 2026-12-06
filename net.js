// net.js — Firebase sync. The room creator's browser also runs the Host, which owns the deck.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { getAuth, signInAnonymously } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import {
  getDatabase, ref, get, set, update, push, remove, onValue, onChildAdded, onDisconnect,
  serverTimestamp, query, orderByValue, endAt, limitToFirst,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js';
import { firebaseConfig } from './firebase-config.js';
import * as R from './rules.js';

const HOUR = 3600 * 1000;
let db = null;
let uid = null;
let localHost = null;
let testProfile = '';

export const isConfigured = () => !!firebaseConfig.apiKey && !firebaseConfig.apiKey.startsWith('PASTE');
const roomPath = (code, path = '') => `rooms/${code}${path ? '/' + path : ''}`;
const roomRef = (code, path) => ref(db, roomPath(code, path));

// `profile` gives a separate anonymous identity (used only to test several players in one browser).
export async function connect(profile) {
  testProfile = profile || '';
  const app = profile ? initializeApp(firebaseConfig, 'player-' + profile) : initializeApp(firebaseConfig);
  const auth = getAuth(app);
  db = getDatabase(app);
  await auth.authStateReady();
  if (!auth.currentUser) await signInAnonymously(auth);
  uid = auth.currentUser.uid;
  sweepOldRooms().catch(() => {});
  return uid;
}

export function onConnected(cb) {
  return onValue(ref(db, '.info/connected'), (s) => cb(!!s.val()));
}

function randomCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let s = '';
  for (let i = 0; i < 4; i++) s += A[Math.floor(Math.random() * A.length)];
  return s;
}

export async function getMeta(code) {
  return (await get(roomRef(code, 'meta'))).val();
}

export async function getPlayers(code) {
  return (await get(roomRef(code, 'players'))).val() || {};
}

export async function createRoom(name) {
  for (let i = 0; i < 20; i++) {
    const code = randomCode();
    if (await getMeta(code)) continue;
    await set(roomRef(code, 'meta'), {
      host: uid, createdAt: serverTimestamp(), lastActive: serverTimestamp(), status: 'lobby', jokers: true,
    });
    await set(ref(db, 'roomIndex/' + code), serverTimestamp());
    await joinRoom(code, name);
    return code;
  }
  throw new Error('Could not find a free room code');
}

export async function joinRoom(code, name) {
  const me = roomRef(code, 'players/' + uid);
  const snap = await get(me);
  if (snap.exists()) await update(me, { name });
  else await set(me, { name, joined: serverTimestamp() });
}

// Subscribe to everything this player may see. cb(key, value) with key in
// meta | players | presence | pub | hand. Returns an unsubscribe function.
export function watchRoom(code, cb) {
  const offs = [
    onValue(roomRef(code, 'meta'), (s) => cb('meta', s.val())),
    onValue(roomRef(code, 'players'), (s) => cb('players', s.val() || {})),
    onValue(roomRef(code, 'presence'), (s) => cb('presence', s.val() || {})),
    onValue(roomRef(code, 'public'), (s) => cb('pub', s.val())),
    onValue(roomRef(code, 'hands/' + uid), (s) => cb('hand', s.val())),
  ];
  const pres = roomRef(code, 'presence/' + uid);
  offs.push(onConnected((on) => {
    if (on) onDisconnect(pres).remove().then(() => set(pres, true)).catch(() => {});
  }));
  return () => {
    offs.forEach((off) => off());
    remove(pres).catch(() => {});
  };
}

export function setJokers(code, on) {
  return update(roomRef(code, 'meta'), { jokers: !!on });
}

// Send an intent. The host's own moves skip the database round-trip.
export function sendMove(code, move) {
  const m = { ...move, uid };
  if (localHost && localHost.code === code) {
    localHost.enqueue(null, m);
    return Promise.resolve();
  }
  return push(roomRef(code, 'moves'), { ...m, at: serverTimestamp() });
}

export function leavePlayers(code) {
  return remove(roomRef(code, 'players/' + uid)).catch(() => {});
}

export async function endRoom(code) {
  if (localHost && localHost.code === code) localHost.stop();
  await update(ref(db), { [roomPath(code)]: null, ['roomIndex/' + code]: null });
}

// Anyone may delete rooms idle for over an hour; the security rules enforce the age.
async function sweepOldRooms() {
  const q = query(ref(db, 'roomIndex'), orderByValue(), endAt(Date.now() - HOUR - 5 * 60 * 1000), limitToFirst(20));
  const snap = await get(q);
  const codes = Object.keys(snap.val() || {});
  for (const code of codes) {
    try {
      await remove(roomRef(code));
      await remove(ref(db, 'roomIndex/' + code));
    } catch (e) { /* room still in use */ }
  }
}

// ---------- Host: only runs in the room creator's browser ----------
export class Host {
  constructor(code) {
    this.code = code;
    this.state = null;
    this.chain = Promise.resolve();
    this.offs = [];
  }

  async start() {
    localHost = this;
    if (testProfile) window.__rummyHost = this; // test hook, only with ?player=N
    const saved = (await get(roomRef(this.code, 'hostState'))).val();
    this.state = saved ? R.normalizeState(saved) : null;
    this.offs.push(onChildAdded(roomRef(this.code, 'moves'), (s) => this.enqueue(s.key, s.val())));
    const beat = setInterval(() => this.write({}).catch(() => {}), 5 * 60 * 1000);
    this.offs.push(() => clearInterval(beat));
  }

  stop() {
    this.offs.forEach((off) => off());
    this.offs = [];
    if (localHost === this) localHost = null;
  }

  enqueue(key, move) {
    this.chain = this.chain.then(() => this.process(key, move)).catch((e) => console.error('host', e));
  }

  // Root-level multi-path write so room data and roomIndex stay in step.
  write(paths) {
    const u = {};
    for (const [p, v] of Object.entries(paths)) u[roomPath(this.code, p)] = v;
    u[roomPath(this.code, 'meta/lastActive')] = serverTimestamp();
    u['roomIndex/' + this.code] = serverTimestamp();
    return update(ref(db), u);
  }

  async process(key, move) {
    const paths = {};
    if (key) paths['moves/' + key] = null;
    const from = move && move.uid;
    let error = null;
    let changed = false;

    if (move.type === 'react') {
      // Emoji reaction: shown to everyone, no effect on the game.
      const i = Number(move.e);
      if (this.state && Number.isInteger(i) && i >= 0 && i < 20) paths['public/react'] = { uid: from, e: i, at: Date.now() };
      return this.write(paths);
    }
    if (move.type === 'start' || move.type === 'again') {
      const ended = !this.state || this.state.phase === 'ended';
      if (move.type === 'start' && from !== uid) error = 'Only the room creator can start';
      else if (!ended) error = move.type === 'again' ? 'The round is still going' : null;
      else {
        const all = await getPlayers(this.code);
        const players = Object.keys(all)
          .sort((a, b) => (all[a].joined || 0) - (all[b].joined || 0) || (a < b ? -1 : 1))
          .slice(0, R.MAX_PLAYERS);
        if (players.length < R.MIN_PLAYERS) error = 'Need at least 2 players to start';
        else {
          const names = {};
          for (const p of players) names[p] = all[p].name;
          const jokers = this.state ? this.state.jokers : (await getMeta(this.code)).jokers !== false;
          this.state = R.newRound({ players, names, jokers, round: (this.state ? this.state.round : 0) + 1 });
          const hands = {};
          for (const p of players) hands[p] = { cards: this.state.hands[p], round: this.state.round };
          paths.hands = hands;
          changed = true;
        }
      }
    } else if (!this.state) {
      error = 'The game has not started yet';
    } else {
      const r = R.applyMove(this.state, from, move);
      if (r.error) error = r.error;
      else {
        this.state = r.state;
        paths['hands/' + from + '/cards'] = this.state.hands[from];
        changed = true;
      }
    }

    if (changed) {
      paths.hostState = this.state;
      paths.public = R.publicView(this.state);
      paths['meta/status'] = 'playing';
    }
    if (error && from) paths['hands/' + from + '/notice'] = { text: error, at: Date.now() };
    await this.write(paths);
  }
}

// app.js — UI. Talks to net.js; uses rules.js only for display (badges, sorting).
import * as R from './rules.js';
import * as Net from './net.js';

const $app = document.getElementById('app');
const $banner = document.getElementById('banner');
const $toast = document.getElementById('toast');

const params = new URLSearchParams(location.search);
// ?player=2 gives this tab its own identity — only for testing several players on one computer.
const profile = (params.get('player') || '').replace(/[^\w-]/g, '').slice(0, 10);
const LS = (k) => `rummy${profile ? '.' + profile : ''}.${k}`;
const store = {
  get: (k) => localStorage.getItem(LS(k)),
  set: (k, v) => localStorage.setItem(LS(k), v),
  del: (k) => localStorage.removeItem(LS(k)),
};

const REACTIONS = [
  ['😂', 'Haha!'], ['😜', 'Too slow!'], ['😎', 'Easy!'], ['🏆', 'I win!'], ['🤞', 'Come on…'],
  ['😭', 'Noooo'], ['😡', 'Grrr'], ['🙏', 'Please!'], ['🔥', 'On fire!'], ['👏', 'Well played'],
];
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const EASE = 'cubic-bezier(.22,.9,.26,1)';

const S = {
  uid: null, code: null, meta: null, players: {}, presence: {}, pub: null, hand: null,
  connected: true, everConnected: false, unwatch: null, host: null, metaLoaded: false,
  arr: null, arrKey: null, selected: new Set(), fresh: new Set(),
  pending: 0, seenNotice: undefined, lastTurnMine: false, dragging: false, dirty: false,
  screen: 'loading', busy: false,
  upright: false,
  hidden: new Set(), flyFrom: null, menu: false, declare: null, tray: false, reactAt: undefined, reactCool: 0,
};

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nameOf = (uid) => (S.pub && S.pub.names && S.pub.names[uid]) || (S.players[uid] && S.players[uid].name) || 'Someone';
const wildRank = () => (S.pub && S.pub.jokers && S.pub.wild ? S.pub.wild[0] : null);
const isHost = () => S.meta && S.meta.host === S.uid;
const inviteUrl = () => `${location.origin}${location.pathname}?room=${S.code}`;
const myTurn = () => S.pub && S.pub.phase !== 'ended' && S.pub.turn === S.uid;
const myCards = () => (S.hand && S.hand.cards) || [];

let toastTimer;
function toast(text, bad = false, ms = 3500) {
  const wasHidden = $toast.hidden;
  $toast.textContent = text;
  $toast.className = 'toast' + (bad ? ' bad' : '');
  $toast.hidden = false;
  if (!REDUCED) {
    $toast.animate(wasHidden
      ? [{ opacity: 0, transform: 'translate(-50%, 24px) scale(.96)' }, { opacity: 1, transform: 'translate(-50%, 0) scale(1)' }]
      : [{ transform: 'translate(-50%, 0) scale(1.05)' }, { transform: 'translate(-50%, 0) scale(1)' }], { duration: 260, easing: EASE });
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (REDUCED) { $toast.hidden = true; return; }
    $toast.animate([{ opacity: 1 }, { opacity: 0, transform: 'translate(-50%, 16px)' }], { duration: 220, easing: 'ease-in' })
      .onfinish = () => ($toast.hidden = true);
  }, ms);
}

function cardHtml(c, { cls = '', drag = false, key = false } = {}) {
  if (!c) return `<div class="card empty ${cls}"></div>`;
  const w = wildRank();
  const attrs = (drag ? ` data-card="${c}"` : '') + (drag || key ? ` data-k="c:${c}"` : '');
  if (R.isPrinted(c)) {
    return `<div class="card joker ${cls}"${attrs}><span class="r">J<br>O<br>K<br>E<br>R</span><span class="big">★</span></div>`;
  }
  const r = R.rankLabel(c[0]);
  const s = R.SUIT_SYMBOL[c[1]];
  const k = [R.isRed(c) ? 'red' : '', w && c[0] === w ? 'wildmark' : '', cls].join(' ');
  return `<div class="card ${k}"${attrs}><span class="r">${r}</span><span class="s">${s}</span><span class="big">${s}</span></div>`;
}

// ---------- boot ----------
async function boot() {
  if (!Net.isConfigured()) {
    $app.innerHTML = `<h1 class="logo">🃏 Family Rummy</h1><div class="panel"><b>Almost ready!</b><p>Paste your Firebase settings into <code>firebase-config.js</code> (see README).</p></div>`;
    return;
  }
  try {
    S.uid = await Net.connect(profile);
  } catch (e) {
    console.error(e);
    $app.innerHTML = `<h1 class="logo"><span>🃏</span> Family Rummy</h1><div class="panel">Could not connect. Check your internet and reload.<br><small class="muted">${esc(e.message)}</small></div>`;
    return;
  }
  Net.onConnected((on) => {
    S.connected = on;
    if (on) S.everConnected = true;
    updateBanner();
  });
  setInterval(updateBanner, 1000);
  S.upright = store.get('upright') === '1';
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && S.code) keepAwake();
  });

  // Reopened link or page: go straight back to my seat.
  const code = (params.get('room') || store.get('lastRoom') || '').toUpperCase();
  if (code) {
    try {
      const players = await Net.getPlayers(code);
      if (players[S.uid] && (await Net.getMeta(code))) return watch(code);
    } catch (e) { /* fall through */ }
  }
  S.screen = 'home';
  render();
}

async function enterRoom(create) {
  const name = (document.getElementById('name').value || '').trim().slice(0, 20);
  if (!name) return toast('Please type your name first', true);
  store.set('name', name);
  if (S.busy) return;
  S.busy = true;
  render();
  try {
    if (create) {
      watch(await Net.createRoom(name));
    } else {
      const el = document.getElementById('code');
      const code = ((el && el.value) || params.get('room') || '').trim().toUpperCase();
      if (!code) throw new Error('Type the room code');
      const meta = await Net.getMeta(code);
      if (!meta) throw new Error(`Room ${code} not found — check the code`);
      const players = await Net.getPlayers(code);
      if (!players[S.uid] && Object.keys(players).length >= R.MAX_PLAYERS) throw new Error('This room is full (6 players)');
      await Net.joinRoom(code, name);
      watch(code);
    }
  } catch (e) {
    toast(e.message, true);
  } finally {
    S.busy = false;
    render();
  }
}

function watch(code) {
  S.code = code;
  store.set('lastRoom', code);
  const q = new URLSearchParams(location.search);
  q.set('room', code);
  history.replaceState(null, '', '?' + q.toString());
  S.screen = 'loading';
  S.metaLoaded = false;
  S.unwatch = Net.watchRoom(code, onData);
  keepAwake();
  render();
}

function leave(goHome = true) {
  if (S.unwatch) S.unwatch();
  if (S.host) S.host.stop();
  Object.assign(S, { unwatch: null, host: null, code: null, meta: null, pub: null, hand: null, players: {}, presence: {}, arr: null, arrKey: null, seenNotice: undefined, presenceLoaded: false, pending: 0 });
  S.selected.clear();
  store.del('lastRoom');
  const q = new URLSearchParams(location.search);
  q.delete('room');
  history.replaceState(null, '', q.toString() ? '?' + q : location.pathname);
  params.delete('room');
  releaseAwake();
  S.screen = goHome ? 'home' : 'gone';
  S.menu = false;
  render();
}

// ---------- incoming data ----------
async function onData(key, val) {
  if (key === 'meta') {
    if (!val) {
      if (S.code) {
        leave(false);
        toast('This room has ended');
      }
      return;
    }
    S.meta = val;
    S.metaLoaded = true;
    if (val.host === S.uid && !S.host) {
      const host = (S.host = new Net.Host(S.code)); // set first so a second meta event can't start another
      try {
        await host.start();
      } catch (e) {
        // Not really the host (e.g. a rejected local write showed briefly): stand down.
        host.stop();
        if (S.host === host) S.host = null;
      }
    } else if (val.host !== S.uid && S.host) {
      S.host.stop();
      S.host = null;
    }
  } else if (key === 'pub') {
    const prev = S.pub;
    S.pub = val;
    if (val && (!prev || prev.seq !== val.seq || prev.round !== val.round)) { S.pending = 0; S.hidden.clear(); }
    if (val && prev && prev.round !== val.round) S.selected.clear();
    if (S.declare && !(val && val.turn === S.uid && val.phase === 'discard')) S.declare = null;
    const mine = myTurn();
    if (mine && !S.lastTurnMine && val.phase === 'draw') {
      if (navigator.vibrate) navigator.vibrate([120, 60, 120]);
    }
    S.lastTurnMine = mine;
    const rx = val && val.react;
    if (S.reactAt === undefined) S.reactAt = rx ? rx.at : 0;
    else if (rx && rx.at !== S.reactAt) {
      S.reactAt = rx.at;
      setTimeout(() => showReaction(rx.uid, rx.e), 30);
    }
    document.title = mine ? '▶ Your turn — Rummy' : 'Family Rummy';
    syncArrangement();
  } else if (key === 'hand') {
    S.hand = val;
    const n = val && val.notice;
    if (S.seenNotice === undefined) S.seenNotice = n ? n.at : 0;
    else if (n && n.at !== S.seenNotice) {
      S.seenNotice = n.at;
      S.pending = 0;
      S.hidden.clear();
      S.shake = true;
      if (S.declare) { S.declare.error = n.text.replace(/^Not a valid show yet — /, ''); S.declare.checking = false; }
      else toast(n.text, true, 5000);
    }
    syncArrangement();
  } else {
    S[key] = val;
    if (key === 'presence') S.presenceLoaded = true;
  }
  if (S.metaLoaded) S.screen = S.pub ? 'game' : 'lobby';
  updateBanner();
  render();
}

// ---------- my card arrangement (kept on this device) ----------
function saveArr() {
  if (S.arrKey) store.set(S.arrKey, JSON.stringify(S.arr));
}

function syncArrangement() {
  if (!S.pub || !S.hand) return;
  if (S.hand.round && S.hand.round !== S.pub.round) return; // new round's cards haven't arrived yet
  const key = `arr.${S.code}.${S.pub.round}`;
  if (S.arrKey !== key) {
    S.arrKey = key;
    try { S.arr = JSON.parse(store.get(key) || 'null'); } catch (e) { S.arr = null; }
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith(LS('arr.')) && k !== LS(key)) localStorage.removeItem(k);
    }
  }
  const cards = myCards();
  const have = new Set(cards);
  const placed = new Set();
  const keep = (c) => have.has(c) && !placed.has(c) && placed.add(c);
  const groups = ((S.arr && S.arr.groups) || []).map((g) => g.filter(keep)).filter((g) => g.length);
  const loose = ((S.arr && S.arr.loose) || []).filter(keep);
  const extra = cards.filter((c) => !placed.has(c));
  if (!placed.size || extra.length > 1) {
    // Fresh deal (a turn only ever adds one card): start from a tidy suit sort.
    S.arr = { groups: R.suitGroups(cards, wildRank()), loose: [] };
    S.fresh.clear();
  } else {
    S.arr = { groups, loose: loose.concat(extra) };
    if (extra.length) S.fresh = new Set(extra);
  }
  for (const c of [...S.selected]) if (!have.has(c)) S.selected.delete(c);
  saveArr();
}

// Move cards into group i, the loose row ('loose') or a new group ('new'), before card `before`.
function moveCards(ids, dest, before = null) {
  const { groups, loose } = S.arr;
  const target = dest === 'loose' ? loose : dest === 'new' ? null : groups[dest];
  const order = [...groups.flat(), ...loose];
  ids = order.filter((c) => ids.includes(c));
  for (const arr of [...groups, loose]) {
    for (const c of ids) {
      const i = arr.indexOf(c);
      if (i >= 0) arr.splice(i, 1);
    }
  }
  if (target) {
    const at = before && !ids.includes(before) ? target.indexOf(before) : -1;
    target.splice(at < 0 ? target.length : at, 0, ...ids);
  } else {
    groups.push(ids);
  }
  S.arr.groups = groups.filter((g) => g.length);
  S.selected.clear();
  saveArr();
  render();
}

function sortHand() {
  const w = wildRank();
  const keepGroups = S.arr.groups.filter((g) => R.analyzeGroup(g, w).valid);
  const rest = [...S.arr.groups.filter((g) => !keepGroups.includes(g)).flat(), ...S.arr.loose];
  S.arr = { groups: [...keepGroups, ...R.suitGroups(rest, w)], loose: [] };
  S.selected.clear();
  S.fresh.clear();
  saveArr();
  render();
}

// ---------- moves ----------
function send(move) {
  if (S.pending) return;
  S.pending = Date.now();
  render();
  Net.sendMove(S.code, move).catch((e) => {
    S.pending = 0;
    toast('Could not send: ' + e.message, true);
    render();
  });
  setTimeout(() => {
    if (S.pending && Date.now() - S.pending > 20000) { S.pending = 0; render(); }
  }, 20500);
}

function selectedOne(what) {
  if (S.selected.size !== 1) {
    toast(`Tap exactly one card to ${what}`, true);
    return null;
  }
  return [...S.selected][0];
}

const actions = {
  create: () => enterRoom(true),
  join: () => enterRoom(false),
  rejoin: (el) => { params.set('room', el.dataset.code); enterRoom(false); },
  copy: async () => {
    try { await navigator.clipboard.writeText(inviteUrl()); toast('Link copied — paste it in WhatsApp'); }
    catch (e) { prompt('Copy this link:', inviteUrl()); }
  },
  jokers: () => Net.setJokers(S.code, !(S.meta.jokers !== false)),
  start: () => send({ type: 'start' }),
  again: () => send({ type: 'again' }),
  leave: () => {
    if (S.pub && !confirm('Leave this game? You can come back with the same link.')) return;
    if (!S.pub) Net.leavePlayers(S.code);
    leave(true);
  },
  end: async () => {
    if (!confirm('End the room for everyone?')) return;
    const code = S.code;
    leave(true);
    await Net.endRoom(code).catch((e) => toast(e.message, true));
  },
  home: () => { S.screen = 'home'; render(); },
  menu: () => { S.menu = !S.menu; S.tray = false; render(); },
  declare: () => declareNow(),
  undeclare: () => { S.declare = null; S.selected.clear(); render(); },
  wrongshow: () => {
    if (!S.declare || S.pending) return;
    if (!confirm('Sorry, wrong show? This ends the round for everyone.')) return;
    send({ type: 'wrongshow', slots: S.declare.slots.map((g) => g.slice()) });
  },
  toslot: (el) => {
    if (!S.selected.size) return;
    moveDeclare(orderedSelected(), el.dataset.s === 'rest' ? 'rest' : Number(el.dataset.s));
  },
  upright: () => { S.upright = true; store.set('upright', '1'); render(); },
  landscape: async () => {
    // Android: full screen + lock sideways. iPhone: just rotate the phone.
    try {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      await screen.orientation.lock('landscape');
    } catch (e) { hint('Please turn your phone sideways'); }
  },
  tray: () => { S.tray = !S.tray; render(); },
  react: (el) => {
    S.tray = false;
    render();
    if (Date.now() < S.reactCool) return;
    S.reactCool = Date.now() + 1500;
    Net.sendMove(S.code, { type: 'react', e: Number(el.dataset.e) }).catch(() => {});
  },
  group: () => {
    if (S.selected.size < 2) return toast('Tap 2 or more cards first');
    moveCards([...S.selected], 'new');
  },
  sort: () => sortHand(),
};

const canDraw = () => myTurn() && S.pub.phase === 'draw' && !S.pending;
const canThrow = () => myTurn() && S.pub.phase === 'discard' && !S.pending;
function hint(text) { toast(text, false, 2600); }

function drawFrom(src) {
  if (!canDraw()) return hint(myTurn() ? 'You already have your card — now throw one' : `Wait for your turn`);
  if (src === 'open' && !S.pub.openTop) return;
  send({ type: 'draw', src });
}
function throwCard(c) {
  if (!canThrow()) return hint(myTurn() ? 'Take a card first' : 'Wait for your turn');
  S.hidden.add(c);
  S.selected.delete(c);
  send({ type: 'discard', card: c });
}
// Open the declare board: your groups fill the 4 slots in order; anything left waits below.
function showWith(c) {
  if (!canThrow()) return hint(myTurn() ? 'Take a card first, then Show' : 'Wait for your turn');
  const strip = (g) => g.filter((x) => x !== c);
  const groups = S.arr.groups.map(strip).filter((g) => g.length);
  const slots = [0, 1, 2, 3].map((i) => groups[i] || []);
  const rest = [...groups.slice(4).flat(), ...strip(S.arr.loose)];
  S.declare = { finish: c, slots, rest, error: '' };
  S.selected.clear();
  render();
}

// Move cards on the declare board: dest is 0–3 (a slot) or 'rest'.
function moveDeclare(ids, dest, before = null) {
  const D = S.declare;
  const lists = [...D.slots, D.rest];
  const order = lists.flat();
  ids = order.filter((c) => ids.includes(c));
  for (const l of lists) for (const c of ids) { const i = l.indexOf(c); if (i >= 0) l.splice(i, 1); }
  const target = dest === 'rest' ? D.rest : D.slots[dest];
  const at = before && !ids.includes(before) ? target.indexOf(before) : -1;
  target.splice(at < 0 ? target.length : at, 0, ...ids);
  D.error = '';
  S.selected.clear();
  render();
}

function declareNow() {
  const D = S.declare;
  if (!D || D.rest.length) return hint('Put every card into a slot first');
  if (S.pending) return;
  D.error = '';
  D.checking = true;
  D.tried = true;
  send({ type: 'show', slots: D.slots.map((g) => g.slice()), discard: D.finish });
  render();
}

$app.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  if (el.classList.contains('overlay') && e.target !== el) return; // taps inside the sheet don't close it
  const act = el.dataset.act;
  if (actions[act]) actions[act](el);
});
$app.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  if (e.target.id === 'code' || (e.target.id === 'name' && params.get('room'))) enterRoom(false);
});

// ---------- gestures: drag with finger or mouse; tap to select ----------
let G = null;

$app.addEventListener('pointerdown', (e) => {
  if (e.button > 0 || G) return;
  const card = e.target.closest('.hand [data-card], .declare [data-card]');
  const pile = e.target.closest('[data-pile]');
  if (!card && !pile) return;
  G = { id: card && card.dataset.card, pile: pile && pile.dataset.pile, el: card || pile.querySelector('.card'), x0: e.clientX, y0: e.clientY, pid: e.pointerId, started: false };
});
addEventListener('pointermove', (e) => {
  if (!G || e.pointerId !== G.pid) return;
  if (!G.started) {
    if (Math.hypot(e.clientX - G.x0, e.clientY - G.y0) < 8) return;
    if (!startDrag(e)) { G = null; return; }
  }
  e.preventDefault();
  moveDrag(e.clientX, e.clientY);
}, { passive: false });
addEventListener('pointerup', (e) => {
  if (!G || e.pointerId !== G.pid) return;
  const g = G;
  G = null;
  if (g.started) endDrag(g, e.clientX, e.clientY);
  else tap(g);
});
addEventListener('pointercancel', () => {
  if (G && G.started) endDrag(G, -1, -1);
  G = null;
});

function tap(g) {
  if (g.id) {
    if (S.selected.has(g.id)) S.selected.delete(g.id);
    else S.selected.add(g.id);
    S.fresh.delete(g.id);
    return render();
  }
  const one = S.selected.size === 1 ? [...S.selected][0] : null;
  if (g.pile === 'deck') drawFrom('deck');
  else if (g.pile === 'open') {
    if (canDraw()) drawFrom('open');
    else if (canThrow() && one) throwCard(one);
    else if (canThrow()) hint('Drag a card here to throw it');
    else drawFrom('open');
  } else if (g.pile === 'show') {
    if (canThrow() && one) showWith(one);
    else hint(canThrow() ? 'Drag your last card here to Show' : 'Show after you take a card');
  }
}

function startDrag(e) {
  if (g_isPile() && !(G.pile === 'deck' || G.pile === 'open')) return false;
  if (G.pile && !canDraw()) { drawFrom(G.pile); return false; }
  G.ids = G.id ? (S.selected.has(G.id) && S.selected.size > 1 ? orderedSelected() : [G.id]) : [];
  const r = G.el.getBoundingClientRect();
  G.rect = r;
  G.offX = G.x0 - r.left;
  G.offY = G.y0 - r.top;
  G.lastX = e.clientX;
  const gh = document.createElement('div');
  gh.className = 'dragghost ' + (G.pile ? 'pile' : 'hand');
  const cs = getComputedStyle(G.el);
  for (const v of ['--cw', '--ch', '--pw']) gh.style.setProperty(v, cs.getPropertyValue(v));
  gh.innerHTML = G.el.outerHTML + (G.ids.length > 1 ? `<span class="count">${G.ids.length}</span>` : '');
  Object.assign(gh.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  document.body.appendChild(gh);
  G.ghost = gh;
  G.started = true;
  S.dragging = true;
  for (const id of G.ids) $app.querySelector(`[data-card="${id}"]`)?.classList.add('lifted');
  document.body.classList.add('dragging', G.pile ? 'drag-pile' : 'drag-card');
  if (G.id && G.ids.length === 1 && canThrow() && !S.declare) document.body.classList.add('can-throw');
  if (navigator.vibrate) navigator.vibrate(8);
  return true;
}
function g_isPile() { return !!G.pile; }
function orderedSelected() {
  const all = S.declare ? [...S.declare.slots.flat(), ...S.declare.rest] : [...S.arr.groups.flat(), ...S.arr.loose];
  return all.filter((c) => S.selected.has(c));
}

// Which drop target is under the pointer, and what dropping there would do.
function zoneAt(g, x, y) {
  const el = document.elementFromPoint(x, y);
  if (!el) return null;
  if (g.pile) {
    const w = el.closest('.handwrap');
    return w ? { kind: 'draw', z: w } : null;
  }
  const z = el.closest('[data-drop]');
  if (!z) return null;
  const d = z.dataset.drop;
  if (S.declare) return d.startsWith('s:') ? { kind: 'slot', z, dest: d.slice(2) } : null;
  if (d === 'throw' || d === 'show') return document.body.classList.contains('can-throw') ? { kind: d, z } : null;
  if (d === 'new' || d === 'loose' || d.startsWith('g:')) return { kind: 'move', z, dest: d };
  return null;
}

function moveDrag(x, y) {
  const g = G;
  const tilt = Math.max(-14, Math.min(14, (x - g.lastX) * 1.2));
  g.lastX = x;
  g.ghost.style.transform = `translate(${x - g.offX - g.rect.left}px, ${y - g.offY - g.rect.top}px) rotate(${tilt}deg) scale(1.1)`;
  const zone = zoneAt(g, x, y);
  const z = zone && zone.z;
  if (g.overEl !== z) {
    if (g.overEl) g.overEl.classList.remove('over');
    if (z) z.classList.add('over');
    g.overEl = z;
  }
}

function insertPoint(z, x, ids) {
  const cards = [...z.querySelectorAll('[data-card]')].filter((c) => !ids.includes(c.dataset.card));
  for (let i = 0; i < cards.length; i++) {
    const r = cards[i].getBoundingClientRect();
    const next = cards[i + 1] ? cards[i + 1].getBoundingClientRect().left : r.right;
    if (x < r.left + (next - r.left) / 2) return cards[i].dataset.card;
  }
  return null;
}

function endDrag(g, x, y) {
  const zone = x < 0 ? null : zoneAt(g, x, y);
  const rect = g.ghost.getBoundingClientRect();
  if (g.overEl) g.overEl.classList.remove('over');
  document.body.classList.remove('dragging', 'drag-pile', 'drag-card', 'can-throw');
  S.dragging = false;
  if (!zone) {
    // Nothing there: the card glides back home.
    const back = g.rect;
    g.ghost.animate([{ transform: g.ghost.style.transform }, { transform: `translate(${back.left - g.rect.left}px, ${back.top - g.rect.top}px)` }], { duration: 260, easing: EASE })
      .onfinish = () => { g.ghost.remove(); $app.querySelectorAll('.lifted').forEach((c) => c.classList.remove('lifted')); };
    if (S.dirty) render();
    return;
  }
  g.ghost.remove();
  S.flyFrom = { ids: new Set(g.pile === 'open' ? [S.pub.openTop] : g.ids), deck: g.pile === 'deck', rect, at: Date.now() };
  if (zone.kind === 'draw') drawFrom(g.pile);
  else if (zone.kind === 'throw') throwCard(g.id);
  else if (zone.kind === 'show') showWith(g.id);
  else if (zone.kind === 'slot') {
    moveDeclare(g.ids, zone.dest === 'rest' ? 'rest' : Number(zone.dest), insertPoint(zone.z, x, g.ids));
    return;
  } else {
    const d = zone.dest;
    const dest = d === 'new' || d === 'loose' ? d : Number(d.slice(2));
    moveCards(g.ids, dest, d === 'new' ? null : insertPoint(zone.z, x, g.ids));
    return;
  }
  render();
}

addEventListener('resize', () => { if (S.screen === 'game') fitHand(); });
$app.addEventListener('dragstart', (e) => e.preventDefault()); // we do our own dragging

// ---------- banners & wake lock ----------
function updateBanner() {
  let text = '';
  if (S.uid && !S.connected && S.everConnected) text = 'Reconnecting…';
  else if (S.code && S.meta && S.presenceLoaded && !isHost() && !S.presence[S.meta.host]) text = `Waiting for host… (${esc(nameOf(S.meta.host))} is offline)`;
  else if (S.pending && Date.now() - S.pending > 4000) text = 'Waiting for host…';
  $banner.innerHTML = text;
  $banner.hidden = !text;
}

let wakeLock = null;
async function keepAwake() {
  try {
    if ('wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => (wakeLock = null));
    }
  } catch (e) { /* not allowed right now */ }
}
function releaseAwake() {
  if (wakeLock) wakeLock.release().catch(() => {});
  wakeLock = null;
}

// ---------- screens ----------
let lastRendered = { screen: null, pub: null };
function render() {
  if (S.dragging) { S.dirty = true; return; }
  S.dirty = false;
  const before = REDUCED ? null : snapshot();
  const prev = lastRendered.screen === S.screen ? lastRendered.pub : null;
  const screenChanged = lastRendered.screen !== S.screen;
  const f = { home: homeView, lobby: lobbyView, game: gameView, gone: goneView }[S.screen];
  // Keep looping animations in phase across re-renders.
  $app.style.setProperty('--phase', `-${Date.now() % 1600}ms`);
  document.body.classList.toggle('in-game', S.screen === 'game');
  $app.innerHTML = f ? f() : '<div class="loader"><div class="card back"></div><p class="muted">Connecting…</p></div>';
  if (S.screen === 'game') fitHand();
  if (before) animateChanges(before, prev, screenChanged);
  lastRendered = { screen: S.screen, pub: S.pub };
  S.shake = false;
}

function homeView() {
  const name = esc(store.get('name') || '');
  const room = (params.get('room') || '').toUpperCase();
  const last = store.get('lastRoom');
  const b = S.busy ? 'disabled' : '';
  if (room) {
    return `<h1 class="logo"><span>🃏</span> Family Rummy</h1>
      <div class="panel stack">
        <label for="name">Your name</label>
        <input id="name" type="text" maxlength="20" autocomplete="name" placeholder="e.g. Papa" value="${name}">
        <button class="btn-gold" data-act="join" ${b}>Join room ${esc(room)}</button>
      </div>`;
  }
  return `<h1 class="logo"><span>🃏</span> Family Rummy</h1>
    <div class="panel stack">
      <label for="name">Your name</label>
      <input id="name" type="text" maxlength="20" autocomplete="name" placeholder="e.g. Papa" value="${name}">
      <button class="btn-gold" data-act="create" ${b}>Create room</button>
      ${last ? `<button data-act="rejoin" data-code="${esc(last)}" ${b}>Rejoin room ${esc(last)}</button>` : ''}
      <div class="divider">— or join with a code —</div>
      <div class="row">
        <input id="code" type="text" maxlength="4" placeholder="CODE" style="text-transform:uppercase">
        <button data-act="join" ${b}>Join</button>
      </div>
    </div>`;
}

function goneView() {
  return `<h1 class="logo"><span>🃏</span> Family Rummy</h1><div class="panel center stack"><p>This room has ended.</p><button class="btn-gold" data-act="home">OK</button></div>`;
}

function sortedPlayers() {
  return Object.keys(S.players).sort((a, b) => (S.players[a].joined || 0) - (S.players[b].joined || 0) || (a < b ? -1 : 1));
}

function shareButtons() {
  const msg = `Come play Rummy with us! 🃏 Room ${S.code}\n${inviteUrl()}`;
  return `<div class="row">
      <a class="btn btn-wa" href="https://wa.me/?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">Share on WhatsApp</a>
      <button data-act="copy">Copy link</button>
    </div>`;
}

function lobbyView() {
  const ids = sortedPlayers();
  const jokers = S.meta.jokers !== false;
  const list = ids.map((p) => `<li data-k="l:${p}"><span class="dot ${S.presence[p] ? '' : 'off'}"></span>${esc(S.players[p].name)}${p === S.uid ? ' <span class="muted">(you)</span>' : ''}</li>`).join('');
  const hostBit = isHost()
    ? `<div class="toggle"><span>Jokers</span><button class="switch ${jokers ? 'on' : ''}" data-act="jokers">${jokers ? 'ON' : 'OFF'}</button></div>
       <button class="btn-gold" data-act="start" ${ids.length < 2 || ids.length > 6 || S.pending ? 'disabled' : ''}>${ids.length < 2 ? 'Waiting for players…' : 'Start game'}</button>`
    : `<p class="center">Jokers: <b>${jokers ? 'ON' : 'OFF'}</b></p><p class="center muted">Waiting for ${esc(nameOf(S.meta.host))} to start…</p>`;
  return `<div class="lobby"><div class="topbar"><span>🃏 Family Rummy</span><button class="btn-ghost btn-small" data-act="${isHost() ? 'end' : 'leave'}">${isHost() ? 'End room' : 'Leave'}</button></div>
    <div class="panel">
      <div class="center muted">Room code</div>
      <div class="code">${esc(S.code)}</div>
      ${shareButtons()}
    </div>
    <div class="panel">
      <h2>Players (${ids.length}/6)</h2>
      <ul class="plist">${list}</ul>
    </div>
    <div class="panel stack">${hostBit}</div></div>`;
}

function playerChips() {
  const p = S.pub;
  return p.players.map((u) => {
    const cls = [p.turn === u && p.phase !== 'ended' ? 'turn' : '', S.presence[u] ? '' : 'off', u === S.uid ? 'me' : ''].join(' ');
    return `<span class="chip ${cls}" data-k="p:${u}"><span class="dot ${S.presence[u] ? '' : 'off'}"></span><b>${esc(nameOf(u))}</b><i>${p.counts[u]}</i></span>`;
  }).join('');
}

function statusHtml() {
  const p = S.pub;
  if (!p.players.includes(S.uid)) return `<div class="status" data-k="turn">${esc(nameOf(p.turn))}'s turn<small>You'll get cards next round</small></div>`;
  if (myTurn()) {
    const sub = p.phase === 'draw' ? 'Take a card ↓' : 'Throw a card or SHOW';
    return `<div class="status mine" data-k="turn">Your turn! <small>${sub}</small></div>`;
  }
  return `<div class="status" data-k="turn">${esc(nameOf(p.turn))}'s turn<small>${p.phase === 'draw' ? 'picking a card…' : 'throwing a card…'}</small></div>`;
}

function handCard(c) {
  return cardHtml(c, { drag: true, cls: (S.selected.has(c) ? 'sel ' : '') + (S.fresh.has(c) ? 'fresh' : '') });
}

// No validity hints while playing: the check happens only when you declare.
function groupHtml(g, i) {
  return `<div class="group" data-drop="g:${i}"><div class="cards">${g.map(handCard).join('')}</div></div>`;
}

function handView() {
  if (!S.arr) return '<div class="hand"><p class="muted">Dealing your cards…</p></div>';
  const hide = (g) => g.filter((c) => !S.hidden.has(c));
  // Keep each group's real index so a drop lands in the group under your finger.
  const groups = S.arr.groups.map((g, i) => [hide(g), i]).filter(([g]) => g.length);
  const loose = hide(S.arr.loose);
  const looseHtml = loose.length
    ? `<div class="group loose" data-drop="loose"><div class="cards">${loose.map(handCard).join('')}</div><span class="badge loose">New</span></div>`
    : '';
  return `<div class="hand">${groups.map(([g, i]) => groupHtml(g, i)).join('')}${looseHtml}<div class="newzone" data-drop="new">＋ New group</div></div>`;
}

const SLOT_HINT = ['Pure sequence', 'Sequence', 'Set or sequence', 'Set or sequence'];
function declareView() {
  const D = S.declare;
  const dc = (c) => cardHtml(c, { drag: true, cls: S.selected.has(c) ? 'sel' : '' });
  // After a failed declare, mark the slots the host rejected.
  const bad = (i) => D.error && D.error.includes(R.SLOT_NAMES[i]);
  const slot = (g, i) => `<div class="slot ${bad(i) ? 'bad' : ''}" data-drop="s:${i}">
      <div class="slothead" data-act="toslot" data-s="${i}"><b>${bad(i) ? '✗ ' : ''}${R.SLOT_NAMES[i]}</b><span>${SLOT_HINT[i]}</span></div>
      <div class="cards">${g.map(dc).join('') || '<span class="empty">Drop cards here</span>'}</div></div>`;
  return `<div class="declare">
    <div class="dhead">
      <div><b>Arrange your show</b><span class="muted"> · throwing</span></div>
      ${cardHtml(D.finish, { cls: 'finish' })}
      ${D.error ? `<div class="derr">${/Place all/.test(D.error) ? esc(D.error) : 'Wrong show — fix the red slots, or say sorry'}</div>` : `<div class="dtip">Drag cards into the slots. ${S.selected.size ? 'Tap a slot name to move the selected cards.' : ''}</div>`}
    </div>
    <div class="slots">${D.slots.map(slot).join('')}</div>
    <div class="slot rest" data-drop="s:rest">
      <div class="slothead" data-act="toslot" data-s="rest"><b>Not placed</b><span>${D.rest.length} card${D.rest.length === 1 ? '' : 's'}</span></div>
      <div class="cards">${D.rest.map(dc).join('') || '<span class="empty">All cards placed ✓</span>'}</div>
    </div>
    <div class="dbtns">
      ${D.tried ? '' : '<button class="btn-ghost" data-act="undeclare">Back to game</button>'}
      <button class="btn-sorry" data-act="wrongshow" ${S.pending ? 'disabled' : ''}>Sorry, wrong show 🙈</button>
      <button class="btn-gold" data-act="declare" ${D.rest.length || D.checking || S.pending ? 'disabled' : ''}>${D.checking ? 'Checking…' : D.tried ? 'Declare again ✓' : 'Declare ✓'}</button>
    </div>
  </div>`;
}

function resultView() {
  const p = S.pub;
  const w = p.winner;
  const groups = (p.reveal && p.reveal.groups) || [];
  const wg = groups.map((g, i) => {
    if (!g || !g.length) return '';
    const a = R.analyzeGroup(g, wildRank());
    const name = p.reveal.slots ? `${R.SLOT_NAMES[i]}: ` : '';
    return `<div class="group ${a.valid ? 'valid' : ''}"><div class="cards">${g.map((c) => cardHtml(c)).join('')}</div><span class="badge ${a.kind}">${name}${a.label}</span></div>`;
  }).join('');
  const who = w || p.wrong;
  const others = p.players.filter((u) => u !== who).map((u) => `<div class="rrow"><div class="who">${esc(nameOf(u))}${u === S.uid ? ' (you)' : ''}</div>
      <div class="cards">${(p.reveal.hands[u] || []).map((c) => cardHtml(c)).join('')}</div></div>`).join('');
  return `<div class="overlay"><div class="sheet result" data-k="result">
      <h2>${w ? `🎉 ${w === S.uid ? 'You win!' : esc(nameOf(w)) + ' wins!'}` : `🙈 ${p.wrong === S.uid ? 'Oops — your wrong show' : esc(nameOf(p.wrong)) + ' made a wrong show'}`}</h2>
      <div class="mini">
        <div class="rrow"><div class="who">${esc(nameOf(who))}</div><div class="wgroups">${wg}</div></div>
        ${others}
      </div>
      ${isHost() ? `<button class="btn-gold" data-act="again" ${S.pending ? 'disabled' : ''}>Start next round</button>`
        : `<p class="center muted">Waiting for ${esc(nameOf(S.meta.host))} to start the next round…</p>`}
    </div></div>`;
}

function menuView() {
  const msg = `Come play Rummy with us! 🃏 Room ${S.code}\n${inviteUrl()}`;
  return `<div class="overlay" data-act="menu"><div class="sheet menu">
      <div class="center muted">Room</div><div class="code">${esc(S.code)}</div>
      <a class="btn btn-wa" href="https://wa.me/?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">Invite on WhatsApp</a>
      <button data-act="copy">Copy invite link</button>
      <button data-act="${isHost() ? 'end' : 'leave'}">${isHost() ? 'End room for everyone' : 'Leave game'}</button>
      <button class="btn-gold" data-act="menu">Back to game</button>
    </div></div>`;
}

function gameView() {
  const p = S.pub;
  const playing = p.players.includes(S.uid);
  const draw = canDraw();
  const thr = canThrow();
  const last = (p.log || [])[p.log ? p.log.length - 1 : 0] || '';
  const wild = p.jokers && p.wild
    ? `<div class="pile wild">${cardHtml(p.wild)}<span>Wild: ${R.rankLabel(p.wild[0])}s</span></div>` : '';
  return `<div class="game">
    <header class="gbar">
      <div class="players">${playerChips()}</div>
    </header>
    ${S.tray ? `<div class="tray">${REACTIONS.map(([e, t], i) => `<button class="rx" data-act="react" data-e="${i}"><span>${e}</span><small>${t}</small></button>`).join('')}</div>` : ''}
    <section class="mid">
      <div class="info">${statusHtml()}</div>
      <div class="piles">
        <div class="pile ${draw ? 'live' : ''}" data-pile="deck"><div class="card back" data-k="deck"></div><span>Deck ${p.deckCount}</span></div>
        <div class="pile ${draw ? 'live' : ''} ${thr ? 'target' : ''}" data-pile="open" data-drop="throw">${cardHtml(p.openTop, { key: true })}<span>Open</span></div>
        ${playing ? `<div class="pile ${thr ? 'target' : ''}" data-pile="show" data-drop="show"><div class="card slot">SHOW</div><span>Finish</span></div>` : ''}
        ${wild}
      </div>
    </section>
    <div class="bar2">
      <div class="ticker">${esc(last)}</div>
      ${playing ? `${S.selected.size >= 2 ? '<button class="pill" data-act="group">Group</button>' : ''}<button class="pill" data-act="sort">Sort</button>` : ''}
      <button class="iconbtn" data-act="tray" aria-label="Reactions">😀</button>
      <button class="iconbtn" data-act="menu" aria-label="Menu">☰</button>
    </div>
    <section class="handwrap">
      ${playing ? (S.declare ? '' : handView()) : '<div class="hand"><p class="muted">You joined during this round — you will be dealt in next round.</p></div>'}
    </section>
    ${S.declare && p.phase !== 'ended' ? declareView() : ''}
    ${p.phase === 'ended' ? resultView() : ''}
    ${S.menu ? menuView() : ''}
    ${!S.upright ? `<div class="rotate"><div class="phone">📱</div><b>Turn your phone sideways</b><span>All your cards fit side by side</span>
      <button class="btn-gold" data-act="landscape">Play sideways</button><button class="btn-ghost btn-small" data-act="upright">Keep upright</button></div>` : ''}
  </div>`;
}

// Size the cards so every group fits side by side with no scrolling.
function fitHand() {
  const wrap = $app.querySelector('.handwrap');
  const hand = wrap && wrap.querySelector('.hand');
  if (!hand) return;
  const n = hand.querySelectorAll('[data-card]').length;
  const g = Math.max(1, hand.querySelectorAll('.group').length);
  if (!n) return;
  const W = wrap.clientWidth - 16;
  const H = wrap.clientHeight - 8;
  const fits = (cw, rows) => {
    const ch = cw * 1.42;
    if (rows * (ch * 1.2 + 24) > H) return false;
    const rn = Math.ceil(n / rows), rg = Math.ceil(g / rows);
    const v = (W - 4 - rg * (cw + 16)) / Math.max(1, rn - rg);
    return v >= cw * 0.42;
  };
  const best = (rows) => { let cw = 120; while (cw > 30 && !fits(cw, rows)) cw -= 1; return cw; };
  // Fewer rows is easier to read; take more rows only for clearly bigger cards.
  let rows = 1, cw = best(1);
  for (const r of [2, 3]) { const c = best(r); if (c > cw * 1.18) { rows = r; cw = c; } }
  hand.classList.toggle('wrap', rows > 1);
  const apply = () => {
    const rn = Math.ceil(n / rows), rg = Math.ceil(g / rows);
    let v = (W - 4 - rg * (cw + 16)) / Math.max(1, rn - rg);
    v = Math.max(cw * 0.3, Math.min(v, cw * 0.62));
    hand.style.setProperty('--cw', cw + 'px');
    hand.style.setProperty('--ch', cw * 1.42 + 'px');
    hand.style.setProperty('--ov', (v - cw) + 'px');
  };
  apply();
  // Centered content can spill on both sides, so measure the actual rows.
  const overflow = () => {
    const kids = [...hand.children].filter((k) => !k.classList.contains('newzone'));
    const hr = hand.getBoundingClientRect();
    const wr = wrap.getBoundingClientRect();
    return kids.some((k) => { const r = k.getBoundingClientRect(); return r.left < hr.left - 1 || r.right > hr.right + 1 || r.top < wr.top - 1 || r.bottom > wr.bottom + 1; })
      || hand.scrollHeight > wrap.clientHeight
      || [...hand.querySelectorAll('.card')].some((c) => { const r = c.getBoundingClientRect(), w = wrap.getBoundingClientRect(); return r.top < w.top - 1 || r.bottom > w.bottom + 1; });
  };
  for (let i = 0; i < 25 && overflow(); i++) {
    cw *= 0.94;
    apply();
  }
}

// ---------- motion ----------
function snapshot() {
  const m = new Map();
  for (const el of $app.querySelectorAll('[data-k]')) m.set(el.dataset.k, { rect: el.getBoundingClientRect(), html: el.outerHTML, text: el.textContent });
  return m;
}
const center = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
const baseTransform = (el) => { const t = getComputedStyle(el).transform; return t === 'none' ? '' : t; };

// Fly a copy of `html` from one rect to another, then remove it.
function ghost(html, from, to, { delay = 0, shrink = 0.45 } = {}) {
  const g = document.createElement('div');
  g.className = 'ghost';
  g.innerHTML = html;
  Object.assign(g.style, { left: from.left + 'px', top: from.top + 'px', width: from.width + 'px', height: from.height + 'px' });
  document.body.appendChild(g);
  const a = center(from), b = center(to);
  g.animate([
    { transform: 'translate(0,0) scale(1) rotate(0)', opacity: 1 },
    { transform: `translate(${(b.x - a.x) * 0.55}px, ${(b.y - a.y) * 0.55 - 30}px) scale(${(1 + shrink) / 2}) rotate(8deg)`, opacity: 1, offset: 0.55 },
    { transform: `translate(${b.x - a.x}px, ${b.y - a.y}px) scale(${shrink}) rotate(0)`, opacity: 0 },
  ], { duration: 620, delay, easing: EASE, fill: 'both' }).onfinish = () => g.remove();
}

function animateChanges(before, prev, screenChanged) {
  const now = new Map([...$app.querySelectorAll('[data-k]')].map((el) => [el.dataset.k, el]));
  if (screenChanged) {
    [...$app.children].forEach((el, i) => el.animate(
      [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }],
      { duration: 380, delay: i * 55, easing: EASE, fill: 'backwards' }));
  }
  const pub = S.pub;
  const sameRound = prev && pub && prev.round === pub.round;
  const deckEl = now.get('deck');
  const deckRect = deckEl ? deckEl.getBoundingClientRect() : (before.get('deck') || {}).rect;
  const chipRect = (uid) => { const el = now.get('p:' + uid); return el ? el.getBoundingClientRect() : null; };
  let dealt = 0;

  const fly = S.flyFrom && Date.now() - S.flyFrom.at < 4000 ? S.flyFrom : null;
  for (const [k, el] of now) {
    let b = before.get(k);
    if (fly && k.startsWith('c:') && fly.ids.has(k.slice(2))) {
      b = { rect: fly.rect, text: '' };
      fly.ids.delete(k.slice(2));
    } else if (fly && fly.deck && !b && k.startsWith('c:') && !el.closest('.pile')) {
      b = { rect: fly.rect, text: '' };
      fly.deck = false;
    }
    const r = el.getBoundingClientRect();
    const base = baseTransform(el);
    if (b) {
      const pb = center(b.rect), pr = center(r);
      const dx = pb.x - pr.x, dy = pb.y - pr.y;
      const sc = r.width ? b.rect.width / r.width : 1;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5 || Math.abs(sc - 1) > 0.02) {
        el.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${sc}) ${base}` }, { transform: base || 'none' }],
          { duration: k.startsWith('c:') ? 420 : 300, easing: EASE });
      }
      if (k === 'turn' && b.text !== el.textContent) {
        el.animate([{ transform: 'scale(.9)', opacity: 0.2 }, { transform: 'scale(1.04)', opacity: 1, offset: 0.6 }, { transform: 'none' }], { duration: 420, easing: EASE });
      }
    } else if (k.startsWith('c:')) {
      const inPile = !!el.closest('.pile');
      // A card someone else threw flies from their name; my new cards fly from the deck.
      const src = inPile ? (prev && prev.turn !== S.uid && chipRect(prev.turn)) : deckRect;
      if (!src) {
        el.animate([{ opacity: 0, transform: `scale(.8) ${base}` }, { opacity: 1, transform: base || 'none' }], { duration: 300, easing: EASE });
        continue;
      }
      const a = center(src), c = center(r);
      const delay = inPile ? 0 : dealt++ * 45;
      el.animate([
        { transform: `translate(${a.x - c.x}px, ${a.y - c.y}px) rotate(-12deg) scale(.7)`, opacity: 0.3 },
        { transform: base || 'none', opacity: 1 },
      ], { duration: 560, delay, easing: EASE, fill: 'backwards' });
    } else if (!k.startsWith('c:') && !screenChanged && k !== 'deck' && k !== 'result') {
      el.animate([{ opacity: 0, transform: 'translateY(10px) scale(.95)' }, { opacity: 1, transform: 'none' }], { duration: 360, easing: EASE });
    }
  }

  if (sameRound && prev.turn !== S.uid) {
    // Someone else picked up the open card: fly it to their name.
    for (const [k, b] of before) {
      if (k.startsWith('c:') && !now.has(k) && /class="card[^"]*lg/.test(b.html)) {
        const to = chipRect(prev.turn);
        if (to) ghost(b.html, b.rect, to);
      }
    }
    // Someone else drew from the deck.
    if (pub.deckCount < prev.deckCount && deckRect) {
      const to = chipRect(prev.turn);
      if (to) ghost('<div class="card back lg"></div>', deckRect, to);
    }
  }

  if (S.shake) {
    const hand = $app.querySelector('.hand');
    if (hand) hand.animate([0, -12, 10, -8, 6, -3, 0].map((x) => ({ transform: `translateX(${x}px)` })), { duration: 480, easing: 'ease-out' });
  }
  if (pub && pub.phase === 'ended' && prev && prev.phase !== 'ended') {
    const res = now.get('result');
    if (res) res.animate([{ opacity: 0, transform: 'scale(.85) translateY(20px)' }, { opacity: 1, transform: 'none' }], { duration: 520, easing: 'cubic-bezier(.34,1.56,.64,1)' });
    clearTimeout(toastTimer);
    $toast.hidden = true;
    if (pub.winner) confetti(pub.winner === S.uid);
    if (pub.winner === S.uid && navigator.vibrate) navigator.vibrate([80, 40, 80, 40, 200]);
  }
}

// A reaction bubble pops out of the sender's name.
function showReaction(uid, i) {
  const r = REACTIONS[i];
  if (!r || S.screen !== 'game') return;
  const chip = $app.querySelector(`[data-k="p:${uid}"]`);
  const at = chip ? chip.getBoundingClientRect() : { left: innerWidth / 2, top: 40, width: 0, height: 0, bottom: 40 };
  const b = document.createElement('div');
  b.className = 'bubble';
  b.innerHTML = `<span>${r[0]}</span><b>${esc(nameOf(uid))}</b> ${esc(r[1])}`;
  document.body.appendChild(b);
  const w = b.offsetWidth;
  const x = Math.max(6, Math.min(innerWidth - w - 6, at.left + at.width / 2 - w / 2));
  Object.assign(b.style, { left: x + 'px', top: (at.bottom + 6) + 'px' });
  b.animate([
    { opacity: 0, transform: 'translateY(-10px) scale(.5)' },
    { opacity: 1, transform: 'translateY(4px) scale(1.08)', offset: 0.12 },
    { opacity: 1, transform: 'translateY(0) scale(1)', offset: 0.2 },
    { opacity: 1, transform: 'translateY(0) scale(1)', offset: 0.85 },
    { opacity: 0, transform: 'translateY(-14px) scale(.9)' },
  ], { duration: REDUCED ? 1800 : 2600, easing: EASE }).onfinish = () => b.remove();
  // Big emoji floats up from the middle of the table.
  if (!REDUCED) {
    const f = document.createElement('div');
    f.className = 'floatmoji';
    f.textContent = r[0];
    document.body.appendChild(f);
    f.animate([
      { opacity: 0, transform: 'translate(-50%, 20px) scale(.3) rotate(-20deg)' },
      { opacity: 1, transform: 'translate(-50%, -10px) scale(1.3) rotate(8deg)', offset: 0.25 },
      { opacity: 0, transform: 'translate(-50%, -120px) scale(1) rotate(0)' },
    ], { duration: 1600, easing: EASE }).onfinish = () => f.remove();
  }
  if (uid !== S.uid && navigator.vibrate) navigator.vibrate(30);
}

function confetti(big) {
  if (REDUCED) return;
  const cv = document.createElement('canvas');
  cv.className = 'confetti';
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = innerWidth * dpr;
  cv.height = innerHeight * dpr;
  document.body.appendChild(cv);
  const ctx = cv.getContext('2d');
  ctx.scale(dpr, dpr);
  const colors = ['#ffcc33', '#ff5d73', '#4fc3f7', '#7cff9b', '#ffffff', '#c084fc'];
  const N = big ? 220 : 130;
  const parts = Array.from({ length: N }, (_, i) => ({
    x: innerWidth * (i % 2 ? 0.15 : 0.85), y: innerHeight * 0.35,
    vx: (Math.random() - 0.5) * 14 + (i % 2 ? 4 : -4), vy: -Math.random() * 16 - 6,
    w: 6 + Math.random() * 6, h: 8 + Math.random() * 8, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
    c: colors[i % colors.length],
  }));
  const t0 = performance.now();
  const DUR = 3200;
  (function frame(t) {
    const el = t - t0;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    ctx.globalAlpha = el > DUR - 800 ? Math.max(0, (DUR - el) / 800) : 1;
    for (const p of parts) {
      p.vy += 0.42; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.rot += p.vr;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.c;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.rot * 2))); ctx.restore();
    }
    if (el < DUR) requestAnimationFrame(frame); else cv.remove();
  })(t0);
}

boot();

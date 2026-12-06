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

const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const EASE = 'cubic-bezier(.22,.9,.26,1)';

const S = {
  uid: null, code: null, meta: null, players: {}, presence: {}, pub: null, hand: null,
  connected: true, everConnected: false, unwatch: null, host: null, metaLoaded: false,
  arr: null, arrKey: null, selected: new Set(), fresh: new Set(),
  pending: 0, seenNotice: undefined, lastTurnMine: false, dragging: false, dirty: false,
  screen: 'loading', busy: false,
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
  const attrs = (drag ? ` data-card="${c}" draggable="true"` : '') + (drag || key ? ` data-k="c:${c}"` : '');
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
    if (val && (!prev || prev.seq !== val.seq || prev.round !== val.round)) S.pending = 0;
    if (val && prev && prev.round !== val.round) S.selected.clear();
    const mine = myTurn();
    if (mine && !S.lastTurnMine && val.phase === 'draw') {
      if (navigator.vibrate) navigator.vibrate([120, 60, 120]);
    }
    S.lastTurnMine = mine;
    document.title = mine ? '▶ Your turn — Rummy' : 'Family Rummy';
    syncArrangement();
  } else if (key === 'hand') {
    S.hand = val;
    const n = val && val.notice;
    if (S.seenNotice === undefined) S.seenNotice = n ? n.at : 0;
    else if (n && n.at !== S.seenNotice) {
      S.seenNotice = n.at;
      S.pending = 0;
      S.shake = true;
      toast(n.text, true, 5000);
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
  if (!placed.size) {
    S.arr = { groups: R.suitGroups(cards, wildRank()), loose: [] };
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
  deck: () => myTurn() && S.pub.phase === 'draw' && send({ type: 'draw', src: 'deck' }),
  open: () => myTurn() && S.pub.phase === 'draw' && send({ type: 'draw', src: 'open' }),
  throw: () => {
    const c = selectedOne('throw');
    if (c) send({ type: 'discard', card: c });
  },
  show: () => {
    const c = selectedOne('throw as your 14th card — then tap Show');
    if (!c) return;
    const strip = (g) => g.filter((x) => x !== c);
    const groups = S.arr.groups.map(strip).filter((g) => g.length);
    const loose = strip(S.arr.loose);
    if (loose.length) groups.push(loose);
    toast('Checking your show…');
    send({ type: 'show', groups, discard: c });
  },
  card: (el) => {
    const c = el.dataset.card;
    if (S.selected.has(c)) S.selected.delete(c);
    else S.selected.add(c);
    S.fresh.delete(c);
    render();
  },
  group: () => {
    if (!S.selected.size) return toast('Tap cards to select them first', true);
    moveCards([...S.selected], 'new');
  },
  ungroup: () => {
    if (!S.selected.size) return toast('Tap cards to select them first', true);
    moveCards([...S.selected], 'loose');
  },
  addto: (el) => moveCards([...S.selected], el.dataset.g === 'loose' ? 'loose' : Number(el.dataset.g)),
  sort: () => sortHand(),
};

$app.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act], [data-card]');
  if (!el || el.disabled) return;
  const act = el.dataset.act || 'card';
  if (actions[act]) actions[act](el);
});
$app.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  if (e.target.id === 'code' || (e.target.id === 'name' && params.get('room'))) enterRoom(false);
});

// Drag and drop (computer). Dragging a selected card moves all selected cards.
$app.addEventListener('dragstart', (e) => {
  const c = e.target.closest && e.target.closest('[data-card]');
  if (!c) return;
  const ids = S.selected.has(c.dataset.card) ? [...S.selected] : [c.dataset.card];
  e.dataTransfer.setData('text/plain', JSON.stringify(ids));
  e.dataTransfer.effectAllowed = 'move';
  S.dragging = true;
});
$app.addEventListener('dragend', () => {
  S.dragging = false;
  if (S.dirty) render();
});
$app.addEventListener('dragover', (e) => {
  const z = e.target.closest('[data-drop]');
  if (!z) return;
  e.preventDefault();
  document.querySelectorAll('.over').forEach((x) => x !== z && x.classList.remove('over'));
  z.classList.add('over');
});
$app.addEventListener('drop', (e) => {
  const z = e.target.closest('[data-drop]');
  if (!z) return;
  e.preventDefault();
  S.dragging = false;
  let ids;
  try { ids = JSON.parse(e.dataTransfer.getData('text/plain')); } catch (err) { return; }
  const before = e.target.closest('[data-card]');
  const d = z.dataset.drop;
  moveCards(ids, d === 'loose' || d === 'new' ? d : Number(d), before && before.dataset.card);
});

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
  $app.innerHTML = f ? f() : '<div class="loader"><div class="card back"></div><p class="muted">Connecting…</p></div>';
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
  return `<div class="topbar"><span>🃏 Family Rummy</span><button class="btn-ghost btn-small" data-act="${isHost() ? 'end' : 'leave'}">${isHost() ? 'End room' : 'Leave'}</button></div>
    <div class="panel">
      <div class="center muted">Room code</div>
      <div class="code">${esc(S.code)}</div>
      ${shareButtons()}
    </div>
    <div class="panel">
      <h2>Players (${ids.length}/6)</h2>
      <ul class="plist">${list}</ul>
    </div>
    <div class="panel stack">${hostBit}</div>`;
}

function playerChips() {
  const p = S.pub;
  return p.players.map((u) => {
    const cls = [p.turn === u && p.phase !== 'ended' ? 'turn' : '', S.presence[u] ? '' : 'off'].join(' ');
    return `<span class="chip ${cls}" data-k="p:${u}"><span class="dot ${S.presence[u] ? '' : 'off'}"></span>${esc(nameOf(u))}${u === S.uid ? ' (you)' : ''} · ${p.counts[u]} cards</span>`;
  }).join('');
}

function turnBar() {
  const p = S.pub;
  if (p.phase === 'ended') return '';
  if (myTurn()) {
    const sub = p.phase === 'draw' ? 'Take a card from the deck or the open pile' : 'Tap one card, then Throw — or Show if you are ready';
    return `<div class="turnbar mine" data-k="turn">Your turn!<small>${sub}</small></div>`;
  }
  return `<div class="turnbar" data-k="turn">${esc(nameOf(p.turn))}'s turn<small>${p.phase === 'draw' ? 'taking a card…' : 'throwing a card…'}</small></div>`;
}

function groupHtml(g, i) {
  const a = R.analyzeGroup(g, wildRank());
  const cards = g.map((c) => cardHtml(c, { drag: true, cls: (S.selected.has(c) ? 'sel ' : '') + (S.fresh.has(c) ? 'fresh' : '') })).join('');
  const add = S.selected.size && !g.every((c) => S.selected.has(c)) ? `<button class="addhere" data-act="addto" data-g="${i}">⬇ Add here</button>` : '';
  return `<div class="group ${a.valid ? 'valid' : ''}" data-drop="${i}"><div class="cards">${cards}</div><div class="row" style="gap:6px"><span class="badge ${a.kind}">${a.label}</span>${add}</div></div>`;
}

function handView() {
  if (!S.arr) return '<p class="center muted">Dealing your cards…</p>';
  const { groups, loose } = S.arr;
  const looseHtml = loose.length
    ? `<div class="group" data-drop="loose"><div class="cards">${loose.map((c) => cardHtml(c, { drag: true, cls: (S.selected.has(c) ? 'sel ' : '') + (S.fresh.has(c) ? 'fresh' : '') })).join('')}</div><span class="badge loose">Not grouped</span></div>`
    : '';
  return `<div class="hand">${groups.map(groupHtml).join('')}${looseHtml}
      <div class="newzone" data-drop="new">Drop here for<br>a new group</div></div>`;
}

function resultView() {
  const p = S.pub;
  const w = p.winner;
  const groups = (p.reveal && p.reveal.groups) || [];
  const others = p.players.filter((u) => u !== w).map((u) => `<div class="who">${esc(nameOf(u))}${u === S.uid ? ' (you)' : ''}</div>
      <div class="hand"><div class="group"><div class="cards">${(p.reveal.hands[u] || []).map((c) => cardHtml(c)).join('')}</div></div></div>`).join('');
  const wg = groups.map((g) => {
    const a = R.analyzeGroup(g, wildRank());
    return `<div class="group valid"><div class="cards">${g.map((c) => cardHtml(c)).join('')}</div><span class="badge ${a.kind}">${a.label}</span></div>`;
  }).join('');
  return `<div class="panel result" data-k="result">
      <h2>🎉 ${w === S.uid ? 'You win!' : esc(nameOf(w)) + ' wins!'}</h2>
      <div class="who">${esc(nameOf(w))}'s show</div>
      <div class="mini"><div class="hand">${wg}</div></div>
      <div class="mini">${others}</div>
      <div class="stack" style="margin-top:14px"><button class="btn-gold" data-act="again" ${S.pending ? 'disabled' : ''}>Play again</button></div>
    </div>`;
}

function gameView() {
  const p = S.pub;
  const playing = p.players.includes(S.uid);
  const mine = myTurn();
  const canDraw = mine && p.phase === 'draw' && !S.pending;
  const canThrow = mine && p.phase === 'discard' && !S.pending;
  const top = `<div class="topbar"><span>Room <b>${esc(S.code)}</b> · Round ${p.round}</span>
      <span class="row" style="flex:0 0 auto;gap:6px"><button class="btn-ghost btn-small" data-act="copy">Invite</button>
      <button class="btn-ghost btn-small" data-act="${isHost() ? 'end' : 'leave'}">${isHost() ? 'End room' : 'Leave'}</button></span></div>
    <div class="players">${playerChips()}</div>`;
  const log = `<div class="panel"><ul class="log">${(p.log || []).slice().reverse().slice(0, 5).map((l) => `<li>${esc(l)}</li>`).join('')}</ul></div>`;
  if (p.phase === 'ended') return top + resultView() + log;

  const wild = p.jokers && p.wild
    ? `<div class="pile">${cardHtml(p.wild, { cls: 'lg' })}<span>Wild joker: all ${R.rankLabel(p.wild[0])}s</span></div>` : '';
  const table = `<div class="table">
      <div class="pile ${canDraw ? 'live' : 'disabled'}" data-act="deck"><div class="card back lg" data-k="deck"></div><span>Deck (${p.deckCount})</span></div>
      <div class="pile ${canDraw ? 'live' : 'disabled'}" data-act="open">${cardHtml(p.openTop, { cls: 'lg', key: true })}<span>Open card</span></div>
      ${wild}
    </div>`;
  if (!playing) {
    return top + turnBar() + table + `<div class="panel center">You joined during this round.<br>You'll get cards when the next round starts.</div>` + log;
  }
  const btns = p.phase === 'draw' || !mine
    ? `<button class="btn-gold" data-act="deck" ${canDraw ? '' : 'disabled'}>Take from deck</button>
       <button class="btn-gold" data-act="open" ${canDraw ? '' : 'disabled'}>Take open card</button>`
    : `<button class="btn-gold" data-act="throw" ${canThrow ? '' : 'disabled'}>Throw selected card</button>
       <button data-act="show" ${canThrow ? '' : 'disabled'}>Show</button>`;
  return top + turnBar() + table + `<div class="actions">${btns}</div>` + handView() + `
    <div class="row">
      <button class="btn-small" data-act="sort">Sort</button>
      <button class="btn-small" data-act="group">Make group</button>
      <button class="btn-small" data-act="ungroup">Ungroup</button>
    </div>
    <p class="small muted center">Tap cards to select. On a computer you can also drag them. ★ = joker</p>` + log;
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

  for (const [k, el] of now) {
    const b = before.get(k);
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
    confetti(pub.winner === S.uid);
    if (pub.winner === S.uid && navigator.vibrate) navigator.vibrate([80, 40, 80, 40, 200]);
  }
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

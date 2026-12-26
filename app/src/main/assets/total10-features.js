/* ═══════════════════════════════════════════════════════════════════════
   Total 10 — Tutoriel, niveaux d'IA, statistiques et succès, reprise en
   ligne, réactions, confidentialité et suppression de compte.

   Chargé AVANT le script principal d'index.html : ce fichier ne fait que
   déclarer des fonctions, qui utilisent G, NET, tr()… au moment de l'appel.
   ═══════════════════════════════════════════════════════════════════════ */

const PRIVACY_URL = 'https://verby188.github.io/Total-10/privacy-policy.html';
const $id = id => document.getElementById(id);

function readStore(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch (e) { return fallback; }
}
function writeStore(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
}

/* ══ NIVEAUX D'IA ══
   Aucun niveau ne consulte une carte face cachée. Facile : distrait. Normal : prend ce qui
   aide tout de suite. Difficile : compte aussi les cartes encore à venir. */
const AI_LEVELS = { facile: 'Facile', normal: 'Normal', difficile: 'Difficile' };
let _aiLevel = AI_LEVELS[localStorage.getItem('total10_ailevel')] ? localStorage.getItem('total10_ailevel') : 'normal';

function setAiLevel(level) {
  _aiLevel = level;
  localStorage.setItem('total10_ailevel', level);
  renderAiLevel();
}
function renderAiLevel() {
  document.querySelectorAll('[data-ai-level]').forEach(box => {
    box.innerHTML = Object.entries(AI_LEVELS).map(([k, label]) =>
      `<button class="${k === _aiLevel ? 'on' : ''}" aria-pressed="${k === _aiLevel}" onclick="setAiLevel('${k}')">${esc(tr(label))}</button>`).join('');
  });
}

const _bestSizeMemo = new Map();
/** Nombre de cartes de la plus grande somme de 10 réalisable avec ces valeurs (0 si aucune). */
function bestSumSize(vals) {
  const key = vals.slice().sort().join();
  if (!_bestSizeMemo.has(key)) {
    const best = bestSubsetSummingToTarget(vals.map(val => ({ val })));
    _bestSizeMemo.set(key, best ? best.length : 0);
  }
  return _bestSizeMemo.get(key);
}

/** Évalue une main pour le niveau difficile : cartes non combinées, moins une prime pour les
 *  cartes encore invisibles qui l'amélioreraient. Plus c'est bas, mieux c'est. La valeur se
 *  calcule couleur par couleur, ce qui rend l'essai de toutes les défausses instantané. */
function makeValuer(G, hand) {
  const seen = {};
  const see = c => { const k = c.suit + c.val; seen[k] = (seen[k] || 0) + 1; };
  hand.forEach(see);
  G.board.forEach(s => { if (s.card && s.revealed) see(s.card); });
  const types = [];
  let total = 0;
  REGULAR_SUITS.forEach(suit => { for (let val = 1; val <= 9; val++) types.push({ suit, val, n: VALUE_COUNTS[val] - (seen[suit + val] || 0) }); });
  types.push({ suit: 'marine', val: MARINE_VALUE, n: MARINE_COUNT - (seen['marine' + MARINE_VALUE] || 0) });
  types.forEach(t => { t.n = Math.max(0, t.n); total += t.n; });

  const memo = new Map();
  const suitValue = (suit, vals) => {
    const key = suit + vals.slice().sort().join();
    if (!memo.has(key)) {
      const base = bestSumSize(vals);
      let outs = 0;
      types.forEach(t => { if (t.suit === suit && t.n) outs += t.n * Math.max(0, bestSumSize([...vals, t.val]) - base); });
      memo.set(key, vals.length - base - 4 * outs / total);
    }
    return memo.get(key);
  };
  const split = cards => { const by = {}; SUITS.forEach(s => by[s] = []); cards.forEach(c => by[c.suit].push(c.val)); return by; };
  const value = cards => { const by = split(cards); return SUITS.reduce((sum, s) => sum + suitValue(s, by[s]), 0); };
  /** Meilleure carte à retirer de `cards` : { v: valeur restante, card }. */
  const bestDrop = cards => {
    const by = split(cards);
    const all = SUITS.reduce((sum, s) => sum + suitValue(s, by[s]), 0);
    let best = { v: Infinity, card: cards[0] };
    cards.forEach(card => {
      const rest = by[card.suit].slice();
      rest.splice(rest.indexOf(card.val), 1);
      const v = all - suitValue(card.suit, by[card.suit]) + suitValue(card.suit, rest);
      if (v < best.v) best = { v, card };
    });
    return best;
  };
  /** Valeur moyenne attendue en retournant une carte cachée. */
  const hiddenValue = () => types.reduce((sum, t) => t.n ? sum + t.n / total * bestDrop([...hand, t]).v : sum, 0);
  return { value, bestDrop, hiddenValue };
}

function hardChooseDraw(G) {
  const hand = G.players[G.cur].hand;
  const ev = makeValuer(G, hand);
  const hidden = [];
  let best = null;
  G.board.forEach((slot, i) => {
    if (!slot.card) return;
    if (!slot.revealed) { hidden.push(i); return; }
    const v = ev.bestDrop([...hand, slot.card]).v;
    if (!best || v < best.v) best = { v, i };
  });
  if (hidden.length && (!best || ev.hiddenValue() <= best.v)) return hidden[Math.floor(Math.random() * hidden.length)];
  return best.i;
}
function hardEvaluateIntercept(G, hand, incoming) {
  const ev = makeValuer(G, hand);
  const gain = ev.value(hand) - ev.bestDrop([...hand, incoming]).v;
  const swap = ev.bestDrop(hand.concat([incoming]));
  return { shouldIntercept: gain > 0.3 && swap.card !== incoming, swapOutId: swap.card.id, improvement: gain };
}
/** Défausse distraite : parfois n'importe quelle carte, mais jamais une carte déjà combinée. */
function easyChooseDiscard(hand) {
  const loose = bestHandPartition(hand).leftover;
  return loose.length && Math.random() < 0.4 ? loose[Math.floor(Math.random() * loose.length)].id : null;
}

/* ══ STATISTIQUES ET SUCCÈS ══ (conservés sur l'appareil, par compte) */
const ACHIEVEMENTS = [
  { id: 'tuto', icon: '🎓', name: 'Bon élève', desc: 'Terminer le tutoriel', goal: 1, get: s => s.tuto },
  { id: 't10', icon: '🔟', name: 'Premier TOTAL 10', desc: 'Gagner une manche', goal: 1, get: s => s.t10 },
  { id: 't10b', icon: '🎯', name: 'Expert du 10', desc: 'Gagner 50 manches', goal: 50, get: s => s.t10 },
  { id: 'win', icon: '🏆', name: 'Première victoire', desc: 'Gagner une partie', goal: 1, get: s => s.wins },
  { id: 'win25', icon: '👑', name: 'Champion', desc: 'Gagner 25 parties', goal: 25, get: s => s.wins },
  { id: 'streak3', icon: '🔥', name: 'En série', desc: 'Gagner 3 parties de suite', goal: 3, get: s => s.bestStreak },
  { id: 'int1', icon: '🖐️', name: 'Bien joué !', desc: 'Intercepter une carte', goal: 1, get: s => s.ints },
  { id: 'int25', icon: '⚡', name: 'Réflexes éclair', desc: 'Intercepter 25 cartes', goal: 25, get: s => s.ints },
  { id: 'perfect', icon: '💎', name: 'Partie parfaite', desc: 'Gagner les 5 manches d\'une partie', goal: 1, get: s => s.perfect },
  { id: 'hard', icon: '🤖', name: 'Plus fort que la machine', desc: 'Gagner contre des IA difficiles', goal: 1, get: s => s.hardWins },
  { id: 'online', icon: '🌍', name: 'Joueur connecté', desc: 'Gagner une partie en ligne', goal: 1, get: s => s.onlineWins },
  { id: 'games50', icon: '🎴', name: 'Passionné', desc: 'Jouer 50 parties', goal: 50, get: s => s.games },
];
const EMPTY_STATS = { games: 0, wins: 0, total: 0, best: null, rounds: 0, t10: 0, ints: 0, streak: 0, bestStreak: 0, perfect: 0, hardWins: 0, onlineWins: 0, tuto: 0, last: '', done: {} };

function statsKey() { return 'total10_stats_' + (CUR_USER ? CUR_USER.uid : 'guest'); }
function loadStats() {
  const saved = readStore(statsKey(), null);
  if (saved) return { ...EMPTY_STATS, ...saved, done: { ...saved.done } };
  // Première ouverture après la mise à jour : on repart des dernières parties connues.
  const s = { ...EMPTY_STATS, done: {} };
  if (CUR_USER) {
    getGameHistory().forEach(h => {
      const me = h.players.find(p => p.name === CUR_USER.pseudo);
      if (!me) return;
      s.games++; s.total += me.score;
      s.best = s.best === null ? me.score : Math.max(s.best, me.score);
      if (me.score === Math.max(...h.players.map(p => p.score))) s.wins++;
    });
  }
  return s;
}
/** Applique `change` aux statistiques, les enregistre et annonce les succès obtenus. */
function updateStats(change) {
  const s = loadStats();
  change(s);
  const fresh = ACHIEVEMENTS.filter(a => !s.done[a.id] && a.get(s) >= a.goal);
  fresh.forEach(a => { s.done[a.id] = Date.now(); });
  writeStore(statsKey(), s);
  fresh.forEach((a, i) => setTimeout(() => toast(`${a.icon} ${tr('Succès débloqué :')} ${tr(a.name)}`), 1200 + i * 2700));
}
/** Compte la manche qui vient de finir, une seule fois même si l'écran est réaffiché. À
 *  plusieurs humains sur le même appareil, on ne sait pas qui est "moi" : rien n'est compté. */
function recordRound() {
  const res = G && G.lastRoundResult;
  const me = myPlayerIdx();
  if (!res || me === null) return;
  const key = `${G.mid}:${res.round}`;
  if (loadStats().last === key) return;
  updateStats(s => {
    s.last = key;
    s.rounds++;
    if (res.winnerIdx === me) s.t10++;
    if (!isMatchOver(G)) return;
    const score = G.players[me].score;
    const won = score === Math.max(...G.players.map(p => p.score));
    s.games++;
    s.total += score;
    s.best = s.best === null ? score : Math.max(s.best, score);
    s.streak = won ? s.streak + 1 : 0;
    s.bestStreak = Math.max(s.bestStreak, s.streak);
    if (!won) return;
    s.wins++;
    if (score === ROUNDS_PER_MATCH * ROUND_WIN_SCORE) s.perfect++;
    if (NET.mode !== 'local') s.onlineWins++;
    if (G.aiLevel === 'difficile' && G.players.some(p => !p.isHuman)) s.hardWins++;
  });
}
function recordIntercept() { if (!TUTO) updateStats(s => { s.ints++; }); }

function statBoxes(s) {
  return [
    [s.games, 'parties'], [s.wins, 'victoires'],
    [s.games ? Math.round(s.wins / s.games * 100) + ' %' : '—', 'de victoires'],
    [s.t10, 'manches gagnées'], [s.best === null ? '—' : s.best, 'record'], [s.bestStreak, 'meilleure série'],
  ].map(([v, l]) => `<div class="stat-box"><div class="v">${v}</div><div class="l">${esc(tr(l))}</div></div>`).join('');
}
function renderStatsScreen() {
  const s = loadStats();
  $id('stats-boxes').innerHTML = statBoxes(s);
  $id('ach-count').textContent = `${Object.keys(s.done).length}/${ACHIEVEMENTS.length}`;
  $id('ach-list').innerHTML = ACHIEVEMENTS.map(a => {
    const n = Math.min(a.get(s), a.goal);
    const done = !!s.done[a.id];
    const bar = !done && a.goal > 1 ? `<div class="ach-bar"><i style="width:${n / a.goal * 100}%"></i></div><small>${n}/${a.goal}</small>` : '';
    return `<div class="ach${done ? ' done' : ''}"><span class="ach-icon">${done ? a.icon : '🔒'}</span><div><b>${esc(tr(a.name))}</b><span>${esc(tr(a.desc))}</span>${bar}</div></div>`;
  }).join('');
}

/* ══ TUTORIEL ══
   Une manche truquée : la consigne affichée est déduite de l'état du jeu, et seuls les
   éléments mis en évidence (.tuto-target) répondent. */
let TUTO = null; // { page, junk, swapOut } pendant le tutoriel
const TUTO_DRAW_SLOT = 5, TUTO_AI_SLOT = 10;

function startTutorial() {
  localStorage.setItem('total10_rules_seen', '1');
  $id('welcome-modal').classList.remove('active');
  clearInterceptTimers();
  clearMainFlowTimer();
  NET.mode = 'local';
  const deck = shuffle(buildDeck());
  const take = (suit, val) => deck.splice(deck.findIndex(c => c.suit === suit && c.val === val), 1)[0];
  const junk = take('bleu', 9), swapOut = take('rouge', 1), needed = take('vert', 7), last = take('orange', 2);
  const hand = [take('bleu', 1), take('bleu', 2), take('bleu', 3), take('bleu', 4), junk, swapOut, take('rouge', 4), take('rouge', 6), take('vert', 3), take('orange', 8)];
  G = initMatch([
    { id: 'p0', name: defaultHumanName(), isHuman: true },
    { id: 'p1', name: 'Léo', isHuman: false },
    { id: 'p2', name: 'Zoé', isHuman: false },
  ]);
  startRound(G);
  G.players[0].hand = sortHand(hand);
  G.players[1].hand = [last, ...deck.splice(0, 9)];
  G.players[2].hand = deck.splice(0, 10);
  G.board = deck.splice(0, 12).map(card => ({ card, revealed: false }));
  G.board[TUTO_DRAW_SLOT].card = needed;
  G.drawPile = deck;
  TUTO = { page: 0, junk: junk.id, swapOut: swapOut.id, last: last.id };
  selCard = null;
  $id('log').innerHTML = '';
  show('game-screen');
  renderGame();
}
function endTutorial() {
  TUTO = null;
  G = null;
  clearMainFlowTimer();
  $id('coach').style.display = 'none';
}
function tutoNextPage() { TUTO.page++; tutoSync(); }

/** Tour des adversaires : Léo pioche puis défausse la carte attendue ; Zoé attend. */
function tutoAi() {
  if (G.cur !== 1) return;
  scheduleMainFlow(() => {
    drawFromBoard(G, TUTO_AI_SLOT);
    playDrawSound();
    renderGame();
    scheduleMainFlow(() => {
      discardToBoard(G, TUTO.last, TUTO_AI_SLOT);
      logDiscard(1);
      playDiscardSound();
      afterDiscard();
    }, 900);
  }, 900);
}

/** Appelé après chaque rendu : place la bulle et met en évidence ce qu'il faut toucher. */
function tutoSync() {
  const coach = $id('coach');
  if (!TUTO) { coach.style.display = 'none'; return; }
  document.querySelectorAll('.tuto-target').forEach(e => e.classList.remove('tuto-target'));
  const card = id => document.querySelector(`#hand-cards [data-fx="h${id}"]`);
  const slot = i => $id('board').children[i];
  let text, target = null, next = false;
  if (TUTO.page === 0) { text = 'Votre but : combiner vos 10 cartes en sommes de 10, chacune dans une seule couleur.'; next = true; }
  else if (TUTO.page === 1) { text = 'Les cartes soulignées sont déjà combinées. Il vous manque un 7 vert et un 2 orange.'; next = true; }
  else if (G.phase === 'interceptSwap') { text = selCard === TUTO.swapOut ? 'Touchez-la encore pour valider.' : 'Échangez-la contre votre 1 rouge, qui ne sert à rien.'; target = card(TUTO.swapOut); }
  else if (G.phase === 'declare') { text = 'Vos 10 cartes sont combinées. Annoncez-le !'; target = document.querySelector('#hand-actions .btn-main'); }
  else if (G.cur === 0 && G.phase === 'draw') { text = 'À votre tour, piochez une carte du plateau. Essayez celle-ci.'; target = slot(TUTO_DRAW_SLOT); }
  else if (G.cur === 0) { text = selCard === TUTO.junk ? 'Touchez-la encore pour valider.' : 'Le 7 vert ! Défaussez maintenant une carte inutile : le 9 bleu.'; target = card(TUTO.junk); }
  else if (G.vulnerableSlot === TUTO_AI_SLOT) { text = 'Léo jette le 2 orange qu\'il vous faut ! Interceptez-le vite, même si ce n\'est pas votre tour.'; target = slot(TUTO_AI_SLOT); }
  else text = 'C\'est au tour de Léo. Observez ce qu\'il défausse…';

  $id('coach-text').textContent = tr(text);
  $id('coach-next').style.display = next ? '' : 'none';
  if (target) target.classList.add('tuto-target');
  // La bulle se place sur la zone où il n'y a rien à toucher.
  const overHand = !!target && !!target.closest('#board');
  const r = $id(overHand ? 'hand-zone' : 'board').getBoundingClientRect();
  coach.style.cssText = `display:block;left:${r.left + 6}px;width:${r.width - 12}px;` + (overHand ? `top:${r.top + 6}px` : `bottom:${innerHeight - r.bottom + 6}px`);
}
/** Ignore les touches hors de l'élément mis en évidence, en rappelant la consigne. */
function tutoFilterClick(e) {
  if (!TUTO || e.target.closest('.tuto-target,#game-back-btn,#log')) return;
  // Le bouton du bas fait la même chose que l'élément mis en évidence : il répond aussi.
  const ready = G.phase === 'interceptSwap' ? selCard === TUTO.swapOut
    : G.phase === 'discard' ? G.cur === 0 && selCard === TUTO.junk
    : G.phase === 'draw' && G.vulnerableSlot === TUTO_AI_SLOT;
  if (ready && e.target.closest('#hand-actions button, #board-actions button')) return;
  e.stopPropagation();
  e.preventDefault();
  const coach = $id('coach');
  if (coach.animate) coach.animate([{ transform: 'none' }, { transform: 'scale(1.04)' }, { transform: 'none' }], 220);
}
function finishTutorial() {
  endTutorial();
  show('mode-select-screen');
  $id('tuto-end-modal').classList.add('active');
  playSplash();
  updateStats(s => { s.tuto = 1; });
}

/* ══ EN LIGNE : REPRISE APRÈS COUPURE ══
   L'hôte sauvegarde la partie entière ; l'invité, seulement son inscription (son état vit
   chez l'hôte). Chacun signale sa présence toutes les 10 s. On compare des CHANGEMENTS de
   valeur et non des heures : les horloges des téléphones ne sont pas synchronisées. */
const NET_KEY = 'total10_net';
const NET_MAX_AGE = 7200000; // au-delà de 2 h, la salle est supprimée par _cleanOldRooms()
const AWAY_MS = 40000;

function saveNetSession() {
  if (NET.mode === 'local' || !NET.roomCode) return;
  if (NET.mode === 'guest') {
    writeStore(NET_KEY, { role: 'guest', code: NET.roomCode, guestIdx: NET.guestIdx, token: NET._token, ts: Date.now() });
  } else if (G) {
    if (G.phase === 'matchEnd') clearNetSession();
    else writeStore(NET_KEY, { role: 'host', code: NET.roomCode, name: NET._hostName, numAI: NET.numAI, seats: NET._seats, G, ts: Date.now() });
  }
}
function clearNetSession() { try { localStorage.removeItem(NET_KEY); } catch (e) {} }
function loadNetSession() {
  const s = readStore(NET_KEY, null);
  if (s && s.code && Date.now() - s.ts < NET_MAX_AGE) return s;
  return null;
}

async function resumeOnline() {
  const s = loadNetSession();
  if (!s) { updateResumeButton(); return; }
  show('waiting-screen');
  setWaitingRoom(tr('Connexion en cours...'), null);
  $id('w-list').innerHTML = '';
  $id('w-start-btn').style.display = 'none';
  NET.mode = s.role;
  NET.roomCode = s.code;
  G = null;
  const giveUp = msg => { NET.mode = 'local'; NET.roomCode = null; show('mode-select-screen'); toast(tr(msg)); };
  let room;
  try { room = await fbGetStrict(ROOMS_NODE + '/' + s.code); }
  catch (e) { if (NET.roomCode === s.code) giveUp('Erreur réseau. Réessaie.'); return; }
  if (NET.roomCode !== s.code) return; // annulé entre-temps
  const mine = room && room.created && (s.role === 'host' || (room.guests && room.guests[s.guestIdx] && room.guests[s.guestIdx].token === s.token));
  if (!mine) { clearNetSession(); giveUp("Cette partie n'existe plus."); return; }

  if (s.role === 'guest') {
    NET.guestIdx = NET.myIdx = s.guestIdx;
    NET._token = s.token;
    $id('w-msg').textContent = tr('Connecté ! En attente du démarrage...');
    _startGuestPolling(s.guestIdx);
    return;
  }
  Object.assign(NET, { myIdx: 0, _hostName: s.name, numAI: s.numAI, _seats: s.seats || {}, _lastPkt: {}, _seen: {} });
  G = s.G;
  fbSet(ROOMS_NODE + '/' + s.code + '/lastSeen', Date.now());
  _startHostPolling();
  continueGame();
}

/** Hôte : repère les invités partis, absents (IA en attendant) ou revenus. */
function checkGuestPresence(guests) {
  const now = Date.now();
  for (const idx of Object.keys(NET._seats)) {
    const seat = NET._seats[idx];
    const g = guests && guests[idx];
    if (!g) { delete NET._seats[idx]; replaceByAI(seat, false); continue; }
    if (!g.lastSeen) continue; // ancienne version de l'appli : présence inconnue
    const seen = NET._seen[idx];
    if (!seen || seen.v !== g.lastSeen) {
      NET._seen[idx] = { v: g.lastSeen, at: now };
      if (seen && G.players[seat].away) guestIsBack(seat);
    } else if (now - seen.at > AWAY_MS && !G.players[seat].away) replaceByAI(seat, true);
  }
}
function guestIsBack(seat) {
  const p = G.players[seat];
  p.away = false;
  p.isHuman = true;
  logMsg('👋 ' + tr('{n} est de retour.', { n: p.name }));
  if (G.cur === seat && (G.phase === 'draw' || G.phase === 'discard')) { clearMainFlowTimer(); maybeCoverThenContinue(); }
  else renderGame();
}
/** Invité : prévient si l'hôte ne donne plus signe de vie (la partie reprendra avec lui). */
function watchHost(lastSeen) {
  const now = Date.now();
  if (!NET._host || NET._host.v !== lastSeen) NET._host = { v: lastSeen, at: now };
  setNetNotice(now - NET._host.at > AWAY_MS ? 'host' : null);
}
/** 'lost' = ma connexion est coupée ; 'host' = l'hôte est absent ; null = tout va bien. */
function setNetNotice(state) {
  if (NET._notice === state) return;
  NET._notice = state;
  if (G && $id('game-screen').classList.contains('active')) renderHand();
}

/* ══ RÉACTIONS RAPIDES ══ (en ligne ; l'hôte les relaie dans l'état envoyé aux invités) */
const REACTIONS = ['👏', '😂', '😱', '😭', '😎', '🤔', '🔥', '❤️'];
let _lastReaction = 0;

function toggleReactions(open) {
  const el = $id('react-panel');
  if (!el.children.length) el.innerHTML = REACTIONS.map((e, i) => `<button onclick="sendReaction(${i})">${e}</button>`).join('');
  el.classList.toggle('open', open);
}
function sendReaction(i) {
  toggleReactions(false);
  if (NET.mode === 'local' || Date.now() - _lastReaction < 1500) return;
  _lastReaction = Date.now();
  if (NET.mode === 'host') { relayReaction(0, i); return; }
  showReaction(NET.myIdx, i);
  fbPush(ROOMS_NODE + '/' + NET.roomCode + '/actions', { type: 'react', e: i, playerIdx: NET.myIdx });
}
/** Hôte : affiche la réaction et la transmet à tous. */
function relayReaction(seat, i) {
  if (!REACTIONS[i] || !G.players[seat]) return;
  NET._reactions[seat] = { e: i, n: Date.now() };
  showReaction(seat, i);
  broadcast();
}
/** Invité : affiche les réactions nouvelles depuis le paquet précédent. */
function receiveReactions(list) {
  const first = !NET._rx;
  if (first) NET._rx = {};
  Object.entries(list || {}).forEach(([seat, r]) => {
    if (!r || NET._rx[seat] === r.n) return;
    NET._rx[seat] = r.n;
    if (!first && +seat !== NET.myIdx) showReaction(+seat, r.e);
  });
}
function showReaction(seat, i) {
  if (!REACTIONS[i] || !G || !G.players[seat]) return;
  const chip = rectOf($id('scoreboard').children[seat]);
  const el = document.createElement('div');
  el.className = 'reaction';
  el.innerHTML = `<span>${REACTIONS[i]}</span><small>${esc(G.players[seat].name)}</small>`;
  const x = chip ? chip.x + chip.w / 2 : innerWidth / 2;
  el.style.left = Math.min(Math.max(x, 50), innerWidth - 50) + 'px';
  el.style.top = (chip ? chip.y + chip.h + 6 : 70) + 'px';
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2200);
}

/* ══ RÉGLAGES : confidentialité, notifications ══ */
function android(method, ...args) {
  try { if (window.Android && Android[method]) return Android[method](...args); } catch (e) {}
  return undefined;
}
function openPrivacyPolicy() {
  if (window.Android && Android.openUrl) android('openUrl', PRIVACY_URL);
  else window.open(PRIVACY_URL, '_blank', 'noopener');
}
function renderPrivacySettings() {
  // Google n'exige (et ne propose) de revoir le choix publicitaire que dans certains pays.
  $id('ads-choice-row').style.display = android('privacyOptionsRequired') === true ? '' : 'none';
  const notif = android('notificationsEnabled');
  $id('notif-row').style.display = notif === undefined ? 'none' : '';
  $id('notif-btn').textContent = tr(notif ? 'Activées' : 'Activer');
  $id('notif-btn').classList.toggle('on', !!notif);
  $id('delete-account-btn').style.display = CUR_USER ? '' : 'none';
}

/* ══ SUPPRESSION DE COMPTE ══
   Le compte est partagé avec 5 Rois et U9 (voir account-deletion.html) : on peut n'effacer que
   les données de Total 10, ou supprimer le compte entier. */
function openDeleteAccount() {
  if (!CUR_USER) return;
  $id('profile-modal').classList.remove('active');
  $id('del-pwd').value = '';
  $id('del-err').textContent = '';
  document.querySelector('input[name="del-scope"][value="game"]').checked = true;
  $id('delete-modal').classList.add('active');
}
async function fbDelStrict(path) {
  const a = await _fbAuthSuffix();
  const r = await fetch(DB_URL + '/' + path + '.json' + a, { method: 'DELETE' });
  if (!r.ok) throw new Error('DELETE ' + path + ' : HTTP ' + r.status);
}
/** Efface les données propres à Total 10. Lève une erreur si une suppression échoue. */
async function deleteGameData(uid) {
  await fbDelStrict('total10_leaderboard/' + uid);
  await fbDelStrict('users/' + uid + '/settings/total10CardColors');
  await deleteGameLog('total10_games', uid);
}
/** Efface les parties d'un joueur dans un journal rangé par mois. */
async function deleteGameLog(node, uid) {
  const now = new Date();
  for (let y = 2026, m = 1; y < now.getFullYear() || (y === now.getFullYear() && m <= now.getMonth() + 1); m === 12 ? (y++, m = 1) : m++) {
    const path = node + '/' + y + '-' + String(m).padStart(2, '0');
    const games = await fbGetStrict(path) || {};
    for (const [key, g] of Object.entries(games)) if (g && g.uid === uid) await fbDelStrict(path + '/' + key);
  }
}
/** Efface le reste du compte : 5 Rois, U9, profil, pseudo, amis, parrainage. */
async function deleteSharedData(uid) {
  await fbDelStrict('leaderboard/' + uid); // classement de 5 Rois
  await deleteGameLog('cinqrois_games', uid);
  await fbDelStrict('u9_leaderboard/' + uid);
  await fbDelStrict('test_auth/' + uid);
  const profile = await fbGetStrict('users/' + uid) || {};
  for (const friend of Object.keys(profile.friends || {})) await fbDelStrict('users/' + friend + '/friends/' + uid);
  const pseudo = String(profile.pseudo || '').toLowerCase();
  if (pseudo && await fbGetStrict('pseudos/' + pseudo) === uid) await fbDelStrict('pseudos/' + pseudo);
  if (profile.referralCode && await fbGetStrict('referral_codes/' + profile.referralCode) === uid) await fbDelStrict('referral_codes/' + profile.referralCode);
  await fbDelStrict('users/' + uid);
}
async function confirmDeleteAccount() {
  const errEl = $id('del-err'), btn = $id('del-btn');
  const pwd = $id('del-pwd').value;
  const full = document.querySelector('input[name="del-scope"]:checked').value === 'account';
  errEl.textContent = '';
  if (!pwd) { errEl.textContent = tr('Entrez votre mot de passe pour confirmer.'); return; }
  btn.disabled = true;
  try {
    // Reconnexion : prouve l'identité, et Firebase l'exige pour supprimer un compte.
    const post = (action, body) => fetch(`${AUTH_URL}:${action}?key=${FB_API_KEY}`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }).then(r => r.json());
    const d = await post('signInWithPassword', { email: CUR_USER.email, password: pwd, returnSecureToken: true });
    if (d.error) { errEl.textContent = tr(translateAuthError(d.error.message)); return; }
    if (d.localId !== CUR_USER.uid) throw new Error('compte différent');
    Object.assign(CUR_USER, { idToken: d.idToken, refreshToken: d.refreshToken, tokenExpiry: Date.now() + 3600000 });
    const uid = CUR_USER.uid;
    if (full && _onlineInterval) { clearInterval(_onlineInterval); _onlineInterval = null; } // sinon la présence recréerait le profil
    // Les données d'abord : une fois le compte supprimé, on n'aurait plus le droit de les effacer.
    await deleteGameData(uid);
    if (full) {
      await deleteSharedData(uid);
      const r = await post('delete', { idToken: d.idToken });
      if (r.error) throw new Error(r.error.message);
    }
    ['total10_history_' + uid, 'total10_stats_' + uid, 'total10_customcolors'].forEach(k => localStorage.removeItem(k));
    if (full) ['total10_avatar', 'total10_name'].forEach(k => localStorage.removeItem(k));
    $id('delete-modal').classList.remove('active');
    if (full) { clearSession(); show('login-screen'); }
    toast(tr(full ? 'Votre compte a été supprimé.' : 'Vos données Total 10 ont été effacées.'));
  } catch (e) {
    console.warn('Suppression', e);
    if (CUR_USER && !_onlineInterval) startOnlineStatusPolling();
    errEl.textContent = tr("La suppression n'a pas pu aboutir. Réessayez, ou écrivez à verbatim1889@gmail.com.");
  } finally {
    btn.disabled = false;
  }
}

// Interface du mode à plusieurs (?r=CODE) : salle d'attente, Course, Table ouverte, résultats.
// Le serveur (ou le mode test local) détient la carte et l'état ; cette page l'interroge, affiche et envoie les actions.
import { activeDefs, cellName, COLOR_NAME, MIX_TABLE, canonical, inside } from './engine.js';
import { PENALTIES, IDLE_SKIP_MS, raceScore } from './room.js';
import { roomBackend, detectRoomServer, playerId, newRoomCode } from './roomnet.js';
import { createSketch, knownEmpty } from './sketch.js';
import { esc, C, M, piecesSvg, boardSvg, miniSvg, tok, sw, ic, ICON, dots, legendHtml, labelData } from './draw.js';

const online = await detectRoomServer();
const backend = roomBackend(online);
const $ = s => document.querySelector(s);
const code = new URLSearchParams(location.search).get('r');

// ---------- Stockage ----------
const area = n => { try { return window[n]; } catch { return null; } };
const prefStore = area('localStorage'), tabStore = online ? prefStore : area('sessionStorage');
const load = (st, k, d) => { try { return JSON.parse(st.getItem(k)) ?? d; } catch { return d; } };
const save = (st, k, v) => { try { st.setItem(k, JSON.stringify(v)); } catch { /* indisponible */ } };
const prefs = load(prefStore, 'eclats', {});
const savePrefs = () => save(prefStore, 'eclats', prefs);
const me = playerId(online);
const draft = load(tabStore, 'eclats-room-draft-' + code, { hyp: [], marks: [] });
const saveDraft = () => save(tabStore, 'eclats-room-draft-' + code, draft);

// ---------- État ----------
let V = null, offset = 0, missing = false, busy = false;
const UI = { sel: null, hover: null, mode: 'ray', hl: null, confirm: false, msg: null, rules: false, copied: false, watch: null, joinErr: null };
// Notes et hypothèses (bulle de notes, pièces en hypothèse, trajets, gomme), comme dans le duel.
const sketch = createSketch({ ui: UI, draft: () => draft, save: () => saveDraft(), render: () => render(), ext: () => V?.ext, board: 'secret', prefs, savePrefs, lastResult: () => lastRay(), rayAt: l => rayAt(l), empties: () => knownEmpty(myQuestions(), V.ext), allowDraw: () => !!V && V.phase !== 'lobby' && !(UI.mode === 'probe' && myState().canAsk) });
const now = () => Date.now() + offset;
const P = id => V.players.find(p => p.id === id) || { name: '?', color: '#888', id };
const nameOf = id => id === me ? 'toi' : esc(P(id).name);
const avatar = (id, small) => { const p = P(id); return `<span class="av${small ? ' sm' : ''}" style="background:${p.color}" title="${esc(p.name)}">${esc((p.name || '?')[0].toUpperCase())}</span>`; };
const fmt = ms => { const s = Math.max(0, Math.round(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
const penTxt = ms => `${ms / 60000} min`;
const isHost = () => V && V.host === me;
const n = () => activeDefs(V.ext).length;

// ---------- Réseau ----------
// Joueurs en ligne : appris par le battement de présence (~toutes les 5 s) ou par la réponse à une action.
let onlineSet = null;
function adopt(view, force = false, online) {
  if (!view) return;
  if (online) onlineSet = new Set(online);
  else if (!onlineSet || force) onlineSet = new Set(view.players.filter(p => p.online).map(p => p.id));
  view.players.forEach(p => { p.online = p.id === me || onlineSet.has(p.id); });
  offset = view.now - Date.now();
  const changed = force || !V || view.v !== V.v || JSON.stringify(view.players) !== JSON.stringify(V.players);
  if (view.phase === 'over' && V && V.phase !== 'over') { UI.msg = null; UI.confirm = false; UI.sel = null; }
  V = view;
  if (V.next && V.isPlayer) return goNext(V.next);
  if (changed) render();
}
async function act(a) {
  busy = true;
  const r = await backend.act(code, me, a);
  busy = false;
  if (r.error === 'missing') { missing = true; render(); return r; }
  if (r.view) adopt(r.view, true);
  wake?.();
  return r;
}
let wake = null, lastActive = Date.now();
const pause = ms => new Promise(r => { const t = setTimeout(r, ms); wake = () => { clearTimeout(t); wake = null; r(); }; });
addEventListener('pointerdown', () => { lastActive = Date.now(); }, { passive: true });
document.addEventListener('visibilitychange', () => { if (!document.hidden) wake?.(); });
// Rythme d'interrogation (1 commande Redis par appel, 3 avec le battement de présence toutes les 5 s) :
// Course 3 s (ses propres réponses arrivent aussitôt, seul le classement des autres en dépend) · Table 1,5 s · salle 2 s.
let lastBeat = 0;
async function loop() {
  for (;;) {
    if (!busy) {
      const beat = Date.now() - lastBeat > 5000;
      if (beat) lastBeat = Date.now();
      const r = await backend.poll(code, me, V ? V.v : -1, beat);
      if (r.error === 'missing') { missing = true; render(); return; }
      if (r.view) adopt(r.view, false, r.online);
      else if (r.same && V && r.online) {
        onlineSet = new Set(r.online);
        const on = onlineSet;
        const now2 = V.players.map(p => p.id === me || on.has(p.id));
        if (now2.some((o, i) => o !== V.players[i].online)) { V.players.forEach((p, i) => { p.online = now2[i]; }); render(); }
      }
    }
    const over = V && V.phase === 'over', idle = Date.now() - lastActive;
    let d = document.hidden ? 5000 : V && V.phase === 'play' ? (V.mode === 'table' ? 1500 : 3000) : 2000;
    if (idle > 20 * 60000) d = 30000;
    if (over && idle > 10 * 60000) return; // partie finie depuis longtemps : on arrête d'interroger
    await pause(d);
  }
}
async function goNext(next) {
  await backend.act(next, me, { type: 'join', name: P(me).name });
  location.search = '?r=' + next;
}

// ---------- Rendu ----------
function render() {
  document.body.dataset.ui = prefs.ui || 'light';
  const head = (sel, icon, label) => { const b = $(sel); b.innerHTML = `${ic(icon)}<span>${label}</span>`; b.title = label; b.setAttribute('aria-label', label); };
  head('[data-act="rules"].ghost', 'rules', 'Règles');
  head('#themeBtn', prefs.ui === 'dark' ? 'sun' : 'moon', prefs.ui === 'dark' ? 'Mode clair' : 'Mode sombre');
  head('#soundBtn', prefs.sound === false ? 'soundOff' : 'soundOn', prefs.sound === false ? 'Son coupé' : 'Son activé');
  hideTip();
  if (missing) { $('#where').innerHTML = ''; $('#app').innerHTML = `<section class="panel welcome"><h1>Salle introuvable</h1><p class="muted">Elle a peut-être expiré (24 h sans activité) ou le lien est incomplet.</p><a class="btn primary big" href="${location.pathname}">Retour à l'accueil</a></section>`; return renderRules(); }
  if (!V) { $('#app').innerHTML = `<section class="panel welcome"><h1>Connexion à la salle ${dots}</h1></section>`; return; }
  $('#where').innerHTML = `<span class="badge">${V.mode === 'race' ? 'Course' : 'Table ouverte'}</span>${backend.kind === 'local' ? ' <span class="badge">Test local : ouvre le lien dans d\'autres onglets</span>' : ''}`;
  if (!V.isPlayer) renderJoin();
  else if (V.phase === 'lobby') renderLobby();
  else renderGame();
  renderRules();
  signal();
  tick();
}

function renderJoin() {
  const started = V.phase !== 'lobby', full = V.players.length >= 8;
  $('#app').innerHTML = `<section class="panel welcome">
    <h1>${started ? 'La partie a déjà commencé' : `${esc(P(V.host).name)} t'invite dans sa salle`}</h1>
    <p class="muted">${started ? 'Tu pourras rejoindre la prochaine.' : `${V.mode === 'race' ? 'Course : tout le monde cherche la même carte en même temps, le meilleur temps gagne.' : 'Table ouverte : chacun son tour, tout le monde voit toutes les questions.'} ${V.players.length} joueur${V.players.length > 1 ? 's' : ''} dans la salle.`}</p>
    ${started || full ? `<a class="btn primary big" href="${location.pathname}">Retour à l'accueil</a>` : `
    <div class="field" style="margin-top:18px"><label for="pseudo">Ton prénom</label><input id="pseudo" maxlength="16" autocomplete="given-name" value="${esc(prefs.name || '')}"></div>
    ${UI.joinErr ? `<p class="notice">${UI.joinErr}</p>` : ''}
    <button class="btn primary big" data-act="join" style="width:100%" ${(prefs.name || '').trim() ? '' : 'disabled'}>${ic('play')}Entrer dans la salle</button>`}
  </section>`;
}

const MODE_ICON = {
  race: '<svg viewBox="0 0 52 34" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="26" cy="19" r="11"/><path d="M26 19l5-5M23 4h6M26 4v4"/></svg>',
  table: '<svg viewBox="0 0 52 34" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="26" cy="17" r="8"/><circle cx="26" cy="4" r="2.5"/><circle cx="26" cy="30" r="2.5"/><circle cx="12" cy="17" r="2.5"/><circle cx="40" cy="17" r="2.5"/></svg>',
};
function renderLobby() {
  const host = isHost(), url = `${location.origin}${location.pathname}?r=${code}`;
  const mode = (k, t, d) => `<button class="opt" data-set-mode="${k}" aria-pressed="${V.mode === k}" ${host ? '' : 'disabled'}>${MODE_ICON[k]}<b>${t}</b><span>${d}</span></button>`;
  $('#app').innerHTML = `<div class="lobby">
  <section class="panel">
    <h1>Salle de ${esc(P(V.host).name)}</h1>
    <p class="muted">Une carte tirée au sort, la même pour tout le monde. Le premier à la retrouver gagne.</p>
    <h3 style="margin-top:14px">Lien de la salle</h3>
    <div class="row"><div class="link">${esc(url)}</div><button class="btn" data-act="copy">${UI.copied ? ic('check') + 'Copié' : ic('copy') + 'Copier'}</button></div>
    <h3 style="margin-top:18px">Joueurs · ${V.players.length}/8</h3>
    <ul class="plist">${V.players.map(p => `<li>${avatar(p.id)}<b>${esc(p.name)}</b>${p.id === me ? '<span class="muted">toi</span>' : ''}${p.id === V.host ? '<span class="badge">hôte</span>' : ''}<span class="presence ${p.online ? 'on' : 'off'}" title="${p.online ? 'en ligne' : 'hors ligne'}"></span></li>`).join('')}</ul>
    ${V.players.length < 2 ? `<p class="hint">Envoie le lien aux autres joueurs. Tu peux aussi lancer seul pour t'entraîner.</p>` : ''}
  </section>
  <section class="panel">
    <h3>Mode de jeu</h3>
    <div class="opts">
      ${mode('race', 'Course', 'Tous en même temps, chacun voit seulement ses réponses. Le meilleur temps gagne.')}
      ${mode('table', 'Table ouverte', 'Chacun son tour, tout le monde voit toutes les questions. Proposition fausse : éliminé.')}
    </div>
    ${V.mode === 'race' ? `<h3>Pénalité par proposition fausse</h3>
    <div class="seg" role="group">${PENALTIES.map(p => `<button data-set-pen="${p}" aria-pressed="${V.penalty === p}" ${host ? '' : 'disabled'}>+${penTxt(p)}</button>`).join('')}</div>
    <p class="hint" style="margin-bottom:16px">Score = temps + 15 s par question + pénalités. Le plus petit score gagne.</p>` : `<p class="hint" style="margin:-6px 0 16px">Pas de chrono : chacun joue à son rythme. Si quelqu'un trouve, le tour de table se termine pour que chacun ait joué autant.</p>`}
    <h3>Pièces bonus</h3>
    <div class="opts">
      <button class="opt" data-set-ext="T" aria-pressed="${V.ext.T}" ${host ? '' : 'disabled'}>${miniSvg('T', 0, 0, 52, 34)}<b>Transparente</b><span>Renvoie sans colorer</span></button>
      <button class="opt" data-set-ext="K" aria-pressed="${V.ext.K}" ${host ? '' : 'disabled'}>${miniSvg('K', 0, 0, 52, 34)}<b>Noire</b><span>Absorbe le rayon</span></button>
    </div>
    ${host ? `<button class="btn primary big" data-act="start" style="width:100%">${ic('play')}Lancer la partie · ${V.players.length} joueur${V.players.length > 1 ? 's' : ''}</button>`
    : `<div class="turn"><div class="ico">${dots}</div><div><div class="t1" style="font-size:18px">${esc(P(V.host).name)} va lancer la partie</div><div class="t2">Les réglages sont les siens. Lis les règles en attendant.</div></div></div>`}
  </section></div>`;
}

// Questions vues par ce joueur (Course : les siennes ; Table : toutes), numérotées.
// Confirmation avant de proposer : bulle accrochée sous le bouton, alignée à droite (en bas d'écran sur mobile).
function confirmHtml(risk, pencil) {
  return `<div class="guessconfirm" role="alertdialog" aria-label="Confirmer : proposer ta solution">
    <b>Proposer ta solution ?</b>
    <p>${risk}${pencil ? ` Tes ${pencil} pièce${pencil > 1 ? 's' : ''} en hypothèse ne compte${pencil > 1 ? 'nt' : ''} pas.` : ''}</p>
    <div class="row"><button class="btn" data-act="cancel">Pas encore <kbd>Esc</kbd></button><button class="btn danger" data-act="submit">Oui, je propose</button></div>
  </div>`;
}
// Couleur du dernier rayon entré ou ressorti par ce repère (un tracé qui en part prend cette couleur).
function rayAt(label) {
  const q = (myQuestions()).filter(q => q.kind === 'ray' && q.a && (q.entry === label || q.a.exit === label)).pop();
  return q ? q.a.color : null;
}
// Résultat de rayon de référence pour les notes : la question surlignée, sinon la dernière.
function lastRay() {
  if (!V || !V.isPlayer) return null;
  const rays = myQuestions().filter(q => q.kind === 'ray' && q.a);
  const q = rays.find(q => q.n === UI.hl) || rays[rays.length - 1];
  return q ? { n: q.n, color: q.a.color, entry: q.entry, exit: q.a.exit } : null;
}
function myQuestions() {
  if (V.mode === 'race') return (V.race?.[me]?.qs || []).map((q, i) => ({ ...q, by: me, n: i + 1 }));
  return (V.table?.qs || []).map((q, i) => ({ ...q, n: i + 1 }));
}
function questionsOf(id) {
  if (V.mode === 'race') return (V.race?.[id]?.qs || []).map((q, i) => ({ ...q, by: id, n: i + 1 }));
  return (V.table?.qs || []).filter(q => q.by === id).map((q, i) => ({ ...q, n: i + 1 }));
}
function histItem(s, withWho) {
  const who = withWho ? avatar(s.by, true) : '';
  const cls = UI.hl === s.n ? 'hl' : '';
  if (s.kind === 'probe') return `<li data-n="${s.n}" class="${cls}">${who}<span class="cname">Case</span>${tok(cellName(s.x, s.y))}<span class="arrow">→</span>${s.a.color ? sw(s.a.color) : ''}<span class="cname">${s.a.text}</span></li>`;
  return `<li data-n="${s.n}" class="${cls}">${who}${tok(s.entry)}<span class="arrow">→</span>${s.a.exit ? tok(s.a.exit, s.a.color) : tok('✕', 'absorbé')}<span class="cname">${s.a.color}</span></li>`;
}

// État de chaque joueur en Course, calculé à l'instant (le chrono tourne côté page).
function raceRows() {
  const t = now(), rows = V.players.map(p => {
    const r = V.race?.[p.id] || {}, count = r.qs ? r.qs.length : r.n || 0, wrong = r.wrong || 0;
    const elapsed = r.done ? r.done.elapsed : (V.endedAt ?? t) - V.startedAt;
    const score = r.done?.found ? r.done.score : raceScore({ qs: { length: count }, wrong }, V.penalty, elapsed);
    return { id: p.id, count, wrong, elapsed, score, found: !!r.done?.found, gaveUp: !!r.done && !r.done.found, done: !!r.done };
  });
  rows.sort((a, b) => (b.found - a.found) || (a.gaveUp - b.gaveUp) || a.score - b.score);
  return rows;
}
function raceBoardHtml() {
  const rows = raceRows(), best = rows.find(r => r.found);
  const decided = best && rows.every(r => r.done || r.score >= best.score);
  return `<ol class="lb">${rows.map((r, i) => {
    const st = r.found ? `<span class="ok">✓ trouvé</span>` : r.gaveUp ? `<span class="muted">${V.phase === 'over' && !r.done ? 'arrêté' : 'abandon'}</span>` : r.wrong ? `<span class="bad">${r.wrong} erreur${r.wrong > 1 ? 's' : ''}</span>` : `<span class="muted">cherche${r.id === me ? '' : ' ' + dots}</span>`;
    const lead = best && r.id === best.id;
    return `<li class="${r.id === me ? 'me' : ''} ${lead ? 'lead' : ''}"><span class="rk">${r.found || !r.gaveUp ? i + 1 : '–'}</span>${avatar(r.id)}<span class="nm">${esc(P(r.id).name)}${r.id === me ? ' <span class="muted">(toi)</span>' : ''}${lead && decided ? ' 🏆' : ''}</span><span class="st">${st}</span><span class="qn">${r.count} q.</span><span class="sc" title="temps + ${r.count} × 15 s${r.wrong ? ` + ${r.wrong} × ${penTxt(V.penalty)}` : ''}">${fmt(r.score)}</span></li>`;
  }).join('')}</ol>`;
}
function tableOrderHtml() {
  const t = V.table;
  return `<ol class="lb order">${t.order.map((id, i) => {
    const out = t.out.includes(id), found = t.found.includes(id), cur = V.phase === 'play' && t.order[t.turn] === id;
    const st = found ? '<span class="ok">✓ trouvé</span>' : out ? '<span class="bad">✗ éliminé</span>' : cur ? '<span class="cur">joue</span>' : '';
    return `<li class="${id === me ? 'me' : ''} ${cur ? 'lead' : ''} ${out ? 'gone' : ''}"><span class="rk">${i + 1}</span>${avatar(id)}<span class="nm">${esc(P(id).name)}${id === me ? ' <span class="muted">(toi)</span>' : ''}</span><span class="st">${st}</span><span class="qn">${t.qs.filter(q => q.by === id).length} q.</span></li>`;
  }).join('')}</ol>`;
}

function myState() {
  if (V.phase !== 'play') return { canAsk: false, canGuess: false };
  if (V.mode === 'race') { const r = V.race?.[me]; return { canAsk: !!r && !r.done, canGuess: !!r && !r.done }; }
  const t = V.table, mine = t.order[t.turn] === me;
  return { canAsk: mine && t.lastRound === null, canGuess: mine, last: mine && t.lastRound !== null };
}
function turnHtml() {
  const s = myState(), complete = draft.hyp.length === n();
  if (V.phase === 'over') return overBannerHtml();
  const acts = `<div class="tacts" role="group" aria-label="Actions">
    <button class="tbtn" data-mode="ray" aria-pressed="${s.canAsk && UI.mode === 'ray'}" ${s.canAsk ? '' : 'disabled'}>${ICON.ray}<span>Envoyer un rayon</span></button>
    <button class="tbtn" data-mode="probe" aria-pressed="${s.canAsk && UI.mode === 'probe'}" ${s.canAsk ? '' : 'disabled'}>${ICON.probe}<span>Sonder une case</span></button>
    <span class="guesswrap"><button class="tbtn" data-act="guess" aria-haspopup="dialog" aria-expanded="${!!(UI.confirm && s.canGuess)}" ${s.canGuess && complete ? '' : 'disabled'} title="${complete ? 'Proposer ta solution' : `Pose les ${n()} pièces de ta solution pour proposer`}">${ICON.solve}<span>Proposer</span>${complete ? '' : `<em>${draft.hyp.length}/${n()}</em>`}</button>${UI.confirm && s.canGuess ? confirmHtml(V.mode === 'race' ? `S'il y a une erreur : +${penTxt(V.penalty)} sur ton score, et tu continues.` : 'S\'il y a la moindre erreur, tu es éliminé.', draft.pencil?.length) : ''}</span>
  </div>`;
  let cls = 'turn', ico = dots, t1, t2;
  if (V.mode === 'race') {
    const r = V.race[me], rows = raceRows(), mine = rows.find(x => x.id === me), best = rows.find(x => x.found);
    if (r.done) {
      cls = r.done.found ? 'turn win' : 'turn'; ico = r.done.found ? ICON.solve : ICON.cross;
      t1 = r.done.found ? `Trouvé ! Score ${fmt(r.done.score)}` : 'Tu as abandonné';
      t2 = `En attente des autres joueurs ${dots}`;
      return `<div class="${cls}"><div class="ico">${ico}</div><div class="tmain"><div class="t1">${t1}</div><div class="t2">${t2}</div></div>${isHost() ? `<div class="tacts"><button class="tbtn" data-act="end">${ic('x')}<span>Terminer la partie</span></button></div>` : ''}</div>`;
    }
    cls = 'turn mine'; ico = UI.mode === 'probe' ? ICON.probe : ICON.ray;
    t1 = `<span data-live="myscore">${fmt(mine.score)}</span> <span class="t1s">ton score</span>`;
    const decided = best && rows.every(x => x.done || x.score >= best.score);
    t2 = `<span data-live="breakdown">${breakdown(mine)}</span>` + (best ? ` · ${decided ? `${esc(P(best.id).name)} a gagné, tu joues pour la place` : `${esc(P(best.id).name)} a trouvé en ${fmt(best.score)} : fais mieux !`}` : '');
    return `<div class="${cls}"><div class="ico">${ico}</div><div class="tmain"><div class="t1">${t1}</div><div class="t2">${t2}</div><div class="mrank" data-live="mrank">${mrank()}</div></div>${acts}</div>`;
  }
  const t = V.table, cur = t.order[t.turn];
  if (cur === me) {
    cls = 'turn mine'; ico = s.last ? ICON.solve : UI.mode === 'probe' ? ICON.probe : ICON.ray;
    t1 = s.last ? 'Dernier tour : propose ta solution' : `À toi de jouer, ${esc(P(me).name)} !`;
    t2 = s.last ? `${t.found.map(id => esc(P(id).name)).join(' et ')} a trouvé. Propose ta solution pour l'égaler, ou <button class="linkbtn" data-act="pass">passe</button>.`
      : UI.mode === 'probe' ? 'Clique la case à sonder.' : 'Clique un repère autour de la grille pour envoyer le rayon. Tout le monde verra la réponse.';
  } else {
    const idle = now() - t.since;
    t1 = `Au tour de ${esc(P(cur).name)}${t.lastRound !== null ? ' (dernier tour)' : ''}`;
    t2 = !P(cur).online || idle > IDLE_SKIP_MS
      ? `${esc(P(cur).name)} ${P(cur).online ? 'réfléchit depuis' : 'semble absent depuis'} <span data-live="idle">${fmt(idle)}</span>${idle >= IDLE_SKIP_MS ? ` · <button class="linkbtn" data-act="skip">passer son tour</button>` : ''}`
      : 'Ses questions et leurs réponses s\'afficheront pour tout le monde. Avance tes notes en attendant.';
  }
  return `<div class="${cls}"><div class="ico">${ico}</div><div class="tmain"><div class="t1">${t1}</div><div class="t2">${t2}</div></div>${acts}</div>`;
}
function mrank() {
  const rows = raceRows(), i = rows.findIndex(r => r.id === me), lead = rows[0];
  const ord = i === 0 ? '1ᵉʳ' : (i + 1) + 'ᵉ';
  return `${ord} sur ${rows.length}${lead.id !== me ? ` · ${esc(P(lead.id).name)} mène (${fmt(lead.score)})` : ''}`;
}
const breakdown = r => `${fmt(r.elapsed)} + ${r.count} question${r.count > 1 ? 's' : ''} × 15 s${r.wrong ? ` + ${r.wrong} × ${penTxt(V.penalty)}` : ''}`;
function overBannerHtml() {
  let t1, t2, win = false;
  if (V.mode === 'race') {
    const rows = raceRows(), best = rows.find(r => r.found);
    win = best && best.id === me;
    t1 = !best ? 'Personne n\'a trouvé' : win ? `Bravo ${esc(P(me).name)}, tu gagnes !` : `${esc(P(best.id).name)} gagne la course`;
    t2 = best ? `Score gagnant : ${fmt(best.score)}.` : '';
  } else {
    const f = V.table.found;
    win = f.includes(me);
    t1 = !f.length ? 'Personne n\'a trouvé' : win ? (f.length > 1 ? 'Égalité, tu fais partie des gagnants !' : `Bravo ${esc(P(me).name)}, tu gagnes !`) : `${f.map(id => esc(P(id).name)).join(' et ')} ${f.length > 1 ? 'gagnent' : 'gagne'}`;
    t2 = f.length ? `Trouvé au tour ${V.table.guesses.find(g => g.ok).round}.` : 'Tout le monde a été éliminé.';
  }
  const verified = UI.verified === true ? ' Carte vérifiée : elle correspond à l\'empreinte publiée au départ.' : '';
  return `<div class="turn ${win ? 'win' : ''}"><div class="ico">${win ? ICON.solve : ICON.cross}</div><div class="tmain"><div class="t1">${t1}</div><div class="t2">${t2}${verified} La vraie carte est en pointillés.</div></div>
    <div class="tacts">${isHost() ? `<button class="tbtn solid" data-act="again">${ic('rematch')}<span>Nouvelle partie</span></button>` : `<span class="t2">${esc(P(V.host).name)} peut relancer une partie ${dots}</span>`}</div></div>`;
}

function draftBarHtml() {
  return `<div class="draftbar">
    <span class="dlabel">Ma solution <span class="muted">${draft.hyp.length}/${n()}</span></span>
    <div class="dpieces">${activeDefs(V.ext).map(d => {
      const used = draft.hyp.some(p => p.id === d.id), sel = UI.sel && UI.sel.id === d.id;
      return `<button data-pick="${d.id}" aria-pressed="${!!sel}" class="${used && !sel ? 'used' : ''}" title="${d.name} ${COLOR_NAME[d.color]}${used ? ' : déjà dans ta solution, clique pour en poser des copies en hypothèse' : ''}" aria-label="${d.name} ${COLOR_NAME[d.color]}${used ? ', copie en hypothèse' : ''}">${miniSvg(d.id, sel ? UI.sel.rot : 0, sel ? UI.sel.flip : 0, 40, 26)}</button>`;
    }).join('')}</div>
    <div class="dtools">
      ${UI.sel ? `<button class="ibtn" data-act="rot" title="Pivoter (R)" aria-label="Pivoter" ${UI.sel ? '' : 'disabled'}>${ic('rotate')}</button>
      <button class="ibtn" data-act="flip" title="Miroir (F)" aria-label="Miroir" ${UI.sel ? '' : 'disabled'}>${ic('flip')}</button>
      <button class="ibtn" data-act="remove" title="Remettre de côté la pièce en main (Suppr)" aria-label="Remettre de côté" ${UI.sel ? '' : 'disabled'}>${ic('x')}</button>` : ''}
      ${sketch.eraserBtn()}
    </div>
  </div>
  <p class="hint">${UI.sel ? (UI.sel.pencil ? 'Copie en hypothèse : clique pour la poser en pointillés, autant de fois que tu veux. Échap ou ✕ pour la lâcher.' : 'Pièce en main : clique dans la grille pour l\'ajouter à ta solution.') : `Touche une case pour la noter, glisse à la souris pour tracer un rayon. Une pièce déjà posée, reprise dans la barre, se pose en hypothèse. Personne ne voit tes notes.`}</p>`;
}

function renderGame() {
  const over = V.phase === 'over', s = myState();
  // En fin de partie on peut afficher les questions d'un autre joueur sur la grille.
  const watch = over && UI.watch ? UI.watch : null;
  const qs = watch ? questionsOf(watch) : myQuestions();
  const hlQ = qs.find(q => q.n === UI.hl);
  const L = labelData(qs, { traceHint: !watch && window.matchMedia?.('(hover: hover) and (pointer: fine)').matches });
  UI.tips = { secret: L.tips }; UI.pairs = { secret: L.pairs };
  const hlLabels = new Set(hlQ && hlQ.kind === 'ray' ? [hlQ.entry, hlQ.a.exit].filter(Boolean) : []);
  const probeHover = UI.mode === 'probe' && s.canAsk && !UI.sel && UI.hover ? [UI.hover.x, UI.hover.y] : hlQ && hlQ.kind === 'probe' ? [hlQ.x, hlQ.y] : null;
  const shared = V.mode === 'table' || watch;
  const side = V.mode === 'race' ? raceBoardHtml() : tableOrderHtml();
  $('#app').innerHTML = `<div class="turnbar">${turnHtml()}
    ${UI.msg ? `<div class="notice">${UI.msg}</div>` : ''}</div>
  <div class="game room">
    <section class="panel a-hist">
      <div class="phead"><h2>${watch ? `Questions de ${nameOf(watch)}` : V.mode === 'race' ? 'Mes questions' : 'Questions de la table'}</h2><span class="muted" style="font-size:13px">${qs.length}</span></div>
      <ul class="hist">${[...qs].reverse().map(q => histItem(q, V.mode === 'table')).join('') || `<li class="empty">${V.mode === 'race' ? 'Tes questions et leurs réponses s\'afficheront ici. Les autres ne les voient pas.' : 'Les questions de chacun s\'afficheront ici, avec leur réponse.'}</li>`}</ul>
    </section>
    <section class="panel a-opp ${s.canAsk || s.canGuess ? 'ring' : ''}">
      <div class="phead"><h2>La carte à trouver</h2><span class="muted" style="font-size:13px">${over ? 'Vraie carte en pointillés' : shared ? 'Rayons de toute la table' : 'Tes rayons seulement'}</span></div>
      ${boardSvg({ id: 'secret', aria: 'Carte à trouver', marks: draft.marks, labels: L.L, traceLabels: !watch, hlLabels, clickLabels: s.canAsk && UI.mode === 'ray' && !UI.sel,
        ghost: sketch.ghost(UI.hover), cellHl: probeHover || sketch.cell(), probes: qs.filter(q => q.kind === 'probe').map(q => ({ x: q.x, y: q.y, color: q.a.color })),
        under: over && V.secret ? piecesSvg(V.secret.map, { ghostly: true }) : '', over: sketch.overlay() + `<g class="skhover">${sketch.hoverSvg(UI.mode === 'probe' && s.canAsk ? null : UI.hover)}</g>` }).replace(/^/, `<div class="bwrap ${sketch.erasing() ? 'erasing' : ''}">`) + sketch.bubbleHtml() + '</div>'}
      ${sketch.tipHtml()}${draftBarHtml()}
    </section>
    <div class="stack a-mine">
      <section class="panel">
        <div class="phead"><h2>${V.mode === 'race' ? 'Classement' : 'Ordre de jeu'}</h2><span class="muted" style="font-size:13px">${V.mode === 'race' ? `+${penTxt(V.penalty)} par erreur` : (over ? 'partie terminée' : `tour ${V.table.round}`)}</span></div>
        <div data-live="board">${side}</div>
        ${over ? `<div class="watch"><h3 style="margin-top:12px">Voir les questions de</h3><div class="seg wrap">${V.players.map(p => `<button data-watch="${p.id}" aria-pressed="${(UI.watch || me) === p.id}">${avatar(p.id, true)}${p.id === me ? 'moi' : esc(p.name)}</button>`).join('')}</div></div>` : ''}
        ${V.phase === 'play' && V.mode === 'race' && !V.race[me].done ? `<p class="hint" style="margin-top:10px"><button class="linkbtn" data-act="giveup">Abandonner</button></p>` : ''}
        ${V.phase === 'play' && V.mode === 'table' && isHost() ? `<p class="hint" style="margin-top:10px"><button class="linkbtn" data-act="end">Terminer la partie</button></p>` : ''}
      </section>
      <section class="panel">
        <div class="phead"><h2>Couleurs</h2><span class="muted" style="font-size:13px">pièces touchées → rayon</span></div>
        ${legendHtml(hlQ ? hlQ.a.color : watch ? null : lastRay()?.color ?? null, V.ext)}
      </section>
    </div>
  </div>`;
  if (over && V.secret && UI.verified === undefined) verify();
}
async function verify() {
  UI.verified = null;
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(V.secret.map) + V.secret.salt));
    UI.verified = [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('') === V.commit;
  } catch { UI.verified = false; }
  render();
}

// Mise à jour chaque seconde des chronos, sans tout redessiner (le survol et les infobulles restent en place).
function tick() {
  if (!V || V.phase !== 'play') return;
  if (V.mode === 'race') {
    const b = document.querySelector('[data-live="board"]'); if (b) b.innerHTML = raceBoardHtml();
    const mine = raceRows().find(r => r.id === me);
    const sc = document.querySelector('[data-live="myscore"]'); if (sc) sc.textContent = fmt(mine.score);
    const bd = document.querySelector('[data-live="breakdown"]'); if (bd) bd.textContent = breakdown(mine);
    const mr = document.querySelector('[data-live="mrank"]'); if (mr) mr.innerHTML = mrank();
  } else {
    const el = document.querySelector('[data-live="idle"]');
    if (el) el.textContent = fmt(now() - V.table.since);
    if (now() - V.table.since >= IDLE_SKIP_MS && !document.querySelector('[data-act="skip"]') && V.table.order[V.table.turn] !== me && !UI.idleShown) { UI.idleShown = true; render(); }
  }
}
setInterval(tick, 1000);

// Son et titre d'onglet : mon tour (Table), quelqu'un trouve (Course), fin de partie.
let lastSig = null;
function signal() {
  let title = 'Éclats', sig = '';
  if (V.phase === 'lobby') title = 'Salle – Éclats';
  else if (V.phase === 'over') { title = 'Partie finie – Éclats'; sig = 'over'; }
  else if (V.mode === 'table') { const mine = V.table.order[V.table.turn] === me; title = mine ? '● À toi – Éclats' : 'Table ouverte – Éclats'; sig = mine ? 'turn' + V.table.qs.length + V.table.guesses.length : ''; }
  else { const f = raceRows().filter(r => r.found).length; title = 'Course – Éclats'; sig = f ? 'found' + f : ''; }
  document.title = title;
  if (lastSig !== null && sig && sig !== lastSig && prefs.sound !== false) beep();
  lastSig = sig;
}
let audio = null;
function beep() {
  try {
    audio ??= new AudioContext();
    const t = audio.currentTime;
    [[660, 0], [880, 0.14]].forEach(([f, d]) => {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = f; o.type = 'sine';
      g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.15, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.25);
      o.connect(g).connect(audio.destination); o.start(t + d); o.stop(t + d + 0.3);
    });
  } catch { /* son indisponible */ }
}

function renderRules() {
  const d = $('#drawer'); d.hidden = !UI.rules; $('#backdrop').hidden = !UI.rules; if (!UI.rules) return;
  const race = !V || V.mode === 'race';
  d.innerHTML = `<div class="phead"><h2>Règles · ${race ? 'Course' : 'Table ouverte'}</h2><button class="ghost" data-act="rules">${ic('x')}Fermer</button></div>
  <p>Une carte a été tirée au sort, la même pour tout le monde. Retrouve où sont ses pièces.</p>
  ${race ? `<h3>Course</h3><ul>
    <li>Tout le monde joue en même temps. Tu ne vois que tes propres questions et réponses.</li>
    <li>Ton score : <b>temps écoulé + 15 s par question + ${V ? penTxt(V.penalty) : '2 min'} par proposition fausse</b>. Le plus petit score gagne.</li>
    <li>Une proposition fausse ne t'élimine pas : tu prends la pénalité et tu continues.</li>
    <li>Le classement à droite montre le score de chacun en direct, sans dévoiler ses questions.</li></ul>`
  : `<h3>Table ouverte</h3><ul>
    <li>Chacun son tour, dans l'ordre affiché. Tout le monde voit toutes les questions et leurs réponses.</li>
    <li>À ton tour, une action : un rayon, une case sondée, ou ta solution.</li>
    <li>Proposition fausse : tu es éliminé (tu continues à suivre la partie).</li>
    <li>Quand quelqu'un trouve, les joueurs suivants du même tour peuvent encore proposer leur solution. Ensuite la partie s'arrête : plusieurs gagnants sont possibles.</li>
    <li>Pas de chrono. Si un joueur ne joue plus depuis 2 min, n'importe qui peut passer son tour.</li></ul>`}
  <h3>Tes notes et ta solution</h3>
  <ul><li><b>Ma solution</b> : choisis une pièce sous la grille et pose-la. Le premier exemplaire de chaque pièce forme ta solution, celle que tu proposes (compteur « Ma solution 3/5 »).</li>
  <li><b>Hypothèses</b> : reprends dans la barre une pièce déjà posée : tu poses des copies en pointillés, dans le même sens, autant que tu veux. Elles ne sont jamais proposées.</li>
  <li><b>Noter une case</b> : touche une case. Une bulle s'ouvre : la couleur supposée (celle du dernier résultat est proposée), puis occupée ou miroir en biais ╱ ╲, ou « Vide ».</li>
  <li><b>Tracer un rayon</b> : à la souris, glisse d'une case à l'autre. Le tracé prend la couleur du dernier résultat, ou celle du rayon dont tu pars du repère.</li>
  <li><b>Cases vides certaines</b> : grisées d'office quand un rayon incolore ressort juste en face, ou qu'une case sondée est vide.</li>
  <li><b>Gomme</b> : touche ou glisse sur les cases pour effacer notes, tracés et pièces entières. « Annuler » (ou Ctrl+Z) rattrape le dernier coup ; « Tout effacer » vide tout, après confirmation.</li>
  <li>Au clavier : survole une case et tape X pour la marquer vide ; bulle ouverte, 1 à 3 choisissent la forme.</li></ul>
  <h3>Les rayons</h3>
  <ul><li>Un rayon part d'un des 36 repères du bord et avance tout droit. Face en biais : il tourne à 90°. Face droite : demi-tour.</li>
  <li>Il prend la couleur de chaque pièce touchée, une fois par couleur. Le blanc éclaircit. La transparente renvoie sans colorer. La noire absorbe.</li>
  <li>Sonder une case : on te dit si elle est vide ou la couleur de la pièce.</li>
  <li>Redemander une question déjà posée ne coûte rien : la réponse est dans l'historique.</li></ul>
  <div class="legend" style="color:var(--fg)">${Object.entries(MIX_TABLE).map(([k, [a, b]]) => {
    const lab = k === '' ? 'rien' : k.split('').map(c => COLOR_NAME[c]).join(' + ');
    return `<span style="width:100%">${sw(a)} ${lab} → <b>${a}</b> · ${sw(b)} + blanc → <b>${b}</b></span>`;
  }).join('')}</div>`;
}

// ---------- Actions ----------
async function ask(q) {
  const prev = myQuestions().find(p => p.kind === q.kind && (q.kind === 'ray' ? p.entry === q.entry : p.x === q.x && p.y === q.y));
  if (prev) { UI.hl = prev.n; UI.msg = 'Déjà demandé : la réponse est surlignée dans l\'historique. Ça ne compte pas.'; render(); return; }
  UI.msg = null; UI.hl = null; UI.mode = 'ray';
  const r = await act({ type: 'ask', ...q });
  if (r.error) { UI.msg = 'Action refusée : ce n\'est peut-être plus ton tour.'; render(); }
}
function cellFromEvent(svg, ev) {
  const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
  const q = pt.matrixTransform(svg.getScreenCTM().inverse());
  const x = Math.floor((q.x - M) / C), y = Math.floor((q.y - M) / C);
  return inside(x, y) ? [x, y] : null;
}

document.addEventListener('click', async ev => {
  const t = ev.target, a = t.closest('[data-act]')?.dataset.act;
  if (UI.confirm && !t.closest('.guesswrap')) { UI.confirm = false; render(); if (!a) return; }
  if (V && V.isPlayer && V.phase !== 'lobby' && sketch.click(t)) return;
  if (a) {
    if (a === 'theme') { prefs.ui = prefs.ui === 'dark' ? 'light' : 'dark'; savePrefs(); }
    if (a === 'sound') { prefs.sound = prefs.sound === false; savePrefs(); if (prefs.sound) beep(); }
    if (a === 'rules') UI.rules = !UI.rules;
    if (a === 'copy') { navigator.clipboard?.writeText(`${location.origin}${location.pathname}?r=${code}`).then(() => { UI.copied = true; render(); }, () => {}); return; }
    if (a === 'join') {
      const r = await act({ type: 'join', name: prefs.name.trim() });
      if (r.error) { UI.joinErr = r.error === 'full' ? 'La salle est complète (8 joueurs).' : 'La partie a déjà commencé.'; render(); }
      return;
    }
    if (a === 'start') { await act({ type: 'start' }); return; }
    if (a === 'rot' && UI.sel) UI.sel.rot = (UI.sel.rot + 1) % 4;
    if (a === 'flip' && UI.sel) UI.sel.flip = UI.sel.flip ? 0 : 1;
    if (a === 'remove') UI.sel = null;
    if (a === 'guess') { UI.confirm = !UI.confirm; render(); if (UI.confirm) document.querySelector('.guessconfirm [data-act="cancel"]')?.focus(); return; }
    if (a === 'cancel') UI.confirm = false;
    if (a === 'submit') {
      UI.confirm = false;
      const r = await act({ type: 'guess', map: draft.hyp.map(({ id, rot, flip, x, y }) => ({ id, rot, flip, x, y })) });
      if (r.reply) UI.msg = r.reply.correct ? null : V.mode === 'race' ? `Raté : +${penTxt(V.penalty)} sur ton score. Corrige ta solution et continue !` : 'Raté : ta proposition ne correspondait pas. Tu es éliminé, mais tu peux suivre la fin de la partie.';
      render(); return;
    }
    if (a === 'pass') { await act({ type: 'pass' }); return; }
    if (a === 'skip') { UI.idleShown = false; await act({ type: 'skip' }); return; }
    if (a === 'giveup') { if (confirm('Abandonner la course ?')) await act({ type: 'giveup' }); return; }
    if (a === 'end') { if (confirm('Terminer la partie pour tout le monde ?')) await act({ type: 'end' }); return; }
    if (a === 'again') {
      const c = newRoomCode();
      const r = await backend.act(c, me, { type: 'create', name: P(me).name, mode: V.mode, ext: V.ext, penalty: V.penalty });
      if (r.ok) { await act({ type: 'next', code: c }); location.search = '?r=' + c; }
      return;
    }
    render(); return;
  }
  const setMode = t.closest('[data-set-mode]'); if (setMode) { await act({ type: 'settings', mode: setMode.dataset.setMode }); return; }
  const setPen = t.closest('[data-set-pen]'); if (setPen) { await act({ type: 'settings', penalty: +setPen.dataset.setPen }); return; }
  const setExt = t.closest('[data-set-ext]');
  if (setExt) { const ext = { ...V.ext }; ext[setExt.dataset.setExt] = !ext[setExt.dataset.setExt]; await act({ type: 'settings', ext }); return; }
  const w = t.closest('[data-watch]'); if (w) { UI.watch = w.dataset.watch === me ? null : w.dataset.watch; UI.hl = null; render(); return; }
  const md = t.closest('[data-mode]');
  if (md) {
    UI.mode = md.dataset.mode; UI.sel = null; UI.msg = null; render();
    document.querySelector('.a-opp svg')?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    return;
  }
  const pick = t.closest('[data-pick]');
  if (pick) {
    sketch.pick(pick.dataset.pick);
    render(); return;
  }
  const lbl = t.closest('[data-label]');
  if (lbl) { if (myState().canAsk && UI.mode === 'ray' && !UI.sel) ask({ kind: 'ray', entry: lbl.dataset.label }); return; }
  const li = t.closest('.hist li[data-n]');
  if (li) { const k = +li.dataset.n; UI.hl = UI.hl === k ? null : k; render(); return; }
  const svg = t.closest('svg.board');
  if (svg && V?.phase !== 'lobby') {
    const cell = cellFromEvent(svg, ev); if (!cell) return;
    if (UI.mode === 'probe' && !UI.sel && myState().canAsk) ask({ kind: 'probe', x: cell[0], y: cell[1] });
    else sketch.tap(cell[0], cell[1]);
  }
});
document.addEventListener('input', ev => {
  if (ev.target.id === 'pseudo') {
    prefs.name = ev.target.value; savePrefs();
    const b = document.querySelector('[data-act="join"]'); if (b) b.disabled = !prefs.name.trim();
  }
});
function hideTip() {
  const t = $('#tip'); if (t) t.hidden = true;
  document.querySelectorAll('svg.board.pairing').forEach(svg => { svg.classList.remove('pairing'); svg.querySelectorAll('.lbl.pair').forEach(g => g.classList.remove('pair')); });
}
document.addEventListener('mouseover', ev => {
  const tip = $('#tip'); if (!tip) return;
  const g = ev.target.closest && ev.target.closest('svg.board [data-label]');
  const html = g && UI.tips?.secret?.[g.dataset.label];
  hideTip();
  if (!html) return;
  const linked = UI.pairs?.secret?.[g.dataset.label] || new Set([g.dataset.label]);
  const svg = g.closest('svg'); svg.classList.add('pairing');
  svg.querySelectorAll('[data-label]').forEach(x => { if (linked.has(x.dataset.label)) x.classList.add('pair'); });
  tip.innerHTML = html; tip.hidden = false;
  const r = g.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8)) + 'px';
  tip.style.top = Math.max(8, r.bottom + 8 + h > innerHeight - 8 ? r.top - h - 8 : r.bottom + 8) + 'px';
});
document.addEventListener('mousemove', ev => {
  const svg = ev.target.closest && ev.target.closest('svg.board[data-board="secret"]'); let h = null;
  if (svg) { const c = cellFromEvent(svg, ev); if (c) h = { x: c[0], y: c[1] }; }
  const same = (a, b) => a === b || (a && b && a.x === b.x && a.y === b.y);
  if (!same(h, UI.hover)) {
    UI.hover = h;
    if (UI.sel || (UI.mode === 'probe' && myState().canAsk)) render();
    else { const g = document.querySelector('svg.board[data-board="secret"] g.skhover'); if (g) g.innerHTML = sketch.hoverSvg(h); }
  }
});
document.addEventListener('keydown', ev => {
  const l = ev.target.closest && ev.target.closest('[data-label]');
  if (l && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); l.dispatchEvent(new MouseEvent('click', { bubbles: true })); return; }
  if (ev.target.tagName === 'INPUT') return;
  if (ev.key === 'Escape' && UI.rules) { UI.rules = false; render(); return; }
  if (ev.key === 'Escape' && UI.confirm) { UI.confirm = false; render(); return; }
  if (V && V.isPlayer && V.phase !== 'lobby' && !UI.rules && sketch.key(ev, UI.hover)) { ev.preventDefault(); return; }
  if (ev.key === 'Escape') { if (UI.sel) { UI.sel = null; render(); } return; }
  if (!UI.sel) return;
  if (ev.key === 'r' || ev.key === 'R') { UI.sel.rot = (UI.sel.rot + 1) % 4; render(); }
  if (ev.key === 'f' || ev.key === 'F') { UI.sel.flip = UI.sel.flip ? 0 : 1; render(); }
  if (ev.key === 'Delete' || ev.key === 'Backspace') { UI.sel = null; render(); }
});

render();
loop();

// Tracés de rayon au glissé (souris partout ; au doigt en mode tracé).
for (const [evt, type] of [['pointerdown', 'down'], ['pointermove', 'move'], ['pointerup', 'up'], ['pointercancel', 'up']]) document.addEventListener(evt, ev => sketch.pointer(type, ev));

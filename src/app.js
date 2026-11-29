// Interface et déroulé réseau d'Éclats.
// Principe : chaque joueur garde sa carte dans son navigateur et répond lui-même aux questions de l'autre.
// Les deux navigateurs tiennent le même journal d'événements ; l'état de la partie en est déduit (engine.derive).
import {
  W, H, DEF, ENTRIES, activeDefs, shape, pieceCells, inside, grid, canPlace, trace, probe, checkMap,
  randomMap, sameMap, canonical, derive, other, auditAnswers, cellName, COLOR_NAME, MIX_TABLE,
} from './engine.js';
import { connect, detectOnline } from './net.js';
import { connectAI, aiName } from './ainet.js';
import { LEVELS } from './ai.js';

const online = await detectOnline();

// ---------- Stockage local ----------
// En test local (deux onglets du même navigateur), chaque onglet doit être un joueur distinct :
// la partie et l'identité sont alors gardées par onglet (sessionStorage) au lieu du navigateur.
const area = name => { try { return window[name]; } catch { return null; } };
const prefStore = area('localStorage'), gameStore = online ? prefStore : area('sessionStorage');
const load = (k, d, st = gameStore) => { try { return JSON.parse(st.getItem(k)) ?? d; } catch { return d; } };
const store = (k, v, st = gameStore) => { try { st.setItem(k, JSON.stringify(v)); } catch { /* stockage indisponible */ } };
const prefs = load('eclats', {}, prefStore);
const savePrefs = () => store('eclats', prefs, prefStore);
let clientId = load('eclats-client', null);
if (!clientId) { clientId = crypto.randomUUID(); store('eclats-client', clientId); }

const params = new URLSearchParams(location.search);
const code = params.get('g');
let rec = code ? load('eclats-game-' + code, null) : null;
const saveRec = () => { if (rec) store('eclats-game-' + rec.code, rec); };

// État d'écran (non persistant)
const UI = { sel: null, hover: null, mode: 'ray', hl: null, confirm: false, msg: null, testShot: null, rules: false,
  peers: [], conn: null, revealed: false, copied: false, joinPending: false };

// ---------- Utilitaires ----------
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const rndCode = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), b => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[b % 31]).join('');
async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
const gameUrl = c => `${location.origin}${location.pathname}?g=${c}`;
const oppOnline = () => rec && rec.oppId && UI.peers.includes(rec.oppId);
const me = () => esc(rec?.me || prefs.name || '');
const opp = () => esc(rec?.opp || 'ton adversaire');

// ---------- Réseau ----------
let net = null;
function send(m) { return net ? net.send(m) : Promise.resolve(); }
// Journal officiel du serveur : rattrape les coups manqués, ou corrige après un coup refusé.
async function onLog(log, rejected) {
  const prefix = JSON.stringify(rec.log.slice(0, log.length)) === JSON.stringify(log.slice(0, rec.log.length));
  if (rejected || (log.length > rec.log.length && prefix)) {
    rec.log = log; saveRec(); await reconcile(); render();
  }
}
function hello(reply = false) {
  send({ type: 'hello', reply, role: rec.role, name: rec.me || null, ready: rec.commit && rec.ready ? rec.commit : null, logLen: rec.log.length });
}
function onPeers(peers) {
  const fresh = peers.some(p => !UI.peers.includes(p));
  const changed = fresh || peers.length !== UI.peers.length;
  UI.peers = peers;
  if (!changed) return;
  if (fresh) hello();
  render();
}
async function onMessage(m) {
  if (m.to && m.to !== clientId) return;
  switch (m.type) {
    case 'hello': {
      if (rec.role === 'host') {
        if (m.role === 'host') return; // autre onglet de l'hôte : ignoré
        if (rec.oppId && rec.oppId !== m.from) { send({ type: 'full', to: m.from }); return; }
        rec.oppId = m.from;
        send({ type: 'settings', to: m.from, hostName: rec.me, ext: rec.ext });
      } else {
        if (m.role !== 'host') return;
        rec.oppId = m.from;
      }
      if (m.name) rec.opp = m.name;
      if (m.ready) rec.oppReady = m.ready;
      if (m.logLen > rec.log.length) send({ type: 'needsync', to: m.from });
      else if (m.logLen < rec.log.length) send({ type: 'sync', to: m.from, log: rec.log });
      if (!m.reply) hello(true);
      if (derive(rec.log).over) sendReveal();
      saveRec(); await reconcile(); render(); break;
    }
    case 'settings':
      if (rec.role !== 'guest') return;
      rec.oppId = m.from; rec.opp = m.hostName; rec.ext = m.ext; rec.gotSettings = true; saveRec(); render(); break;
    case 'full':
      rec.full = true; render(); break;
    case 'ready':
      rec.oppReady = m.commit; saveRec(); await reconcile(); render(); break;
    case 'event':
      if (m.idx === rec.log.length) { rec.log.push(m.ev); saveRec(); await reconcile(); render(); }
      else if (m.idx > rec.log.length) send({ type: 'needsync', to: m.from });
      break;
    case 'needsync':
      send({ type: 'sync', to: m.from, log: rec.log }); break;
    case 'sync':
      if (m.log.length > rec.log.length && JSON.stringify(m.log.slice(0, rec.log.length)) === JSON.stringify(rec.log)) {
        rec.log = m.log; saveRec(); await reconcile(); render();
      }
      break;
    case 'reveal':
      await acceptReveal(m.map, m.salt); render(); break;
    case 'rematch':
      store('eclats-game-' + m.code, newRec(m.code, rec.role, { opp: rec.opp, ext: rec.ext, me: rec.me, joined: true }));
      location.search = '?g=' + m.code; break;
  }
}
async function acceptReveal(map, salt) {
  if (rec.oppReveal) return;
  const ok = rec.oppReady ? (await sha256(canonical(map) + salt)) === rec.oppReady : false;
  rec.oppReveal = { map, ok };
  saveRec();
}
let revealSent = false;
function sendReveal() { revealSent = true; send({ type: 'reveal', map: rec.mine, salt: rec.salt }); }

function append(ev) {
  rec.log.push(ev); saveRec();
  send({ type: 'event', idx: rec.log.length - 1, ev });
}
// Réagit au journal : démarrer, répondre aux questions reçues, révéler sa carte en fin de partie.
async function reconcile() {
  if (rec.role === 'host' && rec.log.length === 0 && rec.ready && rec.oppReady) {
    append({ t: 'start', starter: Math.random() < 0.5 ? 'host' : 'guest', ext: rec.ext });
  }
  let st = derive(rec.log);
  if (st.waiting && st.waiting.by !== rec.role && !st.over) {
    const q = st.waiting, g = grid(rec.mine);
    if (q.t === 'ask') {
      if (q.kind === 'ray') { const r = trace(g, q.entry); append({ t: 'answer', by: rec.role, exit: r.exit, color: r.color }); }
      else { const r = probe(g, q.x, q.y); append({ t: 'answer', by: rec.role, text: r.text, color: r.color }); }
    } else if (q.t === 'guess') {
      append({ t: 'verdict', by: rec.role, correct: sameMap(q.map, rec.mine), map: rec.mine, salt: rec.salt });
    }
    st = derive(rec.log);
  }
  // Une carte révélée dans un verdict sert aussi de révélation.
  for (const ev of rec.log) if (ev.t === 'verdict' && ev.by !== rec.role) await acceptReveal(ev.map, ev.salt);
  if (st.over && !revealSent) sendReveal();
}

// ---------- Création / arrivée ----------
function newRec(c, role, extra = {}) {
  return { code: c, role, me: prefs.name || '', opp: '', ext: { T: false, K: false }, mine: [], salt: '', commit: '',
    ready: false, oppReady: null, oppId: null, log: [], hyp: [], marks: [], oppReveal: null, ...extra };
}
async function boot() {
  if (code && !rec) { rec = newRec(code, 'guest'); rec.me = ''; saveRec(); }
  if (rec) {
    const handlers = { onMessage, onPeers, onLog };
    net = rec.ai ? connectAI(rec, saveRec, handlers) : connect(online, rec.code, clientId, handlers);
    UI.conn = net.kind;
    hello();
    await reconcile();
  }
  render();
}

// ---------- Dessin ----------
const C = 40, M = 34;
const FILLC = { R: '#ef3b4f', Y: '#f7c21b', B: '#2f6fe8', W: 'var(--wfill)', T: 'rgba(140,180,255,.18)', K: '#16181f' };
const STROKEC = { R: '#b82336', Y: '#c99a00', B: '#1f4fb0', W: 'var(--wstroke)', T: '#6f82a8', K: '#000' };
const HEX = { 'incolore': 'transparent', 'blanc': '#ffffff', 'rouge': '#ef3b4f', 'rose': '#ffa3b5', 'jaune': '#f7c21b',
  'jaune clair': '#f6ea9c', 'bleu': '#2f6fe8', 'bleu clair': '#9cc6ff', 'orange': '#f7821f', 'orange clair': '#ffc08a',
  'violet': '#8e4ee8', 'violet clair': '#cfb0ff', 'vert': '#22b866', 'vert clair': '#bde88f', 'noir': '#1b1d24',
  'gris': '#8b93a3', 'absorbé': '#000000' };
const LIGHTTXT = new Set(['rouge', 'bleu', 'violet', 'noir', 'gris', 'absorbé']);
const CORN = { F: ['NW', 'NE', 'SE', 'SW'], NE: ['NW', 'NE', 'SE'], SE: ['NE', 'SE', 'SW'], SW: ['SE', 'SW', 'NW'], NW: ['SW', 'NW', 'NE'] };
const poly = (X, Y, k, s) => { const P = { NW: [X, Y], NE: [X + k, Y], SE: [X + k, Y + k], SW: [X, Y + k] }; return CORN[s].map(n => P[n].join(',')).join(' '); };
const cx = x => M + x * C + C / 2, cy = y => M + y * C + C / 2;
const ux = u => u < 0 ? M / 2 : u > W ? M + W * C + M / 2 : M + u * C;
const uy = u => u < 0 ? M / 2 : u > H ? M + H * C + M / 2 : M + u * C;

function piecesSvg(list, { bad = new Set(), ghostly = false, opacity = 1 } = {}) {
  let o = '';
  for (const p of list) {
    const col = DEF[p.id].color, b = bad.has(p.id);
    o += `<g opacity="${opacity}">`;
    for (const c of pieceCells(p)) {
      if (!inside(c.x, c.y)) continue;
      o += `<polygon points="${poly(M + c.x * C, M + c.y * C, C, c.s)}" fill="${FILLC[col]}" fill-opacity="${ghostly ? .3 : 1}" stroke="${b ? 'var(--danger)' : STROKEC[col]}" stroke-width="${b ? 2.5 : 1}" ${ghostly || col === 'T' ? 'stroke-dasharray="4 3"' : ''}/>`;
    }
    o += '</g>';
  }
  return o;
}
const labelFill = c => c === 'incolore' ? 'var(--panel)' : HEX[c];
const labelTxt = c => c === 'incolore' ? 'var(--fg)' : LIGHTTXT.has(c) ? '#fff' : '#141824';
function boardSvg(o) {
  const Wt = M * 2 + W * C, Ht = M * 2 + H * C;
  let s = `<svg class="board" viewBox="0 0 ${Wt} ${Ht}" data-board="${o.id}" role="img" aria-label="${esc(o.aria)}">`;
  s += `<rect x="${M}" y="${M}" width="${W * C}" height="${H * C}" fill="var(--board)" stroke="var(--boardline)" stroke-width="1.5"/>`;
  for (let i = 1; i < W; i++) s += `<line x1="${M + i * C}" y1="${M}" x2="${M + i * C}" y2="${M + H * C}" stroke="var(--gridline)"/>`;
  for (let i = 1; i < H; i++) s += `<line x1="${M}" y1="${M + i * C}" x2="${M + W * C}" y2="${M + i * C}" stroke="var(--gridline)"/>`;
  if (o.marks) for (const k of o.marks) {
    const [x, y] = k.split(',').map(Number);
    s += `<path d="M${cx(x) - 8},${cy(y) - 8}L${cx(x) + 8},${cy(y) + 8}M${cx(x) + 8},${cy(y) - 8}L${cx(x) - 8},${cy(y) + 8}" stroke="var(--mark)" stroke-width="2.5" stroke-linecap="round"/>`;
  }
  if (o.probes) for (const p of o.probes) s += `<circle cx="${cx(p.x)}" cy="${cy(p.y)}" r="9" fill="${p.color ? labelFill(p.color) : 'var(--board)'}" stroke="var(--fg)" stroke-width="1.5" ${p.color ? '' : 'stroke-dasharray="2 2"'}/>`;
  if (o.under) s += o.under;
  if (o.pieces) s += piecesSvg(o.pieces, { bad: o.bad });
  if (o.over) s += o.over;
  if (o.rays) for (const r of o.rays) {
    const d = 'M' + r.pts.map(([a, b]) => `${ux(a)},${uy(b)}`).join('L');
    const col = r.color === 'incolore' ? 'var(--board)' : HEX[r.color];
    s += `<path d="${d}" fill="none" stroke="var(--casing)" stroke-width="${r.emph ? 6 : 3.5}" stroke-opacity="${r.emph ? 1 : .35}" stroke-linejoin="round" stroke-linecap="round"/>`;
    s += `<path d="${d}" fill="none" stroke="${col}" stroke-width="${r.emph ? 3 : 1.6}" stroke-opacity="${r.emph ? 1 : .55}" stroke-linejoin="round" stroke-linecap="round"/>`;
  }
  for (const e of ENTRIES) {
    let x, y;
    if (e.side === 'T') { x = cx(e.i); y = M / 2; } else if (e.side === 'B') { x = cx(e.i); y = M + H * C + M / 2; }
    else if (e.side === 'L') { x = M / 2; y = cy(e.i); } else { x = M + W * C + M / 2; y = cy(e.i); }
    const info = o.labels && o.labels[e.label], hl = o.hlLabels && o.hlLabels.has(e.label);
    const fill = info ? labelFill(info.color) : 'var(--lbl)', tc = info ? labelTxt(info.color) : 'var(--lbltext)';
    s += `<g class="lbl ${o.clickLabels ? 'click' : ''}" data-label="${e.label}" ${o.clickLabels ? `tabindex="0" role="button" aria-label="Envoyer un rayon depuis ${e.label}"` : ''}>`;
    s += `<rect x="${x - 14}" y="${y - 13}" width="28" height="26" rx="6" fill="${fill}" stroke="${hl ? 'var(--fg)' : info ? 'var(--casing)' : 'var(--line)'}" stroke-width="${hl ? 3 : 1}" ${info && info.color === 'incolore' ? 'stroke-dasharray="3 2"' : ''}/>`;
    s += `<text x="${x}" y="${y + (info ? -1 : 4.5)}" text-anchor="middle" font-family="JetBrains Mono,monospace" font-size="${info ? 10.5 : 12}" font-weight="700" fill="${tc}">${e.label}</text>`;
    // Flèche : vers la grille = le rayon est entré ici ; vers l'extérieur = il est ressorti ici ; double = les deux.
    if (info) { const a = ARROWS[e.side]; s += `<text x="${x}" y="${y + 10}" text-anchor="middle" font-size="9" font-weight="700" fill="${tc}">${info.in && info.out ? a.both : info.in ? a.in : a.out}</text>`; }
    s += '</g>';
  }
  if (o.ghost) {
    const { p, ok } = o.ghost;
    for (const c of pieceCells(p)) {
      if (!inside(c.x, c.y)) continue;
      s += `<polygon points="${poly(M + c.x * C, M + c.y * C, C, c.s)}" fill="${ok ? FILLC[DEF[p.id].color] : 'var(--danger)'}" fill-opacity=".5" stroke="${ok ? 'var(--fg)' : 'var(--danger)'}" stroke-dasharray="3 3"/>`;
    }
  }
  if (o.cellHl) { const [x, y] = o.cellHl; s += `<rect x="${M + x * C + 2}" y="${M + y * C + 2}" width="${C - 4}" height="${C - 4}" fill="var(--accent)" fill-opacity=".15" stroke="var(--accent)" stroke-width="2.5" rx="4"/>`; }
  return s + '</svg>';
}
function miniSvg(id, rot = 0, flip = 0, vw = 64, vh = 40) {
  const { cells, w, h } = shape(DEF[id], rot, flip), k = Math.min(14, (vw - 8) / w, (vh - 6) / h);
  const ox = (vw - w * k) / 2, oy = (vh - h * k) / 2, col = DEF[id].color;
  return `<svg viewBox="0 0 ${vw} ${vh}" aria-hidden="true">${cells.map(c => `<polygon points="${poly(ox + c.x * k, oy + c.y * k, k, c.s)}" fill="${FILLC[col]}" stroke="${STROKEC[col]}" stroke-width=".7" ${col === 'T' ? 'stroke-dasharray="2 1.5"' : ''}/>`).join('')}</svg>`;
}
const ARROWS = { T: { in: '↓', out: '↑', both: '↕' }, B: { in: '↑', out: '↓', both: '↕' }, L: { in: '→', out: '←', both: '↔' }, R: { in: '←', out: '→', both: '↔' } };
const tok = (label, color) => color
  ? `<span class="tok" style="background:${labelFill(color)};color:${labelTxt(color)};${color === 'incolore' ? 'border-style:dashed;border-color:var(--fg)' : 'border-color:var(--casing)'}">${label}</span>`
  : `<span class="tok">${label}</span>`;
const sw = c => `<span class="sw" style="background:${labelFill(c)};${c === 'incolore' ? 'border-style:dashed' : ''}"></span>`;
// Icônes fines (trait 1,5 px), pour les boutons texte.
const IC = {
  rules: '<path d="M2.5 3.5c1.8-.8 3.7-.8 5.5 0v9.5c-1.8-.8-3.7-.8-5.5 0zM13.5 3.5c-1.8-.8-3.7-.8-5.5 0v9.5c1.8-.8 3.7-.8 5.5 0z"/>',
  soundOn: '<path d="M2.5 6.2h2.3L8 3.5v9L4.8 9.8H2.5z"/><path d="M10.5 6a2.8 2.8 0 0 1 0 4M12.3 4.3a5.2 5.2 0 0 1 0 7.4"/>',
  soundOff: '<path d="M2.5 6.2h2.3L8 3.5v9L4.8 9.8H2.5z"/><path d="M10.5 6.3l3.2 3.4M13.7 6.3l-3.2 3.4"/>',
  moon: '<path d="M13 9.6A5.3 5.3 0 1 1 6.4 3a4.3 4.3 0 0 0 6.6 6.6z"/>',
  sun: '<circle cx="8" cy="8" r="2.8"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1"/>',
  rotate: '<path d="M12.6 5.6A5 5 0 1 0 13 8"/><path d="M13 2.8v2.9h-2.9"/>',
  flip: '<path d="M8 1.5v13" stroke-dasharray="1.5 1.8"/><path d="M6 4.5 2.5 11.5H6zM10 4.5l3.5 7H10z"/>',
  x: '<path d="M4 4l8 8M12 4l-8 8"/>',
  trash: '<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/>',
  copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2"/>',
  shuffle: '<path d="M2 4.5h2.5c3 0 4 7 7 7H14M12 9.5l2 2-2 2M2 11.5h2.5c1.2 0 2-1 2.7-2.3M9.3 6.8c.7-1.3 1.5-2.3 2.7-2.3H14M12 2.5l2 2-2 2"/>',
  check: '<path d="M3 8.5l3 3 7-7"/>',
  rematch: '<path d="M3.4 5.6A5 5 0 1 1 3 8"/><path d="M3 2.8v2.9h2.9"/>',
  play: '<path d="M5 3.5v9l7-4.5z"/>',
};
const ic = name => `<svg class="i" viewBox="0 0 16 16" aria-hidden="true">${IC[name]}</svg>`;
const ICON = {
  ray: '<svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 20h12V6"/><path d="M11 9l4-4 4 4"/></svg>',
  probe: '<svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="5" y="5" width="18" height="18" rx="3"/><circle cx="14" cy="14" r="3.5" fill="currentColor"/></svg>',
  solve: '<svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 14.5l5 5L22 8"/></svg>',
  cross: '<svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M8 8l12 12M20 8L8 20"/></svg>',
};
const dots = '<span class="dots"><span></span><span></span><span></span></span>';

// ---------- Écrans ----------
function phase() {
  if (!rec) return 'welcome';
  if (rec.full) return 'full';
  if (rec.role === 'guest' && !rec.joined) return 'join';
  if (rec.log.length) return 'game';
  return 'setup';
}
function render() {
  document.body.dataset.ui = prefs.ui || 'light';
  const head = (sel, icon, label) => { const b = $(sel); b.innerHTML = `${ic(icon)}<span>${label}</span>`; b.title = label; b.setAttribute('aria-label', label); };
  head('[data-act="rules"].ghost', 'rules', 'Règles');
  head('#themeBtn', prefs.ui === 'dark' ? 'sun' : 'moon', prefs.ui === 'dark' ? 'Mode clair' : 'Mode sombre');
  const ph = phase();
  $('#where').innerHTML = statusHtml(ph);
  ({ welcome: renderWelcome, full: renderFull, join: renderJoin, setup: renderSetup, game: renderGame })[ph]();
  renderRules();
  hideTip();
  head('#soundBtn', prefs.sound === false ? 'soundOff' : 'soundOn', prefs.sound === false ? 'Son coupé' : 'Son activé');
  turnSignal(ph);
}
// Titre de l'onglet et petit son quand le tour arrive : visible même depuis un autre onglet.
let wasMyTurn = null, wasOppWaiting = null;
function turnSignal(ph) {
  const st = ph === 'game' ? derive(rec.log) : null;
  const myTurn = !!st && st.turn === rec.role && !st.waiting && !st.over;
  const oppWaits = ph === 'setup' && !!rec.oppReady && !rec.ready && !rec.ai; // l'autre a fini sa carte et m'attend
  document.title = myTurn ? '● À toi – Éclats' : oppWaits ? `● ${rec.opp || 'Ton adversaire'} t'attend – Éclats` : st && st.over ? 'Partie finie – Éclats' : 'Éclats';
  if (oppWaits && wasOppWaiting === false && prefs.sound !== false) beep();
  wasOppWaiting = oppWaits;
  net?.setOver?.(!!(st && st.over));
  if (myTurn && wasMyTurn === false && prefs.sound !== false) beep();
  wasMyTurn = myTurn;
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
function statusHtml(ph) {
  if (ph === 'welcome' || ph === 'full') return '';
  if (rec.ai) return `<span class="presence on">Contre ${opp()}</span> <span class="badge">IA ${LEVELS[rec.ai.level]?.label.toLowerCase() || ''}</span>`;
  const local = UI.conn === 'local' ? '<span class="badge">Test local : ouvre le lien dans un 2e onglet</span>' : '';
  if (!rec.opp) return `<span class="muted">En attente d'un adversaire ${dots}</span> ${local}`;
  return `<span class="presence ${oppOnline() ? 'on' : 'off'}">${opp()} · ${oppOnline() ? 'en ligne' : 'hors ligne'}</span> ${local}`;
}
const VS_ICON = {
  friend: '<svg viewBox="0 0 52 34" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="19" cy="12" r="5"/><path d="M9 29c1-6 5-9 10-9s9 3 10 9"/><circle cx="35" cy="13" r="4"/><path d="M31 21c1.3-.7 2.6-1 4-1 4.3 0 7.4 2.7 8.2 8"/></svg>',
  ai: '<svg viewBox="0 0 52 34" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="14" y="9" width="24" height="19" rx="5"/><path d="M26 9V4"/><circle cx="26" cy="3.5" r="1.5" fill="currentColor"/><circle cx="21" cy="17" r="2" fill="currentColor"/><circle cx="31" cy="17" r="2" fill="currentColor"/><path d="M22 23h8M10 16v5M42 16v5"/></svg>',
};
const LEVEL_TXT = { apprenti: 'Hésite et tâtonne : idéal pour apprendre', mineur: 'Solide, il lui faut un peu de temps', expert: 'Déduit très vite, se trompe rarement' };
const bars = n => `<span class="bars" aria-hidden="true">${[1, 2, 3].map(i => `<i class="${i <= n ? 'on' : ''}"></i>`).join('')}</span>`;
function renderWelcome() {
  const ext = UI.ext ??= { T: false, K: false };
  const vs = prefs.vs === 'ai' ? 'ai' : 'friend', level = LEVELS[prefs.level] ? prefs.level : 'mineur';
  const ready = (prefs.name || '').trim();
  $('#app').innerHTML = `<section class="panel welcome">
    <h1>Un duel de déduction</h1>
    <p class="muted">Chacun cache ses pièces dans sa grille. Envoie des rayons dans celle de ton adversaire et lis les couleurs qui ressortent pour trouver où sont ses pièces.</p>
    <div class="field" style="margin-top:18px"><label for="pseudo">Ton prénom</label><input id="pseudo" maxlength="16" autocomplete="given-name" placeholder="Ex. Jean-Baptiste" value="${esc(prefs.name || '')}"></div>
    <h3>Contre qui ?</h3>
    <div class="opts">
      <button class="opt" data-vs="friend" aria-pressed="${vs === 'friend'}">${VS_ICON.friend}<b>Un ami</b><span>Tu lui envoies un lien</span></button>
      <button class="opt" data-vs="ai" aria-pressed="${vs === 'ai'}">${VS_ICON.ai}<b>L'IA</b><span>Pour jouer seul, tout de suite</span></button>
    </div>
    ${vs === 'ai' ? `<h3>Niveau de l'IA</h3>
    <div class="opts three">${Object.entries(LEVELS).map(([k, l], i) => `<button class="opt col" data-level="${k}" aria-pressed="${level === k}">${bars(i + 1)}<b>${l.label} <span class="aname">· ${l.name}</span></b><span>${LEVEL_TXT[k]}</span></button>`).join('')}</div>` : ''}
    <h3>Pièces bonus (pour les deux joueurs)</h3>
    <div class="opts">
      <button class="opt" data-ext="T" aria-pressed="${ext.T}">${miniSvg('T', 0, 0, 52, 34)}<b>Pièce transparente</b><span>Renvoie le rayon sans le colorer</span></button>
      <button class="opt" data-ext="K" aria-pressed="${ext.K}">${miniSvg('K', 0, 0, 52, 34)}<b>Pièce noire</b><span>Absorbe le rayon, rien ne ressort</span></button>
    </div>
    <button class="btn primary big" data-act="create" style="width:100%" ${ready ? '' : 'disabled'}>${ic('play')}${vs === 'ai' ? `Jouer contre ${LEVELS[level].name}` : 'Créer la partie'}</button>
  </section>`;
}
function renderFull() {
  $('#app').innerHTML = `<section class="panel welcome"><h1>Cette partie est complète</h1><p class="muted">Deux joueurs y sont déjà. Crée ta propre partie pour jouer.</p><a class="btn primary big" href="${location.pathname}">Créer une partie</a></section>`;
}
function renderJoin() {
  const host = rec.gotSettings ? esc(rec.opp) : null;
  const extTxt = rec.gotSettings ? (rec.ext.T || rec.ext.K ? `Pièces bonus : ${[rec.ext.T && 'transparente', rec.ext.K && 'noire'].filter(Boolean).join(' et ')}.` : 'Jeu de base, 5 pièces.') : '';
  $('#app').innerHTML = `<section class="panel welcome">
    <h1>${host ? `${host} t'invite à jouer` : `Connexion à la partie ${dots}`}</h1>
    <p class="muted">${host ? extTxt : `Si rien ne se passe, ton adversaire n'a peut-être plus la page ouverte.`}</p>
    <div class="field" style="margin-top:18px"><label for="pseudo">Ton prénom</label><input id="pseudo" maxlength="16" autocomplete="given-name" value="${esc(prefs.name || '')}"></div>
    <button class="btn primary big" data-act="join" style="width:100%" ${host && (prefs.name || '').trim() ? '' : 'disabled'}>${ic('play')}Rejoindre la partie</button>
  </section>`;
}
function trayHtml(list, disabled) {
  return `<div class="tray">${activeDefs(rec.ext).map(d => {
    const used = list.some(p => p.id === d.id), sel = UI.sel && UI.sel.id === d.id;
    return `<button data-pick="${d.id}" aria-pressed="${!!sel}" class="${used && !sel ? 'used' : ''}" title="${d.name} ${COLOR_NAME[d.color]}" ${disabled ? 'disabled' : ''}>${miniSvg(d.id, sel ? UI.sel.rot : 0, sel ? UI.sel.flip : 0)}<span>${d.name}</span></button>`;
  }).join('')}</div>
  <div class="row" style="margin-top:10px"><button class="btn" data-act="rot" ${UI.sel ? '' : 'disabled'}>${ic('rotate')}Tourner <kbd>R</kbd></button><button class="btn" data-act="flip" ${UI.sel ? '' : 'disabled'}>${ic('flip')}Retourner <kbd>F</kbd></button><button class="btn" data-act="remove" ${UI.sel ? '' : 'disabled'}>${ic('x')}Retirer <kbd>Suppr</kbd></button></div>
  ${UI.sel ? `<p class="hint">Pièce en main : clique dans la grille pour la poser, ou « Retirer » pour la remettre de côté.</p>` : ''}`;
}
function ghostFor(list, b) {
  if (!UI.sel || !UI.hover || UI.hover.b !== b) return null;
  const p = { ...UI.sel, x: UI.hover.x, y: UI.hover.y };
  return { p, ok: canPlace(list, p) };
}
function inviteHtml() {
  if (rec.role !== 'host' || rec.opp) return '';
  return `<section class="panel invite"><div><h2>Envoie ce lien à ton adversaire</h2><p class="muted" style="margin:4px 0 0">Tu peux préparer ta carte pendant qu'il arrive.</p></div>
    <div class="row" style="flex:1;min-width:260px"><div class="link" id="lnk">${esc(gameUrl(rec.code))}</div><button class="btn" data-act="copy">${UI.copied ? ic('check') + 'Copié' : ic('copy') + 'Copier'}</button></div></section>`;
}
function renderSetup() {
  const chk = checkMap(rec.mine, rec.ext), n = activeDefs(rec.ext).length, locked = rec.ready;
  const checks = [[chk.complete, `${rec.mine.length} pièce${rec.mine.length > 1 ? 's' : ''} posée${rec.mine.length > 1 ? 's' : ''} sur ${n}`],
    [chk.touching.size === 0, chk.touching.size ? 'Deux pièces se collent par une face droite' : 'Aucune pièce collée à une autre'],
    [rec.mine.length > 0 && chk.hidden.length === 0, chk.hidden.length ? 'Une pièce est cachée derrière une autre' : 'Chaque pièce peut être touchée par un rayon']];
  const test = UI.testShot ? trace(grid(rec.mine), UI.testShot) : null;
  const L = test ? { [UI.testShot]: { color: test.color, in: true, out: test.exit === UI.testShot } } : null;
  if (test && test.exit && test.exit !== UI.testShot) L[test.exit] = { color: test.color, out: true };
  let readyTxt = 'Ma carte est prête';
  if (locked) readyTxt = rec.oppReady ? `La partie démarre ${dots}` : `${rec.opp ? opp() + ' finit sa carte' : 'En attente de ton adversaire'} ${dots}`;
  $('#app').innerHTML = `${inviteHtml()}
  ${rec.oppReady && !locked && !rec.ai ? `<div class="turn mine"><div class="ico">${ICON.solve}</div><div><div class="t1">${opp()} a fini sa carte et t'attend</div><div class="t2">Termine la tienne puis clique « Ma carte est prête » : la partie démarre aussitôt.</div></div></div>` : ''}
  ${locked && !rec.oppReady && rec.opp ? `<div class="turn"><div class="ico">${dots}</div><div><div class="t1">Ta carte est prête</div><div class="t2">${opp()} finit la sienne. La partie démarre dès qu'il a terminé.</div></div></div>` : ''}
  <div style="margin-bottom:14px"><h1>${me()}, cache tes pièces</h1><p class="muted">${rec.ai ? `${opp()}, l'IA, a déjà caché les siennes. Il ne voit pas ta carte : il va la deviner avec ses rayons, comme toi.` : `${rec.opp ? opp() : 'Ton adversaire'} ne verra jamais ta carte. Il va la deviner avec ses rayons.`}</p></div>
  <div class="setup">
    <section class="panel">
      ${boardSvg({ id: 'setup', aria: 'Ma carte', pieces: rec.mine, bad: chk.touching, ghost: locked ? null : ghostFor(rec.mine, 'setup'), clickLabels: true, rays: test ? [{ pts: test.pts, color: test.color, emph: true }] : [], labels: L })}
      <p class="hint">${test ? `Essai depuis <b>${UI.testShot}</b> : ${test.exit ? `ressort en <b>${test.exit}</b>, <b>${test.color}</b>` : '<b>absorbé</b>'}. ` : ''}Astuce : clique un repère du bord pour voir le trajet d'un rayon dans ta carte.</p>
    </section>
    <div class="stack">
      <section class="panel"><div class="phead"><h2>Tes pièces</h2></div>${trayHtml(rec.mine, locked)}
        <p class="hint">Choisis une pièce, puis clique dans la grille. Pour déplacer ou enlever une pièce posée, clique dessus.</p></section>
      <section class="panel">
        <ul class="checks">${checks.map(([v, t]) => `<li><span class="dot" style="background:${v ? 'var(--ok)' : 'var(--danger)'}"></span>${t}</li>`).join('')}</ul>
        <div class="row" style="margin-top:16px"><button class="btn" data-act="random" ${locked ? 'disabled' : ''}>${ic('shuffle')}Au hasard</button><button class="btn" data-act="clear" ${locked ? 'disabled' : ''}>${ic('trash')}Tout enlever</button></div>
        <button class="btn primary big" data-act="ready" style="width:100%;margin-top:12px" ${chk.ok && !locked ? '' : 'disabled'}>${locked ? '' : ic('check')}${readyTxt}</button>
      </section>
    </div>
  </div>`;
}
function histItem(s) {
  const cls = UI.hl === s.n ? 'hl' : '';
  if (!s.a) return `<li data-n="${s.n}" class="${cls}">${s.kind === 'ray' ? tok(s.entry) : `<span class="cname">Case</span>${tok(cellName(s.x, s.y))}`}<span class="arrow">→</span><span class="muted">en attente ${dots}</span></li>`;
  if (s.kind === 'probe') return `<li data-n="${s.n}" class="${cls}"><span class="cname">Case</span>${tok(cellName(s.x, s.y))}<span class="arrow">→</span>${s.a.color ? sw(s.a.color) : ''}<span class="cname">${s.a.text}</span></li>`;
  return `<li data-n="${s.n}" class="${cls}">${tok(s.entry)}<span class="arrow">→</span>${s.a.exit ? tok(s.a.exit, s.a.color) : tok('✕', 'absorbé')}<span class="cname">${s.a.color}</span></li>`;
}
// Questions numérotées avec leur réponse, à partir du journal.
function questions() {
  const out = []; let n = 0;
  rec.log.forEach((ev, i) => {
    if (ev.t !== 'ask') return;
    const a = rec.log[i + 1] && rec.log[i + 1].t === 'answer' ? rec.log[i + 1] : null;
    out.push({ ...ev, n: ++n, a });
  });
  return out;
}
// Aide-mémoire permanent des mélanges : pièces touchées → couleur du rayon.
// La case de la réponse survolée dans l'historique est mise en évidence.
const PIECE_SW = { R: '#ef3b4f', Y: '#f7c21b', B: '#2f6fe8', W: '#ffffff' };
function legendHtml(hlColor) {
  const pc = k => `<span class="pc" style="background:${PIECE_SW[k]}" title="${COLOR_NAME[k]}"></span>`;
  const cells = [];
  for (const [k, [base, light]] of Object.entries(MIX_TABLE)) {
    cells.push([k ? k.split('').map(pc).join('') : '<span class="muted">rien</span>', base]);
    cells.push([k.split('').map(pc).join('') + pc('W'), light]);
  }
  const extra = [rec.ext.T && `<span>${miniSvg('T', 0, 0, 22, 14)} transparente : dévie sans colorer</span>`,
    rec.ext.K && `<span>${miniSvg('K', 0, 0, 22, 14)} noire : ${sw('absorbé')} absorbé, rien ne ressort</span>`].filter(Boolean).join('');
  return `<div class="mixbox" aria-label="Couleurs du rayon selon les pièces touchées">
    <div class="mixes">${cells.map(([ins, res]) => `<div class="mix ${hlColor === res ? 'on' : ''}"><span class="ins">${ins}</span><span class="arrow">→</span>${sw(res)}<b>${res}</b></div>`).join('')}</div>
    ${extra ? `<div class="mixextra">${extra}</div>` : ''}
  </div>`;
}
// Repères colorés + texte des infobulles, pour une liste de questions (les miennes ou les siennes).
function labelData(qs) {
  const L = {}, tips = {}, pairs = {};
  const pair = (a, b) => { (pairs[a] ??= new Set([a])).add(b); (pairs[b] ??= new Set([b])).add(a); };
  const put = (l, color, role, line) => { const o = (L[l] ??= { color }); o.color = color; o[role] = true; (tips[l] ??= []).push(line); };
  for (const q of qs) {
    if (q.kind !== 'ray' || !q.a) continue;
    const res = `${sw(q.a.color)} ${q.a.color}`;
    if (!q.a.exit) { put(q.entry, q.a.color, 'in', `entré ici → absorbé`); continue; }
    if (q.a.exit === q.entry) { put(q.entry, q.a.color, 'in', `entré ici → ressorti ici, ${res}`); L[q.entry].out = true; continue; }
    put(q.entry, q.a.color, 'in', `entré ici → ressorti en <b>${q.a.exit}</b>, ${res}`);
    put(q.a.exit, q.a.color, 'out', `entré en <b>${q.entry}</b> → ressorti ici, ${res}`);
    pair(q.entry, q.a.exit);
  }
  for (const l in tips) tips[l] = `<div class="tip-h">Repère ${l}</div>` + tips[l].map(t => `<div class="tip-l">${t}</div>`).join('');
  return { L, tips, pairs };
}
function draftBarHtml() {
  const n = activeDefs(rec.ext).length;
  return `<div class="draftbar">
    <span class="dlabel">Brouillon <span class="muted">${rec.hyp.length}/${n}</span></span>
    <div class="dpieces">${activeDefs(rec.ext).map(d => {
      const used = rec.hyp.some(p => p.id === d.id), sel = UI.sel && UI.sel.id === d.id;
      return `<button data-pick="${d.id}" aria-pressed="${!!sel}" class="${used && !sel ? 'used' : ''}" title="${d.name} ${COLOR_NAME[d.color]}" aria-label="${d.name} ${COLOR_NAME[d.color]}">${miniSvg(d.id, sel ? UI.sel.rot : 0, sel ? UI.sel.flip : 0, 40, 26)}</button>`;
    }).join('')}</div>
    <div class="dtools">
      <button class="ibtn" data-act="rot" title="Tourner (R)" aria-label="Tourner" ${UI.sel ? '' : 'disabled'}>${ic('rotate')}</button>
      <button class="ibtn" data-act="flip" title="Retourner (F)" aria-label="Retourner" ${UI.sel ? '' : 'disabled'}>${ic('flip')}</button>
      <button class="ibtn" data-act="remove" title="Retirer la pièce en main (Suppr)" aria-label="Retirer" ${UI.sel ? '' : 'disabled'}>${ic('x')}</button>
      <button class="ghost" data-act="cleardraft" title="Enlever toutes les pièces et les ✕ du brouillon">${ic('trash')}Effacer</button>
    </div>
  </div>
  <p class="hint">${UI.sel ? 'Pièce en main : clique dans la grille pour la poser, ou ✕ pour la remettre de côté.' : `Pose tes hypothèses sur la grille ; clique une case vide pour la barrer ✕. ${opp()} ne voit rien.`}</p>`;
}
function turnBarHtml(st, myTurn, n) {
  const role = rec.role;
  if (st.over) {
    const win = st.over.winner === role, draw = st.over.winner === null;
    const why = { wrongGuess: st.over.guesser === role ? 'Ta proposition ne correspondait pas à sa carte.' : `${opp()} s'est trompé dans sa proposition.`,
      found: st.over.winner === role ? 'Tu as retrouvé sa carte.' : `${opp()} a retrouvé ta carte.`,
      lastTurnMissed: st.over.winner === role ? `${opp()} n'a pas trouvé à son dernier tour.` : `Tu n'as pas trouvé à ton dernier tour.`,
      draw: 'Vous avez trouvé tous les deux.' }[st.over.reason];
    const au = rec.oppReveal ? auditAnswers(rec.log, other(role), rec.oppReveal.map) : null;
    const audit = au ? (rec.oppReveal.ok && au.bad === 0 ? ` Carte de ${opp()} vérifiée : ${au.checked} réponse${au.checked > 1 ? 's' : ''} exacte${au.checked > 1 ? 's' : ''}.` : ` Attention : la carte révélée par ${opp()} ne correspond pas à ses réponses.`) : '';
    return `<div class="turn ${draw ? 'mine' : win ? 'win' : 'lose'}"><div class="ico">${win || draw ? ICON.solve : ICON.cross}</div><div class="tmain"><div class="t1">${draw ? 'Égalité !' : win ? `Bravo ${me()}, tu as gagné !` : `${opp()} gagne cette manche`}</div><div class="t2">${why}${audit}</div></div><div class="tacts"><button class="tbtn solid" data-act="rematch">${ic('rematch')}<span>Revanche</span></button></div></div>`;
  }
  // Les trois mêmes boutons dans tous les états : le bandeau garde sa forme, seuls l'état et le texte changent.
  const canAsk = myTurn && !st.pending, complete = rec.hyp.length === n;
  const acts = `<div class="tacts" role="group" aria-label="Actions du tour">
    <button class="tbtn" data-mode="ray" aria-pressed="${canAsk && UI.mode === 'ray'}" ${canAsk ? '' : 'disabled'}>${ICON.ray}<span>Envoyer un rayon</span></button>
    <button class="tbtn" data-mode="probe" aria-pressed="${canAsk && UI.mode === 'probe'}" ${canAsk ? '' : 'disabled'}>${ICON.probe}<span>Sonder une case</span></button>
    <button class="tbtn" data-act="guess" ${myTurn && complete ? '' : 'disabled'} title="${complete ? 'Proposer ton brouillon comme solution' : `Pose les ${n} pièces dans ton brouillon pour pouvoir proposer`}">${ICON.solve}<span>Proposer ma solution</span>${complete ? '' : `<em>${rec.hyp.length}/${n}</em>`}</button>
  </div>`;
  let cls = 'turn', ico = dots, t1, t2;
  if (myTurn) {
    cls = 'turn mine'; ico = UI.mode === 'probe' && !st.pending ? ICON.probe : ICON.ray;
    t1 = st.pending ? `${opp()} a trouvé ta carte ! Dernier tour, ${me()}` : `À toi de jouer, ${me()} !`;
    t2 = st.pending ? `Propose ta solution pour égaliser, ou <button class="linkbtn" data-act="pass">abandonne</button>.`
      : UI.mode === 'probe' ? 'Clique la case à sonder dans sa grille.' : 'Clique un repère autour de sa grille (1 à 18, A à R) pour envoyer le rayon.';
  } else if (rec.ai) {
    t1 = st.waiting && st.waiting.by === role ? `Réponse de ${opp()}…` : st.pending ? `Tu as trouvé ! Dernière chance pour ${opp()}…` : `${opp()} réfléchit…`;
    t2 = 'En attendant, tu peux avancer ton brouillon.';
  } else if (st.waiting && st.waiting.by === role) {
    t1 = `Réponse de ${opp()} en cours…`;
    t2 = oppOnline() ? 'Sa page calcule la réponse.' : `${opp()} n'est plus connecté. La réponse arrivera dès son retour.`;
  } else {
    t1 = st.pending ? `Tu as trouvé ! Dernière chance pour ${opp()}…` : `${opp()} joue…`;
    t2 = oppOnline() ? 'En attendant, tu peux avancer ton brouillon.' : `${opp()} n'est plus connecté. La partie reprendra à son retour.`;
  }
  return `<div class="${cls}"><div class="ico">${ico}</div><div class="tmain"><div class="t1">${t1}</div><div class="t2">${t2}</div></div>${acts}</div>`;
}
function renderGame() {
  const st = derive(rec.log), role = rec.role;
  const myTurn = st.turn === role && !st.waiting && !st.over;
  const qs = questions(), mine = qs.filter(q => q.by === role), his = qs.filter(q => q.by !== role);
  const n = activeDefs(rec.ext).length, hlQ = qs.find(q => q.n === UI.hl);
  const myL = labelData(mine), hisL = labelData(his);
  UI.tips = { opp: myL.tips, mine: hisL.tips }; UI.pairs = { opp: myL.pairs, mine: hisL.pairs };
  const gm = grid(rec.mine), hisRayQs = his.filter(q => q.kind === 'ray');
  const hisRays = hisRayQs.map((q, i, a) => { const r = trace(gm, q.entry); return { pts: r.pts, color: r.color, emph: UI.hl ? q.n === UI.hl : i === a.length - 1 }; });
  const hlLabels = new Set(hlQ && hlQ.by === role && hlQ.kind === 'ray' && hlQ.a ? [hlQ.entry, hlQ.a.exit].filter(Boolean) : []);
  const probeHover = UI.mode === 'probe' && myTurn && !UI.sel && UI.hover && UI.hover.b === 'opp' ? [UI.hover.x, UI.hover.y] : (hlQ && hlQ.kind === 'probe' && hlQ.by === role ? [hlQ.x, hlQ.y] : null);
  const reveal = rec.oppReveal ? rec.oppReveal.map : null;
  const guessedMe = rec.log.some(e => e.t === 'verdict' && e.by === role && e.correct);
  $('#app').innerHTML = `<div class="turnbar">${turnBarHtml(st, myTurn, n)}
    ${UI.confirm && myTurn ? `<div class="confirm"><p><b>Tu proposes ton brouillon comme solution.</b> S'il y a la moindre erreur, tu perds la partie.</p><div class="row"><button class="btn danger" data-act="submit">Oui, je propose</button><button class="btn" data-act="cancel">Pas encore</button></div></div>` : ''}
    ${UI.msg ? `<div class="notice">${UI.msg}</div>` : ''}</div>
  <div class="game">
    <section class="panel a-hist">
      <div class="phead"><h2>Historique</h2><span class="muted" style="font-size:13px">${mine.length} question${mine.length > 1 ? 's' : ''}</span></div>
      <ul class="hist">${[...mine].reverse().map(histItem).join('') || `<li class="empty">Tes questions à ${opp()} s'afficheront ici : d'où part le rayon, où il ressort, et sa couleur.</li>`}</ul>
    </section>
    <section class="panel a-opp ${myTurn ? 'ring' : ''}">
      <div class="phead"><h2>Grille de ${opp()}</h2>${reveal ? '<span class="muted" style="font-size:13px">Sa vraie carte est en pointillés</span>' : '<span class="muted" style="font-size:13px">Flèche vers la grille : entrée du rayon · vers l\'extérieur : sortie</span>'}</div>
      ${boardSvg({ id: 'opp', aria: `Grille de ${rec.opp}`, marks: rec.marks, labels: myL.L, hlLabels, clickLabels: myTurn && !st.pending && UI.mode === 'ray' && !UI.sel,
        ghost: ghostFor(rec.hyp, 'opp'), cellHl: probeHover, probes: mine.filter(q => q.kind === 'probe' && q.a).map(q => ({ x: q.x, y: q.y, color: q.a.color })),
        under: reveal ? piecesSvg(reveal, { ghostly: true }) : '', over: piecesSvg(rec.hyp, { opacity: .92 }) })}
      ${draftBarHtml()}
    </section>
    <div class="stack a-mine">
      <section class="panel">
        <div class="phead"><h2>Ma carte</h2>${guessedMe ? '<span class="muted" style="font-size:13px">Trouvée par ' + opp() + '</span>' : ''}</div>
        ${boardSvg({ id: 'mine', aria: 'Ma carte', pieces: rec.mine, rays: hisRays, labels: hisL.L, probes: his.filter(q => q.kind === 'probe').map(q => ({ x: q.x, y: q.y, color: probe(gm, q.x, q.y).color })) })}
        <p class="hint">Les rayons de ${opp()} dans ta carte. ${rec.ai ? 'Les réponses sont calculées toutes seules.' : 'Ta page répond toute seule.'}</p>
      </section>
      <section class="panel">
        <div class="phead"><h2>Couleurs</h2><span class="muted" style="font-size:13px">pièces touchées → rayon</span></div>
        ${legendHtml(hlQ && hlQ.a ? hlQ.a.color : null)}
      </section>
      <section class="panel">
        <div class="phead"><h2>Questions de ${opp()}</h2><span class="muted" style="font-size:13px">${his.length}</span></div>
        <ul class="hist small">${[...his].reverse().map(histItem).join('') || `<li class="empty">Rien pour l'instant.</li>`}</ul>
      </section>
    </div>
  </div>`;
}
function renderRules() {
  const d = $('#drawer'); d.hidden = !UI.rules; $('#backdrop').hidden = !UI.rules; if (!UI.rules) return;
  d.innerHTML = `<div class="phead"><h2>Règles</h2><button class="ghost" data-act="rules">${ic('x')}Fermer</button></div>
  <p>Chacun cache ses pièces dans une grille de 10 × 8. Le premier qui retrouve exactement la carte de l'autre gagne.</p>
  <h3>À ton tour, une seule action</h3>
  <ul><li><b>Envoyer un rayon</b> depuis un des 36 repères du bord. Il avance tout droit. Sur une face en biais, il tourne à 90°. Sur une face droite, il fait demi-tour. On te dit où il ressort et sa couleur.</li>
  <li><b>Sonder une case</b> : on te dit si elle est vide ou la couleur de la pièce.</li>
  <li><b>Proposer ta solution</b> : exacte, tu gagnes ; une seule erreur, tu perds.</li></ul>
  <p>Redemander un rayon déjà envoyé ne coûte rien : la réponse est dans l'historique.</p>
  <p>Si celui qui a commencé trouve, l'autre a encore un tour pour proposer sa solution. S'il trouve aussi, c'est l'égalité.</p>
  <h3>Couleur du rayon</h3>
  <p>Le rayon prend la couleur de chaque pièce qu'il touche, une fois par couleur. Le blanc éclaircit. La pièce transparente renvoie sans colorer. La pièce noire absorbe : rien ne ressort.</p>
  <div class="legend" style="color:var(--fg)">${Object.entries(MIX_TABLE).map(([k, [a, b]]) => {
    const lab = k === '' ? 'rien' : k.split('').map(c => COLOR_NAME[c]).join(' + ');
    return `<span style="width:100%">${sw(a)} ${lab} → <b>${a}</b> · ${sw(b)} + blanc → <b>${b}</b></span>`;
  }).join('')}</div>
  <h3 style="margin-top:16px">Poser sa carte</h3>
  <ul><li>Les pièces suivent la grille et restent dans le plateau.</li><li>Deux pièces ne se collent pas par une face droite (un coin, ça va).</li><li>Aucune pièce ne doit être cachée : chacune doit pouvoir être touchée par un rayon.</li></ul>`;
}

// ---------- Actions ----------
function myAsk(q) {
  const prev = questions().find(p => p.by === rec.role && p.kind === q.kind && (q.kind === 'ray' ? p.entry === q.entry : p.x === q.x && p.y === q.y));
  if (prev) { UI.hl = prev.n; UI.msg = `Déjà demandé : la réponse est surlignée dans l'historique, ça ne compte pas comme un tour.`; render(); return; }
  UI.msg = null; UI.hl = null; UI.mode = 'ray';
  append({ t: 'ask', by: rec.role, ...q });
  render();
}
function editorClick(list, x, y, allowMarks) {
  if (UI.sel) { const p = { ...UI.sel, x, y }; if (canPlace(list, p)) { list.push(p); UI.sel = null; saveRec(); } render(); return; }
  const c = grid(list)[y][x];
  if (c) { const i = list.findIndex(p => p.id === c.pid), p = list[i]; list.splice(i, 1); UI.sel = { id: p.id, rot: p.rot, flip: p.flip }; saveRec(); render(); return; }
  if (allowMarks) { const k = x + ',' + y, i = rec.marks.indexOf(k); i >= 0 ? rec.marks.splice(i, 1) : rec.marks.push(k); saveRec(); render(); }
}
function cellFromEvent(svg, ev) {
  const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
  const q = pt.matrixTransform(svg.getScreenCTM().inverse());
  const x = Math.floor((q.x - M) / C), y = Math.floor((q.y - M) / C);
  return inside(x, y) ? [x, y] : null;
}
document.addEventListener('click', async ev => {
  const t = ev.target, act = t.closest('[data-act]');
  if (act) {
    const a = act.dataset.act;
    if (a === 'theme') { prefs.ui = prefs.ui === 'dark' ? 'light' : 'dark'; savePrefs(); }
    if (a === 'sound') { prefs.sound = prefs.sound === false; savePrefs(); if (prefs.sound) beep(); }
    if (a === 'rules') UI.rules = !UI.rules;
    if (a === 'create') {
      const c = rndCode();
      const ai = prefs.vs === 'ai' ? { level: LEVELS[prefs.level] ? prefs.level : 'mineur' } : null;
      store('eclats-game-' + c, newRec(c, 'host', { me: prefs.name.trim(), ext: UI.ext, ...(ai ? { ai, opp: aiName(ai.level), joined: true } : {}) }));
      location.search = '?g=' + c; return;
    }
    if (a === 'join') { rec.me = prefs.name.trim(); rec.joined = true; saveRec(); hello(); }
    if (a === 'copy') { navigator.clipboard?.writeText(gameUrl(rec.code)).then(() => { UI.copied = true; render(); }, () => {}); return; }
    if (a === 'rot' && UI.sel) UI.sel.rot = (UI.sel.rot + 1) % 4;
    if (a === 'flip' && UI.sel) UI.sel.flip = UI.sel.flip ? 0 : 1;
    if (a === 'remove') UI.sel = null; // la pièce en main a déjà quitté la grille
    if (a === 'random') { rec.mine = randomMap(rec.ext); UI.sel = null; UI.testShot = null; saveRec(); }
    if (a === 'clear') { rec.mine = []; UI.sel = null; UI.testShot = null; saveRec(); }
    if (a === 'ready') {
      rec.salt = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
      rec.commit = await sha256(canonical(rec.mine) + rec.salt);
      rec.ready = true; UI.sel = null; UI.testShot = null; saveRec();
      send({ type: 'ready', commit: rec.commit }); await reconcile();
    }
    if (a === 'guess') UI.confirm = true;
    if (a === 'cancel') UI.confirm = false;
    if (a === 'submit') { UI.confirm = false; append({ t: 'guess', by: rec.role, map: rec.hyp.map(p => ({ ...p })) }); }
    if (a === 'pass') append({ t: 'guess', by: rec.role, map: [] });
    if (a === 'cleardraft') { rec.hyp = []; rec.marks = []; UI.sel = null; saveRec(); }
    if (a === 'rematch') {
      const c = rndCode();
      store('eclats-game-' + c, newRec(c, rec.role, { opp: rec.opp, ext: rec.ext, me: rec.me, joined: true, ...(rec.ai ? { ai: { level: rec.ai.level } } : {}) }));
      if (!rec.ai) await send({ type: 'rematch', code: c });
      location.search = '?g=' + c; return;
    }
    render(); return;
  }
  const vsb = t.closest('[data-vs]');
  if (vsb) { prefs.vs = vsb.dataset.vs; savePrefs(); render(); return; }
  const lvb = t.closest('[data-level]');
  if (lvb) { prefs.level = lvb.dataset.level; savePrefs(); render(); return; }
  const ext = t.closest('[data-ext]');
  if (ext) { UI.ext[ext.dataset.ext] = !UI.ext[ext.dataset.ext]; render(); return; }
  const md = t.closest('[data-mode]');
  if (md) {
    UI.mode = md.dataset.mode; UI.sel = null; UI.msg = null; render();
    // Les boutons sont sous la grille : on la ramène à l'écran pour viser la case ou le repère.
    document.querySelector('.a-opp svg')?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    return;
  }
  const pick = t.closest('[data-pick]');
  if (pick) {
    const id = pick.dataset.pick, list = phase() === 'game' ? rec.hyp : rec.mine;
    if (UI.sel && UI.sel.id === id) UI.sel = null;
    else { const i = list.findIndex(p => p.id === id); let rot = 0, flip = 0; if (i >= 0) { rot = list[i].rot; flip = list[i].flip; list.splice(i, 1); saveRec(); } UI.sel = { id, rot, flip }; }
    render(); return;
  }
  const lbl = t.closest('[data-label]');
  if (lbl) {
    const l = lbl.dataset.label, b = lbl.closest('svg').dataset.board;
    if (b === 'setup') { UI.testShot = UI.testShot === l ? null : l; render(); }
    else if (b === 'opp') { const st = derive(rec.log); if (st.turn === rec.role && !st.waiting && !st.over && !st.pending && UI.mode === 'ray' && !UI.sel) myAsk({ kind: 'ray', entry: l }); }
    return;
  }
  const li = t.closest('.hist li[data-n]');
  if (li) { const n = +li.dataset.n; UI.hl = UI.hl === n ? null : n; render(); return; }
  const svg = t.closest('svg.board');
  if (svg) {
    const cell = cellFromEvent(svg, ev); if (!cell) return;
    const [x, y] = cell, b = svg.dataset.board;
    if (b === 'setup' && !rec.ready) { UI.testShot = null; editorClick(rec.mine, x, y, false); }
    else if (b === 'opp') {
      const st = derive(rec.log);
      if (UI.mode === 'probe' && !UI.sel && st.turn === rec.role && !st.waiting && !st.over && !st.pending) myAsk({ kind: 'probe', x, y });
      else editorClick(rec.hyp, x, y, true);
    }
  }
});
document.addEventListener('input', ev => {
  if (ev.target.id === 'pseudo') {
    prefs.name = ev.target.value; savePrefs();
    const b = document.querySelector('[data-act="create"],[data-act="join"]');
    if (b) b.disabled = !prefs.name.trim() || (b.dataset.act === 'join' && !rec.gotSettings);
  }
});
// Infobulle au survol d'un repère : rappelle les rayons entrés ou ressortis là.
// Le repère survolé et ceux qui lui sont reliés (l'autre bout de chaque rayon) sont mis en avant, les autres s'estompent.
function hideTip() {
  const t = $('#tip'); if (t) t.hidden = true;
  document.querySelectorAll('svg.board.pairing').forEach(svg => { svg.classList.remove('pairing'); svg.querySelectorAll('.lbl.pair').forEach(g => g.classList.remove('pair')); });
}
document.addEventListener('mouseover', ev => {
  const tip = $('#tip'); if (!tip) return;
  const g = ev.target.closest && ev.target.closest('svg.board [data-label]');
  const board = g && g.closest('svg').dataset.board;
  const html = g && UI.tips && UI.tips[board]?.[g.dataset.label];
  hideTip();
  if (!html) return;
  const linked = UI.pairs?.[board]?.[g.dataset.label] || new Set([g.dataset.label]);
  const svg = g.closest('svg'); svg.classList.add('pairing');
  svg.querySelectorAll('[data-label]').forEach(x => { if (linked.has(x.dataset.label)) x.classList.add('pair'); });
  tip.innerHTML = html; tip.hidden = false;
  const r = g.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
  const top = r.bottom + 8 + h > innerHeight - 8 ? r.top - h - 8 : r.bottom + 8;
  tip.style.left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8)) + 'px';
  tip.style.top = Math.max(8, top) + 'px';
});
document.addEventListener('mousemove', ev => {
  const svg = ev.target.closest && ev.target.closest('svg.board'); let h = null;
  if (svg && (svg.dataset.board === 'setup' || svg.dataset.board === 'opp')) { const c = cellFromEvent(svg, ev); if (c) h = { b: svg.dataset.board, x: c[0], y: c[1] }; }
  const same = (a, b) => a === b || (a && b && a.b === b.b && a.x === b.x && a.y === b.y);
  if (!same(h, UI.hover)) { UI.hover = h; if (UI.sel || (UI.mode === 'probe' && phase() === 'game')) render(); }
});
document.addEventListener('keydown', ev => {
  const l = ev.target.closest && ev.target.closest('[data-label]');
  if (l && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); l.dispatchEvent(new MouseEvent('click', { bubbles: true })); return; }
  if (ev.target.tagName === 'INPUT') return;
  if (ev.key === 'Escape') { if (UI.rules) { UI.rules = false; render(); return; } if (UI.sel) { UI.sel = null; render(); } return; }
  if (!UI.sel) return;
  if (ev.key === 'r' || ev.key === 'R') { UI.sel.rot = (UI.sel.rot + 1) % 4; render(); }
  if (ev.key === 'f' || ev.key === 'F') { UI.sel.flip = UI.sel.flip ? 0 : 1; render(); }
  if (ev.key === 'Delete' || ev.key === 'Backspace') { UI.sel = null; render(); }
});

boot();

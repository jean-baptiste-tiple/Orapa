// Moteur du jeu : pièces, trajet des rayons, couleurs, règles de pose, déroulé de partie.
// Module pur (aucun accès au DOM) : testé avec `node --test`.

export const W = 10, H = 8;
const SIDES = { N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0] };
const OPP = { N: 'S', S: 'N', E: 'W', W: 'E' };
// Forme d'une case : F = pleine, sinon triangle occupant le coin nommé (NE = côtés N et E pleins).
export const FILLED = { F: ['N', 'E', 'S', 'W'], NE: ['N', 'E'], NW: ['N', 'W'], SE: ['S', 'E'], SW: ['S', 'W'] };
const EMPTY = { NE: ['S', 'W'], NW: ['S', 'E'], SE: ['N', 'W'], SW: ['N', 'E'] };
const ROT = { NE: 'SE', SE: 'SW', SW: 'NW', NW: 'NE', F: 'F' };
const FLIP = { NE: 'NW', NW: 'NE', SE: 'SW', SW: 'SE', F: 'F' };

const BIG_TRIANGLE = [[1, 0, 'SE'], [2, 0, 'SW'], [0, 1, 'SE'], [1, 1, 'F'], [2, 1, 'F'], [3, 1, 'SW']];
// color : R rouge, Y jaune, B bleu, W blanc, T transparente, K noire (absorbe).
export const PIECES = [
  { id: 'R', name: 'Parallélogramme', color: 'R', cells: [[0, 0, 'SE'], [1, 0, 'F'], [2, 0, 'NW']] },
  { id: 'Y', name: 'Triangle', color: 'Y', cells: [[0, 0, 'NE'], [1, 0, 'F'], [1, 1, 'NE']] },
  { id: 'B', name: 'Grand triangle', color: 'B', cells: BIG_TRIANGLE },
  { id: 'W1', name: 'Grand triangle', color: 'W', cells: BIG_TRIANGLE },
  { id: 'W2', name: 'Losange', color: 'W', cells: [[0, 0, 'SE'], [1, 0, 'SW'], [0, 1, 'NE'], [1, 1, 'NW']] },
  // Pièces bonus (s'ajoutent aux 5 de base) : transparente = triangle 2×1, noire = rectangle 2×1.
  { id: 'T', name: 'Transparente', color: 'T', ext: 'T', cells: [[0, 0, 'SE'], [1, 0, 'SW']] },
  { id: 'K', name: 'Noire', color: 'K', ext: 'K', cells: [[0, 0, 'F'], [1, 0, 'F']] },
];
export const DEF = Object.fromEntries(PIECES.map(p => [p.id, p]));
export const activeDefs = ext => PIECES.filter(p => !p.ext || (ext && ext[p.ext]));

export const COLOR_NAME = { R: 'rouge', Y: 'jaune', B: 'bleu', W: 'blanc', T: 'transparente', K: 'noire' };
const MIX = { '': ['incolore', 'blanc'], R: ['rouge', 'rose'], Y: ['jaune', 'jaune clair'], B: ['bleu', 'bleu clair'],
  RY: ['orange', 'orange clair'], RB: ['violet', 'violet clair'], YB: ['vert', 'vert clair'], RYB: ['noir', 'gris'] };
export const MIX_TABLE = MIX;
export const ALL_RESULTS = ['incolore', 'blanc', 'rouge', 'rose', 'jaune', 'jaune clair', 'bleu', 'bleu clair', 'orange',
  'orange clair', 'violet', 'violet clair', 'vert', 'vert clair', 'noir', 'gris', 'absorbé'];
export const mix = set => MIX[['R', 'Y', 'B'].filter(k => set.has(k)).join('')][set.has('W') ? 1 : 0];

export function shape(def, rot = 0, flip = 0) {
  let cells = def.cells.map(([x, y, s]) => ({ x, y, s }));
  let w = Math.max(...cells.map(c => c.x)) + 1, h = Math.max(...cells.map(c => c.y)) + 1;
  if (flip) cells = cells.map(c => ({ x: w - 1 - c.x, y: c.y, s: FLIP[c.s] }));
  for (let i = 0; i < rot; i++) { cells = cells.map(c => ({ x: h - 1 - c.y, y: c.x, s: ROT[c.s] })); [w, h] = [h, w]; }
  return { cells, w, h };
}
export const pieceCells = p => shape(DEF[p.id], p.rot, p.flip).cells
  .map(c => ({ x: c.x + p.x, y: c.y + p.y, s: c.s, pid: p.id, col: DEF[p.id].color }));
export const inside = (x, y) => x >= 0 && y >= 0 && x < W && y < H;

export function grid(list) {
  const g = Array.from({ length: H }, () => Array(W).fill(null));
  for (const p of list) for (const c of pieceCells(p)) if (inside(c.x, c.y) && !g[c.y][c.x]) g[c.y][c.x] = c;
  return g;
}
export function canPlace(list, p) {
  const g = grid(list.filter(q => q.id !== p.id));
  return pieceCells(p).every(c => inside(c.x, c.y) && !g[c.y][c.x]);
}
// Pièces qui se collent par une face droite (interdit).
export function touchingPieces(list) {
  const g = grid(list), bad = new Set();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const c = g[y][x]; if (!c) continue;
    for (const s of FILLED[c.s]) {
      const [dx, dy] = SIDES[s]; const n = inside(x + dx, y + dy) ? g[y + dy][x + dx] : null;
      if (n && n.pid !== c.pid && FILLED[n.s].includes(OPP[s])) { bad.add(c.pid); bad.add(n.pid); }
    }
  }
  return bad;
}

// Repères du bord : haut 1-10, droite 11-18, bas I-R, gauche A-H.
export const ENTRIES = [];
for (let i = 0; i < W; i++) ENTRIES.push({ side: 'T', i, label: String(i + 1) });
for (let i = 0; i < H; i++) ENTRIES.push({ side: 'R', i, label: String(11 + i) });
for (let i = 0; i < W; i++) ENTRIES.push({ side: 'B', i, label: 'IJKLMNOPQR'[i] });
for (let i = 0; i < H; i++) ENTRIES.push({ side: 'L', i, label: 'ABCDEFGH'[i] });
export const ENTRY = Object.fromEntries(ENTRIES.map(e => [e.label, e]));
const outLabel = (x, y) => y < 0 ? String(x + 1) : x >= W ? String(11 + y) : y >= H ? 'IJKLMNOPQR'[x] : 'ABCDEFGH'[y];
const dirOf = (dx, dy) => dx === 1 ? 'E' : dx === -1 ? 'W' : dy === 1 ? 'S' : 'N';
export const cellName = (x, y) => 'ABCDEFGH'[y] + (x + 1);

// Trajet d'un rayon. pts : points en coordonnées de case (centre = x+0.5) pour le dessin.
export function trace(g, label) {
  const e = ENTRY[label]; let x, y, dx, dy;
  if (e.side === 'T') { x = e.i; y = -1; dx = 0; dy = 1; } else if (e.side === 'B') { x = e.i; y = H; dx = 0; dy = -1; }
  else if (e.side === 'L') { x = -1; y = e.i; dx = 1; dy = 0; } else { x = W; y = e.i; dx = -1; dy = 0; }
  const ctr = (a, b) => [a + 0.5, b + 0.5];
  const pts = [ctr(x, y)], cols = new Set(), pids = new Set();
  for (let k = 0; k < 600; k++) {
    const nx = x + dx, ny = y + dy;
    if (!inside(nx, ny)) {
      const [ex, ey] = inside(x, y) ? [nx, ny] : [x, y];
      pts.push(ctr(ex, ey));
      return { exit: outLabel(ex, ey), color: mix(cols), pts, pids };
    }
    const c = g[ny][nx];
    if (!c) { x = nx; y = ny; continue; }
    pids.add(c.pid);
    const edge = [nx + 0.5 - dx / 2, ny + 0.5 - dy / 2];
    if (c.col === 'K') { pts.push(edge); return { exit: null, color: 'absorbé', pts, pids }; }
    if (c.col !== 'T') cols.add(c.col);
    const ent = OPP[dirOf(dx, dy)];
    if (FILLED[c.s].includes(ent)) { // face droite : demi-tour
      pts.push(edge); dx = -dx; dy = -dy;
      const pc = inside(x, y) ? g[y][x] : null;
      if (pc && pc.s !== 'F') { // on revient dans la moitié vide d'un triangle : nouveau reflet
        if (pc.col !== 'T') cols.add(pc.col); pids.add(pc.pid); pts.push(ctr(x, y));
        const ent2 = OPP[dirOf(dx, dy)]; [dx, dy] = SIDES[EMPTY[pc.s].find(s => s !== ent2)];
      }
    } else { // face en biais : 90°
      pts.push(ctr(nx, ny)); [dx, dy] = SIDES[EMPTY[c.s].find(s => s !== ent)]; x = nx; y = ny;
    }
  }
  return { exit: null, color: 'absorbé', pts, pids };
}

export function probe(g, x, y) {
  const c = g[y][x];
  if (!c) return { text: 'vide', color: null };
  if (c.col === 'K') return { text: 'absorbé', color: 'absorbé' };
  return { text: `pièce ${{ R: 'rouge', Y: 'jaune', B: 'bleue', W: 'blanche', T: 'transparente' }[c.col]}`, color: { R: 'rouge', Y: 'jaune', B: 'bleu', W: 'blanc', T: 'incolore' }[c.col] };
}

// Règle « aucune pièce entièrement cachée derrière une autre » : chaque pièce doit être visible en ligne droite
// depuis au moins un repère du bord, c'est-à-dire être la première pièce qu'un rayon tiré tout droit rencontre.
// (Une pièce qu'on n'atteint qu'après un rebond sur une autre est considérée comme cachée.)
export function visiblePieces(list) {
  const g = grid(list), seen = new Set();
  for (const e of ENTRIES) {
    let x, y, dx, dy;
    if (e.side === 'T') { x = e.i; y = 0; dx = 0; dy = 1; } else if (e.side === 'B') { x = e.i; y = H - 1; dx = 0; dy = -1; }
    else if (e.side === 'L') { x = 0; y = e.i; dx = 1; dy = 0; } else { x = W - 1; y = e.i; dx = -1; dy = 0; }
    while (inside(x, y) && !g[y][x]) { x += dx; y += dy; }
    if (inside(x, y)) seen.add(g[y][x].pid);
  }
  return seen;
}
export function hiddenPieces(list) {
  const seen = visiblePieces(list);
  return list.filter(p => !seen.has(p.id)).map(p => p.id);
}
export function checkMap(list, ext) {
  const defs = activeDefs(ext);
  const complete = defs.every(d => list.some(p => p.id === d.id)) && list.length === defs.length;
  const touching = touchingPieces(list), hidden = hiddenPieces(list);
  return { complete, touching, hidden, ok: complete && touching.size === 0 && hidden.length === 0 };
}

const rnd = n => Math.floor(Math.random() * n);
export function randomMap(ext) {
  const defs = activeDefs(ext);
  for (let t = 0; t < 4000; t++) {
    const list = []; let fail = false;
    for (const d of defs) {
      let ok = false;
      for (let k = 0; k < 150; k++) {
        const rot = rnd(4), flip = rnd(2), { w, h } = shape(d, rot, flip);
        const p = { id: d.id, rot, flip, x: rnd(W - w + 1), y: rnd(H - h + 1) };
        if (canPlace(list, p) && touchingPieces([...list, p]).size === 0) { list.push(p); ok = true; break; }
      }
      if (!ok) { fail = true; break; }
    }
    if (!fail && hiddenPieces(list).length === 0) return list;
  }
  return [];
}

// Deux cartes identiques = même contenu case par case (couleur + forme), quelle que soit la pièce blanche.
export function sameMap(a, b) {
  const ga = grid(a), gb = grid(b);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = ga[y][x], q = gb[y][x];
    if (!!p !== !!q) return false;
    if (p && (p.col !== q.col || p.s !== q.s)) return false;
  }
  return true;
}

// Forme canonique d'une carte pour l'empreinte.
export const canonical = list => JSON.stringify([...list].sort((a, b) => a.id < b.id ? -1 : 1).map(p => [p.id, p.rot, p.flip, p.x, p.y]));

// ---------- Déroulé de partie, calculé à partir du journal ----------
// Événements : start {starter, ext} · ask {by, kind, entry | x,y} · answer {by, exit,color | text,color}
//              guess {by, map} · verdict {by, correct, map, salt}
export const other = p => p === 'host' ? 'guest' : 'host';
export function derive(log) {
  const st = { started: false, starter: null, ext: null, turn: null, waiting: null, pending: null, over: null };
  for (const ev of log) {
    if (ev.t === 'start') { st.started = true; st.starter = ev.starter; st.ext = ev.ext; st.turn = ev.starter; }
    else if (ev.t === 'ask' || ev.t === 'guess') st.waiting = ev;
    else if (ev.t === 'answer') {
      const asker = other(ev.by); st.waiting = null;
      if (st.pending && asker === st.pending.other) st.over = { winner: st.pending.starter, reason: 'lastTurnMissed' };
      else st.turn = other(asker);
    } else if (ev.t === 'verdict') {
      const guesser = other(ev.by); st.waiting = null;
      if (st.pending) st.over = ev.correct ? { winner: null, reason: 'draw' } : { winner: st.pending.starter, reason: 'lastTurnMissed' };
      else if (!ev.correct) st.over = { winner: ev.by, reason: 'wrongGuess', guesser };
      else if (guesser === st.starter) { st.pending = { starter: guesser, other: other(guesser) }; st.turn = other(guesser); }
      else st.over = { winner: guesser, reason: 'found' };
    }
  }
  return st;
}

// Rejoue les réponses données par `responder` sur sa carte révélée : détecte toute réponse fausse.
export function auditAnswers(log, responder, map) {
  const g = grid(map); let bad = 0, checked = 0;
  for (let i = 0; i < log.length; i++) {
    const a = log[i]; if (a.t !== 'answer' || a.by !== responder) continue;
    const q = log[i - 1]; checked++;
    if (q.kind === 'ray') { const r = trace(g, q.entry); if (r.exit !== a.exit || r.color !== a.color) bad++; }
    else { const r = probe(g, q.x, q.y); if (r.text !== a.text) bad++; }
  }
  return { checked, bad };
}

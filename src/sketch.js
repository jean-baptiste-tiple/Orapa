// Brouillon au crayon, partagé par le duel (contre un ami ou l'IA) et les salles à plusieurs.
// Deux encres :
//  - l'encre : pièces sûres (draft.hyp), les seules envoyées quand on propose sa solution ;
//  - le crayon : hypothèses jamais envoyées. Pièces au crayon (draft.pencil, doublons permis)
//    marques de case (draft.pm["x,y"] = { c: couleur, s: forme }), ✕ « case vide » (draft.marks)
//    et tracés de rayon (draft.tr["x,y"] = { c: couleur, k: ['EW', 'NE', …] } : morceaux reliant deux côtés de la case).
// Une case se marque par une bulle qui s'ouvre sur la case touchée ; « Plusieurs » en fait un pinceau ou un traceur.
// Un tracé sur plusieurs cases se fait en glissant (souris), ou en touchant les cases une à une en mode tracé.
import { W, H, canPlace, grid, pieceCells, inside, cellName } from './engine.js';
import { C, M, FILLC, STROKEC, poly, piecesSvg } from './draw.js';

const SHAPES = ['dot', 'F', 'SE', 'SW', 'NW', 'NE']; // ● ■ ◢ ◣ ◤ ◥
const SHAPE_NAME = { dot: 'occupée, forme inconnue', F: 'pleine', SE: 'triangle en bas à droite', SW: 'triangle en bas à gauche', NW: 'triangle en haut à gauche', NE: 'triangle en haut à droite' };
const COLOR_LABEL = { U: 'couleur inconnue', R: 'rouge', Y: 'jaune', B: 'bleue', W: 'blanche', T: 'transparente', K: 'noire' };
const COLOR_SHORT = { U: '?', R: 'rouge', Y: 'jaune', B: 'bleu', W: 'blanc', T: 'transparent', K: 'noir' };
const SHAPE_SHORT = { dot: 'occupée', F: 'pleine', SE: '◢', SW: '◣', NW: '◤', NE: '◥' };
// Morceaux de rayon dans une case : côtés reliés (N, E, S, W).
const RAYS = ['EW', 'NS', 'NE', 'NW', 'ES', 'SW']; // ─ │ └ ┘ ┌ ┐
const RAY_NAME = { EW: 'rayon horizontal', NS: 'rayon vertical', NE: 'rayon entre haut et droite', NW: 'rayon entre haut et gauche', ES: 'rayon entre droite et bas', SW: 'rayon entre bas et gauche' };
const SIDE_PT = { N: [.5, 0], E: [1, .5], S: [.5, 1], W: [0, .5] };
const OPP = { N: 'S', S: 'N', E: 'W', W: 'E' };
const ORDER = 'NESW';
const pair = (a, b) => [a, b].sort((u, v) => ORDER.indexOf(u) - ORDER.indexOf(v)).join('');
const dirOf = (a, b) => b[0] > a[0] ? 'E' : b[0] < a[0] ? 'W' : b[1] > a[1] ? 'S' : 'N';
const rayFill = c => c === 'U' ? 'var(--fg)' : c === 'W' ? '#c9d2ea' : fillOf(c);
function rayPath(X, Y, k, size) {
  const [a, b] = [k[0], k[1]], P = s => [X + SIDE_PT[s][0] * size, Y + SIDE_PT[s][1] * size];
  const [ax, ay] = P(a), [bx, by] = P(b), cx = X + size / 2, cy = Y + size / 2;
  return `M${ax} ${ay}L${cx} ${cy}L${bx} ${by}`;
}
export function tracesSvg(tr) {
  let under = '', over = '';
  for (const [key, t] of Object.entries(tr || {})) {
    const [x, y] = key.split(',').map(Number);
    for (const k of t.k) {
      const d = rayPath(M + x * C, M + y * C, k, C);
      under += `<path d="${d}" fill="none" stroke="var(--board)" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" opacity=".9"/>`;
      over += `<path d="${d}" fill="none" stroke="${rayFill(t.c)}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="6 3" opacity="${t.c === 'U' ? .6 : .95}"/>`;
    }
  }
  return `<g pointer-events="none">${under}${over}</g>`;
}
function rayIcon(k, c) {
  return `<svg viewBox="0 0 22 22" aria-hidden="true"><rect x="3" y="3" width="16" height="16" rx="2" fill="none" stroke="var(--line)"/><path d="${rayPath(3, 3, k, 16)}" fill="none" stroke="${rayFill(c)}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
const KEY_COLOR = { q: 'R', w: 'Y', e: 'B', t: 'W', '0': 'U' };
const fillOf = c => c === 'U' ? '#8b93a3' : FILLC[c];
const strokeOf = c => c === 'U' ? '#5d667a' : STROKEC[c];
const Wt = M * 2 + W * C, Ht = M * 2 + H * C;

export function ensureDraft(d) {
  d.hyp ??= []; d.marks ??= []; d.pm ??= {}; d.pencil ??= []; d.tr ??= {};
  return d;
}

// Dessin des marques au crayon (sous les pièces sûres).
export function marksSvg(pm) {
  let s = '';
  for (const [k, m] of Object.entries(pm || {})) {
    const [x, y] = k.split(',').map(Number), X = M + x * C, Y = M + y * C;
    if (m.s === 'dot') s += `<circle cx="${X + C / 2}" cy="${Y + C / 2}" r="7" fill="${fillOf(m.c)}" fill-opacity=".75" stroke="${strokeOf(m.c)}" stroke-width="1.2" stroke-dasharray="3 2"/>`;
    else s += `<polygon points="${poly(X + 4, Y + 4, C - 8, m.s)}" fill="${fillOf(m.c)}" fill-opacity=".4" stroke="${strokeOf(m.c)}" stroke-width="1.4" stroke-dasharray="4 3"/>`;
  }
  return s;
}
function shapeIcon(s, c) {
  const f = fillOf(c), st = strokeOf(c);
  if (s === 'dot') return `<svg viewBox="0 0 22 22" aria-hidden="true"><circle cx="11" cy="11" r="5.5" fill="${f}" stroke="${st}" stroke-width="1"/></svg>`;
  return `<svg viewBox="0 0 22 22" aria-hidden="true"><polygon points="${poly(3, 3, 16, s)}" fill="${f}" stroke="${st}" stroke-width="1"/></svg>`;
}
const PIN = '<svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 2.5h4M7 2.5v4L4.5 9h7L9 6.5v-4M8 9v4.5"/></svg>';
const MULTI = '<svg class="i" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="5.5" width="4" height="4" rx=".8"/><rect x="6" y="5.5" width="4" height="4" rx=".8"/><rect x="10.5" y="5.5" width="4" height="4" rx=".8"/></svg>';
const RAYI = '<svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 4.5h8v8" stroke-dasharray="2.2 1.6"/><path d="M7 10.5l2.5 2.5 2.5-2.5"/></svg>';
const ERASER = '<svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 2.5l4 4-6.5 6.5H3.5l-1-1a1.4 1.4 0 0 1 0-2z"/><path d="M6 6l4 4M7 13h6.5"/></svg>';
const XI = '<svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';

// ui : objet d'état d'écran de l'appli (ui.sel = pièce en main) · draft() : brouillon courant
// save() : sauvegarde · render() : redessin · ext() : pièces bonus actives · board : identifiant de la grille du brouillon
// allowDraw() : faux quand un toucher de la grille doit servir à autre chose (sonder une case).
export function createSketch({ ui, draft, save, render, ext, board, prefs = {}, savePrefs = () => {}, allowDraw = () => true }) {
  // tab : 'shape' (formes) ou 'ray' (morceaux de rayon) · tracing : mode tracé (touchers ou glissés sur plusieurs cases)
  // erasing : gomme active (toucher ou glisser efface tout ce qui est sur les cases) · undo : états du brouillon avant chaque coup de gomme
  const S = { open: null, pinned: false, color: 'R', shape: 'dot', pencil: false, confirmClear: false, tab: 'shape', tracing: false, erasing: false, undo: [] };
  let trail = null, drag = null, suppressUntil = 0; // le clic qui suit un glissé ne doit pas ouvrir la bulle
  const d = () => ensureDraft(draft());
  const key = (x, y) => x + ',' + y;
  const colors = () => ['U', 'R', 'Y', 'B', 'W', ...(ext()?.T ? ['T'] : []), ...(ext()?.K ? ['K'] : [])];
  const colorsHtml = on => colors().map(c => `<button class="bb sw-b" data-sk="color" data-v="${c}" aria-pressed="${on === c || (on === null && S.tracing && S.color === c)}" title="${COLOR_LABEL[c]} (${Object.keys(KEY_COLOR).find(k => KEY_COLOR[k] === c) ?? ''})" aria-label="${COLOR_LABEL[c]}"><span style="background:${c === 'U' ? 'transparent' : fillOf(c)};border-color:${strokeOf(c)}">${c === 'U' ? '?' : ''}</span></button>`).join('');

  function setMark(x, y, c, s) {
    const dr = d(), k = key(x, y), cur = dr.pm[k];
    if (cur && cur.c === c && cur.s === s) delete dr.pm[k]; // même marque : on efface
    else { dr.pm[k] = { c, s }; const i = dr.marks.indexOf(k); if (i >= 0) dr.marks.splice(i, 1); }
  }
  function toggleX(x, y) {
    const dr = d(), k = key(x, y), i = dr.marks.indexOf(k);
    if (i >= 0) dr.marks.splice(i, 1); else { dr.marks.push(k); delete dr.pm[k]; }
  }
  const done = () => { save(); render(); };
  function addRay(x, y, k, c) {
    const dr = d(), kk = key(x, y), t = dr.tr[kk] ??= { c, k: [] };
    t.c = c; if (!t.k.includes(k)) t.k.push(k);
    const i = dr.marks.indexOf(kk); if (i >= 0) dr.marks.splice(i, 1);
  }
  function removeRay(x, y, k) {
    const dr = d(), kk = key(x, y), t = dr.tr[kk]; if (!t) return;
    t.k = t.k.filter(q => q !== k); if (!t.k.length) delete dr.tr[kk];
  }
  // Gomme : retire marques, ✕, tracés et pièces (sûres ou au crayon) posés sur la case.
  function snapshot() {
    const dr = d();
    S.undo.push(JSON.stringify({ hyp: dr.hyp, pencil: dr.pencil, pm: dr.pm, marks: dr.marks, tr: dr.tr }));
    if (S.undo.length > 30) S.undo.shift();
  }
  function eraseCell(x, y) {
    if (!inside(x, y)) return false;
    const dr = d(), k = key(x, y);
    let hit = !!(dr.pm[k] || dr.tr[k] || dr.marks.includes(k));
    delete dr.pm[k]; delete dr.tr[k]; dr.marks = dr.marks.filter(q => q !== k);
    const covers = p => pieceCells(p).some(c => c.x === x && c.y === y);
    const n1 = dr.pencil.length, n2 = dr.hyp.length;
    dr.pencil = dr.pencil.filter(p => !covers(p)); dr.hyp = dr.hyp.filter(p => !covers(p));
    return hit || dr.pencil.length !== n1 || dr.hyp.length !== n2;
  }
  // Tracé en cours : liste de cases ; chaque case garde le morceau qu'elle a reçu, remplacé quand le tracé tourne.
  const onBoard = (x, y) => inside(x, y);
  function extend(to) {
    if (!trail) return;
    const last = trail.cells[trail.cells.length - 1];
    if (last[0] === to[0] && last[1] === to[1]) return;
    // Pas à pas vers la case visée (glissé rapide), un axe à la fois.
    let cur = last;
    while (cur[0] !== to[0] || cur[1] !== to[1]) {
      const dx = Math.sign(to[0] - cur[0]), dy = Math.sign(to[1] - cur[1]);
      const next = Math.abs(to[0] - cur[0]) >= Math.abs(to[1] - cur[1]) ? [cur[0] + dx, cur[1]] : [cur[0], cur[1] + dy];
      if (!onBoard(...next) && !onBoard(...cur)) return; // on reste dans la grille (la marge ne sert qu'aux extrémités)
      if (trail.cells.some(q => q[0] === next[0] && q[1] === next[1])) return; // pas de retour en arrière
      step(cur, next); cur = next;
    }
  }
  function step(a, b) {
    const dir = dirOf(a, b), n = trail.cells.length;
    if (onBoard(...a)) { // la case quittée relie son entrée à la sortie choisie
      const entry = n > 1 ? OPP[dirOf(trail.cells[n - 2], a)] : OPP[dir];
      if (trail.pieces[n - 1]) removeRay(a[0], a[1], trail.pieces[n - 1]);
      const k = pair(entry, dir); addRay(a[0], a[1], k, S.color); trail.pieces[n - 1] = k;
    }
    trail.cells.push(b);
    if (onBoard(...b)) { const k = pair(OPP[dir], dir); addRay(b[0], b[1], k, S.color); trail.pieces.push(k); }
    else trail.pieces.push(null);
    trail.moved = true;
  }
  function cellAt(svg, ev) { // coordonnées de case, marge comprise (-1 … W / H), coins exclus
    const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
    const q = pt.matrixTransform(svg.getScreenCTM().inverse());
    const x = Math.floor((q.x - M) / C), y = Math.floor((q.y - M) / C);
    if (x < -1 || y < -1 || x > W || y > H) return null;
    if ((x < 0 || x >= W) && (y < 0 || y >= H)) return null;
    return [x, y];
  }

  return {
    S,
    // Toucher une case de la grille du brouillon (hors sonde). Renvoie true.
    tap(x, y) {
      if (S.erasing) return true; // la gomme agit au toucher (événements de pointeur)
      const dr = d();
      if (ui.sel) { // poser la pièce en main
        const p = { id: ui.sel.id, rot: ui.sel.rot, flip: ui.sel.flip, x, y };
        if (S.pencil) { if (pieceCells(p).every(c => inside(c.x, c.y))) { dr.pencil.push(p); ui.sel = null; } }
        else if (canPlace(dr.hyp, p)) { dr.hyp.push(p); ui.sel = null; }
        return done(), true;
      }
      const c = grid(dr.hyp)[y][x];
      if (c) { // reprendre une pièce sûre
        const i = dr.hyp.findIndex(p => p.id === c.pid), p = dr.hyp[i]; dr.hyp.splice(i, 1);
        ui.sel = { id: p.id, rot: p.rot, flip: p.flip }; S.open = null; return done(), true;
      }
      for (let i = dr.pencil.length - 1; i >= 0; i--) { // reprendre une pièce au crayon
        if (pieceCells(dr.pencil[i]).some(q => q.x === x && q.y === y)) {
          const p = dr.pencil.splice(i, 1)[0]; ui.sel = { id: p.id, rot: p.rot, flip: p.flip }; S.pencil = true; S.open = null; return done(), true;
        }
      }
      if (S.pinned) { if (S.shape === 'x') toggleX(x, y); else setMark(x, y, S.color, S.shape); return done(), true; }
      if (S.tracing || S.erasing) return true; // géré par les événements de pointeur
      const same = S.open && S.open.x === x && S.open.y === y;
      S.open = same ? null : { x, y };
      if (S.open) { prefs.bubbleUses = (prefs.bubbleUses || 0) + 1; savePrefs(); }
      const m = dr.pm[key(x, y)], t = dr.tr[key(x, y)];
      if (m) { S.color = m.c; S.shape = m.s; } else if (t) { S.color = t.c; S.tab = 'ray'; }
      render(); return true;
    },
    // Pièce choisie dans la barre du brouillon.
    pick(id) {
      const dr = d();
      S.open = null;
      if (ui.sel && ui.sel.id === id) { ui.sel = null; return; }
      if (S.pencil) { ui.sel = { id, rot: 0, flip: 0 }; return; } // au crayon : nouvel exemplaire, l'éventuelle pièce sûre reste
      const i = dr.hyp.findIndex(p => p.id === id); let rot = 0, flip = 0;
      if (i >= 0) { ({ rot, flip } = dr.hyp[i]); dr.hyp.splice(i, 1); save(); }
      ui.sel = { id, rot, flip };
    },
    // Aperçu de la pièce en main sous la souris.
    ghost(hover) {
      if (!ui.sel || !hover) return null;
      const p = { ...ui.sel, x: hover.x, y: hover.y };
      return { p, ok: S.pencil ? pieceCells(p).every(c => inside(c.x, c.y)) : canPlace(d().hyp, p), pencil: S.pencil };
    },
    // Tout ce qui se dessine par-dessus la grille : marques, pièces au crayon, pièces sûres.
    overlay() {
      const dr = d();
      return marksSvg(dr.pm) + piecesSvg(dr.pencil, { ghostly: true, opacity: .8 }) + piecesSvg(dr.hyp, { opacity: .92 }) + tracesSvg(dr.tr);
    },
    cell() { return S.open ? [S.open.x, S.open.y] : null; },
    clear() { const dr = d(); dr.hyp = []; dr.marks = []; dr.pm = {}; dr.pencil = []; dr.tr = {}; S.open = null; ui.sel = null; trail = null; save(); },
    // Glisser sur la grille : trace un rayon de case en case (souris partout ; doigt en mode tracé, où la page ne défile plus).
    pointer(type, ev) {
      if (S.erasing) { // gomme : toucher ou glisser, au doigt comme à la souris
        if (type === 'down') {
          const svg = ev.target.closest && ev.target.closest(`svg.board[data-board="${board}"]`);
          if (!svg) return;
          const c = cellAt(svg, ev); if (!c) return;
          snapshot(); const hit = eraseCell(...c); if (!hit) S.undo.pop();
          drag = { erase: true, last: c, hit }; suppressUntil = Date.now() + 600; ev.preventDefault?.();
          if (hit) done();
        } else if (type === 'move' && drag && drag.erase) {
          const svg = document.querySelector(`svg.board[data-board="${board}"]`), c = svg && cellAt(svg, ev);
          if (!c || (c[0] === drag.last[0] && c[1] === drag.last[1])) return;
          drag.last = c;
          if (!drag.hit) snapshot();
          if (eraseCell(...c)) { drag.hit = true; done(); } else if (!drag.hit) S.undo.pop();
        } else if (type === 'up') { drag = null; suppressUntil = Date.now() + 250; }
        return;
      }
      if (type === 'down') {
        const svg = ev.target.closest && ev.target.closest(`svg.board[data-board="${board}"]`);
        if (!svg || ui.sel || S.pinned || !allowDraw()) return;
        if (ev.pointerType === 'touch' && !S.tracing) return; // au doigt hors mode tracé : on laisse défiler la page
        const c = cellAt(svg, ev); if (!c) return;
        if (S.tracing) {
          const last = trail && trail.cells[trail.cells.length - 1];
          if (last && Math.abs(last[0] - c[0]) + Math.abs(last[1] - c[1]) === 1) { extend(c); save(); render(); }
          else trail = { cells: [c], pieces: [null], moved: false };
          drag = { svg }; suppressUntil = Date.now() + 600; ev.preventDefault?.();
        } else { trail = { cells: [c], pieces: [null], moved: false }; drag = { svg }; }
      } else if (type === 'move' && drag) {
        const svg = document.querySelector(`svg.board[data-board="${board}"]`); // la grille est redessinée à chaque pas
        const c = svg && cellAt(svg, ev); if (!c) return;
        const before = trail.cells.length; extend(c);
        if (trail.cells.length !== before) { S.open = null; render(); }
      } else if (type === 'up' && drag) {
        if (trail && trail.moved) { suppressUntil = Date.now() + 250; save(); render(); }
        if (S.tracing) suppressUntil = Date.now() + 250;
        drag = null;
        if (!S.tracing) trail = null;
      }
    },
    // Clic dans la page : boutons de la bulle et du crayon. Renvoie true si traité.
    click(t) {
      if (Date.now() < suppressUntil && t.closest(`svg.board[data-board="${board}"]`)) { suppressUntil = 0; return true; }
      const b = t.closest('[data-sk]');
      if (b) {
        const a = b.dataset.sk, v = b.dataset.v;
        if (a === 'pencil') { S.pencil = !S.pencil; render(); return true; }
        if (a === 'clear-ask') { S.confirmClear = true; S.open = null; render(); document.querySelector('[data-sk="clear-no"]')?.focus(); return true; }
        if (a === 'clear-no') { S.confirmClear = false; render(); return true; }
        if (a === 'clear-yes') { S.confirmClear = false; this.clear(); render(); return true; }
        if (a === 'tipok') { prefs.tipSketch = true; savePrefs(); render(); return true; }
        if (a === 'pin') { // « Plusieurs » : pinceau (formes) ou mode tracé (rayon)
          if (S.tab === 'ray' || S.tracing) { S.tracing = !S.tracing; S.pinned = false; trail = null; }
          else S.pinned = !S.pinned;
          S.open = null; render(); return true;
        }
        if (a === 'close') { S.open = null; S.pinned = false; S.tracing = false; S.erasing = false; trail = null; render(); return true; }
        if (a === 'eraser') { S.erasing = !S.erasing; S.open = null; S.pinned = false; S.tracing = false; trail = null; ui.sel = null; render(); return true; }
        if (a === 'undo') { const prev = S.undo.pop(); if (prev) Object.assign(d(), JSON.parse(prev)); return done(), true; }
        if (a === 'tab') { S.tab = v; render(); return true; }
        if (a === 'ray') { // un morceau de rayon dans la case : ajouté (ou retiré s'il y est déjà), la bulle se ferme
          if (S.open) {
            const t = d().tr[key(S.open.x, S.open.y)];
            if (t && t.k.includes(v)) removeRay(S.open.x, S.open.y, v); else addRay(S.open.x, S.open.y, v, S.color);
            S.open = null; return done(), true;
          }
          return true;
        }
        if (a === 'color') { // une couleur sur une case non marquée y pose aussitôt ● ; la bulle reste ouverte pour préciser la forme
          S.color = v;
          if (S.pinned && S.shape === 'x') S.shape = 'dot';
          if (S.open && S.tab === 'ray') { const t = d().tr[key(S.open.x, S.open.y)]; if (t) { t.c = v; save(); } render(); return true; }
          if (S.open) {
            const dr = d(), k = key(S.open.x, S.open.y), m = dr.pm[k];
            if (m) m.c = v; else { dr.pm[k] = { c: v, s: 'dot' }; const i = dr.marks.indexOf(k); if (i >= 0) dr.marks.splice(i, 1); }
            S.shape = dr.pm[k].s; return done(), true;
          }
          render(); return true;
        }
        if (a === 'shape') { // la forme pose la marque et ferme la bulle
          S.shape = v;
          if (S.open) { const dr = d(), k = key(S.open.x, S.open.y); dr.pm[k] = { c: S.color, s: v }; const i = dr.marks.indexOf(k); if (i >= 0) dr.marks.splice(i, 1); S.open = null; return done(), true; }
          render(); return true;
        }
        if (a === 'x') {
          if (S.pinned) { S.shape = S.shape === 'x' ? 'dot' : 'x'; render(); return true; }
          if (S.open) { const dr = d(), k = key(S.open.x, S.open.y); if (!dr.marks.includes(k)) dr.marks.push(k); delete dr.pm[k]; S.open = null; return done(), true; }
          return true;
        }
        if (a === 'erase') {
          if (S.open) { const dr = d(), k = key(S.open.x, S.open.y); delete dr.pm[k]; delete dr.tr[k]; const i = dr.marks.indexOf(k); if (i >= 0) dr.marks.splice(i, 1); S.open = null; return done(), true; }
          return true;
        }
        return true;
      }
      if (S.confirmClear && !t.closest('.clearconfirm')) { S.confirmClear = false; render(); }
      // Clic ailleurs que dans la bulle ou la grille : on la ferme (le clic continue son chemin).
      if (S.open && !t.closest('.bubble') && !t.closest(`svg.board[data-board="${board}"]`)) { S.open = null; render(); }
      if ((S.tracing || S.erasing) && t.closest(`svg.board[data-board="${board}"]`)) return true; // en mode tracé ou gomme, la grille ne sert qu'à ça
      return false;
    },
    // Raccourcis clavier. hover : case survolée sur la grille du brouillon. Renvoie true si traité.
    key(ev, hover) {
      const k = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
      if (S.confirmClear) { if (k === 'Escape') { S.confirmClear = false; render(); return true; } return false; }
      if ((S.tracing || S.erasing) && k === 'Escape') { S.tracing = false; S.erasing = false; trail = null; render(); return true; }
      if (S.erasing && (ev.ctrlKey || ev.metaKey) && k === 'z') { const prev = S.undo.pop(); if (prev) { Object.assign(d(), JSON.parse(prev)); done(); } return true; }
      if (S.open || S.pinned) {
        if (k === 'Escape') { S.open = null; S.pinned = false; render(); return true; }
        const at = S.open;
        if (/^[1-6]$/.test(k)) { S.shape = SHAPES[+k - 1]; if (at) { setMark(at.x, at.y, S.color, S.shape); S.open = null; done(); } else render(); return true; }
        if (KEY_COLOR[k] && colors().includes(KEY_COLOR[k])) { S.color = KEY_COLOR[k]; if (at) { const m = d().pm[key(at.x, at.y)]; if (m) { m.c = S.color; save(); } } render(); return true; }
        if (k === 'x' && at) { toggleX(at.x, at.y); S.open = null; done(); return true; }
        if ((k === 'Delete' || k === 'Backspace') && at) { const dr = d(), kk = key(at.x, at.y); delete dr.pm[kk]; delete dr.tr[kk]; const i = dr.marks.indexOf(kk); if (i >= 0) dr.marks.splice(i, 1); S.open = null; done(); return true; }
      }
      if (k === 'x' && hover && !ui.sel) { toggleX(hover.x, hover.y); done(); return true; }
      return false;
    },
    // Bulle (case ouverte) ou pinceau (épinglé). Sur mobile, toujours rangée sous la grille.
    bubbleHtml() {
      // Modes « plusieurs cases » : barre pleine largeur sous la grille, consigne claire, bouton Terminer (ou Échap).
      const end = `<button class="btn primary dend" data-sk="close">Terminer<kbd>Esc</kbd></button>`;
      if (S.erasing) {
        return `<div class="dock erasing" role="dialog" aria-label="Gomme">
          <div class="dkhead"><div class="dktitle"><b>${ERASER}Gomme</b><span>Touche ou glisse sur les cases à effacer : notes, trajets et pièces entières.</span></div>
            <button class="bact" data-sk="undo" ${S.undo.length ? '' : 'disabled'} title="Annuler le dernier coup de gomme (Ctrl+Z)"><svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3.5L2.5 6.5l3 3"/><path d="M2.5 6.5h7a4 4 0 0 1 0 8H7"/></svg>Annuler</button>${end}</div>
        </div>`;
      }
      if (S.tracing) {
        return `<div class="dock tracing" role="dialog" aria-label="Tracer un rayon">
          <div class="dkhead"><div class="dktitle"><b>${RAYI}Tracer un rayon</b><span>Glisse d'une case à l'autre, ou touche les cases dans l'ordre du trajet.</span></div>${end}</div>
          <div class="dkrow"><span class="blab">Couleur</span>${colorsHtml(null)}</div>
        </div>`;
      }
      if (S.pinned) {
        return `<div class="dock" role="dialog" aria-label="Noter plusieurs cases">
          <div class="dkhead"><div class="dktitle"><b>${MULTI}Noter plusieurs cases</b><span>Chaque case touchée reçoit cette note. Touche-la à nouveau pour l'effacer.</span></div>
            <button class="bact" data-sk="x" aria-pressed="${S.shape === 'x'}" title="Marquer vides les cases touchées">${XI}Case vide</button>${end}</div>
          <div class="dkrow"><span class="blab">Couleur</span>${colorsHtml(S.shape === 'x' ? null : S.color)}<span class="bsep"></span>
            <span class="blab">Forme</span>${SHAPES.map((s, i) => `<button class="bb" data-sk="shape" data-v="${s}" aria-pressed="${S.shape === s}" title="${SHAPE_NAME[s]} (${i + 1})" aria-label="${SHAPE_NAME[s]}">${shapeIcon(s, S.color)}</button>`).join('')}</div>
        </div>`;
      }
      if (!S.open && !S.pinned) return '';
      const at = S.pinned ? null : S.open, dr = d();
      const m = at ? dr.pm[key(at.x, at.y)] : null, crossed = at ? dr.marks.includes(key(at.x, at.y)) : false, t = at ? dr.tr[key(at.x, at.y)] : null;
      // Aperçu : la marque de la case (ou du pinceau).
      const cur = S.pinned ? (S.shape === 'x' ? 'x' : { c: S.color, s: S.shape }) : crossed ? 'x' : m;
      let preview = cur === 'x' ? `<span class="bprev">${XI}vide</span>`
        : cur ? `<span class="bprev">${shapeIcon(cur.s, cur.c)}${COLOR_SHORT[cur.c]} · ${SHAPE_SHORT[cur.s]}</span>` : '';
      if (t) preview += `<span class="bprev">${t.k.map(k => rayIcon(k, t.c)).join('')}rayon</span>`;
      if (!preview) preview = '<span class="bprev muted">aucune note</span>';
      let style = '', caret = '';
      if (at) { // bulle au-dessus de la case (au-dessous en haut de grille), pointe vers la case
        const cxp = (M + at.x * C + C / 2) / Wt * 100, above = at.y >= 3;
        const top = above ? (M + at.y * C) / Ht * 100 : (M + (at.y + 1) * C) / Ht * 100;
        style = `left:${Math.min(Math.max(cxp, 30), 70)}%;top:${top}%;transform:translate(-50%,${above ? 'calc(-100% - 10px)' : '10px'})`;
        caret = `<span class="bcaret ${above ? 'down' : 'up'}" style="left:${cxp}%;top:${top}%"></span>`;
      }
      const shapeOn = s => S.pinned ? S.shape === s : m && m.s === s;
      const tab = S.pinned ? 'shape' : S.tab;
      const tabs = S.pinned ? '<span class="blab">Forme</span>' : `<span class="btabs" role="tablist"><button data-sk="tab" data-v="shape" role="tab" aria-selected="${tab === 'shape'}">Forme</button><button data-sk="tab" data-v="ray" role="tab" aria-selected="${tab === 'ray'}">Trajet</button></span>`;
      const second = tab === 'ray'
        ? RAYS.map(k => `<button class="bb" data-sk="ray" data-v="${k}" aria-pressed="${!!(t && t.k.includes(k))}" title="${RAY_NAME[k]}" aria-label="${RAY_NAME[k]}">${rayIcon(k, S.color)}</button>`).join('')
        : SHAPES.map((s, i) => `<button class="bb" data-sk="shape" data-v="${s}" aria-pressed="${!!shapeOn(s)}" title="${SHAPE_NAME[s]} (${i + 1})" aria-label="${SHAPE_NAME[s]}">${shapeIcon(s, S.color)}</button>`).join('');
      return `${caret}<div class="bubble ${S.pinned ? 'docked' : ''}" style="${style}" role="dialog" aria-label="${at ? 'Marquer la case ' + cellName(at.x, at.y) : 'Pinceau'}">
        <div class="bhead"><b class="bcell">${cellName(at.x, at.y)}</b>${preview}<button class="bclose" data-sk="close" aria-label="Fermer">${XI}</button></div>
        <div class="brow"><span class="blab">Couleur</span>${colorsHtml(cur === 'x' || (!cur && !t) ? null : S.color)}</div>
        <div class="brow">${tabs}${second}</div>
        <div class="bacts">
          <button class="bact" data-sk="x" aria-pressed="${S.pinned ? S.shape === 'x' : crossed}" title="La case est vide (X)">${XI}Case vide</button>
          ${at && (m || crossed || t) ? `<button class="bact" data-sk="erase" title="Effacer la note de cette case (Suppr)"><svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/></svg>Effacer la note</button>` : ''}
          <button class="bact right" data-sk="pin" title="${tab === 'ray' ? 'Dessiner le trajet d\'un rayon à travers plusieurs cases' : 'Poser la même note sur plusieurs cases, une par toucher'}">${tab === 'ray' ? RAYI + 'Tracer un rayon' : MULTI + 'Noter plusieurs cases'}</button>
        </div>
      </div>`;
    },
    tracing() { return S.tracing; },
    // Bouton « Crayon » pour la barre du brouillon.
    pencilBtn() {
      return `<button class="ghost pen" data-sk="pencil" aria-pressed="${S.pencil}" title="${S.pencil ? 'Hypothèse active : les pièces posées sont en pointillés, hors de ta solution. Clique pour revenir à ta solution.' : 'Hypothèse : poser des pièces en pointillés, qui ne font pas partie de ta solution'}"><svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 2.5l3 3-8 8H2.5v-3z"/><path d="M9 4l3 3"/></svg><span>Hypothèse</span></button>`;
    },
    pencilCount() { return d().pencil.length; },
    eraserBtn() {
      return `<button class="ghost eraser" data-sk="eraser" aria-pressed="${S.erasing}" title="${S.erasing ? 'Gomme active : touche ou glisse sur les cases à effacer' : 'Gomme : effacer plusieurs cases en touchant ou en glissant'}">${ERASER}<span>Gomme</span></button>`;
    },
    erasing() { return S.erasing; },
    // Bouton « Effacer » : demande confirmation avant de tout vider (pièces, crayon, marques).
    clearBtn() {
      const dr = d(), counts = [[dr.hyp.length, 'pièce de ta solution', 'pièces de ta solution'], [dr.pencil.length, 'hypothèse'], [Object.keys(dr.pm).length + dr.marks.length + Object.keys(dr.tr).length, 'note']].filter(([n]) => n);
      const parts = counts.map(([n, one, many]) => `${n} ${n > 1 ? (many || one + 's') : one}`), plural = counts.length > 1 || counts[0]?.[0] > 1;
      const empty = !parts.length;
      return `<span class="clearwrap"><button class="ghost" data-sk="clear-ask" ${empty ? 'disabled' : ''} title="Tout effacer : solution, hypothèses et notes" aria-haspopup="dialog" aria-expanded="${S.confirmClear}"><svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/></svg>Tout effacer</button>
        ${S.confirmClear && !empty ? `<div class="clearconfirm" role="alertdialog" aria-label="Confirmer : tout effacer">
          <b>Tout effacer ?</b>
          <p>${parts.join(', ').replace(/, ([^,]*)$/, ' et $1')} ${plural ? 'seront supprimées' : 'sera supprimée'}. Impossible d'annuler.</p>
          <div class="row"><button class="btn" data-sk="clear-no">Annuler</button><button class="btn danger" data-sk="clear-yes">Tout effacer</button></div>
        </div>` : ''}</span>`;
    },
    // Survol d'une case libre (ordinateur) : contour en pointillés et petit crayon, pour montrer qu'on peut l'annoter.
    hoverSvg(hover) {
      if (S.erasing && hover && inside(hover.x, hover.y)) { // aperçu de la gomme : la case et les pièces qui partiraient
        const dr = d(), covers = p => pieceCells(p).some(c => c.x === hover.x && c.y === hover.y);
        const gone = [...dr.hyp, ...dr.pencil].filter(covers);
        let o = '';
        for (const p of gone) for (const c of pieceCells(p)) if (inside(c.x, c.y)) o += `<rect x="${M + c.x * C + 2}" y="${M + c.y * C + 2}" width="${C - 4}" height="${C - 4}" rx="4" fill="var(--danger)" fill-opacity=".14" stroke="var(--danger)" stroke-width="1.5" stroke-dasharray="4 3"/>`;
        return `<g pointer-events="none">${o}<rect x="${M + hover.x * C + 2}" y="${M + hover.y * C + 2}" width="${C - 4}" height="${C - 4}" rx="4" fill="var(--danger)" fill-opacity=".22" stroke="var(--danger)" stroke-width="2"/></g>`;
      }
      if (!hover || ui.sel || S.pinned || (S.open && S.open.x === hover.x && S.open.y === hover.y)) return '';
      const X = M + hover.x * C, Y = M + hover.y * C;
      return `<g pointer-events="none" opacity=".75"><rect x="${X + 3}" y="${Y + 3}" width="${C - 6}" height="${C - 6}" rx="5" fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-dasharray="4 3"/>
        <path d="M${X + C - 15} ${Y + 8}l5 5-8 8h-5v-5z" fill="var(--accent-soft)" stroke="var(--accent)" stroke-width="1.3" stroke-linejoin="round"/></g>`;
    },
    // Encart « Nouveau », affiché tant qu'on ne l'a pas fermé.
    tipHtml() {
      if (prefs.tipSketch) return '';
      return `<div class="sktip" role="note">
        <div class="skhead"><span class="new">Nouveau</span><b>Prends des notes sur la grille</b><button class="bclose" data-sk="tipok" aria-label="Fermer">${XI}</button></div>
        <ul><li><b>Touche une case</b> pour noter la couleur et la forme que tu supposes, ou la marquer vide.</li>
        <li><b>Trajet</b> : dans la bulle, note le passage d'un rayon dans la case ; « Tracer un rayon » (ou glisser à la souris) le dessine d'une case à l'autre.</li>
        <li><b>Hypothèse</b> : pose des pièces en pointillés, même plusieurs fois la même.</li>
        <li><b>Gomme</b> : touche ou glisse sur les cases pour tout effacer d'un coup (« Annuler » rattrape une erreur).</li></ul>
        <div class="skfoot"><span>Seules les pièces pleines de ta solution sont proposées.</span><button class="btn" data-sk="tipok">Compris</button></div>
      </div>`;
    },
  };
}

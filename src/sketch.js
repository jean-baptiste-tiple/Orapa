// Brouillon au crayon, partagé par le duel (contre un ami ou l'IA) et les salles à plusieurs.
// Deux encres :
//  - l'encre : pièces sûres (draft.hyp), les seules envoyées quand on propose sa solution ;
//  - le crayon : hypothèses jamais envoyées. Pièces au crayon (draft.pencil, doublons permis)
//    et marques de case (draft.pm["x,y"] = { c: couleur, s: forme }), plus les ✕ « case vide » (draft.marks).
// Une case se marque par une bulle qui s'ouvre sur la case touchée ; épinglée, la bulle devient un pinceau.
import { W, H, canPlace, grid, pieceCells, inside, cellName } from './engine.js';
import { C, M, FILLC, STROKEC, poly, piecesSvg } from './draw.js';

const SHAPES = ['dot', 'F', 'SE', 'SW', 'NW', 'NE']; // ● ■ ◢ ◣ ◤ ◥
const SHAPE_NAME = { dot: 'occupée, forme inconnue', F: 'pleine', SE: 'triangle en bas à droite', SW: 'triangle en bas à gauche', NW: 'triangle en haut à gauche', NE: 'triangle en haut à droite' };
const COLOR_LABEL = { U: 'couleur inconnue', R: 'rouge', Y: 'jaune', B: 'bleue', W: 'blanche', T: 'transparente', K: 'noire' };
const KEY_COLOR = { q: 'R', w: 'Y', e: 'B', t: 'W', '0': 'U' };
const fillOf = c => c === 'U' ? '#8b93a3' : FILLC[c];
const strokeOf = c => c === 'U' ? '#5d667a' : STROKEC[c];
const Wt = M * 2 + W * C, Ht = M * 2 + H * C;

export function ensureDraft(d) {
  d.hyp ??= []; d.marks ??= []; d.pm ??= {}; d.pencil ??= [];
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
const XI = '<svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';

// ui : objet d'état d'écran de l'appli (ui.sel = pièce en main) · draft() : brouillon courant
// save() : sauvegarde · render() : redessin · ext() : pièces bonus actives · board : identifiant de la grille du brouillon
export function createSketch({ ui, draft, save, render, ext, board, prefs = {}, savePrefs = () => {} }) {
  const S = { open: null, pinned: false, color: 'R', shape: 'dot', pencil: false };
  const d = () => ensureDraft(draft());
  const key = (x, y) => x + ',' + y;
  const colors = () => ['U', 'R', 'Y', 'B', 'W', ...(ext()?.T ? ['T'] : []), ...(ext()?.K ? ['K'] : [])];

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

  return {
    S,
    // Toucher une case de la grille du brouillon (hors sonde). Renvoie true.
    tap(x, y) {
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
      const same = S.open && S.open.x === x && S.open.y === y;
      S.open = same ? null : { x, y };
      if (S.open) { prefs.bubbleUses = (prefs.bubbleUses || 0) + 1; savePrefs(); }
      const m = dr.pm[key(x, y)];
      if (m) { S.color = m.c; S.shape = m.s; }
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
      return marksSvg(dr.pm) + piecesSvg(dr.pencil, { ghostly: true, opacity: .8 }) + piecesSvg(dr.hyp, { opacity: .92 });
    },
    cell() { return S.open ? [S.open.x, S.open.y] : null; },
    clear() { const dr = d(); dr.hyp = []; dr.marks = []; dr.pm = {}; dr.pencil = []; S.open = null; ui.sel = null; save(); },
    // Clic dans la page : boutons de la bulle et du crayon. Renvoie true si traité.
    click(t) {
      const b = t.closest('[data-sk]');
      if (b) {
        const a = b.dataset.sk, v = b.dataset.v;
        if (a === 'pencil') { S.pencil = !S.pencil; render(); return true; }
        if (a === 'tipok') { prefs.tipSketch = true; savePrefs(); render(); return true; }
        if (a === 'pin') { S.pinned = !S.pinned; if (S.pinned) S.open = null; render(); return true; }
        if (a === 'close') { S.open = null; S.pinned = false; render(); return true; }
        if (a === 'color') {
          S.color = v;
          if (S.open) { const m = d().pm[key(S.open.x, S.open.y)]; if (m) { m.c = v; save(); } }
          render(); return true;
        }
        if (a === 'shape' || a === 'x') {
          S.shape = a === 'x' ? 'x' : v;
          if (S.open) {
            if (a === 'x') toggleX(S.open.x, S.open.y); else setMark(S.open.x, S.open.y, S.color, v);
            S.open = null; done();
          } else render();
          return true;
        }
        return true;
      }
      // Clic ailleurs que dans la bulle ou la grille : on la ferme (le clic continue son chemin).
      if (S.open && !t.closest('.bubble') && !t.closest(`svg.board[data-board="${board}"]`)) { S.open = null; render(); }
      return false;
    },
    // Raccourcis clavier. hover : case survolée sur la grille du brouillon. Renvoie true si traité.
    key(ev, hover) {
      const k = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
      if (S.open || S.pinned) {
        if (k === 'Escape') { S.open = null; S.pinned = false; render(); return true; }
        const at = S.open;
        if (/^[1-6]$/.test(k)) { S.shape = SHAPES[+k - 1]; if (at) { setMark(at.x, at.y, S.color, S.shape); S.open = null; done(); } else render(); return true; }
        if (KEY_COLOR[k] && colors().includes(KEY_COLOR[k])) { S.color = KEY_COLOR[k]; if (at) { const m = d().pm[key(at.x, at.y)]; if (m) { m.c = S.color; save(); } } render(); return true; }
        if (k === 'x' && at) { toggleX(at.x, at.y); S.open = null; done(); return true; }
        if ((k === 'Delete' || k === 'Backspace') && at) { const dr = d(), kk = key(at.x, at.y); delete dr.pm[kk]; const i = dr.marks.indexOf(kk); if (i >= 0) dr.marks.splice(i, 1); S.open = null; done(); return true; }
      }
      if (k === 'x' && hover && !ui.sel) { toggleX(hover.x, hover.y); done(); return true; }
      return false;
    },
    // Bulle (case ouverte) ou pinceau (épinglé). Sur mobile, toujours rangée sous la grille.
    bubbleHtml() {
      if (!S.open && !S.pinned) return '';
      const at = S.open, m = at ? d().pm[key(at.x, at.y)] : null, crossed = at ? d().marks.includes(key(at.x, at.y)) : false;
      let style = '';
      if (at && !S.pinned) {
        const cxp = (M + at.x * C + C / 2) / Wt * 100, above = at.y >= 3;
        const top = above ? (M + at.y * C) / Ht * 100 : (M + (at.y + 1) * C) / Ht * 100;
        style = `left:${Math.min(Math.max(cxp, 28), 72)}%;top:${top}%;transform:translate(-50%,${above ? 'calc(-100% - 6px)' : '6px'})`;
      }
      const active = s => S.pinned ? S.shape === s : m && m.s === s;
      const learn = (prefs.bubbleUses || 0) <= 6;
      return `<div class="bubble ${S.pinned ? 'docked' : ''}" style="${style}" role="dialog" aria-label="${at ? 'Marquer la case ' + cellName(at.x, at.y) : 'Pinceau'}">
        <div class="bhead"><span>${S.pinned ? '<b>Pinceau</b> · touche les cases à marquer' : `<b>Case ${cellName(at.x, at.y)}</b> · ce que tu supposes`}</span><button class="bclose" data-sk="close" aria-label="Fermer">${XI}</button></div>
        <div class="brow">${SHAPES.map((s, i) => `<button class="bb" data-sk="shape" data-v="${s}" aria-pressed="${!!active(s)}" title="${SHAPE_NAME[s]} (${i + 1})" aria-label="${SHAPE_NAME[s]}">${shapeIcon(s, S.color)}</button>`).join('')}
          <span class="bsep"></span><button class="bb" data-sk="x" aria-pressed="${S.pinned ? S.shape === 'x' : crossed}" title="Case vide ✕ (X)" aria-label="Case vide">${XI}</button></div>
        <div class="brow">${colors().map(c => `<button class="bb sw-b" data-sk="color" data-v="${c}" aria-pressed="${S.color === c}" title="${COLOR_LABEL[c]}" aria-label="${COLOR_LABEL[c]}"><span style="background:${c === 'U' ? 'transparent' : fillOf(c)};border-color:${strokeOf(c)}">${c === 'U' ? '?' : ''}</span></button>`).join('')}
          <span class="bsep"></span><button class="bb" data-sk="pin" aria-pressed="${S.pinned}" title="${S.pinned ? 'Ranger le pinceau' : 'Épingler : marquer plusieurs cases de suite'}" aria-label="Épingler">${PIN}</button></div>
        ${!S.pinned && learn ? `<div class="bhint">Choisis la couleur, puis la forme pour poser la marque. ${PIN} pour marquer plusieurs cases d'affilée.</div>` : ''}
      </div>`;
    },
    // Bouton « Crayon » pour la barre du brouillon.
    pencilBtn() {
      return `<button class="ghost pen" data-sk="pencil" aria-pressed="${S.pencil}" title="${S.pencil ? 'Crayon actif : les pièces posées sont des hypothèses. Clique pour revenir aux pièces sûres.' : 'Crayon : poser des pièces en hypothèse (en pointillés, jamais envoyées)'}"><svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 2.5l3 3-8 8H2.5v-3z"/><path d="M9 4l3 3"/></svg><span>Crayon</span></button>`;
    },
    pencilCount() { return d().pencil.length; },
    // Survol d'une case libre (ordinateur) : contour en pointillés et petit crayon, pour montrer qu'on peut l'annoter.
    hoverSvg(hover) {
      if (!hover || ui.sel || S.pinned || (S.open && S.open.x === hover.x && S.open.y === hover.y)) return '';
      const X = M + hover.x * C, Y = M + hover.y * C;
      return `<g pointer-events="none" opacity=".75"><rect x="${X + 3}" y="${Y + 3}" width="${C - 6}" height="${C - 6}" rx="5" fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-dasharray="4 3"/>
        <path d="M${X + C - 15} ${Y + 8}l5 5-8 8h-5v-5z" fill="var(--accent-soft)" stroke="var(--accent)" stroke-width="1.3" stroke-linejoin="round"/></g>`;
    },
    // Encart « Nouveau », affiché tant qu'on ne l'a pas fermé.
    tipHtml() {
      if (prefs.tipSketch) return '';
      return `<div class="sktip" role="note">
        <div class="skhead"><span class="new">Nouveau</span><b>Ton brouillon au crayon</b><button class="bclose" data-sk="tipok" aria-label="Fermer">${XI}</button></div>
        <ul><li><b>Touche une case</b> pour noter la couleur et la forme que tu supposes, ou la barrer ✕.</li>
        <li><b>✎ Crayon</b> : pose des pièces en hypothèse, même plusieurs fois la même.</li></ul>
        <div class="skfoot"><span>Seules les pièces normales comptent quand tu proposes.</span><button class="btn" data-sk="tipok">Compris</button></div>
      </div>`;
    },
  };
}

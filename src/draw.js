// Dessin partagé entre le duel et le mode à plusieurs : grilles, pièces, rayons, repères, icônes, aide-mémoire.
import { W, H, DEF, ENTRIES, shape, pieceCells, inside, COLOR_NAME, MIX_TABLE } from './engine.js';

export const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const C = 40, M = 34;
export const FILLC = { R: '#ef3b4f', Y: '#f7c21b', B: '#2f6fe8', W: 'var(--wfill)', T: 'rgba(140,180,255,.18)', K: '#16181f' };
export const STROKEC = { R: '#b82336', Y: '#c99a00', B: '#1f4fb0', W: 'var(--wstroke)', T: '#6f82a8', K: '#000' };
export const HEX = { 'incolore': 'transparent', 'blanc': '#ffffff', 'rouge': '#ef3b4f', 'rose': '#ffa3b5', 'jaune': '#f7c21b',
  'jaune clair': '#f6ea9c', 'bleu': '#2f6fe8', 'bleu clair': '#9cc6ff', 'orange': '#f7821f', 'orange clair': '#ffc08a',
  'violet': '#8e4ee8', 'violet clair': '#cfb0ff', 'vert': '#22b866', 'vert clair': '#bde88f', 'noir': '#1b1d24',
  'gris': '#8b93a3', 'absorbé': '#000000' };
export const LIGHTTXT = new Set(['rouge', 'bleu', 'violet', 'noir', 'gris', 'absorbé']);
export const CORN = { F: ['NW', 'NE', 'SE', 'SW'], NE: ['NW', 'NE', 'SE'], SE: ['NE', 'SE', 'SW'], SW: ['SE', 'SW', 'NW'], NW: ['SW', 'NW', 'NE'] };
export const poly = (X, Y, k, s) => { const P = { NW: [X, Y], NE: [X + k, Y], SE: [X + k, Y + k], SW: [X, Y + k] }; return CORN[s].map(n => P[n].join(',')).join(' '); };
export const cx = x => M + x * C + C / 2, cy = y => M + y * C + C / 2;
export const ux = u => u < 0 ? M / 2 : u > W ? M + W * C + M / 2 : M + u * C;
export const uy = u => u < 0 ? M / 2 : u > H ? M + H * C + M / 2 : M + u * C;

export function piecesSvg(list, { bad = new Set(), ghostly = false, opacity = 1 } = {}) {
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
export const labelFill = c => c === 'incolore' ? 'var(--panel)' : HEX[c];
export const labelTxt = c => c === 'incolore' ? 'var(--fg)' : LIGHTTXT.has(c) ? '#fff' : '#141824';
export function boardSvg(o) {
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
    s += `<g class="lbl ${o.clickLabels ? 'click' : ''} ${o.traceLabels && info ? 'trace' : ''}" data-label="${e.label}" ${o.clickLabels ? `tabindex="0" role="button" aria-label="Envoyer un rayon depuis ${e.label}"` : ''}>`;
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
export function miniSvg(id, rot = 0, flip = 0, vw = 64, vh = 40) {
  const { cells, w, h } = shape(DEF[id], rot, flip), k = Math.min(14, (vw - 8) / w, (vh - 6) / h);
  const ox = (vw - w * k) / 2, oy = (vh - h * k) / 2, col = DEF[id].color;
  return `<svg viewBox="0 0 ${vw} ${vh}" aria-hidden="true">${cells.map(c => `<polygon points="${poly(ox + c.x * k, oy + c.y * k, k, c.s)}" fill="${FILLC[col]}" stroke="${STROKEC[col]}" stroke-width=".7" ${col === 'T' ? 'stroke-dasharray="2 1.5"' : ''}/>`).join('')}</svg>`;
}
export const ARROWS = { T: { in: '↓', out: '↑', both: '↕' }, B: { in: '↑', out: '↓', both: '↕' }, L: { in: '→', out: '←', both: '↔' }, R: { in: '←', out: '→', both: '↔' } };
export const tok = (label, color) => color
  ? `<span class="tok" style="background:${labelFill(color)};color:${labelTxt(color)};${color === 'incolore' ? 'border-style:dashed;border-color:var(--fg)' : 'border-color:var(--casing)'}">${label}</span>`
  : `<span class="tok">${label}</span>`;
export const sw = c => `<span class="sw" style="background:${labelFill(c)};${c === 'incolore' ? 'border-style:dashed' : ''}"></span>`;
// Icônes fines (trait 1,5 px), pour les boutons texte.
export const IC = {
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
export const ic = name => `<svg class="i" viewBox="0 0 16 16" aria-hidden="true">${IC[name]}</svg>`;
export const ICON = {
  ray: '<svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 20h12V6"/><path d="M11 9l4-4 4 4"/></svg>',
  probe: '<svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="5" y="5" width="18" height="18" rx="3"/><circle cx="14" cy="14" r="3.5" fill="currentColor"/></svg>',
  solve: '<svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 14.5l5 5L22 8"/></svg>',
  cross: '<svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M8 8l12 12M20 8L8 20"/></svg>',
};
export const dots = '<span class="dots"><span></span><span></span><span></span></span>';

// Aide-mémoire permanent des mélanges : pièces touchées → couleur du rayon.
// La case de la réponse survolée dans l'historique est mise en évidence.
export const PIECE_SW = { R: '#ef3b4f', Y: '#f7c21b', B: '#2f6fe8', W: '#ffffff' };
export function legendHtml(hlColor, ext) {
  const pc = k => `<span class="pc" style="background:${PIECE_SW[k]}" title="${COLOR_NAME[k]}"></span>`;
  const cells = [];
  for (const [k, [base, light]] of Object.entries(MIX_TABLE)) {
    cells.push([k ? k.split('').map(pc).join('') : '<span class="muted">rien</span>', base]);
    cells.push([k.split('').map(pc).join('') + pc('W'), light]);
  }
  const extra = [ext.T && `<span>${miniSvg('T', 0, 0, 22, 14)} transparente : dévie sans colorer</span>`,
    ext.K && `<span>${miniSvg('K', 0, 0, 22, 14)} noire : ${sw('absorbé')} absorbé, rien ne ressort</span>`].filter(Boolean).join('');
  return `<div class="mixbox" aria-label="Couleurs du rayon selon les pièces touchées">
    <div class="mixes">${cells.map(([ins, res]) => `<div class="mix ${hlColor === res ? 'on' : ''}"><span class="ins">${ins}</span><span class="arrow">→</span>${sw(res)}<b>${res}</b></div>`).join('')}</div>
    ${extra ? `<div class="mixextra">${extra}</div>` : ''}
  </div>`;
}
// Repères colorés + texte des infobulles, pour une liste de questions (les miennes ou les siennes).
// traceHint : ajoute aux coordonnées interrogées l'indice « glisse vers la grille pour tracer » (souris seulement).
export function labelData(qs, { traceHint = false } = {}) {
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
  const hint = traceHint ? '<div class="tip-l tip-hint">✎ Glisse d\'ici vers la grille pour tracer le trajet</div>' : '';
  for (const l in tips) tips[l] = `<div class="tip-h">Coordonnée ${l}</div>` + tips[l].map(t => `<div class="tip-l">${t}</div>`).join('') + hint;
  return { L, tips, pairs };
}

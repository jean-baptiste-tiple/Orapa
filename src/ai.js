// IA d'Éclats : cherche la carte de l'adversaire à partir des réponses reçues.
// Module pur (sans DOM), utilisable dans un Web Worker et testé avec `node --test`.
//
// Méthode :
//  1. Échantillonnage : par recuit simulé, on fabrique des cartes valides (pièces non collées, aucune cachée)
//     compatibles avec toutes les réponses déjà reçues. Les échantillons survivants sont gardés d'un tour à l'autre.
//  2. Choix de la question : celle dont les réponses possibles départagent le mieux les échantillons (entropie).
//  3. Proposition : quand tous les échantillons décrivent la même carte (ou à la dernière chance).
import { W, H, DEF, ENTRIES, activeDefs, shape, trace, probe, hiddenPieces, inside, FILLED } from './engine.js';

const SIDES = { N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0] };
const OPP = { N: 'S', S: 'N', E: 'W', W: 'E' };

// Réglages par niveau. budget : temps de calcul par tour (ms). target : échantillons distincts visés.
export const LEVELS = {
// randomQ : part de questions posées au hasard · gamble : propose au hasard parmi ≤ n cartes possibles
// minAsked : nombre de questions minimum avant de proposer (tiré au hasard dans l'intervalle, une fois par partie).
// sureTries : recherches exigées avant de proposer une carte seule · confirm : réponses que cette carte doit avoir prédites.
  apprenti: { label: 'Apprenti', name: 'Quartz', budget: 600, target: 6, randomQ: 0.55, gamble: 2, minAsked: [16, 22], sureTries: 2, confirm: 1 },
  mineur: { label: 'Mineur', name: 'Onyx', budget: 1200, target: 12, randomQ: 0.3, gamble: 0, minAsked: [11, 15], sureTries: 4, confirm: 1 },
  expert: { label: 'Expert', name: 'Diamant', budget: 2500, target: 30, randomQ: 0, gamble: 0, minAsked: [0, 0], sureTries: 6, confirm: 2 },
};

// Toutes les poses possibles de chaque pièce (orientations distinctes × positions).
const placementCache = new Map();
function placements(id) {
  if (placementCache.has(id)) return placementCache.get(id);
  const seen = new Set(), list = [];
  for (let flip = 0; flip < 2; flip++) for (let rot = 0; rot < 4; rot++) {
    const sh = shape(DEF[id], rot, flip);
    const key = sh.cells.map(c => `${c.x},${c.y},${c.s}`).sort().join(';');
    if (seen.has(key)) continue; seen.add(key);
    for (let y = 0; y <= H - sh.h; y++) for (let x = 0; x <= W - sh.w; x++)
      list.push({ id, rot, flip, x, y, cells: sh.cells.map(c => ({ x: c.x + x, y: c.y + y, s: c.s })) });
  }
  placementCache.set(id, list);
  return list;
}

// Une observation = une question posée + sa réponse.
//   { kind: 'ray', entry, exit, color } · { kind: 'probe', x, y, text }
function filterByProbes(list, col, obs) {
  const probes = obs.filter(o => o.kind === 'probe');
  if (!probes.length) return list;
  const label = { R: 'pièce rouge', Y: 'pièce jaune', B: 'pièce bleue', W: 'pièce blanche', T: 'pièce transparente', K: 'absorbé' }[col];
  return list.filter(p => p.cells.every(c => { const o = probes.find(q => q.x === c.x && q.y === c.y); return !o || o.text === label; }));
}

// Grille de travail (même format que engine.grid) remplie à partir d'une liste de poses.
function build(state) {
  const g = Array.from({ length: H }, () => Array(W).fill(null));
  for (const p of state) for (const c of p.cells) {
    if (g[c.y][c.x]) return null; // chevauchement
    g[c.y][c.x] = { x: c.x, y: c.y, s: c.s, pid: p.id, col: DEF[p.id].color };
  }
  // Deux pièces collées par une face droite : interdit.
  for (const p of state) for (const c of p.cells) for (const s of FILLED[c.s]) {
    const [dx, dy] = SIDES[s], nx = c.x + dx, ny = c.y + dy;
    const n = inside(nx, ny) ? g[ny][nx] : null;
    if (n && n.pid !== p.id && FILLED[n.s].includes(OPP[s])) return null;
  }
  return g;
}
function cost(g, obs) {
  let k = 0;
  for (const o of obs) {
    if (o.kind === 'ray') { const r = trace(g, o.entry); if (r.exit !== o.exit) k++; if (r.color !== o.color) k++; }
    else if (probe(g, o.x, o.y).text !== o.text) k += 2;
  }
  return k;
}
const toMap = state => state.map(({ id, rot, flip, x, y }) => ({ id, rot, flip, x, y }));
// Clé case par case (couleur + forme) : deux cartes de même clé sont la même solution (cf. sameMap).
function mapKey(g) {
  let s = '';
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const c = g[y][x]; s += c ? c.col + c.s : '.'; s += ' '; }
  return s;
}
const rnd = n => Math.floor(Math.random() * n);

// Recuit simulé : part d'un état (ou d'une carte aléatoire) et cherche une carte de coût 0.
function anneal(ids, pools, obs, deadline, start) {
  let state = start ? start.slice() : null;
  if (!state) {
    for (let t = 0; t < 200 && !state; t++) {
      const s = [];
      for (const id of ids) {
        let ok = false;
        for (let k = 0; k < 60; k++) { const p = pools[id][rnd(pools[id].length)]; if (build([...s, p])) { s.push(p); ok = true; break; } }
        if (!ok) break;
      }
      if (s.length === ids.length) state = s;
    }
    if (!state) return null;
  }
  let g = build(state), cur = cost(g, obs);
  const steps = 4000;
  for (let i = 0; i < steps; i++) {
    if (cur === 0) break;
    if ((i & 63) === 0 && Date.now() > deadline) return null;
    const T = 1.5 * (1 - i / steps) + 0.05;
    const j = rnd(state.length), old = state[j], pool = pools[old.id];
    let np;
    if (Math.random() < 0.6) { // petit déplacement : même orientation ou voisine, à une case près
      const near = pool.filter(p => Math.abs(p.x - old.x) + Math.abs(p.y - old.y) <= 1);
      np = near[rnd(near.length)];
    }
    if (!np) np = pool[rnd(pool.length)];
    if (!np || np === old) continue;
    state[j] = np;
    const ng = build(state);
    if (!ng) { state[j] = old; continue; }
    const nc = cost(ng, obs);
    if (nc <= cur || Math.random() < Math.exp((cur - nc) / T)) { g = ng; cur = nc; }
    else state[j] = old;
  }
  if (cur !== 0) return null;
  const map = toMap(state);
  if (hiddenPieces(map).length) return null;
  return { state: state.slice(), map, key: mapKey(g), g, born: obs.length };
}

// Mémoire de l'IA d'une partie à l'autre de ses tours.
export function createSolver(ext, level = 'mineur') {
  const [a, b] = LEVELS[level].minAsked;
  return { ext, level, samples: [], minAsked: a + rnd(b - a + 1) };
}

// Met à jour les échantillons compatibles avec les observations, dans le budget de temps.
export function refresh(solver, obs, budgetMs) {
  const cfg = LEVELS[solver.level], deadline = Date.now() + (budgetMs ?? cfg.budget);
  const ids = activeDefs(solver.ext).map(d => d.id);
  const pools = Object.fromEntries(ids.map(id => [id, filterByProbes(placements(id), DEF[id].color, obs)]));
  // Les anciens échantillons qui ne collent plus servent de point de départ.
  const keep = [], starts = [];
  for (const s of solver.samples) (cost(s.g, obs) === 0 ? keep : starts).push(s);
  const byKey = new Map(keep.map(s => [s.key, s]));
  let tries = 0;
  while (byKey.size < cfg.target && Date.now() < deadline) {
    const from = starts.length && tries % 2 === 0 ? starts[rnd(starts.length)].state : null;
    tries++;
    const s = anneal(ids, pools, obs, deadline, from);
    if (s && !byKey.has(s.key)) byKey.set(s.key, s);
  }
  solver.samples = [...byKey.values()];
  solver.tries = tries;
  return solver.samples.length;
}

// Réponse qu'une carte donnerait à une question (sert de signature pour l'entropie).
const answerOf = (g, q) => q.kind === 'ray' ? (r => r.exit + '|' + r.color)(trace(g, q.entry)) : probe(g, q.x, q.y).text;

// Toutes les questions possibles non encore posées.
function candidates(obs) {
  const qs = [];
  for (const e of ENTRIES) if (!obs.some(o => o.kind === 'ray' && (o.entry === e.label || o.exit === e.label))) qs.push({ kind: 'ray', entry: e.label });
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!obs.some(o => o.kind === 'probe' && o.x === x && o.y === y)) qs.push({ kind: 'probe', x, y });
  return qs;
}
function entropy(samples, q) {
  const n = new Map();
  for (const s of samples) { const a = answerOf(s.g, q); n.set(a, (n.get(a) || 0) + 1); }
  let h = 0;
  for (const c of n.values()) { const p = c / samples.length; h -= p * Math.log2(p); }
  return h;
}

// Décision du tour. lastChance : c'est le dernier tour possible (l'adversaire a déjà trouvé) → on propose forcément.
// Renvoie { kind: 'ray', entry } · { kind: 'probe', x, y } · { kind: 'guess', map }
export function decide(solver, obs, { lastChance = false, budgetMs } = {}) {
  const cfg = LEVELS[solver.level];
  refresh(solver, obs, budgetMs);
  const S = solver.samples;
  // Les échantillons sont distincts. Un seul restant est proposé s'il a déjà « prédit » au moins une réponse
  // (il existait avant la dernière question) et que la recherche n'a trouvé aucune autre carte possible.
  if (lastChance) return { kind: 'guess', map: S.length ? S[0].map : [] };
  const ripe = obs.length >= solver.minAsked;
  if (ripe && S.length === 1 && S[0].born <= obs.length - cfg.confirm && solver.tries >= cfg.sureTries) return { kind: 'guess', map: S[0].map };
  // Apprenti : se lance parfois trop tôt.
  if (ripe && cfg.gamble && S.length <= cfg.gamble && Math.random() < 0.5) return { kind: 'guess', map: S[rnd(S.length)].map };

  const qs = candidates(obs);
  // Les sondes coûtent un tour pour une seule case : on les garde, l'entropie dira si elles valent le coup.
  if (!S.length || Math.random() < cfg.randomQ) {
    const rays = qs.filter(q => q.kind === 'ray');
    return (rays.length ? rays : qs)[rnd(rays.length || qs.length)];
  }
  let top = null, topH = -1;
  for (const q of qs) {
    const h = entropy(S, q) + (q.kind === 'ray' ? 0.001 : 0) + Math.random() * 1e-4;
    if (h > topH) { topH = h; top = q; }
  }
  return top;
}

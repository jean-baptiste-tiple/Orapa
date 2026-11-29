// Salles à plusieurs : une carte tirée au sort, que tous les joueurs cherchent.
// Module pur (sans DOM ni réseau), partagé par le serveur (api/room.js) et le mode test local (src/roomnet.js).
//
// Deux sous-modes :
//  - race (« Course ») : chacun pose ses questions en même temps, ne voit que ses réponses.
//    Score = temps + 15 s par question + pénalité par proposition fausse. Le plus petit score gagne.
//  - table (« Table ouverte ») : chacun son tour, tout le monde voit tout. Proposition fausse : éliminé.
//    Quand quelqu'un trouve, le tour de table se termine (les suivants ne peuvent plus que proposer).
// L'état complet contient la carte secrète : il ne quitte jamais le serveur. view() en tire ce qu'un joueur a le droit de voir.
import { grid, trace, probe, sameMap, activeDefs, randomMap, canonical } from './engine.js';

export const MAX_PLAYERS = 8;
export const QUESTION_MS = 15000;
export const PENALTIES = [60000, 120000, 180000];
export const IDLE_SKIP_MS = 120000; // Table ouverte : on peut passer le tour d'un joueur inactif depuis 2 min
export const COLORS = ['#0f9d8a', '#c2378f', '#d0711a', '#5b4fd6', '#6b8e23', '#1597c4', '#b3263b', '#56637a'];

const clean = s => String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);

// secret : { map, salt, commit } préparé par l'appelant (l'empreinte demande un hachage asynchrone).
export function newRoom({ code, host, name, mode = 'race', ext = null, penalty = 120000, secret, now }) {
  const st = {
    code, v: 1, created: now, host, mode: mode === 'table' ? 'table' : 'race',
    ext: { T: !!ext?.T, K: !!ext?.K }, penalty: PENALTIES.includes(penalty) ? penalty : 120000,
    phase: 'lobby', players: [], secret, startedAt: null, endedAt: null, next: null,
    race: {}, table: null,
  };
  join(st, host, name, now);
  return st;
}
function join(st, id, name, now) {
  const p = st.players.find(q => q.id === id);
  if (p) { if (clean(name)) p.name = clean(name); return { ok: true }; }
  if (st.phase !== 'lobby') return { error: 'started' };
  if (st.players.length >= MAX_PLAYERS) return { error: 'full' };
  const used = new Set(st.players.map(q => q.color));
  st.players.push({ id, name: clean(name) || 'Joueur', color: COLORS.find(c => !used.has(c)) || COLORS[0], joined: now });
  return { ok: true };
}
const isPlayer = (st, id) => st.players.some(p => p.id === id);
const answer = (st, q) => {
  const g = grid(st.secret.map);
  if (q.kind === 'ray') { const r = trace(g, q.entry); return { exit: r.exit, color: r.color }; }
  const r = probe(g, q.x, q.y); return { text: r.text, color: r.color };
};
const sameQ = (a, b) => a.kind === b.kind && (a.kind === 'ray' ? a.entry === b.entry : a.x === b.x && a.y === b.y);
function parseQ(a) {
  if (a.kind === 'ray' && typeof a.entry === 'string' && /^([1-9]|1[0-8]|[A-R])$/.test(a.entry)) return { kind: 'ray', entry: a.entry };
  if (a.kind === 'probe' && Number.isInteger(a.x) && Number.isInteger(a.y) && a.x >= 0 && a.x < 10 && a.y >= 0 && a.y < 8) return { kind: 'probe', x: a.x, y: a.y };
  return null;
}
const validMap = (st, m) => Array.isArray(m) && m.length <= activeDefs(st.ext).length && m.every(p => p && typeof p.id === 'string'
  && [0, 1, 2, 3].includes(p.rot) && [0, 1].includes(p.flip) && Number.isInteger(p.x) && Number.isInteger(p.y));

// ---------- Course ----------
export const raceScore = (r, penalty, elapsed) => elapsed + r.qs.length * QUESTION_MS + r.wrong * penalty;
function raceEnd(st, now) {
  if (st.players.every(p => st.race[p.id]?.done)) { st.phase = 'over'; st.endedAt = now; }
}

// ---------- Table ouverte ----------
function tableActive(st) { const t = st.table; return t.order.filter(id => !t.out.includes(id) && !t.found.includes(id)); }
function tableAdvance(st, now) {
  const t = st.table;
  for (let k = 0; k < t.order.length; k++) {
    t.turn++;
    if (t.turn >= t.order.length) {
      t.turn = 0; t.round++;
      if (t.lastRound !== null) { st.phase = 'over'; st.endedAt = now; return; } // tour de table terminé après une découverte
    }
    const id = t.order[t.turn];
    if (!t.out.includes(id) && !t.found.includes(id)) { t.since = now; return; }
  }
  st.phase = 'over'; st.endedAt = now; // plus personne en jeu
}

// Applique une action d'un joueur. Renvoie { ok, reply? } ou { error }. Modifie st (et incrémente st.v).
export function apply(st, id, a, now) {
  const res = act(st, id, a || {}, now);
  if (res.ok) st.v++;
  return res;
}
function act(st, id, a, now) {
  if (a.type === 'join') return join(st, id, a.name, now);
  if (!isPlayer(st, id)) return { error: 'not-player' };
  const host = st.host === id;
  switch (a.type) {
    case 'settings': {
      if (!host || st.phase !== 'lobby') return { error: 'forbidden' };
      if (a.mode) st.mode = a.mode === 'table' ? 'table' : 'race';
      if (PENALTIES.includes(a.penalty)) st.penalty = a.penalty;
      // Les pièces bonus changent la carte : l'appelant fournit une nouvelle carte secrète.
      if (a.ext && a.secret) { st.ext = { T: !!a.ext.T, K: !!a.ext.K }; st.secret = a.secret; }
      return { ok: true };
    }
    case 'start': {
      if (!host || st.phase !== 'lobby') return { error: 'forbidden' };
      st.phase = 'play'; st.startedAt = now;
      if (st.mode === 'race') for (const p of st.players) st.race[p.id] = { qs: [], wrong: 0, guesses: [], done: null };
      else {
        const order = st.players.map(p => p.id);
        for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
        st.table = { order, turn: 0, round: 1, since: now, qs: [], guesses: [], out: [], found: [], lastRound: null };
      }
      return { ok: true };
    }
    case 'ask': {
      const q = parseQ(a);
      if (!q || st.phase !== 'play') return { error: 'invalid' };
      if (st.mode === 'race') {
        const r = st.race[id];
        if (!r || r.done) return { error: 'forbidden' };
        const prev = r.qs.find(p => sameQ(p, q));
        if (prev) return { ok: true, reply: prev }; // déjà posée : gratuit
        const item = { ...q, a: answer(st, q), t: now - st.startedAt };
        r.qs.push(item);
        return { ok: true, reply: item };
      }
      const t = st.table;
      if (t.order[t.turn] !== id || t.lastRound !== null) return { error: 'forbidden' };
      const prev = t.qs.find(p => sameQ(p, q));
      if (prev) return { ok: true, reply: prev, free: true }; // déjà posée par quelqu'un : la réponse est publique
      const item = { ...q, by: id, a: answer(st, q), round: t.round };
      t.qs.push(item); tableAdvance(st, now);
      return { ok: true, reply: item };
    }
    case 'guess': {
      if (st.phase !== 'play' || !validMap(st, a.map)) return { error: 'invalid' };
      const ok = sameMap(a.map, st.secret.map);
      if (st.mode === 'race') {
        const r = st.race[id];
        if (!r || r.done) return { error: 'forbidden' };
        r.guesses.push({ t: now - st.startedAt, ok });
        if (ok) { const elapsed = now - st.startedAt; r.done = { found: true, elapsed, score: raceScore(r, st.penalty, elapsed) }; raceEnd(st, now); }
        else r.wrong++;
        return { ok: true, reply: { correct: ok } };
      }
      const t = st.table;
      if (t.order[t.turn] !== id) return { error: 'forbidden' };
      t.guesses.push({ by: id, ok, round: t.round });
      if (ok) { t.found.push(id); if (t.lastRound === null) t.lastRound = t.round; } else t.out.push(id);
      tableAdvance(st, now);
      return { ok: true, reply: { correct: ok } };
    }
    case 'pass': { // Table : dernier tour après une découverte, on renonce à proposer
      const t = st.table;
      if (st.phase !== 'play' || !t || t.order[t.turn] !== id || t.lastRound === null) return { error: 'forbidden' };
      tableAdvance(st, now); return { ok: true };
    }
    case 'skip': { // Table : passer le tour d'un joueur absent
      const t = st.table;
      if (st.phase !== 'play' || !t || t.order[t.turn] === id || now - t.since < IDLE_SKIP_MS) return { error: 'forbidden' };
      tableAdvance(st, now); return { ok: true };
    }
    case 'giveup': { // Course : abandon
      const r = st.race[id];
      if (st.phase !== 'play' || st.mode !== 'race' || !r || r.done) return { error: 'forbidden' };
      r.done = { found: false, elapsed: now - st.startedAt }; raceEnd(st, now); return { ok: true };
    }
    case 'end': { // l'hôte clôt la partie (joueurs partis…)
      if (!host || st.phase !== 'play') return { error: 'forbidden' };
      if (st.mode === 'race') for (const p of st.players) { const r = st.race[p.id]; if (!r.done) r.done = { found: false, elapsed: now - st.startedAt, stopped: true }; }
      st.phase = 'over'; st.endedAt = now; return { ok: true };
    }
    case 'next': { // l'hôte ouvre une nouvelle salle : tout le monde y est redirigé
      if (!host || st.phase !== 'over' || typeof a.code !== 'string' || !/^[A-Z0-9]{6}$/.test(a.code)) return { error: 'forbidden' };
      st.next = a.code; return { ok: true };
    }
  }
  return { error: 'unknown' };
}

// Classement final (ou provisoire). Course : trouvés par score, puis les autres par nombre de questions.
export function ranking(st, now) {
  if (st.mode === 'race') {
    const rows = st.players.map(p => {
      const r = st.race[p.id] || { qs: [], wrong: 0, done: null };
      const elapsed = r.done ? r.done.elapsed : (st.endedAt ?? now) - (st.startedAt ?? now);
      return { id: p.id, found: !!r.done?.found, done: !!r.done, gaveUp: !!r.done && !r.done.found, n: r.qs.length, wrong: r.wrong,
        elapsed, score: r.done?.found ? r.done.score : raceScore(r, st.penalty, Math.max(0, elapsed)) };
    });
    rows.sort((a, b) => (b.found - a.found) || (a.found ? a.score - b.score : (a.gaveUp - b.gaveUp) || a.score - b.score));
    return rows;
  }
  const t = st.table;
  if (!t) return st.players.map(p => ({ id: p.id }));
  const asked = id => t.qs.filter(q => q.by === id).length;
  const status = id => t.found.includes(id) ? 'found' : t.out.includes(id) ? 'out' : 'playing';
  const rows = t.order.map(id => ({ id, status: status(id), n: asked(id), round: t.guesses.find(g => g.by === id && g.ok)?.round ?? null }));
  const w = { found: 0, playing: 1, out: 2 };
  rows.sort((a, b) => w[a.status] - w[b.status]);
  return rows;
}
// Gagnant(s) de la Course : connu dès qu'aucun joueur encore en course ne peut faire mieux.
export function raceLeader(st, now) {
  const rows = ranking(st, now), best = rows.find(r => r.found);
  if (!best) return null;
  const decided = rows.every(r => r.done || r.score >= best.score);
  return { id: best.id, score: best.score, decided };
}

// Ce qu'un joueur voit. La carte secrète n'apparaît qu'en fin de partie.
export function view(st, id, now, online = []) {
  const over = st.phase === 'over';
  const v = {
    code: st.code, v: st.v, now, me: id, host: st.host, mode: st.mode, ext: st.ext, penalty: st.penalty, phase: st.phase,
    startedAt: st.startedAt, endedAt: st.endedAt, next: st.next, commit: st.secret.commit,
    players: st.players.map(p => ({ ...p, online: p.id === id || online.includes(p.id) })),
    isPlayer: isPlayer(st, id),
  };
  if (st.mode === 'race' && st.phase !== 'lobby') {
    v.race = {};
    for (const p of st.players) {
      const r = st.race[p.id]; if (!r) continue;
      v.race[p.id] = over || p.id === id ? r : { n: r.qs.length, wrong: r.wrong, done: r.done, guesses: r.guesses.length };
    }
  }
  if (st.mode === 'table' && st.table) v.table = st.table;
  if (st.phase !== 'lobby') v.ranking = ranking(st, now);
  if (over) v.secret = { map: st.secret.map, salt: st.secret.salt };
  return v;
}

// Carte secrète d'une salle. hash(text) → empreinte hexadécimale (SHA-256), fourni par l'appelant.
export async function makeSecret(ext, hash) {
  const map = randomMap(ext);
  const salt = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
  return { map, salt, commit: await hash(canonical(map) + salt) };
}

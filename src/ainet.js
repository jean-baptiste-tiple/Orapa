// Adversaire IA, branché comme une connexion réseau : l'interface lui parle exactement comme à un joueur distant.
// L'IA tient le rôle « guest » : elle cache sa carte, répond aux questions et joue ses tours (calcul dans un Web Worker).
// Son état (carte, sel, empreinte) est rangé dans rec.ai pour survivre à un rechargement de la page.
import { grid, trace, probe, sameMap, randomMap, canonical, derive } from './engine.js';
import { LEVELS, createSolver, decide } from './ai.js';

export const AI_ID = 'ia-adversaire';
export const aiName = level => LEVELS[level]?.name || 'IA';

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Questions de l'IA et réponses reçues, lues dans le journal : ce sont ses observations.
function observations(log) {
  const obs = [];
  log.forEach((ev, i) => {
    const a = log[i + 1];
    if (ev.t !== 'ask' || ev.by !== 'guest' || !a || a.t !== 'answer') return;
    obs.push(ev.kind === 'ray' ? { kind: 'ray', entry: ev.entry, exit: a.exit, color: a.color } : { kind: 'probe', x: ev.x, y: ev.y, text: a.text });
  });
  return obs;
}

// Calcul du coup : dans un Worker si possible, sinon sur la page (plus lent à l'écran, mais ça marche).
function makeThinker(key, ext, level) {
  let worker = null, seq = 0;
  const waiting = new Map();
  try {
    worker = new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => { waiting.get(data.id)?.(data.move); waiting.delete(data.id); };
    worker.onerror = () => { worker = null; for (const r of waiting.values()) r(undefined); waiting.clear(); };
  } catch { worker = null; }
  let local = null;
  return (obs, lastChance) => new Promise(resolve => {
    if (worker) { const id = ++seq; waiting.set(id, m => resolve(m === undefined ? localMove() : m)); worker.postMessage({ id, key, ext, level, obs, lastChance }); }
    else resolve(localMove());
    function localMove() { local ??= createSolver(ext, level); return decide(local, obs, { lastChance, budgetMs: 800 }); }
  });
}

// rec : partie en cours (lecture du journal, de la config) · persist() : sauvegarde de rec.
export function connectAI(rec, persist, { onMessage, onPeers }) {
  const level = rec.ai.level;
  let busy = false, closed = false, revealed = false;
  const think = makeThinker(rec.code, rec.ext, level);
  const toApp = m => { if (!closed) return onMessage({ ...m, from: AI_ID }); };

  async function ensureMap() {
    if (rec.ai.map) return;
    rec.ai.map = randomMap(rec.ext);
    rec.ai.salt = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
    rec.ai.commit = await sha256(canonical(rec.ai.map) + rec.ai.salt);
    persist();
  }
  const event = ev => toApp({ type: 'event', idx: rec.log.length, ev });

  // Regarde le journal et joue ce qui revient à l'IA. Un seul calcul à la fois.
  async function step() {
    if (busy || closed) return;
    busy = true;
    try {
      for (;;) {
        const st = derive(rec.log);
        if (!st.started) break;
        if (st.over) {
          if (!revealed) { revealed = true; await toApp({ type: 'reveal', map: rec.ai.map, salt: rec.ai.salt }); }
          break;
        }
        const q = st.waiting;
        if (q && q.by === 'host') { // question ou proposition du joueur : réponse rapide, comme une page adverse
          await sleep(350);
          const g = grid(rec.ai.map);
          if (q.t === 'ask') {
            const r = q.kind === 'ray' ? trace(g, q.entry) : probe(g, q.x, q.y);
            await event(q.kind === 'ray' ? { t: 'answer', by: 'guest', exit: r.exit, color: r.color } : { t: 'answer', by: 'guest', text: r.text, color: r.color });
          } else {
            await event({ t: 'verdict', by: 'guest', correct: sameMap(q.map, rec.ai.map), map: rec.ai.map, salt: rec.ai.salt });
          }
          continue;
        }
        if (!q && st.turn === 'guest') { // tour de l'IA : elle réfléchit au moins un peu, pour qu'on la voie jouer
          const len = rec.log.length, t0 = Date.now();
          const move = await think(observations(rec.log), !!st.pending);
          await sleep(Math.max(0, 1100 + Math.random() * 700 - (Date.now() - t0)));
          if (closed || rec.log.length !== len) continue;
          if (!move || move.kind === 'guess') await event({ t: 'guess', by: 'guest', map: move?.map || [] });
          else await event({ t: 'ask', by: 'guest', ...move });
          continue;
        }
        break;
      }
    } finally { busy = false; }
  }

  async function start() {
    await ensureMap();
    onPeers([AI_ID]);
    await toApp({ type: 'hello', reply: true, role: 'guest', name: aiName(level), ready: rec.ai.commit, logLen: rec.log.length });
    step();
  }
  start();
  const presence = setInterval(() => onPeers([AI_ID]), 5000);

  return {
    kind: 'ai',
    send: async m => {
      if (m.type === 'event' || m.type === 'ready' || m.type === 'hello') setTimeout(step, 0);
      if (m.type === 'needsync') toApp({ type: 'sync', log: rec.log });
    },
    close: () => { closed = true; clearInterval(presence); },
  };
}

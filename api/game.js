// Relais temps réel des parties, sur Vercel + Upstash Redis (API REST, sans dépendance).
// GET  /api/game?health=1                       → { ok } : le relais est-il configuré ?
// GET  /api/game?code=X&client=ID&since=N[&beat=1] → { msgs, next, peers?, log } (since=-1 : premier appel)
//      beat=1 (toutes les ~5 s) : signale la présence et renvoie les joueurs en ligne ; sinon une seule commande Redis.
// POST /api/game { code, client, msg }          → { ok } ou { rejected, log }
// Le serveur garde le journal officiel de chaque partie et refuse un coup joué hors de son tour
// ou au nom de l'autre joueur. Les cartes ne transitent jamais (seulement questions et réponses).
import { derive } from '../src/engine.js';

// Noms posés par l'intégration Upstash de Vercel : avec ou sans préfixe (ici « STORAGE_ »).
const env = (...names) => names.map(n => process.env[n]).find(Boolean);
const URL_ = env('STORAGE_KV_REST_API_URL', 'KV_REST_API_URL', 'UPSTASH_REDIS_REST_URL');
const TOKEN = env('STORAGE_KV_REST_API_TOKEN', 'KV_REST_API_TOKEN', 'UPSTASH_REDIS_REST_TOKEN');
const TTL = 60 * 60 * 24; // une partie s'efface 24 h après le dernier coup
const PRESENCE_MS = 12000; // battement de présence toutes les ~5 s côté page

async function redis(cmds) {
  const r = await fetch(`${URL_}/pipeline`, {
    method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(cmds),
  });
  if (!r.ok) throw new Error('redis ' + r.status);
  return (await r.json()).map(x => { if (x.error) throw new Error(x.error); return x.result; });
}
const k = (code, part) => `eclats:${code}:${part}`;
const parse = list => (list || []).map(s => JSON.parse(s));

// Le coup est-il légal au vu du journal officiel ?
function legal(log, ev, idx, senderRole) {
  if (idx !== log.length) return false;
  if (ev.t === 'start') return log.length === 0 && senderRole === 'host';
  const st = derive(log);
  if (!st.started || st.over || ev.by !== senderRole) return false;
  if (ev.t === 'ask' || ev.t === 'guess') return st.turn === ev.by && !st.waiting && (ev.t === 'guess' || !st.pending);
  if (ev.t === 'answer') return !!st.waiting && st.waiting.t === 'ask' && st.waiting.by !== ev.by;
  if (ev.t === 'verdict') return !!st.waiting && st.waiting.t === 'guess' && st.waiting.by !== ev.by;
  return false;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!URL_ || !TOKEN) return res.status(req.query.health ? 200 : 503).json({ ok: false, reason: 'Redis non configuré' });
  if (req.query.health) return res.json({ ok: true });

  const isGet = req.method === 'GET';
  const src = isGet ? req.query : (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) || {};
  const code = String(src.code || ''), client = String(src.client || '');
  if (!/^[A-Z0-9]{6}$/.test(code) || !/^[\w-]{8,64}$/.test(client)) return res.status(400).json({ error: 'paramètres invalides' });

  try {
    if (isGet) {
      const since = Number(req.query.since ?? -1), now = Date.now();
      // Quota Upstash compté en commandes : un appel courant n'en coûte qu'une (lecture des messages).
      // La présence (2 commandes de plus) ne passe qu'avec beat=1, environ toutes les 5 s.
      const first = since < 0, beat = first || req.query.beat === '1';
      const [msgs, ...rest] = await redis([
        ['LRANGE', k(code, 'm'), String(Math.max(since, 0)), '-1'],
        ...(beat ? [['HSET', k(code, 'p'), client, String(now)], ['HGETALL', k(code, 'p')]] : []),
        ...(first ? [['LLEN', k(code, 'm')], ['LRANGE', k(code, 'log'), '0', '-1'], ['EXPIRE', k(code, 'p'), String(TTL)]] : []),
      ]);
      const [, pres, len, log] = beat ? rest : [];
      let peers;
      if (beat) { peers = []; for (let i = 0; i < (pres || []).length; i += 2) if (pres[i] !== client && now - Number(pres[i + 1]) < PRESENCE_MS) peers.push(pres[i]); }
      return res.json({ msgs: first ? [] : parse(msgs), next: first ? len : since + (msgs || []).length, peers, log: first ? parse(log) : undefined });
    }

    if (req.method !== 'POST') return res.status(405).end();
    const msg = src.msg;
    if (!msg || typeof msg !== 'object' || JSON.stringify(msg).length > 20000) return res.status(400).json({ error: 'message invalide' });
    msg.from = client;

    if (msg.type === 'hello' && (msg.role === 'host' || msg.role === 'guest')) {
      // Un rôle appartient au premier appareil qui le revendique.
      const [, owner] = await redis([['HSETNX', k(code, 'roles'), msg.role, client], ['HGET', k(code, 'roles'), msg.role]]);
      if (owner !== client) return res.json({ rejected: true, full: true });
    }
    if (msg.type === 'event') {
      const [log, roles] = await redis([['LRANGE', k(code, 'log'), '0', '-1'], ['HGETALL', k(code, 'roles')]]);
      let role = null;
      for (let i = 0; i < (roles || []).length; i += 2) if (roles[i + 1] === client) role = roles[i];
      const official = parse(log);
      if (!legal(official, msg.ev, msg.idx, role)) return res.json({ rejected: true, log: official });
      await redis([['RPUSH', k(code, 'log'), JSON.stringify(msg.ev)], ['EXPIRE', k(code, 'log'), String(TTL)], ['EXPIRE', k(code, 'roles'), String(TTL)]]);
    }
    await redis([['RPUSH', k(code, 'm'), JSON.stringify(msg)], ['EXPIRE', k(code, 'm'), String(TTL)]]);
    return res.json({ ok: true });
  } catch (e) {
    return res.status(502).json({ error: 'relais indisponible' });
  }
}

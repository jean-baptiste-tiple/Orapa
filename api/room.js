// Salles à plusieurs, sur Vercel + Upstash Redis (API REST, sans dépendance).
// Le serveur tire la carte secrète, répond aux questions et tient le classement : aucun joueur ne peut voir la carte.
// GET  /api/room?health=1                          → { ok }
// GET  /api/room?code=X&player=ID&v=N[&beat=1]     → { same: true } si rien n'a changé depuis la version N, sinon { view }
//      beat=1 (toutes les ~5 s) : présence + liste des joueurs en ligne (online) ; sinon une seule commande Redis.
// POST /api/room { code, player, action }          → { ok, reply, view } ou { error, view }
//      action.type = create (code libre) | join | settings | start | ask | guess | pass | skip | giveup | end | next
import { createHash } from 'node:crypto';
import { newRoom, apply, view, makeSecret } from '../src/room.js';

const env = (...names) => names.map(n => process.env[n]).find(Boolean);
const URL_ = env('STORAGE_KV_REST_API_URL', 'KV_REST_API_URL', 'UPSTASH_REDIS_REST_URL');
const TOKEN = env('STORAGE_KV_REST_API_TOKEN', 'KV_REST_API_TOKEN', 'UPSTASH_REDIS_REST_TOKEN');
const TTL = 60 * 60 * 24;
const PRESENCE_MS = 12000; // battement de présence toutes les ~5 s côté page

async function redis(cmds) {
  const r = await fetch(`${URL_}/pipeline`, {
    method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(cmds),
  });
  if (!r.ok) throw new Error('redis ' + r.status);
  return (await r.json()).map(x => { if (x.error) throw new Error(x.error); return x.result; });
}
const k = (code, part) => `eclats:room:${code}:${part}`;
const hash = async text => createHash('sha256').update(text).digest('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function online(pres, me, now) {
  const out = [];
  for (let i = 0; i < (pres || []).length; i += 2) if (pres[i] !== me && now - Number(pres[i + 1]) < PRESENCE_MS) out.push(pres[i]);
  return out;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!URL_ || !TOKEN) return res.status(req.query.health ? 200 : 503).json({ ok: false, reason: 'Redis non configuré' });
  if (req.query.health) return res.json({ ok: true });

  const isGet = req.method === 'GET';
  const src = isGet ? req.query : (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) || {};
  const code = String(src.code || ''), player = String(src.player || '');
  if (!/^[A-Z0-9]{6}$/.test(code) || !/^[\w-]{8,64}$/.test(player)) return res.status(400).json({ error: 'paramètres invalides' });
  const now = Date.now();

  try {
    if (isGet) {
      // Quota Upstash compté en commandes : 1 par appel, 3 avec le battement de présence (beat=1, ~toutes les 5 s).
      const beat = req.query.beat === '1' || Number(req.query.v ?? -1) < 0;
      const [raw, , pres] = await redis([['GET', k(code, 'state')], ...(beat ? [['HSET', k(code, 'seen'), player, String(now)], ['HGETALL', k(code, 'seen')]] : [])]);
      if (!raw) return res.status(404).json({ error: 'introuvable' });
      const st = JSON.parse(raw), on = beat ? online(pres, player, now) : undefined;
      if (Number(req.query.v) === st.v) return res.json({ same: true, online: on });
      return res.json({ view: view(st, player, now, on || []), online: on });
    }

    if (req.method !== 'POST') return res.status(405).end();
    const a = src.action;
    if (!a || typeof a !== 'object' || JSON.stringify(a).length > 8000) return res.status(400).json({ error: 'action invalide' });

    if (a.type === 'create') {
      const secret = await makeSecret(a.ext, hash);
      const st = newRoom({ code, host: player, name: a.name, mode: a.mode, ext: a.ext, penalty: a.penalty, secret, now });
      const [ok] = await redis([['SET', k(code, 'state'), JSON.stringify(st), 'NX', 'EX', String(TTL)]]);
      if (ok !== 'OK') return res.json({ error: 'exists' });
      return res.json({ ok: true, view: view(st, player, now) });
    }
    if (a.type === 'settings' && a.ext) a.secret = await makeSecret(a.ext, hash);
    else delete a.secret;

    // Verrou court : une seule action à la fois par salle (lecture, modification, écriture).
    const lock = k(code, 'lock');
    let locked = false;
    for (let i = 0; i < 30 && !locked; i++) {
      const [r] = await redis([['SET', lock, player, 'NX', 'PX', '3000']]);
      locked = r === 'OK';
      if (!locked) await sleep(60 + i * 20);
    }
    if (!locked) return res.status(503).json({ error: 'occupé' });
    try {
      const [raw, pres] = await redis([['GET', k(code, 'state')], ['HGETALL', k(code, 'seen')]]);
      if (!raw) return res.status(404).json({ error: 'introuvable' });
      const st = JSON.parse(raw), before = st.v;
      const out = apply(st, player, a, now);
      if (st.v !== before) await redis([['SET', k(code, 'state'), JSON.stringify(st), 'EX', String(TTL)], ['EXPIRE', k(code, 'seen'), String(TTL)]]);
      return res.json({ ...out, view: view(st, player, now, online(pres, player, now)) });
    } finally {
      await redis([['DEL', lock]]).catch(() => {});
    }
  } catch (e) {
    return res.status(502).json({ error: 'relais indisponible' });
  }
}

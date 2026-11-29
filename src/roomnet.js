// Accès aux salles à plusieurs.
// - En ligne : fonction /api/room (le serveur garde la carte secrète).
// - Sinon (serveur local sans API) : même logique (src/room.js) jouée dans le navigateur, état partagé entre onglets
//   par localStorage. Pratique pour tester seul avec plusieurs onglets ; la carte y est lisible, ce n'est qu'un mode test.
// Interface : { kind, act(code, player, action) → { ok|error, reply, view }, poll(code, player, v) → { same, online } | { view } }
import { newRoom, apply, view, makeSecret } from './room.js';

export async function detectRoomServer() {
  try {
    const r = await fetch('api/room?health=1', { cache: 'no-store' });
    return r.ok && (await r.json()).ok === true;
  } catch { return false; }
}

export function roomBackend(online) {
  return online ? serverBackend() : localBackend();
}

function serverBackend() {
  async function call(url, init) {
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const r = await fetch(url, { cache: 'no-store', ...init });
        if (r.status === 404) return { error: 'missing' };
        if (r.ok) return await r.json();
      } catch { /* réseau coupé : on réessaie */ }
      await new Promise(res => setTimeout(res, 600 * (attempt + 1)));
    }
    return { error: 'network' };
  }
  return {
    kind: 'online',
    act: (code, player, action) => call('api/room', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, player, action }) }),
    poll: (code, player, v, beat) => call(`api/room?code=${code}&player=${encodeURIComponent(player)}&v=${v ?? -1}${beat ? '&beat=1' : ''}`),
  };
}

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function localBackend() {
  const key = code => 'eclats-room-' + code, seenKey = code => 'eclats-room-seen-' + code;
  const read = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* stockage plein */ } };
  const onlineOf = (code, me, now) => Object.entries(read(seenKey(code)) || {}).filter(([id, t]) => id !== me && now - t < 8000).map(([id]) => id);
  const touch = (code, player, now) => { const s = read(seenKey(code)) || {}; s[player] = now; write(seenKey(code), s); };
  return {
    kind: 'local',
    async act(code, player, a) {
      const now = Date.now();
      touch(code, player, now);
      if (a.type === 'create') {
        if (read(key(code))) return { error: 'exists' };
        const st = newRoom({ code, host: player, name: a.name, mode: a.mode, ext: a.ext, penalty: a.penalty, secret: await makeSecret(a.ext, sha256), now });
        write(key(code), st);
        return { ok: true, view: view(st, player, now) };
      }
      const action = { ...a };
      if (action.type === 'settings' && action.ext) action.secret = await makeSecret(action.ext, sha256); else delete action.secret;
      const st = read(key(code));
      if (!st) return { error: 'missing' };
      const out = apply(st, player, action, now);
      write(key(code), st);
      return { ...out, view: view(st, player, now, onlineOf(code, player, now)) };
    },
    async poll(code, player, v) {
      const now = Date.now();
      touch(code, player, now);
      const st = read(key(code));
      if (!st) return { error: 'missing' };
      if (v === st.v) return { same: true, online: onlineOf(code, player, now) };
      return { view: view(st, player, now, onlineOf(code, player, now)), online: onlineOf(code, player, now) };
    },
  };
}

// Identité du joueur pour les salles. En test local, chaque onglet est un joueur distinct.
export function playerId(online) {
  let st = null;
  try { st = online ? localStorage : sessionStorage; } catch { /* stockage indisponible */ }
  let id = null;
  try { id = st.getItem('eclats-player'); } catch { /* idem */ }
  if (!id) { id = crypto.randomUUID(); try { st.setItem('eclats-player', id); } catch { /* idem */ } }
  return id;
}
export const newRoomCode = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), b => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[b % 31]).join('');

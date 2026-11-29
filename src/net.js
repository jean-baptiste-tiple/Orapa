// Connexion temps réel entre les deux joueurs.
// - En ligne : relais /api/game (fonction Vercel + Upstash Redis), interrogé environ chaque seconde.
// - Sinon (serveur local sans API) : BroadcastChannel, deux onglets du même navigateur pour tester seul.
// Interface : connect(online, code, clientId, { onMessage, onPeers, onLog }) → { send(msg) : Promise, kind }

export async function detectOnline() {
  try {
    const r = await fetch('api/game?health=1', { cache: 'no-store' });
    return r.ok && (await r.json()).ok === true;
  } catch { return false; }
}

export function connect(online, code, clientId, handlers) {
  return online ? connectHttp(code, clientId, handlers) : connectLocal(code, clientId, handlers);
}

// Rythme d'interrogation du serveur (chaque appel coûte 3 commandes Redis) :
// Chaque appel coûte 1 commande Redis, 3 avec le battement de présence (toutes les 5 s).
// 1 s page visible · 0,35 s juste après un coup · 4 s onglet caché · 30 s après 20 min sans activité
// · arrêt complet 2 min après la fin de partie. Un clic, une touche ou le retour sur l'onglet relance aussitôt.
const IDLE_MS = 20 * 60 * 1000, IDLE_DELAY = 30000, AFTER_OVER_MS = 2 * 60 * 1000;
function connectHttp(code, clientId, { onMessage, onPeers, onLog }) {
  let lastBeat = 0, since = -1, queue = Promise.resolve(), stopped = false, wake = null, fastUntil = 0, lastActive = Date.now(), over = false;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pause = ms => new Promise(r => {
    const t = ms === Infinity ? null : setTimeout(r, ms);
    wake = () => { if (t) clearTimeout(t); wake = null; r(); };
  });
  const delay = () => {
    const idle = Date.now() - lastActive;
    if (over && idle > AFTER_OVER_MS) return Infinity;
    if (idle > IDLE_MS) return IDLE_DELAY;
    if (document.hidden) return 4000;
    return Date.now() < fastUntil ? 350 : 1000;
  };
  const activity = () => { const wasSlow = delay() > 1000; lastActive = Date.now(); if (wasSlow && wake) wake(); };
  addEventListener('pointerdown', activity, { passive: true });
  addEventListener('keydown', activity);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) activity(); });

  async function poll() {
    while (!stopped) {
      try {
        const beat = Date.now() - lastBeat > 5000;
        if (beat) lastBeat = Date.now();
        const r = await fetch(`api/game?code=${code}&client=${clientId}&since=${since}${beat ? '&beat=1' : ''}`, { cache: 'no-store' });
        if (r.ok) {
          const j = await r.json();
          if (j.log) onLog(j.log, false);
          since = j.next;
          if (j.msgs.some(m => m.from !== clientId)) lastActive = Date.now();
          for (const m of j.msgs) if (m.from !== clientId) await onMessage(m);
          if (j.peers) onPeers(j.peers);
        }
      } catch { /* réseau coupé : on réessaie */ }
      await pause(delay());
    }
  }
  async function post(msg) {
    lastActive = Date.now();
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const r = await fetch('api/game', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, client: clientId, msg }) });
        if (r.ok) {
          const j = await r.json();
          if (j.rejected && j.full) onMessage({ type: 'full', to: clientId });
          else if (j.rejected && j.log) onLog(j.log, true);
          fastUntil = Date.now() + 5000; // on attend sans doute une réponse : interrogation rapprochée
          if (wake) wake();
          return;
        }
      } catch { /* on réessaie */ }
      await sleep(800 * (attempt + 1));
    }
  }
  poll();
  return {
    kind: 'online',
    // Les envois partent un par un, dans l'ordre.
    send: msg => (queue = queue.then(() => post(msg))),
    setOver: v => { over = v; },
    close: () => { stopped = true; },
  };
}

function connectLocal(code, clientId, { onMessage, onPeers }) {
  const bc = new BroadcastChannel('eclats-' + code);
  const seen = new Map();
  const report = () => {
    const now = Date.now();
    for (const [id, t] of seen) if (now - t > 5000) seen.delete(id);
    onPeers([...seen.keys()]);
  };
  bc.onmessage = ev => {
    const m = ev.data;
    if (!m || m.from === clientId) return;
    const isNew = !seen.has(m.from);
    seen.set(m.from, Date.now());
    if (isNew) report();
    if (m.type !== 'ping') onMessage(m);
  };
  const ping = () => bc.postMessage({ type: 'ping', from: clientId });
  const timer = setInterval(() => { ping(); report(); }, 2000);
  ping();
  return {
    kind: 'local',
    send: m => { bc.postMessage({ ...m, from: clientId }); return Promise.resolve(); },
    close: () => { clearInterval(timer); bc.close(); },
  };
}

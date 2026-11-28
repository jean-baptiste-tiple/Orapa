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

function connectHttp(code, clientId, { onMessage, onPeers, onLog }) {
  let since = -1, queue = Promise.resolve(), stopped = false, wake = null, fastUntil = 0;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // Attente entre deux interrogations ; rapprochée quelques secondes après un envoi pour que la réponse arrive vite.
  const pause = ms => new Promise(r => { const t = setTimeout(r, ms); wake = () => { clearTimeout(t); r(); }; });
  async function poll() {
    while (!stopped) {
      try {
        const r = await fetch(`api/game?code=${code}&client=${clientId}&since=${since}`, { cache: 'no-store' });
        if (r.ok) {
          const j = await r.json();
          if (j.log) onLog(j.log, false);
          since = j.next;
          for (const m of j.msgs) if (m.from !== clientId) await onMessage(m);
          onPeers(j.peers);
        }
      } catch { /* réseau coupé : on réessaie */ }
      await pause(document.hidden ? 4000 : Date.now() < fastUntil ? 350 : 1000);
    }
  }
  async function post(msg) {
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

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PIECES, ENTRIES, grid, trace, randomMap, checkMap, sameMap, derive, auditAnswers, probe, touchingPieces, hiddenPieces, canPlace } from '../src/engine.js';

const ALL = { T: true, K: true };
const at = (id, x, y, rot = 0, flip = 0) => ({ id, x, y, rot, flip });

test('rayon sans pièce : traverse tout droit', () => {
  assert.deepEqual(pick(trace(grid([]), '3')), { exit: 'K', color: 'incolore' });
  assert.deepEqual(pick(trace(grid([]), 'A')), { exit: '11', color: 'incolore' });
});
test('face en biais : tourne à 90°', () => {
  // Losange en (4,3) : venant de l'ouest sur la ligne D, le rayon remonte par la colonne 5.
  assert.deepEqual(pick(trace(grid([at('W2', 4, 3)]), 'D')), { exit: '5', color: 'blanc' });
});
test('face droite : demi-tour', () => {
  // Triangle jaune : case pleine (1,0) → face droite à l'est sur la ligne A.
  assert.deepEqual(pick(trace(grid([at('Y', 3, 0)]), '11')), { exit: '11', color: 'jaune' });
});
test('mélange de couleurs et blanc qui éclaircit', () => {
  const g = grid([at('R', 0, 0), at('Y', 5, 2)]);
  for (const e of ENTRIES) { const r = trace(g, e.label); assert.ok(['incolore', 'rouge', 'jaune', 'orange'].includes(r.color), r.color); }
});
test('pièce noire : absorbe', () => {
  const r = trace(grid([at('K', 3, 2)]), 'C');
  assert.equal(r.exit, null); assert.equal(r.color, 'absorbé');
  assert.equal(probe(grid([at('K', 3, 2)]), 3, 2).text, 'absorbé');
});
test('pièce transparente : renvoie sans colorer', () => {
  const r = trace(grid([at('T', 3, 2)]), 'C');
  assert.equal(r.color, 'incolore'); assert.notEqual(r.exit, 'Q');
});
test('réversibilité : renvoyer depuis la sortie ramène à l\'entrée, même couleur', () => {
  for (let i = 0; i < 40; i++) {
    const m = randomMap(ALL); const g = grid(m);
    assert.equal(m.length, PIECES.length);
    for (const e of ENTRIES) {
      const r = trace(g, e.label); if (!r.exit) continue;
      const b = trace(g, r.exit); assert.equal(b.exit, e.label); assert.equal(b.color, r.color);
    }
  }
});
test('cartes aléatoires toujours valides', () => {
  for (let i = 0; i < 30; i++) assert.ok(checkMap(randomMap({}), {}).ok);
});
test('pièces collées par une face droite détectées', () => {
  assert.equal(touchingPieces([at('Y', 0, 0), at('K', 2, 0)]).size, 2);
});
test('comparaison : les deux pièces blanches ne se confondent pas, la position compte', () => {
  const a = [at('B', 0, 0), at('W1', 5, 4)], b = [at('W1', 0, 0), at('B', 5, 4)];
  assert.equal(sameMap(a, a.map(p => ({ ...p }))), true);
  assert.equal(sameMap(a, b), false);
});
test('déroulé : tours alternés et fin de partie', () => {
  const log = [{ t: 'start', starter: 'host', ext: {} }];
  assert.equal(derive(log).turn, 'host');
  log.push({ t: 'ask', by: 'host', kind: 'ray', entry: '1' }, { t: 'answer', by: 'guest', exit: 'I', color: 'incolore' });
  assert.equal(derive(log).turn, 'guest');
  // L'invité (2e joueur) trouve : il gagne tout de suite.
  const win = [...log, { t: 'guess', by: 'guest', map: [] }, { t: 'verdict', by: 'host', correct: true }];
  assert.deepEqual(derive(win).over, { winner: 'guest', reason: 'found' });
  // Erreur : défaite immédiate.
  const lose = [...log, { t: 'guess', by: 'guest', map: [] }, { t: 'verdict', by: 'host', correct: false }];
  assert.equal(derive(lose).over.winner, 'host');
});
test('déroulé : le premier joueur trouve, l\'autre a un dernier tour', () => {
  const base = [{ t: 'start', starter: 'host', ext: {} }, { t: 'guess', by: 'host', map: [] }, { t: 'verdict', by: 'guest', correct: true }];
  const st = derive(base);
  assert.equal(st.over, null); assert.equal(st.turn, 'guest');
  assert.deepEqual(derive([...base, { t: 'guess', by: 'guest', map: [] }, { t: 'verdict', by: 'host', correct: true }]).over, { winner: null, reason: 'draw' });
  assert.equal(derive([...base, { t: 'guess', by: 'guest', map: [] }, { t: 'verdict', by: 'host', correct: false }]).over.winner, 'host');
});
test('audit : une réponse mensongère est repérée', () => {
  const map = [at('Y', 3, 0)];
  const log = [{ t: 'start', starter: 'guest' }, { t: 'ask', by: 'guest', kind: 'ray', entry: '11' }, { t: 'answer', by: 'host', exit: '11', color: 'jaune' },
    { t: 'ask', by: 'guest', kind: 'ray', entry: '1' }, { t: 'answer', by: 'host', exit: 'B', color: 'rouge' }];
  assert.deepEqual(auditAnswers(log, 'host', map), { checked: 2, bad: 1 });
});

function pick(r) { return { exit: r.exit, color: r.color }; }

test('règle de visibilité : une pièce atteinte seulement après un rebond est cachée', () => {
  // Cherche une carte où toutes les pièces sont touchées par un rayon, mais l'une seulement après un rebond.
  let found = null;
  const ids = ['R', 'Y', 'B', 'W1', 'W2'];
  const rnd = n => Math.floor(Math.random() * n);
  for (let t = 0; t < 200000 && !found; t++) {
    const list = [];
    for (const id of ids) {
      for (let k = 0; k < 40; k++) {
        const p = at(id, rnd(9), rnd(7), rnd(4), rnd(2));
        if (canPlace(list, p) && touchingPieces([...list, p]).size === 0) { list.push(p); break; }
      }
    }
    if (list.length !== ids.length) continue;
    const g = grid(list), reached = new Set();
    for (const e of ENTRIES) for (const id of trace(g, e.label).pids) reached.add(id);
    if (reached.size === ids.length && hiddenPieces(list).length) found = list;
  }
  assert.ok(found, 'aucun exemple trouvé');
  assert.equal(checkMap(found, null).ok, false);
  for (let i = 0; i < 30; i++) assert.equal(hiddenPieces(randomMap({ T: true, K: true })).length, 0);
});

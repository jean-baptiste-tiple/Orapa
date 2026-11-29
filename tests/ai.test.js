import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grid, trace, probe, randomMap, sameMap, hiddenPieces, touchingPieces } from '../src/engine.js';
import { createSolver, decide, refresh } from '../src/ai.js';

const answer = (g, q) => q.kind === 'ray' ? (r => ({ kind: 'ray', entry: q.entry, exit: r.exit, color: r.color }))(trace(g, q.entry))
  : { kind: 'probe', x: q.x, y: q.y, text: probe(g, q.x, q.y).text };

test('IA : les échantillons respectent toutes les réponses et les règles de pose', () => {
  const secret = randomMap(null), g = grid(secret), solver = createSolver(null, 'mineur');
  const obs = ['1', '5', 'A', 'D', '14', 'M'].map(e => answer(g, { kind: 'ray', entry: e }));
  refresh(solver, obs, 1500);
  assert.ok(solver.samples.length > 0);
  for (const s of solver.samples) {
    const sg = grid(s.map);
    for (const o of obs) { const r = trace(sg, o.entry); assert.equal(r.exit, o.exit); assert.equal(r.color, o.color); }
    assert.equal(touchingPieces(s.map).size, 0);
    assert.equal(hiddenPieces(s.map).length, 0);
  }
});
test('IA : pose une question jamais posée, et propose au dernier tour', () => {
  const secret = randomMap(null), g = grid(secret), solver = createSolver(null, 'expert');
  const obs = [answer(g, { kind: 'ray', entry: '3' })];
  const q = decide(solver, obs, { budgetMs: 400 });
  assert.ok(q.kind === 'ray' || q.kind === 'probe');
  if (q.kind === 'ray') assert.notEqual(q.entry, '3');
  const last = decide(solver, obs, { lastChance: true, budgetMs: 300 });
  assert.equal(last.kind, 'guess');
});
test('IA Expert : retrouve une carte en partie complète', { timeout: 240000 }, () => {
  // L'IA est probabiliste (échantillonnage) et peut rarement se tromper : on exige au moins une réussite sur deux parties.
  let ok = 0, info = [];
  for (let game = 0; game < 2 && !ok; game++) {
    const secret = randomMap(null), g = grid(secret), solver = createSolver(null, 'expert'), obs = [];
    let move;
    for (let i = 0; i < 40; i++) {
      move = decide(solver, obs, { budgetMs: 1500 });
      if (move.kind === 'guess') break;
      obs.push(answer(g, move));
    }
    if (move.kind === 'guess' && sameMap(move.map, secret)) ok++;
    else info.push(`partie ${game + 1} : ${move.kind === 'guess' ? 'proposition fausse' : 'pas de proposition'} après ${obs.length} questions`);
  }
  assert.ok(ok > 0, info.join(' · '));
});

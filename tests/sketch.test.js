import test from 'node:test';
import assert from 'node:assert/strict';
import { knownEmpty } from '../src/sketch.js';

test('rayon incolore ressorti en face : toute la ligne est vide', () => {
  const s = knownEmpty([{ kind: 'ray', entry: 'A', a: { exit: '11', color: 'incolore' } }], {});
  assert.equal(s.size, 10);
  assert.ok(s.has('0,0') && s.has('9,0'));
  const c = knownEmpty([{ kind: 'ray', entry: '3', a: { exit: 'K', color: 'incolore' } }], {});
  assert.equal(c.size, 8);
  assert.ok(c.has('2,0') && c.has('2,7'));
});

test('pas de déduction si le rayon est coloré, dévié, ou si la pièce transparente est en jeu', () => {
  assert.equal(knownEmpty([{ kind: 'ray', entry: 'A', a: { exit: '11', color: 'rouge' } }], {}).size, 0);
  assert.equal(knownEmpty([{ kind: 'ray', entry: 'A', a: { exit: 'B', color: 'incolore' } }], {}).size, 0);
  assert.equal(knownEmpty([{ kind: 'ray', entry: 'A', a: { exit: '11', color: 'incolore' } }], { T: true }).size, 0);
  assert.equal(knownEmpty([{ kind: 'ray', entry: 'A', a: null }], {}).size, 0);
});

test('case sondée vide', () => {
  const s = knownEmpty([{ kind: 'probe', x: 4, y: 2, a: { text: 'vide', color: null } }, { kind: 'probe', x: 1, y: 1, a: { text: 'pièce rouge', color: 'rouge' } }], {});
  assert.deepEqual([...s], ['4,2']);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { newRoom, apply, view, makeSecret, ranking, raceLeader, QUESTION_MS, IDLE_SKIP_MS } from '../src/room.js';
import { canonical } from '../src/engine.js';

const hash = async t => createHash('sha256').update(t).digest('hex');
async function room(mode, ids = ['a', 'b', 'c']) {
  const secret = await makeSecret(null, hash);
  const st = newRoom({ code: 'ABCDEF', host: ids[0], name: 'A', mode, secret, now: 0 });
  for (const id of ids.slice(1)) assert.ok(apply(st, id, { type: 'join', name: id.toUpperCase() }, 1).ok);
  return st;
}
const wrongMap = st => st.secret.map.map(p => ({ ...p, x: (p.x + 1) % 2 }));

test('salle : la carte reste secrète jusqu\'à la fin, et l\'empreinte correspond', async () => {
  const st = await room('race');
  assert.equal(view(st, 'b', 2).secret, undefined);
  assert.equal(await hash(canonical(st.secret.map) + st.secret.salt), view(st, 'b', 2).commit);
  assert.ok(apply(st, 'a', { type: 'start' }, 10).ok);
  apply(st, 'a', { type: 'end' }, 20);
  assert.deepEqual(view(st, 'b', 30).secret.map, st.secret.map);
});
test('salle : seul l\'hôte lance, et plus personne n\'entre après le départ', async () => {
  const st = await room('race');
  assert.equal(apply(st, 'b', { type: 'start' }, 5).error, 'forbidden');
  apply(st, 'a', { type: 'start' }, 5);
  assert.equal(apply(st, 'z', { type: 'join', name: 'Z' }, 6).error, 'started');
});
test('course : réponses privées, question répétée gratuite, score et pénalité', async () => {
  const st = await room('race');
  apply(st, 'a', { type: 'start' }, 1000);
  const r1 = apply(st, 'b', { type: 'ask', kind: 'ray', entry: '3' }, 2000);
  assert.ok(r1.reply.a);
  apply(st, 'b', { type: 'ask', kind: 'ray', entry: '3' }, 2500);
  assert.equal(st.race.b.qs.length, 1);
  const va = view(st, 'a', 3000);
  assert.equal(va.race.b.n, 1); assert.equal(va.race.b.qs, undefined); // a ne voit pas les questions de b
  apply(st, 'b', { type: 'guess', map: wrongMap(st) }, 4000);
  assert.equal(st.race.b.wrong, 1);
  apply(st, 'b', { type: 'guess', map: st.secret.map }, 61000);
  assert.equal(st.race.b.done.score, 60000 + QUESTION_MS + st.penalty);
  assert.equal(st.phase, 'play');
  apply(st, 'a', { type: 'giveup' }, 62000); apply(st, 'c', { type: 'giveup' }, 63000);
  assert.equal(st.phase, 'over');
  assert.equal(ranking(st, 70000)[0].id, 'b');
});
test('course : le vainqueur est décidé quand plus personne ne peut faire mieux', async () => {
  const st = await room('race', ['a', 'b']);
  apply(st, 'a', { type: 'start' }, 0);
  for (const e of ['1', '2', '3', '4']) apply(st, 'a', { type: 'ask', kind: 'ray', entry: e }, 1000);
  apply(st, 'a', { type: 'guess', map: st.secret.map }, 30000); // score : 30 s + 4 × 15 s = 90 s
  assert.equal(raceLeader(st, 31000).id, 'a');
  assert.equal(raceLeader(st, 31000).decided, false); // b peut encore faire mieux
  assert.equal(raceLeader(st, 90000).decided, true);
});
test('table : tours, réponses publiques, élimination, fin du tour de table après une découverte', async () => {
  const st = await room('table');
  apply(st, 'a', { type: 'start' }, 0);
  const [p1, p2, p3] = st.table.order;
  assert.equal(apply(st, p2, { type: 'ask', kind: 'ray', entry: '1' }, 1).error, 'forbidden');
  apply(st, p1, { type: 'ask', kind: 'ray', entry: '1' }, 2);
  assert.ok(view(st, p3, 3).table.qs[0].a); // tout le monde voit
  apply(st, p2, { type: 'guess', map: wrongMap(st) }, 4);
  assert.deepEqual(st.table.out, [p2]);
  apply(st, p3, { type: 'guess', map: st.secret.map }, 5); // p3 trouve, dernier du tour : fin
  assert.equal(st.phase, 'over');
  assert.equal(ranking(st, 6)[0].id, p3);
});
test('table : après une découverte, les suivants ne peuvent que proposer ; on peut passer un absent', async () => {
  const st = await room('table');
  apply(st, 'a', { type: 'start' }, 0);
  const [p1, p2, p3] = st.table.order;
  apply(st, p1, { type: 'guess', map: st.secret.map }, 1);
  assert.equal(apply(st, p2, { type: 'ask', kind: 'ray', entry: '2' }, 2).error, 'forbidden');
  assert.equal(apply(st, p3, { type: 'skip' }, 3).error, 'forbidden');
  assert.ok(apply(st, p3, { type: 'skip' }, 1 + IDLE_SKIP_MS).ok);
  assert.ok(apply(st, p3, { type: 'guess', map: st.secret.map }, 2 + IDLE_SKIP_MS).ok);
  assert.equal(st.phase, 'over');
  assert.deepEqual(st.table.found, [p1, p3]);
});

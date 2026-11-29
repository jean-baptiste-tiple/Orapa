// Web Worker : l'IA réfléchit ici pour ne jamais figer la page.
// Message reçu : { id, key, ext, level, obs, lastChance } → renvoie { id, move }.
import { createSolver, decide } from './ai.js';

let solver = null, solverKey = null;
self.onmessage = ({ data }) => {
  const { id, key, ext, level, obs, lastChance } = data;
  if (!solver || solverKey !== key) { solver = createSolver(ext, level); solverKey = key; }
  let move;
  try { move = decide(solver, obs, { lastChance }); } catch (e) { move = null; }
  self.postMessage({ id, move });
};

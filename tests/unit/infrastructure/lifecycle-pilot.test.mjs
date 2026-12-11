import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePilot } from '../../../scripts/pr-lifecycle/allowlist.mjs';
test('piloto distingue operações e falha fechado em configuração inválida', () => {
  const p = parsePilot('{"update":[1],"retry":[2],"merge":[3]}');
  assert.equal(p.update.has(1),true); assert.equal(p.merge.has(1),false);
  assert.equal(p.retry.has(2),true); assert.equal(p.merge.has(3),true);
  for (const raw of ['null','[]','{"update":[1,1]}','{"merge":["1"]}','{"other":[1]}','bad']) assert.throws(()=>parsePilot(raw));
  assert.equal(parsePilot('{}').merge.size,0);
});

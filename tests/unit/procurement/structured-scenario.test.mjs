import test from 'node:test';
import assert from 'node:assert/strict';
import { createStructuredScenario as create, reviseStructuredScenario as revise, readStructuredScenario as read, duplicateStructuredScenario as duplicate, replayStructuredScenario as replay } from '../../../lib/finance/structured-scenario.mjs';
const input = { principal: 1000, monthlyRatePct: 1, termMonths: 4, graceMonths: 2, system: 'sac' };
test('cenário portátil reproduz versão histórica e duplica sem compartilhar entradas', () => {
  const first = create({ name: 'Plano', input, assumptions: 'Hipótese manual de taxa constante.' });
  const second = revise(first, { input: { ...input, monthlyRatePct: 2 }, assumptions: 'Choque determinístico.' });
  assert.equal(first.versions.length, 1);
  assert.equal(replay(read(JSON.parse(JSON.stringify(second))), 1).totals.payments, 1035.4);
  assert.notEqual(replay(second, 2).totals.payments, replay(second, 1).totals.payments);
  const copy = duplicate(second, 'Cópia'); copy.versions[0].input.principal = 2000;
  assert.equal(second.versions[1].input.principal, 1000);
});
test('recusa metodologia desconhecida, versões inválidas e cálculos não reproduzíveis', () => {
  const valid = create({ name: 'Plano', input });
  assert.throws(() => read({ ...valid, schema: 'unknown' }));
  assert.throws(() => read({ ...valid, versions: [{ ...valid.versions[0], methodology: 'unknown' }] }));
  assert.throws(() => read({ ...valid, versions: [{ ...valid.versions[0], input: { ...input, principal: -1 } }] }));
  assert.throws(() => replay(valid, 2));
});

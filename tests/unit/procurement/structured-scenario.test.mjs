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

test('compara histórico em centavos sem substituir as entradas registradas', async () => {
  const { compareStructuredScenarioVersions } = await import('../../../lib/finance/structured-scenario.mjs');
  const original = create({ name: 'Cenário', input: { system: 'sac', principal: 1000, termMonths: 1, monthlyRatePct: 0 } });
  const revised = revise(original, { input: { ...original.versions[0].input, monthlyRatePct: 1.25 } });
  const comparison = compareStructuredScenarioVersions(revised, 1, 2);
  assert.deepEqual(comparison.metrics.find(row => row.key === 'payments'), { key: 'payments', base: 1000, alternative: 1012.5, difference: '1250' });
  assert.equal(compareStructuredScenarioVersions(revised, 2, 1).metrics.find(row => row.key === 'payments').difference, '-1250');
  assert.throws(() => compareStructuredScenarioVersions(revised, 1, 1), /distintas/);
  assert.equal(revised.versions[0].input.monthlyRatePct, 0);
});

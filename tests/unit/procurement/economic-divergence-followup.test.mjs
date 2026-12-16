import test from 'node:test';
import assert from 'node:assert/strict';
import { compareDivergenceFollowUp } from '../../../lib/finance/economic-divergence-followup.mjs';

const item = (operation, month, difference, category = 'confirmed_difference') => ({ operation, currency: 'BRL', month, category, difference });
const reading = (items, as_of = '2026-06-30', extra = {}) => ({ methodology: 'payment-divergence-v1', truncated: false, as_of, items, ...extra });

test('classifica persistente, alterada, reclassificada, deixou de ser listada e nova, sem inferir causa', () => {
  const original = reading([item('A', '2026-01', '1500.00'), item('B', '2026-02', '-200.00'), item('C', '2026-03', '50.00'), item('D', '2026-04', '10.00')]);
  const current = reading([item('A', '2026-01', '1500.00'), item('B', '2026-02', '-100.00'), item('C', '2026-03', '50.00', 'insufficient_data'), item('E', '2026-05', '900.00')], '2026-08-31');
  const result = compareDivergenceFollowUp({ original, current });
  assert.equal(result.ok, true);
  const by = Object.fromEntries(result.items.map((row) => [`${row.operation}`, row.status]));
  assert.deepEqual(by, { A: 'persistent', B: 'changed', C: 'reclassified', D: 'no_longer_listed', E: 'new_difference' });
  assert.deepEqual(result.counts, { persistent: 1, changed: 1, reclassified: 1, no_longer_listed: 1, new_difference: 1 });
  assert.deepEqual(result.not_established, ['resolution_verified', 'financial_benefit']);
  assert.ok(result.limitations.includes('deixar_de_ser_listada_nao_prova_correcao'));
  assert.equal(result.items.find((row) => row.operation === 'D').current_difference, null);
});

test('recusa comparar leitura truncada, outra metodologia, data anterior ou valor inválido: ausência não vira resolução', () => {
  const ok = reading([item('A', '2026-01', '1.00')]);
  assert.equal(compareDivergenceFollowUp({ original: ok, current: reading([], '2026-07-01', { truncated: true }) }).reason, 'not_comparable');
  assert.equal(compareDivergenceFollowUp({ original: ok, current: { ...reading([]), methodology: 'outra' } }).reason, 'not_comparable');
  assert.equal(compareDivergenceFollowUp({ original: ok, current: reading([], '2026-05-01') }).reason, 'current_before_original');
  assert.equal(compareDivergenceFollowUp({ original: reading([item('A', '2026-01', '1,00')]), current: ok }).reason, 'not_comparable');
  assert.equal(compareDivergenceFollowUp({}).reason, 'not_comparable');
});

test('mesma identidade em moedas ou meses diferentes não se confunde', () => {
  const original = reading([{ ...item('A', '2026-01', '5.00'), currency: 'USD' }]);
  const current = reading([item('A', '2026-01', '5.00')], '2026-07-01');
  const result = compareDivergenceFollowUp({ original, current });
  assert.deepEqual(result.items.map((row) => row.status).sort(), ['new_difference', 'no_longer_listed']);
});

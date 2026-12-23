import test from 'node:test';
import assert from 'node:assert/strict';
import { materialEventSummary } from '../../../lib/finance/material-event-summary.mjs';

test('ordena pela magnitude, preserva sinal e separa o que ficou abaixo do limite', () => {
  const out = materialEventSummary({ before: { annual_pct: '14.9000' }, after: { annual_pct: '13.6500', date: '2026-12-18' }, gaps: [{ facility_id: 'x' }],
    exposures: [{ name: 'A', delta_cents: '1200', material: false, horizon_months: 12 }, { name: 'B', delta_cents: '-9007199254740993001', material: true }, { name: 'C', delta_cents: '-250050', material: true, horizon_months: 24 }] });
  assert.deepEqual(out.exposures.map((e) => [e.name, e.delta, e.material]), [['C', '-2500.50', true], ['A', '12.00', false]], 'valor fora do formato não entra');
  assert.deepEqual([out.rate.before, out.material_total, out.not_calculated], ['14.9000', 1, 2]);
});

test('evidência ausente ou malformada não vira zero', () => {
  assert.equal(materialEventSummary({}), null);
  assert.equal(materialEventSummary(null), null);
  assert.equal(materialEventSummary({ before: { annual_pct: 'x' }, exposures: [{ delta_cents: null }] }), null);
});

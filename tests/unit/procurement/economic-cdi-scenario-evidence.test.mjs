import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCdiScenarioEvidence } from '../../../lib/finance/economic-cdi-scenario-evidence.mjs';

const run = (shock, facility = 'a') => ({
  scenario: { label: 'Cenário', shock_pp: shock },
  reading: {
    as_of: '2026-01-01', methodology: 'read', impact_methodology: 'impact', twin_methodology: 'snapshot',
    baseline: { window_from: '2025-12-01', window_to: '2026-01-01' }, coverage: { ratio_bps: 10000 },
    totals: { currency: 'BRL', baseline_installments: '100.00', delta_installments: '10.00' },
    exposures: { eligible: [{ facility_id: facility, outstanding: '90.00' }] },
    provenance: [{ facility_id: facility, contract_version: 1 }]
  }
});

test('choques sobre o mesmo contexto produzem diferença simulada; trocar uma operação invalida o delta', () => {
  const result = buildCdiScenarioEvidence([run('0'), run('1'), run('2', 'b')]);
  assert.equal(result.basis, 'simulated');
  assert.equal(result.alternatives[0].incremental_installments_brl, '10.00');
  assert.equal(result.alternatives[1].incremental_installments_brl, null);
});

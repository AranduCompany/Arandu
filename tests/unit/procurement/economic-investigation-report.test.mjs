import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInvestigationReport } from '../../../lib/finance/economic-investigation-report.mjs';

const inv = { state: 'consolidated', title: 'Exposição ao CDI', as_of: '2026-12-01', premises_version: 2, premises: { cdi_shock_bp: 100 }, consolidation: { ok: 1, steps: 2, results_digest: 'abc' } };
const steps = [
  { seq: 1, tool: 'get_di_exposures', premises_version: 1, status: 'ok', result: { blocks: [{ type: 'metrics', title: 'Antiga', basis: 'computed', items: [{ label: 'X', value: '9' }] }] } },
  { seq: 2, tool: 'get_di_exposures', premises_version: 2, status: 'ok', sources: [{ source_id: 's1', label: 'Contratos', basis: 'observed' }], result: { blocks: [{ type: 'metrics', title: 'Saldo atrelado ao CDI', basis: 'computed', items: [{ label: 'Saldo', value: 'R$ 1.000,00' }] }] } },
  { seq: 3, tool: 'get_fx_exposures', premises_version: 2, status: 'no_coverage', coverage_gaps: ['sem cotação USD/BRL'], result: { blocks: [] } }
];

test('relatório do CFO só sai de investigação consolidada', () => {
  assert.throws(() => buildInvestigationReport({ investigation: { ...inv, state: 'open' }, steps, label: 'Alfa' }));
});

test('usa só a versão vigente das premissas, mantém lacunas e não aprova missão', () => {
  const r = buildInvestigationReport({ investigation: inv, steps, label: 'Alfa' });
  assert.equal(r.kind, 'cfo');
  assert.match(r.markdown, /Saldo atrelado ao CDI/);
  assert.doesNotMatch(r.markdown, /Antiga/);
  assert.match(r.markdown, /sem cotação USD\/BRL/);
  assert.match(r.markdown, /cdi_shock_bp: 100 \(declarado\)/);
  assert.match(r.markdown, /1 etapas de versões anteriores/);
  assert.match(r.markdown, /não aprova missão/);
  assert.doesNotMatch(r.markdown, /undefined/);
  assert.match(r.csv, /Saldo atrelado ao CDI/);
});

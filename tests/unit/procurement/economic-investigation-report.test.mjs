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

test('várias execuções da mesma análise: leitura usa a última, sem repetir valores; histórico registra a divergência', () => {
  const b = (v) => ({ type: 'metrics', title: 'Saldo atrelado ao CDI', basis: 'computed', items: [{ label: 'Saldo', value: v }] });
  const base = { ...inv, premises_version: 1 };
  const runs = [
    { seq: 1, tool: 'get_di_exposures', args: {}, premises_version: 1, status: 'ok', result_hash: 'a'.repeat(64), result: { blocks: [b('R$ 1.000,00')] } },
    { seq: 2, tool: 'get_di_exposures', args: {}, premises_version: 1, status: 'ok', result_hash: 'b'.repeat(64), result: { blocks: [b('R$ 1.200,00')] } },
    { seq: 3, tool: 'compare_cdi_scenarios', args: { shocks_pp: ['1'] }, premises_version: 1, status: 'ok', result: { blocks: [{ type: 'metrics', title: 'Cenário +1', basis: 'simulated', items: [{ label: 'Impacto', value: 'R$ 10,00' }] }] } },
    { seq: 4, tool: 'compare_cdi_scenarios', args: { shocks_pp: ['2'] }, premises_version: 1, status: 'ok', result: { blocks: [{ type: 'metrics', title: 'Cenário +2', basis: 'simulated', items: [{ label: 'Impacto', value: 'R$ 20,00' }] }] } }
  ];
  const r = buildInvestigationReport({ investigation: base, steps: runs, label: 'Alfa' });
  assert.equal((r.markdown.match(/Saldo atrelado ao CDI/g) || []).length, 1);
  assert.doesNotMatch(r.markdown, /R\$ 1\.000,00/);
  assert.doesNotMatch(r.csv, /R\$ 1\.000,00/);
  assert.match(r.markdown, /R\$ 1\.200,00/);
  assert.match(r.markdown, /Cenário \+1[\s\S]*Cenário \+2/);
  assert.match(r.markdown, /Etapa 1 \(Exposições ao CDI\): substituída pela etapa 2; resultado diferente/);
  assert.match(r.csv, /substituída pela etapa 2/);
});

test('última execução sem dado prevalece: vira limitação, não reaproveita o valor anterior', () => {
  const runs = [
    { seq: 1, tool: 'get_di_exposures', args: {}, premises_version: 1, status: 'ok', result: { blocks: [{ type: 'metrics', title: 'Saldo', basis: 'computed', items: [{ label: 'Saldo', value: 'R$ 9,00' }] }] } },
    { seq: 2, tool: 'get_di_exposures', args: {}, premises_version: 1, status: 'no_coverage', coverage_gaps: ['fonte indisponível'], result: { blocks: [] } }
  ];
  const r = buildInvestigationReport({ investigation: { ...inv, premises_version: 1 }, steps: runs, label: 'Alfa' });
  assert.doesNotMatch(r.markdown, /R\$ 9,00/);
  assert.match(r.markdown, /fonte indisponível/);
});

test('mesma ferramenta com parâmetros diferentes: cada análise identificada pelos parâmetros', () => {
  const blk = (v) => ({ type: 'metrics', title: 'Impacto do choque', basis: 'simulated', items: [{ label: 'Impacto', value: v }] });
  const runs = [
    { seq: 1, tool: 'calculate_cdi_impact', args: { shock_pp: '1' }, premises_version: 1, status: 'ok', result: { blocks: [blk('R$ 10,00')] } },
    { seq: 2, tool: 'calculate_cdi_impact', args: { shock_pp: '2' }, premises_version: 1, status: 'ok', result: { blocks: [blk('R$ 20,00')] } }
  ];
  const r = buildInvestigationReport({ investigation: { ...inv, premises_version: 1 }, steps: runs, label: 'Alfa' });
  assert.match(r.markdown, /Impacto do choque \(etapa 1; parâmetros: shock_pp = 1\)/);
  assert.match(r.markdown, /Impacto do choque \(etapa 2; parâmetros: shock_pp = 2\)/);
  assert.match(r.csv, /parâmetros: shock_pp = 2/);
});

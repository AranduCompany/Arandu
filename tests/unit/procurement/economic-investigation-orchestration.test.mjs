import test from 'node:test';
import assert from 'node:assert/strict';
import { nextSteps } from '../../../lib/api/domains/finance-economic-investigations.mjs';

const H = 'a'.repeat(64);
const plan = (seq, version, steps) => ({ seq, tool: 'plan_investigation', status: 'ok', premises_version: version, premises_hash: H, coverage: 'complete',
  result: { data: { steps } } });
const planned = [
  { n: 1, tool: 'get_facilities', competence: 'Financial Analysis', why: 'Operações', ready: true, status: 'available', depends_on: [] },
  { n: 2, tool: 'get_debt_concentration', competence: 'Financial Analysis', why: 'Concentração', ready: true, status: 'available', depends_on: ['get_facilities'] }
];
const inv = { premises_version: 1 };
const step = (seq, tool, status, extra = {}) => ({ seq, tool, status, premises_version: 1, coverage: status === 'ok' ? 'complete' : 'no_data', coverage_gaps: [], args: {}, ...extra });

test('etapa sem cobertura não conta como concluída nem satisfaz a dependência', () => {
  const r = nextSteps(inv, [plan(1, 1, planned), step(2, 'get_facilities', 'no_coverage')]);
  const [a, b] = r.steps;
  assert.equal(a.done, false);
  assert.equal(a.outcome, 'no_coverage');
  assert.deepEqual(b.waiting_on, ['get_facilities']);
  assert.equal(r.sufficiency.complete, false);
});

test('resultado parcial é executado, mas não suficiente', () => {
  const r = nextSteps(inv, [plan(1, 1, planned), step(2, 'get_facilities', 'ok', { coverage: 'partial', coverage_gaps: ['x'] }), step(3, 'get_debt_concentration', 'ok')]);
  assert.equal(r.steps[0].done, true);
  assert.equal(r.steps[0].outcome, 'partial');
  assert.deepEqual(r.steps[1].waiting_on, []);
  // A dependência parcial não satisfaz integralmente: a concentração, completa por si, cai para parcial.
  assert.deepEqual(r.steps[1].partial_dependencies, ['get_facilities']);
  assert.equal(r.steps[1].outcome, 'partial');
  assert.equal(r.sufficiency.complete, false);
  assert.equal(r.sufficiency.partial, 2);
});

test('etapa de outra versão das premissas não conta e o plano antigo fica marcado', () => {
  const old = { ...step(2, 'get_facilities', 'ok'), premises_version: 1 };
  const r = nextSteps({ premises_version: 2 }, [plan(1, 1, planned), old]);
  assert.equal(r.plan_stale, true);
  assert.equal(r.steps[0].done, false);
  assert.equal(r.sufficiency.complete, false);
});

test('vale a última execução da ferramenta na versão vigente', () => {
  const r = nextSteps(inv, [plan(1, 1, planned), step(2, 'get_facilities', 'ok'), step(3, 'get_facilities', 'no_coverage'), step(4, 'get_debt_concentration', 'ok')]);
  assert.equal(r.steps[0].outcome, 'no_coverage');
  assert.equal(r.steps[0].latest_seq, 3);
  assert.deepEqual(r.steps[1].waiting_on, ['get_facilities']);
});

test('suficiente só quando todas as etapas executáveis têm resultado completo', () => {
  const r = nextSteps(inv, [plan(1, 1, planned), step(2, 'get_facilities', 'ok'), step(3, 'get_debt_concentration', 'ok')]);
  assert.equal(r.sufficiency.complete, true);
  assert.equal(r.sufficiency.with_result, 2);
});

test('relatório do CFO diz quando a investigação consolidada ainda não é suficiente', async () => {
  const { buildInvestigationReport } = await import('../../../lib/finance/economic-investigation-report.mjs');
  const steps = [plan(1, 1, planned), step(2, 'get_facilities', 'no_coverage')];
  const investigation = { state: 'consolidated', title: 'T', as_of: '2026-12-01', premises_version: 1, premises: {}, consolidation: { ok: 1, steps: 2, results_digest: 'd' } };
  const r = buildInvestigationReport({ investigation, steps, label: 'Alfa', next: nextSteps(investigation, steps) });
  assert.match(r.markdown, /Ainda não é suficiente para o objetivo: 0 de 2 etapas executáveis com resultado; 1 sem dado; 1 por executar/);
  assert.match(r.csv, /Ainda não é suficiente/);
});

test('identidade da análise: parâmetros diferentes são análises independentes; repetição com os mesmos parâmetros substitui', () => {
  const scen = [{ n: 1, tool: 'compare_cdi_scenarios', competence: 'S', why: 'Cenários', ready: true, status: 'needs_input', depends_on: [] }];
  const a = { shocks: ['1'] }, b = { shocks: ['2'] };
  const r = nextSteps(inv, [plan(1, 1, scen), step(2, 'compare_cdi_scenarios', 'ok', { args: a }), step(3, 'compare_cdi_scenarios', 'no_coverage', { args: b })]);
  assert.equal(r.steps[0].outcome, 'complete', 'cenário B sem dado não apaga o cenário A');
  assert.equal(r.steps[0].analyses, 2);
  const again = nextSteps(inv, [plan(1, 1, scen), step(2, 'compare_cdi_scenarios', 'ok', { args: a }), step(3, 'compare_cdi_scenarios', 'no_coverage', { args: { shocks: ['1'] } })]);
  assert.equal(again.steps[0].outcome, 'no_coverage', 'mesma análise repetida: vale a última');
});

test('etapa que espera hipótese da pessoa tem cobertura: falta o valor, não o dado', () => {
  const step = (tool, status, ready) => ({ n: 1, tool, competence: 'S', why: 'w', ready, status, depends_on: [] });
  const r = nextSteps(inv, [plan(1, 1, [step('compare_fx_scenarios', 'needs_input', true), step('compare_ipca_scenarios', 'no_coverage', false), step('compare_covenant_ebitda', 'blocked_by_dependency', true)])]);
  assert.deepEqual(r.steps.map((s) => [s.ready, s.needs_input]), [[true, true], [false, true], [false, true]]);
});

test('leitura independente continua executável mesmo com dependência pendente', () => {
  const r = nextSteps(inv, [plan(1, 1, planned)]);
  assert.equal(r.steps[1].ready, true);
  assert.deepEqual(r.steps[1].waiting_on, ['get_facilities']);
});

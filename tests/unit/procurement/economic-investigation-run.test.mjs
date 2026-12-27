import test from 'node:test';
import assert from 'node:assert/strict';
import { eligibleToRun, runProgressText } from '../../../lib/finance/economic-investigation-run.mjs';
import { nextSteps } from '../../../lib/api/domains/finance-economic-investigations.mjs';

const H = 'a'.repeat(64);
const plan = (version, steps) => ({ seq: 1, tool: 'plan_investigation', status: 'ok', premises_version: version, premises_hash: H, coverage: 'complete', result: { data: { steps } } });
const P = (n, tool, extra = {}) => ({ n, tool, competence: 'C', why: 'w', ready: true, status: 'available', depends_on: [], needs_input: [], ...extra });
const planned = [
  P(1, 'get_facilities'),
  P(2, 'get_debt_concentration', { depends_on: ['get_facilities'] }),
  P(3, 'compare_cdi_scenarios', { status: 'needs_input' }),
  P(4, 'get_payment_divergences', { ready: false, status: 'no_coverage' }),
  P(5, 'get_covenants', { depends_on: ['get_debt_concentration'] })
];
const inv = { premises_version: 1 };
const run = (seq, tool, status, extra = {}) => ({ seq, tool, status, premises_version: 1, coverage: status === 'ok' ? 'complete' : 'no_data', coverage_gaps: [], args: {}, ...extra });
const names = (steps) => steps.map((s) => s.tool);

test('só executa o que não precisa de valores, tem cobertura e cujas dependências têm resultado', () => {
  assert.deepEqual(names(eligibleToRun(nextSteps(inv, [plan(1, planned)]))), ['get_facilities']);
});

test('retomada parte do que falta; dependências transitivas liberam em ordem', () => {
  const after1 = nextSteps(inv, [plan(1, planned), run(2, 'get_facilities', 'ok')]);
  assert.deepEqual(names(eligibleToRun(after1)), ['get_debt_concentration']);
  const after2 = nextSteps(inv, [plan(1, planned), run(2, 'get_facilities', 'ok'), run(3, 'get_debt_concentration', 'ok')]);
  assert.deepEqual(names(eligibleToRun(after2)), ['get_covenants']);
});

test('não repete automaticamente etapa sem dado ou com erro; dependência sem dado segura a seguinte', () => {
  const r = nextSteps(inv, [plan(1, planned), run(2, 'get_facilities', 'no_coverage')]);
  assert.deepEqual(names(eligibleToRun(r)), []);
  const e = nextSteps(inv, [plan(1, planned), run(2, 'get_facilities', 'ok'), run(3, 'get_debt_concentration', 'error')]);
  assert.deepEqual(names(eligibleToRun(e)), []);
});

test('premissas alteradas: plano antigo não executa nada até planejar de novo', () => {
  assert.deepEqual(eligibleToRun(nextSteps({ premises_version: 2 }, [plan(1, planned)])), []);
});

test('progresso diz o que rodou e o que ficou para a pessoa', () => {
  assert.match(runProgressText({ done: 2, failed: 1, finished: true }), /parada na primeira falha: 2 etapas registradas; 1 não concluída./);
  assert.match(runProgressText({ done: 1, finished: true, stop: true }), /^Execução interrompida .*: 1 etapa registrada/);
});

test('progresso em andamento nomeia a análise', () => {
  assert.equal(runProgressText({ done: 1, currentLabel: 'Facilities' }), 'Executando: Facilities… 1 etapa registrada até agora.');
});

test('falha no meio: para, diz que recarregou e que nada foi repetido; interromper não promete desfazer', async () => {
  const { runProgressText } = await import('../../../lib/finance/economic-investigation-run.mjs');
  const failed = runProgressText({ done: 1, failed: 1, finished: true, failedLabel: 'Custos financeiros' });
  assert.match(failed, /parada na primeira falha \(Custos financeiros\)/);
  assert.match(failed, /recarregado do servidor e nenhuma etapa foi repetida automaticamente/);
  assert.match(runProgressText({ done: 0, finished: true, stop: true }), /a etapa já enviada, se houver, segue registrada/);
});

// ARA-31: "Serviço da dívida" parava pedindo "valores seus" para uma leitura que o plano já trazia pronta, sem formulário para abrir.
test('leitura que o plano já traz com os parâmetros roda sozinha e libera a que depende dela; hipótese continua da pessoa', () => {
  const steps = [P(1, 'get_debt_service_profile', { args: {} }), P(2, 'get_liquidity_commitments', { depends_on: [{ tool: 'get_debt_service_profile', args: {} }] }), P(3, 'get_market_observation', { args: { series_id: 432 } }),
    P(4, 'compare_cdi_scenarios', { args: { scenarios: [] } }), P(5, 'calculate_cdi_impact', { args: { shock_pp: 1 } })];
  const first = nextSteps(inv, [plan(1, steps)]);
  assert.deepEqual(eligibleToRun(first).map((s) => [s.tool, s.args]), [['get_debt_service_profile', {}], ['get_market_observation', { series_id: 432 }]]);
  assert.deepEqual(first.steps.map((s) => s.needs_input), [false, false, false, true, true]);
  assert.deepEqual(names(eligibleToRun(nextSteps(inv, [plan(1, steps), run(2, 'get_debt_service_profile', 'ok'), run(3, 'get_market_observation', 'ok', { args: { series_id: 432 } })]))), ['get_liquidity_commitments']);
  // Outra série não responde pela do plano. Plano antigo, sem a série, ainda pede a escolha.
  assert.deepEqual(names(eligibleToRun(nextSteps(inv, [plan(1, steps.slice(2, 3)), run(2, 'get_market_observation', 'ok', { args: { series_id: 1 } })]))), ['get_market_observation']);
  assert.equal(nextSteps(inv, [plan(1, [P(1, 'get_market_observation')])]).steps[0].needs_input, true);
});

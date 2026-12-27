import test from 'node:test';
import assert from 'node:assert/strict';
import { economicFirstSteps, economicFirstStepsProgress } from '../../../lib/finance/economic-first-steps.mjs';

const ENT = '00000000-0000-4000-8000-0000000000e1';
const twin = (exposures, calculable, diRows) => ({ exposures, summary: { di_rows: diRows, counts: { calculable_di_252: calculable } } });

test('empresa sem nada registrado: operação e investigação a fazer; passos de CDI não se aplicam', () => {
  const steps = economicFirstSteps({ entity: ENT, twin: twin([], 0, 0), investigations: [], briefing: { monitor: { enabled: false } } });
  assert.deepEqual(steps.map((s) => [s.key, s.state]), [['facility', 'todo'], ['investigation', 'todo']]);
  const progress = economicFirstStepsProgress(steps);
  assert.equal(progress.next.key, 'facility');
  // O registro começa na empresa que a pessoa está lendo.
  assert.equal(progress.next.path, `/finance/portfolio.html?acao=importar-dividas&entidade=${ENT}`);
  assert.equal(progress.complete, false);
});

test('leitura que falhou vira "não verificado", nunca feito nem a fazer', () => {
  const steps = economicFirstSteps({ entity: ENT });
  assert.ok(steps.every((s) => s.state === 'unknown'));
  assert.equal(steps.length, 4);
  assert.equal(economicFirstStepsProgress(steps).unknown, 4);
});

test('operação em CDI sem termos: o passo de termos aponta para o Twin da entidade', () => {
  const steps = economicFirstSteps({ entity: ENT, twin: twin([{ classification: 'candidate_incomplete' }], 0, 1), investigations: [], briefing: { monitor: { enabled: true } } });
  assert.deepEqual(steps.map((s) => [s.key, s.state]), [['facility', 'done'], ['calculable', 'todo'], ['monitor', 'done'], ['investigation', 'todo']]);
  assert.match(steps[2].path, /economic-impact\.html\?entidade=[0-9a-f-]+#monitoramento$/, 'abre na aba em que se ativa');
  assert.match(steps[2].detail, /Só um administrador pode ativar/);
  assert.equal(steps[1].path, `/finance/twin.html?entidade=${ENT}#cdi`);
});

test('operação em IPCA sem termos: o passo é o do IPCA, sem passo nem monitor de CDI', () => {
  const of = (calculable, total) => economicFirstSteps({ entity: ENT, twin: { ...twin([{ classification: 'outside_di' }], 0, 0), ipca: { coverage: { calculable, total } } }, investigations: [{}], briefing: { monitor: { enabled: false } } });
  assert.deepEqual(of(0, 1).map((s) => [s.key, s.state]), [['facility', 'done'], ['calculable_ipca', 'todo'], ['investigation', 'done']]);
  assert.equal(economicFirstStepsProgress(of(0, 1)).next.path, `/finance/twin.html?entidade=${ENT}#cdi`);
  assert.equal(economicFirstStepsProgress(of(1, 2)).complete, true);
  assert.deepEqual(of(0, 0).map((s) => s.key), ['facility', 'investigation'], 'só prefixado: nenhum passo de índice');
});

test('operação fora do recorte não conta como registrada', () => {
  const steps = economicFirstSteps({ entity: ENT, twin: twin([{ classification: 'out_of_scope' }], 0, 0), investigations: [{}], briefing: null });
  assert.equal(steps.find((s) => s.key === 'facility').state, 'todo');
});

test('tudo comprovado: completo', () => {
  const steps = economicFirstSteps({ entity: ENT, twin: twin([{ classification: 'calculable_di_252' }], 1, 1), investigations: [{}], briefing: { monitor: { enabled: true } } });
  assert.equal(economicFirstStepsProgress(steps).complete, true);
});

test('o próximo passo é um que a pessoa pode fazer; o do administrador aparece com quem faz', () => {
  const facts = { entity: ENT, twin: twin([{ classification: 'calculable_di_252' }], 1, 1), briefing: { monitor: { enabled: false } } };
  const next = (role, investigations) => economicFirstStepsProgress(economicFirstSteps({ ...facts, investigations, role }));
  assert.equal(next('admin', []).next.key, 'monitor');
  assert.deepEqual(next('admin', []).waiting, []);
  const analyst = next('analyst', []);
  assert.equal(analyst.next.key, 'investigation');
  assert.deepEqual(analyst.waiting.map((step) => [step.key, step.state, step.who]), [['monitor', 'todo', 'Administrador do grupo']]);
  // Só falta o do administrador: nada a fazer para quem analisa, e o bloco não se diz completo.
  const done = next('finance_manager', [{}]);
  assert.deepEqual([done.next, done.complete, done.waiting.length], [null, false, 1]);
  // Sem o papel conhecido, nenhum passo é atribuído a outra pessoa.
  assert.equal(next(null, []).next.key, 'monitor');
});

test('quem só lê vê o que falta com quem faz, sem link para um formulário que não abre', () => {
  const steps = economicFirstSteps({ entity: ENT, twin: twin([], 0, 0), investigations: [], briefing: null, role: 'viewer' });
  assert.deepEqual(steps.map((step) => step.who), Array(2).fill('Quem analisa, gerencia ou administra as finanças do grupo'));
  assert.equal(steps[0].path, `/finance/portfolio.html?entidade=${ENT}`);
  assert.equal(economicFirstStepsProgress(steps).next, null);
});

test('dívida que não foi lida: o passo é conferir na Carteira, e não importar de novo', () => {
  const [facility] = economicFirstSteps({ entity: ENT, twin: null, role: 'finance_manager' });
  assert.equal(facility.state, 'unknown');
  assert.equal(facility.path, `/finance/portfolio.html?entidade=${ENT}`);
});

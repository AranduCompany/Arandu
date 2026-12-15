import test from 'node:test';
import assert from 'node:assert/strict';
import { buildScenarioSteps } from '../../../lib/finance/economic-scenario-question.mjs';

// Formulário de cenários → etapas determinísticas de investigação: só hipóteses escritas pela pessoa, nenhum valor calculado.
test('CDI e IPCA vão juntos ao motor combinado; dólar vai ao motor cambial; sem total entre canais', () => {
  const r = buildScenarioSteps({ scenarios: [
    { label: 'Base', cdi_pct: '14,90', ipca_annual_pct: '4,5', fx_rate: '5,40' },
    { label: 'Estresse', cdi_pct: '16', ipca_annual_pct: '6', fx_rate: '6,10' }
  ] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.steps, [
    { tool: 'compare_multifactor_scenarios', args: { scenarios: [{ label: 'Base', cdi_pct: '14.9', ipca_annual_pct: '4.5' }, { label: 'Estresse', cdi_pct: '16', ipca_annual_pct: '6' }] } },
    { tool: 'compare_fx_scenarios', args: { scenarios: [{ label: 'Base', rate: '5.4' }, { label: 'Estresse', rate: '6.1' }] } }
  ]);
  assert.deepEqual(r.plan, {}, 'só hipóteses de CDI isoladas vão ao plano');
  assert.deepEqual(r.pending, []);
  assert.doesNotMatch(JSON.stringify(r), /total|delta|impact/i, 'nenhum resultado sai do cliente');
});

test('só CDI: as hipóteses vão ao plano e a etapa usa exatamente os mesmos argumentos', () => {
  const r = buildScenarioSteps({ scenarios: [{ label: 'Base', cdi_pct: '14,9' }, { label: 'Alta', cdi_pct: '16,5' }] });
  assert.deepEqual(r.plan, { cdi_scenarios: [{ label: 'Base', cdi_pct: '14.9' }, { label: 'Alta', cdi_pct: '16.5' }] });
  assert.deepEqual(r.steps, [{ tool: 'compare_cdi_scenarios', args: { scenarios: r.plan.cdi_scenarios } }]);
});

test('só IPCA vai ao motor de IPCA', () => {
  const r = buildScenarioSteps({ scenarios: [{ label: 'Base', ipca_annual_pct: '4' }, { label: 'Alta', ipca_annual_pct: '7' }] });
  assert.deepEqual(r.steps, [{ tool: 'compare_ipca_scenarios', args: { scenarios: [{ label: 'Base', ipca_annual_pct: '4' }, { label: 'Alta', ipca_annual_pct: '7' }] } }]);
});

test('EBITDA fica pendente: sem fórmula do covenant, nada é presumido', () => {
  const r = buildScenarioSteps({ scenarios: [{ label: 'Base', ebitda_shock_pct: '0' }, { label: 'Queda', ebitda_shock_pct: '-20' }] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.steps, []);
  assert.deepEqual(r.pending, ['compare_covenant_ebitda']);
});

test('fator declarado só em parte dos cenários, vazio ou fora do intervalo é recusado, nunca preenchido', () => {
  assert.match(buildScenarioSteps({ scenarios: [{ label: 'A', cdi_pct: '14' }, { label: 'B', ipca_annual_pct: '5' }] }).errors.join(' '), /declare em todos os cenários/);
  assert.match(buildScenarioSteps({ scenarios: [{ label: 'A', cdi_pct: '14' }] }).errors.join(' '), /ao menos dois cenários/);
  assert.match(buildScenarioSteps({ scenarios: [{ label: 'A', cdi_pct: '0' }, { label: 'B', cdi_pct: '15' }] }).errors.join(' '), /maior que zero/);
  assert.match(buildScenarioSteps({ scenarios: [{ label: 'A', cdi_pct: 'abc' }, { label: 'B', cdi_pct: '15' }] }).errors.join(' '), /ilegível/);
  assert.match(buildScenarioSteps({ scenarios: [{ label: 'A' }, { label: 'B', cdi_pct: '15' }] }).errors.join(' '), /ao menos um fator/);
});

test('rótulo vira texto seguro para o motor; sem rótulo, o servidor recebe um nome neutro', () => {
  const r = buildScenarioSteps({ scenarios: [{ label: '<b>Base</b>\n', cdi_pct: '14' }, { cdi_pct: '15' }] });
  assert.deepEqual(r.steps[0].args.scenarios.map((s) => s.label), ['bBase/b', 'Cenário 2']);
});

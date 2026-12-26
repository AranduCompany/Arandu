import test from 'node:test';
import assert from 'node:assert/strict';
import { nextSteps } from '../../../lib/api/domains/finance-economic-investigations.mjs';
const p = (tool, depends_on = []) => ({ tool, ready: true, status: 'available', depends_on });
const plan = { seq: 1, tool: 'plan_investigation', status: 'ok', premises_version: 1, result: { data: { steps: [p('get_facilities'), p('get_debt_concentration', ['get_facilities']), p('get_covenants', ['get_debt_concentration'])] } } };
const run = (seq, tool, status, args = {}) => ({ seq, tool, status, args, premises_version: 1, coverage: 'complete', coverage_gaps: [] });
test('dependência sem cobertura também invalida a suficiência transitiva', () => {
  const r = nextSteps({premises_version:1}, [plan, run(2, 'get_facilities', 'no_coverage'), run(3, 'get_debt_concentration', 'ok'), run(4, 'get_covenants', 'ok')]);
  assert.notEqual(r.steps[1].outcome, 'complete');
  assert.notEqual(r.steps[2].outcome, 'complete');
  assert.equal(r.sufficiency.complete, false);
});
test('dependência parcial propaga a limitação por toda a cadeia', () => {
  const a = { ...run(2, 'get_facilities', 'ok'), coverage: 'partial', coverage_gaps: ['saldo ausente'] };
  const r = nextSteps({premises_version:1}, [plan, a, run(3, 'get_debt_concentration', 'ok'), run(4, 'get_covenants', 'ok')]);
  assert.deepEqual(r.steps.map(s => s.outcome), ['partial', 'partial', 'partial']);
  assert.equal(r.sufficiency.complete, false);
});
test('dívida no nível do grupo é aviso de escopo: a etapa da empresa continua completa, e uma lacuna dela junto do aviso ainda conta', () => {
  const above = '1 operação no nível do grupo, sem uma empresa específica, fica fora desta leitura: R$ 6.000.000,00 de saldo.';
  const outcome = (gaps) => nextSteps({ premises_version: 1 }, [plan, { ...run(2, 'get_facilities', 'ok'), coverage_gaps: gaps }, run(3, 'get_debt_concentration', 'ok'), run(4, 'get_covenants', 'ok')]).steps.map((s) => s.outcome);
  assert.deepEqual(outcome([above]), ['complete', 'complete', 'complete']);
  assert.deepEqual(outcome(['saldo ausente', above]), ['partial', 'partial', 'partial']);
});
test('ciclo de dependências não comprova suficiência', () => {
  const cyclic = { ...plan, result: { data: { steps: [p('get_facilities', ['get_debt_concentration']), p('get_debt_concentration', ['get_facilities'])] } } };
  const r = nextSteps({premises_version:1}, [cyclic, run(2, 'get_facilities', 'ok'), run(3, 'get_debt_concentration', 'ok')]);
  assert.equal(r.sufficiency.complete, false);
});

test('dependência ausente do plano não desaparece da suficiência', () => {
  const incomplete = { ...plan, result: { data: { steps: [p('get_covenants', ['get_facilities'])] } } };
  const r = nextSteps({ premises_version: 1 }, [incomplete, run(2, 'get_covenants', 'ok')]);
  assert.deepEqual(r.steps[0].waiting_on, ['get_facilities']);
  assert.equal(r.sufficiency.complete, false);
});

test('uma hipótese diferente não satisfaz o plano nem encobre uma reexecução malsucedida', () => {
  const tool = 'compare_cdi_scenarios';
  const args = { scenarios: [{ shock_pp: '2', label: 'Alta' }] };
  const specific = { ...plan, result: { data: { steps: [{ ...p(tool), args }] } } };
  const wrong = run(2, tool, 'ok', { scenarios: [{ shock_pp: '1', label: 'Alta' }] });
  const exact = run(3, tool, 'ok', { scenarios: [{ label: 'Alta', shock_pp: '2' }] });
  const check = (...steps) => nextSteps({ premises_version: 1 }, [specific, ...steps]).steps[0].outcome;
  assert.equal(check(wrong), 'pending');
  assert.equal(check(wrong, exact), 'complete');
  assert.equal(check(wrong, exact, run(4, tool, 'error', args)), 'error');
});

test('resultado de outro corte, entidade ou versão não satisfaz a hipótese do plano', () => {
  const scope = { premises_version: 1, organization_id: 'org', legal_entity_id: 'entity', as_of: '2026-10-01' };
  const tool = 'compare_cdi_scenarios';
  const args = { scenarios: [{ label: 'Base', shock_pp: '0' }, { label: 'Alta', shock_pp: '2' }] };
  const specific = { ...plan, ...scope, result: { data: { steps: [{ ...p(tool), args }] } } };
  const exact = { ...run(2, tool, 'ok', args), ...scope };
  for (const mismatch of [{ as_of: '2026-10-02' }, { legal_entity_id: 'other' }, { organization_id: 'other' }, { premises_version: 2 }]) {
    const result = nextSteps(scope, [specific, { ...exact, ...mismatch }]);
    assert.equal(result.steps[0].outcome, 'pending');
  }
  assert.equal(nextSteps(scope, [specific, exact]).steps[0].outcome, 'complete');
});

test('pagamentos de uma operação não satisfazem o plano de pagamentos da carteira', () => {
  const tool = 'get_realized_payments';
  const specific = { ...plan, result: { data: { steps: [p(tool)] } } };
  const filtered = run(2, tool, 'ok', { operation: 'Operação sintética' });
  assert.equal(nextSteps({ premises_version: 1 }, [specific, filtered]).steps[0].outcome, 'pending');
  const portfolio = run(3, tool, 'ok');
  assert.equal(nextSteps({ premises_version: 1 }, [specific, filtered, portfolio]).steps[0].latest_seq, 3);
});

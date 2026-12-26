import test from 'node:test';
import assert from 'node:assert/strict';
import { compareInvestigationSteps } from '../../../lib/finance/economic-investigation-comparison.mjs';
import { groupLevelText } from '../../../lib/finance/group-level-debt.mjs';

const side = (total = '100.00') => ({ investigation: { organization_id: 'o', legal_entity_id: 'e', title: 'Análise', as_of: '2026-01-01', version: 2, premises_version: 1 }, step: { tool: 'get_financial_costs', args: {months: 12}, seq: 1, status: 'ok', premises_version: 1, premises_hash: 'p', coverage: 'observed_fees_only', coverage_gaps: [], methodologies: ['financial-cost-observed-v1'], sources: [], result_hash: 'hash', result: {data: { methodology: 'financial-cost-observed-v1', portfolio_hash: 'a'.repeat(64), window: { from: '2025-02-01', to: '2026-01-01' }, by_currency: [{currency: 'BRL', nature: 'observed_fee', total, verified_total: total, unverified_total: '0.00'}]}} } });
test('compara valores estruturados com precisão decimal, inclusive iguais', () => {
  assert.equal(compareInvestigationSteps(side(), side('110.50')).metrics[0].difference, '10.50');
  assert.equal(compareInvestigationSteps(side(), side()).metrics[0].difference, '0.00');
});
test('recusa incompatibilidades econômicas e resultados obsoletos', () => {
  for (const mutate of [
    x => x.investigation.organization_id = 'other', x => x.investigation.legal_entity_id = 'other',
    x => x.step.args.months = 3, x => x.step.premises_hash = 'changed', x => x.investigation.premises_version = 2,
    x => x.step.result.data.methodology = 'other', x => x.step.coverage = 'partial', x => x.step.status = 'no_coverage',
    x => x.step.result.data.by_currency[0].currency = 'USD', x => x.step.result.data.by_currency[0].nature = 'stock',
    x => x.step.result.data.window.from = '2025-03-01', x => x.step.result.data.by_currency = []
  ]) { const x = side(); mutate(x); const r = compareInvestigationSteps(side(), x); assert.equal(r.comparable, false); assert.deepEqual(r.metrics, []); }
});
test('identidade usa parâmetros canônicos, sem misturar análises da mesma ferramenta', () => {
  const a = side(), b = side(); a.step.args = { months: 12, x: 1 }; b.step.args = { x: 1, months: 12 };
  assert.equal(compareInvestigationSteps(a, b).comparable, true); b.step.args.months = 6;
  assert.equal(compareInvestigationSteps(a, b).comparable, false);
});

test('coberturas igualmente desconhecidas ou incompletas não são equivalentes', () => {
  for (const coverage of [undefined, null, 'unknown', 'incomplete', 'observed_fees_only']) {
    const a = side(), b = side();
    for (const x of [a, b]) {
      x.step.coverage = coverage;
      if (coverage === 'observed_fees_only') x.step.coverage_gaps = ['Registros de tarifas incompletos'];
    }
    assert.equal(compareInvestigationSteps(a, b).comparable, false, String(coverage));
  }
});

test('a mesma quantidade de registros não comprova a mesma composição', () => {
  const a = side(), b = side();
  b.step.result.data.portfolio_hash = 'b'.repeat(64);
  assert.equal(compareInvestigationSteps(a, b).comparable, false);
  delete b.step.result.data.portfolio_hash;
  assert.equal(compareInvestigationSteps(a, b).comparable, false);
});

test('dívida no nível do grupo é aviso de escopo: não impede comparar a concentração, e lacuna do cálculo continua impedindo', () => {
  const debt = (outstanding, gaps) => {
    const x = side();
    x.step = { ...x.step, tool: 'get_debt_concentration', coverage: 'registered_balances_only', coverage_gaps: gaps, methodologies: ['debt-concentration-v1'],
      result: { data: { methodology: 'debt-concentration-v1', portfolio_hash: 'a'.repeat(64), skipped: { unknown_balance: 0 }, by_currency: [{ currency: 'BRL', outstanding }] } } };
    return x;
  };
  const above = (operations, outstanding) => groupLevelText({ operations, without_balance: 0, totals: [{ currency: 'BRL', outstanding }] });
  // Etapa antiga sem o aviso, etapa nova com ele, e o saldo do grupo mudando no meio.
  for (const [before, after] of [[[], [above(1, '6000000.00')]], [[above(1, '6000000.00')], [above(2, '7000000.00')]]]) {
    const result = compareInvestigationSteps(debt('100.00', before), debt('90.00', after));
    assert.deepEqual([result.comparable, result.metrics[0]?.difference], [true, '-10.00'], JSON.stringify(result.reasons));
  }
  const missing = '1 facility(ies) sem saldo conhecido no corte ficaram fora';
  assert.equal(compareInvestigationSteps(debt('100.00', [missing]), debt('90.00', [missing, above(1, '6000000.00')])).comparable, false);
});

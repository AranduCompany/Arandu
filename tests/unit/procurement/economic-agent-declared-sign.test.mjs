import test from 'node:test';
import assert from 'node:assert/strict';
import { economicAgentTools, numbersDeclaredBy, declaredContext } from '../../../lib/api/domains/finance-economic-agent.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

test('hipóteses numéricas preservam sinal e formatos brasileiros', () => {
  assert.deepEqual(numbersDeclaredBy(['-2,5 e +3,5; -1.234,56']), [-2.5, 3.5, -1234.56]);
  assert.deepEqual(numbersDeclaredBy(['1.234,56 e 12.5']), [1234.56, 12.5, 12.5]);
  // Quatro casas não são milhar; "5.125" em texto continua sendo cinco mil.
  assert.deepEqual([...new Set(numbersDeclaredBy(['12.6825 e 5.125 e 1.234.567 e 12,6825']))], [12.6825, 5125, 1234567]);
});

test('cenários IPCA e multifatoriais recusam hipótese com sinal invertido antes da leitura', async () => {
  for (const [written, value] of [['2', '-2'], ['-2', '2']]) {
    h.reset();
    h.installFetch();
    const tools = economicAgentTools({ token: 'user-jwt', organizationId: h.ORG, entityId: h.ENT,
      entityLabel: 'Sintética', asOf: h.TODAY, declared: declaredContext(), userTexts: [written] });
    for (const [name, scenarios] of [
      ['compare_ipca_scenarios', [{ label: 'Base', ipca_annual_pct: '0' }, { label: 'Alternativa', ipca_annual_pct: value }]],
      ['compare_multifactor_scenarios', [{ label: 'Base', shock_pp: '0' }, { label: 'Alternativa', shock_pp: value }]]
    ]) {
      const result = await tools[name].execute({ scenarios });
      assert.equal(result.error, 'assumption_not_declared', `${name}: ${written} não autoriza ${value}`);
      assert.equal(h.state.sent.length, 0, 'não lê dados antes de validar a hipótese');
    }
  }
});

test('valor negativo declarado não é aceito como custo positivo de refinanciamento', async () => {
  h.reset();
  const tools = economicAgentTools({ token: 'user-jwt', organizationId: h.ORG, entityId: h.ENT,
    entityLabel: 'Sintética', asOf: h.TODAY, declared: declaredContext(), userTexts: ['-100000, 1, 12, 2, 24'] });
  const result = await tools.compare_refinancing_alternative.execute({ current: { balance_brl: 100000, monthly_rate_pct: 1, remaining_months: 12, system: 'price' },
    alternative: { monthly_rate_pct: 2, term_months: 24, system: 'price' } });
  assert.equal(result.error, 'assumption_not_declared');
});

test('sinal negativo declarado é aceito como premissa de IPCA', async () => {
  h.reset();
  h.installFetch();
  process.env.SUPABASE_URL = 'https://supabase.example.invalid';
  process.env.SUPABASE_ANON_KEY = 'test-anon-key';
  const tools = economicAgentTools({ token: 'user-jwt', organizationId: h.ORG, entityId: h.ENT,
    entityLabel: 'Sintética', asOf: h.TODAY, declared: declaredContext(), userTexts: ['IPCA de -2%'] });
  const result = await tools.compare_ipca_scenarios.execute({ scenarios: [
    { label: 'Base', ipca_annual_pct: '0' }, { label: 'Deflação', ipca_annual_pct: '-2' }
  ] });
  assert.equal(result.error, 'no_ipca_exposure');
});

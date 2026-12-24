import test from 'node:test';
import assert from 'node:assert/strict';
import { PARAM_FORMS, buildArgs, parseDecimal } from '../../../lib/finance/economic-investigation-params.mjs';
import { economicAgentTools, declaredContext } from '../../../lib/api/domains/finance-economic-agent.mjs';
import { INVESTIGATION_TOOLS } from '../../../lib/api/domains/finance-economic-investigations.mjs';

const tools = economicAgentTools({ token: 'x', organizationId: '00000000-0000-4000-8000-000000000001', entityId: '00000000-0000-4000-8000-000000000002', entityLabel: 'E', asOf: '2026-12-01', declared: declaredContext(), userTexts: [] });

test('todo formulário corresponde a uma ferramenta do catálogo das investigações', () => {
  const all = [...INVESTIGATION_TOOLS.reads, ...INVESTIGATION_TOOLS.scenarios];
  for (const tool of Object.keys(PARAM_FORMS)) assert.ok(all.includes(tool), tool);
});

test('argumentos montados passam no esquema real da ferramenta', () => {
  const cases = {
    calculate_cdi_impact: { shock_pp: '1' },
    get_market_observation: { series_id: '432' },
    trace_economic_impact: { indicator: 'fx' },
    compare_cdi_scenarios: { rows: [{ label: 'Base', shock_pp: '0' }, { label: 'Alta', cdi_pct: '15' }] },
    compare_ipca_scenarios: { rows: [{ label: 'Base', ipca_annual_pct: '4,5' }, { label: 'Alta', ipca_annual_pct: '7' }] },
    compare_fx_scenarios: { rows: [{ label: 'Dólar a 6', rate: '6,00' }] },
    compare_multifactor_scenarios: { rows: [{ label: 'A', shock_pp: '1', ipca_annual_pct: '5' }, { label: 'B', shock_pp: '2', ipca_annual_pct: '6' }] },
    compare_covenant_ebitda: { covenant_title: 'Dívida líquida / EBITDA', form: 'denominator_over_ebitda', ebitda_brl: '1.000.000,00', denominator_brl: '2500000', shocks_pct: '-10; -20' },
    project_liquidity_position: { horizon_months: '12', cash_brl: '1.000.000,00', cash_source: 'Saldo dos bancos', inflow_monthly_brl: '400.000', inflow_source: 'Orçamento aprovado', outflow_source: 'Tesouraria conferiu', cdi_shock_pp: '2' },
    compare_refinancing_alternative: { 'current.balance_brl': '100.000', 'current.monthly_rate_pct': '2', 'current.remaining_months': '12', 'current.system': 'price',
      'alternative.monthly_rate_pct': '1,5', 'alternative.term_months': '12', 'alternative.system': 'price', 'alternative.upfront_costs_brl': '1000' }
  };
  for (const [tool, values] of Object.entries(cases)) {
    const built = buildArgs(tool, values);
    assert.ok(built.args, `${tool}: ${JSON.stringify(built.errors)}`);
    assert.ok(tools[tool].schema.validate(built.args)?.success, `${tool}: ${JSON.stringify(built.args)}`);
  }
});

test('obrigatórios ausentes e números inválidos são apontados; ausência não vira zero', () => {
  assert.deepEqual(buildArgs('calculate_cdi_impact', {}).errors, ['Falta: Choque no CDI.']);
  assert.match(buildArgs('compare_cdi_scenarios', { rows: [{ label: 'Só um', shock_pp: '1' }] }).errors[0], /ao menos 2/);
  assert.match(buildArgs('compare_cdi_scenarios', { rows: [{ label: 'A' }, { label: 'B', shock_pp: '1' }] }).errors.join(), /Cenário 1: informe Choque ou nível do CDI/);
  const refi = buildArgs('compare_refinancing_alternative', { 'current.balance_brl': '100', 'current.monthly_rate_pct': '2', 'current.remaining_months': '12', 'current.system': 'price', 'alternative.monthly_rate_pct': '1', 'alternative.term_months': '12', 'alternative.system': 'sac' });
  assert.equal(refi.args.alternative.upfront_costs_brl, undefined);
  assert.equal(refi.args.settlement_fee_brl, undefined);
  assert.deepEqual(buildArgs('project_liquidity_position', { cash_brl: '100' }).errors, ['Caixa na data de corte: informe também a fonte.']);
  assert.match(buildArgs('project_liquidity_position', { cash_brl: '100', cash_source: 'banco' }).errors[0], /ao menos 10 letras/);
  assert.deepEqual(buildArgs('project_liquidity_position', {}).args, {});
  assert.ok(Number.isNaN(parseDecimal('abc')));
  assert.equal(parseDecimal('1.234,56'), 1234.56);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { translateFx, parseRate, parseShockPct, FX_METHODOLOGY, FX_NO_BASELINE_GAP } from '../../../lib/finance/fx-translation.mjs';

const base = { rate: '5.000000', date: '2026-12-10' };
const usd = (o = {}) => ({ facility_id: 'f-usd', name: 'Trade finance USD', institution: 'Banco Um', currency: 'USD', outstanding: '1000000.00', status: 'available', reasons: [],
  cashflows: [{ due_on: '2027-01-15', principal: 250000 }, { due_on: '2027-03-15', principal: 250000 }, { due_on: '2028-06-15', principal: 500000 }], ...o });
const run = (over = {}) => translateFx({ asOf: '2026-12-14', horizonMonths: 12, baseline: base, exposures: [usd()], scenarios: [{ label: 'Dólar 6,00', rate: '6.000000' }], ...over });

test('referência independente: tradução do saldo e do principal no horizonte, em naturezas separadas', () => {
  const r = run();
  assert.equal(r.ok, true);
  assert.equal(r.methodology, FX_METHODOLOGY);
  const [b, s] = r.scenarios;
  // 1.000.000,00 USD × 5 = 5.000.000,00 BRL; × 6 = 6.000.000,00 BRL
  assert.deepEqual(b.balance_translation, { brl: '5000000.00', delta_vs_base_brl: '0.00', operations: 1, operations_without_value: 0 });
  assert.deepEqual(s.balance_translation, { brl: '6000000.00', delta_vs_base_brl: '1000000.00', operations: 1, operations_without_value: 0 });
  // horizonte de 12 meses a partir de 14/12/2026 = até 14/12/2027: só as duas primeiras parcelas (500.000 USD)
  assert.equal(r.operations[0].horizon_principal_usd, '500000.00');
  assert.deepEqual(s.principal_cash_translation, { brl: '3000000.00', delta_vs_base_brl: '500000.00', operations: 1, operations_without_value: 0 });
  assert.equal(r.horizon_end, '2027-12-14');
  // naturezas nunca combinadas
  const text = JSON.stringify(s);
  assert.ok(!/total_combined|combined|grand_total/.test(text));
});

test('choque percentual sobre a taxa observada e arredondamento meio-para-cima por conversão', () => {
  const r = run({ scenarios: [{ label: 'Alta 10%', shock_pct: '10' }, { label: 'Queda 12,5%', shock_pct: '-12.5' }], exposures: [usd({ outstanding: '0.01', cashflows: [] })] });
  assert.equal(r.scenarios[1].rate_brl_per_usd, '5.500000');
  assert.equal(r.scenarios[2].rate_brl_per_usd, '4.375000');
  // 1 centavo × 5,00 = 5 centavos; × 5,50 = 5,5 → 6; × 4,375 = 4,375 → 4
  assert.equal(r.scenarios[0].balance_translation.brl, '0.05');
  assert.equal(r.scenarios[1].balance_translation.brl, '0.06');
  assert.equal(r.scenarios[2].balance_translation.brl, '0.04');
});

test('ausência nunca vira zero: saldo ausente, cronograma indisponível, sem principal no horizonte', () => {
  const r = run({ exposures: [usd({ facility_id: 'a', name: 'Sem saldo', outstanding: null, status: 'unavailable', reasons: ['balance_missing_or_invalid'] }),
    usd({ facility_id: 'b', name: 'Sem cronograma', status: 'unavailable', reasons: ['future_schedule_missing'], cashflows: [] }),
    usd({ facility_id: 'c', name: 'Só longo prazo', cashflows: [{ due_on: '2029-01-15', principal: 1000 }] })] });
  const ops = Object.fromEntries(r.operations.map((o) => [o.operation, o]));
  assert.equal(ops['Sem saldo'].outstanding_usd, null);
  assert.equal(ops['Sem saldo'].balance_status, 'balance_missing');
  assert.equal(ops['Sem cronograma'].horizon_principal_usd, null);
  assert.equal(ops['Sem cronograma'].schedule_status, 'schedule_unavailable');
  assert.deepEqual(ops['Sem cronograma'].schedule_reasons, ['future_schedule_missing']);
  assert.equal(ops['Só longo prazo'].schedule_status, 'no_principal_in_horizon');
  assert.equal(ops['Só longo prazo'].horizon_principal_usd, '0.00');
  const sc = r.scenarios[1];
  assert.equal(sc.balance_translation.operations, 2);
  assert.equal(sc.balance_translation.operations_without_value, 1);
  assert.equal(sc.principal_cash_translation.operations, 1, 'só a operação com cronograma utilizável entra');
  assert.ok(r.gaps.some((g) => /saldo em USD ausente/.test(g)) && r.gaps.some((g) => /cronograma/.test(g)));
});

test('moedas: BRL fora do escopo, outra moeda estrangeira declarada sem fonte, nunca convertida', () => {
  const r = run({ exposures: [usd(), { facility_id: 'e', name: 'Euro', currency: 'EUR', outstanding: '1000.00' }, { facility_id: 'r', name: 'Reais', currency: 'BRL', outstanding: '9999.00' }] });
  assert.equal(r.operations.length, 1);
  assert.deepEqual(r.unsupported, [{ operation: 'Euro', currency: 'EUR', reason: 'unsupported_currency' }]);
  assert.ok(r.gaps.some((g) => /diferente de USD/.test(g)));
  assert.ok(r.limitations.includes('juros_em_moeda_estrangeira_nao_modelados') && r.limitations.includes('hedge_e_derivativos_nao_modelados'));
});

test('entradas inválidas e fora dos limites são recusadas, nunca aproximadas', () => {
  assert.equal(translateFx({ asOf: '2026-12-14', baseline: null, exposures: [], scenarios: [] }).reason, 'baseline_unavailable');
  assert.equal(run({ baseline: { rate: '5.0', date: '2026-12-20' } }).reason, 'baseline_date_invalid');
  assert.equal(run({ baseline: { rate: '0.5', date: '2026-12-10' } }).reason, 'baseline_unavailable');
  assert.equal(run({ horizonMonths: 0 }).reason, 'invalid_horizon');
  assert.equal(run({ scenarios: [{ label: 'x', rate: '6', shock_pct: '10' }] }).reason, 'scenario_needs_rate_or_shock');
  assert.equal(run({ scenarios: [{ label: 'x' }] }).reason, 'scenario_needs_rate_or_shock');
  assert.equal(run({ scenarios: [{ label: 'x', rate: '25' }] }).reason, 'invalid_scenario_rate');
  assert.equal(run({ scenarios: [{ label: 'x', rate: '5,5' }] }).reason, 'invalid_scenario_rate');
  assert.equal(run({ scenarios: [{ label: 'x', shock_pct: '150' }] }).reason, 'invalid_scenario_shock');
  assert.equal(run({ scenarios: [{ label: 'x', shock_pct: '-60' }] }).reason, 'invalid_scenario_shock');
  assert.equal(parseRate('5.1234567'), null);
  assert.equal(parseRate('5.123456'), 5123456n);
  assert.equal(parseShockPct('-0.5'), -50n);
  assert.equal(parseShockPct('abc'), null);
});

test('determinístico e sem efeito colateral nas entradas', () => {
  const exposures = [usd(), usd({ facility_id: 'g', name: 'Outra' })];
  const before = JSON.stringify(exposures);
  assert.deepEqual(run({ exposures }), run({ exposures }));
  assert.equal(JSON.stringify(exposures), before);
});

test('sem taxa oficial: nível absoluto converte sem variação; choque percentual e lista vazia são recusados', () => {
  const r = run({ baseline: null, scenarios: [{ label: 'Dólar 6,00', rate: '6.00' }, { label: 'Dólar 7,00', rate: '7' }] });
  assert.equal(r.ok, true);
  assert.equal(r.baseline, null);
  assert.deepEqual(r.scenarios.map((s) => [s.label, s.kind, s.rate_brl_per_usd]), [['Base', 'baseline_unavailable', null], ['Dólar 6,00', 'absolute_rate', '6.000000'], ['Dólar 7,00', 'absolute_rate', '7.000000']]);
  assert.equal(r.scenarios[0].balance_translation, null, 'a base sem taxa não vira zero nem herda a primeira hipótese');
  const read = run({ scenarios: [{ label: 'Dólar 6,00', rate: '6.00' }] }).scenarios[1];
  for (const key of ['balance_translation', 'principal_cash_translation']) {
    assert.equal(r.scenarios[1][key].brl, read[key].brl, 'mesma conversão com ou sem a taxa oficial');
    assert.equal(r.scenarios[1][key].delta_vs_base_brl, null);
    assert.equal(r.scenarios[1].by_operation[0][key].delta_vs_base_brl, null);
  }
  assert.ok(r.gaps.includes(FX_NO_BASELINE_GAP));
  assert.ok(!run().gaps.includes(FX_NO_BASELINE_GAP));
  for (const scenarios of [[], [{ label: 'x', shock_pct: '10' }], [{ label: 'x', rate: '6' }, { label: 'y', shock_pct: '10' }]]) assert.equal(run({ baseline: null, scenarios }).reason, 'baseline_unavailable');
  assert.equal(run({ baseline: null, scenarios: [{ label: 'x', rate: '25' }] }).reason, 'invalid_scenario_rate');
});

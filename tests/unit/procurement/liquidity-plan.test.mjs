import test from 'node:test';
import assert from 'node:assert/strict';
import { eventRows, liquidityPlan, missingTasks, planArgs, planMonths } from '../../../lib/finance/liquidity-plan.mjs';
import { liquidityPosition } from '../../../lib/finance/liquidity-position.mjs';
import { formFrom, latestScenarioSteps } from '../../../lib/finance/saved-scenarios.mjs';

const channels = {
  asOf: '2026-12-14', horizonMonths: 3, active: [{ id: 'c', name: 'Op prefixada', currency: 'BRL' }],
  cdi: { facility_ids: [], periods: [] }, ipca: { facility_ids: [], periods: [] },
  declared: [{ facility_id: 'c', currency: 'BRL', status: 'available', cashflows: [{ due_on: '2027-01-15', principal: 700, principal_cents: 70000 }, { due_on: '2027-02-15', principal: 100, principal_cents: 10000 }] }]
};
const premises = { cash: { amount: '500.00', source: 'Saldo dos bancos' }, inflow: { amount: '200.00', source: 'Orçamento aprovado' }, outflows: { source: 'Tesouraria conferiu' }, otherInterestMonthly: '10.00' };
const data = (input) => { const r = liquidityPosition(input); return { as_of: input.asOf, horizon_months: input.horizonMonths, known_total: r.known_total, months: r.months, position: r.position, events: input.events ?? [], coverage: r.coverage }; };

test('sem premissas o plano é o calendário da dívida, com o que falta dito como tarefa', () => {
  const plan = liquidityPlan(data(channels));
  assert.equal(plan.status, 'calendar');
  assert.equal(plan.base, null);
  assert.deepEqual(plan.peak, { month: '2027-01', amount: '700.00', same: 0 });
  assert.deepEqual(plan.months.map((m) => m.balance), [null, null, null], 'saldo ausente não vira zero');
  assert.equal(plan.months[0].inflow, null);
  const text = plan.missing.flatMap((reason) => missingTasks(reason, plan.coverage));
  assert.ok(text.includes('o caixa na data de corte, com a fonte'), text.join(' | '));
  assert.ok(text.includes('os juros por mês de Op prefixada'), text.join(' | '));
});

test('com premissas: menor saldo, quanto falta para o mínimo e entrada só a partir do mês seguinte', () => {
  const events = [{ month: '2027-02', inflow: null, outflow: '50.00', label: 'Imposto anual' }];
  const plan = liquidityPlan(data({ ...channels, ...premises, minimumCash: '100.00', events }));
  // dez: 500 − 10 = 490 · jan: 490 + 200 − 710 = −20 · fev: −20 + 200 − 50 − 110 = 20
  assert.deepEqual(plan.months.map((m) => m.balance), ['490.00', '-20.00', '20.00']);
  assert.deepEqual(plan.months.map((m) => m.inflow), [null, '200.00', '200.00']);
  assert.deepEqual(plan.base.lowest, { month: '2027-01', balance: '-20.00' });
  assert.equal(plan.base.below_minimum, '120.00');
  assert.equal(plan.base.first_month_below_minimum, '2027-01');
  assert.deepEqual(plan.months[2].events, ['Imposto anual']);
  assert.equal(liquidityPlan(data({ ...channels, ...premises })).base.below_minimum, null, 'sem mínimo não há falta');
});

test('resposta sem meses não inventa plano', () => {
  assert.deepEqual(liquidityPlan(null), { status: 'unavailable', months: [] });
});

test('formulário → argumentos: valores em reais, sentido, linha vazia e erros', () => {
  const values = { horizon_months: '12', cash_brl: '1.800.000', cash_source: 'Saldo dos bancos' };
  const rows = [{ month: '2027-03', label: ' Bônus ', direction: 'out', amount: '600.000' }, { month: '', label: '', direction: 'out', amount: '' }, { month: '2027-06', label: 'Venda de equipamento', direction: 'in', amount: '350.000,50' }];
  assert.deepEqual(planArgs(values, rows).args, { horizon_months: 12, cash_brl: 1800000, cash_source: 'Saldo dos bancos',
    events: [{ month: '2027-03', label: 'Bônus', outflow_brl: 600000 }, { month: '2027-06', label: 'Venda de equipamento', inflow_brl: 350000.5 }] });
  assert.ok(!('events' in planArgs(values, []).args));
  assert.deepEqual(planArgs(values, [{ month: '', label: 'Bônus', direction: 'out', amount: '0' }]).errors, ['“Bônus”: escolha o mês.', '“Bônus”: informe um valor maior que zero.']);
  assert.match(planArgs(values, Array(13).fill(rows[0])).errors[0], /No máximo 12/);
  assert.match(planArgs({ horizon_months: '12', cash_brl: '1.000' }, []).errors[0], /fonte/);
});

test('meses do período atravessam o ano', () => {
  assert.deepEqual(planMonths('2026-11-30', 4), ['2026-11', '2026-12', '2027-01', '2027-02']);
});

test('cenário guardado volta ao formulário com os recebimentos e gastos', () => {
  const { args } = planArgs({ horizon_months: '12', cash_brl: '1.800.000,50', cash_source: 'Saldo dos bancos' }, [{ month: '2027-03', label: 'Bônus', direction: 'out', amount: '600.000' }, { month: '2027-06', label: 'Venda', direction: 'in', amount: '350.000,50' }]);
  const form = formFrom(latestScenarioSteps([{ seq: 1, tool: 'project_liquidity_position', status: 'ok', args, executed_at: '2026-12-23T12:00:00Z', result: { data: { months: [{}] } } }]));
  assert.ok(form, 'o cenário reabre');
  const rows = eventRows(form.values);
  assert.deepEqual(rows.map((r) => [r.month, r.label, r.direction]), [['2027-03', 'Bônus', 'out'], ['2027-06', 'Venda', 'in']]);
  assert.deepEqual(planArgs(form.values, rows).args, args, 'ida e volta sem perder centavo');
});

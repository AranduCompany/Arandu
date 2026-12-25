import test from 'node:test';
import assert from 'node:assert/strict';
import { liquidityPosition, validLiquidityEvents, LIQUIDITY_POSITION_METHODOLOGY } from '../../../lib/finance/liquidity-position.mjs';
import { composeProjectedDebtService } from '../../../lib/finance/projected-debt-service.mjs';

const channels = {
  asOf: '2026-12-14', horizonMonths: 4,
  active: [{ id: 'a', name: 'Op CDI', currency: 'BRL' }, { id: 'b', name: 'Op IPCA', currency: 'BRL' }, { id: 'c', name: 'Op prefixada', currency: 'BRL' }],
  cdi: { facility_ids: ['a'], periods: [{ period_end: '2027-01-31', installment_cents: 120000n, interest_cents: 20000n }, { period_end: '2027-02-28', installment_cents: 110000n, interest_cents: 10000n }] },
  ipca: { facility_ids: ['b'], periods: [{ period_end: '2027-01-31', principal_cents: 50000n, interest_cents: 5000n, correction_cents: 3000n }] },
  declared: [{ facility_id: 'c', currency: 'BRL', status: 'available', cashflows: [{ due_on: '2027-01-15', principal: 700, principal_cents: 70000 }, { due_on: '2027-03-15', principal: 100, principal_cents: 10000 }] }]
};
const premises = { cash: { amount: '2000.00', source: 'Saldo dos bancos em 14/12' }, inflow: { amount: '1000.00', source: 'Orçamento aprovado de 2027' }, outflows: { source: 'Tesouraria conferiu a lista' }, otherInterestMonthly: '50.00' };

test('saldo mês a mês confere com a conta manual', () => {
  const r = liquidityPosition({ ...channels, ...premises, minimumCash: '300.00' });
  assert.equal(r.methodology, LIQUIDITY_POSITION_METHODOLOGY);
  // dez: 2000 − 50 (juros declarados; entrada só a partir de janeiro) = 1950
  // jan: + 1000 − principal (1000 + 500 + 700) − juros (200 + 50 + 50) = 450
  // fev: + 1000 − 1000 − 100 − 50 = 300 · mar: + 1000 − 100 − 50 = 1150
  assert.deepEqual(r.months.map((m) => [m.month, m.balance]), [['2026-12', '1950.00'], ['2027-01', '450.00'], ['2027-02', '300.00'], ['2027-03', '1150.00']]);
  assert.deepEqual(r.position.lowest, { month: '2027-02', balance: '300.00' });
  assert.equal(r.position.closing, '1150.00');
  assert.equal(r.position.first_negative_month, null);
  assert.equal(r.position.first_month_below_minimum, null, 'igual ao mínimo não é abaixo');
  assert.equal(liquidityPosition({ ...channels, ...premises, minimumCash: '300.01' }).position.first_month_below_minimum, '2027-02');
});

test('principal e juros de cada mês são os mesmos do serviço projetado; a correção do IPCA não entra', () => {
  const service = composeProjectedDebtService(channels);
  const r = liquidityPosition(channels);
  for (const month of ['2027-01', '2027-02', '2027-03']) {
    const a = service.months.find((m) => m.month === month), b = r.months.find((m) => m.month === month);
    assert.equal(b.principal, a.principal, month);
    assert.equal(b.known_total, a.service_known, month);
  }
});

test('sem as premissas da pessoa há calendário, mas não há saldo', () => {
  const r = liquidityPosition(channels);
  assert.equal(r.position.status, 'not_computable');
  assert.match(r.position.reasons.join(' '), /caixa disponível não declarado.*entradas não declaradas.*cobertura de saídas não declarada.*compromissos incompletos/);
  assert.ok(r.months.every((m) => m.balance === null));
  assert.equal(r.months.find((m) => m.month === '2027-01').complete, false, 'prefixada sem juros deixa o mês incompleto');
  assert.deepEqual(r.coverage.without_interest, ['Op prefixada']);
  const noInterest = liquidityPosition({ ...channels, ...premises, otherInterestMonthly: null });
  assert.equal(noInterest.position.status, 'not_computable', 'juros desconhecidos não viram zero');
});

test('operação sem cronograma nem motor bloqueia o saldo; outra moeda fica fora e nomeada', () => {
  const blocked = liquidityPosition({ ...channels, ...premises, active: [...channels.active, { id: 'd', name: 'Op sem cronograma', currency: 'BRL' }] });
  assert.equal(blocked.position.status, 'not_computable');
  assert.deepEqual(blocked.coverage.not_covered, ['Op sem cronograma']);
  assert.deepEqual(blocked.coverage.not_covered_detail, [{ facility_id: 'd', operation: 'Op sem cronograma', reason_text: null }], 'sem cronograma: falta registrar');
  const usd = liquidityPosition({ ...channels, ...premises, active: [...channels.active, { id: 'e', name: 'Op em dólar', currency: 'USD' }] });
  assert.equal(usd.position.status, 'computed_from_declared_premises');
  assert.deepEqual(usd.coverage.other_currency, [{ operation: 'Op em dólar', currency: 'USD' }]);
});

test('saldo negativo aponta o primeiro mês; parcela até o corte é contada; operação em dois motores é recusada', () => {
  const r = liquidityPosition({ ...channels, ...premises, cash: { ...premises.cash, amount: '1000.00' } });
  assert.equal(r.position.first_negative_month, '2027-01');
  assert.deepEqual(r.position.lowest, { month: '2027-02', balance: '-700.00' });
  const due = liquidityPosition({ ...channels, cdi: { ...channels.cdi, periods: [{ period_end: '2026-12-14', installment_cents: 100n, interest_cents: 10n }, ...channels.cdi.periods] } });
  assert.equal(due.coverage.due_by_cutoff, 1);
  assert.equal(due.months[0].known_total, null);
  assert.deepEqual(liquidityPosition({ ...channels, ipca: { ...channels.ipca, facility_ids: ['a'] } }), { ok: false, reason: 'channel_overlap' });
});

test('recebimento e gasto de um mês mexem só daquele mês em diante e não viram compromisso da dívida', () => {
  const plain = liquidityPosition({ ...channels, ...premises, minimumCash: '300.00' });
  const events = [{ month: '2027-02', inflow: null, outflow: '400.00', label: 'Bônus' }, { month: '2027-03', inflow: '150.50', outflow: null, label: 'Venda de equipamento' }, { month: '2026-12', inflow: '10.00', outflow: null, label: 'Reembolso' }];
  const r = liquidityPosition({ ...channels, ...premises, minimumCash: '300.00', events });
  // dez: 1950 + 10 = 1960 · jan: 450 + 10 = 460 · fev: 300 + 10 − 400 = −90 · mar: 1150 + 10 − 400 + 150,50 = 910,50
  assert.deepEqual(r.months.map((m) => m.balance), ['1960.00', '460.00', '-90.00', '910.50']);
  assert.deepEqual(r.position.lowest, { month: '2027-02', balance: '-90.00' });
  assert.equal(r.position.first_negative_month, '2027-02');
  assert.deepEqual(r.months.map((m) => m.known_total), plain.months.map((m) => m.known_total), 'o serviço da dívida não muda');
  assert.deepEqual(r.months.map((m) => [m.event_in, m.event_out]), [['10.00', '0.00'], ['0.00', '0.00'], ['0.00', '400.00'], ['150.50', '0.00']]);
  assert.ok(!('event_in' in plain.months[0]) && !('events' in plain), 'sem evento a resposta é a de antes');
});

test('evento fora do período é recusado, não ignorado', () => {
  for (const month of ['2026-11', '2027-04']) assert.deepEqual(liquidityPosition({ ...channels, ...premises, events: [{ month, inflow: '1.00', outflow: null, label: 'Fora' }] }), { ok: false, reason: 'event_outside_horizon' });
});

test('formato do evento: um sentido só, valor maior que zero, descrição e mês reais', () => {
  const ok = { month: '2027-02', label: 'Bônus', outflow_brl: 400 };
  assert.equal(validLiquidityEvents([ok]), true);
  for (const bad of [[], [{ ...ok, inflow_brl: 1 }], [{ month: '2027-02', label: 'Bônus' }], [{ ...ok, outflow_brl: 0 }], [{ ...ok, outflow_brl: '400' }], [{ ...ok, month: '2027-13' }], [{ ...ok, label: 'ab' }], [{ ...ok, label: '<b>oi</b>' }], [{ ...ok, extra: 1 }], [null], Array(13).fill(ok)]) assert.equal(validLiquidityEvents(bad), false, JSON.stringify(bad));
});

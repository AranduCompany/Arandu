import test from 'node:test';
import assert from 'node:assert/strict';
import { assumptionVerdict, missionAssumption, missionEstimateCheck } from '../../../lib/finance/mission-estimate-check.mjs';
import { assumptionText, debtText, ESTIMATE_BOUNDARY, estimateHeadline, observedText, verdictText } from '../../../lib/finance/mission-estimate-copy.mjs';

// ARA-43: estimado e observado de uma missão. Valores conferidos à mão.
const money = (v) => `R$ ${v}`;
const shock = (over = {}) => ({ id: 'm1', kind: 'debt_service_review', state: 'completed', as_of: '2026-10-01', inputs: { shock_pp: '2' },
  plan: { facts: { as_of: '2026-10-01', baseline_annual_di_pct: '13.9000', baseline_window: { from: '2026-09-01', to: '2026-09-30' } }, estimates: { delta_installments: '60000.00', delta_interest: '60000.00', horizon_months: 12 } }, ...over });
const change = (indicator, facts, estimates) => ({ id: 'm2', kind: 'debt_service_review', state: 'approved', as_of: '2026-10-01', origin: { event: 'indicator_change', indicator }, inputs: { indicator }, plan: { facts: { indicator, ...facts }, estimates } });
const fx = change('fx', { before: { value: '5.0000', date: '2026-08-31' }, after: { value: '5.5000', date: '2026-09-30' } }, { delta_installments: null, delta_balance: '50000.00', measured_in: 'balance' });
const reading = (value, over = {}) => ({ state: 'steady', value, date: '2026-12-23', readings: 40, ...over });
const run = (installments, over = {}) => ({ installments, balance: null, operations: [{ facility_id: 'f1', name: 'Giro' }], dues: [], ...over });
const check = (over = {}) => missionEstimateCheck({ mission: shock(), today: '2026-12-24', reading: reading('14.9000'), runs: { approved: run('60000.00'), published: run('30000.00') }, payments: [], ...over });

test('hipótese vem do plano gravado: choque, captura do monitoramento e acontecimento', () => {
  assert.deepEqual(missionAssumption(shock()), { indicator: 'cdi', basis: 'shock', since: '2026-09-30', shock_pp: '2', from: { value: '13.9000', date: '2026-09-30' }, to: { value: '15.9000', date: null } });
  const policy = missionAssumption(shock({ inputs: {}, plan: { facts: { as_of: '2026-10-01', baseline_annual_di_pct: '10.4000', observed_annual_di_pct: '11.1500' }, estimates: {} } }));
  assert.deepEqual([policy.basis, policy.to.value, policy.since], ['policy', '11.1500', '2026-10-01']);
  assert.deepEqual([missionAssumption(fx).from.value, missionAssumption(fx).to.value, missionAssumption(fx).since], ['5.0000', '5.5000', '2026-09-30']);
  const ipca = change('ipca', { before: { value: '0.30', date: '2026-08-01' }, after: { value: '0.50', date: '2026-09-01' }, trailing: { before: { value: '4.10', through: '2026-08' }, after: { value: '4.40', through: '2026-09' } } }, {});
  assert.deepEqual([missionAssumption(ipca).from.value, missionAssumption(ipca).to.value], ['4.10', '4.40'], 'no IPCA a conta usa o acumulado, não o mês');
  assert.equal(missionAssumption({ kind: 'payment_divergence_review', plan: {} }), null);
  assert.equal(missionAssumption(shock({ inputs: {} })), null, 'sem o choque gravado não há hipótese, nem zero');
});

test('veredito por regra declarada, nas duas direções', () => {
  const up = missionAssumption(shock()), down = missionAssumption(shock({ inputs: { shock_pp: '-2' } }));
  const verdict = (a, v) => assumptionVerdict(a, v);
  assert.deepEqual(['15.90', '15.85', '15.84', '14.90', '13.95', '13.90', '13.84', '15.96'].map((v) => verdict(up, v)), ['as_assumed', 'as_assumed', 'partial', 'partial', 'at_start', 'at_start', 'opposite', 'beyond']);
  assert.deepEqual(['11.90', '12.90', '13.90', '14.90', '10.90'].map((v) => verdict(down, v)), ['as_assumed', 'partial', 'at_start', 'opposite', 'beyond']);
  // Dólar: 0,5% da cotação suposta (R$ 0,0275).
  assert.deepEqual(['5.5275', '5.5276', '5.4725', '5.4000', '4.9000'].map((v) => verdict(missionAssumption(fx), v)), ['as_assumed', 'beyond', 'as_assumed', 'partial', 'opposite']);
  assert.equal(verdict(up, null), null);
});

test('a mesma conta com a taxa publicada: diferença exata, sem chamar de economia', () => {
  const out = check();
  assert.deepEqual([out.status, out.verdict], ['compared', 'partial']);
  assert.deepEqual(out.estimate, { measured_in: 'installments', approved: '60000.00', published: '30000.00', difference: '-30000.00', horizon_months: 12, reason: null });
  assert.equal(out.never_a_saving, true);
  assert.equal(assumptionText(out.assumption), 'CDI de 13,90% para 15,90% ao ano, cenário declarado');
  assert.equal(observedText(out), '14,90% ao ano em 23\u00a0de\u00a0dez\u00a0de\u00a02026, 40 leituras novas');
  assert.equal(estimateHeadline(out, money), 'A leitura andou para o lado suposto e ainda não chegou à taxa da conta. A mesma conta com a leitura de hoje dá R$ 30000.00 nas parcelas em 12 meses; a aprovada foi R$ 60000.00.');
  assert.match(ESTIMATE_BOUNDARY, /não é resultado da missão nem economia/);
});

test('a conta do plano tem de se repetir ao centavo; senão, só a taxa é comparada', () => {
  const out = check({ runs: { approved: run('60000.01'), published: run('30000.00') } });
  assert.deepEqual([out.status, out.verdict, out.estimate.published, out.estimate.reason], ['compared', 'partial', null, 'not_reproduced']);
  assert.equal(check({ runs: { unavailable: 'records_unread' } }).estimate.reason, 'records_unread');
  assert.equal(check({ runs: { approved: run('60000.00'), published: null } }).estimate.reason, 'engine_refused');
  assert.equal(missionEstimateCheck({ mission: fx, today: '2026-12-24', reading: reading('5.2500'), runs: { approved: { ...run(null), balance: '50000.00' }, published: { ...run(null), balance: '25000.00' } } }).estimate.difference, '-25000.00');
});

test('sem leitura nova nada é verificado; sem leitura nenhuma, também não', () => {
  const waiting = check({ reading: reading('13.9000', { readings: 0 }) });
  assert.deepEqual([waiting.status, waiting.verdict, waiting.estimate.published], ['waiting', null, null]);
  assert.equal(verdictText(waiting)[0], 'Sem leitura nova');
  for (const [given, reason] of [[null, 'reading_failed'], [{ state: 'unavailable', value: null, readings: 0 }, 'no_reading']]) {
    const out = check({ reading: given });
    assert.deepEqual([out.status, out.reason, out.observed, out.verdict], ['unavailable', reason, null, null]);
    assert.equal(verdictText(out), null);
  }
  assert.equal(missionEstimateCheck({ mission: { id: 'x', as_of: '2026-10-01', kind: 'payment_divergence_review', plan: {} }, today: '2026-12-24' }).status, 'not_applicable');
});

test('voltar ao ponto de partida é diferente de nunca ter saído dele', () => {
  assert.equal(verdictText(check({ reading: reading('13.9000') }))[0], 'Ainda não aconteceu');
  assert.equal(verdictText(missionEstimateCheck({ mission: fx, today: '2026-12-24', reading: reading('5.0000') }))[0], 'Voltou ao ponto de partida');
});

test('parcela vencida: estorno desconta, valor que falta não vira total, sem registro não é zero', () => {
  const due = (facility_id, due_on, installment) => ({ facility_id, name: facility_id, due_on, installment });
  const dues = (extra) => [due('f1', '2026-10-01', '999.00'), due('f1', '2026-11-03', `100${extra}.00`), due('f2', '2026-11-10', `200${extra}.00`), due('f3', '2026-12-10', `300${extra}.00`), due('f1', '2027-01-04', '400.00')];
  const pay = (over) => ({ facility_id: 'f1', paid_on: '2026-11-04', currency: 'BRL', schedule_due_on: '2026-11-03', principal_amount: '800.00', interest_amount: '210.00', monetary_correction_amount: null, entry_kind: 'payment', verification_status: 'verified', ...over });
  const runs = { approved: run('60000.00', { dues: dues('1') }), published: run('30000.00', { dues: dues('0') }) };
  const { dues: out } = check({ runs, payments: [pay({}), pay({ principal_amount: '10.00', interest_amount: '0.00', entry_kind: 'reversal' }), pay({ facility_id: 'f2', schedule_due_on: null, paid_on: '2026-11-20', interest_amount: null, verification_status: 'unverified' })] });
  assert.deepEqual(out.items.map((r) => [r.due_on, r.approved, r.published, r.payment.status, r.payment.amount, r.payment.unverified]), [
    ['2026-11-03', '1001.00', '1000.00', 'paid', '1000.00', 0], ['2026-11-10', '2001.00', '2000.00', 'incomplete', null, 1], ['2026-12-10', '3001.00', '3000.00', 'no_payment', null, 0]
  ], 'a parcela do próprio corte e a futura ficam de fora');
  const unread = check({ runs, payments: null }).dues;
  assert.deepEqual([unread.status, unread.items[0].payment], ['payments_unread', null]);
  assert.equal(check().dues.status, 'none_due');
});

test('dívida desde o corte: saldo diferente e operação encerrada contam; saldo desconhecido não é mudança', () => {
  const runs = { approved: run('60000.00', { operations: ['a', 'b', 'c', 'd'].map((facility_id) => ({ facility_id, name: facility_id })) }), published: run('30000.00') };
  const row = (outstanding, status = 'active') => ({ status, outstanding, currency: 'BRL' });
  const out = check({ runs, before: new Map([['a', row('100.00')], ['b', row('100.00')], ['c', row('100.00')], ['d', row('100.0')]]), after: new Map([['a', row('90.00')], ['b', row('100.00', 'closed')], ['c', row(null)], ['d', row('100.00')]]) });
  assert.deepEqual(out.debt.items.map((r) => r.state), ['changed', 'closed', 'unknown', 'same']);
  assert.equal(debtText(out.debt), '2 de 4 operações com saldo ou situação diferente do corte');
  assert.equal(check().debt, null, 'dívida não lida não vira "nada mudou"');
});

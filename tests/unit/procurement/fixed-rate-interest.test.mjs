import test from 'node:test';
import assert from 'node:assert/strict';
import { basisStated, countedDays, FIXED_BASES, fixedInterestText, fixedRateChannel, fixedRateFlows, rateUnits } from '../../../lib/finance/fixed-rate-interest.mjs';
import { simulateIndexedCredit } from '../../../lib/finance/indexed-credit.mjs';
import { nationalBankHolidaysBetween } from '../../../lib/finance/brazil-bank-holidays.mjs';

// Juros das prefixadas pela taxa do cadastro (ARA-51). Dados sintéticos.
const asOf = '2026-12-25';
const FLOWS = [{ due_on: '2027-01-25', principal_cents: 10000000 }, { due_on: '2027-02-25', principal_cents: 10000000 }, { due_on: '2027-04-26', principal_cents: 20000000 }];
const run = (more = {}) => fixedRateFlows({ asOf, basis: 'calendar_365', ratePctYear: '18.5', balanceCents: 40000000n, flows: FLOWS, ...more });
const near = (cents, value) => assert.ok(Math.abs(Number(cents) - value) <= 0.51, `${cents} x ${value}`);
/** Conta à parte, em ponto flutuante. */
function reference(days, base) {
  let left = 40000000;
  return FLOWS.map((flow, i) => { const interest = left * (1.185 ** (days[i] / base) - 1); left -= flow.principal_cents; return interest; });
}

test('juros sobre o saldo que falta, em cada base, batem com uma conta independente', () => {
  for (const [basis, base] of [['calendar_365', 365], ['calendar_360', 360]]) run({ basis }).flows.forEach((row, i) => near(row.interest, reference([31, 31, 60], base)[i]));
  const business = [['2026-12-25', '2027-01-25'], ['2027-01-25', '2027-02-25'], ['2027-02-25', '2027-04-26']].map(([a, b]) => countedDays(a, b, FIXED_BASES.business_252));
  // Conferido no calendário: 25/12 e 01/01 são feriados; 08 e 09/02 são Carnaval; 26/03 e 21/04 são feriados.
  assert.deepEqual(business, [19, 21, 40]);
  run({ basis: 'business_252' }).flows.forEach((row, i) => near(row.interest, reference(business, 252)[i]));
});

test('na base 252 concorda com o motor de crédito indexado, com a taxa inteira como spread', () => {
  const engine = simulateIndexedCredit({ startDate: asOf, termMonths: 6, system: 'sac', principal: 600000, feesAmount: 0, annualDiPct: '0', percentage: '100', annualSpreadPct: '18.5', holidays: nationalBankHolidaysBetween(asOf, '2027-06-25'), source: 'Teste' });
  assert.equal(engine.ok, true);
  const flows = engine.periods.map((period) => ({ due_on: period.end, principal_cents: 10000000 }));
  const own = run({ basis: 'business_252', balanceCents: 60000000n, flows });
  own.flows.forEach((row, i) => assert.ok(Math.abs(Number(row.interest) - engine.schedule.rows[i].interest_paid * 100) <= 60, `${row.interest} x ${engine.schedule.rows[i].interest_paid}`));
});

test('em meses de 30 dias, o cronograma Price com taxa mensal volta à prestação constante do contrato', () => {
  // 1% ao mês são 12,682503% ao ano. Dez parcelas mensais de um milhão, calculadas à parte.
  const payment = 1000000 * 0.01 / (1 - 1.01 ** -10), flows = [];
  let left = 100000000;
  for (let k = 1; k <= 10; k += 1) { const principal = k === 10 ? left : Math.round(payment * 100 - left * 0.01); flows.push({ due_on: `2027-${String(k).padStart(2, '0')}-25`, principal_cents: principal }); left -= principal; }
  const own = run({ basis: 'thirty_360', ratePctYear: '12.682503', balanceCents: 100000000n, flows });
  for (const row of own.flows) assert.ok(Math.abs(Number(row.principal + row.interest) / 100 - payment) < 0.03, `${row.due_on} ${row.principal + row.interest}`);
  assert.deepEqual([['2027-01-31', '2027-02-28'], ['2027-02-28', '2027-03-31'], ['2026-12-25', '2027-01-10']].map(([a, b]) => countedDays(a, b, FIXED_BASES.thirty_360)), [28, 32, 15]);
});

test('a contagem precisa ter sido dita como contagem, não como um número qualquer', () => {
  const said = (text) => Object.keys(FIXED_BASES).filter((key) => basisStated(key, [text]));
  assert.deepEqual(said('o contrato conta 252 dias úteis'), ['business_252']);
  assert.deepEqual(said('juros em base 365'), ['calendar_365']);
  assert.deepEqual(said('dias corridos sobre base de 360'), ['calendar_360']);
  assert.deepEqual(said('convenção 30/360'), ['thirty_360']);
  assert.deepEqual(said('meses de 30 dias, base 360'), ['thirty_360']);
  assert.deepEqual(said('{"fixed_rate_basis":"calendar_360"}'), ['calendar_360']);
  for (const loose of ['caixa de 252.000,00', 'r$ 360 por mês', 'base 252.000,00', 'são 365']) assert.deepEqual(said(loose), [], loose);
});

test('sem base, sem taxa ou com cronograma que não fecha não há juros, e o motivo é dito', () => {
  assert.equal(run({ basis: null }).reason, 'basis_not_declared');
  assert.equal(run({ basis: 'toString' }).reason, 'basis_not_declared');
  for (const bad of [null, undefined, '', '0', 0, -1, '101', 'abc']) assert.equal(run({ ratePctYear: bad }).reason, 'rate_missing', String(bad));
  assert.equal(run({ balanceCents: 40000001n }).reason, 'schedule_not_closed');
  assert.equal(run({ flows: [] , balanceCents: 0n }).reason, 'schedule_not_closed');
  assert.equal(rateUnits(100), 100000000n);
});

const facility = (id, more = {}) => ({ id, name: `Operação ${id}`, currency: 'BRL', indexer: 'pre', rate_pct_year: '18.5', ...more });
const declared = (id, more = {}) => ({ facility_id: id, currency: 'BRL', status: 'available', outstanding: 400000, cashflows: FLOWS, ...more });
test('canal: só entra prefixada em reais com taxa e cronograma que fecha; as datas somam entre operações', () => {
  const active = [facility('a'), facility('b', { rate_pct_year: 12 }), facility('usd', { currency: 'USD' }), facility('cdi', { indexer: 'cdi' }), facility('sem-taxa', { rate_pct_year: null }), facility('aberto'), facility('sem-plano'), facility('outro-motor')];
  const items = [declared('a'), declared('b'), declared('usd', { currency: 'USD' }), declared('cdi'), declared('sem-taxa'), declared('aberto', { outstanding: 500000 }), declared('sem-plano', { status: 'unavailable', cashflows: [] }), declared('outro-motor')];
  const waiting = fixedRateChannel({ asOf, active, declared: items, covered: ['outro-motor'] });
  assert.deepEqual([waiting.status, waiting.operations.map((row) => row.facility_id), waiting.facility_ids, waiting.periods], ['basis_not_declared', ['a', 'b'], [], []]);
  const done = fixedRateChannel({ asOf, basis: 'calendar_360', active, declared: items, covered: ['outro-motor'] });
  assert.deepEqual([done.status, done.facility_ids, done.periods.map((p) => p.period_end)], ['calculated', ['a', 'b'], FLOWS.map((f) => f.due_on)]);
  done.periods.forEach((period, i) => {
    assert.equal(period.interest_cents, done.flows.a[i].interest + done.flows.b[i].interest);
    assert.equal(period.principal_cents, BigInt(FLOWS[i].principal_cents) * 2n);
  });
  assert.equal(fixedRateChannel({ asOf, basis: 'calendar_360', active: [facility('cdi', { indexer: 'cdi' })], declared: items }).status, 'none');
  assert.equal(fixedInterestText(done), 'Juros de Operação a (18,5% ao ano), Operação b (12% ao ano) pela taxa do cadastro, efetiva ao ano, em dias corridos, base 360: correm da data de corte e são pagos com cada parcela de principal.');
});

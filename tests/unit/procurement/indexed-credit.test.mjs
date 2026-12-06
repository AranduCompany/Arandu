import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAmortizationSchedule } from '../../../lib/finance/amortization.mjs';
import { simulateIndexedCredit } from '../../../lib/finance/indexed-credit.mjs';

const base = { startDate: '2024-01-02', termMonths: 2, source: 'Premissa do usuário', holidays: ['2024-02-12', '2024-02-13'], annualDiPct: '10.5', annualSpreadPct: '2', percentage: '100', system: 'sac', principal: 1000, feesAmount: 5 };
test('cronogramas de taxas variáveis contra referência independente Decimal', () => {
  // Python Decimal(70): PRICE = 344,447834837...; SAC juros 33,333...;
  // pagamento único = 1000 × 1,01 × 1,02 × 1,03 = 1061,106.
  for (const [system, total] of [['price', 1033.34], ['sac', 1033.33], ['bullet', 1061.11]]) {
    const x = buildAmortizationSchedule({ system, principal: 1000, monthlyRatePct: 0, periodRatesPct: [1, 2, 3], termMonths: 3 });
    assert.equal(x.ok, true, x.reason); assert.equal(x.totals.installments, total);
    assert.equal(x.rows.at(-1).closing_balance, 0);
    assert.equal(Math.round(x.rows.reduce((sum, r) => sum + r.amortization, 0) * 100), 100000);
    for (const r of x.rows) assert.ok(Math.abs(r.opening_balance + r.interest - r.installment - r.closing_balance) < 0.001);
  }
});

test('trajetória CDI declarada, feriados e comparação de fatores sem ponto flutuante', () => {
  const out = simulateIndexedCredit(base);
  assert.equal(out.ok, true, out.reason);
  assert.equal(out.dailyDi, '0.00039629');
  assert.deepEqual(out.periods.map(p => p.businessDays), [23, 19]);
  assert.equal(out.source, base.source);
  assert.match(out.basis, /projeção/);
  assert.equal(out.schedule.totals.total_cost, out.schedule.totals.installments + 5);
  const withoutSpread = simulateIndexedCredit({ ...base, annualSpreadPct: '0' });
  assert.equal(withoutSpread.ok, true, withoutSpread.reason);
  assert.equal(withoutSpread.periods[0].diFactor, withoutSpread.periods[0].combinedFactor);
  assert.ok(out.schedule.totals.interest > withoutSpread.schedule.totals.interest);
});

test('recusa dados faltantes, datas inválidas e taxas fora dos limites', () => {
  for (const change of [{source:''}, {holidays:undefined}, {holidays:['2024-02-30']}, {holidays:['2024-02-12','2024-02-12']}, {startDate:'2024-02-31'}, {startDate:'2024-01-31'}, {termMonths:0}, {annualDiPct:'100.0001'}, {annualDiPct:'-1'}, {percentage:'100.00001'}, {annualSpreadPct:''}, {principal:0}]) assert.equal(simulateIndexedCredit({ ...base, ...change }).ok, false, JSON.stringify(change));
  assert.equal(buildAmortizationSchedule({ system:'sac', principal:100, monthlyRatePct:0, termMonths:2, periodRatesPct:[1] }).ok, false);
});

test('série observada declarada confere com CALC B3 e exige cobertura completa dos dias úteis', () => {
  const observations = [];
  for (let t = Date.UTC(2024, 1, 1); t < Date.UTC(2024, 2, 1); t += 86400000) {
    const d = new Date(t); const key = d.toISOString().slice(0, 10);
    if (![0, 6].includes(d.getUTCDay()) && !['2024-02-12', '2024-02-13'].includes(key)) observations.push({ date: key, dailyRate: '0.00041957' });
  }
  const historical = { ...base, startDate: '2024-02-01', termMonths: 1, mode:'observed', asOf:'2024-02-29', observations, percentage:'90', annualSpreadPct:'0' };
  const result = simulateIndexedCredit(historical);
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.periods[0].businessDays, 19);
  assert.equal(result.periods[0].diFactor, '1.00719908');
  assert.match(result.basis, /histórica/);
  assert.equal(simulateIndexedCredit({ ...historical, observations: observations.slice(1) }).ok, false);
  assert.equal(simulateIndexedCredit({ ...historical, holidays: [] }).ok, false);
  assert.equal(simulateIndexedCredit({ ...historical, asOf:'2024-02-01' }).ok, false);
  assert.equal(simulateIndexedCredit({ ...historical, observations: [...observations, observations[0]] }).ok, false);
});

test('taxas variáveis zero e limites do motor preservam precisão e recusas', () => {
  for (const system of ['price', 'sac', 'bullet']) {
    const x = buildAmortizationSchedule({ system, principal: 600, monthlyRatePct: 0, termMonths: 600, periodRatesPct: Array(600).fill(0) });
    assert.equal(x.ok, true, x.reason); assert.equal(x.totals.interest, 0); assert.equal(x.totals.installments, 600);
  }
  const tooLarge = buildAmortizationSchedule({ system: 'bullet', principal: 1e12, monthlyRatePct: 0, termMonths: 600, periodRatesPct: Array(600).fill(1000) });
  assert.equal(tooLarge.ok, false);
  const x = simulateIndexedCredit({ ...base, annualDiPct:'0', annualSpreadPct:'0', percentage:'0', feesAmount:0 });
  assert.equal(x.ok, true, x.reason); assert.equal(x.schedule.totals.interest, 0);
});

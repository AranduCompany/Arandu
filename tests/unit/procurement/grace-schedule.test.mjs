import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAmortizationSchedule, presentValueSchedule } from '../../../lib/finance/amortization.mjs';

const base = { principal: 1000, monthlyRatePct: 1, termMonths: 4, system: 'sac', grace: { type: 'principal_interest_paid', months: 2 } };

test('carência SAC: juros pagos, principal constante e amortização posterior', () => {
  const result = buildAmortizationSchedule(base);
  assert.equal(result.ok, true);
  assert.deepEqual(result.rows.map(r => [r.interest, r.amortization, r.installment, r.closing_balance]), [
    [10, 0, 10, 1000], [10, 0, 10, 1000], [10, 500, 510, 500], [5, 500, 505, 0]
  ]);
  assert.deepEqual(result.totals, { principal: 1000, interest: 35, installments: 1035, fees: 0, total_cost: 1035 });
  assert.equal(presentValueSchedule(base, 0).total, 1035);
  assert.equal(presentValueSchedule(base, 1).total, 1000);
});

test('PRICE: duas parcelas de juros seguidas da anuidade de dois períodos', () => {
  const result = buildAmortizationSchedule({ ...base, system: 'price' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.rows.map(r => r.installment), [10, 10, 507.51, 507.51]);
  assert.equal(result.totals.interest, 35.02);
});

test('zero, meio centavo, prazo longo e taxa elevada reconciliam ou recusam', () => {
  const zero = buildAmortizationSchedule({ ...base, monthlyRatePct: 0 });
  assert.equal(zero.rows[0].installment, 0);
  const half = buildAmortizationSchedule({ ...base, principal: 1, monthlyRatePct: 0.5 });
  assert.equal(half.rows[0].interest, 0.01);
  for (const input of [
    { ...base, termMonths: 600, grace: { ...base.grace, months: 12 }, principal: 100000 },
    { ...base, monthlyRatePct: 1000 }
  ]) {
    const result = buildAmortizationSchedule(input);
    if (!result.ok) { assert.ok(result.reason); continue; }
    for (const r of result.rows) assert.equal(Math.round(r.opening_balance * 100) + Math.round(r.interest * 100) - Math.round(r.installment * 100), Math.round(r.closing_balance * 100));
    assert.equal(result.rows.at(-1).closing_balance, 0);
  }
});

test('recusa modalidades, prazos e trajetórias não suportadas', () => {
  for (const input of [
    { ...base, grace: null }, { ...base, grace: { type: 'capitalized', months: 1 } },
    { ...base, grace: { type: 'principal_interest_paid', months: 0 } },
    { ...base, grace: { type: 'principal_interest_paid', months: 4 } },
    { ...base, system: 'bullet' }, { ...base, periodRatesPct: [1, 1, 1, 1] }
  ]) assert.equal(buildAmortizationSchedule(input).ok, false);
});

test('ausência de carência mantém cronograma anterior', () => {
  const { grace, ...without } = base;
  const result = buildAmortizationSchedule(without);
  assert.equal(result.ok, true);
  assert.deepEqual(result.rows.map(r => r.installment), [260, 257.5, 255, 252.5]);
});

test('tolerância cobre arredondamento dos juros de todos os períodos e resíduo é amortizante', () => {
  const result = buildAmortizationSchedule({ ...base, principal: 1, monthlyRatePct: 0.5, termMonths: 13, grace: { ...base.grace, months: 12 } });
  assert.equal(result.ok, true);
  assert.equal(result.totals.installments, 1.13);
  assert.equal(result.tolerance, 0.14);
  assert.ok(Math.abs(result.totals.installments - 1.065) <= result.tolerance);
  const price = buildAmortizationSchedule({ ...base, system: 'price', principal: 1000.01 });
  assert.equal(Math.round(price.residue * 100), Math.round((price.rows.at(-1).installment - price.rows[2].installment) * 100));
});

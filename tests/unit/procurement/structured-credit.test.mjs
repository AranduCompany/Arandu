import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateStructuredCredit as simulate } from '../../../lib/finance/structured-credit.mjs';
import { buildAmortizationSchedule } from '../../../lib/finance/amortization.mjs';
const base = { principal: 1000, monthlyRatePct: 1, termMonths: 4, graceMonths: 2, system: 'sac' };
test('golden analítico: capitalização e SAC sem dupla contagem', () => {
  const r = simulate(base); assert.equal(r.ok, true, r.reason);
  assert.deepEqual(r.rows.map(x => [x.interest, x.payment, x.closing_balance]), [[10, 0, 1010], [10.1, 0, 1020.1], [10.2, 520.25, 510.05], [5.1, 515.15, 0]]);
  assert.equal(r.totals.total_interest, 35.4);
  assert.equal(r.totals.debt_repaid, 1020.1);
});
test('custos iniciais, financiados e recorrentes reconciliam com caixa', () => {
  const r = simulate({ ...base, monthlyRatePct: 0, costs: [{ id: 'f', payment: 'financed', amount: 100 }, { id: 'u', payment: 'upfront', amount: 20 }, { id: 'm1', payment: 'periodic', period: 1, amount: 5 }, { id: 'm4', payment: 'periodic', period: 4, amount: 5 }] });
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.totals.net_proceeds, 980); assert.equal(r.totals.initial_debt, 1100);
  assert.equal(r.totals.payments, 1110); assert.equal(r.totals.total_financial_cost, 130);
});
test('personalizada e extraordinária: juros sobre saldo, eventos não são parcelas', () => {
  const r = simulate({ principal: 1000, monthlyRatePct: 1, termMonths: 3, system: 'custom', amortizations: [{ period: 1, amount: 200 }, { period: 3, amount: 700 }], extras: [{ period: 2, amount: 100 }] });
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(r.rows.map(x => x.payment), [210, 108, 707]);
  assert.equal(r.totals.total_interest, 25);
});
test('extra SAC reduz parcelas seguintes mantendo vencimento', () => {
  const r = simulate({ ...base, graceMonths: 0, extras: [{ period: 1, amount: 150 }] });
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(r.rows.map(x => x.payment), [410, 206, 204, 202]);
});
test('PRICE/SAC sem eventos reproduzem motor existente', () => {
  for (const system of ['price', 'sac']) {
    const input = { ...base, graceMonths: 0, system };
    const r = simulate(input), old = buildAmortizationSchedule(input);
    assert.equal(r.ok, true, r.reason);
    assert.deepEqual(r.rows.map(x => x.payment), old.rows.map(x => x.installment));
  }
});
test('recusas: resíduo, excesso, duplicidades, valores e modalidades incompatíveis', () => {
  for (const patch of [
    { system: 'bullet' }, { graceMonths: 4 }, { costs: [{ id: 'u', payment: 'upfront', amount: 1000 }] },
    { extras: [{ period: 1, amount: 1 }] }, { extras: [{ period: 3, amount: 2000 }] },
    { extras: [{ period: 3, amount: 1 }, { period: 3, amount: 1 }] },
    { system: 'custom', amortizations: [{ period: 4, amount: 100 }] },
    { costs: [{ id: 'x', payment: 'financed', amount: 0.001 }] }
  ]) assert.equal(simulate({ ...base, ...patch }).ok, false, JSON.stringify(patch));
});
test('extremos e arredondamento: meio centavo capitalizado, zero e prazo longo', () => {
  const half = simulate({ principal: 1, monthlyRatePct: 0.5, termMonths: 2, graceMonths: 1, system: 'sac' });
  assert.equal(half.ok, true); assert.equal(half.totals.capitalized_interest, 0.01);
  for (const rate of [0, 0.000001, 10]) {
    const r = simulate({ principal: 100000, monthlyRatePct: rate, termMonths: 600, graceMonths: 12, system: 'sac' });
    assert.equal(r.ok, true, r.reason); assert.equal(r.rows.at(-1).closing_balance, 0);
    for (const row of r.rows) assert.equal(Math.round(row.opening_balance * 100) + Math.round(row.capitalized_interest * 100) - Math.round(row.debt_repayment * 100) - Math.round(row.extraordinary_repayment * 100), Math.round(row.closing_balance * 100));
  }
});
test('PRICE com extra confere com referência independente Decimal de 100 dígitos', () => {
  const r = simulate({ principal: 1000, monthlyRatePct: 1, termMonths: 4, system: 'price', extras: [{ period: 1, amount: 100 }] });
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(r.rows.map(x => x.payment), [356.28, 222.28, 222.28, 222.28]);
  assert.equal(r.rows[0].closing_balance, 653.72);
});
test('não interpreta moeda ou indexação incompatíveis e valida custos', () => {
  for (const patch of [ { currency: 'USD' }, { index: 'cdi' }, { periodRatesPct: [] },
    { costs: [{ id: 'x', payment: 'periodic', period: 5, amount: 1 }] },
    { costs: [{ id: 'x', payment: 'financed', amount: 1 }, { id: 'x', payment: 'upfront', amount: 1 }] },
    { costs: [{ id: 'x', payment: 'upfront', amount: -1 }] }
  ]) assert.equal(simulate({ ...base, ...patch }).ok, false);
});

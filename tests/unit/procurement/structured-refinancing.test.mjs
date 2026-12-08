import test from 'node:test';
import assert from 'node:assert/strict';
import { compareStructuredRefinancing as compare } from '../../../lib/finance/structured-refinancing.mjs';
const original = { principal: 1000, monthlyRatePct: 1, termMonths: 4, system: 'sac' };
const replacement = { monthlyRatePct: 0, termMonths: 2, system: 'sac', costs: [{ id: 'u', payment: 'upfront', amount: 10 }] };
test('refinanciamento em referência após pagamento usa saldo e exclui custos passados', () => {
  const result = compare(original, { afterPeriod: 2, settlementFee: 5, replacement });
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.estimated_payoff, 505);
  assert.equal(result.keeping_payments, 507.5);
  assert.equal(result.replacement_payments_and_upfront, 515);
  assert.equal(result.nominal_difference, -7.5);
  assert.equal(original.principal, 1000);
});
test('recusa referência, custos ausentes e dívida quitada', () => {
  assert.equal(compare(original, { afterPeriod: 4, settlementFee: 0, replacement }).ok, false);
  assert.equal(compare(original, { afterPeriod: 1, replacement }).ok, false);
  assert.equal(compare(original, { afterPeriod: 0, settlementFee: 0, replacement }).ok, true);
});

test('desconta ambas as alternativas na referência comum e mantém custo inicial no mês zero', () => {
  const result = compare(original, { afterPeriod: 2, settlementFee: 5, replacement, discountRatePct: 10 });
  assert.equal(result.ok, true, result.reason);
  // Manter: 255/1,10 + 252,50/1,21. Refinanciar: 10 + 252,50/1,10 + 252,50/1,21.
  assert.deepEqual(result.present_value, { monthly_discount_rate_pct: 10, keeping: 440.50, replacement: 448.23, difference: -7.73 });
  assert.equal(compare(original, { afterPeriod: 2, settlementFee: 5, replacement, discountRatePct: -1 }).ok, false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateEarlySettlement } from '../../../lib/finance/early-settlement.mjs';
const input = { system: 'sac', principal: 1000, monthlyRatePct: 1, termMonths: 4, feesAmount: 20 };
test('liquidação após pagamento distingue saldo, custo conhecido e parcelas futuras', () => {
  const result = estimateEarlySettlement(input, { afterPeriod: 2, settlementFee: 5 });
  assert.equal(result.ok, true);
  assert.equal(result.principal_balance, 500);
  assert.equal(result.settlement_total, 505);
  assert.equal(result.remaining_installments, 507.5);
  assert.equal(result.nominal_difference, 2.5);
  assert.equal(estimateEarlySettlement(input, { afterPeriod: 0, settlementFee: 0 }).settlement_total, 1000);
  assert.equal(estimateEarlySettlement(input, { afterPeriod: 4, settlementFee: 0 }).settlement_total, 0);
});
test('recusa dados ausentes, pagamento único e custo após quitação', () => {
  for (const [schedule, options] of [[input, {}], [input, { afterPeriod: -1, settlementFee: 0 }], [input, { afterPeriod: 4, settlementFee: 1 }], [{ ...input, system: 'bullet' }, { afterPeriod: 1, settlementFee: 0 }]]) assert.equal(estimateEarlySettlement(schedule, options).ok, false);
});

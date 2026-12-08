import { test } from 'node:test';
import assert from 'node:assert/strict';
import { declaredDebtSchedule } from '../../../lib/finance/debt-intelligence.mjs';

test('declared schedule projects only known principal in integer cents', () => {
  const result = declaredDebtSchedule({ today: '2026-01-01',
    facilities: [{ id: 'a', currency: 'BRL', status: 'active', schedule_version: 1 }],
    balances: [{ facility_id: 'a', as_of: '2026-01-01', outstanding_amount: '0.30' }],
    repayments: [{ facility_id: 'a', schedule_version: 1, due_on: '2026-02-01', principal_amount: '0.10' },
      { facility_id: 'a', schedule_version: 1, due_on: '2026-03-01', principal_amount: '0.20' }] });
  assert.deepEqual(result.items[0].cashflows.map(x => x.projected_outstanding), [0.20, 0]);
  assert.ok(result.limitations.includes('interest_not_modeled'));
});

test('a payment on the balance date cannot be assumed paid or unpaid', () => {
  const input = {
    facilities: [{ id: 'a', currency: 'BRL', status: 'active', schedule_version: 1 }],
    balances: [{ facility_id: 'a', as_of: '2026-01-01', outstanding_amount: '100.00' }],
    repayments: [{ facility_id: 'a', schedule_version: 1, due_on: '2026-01-01', principal_amount: '20.00' },
      { facility_id: 'a', schedule_version: 1, due_on: '2026-02-01', principal_amount: '20.00' }]
  };
  for (const today of ['2026-01-01', '2026-01-02']) {
    const item = declaredDebtSchedule({ ...input, today }).items[0];
    assert.equal(item.status, 'unavailable');
    assert.ok(item.reasons.includes('payment_on_balance_date_unknown'));
    assert.ok(item.cashflows.every(row => row.projected_outstanding === null));
  }
  const oldVersion = { ...input, repayments: [{ ...input.repayments[0], schedule_version: 0 }, input.repayments[1]] };
  assert.equal(declaredDebtSchedule({ ...oldVersion, today: '2026-01-01' }).items[0].status, 'available');
});

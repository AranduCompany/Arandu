import test from 'node:test';
import assert from 'node:assert/strict';
import { paymentLedger } from '../../../lib/finance/payment-ledger.mjs';

const F = '00000000-0000-4000-8000-0000000000a1';
const facility = { id: F, name: 'Giro CDI', currency: 'BRL', indexer: 'cdi', status: 'active' };
const pay = (id, month, values, more = {}) => ({ id, facility_id: F, entry_kind: 'payment', competence: `${month}-01`, paid_on: `${month}-15`, currency: 'BRL', verification_status: 'unverified', recorded_by: 'rafael', recorded_at: `${month}-16T10:00:00Z`,
  source_type: 'bank_statement', source_reference: 'Extrato', evidence_reference: 'Comprovante', principal_amount: null, interest_amount: null, monetary_correction_amount: null, fees_amount: null, charges_amount: null, ...values, ...more });
const due = (month, principal_amount, schedule_version = 2) => ({ facility_id: F, schedule_version, due_on: `${month}-15`, principal_amount });

test('lançamentos do mais novo ao mais antigo; o que não foi informado segue nulo e o total soma só o informado', () => {
  const { rows, counts } = paymentLedger({ facility, today: '2026-12-23', payments: [pay('a', '2026-10', { principal_amount: '100.10', interest_amount: '0.20' }), pay('b', '2026-11', { interest_amount: '7.00' }, { verification_status: 'verified' })] });
  assert.deepEqual(rows.map((row) => [row.id, row.informed_total, row.state, row.amounts.fees_amount]), [['b', '7.00', 'verified', null], ['a', '100.30', 'unverified', null]]);
  assert.deepEqual(counts, { live: 2, unverified: 1 });
});

test('estorno marca o original e não vira linha; recusado e estornado saem da conta', () => {
  const reversal = { ...pay('r', '2026-10', { principal_amount: '100.00' }), entry_kind: 'reversal', reverses_payment_id: 'a', evidence_reference: 'Lançado em dobro', recorded_by: 'helena' };
  const { rows, counts } = paymentLedger({ facility, today: '2026-12-23', payments: [pay('a', '2026-10', { principal_amount: '100.00' }), reversal, pay('c', '2026-11', { principal_amount: '50.00' }, { verification_status: 'rejected' })] });
  assert.deepEqual(rows.map((row) => [row.id, row.state]), [['c', 'rejected'], ['a', 'reversed']]);
  assert.deepEqual([rows[1].reversal.reason, rows[1].reversal.recorded_by], ['Lançado em dobro', 'helena']);
  assert.deepEqual(counts, { live: 0, unverified: 0 });
});

test('parcelas vencidas sem lançamento: só a versão vigente, até hoje; cronograma não lido volta nulo', () => {
  const repayments = [due('2026-10', '100.00', 1), due('2026-10', '80.00'), due('2026-11', '80.00'), due('2026-12', '80.00'), due('2027-01', '80.00')];
  const { open } = paymentLedger({ facility, today: '2026-12-23', payments: [pay('a', '2026-11', { principal_amount: '80.00' })], repayments });
  assert.deepEqual(open, [{ month: '2026-12', principal: '80.00', due_on: '2026-12-15' }, { month: '2026-10', principal: '80.00', due_on: '2026-10-15' }]);
  assert.equal(paymentLedger({ facility, today: '2026-12-23', repayments: null }).open, null);
});

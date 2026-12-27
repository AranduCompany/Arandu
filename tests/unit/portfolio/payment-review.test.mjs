import test from 'node:test';
import assert from 'node:assert/strict';
import { paymentsToReview } from '../../../lib/finance/payment-review.mjs';

const TODAY = '2026-12-27';
const facilities = [{ id: 'a', name: 'Giro Alfa', currency: 'BRL' }, { id: 'b', name: 'Câmbio Beta', currency: 'USD' }];
const pay = (id, facility_id, paid_on, over = {}) => ({ id, facility_id, entry_kind: 'payment', competence: `${paid_on.slice(0, 7)}-01`, paid_on, currency: facility_id === 'b' ? 'USD' : 'BRL', verification_status: 'unverified', recorded_by: 'rafael', recorded_at: `${paid_on}T12:00:00Z`,
  source_type: 'bank_statement', source_reference: 'Extratos de dezembro', evidence_reference: 'Pasta', principal_amount: '100.00', interest_amount: '10.00', monetary_correction_amount: null, fees_amount: null, charges_amount: null, ...over });
const due = (facility_id, due_on, principal_amount = '100.00') => ({ facility_id, schedule_version: 1, due_on, principal_amount });
const run = (payments, repayments = []) => paymentsToReview({ facilities, payments, repayments, viewer: 'helena', today: TODAY });
const notes = (result) => result.groups[0].rows[0].notes.map((note) => note.text.replace(/\u00a0/g, ' '));

test('só entra o que outra pessoa lançou e ainda vale: conferido, recusado, estornado e o próprio ficam fora', () => {
  const out = run([pay('1', 'a', '2026-12-10'), pay('2', 'a', '2026-11-10', { verification_status: 'verified' }), pay('3', 'a', '2026-10-10', { verification_status: 'rejected' }), pay('4', 'b', '2026-12-11'),
    pay('5', 'b', '2026-12-12', { entry_kind: 'reversal', reverses_payment_id: '4' }), pay('6', 'b', '2026-12-13', { recorded_by: 'helena' }), pay('7', 'x', '2026-12-13')]);
  assert.deepEqual(out.groups.map((group) => group.rows.map((row) => row.id)), [['1']]);
  assert.deepEqual(out.own, [{ facility_id: 'b' }]);
  assert.deepEqual(run([]), { groups: [], own: [], schedule_read: true });
});

test('a lista vem por fonte, da mais antiga à mais nova; as linhas de uma planilha ficam juntas', () => {
  const out = run([pay('1', 'a', '2026-12-10', { source_type: 'other_import', source_reference: 'Planilha pagos.xlsx, linha 3', evidence_reference: 'Planilha pagos.xlsx, linha 3', recorded_at: '2026-12-20T10:00:00Z' }),
    pay('2', 'b', '2026-12-05', { source_type: 'other_import', source_reference: 'Planilha pagos.xlsx, linha 2 (2)', evidence_reference: 'DOC-9', recorded_at: '2026-12-20T10:01:00Z' }), pay('3', 'a', '2026-11-10', { recorded_at: '2026-12-01T10:00:00Z' }), pay('4', 'a', '2026-12-10', { recorded_by: 'juliana', recorded_at: '2026-12-22T10:00:00Z' })]);
  assert.deepEqual(out.groups.map((group) => [group.reference, group.recorded_by, group.rows.map((row) => [row.id, row.line, row.evidence])]),
    [['Extratos de dezembro', 'rafael', [['3', null, 'Pasta']]], ['Planilha pagos.xlsx', 'rafael', [['2', '2', 'DOC-9'], ['1', '3', null]]], ['Extratos de dezembro', 'juliana', [['4', null, 'Pasta']]]]);
  assert.equal(out.groups[1].recorded_at, '2026-12-20T10:01:00Z');
});

test('o que os registros dizem de cada um: cronograma do mês, juros que faltam e valor repetido no dia', () => {
  assert.deepEqual(notes(run([pay('1', 'a', '2026-12-10')], [due('a', '2026-12-10')])), ['Principal do mês igual ao cronograma.']);
  assert.deepEqual(notes(run([pay('1', 'a', '2026-12-13', { interest_amount: null })], [due('a', '2026-12-10')])), ['Principal do mês igual ao cronograma, pago 3 dias depois do vencimento.', 'Juros não informados.']);
  assert.deepEqual(notes(run([pay('1', 'b', '2026-12-10', { principal_amount: '80.00' })], [due('b', '2026-12-10')])), ['Principal do mês US$ 20,00 abaixo do cronograma.']);
  // A comparação é do mês inteiro: a outra metade já conferida conta.
  assert.deepEqual(notes(run([pay('1', 'a', '2026-12-10', { principal_amount: '60.00' }), pay('2', 'a', '2026-12-11', { principal_amount: '40.00', verification_status: 'verified' })], [due('a', '2026-12-11')])), ['Principal do mês igual ao cronograma.']);
  assert.deepEqual(notes(run([pay('1', 'a', '2026-12-10', { principal_amount: null })], [due('a', '2026-12-10')])), ['Principal não informado: a parcela do mês segue sem conferência.']);
  assert.deepEqual(notes(run([pay('1', 'a', '2026-12-10'), pay('2', 'a', '2026-12-10', { verification_status: 'verified' })], [due('a', '2026-12-10', '200.00')])), ['Principal do mês igual ao cronograma.', 'Há outro pagamento de mesmo valor nesta data. Confira se não entrou duas vezes.']);
  assert.deepEqual(notes(run([pay('1', 'a', '2026-12-10')])), ['Não há parcela deste mês no cronograma.']);
  // Cronograma não lido não vira "não há parcela".
  const unread = run([pay('1', 'a', '2026-12-10')], null);
  assert.deepEqual([unread.schedule_read, notes(unread)], [false, []]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { installmentsToPay, paymentToSend, paymentsOf, readPaid, totalsToSend } from '../../../lib/finance/payment-batch.mjs';
import { overdueInstallments } from '../../../lib/finance/payment-ledger.mjs';

const TODAY = '2026-12-27';
const op = (id, over = {}) => ({ id, name: `Operação ${id}`, provider_name: 'Banco Alfa', currency: 'BRL', indexer: 'cdi', status: 'active', ...over });
const due = (facility_id, due_on, principal_amount, schedule_version = 1) => ({ facility_id, due_on, principal_amount, schedule_version });
const pay = (facility_id, paid_on, over = {}) => ({ id: `${facility_id}-${paid_on}`, facility_id, entry_kind: 'payment', competence: `${paid_on.slice(0, 7)}-01`, paid_on, currency: 'BRL', verification_status: 'unverified',
  principal_amount: null, interest_amount: null, monetary_correction_amount: null, fees_amount: null, charges_amount: null, ...over });
const item = (over = {}) => ({ facility: op('a'), month: '2026-12', due_on: '2026-12-15', principal: '1000.00', recorded: [], ...over });
const read = (over, input) => readPaid(item(over), { paid_on: '2026-12-15', principal_amount: '1000', interest_amount: '80', ...input }, TODAY);
const texts = (result) => result.notes.map((note) => note.text.replace(/\u00a0/g, ' '));

test('parcelas vencidas de várias operações: só a versão vigente de cada cronograma, até hoje e sem o que já foi lançado', () => {
  const rows = overdueInstallments({ facilities: [op('a'), op('b')], today: TODAY, months: 12,
    repayments: [due('a', '2026-11-15', '900.00'), due('a', '2026-11-15', '1000.00', 2), due('a', '2026-12-15', '1000.00', 2), due('b', '2026-12-05', '10.00'), due('b', '2026-12-20', '15.00'), due('b', '2027-01-20', '15.00'), due('b', '2025-01-20', '15.00')],
    payments: [pay('a', '2026-12-15', { principal_amount: '1000.00' })] });
  assert.deepEqual(rows, [{ facility_id: 'b', month: '2026-12', principal: '25.00', due_on: '2026-12-20' }, { facility_id: 'a', month: '2026-11', principal: '1000.00', due_on: '2026-11-15' }]);
  // Estornado não conta como pago: a parcela volta à lista.
  const back = overdueInstallments({ facilities: [op('a')], today: TODAY, months: 12, repayments: [due('a', '2026-12-15', '1000.00')],
    payments: [pay('a', '2026-12-15', { principal_amount: '1000.00' }), pay('a', '2026-12-15', { id: 'r', entry_kind: 'reversal', reverses_payment_id: 'a-2026-12-15', principal_amount: '1000.00' })] });
  assert.deepEqual(back.map((row) => [row.month, row.due_on]), [['2026-12', '2026-12-15']]);
});

test('a lista vem por mês, do mais novo ao mais antigo, e por instituição; operação fora do recorte não entra', () => {
  const groups = installmentsToPay({ facilities: [op('a'), op('b', { provider_name: 'Banco Beta' }), op('c')], payments: [pay('a', '2026-10-15'), pay('a', '2026-11-15')],
    installments: [{ facility_id: 'b', month: '2026-12', principal: '1.00', due_on: '2026-12-01' }, { facility_id: 'c', month: '2026-12', principal: '1.00', due_on: '2026-12-20' }, { facility_id: 'a', month: '2026-12', principal: '1.00', due_on: '2026-12-10' }, { facility_id: 'a', month: '2026-11', principal: '1.00', due_on: '2026-11-10' }, { facility_id: 'x', month: '2026-12', principal: '1.00', due_on: '2026-12-01' }] });
  assert.deepEqual(groups.map(({ month, rows }) => [month, rows.map((row) => row.facility.id)]), [['2026-12', ['a', 'c', 'b']], ['2026-11', ['a']]]);
  assert.deepEqual(groups[0].rows[0].recorded.map((row) => row.paid_on), ['2026-11-15', '2026-10-15']);
});

test('vazio é não informado: sem nenhum valor, com total zero ou com data impossível, nada segue', () => {
  assert.deepEqual(read({}, { principal_amount: '', interest_amount: '' }).errors, { principal_amount: 'Informe ao menos um valor pago.' });
  assert.deepEqual(read({}, { principal_amount: '0', interest_amount: '' }).errors, { principal_amount: 'O total informado é zero. Se nada saiu, desmarque.' });
  assert.deepEqual([read({}, { paid_on: '' }), read({}, { paid_on: '2026-12-28' }), read({}, { paid_on: '2026-10-15' })].map((one) => one.errors.paid_on),
    ['Informe a data do pagamento.', 'A data não pode ser futura.', 'Esta data é mais de 31 dias antes do mês da parcela. Confira o ano.']);
  const { values, total } = read({}, { interest_amount: '80.5' });
  assert.deepEqual([values.principal_amount, values.interest_amount, values.fees_amount, total], [1000, 80.5, null, '1080.50']);
});

test('contra a parcela: diferença, atraso e juros que faltam são ditos sem chamar nada de erro do banco', () => {
  assert.deepEqual(read().notes, []);
  assert.deepEqual(texts(read({}, { principal_amount: '900.50', paid_on: '2026-12-17' })), ['Principal R$ 99,50 abaixo da parcela registrada.', 'Pago 2 dias depois do vencimento.']);
  assert.deepEqual(texts(read({}, { principal_amount: '1100', interest_amount: '' })), ['Principal R$ 100,00 acima da parcela registrada.', 'Sem os juros, o custo pago desta operação fica incompleto.']);
  assert.deepEqual(texts(read({}, { principal_amount: '' })), ['Sem o principal, a parcela continua sem conferência contra o cronograma.']);
  // Sem parcela, não há cronograma a comparar, e a competência é o mês em que saiu.
  const loose = read({ month: null, due_on: null, principal: null }, { principal_amount: '', paid_on: '2026-11-20' });
  assert.deepEqual([loose.competence, loose.notes, loose.errors], ['2026-11-01', [], {}]);
});

test('contra o que já foi lançado: casa a mais nos juros e o mesmo pagamento em outra competência', () => {
  const recorded = [pay('a', '2026-11-16', { interest_amount: '85.00', principal_amount: '1000.00' })];
  assert.deepEqual(texts(read({ recorded })), []);
  assert.deepEqual(texts(read({ recorded }, { interest_amount: '850' })), ['Os juros são dez vezes os do último pagamento ou mais, que foram de R$ 85,00. Confira as casas.']);
  assert.deepEqual(texts(read({ recorded }, { interest_amount: '8.5' })), ['Os juros são um décimo dos do último pagamento ou menos, que foram de R$ 85,00. Confira as casas.']);
  const twin = [pay('a', '2026-12-17', { competence: '2026-11-01', interest_amount: '80.00', principal_amount: '1000.00' })];
  assert.deepEqual(texts(read({ recorded: twin })), ['Já há um pagamento de R$ 1.080,00 em 17/12/2026, na competência de nov/2026. Confira se não é este.']);
  // Fora do cronograma, um lançamento da mesma competência também é avisado.
  assert.equal(texts(read({ month: null, due_on: null, principal: null, recorded: [pay('a', '2026-12-02', { fees_amount: '5.00' })] })).length, 1);
});

test('o envio leva só o que foi informado; os totais não somam moedas', () => {
  const row = item({ facility: op('a', { currency: 'USD' }) }), sent = paymentToSend(row, readPaid(row, { paid_on: '2026-12-15', principal_amount: '1000' }, TODAY), { source_type: 'bank_statement', source_reference: 'Extratos', evidence_reference: 'Pasta' }, '2026-12-15');
  assert.deepEqual(sent, { facility_id: 'a', competence: '2026-12-01', paid_on: '2026-12-15', currency: 'USD', principal_amount: 1000, schedule_due_on: '2026-12-15', source_type: 'bank_statement', source_reference: 'Extratos', evidence_reference: 'Pasta' });
  assert.deepEqual(totalsToSend([{ facility: op('a'), total: '10.10' }, { facility: op('b', { currency: 'USD' }), total: '5.00' }, { facility: op('c'), total: '0.20' }]), [{ currency: 'BRL', total: '10.30' }, { currency: 'USD', total: '5.00' }]);
  assert.deepEqual([...paymentsOf([pay('a', '2026-10-01'), pay('a', '2026-12-01')]).get('a')].map((one) => one.paid_on), ['2026-12-01', '2026-10-01']);
});

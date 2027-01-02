import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPaymentHistory, historyWindows } from '../../../lib/finance/payment-history.mjs';

const ASOF = '2026-12-23';
const A = '00000000-0000-4000-8000-0000000000a1', B = '00000000-0000-4000-8000-0000000000b1', C = '00000000-0000-4000-8000-0000000000c1';
const facilities = [{ id: A, name: 'Giro CDI', provider_id: 'p1', currency: 'BRL', indexer: 'cdi' }, { id: B, name: 'Equipamentos', provider_id: 'p2', currency: 'BRL', indexer: 'pre' }, { id: C, name: 'Dólar', provider_id: 'p1', currency: 'USD', indexer: 'sofr' }];
let n = 0;
const pay = (facility_id, month, values, more = {}) => ({ id: `pay-${n += 1}`, facility_id, entry_kind: 'payment', competence: `${month}-01`, paid_on: `${month}-15`, currency: 'BRL', verification_status: 'verified',
  principal_amount: null, interest_amount: null, monetary_correction_amount: null, fees_amount: null, charges_amount: null, ...values, ...more });
const due = (facility_id, month, principal_amount, schedule_version = 1) => ({ facility_id, schedule_version, due_on: `${month}-15`, principal_amount });
const read = (more) => buildPaymentHistory({ asOf: ASOF, months: 3, facilities, providerNames: new Map([['p1', 'Atlas'], ['p2', 'Horizonte']]), ...more });

test('janelas: três meses até o corte e os três anteriores, sem sobrepor, atravessando o ano', () => {
  assert.deepEqual(historyWindows(ASOF, 3), { from: '2026-10-01', to: ASOF, previousFrom: '2026-07-01', previousTo: '2026-09-30',
    months: ['2026-10', '2026-11', '2026-12'], all: ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'] });
  assert.deepEqual(historyWindows('2027-01-31', 3).months, ['2026-11', '2026-12', '2027-01']);
});

test('custo por componente: compara só o informado nas duas janelas; mês sem lançamento é nulo, não zero', () => {
  const months = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];
  const { currencies: [brl], coverage } = read({ payments: months.map((month, i) => pay(B, month, { principal_amount: '1000.00', interest_amount: `${100 - i * 10}.00` })) });
  const interest = brl.components.find((row) => row.key === 'interest');
  assert.deepEqual([interest.previous, interest.current, interest.delta, interest.delta_pct, interest.comparable], ['270.00', '130.00', '-140.00', '-51.9', true]);
  assert.equal(interest.by_operation[0].operation, 'Equipamentos');
  const correction = brl.components.find((row) => row.key === 'monetary_correction');
  assert.deepEqual([correction.current, correction.comparable, typeof correction.reason], [null, false, 'string']);
  assert.deepEqual(brl.months.interest.map((m) => m.total), ['100.00', '90.00', '80.00', '70.00', '60.00', null]);
  assert.deepEqual([brl.cost_total, brl.cost_complete, brl.principal_paid], ['130.00', false, '2000.00'], 'principal não é custo');
  assert.deepEqual([coverage.operations, coverage.with_payments, coverage.without_payments.map((o) => o.operation)], [3, 1, ['Giro CDI', 'Dólar']]);
});

test('operação sem o componente tira o total da comparação, não as outras operações', () => {
  const { currencies: [brl] } = read({ payments: [pay(B, '2026-08', { interest_amount: '100.00' }), pay(B, '2026-11', { interest_amount: '90.00' }), pay(A, '2026-11', { principal_amount: '800.00' })] });
  const interest = brl.components.find((row) => row.key === 'interest');
  assert.deepEqual([interest.comparable, interest.delta, interest.reason], [false, null, 'há lançamentos sem este componente na janela atual']);
  assert.deepEqual(interest.by_operation.map((row) => [row.operation, row.institution, row.delta, row.delta_pct]), [['Equipamentos', 'Horizonte', '-10.00', '-10.0']]);
});

test('um mês a menos não parece queda: cada comparação diz quantos meses foram lançados de cada lado', () => {
  const interest = (input) => { const { currencies: [brl], open_month } = read(input); return { ...brl.components.find((row) => row.key === 'interest'), open_month }; };
  const paid = (id, months) => months.map((month) => pay(id, month, { interest_amount: '100.00' }));
  const before = ['2026-08', '2026-09', '2026-10'];
  // Dois de janeiro: a janela atual tem dois pagamentos e a anterior, três. O custo por mês não mudou.
  const january = interest({ asOf: '2027-01-02', payments: paid(B, [...before, '2026-11', '2026-12']) });
  assert.deepEqual([january.delta, january.comparable, january.months_note, january.by_operation[0].months_note, january.open_month], ['-100.00', true, '2 meses lançados contra 3', '2 meses lançados contra 3', '2027-01']);
  // Janeiro pago: as duas janelas têm três meses, e a frase some.
  const settled = interest({ asOf: '2027-01-31', payments: paid(B, [...before, '2026-11', '2026-12', '2027-01']) });
  assert.deepEqual([settled.delta, settled.months_note, settled.by_operation[0].months_note, settled.open_month], ['0.00', null, null, null]);
  // Operação nova: o que parece alta também são meses a mais. Com várias operações, o total diz quantas estão assim.
  const mixed = interest({ asOf: '2027-01-31', payments: [...paid(B, [...before, '2026-11', '2026-12', '2027-01']), ...paid(A, ['2026-10', '2026-11', '2026-12', '2027-01'])] });
  assert.deepEqual([mixed.months_note, mixed.by_operation.map((row) => row.months_note)], ['1 de 2 operações com número diferente de meses lançados', ['3 meses lançados contra 1', null]]);
});

test('pago × cronograma: cada mês tem uma situação; ausência de lançamento não vira zero nem inadimplência', () => {
  const { plan } = read({ payments: [pay(A, '2026-10', { principal_amount: '800.00' }), pay(A, '2026-11', { principal_amount: '700.00' }), pay(B, '2026-10', { principal_amount: '500.00' }, { paid_on: '2026-10-20' })],
    repayments: [due(A, '2026-10', '800.00'), due(A, '2026-11', '800.00'), due(A, '2026-12', '800.00'), due(B, '2026-10', '500.00')] });
  const giro = plan.operations.find((row) => row.facility_id === A);
  assert.deepEqual(giro.cells.map((cell) => cell.state), ['ok', 'below', 'missing']);
  assert.deepEqual([giro.cells[1].difference, giro.cells[2].paid, giro.open], ['-100.00', null, 2]);
  const equipment = plan.operations.find((row) => row.facility_id === B);
  assert.deepEqual([equipment.cells.map((cell) => cell.state), equipment.cells[0].days_late], [['late', 'none', 'none'], 5]);
  assert.equal(plan.operations[0].facility_id, A, 'quem tem mais meses a conferir vem primeiro');
  assert.deepEqual(plan.counts, { confirmed_difference: 1, explainable_difference: 1, insufficient_data: 1, matched: 1, not_due: 0 });
  assert.deepEqual(plan.items.map((item) => item.facility_id), [A, B, A]);
});

test('pagamento estornado sem outro no lugar: o mês diz isso, e o corrigido volta a ser comparado', () => {
  const wrong = pay(A, '2026-10', { principal_amount: '900.00' }), undo = { ...wrong, id: 'undo', entry_kind: 'reversal', reverses_payment_id: wrong.id, paid_on: '2026-11-03', verification_status: 'unverified' };
  const plan = (payments) => read({ payments, repayments: [due(A, '2026-10', '800.00')] }).plan;
  const undone = plan([wrong, undo]), cell = undone.operations[0].cells[0];
  assert.deepEqual([cell.state, cell.label, cell.paid, cell.difference], ['missing', 'Pagamento estornado, sem outro no lugar', null, null]);
  assert.deepEqual([undone.items[0].status, undone.counts.insufficient_data], ['no_payment_record', 1], 'segue oferecendo o registro do pagamento');
  const fixed = plan([wrong, undo, pay(A, '2026-10', { principal_amount: '700.00' })]);
  assert.deepEqual([fixed.operations[0].cells[0].state, fixed.items[0].category, fixed.items[0].difference], ['below', 'confirmed_difference', '-100.00']);
  // Antes da conferência, o item diz que é ela que falta; depois, não.
  const waiting = plan([wrong, undo, pay(A, '2026-10', { principal_amount: '700.00' }, { verification_status: 'unverified' })]);
  assert.deepEqual([waiting.items[0].category, waiting.items[0].awaiting_review, fixed.items[0].awaiting_review, undone.items[0].awaiting_review], ['insufficient_data', true, undefined, undefined]);
});

test('moedas separadas, real primeiro; tarifa observada é outra natureza e não entra no pago', () => {
  const { currencies, fees } = read({ payments: [pay(C, '2026-11', { interest_amount: '50.00' }, { currency: 'USD' }), pay(A, '2026-11', { interest_amount: '80.00' })],
    fees: [{ id: 'f', provider_id: 'p1', service: 'Aluguel', currency: 'BRL', period_start: '2026-11-01', period_end: '2026-11-30', observed_amount: '7140.00', verification_status: 'verified' }] });
  assert.deepEqual(currencies.map((row) => [row.currency, row.cost_total]), [['BRL', '80.00'], ['USD', '50.00']]);
  assert.deepEqual([fees.by_currency[0].total, fees.by_currency[0].by_institution[0].institution], ['7140.00', 'Atlas']);
});

test('fonte não lida volta nula, nunca vazia; sem pagamento não há moeda', () => {
  const empty = read({ payments: [], repayments: null, fees: null });
  assert.deepEqual([empty.plan, empty.fees, empty.currencies], [null, null, []]);
  assert.equal(empty.coverage.without_payments.length, 3);
});

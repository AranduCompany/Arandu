import test from 'node:test';
import assert from 'node:assert/strict';
import { missingPayoff, reconcileBalances, settledSince } from '../../../lib/finance/balance-reconciliation.mjs';
import { movementLines } from '../../../lib/finance/balance-reconciliation-copy.mjs';

// Saldo × pagamentos × cronograma (ARA-34). Valores conferidos à mão; dados sintéticos.
const today = '2026-12-24';
const facility = (more = {}) => ({ id: 'f1', name: 'Equipamentos', kind: 'term_loan', currency: 'BRL', contract_id: 'c1', legal_entity_id: 'e1', ...more });
const balance = (as_of, outstanding_amount, more = {}) => ({ facility_id: 'f1', as_of, outstanding_amount, recorded_at: `${as_of}T12:00:00Z`, source: 'import', source_reference: null, ...more });
let n = 0;
const payment = (paid_on, principal_amount, more = {}) => ({ id: `p${++n}`, facility_id: 'f1', entry_kind: 'payment', paid_on, principal_amount, currency: 'BRL', verification_status: 'verified', schedule_due_on: null, ...more });
const due = (due_on, principal_amount, schedule_version = 1) => ({ facility_id: 'f1', due_on, principal_amount, schedule_version });
const run = (more = {}) => reconcileBalances({ today, facilities: [facility()], balances: [balance('2026-10-31', '1000.00'), balance('2026-11-30', '900.00')], payments: [payment('2026-11-15', '100.00')], repayments: [], ...more });
const first = (out) => out.operations[0].movements[0];

test('saldo que fecha com os pagamentos do período, sem dizer mais do que isso', () => {
  const out = run();
  assert.deepEqual(out.counts, { compared: 1, closed: 1, open: 0, conflict: 0 });
  assert.deepEqual([first(out).change, first(out).expected, first(out).residual, first(out).reading], ['-100.00', '900.00', '0.00', null]);
});

test('o saldo acompanha o cronograma e não os lançamentos: a diferença aparece no mês em que nasceu', () => {
  const schedule = [['2026-07-15', '85592.20'], ['2026-08-15', '86448.12'], ['2026-09-15', '87312.60'], ['2026-10-15', '88185.73'], ['2026-11-15', '89067.59'], ['2026-12-15', '89958.26']];
  const out = run({ balances: [balance('2026-06-15', '2750000.00'), balance('2026-12-24', '2223435.50')], repayments: schedule.map(([on, value]) => due(on, value)),
    payments: schedule.map(([on, value]) => payment(on, on === '2026-11-15' ? '90867.59' : value, { schedule_due_on: on })) });
  const move = first(out);
  assert.deepEqual([move.state, move.reading, move.paid.principal, move.scheduled.principal, move.change, move.residual], ['open', 'schedule', '528364.50', '526564.50', '-526564.50', '1800.00']);
  assert.deepEqual(move.months, [{ month: '2026-11', paid: '90867.59', scheduled: '89067.59' }]);
});

test('cada sentido da diferença tem a sua leitura, e nenhuma afirma a causa', () => {
  const reading = (closing, payments, repayments = []) => first(run({ balances: [balance('2026-10-31', '1000.00'), balance('2026-11-30', closing)], payments, repayments })).reading;
  assert.equal(reading('900.00', []), 'no_payment');
  assert.equal(reading('900.00', [], [due('2026-11-15', '100.00')]), 'schedule_without_payment');
  assert.equal(reading('1000.00', [payment('2026-11-15', '100.00')]), 'unmoved');
  assert.equal(reading('1050.00', [payment('2026-11-15', '100.00')]), 'rose');
  assert.equal(reading('950.00', [payment('2026-11-15', '100.00')]), 'fell_less');
  assert.equal(reading('850.00', [payment('2026-11-15', '100.00')]), 'fell_more');
});

test('estorno e lançamento rejeitado não entram; o que não foi conferido entra e é contado', () => {
  const reversed = payment('2026-11-10', '40.00');
  const out = run({ payments: [payment('2026-11-15', '100.00', { verification_status: 'unverified' }), reversed, { ...payment('2026-11-12', '40.00'), entry_kind: 'reversal', reverses_payment_id: reversed.id }, payment('2026-11-20', '30.00', { verification_status: 'rejected' })] });
  assert.deepEqual([first(out).state, first(out).paid], ['closed', { principal: '100.00', entries: 1, unverified: 1, without_principal: 0 }]);
});

test('pagamento no dia do saldo: fecha de um jeito só e a suposição é dita', () => {
  const opening = first(run({ payments: [payment('2026-10-31', '100.00')] }));
  assert.deepEqual([opening.state, opening.assumed_day], ['closed', { on: '2026-10-31', side: 'from' }]);
  const closing = first(run({ balances: [balance('2026-10-31', '1000.00'), balance('2026-11-30', '1000.00')], payments: [payment('2026-11-30', '100.00')] }));
  assert.deepEqual([closing.state, closing.assumed_day], ['closed', { on: '2026-11-30', side: 'to' }]);
  assert.equal(first(run()).assumed_day, null);
});

test('dois períodos que se compensam são defasagem; três saldos geram dois períodos, do mais novo para o mais antigo', () => {
  const balances = [balance('2026-09-30', '1000.00'), balance('2026-10-31', '900.00'), balance('2026-11-30', '900.00')];
  const out = run({ balances, payments: [payment('2026-11-03', '100.00')] });
  assert.deepEqual(out.operations[0].movements.map((m) => [m.to.as_of, m.state, m.residual]), [['2026-11-30', 'timing', '100.00'], ['2026-10-31', 'timing', '-100.00']]);
  assert.equal(out.operations[0].state, 'closed');
});

test('operação encerrada: só o período da quitação, com o principal que falta lançar', () => {
  const closed = { facilities: [facility({ status: 'matured' })], balances: [balance('2026-08-31', '1200.00'), balance('2026-10-31', '1000.00'), balance('2026-12-15', '0.00')] };
  const bare = run({ ...closed, payments: [] }).operations[0];
  assert.deepEqual([bare.state, bare.movements.length, bare.movements[0].reading], ['open', 1, 'no_payment'], 'o período de agosto, já encerrado, não volta como pendência');
  assert.deepEqual(missingPayoff(bare), { on: '2026-12-15', principal: '1000.00', opening: '1000.00', opening_on: '2026-10-31' });
  // Parte já lançada: falta só a diferença, e o texto não afirma a causa.
  const part = run({ ...closed, payments: [payment('2026-11-15', '300.00')] }).operations[0];
  assert.equal(missingPayoff(part).principal, '700.00');
  assert.match(movementLines(part.movements[0], 'BRL')[1], /o principal lançado não chega ao saldo que havia\. Pode faltar o pagamento da quitação\.$/);
  const paid = run({ ...closed, payments: [payment('2026-12-15', '1000.00')] }).operations[0];
  assert.deepEqual([paid.state, missingPayoff(paid)], ['closed', null]);
  // Principal lançado a mais não é quitação que falta.
  assert.equal(missingPayoff(run({ ...closed, payments: [payment('2026-12-15', '1100.00')] }).operations[0]), null);
  assert.equal(missingPayoff(run({ payments: [] }).operations[0]), null, 'operação ativa não tem quitação');
  // Em 29 de fevereiro, o mesmo dia do ano anterior não existe, e a consulta ao banco falharia.
  assert.deepEqual(['2026-12-27', '2028-02-29'].map(settledSince), ['2025-12-27', '2027-02-28']);
});

test('encerrada sem saldo zero, com um saldo só ou há mais de um ano não entra nem é dita como não conferida', () => {
  const none = (balances) => { const out = run({ facilities: [facility({ status: 'matured' })], balances, payments: [] }); return [out.operations.length, out.outside.length]; };
  assert.deepEqual(none([balance('2026-10-31', '1000.00'), balance('2026-11-30', '900.00')]), [0, 0]);
  assert.deepEqual(none([balance('2026-11-30', '0.00')]), [0, 0]);
  assert.deepEqual(none([balance('2025-10-31', '1000.00'), balance('2025-12-23', '0.00')]), [0, 0]);
  assert.deepEqual(none([balance('2025-10-31', '1000.00'), balance('2025-12-24', '0.00')]), [1, 0]);
});

test('de cada data vale o registro mais novo; dois valores no mesmo instante são conflito', () => {
  const corrected = balance('2026-11-30', '900.00', { recorded_at: '2026-12-02T12:00:00Z' });
  assert.equal(first(run({ balances: [balance('2026-10-31', '1000.00'), balance('2026-11-30', '950.00'), corrected] })).state, 'closed');
  const clash = run({ balances: [balance('2026-10-31', '1000.00'), balance('2026-11-30', '900.00'), balance('2026-11-30', '910.00')] });
  assert.deepEqual([clash.operations[0].state, first(clash).to.outstanding, clash.counts.conflict], ['conflict', null, 1]);
});

test('o que não dá para conferir fica de fora com o motivo; ausência nunca vira zero', () => {
  const out = (more) => run(more).outside.map((row) => row.reason);
  assert.deepEqual(out({ balances: [balance('2026-11-30', '900.00')] }), ['single']);
  assert.deepEqual(out({ balances: [balance('2026-11-30', null), balance('2026-10-31', '10.00')] }), ['single'], 'saldo sem valor não é zero');
  assert.deepEqual(out({ balances: [] }), ['no_balance']);
  assert.deepEqual(out({ facilities: [facility({ kind: 'revolving_credit' })] }), ['revolving']);
  assert.deepEqual(out({ payments: null }), ['unread']);
  assert.deepEqual(out({ payments: [payment('2026-11-15', '100.00', { currency: 'USD' })] }), ['currency']);
  assert.deepEqual(out({ balances: [balance('2026-10-31', '1000.00'), balance('2027-01-31', '900.00')] }), ['single'], 'saldo de data futura não entra');
});

test('lançamento sem principal é contado, e cronograma não lido ou sem parcela no período não vira parcela zero', () => {
  const blank = first(run({ payments: [payment('2026-11-15', null)] }));
  assert.deepEqual([blank.state, blank.paid.without_principal, blank.reading], ['open', 1, 'fell_more']);
  assert.equal(first(run({ repayments: null })).scheduled, null);
  assert.equal(first(run({ repayments: [due('2027-01-15', '100.00')] })).scheduled, null);
  // Só a versão mais nova do cronograma conta.
  assert.equal(first(run({ repayments: [due('2026-11-15', '999.00', 1), due('2026-11-15', '100.00', 2)] })).scheduled.principal, '100.00');
});

test('a que não fecha vem antes, e a maior diferença antes das outras da mesma moeda', () => {
  const ids = ['a', 'b', 'c'], closing = { a: '900.00', b: '890.00', c: '700.00' };
  const out = run({ facilities: ids.map((id) => facility({ id, name: id })), balances: ids.flatMap((id) => [balance('2026-10-31', '1000.00', { facility_id: id }), balance('2026-11-30', closing[id], { facility_id: id })]),
    payments: ids.map((id) => payment('2026-11-15', '100.00', { facility_id: id })) });
  assert.deepEqual(out.operations.map((row) => row.operation), ['c', 'b', 'a']);
});

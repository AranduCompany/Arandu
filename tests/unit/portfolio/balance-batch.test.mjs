import test from 'node:test';
import assert from 'node:assert/strict';
import { dueSinceBalance, operationsToBalance, readBalance, timesRecorded } from '../../../lib/finance/balance-batch.mjs';

const TODAY = '2026-12-27';
const facility = (id, over = {}) => ({ id, name: `Giro ${id}`, provider_name: 'Banco B', kind: 'term_loan', status: 'active', currency: 'BRL', approved_limit: null, starts_on: '2026-01-10', schedule_version: 1, ...over });
const saved = (facility_id, as_of, outstanding_amount, over = {}) => ({ facility_id, as_of, recorded_at: `${as_of}T12:00:00Z`, outstanding_amount, used_limit_amount: null, source: 'statement', source_reference: null, ...over });
const parcel = (facility_id, due_on, principal_amount, schedule_version = 1) => ({ facility_id, due_on, principal_amount, schedule_version });
/** Uma operação como a tela a recebe, com o cronograma vigente separado entre o que já venceu e o que vem pela frente. */
function rowOf(over = {}, balances = [saved('a', '2026-10-31', '1200000.00')], repayments = []) {
  const facilities = [facility('a', over)];
  const { ready } = operationsToBalance({ facilities, balances, due: dueSinceBalance({ facilities, balances, repayments, today: TODAY }), today: TODAY,
    ahead: [{ facility_id: 'a', cashflows: repayments.filter((row) => row.due_on >= TODAY).map((row) => ({ due_on: row.due_on, principal: Number(row.principal_amount) })) }] });
  return ready[0];
}
const texts = (read) => read.notes.map((note) => note.text);

test('a lista segue os extratos: por instituição, com o saldo mais antigo primeiro; encerrada, futura e vencida não pedem saldo', () => {
  const facilities = [facility('a'), facility('b'), facility('c', { provider_name: 'Banco A' }), facility('d', { status: 'matured' }), facility('e', { starts_on: '2027-02-01' }), facility('f'), facility('g')];
  const { ready, ending } = operationsToBalance({ facilities, balances: [saved('a', '2026-11-30', 1), saved('b', '2026-09-30', 1), saved('f', '2026-09-01', 1)], leftovers: [{ facility_id: 'f' }], today: TODAY });
  assert.deepEqual(ready.map((row) => row.facility.id), ['c', 'g', 'b', 'a']);
  assert.deepEqual(ending.map((row) => row.id), ['f']);
});

test('em branco não entra; o que foi digitado mostra a variação contra o último saldo', () => {
  const row = rowOf();
  assert.equal(readBalance(row, { outstanding: '', used: '' }, '2026-11-30', TODAY), null);
  const read = readBalance(row, { outstanding: '1150000.10' }, '2026-11-30', TODAY);
  assert.deepEqual([read.errors, read.notes, read.change.kind, read.change.delta, read.values], [{}, [], 'newer', -49999.9, { outstanding_amount: 1150000.1, used_limit_amount: null }]);
  assert.equal(readBalance(rowOf({}, []), { outstanding: '10' }, '2026-11-30', TODAY).change.kind, 'first');
  assert.equal(readBalance(row, { outstanding: '10' }, '2026-09-30', TODAY).change.kind, 'older');
});

test('o mesmo saldo na mesma data não é gravado outra vez; o uso não passa do limite registrado', () => {
  assert.match(readBalance(rowOf(), { outstanding: '1200000' }, '2026-10-31', TODAY).errors.outstanding, /Já registrado com este valor em 31\/10\/2026/);
  assert.deepEqual(readBalance(rowOf(), { outstanding: '1100000' }, '2026-10-31', TODAY).errors, {});
  const line = rowOf({ kind: 'revolving_credit', approved_limit: '500000.00' }, []);
  assert.equal(line.uses_limit, true);
  assert.match(readBalance(line, { used: '500000.01' }, '2026-11-30', TODAY).errors.used, /limite aprovado registrado, de R\$ 500\.000,00/);
  assert.deepEqual(readBalance(line, { used: '500000' }, '2026-11-30', TODAY).errors, {});
});

test('um saldo novo substitui a fotografia inteira: o campo que ficou em branco deixa de aparecer, e isso é dito', () => {
  const both = rowOf({ kind: 'revolving_credit', approved_limit: 900000 }, [saved('a', '2026-10-31', 300000, { used_limit_amount: 300000 })]);
  assert.match(texts(readBalance(both, { outstanding: '280000' }, '2026-11-30', TODAY)).join(), /Sem o uso do limite, que era de R\$ 300\.000,00/);
  assert.match(texts(readBalance(both, { used: '280000' }, '2026-11-30', TODAY)).join(), /Sem o saldo devedor, que era de R\$ 300\.000,00, a operação sai da soma da dívida/);
  assert.deepEqual(readBalance(both, { outstanding: '280000', used: '280000' }, '2026-11-30', TODAY).notes, []);
  // Saldo antigo só entra no histórico: não tira nada da leitura de hoje.
  assert.deepEqual(readBalance(both, { outstanding: '290000' }, '2026-09-30', TODAY).notes, []);
});

test('casa a mais ou a menos, saldo zero e data antes do início são avisados sem impedir a gravação', () => {
  const read = (value, asOf = '2026-11-30') => { const out = readBalance(rowOf(), { outstanding: value }, asOf, TODAY); assert.deepEqual(out.errors, {}); return texts(out).join(); };
  assert.match(read('12000000'), /dez vezes o anterior ou mais/);
  assert.match(read('120000'), /um décimo do anterior ou menos/);
  assert.equal(read('11999999'), '');
  assert.match(read('0'), /Saldo zero não encerra a operação/);
  assert.match(read('1200000', '2025-12-31'), /anterior ao início da operação, em 10\/01\/2026/);
});

test('no primeiro saldo, a referência é o principal contratado; o uso do limite não é comparado com ele', () => {
  const fresh = (facility, input) => texts(readBalance(rowOf(facility, []), input, '2026-11-30', TODAY)).join();
  assert.match(fresh({ principal_amount: '2000000.00' }, { outstanding: '20000000' }), /dez vezes o principal contratado ou mais\. Confira as casas/);
  assert.match(fresh({ principal_amount: '2000000.00' }, { outstanding: '200000' }), /um décimo do principal contratado ou menos/);
  assert.equal(fresh({ principal_amount: '2000000.00' }, { outstanding: '1950000' }), '');
  assert.equal(fresh({ principal_amount: null }, { outstanding: '20000000' }), '');
  assert.equal(fresh({ kind: 'revolving_credit', principal_amount: '2000000.00' }, { used: '100000' }), '');
});

test('o cronograma confere o número digitado, e diz quando volta a conferir', () => {
  const plan = [parcel('a', '2026-11-15', '100000.00'), parcel('a', '2026-12-15', '100000.00'), parcel('a', '2027-01-15', '1000000.00'), parcel('a', '2026-11-15', '7.00', 0)];
  const row = rowOf({}, undefined, plan);
  assert.equal(row.schedule.length, 3);
  assert.deepEqual(readBalance(row, { outstanding: '1000000' }, '2026-12-20', TODAY).notes, [{ tone: 'ok', text: 'O cronograma registrado passa a conferir com o saldo.' }]);
  const less = texts(readBalance(row, { outstanding: '900000' }, '2026-12-20', TODAY));
  assert.deepEqual(less, ['As parcelas a vencer somam mais que este saldo. Confira o valor ou atualize o cronograma.', 'Pelo cronograma, venceram R$ 200.000,00 de principal desde o último saldo; o saldo caiu R$ 300.000,00.']);
  assert.match(texts(readBalance(row, { outstanding: '1200000' }, '2026-12-20', TODAY)).join(), /venceram R\$ 200\.000,00 de principal desde o último saldo; o saldo não mudou/);
  // Saldo de novembro: a parcela de dezembro já venceu e ainda não está nele.
  assert.deepEqual(texts(readBalance(row, { outstanding: '1100000' }, '2026-11-30', TODAY)), ['Há parcela vencida depois de 30/11/2026. Com um saldo mais recente, o cronograma volta a conferir.']);
});

test('parcela no próprio dia do saldo: a conta que fecha de um dos jeitos não vira diferença', () => {
  const row = rowOf({}, undefined, [parcel('a', '2026-10-31', 50000), parcel('a', '2026-12-20', 100000), parcel('a', '2027-01-20', 1000000)]);
  const off = (value) => texts(readBalance(row, { outstanding: value }, '2026-12-20', TODAY)).filter((text) => text.startsWith('Pelo cronograma')).length;
  assert.deepEqual(['1200000', '1150000', '1100000', '1050000', '1000000'].map(off), [0, 0, 0, 0, 1]);
});

test('depois de uma resposta perdida, só conta como gravado o saldo igual em tudo, inclusive no campo em branco', () => {
  const sent = { facility_id: 'a', as_of: '2026-11-30', outstanding_amount: 100.5, used_limit_amount: null, source: 'statement', source_reference: null };
  const history = [saved('a', '2026-11-30', '100.50'), saved('b', '2026-11-30', '100.50'), saved('a', '2026-11-30', '100.50', { source: 'declared' }), saved('a', '2026-11-30', '100.50', { used_limit_amount: '0.00' }), saved('a', '2026-10-31', '100.50')];
  assert.equal(timesRecorded(history, sent), 1);
  assert.equal(timesRecorded([...history, saved('a', '2026-11-30', 100.5, { source_reference: '' })], sent), 2);
});

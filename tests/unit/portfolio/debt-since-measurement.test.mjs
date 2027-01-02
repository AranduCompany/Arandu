import test from 'node:test';
import assert from 'node:assert/strict';
import { afterMeasurementText, debtAfterMeasurement, debtSinceMeasurement, measuredBefore, riseAgainstRoom } from '../../../lib/finance/debt-since-measurement.mjs';
import { registeredDebt } from '../../../lib/finance/registered-debt.mjs';
import { indexMargin } from '../../../lib/finance/covenant-room.mjs';

const clause = (over = {}) => ({ obligation_id: 'o1', title: 'Dívida líquida / EBITDA', legal_entity_id: 'e1', contract_id: 'c1', reach: { counts: 'debt', currency: null, entities: ['e1', 'u1'] }, last_measurement: { period_end: '2027-03-31', value: '2.1' }, ...over });
const op = (facility_id, began_on, over = {}) => ({ facility_id, operation: `Operação ${facility_id}`, legal_entity_id: 'e1', contract_id: null, currency: 'BRL', outstanding: '100000.00', balance_state: 'known', began_on, ...over });
const plain = (text) => text?.replace(/\u00a0/g, ' ');

test('só conta a dívida que a cláusula mede e que começou depois do período medido', () => {
  const rows = [op('antiga', '2026-01-10'), op('no-dia', '2027-03-31'), op('nova', '2027-04-07'), op('maior', '2027-05-02', { outstanding: '900000.00' }), op('sem-inicio', undefined), op('outra-empresa', '2027-04-07', { legal_entity_id: 'e2' }),
    op('unidade', '2027-04-08', { legal_entity_id: 'u1', outstanding: '50.00' }), op('quitada', '2027-04-07', { outstanding: '0.00' }), op('sem-saldo', '2027-04-07', { outstanding: null })];
  assert.deepEqual(debtAfterMeasurement(clause(), rows).map((row) => row.facility_id), ['maior', 'nova', 'unidade']);
  // Cláusula de juros, cláusula sem medição e cláusula só em dólar não falam dessas dívidas.
  assert.deepEqual(debtAfterMeasurement(clause({ reach: { counts: 'interest', currency: null, entities: null } }), rows), []);
  assert.deepEqual(debtAfterMeasurement(clause({ last_measurement: null }), rows), []);
  assert.deepEqual(debtAfterMeasurement(clause({ reach: { counts: 'debt', currency: 'USD', entities: null } }), [...rows, op('dolar', '2027-04-07', { currency: 'USD' })]).map((row) => row.facility_id), ['dolar']);
  // Estar no mesmo contrato não basta: a cláusula pode medir só outra empresa.
  assert.deepEqual(debtAfterMeasurement(clause(), [op('contrato', '2027-04-07', { contract_id: 'c1', legal_entity_id: 'e2' })]), []);
});

test('a frase dá o nome, o valor na moeda da dívida e quantas ficaram de fora', () => {
  assert.equal(plain(afterMeasurementText(clause(), [op('nova', '2027-04-07')])), 'A medição de 31/03/2027 não inclui 1 dívida que começou depois: Operação nova, R$ 100.000,00.');
  assert.match(plain(afterMeasurementText(clause(), ['a', 'b', 'c'].map((id) => op(id, '2027-04-07', { currency: id === 'a' ? 'USD' : 'BRL' })))), /^A medição de 31\/03\/2027 não inclui 3 dívidas que começaram depois: Operação a, US\$ 100\.000,00; Operação b, R\$ 100\.000,00; e mais 1\.$/);
  assert.equal(afterMeasurementText(clause(), [op('antiga', '2026-01-10')]), null);
  assert.equal(measuredBefore(clause(), { starts_on: '2027-04-07' }), true);
  assert.equal(measuredBefore(clause(), { starts_on: '2027-03-01' }), false);
  assert.equal(measuredBefore(clause(), { starts_on: null }), false);
});

const facility = (id, over = {}) => ({ id, name: `Operação ${id}`, legal_entity_id: 'e1', currency: 'BRL', status: 'active', starts_on: '2026-01-01', maturity_on: '2029-01-01', schedule_version: 1, ...over });
const balance = (facility_id, as_of, outstanding_amount) => ({ id: `${facility_id}-${as_of}`, facility_id, as_of, recorded_at: `${as_of}T12:00:00Z`, outstanding_amount });
const at = (on, facilities, balances) => registeredDebt({ on, facilities, balances: balances.filter((row) => row.as_of <= on), repayments: [], payments: [] });

test('dívida do fim do período para hoje: diferença por moeda, o que entrou e o que saiu', () => {
  const facilities = [facility('a'), facility('b', { starts_on: '2027-04-07' }), facility('us', { currency: 'USD' })];
  const balances = [balance('a', '2027-03-31', '1000000.00'), balance('us', '2027-03-31', '300.00'), balance('a', '2027-04-10', '900000.00'), balance('b', '2027-04-07', '250000.00')];
  const change = debtSinceMeasurement(at('2027-03-31', facilities, balances), at('2027-04-10', facilities, balances));
  assert.equal(change.state, 'moved');
  assert.deepEqual(change.currencies, [{ currency: 'BRL', before: '1000000.00', after: '1150000.00', delta: '150000.00', share_pct: 15 }, { currency: 'USD', before: '300.00', after: '300.00', delta: '0.00', share_pct: 0 }]);
  assert.deepEqual([change.entered.map((row) => row.facility_id), change.left], [['b'], []]);
  // Nada mudou: não há o que dizer.
  assert.equal(debtSinceMeasurement(at('2027-03-31', facilities, balances), at('2027-04-01', facilities, balances)).state, 'same');
});

test('sem saldo em um dos dias não há diferença, mas a dívida nova continua dita', () => {
  const facilities = [facility('a'), facility('b', { starts_on: '2027-04-07' })];
  const change = debtSinceMeasurement(at('2027-03-31', facilities, []), at('2027-04-10', facilities, [balance('b', '2027-04-07', '250000.00')]));
  assert.deepEqual([change.state, change.currencies, change.entered.map((row) => row.facility_id)], ['partial', [], ['b']]);
});

test('primeira dívida da empresa: há valor novo e nenhuma porcentagem sobre zero', () => {
  const facilities = [facility('b', { starts_on: '2027-04-07' })];
  const change = debtSinceMeasurement(at('2027-03-31', facilities, []), at('2027-04-10', facilities, [balance('b', '2027-04-07', '250000.00')]));
  assert.deepEqual([change.state, change.currencies], ['moved', [{ currency: 'BRL', before: '0.00', after: '250000.00', delta: '250000.00', share_pct: null }]]);
  assert.equal(riseAgainstRoom(change, { margin: { within: true, other_pct: 10 }, net: false }), null);
});

test('alta diante da folga: só na dívida bruta, com medição dentro do limite, uma moeda e soma completa', () => {
  const change = (share_pct, over = {}) => ({ state: 'moved', currencies: [{ currency: 'BRL', before: '100.00', after: '120.00', delta: '20.00', share_pct }], entered: [], left: [], ...over });
  const margin = indexMargin({ metric: 'Dívida bruta / EBITDA', operator: 'le', threshold: '2.5', unit: 'ratio', measured_value: '2' }, 'Dívida bruta / EBITDA');
  assert.deepEqual([margin.within, margin.other_pct], [true, 25]);
  const read = (c, over = {}) => riseAgainstRoom(c, { margin, net: false, ...over });
  assert.deepEqual([read(change(30)).reach, read(change(25)).reach, read(change(10)).reach], ['beyond', 'level', 'within']);
  assert.equal(read(change(30), { net: true }), null);
  assert.equal(read(change(30), { margin: { ...margin, within: false } }), null);
  assert.equal(read(change(30), { margin: null }), null);
  assert.equal(read({ ...change(30), state: 'partial' }), null);
  assert.equal(read({ ...change(30), currencies: [...change(30).currencies, { currency: 'USD', before: '1.00', after: '2.00', delta: '1.00', share_pct: 100 }] }), null);
  assert.equal(read({ ...change(30), currencies: [{ currency: 'BRL', before: '120.00', after: '100.00', delta: '-20.00', share_pct: 16.7 }] }), null);
});

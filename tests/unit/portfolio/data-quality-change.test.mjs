import test from 'node:test';
import assert from 'node:assert/strict';
import { QUALITY_DIMENSIONS } from '../../../lib/finance/data-quality.mjs';
import { QUALITY_GAINS, qualityChange, qualityMark } from '../../../lib/finance/data-quality-change.mjs';

const KEYS = QUALITY_DIMENSIONS.map((d) => d.key);
const op = (id, states = {}, more = {}) => {
  const cells = Object.fromEntries(KEYS.map((key) => [key, { state: states[key] ?? 'ok' }]));
  return { facility_id: id, operation: `Operação ${id}`, cells, ready: Object.values(cells).every((cell) => ['ok', 'none'].includes(cell.state)), ...more };
};
const reading = (operations, money = [['BRL', '100.00']]) => ({ dimensions: QUALITY_DIMENSIONS, operations, operations_total: operations.length, operations_ready: operations.filter((o) => o.ready).length,
  by_currency: money.map(([currency, outstanding_ready]) => ({ currency, outstanding_ready })) });

test('todo dado conferido diz o que passa a valer quando fica em dia', () => assert.deepEqual(Object.keys(QUALITY_GAINS), KEYS));

test('nada mudou, ou não há conferência anterior: nenhuma melhoria é afirmada', () => {
  const data = reading([op('a', { balance: 'gap' })]);
  assert.equal(qualityChange(null, data), null);
  assert.equal(qualityChange(qualityMark(data), data), null);
});

test('dado corrigido: sai de pendente, a operação completa e o saldo dela entra, por moeda', () => {
  const change = qualityChange(qualityMark(reading([op('a', { balance: 'gap', schedule: 'waits' }), op('b')], [['BRL', '100.00'], ['USD', null]])), reading([op('a'), op('b')], [['BRL', '350.00'], ['USD', '9.00']]));
  assert.deepEqual(change.resolved.map((row) => [row.facility_id, row.complete, row.items.map((item) => item.key)]), [['a', true, ['balance', 'schedule']]]);
  assert.deepEqual([change.ready, change.total, change.reopened], [[1, 2], [2, 2], []]);
  // Dólar sem saldo antes: não há "de zero para nove".
  assert.deepEqual(change.money, [{ currency: 'BRL', before: '100.00', now: '350.00' }]);
});

test('saldo que só estava antigo já contava na dívida: atualizar não diz que ele passou a contar', () => {
  const gain = (state) => qualityChange(qualityMark(reading([op('a', { balance: state })])), reading([op('a')])).resolved[0].items[0].gain;
  assert.equal(gain('gap'), QUALITY_GAINS.balance);
  assert.doesNotMatch(gain('check'), /Passa a contar/);
});

test('leitura que falhou numa das pontas não vira melhoria nem piora', () => {
  assert.equal(qualityChange(qualityMark(reading([op('a', { payments: 'unread' })])), reading([op('a')])), null);
  assert.equal(qualityChange(qualityMark(reading([op('a')])), reading([op('a', { payments: 'unread' })])), null);
});

test('dado que voltou a pendente é dito; falta que virou conferência ainda não está em dia', () => {
  const change = qualityChange(qualityMark(reading([op('a'), op('b', { review: 'gap' })])), reading([op('a', { schedule: 'gap' }), op('b', { review: 'check' })]));
  assert.deepEqual(change.reopened.map((row) => [row.facility_id, row.items.map((item) => item.key)]), [['a', ['schedule']]]);
  assert.deepEqual(change.resolved, []);
});

test('operação nova ou encerrada muda o total, sem contar como dado corrigido', () => {
  const change = qualityChange(qualityMark(reading([op('a'), op('b', { balance: 'gap' })])), reading([op('a'), op('c')]));
  assert.deepEqual([change.added, change.removed, change.resolved, change.reopened], [1, 1, [], []]);
});

test('o retrato guardado na aba não leva nome nem valor de operação', () => {
  const text = JSON.stringify(qualityMark(reading([op('a', {}, { outstanding: '777.00', institution: 'Banco X' })])));
  assert.doesNotMatch(text, /Operação|777|Banco/);
});

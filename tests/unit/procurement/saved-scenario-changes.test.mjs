import test from 'node:test';
import assert from 'node:assert/strict';
import { savedChange, savedMoment } from '../../../lib/finance/saved-scenario-changes.mjs';
import { twinChanges } from '../../../lib/finance/twin-changes.mjs';

const endOf = (day) => `${day}T23:59:59.999Z`;

test('momento dos registros usados: a gravação, ou o fim do corte quando ele é anterior', () => {
  assert.equal(savedMoment({ saved_at: '2026-12-10T15:00:00Z', as_of: '2026-12-10' }, endOf), '2026-12-10T15:00:00.000Z');
  assert.equal(savedMoment({ saved_at: '2026-12-10T15:00:00Z', as_of: '2026-11-30' }, endOf), '2026-11-30T23:59:59.999Z');
  assert.equal(savedMoment({ saved_at: '2026-12-10T15:00:00Z' }, endOf), '2026-12-10T15:00:00.000Z');
  for (const saved_at of [null, undefined, '', 'ontem']) assert.equal(savedMoment({ saved_at, as_of: '2026-12-10' }, endOf), null, 'sem gravação não há de onde comparar');
});

test('diz o que mudou com o texto do Digital Twin e não afirma que o resultado mudou', () => {
  const since = '2026-12-10T15:00:00.000Z', until = '2026-12-24T12:00:00.000Z';
  const row = (balance) => ({ facility_id: 'a', name: 'Giro CDI', legal_entity_id: 'e', contract_id: null, currency: 'BRL', indexer: 'cdi', status: 'active', balance: { as_of: '2026-12-01', outstanding: balance, conflict: false } });
  const compare = (after, over = {}) => savedChange({ id: 's', at: since }, twinChanges({ since, until, before: [row('100.00')], after: [row(after)], payments: [], periods: [], measurements: [], reviews: [], ...over }));
  assert.deepEqual(compare('100.00'), { id: 's', since, reopens: false, unread: [], operations: [], covenants: [] });
  assert.equal(savedChange({ id: 's', at: since, form: { kind: 'liquidity', values: {} } }, { operations: [], covenants: [], unread: [] }).reopens, true);
  const moved = compare('80.00');
  assert.deepEqual([moved.operations[0].facility_id, moved.operations[0].name], ['a', 'Giro CDI']);
  assert.match(moved.operations[0].lines[0], /Saldo de .*100,00 para .*80,00/);
  assert.deepEqual(compare('100.00', { payments: null, reviews: null }).unread, ['payments', 'covenants'], 'fonte não lida não vira "sem mudança"');
});

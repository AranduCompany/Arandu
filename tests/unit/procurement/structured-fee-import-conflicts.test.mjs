import test from 'node:test';
import assert from 'node:assert/strict';
import { feeImportPreview } from '../../../lib/finance/structured-ingestion.mjs';

const columns = ['source_object_id', 'service', 'charging_unit', 'currency', 'period_start', 'period_end', 'observed_amount'];
const mapping = Object.fromEntries(columns.map(key => [key, key]));

function preview(entries) {
  const csv = [
    columns.join(';'),
    ...entries.map(([id, amount]) => `${id};Tarifa;one_off;BRL;2026-10-01;2026-10-01;${amount}`)
  ].join('\n');
  return feeImportPreview({
    bytes: Buffer.from(csv), format: 'csv', delimiter: ';', mapping,
    source_reference: 'Extrato banco', today: '2026-11-01'
  });
}

for (const amounts of [
  ['10,50', '10.50', '11,75'],
  ['10,50', '11,75', '10.50'],
  ['11,75', '10,50', '10.50'],
  ['11,75', '10,50', '12.00']
]) {
  test(`origem com valores divergentes bloqueia o grupo (${amounts.join(' / ')})`, () => {
    const group = amounts.map(amount => ['origem-1', amount]);
    const entries = [group[0], ['outra-origem', '2,00'], ...group.slice(1)];
    const result = preview(entries);
    assert.deepEqual(result.rows.map(row => row.state), ['conflicting', 'valid', 'conflicting', 'conflicting']);
    assert.equal(result.stats.conflicting, 3);
    assert.equal(result.stats.duplicate, 0);
    assert.equal(result.fingerprint, preview(entries).fingerprint);
  });
}

test('decimais equivalentes mantêm uma linha válida e duplicadas, sem alterar linha inválida', () => {
  const result = preview([['a', '10,50'], ['a', '10.50'], ['a', 'indefinido'], ['a', '10,500']]);
  assert.deepEqual(result.rows.map(row => row.state), ['valid', 'duplicate', 'invalid', 'duplicate']);
  assert.equal(result.rows[0].values.observed_amount, 10.5);
  assert.equal(result.rows[2].values.observed_amount, 'indefinido');
});

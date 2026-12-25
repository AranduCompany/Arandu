import test from 'node:test';
import assert from 'node:assert/strict';
import { feeImportPreview } from '../../../lib/finance/structured-ingestion.mjs';

const columns = ['source_object_id', 'service', 'charging_unit', 'currency', 'period_start', 'period_end', 'observed_amount', 'volume'];
const mapping = Object.fromEntries(columns.map(key => [key, key]));
function preview(amount, { volume = '', delimiter = ';', ...options } = {}) {
  const csv = [columns.join(delimiter), ['origem-1', 'Tarifa', 'one_off', 'BRL', '2026-10-01', '2026-10-01', amount, volume].join(delimiter)].join('\n');
  return feeImportPreview({
    bytes: Buffer.from(csv), format: 'csv', mapping, source_reference: 'Extrato banco', today: '2026-11-01',
    delimiter, ...options
  });
}

for (const [value, expected] of [['1.234,56', 1234.56], ['1.234', 1234], ['12.345.678,9', 12345678.9], ['0,000', 0], ['00042,10', 42.1]]) {
  test(`CSV pt-BR normaliza ${value} com formato declarado`, () => {
    const parsed = preview(value, { number_format: 'pt-BR' });
    assert.equal(parsed.rows[0].state, 'valid');
    assert.equal(parsed.rows[0].values.observed_amount, expected);
    assert.equal(parsed.number_format, 'pt-BR');
  });
}

for (const value of ['12.34', '1,234.56', '1 234,56', 'R$ 10,00', '0,000001', '-1,20', '=123']) {
  test(`CSV pt-BR recusa ${value} sem substituir o valor`, () => {
    const parsed = preview(value, { number_format: 'pt-BR' });
    assert.equal(parsed.rows[0].state, 'invalid');
    assert.equal(parsed.rows[0].values.observed_amount, value);
    assert.deepEqual(parsed.rows[0].errors.map(error => [error.column, error.code]), [['observed_amount', 'invalid_number']]);
    assert.match(parsed.rows[0].errors[0].suggestion, /1\.234,56/);
  });
}

test('CSV pt-BR admite seis casas de volume e recusa perda de precisão numérica', () => {
  const exact = preview('10,50', { number_format: 'pt-BR', volume: '0,000001' });
  assert.equal(exact.rows[0].state, 'valid');
  assert.equal(exact.rows[0].values.volume, 0.000001);
  const inexact = preview('10,50', { number_format: 'pt-BR', volume: '999.999.999.999,000001' });
  assert.equal(inexact.rows[0].state, 'invalid');
});

test('CSV separado por vírgulas aceita decimal entre aspas e recusa colunas excedentes', () => {
  const good = preview('"1.234,56"', { number_format: 'pt-BR', delimiter: ',' });
  assert.equal(good.rows[0].state, 'valid');
  const extra = preview('1234,56', { number_format: 'pt-BR', delimiter: ',', volume: '5' });
  assert.equal(extra.rows[0].state, 'invalid');
  assert.ok(extra.rows[0].errors.some(error => error.code === 'unexpected_columns'));
});

test('sem formato explícito, ponto continua decimal e a nova opção vincula o fingerprint', () => {
  const legacy = preview('1.230');
  assert.equal(legacy.rows[0].values.observed_amount, 1.23);
  assert.equal(legacy.number_format, undefined);
  const localized = preview('1.230', { number_format: 'pt-BR' });
  assert.equal(localized.rows[0].values.observed_amount, 1230);
  assert.notEqual(localized.fingerprint, legacy.fingerprint);
  assert.throws(() => preview('10', { number_format: 'auto' }), { code: 'invalid_import_number_format' });
  assert.throws(() => preview('10', { number_format: 'pt-BR', format: 'xlsx' }), { code: 'invalid_import_number_format' });
});

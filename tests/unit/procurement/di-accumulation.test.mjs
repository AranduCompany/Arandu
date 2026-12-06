import test from 'node:test';
import assert from 'node:assert/strict';
import { accumulateDi } from '../../../lib/finance/di-accumulation.mjs';

test('acumula taxas diárias e percentual, truncando cada produto', () => {
  assert.deepEqual(accumulateDi({ dailyRates: ['0.00050000', '0.00060000', '0.00070000'], percentage: '100.0000' }), { ok: true, factor: '1.00180107', days: 3 });
  assert.equal(accumulateDi({ dailyRates: ['0.00050000', '0.00060000', '0.00070000'], percentage: '120' }).factor, '1.00216154');
  assert.equal(accumulateDi({ dailyRates: ['0.50000000'], percentage: '0' }).factor, '1.00000000');
});

test('recusa taxas ausentes, imprecisas ou fora dos limites', () => {
  for (const input of [{}, { dailyRates: [], percentage: '100' }, { dailyRates: ['0.000000001'], percentage: '100' }, { dailyRates: [0.01], percentage: '100' }, { dailyRates: ['-0.01'], percentage: '100' }, { dailyRates: ['0.1'], percentage: '1000.0001' }, { dailyRates: ['0.1'], percentage: '' }]) assert.equal(accumulateDi(input).ok, false);
});

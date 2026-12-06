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

test('fatores históricos publicados pela CALC B3, série diária SGS 12 do Banco Central', () => {
  // B3 CALC em 06/12/2026. Período inicial inclusivo e final exclusivo.
  // Janeiro: 22 observações de 0,043739% ao dia, 02/01 a 31/01/2024.
  assert.equal(accumulateDi({ dailyRates: Array(22).fill('0.00043739'), percentage: '100' }).factor, '1.00966690');
  assert.equal(accumulateDi({ dailyRates: Array(22).fill('0.00043739'), percentage: '120' }).factor, '1.01161096');
  // Fevereiro: 19 observações de 0,041957% ao dia; Carnaval excluído.
  assert.equal(accumulateDi({ dailyRates: Array(19).fill('0.00041957'), percentage: '90' }).factor, '1.00719908');
});

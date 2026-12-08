import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSgsDi } from '../../../lib/finance/bcb-sgs-di.mjs';
const dates = { collectedAt: '2024-01-04T15:00:00.000Z', asOf: '2024-01-04' };
test('SGS 12: percentual diário vira fração exata para o simulador', () => {
  assert.deepEqual(normalizeSgsDi([{ data: '02/01/2024', valor: '0.043739' }], dates).observations, [{ date: '2024-01-02', dailyRate: '0.00043739' }]);
});
test('recusa coleta posterior à referência e observações futuras ou repetidas', () => {
  const row = { data: '02/01/2024', valor: '0.043739' };
  assert.throws(() => normalizeSgsDi([row], { ...dates, asOf: '2024-01-03' }));
  assert.throws(() => normalizeSgsDi([{ ...row, data: '05/01/2024' }], dates));
  assert.throws(() => normalizeSgsDi([row, row], dates));
});

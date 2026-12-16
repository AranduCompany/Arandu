import test from 'node:test';
import assert from 'node:assert/strict';
import { displayPeriod } from '../../../lib/finance/display-period.mjs';

test('mês e data ISO viram texto de tela; o resto passa intacto', () => {
  assert.equal(displayPeriod('2026-11'), 'nov/2026');
  assert.equal(displayPeriod('2026-01'), 'jan/2026');
  assert.equal(displayPeriod('2026-12-15'), '15/12/2026');
  for (const v of ['2026-13', '2026-02-30', 'Alta de 1 p.p.', '2026-11 ', 'R$ 1.000,00', '', null, 42]) assert.equal(displayPeriod(v), v);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { displayPeriod } from '../../../lib/finance/display-period.mjs';

test('mês e data ISO viram texto de tela; o resto passa intacto', () => {
  assert.equal(displayPeriod('2026-11'), 'nov/2026');
  assert.equal(displayPeriod('2026-01'), 'jan/2026');
  assert.equal(displayPeriod('2026-12-15'), '15/12/2026');
  for (const v of ['2026-13', '2026-02-30', 'Alta de 1 p.p.', '2026-11 ', 'R$ 1.000,00', '', null, 42]) assert.equal(displayPeriod(v), v);
});

test('instante vira dia e hora de Brasília; instante inválido passa intacto', () => {
  assert.equal(displayPeriod('2026-12-25T15:05:03.55926+00:00'), '25/12/2026 às 12:05');
  assert.equal(displayPeriod('2026-12-26T02:30:00Z'), '25/12/2026 às 23:30');
  assert.equal(displayPeriod('2026-12-25T03:00:00.000Z'), '25/12/2026 às 00:00');
  for (const v of ['2026-12-25T15:05', '2026-12-25T99:05:00Z', 'em 2026-12-25T15:05:00Z']) assert.equal(displayPeriod(v), v);
});

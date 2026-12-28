import test from 'node:test';
import assert from 'node:assert/strict';
import { measureText, presentPerformancePage } from '../../../lib/finance/performance-presenter.mjs';

test('medições do período: o que existe, o que falta revisar, e o que não foi lido', () => {
  const measured = { observation_id: 'o', review_id: 'r' }, waiting = { observation_id: 'o', review_id: null }, missing = { observation_id: null, review_id: null };
  assert.equal(measureText([measured, waiting, missing]), '2 de 3 · 1 para revisar');
  assert.equal(measureText([measured, measured]), '2 de 2');
  assert.equal(measureText([missing]), '0 de 1');
  assert.equal(measureText([]), 'Nenhuma dimensão');
  // Leitura que falhou ou passou do limite não vira zero.
  assert.equal(measureText(null), 'Não lidas agora');
});

test('cada período conta só as próprias medições e diz quem responde', () => {
  const period = (id) => ({ id, title: id, contract_id: 'c', status: 'open', review_due_on: '2026-12-29', owner_id: 'juliana' });
  const late = (today, more = {}) => presentPerformancePage({ rows: [{ ...period('a'), ...more }], contracts: [], dimensions: [], members: [], next: null, today }).rows[0];
  assert.deepEqual([late('2026-12-30').cells[3], late('2026-12-30').tones[3]], ['29/12/2026 (prazo ultrapassado)', 'late']);
  // No próprio dia ainda há prazo; encerrado não atrasa; sem o dia de hoje não se afirma nada.
  for (const row of [late('2026-12-29'), late('2027-02-01', { status: 'closed' }), late(null)]) assert.deepEqual([row.cells[3], row.tones[3]], ['29/12/2026', undefined]);
  const page = presentPerformancePage({ rows: [period('a'), period('b')], contracts: [], dimensions: [], members: [], next: null, monitor: [{ period_id: 'a', observation_id: 'o', review_id: null }, { period_id: 'b', observation_id: null, review_id: null }] });
  assert.deepEqual(page.rows.map((row) => row.cells.at(-1)), ['1 de 1 · 1 para revisar', '0 de 1']);
  assert.equal(page.rows[0].owner_id, 'juliana');
  assert.equal(page.rows[0].cells.length, page.columns.length);
});

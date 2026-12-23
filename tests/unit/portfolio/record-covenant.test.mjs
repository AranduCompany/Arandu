import test from 'node:test';
import assert from 'node:assert/strict';
import { covenantValue, currentPeriods, obligationState } from '../../../finance/src/views/record/covenant-shared.js';

const period = (id, obligation, due, status) => ({ id, obligation_id: obligation, due_on: due, facts: { status } });

test('de cada cláusula, o período mais antigo sem conclusão; sem nenhum em aberto, o último', () => {
  const rows = [period('a3', 'A', '2027-03-01', 'due_soon'), period('a1', 'A', '2026-09-01', 'compliant'), period('a2', 'A', '2026-12-01', 'awaiting_data'),
    period('b1', 'B', '2026-06-01', 'compliant'), period('b2', 'B', '2026-10-01', 'waived')];
  assert.deepEqual(currentPeriods(rows).map((p) => p.id), ['b2', 'a2']);
  assert.deepEqual(currentPeriods([]), []);
  assert.equal(currentPeriods([period('c1', 'C', '2026-01-01', undefined)])[0].id, 'c1', 'situação que o servidor não disse não conta como concluída');
});

test('valor na unidade da cláusula; ausência não vira zero', () => {
  assert.equal(covenantValue('2.50', { unit: 'ratio' }), '2,5x');
  assert.equal(covenantValue('12.5', { unit: 'percent' }), '12,5%');
  assert.match(covenantValue('1500000', { unit: 'amount', currency: 'BRL' }), /R\$\s1\.500\.000/);
  assert.equal(covenantValue('0', { unit: 'ratio' }), '0x');
  for (const none of [null, undefined, '']) assert.equal(covenantValue(none, { unit: 'ratio' }), null);
  assert.deepEqual(obligationState('estado_novo'), ['Situação não informada', 'neutral'], 'código desconhecido não aparece na tela');
});

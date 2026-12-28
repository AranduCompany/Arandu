import test from 'node:test';
import assert from 'node:assert/strict';
import { presentQualificationDetail, presentQualificationPage } from '../../../lib/finance/qualification-presenter.mjs';

// ARA-58: a data de revisão que já passou aparecia como outra qualquer, na lista e no detalhe.
const q = (more = {}) => ({ id: 'q1', provider_id: 'p1', category: 'credit', legal_entity_id: null, status: 'pending_internal_review', valid_until: null, review_due_on: '2027-01-14', ...more });
const row = (more, today) => presentQualificationPage({ rows: [q(more)], providers: [{ id: 'p1', name: 'Atlas Bank' }], entities: [], members: [], requirements: [], next: null, today }).rows[0];
const fact = (more, today) => presentQualificationDetail({ qualification: q(more), provider: { name: 'Atlas Bank' }, entity: null, requirements: [], evidence: [], exceptions: [], events: [], today }).facts.at(-1);

test('data de revisão que passou é dita na lista e no detalhe', () => {
  assert.deepEqual([row({}, '2027-01-20').cells[5], row({}, '2027-01-20').tones[5]], ['14/01/2027 (prazo ultrapassado)', 'late']);
  assert.deepEqual(fact({}, '2027-01-20'), { label: 'Revisar até', value: '14/01/2027', note: 'prazo ultrapassado', tone: 'warning' });
  assert.equal(fact({ status: 'qualified', valid_until: '2027-06-30' }, '2027-01-20').note, 'revisar até 14/01/2027, prazo ultrapassado');
});

test('no próprio dia ainda há prazo, e quem foi recusada não espera revisão', () => {
  for (const cell of [row({}, '2027-01-14'), row({ status: 'rejected' }, '2027-01-20')]) assert.deepEqual([cell.cells[5], cell.tones[5]], ['14/01/2027', undefined]);
  assert.equal(row({ review_due_on: null }, '2027-01-20').cells[5], '—');
});

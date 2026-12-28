import test from 'node:test';
import assert from 'node:assert/strict';
import { toDecide } from '../../../lib/finance/presentation.mjs';
import { presentCovenantDetail } from '../../../lib/finance/covenant-presenter.mjs';

const facts = { status: 'non_compliant', metric: 'Dívida líquida / EBITDA', operator: 'le', threshold: '2.5', unit: 'ratio', has_data: true, measured_value: '2.7', factual_result: false, measurement_id: 'm1', review_id: 'r1' };
const period = { id: 'p1', title: 'Dívida líquida / EBITDA', kind: 'financial_covenant', obligation_version: 1, period_start: '2026-09-01', period_end: '2026-11-30', due_on: '2026-12-03', source_clause: 'Cláusula 11.2', facts };
const detail = (waivers) => presentCovenantDetail({ period, measurements: [], evidence: [], reviews: [], waivers, members: [], contracts: [], providers: [], entities: [] }).actions;
const waiver = (id, until) => ({ id, status: 'requested', valid_until: until, version: 1, requested_by: 'u1', reason: 'Pedido', controls: 'Relatório mensal' });

test('quem decide escolhe: a lista começa vazia e guarda as opções na ordem', () => {
  assert.deepEqual(toDecide([['approved', 'Aprovar'], ['rejected', 'Rejeitar']]), [['', 'Escolha'], ['approved', 'Aprovar'], ['rejected', 'Rejeitar']]);
});

test('revisar a medição e decidir a exceção não trazem conclusão pronta, e a escolha é obrigatória', () => {
  const actions = detail([waiver('w1', '2027-02-28')]);
  for (const post of ['covenants/review', 'covenants/decide-waiver']) {
    const [, , choices, attrs] = actions.find((form) => form.post === post).fields[0];
    assert.equal(choices[0][0], '', post);
    assert.equal(attrs.required, true, post);
  }
  assert.equal(actions.find((form) => form.post === 'covenants/review').title, 'Revisar a medição');
});

test('dois pedidos de exceção abertos se distinguem pela validade; um só não precisa dela', () => {
  const labels = (waivers) => detail(waivers).filter((form) => form.post === 'covenants/decide-waiver').map((form) => form.label);
  assert.deepEqual(labels([waiver('w1', '2027-02-28')]), ['Decidir exceção']);
  assert.deepEqual(labels([waiver('w1', '2027-02-28'), waiver('w2', '2027-03-31')]), ['Decidir exceção até 28/02/2027', 'Decidir exceção até 31/03/2027']);
});

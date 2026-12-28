import test from 'node:test';
import assert from 'node:assert/strict';
import { boardStep, canTakeStep, measurementPreview, periodActions } from '../../../lib/finance/covenant-actions.mjs';
import { presentCovenantDetail } from '../../../lib/finance/covenant-presenter.mjs';

const TODAY = '2026-12-24';
const facts = { status: 'awaiting_data', has_data: false, metric: 'Dívida líquida / EBITDA', operator: 'le', threshold: '2.5', unit: 'ratio', measurement_id: null, evidence_id: null, review_id: null, factual_result: null };
const record = (over = {}, more = {}) => ({ id: 'p1', obligation_id: 'o1', obligation_version: 1, title: 'Alavancagem', kind: 'financial_covenant', period_start: '2026-09-01', period_end: '2026-11-30', due_on: '2026-12-03', ...more, facts: { ...facts, ...over } });
const run = (r, role, viewerId, extra = {}) => {
  const waivers = extra.waivers ?? [];
  const { actions } = presentCovenantDetail({ period: r, measurements: extra.measurements ?? [], evidence: [], reviews: [], waivers });
  return periodActions({ forms: actions, role, viewerId, record: r, today: TODAY, ...extra });
};
const posts = (list) => list.map((form) => form.post);
const MEASURED = { status: 'under_review', has_data: true, measurement_id: 'm1', measured_value: '2.7', factual_result: false };

test('analista registra medição e pede exceção, como o banco aceita; não revisa nem cancela', () => {
  const out = run(record(), 'analyst', 'rafael');
  assert.equal(out.step, 'measure');
  assert.deepEqual(posts(out.main), ['covenants/data']);
  assert.deepEqual(posts(out.more), ['covenants/waiver']);
});

test('leitor não recebe ação', () => {
  const out = run(record(), 'viewer', 'eva');
  assert.deepEqual([out.main, out.more], [[], []]);
});

test('quem mediu não recebe a conclusão da revisão; a tela aponta para outra pessoa', () => {
  const measurements = [{ id: 'm1', recorded_by: 'juliana' }];
  const own = run(record(MEASURED), 'finance_manager', 'juliana', { measurements });
  assert.equal(own.step, 'review');
  assert.equal(own.reviewByOther, true);
  assert.ok(!posts(own.main).includes('covenants/review'));
  const [, , left, attrs] = own.more.find((form) => form.post === 'covenants/review').fields[0];
  // Nada vem escolhido: a primeira opção é vazia, e o campo é obrigatório.
  assert.deepEqual([left.map(([value]) => value), attrs], [['', 'under_review', 'not_applicable'], { required: true }]);
  const other = run(record(MEASURED), 'admin', 'helena', { measurements });
  assert.equal(other.main[0].post, 'covenants/review');
  assert.equal(other.reviewByOther, false);
});

test('descumprimento revisado: pedir exceção vem primeiro', () => {
  const out = run(record({ ...MEASURED, status: 'non_compliant', review_id: 'r1' }), 'finance_manager', 'helena', { measurements: [{ id: 'm1', recorded_by: 'juliana' }] });
  assert.equal(out.step, 'treat');
  assert.equal(out.main[0].post, 'covenants/waiver');
});

test('quem pediu a exceção não a decide', () => {
  const waivers = [{ id: 'w1', status: 'requested', valid_until: '2027-01-31', version: 1, requested_by: 'juliana' }];
  const own = run(record({ ...MEASURED, status: 'non_compliant', review_id: 'r1' }), 'finance_manager', 'juliana', { waivers });
  assert.ok(!posts([...own.main, ...own.more]).includes('covenants/decide-waiver'));
  assert.deepEqual(own.notes, [{ key: 'own_waiver' }]);
  assert.equal(run(record({ ...MEASURED, status: 'non_compliant', review_id: 'r1' }), 'admin', 'helena', { waivers }).main[0].post, 'covenants/decide-waiver');
});

test('período que ainda não acabou não recebe medição, e a tela diz a partir de quando', () => {
  const out = run(record({ status: 'due_soon' }, { period_end: '2026-12-31', due_on: '2027-01-05' }), 'admin', 'helena');
  assert.equal(out.step, null);
  assert.ok(!posts(out.main).includes('covenants/data'));
  assert.deepEqual(out.notes, [{ key: 'early', on: '2026-12-31' }]);
});

test('prévia do valor digitado: dentro, no limite, fora; sem número nada é dito', () => {
  assert.deepEqual(measurementPreview('2.3', facts), { within: true, distance: '0.2' });
  assert.deepEqual(measurementPreview('2.5', facts), { within: true, distance: '0' });
  assert.deepEqual(measurementPreview('2.75', facts), { within: false, distance: '0.25' });
  assert.deepEqual(measurementPreview('1.8', { operator: 'ge', threshold: '2' }), { within: false, distance: '0.2' });
  for (const value of ['', 'abc', null]) assert.equal(measurementPreview(value, facts), null);
  assert.equal(measurementPreview('2', { operator: null, threshold: null }), null);
});

test('na lista, o papel decide o verbo do botão', () => {
  assert.equal(canTakeStep('analyst', 'measure'), true);
  assert.equal(canTakeStep('analyst', 'review'), false);
  assert.equal(canTakeStep('viewer', 'deliver'), false);
  assert.equal(canTakeStep('admin', 'decide'), true);
});

test('medir de novo depois de uma revisão pede revisão nova', () => {
  const out = run(record({ ...MEASURED, measurement_id: 'm2', review_id: 'r1' }), 'admin', 'helena', { measurements: [{ id: 'm1', recorded_by: 'helena' }, { id: 'm2', recorded_by: 'juliana' }] });
  assert.equal(out.step, 'review');
  assert.equal(out.main[0].post, 'covenants/review');
});

test('na lista, o passo só é oferecido a quem pode dá-lo: quem mediu não revisa e quem pediu não decide', () => {
  const at = (step, by, viewer) => { const { able, own, label } = boardStep({ step, by }, viewer); return [able, Boolean(own), label]; };
  const ana = { id: 'ana', role: 'finance_manager' }, bia = { id: 'bia', role: 'admin' }, caio = { id: 'caio', role: 'analyst' };
  assert.deepEqual(at('review', 'ana', ana), [false, true, 'Ver período']);
  assert.deepEqual(at('review', 'ana', bia), [true, false, 'Revisar período']);
  assert.deepEqual(at('decide', 'ana', ana), [false, true, 'Ver período']);
  assert.deepEqual(at('decide', 'ana', bia), [true, false, 'Decidir exceção']);
  // Pelo papel, analista não revisa de qualquer forma: o motivo não é ter registrado.
  assert.deepEqual(at('review', 'caio', caio), [false, false, 'Ver período']);
  // Registrar de novo o que a própria pessoa mediu continua sendo dela, e sem saber quem registrou vale o papel.
  assert.deepEqual(at('measure', null, caio), [true, false, 'Registrar medição']);
  assert.deepEqual(at('review', null, ana), [true, false, 'Revisar período']);
  assert.match(boardStep({ step: 'decide', by: 'ana' }, ana).text, /precisa ser de outra pessoa/);
});

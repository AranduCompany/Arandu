import test from 'node:test';
import assert from 'node:assert/strict';
import { covenantBoard, gaugeScale } from '../../../lib/finance/covenant-board.mjs';

const TODAY = '2026-12-23';
let n = 0;
const period = (clause, due, facts = {}, more = {}) => ({ id: `p${n += 1}`, obligation_id: clause, title: clause, kind: 'financial_covenant', due_on: due, period_start: '2026-01-01', period_end: due, cancellation_reason: null,
  facts: { metric: 'Dívida / EBITDA', operator: 'le', threshold: '2.5', unit: 'ratio', status: 'not_due', has_data: false, measured_value: null, factual_result: null, review_id: null, ...facts }, ...more });
const measured = (value, within, more = {}) => ({ has_data: true, measured_value: value, factual_result: within, status: 'compliant', review_id: 'r', ...more });

test('uma linha por cláusula: o período aberto mais antigo pede a ação e a última medição vem do anterior', () => {
  const { items, counts, late } = covenantBoard({ today: TODAY, rows: [period('A', '2026-09-03', measured('2.1', true)), period('A', '2026-12-03', { status: 'awaiting_data' }), period('A', '2027-03-03')] });
  assert.equal(items.length, 1);
  assert.deepEqual([items[0].due_on, items[0].step, items[0].late, items[0].group, items[0].periods], ['2026-12-03', 'measure', true, 'act', 3]);
  assert.deepEqual(items[0].last, { period_id: 'p1', value: '2.1', period_end: '2026-09-03', within_limit: true, status: 'compliant', waiver_until: null, headroom: '0.4' });
  assert.deepEqual(counts, { act: 1, watch: 0, done: 0 });
  assert.equal(late, 1);
});

test('exceção aprovada: a linha passa ao próximo período, e a última medição continua dizendo até quando a exceção vale', () => {
  const { items: [item] } = covenantBoard({ today: TODAY, rows: [period('A', '2026-12-03', measured('2.5852', false, { status: 'waived', waiver_until: '2027-02-28' })), period('A', '2027-03-03')] });
  assert.deepEqual([item.status, item.step, item.due_on, item.late], ['not_due', null, '2027-03-03', false]);
  assert.deepEqual([item.last.within_limit, item.last.status, item.last.waiver_until], [false, 'waived', '2027-02-28']);
  // Concluído como não cumprido, o prazo de medir já passou: não é atraso, nem enquanto a exceção espera decisão.
  const breach = period('B', '2026-12-03', measured('2.9', false, { status: 'non_compliant' }));
  assert.deepEqual([null, 'requested'].map((status) => { const [row] = covenantBoard({ today: TODAY, rows: [breach], waivers: status ? [{ period_id: breach.id, status, requested_by: 'ana' }] : [] }).items; return [row.step, row.late, row.by]; }), [['treat', false, null], ['decide', false, 'ana']]);
});

test('próximo passo por estado: medir, entregar, revisar, decidir exceção, tratar; dentro do limite sem revisão não é conclusão', () => {
  const rows = [period('medir', '2026-12-30', { status: 'due_soon' }, { period_end: '2026-11-30' }), period('entregar', '2026-12-30', { status: 'due_soon', metric: null }), period('revisar', '2026-12-30', measured('2.0', true, { status: 'under_review', review_id: null })),
    period('tratar', '2026-11-30', measured('2.9', false, { status: 'non_compliant' })), period('exceção', '2026-11-30', measured('2.9', false, { status: 'under_review', review_id: null })), period('vigente', '2026-10-24', measured('2.9', false, { status: 'waived', waiver_until: '2027-01-17' })),
    period('futuro', '2027-06-30'), period('feito', '2026-11-30', measured('1.0', true)), period('cancelado', '2026-12-30', { status: 'due_soon' }, { cancellation_reason: 'x' })];
  const { items, outside } = covenantBoard({ today: TODAY, rows, waivers: [{ period_id: rows[4].id, status: 'requested' }] });
  // Exceção à espera de decisão e prazo vencido primeiro; o que já foi concluído fica por último.
  assert.deepEqual(items.map((i) => [i.title, i.step, i.group]), [['exceção', 'decide', 'act'], ['tratar', 'treat', 'act'], ['entregar', 'deliver', 'act'], ['medir', 'measure', 'act'], ['revisar', 'review', 'act'],
    ['vigente', null, 'watch'], ['futuro', null, 'watch'], ['feito', null, 'done']]);
  assert.equal(outside, 3);
});

test('período que ainda não terminou não pede medição: o banco só aceita apuração do fim do período em diante', () => {
  const { items } = covenantBoard({ today: TODAY, rows: [period('A', '2027-01-05', { status: 'due_soon' }, { period_end: '2026-12-31' })] });
  assert.deepEqual([items[0].step, items[0].group], [null, 'watch']);
});

test('nunca medido não vira zero; pedidos de exceção não lidos são ditos; histórico guarda os oito últimos', () => {
  const board = covenantBoard({ today: TODAY, waivers: null, rows: [period('A', '2027-01-10', { status: 'due_soon' }), ...Array.from({ length: 10 }, (_, i) => period('B', `2026-${String(i + 1).padStart(2, '0')}-10`, measured(`1.${i}`, true)))] });
  assert.equal(board.waivers_read, false);
  assert.equal(board.items.find((i) => i.title === 'A').last, null);
  assert.deepEqual(board.items.find((i) => i.title === 'B').history.map((h) => h.value), ['1.2', '1.3', '1.4', '1.5', '1.6', '1.7', '1.8', '1.9']);
});

test('régua: só com medido e limite comparáveis', () => {
  assert.deepEqual(gaugeScale('2.1', '2.5'), { value: 67.2, threshold: 80 });
  assert.deepEqual(gaugeScale('5', '2.5'), { value: 80, threshold: 40 });
  for (const [value, limit] of [[null, '2.5'], ['2', null], ['-1', '2'], ['1', '0'], ['', '2']]) assert.equal(gaugeScale(value, limit), null);
});

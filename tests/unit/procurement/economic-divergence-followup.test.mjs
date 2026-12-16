import test from 'node:test';
import assert from 'node:assert/strict';
import { compareDivergenceFollowUp, followUpReview } from '../../../lib/finance/economic-divergence-followup.mjs';

const item = (operation, month, difference, category = 'confirmed_difference', currency = 'BRL') => ({ operation, currency, month, category, difference });
const counted = (items) => ({ confirmed_difference: items.filter((i) => i.category === 'confirmed_difference').length,
  explainable_difference: items.filter((i) => i.category === 'explainable_difference').length, insufficient_data: items.filter((i) => i.category === 'insufficient_data').length });
// Linhas de conciliação = itens + conciliadas + a vencer; `rows` fixa o total para simular linhas criadas ou removidas.
const reading = (items, { hash = 'a', matched = 10, notDue = 2, as_of = '2026-06-30', months = 12, ...extra } = {}) => ({
  methodology: 'payment-divergence-v1', truncated: false, as_of, months, evidence_hash: hash.repeat(64), items, counts: counted(items),
  matched_months: matched, not_yet_due_months: notDue, portfolio_hash: 'p'.repeat(64).replace(/p/g, '9'), ...extra });

const original = reading([item('A', '2026-01', '1500.00'), item('B', '2026-02', '-200.00'), item('C', '2026-03', '50.00'), item('D', '2026-04', '10.00'), item('F', '2026-05', '30.00')], { matched: 10 });

test('classifica persistente, reduzida, ampliada, sinal oposto, reclassificada, não mais observada e nova', () => {
  const current = reading([item('A', '2026-01', '1500.00'), item('B', '2026-02', '-100.00'), item('C', '2026-03', '75.00'), item('F', '2026-05', '-30.00'), item('E', '2026-06', '900.00')], { hash: 'b', matched: 11 });
  // Mesmas linhas de conciliação (5 itens + 10 conciliadas + 2 a vencer) nas duas leituras.
  const result = compareDivergenceFollowUp({ original, current: { ...current, matched_months: 10 } });
  assert.equal(result.ok, true);
  const by = Object.fromEntries(result.items.map((row) => [row.operation, row.status]));
  assert.deepEqual(by, { A: 'persistent', B: 'reduced', C: 'enlarged', D: 'no_longer_observed', F: 'changed', E: 'new_difference' });
  assert.equal(result.records, 'changed');
  assert.equal(result.rows_comparable, true);
  assert.deepEqual(result.new_investigation, { suggested: true, reasons: ['new_difference', 'enlarged', 'changed'] });
  assert.deepEqual(result.not_established, ['resolution_verified', 'cause_resolved', 'financial_benefit']);
  assert.ok(result.limitations.includes('deixar_de_ser_observada_nao_prova_resolucao_da_causa'));
  assert.equal(result.items.find((row) => row.operation === 'D').current_difference, null);
});

test('divergência reclassificada segue na leitura sem ser tratada como resolvida', () => {
  const current = reading([item('A', '2026-01', '1500.00'), item('B', '2026-02', '-200.00'), item('C', '2026-03', '50.00', 'insufficient_data'), item('D', '2026-04', '10.00'), item('F', '2026-05', '30.00')], { hash: 'b' });
  const result = compareDivergenceFollowUp({ original, current });
  assert.equal(result.items.find((row) => row.operation === 'C').status, 'reclassified');
  assert.equal(result.new_investigation.suggested, false);
  assert.equal(followUpReview(result).status, 'insufficient_evidence');
});

test('item que some com linhas de conciliação criadas ou removidas é ausência de evidência, não resolução', () => {
  const current = reading([item('A', '2026-01', '1500.00'), item('B', '2026-02', '-200.00'), item('C', '2026-03', '50.00'), item('F', '2026-05', '30.00')], { hash: 'b', matched: 10 });
  const result = compareDivergenceFollowUp({ original, current });
  assert.equal(result.rows_comparable, false);
  assert.equal(result.items.find((row) => row.operation === 'D').status, 'insufficient_evidence');
  assert.equal(followUpReview(result).status, 'insufficient_evidence');
});

test('registros idênticos: tudo persiste, sem mudança observada, e a tarefa concluída não altera o fato', () => {
  const result = compareDivergenceFollowUp({ original, current: reading(original.items) });
  assert.equal(result.records, 'unchanged');
  assert.deepEqual(result.items.map((row) => row.status), ['persistent', 'persistent', 'persistent', 'persistent', 'persistent']);
  const review = followUpReview(result, { taskDone: true });
  assert.equal(review.status, 'no_observed_change');
  assert.match(review.text, /mesmo com a tarefa concluída/);
});

test('registros alterados e diferença reduzida ou desaparecida: candidata à reavaliação, sem afirmar resolução nem economia', () => {
  const current = reading([item('A', '2026-01', '700.00'), item('B', '2026-02', '-200.00'), item('C', '2026-03', '50.00'), item('F', '2026-05', '30.00')], { hash: 'b', matched: 11 });
  const result = compareDivergenceFollowUp({ original, current });
  assert.equal(result.rows_comparable, true);
  assert.equal(result.items.find((row) => row.operation === 'A').status, 'reduced');
  assert.equal(result.items.find((row) => row.operation === 'D').status, 'no_longer_observed');
  const review = followUpReview(result);
  assert.equal(review.status, 'review_candidate');
  assert.match(review.text, /não prova que a causa foi resolvida/);
  assert.doesNotMatch(review.text, /economia de|benefício comprovado/i);
});

test('nova investigação sugerida quando surge, aumenta ou muda de sinal', () => {
  const current = reading([...original.items.slice(0, 4), item('G', '2026-06', '300.00')], { hash: 'b', matched: 9 });
  const result = compareDivergenceFollowUp({ original, current });
  assert.equal(result.new_investigation.suggested, true);
  assert.equal(followUpReview(result).status, 'new_investigation_suggested');
});

test('comparação impossível: truncada, janela, metodologia, cobertura, itens incompletos, valor inválido e releitura inconsistente', () => {
  const ok = reading(original.items);
  const reason = (current, extra = {}) => compareDivergenceFollowUp({ original, current, ...extra }).reason;
  assert.equal(reason({ ...ok, truncated: true }), 'not_comparable');
  assert.equal(reason({ ...ok, methodology: 'outra' }), 'not_comparable');
  assert.equal(reason(reading(original.items, { as_of: '2026-07-31' })), 'window_differs');
  assert.equal(reason(reading(original.items, { months: 6 })), 'window_differs');
  assert.equal(reason(ok, { currentCoverage: 'truncated_at_2000' }), 'coverage_differs');
  assert.equal(reason({ ...ok, evidence_hash: undefined }), 'not_comparable');
  assert.equal(reason({ ...ok, counts: { ...ok.counts, confirmed_difference: 99 } }), 'items_incomplete');
  assert.equal(compareDivergenceFollowUp({ original: reading([item('A', '2026-01', '1,00')]), current: ok }).reason, 'not_comparable');
  assert.equal(reason(reading([...original.items.slice(1)], { hash: 'a' })), 'inconsistent_reading');
  assert.equal(compareDivergenceFollowUp({}).reason, 'not_comparable');
  assert.equal(followUpReview({ ok: false, reason: 'window_differs' }).status, 'insufficient_evidence');
  assert.equal(followUpReview(null).status, 'insufficient_evidence');
});

test('mesma operação e mês em moedas diferentes não se confundem; sem conversão cambial', () => {
  const usd = reading([item('A', '2026-01', '5.00', 'confirmed_difference', 'USD')], { matched: 11 });
  const brl = reading([item('A', '2026-01', '5.00')], { hash: 'b', matched: 11 });
  const result = compareDivergenceFollowUp({ original: usd, current: brl });
  assert.deepEqual(result.items.map((row) => row.status).sort(), ['new_difference', 'no_longer_observed']);
});

test('ordem das chaves guardadas no banco não torna a releitura inconsistente', () => {
  const reordered = reading(original.items.map((row) => Object.fromEntries(Object.entries(row).reverse())));
  assert.equal(compareDivergenceFollowUp({ original, current: reordered }).ok, true);
});

test('operações homônimas na mesma moeda e competência não se distinguem: comparação impossível', () => {
  const orig = reading([item('Capital de giro', '2026-01', '100.00'), item('Capital de giro', '2026-01', '300.00')], { matched: 10 });
  const cur = reading([item('Capital de giro', '2026-01', '100.00'), item('Capital de giro', '2026-01', '450.00')], { hash: 'b', matched: 10 });
  const result = compareDivergenceFollowUp({ original: orig, current: cur });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'ambiguous_operation');
});

test('com referência opaca da operação, homônimas são comparadas separadamente', () => {
  const ref = (r, op, month, diff) => ({ ...item(op, month, diff), operation_ref: r });
  const orig = reading([ref('op_a', 'Capital de giro', '2026-01', '100.00'), ref('op_b', 'Capital de giro', '2026-01', '300.00')], { matched: 10 });
  const cur = reading([ref('op_a', 'Capital de giro', '2026-01', '100.00'), ref('op_b', 'Capital de giro', '2026-01', '450.00')], { hash: 'b', matched: 10 });
  const result = compareDivergenceFollowUp({ original: orig, current: cur });
  assert.equal(result.ok, true);
  assert.deepEqual(result.items.map((row) => row.status).sort(), ['enlarged', 'persistent']);
  // A referência não vaza no resultado do acompanhamento.
  assert.ok(!JSON.stringify(result).includes('op_a'));
});

test('evidência original sem referência (anterior a ela) segue comparável por nome', () => {
  const orig = reading([item('A', '2026-01', '100.00')], { matched: 10 });
  const cur = reading([{ ...item('A', '2026-01', '100.00'), operation_ref: 'op_x' }], { matched: 10 });
  const result = compareDivergenceFollowUp({ original: orig, current: cur });
  assert.equal(result.ok, true);
  assert.equal(result.items[0].status, 'persistent');
});

test('carteira alterada entre as leituras impede atribuir item ausente; sem registro, é desconhecida', () => {
  const o = reading([item('A', '2026-01', '100.00')], { matched: 10, portfolio_hash: 'c'.repeat(64) });
  const gone = (portfolio_hash) => reading([], { hash: 'b', matched: 11, portfolio_hash });
  const changed = compareDivergenceFollowUp({ original: o, current: gone('d'.repeat(64)) });
  assert.equal(changed.portfolio, 'changed');
  assert.equal(changed.items[0].status, 'insufficient_evidence');
  const same = compareDivergenceFollowUp({ original: o, current: gone('c'.repeat(64)) });
  assert.equal(same.portfolio, 'unchanged');
  assert.equal(same.items[0].status, 'no_longer_observed');
  const legacy = compareDivergenceFollowUp({ original: reading([item('A', '2026-01', '100.00')], { matched: 10, portfolio_hash: undefined }), current: gone('c'.repeat(64)) });
  assert.equal(legacy.portfolio, 'unknown');
  assert.equal(legacy.items[0].status, 'insufficient_evidence');
});

test('mudanças entre observações registradas: item, registros, carteira e sinal; sem anterior não há mudança', async () => {
  const { followUpChanges } = await import('../../../lib/finance/economic-divergence-followup.mjs');
  const a = compareDivergenceFollowUp({ original, current: reading(original.items.map((i) => ({ ...i })), { hash: 'a', matched: 10 }) });
  const b = compareDivergenceFollowUp({ original, current: reading([item('A', '2026-01', '1800.00'), item('B', '2026-02', '-200.00'), item('C', '2026-03', '50.00'), item('D', '2026-04', '10.00'), item('F', '2026-05', '30.00')], { hash: 'b', matched: 10 }) });
  assert.deepEqual(followUpChanges(null, a), []);
  assert.deepEqual(followUpChanges(a, a), []);
  const changes = followUpChanges(a, b);
  assert.deepEqual(changes.filter((c) => c.kind === 'state').map((c) => [c.field, c.from, c.to]), [['records', 'unchanged', 'changed'], ['new_investigation', 'not_suggested', 'suggested']]);
  assert.deepEqual(changes.filter((c) => c.kind === 'item').map((c) => [c.operation, c.from, c.to, c.to_difference]), [['A', 'persistent', 'enlarged', '1800.00']]);
});

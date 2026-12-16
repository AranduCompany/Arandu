import test from 'node:test';
import assert from 'node:assert/strict';
import { compareDivergenceFollowUp, followUpReview, followUpChanges } from '../../../lib/finance/economic-divergence-followup.mjs';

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
  // A referência opaca acompanha o item (o histórico longitudinal precisa dela); o id interno da operação nunca aparece.
  assert.deepEqual(result.items.map((row) => row.operation_ref).sort(), ['op_a', 'op_b']);
  assert.ok(!/facility/i.test(JSON.stringify(result)));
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

// ---- Identidade opaca no histórico longitudinal (ARA-52): duas operações de mesmo nome, moeda e competência.
const ref = (r, op, month, diff) => ({ ...item(op, month, diff), operation_ref: r });
const twins = (diffA, diffB, hash) => reading([ref('op_a', 'Capital de giro', '2026-01', diffA), ref('op_b', 'Capital de giro', '2026-01', diffB)], { hash, matched: 10 });
const observe = (current) => compareDivergenceFollowUp({ original: twins('100.00', '300.00', 'a'), current });

test('histórico: homônimas com referências diferentes têm mudanças separadas e atribuídas à operação certa', () => {
  const first = observe(twins('100.00', '300.00', 'a'));
  const second = observe(twins('100.00', '450.00', 'b'));
  assert.equal(first.ok && second.ok, true);
  const changes = followUpChanges(first, second);
  const itemChanges = changes.filter((c) => c.kind === 'item');
  // Só a operação op_b mudou; a op_a (mesmo nome, moeda e competência) não recebe mudança.
  assert.deepEqual(itemChanges.map((c) => [c.operation_ref, c.from, c.to, c.to_difference]), [['op_b', 'persistent', 'enlarged', '450.00']]);
  assert.ok(!changes.some((c) => c.field === 'operation_identity'));
  // Troca de estado cruzada: cada uma muda para um lado; nenhuma é confundida com a outra.
  const crossed = followUpChanges(observe(twins('150.00', '300.00', 'c')), observe(twins('100.00', '450.00', 'd')));
  assert.deepEqual(crossed.filter((c) => c.kind === 'item').map((c) => [c.operation_ref, c.from, c.to]), [['op_a', 'enlarged', 'persistent'], ['op_b', 'persistent', 'enlarged']]);
  assert.ok(!/facility/i.test(JSON.stringify(changes)));
});

test('histórico: observação anterior sem referência é comparada por nome; homônimas ficam com identidade indeterminada', () => {
  const legacyItems = (diffs) => diffs.map(([op, month, diff]) => ({ operation: op, currency: 'BRL', month, original_difference: '1.00', current_difference: diff, status: 'persistent' }));
  const withRefs = (rows) => ({ items: rows.map((r, index) => ({ ...r, operation_ref: `op_${index}` })), records: 'unchanged', portfolio: 'unchanged', ok: true, new_investigation: { suggested: false } });
  // Nomes únicos: compatibilidade com observações anteriores à referência.
  const previous = { ok: true, records: 'unchanged', portfolio: 'unchanged', new_investigation: { suggested: false }, items: legacyItems([['Capital de giro', '2026-01', '100.00']]) };
  const current = withRefs(legacyItems([['Capital de giro', '2026-01', '120.00']]));
  assert.deepEqual(followUpChanges(previous, current).filter((c) => c.kind === 'item').map((c) => [c.operation, c.to_difference, 'operation_ref' in c]), [['Capital de giro', '120.00', false]]);
  // Nomes repetidos sem referência: nada é afirmado sobre elas, e a indeterminação é registrada.
  const twinsLegacy = { ...previous, items: legacyItems([['Capital de giro', '2026-01', '100.00'], ['Capital de giro', '2026-01', '300.00']]) };
  const twinsNow = { ...previous, items: legacyItems([['Capital de giro', '2026-01', '100.00'], ['Capital de giro', '2026-01', '450.00']]) };
  const changes = followUpChanges(twinsLegacy, twinsNow);
  assert.deepEqual(changes, [{ kind: 'state', field: 'operation_identity', from: null, to: 'indeterminate' }]);
});

test('histórico: referência ausente em apenas um item derruba toda a comparação para o nome, nunca mistura chaves', () => {
  const rows = (items) => ({ ok: true, records: 'unchanged', portfolio: 'unchanged', new_investigation: { suggested: false }, items });
  const a = rows([{ operation: 'A', operation_ref: 'op_a', currency: 'BRL', month: '2026-01', status: 'persistent', current_difference: '1.00' }, { operation: 'B', currency: 'BRL', month: '2026-01', status: 'persistent', current_difference: '2.00' }]);
  const b = rows([{ operation: 'A', operation_ref: 'op_a', currency: 'BRL', month: '2026-01', status: 'enlarged', current_difference: '3.00' }, { operation: 'B', currency: 'BRL', month: '2026-01', status: 'persistent', current_difference: '2.00' }]);
  assert.deepEqual(followUpChanges(a, b).filter((c) => c.kind === 'item').map((c) => [c.operation, c.to, 'operation_ref' in c]), [['A', 'enlarged', false]]);
});

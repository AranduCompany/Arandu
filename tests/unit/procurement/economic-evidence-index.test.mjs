import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEvidenceIndex, stepRefs, evidenceSummaryText, methodologyLabel, methodologyNote, METHODOLOGY_INFO, BASIS_ORDER } from '../../../lib/finance/economic-evidence-index.mjs';

// O explorador de evidências só reorganiza o que as etapas gravaram. Estes testes provam que ele não inventa
// fonte, metodologia nem "sem lacunas", que não depende da ordem de entrada e que não altera o que recebe.

const step = (seq, over = {}) => ({ seq, tool: 'get_financial_costs', status: 'ok', premises_version: 1, coverage: 'complete', coverage_gaps: [], methodologies: [], sources: [], ...over });
const src = (source_id, label, basis, extra = {}) => ({ source_id, label, basis, ...extra });
const detail = (steps, premises_version = 1) => ({ investigation: { premises_version }, steps });

test('fonte citada por várias etapas aparece uma vez, com todas as etapas, e a natureza ordena os grupos', () => {
  const index = buildEvidenceIndex(detail([
    step(1, { sources: [src('series:sgs-12', 'CDI diário', 'observed', { collected_at: '2026-12-10T09:00:00Z' }), src('facility:a', 'Capital de giro Alfa', 'declared')] }),
    step(2, { sources: [src('series:sgs-12', 'CDI diário', 'observed', { collected_at: '2026-12-14T09:00:00Z' }), src('impact:1', 'Impacto do CDI', 'simulated')] }),
    step(3, { sources: [src('plan:1', 'Plano', 'computed')] })
  ]));
  assert.equal(index.sources.length, 4);
  assert.deepEqual(index.sources.map((s) => s.basis), ['observed', 'declared', 'computed', 'simulated']);
  const cdi = index.sources.find((s) => s.key === 'series:sgs-12');
  assert.deepEqual(cdi.seqs, [1, 2]);
  assert.equal(cdi.collected_at, '2026-12-14T09:00:00Z', 'a coleta mais recente prevalece');
  assert.deepEqual(index.summary.by_basis, { observed: 1, declared: 1, computed: 1, simulated: 1, inferred: 0, unspecified: 0 });
});

test('fonte sem natureza declarada não vira observada nem inferida: fica em grupo próprio', () => {
  const index = buildEvidenceIndex(detail([step(1, { sources: [src('x:1', 'Fonte sem natureza', undefined), src('x:2', 'Natureza estranha', 'trusted')] })]));
  assert.deepEqual(index.sources.map((s) => s.basis), ['unspecified', 'unspecified']);
  assert.equal(index.summary.by_basis.unspecified, 2);
  assert.equal(index.summary.by_basis.observed, 0);
});

test('fonte sem identificador usa natureza, rótulo e endereço; rótulo vazio é ignorado, não inventado', () => {
  const index = buildEvidenceIndex(detail([
    step(1, { sources: [{ label: 'Cadastro', basis: 'declared', href: '/finance/portfolio.html' }, { label: '   ', basis: 'observed' }, { basis: 'observed' }] }),
    step(2, { sources: [{ label: 'Cadastro', basis: 'declared', href: '/finance/portfolio.html' }] })
  ]));
  assert.equal(index.sources.length, 1);
  assert.deepEqual(index.sources[0].seqs, [1, 2]);
  assert.deepEqual(index.without_sources, [], 'cada etapa citou ao menos uma fonte válida');
});

test('etapa sem fonte válida é listada como sem fonte; nunca é tratada como coberta', () => {
  const index = buildEvidenceIndex(detail([step(1, { sources: [src('a', 'A', 'observed')] }), step(2, { sources: [] }), step(3, { sources: [{ label: '' }] })]));
  assert.deepEqual(index.without_sources.map((s) => s.seq), [2, 3]);
});

test('metodologias: nome legível, nota só quando o motor declara e identificador desconhecido sem descrição inventada', () => {
  const index = buildEvidenceIndex(detail([
    step(1, { methodologies: ['realized-payments-v1', 'refinancing-breakeven-v1'] }),
    step(2, { methodologies: ['realized-payments-v1', 'metodologia-que-nao-existe-v9', ''] })
  ]));
  const byId = Object.fromEntries(index.methodologies.map((m) => [m.id, m]));
  assert.deepEqual(Object.keys(byId).sort(), ['metodologia-que-nao-existe-v9', 'realized-payments-v1', 'refinancing-breakeven-v1']);
  assert.deepEqual(byId['realized-payments-v1'].seqs, [1, 2]);
  assert.equal(byId['realized-payments-v1'].label, 'Pagamentos realizados');
  assert.equal(byId['metodologia-que-nao-existe-v9'].label, 'Metodologia registrada');
  assert.equal(byId['metodologia-que-nao-existe-v9'].note, null);
  assert.equal(methodologyNote('declared-principal-schedule-v1'), null, 'sem descrição declarada: nenhuma é inventada');
  assert.equal(methodologyLabel(undefined), 'Metodologia registrada');
});

test('todo identificador com nome tem rótulo em português sem o identificador técnico', () => {
  for (const [id, [label, note]] of Object.entries(METHODOLOGY_INFO)) {
    assert.match(label, /^[A-ZÁÉÍÓÚÂÊÔÃÕÇ]/, `${id}: rótulo deve começar em maiúscula`);
    assert.doesNotMatch(label, /-v\d+$|_/, `${id}: rótulo não pode ser o identificador`);
    if (note !== null) assert.match(note, /\.$/, `${id}: nota termina em ponto`);
  }
});

test('lacunas iguais são unidas; a etapa de origem fica registrada e lacuna em etapa antiga é separada da atual', () => {
  const index = buildEvidenceIndex(detail([
    step(1, { premises_version: 1, coverage_gaps: ['Sem cronograma de 2 operações.', 'Sem saldo de uma operação.'] }),
    step(2, { premises_version: 2, coverage_gaps: ['Sem cronograma de 2 operações.', '  '] }),
    step(3, { premises_version: 2, coverage_gaps: [] })
  ], 2));
  assert.equal(index.gaps.length, 2);
  const cronograma = index.gaps.find((g) => /cronograma/.test(g.text));
  assert.deepEqual(cronograma.seqs, [1, 2]);
  assert.deepEqual(cronograma.current_seqs, [2], 'só a etapa 2 está sob as premissas vigentes');
  const saldo = index.gaps.find((g) => /saldo/.test(g.text));
  assert.deepEqual(saldo.current_seqs, [], 'lacuna só em etapa de premissas anteriores não vale como atual');
  assert.deepEqual(index.outdated.map((s) => s.seq), [1]);
  assert.equal(index.summary.outdated_steps, 1);
});

test('etapa sem resultado (sem dado ou erro) é listada e suas lacunas continuam visíveis', () => {
  const index = buildEvidenceIndex(detail([
    step(1),
    step(2, { status: 'no_coverage', coverage_gaps: ['Sem pagamentos lançados.'] }),
    step(3, { status: 'error', tool: 'calculate_cdi_impact' })
  ]));
  assert.deepEqual(index.without_result.map((s) => [s.seq, s.status]), [[2, 'no_coverage'], [3, 'error']]);
  assert.equal(index.summary.with_result, 1);
  assert.deepEqual(index.gaps.map((g) => g.text), ['Sem pagamentos lançados.']);
});

test('o índice não depende da ordem das etapas nem altera a entrada', () => {
  const steps = [
    step(3, { sources: [src('b', 'B', 'observed')], methodologies: ['debt-concentration-v1'], coverage_gaps: ['G1'] }),
    step(1, { sources: [src('a', 'A', 'observed'), src('b', 'B', 'observed')], methodologies: ['realized-payments-v1'], coverage_gaps: ['G1', 'G0'] }),
    step(2, { premises_version: 0, sources: [src('c', 'C', 'declared')] })
  ];
  const snapshot = JSON.stringify(steps);
  const forward = buildEvidenceIndex(detail(steps));
  const reversed = buildEvidenceIndex(detail([...steps].reverse()));
  assert.equal(JSON.stringify(steps), snapshot, 'a entrada não pode ser alterada');
  assert.deepEqual(forward, reversed);
});

test('entrada ausente ou malformada devolve índice vazio com as mesmas chaves, sem lançar', () => {
  for (const input of [undefined, null, {}, { steps: null }, { steps: [null, {}, { seq: 'x' }] }]) {
    const index = buildEvidenceIndex(input);
    assert.deepEqual(Object.keys(index).sort(), ['gaps', 'methodologies', 'outdated', 'sources', 'summary', 'without_result', 'without_sources']);
    assert.equal(index.summary.steps, 0);
    assert.deepEqual(index.summary.by_basis, Object.fromEntries(BASIS_ORDER.map((b) => [b, 0])));
  }
  assert.match(evidenceSummaryText(buildEvidenceIndex(undefined)), /Ainda não há etapas/);
});

test('invariante: a soma por natureza é o total de fontes e toda etapa referenciada existe', () => {
  let seed = 7;
  const rand = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  const bases = ['observed', 'declared', 'computed', 'simulated', 'inferred', undefined];
  for (let round = 0; round < 40; round += 1) {
    const steps = Array.from({ length: 1 + Math.floor(rand() * 8) }, (_, i) => step(i + 1, {
      premises_version: 1 + Math.floor(rand() * 2), status: rand() < 0.2 ? 'no_coverage' : 'ok',
      sources: Array.from({ length: Math.floor(rand() * 5) }, () => src(`s${Math.floor(rand() * 6)}`, `Fonte ${Math.floor(rand() * 6)}`, bases[Math.floor(rand() * bases.length)])),
      coverage_gaps: Array.from({ length: Math.floor(rand() * 3) }, () => `Lacuna ${Math.floor(rand() * 4)}`)
    }));
    const index = buildEvidenceIndex(detail(steps, 2));
    const seqs = new Set(steps.map((s) => s.seq));
    assert.equal(Object.values(index.summary.by_basis).reduce((a, b) => a + b, 0), index.sources.length);
    for (const item of [...index.sources, ...index.gaps, ...index.methodologies]) for (const seq of item.seqs) assert.ok(seqs.has(seq));
    assert.equal(index.summary.with_result + index.without_result.length, steps.length);
    for (const g of index.gaps) assert.ok(g.current_seqs.every((seq) => g.seqs.includes(seq)));
  }
});

test('referências de etapa em português', () => {
  assert.equal(stepRefs([]), '');
  assert.equal(stepRefs([4]), 'etapa 4');
  assert.equal(stepRefs([5, 2]), 'etapas 2 e 5');
  assert.equal(stepRefs([4, 1, 2, 2]), 'etapas 1, 2 e 4');
  assert.equal(stepRefs(['x', 3]), 'etapa 3');
});

test('frase de abertura só traz contagens registradas e pluraliza', () => {
  const one = buildEvidenceIndex(detail([step(1, { sources: [src('a', 'A', 'observed')], methodologies: ['realized-payments-v1'] })]));
  assert.equal(evidenceSummaryText(one), '1 etapa registrada · 1 fonte · 1 metodologia · 0 lacunas distintas.');
  const many = buildEvidenceIndex(detail([step(1, { coverage_gaps: ['a'] }), step(2, { status: 'error' })]));
  assert.equal(evidenceSummaryText(many), '2 etapas registradas · 0 fontes · 0 metodologias · 1 lacuna distinta.');
});

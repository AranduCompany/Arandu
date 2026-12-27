// Acompanhamento de uma revisão de divergências (ARA-52). Compara o resultado ORIGINAL da etapa get_payment_divergences
// (guardado e atestado na investigação) com uma releitura da MESMA ferramenta, no MESMO corte e com os MESMOS parâmetros,
// sobre os registros de hoje: o corte prende a competência e a data do pagamento, não a data em que ele foi registrado. Mesmo corte e
// mesma janela tornam os períodos e as competências comparáveis; o que muda é só o que mudou nos registros. Não cria contabilidade paralela, não infere causa e nunca atribui benefício financeiro.
//
// Uma divergência que deixa de ser observada NÃO prova que a causa foi resolvida: prova só que, nos registros de hoje, a
// diferença aritmética não aparece mais. Quem confirma a resolução é uma pessoa, com evidência fora desta leitura.
export const DIVERGENCE_FOLLOWUP_METHODOLOGY = 'payment-divergence-followup-v1';
const COVERAGE = 'recorded_payments_vs_declared_schedule';
/** Marca das releituras que enxergam registros feitos depois do corte. Observações gravadas antes não a trazem. */
export const CURRENT_KNOWLEDGE = 'observation_date';

const MONEY = /^-?\d{1,16}\.\d{2}$/;
const HASH = /^[a-f0-9]{64}$/;
// A releitura usa a versão com que a evidência foi gravada: regra nova não muda, sozinha, o que uma missão antiga concluiu.
// A lista é própria porque a de payment-divergence.mjs usa node:crypto, e este arquivo também vai para a tela.
const VERSIONS = ['payment-divergence-v1', 'payment-divergence-v2'];
const CATEGORIES = ['confirmed_difference', 'explainable_difference', 'insufficient_data'];
// A evidência não carrega o id interno da operação (nada de id na tela nem no agente). A identidade é a referência opaca
// da operação quando as duas leituras a trazem; evidências anteriores a ela só têm o nome e ficam sujeitas à regra de homônimas.
const identityOf = (byRef) => (item) => `${byRef ? item.operation_ref : item.operation}|${item.currency}|${item.month}`;
const withoutRef = ({ operation_ref: _ignored, ...rest }) => rest;
const cents = (value) => {
  if (typeof value !== 'string' || !MONEY.test(value)) return null;
  const negative = value.startsWith('-');
  const [whole, fraction] = (negative ? value.slice(1) : value).split('.');
  const amount = BigInt(whole) * 100n + BigInt(fraction);
  return negative ? -amount : amount;
};
const abs = (value) => (value < 0n ? -value : value);
// O jsonb do banco reordena as chaves: a comparação é por valor, não pela ordem textual.
const canonical = (value) => (Array.isArray(value) ? `[${value.map(canonical).join(',')}]`
  : value && typeof value === 'object' ? `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}` : JSON.stringify(value));

export const FOLLOWUP_STATUS = Object.freeze({
  persistent: 'Divergência persistente: segue com a mesma diferença.',
  reduced: 'Divergência reduzida: segue confirmada, com diferença menor que a original.',
  enlarged: 'Divergência ampliada: segue confirmada, com diferença maior que a original.',
  changed: 'Diferença com sinal oposto ao original: houve alteração de registros que exige conferência.',
  reclassified: 'Reclassificada: deixou de ser diferença confirmada, mas ainda aparece na leitura.',
  no_longer_observed: 'Não mais observada em leitura comparável: a conciliação das mesmas competências já não lista a diferença. Não prova que a causa foi resolvida.',
  insufficient_evidence: 'Ausência de evidência suficiente: deixou de ser listada, mas a leitura não sustenta que seja a mesma competência já conciliada.',
  new_difference: 'Nova diferença confirmada nas mesmas competências, que não estava na leitura original.'
});

const impossible = (reason) => ({ ok: false, reason });

// A leitura só serve de base se for completa, da mesma metodologia e com todos os itens guardados.
function readable(result) {
  if (!VERSIONS.includes(result?.methodology) || result.truncated !== false || !Array.isArray(result.items)
    || !/^\d{4}-\d{2}-\d{2}$/.test(result.as_of ?? '') || !HASH.test(result.evidence_hash ?? '')) return 'not_comparable';
  if (!CATEGORIES.every((key) => Number.isSafeInteger(result.counts?.[key]))
    || !Number.isSafeInteger(result.matched_months) || !Number.isSafeInteger(result.not_yet_due_months)) return 'not_comparable';
  // Itens guardados são cortados em 60: com mais divergências do que itens, a comparação por item é impossível.
  if (CATEGORIES.reduce((sum, key) => sum + result.counts[key], 0) !== result.items.length) return 'items_incomplete';
  if (result.items.some((item) => !CATEGORIES.includes(item.category))) return 'not_comparable';
  return null;
}

/**
 * @param original resultado da etapa de origem, já atestado (hash conferido por quem chama)
 * @param current  releitura da mesma ferramenta, mesmos parâmetros e mesmo corte
 * @param originalCoverage / currentCoverage cobertura declarada pelas duas leituras
 * @param knowledge até quando a releitura conhece os registros (CURRENT_KNOWLEDGE)
 * @param paidAfterCutoff pagamentos destas competências feitos depois do corte: ficam fora da comparação e são ditos
 */
export function compareDivergenceFollowUp({ original, current, originalCoverage = COVERAGE, currentCoverage = COVERAGE, knowledge, paidAfterCutoff } = {}) {
  const bad = readable(original) ?? readable(current);
  if (bad) return impossible(bad);
  if (original.methodology !== current.methodology) return impossible('not_comparable');
  if (originalCoverage !== COVERAGE || currentCoverage !== COVERAGE) return impossible('coverage_differs');
  // Mesmo corte e mesma janela: é isso que torna competências e períodos comparáveis.
  if (original.as_of !== current.as_of || original.months !== current.months) return impossible('window_differs');
  const confirmed = original.items.filter((item) => item.category === 'confirmed_difference');
  if (confirmed.some((item) => cents(item.difference) === null || !/^[A-Z]{3}$/.test(item.currency ?? ''))) return impossible('not_comparable');
  if (current.items.some((item) => item.category === 'confirmed_difference' && (cents(item.difference) === null || !/^[A-Z]{3}$/.test(item.currency ?? '')))) return impossible('not_comparable');

  const recordsChanged = original.evidence_hash !== current.evidence_hash;
  const rows = (result) => result.items.length + result.matched_months + result.not_yet_due_months;
  // Mesmas linhas de conciliação (itens + conciliadas + a vencer): sem linha criada ou removida. Só então o item que
  // sumiu pode ser atribuído a uma linha que passou a estar conciliada.
  // Composição da carteira: só se afirma "igual" ou "alterada" quando as duas leituras a registram; leituras anteriores ao registro
  // ficam "desconhecida". Só carteira comprovadamente igual permite atribuir um item ausente a uma linha conciliada.
  const portfolio = HASH.test(original.portfolio_hash ?? '') && HASH.test(current.portfolio_hash ?? '')
    ? (original.portfolio_hash === current.portfolio_hash ? 'unchanged' : 'changed') : 'unknown';
  const sameRows = rows(original) === rows(current) && original.not_yet_due_months === current.not_yet_due_months && portfolio === 'unchanged';
  const byRef = [...original.items, ...current.items].every((item) => typeof item.operation_ref === 'string' && item.operation_ref !== '');
  const identity = identityOf(byRef);
  // Sem a referência, duas operações homônimas na mesma moeda e competência não se distinguem: nada é afirmado.
  for (const list of [original.items, current.items]) {
    if (new Set(list.map(identity)).size !== list.length) return impossible('ambiguous_operation');
  }
  const now = new Map(current.items.map((item) => [identity(item), item]));
  // Registros idênticos devem dar leitura idêntica; senão a releitura não é determinística e nada é afirmado.
  const same = byRef ? (item) => item : withoutRef;
  if (!recordsChanged && portfolio === 'unchanged' && canonical(original.items.map(same)) !== canonical(current.items.map(same))) return impossible('inconsistent_reading');

  const items = confirmed.map((item) => {
    const later = now.get(identity(item));
    // A referência opaca segue no item para o histórico longitudinal distinguir homônimas; sem ela nas duas leituras, fica nula.
    const base = { operation: item.operation, operation_ref: byRef ? item.operation_ref : null, currency: item.currency, month: item.month, original_difference: item.difference };
    if (!later) return { ...base, current_difference: null, current_category: null, status: sameRows ? 'no_longer_observed' : 'insufficient_evidence' };
    if (later.category !== 'confirmed_difference') return { ...base, current_difference: null, current_category: later.category, status: 'reclassified' };
    const before = cents(item.difference), after = cents(later.difference);
    const status = before === after ? 'persistent' : (before < 0n) !== (after < 0n) ? 'changed' : abs(after) < abs(before) ? 'reduced' : 'enlarged';
    return { ...base, current_difference: later.difference, current_category: later.category, status };
  });
  const known = new Set(confirmed.map(identity));
  for (const item of current.items.filter((row) => row.category === 'confirmed_difference' && !known.has(identity(row)))) {
    items.push({ operation: item.operation, operation_ref: byRef ? item.operation_ref : null, currency: item.currency, month: item.month, original_difference: null,
      current_difference: item.difference, current_category: item.category, status: 'new_difference' });
  }
  const counts = Object.fromEntries(Object.keys(FOLLOWUP_STATUS).map((key) => [key, items.filter((item) => item.status === key).length]));
  // Sinal para abrir nova investigação: surgiu, aumentou ou mudou de sinal. Persistir ou diminuir não decide nada sozinho.
  const reasons = ['new_difference', 'enlarged', 'changed'].filter((key) => counts[key] > 0);
  return {
    ok: true, methodology: DIVERGENCE_FOLLOWUP_METHODOLOGY, as_of: original.as_of, months: original.months ?? null,
    records: recordsChanged ? 'changed' : 'unchanged', portfolio, rows_comparable: sameRows,
    ...(knowledge ? { knowledge } : {}), ...(Number.isSafeInteger(paidAfterCutoff) ? { paid_after_cutoff: paidAfterCutoff } : {}),
    original: { evidence_hash: original.evidence_hash, portfolio_hash: original.portfolio_hash ?? null, confirmed: confirmed.length },
    current: { evidence_hash: current.evidence_hash, portfolio_hash: current.portfolio_hash ?? null, confirmed: current.counts.confirmed_difference },
    counts, items, new_investigation: { suggested: reasons.length > 0, reasons },
    // O que a plataforma não declara sozinha.
    not_established: ['resolution_verified', 'cause_resolved', 'financial_benefit'],
    limitations: ['causa_nao_inferida', 'deixar_de_ser_observada_nao_prova_resolucao_da_causa', 'beneficio_financeiro_nao_comprovado', 'sem_conversao_cambial', 'so_principal_conciliado_com_cronograma']
  };
}

/** Pagamento feito depois do corte não entra na comparação: dizer isso evita ler "persiste" como "ninguém pagou". */
export function paidAfterCutoffText(followUp) {
  const n = followUp?.paid_after_cutoff;
  if (!(n > 0)) return null;
  return `${n === 1 ? '1 pagamento destas competências foi feito' : `${n} pagamentos destas competências foram feitos`} depois do corte e ${n === 1 ? 'fica' : 'ficam'} fora desta comparação. Uma investigação com a data de hoje ${n === 1 ? 'o considera' : 'os considera'}.`;
}

/** Sinal único para a reavaliação da missão. Texto vem deste cálculo; nada aqui decide nem atribui economia. */
export function followUpReview(followUp, { taskDone = false } = {}) {
  if (!followUp) return { status: 'insufficient_evidence', text: 'O acompanhamento das divergências não foi consultado. Isso não indica que nada precise ser reavaliado.' };
  if (!followUp.ok) return { status: 'insufficient_evidence', text: 'Comparação impossível com a leitura atual dos pagamentos e do cronograma; nada é afirmado sobre a divergência.' };
  if (followUp.new_investigation.suggested) {
    return { status: 'new_investigation_suggested', text: 'Os registros atuais trazem divergência nova, ampliada ou com sinal alterado. Uma nova investigação é sugerida; a decisão continua humana.' };
  }
  const c = followUp.counts;
  if (c.insufficient_evidence > 0 || c.reclassified > 0) {
    return { status: 'insufficient_evidence', text: 'Parte das divergências deixou de ser listada ou mudou de classificação sem evidência suficiente de comparabilidade. Confira os registros.' };
  }
  const late = paidAfterCutoffText(followUp), withLate = (text) => (late ? `${text} ${late}` : text);
  if (followUp.records === 'unchanged') {
    return { status: 'no_observed_change', text: withLate(`Os registros de pagamentos e cronograma não mudaram desde a investigação${taskDone ? ', mesmo com a tarefa concluída' : ''}. A divergência persiste nos dados.`) };
  }
  if (c.reduced > 0 || c.no_longer_observed > 0) {
    return { status: 'review_candidate', text: 'Os registros mudaram e a diferença diminuiu ou deixou de ser observada em leitura comparável. Isso não prova que a causa foi resolvida nem gera benefício atribuível: confira a evidência.' };
  }
  return { status: 'no_observed_change', text: withLate('Os registros mudaram, mas a diferença confirmada segue igual à original.') };
}

/**
 * Mudanças entre duas observações registradas da mesma missão (a anterior e a atual): estado de cada item, dos registros,
 * da carteira e do sinal de nova investigação. Só compara o que as duas observações guardam; sem anterior, não há mudança.
 */
export function followUpChanges(previous, current) {
  if (!previous || typeof previous !== 'object' || !current || typeof current !== 'object') return [];
  const changes = [];
  const state = (field, from, to) => { if (from !== to) changes.push({ kind: 'state', field, from: from ?? null, to: to ?? null }); };
  state('outcome', previous.ok ? 'compared' : 'impossible', current.ok ? 'compared' : 'impossible');
  // Observações gravadas antes desta marca só enxergavam o que estava registrado até o corte: a troca de alcance é dita, para não
  // parecer que todos os registros mudaram entre as duas.
  if (previous.ok && current.ok) state('knowledge', previous.knowledge ?? (current.knowledge ? 'cutoff' : undefined), current.knowledge ?? (previous.knowledge ? 'cutoff' : undefined));
  if (Number.isSafeInteger(previous.paid_after_cutoff) && Number.isSafeInteger(current.paid_after_cutoff)) state('paid_after_cutoff', previous.paid_after_cutoff, current.paid_after_cutoff);
  state('records', previous.records, current.records);
  state('portfolio', previous.portfolio, current.portfolio);
  state('new_investigation', previous.new_investigation?.suggested === true ? 'suggested' : 'not_suggested', current.new_investigation?.suggested === true ? 'suggested' : 'not_suggested');
  // Identidade do item entre as duas observações: a referência opaca da operação quando TODOS os itens das duas a trazem.
  // Observações anteriores a ela (ou sem ela) só têm o nome: vale o nome, e nome repetido na mesma moeda e competência
  // é identidade indeterminada: nenhuma mudança é afirmada para ele (nunca se atribui o estado de uma operação à outra).
  const prevItems = Array.isArray(previous.items) ? previous.items : [], curItems = Array.isArray(current.items) ? current.items : [];
  const byRef = [...prevItems, ...curItems].every((row) => typeof row.operation_ref === 'string' && row.operation_ref !== '');
  const keyOf = (row) => `${byRef ? row.operation_ref : row.operation}|${row.currency}|${row.month}`;
  const count = (list) => list.reduce((map, row) => map.set(keyOf(row), (map.get(keyOf(row)) ?? 0) + 1), new Map());
  const ambiguous = new Set([...count(prevItems), ...count(curItems)].filter(([, n]) => n > 1).map(([key]) => key));
  if (ambiguous.size > 0) changes.push({ kind: 'state', field: 'operation_identity', from: null, to: 'indeterminate' });
  const before = new Map(prevItems.map((row) => [keyOf(row), row]));
  const after = new Map(curItems.map((row) => [keyOf(row), row]));
  for (const key of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    if (ambiguous.has(key)) continue;
    const a = before.get(key), b = after.get(key);
    if (a?.status === b?.status && a?.current_difference === b?.current_difference) continue;
    const ref = b ?? a;
    changes.push({ kind: 'item', operation: ref.operation, ...(byRef ? { operation_ref: ref.operation_ref } : {}), currency: ref.currency, month: ref.month, from: a?.status ?? null, to: b?.status ?? null,
      from_difference: a?.current_difference ?? null, to_difference: b?.current_difference ?? null });
  }
  return changes;
}

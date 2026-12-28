// Composição server-side da tela de valor e savings (server aggregation).
// Mantém a separação negociado × realizado × custo evitado, por moeda, e
// "sem cálculo defensável" no lugar de número inventado.
import { contractOptions } from './contract-options.mjs';
import { VALUE_KINDS, VALUE_CURRENCIES, VALUE_DIMENSIONS } from './value-realization.mjs';
import { money as fmt, day } from './fee-presenter.mjs';

const money = (n, currency) => n === null || n === undefined ? 'Sem cálculo defensável' : fmt(n, currency);
const DIMENSIONS = Object.freeze({ service: 'Serviço', unit: 'Unidade econômica', volume: 'Volume', indexer: 'Indexador', term_months: 'Prazo (meses)', amortization: 'Amortização', fees: 'Tarifas incluídas', guarantee: 'Garantias', grace_months: 'Carência (meses)' });
const BASELINE_SOURCES = [['manual', 'Declaração documentada'], ['contract', 'Contrato'], ['proposal', 'Proposta'], ['approved_budget', 'Orçamento aprovado'], ['import', 'Importação']];

export function valueForms(contracts) {
  const req = { required: true };
  return [{ label: 'Registrar estimativa', primary: true, title: 'Registrar estimativa de valor', post: 'value',
    intro: 'Custos totais, mesmo período e critérios iguais. Spread isolado não prova economia. Custo evitado usa a despesa que teria ocorrido, declarada pela empresa; não é caixa economizado.',
    fields: [['title', 'Título', 'text', req], ['kind', 'Tipo estimado', Object.entries(VALUE_KINDS).filter(([k]) => k !== 'REALIZED_SAVINGS'), req],
      ['contract_id', 'Contrato', contractOptions(contracts), req], ['currency', 'Moeda', VALUE_CURRENCIES.map((c) => [c, c]), req],
      ['period_start', 'Início do período', 'date', req], ['period_end', 'Fim do período', 'date', req], ['source', 'Fonte da linha de base', BASELINE_SOURCES, req],
      ['reference', 'Referência da linha de base', 'text', req], ['as_of', 'Data da linha de base', 'date', req], ['amount', 'Custo na linha de base', 'money', { ...req, max: 1e12, decimals: 2 }],
      ['target_amount', 'Custo no contrato', 'money', { ...req, max: 1e12, decimals: 2 }],
      ['comparability', 'Comparabilidade', [['incomplete', 'Dados incompletos — sem cálculo'], ['not_comparable', 'Condições distintas — sem cálculo'], ['comparable', 'Custos totais e condições comparáveis']], req],
      ['evidence_reference', 'Referência da evidência', 'text', req], ['reason', 'Justificativa e ajustes', 'textarea', req],
      ...VALUE_DIMENSIONS.flatMap((k) => [[`baseline_${k}`, `${DIMENSIONS[k]} — linha de base`], [`target_${k}`, `${DIMENSIONS[k]} — contrato`]])] }];
}

/** Formulário plano → contrato da API (baseline aninhado, dimensões só quando informadas). */
export function valueInputFromForm(b) {
  if (b.baseline) return b;
  const dims = (prefix) => Object.fromEntries(VALUE_DIMENSIONS.filter((k) => typeof b[`${prefix}_${k}`] === 'string' && b[`${prefix}_${k}`].trim()).map((k) => [k, b[`${prefix}_${k}`].trim()]));
  return { organization_id: b.organization_id, contract_id: b.contract_id, kind: b.kind, title: b.title, currency: b.currency, period_start: b.period_start, period_end: b.period_end,
    target_amount: b.target_amount, comparability: b.comparability, evidence_reference: b.evidence_reference, reason: b.reason, target_dimensions: dims('target'),
    baseline: { source: b.source, reference: b.reference, as_of: b.as_of, amount: b.amount, currency: b.currency, unit: 'period_total', period_start: b.period_start, period_end: b.period_end, dimensions: dims('baseline') } };
}

const plural = (n, one, many) => `${n} ${Number(n) === 1 ? one : many}`;
const SOURCES = Object.freeze({ ...Object.fromEntries(BASELINE_SOURCES), statement: 'Extrato', invoice: 'Fatura' });
const PRODUCT = Object.freeze({ credit: 'Crédito', acquiring: 'Adquirência' });
/** Custo de antes, custo no contrato e o nome da diferença, conforme o tipo. Estimativa e realização nunca usam a mesma palavra. */
const SIDES = Object.freeze({
  NEGOTIATED_SAVINGS: ['Linha de base', 'Custo no contrato'], REALIZED_SAVINGS: ['Linha de base', 'Custo observado'], COST_AVOIDANCE: ['Custo que teria ocorrido', 'Custo no contrato']
});
const FORMULA = Object.freeze({
  'baseline_period_total - target_period_total': 'Custo total na linha de base menos o custo total no contrato, no mesmo período.',
  'baseline_period_total - observed_period_total': 'Custo total na linha de base menos o custo total observado, no mesmo período encerrado.',
  'counterfactual_period_total - target_period_total': 'Custo que teria ocorrido, declarado pela empresa, menos o custo total no contrato.'
});
const CARE = Object.freeze({
  NEGOTIATED_SAVINGS: 'Custos declarados por uma pessoa, com os mesmos critérios nos dois lados. Nada é projetado a partir de spread, e negociado não é realizado.',
  REALIZED_SAVINGS: 'Evidência conferida por uma pessoa para o período completo e encerrado.',
  COST_AVOIDANCE: 'É uma despesa declarada como evitada: não é caixa economizado nem resultado observado.'
});
/** Situação do registro em uma palavra, e o tom dela. */
function situation(r) {
  if (r.status !== 'active') return ['Invalidado', 'neutral'];
  if (r.kind === 'REALIZED_SAVINGS') return ['Verificado', 'success'];
  if (r.comparability === 'comparable') return ['Declarado', 'info'];
  return r.comparability === 'not_comparable' ? ['Condições distintas', 'neutral'] : ['Faltam critérios', 'warning'];
}
const known = (v) => v !== undefined && v !== null && String(v).trim() !== '';
const shown = (v) => (known(v) ? (typeof v === 'object' ? 'Registrado em formato próprio' : String(v)) : 'Não informado');

export function presentValuePage({ rows, totals, next, contracts, negotiated = null }) {
  return {
    // Um cartão só: cada tipo e moeda é um número à parte, e o rodapé diz que eles não se somam.
    cards: [...(totals.length ? [{ title: 'No período', metrics: totals.map((t) => ({ label: `${VALUE_KINDS[t.kind]} · ${t.currency}`, value: money(t.value_amount, t.currency), note: `${t.comparable} de ${plural(t.records, 'registro', 'registros')} com cálculo` })),
      note: 'Estimado, realizado e evitado são valores diferentes e não se somam. Só entra o registro com o período inteiro dentro do intervalo.' }] : []), ...(negotiated ? [negotiated] : [])],
    columns: ['Registro', 'Período', 'Custos comparados', 'Diferença', 'Situação'],
    numeric: [2, 3],
    rows: rows.map((r) => {
      const [state, tone] = situation(r);
      return { id: r.id, contract_id: r.contract_id || null, note: VALUE_KINDS[r.kind], tones: { 4: tone },
        cells: [r.title, `${day(r.period_start)} a ${day(r.period_end)}`, known(r.baseline?.amount) && known(r.target_amount) ? `${fmt(r.baseline.amount, r.currency)} → ${fmt(r.target_amount, r.currency)}` : 'Não informados', money(r.value_amount, r.currency), state] };
    }),
    next, detail_label: 'Ver evidência',
    empty: { title: 'Sem registros no período', text: 'Sem dado não é zero. Amplie o intervalo ou registre uma estimativa com a linha de base e o custo no contrato.' },
    options: { product: Object.entries(PRODUCT), kind: Object.entries(VALUE_KINDS), currency: VALUE_CURRENCIES.map((x) => [x, x]) },
    forms: valueForms(contracts)
  };
}

export function presentValueDetail({ record: r, observations = [], methodology = null, entity = null, today = new Date().toISOString().slice(0, 10) }) {
  const actions = [];
  const active = r.status === 'active', comparable = r.comparability === 'comparable', negotiated = r.kind === 'NEGOTIATED_SAVINGS';
  const b = r.baseline || {}, target = r.target_dimensions || {}, before = b.dimensions || {};
  const closed = String(r.period_end) < today;
  if (active) {
    if (negotiated && comparable && closed && !observations.length) actions.push({ label: 'Registrar realização verificada', title: 'Registrar realização verificada', post: 'value/observe',
      intro: `Custo observado no período completo, de ${day(r.period_start)} a ${day(r.period_end)}, em ${r.currency}. O valor negociado continua registrado.`,
      fixed: { record_id: r.id, currency: r.currency, period_start: r.period_start, period_end: r.period_end, coverage: 'complete' },
      fields: [['observed_amount', 'Custo observado', 'money', { required: true, max: 1e12, decimals: 2 }], ['source', 'Fonte', [['statement', 'Extrato'], ['invoice', 'Fatura'], ['import', 'Importação'], ['manual', 'Declaração documentada']]],
        ['evidence_reference', 'Referência da evidência', 'text', { required: true }], ['verification_reason', 'Justificativa da verificação', 'textarea', { required: true }],
        ['verified', 'Confirmei a evidência e a cobertura completa do período', 'checkbox', { required: true }]] });
    actions.push({ label: 'Invalidar com justificativa', title: 'Invalidar registro', post: 'value/invalidate', fixed: { record_id: r.id },
      intro: 'Preserva evidência; exclui dos totais ativos. Correções exigem novo registro.', fields: [['reason', 'Justificativa', 'textarea', { required: true }]] });
  }
  const [from, to] = SIDES[r.kind] ?? SIDES.NEGOTIATED_SAVINGS;
  const missing = VALUE_DIMENSIONS.filter((k) => !known(before[k]) || !known(target[k]));
  const different = VALUE_DIMENSIONS.filter((k) => known(before[k]) && known(target[k]) && JSON.stringify(before[k]) !== JSON.stringify(target[k]));
  const equal = VALUE_DIMENSIONS.filter((k) => !missing.includes(k) && !different.includes(k));
  const names = (keys) => keys.map((k) => DIMENSIONS[k].replace(' (meses)', '').toLocaleLowerCase('pt-BR')).join(', ');
  // O próximo passo que o registro permite hoje, ou o que impede.
  const next = !active ? null
    : negotiated && comparable && observations.length ? 'A realização deste valor já foi registrada.'
      : negotiated && comparable && closed ? 'O período terminou: registre o custo observado, com a evidência, para verificar a economia.'
        : negotiated && comparable ? `Ainda é uma estimativa. A realização poderá ser registrada depois de ${day(r.period_end)}, com o custo observado no período inteiro.`
          : r.comparability === 'incomplete' ? `Sem cálculo${missing.length ? `: falta informar ${names(missing)}` : ''}. O registro é imutável: para calcular, invalide este e registre de novo com os critérios completos.`
            : r.comparability === 'not_comparable' ? `Sem cálculo: as condições não são as mesmas${different.length ? ` em ${names(different)}` : ''}.` : null;
  const formula = r.methodology_snapshot?.formula, snapshot = r.target_snapshot || {};
  return {
    title: r.title,
    facts: [{ label: from, value: known(b.amount) ? fmt(b.amount, r.currency) : 'Não informado' }, { label: to, value: known(r.target_amount) ? fmt(r.target_amount, r.currency) : 'Não informado' },
      { label: VALUE_KINDS[r.kind], value: money(r.value_amount, r.currency), note: `${day(r.period_start)} a ${day(r.period_end)}`, ...(Number(r.value_amount) < 0 ? { tone: 'warning' } : {}) }],
    lines: [...(r.invalidation_reason ? [`Invalidado em ${day(String(r.invalidated_at ?? '').slice(0, 10))}: ${r.invalidation_reason}`] : []), ...(next ? [next] : [])],
    // Critério diferente pede os dois lados na mesma linha; os iguais cabem em um par só, e o que falta já está dito acima.
    tables: different.length ? [{ title: 'Critérios que não são iguais', columns: ['Critério', from, to], rows: different.map((k) => [DIMENSIONS[k], shown(before[k]), shown(target[k])]) }] : [],
    fields: [
      { title: 'De onde vêm os números', items: [
        [from, `${SOURCES[b.source] ?? 'Fonte não informada'}: ${b.reference ?? 'sem referência'}, de ${day(b.as_of)}`], ['Evidência', r.evidence_reference], ['Justificativa', r.reason],
        ['Contrato', [`Versão ${r.contract_version ?? 'não informada'}`, snapshot.terms?.contract_number, snapshot.effective_from ? `vigente desde ${day(snapshot.effective_from)}` : null].filter(Boolean).join(' · ')],
        ['Método', [FORMULA[formula] ?? formula ?? 'Não registrado', CARE[r.kind], `Versão ${methodology?.version || 1}.`].filter(Boolean).join(' ')],
        ['Empresa', entity || 'Grupo inteiro'], ['Registrado por', `${r.owner_id ?? 'Pessoa não informada'}, em ${day(String(r.created_at ?? '').slice(0, 10))}`]] },
      ...observations.map((o) => ({ title: 'Realização verificada', items: [['Custo observado', known(o.observed_amount) ? fmt(o.observed_amount, o.currency || r.currency) : 'Não informado'], ['Período', `${day(o.period_start)} a ${day(o.period_end)}, completo`],
        ['Evidência', `${SOURCES[o.source] ?? 'Fonte não informada'}: ${o.evidence_reference}`], ['Verificado por', `${o.verified_by}, em ${day(String(o.verified_at ?? '').slice(0, 10))}`], ['Justificativa', o.verification_reason]] })),
      ...(equal.length ? [{ title: 'Critérios iguais nos dois custos', items: equal.map((k) => [DIMENSIONS[k], shown(before[k])]) }] : [])
    ],
    links: r.contract_id ? [{ href: `/finance/contracts.html?abrir=contrato#contract-${r.contract_id}`, text: 'Abrir o contrato' }] : [],
    graph: { type: 'contract', id: r.contract_id, title: 'Contexto financeiro do contrato' },
    actions
  };
}
export { day };

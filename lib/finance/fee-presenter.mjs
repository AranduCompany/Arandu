// Composição server-side da tela de tarifas (server aggregation). Toda frase
// que a interface mostra sai daqui, com a linguagem segura do domínio:
// "acima/abaixo da referência contratada", "revisão necessária", "não
// comparável". Puro: recebe linhas já autorizadas pelo RLS do chamador.
import { toDecide } from './presentation.mjs';
import { brDay } from './format.mjs';
import { contractOptions } from './contract-options.mjs';
import { FEE_CATALOG as C } from './fee-intelligence.mjs';

export const money = (n, currency) => n === null || n === undefined ? '—' : new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(Number(n));
export const day = (v) => brDay(v);
const stamp = (v) => (v ? `${day(v)} ${String(v).slice(11, 16)} UTC` : '—');
const pairs = (map) => Object.entries(map);

export function comparisonText(v) {
  return v.comparison_status === 'comparable' ? C.directions[v.direction] : `${C.comparison[v.comparison_status]}: ${(v.reasons || []).map((r) => C.reasons[r] || r).join('; ')}`;
}
export function termsText(x) {
  const number = (n) => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 6 }).format(Number(n));
  // Preço em dinheiro sai como dinheiro (com as casas que a tarifa tiver); percentual e pontos-base, como taxa.
  const rate = (n) => x.pricing_model === 'percentage' ? `${number(n)}%` : x.pricing_model === 'basis_points' ? `${number(n)} pontos-base`
    : new Intl.NumberFormat('pt-BR', { style: 'currency', currency: x.currency, maximumFractionDigits: 6 }).format(Number(n));
  const price = x.tiers ? x.tiers.map((t) => `${t.up_to == null ? 'acima disso' : `até ${number(t.up_to)}`}, ${rate(t.rate)}`).join('; ') : rate(x.rate);
  return `${C.models[x.pricing_model]}: ${price}${x.minimum_amount != null ? ` · mínimo ${money(x.minimum_amount, x.currency)}` : ''}${x.maximum_amount != null ? ` · máximo ${money(x.maximum_amount, x.currency)}` : ''} · ${C.schedule_sources[x.source]} ${x.source_reference}`;
}
const count = (n, one, many) => `${n} ${Number(n) === 1 ? one : many}`;
export function summaryMetrics(s) {
  return [
    { label: 'Contratado', value: money(s.contracted_total, s.currency), note: count(s.comparable, 'cobrança comparável', 'cobranças comparáveis') },
    { label: 'Observado', value: money(s.observed_total, s.currency), note: 'nas mesmas cobranças' },
    { label: 'Acima da referência', value: money(s.above_total, s.currency), note: count(s.above, 'cobrança', 'cobranças'), ...(s.above ? { tone: 'warning' } : {}) },
    { label: 'Abaixo da referência', value: money(s.below_total, s.currency), note: `${count(s.below, 'cobrança', 'cobranças')} · ${count(s.equal, 'igual', 'iguais')}` },
    { label: 'Revisão necessária', value: String(s.open_review), note: `${s.under_review} em revisão · ${count(s.closed_review, 'encerrada', 'encerradas')}` }
  ];
}
/** O que ficou fora da comparação, dito só quando existe. */
export const outsideLines = (s) => [Number(s.not_comparable) > 0 && count(s.not_comparable, 'cobrança não comparável', 'cobranças não comparáveis'),
  Number(s.missing_reference) > 0 && count(s.missing_reference, 'cobrança sem referência contratada', 'cobranças sem referência contratada')].filter(Boolean);
export const coverageNote = (s) => `Cobertura: ${s.schedules_observed}/${s.schedules} tarifas contratadas com observação comparável; ${s.verified}/${s.observations} observações verificadas. Sem dado não é zero.`;
export const providerLines = (summary) => summary.length
  ? summary.map((s) => `${s.currency}: ${s.schedules} tarifas contratadas · ${s.observations} observações · ${Number(s.above) + Number(s.below)} com diferença · ${s.under_review} em revisão · ${s.closed_review} resolvidas/descartadas · cobertura ${s.schedules_observed}/${s.schedules}`)
  : ['Sem tarifas registradas para esta instituição no período.'];

const pricingFields = () => [['pricing_model', 'Modelo de cobrança', pairs(C.models)], ['currency', 'Moeda', C.currencies.map((c) => [c, c])],
  ['rate', 'Taxa (valor, %, bps ou por unidade)', 'money', { decimals: 6 }], ['tiers', 'Faixas graduadas (até:taxa; …), ex.: 100:2; :1', 'text'],
  ['minimum_amount', 'Mínimo mensal', 'money', { decimals: 2 }], ['maximum_amount', 'Máximo mensal', 'money', { decimals: 2 }], ['effective_from', 'Vigente desde (vazio = vigência da versão do contrato)', 'date'],
  ['contract_version', 'Versão do contrato (vazio = atual)', 'number', { step: 1, min: 1 }], ['source', 'Fonte', pairs(C.schedule_sources)], ['source_reference', 'Referência da fonte (cláusula, anexo)', 'text', { required: true }]];

export function feeForms(contracts, schedules) {
  const choices = contractOptions(contracts);
  return {
    page: [
      { label: 'Registrar tarifa contratada', primary: true, title: 'Registrar tarifa contratada', post: 'fees/schedules',
        intro: 'Vinculada a uma versão do contrato; só muda por nova versão, sem sobrescrever o histórico. Valor fixo → mês/ano/única; por unidade ou faixas → transação/item; percentual ou bps → % do volume/valor.',
        fields: [['contract_id', 'Contrato', choices, { required: true }], ['service', 'Serviço', 'text', { required: true, maxlength: 120 }], ['category', 'Categoria', pairs(C.categories)], ['charging_unit', 'Unidade de cobrança', pairs(C.units)], ...pricingFields()] },
      { label: 'Registrar cobrança observada', title: 'Registrar cobrança observada', post: 'fees/observe',
        intro: 'Registro manual a partir de documento da origem indicada; o Arandu não importa dados automaticamente. A comparação usa a versão contratada vigente no período e fica congelada.',
        fields: [['contract_id', 'Contrato', choices, { required: true }], ['service', 'Serviço (como no contrato)', 'text', { required: true, maxlength: 120 }], ['charging_unit', 'Unidade de cobrança', pairs(C.units)],
          ['currency', 'Moeda', C.currencies.map((c) => [c, c])], ['period_start', 'Início do período', 'date', { required: true }], ['period_end', 'Fim do período', 'date', { required: true }],
          ['volume', 'Volume (transações/itens), quando aplicável', 'money', { decimals: 6 }], ['base_amount', 'Base de cálculo (valor), quando percentual', 'money', { decimals: 2 }],
          ['observed_amount', 'Valor cobrado no período', 'money', { required: true, decimals: 2 }], ['source_type', 'Origem do dado', pairs(C.sources)],
          ['source_reference', 'Referência da fonte (extrato, relatório)', 'text', { required: true }], ['source_object_id', 'Identificador na fonte (opcional)'], ['evidence_reference', 'Referência da evidência', 'text', { required: true }]] }
    ],
    version: schedules.length ? [{ label: 'Nova versão de tarifa contratada', title: 'Nova versão de tarifa contratada', post: 'fees/version',
      intro: 'Cobranças já comparadas mantêm a referência da época; a nova versão vale a partir da vigência informada.',
      fields: [['schedule', 'Tarifa contratada (versão atual)', schedules.map((s) => [`${s.id}|${s.current_version}`, `${s.service} · ${C.units[s.charging_unit]} · v${s.current_version}`])], ...pricingFields(), ['reason', 'Justificativa', 'textarea', { required: true }]] }] : []
  };
}

const REVIEW_TONES = Object.freeze({ new: 'warning', under_review: 'accent', confirmed: 'success', resolved: 'success' });

export function presentFeePage({ rows, summary, next, schedules, contracts }) {
  const forms = feeForms(contracts, schedules);
  return {
    cards: [
      ...summary.map((s) => ({ title: `Tarifas · ${s.currency}`, metrics: summaryMetrics(s), lines: outsideLines(s).length ? [`Fora da comparação: ${outsideLines(s).join(' · ')}.`] : [], note: coverageNote(s) })),
      { title: 'Tarifas contratadas', after: true, lines: schedules.length ? [] : ['Nenhuma tarifa contratada neste recorte.'],
        // A versão em vigor primeiro; as anteriores ficam logo abaixo, porque cobranças antigas são comparadas com elas.
        items: schedules.map((s) => ({ title: s.service, meta: `${C.categories[s.category]} · ${C.units[s.charging_unit]}`,
          details: [...(s.versions || [])].sort((a, b) => b.version - a.version).map((x) => `v${x.version} desde ${day(x.effective_from)} (contrato v${x.contract_version}): ${termsText(x)}${x.reason ? ` · ${x.reason}` : ''}`) })),
        actions: forms.version }
    ],
    columns: ['Serviço', 'Período', 'Contratado', 'Observado', 'Diferença', 'Comparação', 'Revisão'],
    numeric: [2, 3, 4],
    rows: rows.map((v) => ({ id: v.id, contract_id: v.contract_id || null, tones: { 6: REVIEW_TONES[v.review_status] || 'neutral' }, cells: [v.service, `${day(v.period_start)} – ${day(v.period_end)}`, money(v.contracted_amount, v.currency), money(v.observed_amount, v.currency), money(v.variance_amount, v.currency), comparisonText(v), C.review[v.review_status]] })),
    next,
    empty: { title: 'Sem cobranças observadas no período', text: 'Sem dado não é zero. Registre a tarifa contratada e a cobrança observada com a fonte.' },
    options: { category: pairs(C.categories), currency: C.currencies.map((c) => [c, c]), review_status: pairs(C.review) },
    forms: forms.page
  };
}

/** A conta da referência em palavras, com as entradas gravadas. Fórmula desconhecida aparece como foi registrada. */
export function referenceMath(m, ref, currency) {
  const [base, ...limits] = String(m.reference_formula || '').split(/, (?=floored|capped)/);
  if (!base) return null;
  const input = m.inputs || {}, number = (n) => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 6 }).format(Number(n));
  const has = (n) => n !== null && n !== undefined;
  const rate = has(ref?.rate) ? new Intl.NumberFormat('pt-BR', { style: 'currency', currency: ref.currency || currency, maximumFractionDigits: 6 }).format(Number(ref.rate)) : 'Tarifa';
  const plain = has(ref?.rate) ? number(ref.rate) : 'Taxa', months = has(input.calendar_months) ? count(input.calendar_months, 'mês', 'meses') : 'os meses do período', on = has(input.base_amount) ? money(input.base_amount, currency) : 'o valor base';
  const text = { rate, 'rate * calendar_months': `${rate} × ${months}`, 'rate * calendar_months / 12': `${rate} por ano × ${months} ÷ 12`, 'rate * volume': `${rate} × ${has(input.volume) ? number(input.volume) : 'o volume'}`,
    'rate_percent / 100 * base_amount': `${plain}% de ${on}`, 'rate_bps / 10000 * base_amount': `${plain} pontos-base sobre ${on}`,
    'sum(units_in_tier * tier_rate), graduated tiers': `Soma das faixas: cada unidade paga a tarifa da sua faixa${has(input.volume) ? `, em ${number(input.volume)} unidades` : ''}` }[base] ?? base;
  return `${text}${limits.map((limit) => (limit.startsWith('floored') ? ', respeitado o mínimo mensal' : ', limitado ao máximo mensal')).join('')}`;
}

export function presentFeeDetail({ variance: v, observation: o = {}, reviews = [], entity = null }) {
  const ref = v.reference_snapshot;
  const m = v.methodology || {};
  const comparable = v.comparison_status === 'comparable';
  const actions = (C.transitions[v.review_status] || []).filter((to) => to !== 'confirmed' || comparable).map((to) => ({
    label: C.review[to], title: C.review[to], post: 'fees/review', fixed: { variance_id: v.id, expected_status: v.review_status, to_status: to },
    intro: 'A interpretação é sua. O Arandu registra a decisão e a evidência; não classifica a cobrança como erro.',
    fields: [to === 'under_review' ? ['reason_code', 'Motivo', pairs(C.review_reasons)] : ['reason_code', 'Motivo', toDecide(pairs(C.review_reasons)), { required: true }], ['notes', 'Notas', 'textarea', { required: true, maxlength: 2000 }], ['evidence_reference', 'Referência da evidência'], ...(to === 'resolved' ? [['resolution', 'Resolução', 'textarea', { required: true }]] : [])]
  }));
  if (o.verification_status === 'unverified') actions.push({ label: 'Verificar observação', title: 'Verificar observação', post: 'fees/verify', fixed: { observation_id: o.id },
    fields: [['status', 'Resultado', toDecide([['verified', 'Verificada contra a fonte'], ['rejected', 'Rejeitada (fonte não confere)']]), { required: true }], ['reason', 'Justificativa', 'textarea', { required: true }]] });
  const math = referenceMath(m, ref, v.currency);
  return {
    title: `${v.service} · ${v.currency}`,
    facts: [{ label: 'Contratado', value: money(v.contracted_amount, v.currency) }, { label: 'Observado', value: money(v.observed_amount, v.currency) },
      { label: 'Diferença', value: money(v.variance_amount, v.currency), note: `${day(v.period_start)} a ${day(v.period_end)}`, ...(comparable && v.direction === 'above' ? { tone: 'warning' } : {}) }],
    lines: [`${comparisonText(v)} · ${C.review[v.review_status]}`],
    fields: [
      { title: 'De onde vêm os números', items: [
        ['Contratado', ref ? `Tarifa v${ref.version}, contrato v${ref.contract_version}, vigente desde ${day(ref.effective_from)}. ${termsText(ref)}` : 'Sem referência contratada aplicável.'],
        ...(math ? [['Conta da referência', `${math} = ${money(v.contracted_amount, v.currency)}`]] : []),
        ['Observado', `${C.sources[o.source_type] || 'Fonte não informada'}: ${o.source_reference || 'sem referência'}. Registrado à mão em ${stamp(o.ingested_at)}.`],
        ...(o.evidence_reference ? [['Evidência', o.evidence_reference]] : []),
        ['Verificação', o.verification_status === 'verified' ? `Conferida contra a fonte em ${stamp(o.verified_at)}. ${o.verification_reason ?? ''}`.trim() : o.verification_status === 'rejected' ? `Rejeitada em ${stamp(o.verified_at)}. ${o.verification_reason ?? ''}`.trim() : 'Pendente: falta uma pessoa conferir a cobrança com a fonte.'],
        ['Método', comparable ? `Observado menos contratado, em centavos. A diferença pede leitura de uma pessoa.${m.version ? ` Versão ${m.version}.` : ''}` : 'Sem diferença calculada: a cobrança e a referência não são comparáveis.'],
        ['Empresa', entity || 'Grupo inteiro']] }
    ],
    links: v.contract_id ? [{ href: `/finance/contracts.html?abrir=contrato#contract-${v.contract_id}`, text: 'Abrir o contrato' }] : [],
    sections: [{ title: 'Histórico de revisão', empty: 'Sem revisão registrada.', items: reviews.map((r) => `${stamp(r.reviewed_at)} · ${C.review[r.from_status] || r.from_status} → ${C.review[r.to_status]} · ${C.review_reasons[r.reason_code]} · ${r.notes}${r.evidence_reference ? ` · evidência ${r.evidence_reference}` : ''}${r.resolution ? ` · resolução: ${r.resolution}` : ''}`) }],
    graph: { type: 'contract', id: v.contract_id, kind: 'fee_variance', title: 'Contexto do contrato' },
    actions
  };
}

/** "100:2; :1" → [{up_to:100, rate:2}, {up_to:null, rate:1}] (faixas graduadas). */
export function parseTiers(text) {
  if (Array.isArray(text)) return text;
  return String(text || '').split(';').map((part) => part.trim()).filter(Boolean).map((part) => {
    const [upTo, rate] = part.split(':').map((x) => x.trim());
    return { up_to: upTo ? Number(upTo) : null, rate: Number(rate) };
  });
}

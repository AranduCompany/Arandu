// Texto, formulário e blocos das alternativas de estrutura (ARA-51). Puro: usado pelo servidor e pela tela.
// Nenhum valor financeiro nasce aqui; os números vêm de debt-alternatives.mjs.
import { brl, isCalendarDay } from './economic-impact-copy.mjs';

export const STRUCTURE_SYSTEMS = Object.freeze([['price', 'Price (parcela fixa)'], ['sac', 'SAC (amortização fixa)'], ['bullet', 'Pagamento único no fim']]);
const SYSTEM_TEXT = Object.freeze({ price: 'Price', sac: 'SAC', bullet: 'pagamento único no fim' });
export const systemText = (system) => SYSTEM_TEXT[system] ?? 'sistema não informado';
const comma = (value) => String(value).replace('.', ',');
const pct = (value) => `${comma(value)}%`;

/** Taxa de uma estrutura em texto de tela: "CDI + 2,5% a.a.", "110% do CDI" ou "15% a.a. prefixada". */
export function rateText(rate) {
  if (!rate) return 'taxa não informada';
  if (rate.kind === 'fixed') return `${pct(rate.annual_pct)} a.a. prefixada`;
  const spread = Number(rate.spread_pct_year), whole = Number(rate.percentage) === 100;
  if (whole && spread) return `CDI + ${pct(rate.spread_pct_year)} a.a.`;
  return `${pct(rate.percentage)} do CDI${spread ? ` + ${pct(rate.spread_pct_year)} a.a.` : ''}`;
}
const monthsText = (n) => `${n} ${Number(n) === 1 ? 'mês' : 'meses'}`;
const dayText = (iso) => (isCalendarDay(iso) ? iso.split('-').reverse().join('/') : 'sem data');

/** O que muda em relação a hoje, em frases curtas. */
export function changeTexts({ changes = {}, balance_after_brl: after }) {
  return [
    changes.prepayment_brl ? (Number(after) === 0 ? `Quita ${brl(changes.prepayment_brl)} agora` : `Amortiza ${brl(changes.prepayment_brl)} agora`) : null,
    changes.term_months ? `Prazo de ${monthsText(changes.term_months)}` : null,
    changes.system ? `Sistema: ${systemText(changes.system)}` : null,
    changes.rate ? `Taxa: ${rateText(changes.rate)}` : null
  ].filter(Boolean);
}

/** Hipóteses escritas pela pessoa em uma alternativa, antes ou depois do cálculo. */
export function hypothesisTexts(row = {}) {
  const given = (key) => row[key] !== undefined && row[key] !== null && row[key] !== '';
  const rate = given('fixed_rate_pct_year') ? `${pct(row.fixed_rate_pct_year)} a.a. prefixada`
    : [given('di_percentage') ? `${pct(row.di_percentage)} do CDI` : null, given('spread_pct_year') ? `${given('di_percentage') ? '' : 'CDI '}+ ${pct(row.spread_pct_year)} a.a.` : null].filter(Boolean).join(' ');
  return [
    given('prepayment_brl') && Number(row.prepayment_brl) > 0 ? `amortiza ${brl(Number(row.prepayment_brl).toFixed(2))}` : null, given('term_months') ? monthsText(row.term_months) : null,
    given('system') ? systemText(row.system) : null, rate || null,
    given('cost_brl') ? (Number(row.cost_brl) > 0 ? `custo de ${brl(Number(row.cost_brl).toFixed(2))}` : 'sem custo') : null
  ].filter(Boolean);
}

const REASONS = Object.freeze({
  operation_not_found: 'A operação não está entre as operações ativas desta entidade.',
  operation_not_calculable: 'Esta operação ainda não tem tudo o que o cálculo exige. Complete os termos do contrato e o saldo.',
  schedule_unavailable: 'O contrato registrado não traz um cronograma mensal completo. Declare as premissas desta operação na aba Juros (CDI).',
  schedule_not_at_cutoff: 'O cronograma desta operação não parte da data de corte. Use uma data em que ela já esteja em andamento.',
  alternatives_invalid: 'Informe de uma a três alternativas.',
  alternative_without_change: 'não muda nada em relação a hoje.',
  prepayment_invalid: 'a amortização precisa ser um valor em reais de até o saldo devedor.',
  cost_required: 'informe o custo da mudança. Se não houver custo, escreva 0.',
  term_invalid: 'o prazo vai de 1 a 120 meses.',
  system_invalid: 'escolha um dos sistemas de amortização.',
  rate_invalid: 'confira a taxa: de 0 a 100% ao ano, com até quatro casas, prefixada ou sobre o CDI.',
  payoff_with_other_changes: 'quitar o saldo encerra a operação; não combine com prazo, sistema ou taxa.',
  discount_invalid: 'A taxa de desconto vai de 0 a 100% ao ano.',
  baseline_unavailable: 'O CDI de referência não está disponível nesta data. Informe o CDI que quer usar.',
  assumption_not_declared: 'Falta informar uma das hipóteses.',
  engine_rejected: 'O cálculo não aceita esta combinação de valores.'
});
const PER_ALTERNATIVE = new Set(['alternative_without_change', 'prepayment_invalid', 'cost_required', 'term_invalid', 'system_invalid', 'rate_invalid', 'payoff_with_other_changes']);
/** Texto da recusa; código desconhecido não aparece. */
export function alternativesReasonText(reason, label = null) {
  const text = REASONS[reason] ?? 'O cálculo não foi feito com os dados e as hipóteses atuais.';
  return PER_ALTERNATIVE.has(reason) ? `${label ? `“${label}”` : 'Alternativa'}: ${text}` : text;
}

const parse = (text) => { const t = String(text ?? '').trim().replace(/\s|R\$/g, ''); return /^-?[\d.,]+$/.test(t) ? Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t) : NaN; };
const RATE_TEXT = /^\d{1,3}(?:[.,]\d{1,4})?$/;
export const ALTERNATIVE_FIELDS = Object.freeze(['label', 'prepayment_brl', 'term_months', 'system', 'rate_kind', 'rate_value', 'cost_brl']);

/** Nome que se escreve sozinho a partir do que muda. */
export function alternativeName(row, index) {
  const parts = [];
  if (parse(row.prepayment_brl) > 0) parts.push('Amortizar');
  if (String(row.term_months ?? '').trim()) parts.push(`${String(row.term_months).trim()} meses`);
  if (row.system) parts.push({ price: 'Price', sac: 'SAC', bullet: 'Pagamento único' }[row.system]);
  if (row.rate_kind && String(row.rate_value ?? '').trim()) parts.push({ fixed: 'Prefixada', spread: 'Novo spread', percentage: 'Novo % do CDI' }[row.rate_kind]);
  return (parts.join(', ') || `Alternativa ${index + 1}`).slice(0, 40);
}

/** Campos da tela → argumentos da ferramenta. Vazio fica fora: ausência nunca vira zero, inclusive no custo. */
export function alternativesFromForm({ rows = [], cdi_pct: cdi = '', discount_rate_pct_year: discount = '' }) {
  const errors = [];
  const filled = rows.map((row, index) => ({ row, index })).filter(({ row }) => ALTERNATIVE_FIELDS.some((key) => key !== 'label' && key !== 'rate_kind' && String(row[key] ?? '').trim()));
  if (!filled.length) return { errors: [REASONS.alternatives_invalid] };
  const alternatives = filled.map(({ row, index }) => {
    const text = (key) => String(row[key] ?? '').trim();
    const label = (text('label') || alternativeName(row, index)).replace(/[^\p{L}\p{N} .,+%/-]/gu, '').slice(0, 40);
    const fault = (reason) => errors.push(alternativesReasonText(reason, label));
    const out = { label };
    if (text('prepayment_brl')) { out.prepayment_brl = parse(text('prepayment_brl')); if (!(out.prepayment_brl >= 0)) fault('prepayment_invalid'); }
    if (text('term_months')) { out.term_months = Number(text('term_months')); if (!Number.isInteger(out.term_months) || out.term_months < 1 || out.term_months > 120) fault('term_invalid'); }
    if (text('system')) out.system = text('system');
    if (text('rate_kind')) {
      if (!RATE_TEXT.test(text('rate_value'))) fault('rate_invalid');
      else out[{ fixed: 'fixed_rate_pct_year', spread: 'spread_pct_year', percentage: 'di_percentage' }[text('rate_kind')]] = text('rate_value').replace(',', '.');
    } else if (text('rate_value')) fault('rate_invalid');
    if (!text('cost_brl')) fault('cost_required');
    else { out.cost_brl = parse(text('cost_brl')); if (!(out.cost_brl >= 0)) fault('cost_required'); }
    return out;
  });
  if (new Set(alternatives.map((item) => item.label)).size < alternatives.length) errors.push('Dê um nome diferente a cada alternativa.');
  const rate = (text, message) => { const value = String(text ?? '').trim(); if (value && !RATE_TEXT.test(value)) errors.push(message); return value.replace(',', '.'); };
  const cdiPct = rate(cdi, 'CDI: use uma taxa anual, com até quatro casas.'), discountPct = rate(discount, REASONS.discount_invalid);
  return errors.length ? { errors } : { args: { alternatives, ...(cdiPct ? { cdi_pct: cdiPct } : {}), ...(discountPct ? { discount_rate_pct_year: discountPct } : {}) } };
}

/** Argumentos guardados → campos da tela. */
export function formFromAlternatives(args = {}) {
  return {
    facility_id: args.facility_id ?? null, cdi_pct: args.cdi_pct ? comma(args.cdi_pct) : '', discount_rate_pct_year: args.discount_rate_pct_year ? comma(args.discount_rate_pct_year) : '',
    rows: (args.alternatives ?? []).map((item) => {
      const [kind, value] = item.fixed_rate_pct_year !== undefined ? ['fixed', item.fixed_rate_pct_year] : item.di_percentage !== undefined ? ['percentage', item.di_percentage] : item.spread_pct_year !== undefined ? ['spread', item.spread_pct_year] : ['', ''];
      return { label: item.label, prepayment_brl: item.prepayment_brl === undefined ? '' : comma(item.prepayment_brl), term_months: item.term_months === undefined ? '' : String(item.term_months), system: item.system ?? '',
        rate_kind: kind, rate_value: comma(value), cost_brl: item.cost_brl === undefined ? '' : comma(item.cost_brl) };
    })
  };
}

export const ALTERNATIVES_BOUNDARY = 'Condições são hipóteses suas: não são oferta nem recomendação. O CDI fica constante até o fim. Somas de prazos diferentes não medem sozinhas qual estrutura custa menos.';

/** Linhas do quadro, na ordem da decisão de caixa. `delta` é contra a estrutura de hoje. */
export function alternativeRows(data) {
  const columns = [data.current, ...data.alternatives];
  const money = (id, label, nature, key, deltaKey = key) => ({ id, label, nature,
    cells: columns.map((column, i) => ({ value: column[key], delta: i ? column.delta[deltaKey] ?? null : null })) });
  return [
    money('upfront', 'Caixa agora', 'Amortização e custo da mudança', 'upfront_brl'),
    { ...money('first', 'Próximo pagamento', 'Principal e juros', 'first_payment_brl'), dates: columns.map((column) => column.first_payment_on) },
    money('next_12_months', 'Caixa em 12 meses', 'Inclui o caixa de agora', 'next_12_months_brl'),
    money('interest_and_cost', 'Juros e custo até o fim', 'Soma nominal', 'interest_and_cost_brl'),
    money('outlay', 'Total a pagar até o fim', 'Inclui principal, juros e o caixa de agora', 'outlay_brl'),
    ...(data.discount_pct_year ? [money('present_value', 'Valor presente', `Descontado a ${pct(data.discount_pct_year)} a.a., taxa sua`, 'present_value_brl')] : []),
    { id: 'last', label: 'Último pagamento', nature: 'Pela agenda de cada estrutura', dates: columns.map((column) => column.last_payment_on), counts: columns.map((column) => column.payments_count), cells: columns.map(() => null) }
  ];
}
export const signedBrl = (value) => (Number(value) === 0 ? 'igual a hoje' : `${Number(value) > 0 ? '+' : '−'}${brl(String(value).replace('-', ''))}`);

/** Blocos gravados na investigação: a mesma leitura em tabela, gráfico e limites. */
export function alternativesBlocks(data, tool) {
  const cell = (row, i) => {
    if (row.id === 'last') return row.dates[i] ? `${dayText(row.dates[i])} (${row.counts[i]} ${row.counts[i] === 1 ? 'pagamento' : 'pagamentos'})` : 'Sem pagamentos';
    const { value, delta } = row.cells[i];
    if (value === null) return 'Sem pagamentos';
    const on = row.id === 'first' && i && row.dates[i] !== row.dates[0] ? ` em ${dayText(row.dates[i])}` : '';
    return `${brl(value)}${on}${delta !== null && row.id !== 'upfront' ? ` (${signedBrl(delta)})` : ''}`;
  };
  const series = [{ label: 'Hoje', reference: true, pick: (row) => row.current }, ...data.alternatives.map((item, i) => ({ label: item.label, pick: (row) => row.alternatives[i] }))];
  return [
    { type: 'table', title: `${data.operation.name}: hoje e alternativas`, basis: 'simulated', tool,
      columns: [{ key: 'effect', label: 'Efeito' }, { key: 'current', label: 'Hoje', align: 'end' }, ...data.alternatives.map((item, i) => ({ key: `a${i}`, label: item.label, align: 'end' }))],
      rows: alternativeRows(data).map((row) => ({ effect: row.label, current: cell(row, 0), ...Object.fromEntries(data.alternatives.map((_, i) => [`a${i}`, cell(row, i + 1)])) })) },
    ...(data.monthly.length > 1 ? [{ type: 'chart', title: 'Pagamento de cada mês', kind: 'line', unit: 'BRL', basis: 'simulated', tool,
      series: series.map(({ label, reference, pick }) => ({ label, ...(reference ? { reference } : {}), points: data.monthly.map((row) => ({ x: row.on.slice(0, 7), y: Number(pick(row)) })) })), note: 'Não inclui o caixa de agora.' }] : []),
    { type: 'callout', tone: 'info', text: ALTERNATIVES_BOUNDARY, tool }
  ];
}

/** Nova solicitação a partir de uma alternativa: só valor, prazo e sistema. A taxa desejada não vai: quem oferta não deve vê-la. */
export const alternativeRequestHref = ({ facility_id: id }, { balance_after_brl: amount, term_months: term }) =>
  `/finance/new-rfq.html?${new URLSearchParams({ refinance: id, valor: amount, prazo: String(term) })}`;
/** Cenários já na aba de alternativas, com a operação escolhida. */
export const alternativesHref = ({ facility_id: id, legal_entity_id: entity }) => `/finance/economic-impact.html?${new URLSearchParams({ entidade: entity, operacao: id })}`;

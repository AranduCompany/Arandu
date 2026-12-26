// Cenário econômico combinado (ARA-51): juros, inflação, câmbio e EBITDA na mesma comparação. Puro, usado pela tela e pelo
// servidor. Aqui só se traduz o pedido da pessoa em chamadas aos motores existentes e se alinha o que cada um devolveu:
//
//   juros e inflação → compare_multifactor_scenarios (multifactor-service-common-months-v2)
//   câmbio           → compare_fx_scenarios (fx-translation-v1)
//   EBITDA           → compare_covenant_ebitda (covenant-ebitda-sensitivity-v1)
//
// São as mesmas ferramentas do quadro composto do agente (compare_composite_scenarios), então os números coincidem.
// Nenhum valor nasce aqui e naturezas diferentes não se somam: serviço contratual, conversão de saldo, principal em dólar
// e índice de covenant ficam em linhas separadas. A base é o que está registrado ou observado, mais o IPCA e o EBITDA
// que a pessoa declarou; cada alternativa muda um ou mais fatores e o resto fica igual à base.
//
// O covenant aparece duas vezes quando outro fator também chega ao índice: só com o EBITDA e com todos os fatores do cenário
// (covenant-scenario-factors.mjs), para a pessoa ver quanto cada um pesa.
import { covenantFactors, covenantFactorKey } from './covenant-scenario-factors.mjs';
import { COVERAGE_PERIODS } from './coverage-proposals.mjs';
import { moneyInput } from './money-input.mjs';

export const COMBINED_BASE = 'Base';
export const COMBINED_MAX_ALTERNATIVES = 3;
export const COMBINED_STEPS = Object.freeze({
  rates: { tool: 'compare_multifactor_scenarios', label: 'Juros e inflação' },
  fx: { tool: 'compare_fx_scenarios', label: 'Câmbio' },
  ebitda: { tool: 'compare_covenant_ebitda', label: 'EBITDA e covenant' }
});
const LABEL = /^[\p{L}\p{N} .,+%/-]{1,40}$/u;
const ALTERNATIVE_KEYS = ['label', 'shock_pp', 'cdi_pct', 'ipca_annual_pct', 'rate', 'shock_pct', 'ebitda_pct'];
const COVENANT_KEYS = ['covenant_title', 'form', 'ebitda_brl', 'denominator_brl'];
const COVENANT_FIELDS = [...COVENANT_KEYS, 'denominator_months'];
const filled = (value) => value !== undefined && value !== null && String(value).trim() !== '';
const text = (value) => String(value).trim().replace(/^\+(?=\d)/, '');
// Mesmos formatos e limites dos esquemas das ferramentas, para o erro apontar o campo em vez de recusar o pedido inteiro.
const FIELD_RULES = Object.freeze({
  shock_pp: { label: 'choque no CDI', pattern: /^-?\d{1,2}(?:[.,]\d{1,4})?$/, min: -50, max: 50, unit: 'p.p.' },
  cdi_pct: { label: 'nível do CDI', pattern: /^\d{1,2}(?:[.,]\d{1,4})?$/, min: 0.0001, max: 60, range: 'maior que 0 e até 60', unit: '% a.a.' },
  ipca_annual_pct: { label: 'IPCA anual', pattern: /^-?\d{1,2}(?:[.,]\d{1,4})?$/, min: -60, max: 60, unit: '%' },
  rate: { label: 'dólar', pattern: /^\d{1,2}(?:[.,]\d{1,6})?$/, min: 1, max: 20, unit: 'R$ por US$' },
  shock_pct: { label: 'variação do dólar', pattern: /^-?\d{1,3}(?:[.,]\d{1,2})?$/, min: -50, max: 100, unit: '%' },
  ebitda_pct: { label: 'variação do EBITDA', pattern: /^-?\d{1,3}(?:[.,]\d{1,2})?$/, min: -100, max: 100, unit: '%' }
});
function fieldError(key, value) {
  const rule = FIELD_RULES[key];
  const number = Number(value.replace(',', '.'));
  if (rule.pattern.test(value) && number >= rule.min && number <= rule.max) return null;
  return `${rule.label}: informe um número ${rule.range ?? `entre ${rule.min} e ${rule.max}`} (${rule.unit}).`;
}
const plainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** Campos fora do contrato: o servidor recusa antes de montar qualquer cálculo. */
export function combinedShapeValid(input) {
  if (!plainObject(input) || Object.keys(input).some((key) => !['base', 'alternatives', 'covenant'].includes(key))) return false;
  if (input.base !== undefined && (!plainObject(input.base) || Object.keys(input.base).some((key) => key !== 'ipca_annual_pct'))) return false;
  if (input.covenant !== undefined && (!plainObject(input.covenant) || Object.keys(input.covenant).some((key) => !COVENANT_FIELDS.includes(key)))) return false;
  if (!Array.isArray(input.alternatives) || input.alternatives.length > COMBINED_MAX_ALTERNATIVES) return false;
  return input.alternatives.every((row) => plainObject(row) && Object.entries(row).every(([key, value]) => ALTERNATIVE_KEYS.includes(key) && ['string', 'number'].includes(typeof value)));
}

/**
 * Pedido → chamadas aos motores. Devolve { errors } em texto de tela ou { labels, calls }.
 * @param {{base?:{ipca_annual_pct?:string}, alternatives:object[], covenant?:object}} input
 */
export function combinedCalls(input) {
  const errors = [];
  const alternatives = (input?.alternatives ?? []).map((row) => Object.fromEntries(Object.entries(row).filter(([, value]) => filled(value)).map(([key, value]) => [key, text(value)])))
    .filter((row) => Object.keys(row).some((key) => key !== 'label'));
  if (!alternatives.length) return { errors: ['Informe ao menos uma alternativa com um fator diferente da base.'] };
  const seen = new Set([COMBINED_BASE.toLowerCase()]);
  alternatives.forEach((row, index) => {
    const name = `Alternativa ${index + 1}`;
    if (!row.label) errors.push(`${name}: falta o nome.`);
    else if (!LABEL.test(row.label)) errors.push(`${name}: use no nome até 40 letras, números, espaços ou . , + % / -`);
    else if (seen.has(row.label.toLowerCase())) errors.push(`${name}: o nome “${row.label}” já está em uso.`);
    else seen.add(row.label.toLowerCase());
    for (const key of Object.keys(FIELD_RULES)) { const problem = row[key] ? fieldError(key, row[key]) : null; if (problem) errors.push(`${name}, ${problem}`); }
    if (row.shock_pp && row.cdi_pct) errors.push(`${name}: informe o choque ou o nível do CDI, não os dois.`);
    if (row.rate && row.shock_pct) errors.push(`${name}: informe a taxa ou a variação do dólar, não as duas.`);
  });
  const uses = (...keys) => alternatives.some((row) => keys.some((key) => row[key]));
  const baseIpca = filled(input?.base?.ipca_annual_pct) ? text(input.base.ipca_annual_pct) : null;
  const usesCdi = uses('shock_pp', 'cdi_pct'), usesIpca = uses('ipca_annual_pct'), usesFx = uses('rate', 'shock_pct'), usesEbitda = uses('ebitda_pct');
  const baseProblem = baseIpca ? fieldError('ipca_annual_pct', baseIpca) : null;
  if (baseProblem) errors.push(`Base, ${baseProblem}`);
  if (usesIpca && !baseIpca) errors.push('Informe o IPCA da base para comparar com o das alternativas.');
  if (!usesIpca && baseIpca) errors.push('Informe o IPCA de ao menos uma alternativa ou deixe o da base em branco.');
  const covenant = Object.fromEntries(COVENANT_FIELDS.filter((key) => filled(input?.covenant?.[key])).map((key) => [key, input.covenant[key]]));
  if (usesEbitda && COVENANT_KEYS.some((key) => covenant[key] === undefined)) errors.push('Para variar o EBITDA, escolha o covenant e a fórmula e informe EBITDA e denominador.');
  // CDI e dólar também chegam ao índice: com um deles, o covenant vale mesmo sem mudar o EBITDA.
  const usesCovenant = usesEbitda || Object.keys(covenant).length > 0;
  if (!usesEbitda && usesCovenant && !usesCdi && !usesFx) errors.push('Informe a variação do EBITDA, do CDI ou do dólar em ao menos uma alternativa ou deixe o covenant em branco.');
  else if (!usesEbitda && usesCovenant && COVENANT_KEYS.some((key) => covenant[key] === undefined)) errors.push('Para levar o cenário ao covenant, escolha o covenant e a fórmula e informe EBITDA e denominador. Ou deixe o covenant em branco.');
  const months = covenant.denominator_months === undefined ? null : Number(covenant.denominator_months);
  if (months !== null && !COVERAGE_PERIODS[months]) errors.push('Período do denominador: escolha 3, 6 ou 12 meses.');
  const amount = (key, label) => { const value = moneyInput(covenant[key]); if (usesCovenant && covenant[key] !== undefined && !Number.isFinite(value)) errors.push(`${label}: número inválido.`); return value; };
  const ebitda = amount('ebitda_brl', 'EBITDA declarado'), denominator = amount('denominator_brl', 'Denominador declarado');
  const ebitdaShocks = alternatives.map((row) => (row.ebitda_pct ? Number(row.ebitda_pct.replace(',', '.')) : 0));
  if (errors.length) return { errors };

  const calls = [];
  if (usesCdi || usesIpca) {
    const scenario = (label, row) => ({ label,
      ...(usesCdi ? (row.cdi_pct ? { cdi_pct: row.cdi_pct } : { shock_pp: row.shock_pp ?? '0' }) : {}),
      ...(usesIpca ? { ipca_annual_pct: row.ipca_annual_pct ?? baseIpca } : {}) });
    calls.push({ step: 'rates', args: { scenarios: [scenario(COMBINED_BASE, {}), ...alternatives.map((row) => scenario(row.label, row))] } });
  }
  if (usesFx) calls.push({ step: 'fx', args: { scenarios: alternatives.map((row) => ({ label: row.label, ...(row.rate ? { rate: row.rate } : { shock_pct: row.shock_pct ?? '0' }) })) } });
  if (usesCovenant) {
    const changed = [...new Set(ebitdaShocks.filter((value) => value !== 0))];
    calls.push({ step: 'ebitda', args: { covenant_title: text(covenant.covenant_title), form: text(covenant.form), ebitda_brl: ebitda, denominator_brl: denominator,
      shocks_pct: changed.length ? changed : [0], ...(months ? { denominator_months: months } : {}), scenarios: alternatives.map((row, index) => ({ label: row.label, ebitda_pct: ebitdaShocks[index] })) } });
  }
  return { labels: [COMBINED_BASE, ...alternatives.map((row) => row.label)], ebitda_shocks: usesCovenant ? [0, ...ebitdaShocks] : null, covenant_months: months,
    calls: calls.map((call) => ({ ...call, tool: COMBINED_STEPS[call.step].tool })) };
}

const COVENANT_STATUS = Object.freeze({ within_threshold: 'within', beyond_threshold: 'beyond' });

// Motivos em que há operação ligada à cláusula e o efeito do fator não entrou no índice.
const UNCOUNTED = new Set(['period_missing', 'interest_unread', 'fx_base_unread', 'fx_balance_missing']);
/** Em quais alternativas o fator que a cláusula lê muda e não foi contado: ali "dentro do limite" não pode ser afirmado. */
function uncounted(plan, ebitda, all) {
  const factor = covenantFactorKey(ebitda), missing = all ? !all.ok && UNCOUNTED.has(all.reason) : ebitda.covenant?.group_level === true || ebitda.covenant?.units?.[factor] > 0;
  if (!factor || !missing) return () => false;
  const call = plan.calls?.find((item) => item.step === (factor === 'fx' ? 'fx' : 'rates'));
  const given = call?.args?.scenarios ?? [], rows = factor === 'fx' ? [{}, ...given] : given;
  const moves = (row) => row.rate !== undefined || row.cdi_pct !== undefined || [row.shock_pct, row.shock_pp].some((value) => value !== undefined && Number(String(value).replace(',', '.')) !== 0);
  return (index) => Boolean(rows[index] && moves(rows[index]));
}

/**
 * Quadro-resumo: uma linha por natureza, uma coluna por cenário. Copia o que os motores devolveram; o que não foi
 * calculado não vira linha (a etapa explica o motivo).
 * @param {{labels:string[], ebitda_shocks:number[]|null}} plan
 * @param {{rates?:object|null, fx?:object|null, ebitda?:object|null}} data dado estruturado de cada ferramenta
 * @param {{group?:object|null}} [reach] saída de `groupCovenantFactors`: covenant com as operações de todas as empresas, ou das unidades
 */
export function combinedSummary(plan, { rates = null, fx = null, ebitda = null } = {}, { group: whole = null } = {}) {
  const rows = [];
  const delta = (list, base) => list.map((value, index) => (index === 0 ? { kind: 'base', value: base } : { kind: 'delta', value: value ?? null }));
  const channel = (key, id) => {
    const values = rates?.channel_values;
    if (rates?.channels?.[key]) rows.push({ id, unit: 'brl', cells: delta(values.map((row) => row[`${key}_delta`]), values[0][`${key}_service`]) });
  };
  channel('cdi', 'service_cdi');
  channel('ipca', 'service_ipca');
  if (rates?.aggregation) {
    rows.push({ id: 'service_sum', unit: 'brl', months: { from: rates.aggregation.months[0], through: rates.aggregation.months.at(-1) }, methodology: rates.aggregation.methodology,
      cells: delta(rates.aggregation.scenarios.map((row) => row.total_delta), null) });
  }
  for (const [id, key] of [['fx_balance', 'balance_translation'], ['fx_principal', 'principal_cash_translation']]) {
    // Sem a taxa oficial não há base nem variação: a linha mostra o valor convertido à taxa que a pessoa informou.
    if (fx?.scenarios?.[0]?.kind === 'baseline_unavailable') {
      if (fx.scenarios.some((row) => row[key])) rows.push({ id, unit: 'brl', cells: fx.scenarios.map((row, index) => (index === 0 ? { kind: 'unread', value: null } : { kind: 'total', value: row[key]?.brl ?? null })) });
    } else if (fx?.scenarios?.[0]?.[key]) rows.push({ id, unit: 'brl', cells: delta(fx.scenarios.map((row) => row[key]?.delta_vs_base_brl), fx.scenarios[0][key].brl) });
  }
  const notes = [];
  if (ebitda && plan.ebitda_shocks) {
    const named = { unit: 'ratio', title: ebitda.covenant?.title ?? null, operator: ebitda.covenant?.operator ?? null, threshold: ebitda.covenant?.threshold ?? null };
    const all = whole ?? (fx || rates ? covenantFactors({ shocks: plan.ebitda_shocks, ebitda, months: plan.covenant_months ?? null, fx, rates }) : null);
    // Sem mudança no EBITDA, a primeira linha repetiria a base: só aparece quando é a única leitura do covenant.
    if (!all?.ok || plan.ebitda_shocks.some((shock) => shock !== 0)) {
      const byShock = new Map(ebitda.scenarios.map((row) => [Number(row.shock_pct), row]));
      const open = uncounted(plan, ebitda, all);
      rows.push({ id: 'covenant', ...named, cells: plan.ebitda_shocks.map((shock, index) => {
        const row = shock === 0 ? ebitda.base : byShock.get(shock), status = COVENANT_STATUS[row?.status] ?? 'not_comparable';
        return { kind: 'ratio', value: row?.ratio ?? null, headroom: row?.headroom ?? null, status: status === 'within' && open(index) ? 'partial' : status };
      }) });
    }
    if (all?.ok) {
      const { cells, methodology, kind, months, through, partial, group, units, left_out, companies, unassigned, reach } = all;
      rows.push({ id: 'covenant_all', ...named, denominator_kind: kind, window: months ? { months, through } : null, partial, group, ...(units ? { units } : {}), left_out, methodology, ...(companies ? { companies, unassigned, reach } : {}), cells });
      if (companies) notes.push(reach === 'units' ? 'units_not_saved' : 'group_not_saved');
    } else if (all) notes.push(all.reason);
    else if (plan.calls?.some((call) => call.step !== 'ebitda')) notes.push('factors_unread');
  }
  return { scenarios: plan.labels, rows, ...(notes.length ? { notes } : {}) };
}

/**
 * Índice com todos os fatores a partir de cálculos já feitos, um por motor (cenário guardado, agente e investigação).
 * Só junta o que fala dos mesmos cenários, na mesma ordem. Cada entrada: `{ args, data }` ou null.
 * @returns {{row:object, labels:string[]}|{reason:string}|null} null quando não há covenant ou outro fator calculado.
 */
export function covenantAcross({ ebitda, fx = null, rates = null }) {
  if (!ebitda || !(fx || rates)) return null;
  const named = ebitda.args.scenarios;
  if (!named) return { reason: 'scenarios_not_named' };
  const labels = named.map((row) => row.label);
  const matches = (rows) => rows.length === labels.length && rows.every((row, i) => row.label === labels[i]);
  if (fx && !matches(fx.args.scenarios ?? []) || rates && !matches((rates.args.scenarios ?? []).slice(1))) return { reason: 'scenarios_differ' };
  const { rows, notes } = combinedSummary({ labels: [COMBINED_BASE, ...labels], ebitda_shocks: [0, ...named.map((row) => Number(row.ebitda_pct))], covenant_months: ebitda.args.denominator_months ?? null },
    { fx: fx?.data ?? null, rates: Array.isArray(rates?.data.channel_values) ? rates.data : null, ebitda: ebitda.data });
  const row = rows.find((item) => item.id === 'covenant_all');
  return row ? { row, labels } : { reason: notes?.[0] ?? 'factors_unread' };
}

/** Por que o covenant não recebeu os outros fatores do cenário. */
export const COMBINED_NOTE_COPY = Object.freeze({
  denominator_not_read: 'O texto da cláusula não diz se o denominador é dívida ou juros, ou não combina com a fórmula escolhida. O índice só considerou o EBITDA.',
  debt_not_reached: 'O covenant é de dívida, e este cenário não tem variação calculada da dívida em dólar. CDI e inflação mudam o que vence depois, não a dívida na data de corte.',
  interest_not_reached: 'O covenant é de juros, e este cenário não tem variação calculada dos juros em CDI. Correção monetária e juros em dólar não entram nesta conta.',
  factors_unread: 'Nenhum outro fator deste cenário pôde ser calculado. O índice só considerou o EBITDA.',
  scenarios_not_named: 'O índice só considerou o EBITDA, sem CDI nem dólar.',
  scenarios_differ: 'O índice só considerou o EBITDA: os cenários de juros, câmbio e covenant não são os mesmos.',
  group_not_saved: 'O índice soma as operações de todas as empresas do grupo. Ao guardar, ele volta a contar só as desta empresa, porque o cenário guardado pode ser lido por quem não acessa as outras.',
  units_not_saved: 'O índice soma as operações das unidades desta empresa. Ao guardar, ele volta a contar só as da própria empresa e diz que as das unidades ficaram fora.',
  period_missing: 'Para levar os juros do cenário ao covenant, escolha o período da despesa declarada.',
  interest_unread: 'Os juros dos contratos em CDI não puderam ser separados por período. O índice só considerou o EBITDA.',
  fx_base_unread: 'Sem a taxa oficial do dólar não há variação da dívida para levar ao covenant. O índice só considerou o EBITDA.',
  fx_balance_missing: 'Nenhuma operação em dólar tem saldo registrado para levar ao covenant. O índice só considerou o EBITDA.'
});
const LEFT_OUT = { fx: 'câmbio', cdi: 'CDI', ipca: 'inflação' };
/** O que entrou no denominador, em que janela e o que ficou fora. */
export function covenantAllNature(row) {
  const whose = !row.companies ? '' : row.reach === 'units' ? ', somadas as unidades desta empresa' : ', somadas todas as empresas do grupo';
  const from = row.denominator_kind === 'debt' ? `O EBITDA do cenário, e a dívida declarada com a variação em reais do saldo em dólar${whose}. Supõe que a dívida declarada inclui essas operações`
    : `O EBITDA do cenário, e a despesa declarada com a variação dos juros em CDI dos próximos ${row.window.months} meses${whose}`;
  const units = row.units ? ` (${row.units === row.partial ? '' : `${row.units} `}em unidades desta empresa)` : '';
  return [from, row.partial ? `parcial: ${row.partial} ${row.partial === 1 ? 'operação ficou' : 'operações ficaram'} fora${units}` : null, row.group ? 'covenant do grupo: só entram as operações desta empresa' : null,
    row.left_out.length ? `não entra na conta: ${row.left_out.map((key) => LEFT_OUT[key]).join(' e ')}` : null].filter(Boolean).join('; ');
}

/** O covenant leva o nome da cláusula; com todos os fatores, o nome diz isso. */
export const combinedTitle = (id, title) => (id === 'covenant_all' ? `${title}, com todos os fatores` : title);

/** Rótulo e explicação de cada linha do quadro. A natureza vem escrita para ninguém somar linhas diferentes. */
export const COMBINED_ROW_COPY = Object.freeze({
  service_cdi: { label: 'Serviço dos contratos em CDI', nature: 'Principal e juros até o vencimento' },
  service_ipca: { label: 'Serviço dos contratos em IPCA', nature: 'Principal corrigido e juros até o vencimento' },
  service_sum: { label: 'Juros e inflação somados', nature: 'Só nos meses com vencimento nos dois tipos de contrato' },
  fx_balance: { label: 'Saldo em dólar convertido', nature: 'Conversão do saldo, não é caixa' },
  fx_principal: { label: 'Principal em dólar a vencer', nature: 'Próximos 12 meses, em reais, à taxa do cenário' },
  covenant: { label: 'Índice do covenant', nature: 'Só o EBITDA muda; o denominador é o que você declarou' },
  covenant_all: { label: 'Índice com todos os fatores', nature: 'O EBITDA e o denominador mudam com o cenário' }
});

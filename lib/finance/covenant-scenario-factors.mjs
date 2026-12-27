// Um covenant de EBITDA sob todos os fatores de um cenário combinado (ARA-51). Pura, em centavos inteiros.
//
// Não há fórmula nova: o índice é o do motor de sensibilidade (covenant-ebitda-sensitivity-v1) e cada variação é a que o motor
// do fator já calculou. O que muda é o denominador, que antes ficava parado enquanto o EBITDA variava:
//
//   * dívida ÷ EBITDA      → a dívida declarada recebe a variação em reais do saldo em dólar (fx-translation-v1). Saldo com saldo;
//   * EBITDA ÷ juros       → a despesa declarada recebe a variação dos juros dos contratos em CDI que vencem na mesma quantidade
//     de meses do valor declarado (mesma janela de covenant-stress-di-v1). Despesa com despesa;
//   * nada mais entra. Correção monetária, juros em dólar, rendimento de caixa e receita ficam fora, e o que variou no cenário e
//     não entrou na conta é devolvido em `left_out`;
//   * operação sem cálculo, de uma unidade da empresa ou de outra empresa num covenant do grupo, deixa o efeito menor do que ele é. O que falta tem o mesmo
//     sinal do que foi calculado: a situação só é dita quando a parte que falta não pode mudá-la. No resto, é parcial;
//   * EBITDA e denominador são declarados pela pessoa. Nada aqui conclui conformidade.
import { covenantEbitdaSensitivity } from './covenant-ebitda-sensitivity.mjs';
import { debtLimit } from './covenant-proposals.mjs';
import { COVERAGE_PERIODS, coverageLimit } from './coverage-proposals.mjs';

export const COVENANT_FACTORS_METHODOLOGY = 'covenant-scenario-factors-v1';
const SOURCE = 'Valor informado pela pessoa neste cenário';
const cents = (text) => { const m = /^(-?)(\d+)\.(\d{2})$/.exec(String(text ?? '')); return m ? (m[1] ? -1n : 1n) * (BigInt(m[2]) * 100n + BigInt(m[3])) : null; };
const money = (v) => { const a = v < 0n ? -v : v; return `${v < 0n ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`; };

function addMonths(day, months) {
  const [y, m, d] = day.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + months, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}

/**
 * Variação dos juros dos contratos em CDI por janela de meses, contra a primeira leitura (a base).
 * @param {{asOf:string, readings:object[]}} input `readings`: saídas de projectEconomicImpactReading, uma por cenário.
 * @returns {{incomplete:number, windows:{months:number, through:string, at_maturity:number, deltas:string[]}[]}|null}
 */
export function interestWindows({ asOf, readings }) {
  if (!readings.length || readings.some((reading) => !Array.isArray(reading.maturities))) return null;
  const [base] = readings;
  const single = (base.exposures?.eligible ?? []).map((row) => row.impact?.single_payment_on).filter(Boolean);
  return {
    incomplete: (base.coverage?.incomplete_count ?? 0),
    windows: Object.keys(COVERAGE_PERIODS).map(Number).map((months) => {
      const through = addMonths(asOf, months);
      const totals = readings.map((reading) => reading.maturities.filter((row) => row.period_end > asOf && row.period_end <= through).reduce((sum, row) => sum + cents(row.alternative_interest), 0n));
      // Pagamento único depois da janela: os juros correm nela, mas só aparecem no vencimento.
      return { months, through, at_maturity: single.filter((on) => on > through).length, deltas: totals.map((total) => money(total - totals[0])) };
    })
  };
}

const FACTOR = Object.freeze({ debt: 'fx', interest: 'cdi' });
/** A fórmula que o texto da cláusula diz, ou null. Dívida de curto prazo tem fórmula, embora nenhum fator do cenário a leia. */
export const clauseForm = (facts, title = null) => (!facts ? null : debtLimit(facts, title) ? 'denominator_over_ebitda' : coverageLimit(facts, title) ? 'ebitda_over_denominator' : null);
/**
 * A cláusula registrada por EBITDA: a fórmula que o texto dela diz, o que o denominador mede e o fator de cenário que o muda.
 * @returns {{kind:'debt'|'interest', form:string, factor:'fx'|'cdi'}|null} null quando o texto não diz, ou diz outra coisa.
 */
export function clauseReading(facts, title = null) {
  if (!facts) return null;
  const kind = debtLimit(facts, title) && !/curto prazo/i.test(`${facts.metric ?? ''} ${title ?? ''}`) ? 'debt' : coverageLimit(facts, title) ? 'interest' : null;
  return kind && { kind, form: clauseForm(facts, title), factor: FACTOR[kind] };
}
/** O que o denominador mede: 'debt', 'interest' ou null quando o texto não diz, ou não combina com a fórmula escolhida. */
function denominatorOf({ covenant, form }) {
  const read = clauseReading({ metric: covenant?.metric ?? null, operator: covenant?.operator, threshold: covenant?.threshold, unit: 'ratio' }, covenant?.title);
  return read && read.form === form?.name ? read.kind : null;
}

/** O fator de cenário que a cláusula lê: 'fx', 'cdi' ou null. */
export const covenantFactorKey = (ebitda) => FACTOR[denominatorOf(ebitda)] ?? null;

// Variação do denominador em cada cenário, a base em primeiro. `direction` é o sinal do efeito do fator, mesmo quando nenhum
// juro cai dentro da janela; `partial` conta as operações que o motor não calculou.
function effectOf({ kind, size, months, fx, rates }) {
  if (kind === 'debt') {
    const rows = fx.scenarios.map((row) => row.balance_translation);
    if (rows.some((row) => !row)) return { reason: fx.scenarios[0]?.kind === 'baseline_unavailable' ? 'fx_base_unread' : 'fx_balance_missing' };
    const added = rows.map((row) => cents(row.delta_vs_base_brl));
    return added.includes(null) || added.length !== size ? { reason: 'fx_base_unread' } : { added, direction: added, partial: rows[0].operations_without_value ?? 0, through: null };
  }
  if (!months) return { reason: 'period_missing' };
  const window = rates.cdi_interest?.windows.find((row) => row.months === months);
  if (!window) return { reason: 'interest_unread' };
  const added = window.deltas.map(cents), direction = (rates.channel_values ?? []).map((row) => cents(row.cdi_delta));
  if (added.length !== size || direction.length !== size || direction.includes(null)) return { reason: 'interest_unread' };
  return { added, direction, partial: rates.cdi_interest.incomplete + window.at_maturity, through: window.through };
}

// `open`: falta operação na conta. A situação só é dita quando a parte que falta não pode mudá-la.
function indexCells({ ebitda, kind, shocks, effect: { added, direction }, open }) {
  const declared = cents(ebitda.premises.denominator);
  return shocks.map((shock, index) => {
    const total = declared + added[index];
    const result = total <= 0n ? null : covenantEbitdaSensitivity({ covenant: { ...ebitda.covenant, unit: 'ratio' }, form: ebitda.form.name, ebitda_amount: ebitda.premises.ebitda, ebitda_source: SOURCE,
      denominator_amount: money(total), denominator_source: SOURCE, shocks_pct: [String(Number(shock.toFixed(2)))] });
    const row = result?.ok ? result.scenarios[0] : null;
    const beyond = row?.status === 'beyond_threshold';
    // Denominador maior piora os dois índices; menor, melhora.
    const settled = direction[index] === 0n || !open || (beyond ? direction[index] > 0n : direction[index] < 0n);
    return { kind: 'ratio', value: row?.ratio ?? null, headroom: row?.headroom ?? null, added: money(added[index]), denominator: money(total), denominator_kind: kind,
      status: !row?.ratio || !['within_threshold', 'beyond_threshold'].includes(row.status) ? 'not_comparable' : !settled ? 'partial' : beyond ? 'beyond' : 'within' };
  });
}

const leftOut = (varied, factor) => Object.keys(varied).filter((key) => varied[key] && key !== factor);

/**
 * @param {{shocks:number[], ebitda:object, months:number|null, fx:object|null, rates:object|null}} input
 *   `shocks`: variação do EBITDA em cada cenário, a base em primeiro; `ebitda`, `fx` e `rates`: dados devolvidos por cada motor.
 * @returns {{ok:true, methodology:string, kind:string, months:number|null, through:string|null, partial:number, group:boolean, left_out:string[], cells:object[]}|{ok:false, reason:string}}
 */
export function covenantFactors({ shocks, ebitda, months = null, fx = null, rates = null }) {
  const varied = { fx: Boolean(fx), cdi: Boolean(rates?.channels?.cdi), ipca: Boolean(rates?.channels?.ipca) };
  const kind = denominatorOf(ebitda), factor = FACTOR[kind];
  if (!kind) return { ok: false, reason: 'denominator_not_read' };
  if (!varied[factor]) return { ok: false, reason: kind === 'debt' ? 'debt_not_reached' : 'interest_not_reached' };
  const effect = effectOf({ kind, size: shocks.length, months, fx, rates });
  if (effect.reason) return { ok: false, reason: effect.reason };
  // Operações das unidades (filiais) da empresa são dívida dela e ficam fora da conta de uma empresa só: entram no que falta.
  const group = ebitda.covenant.group_level === true, units = ebitda.covenant.units?.[factor] ?? 0, partial = effect.partial + units;
  return { ok: true, methodology: COVENANT_FACTORS_METHODOLOGY, kind, months: kind === 'interest' ? months : null, through: effect.through, partial, group, ...(units ? { units } : {}), left_out: leftOut(varied, factor),
    cells: indexCells({ ebitda, kind, shocks, effect, open: partial > 0 || group }) };
}

/**
 * Covenant do grupo com as operações de todas as empresas, ou o de uma empresa com as das unidades dela: a mesma conta, com a variação de cada uma somada. Só se somam
 * parcelas da mesma natureza, na mesma moeda e na mesma janela, cada uma de operações distintas.
 * @param {{shocks:number[], ebitda:object, months:number|null, varied:{fx:boolean, cdi:boolean, ipca:boolean}, missing?:number,
 *   parts:{id?:string, name:string, operations:number, fx:object|null, rates:object|null, reason?:string}[]}} input
 *   `parts`: uma por empresa com operação ligada ao fator, com o resultado do motor (null quando não calculou, com `reason` se conhecido);
 *   `missing`: operações ligadas ao fator que nenhuma empresa cobriu.
 * @returns {object|null} mesmo formato de `covenantFactors`, com `companies` e `unassigned`; null quando nenhuma empresa foi calculada.
 */
export function groupCovenantFactors({ shocks, ebitda, months = null, varied, parts, missing = 0 }) {
  const kind = denominatorOf(ebitda), factor = FACTOR[kind];
  if (!kind || !varied[factor]) return null;
  const read = parts.map((part) => {
    const data = kind === 'debt' ? part.fx : part.rates?.channels?.cdi ? part.rates : null;
    const effect = data ? effectOf({ kind, size: shocks.length, months, [kind === 'debt' ? 'fx' : 'rates']: data }) : { reason: part.reason ?? 'not_calculated' };
    return { id: part.id ?? null, name: part.name, operations: part.operations, effect: effect.reason ? null : effect, reason: effect.reason ?? null };
  });
  const known = read.filter((row) => row.effect);
  // Nenhuma pôde ser somada: vale o motivo que uma delas deu (ex.: dólar oficial não lido), e não um índice que parece completo.
  if (!known.length) { const reason = read.find((row) => row.reason !== 'not_calculated')?.reason; return reason ? { ok: false, reason } : null; }
  const sum = (key) => shocks.map((_, index) => known.reduce((total, row) => total + row.effect[key][index], 0n));
  const effect = { added: sum('added'), direction: sum('direction') };
  const partial = known.reduce((total, row) => total + row.effect.partial, 0) + read.filter((row) => !row.effect).reduce((total, row) => total + row.operations, 0) + missing;
  return { ok: true, methodology: COVENANT_FACTORS_METHODOLOGY, kind, months: kind === 'interest' ? months : null, through: known[0].effect.through, partial, group: false, left_out: leftOut(varied, factor),
    unassigned: missing, companies: read.map((row) => ({ id: row.id, name: row.name, added: row.effect ? row.effect.added.map(money) : null, partial: row.effect ? row.effect.partial : row.operations })),
    cells: indexCells({ ebitda, kind, shocks, effect, open: partial > 0 }) };
}

/** Nome da cláusula lida numa unidade quando ela é da empresa acima: com a empresa, para não se confundir com uma de mesmo título. O que não cabe no campo fica só com o título. */
export function clauseLabel(title, company = null) {
  const full = `${title} (${company})`;
  return company && full.length <= 200 ? full : title;
}

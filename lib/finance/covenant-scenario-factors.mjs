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
//   * operação sem cálculo, ou de outra empresa num covenant do grupo, deixa o efeito menor do que ele é. O que falta tem o mesmo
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

/** O que o denominador da cláusula mede: 'debt', 'interest' ou null quando o texto não diz, ou diz outra coisa. */
function denominatorOf({ covenant, form }) {
  const facts = { metric: covenant?.metric ?? null, operator: covenant?.operator, threshold: covenant?.threshold, unit: 'ratio' };
  if (form?.name === 'denominator_over_ebitda' && debtLimit(facts, covenant?.title) && !/curto prazo/i.test(`${covenant.metric ?? ''} ${covenant.title ?? ''}`)) return 'debt';
  return form?.name === 'ebitda_over_denominator' && coverageLimit(facts, covenant?.title) ? 'interest' : null;
}

/**
 * @param {{shocks:number[], ebitda:object, months:number|null, fx:object|null, rates:object|null}} input
 *   `shocks`: variação do EBITDA em cada cenário, a base em primeiro; `ebitda`, `fx` e `rates`: dados devolvidos por cada motor.
 * @returns {{ok:true, methodology:string, kind:string, months:number|null, through:string|null, partial:number, group:boolean, left_out:string[], cells:object[]}|{ok:false, reason:string}}
 */
export function covenantFactors({ shocks, ebitda, months = null, fx = null, rates = null }) {
  const varied = { fx: Boolean(fx), cdi: Boolean(rates?.channels?.cdi), ipca: Boolean(rates?.channels?.ipca) };
  const kind = denominatorOf(ebitda);
  if (!kind) return { ok: false, reason: 'denominator_not_read' };
  const factor = kind === 'debt' ? 'fx' : 'cdi';
  if (!varied[factor]) return { ok: false, reason: kind === 'debt' ? 'debt_not_reached' : 'interest_not_reached' };
  const group = ebitda.covenant.group_level === true;
  // `direction`: sinal do efeito do fator em cada cenário, mesmo quando nenhum juro cai dentro da janela.
  let added, partial, direction, through = null;
  if (kind === 'debt') {
    const rows = fx.scenarios.map((row) => row.balance_translation);
    if (rows.some((row) => !row)) return { ok: false, reason: fx.scenarios[0]?.kind === 'baseline_unavailable' ? 'fx_base_unread' : 'fx_balance_missing' };
    if (rows.some((row) => cents(row.delta_vs_base_brl) === null)) return { ok: false, reason: 'fx_base_unread' };
    added = direction = rows.map((row) => cents(row.delta_vs_base_brl));
    partial = rows[0].operations_without_value ?? 0;
  } else {
    if (!months) return { ok: false, reason: 'period_missing' };
    const window = rates.cdi_interest?.windows.find((row) => row.months === months);
    if (!window) return { ok: false, reason: 'interest_unread' };
    added = window.deltas.map(cents);
    direction = (rates.channel_values ?? []).map((row) => cents(row.cdi_delta));
    partial = rates.cdi_interest.incomplete + window.at_maturity;
    through = window.through;
  }
  if (added.length !== shocks.length || direction.length !== shocks.length || direction.includes(null)) return { ok: false, reason: kind === 'debt' ? 'fx_base_unread' : 'interest_unread' };
  const declared = cents(ebitda.premises.denominator);
  const cells = shocks.map((shock, index) => {
    const total = declared + added[index];
    const result = total <= 0n ? null : covenantEbitdaSensitivity({ covenant: { ...ebitda.covenant, unit: 'ratio' }, form: ebitda.form.name, ebitda_amount: ebitda.premises.ebitda, ebitda_source: SOURCE,
      denominator_amount: money(total), denominator_source: SOURCE, shocks_pct: [String(Number(shock.toFixed(2)))] });
    const row = result?.ok ? result.scenarios[0] : null;
    const beyond = row?.status === 'beyond_threshold';
    // Denominador maior piora os dois índices; menor, melhora.
    const settled = direction[index] === 0n || !(partial || group) || (beyond ? direction[index] > 0n : direction[index] < 0n);
    return { kind: 'ratio', value: row?.ratio ?? null, headroom: row?.headroom ?? null, added: money(added[index]), denominator: money(total), denominator_kind: kind,
      status: !row?.ratio || !['within_threshold', 'beyond_threshold'].includes(row.status) ? 'not_comparable' : !settled ? 'partial' : beyond ? 'beyond' : 'within' };
  });
  return { ok: true, methodology: COVENANT_FACTORS_METHODOLOGY, kind, months: kind === 'interest' ? months : null, through, partial, group, left_out: Object.keys(varied).filter((key) => varied[key] && key !== factor), cells };
}

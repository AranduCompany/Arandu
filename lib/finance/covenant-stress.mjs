// Stress de covenant sob choque de DI (ARA-27): margem de um covenant de índice no cenário
// observado e no cenário alternativo da leitura econômica integrada (economic-impact-read.mjs).
//
// Pura e determinística. Não grava e não decide conformidade:
//   * O covenant (métrica, operador, limite, unidade) vem do registro canônico (fin_covenants).
//   * A fórmula do índice é premissa declarada pelo chamador, numa lista fechada:
//       debt_service_coverage = numerador / (parcelas DI na janela + outro serviço da dívida)
//       interest_coverage     = numerador / (juros DI na janela + outros juros)
//     O numerador (ex.: EBITDA ou geração de caixa) é valor declarado com fonte; nunca é estimado.
//     A parte do denominador fora das exposições DI elegíveis também é declarada, mesmo quando zero.
//   * Só o denominador muda entre os cenários. O numerador não reage ao choque: não há hipótese
//     causal sobre receita ou EBITDA.
//   * Cobertura DI incompleta recusa a avaliação: um denominador parcial subestimaria o serviço.
//   * Resultado é estimativa dependente de premissas. A conformidade continua sendo revisão humana
//     do período com medição registrada (finance-covenants).

import { covenantComparison } from './covenants.mjs';
import { ECONOMIC_IMPACT_READ_METHODOLOGY } from './economic-impact-read.mjs';

export const COVENANT_STRESS_METHODOLOGY = 'covenant-stress-di-v1';
export const COVENANT_STRESS_FORMULAS = Object.freeze({
  debt_service_coverage: { component: 'installment', label: 'Cobertura do serviço da dívida' },
  interest_coverage: { component: 'interest', label: 'Cobertura de juros' }
});
const MAX_COVENANTS = 50;
const RATIO_SCALE = 4;
const MONEY = /^\d{1,15}\.\d{2}$/;
const SIGNED_MONEY = /^-?\d+\.\d{2}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const cents = (text) => {
  const negative = text.startsWith('-');
  const [whole, fraction] = (negative ? text.slice(1) : text).split('.');
  const value = BigInt(whole) * 100n + BigInt(fraction);
  return negative ? -value : value;
};
const money = (value) => {
  const sign = value < 0n ? '-' : '';
  const abs = value < 0n ? -value : value;
  return `${sign}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
};
const fixed = (units, scale) => {
  const sign = units < 0n ? '-' : '';
  const abs = units < 0n ? -units : units;
  const base = 10n ** BigInt(scale);
  return `${sign}${abs / base}.${String(abs % base).padStart(scale, '0')}`;
};

// Razão de dois valores em centavos com 4 casas, arredondamento meia para cima (valores positivos).
function ratioUnits(numerator, denominator) {
  const base = 10n ** BigInt(RATIO_SCALE);
  return (numerator * base * 2n + denominator) / (denominator * 2n);
}

// Limite registrado em texto decimal, convertido à escala da razão sem perder precisão.
function thresholdUnits(text) {
  const match = /^(-?)(\d{1,19})(?:\.(\d{1,30}))?$/.exec(String(text ?? ''));
  if (!match) return null;
  const fraction = (match[3] ?? '').replace(/0+$/, '');
  if (fraction.length > RATIO_SCALE) return null;
  const value = BigInt(match[2] + fraction.padEnd(RATIO_SCALE, '0'));
  return match[1] === '-' ? -value : value;
}

function addMonths(day, months) {
  const [y, m, d] = day.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

function premiseOf(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'formula_premises_missing' };
  const formula = COVENANT_STRESS_FORMULAS[raw.formula];
  if (!formula) return { error: 'formula_unsupported' };
  if (typeof raw.numerator_amount !== 'string' || !MONEY.test(raw.numerator_amount)) return { error: 'numerator_invalid' };
  if (typeof raw.numerator_source !== 'string' || raw.numerator_source.trim().length < 10 || raw.numerator_source.length > 500 || /[<>]/.test(raw.numerator_source)) {
    return { error: 'numerator_source_missing' };
  }
  if (typeof raw.other_amount !== 'string' || !MONEY.test(raw.other_amount)) return { error: 'other_amount_not_declared' };
  if (typeof raw.other_source !== 'string' || raw.other_source.trim().length < 10 || raw.other_source.length > 500 || /[<>]/.test(raw.other_source)) {
    return { error: 'other_source_missing' };
  }
  const windowMonths = raw.window_months ?? 12;
  if (!Number.isInteger(windowMonths) || windowMonths < 1 || windowMonths > 24) return { error: 'window_invalid' };
  return {
    formula: raw.formula,
    component: formula.component,
    label: formula.label,
    numerator: cents(raw.numerator_amount),
    numeratorSource: raw.numerator_source.trim(),
    other: cents(raw.other_amount),
    otherSource: raw.other_source.trim(),
    windowMonths
  };
}

function maturitiesValid(maturities) {
  return Array.isArray(maturities) && maturities.every((row) => DAY.test(row?.period_end ?? '') &&
    ['baseline_installment', 'alternative_installment', 'baseline_interest', 'alternative_interest']
      .every((key) => typeof row[key] === 'string' && SIGNED_MONEY.test(row[key])));
}

function sideOf({ numerator, denominator, operator, threshold, thresholdScaled }) {
  if (denominator <= 0n) return { ratio: null, status: 'denominator_not_positive', headroom: null };
  const units = ratioUnits(numerator, denominator);
  const ratio = fixed(units, RATIO_SCALE);
  const within = covenantComparison(ratio, operator, threshold);
  return {
    ratio,
    denominator: money(denominator),
    status: within === null ? 'not_comparable' : within ? 'within_threshold' : 'beyond_threshold',
    headroom: fixed(units - thresholdScaled, RATIO_SCALE)
  };
}

/**
 * @param {{
 *   reading: object,                       // saída de projectEconomicImpactReading
 *   covenants: Array<object>,              // registros canônicos lidos sob RLS
 *   premisesByCovenant: Record<string, object>
 * }} input
 */
export function projectCovenantStress({ reading, covenants = [], premisesByCovenant = {} } = {}) {
  if (!reading || reading.methodology !== ECONOMIC_IMPACT_READ_METHODOLOGY) return { ok: false, reason: 'reading_invalid' };
  if (!Array.isArray(covenants) || covenants.length > MAX_COVENANTS) return { ok: false, reason: 'too_many_covenants' };
  const keys = Object.keys(premisesByCovenant ?? {});
  if (keys.length > MAX_COVENANTS) return { ok: false, reason: 'too_many_covenants' };

  const byId = new Map(covenants.map((row) => [String(row.obligation_id).toLowerCase(), row]));
  const calculated = reading.calculation?.status === 'calculated' && maturitiesValid(reading.maturities);
  const coverage = reading.coverage ?? {};
  const coverageComplete = calculated && coverage.incomplete_count === 0 && coverage.unknown_balance_count === 0;
  const windowEnd = (months) => addMonths(reading.as_of, months);

  const results = keys.sort().map((key) => {
    const id = key.toLowerCase();
    const covenant = byId.get(id);
    const base = { obligation_id: id };
    if (!covenant) return { ...base, status: 'not_evaluated', reason: 'covenant_not_found' };
    const registered = {
      contract_id: covenant.contract_id ?? null,
      title: covenant.title ?? null,
      metric: covenant.metric,
      operator: covenant.operator,
      threshold: covenant.threshold,
      unit: covenant.unit
    };
    const out = { ...base, registered };
    if (covenant.kind !== 'financial_covenant' || covenant.status !== 'active') return { ...out, status: 'not_evaluated', reason: 'covenant_not_active_financial' };
    if (covenant.out_of_scope_reason) return { ...out, status: 'not_evaluated', reason: covenant.out_of_scope_reason };
    if (covenant.unit !== 'ratio') return { ...out, status: 'not_evaluated', reason: 'unit_not_ratio' };
    const thresholdScaled = thresholdUnits(covenant.threshold);
    if (thresholdScaled === null || !['lt', 'le', 'eq', 'ge', 'gt'].includes(covenant.operator)) {
      return { ...out, status: 'not_evaluated', reason: 'threshold_not_supported' };
    }
    const premise = premiseOf(premisesByCovenant[key]);
    if (premise.error) return { ...out, status: 'not_evaluated', reason: premise.error };
    if (!calculated) return { ...out, status: 'not_evaluated', reason: 'impact_reading_unavailable' };
    if (!coverageComplete) return { ...out, status: 'not_evaluated', reason: 'di_coverage_incomplete' };

    const until = windowEnd(premise.windowMonths);
    const inWindow = reading.maturities.filter((row) => row.period_end > reading.as_of && row.period_end <= until);
    const sum = (key) => inWindow.reduce((total, row) => total + cents(row[key]), 0n);
    const diBaseline = sum(`baseline_${premise.component}`);
    const diAlternative = sum(`alternative_${premise.component}`);
    const common = { operator: covenant.operator, threshold: covenant.threshold, thresholdScaled, numerator: premise.numerator };
    const baseline = sideOf({ ...common, denominator: diBaseline + premise.other });
    const alternative = sideOf({ ...common, denominator: diAlternative + premise.other });
    if (baseline.ratio === null || alternative.ratio === null) return { ...out, status: 'not_evaluated', reason: 'denominator_not_positive' };

    return {
      ...out,
      status: 'evaluated',
      reason: null,
      formula: {
        name: premise.formula,
        label: premise.label,
        expression: premise.component === 'installment'
          ? 'numerador declarado / (parcelas DI na janela + outro serviço da dívida declarado)'
          : 'numerador declarado / (juros DI na janela + outros juros declarados)',
        numerator: money(premise.numerator),
        numerator_source: premise.numeratorSource,
        other_component: money(premise.other),
        other_source: premise.otherSource,
        window: { from_exclusive: reading.as_of, through: until, months: premise.windowMonths, periods: inWindow.length },
        di_component_baseline: money(diBaseline),
        di_component_alternative: money(diAlternative),
        ratio_scale: RATIO_SCALE,
        rounding: 'half_up'
      },
      baseline,
      alternative,
      crosses_threshold_under_alternative: baseline.status === 'within_threshold' && alternative.status === 'beyond_threshold',
      delta_ratio: fixed(thresholdUnits(alternative.ratio) - thresholdUnits(baseline.ratio), RATIO_SCALE)
    };
  });

  return {
    ok: true,
    methodology: COVENANT_STRESS_METHODOLOGY,
    as_of: reading.as_of,
    shock_pp: reading.alternative?.shock_pp ?? null,
    labels: { realized: null, compliance_determination: false, premise_dependent_estimate: true },
    labels_note: 'Margem estimada sob premissas declaradas. Não determina conformidade; a revisão do período continua humana.',
    covenants: results,
    counts: {
      evaluated: results.filter((row) => row.status === 'evaluated').length,
      not_evaluated: results.filter((row) => row.status !== 'evaluated').length
    },
    limitations: [
      'numerator_declared_not_verified',
      'numerator_not_reactive_to_shock',
      'non_di_component_declared',
      'requires_complete_di_coverage',
      'ratio_covenants_only'
    ]
  };
}

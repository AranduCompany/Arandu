// Impacto no serviço da dívida de uma exposição DI calculável (ARA-27).
//
// Pura e determinística. Usa o motor existente de crédito indexado (indexed-credit.mjs:
// convenção 252 dias úteis, capitalização multiplicativa e amortização). Não existe segunda
// aritmética financeira: compareDiDebtService (PR #435) fornece a parcela de cada cenário, e a
// decomposição em juros e principal vem da mesma simulação. As duas leituras são reconciliadas
// por vencimento; divergência recusa o cálculo.
//
// Entrada: exposição do Economic Digital Twin com classification = 'calculable_di_252'
// (lib/finance/economic-twin.mjs, PR do ARA-44), mais premissas declaradas pelo chamador.
//
// Rótulos (guideline §46):
//   realized: null (nada realizado é produzido aqui);
//   counterfactual e scenario: as duas taxas declaradas;
//   direct_contractual_impact: false (a agenda é premissa, não contrato);
//   premise_dependent_estimate: true (sempre).
//
// Recusas explícitas, sem valor presumido: exposição não calculável, moeda fora de escopo,
// convenção não suportada, saldo indisponível, premissa inválida, carência e liquidação
// diferente de pagamento no fim do período (não suportadas por este motor).

import { compareDiDebtService } from './di-debt-service.mjs';
import { simulateIndexedCredit } from './indexed-credit.mjs';
import { SCHEDULE_SYSTEMS } from './amortization.mjs';

export const DI_IMPACT_METHODOLOGY = 'economic-di-service-impact-v2';
export const DI_IMPACT_MAX_SENSITIVITY = 10;
const CALCULABLE = 'calculable_di_252';
const CONVENTION = 'di_252_effective_multiplicative';

const fail = (reason, extra = {}) => ({ ok: false, reason, ...extra });
const isDay = (value) => Number.isInteger(value) && value >= 1 && value <= 28;

// Calendário declarado, mesma regra do catálogo de contratos: datas AAAA-MM-DD ou "nenhum".
// Cópia mínima nesta branch; deduplicar com contract-terms.mjs depois do merge da PR do ARA-44.
function parseCalendar(value) {
  const text = String(value ?? '').trim();
  if (text === 'nenhum') return { ok: true, holidays: [] };
  const items = text.split(',').map((item) => item.trim()).filter(Boolean);
  if (!items.length || items.length > 1000) return { ok: false, holidays: [] };
  const seen = new Set();
  for (const item of items) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(item) || Number.isNaN(Date.parse(`${item}T00:00:00Z`))) return { ok: false, holidays: [] };
    if (new Date(`${item}T00:00:00Z`).toISOString().slice(0, 10) !== item || seen.has(item)) return { ok: false, holidays: [] };
    seen.add(item);
  }
  return { ok: true, holidays: [...seen].sort() };
}

// Parcela do motor (reais, duas casas) em centavos inteiros.
const cents = (amount) => Math.round(amount * 100);

// Centavos inteiros em texto decimal exato.
const money = (value) => {
  const sign = value < 0 ? '-' : '';
  const abs = BigInt(Math.abs(value));
  return `${sign}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
};

// Percentual com 4 casas, meio para cima, por aritmética inteira. Só com base positiva.
const percent = (deltaCents, baseCents) => {
  if (!baseCents) return null;
  const delta = BigInt(deltaCents);
  const base = BigInt(baseCents);
  const magnitude = delta < 0n ? -delta : delta;
  const scaled = (magnitude * 2000000n + base) / (2n * base);
  return `${delta < 0n ? '-' : ''}${scaled / 10000n}.${String(scaled % 10000n).padStart(4, '0')}`;
};

/**
 * @typedef {object} DiImpactPremises
 * @property {string} startDate  AAAA-MM-DD, dia de 1 a 28 (data inicial do cronograma).
 * @property {number} termMonths  Prazo inteiro de 1 a 120.
 * @property {'price'|'sac'|'bullet'} system
 * @property {string} holidays  Calendário DI declarado: datas AAAA-MM-DD ou "nenhum".
 * @property {string} source  Fonte da premissa (texto não vazio).
 * @property {number} [feesAmount]  Tarifas fixas em reais, >= 0. Ausente = 0 declarado.
 * @property {number} [graceMonths]  Carência. Não suportada: qualquer valor diferente de 0 recusa.
 * @property {'period_end'} [settlement]  Liquidação. Somente pagamento no fim de cada período.
 */

/**
 * @param {{
 *   exposure: object,
 *   premises: DiImpactPremises,
 *   baselineAnnualDiPct: string,
 *   alternativeAnnualDiPct: string,
 *   sensitivityAnnualDiPct?: string[]
 * }} input
 */
export function projectDiServiceImpact({ exposure, premises, baselineAnnualDiPct, alternativeAnnualDiPct, sensitivityAnnualDiPct = [] } = {}) {
  if (!exposure || exposure.classification !== CALCULABLE) {
    return fail('exposure_not_calculable', { classification: exposure?.classification ?? null });
  }
  if (exposure.currency !== 'BRL') return fail('currency_outside_scope');
  const terms = exposure.declared_terms || {};
  if (terms.di_convention !== CONVENTION) return fail('convention_unsupported');
  const outstanding = exposure.balance?.outstanding;
  if (outstanding === null || outstanding === undefined) return fail('balance_unavailable');
  if (!premises || typeof premises !== 'object') return fail('premises_required');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(premises.startDate ?? '')) || !isDay(Number(String(premises.startDate).slice(8, 10)))) {
    return fail('start_date_invalid');
  }
  if (!Number.isInteger(premises.termMonths) || premises.termMonths < 1 || premises.termMonths > 120) return fail('term_invalid');
  if (!SCHEDULE_SYSTEMS.includes(String(premises.system ?? '').toLowerCase())) return fail('system_unsupported');
  if (typeof premises.source !== 'string' || !premises.source.trim()) return fail('source_required');
  const calendar = parseCalendar(premises.holidays);
  if (!calendar.ok) return fail('calendar_invalid');
  if (premises.feesAmount !== undefined && (!Number.isFinite(premises.feesAmount) || premises.feesAmount < 0)) return fail('fees_invalid');
  if (premises.graceMonths !== undefined && premises.graceMonths !== 0) return fail('grace_unsupported');
  if (premises.settlement !== undefined && premises.settlement !== 'period_end') return fail('settlement_unsupported');
  if (sensitivityAnnualDiPct.length > DI_IMPACT_MAX_SENSITIVITY) return fail('sensitivity_too_large');

  const contract = {
    currency: 'BRL',
    convention: CONVENTION,
    startDate: premises.startDate,
    termMonths: premises.termMonths,
    system: String(premises.system).toLowerCase(),
    principal: Number(outstanding),
    feesAmount: premises.feesAmount ?? 0,
    holidays: calendar.holidays,
    source: premises.source.trim(),
    percentage: String(terms.di_percentage),
    annualSpreadPct: String(terms.spread_pct_year ?? '0')
  };

  // Parcela pelo motor de DI-debt-service (reuso) e decomposição pela mesma simulação.
  const base = compareDiDebtService({ contract, baselineAnnualDiPct, alternativeAnnualDiPct });
  if (!base.ok) return fail(base.reason || 'calculation_refused');
  const runBase = simulateIndexedCredit({ ...contract, mode: 'projection', annualDiPct: baselineAnnualDiPct });
  const runAlt = simulateIndexedCredit({ ...contract, mode: 'projection', annualDiPct: alternativeAnnualDiPct });
  if (!runBase.ok || !runAlt.ok) return fail('calculation_refused');
  if (runBase.schedule.rows.length !== base.payments.length || runAlt.schedule.rows.length !== base.payments.length) {
    return fail('schedule_not_reconciled');
  }

  const periods = base.payments.map((payment, index) => {
    const b = runBase.schedule.rows[index];
    const a = runAlt.schedule.rows[index];
    if (cents(b.installment) !== payment.baselineCents || cents(a.installment) !== payment.alternativeCents) {
      return null;
    }
    return {
      periodEnd: payment.periodEnd,
      baseline: { installment: cents(b.installment), interest: cents(b.interest_paid), principal: cents(b.amortization) },
      alternative: { installment: cents(a.installment), interest: cents(a.interest_paid), principal: cents(a.amortization) }
    };
  });
  if (periods.some((row) => row === null)) return fail('schedule_not_reconciled');

  const sum = (scenario, field) => periods.reduce((total, row) => total + row[scenario][field], 0);
  const baselineInstallments = sum('baseline', 'installment');
  const alternativeInstallments = sum('alternative', 'installment');
  const baselineInterest = sum('baseline', 'interest');
  const alternativeInterest = sum('alternative', 'interest');
  const baselinePrincipal = sum('baseline', 'principal');
  const alternativePrincipal = sum('alternative', 'principal');
  // Principal tomado da mesma base pelos dois cenários. Divergência material recusa o resultado.
  if (Math.abs(baselinePrincipal - alternativePrincipal) > 1) return fail('principal_not_reconciled');

  const sensitivity = sensitivityAnnualDiPct.map((rate) => {
    const run = compareDiDebtService({ contract, baselineAnnualDiPct, alternativeAnnualDiPct: rate });
    if (!run.ok) return { annual_di_pct: rate, status: 'refused', reason: run.reason };
    return { annual_di_pct: rate, status: 'ok', delta_cents: run.deltaCents, delta: money(run.deltaCents) };
  });

  const deltaInstallments = alternativeInstallments - baselineInstallments;
  const deltaInterest = alternativeInterest - baselineInterest;
  const deltaPrincipal = alternativePrincipal - baselinePrincipal;

  return {
    ok: true,
    methodology: DI_IMPACT_METHODOLOGY,
    labels: {
      realized: null,
      scenario: { annual_di_pct: alternativeAnnualDiPct },
      counterfactual: { annual_di_pct: baselineAnnualDiPct },
      direct_contractual_impact: false,
      causal_hypothesis: null,
      premise_dependent_estimate: true
    },
    exposure: {
      facility_id: exposure.facility_id,
      contract_id: exposure.contract_id,
      contract_version: exposure.contract_version,
      as_of: exposure.balance.as_of,
      outstanding,
      currency: 'BRL'
    },
    premises: {
      start_date: premises.startDate,
      term_months: premises.termMonths,
      system: contract.system,
      fees: money(cents(premises.feesAmount ?? 0)),
      grace_months: 0,
      settlement: 'period_end',
      holidays_declared: calendar.holidays.length,
      source: contract.source,
      spread_pct_year: contract.annualSpreadPct,
      di_percentage: contract.percentage
    },
    baseline: {
      annual_di_pct: baselineAnnualDiPct,
      installments: money(baselineInstallments),
      interest: money(baselineInterest),
      principal: money(baselinePrincipal)
    },
    alternative: {
      annual_di_pct: alternativeAnnualDiPct,
      installments: money(alternativeInstallments),
      interest: money(alternativeInterest),
      principal: money(alternativePrincipal)
    },
    delta: {
      installments: money(deltaInstallments),
      installments_cents: deltaInstallments,
      installments_percent: percent(deltaInstallments, baselineInstallments),
      interest: money(deltaInterest),
      interest_cents: deltaInterest,
      interest_percent: percent(deltaInterest, baselineInterest),
      principal: money(deltaPrincipal),
      principal_cents: deltaPrincipal
    },
    payments: periods.map((row) => ({
      period_end: row.periodEnd,
      baseline: { installment: money(row.baseline.installment), interest: money(row.baseline.interest), principal: money(row.baseline.principal) },
      alternative: { installment: money(row.alternative.installment), interest: money(row.alternative.interest), principal: money(row.alternative.principal) },
      delta_installment: money(row.alternative.installment - row.baseline.installment)
    })),
    sensitivity,
    limitations: [
      'schedule_is_declared_premise_not_contract',
      'balance_used_as_principal_premise',
      'payments_only_at_period_end',
      'no_grace_period_modeled',
      'no_covenant_evaluation',
      'no_cash_impact_without_cash_flow_data',
      'no_currency_conversion'
    ]
  };
}

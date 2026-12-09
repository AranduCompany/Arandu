// Impacto no serviço da dívida de uma exposição CDI confirmada (ARA-27).
//
// Pura e determinística. Reutiliza compareDiDebtService (convenção 252 dias úteis,
// capitalização multiplicativa e motor de amortização) e não introduz outra
// aritmética. Entrada: exposição confirmada do Economic Digital Twin (formato de
// lib/finance/economic-twin.mjs) e premissas de calendário declaradas pelo chamador.
//
// Separação de rótulos (ver guideline §46):
//   * realizado: não é produzido aqui;
//   * cenário / contrafactual: a taxa alternativa e a de referência, declaradas;
//   * impacto contratual direto: false, porque a agenda é premissa, não contrato;
//   * estimativa dependente de premissas: true, sempre.
// Saldo ausente, convenção fora do suporte ou premissa faltante recusam o cálculo,
// nunca viram zero.

import { compareDiDebtService } from './di-debt-service.mjs';
import { SCHEDULE_SYSTEMS } from './amortization.mjs';
// Convenção e calendário espelham lib/finance/contract-terms.mjs (DI_CONVENTIONS e
// parseDiCalendar). Cópia mínima e independente para esta PR; deduplicar após o merge
// da PR do Economic Digital Twin (ARA-44).
const DI_CONVENTIONS = Object.freeze(['di_252_effective_multiplicative']);
function parseDiCalendar(value) {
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

export const DI_IMPACT_METHODOLOGY = 'economic-di-service-impact-v1';
export const DI_IMPACT_MAX_SENSITIVITY = 10;

const fail = (reason, extra = {}) => ({ ok: false, reason, ...extra });
const isDay = (value) => Number.isInteger(value) && value >= 1 && value <= 28;

// Converte centavos inteiros em texto decimal exato.
const money = (cents) => {
  const sign = cents < 0 ? '-' : '';
  const abs = BigInt(Math.abs(cents));
  return `${sign}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
};

// Percentual da diferença com 4 casas, por aritmética inteira. Só existe com base positiva.
// Arredondamento meio para cima, em valor absoluto, por aritmética inteira.
const percent = (deltaCents, baseCents) => {
  if (!baseCents) return null;
  const delta = BigInt(deltaCents);
  const base = BigInt(baseCents);
  const magnitude = delta < 0n ? -delta : delta;
  const scaled = (magnitude * 2000000n + base) / (2n * base);
  const abs = scaled;
  return `${delta < 0n ? '-' : ''}${abs / 10000n}.${String(abs % 10000n).padStart(4, '0')}`;
};

/**
 * @param {{
 *   exposure: object,
 *   premises: {startDate:string, termMonths:number, system:string, feesAmount?:number, holidays:string, source:string},
 *   baselineAnnualDiPct: string,
 *   alternativeAnnualDiPct: string,
 *   sensitivityAnnualDiPct?: string[]
 * }} input
 */
export function projectDiServiceImpact({ exposure, premises, baselineAnnualDiPct, alternativeAnnualDiPct, sensitivityAnnualDiPct = [] } = {}) {
  if (!exposure || exposure.classification !== 'confirmed_calculable') {
    return fail('exposure_not_confirmed', { classification: exposure?.classification ?? null });
  }
  if (exposure.currency !== 'BRL') return fail('currency_outside_scope');
  const terms = exposure.declared_terms || {};
  if (terms.di_convention !== DI_CONVENTIONS[0]) return fail('convention_unsupported');
  const outstanding = exposure.balance?.outstanding;
  if (outstanding === null || outstanding === undefined) return fail('balance_unavailable');
  if (!premises || typeof premises !== 'object') return fail('premises_required');
  if (!isDay(Number(String(premises.startDate ?? '').slice(8, 10))) || !/^\d{4}-\d{2}-\d{2}$/.test(String(premises.startDate ?? ''))) {
    return fail('start_date_invalid');
  }
  if (!Number.isInteger(premises.termMonths) || premises.termMonths < 1 || premises.termMonths > 120) return fail('term_invalid');
  if (!SCHEDULE_SYSTEMS.includes(String(premises.system ?? '').toLowerCase())) return fail('system_unsupported');
  if (typeof premises.source !== 'string' || !premises.source.trim()) return fail('source_required');
  const calendar = parseDiCalendar(premises.holidays);
  if (!calendar.ok) return fail('calendar_invalid');
  if (premises.feesAmount !== undefined && (!Number.isFinite(premises.feesAmount) || premises.feesAmount < 0)) return fail('fees_invalid');
  if (sensitivityAnnualDiPct.length > DI_IMPACT_MAX_SENSITIVITY) return fail('sensitivity_too_large');

  const contract = {
    currency: 'BRL',
    convention: terms.di_convention,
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
  const base = compareDiDebtService({ contract, baselineAnnualDiPct, alternativeAnnualDiPct });
  if (!base.ok) return fail(base.reason || 'calculation_refused');

  const baselineTotal = base.payments.reduce((sum, row) => sum + row.baselineCents, 0);
  const alternativeTotal = base.payments.reduce((sum, row) => sum + row.alternativeCents, 0);
  const sensitivity = sensitivityAnnualDiPct.map((rate) => {
    const run = compareDiDebtService({ contract, baselineAnnualDiPct, alternativeAnnualDiPct: rate });
    if (!run.ok) return { annual_di_pct: rate, status: 'refused', reason: run.reason };
    return { annual_di_pct: rate, status: 'ok', delta_cents: run.deltaCents, delta: money(run.deltaCents) };
  });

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
      outstanding: outstanding,
      currency: 'BRL'
    },
    premises: {
      start_date: premises.startDate,
      term_months: premises.termMonths,
      system: contract.system,
      fees: money(Math.round((premises.feesAmount ?? 0) * 100)),
      holidays_declared: calendar.holidays.length,
      source: contract.source,
      spread_pct_year: contract.annualSpreadPct,
      di_percentage: contract.percentage
    },
    baseline: { annual_di_pct: baselineAnnualDiPct, total: money(baselineTotal) },
    alternative: { annual_di_pct: alternativeAnnualDiPct, total: money(alternativeTotal) },
    delta: {
      absolute: money(base.deltaCents),
      absolute_cents: base.deltaCents,
      percent: percent(base.deltaCents, baselineTotal)
    },
    payments: base.payments.map((row) => ({
      period_end: row.periodEnd,
      baseline: money(row.baselineCents),
      alternative: money(row.alternativeCents),
      delta: money(row.deltaCents)
    })),
    sensitivity,
    limitations: [
      'schedule_is_declared_premise_not_contract',
      'balance_used_as_principal_premise',
      'no_covenant_evaluation',
      'no_cash_impact_without_cash_flow_data',
      'no_currency_conversion'
    ]
  };
}

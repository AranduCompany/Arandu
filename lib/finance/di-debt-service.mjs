import { simulateIndexedCredit } from './indexed-credit.mjs';

const cents = amount => Math.round(amount * 100);

// Compares declared DI paths for the same BRL contract and payment calendar.
export function compareDiDebtService({ contract, baselineAnnualDiPct, alternativeAnnualDiPct }) {
  if (contract?.currency !== 'BRL' || contract.convention !== 'di_252_effective_multiplicative') {
    return { ok: false, reason: 'Convenção ou moeda fora do escopo do cálculo.' };
  }
  const baseline = simulateIndexedCredit({ ...contract, mode: 'projection', annualDiPct: baselineAnnualDiPct });
  if (!baseline.ok) return baseline;
  const alternative = simulateIndexedCredit({ ...contract, mode: 'projection', annualDiPct: alternativeAnnualDiPct });
  if (!alternative.ok) return alternative;

  const payments = baseline.periods.map(({ end }, index) => {
    const baselineCents = cents(baseline.schedule.rows[index].installment);
    const alternativeCents = cents(alternative.schedule.rows[index].installment);
    return { periodEnd: end, baselineCents, alternativeCents, deltaCents: alternativeCents - baselineCents };
  });
  return {
    ok: true,
    currency: 'BRL',
    payments,
    deltaCents: cents(alternative.schedule.totals.installments) - cents(baseline.schedule.totals.installments)
  };
}

// O que muda nas parcelas se a mediana do Focus se confirmar (ARA-50). Hipótese, não fato: parte do valor publicado e usa os mesmos
// motores dos acontecimentos.
//   * Dólar: cada parcela de principal dos próximos 12 meses é convertida pela mediana do mês em que vence, contra a cotação
//     publicada. O saldo não entra: a mediana é de um mês futuro, e o saldo é de hoje.
//   * IPCA: a mediana dos próximos 12 meses no lugar do acumulado publicado, mantida até o fim de cada operação.
//   * Selic e CDI: sem cálculo. O Focus não pesquisa o CDI, e a Selic esperada não vira CDI.
import { eventImpact, impactFromRows, noImpact } from './economic-events.mjs';
import { surveyIsCurrent } from './bcb-focus.mjs';
import { fxDueDeltas } from './fx-translation.mjs';

export const EXPECTATION_IMPACT_METHODOLOGY = 'expectation-impact-v1';
const centsOf = (text) => BigInt(String(text).replace('.', ''));

function fxRow(row, { event, months, asOf, fxCashflows }) {
  const none = (reason) => ({ facility_id: row.facility_id, stock: null, flow: null, reason });
  const schedule = fxCashflows.get(row.facility_id);
  if (schedule?.status !== 'available') return none('schedule_unavailable');
  const dues = [];
  for (const cashflow of schedule.cashflows) {
    const rate = months.get(String(cashflow.due_on).slice(0, 7));
    // Uma parcela por vez: cada mês tem a sua cotação esperada. Fora do horizonte o motor devolve lista vazia.
    const [due] = fxDueDeltas({ asOf, before: event.after.value, after: rate ?? event.after.value, status: 'available', cashflows: [cashflow] }) ?? [null];
    if (due === null) return none('engine_refused');
    if (!due) continue;
    if (!rate) return none('month_without_survey');
    dues.push({ ...due, rate });
  }
  return dues.length ? { facility_id: row.facility_id, stock: null, flow: dues.reduce((sum, due) => sum + centsOf(due.delta), 0n), dues } : none('no_principal_in_horizon');
}

export function expectationImpact({ event, exposure, snapshot, asOf, cutoff, survey, fxCashflows = new Map(), ipcaObservations = [] }) {
  if (event.kind === 'cdi') return noImpact('cdi_not_surveyed');
  if (event.kind === 'selic') return noImpact('selic_without_engine');
  if (!exposure.direct.length) return noImpact('no_exposure');
  if (!event.after) return noImpact('no_reading');
  if (event.state === 'stale') return noImpact('stale_reading');
  if (survey === undefined) return noImpact('survey_unread');
  if (survey === null) return noImpact('no_survey');
  if (!surveyIsCurrent(survey.surveyed_on, asOf)) return noImpact('survey_stale');
  if (event.kind === 'fx') {
    const months = new Map(survey.months.map((row) => [row.month, row.median]));
    return impactFromRows({ methodology: EXPECTATION_IMPACT_METHODOLOGY, hypothesis: 'focus_fx_by_month', horizon: 12, rows: exposure.direct.map((row) => fxRow(row, { event, months, asOf, fxCashflows })) });
  }
  if (!event.trailing?.after) return noImpact('trailing_missing');
  const impact = eventImpact({ event: { ...event, state: 'changed', trailing: { before: event.trailing.after, after: { value: survey.twelve_months.median } } }, exposure, snapshot, asOf, cutoff, ipcaObservations });
  return impact.status === 'calculated' ? { ...impact, methodology: EXPECTATION_IMPACT_METHODOLOGY, hypothesis: 'focus_ipca_12m' } : impact;
}

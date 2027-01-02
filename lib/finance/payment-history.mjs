// Pago × cronograma e evolução do custo pago (ARA-51): junta, numa leitura só, o que os motores existentes já calculam.
//   * realizedPaymentsAnalysis        — pagamentos lançados, por componente, e o principal pago contra a parcela declarada;
//   * financialPerformance            — a janela atual contra a anterior de mesma duração;
//   * investigatePaymentDivergences   — a natureza de cada diferença (confirmada, explicável, sem dado);
//   * financialCostBreakdown          — tarifas observadas, outra natureza: nunca somadas ao que foi pago.
// Aqui não há fórmula nova. Componente não informado continua `null`, moedas não se somam e diferença não ganha causa.
import { financialCostBreakdown } from './financial-cost-intelligence.mjs';
import { financialPerformance } from './financial-performance.mjs';
import { investigatePaymentDivergences, operationRef } from './payment-divergence.mjs';
import { PAYMENT_COMPONENTS, realizedPaymentsAnalysis } from './realized-payments.mjs';

export const HISTORY_MONTHS = Object.freeze([3, 6, 12]);
const COST = PAYMENT_COMPONENTS.filter((key) => key !== 'principal');

/** Primeiro dia do mês, `back` meses antes do mês do corte. */
const monthStart = (asOf, back) => new Date(Date.UTC(Number(asOf.slice(0, 4)), Number(asOf.slice(5, 7)) - 1 - back, 1)).toISOString().slice(0, 10);
const dayBefore = (day) => new Date(Date.parse(`${day}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);

/** Janela atual (N meses até o corte) e a anterior de mesma duração. */
export function historyWindows(asOf, months) {
  const from = monthStart(asOf, months - 1);
  return { from, to: asOf, previousFrom: monthStart(asOf, months * 2 - 1), previousTo: dayBefore(from),
    months: Array.from({ length: months }, (_, i) => monthStart(asOf, months - 1 - i).slice(0, 7)),
    all: Array.from({ length: months * 2 }, (_, i) => monthStart(asOf, months * 2 - 1 - i).slice(0, 7)) };
}

// As duas janelas têm o mesmo tamanho, mas não o mesmo número de pagamentos: o mês do corte mal começou, a operação nasceu
// no meio ou um mês ficou sem lançamento. A diferença continua aritmética; estes textos impedem que um mês a menos pareça queda.
const informedMonths = (analysis, currency, key) => (analysis.by_currency.find((row) => row.currency === currency)?.by_month ?? []).filter((row) => row.components[key].total !== null).length;
/** "2 meses lançados contra 3", ou nulo quando as duas janelas têm o mesmo número de meses com o componente. */
export function unevenMonths(current, previous, currency, key) {
  const now = informedMonths(current, currency, key), before = informedMonths(previous, currency, key);
  return now === before ? null : `${now} ${now === 1 ? 'mês lançado' : 'meses lançados'} contra ${before}`;
}
/** A mesma frase para o total: a da única operação, ou quantas operações estão nessa situação. */
export function unevenTotal(rows) {
  const uneven = rows.filter((row) => row.months_note);
  if (!uneven.length) return null;
  return rows.length === 1 ? uneven[0].months_note : `${uneven.length} de ${rows.length} operações com número diferente de meses lançados`;
}
const endsMonth = (asOf) => new Date(Date.parse(`${asOf}T00:00:00Z`) + 86400000).getUTCDate() === 1;

// Situação de cada mês no quadro. O rótulo descreve o registro; nenhum afirma inadimplência ou cobrança indevida.
const CELL = {
  matched: ['ok', 'Igual ao cronograma'], matched_paid_late: ['late', 'Pago depois do vencimento'], below_schedule: ['below', 'Abaixo do cronograma'], above_schedule: ['above', 'Acima do cronograma'],
  no_payment_record: ['missing', 'Sem pagamento lançado'], principal_not_informed: ['missing', 'Principal não informado'], currency_mismatch: ['missing', 'Moeda diferente da operação'],
  principal_without_schedule: ['extra', 'Principal sem parcela no cronograma'], not_yet_due: ['future', 'Ainda não vencida']
};

function planBoard(analysis, months, facilities) {
  const result = investigatePaymentDivergences(analysis);
  const byRef = new Map(facilities.map((row) => [operationRef(row.id), row.id]));
  // Diferença que só espera a conferência de outra pessoa: a tela leva a ela em vez de só dizer o motivo.
  const awaiting = new Set(analysis.reconciliation.rows.filter((row) => row.unverified_entries > 0 && ['below_schedule', 'above_schedule'].includes(row.status)).map((row) => `${row.facility_id}|${row.month}`));
  const operations = new Map();
  for (const row of analysis.reconciliation.rows) {
    const [state, label] = row.reversed_entries && row.status === 'no_payment_record' ? ['missing', 'Pagamento estornado, sem outro no lugar'] : CELL[row.status] ?? ['missing', 'Situação não reconhecida'];
    const entry = operations.get(row.facility_id) ?? { facility_id: row.facility_id, operation: row.operation, institution: row.institution, currency: row.currency, cells: new Map() };
    entry.cells.set(row.month, { month: row.month, state, label, scheduled: row.scheduled_principal, paid: row.realized_principal, difference: row.difference ?? null, days_late: row.days_late ?? null });
    operations.set(row.facility_id, entry);
  }
  const rows = [...operations.values()].map((entry) => ({ ...entry, cells: months.map((month) => entry.cells.get(month) ?? { month, state: 'none', label: 'Sem parcela no mês' }) }))
    .map((entry) => ({ ...entry, open: entry.cells.filter((cell) => !['ok', 'none', 'future'].includes(cell.state)).length }))
    .sort((a, b) => b.open - a.open || a.operation.localeCompare(b.operation, 'pt-BR'));
  return { months, operations: rows, counts: { ...result.counts, matched: result.matched_months, not_due: result.not_yet_due_months },
    items: result.items.map(({ operation_ref, ...item }) => {
      const facility_id = byRef.get(operation_ref) ?? null;
      return { ...item, facility_id, ...(item.category === 'insufficient_data' && awaiting.has(`${facility_id}|${item.month}`) ? { awaiting_review: true } : {}) };
    }), methodology: result.methodology };
}

/** Uma moeda por vez: componentes comparados, meses das duas janelas e a divisão por operação, instituição e indexador. */
function currencyView(currency, { performance, whole, current, operations }) {
  const result = performance.by_currency.find((row) => row.currency === currency);
  const months = new Map((whole.by_currency.find((row) => row.currency === currency)?.by_month ?? []).map((row) => [row.month, row]));
  const now = current.by_currency.find((row) => row.currency === currency) ?? null;
  return {
    currency, entries: now?.entries ?? 0, unverified_entries: now?.unverified_entries ?? 0, reversed_entries: now?.reversed_entries ?? 0,
    cost_total: result?.cost_informed_total ?? null, cost_complete: result?.cost_complete ?? false, principal_paid: result?.principal_amortized.total ?? null,
    components: (result?.cost_components ?? []).map((row) => ({ row, by_operation: operations.flatMap(({ facility_id, operation, institution, by_currency, windows }) => {
      const own = by_currency.find((x) => x.currency === currency)?.cost_components.find((x) => x.component === row.component);
      return own?.comparison?.status === 'comparable' ? [{ facility_id, operation, institution, current: own.current, previous: own.previous, delta: own.comparison.delta, delta_pct: own.comparison.delta_pct, months_note: unevenMonths(...windows, currency, row.component) }] : [];
    }).sort((a, b) => Math.abs(Number(b.delta)) - Math.abs(Number(a.delta)) || a.operation.localeCompare(b.operation, 'pt-BR')) })).map(({ row, by_operation }) => ({ key: row.component, label: row.label, current: row.current, previous: row.previous ?? null, missing_entries: row.entries_without_component,
      comparable: row.comparison?.status === 'comparable', reason: row.comparison?.reason ?? null, delta: row.comparison?.delta ?? null, delta_pct: row.comparison?.delta_pct ?? null,
      months_note: row.comparison?.status === 'comparable' ? unevenTotal(by_operation) : null, by_operation })),
    // Mês sem lançamento fica nulo: a barra não aparece e a tela diz que não há registro.
    months: Object.fromEntries(COST.map((key) => [key, performance.months.map((month) => ({ month, total: months.get(month)?.components[key].total ?? null }))])),
    by_operation: (now?.by_operation ?? []).map(split(['facility_id', 'operation', 'institution', 'indexer'])),
    by_institution: (now?.by_institution ?? []).map(split(['provider_id', 'institution'])), by_indexer: (now?.by_indexer ?? []).map(split(['indexer']))
  };
}
const split = (keys) => (row) => ({ ...Object.fromEntries(keys.map((key) => [key, row[key] ?? null])), entries: row.entries, cost_total: row.cost_informed_total, cost_complete: row.cost_complete,
  principal: row.components.principal.total, components: Object.fromEntries(COST.map((key) => [key, row.components[key].total])) });

/**
 * @param {{asOf:string, months?:number, payments?:object[], repayments?:object[]|null, facilities?:object[], providerNames?:Map<string,string>|null, fees?:object[]|null}} input
 * `repayments` e `fees` nulos = fonte não lida: a parte correspondente volta nula, nunca vazia.
 */
export function buildPaymentHistory({ asOf, months = 3, payments = [], repayments = [], facilities = [], providerNames = new Map(), fees = [] }) {
  const window = historyWindows(asOf, months);
  const names = providerNames ?? new Map();
  const analyse = (from, to, rows = [], list = payments) => realizedPaymentsAnalysis({ payments: list, facilities, providerNames: names, repayments: rows, from, to, asOf });
  const current = analyse(window.from, asOf, repayments ?? []);
  const previous = analyse(window.previousFrom, window.previousTo);
  const whole = analyse(window.previousFrom, asOf);
  const performance = financialPerformance({ current, previous });
  if (!performance.ok) return { ok: false, reason: performance.reason };
  // Uma operação sem o componente tira o total da comparação, mas não as outras: cada operação passa sozinha pelo mesmo motor.
  const operations = facilities.map((facility) => {
    const list = payments.filter((row) => row.facility_id === facility.id);
    const windows = list.length ? [analyse(window.from, asOf, [], list), analyse(window.previousFrom, window.previousTo, [], list)] : null;
    const own = windows && financialPerformance({ current: windows[0], previous: windows[1] });
    return own?.ok ? { facility_id: facility.id, operation: facility.name, institution: names.get(facility.provider_id) ?? 'Instituição não informada', by_currency: own.by_currency, windows } : null;
  }).filter(Boolean);
  const currencies = performance.by_currency.map((row) => row.currency).sort((a, b) => Number(b === 'BRL') - Number(a === 'BRL') || a.localeCompare(b));
  const paid = new Set(current.by_currency.flatMap((row) => row.by_operation.map((x) => x.facility_id)));
  const observed = fees === null ? null : financialCostBreakdown({ observations: fees, providerNames: names, from: window.from, to: asOf });
  return {
    ok: true, as_of: asOf, months, window: { from: window.from, to: asOf }, previous_window: { from: window.previousFrom, to: window.previousTo }, chart_months: window.all, split_at: window.months[0], open_month: endsMonth(asOf) ? null : asOf.slice(0, 7),
    methodology: [current.methodology, performance.methodology], names_read: providerNames !== null,
    currencies: currencies.map((currency) => currencyView(currency, { performance: { ...performance, months: window.all }, whole, current, operations })),
    plan: repayments === null ? null : planBoard(current, window.months, facilities),
    fees: observed?.ok ? { by_currency: observed.by_currency.map(({ currency, count, total, verified_total, unverified_total, by_service, by_institution }) => ({ currency, count, total, verified_total, unverified_total, by_service,
      by_institution: by_institution.map(({ provider_id, ...row }) => row) })), notes: observed.notes, methodology: observed.methodology } : null,
    coverage: { operations: facilities.length, with_payments: facilities.filter((row) => paid.has(row.id)).length, without_payments: facilities.filter((row) => !paid.has(row.id)).map((row) => ({ facility_id: row.id, operation: row.name })) },
    operations: facilities.filter((row) => row.status === undefined || row.status === 'active').map((row) => ({ facility_id: row.id, operation: row.name, currency: row.currency })),
    notes: current.notes
  };
}

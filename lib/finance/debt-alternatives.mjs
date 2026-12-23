// Alternativas de estrutura para uma operação em CDI (ARA-51): amortizar agora, mudar prazo, sistema ou taxa.
//
// Pura e determinística. Cada estrutura, inclusive a de hoje, passa pelo mesmo motor de crédito indexado
// (indexed-credit.mjs), com o mesmo calendário, o mesmo dia de pagamento e o mesmo CDI. A taxa prefixada usa o motor com
// CDI zero e a taxa inteira como spread, na mesma base de 252 dias úteis. O valor presente só existe com taxa de desconto
// declarada e usa os fatores do mesmo motor.
//
// Nada aqui é oferta, contrato ou recomendação: as condições são hipóteses da pessoa e o custo da mudança é dela, inclusive
// quando é zero. Prazos diferentes tornam a soma nominal incompleta como critério; por isso caixa de agora, próximos doze
// meses, juros e prazo saem separados, sem nota nem ordem entre alternativas.

import { simulateIndexedCredit } from './indexed-credit.mjs';
import { SCHEDULE_SYSTEMS } from './amortization.mjs';
import { DI_CONVENTIONS, parseDiCalendar } from './contract-terms.mjs';
import { addMonthsClamped } from './projected-debt-service.mjs';

export const DEBT_ALTERNATIVES_METHODOLOGY = 'debt-structure-alternatives-v1';
export const DEBT_ALTERNATIVES_MAX = 3;
const TERM_MAX = 120;
const RATE = /^\d{1,3}(?:\.\d{1,4})?$/;
const SCALE8 = 10n ** 8n;
const SCALE16 = 10n ** 16n;

const fail = (reason, extra = {}) => ({ ok: false, reason, ...extra });
const cents = (amount) => Math.round(Number(amount) * 100);
const money = (value) => {
  const abs = BigInt(Math.abs(value));
  return `${value < 0 ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
};
const amountOk = (value, max) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value * 100 <= max && Math.abs(Math.round(value * 100) / 100 - value) < 1e-9;
/** Taxa em texto decimal com até quatro casas, sem zeros à direita; null quando não serve. */
export function rateValue(value, max = 100) {
  const text = String(value ?? '').trim().replace(',', '.');
  if (!RATE.test(text) || Number(text) > max) return null;
  return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text;
}
const sameRate = (a, b) => Number(a) === Number(b);

function run(contract, structure, annualDiPct) {
  if (!structure.principal) return { ok: true, rows: [] };
  const fixed = structure.rate.kind === 'fixed';
  const result = simulateIndexedCredit({
    ...contract, mode: 'projection', termMonths: structure.term, system: structure.system, principal: structure.principal / 100, feesAmount: 0,
    annualDiPct: fixed ? '0' : annualDiPct, percentage: fixed ? '100' : structure.rate.percentage, annualSpreadPct: fixed ? structure.rate.annual_pct : structure.rate.spread_pct_year
  });
  if (!result.ok) return result;
  const rows = result.schedule.rows.map((row, index) => ({
    on: result.periods[index].end, payment: cents(row.installment), interest: cents(row.interest_paid), principal: cents(row.amortization)
  }));
  if (rows.reduce((sum, row) => sum + row.principal, 0) !== structure.principal) return fail('Principal não reconciliado.');
  return { ok: true, rows };
}

// Fatores acumulados de desconto do mesmo motor e do mesmo calendário (CDI zero, desconto como taxa inteira).
function discountFactors(contract, term, annualPct) {
  const result = simulateIndexedCredit({ ...contract, mode: 'projection', termMonths: term, system: 'bullet', principal: 1000, feesAmount: 0, annualDiPct: '0', percentage: '100', annualSpreadPct: annualPct });
  if (!result.ok) return null;
  let factor = SCALE16;
  return result.periods.map((period) => (factor = factor * BigInt(period.combinedFactor.replace('.', '')) / SCALE8));
}
const presentValue = (rows, factors) => rows.reduce((sum, row, index) => {
  const value = BigInt(row.payment) * SCALE16;
  return sum + Number((value + factors[index] / 2n) / factors[index]);
}, 0);

function totals(rows, upfront, cost, yearEnd, factors) {
  const sum = (field, test = () => true) => rows.filter(test).reduce((total, row) => total + row[field], 0);
  const paying = rows.filter((row) => row.payment > 0);
  const payments = sum('payment'), interest = sum('interest');
  return {
    upfront, cost, payments, interest, interest_and_cost: interest + cost, outlay: upfront + payments,
    next_12_months: upfront + sum('payment', (row) => row.on <= yearEnd),
    first: paying[0] ?? null, last_on: paying.at(-1)?.on ?? null, count: paying.length,
    present: factors ? upfront + presentValue(rows, factors) : null
  };
}
const present = (t) => ({
  upfront_brl: money(t.upfront), cost_brl: money(t.cost), payments_brl: money(t.payments), interest_brl: money(t.interest),
  interest_and_cost_brl: money(t.interest_and_cost), outlay_brl: money(t.outlay), next_12_months_brl: money(t.next_12_months),
  first_payment_brl: t.first ? money(t.first.payment) : null, first_payment_on: t.first?.on ?? null, last_payment_on: t.last_on, payments_count: t.count,
  present_value_brl: t.present === null ? null : money(t.present)
});

/** Lê a taxa pedida: prefixada, ou CDI com percentual e spread; o que não foi dito continua como hoje. */
function rateFrom(input, current) {
  const has = (key) => input[key] !== undefined;
  if (has('fixed_rate_pct_year')) {
    if (has('spread_pct_year') || has('di_percentage')) return null;
    const annual = rateValue(input.fixed_rate_pct_year);
    return annual === null ? null : { kind: 'fixed', annual_pct: annual };
  }
  if (!has('spread_pct_year') && !has('di_percentage')) return current;
  const spread = has('spread_pct_year') ? rateValue(input.spread_pct_year) : current.spread_pct_year;
  const percentage = has('di_percentage') ? rateValue(input.di_percentage, 1000) : current.percentage;
  return spread === null || percentage === null || Number(percentage) <= 0 ? null : { kind: 'cdi', percentage, spread_pct_year: spread };
}
const rateChanged = (a, b) => a.kind !== b.kind || !sameRate(a.spread_pct_year, b.spread_pct_year) || !sameRate(a.percentage, b.percentage);

/**
 * @param {{
 *   exposure: object, premises: object, asOf: string, annualDiPct: string,
 *   alternatives: Array<{ label: string, prepayment_brl?: number, cost_brl: number, term_months?: number, system?: string,
 *     di_percentage?: string|number, spread_pct_year?: string|number, fixed_rate_pct_year?: string|number }>,
 *   discountPct?: string|number
 * }} input
 */
export function projectDebtAlternatives({ exposure, premises, asOf, annualDiPct, alternatives, discountPct } = {}) {
  if (exposure?.classification !== 'calculable_di_252' || exposure.currency !== 'BRL' || exposure.declared_terms?.di_convention !== DI_CONVENTIONS[0]) return fail('operation_not_calculable');
  const outstanding = cents(exposure.balance?.outstanding ?? NaN);
  if (!Number.isSafeInteger(outstanding) || outstanding <= 0) return fail('operation_not_calculable');
  if (!premises) return fail('schedule_unavailable');
  // As alternativas partem da data de corte: operação que ainda não começou, ou premissa que parte de outra data, não serve.
  if (premises.startDate !== asOf || premises.graceMonths) return fail('schedule_not_at_cutoff');
  const calendar = parseDiCalendar(premises.holidays);
  if (!calendar.ok || !SCHEDULE_SYSTEMS.includes(premises.system)) return fail('schedule_unavailable');
  if (!Array.isArray(alternatives) || !alternatives.length || alternatives.length > DEBT_ALTERNATIVES_MAX) return fail('alternatives_invalid');
  const discount = discountPct === undefined ? null : rateValue(discountPct);
  if (discountPct !== undefined && discount === null) return fail('discount_invalid');

  const contract = { startDate: premises.startDate, firstPaymentDate: premises.firstPaymentDate, holidays: calendar.holidays, source: String(premises.source ?? '').slice(0, 200) };
  const current = {
    principal: outstanding, term: premises.termMonths, system: premises.system,
    rate: { kind: 'cdi', percentage: rateValue(exposure.declared_terms.di_percentage, 1000), spread_pct_year: rateValue(exposure.declared_terms.spread_pct_year ?? '0') }
  };
  if (current.rate.percentage === null || current.rate.spread_pct_year === null) return fail('operation_not_calculable');

  const structures = [];
  for (const [index, input] of alternatives.entries()) {
    const at = { index, label: input?.label ?? null };
    const prepayment = input.prepayment_brl ?? 0;
    if (!amountOk(prepayment, outstanding)) return fail('prepayment_invalid', at);
    if (!amountOk(input.cost_brl, 1e13)) return fail('cost_required', at);
    const term = input.term_months ?? current.term, system = input.system ?? current.system, rate = rateFrom(input, current.rate);
    if (!Number.isInteger(term) || term < 1 || term > TERM_MAX) return fail('term_invalid', at);
    if (!SCHEDULE_SYSTEMS.includes(system)) return fail('system_invalid', at);
    if (!rate) return fail('rate_invalid', at);
    const changes = {
      ...(cents(prepayment) ? { prepayment_brl: money(cents(prepayment)) } : {}), ...(term !== current.term ? { term_months: term } : {}),
      ...(system !== current.system ? { system } : {}), ...(rateChanged(rate, current.rate) ? { rate } : {})
    };
    if (!Object.keys(changes).length) return fail('alternative_without_change', at);
    const principal = outstanding - cents(prepayment);
    if (!principal && Object.keys(changes).length > 1) return fail('payoff_with_other_changes', at);
    structures.push({ label: input.label, changes, principal, term, system, rate, prepayment: cents(prepayment), cost: cents(input.cost_brl) });
  }

  const factors = discount === null ? null : discountFactors(contract, Math.max(current.term, ...structures.map((item) => item.term)), discount);
  if (discount !== null && !factors) return fail('discount_invalid');
  const yearEnd = addMonthsClamped(asOf, 12);
  const kept = run(contract, current, annualDiPct);
  if (!kept.ok) return fail('engine_rejected', { detail: kept.reason });
  const keep = totals(kept.rows, 0, 0, yearEnd, factors);

  const results = [];
  for (const [index, item] of structures.entries()) {
    const projected = run(contract, item, annualDiPct);
    if (!projected.ok) return fail('engine_rejected', { index, label: item.label, detail: projected.reason });
    const t = totals(projected.rows, item.prepayment + item.cost, item.cost, yearEnd, factors);
    results.push({
      rows: projected.rows,
      view: {
        label: item.label, changes: item.changes, balance_after_brl: money(item.principal), term_months: item.principal ? item.term : 0, system: item.system, rate: item.rate,
        prepayment_brl: money(item.prepayment), ...present(t),
        delta: {
          upfront_brl: money(t.upfront), first_payment_brl: t.first && keep.first && t.first.on === keep.first.on ? money(t.first.payment - keep.first.payment) : null,
          next_12_months_brl: money(t.next_12_months - keep.next_12_months), interest_and_cost_brl: money(t.interest_and_cost - keep.interest_and_cost),
          outlay_brl: money(t.outlay - keep.outlay), payments_count: t.count - keep.count,
          present_value_brl: t.present === null ? null : money(t.present - keep.present)
        }
      }
    });
  }

  const dates = [...new Set([kept.rows, ...results.map((item) => item.rows)].flatMap((rows) => rows.map((row) => row.on)))].sort();
  const lookup = [kept.rows, ...results.map((item) => item.rows)].map((rows) => new Map(rows.map((row) => [row.on, row.payment])));
  return {
    ok: true, methodology: DEBT_ALTERNATIVES_METHODOLOGY, nature: 'simulated', currency: 'BRL', as_of: asOf, annual_di_pct: annualDiPct, discount_pct_year: discount,
    current: { outstanding_brl: money(outstanding), balance_as_of: exposure.balance.as_of, term_months: current.term, system: current.system, rate: current.rate, ...present(keep) },
    alternatives: results.map((item) => item.view),
    // Pagamento de cada mês: hoje e cada alternativa, na ordem informada. Depois do último vencimento o pagamento é zero de fato.
    monthly: dates.map((on) => ({ on, current: money(lookup[0].get(on) ?? 0), alternatives: lookup.slice(1).map((map) => money(map.get(on) ?? 0)) }))
  };
}

// Alternativas de estrutura para uma operação em CDI ou em IPCA (ARA-51): amortizar agora, mudar prazo, sistema ou taxa.
// A operação prefixada usa a mesma comparação, com o cronograma do registro: debt-alternatives-fixed.mjs.
//
// Pura e determinística. Cada estrutura, inclusive a de hoje, passa pelo mesmo motor: indexed-credit.mjs no CDI e
// ipca-indexed-credit.mjs no IPCA, com o mesmo dia de pagamento, o mesmo calendário e o mesmo índice. A taxa prefixada usa o
// motor da operação com índice zero e a taxa inteira como spread: base de 252 dias úteis no CDI, doze meses iguais no IPCA. O
// valor presente só existe com taxa de desconto declarada e usa os fatores do mesmo motor.
//
// No IPCA a correção é custo da dívida: entra junto dos juros, e o principal é o saldo de hoje. Os meses com índice publicado
// usam o publicado; os demais, a taxa anual informada pelo chamador, mantida constante.
//
// Nada aqui é oferta, contrato ou recomendação: as condições são hipóteses da pessoa e o custo da mudança é dela, inclusive
// quando é zero. Prazos diferentes tornam a soma nominal incompleta como critério; por isso caixa de agora, próximos doze
// meses, juros e prazo saem separados, sem nota nem ordem entre alternativas.

import { simulateIndexedCredit } from './indexed-credit.mjs';
import { simulateIpcaCredit } from './ipca-indexed-credit.mjs';
import { SCHEDULE_SYSTEMS } from './amortization.mjs';
import { DI_CONVENTIONS, parseDiCalendar } from './contract-terms.mjs';
import { addMonthsClamped } from './projected-debt-service.mjs';

export const DEBT_ALTERNATIVES_METHODOLOGY = 'debt-structure-alternatives-v1';
export const DEBT_ALTERNATIVES_MAX = 3;
const ITEM_KEYS = ['label', 'prepayment_brl', 'cost_brl', 'term_months', 'system', 'di_percentage', 'spread_pct_year', 'real_rate_pct_year', 'fixed_rate_pct_year'];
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
/** Mesma taxa pelo valor, não pelo texto; o que falta nas duas (percentual do CDI no IPCA) também é igual. */
const sameRate = (a, b) => String(Number(a)) === String(Number(b));

/** Forma das alternativas que a pessoa escreveu: de uma a três, com nomes diferentes e custo sempre informado. */
export function validAlternatives(list) {
  const amount = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1e11;
  const rate = (max) => (value) => typeof value === 'string' && rateValue(value, max) !== null;
  const optional = (row, key, test) => !Object.hasOwn(row, key) || test(row[key]);
  return Array.isArray(list) && list.length >= 1 && list.length <= DEBT_ALTERNATIVES_MAX && new Set(list.map((row) => row?.label)).size === list.length
    && list.every((row) => row && typeof row === 'object' && !Array.isArray(row) && Object.keys(row).every((key) => ITEM_KEYS.includes(key)) && typeof row.label === 'string' && /^[\p{L}\p{N} .,+%/-]{1,40}$/u.test(row.label) && amount(row.cost_brl)
      && optional(row, 'prepayment_brl', amount) && optional(row, 'term_months', (value) => Number.isInteger(value) && value >= 1 && value <= TERM_MAX) && optional(row, 'system', (value) => SCHEDULE_SYSTEMS.includes(value))
      && optional(row, 'di_percentage', rate(1000)) && ['spread_pct_year', 'real_rate_pct_year', 'fixed_rate_pct_year'].every((key) => optional(row, key, rate(100))));
}
/** Números que a pessoa precisa ter escrito nas alternativas; o nome e o sistema não são números. */
export const alternativeNumbers = (list) => list.flatMap(({ label: _label, system: _system, ...values }) => Object.values(values)).filter((value) => Number(value) !== 0).map(Number);

function runDi(contract, structure, annualDiPct) {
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
function discountDi(contract, term, annualPct) {
  const result = simulateIndexedCredit({ ...contract, mode: 'projection', termMonths: term, system: 'bullet', principal: 1000, feesAmount: 0, annualDiPct: '0', percentage: '100', annualSpreadPct: annualPct });
  if (!result.ok) return null;
  let factor = SCALE16;
  return result.periods.map((period) => (factor = factor * BigInt(period.combinedFactor.replace('.', '')) / SCALE8));
}
// No IPCA cada parcela fecha um mês inteiro do motor, com o índice publicado ou a hipótese anual.
function runIpca(contract, structure, path) {
  if (!structure.principal) return { ok: true, rows: [] };
  const fixed = structure.rate.kind === 'fixed';
  const result = simulateIpcaCredit({
    balance: money(structure.principal), firstPaymentCompetence: contract.firstPaymentCompetence, termMonths: structure.term, system: structure.system,
    ...(fixed ? { spreadPctYear: structure.rate.annual_pct, ...NO_INDEX } : { spreadPctYear: structure.rate.spread_pct_year, lagMonths: contract.lagMonths, negativeAllowed: contract.negativeAllowed, ...path })
  });
  if (!result.ok) return result;
  const rows = result.periods.map((row) => ({ on: `${row.period_end}-${contract.paymentDay}`, payment: Number(row.service_cents), interest: Number(row.interest_cents + row.correction_cents), principal: Number(row.principal_cents - row.correction_cents) }));
  if (rows.reduce((sum, row) => sum + row.principal, 0) !== structure.principal) return fail('Principal não reconciliado.');
  return { ok: true, rows, published: result.periods.findLast((row) => row.ipca_basis === 'observed')?.ipca_competence ?? null };
}
const NO_INDEX = Object.freeze({ lagMonths: 0, negativeAllowed: false, observations: [], assumption: { kind: 'annual_pct', value: '0' } });
function discountIpca(contract, term, annualPct) {
  const month = simulateIpcaCredit({ balance: '10000000000.00', firstPaymentCompetence: contract.firstPaymentCompetence, termMonths: 1, system: 'bullet', spreadPctYear: annualPct, ...NO_INDEX });
  if (!month.ok) return null;
  // Fator de um mês com doze casas, tirado do próprio motor; composto mês a mês.
  const step = month.totals.service_cents * SCALE16 / 1000000000000n;
  const factors = [];
  for (let k = 0, factor = SCALE16; k < term; k += 1) factors.push(factor = factor * step / SCALE16);
  return factors;
}
// `factorAt` dá o fator de desconto da parcela, com dezesseis casas: pela posição no CDI e no IPCA, pela data na prefixada.
const presentValue = (rows, factorAt) => rows.reduce((sum, row, index) => {
  const value = BigInt(row.payment) * SCALE16, factor = factorAt(row, index);
  return sum + Number((value + factor / 2n) / factor);
}, 0);
const byPosition = (factors) => factors && ((_row, index) => factors[index]);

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

/** Lê a taxa pedida: prefixada, ou o mesmo índice com outro percentual ou spread; o que não foi dito continua como hoje. */
function rateFrom(input, current) {
  const has = (key) => input[key] !== undefined, index = ['spread_pct_year', 'di_percentage', 'real_rate_pct_year'].filter(has);
  if (has('fixed_rate_pct_year')) {
    if (index.length) return null;
    const annual = rateValue(input.fixed_rate_pct_year);
    return annual === null ? null : { kind: 'fixed', annual_pct: annual };
  }
  // Juros acima do IPCA só em operação em IPCA; percentual e spread do CDI só em operação em CDI. Trocar de índice não é calculado.
  if (index.length && current.kind === 'fixed' || index.some((key) => (key === 'real_rate_pct_year') !== (current.kind === 'ipca'))) return null;
  if (current.kind === 'fixed') return current;
  if (current.kind === 'ipca') {
    if (!index.length) return current;
    const real = rateValue(input.real_rate_pct_year);
    return real === null ? null : { kind: 'ipca', spread_pct_year: real };
  }
  if (!has('spread_pct_year') && !has('di_percentage')) return current;
  const spread = has('spread_pct_year') ? rateValue(input.spread_pct_year) : current.spread_pct_year;
  const percentage = has('di_percentage') ? rateValue(input.di_percentage, 1000) : current.percentage;
  return spread === null || percentage === null || Number(percentage) <= 0 ? null : { kind: 'cdi', percentage, spread_pct_year: spread };
}
const rateChanged = (a, b) => a.kind !== b.kind || !sameRate(a.spread_pct_year, b.spread_pct_year) || !sameRate(a.percentage, b.percentage) || !sameRate(a.annual_pct, b.annual_pct);

/**
 * @param {{
 *   exposure: object, premises: object, asOf: string, annualDiPct: string,
 *   alternatives: Array<{ label: string, prepayment_brl?: number, cost_brl: number, term_months?: number, system?: string,
 *     di_percentage?: string|number, spread_pct_year?: string|number, fixed_rate_pct_year?: string|number }>,
 *   discountPct?: string|number
 * }} input
 */
export function projectDebtAlternatives({ exposure, premises, asOf, annualDiPct, alternatives, discountPct, interestMonths } = {}) {
  if (exposure?.classification !== 'calculable_di_252' || exposure.currency !== 'BRL' || exposure.declared_terms?.di_convention !== DI_CONVENTIONS[0]) return fail('operation_not_calculable');
  const outstanding = cents(exposure.balance?.outstanding ?? NaN);
  if (!Number.isSafeInteger(outstanding) || outstanding <= 0) return fail('operation_not_calculable');
  if (!premises) return fail('schedule_unavailable');
  // As alternativas partem da data de corte: operação que ainda não começou, ou premissa que parte de outra data, não serve.
  if (premises.startDate !== asOf || premises.graceMonths) return fail('schedule_not_at_cutoff');
  const calendar = parseDiCalendar(premises.holidays);
  if (!calendar.ok || !SCHEDULE_SYSTEMS.includes(premises.system)) return fail('schedule_unavailable');
  const contract = { startDate: premises.startDate, firstPaymentDate: premises.firstPaymentDate, holidays: calendar.holidays, source: String(premises.source ?? '').slice(0, 200) };
  const current = {
    principal: outstanding, term: premises.termMonths, system: premises.system,
    rate: { kind: 'cdi', percentage: rateValue(exposure.declared_terms.di_percentage, 1000), spread_pct_year: rateValue(exposure.declared_terms.spread_pct_year ?? '0') }
  };
  if (current.rate.percentage === null || current.rate.spread_pct_year === null) return fail('operation_not_calculable');

  const out = compareStructures({ asOf, outstanding, current, alternatives, discountPct, interestMonths, run: (item) => runDi(contract, item, annualDiPct), factorsFor: (term, pct) => byPosition(discountDi(contract, term, pct)) });
  return out.ok ? { ...out, annual_di_pct: annualDiPct, current: { ...out.current, balance_as_of: exposure.balance.as_of } } : out;
}

/**
 * Operação em IPCA. `exposure` é a linha de projectIpcaExposures (economic-twin-ipca.mjs), que já traz o contrato conferido.
 * @param {{ exposure: object, asOf: string, observations?: object[], cutoff?: string, annualIpcaPct: string,
 *   alternatives: Array<{ label: string, prepayment_brl?: number, cost_brl: number, term_months?: number, system?: string, real_rate_pct_year?: string|number, fixed_rate_pct_year?: string|number }>,
 *   discountPct?: string|number }} input `annualIpcaPct`: IPCA de doze meses usado nos meses sem índice publicado
 */
export function projectIpcaAlternatives({ exposure, asOf, observations = [], cutoff, annualIpcaPct, alternatives, discountPct } = {}) {
  const terms = exposure?.classification === 'calculable_ipca' ? exposure.contract : null, spread = terms && rateValue(terms.spreadPctYear);
  const outstanding = terms ? cents(terms.balance) : NaN;
  if (!terms || spread === null || !Number.isSafeInteger(outstanding) || outstanding <= 0) return fail('operation_not_calculable');
  const contract = { firstPaymentCompetence: terms.firstPaymentCompetence, paymentDay: exposure.payment_day, lagMonths: terms.lagMonths, negativeAllowed: terms.negativeAllowed };
  // Operação que ainda não começou não tem o que amortizar na data de corte.
  if (exposure.starts_on > asOf) return fail('schedule_not_at_cutoff');
  const current = { principal: outstanding, term: terms.termMonths, system: terms.system, rate: { kind: 'ipca', spread_pct_year: spread } };
  const path = { observations, cutoff, assumption: { kind: 'annual_pct', value: annualIpcaPct } };
  const out = compareStructures({ asOf, outstanding, current, alternatives, discountPct, run: (item) => runIpca(contract, item, path), factorsFor: (term, pct) => byPosition(discountIpca(contract, term, pct)) });
  // Último mês publicado que a estrutura de hoje usa; null quando toda a conta é hipótese.
  return out.ok ? { ...out, annual_ipca_pct: annualIpcaPct, published_through: runIpca(contract, current, path).published, current: { ...out.current, balance_as_of: exposure.balance.as_of } } : out;
}

/**
 * Juros que correm nos próximos meses, em centavos, até o último vencimento mensal do período. Pagamento único não paga nada antes
 * do fim: um contrato igual, com prazo do tamanho do período, tem no vencimento os juros que correram até ali.
 */
const interestWithin = (run, asOf) => (item, months) => {
  const projected = run(item.system === 'bullet' && item.term > months ? { ...item, term: months } : item), end = addMonthsClamped(asOf, months);
  if (!projected.ok) return null;
  const rows = projected.rows.filter((row) => row.on <= end);
  return { interest: rows.reduce((sum, row) => sum + row.interest, 0), through: rows.at(-1)?.on ?? null };
};

/**
 * A comparação em si, igual para todos os indexadores: confere cada alternativa, projeta com o mesmo motor e subtrai a estrutura de hoje.
 * Com `interestMonths`, devolve também os juros de cada estrutura nesses meses, para a despesa de um covenant (structure-covenant.mjs).
 */
export function compareStructures({ asOf, outstanding, current, alternatives, discountPct, interestMonths = null, run, accrued = interestWithin(run, asOf), factorsFor }) {
  if (!Array.isArray(alternatives) || !alternatives.length || alternatives.length > DEBT_ALTERNATIVES_MAX) return fail('alternatives_invalid');
  const discount = discountPct === undefined ? null : rateValue(discountPct);
  if (discountPct !== undefined && discount === null) return fail('discount_invalid');

  const structures = [];
  for (const [index, input] of alternatives.entries()) {
    const at = { index, label: input?.label ?? null };
    const prepayment = input.prepayment_brl ?? 0;
    if (!amountOk(prepayment, outstanding)) return fail('prepayment_invalid', at);
    if (!amountOk(input.cost_brl, 1e13)) return fail('cost_required', at);
    const term = input.term_months ?? current.term, system = input.system ?? current.system, rate = rateFrom(input, current.rate);
    if (term !== current.term && (!Number.isInteger(term) || term < 1 || term > TERM_MAX)) return fail('term_invalid', at);
    if (system !== current.system && !SCHEDULE_SYSTEMS.includes(system)) return fail('system_invalid', at);
    // Cronograma registrado sem sistema: refazer as parcelas exige dizer como o principal é pago.
    if (term !== current.term && !SCHEDULE_SYSTEMS.includes(system)) return fail('system_required', at);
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

  const factors = discount === null ? null : factorsFor(Math.max(current.term, ...structures.map((item) => item.term)), discount);
  if (discount !== null && !factors) return fail('discount_invalid');
  const yearEnd = addMonthsClamped(asOf, 12);
  const kept = run(current);
  if (!kept.ok) return fail('engine_rejected', { detail: kept.reason });
  const keep = totals(kept.rows, 0, 0, yearEnd, factors);

  const results = [];
  for (const [index, item] of structures.entries()) {
    const projected = run(item);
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

  const period = interestMonths === null ? null : [current, ...structures].map((item) => accrued(item, interestMonths));
  if (period?.includes(null)) return fail('engine_rejected');

  const dates = [...new Set([kept.rows, ...results.map((item) => item.rows)].flatMap((rows) => rows.map((row) => row.on)))].sort();
  const lookup = [kept.rows, ...results.map((item) => item.rows)].map((rows) => new Map(rows.map((row) => [row.on, row.payment])));
  return {
    ok: true, methodology: DEBT_ALTERNATIVES_METHODOLOGY, nature: 'simulated', currency: 'BRL', as_of: asOf, discount_pct_year: discount,
    current: { outstanding_brl: money(outstanding), term_months: current.term, system: current.system, rate: current.rate, ...present(keep) },
    alternatives: results.map((item) => item.view),
    ...(period ? { period_interest: { months: interestMonths, through: period.map((row) => row.through).filter(Boolean).sort().at(-1) ?? null, amounts: period.map((row) => money(row.interest)) } } : {}),
    // Pagamento de cada mês: hoje e cada alternativa, na ordem informada. Depois do último vencimento o pagamento é zero de fato.
    monthly: dates.map((on) => ({ on, current: money(lookup[0].get(on) ?? 0), alternatives: lookup.slice(1).map((map) => money(map.get(on) ?? 0)) })),
    // As mesmas parcelas em centavos, com principal e juros: hoje e cada alternativa. O plano de caixa parte delas.
    schedules: [kept.rows, ...results.map((item) => item.rows)]
  };
}

// Alternativas de estrutura para uma operação prefixada em reais (ARA-51), na mesma comparação do CDI e do IPCA.
//
// A estrutura de hoje é o cronograma de principal do registro, com a taxa do cadastro e a contagem de dias que a pessoa declara
// (fixed-rate-interest.mjs): o contrato prefixado não tem campo para ela, e convenção não se presume. O que cada mudança faz:
//   * amortizar reduz todas as parcelas de principal na mesma proporção e mantém as datas;
//   * trocar a taxa mantém as parcelas de principal; em Price mensal, refaz a parcela fixa;
//   * mudar prazo ou sistema refaz as parcelas uma vez por mês, no dia de vencimento de hoje.
// Os juros correm da data de corte e são pagos junto com cada parcela de principal, como no plano de caixa. A divisão entre juros e
// principal de uma parcela Price nova usa meses cheios, como a do contrato: as duas colunas ficam comparáveis já na primeira parcela.
import { compareStructures, rateValue } from './debt-alternatives.mjs';
import { SCHEDULE_SYSTEMS } from './amortization.mjs';
import { fixedBasis, fixedPrincipalFlows, fixedRateFactor, fixedRateFlows, rateUnits } from './fixed-rate-interest.mjs';
import { addMonthsClamped } from './projected-debt-service.mjs';

const fail = (reason) => ({ ok: false, reason });
const cents = (flow) => BigInt(flow.principal_cents);

/**
 * Vencimentos mensais no dia da próxima parcela registrada. Se o registro já é mensal, começam nela; se a próxima parcela é
 * trimestral ou única, no primeiro mês depois do corte.
 */
function monthlyDates(flows, asOf) {
  const anchor = flows[0].due_on, monthly = flows.length > 1 && flows[1].due_on <= addMonthsClamped(anchor, 1);
  let back = 0;
  while (!monthly && addMonthsClamped(anchor, back - 1) > asOf) back -= 1;
  return (index) => addMonthsClamped(anchor, back + index);
}

/**
 * O que o registro permite estudar em uma operação prefixada, sem calcular juros.
 * @param {{ facility: {currency:string, rate_pct_year:string|number|null, amortization?:string|null, starts_on?:string|null}, item?: object, asOf: string }} input
 *   `item`: a linha da operação em declaredDebtSchedule (debt-intelligence.mjs)
 * @returns {{status:'available'|'incomplete'|'rate_missing'|'schedule_short'|'not_started', structure:object|null, balanceCents?:bigint, flows?:object[]}}
 */
export function fixedOperation({ facility, item, asOf }) {
  const none = (status) => ({ status, structure: null }), rate = rateValue(facility.rate_pct_year);
  if (facility.currency !== 'BRL' || !(item?.outstanding > 0)) return none('incomplete');
  if (rate === null || rateUnits(rate) === null) return none('rate_missing');
  if (facility.starts_on && facility.starts_on > asOf) return none('not_started');
  const balanceCents = BigInt(Math.round(item.outstanding * 100)), flows = item.cashflows.filter((flow) => flow.principal_cents > 0);
  if (item.status !== 'available' || !flows.length || flows.reduce((sum, flow) => sum + cents(flow), 0n) !== balanceCents) return none('schedule_short');
  const at = monthlyDates(flows, asOf);
  let term = 1;
  while (at(term) <= flows.at(-1).due_on) term += 1;
  return { status: 'available', balanceCents, flows, structure: { term_months: term, system: SCHEDULE_SYSTEMS.includes(facility.amortization) ? facility.amortization : 'registered', rate: { kind: 'fixed', annual_pct: rate } } };
}

/** Principal reduzido na mesma proporção em todas as parcelas; o resíduo de centavos fica na última. */
function scaled(flows, balance, target) {
  let left = target;
  return flows.map((flow, i) => {
    const principal = i === flows.length - 1 ? left : cents(flow) * target / balance;
    left -= principal;
    return { due_on: flow.due_on, principal_cents: principal };
  });
}

/**
 * @param {{ facility: object, item: object, asOf: string, basis: string, alternatives: object[], discountPct?: string|number }} input
 *   `basis`: contagem de dias declarada pela pessoa (FIXED_BASES)
 */
export function projectFixedAlternatives({ facility, item, asOf, basis, alternatives, discountPct, interestMonths } = {}) {
  const operation = facility ? fixedOperation({ facility, item, asOf }) : { status: 'incomplete' };
  if (operation.status !== 'available') return fail({ rate_missing: 'fixed_rate_missing', schedule_short: 'fixed_schedule_short', not_started: 'schedule_not_at_cutoff' }[operation.status] ?? 'operation_not_calculable');
  if (!fixedBasis(basis)) return fail('basis_required');
  const { balanceCents, flows, structure } = operation, at = monthlyDates(flows, asOf);
  const current = { principal: Number(balanceCents), term: structure.term_months, system: structure.system, rate: structure.rate };
  const level = current.system === 'price' && flows.length === current.term && flows.every((flow, i) => flow.due_on === at(i));
  const run = (wanted) => {
    if (!wanted.principal) return { ok: true, rows: [] };
    const target = BigInt(wanted.principal), ratePctYear = wanted.rate.annual_pct, free = Number(ratePctYear) === 0;
    const kept = wanted.term === current.term && wanted.system === current.system && !(level && Number(ratePctYear) !== Number(current.rate.annual_pct));
    // Sem juros, parcela fixa e amortização fixa são o mesmo cronograma.
    const plan = kept ? scaled(flows, balanceCents, target) : fixedPrincipalFlows({ from: at(-1), basis, ratePctYear, balanceCents: target,
      system: free && wanted.system === 'price' ? 'sac' : wanted.system, dates: Array.from({ length: wanted.term }, (_, i) => at(i)) });
    if (free) return { ok: true, rows: plan.map((flow) => ({ on: flow.due_on, payment: Number(flow.principal_cents), interest: 0, principal: Number(flow.principal_cents) })) };
    const result = fixedRateFlows({ asOf, basis, ratePctYear, balanceCents: target, flows: plan });
    return result.ok ? { ok: true, rows: result.flows.map((row) => ({ on: row.due_on, payment: Number(row.principal + row.interest), interest: Number(row.interest), principal: Number(row.principal) })) } : result;
  };
  // Os juros correm todo dia, mas só são pagos com o principal: até o fim do período contam também os que ainda não venceram.
  const accrued = (wanted, months) => {
    const projected = run(wanted), end = addMonthsClamped(asOf, months);
    if (!projected.ok) return null;
    const inside = projected.rows.filter((row) => row.on <= end), left = projected.rows.reduce((sum, row) => sum + row.principal, 0) - inside.reduce((sum, row) => sum + row.principal, 0);
    const through = { through: left ? end : inside.at(-1)?.on ?? null };
    if (!left || inside.at(-1)?.on === end || Number(wanted.rate.annual_pct) === 0) return { interest: inside.reduce((sum, row) => sum + row.interest, 0), ...through };
    const cut = fixedRateFlows({ asOf, basis, ratePctYear: wanted.rate.annual_pct, balanceCents: BigInt(wanted.principal), flows: [...inside.map((row) => ({ due_on: row.on, principal_cents: row.principal })), { due_on: end, principal_cents: left }] });
    return cut.ok ? { interest: cut.flows.reduce((sum, row) => sum + Number(row.interest), 0), ...through } : null;
  };
  // O desconto conta os dias na mesma base do contrato.
  const factorsFor = (_term, pct) => (Number(pct) === 0 ? () => 10n ** 16n : (row) => fixedRateFactor({ from: asOf, to: row.on, basis, ratePctYear: pct }) / 100n);
  const out = compareStructures({ asOf, outstanding: current.principal, current, alternatives, discountPct, interestMonths, run, accrued, factorsFor });
  return out.ok ? { ...out, fixed_basis: basis, current: { ...out.current, balance_as_of: item.as_of } } : out;
}

// Estimado e observado de uma missão econômica (ARA-43): a hipótese em que a decisão se apoiou aconteceu?
//
// Metodologia nomeada e versionada: `mission-estimate-check-v1`. Pura: recebe leituras prontas e só compara.
//   * A hipótese aprovada (de onde a taxa saía e aonde chegaria) vem do plano gravado na missão, nunca de uma releitura.
//   * O observado é a leitura mais recente publicada pelo Banco Central até a data da consulta. Sem leitura nova desde o corte,
//     não há o que verificar ainda.
//   * A mesma conta é refeita pelos motores que calcularam o plano, com a dívida como ela era no corte, trocando só a taxa suposta
//     pela publicada. Antes disso, a conta aprovada tem de se repetir ao centavo; se não repetir, o valor refeito não aparece.
//   * Parcela vencida só é comparada com pagamento registrado. Sem registro, é "sem pagamento registrado", não zero.
//   * A diferença mede a hipótese. Não é resultado da missão, economia nem prova de causa.
import { INDICATOR_EVENT, isIndicatorMission, missionIndicator } from './mission-state.mjs';

export const ESTIMATE_CHECK_METHODOLOGY = 'mission-estimate-check-v1';
/** Até onde a leitura publicada ainda conta como a taxa suposta. Pontos percentuais; no dólar, fração da cotação suposta. */
export const ESTIMATE_TOLERANCE = Object.freeze({ cdi: '0.05', ipca: '0.05', fx_ratio_bps: 50 });

const SCALE = 1000000n;
const size = (value) => (value < 0n ? -value : value);
const units = (text) => {
  const match = /^(-?)(\d{1,12})(?:\.(\d{1,10}))?$/.exec(String(text ?? ''));
  if (!match) return null;
  const value = BigInt(match[2]) * SCALE + BigInt((match[3] ?? '').padEnd(6, '0').slice(0, 6));
  return match[1] ? -value : value;
};
const cents = (text) => {
  const match = /^(-?)(\d{1,16})(?:\.(\d{1,2}))?$/.exec(String(text ?? ''));
  if (!match) return null;
  const value = BigInt(match[2]) * 100n + BigInt((match[3] ?? '').padEnd(2, '0'));
  return match[1] ? -value : value;
};
const money = (value) => `${value < 0n ? '-' : ''}${size(value) / 100n}.${String(size(value) % 100n).padStart(2, '0')}`;
const decimal = (value) => `${value < 0n ? '-' : ''}${size(value) / SCALE}.${String(size(value) % SCALE).padStart(6, '0').slice(0, 4)}`;

/**
 * A hipótese gravada na missão: taxa de partida, taxa suposta e de onde ela veio. `null` quando o plano não guarda as duas.
 *   shock: choque declarado por uma pessoa; policy: mudança capturada pelo monitoramento; change: acontecimento publicado.
 */
export function missionAssumption(mission) {
  const indicator = missionIndicator(mission), facts = mission?.plan?.facts ?? {};
  if (!indicator) return null;
  const complete = (row) => (units(row.from.value) === null || units(row.to.value) === null ? null : row);
  if (isIndicatorMission(mission)) {
    const [from, to] = indicator === 'ipca' ? [facts.trailing?.before, facts.trailing?.after] : [facts.before, facts.after];
    if (!from || !to) return null;
    const point = (row) => ({ value: row.value, date: row.date ?? row.through ?? null });
    return complete({ indicator, basis: 'change', event: INDICATOR_EVENT, since: facts.after?.date ?? null, from: point(from), to: point(to) });
  }
  const from = facts.baseline_annual_di_pct, start = facts.baseline_window?.to ?? null;
  if (facts.observed_annual_di_pct) return complete({ indicator, basis: 'policy', since: facts.as_of ?? null, from: { value: from, date: null }, to: { value: facts.observed_annual_di_pct, date: facts.as_of ?? null } });
  const shock = units(mission?.inputs?.shock_pp);
  if (units(from) === null || shock === null) return null;
  return complete({ indicator, basis: 'shock', since: start ?? facts.as_of ?? null, shock_pp: mission.inputs.shock_pp, from: { value: from, date: start }, to: { value: decimal(units(from) + shock), date: null } });
}

const toleranceOf = ({ indicator, to }) => (indicator === 'fx' ? (units(to.value) * BigInt(ESTIMATE_TOLERANCE.fx_ratio_bps)) / 10000n : units(ESTIMATE_TOLERANCE[indicator]));

/** Onde a leitura publicada caiu em relação à hipótese. Por regra declarada; não mede gravidade. */
export function assumptionVerdict(assumption, value) {
  const now = units(value);
  if (!assumption || now === null) return null;
  const from = units(assumption.from.value), to = units(assumption.to.value), tolerance = toleranceOf(assumption);
  if (size(now - to) <= tolerance) return 'as_assumed';
  if (size(now - from) <= tolerance) return 'at_start';
  if ((now > from) !== (to > from)) return 'opposite';
  return size(now - from) > size(to - from) ? 'beyond' : 'partial';
}

/** O valor que a missão mede (parcelas ou saldo) no plano aprovado e numa conta refeita. */
const measured = (basis, result) => (result ? (basis === 'balance' ? result.balance : result.installments) ?? null : null);

/** Repete a conta do plano e troca só a taxa. `approved` e `published` são saídas do mesmo motor, com a dívida do corte. */
function estimateOf(mission, { approved, published, unavailable }) {
  const plan = mission.plan?.estimates ?? {}, basis = plan.measured_in === 'balance' ? 'balance' : 'installments';
  const stated = cents(basis === 'balance' ? plan.delta_balance : plan.delta_installments);
  const out = { measured_in: basis, approved: stated === null ? null : money(stated), published: null, difference: null, horizon_months: plan.horizon_months ?? null, reason: null };
  if (stated === null) return { ...out, reason: 'plan_without_value' };
  if (unavailable) return { ...out, reason: unavailable };
  if (cents(measured(basis, approved)) !== stated) return { ...out, reason: 'not_reproduced' };
  const again = cents(measured(basis, published));
  if (again === null) return { ...out, reason: 'engine_refused' };
  return { ...out, published: money(again), difference: money(again - stated) };
}

/** Saldo das operações da conta: no corte e agora. Operação sem saldo novo é igual; que saiu da carteira é "encerrada". */
function debtOf(rows, before, after) {
  if (!before || !after) return null;
  const items = rows.map(({ facility_id, name }) => {
    const was = before.get(facility_id) ?? null, is = after.get(facility_id) ?? null;
    const state = !is || is.status !== 'active' ? 'closed' : was?.outstanding == null || is.outstanding == null ? 'unknown' : cents(was.outstanding) === cents(is.outstanding) ? 'same' : 'changed';
    return { facility_id, name: name ?? is?.name ?? was?.name ?? null, currency: is?.currency ?? was?.currency ?? null, before: was?.outstanding ?? null, after: is?.outstanding ?? null, after_date: is?.balance_as_of ?? null, state };
  });
  return { items, changed: items.filter((row) => ['changed', 'closed'].includes(row.state)).length };
}

/** O que foi pago de cada parcela: principal, juros e correção, menos estornos. Componente não informado deixa a parcela sem total. */
function paidFor(payments, due) {
  const rows = payments.filter((row) => row.facility_id === due.facility_id && (row.schedule_due_on ? row.schedule_due_on === due.due_on : String(row.paid_on).slice(0, 7) === due.due_on.slice(0, 7)));
  if (!rows.length) return { status: 'no_payment', amount: null, unverified: 0 };
  let total = 0n, missing = false;
  for (const row of rows) {
    const parts = [row.principal_amount, row.interest_amount], sign = row.entry_kind === 'reversal' ? -1n : 1n;
    if (row.currency !== 'BRL' || parts.some((value) => cents(value) === null)) { missing = true; continue; }
    total += sign * (cents(parts[0]) + cents(parts[1]) + (cents(row.monetary_correction_amount) ?? 0n));
  }
  return { status: missing ? 'incomplete' : 'paid', amount: missing ? null : money(total), unverified: rows.filter((row) => row.verification_status === 'unverified').length };
}

function duesOf({ approved, published }, payments, asOf, today) {
  const again = new Map((published?.dues ?? []).map((row) => [`${row.facility_id}:${row.due_on}`, row.installment]));
  const past = (approved?.dues ?? []).filter((row) => row.due_on > asOf && row.due_on <= today);
  if (!past.length) return { status: 'none_due', items: [] };
  return { status: payments === null ? 'payments_unread' : 'read', items: past.map((row) => ({ facility_id: row.facility_id, name: row.name ?? null, due_on: row.due_on, approved: row.installment, published: again.get(`${row.facility_id}:${row.due_on}`) ?? null,
    ...(payments === null ? { payment: null } : { payment: paidFor(payments, row) }) })) };
}

/**
 * @param {{
 *   mission: object, today: string,
 *   reading: {state:string, value:string|null, date:string|null, readings:number, low?:string, high?:string}|null,  // leitura publicada; null = não lida
 *   runs?: {approved?:object, published?:object, unavailable?:string},                                             // a mesma conta às duas taxas
 *   before?: Map|null, after?: Map|null, payments?: object[]|null }} input
 */
export function missionEstimateCheck({ mission, today, reading, runs = {}, before = null, after = null, payments = null }) {
  const assumption = missionAssumption(mission);
  const base = { methodology: ESTIMATE_CHECK_METHODOLOGY, mission_id: mission.id, as_of: mission.as_of, checked_on: today, never_a_saving: true };
  if (!assumption) return { ...base, status: 'not_applicable', reason: 'no_assumption' };
  const { indicator } = assumption;
  const shown = { ...base, indicator, assumption, tolerance: indicator === 'fx' ? decimal(toleranceOf(assumption)) : ESTIMATE_TOLERANCE[indicator] };
  if (!reading || reading.value === null || reading.value === undefined) return { ...shown, status: 'unavailable', reason: reading ? 'no_reading' : 'reading_failed', observed: null, verdict: null, estimate: estimateOf(mission, { unavailable: 'no_reading' }), debt: debtOf([], before, after), dues: null };
  const waiting = reading.readings === 0;
  const names = (runs.approved?.operations ?? []);
  return {
    ...shown, status: waiting ? 'waiting' : 'compared', reason: waiting ? 'no_new_reading' : null,
    observed: { value: reading.value, date: reading.date, readings: reading.readings, low: reading.low ?? null, high: reading.high ?? null, stale: reading.state === 'stale' },
    verdict: waiting ? null : assumptionVerdict(assumption, reading.value),
    estimate: waiting ? estimateOf(mission, { unavailable: 'no_new_reading' }) : estimateOf(mission, runs),
    debt: debtOf(names, before, after),
    // Só o cenário de CDI traz a parcela inteira às duas taxas; dólar e IPCA trazem a diferença, que não se compara com um pagamento.
    dues: runs.approved?.dues ? duesOf(runs, payments, mission.as_of, today) : null
  };
}

// Estrutura alternativa de uma operação dentro do plano de caixa (ARA-51). Puro.
//
// A pessoa vê o mês apertado, monta em Alternativas outra forma de pagar uma operação e quer saber se isso resolve o mês. As
// condições e as parcelas são as da comparação (debt-alternatives.mjs); o saldo é o do plano (liquidity-position.mjs). Aqui só se
// troca uma coisa pela outra: saem do plano as parcelas de hoje da operação, entram as da alternativa, e o que se paga agora
// (amortização e custo da mudança) sai do caixa no mês do corte.
//
//   * a troca só vale se a estrutura de hoje, refeita pela comparação, for igual às parcelas que o plano já tem: sem isso a
//     diferença mostrada seria dos cálculos, não da mudança;
//   * a taxa do índice é a do plano, igual para toda a dívida; a que a pessoa testou em Alternativas não entra;
//   * cada alternativa é um estudo próprio sobre a mesma base: elas não se somam;
//   * o que vence depois do período fica ao lado do saldo: alongar alivia o período e pode aumentar o que falta pagar.
import { validAlternatives } from './debt-alternatives.mjs';
import { brl } from './economic-impact-copy.mjs';
import { displayPeriod } from './display-period.mjs';

export const STRUCTURE_CASH_METHODOLOGY = 'structure-cash-v1';
/** O limite da leitura, igual na tela, na investigação e no agente. */
export const STRUCTURE_NOTE = 'Hipótese: a mudança vale na data de corte, com as condições que você informou; não é oferta nem recomendação. O índice é o do plano, igual para toda a dívida. Alongar alivia o período e pode aumentar o que falta pagar depois.';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Uma operação e de uma a três alternativas, na mesma forma da comparação de estruturas. */
export const validStructureStudy = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every((key) => ['facility_id', 'alternatives'].includes(key))
  && typeof value.facility_id === 'string' && UUID.test(value.facility_id) && validAlternatives(value.alternatives);

const money = (value) => `${value < 0n ? '-' : ''}${(value < 0n ? -value : value) / 100n}.${String((value < 0n ? -value : value) % 100n).padStart(2, '0')}`;
const paymentsOf = (rows, asOf) => rows.filter((row) => row.on > asOf && row.payment).map((row) => ({ due_on: row.on, principal: BigInt(row.principal), interest: BigInt(row.interest) }));
const amountOf = (flow) => flow.principal + flow.interest;
const total = (flows) => flows.reduce((sum, flow) => sum + amountOf(flow), 0n);

/** As duas contas dão a mesma parcela em cada data depois do corte? */
export function sameSchedule(rows, flows, asOf) {
  const left = new Map();
  for (const flow of flows) if (flow.due_on > asOf && amountOf(flow)) left.set(flow.due_on, (left.get(flow.due_on) ?? 0n) + amountOf(flow));
  for (const flow of paymentsOf(rows, asOf)) { if (left.get(flow.due_on) !== amountOf(flow)) return false; left.delete(flow.due_on); }
  return left.size === 0;
}

/**
 * Um plano por alternativa.
 * @param {{ facility_id:string, operation:string, asOf:string, study:object, part:{channel:string,flows:object[]}, project:Function,
 *   stress?:{study:object,part:{channel:string,flows:object[]},project:Function}|null }} input
 *   `study`: resultado da comparação, com `schedules`; `part`: as parcelas da operação que já estão no plano; `project`: o motor de
 *   liquidez com os canais e as premissas do plano; `stress`: os três sob o estresse declarado
 * @returns {{ok:true,methodology:string,current:object,alternatives:object[]}|{ok:false,reason:string}}
 */
export function structurePlans({ facility_id: facilityId, operation, asOf, study, part, project, stress = null }) {
  const [today, ...schedules] = study.schedules;
  if (!sameSchedule(today, part.flows, asOf) || stress && !sameSchedule(stress.study.schedules[0], stress.part.flows, asOf)) return { ok: false, reason: 'structure_not_reconciled' };
  const month = asOf.slice(0, 7);
  const run = (engine, own, rows, events) => engine({ events, hypothesis: { payments: paymentsOf(rows, asOf), settled: { channel: own.channel, on: asOf, flows: own.flows } } });
  const alternatives = [];
  let last = null;
  const split = (flows) => { const inside = total(flows.filter((flow) => flow.due_on.slice(0, 7) <= last)); return { payments_in_period: money(inside), payments_after_period: money(total(flows) - inside) }; };
  for (const [index, row] of study.alternatives.entries()) {
    const events = Number(row.upfront_brl) ? [{ month, inflow: null, outflow: row.upfront_brl, label: `${row.label}: pago agora` }] : [];
    const plan = run(project, part, schedules[index], events);
    if (!plan.ok) return { ok: false, reason: 'structure_not_reconciled' };
    last = plan.months.at(-1).month;
    const worse = stress ? run(stress.project, stress.part, stress.study.schedules[index + 1], events) : null;
    alternatives.push({ label: row.label, changes: row.changes, balance_after_brl: row.balance_after_brl, upfront: row.upfront_brl, last_payment_on: row.last_payment_on, ...split(paymentsOf(schedules[index], asOf)),
      known_total: plan.known_total, position: plan.position, months: plan.months.map((m) => ({ month: m.month, known_total: m.known_total, balance: m.balance })), ...(worse?.ok ? { stressed: { position: worse.position } } : {}) });
  }
  return { ok: true, methodology: STRUCTURE_CASH_METHODOLOGY, facility_id: facilityId, operation,
    current: { term_months: study.current.term_months, system: study.current.system, rate: study.current.rate, last_payment_on: study.current.last_payment_on, ...split(paymentsOf(today, asOf)) }, alternatives };
}

const lacking = (balance) => brl(balance.replace('-', ''));
/** O que cada alternativa muda no saldo, em uma frase. Sem saldo calculado não há o que dizer. */
export function structureReading(plan) {
  if (!plan.structure || !plan.base) return [];
  const { base } = plan, when = (outcome) => displayPeriod(outcome.lowest.month), end = displayPeriod(plan.months.at(-1).month);
  const read = ({ label, outcome: seen }) => {
    const name = `Com “${label}”`;
    if (seen.first_negative_month) return base.first_negative_month
      ? `${name}, o saldo ainda fica abaixo de zero: no pior mês, ${when(seen)}, faltam ${lacking(seen.lowest.balance)}. Hoje faltam ${lacking(base.lowest.balance)} em ${when(base)}.`
      : `${name}, o saldo passa a ficar abaixo de zero em ${displayPeriod(seen.first_negative_month)}, o que não acontece com a estrutura de hoje.`;
    if (seen.below_minimum) return base.first_negative_month ? `${name}, o saldo deixa de ficar abaixo de zero, mas ainda fica ${brl(seen.below_minimum)} abaixo do mínimo em ${when(seen)}.`
      : base.below_minimum ? `${name}, o saldo ainda fica ${brl(seen.below_minimum)} abaixo do mínimo em ${when(seen)}. Hoje fica ${brl(base.below_minimum)} abaixo em ${when(base)}.`
        : `${name}, o saldo passa a ficar ${brl(seen.below_minimum)} abaixo do mínimo em ${when(seen)}, o que não acontece com a estrutura de hoje.`;
    const low = `o menor saldo é ${brl(seen.lowest.balance)}, em ${when(seen)}`;
    if (base.first_negative_month) return `${name}, o saldo deixa de ficar abaixo de zero até ${end}: ${low}.`;
    if (base.below_minimum) return `${name}, o mínimo é mantido até ${end}: ${low}.`;
    return `${name}, ${low}. Hoje é ${brl(base.lowest.balance)}, em ${when(base)}.`;
  };
  // O que só acontece sob o estresse declarado é dito na mesma frase; o que já acontece sem ele não se repete.
  const worse = ({ outcome: seen, stressed: moved }) => (!moved || seen.first_negative_month ? '' : moved.first_negative_month ? ` Com ${plan.stressed.label}, fica abaixo de zero em ${displayPeriod(moved.first_negative_month)}.`
    : moved.below_minimum && !seen.below_minimum ? ` Com ${plan.stressed.label}, fica abaixo do mínimo em ${displayPeriod(moved.first_month_below_minimum)}.` : '');
  const after = (row) => (row.payments_after_period === plan.structure.current.payments_after_period ? '' : ` Depois de ${end} a operação ainda paga ${brl(row.payments_after_period)}; hoje, ${brl(plan.structure.current.payments_after_period)}.`);
  return plan.structure.alternatives.map((row) => `${read(row)}${worse(row)}${after(row)}`);
}

/** Estruturas de um cenário guardado (`restructure.*`) de volta ao estudo, com os números como números. */
export function structureFrom(values = {}) {
  const id = values['restructure.facility_id'];
  if (!id) return null;
  const alternatives = [];
  for (const [key, value] of Object.entries(values)) {
    const match = key.match(/^restructure\.alternatives\.(\d+)\.(\w+)$/);
    if (match) (alternatives[Number(match[1])] ??= {})[match[2]] = ['prepayment_brl', 'cost_brl', 'term_months'].includes(match[2]) ? Number(value) : value;
  }
  const study = { facility_id: id, alternatives: alternatives.filter(Boolean) };
  return validStructureStudy(study) ? study : null;
}

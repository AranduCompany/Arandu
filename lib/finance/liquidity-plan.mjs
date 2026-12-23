// Plano de liquidez (ARA-51): o resultado do motor (liquidity-position.mjs) organizado para a tela, e as premissas digitadas
// organizadas para o motor. Não calcula serviço nem saldo: só escolhe, soma o que falta para o mínimo e valida o que a pessoa escreveu.
import { buildArgs } from './economic-investigation-params.mjs';
import { moneyInput } from './money-input.mjs';
import { LIQUIDITY_EVENTS_MAX } from './liquidity-position.mjs';
import { pluralText } from './display-text.mjs';

const cents = (text) => { const negative = String(text).startsWith('-'); const [whole, fraction = ''] = String(text).replace('-', '').split('.'); const value = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')); return negative ? -value : value; };
const money = (value) => `${value < 0n ? '-' : ''}${(value < 0n ? -value : value) / 100n}.${String((value < 0n ? -value : value) % 100n).padStart(2, '0')}`;
/** Quanto o menor saldo fica abaixo do caixa mínimo; null quando não fica ou quando não há mínimo. */
const belowMinimum = (position) => {
  if (!position?.lowest || position.minimum_cash === null || position.minimum_cash === undefined) return null;
  const gap = cents(position.minimum_cash) - cents(position.lowest.balance);
  return gap > 0n ? money(gap) : null;
};
const outcome = (position) => (position?.status === 'computed_from_declared_premises'
  ? { lowest: position.lowest, closing: position.closing, first_negative_month: position.first_negative_month, first_month_below_minimum: position.first_month_below_minimum, below_minimum: belowMinimum(position) } : null);

/** @param {object} data resultado de `project_liquidity_position` */
export function liquidityPlan(data) {
  if (!Array.isArray(data?.months)) return { status: data?.status ?? 'unavailable', months: [] };
  const base = outcome(data.position), stressed = data.scenario ? outcome(data.scenario.position) : null;
  // Propostas em estudo, na ordem escolhida pela pessoa. As que não calculam ficam fora das colunas, com o motivo.
  const studied = (data.funding?.proposals ?? []).filter((row) => row.status === 'calculated');
  const due = data.months.filter((row) => row.known_total !== null);
  const peak = due.reduce((top, row) => (top === null || cents(row.known_total) > cents(top.known_total) ? row : top), null);
  return {
    status: base ? 'computed' : 'calendar', as_of: data.as_of, horizon_months: data.horizon_months, known_total: data.known_total,
    peak: peak && cents(peak.known_total) > 0n ? { month: peak.month, amount: peak.known_total } : null,
    opening_cash: base ? data.position.opening_cash : null, minimum_cash: base ? data.position.minimum_cash : null, base,
    stressed: stressed ? { cdi_shock_pp: data.scenario.cdi_shock_pp, ...stressed } : null,
    funding: data.funding ? { received_on: data.funding.received_on, settles: data.funding.settles,
      proposals: studied.map(({ months: _months, position, ...row }) => ({ ...row, outcome: outcome(position) })), refused: data.funding.proposals.filter((row) => row.status !== 'calculated') } : null,
    missing: base ? [] : data.position.reasons ?? [],
    months: data.months.map((row, index) => ({
      month: row.month, principal: row.principal, interest: row.interest, due: row.known_total, complete: row.complete, balance: row.balance,
      // A entrada mensal vale a partir do mês seguinte ao corte: o caixa declarado já contém o que entrou até a data.
      inflow: base ? index ? data.position.monthly_inflow : null : null,
      event_in: row.event_in ?? null, event_out: row.event_out ?? null, events: (data.events ?? []).filter((event) => event.month === row.month).map((event) => event.label),
      ...(data.scenario ? { stressed_due: data.scenario.months[index]?.known_total ?? null, stressed_balance: data.scenario.months[index]?.balance ?? null } : {}),
      ...(data.funding ? { proposals: studied.map(({ months }) => ({ due: months[index]?.known_total ?? null, balance: months[index]?.balance ?? null })) } : {})
    })),
    coverage: { without_interest: data.coverage?.without_interest ?? [], interest_declared: data.coverage?.interest_declared_by_person ?? false, not_covered: data.coverage?.not_covered ?? [],
      other_currency: data.coverage?.other_currency ?? [], due_by_cutoff: data.coverage?.due_by_cutoff ?? 0 }
  };
}

/** Meses do período, do mês do corte em diante: as opções de um recebimento ou gasto. */
export const planMonths = (asOf, count) => Array.from({ length: count }, (_, index) => new Date(Date.UTC(Number(asOf.slice(0, 4)), Number(asOf.slice(5, 7)) - 1 + index, 1)).toISOString().slice(0, 7));

/**
 * Premissas digitadas → argumentos do motor, ou a lista de erros em texto.
 * @param {Record<string,string>} values campos do formulário
 * @param {{month:string,label:string,direction:'in'|'out',amount:string}[]} rows recebimentos e gastos; linha toda vazia é ignorada
 * @param {{ids:string[],received_on:string,facility_id:string,amount:string}|null} study propostas em estudo; sem proposta escolhida, nada é enviado
 */
export function planArgs(values, rows = [], study = null) {
  const built = buildArgs('project_liquidity_position', values);
  const errors = [...(built.errors ?? [])];
  const events = [];
  const filled = rows.filter((row) => String(row.label ?? '').trim() || String(row.amount ?? '').trim());
  if (filled.length > LIQUIDITY_EVENTS_MAX) errors.push(`No máximo ${LIQUIDITY_EVENTS_MAX} recebimentos e gastos.`);
  for (const [index, row] of filled.entries()) {
    const label = String(row.label ?? '').trim().replace(/[<>]/g, ''), amount = moneyInput(row.amount);
    const where = label ? `“${label}”` : `Recebimento ou gasto ${index + 1}`;
    if (label.length < 3) errors.push(`${where}: descreva com ao menos 3 letras.`);
    if (!row.month) errors.push(`${where}: escolha o mês.`);
    if (!(Number.isFinite(amount) && amount >= 0.01)) errors.push(`${where}: informe um valor maior que zero.`);
    events.push({ month: row.month, label: label.slice(0, 120), [row.direction === 'in' ? 'inflow_brl' : 'outflow_brl']: Math.round(amount * 100) / 100 });
  }
  let funding = null;
  if (study?.ids.length) {
    funding = { proposal_ids: study.ids, received_on: study.received_on };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(study.received_on ?? '')) errors.push('Propostas: informe quando o crédito entra.');
    else if (Number(study.received_on.slice(8)) > 28) errors.push('Propostas: escolha um dia de 1 a 28 para o crédito; as parcelas vencem no mesmo dia.');
    if (study.facility_id) {
      const amount = moneyInput(study.amount);
      if (!(Number.isFinite(amount) && amount >= 0.01)) errors.push('Propostas: informe o valor para quitar a operação.');
      funding.settles = { facility_id: study.facility_id, amount_brl: Math.round(amount * 100) / 100 };
    }
  }
  return errors.length ? { errors } : { args: { ...built.args, ...(events.length ? { events } : {}), ...(funding ? { funding } : {}) } };
}

/** Propostas em estudo de um cenário guardado (`funding.*`) de volta ao formulário. */
export const studyFrom = (values = {}) => (values['funding.proposal_ids'] ? { ids: values['funding.proposal_ids'].split('; '), received_on: values['funding.received_on'] ?? '',
  facility_id: values['funding.settles.facility_id'] ?? '', amount: values['funding.settles.amount_brl'] ?? '' } : null);

/** Linhas de recebimentos e gastos de um cenário guardado (`events.0.month` …) de volta ao formulário. */
export function eventRows(values = {}) {
  const rows = [];
  for (const [key, value] of Object.entries(values)) {
    const match = key.match(/^events\.(\d+)\.(month|label|inflow_brl|outflow_brl)$/);
    if (!match) continue;
    const row = (rows[Number(match[1])] ??= { month: '', label: '', direction: 'out', amount: '' });
    if (match[2] === 'month' || match[2] === 'label') row[match[2]] = value;
    else { row.direction = match[2] === 'inflow_brl' ? 'in' : 'out'; row.amount = value; }
  }
  return rows.filter(Boolean);
}

/** O que falta para haver saldo, dito como tarefa. Motivo desconhecido passa com o plural acertado. */
export function missingText(reason, coverage = {}) {
  if (reason.startsWith('caixa disponível não declarado')) return 'o caixa na data de corte, com a fonte';
  if (reason.startsWith('entradas não declaradas')) return 'a entrada líquida por mês, com a fonte';
  if (reason.startsWith('cobertura de saídas não declarada')) return 'quem conferiu que não há outra saída no período';
  if (reason.startsWith('compromissos incompletos')) return `os juros por mês de ${coverage.without_interest?.length ? coverage.without_interest.join(', ') : 'operações sem cálculo'}`;
  if (/sem cronograma nem cálculo de serviço$/.test(reason) && coverage.not_covered?.length) return `cronograma ou condições de ${coverage.not_covered.join(', ')}`;
  return pluralText(reason);
}

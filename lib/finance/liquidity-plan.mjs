// Plano de liquidez (ARA-51): o resultado do motor (liquidity-position.mjs) organizado para a tela, e as premissas digitadas
// organizadas para o motor. Não calcula serviço nem saldo: só escolhe, soma o que falta para o mínimo e valida o que a pessoa escreveu.
import { buildArgs } from './economic-investigation-params.mjs';
import { moneyInput } from './money-input.mjs';
import { LIQUIDITY_EVENTS_MAX } from './liquidity-position.mjs';
import { pluralText } from './display-text.mjs';
import { LADDER_REASON, leftKind } from './maturity-only.mjs';
import { brl } from './economic-impact-copy.mjs';
import { equalMonths } from './liquidity-month-dues.mjs';
import { displayPeriod } from './display-period.mjs';
import { stressText, validInflowDrop } from './liquidity-stress.mjs';

const cents = (text) => { const negative = String(text).startsWith('-'); const [whole, fraction = ''] = String(text).replace('-', '').split('.'); const value = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')); return negative ? -value : value; };
const money = (value) => `${value < 0n ? '-' : ''}${(value < 0n ? -value : value) / 100n}.${String((value < 0n ? -value : value) % 100n).padStart(2, '0')}`;
/** Quanto o menor saldo fica abaixo do caixa mínimo; null quando não fica ou quando não há mínimo. */
const belowMinimum = (position) => {
  if (!position?.lowest || position.minimum_cash === null || position.minimum_cash === undefined) return null;
  const gap = cents(position.minimum_cash) - cents(position.lowest.balance);
  return gap > 0n ? money(gap) : null;
};
const outcome = (position) => (position?.status === 'computed_from_declared_premises'
  ? { lowest: position.lowest, closing: position.closing, first_negative_month: position.first_negative_month, first_month_below_minimum: position.first_month_below_minimum, below_minimum: belowMinimum(position), margin: position.inflow_margin ?? null } : null);

/** @param {object} data resultado de `project_liquidity_position` */
export function liquidityPlan(data) {
  if (!Array.isArray(data?.months)) return { status: data?.status ?? 'unavailable', months: [] };
  const base = outcome(data.position), stressed = data.scenario ? outcome(data.scenario.position) : null;
  // Propostas em estudo, na ordem escolhida pela pessoa. As que não calculam ficam fora das colunas, com o motivo.
  const studied = (data.funding?.proposals ?? []).filter((row) => row.status === 'calculated');
  // Instituições em estudo de perda, na ordem escolhida; cada uma em separado.
  const without = (data.line_loss?.institutions ?? []).filter((row) => row.status === 'calculated');
  // A perda com cada proposta no lugar, na mesma ordem das propostas. Só existe com uma instituição em estudo.
  const swaps = without.length === 1 ? studied.filter((row) => row.with_loss).map((row) => ({ proposal_id: row.proposal_id, rfq_id: row.rfq_id, label: row.label, terms_text: row.terms_text, gross: row.gross, fees: row.fees, payments_after_period: row.payments_after_period, ...row.with_loss })) : [];
  const replaced = swaps.filter((row) => row.status === 'calculated');
  const shapes = data.structure?.alternatives ?? [];
  const due = data.months.filter((row) => row.known_total !== null);
  const peak = due.reduce((top, row) => (top === null || cents(row.known_total) > cents(top.known_total) ? row : top), null);
  return {
    status: base ? 'computed' : 'calendar', as_of: data.as_of, horizon_months: data.horizon_months, known_total: data.known_total,
    peak: peak && cents(peak.known_total) > 0n ? { month: peak.month, amount: peak.known_total, same: equalMonths(due, peak.month) } : null,
    opening_cash: base ? data.position.opening_cash : null, minimum_cash: base ? data.position.minimum_cash : null, base,
    stressed: stressed ? { label: stressText(data.scenario), ...stressed } : null,
    funding: data.funding ? { received_on: data.funding.received_on, settles: data.funding.settles, ...(data.funding.rates_text ? { rates_text: data.funding.rates_text } : {}),
      proposals: studied.map(({ months: _months, position, with_loss: _swap, stressed: moved, ...row }) => ({ ...row, outcome: outcome(position), stressed: moved ? outcome(moved.position) : null })), refused: data.funding.proposals.filter((row) => row.status !== 'calculated') } : null,
    loss: data.line_loss ? { month: data.line_loss.month, on: data.line_loss.on,
      institutions: without.map(({ months: _months, position, stressed: moved, ...row }) => ({ ...row, outcome: outcome(position), stressed: moved ? outcome(moved.position) : null })), refused: data.line_loss.institutions.filter((row) => row.status !== 'calculated'),
      ...(swaps.length ? { received_on: data.funding.received_on, proposals: replaced.map(({ months: _months, position, stressed: moved, ...row }) => ({ ...row, outcome: outcome(position), stressed: moved ? outcome(moved.position) : null })), proposals_refused: swaps.filter((row) => row.status !== 'calculated').map(({ label, reason_text }) => ({ label, reason_text })) } : {}) } : null,
    // Outra forma de pagar uma operação, uma linha por alternativa e na ordem em que a pessoa as montou.
    structure: data.structure ? { ...data.structure, alternatives: shapes.map(({ months: _months, position, stressed: moved, ...row }) => ({ ...row, outcome: outcome(position), stressed: moved ? outcome(moved.position) : null })) } : null,
    missing: base ? [] : data.position.reasons ?? [], tight_months: data.tight_months ?? [],
    months: data.months.map((row, index) => ({
      month: row.month, principal: row.principal, interest: row.interest, due: row.known_total, complete: row.complete, balance: row.balance,
      // A entrada mensal vale a partir do mês seguinte ao corte: o caixa declarado já contém o que entrou até a data.
      inflow: base ? index ? data.position.monthly_inflow : null : null,
      event_in: row.event_in ?? null, event_out: row.event_out ?? null, events: (data.events ?? []).filter((event) => event.month === row.month).map((event) => event.label),
      ...(data.scenario ? { stressed_due: data.scenario.months[index]?.known_total ?? null, stressed_balance: data.scenario.months[index]?.balance ?? null } : {}),
      ...(data.funding ? { proposals: studied.map(({ months }) => ({ due: months[index]?.known_total ?? null, balance: months[index]?.balance ?? null })) } : {}),
      ...(data.line_loss ? { without: without.map(({ months }) => ({ due: months[index]?.known_total ?? null, balance: months[index]?.balance ?? null })) } : {}),
      ...(shapes.length ? { restructured: shapes.map(({ months }) => ({ due: months[index]?.known_total ?? null, balance: months[index]?.balance ?? null })) } : {}),
      ...(replaced.length ? { replaced: replaced.map(({ months }) => ({ due: months[index]?.known_total ?? null, balance: months[index]?.balance ?? null })) } : {})
    })),
    coverage: { without_interest: data.coverage?.without_interest ?? [], interest_declared: data.coverage?.interest_declared_by_person ?? false, not_covered: data.coverage?.not_covered ?? [],
      // Plano guardado antes do motivo por operação: vale só o nome.
      not_covered_detail: data.coverage?.not_covered_detail ?? (data.coverage?.not_covered ?? []).map((operation) => ({ facility_id: null, operation, reason_text: null })),
      not_started: data.coverage?.not_started ?? [], other_currency: data.coverage?.other_currency ?? [], due_by_cutoff: data.coverage?.due_by_cutoff ?? 0, fixed_rate: data.coverage?.fixed_rate ?? null, interest_gaps: data.coverage?.interest_gaps ?? [] }
  };
}

/** O que a perda de cada instituição muda no saldo, em uma frase. Sem saldo calculado não há o que dizer. */
export function lossReading(plan) {
  if (!plan.loss || !plan.base) return [];
  const swaps = plan.loss.proposals ?? [], [lost] = plan.loss.institutions;
  // O que só acontece sob o estresse declarado é dito na mesma frase; o que já acontece sem ele não se repete.
  const worse = (seen, moved) => (!moved || seen.first_negative_month ? '' : moved.first_negative_month ? ` Com ${plan.stressed.label}, fica abaixo de zero em ${displayPeriod(moved.first_negative_month)}.`
    : moved.below_minimum && !seen.below_minimum ? ` Com ${plan.stressed.label}, fica abaixo do mínimo em ${displayPeriod(moved.first_month_below_minimum)}.` : '');
  const read = (name, seen, moved, { note = '', base = plan.base, paid = 'o caixa paga a cobrança' } = {}) => {
    const low = seen.lowest;
    // O que a perda antecipa ou agrava não é o mesmo que o que ela causa.
    const already = (month) => (month ? ` Com a dívida mantida, isso já aconteceria em ${displayPeriod(month)}.` : '');
    if (seen.first_negative_month) {
      return `${name}, o saldo fica abaixo de zero em ${displayPeriod(seen.first_negative_month)}. No pior mês, ${displayPeriod(low.month)}, faltam ${brl(low.balance.replace('-', ''))}.${note}${already(base.first_negative_month)}`;
    }
    if (seen.below_minimum) return `${name}, ${paid}, mas fica ${brl(seen.below_minimum)} abaixo do mínimo em ${displayPeriod(low.month)}.${note}${already(base.first_month_below_minimum)}${worse(seen, moved)}`;
    return `${name}, ${paid}: o menor saldo é ${brl(low.balance)}, em ${displayPeriod(low.month)}.${note}${worse(seen, moved)}`;
  };
  // Tarifa não informada não é zero: o saldo com a proposta sai maior do que seria. O que já aconteceria sem perda é dito uma vez, na primeira frase.
  return [...plan.loss.institutions.map((row) => read(`Sem ${row.institution}`, row.outcome, row.stressed)),
    ...swaps.map((row) => read(`Sem ${lost.institution} e com o crédito de ${row.label}`, row.outcome, row.stressed, { base: {}, ...(Number(row.called) ? {} : { paid: 'não sobra dívida a cobrar' }), note: row.fees === null ? ' As tarifas da proposta não foram informadas e ficam fora.' : '' }))];
}

/** Meses do período, do mês do corte em diante: as opções de um recebimento ou gasto. */
export const planMonths = (asOf, count) => Array.from({ length: count }, (_, index) => new Date(Date.UTC(Number(asOf.slice(0, 4)), Number(asOf.slice(5, 7)) - 1 + index, 1)).toISOString().slice(0, 7));

/**
 * Premissas digitadas → argumentos do motor, ou a lista de erros em texto.
 * @param {Record<string,string>} values campos do formulário
 * @param {{month:string,label:string,direction:'in'|'out',amount:string}[]} rows recebimentos e gastos; linha toda vazia é ignorada
 * @param {{ids:string[],received_on:string,facility_id:string,amount:string}|null} study propostas em estudo; sem proposta escolhida, nada é enviado
 * @param {{institutions:string[],month:string}|null} loss instituições em estudo de perda; sem escolha, nada é enviado
 * @param {{facility_id:string,alternatives:object[]}|null} structure estruturas vindas de Alternativas, já conferidas lá
 */
export function planArgs(values, rows = [], study = null, loss = null, structure = null) {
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
  const drop = built.args?.inflow_drop_pct;
  if (drop !== undefined && !validInflowDrop(drop)) errors.push('Queda das entradas: use um percentual de 0,01 a 100.');
  if (drop !== undefined && !built.args.inflow_monthly_brl) errors.push('Queda das entradas: informe também a entrada líquida por mês.');
  const lineLoss = loss?.institutions.length ? { month: loss.month, institutions: loss.institutions } : null;
  if (lineLoss && !loss.month) errors.push('Perda de instituição: escolha o mês.');
  if (lineLoss && funding && lineLoss.institutions.length > 1) errors.push('Com propostas marcadas, estude a perda de uma instituição por vez.');
  if (structure && (funding || lineLoss)) errors.push('Estrutura em estudo: tire-a do plano ou desmarque as propostas e a perda de instituição. Uma pergunta por vez.');
  return errors.length ? { errors } : { args: { ...built.args, ...(events.length ? { events } : {}), ...(funding ? { funding } : {}), ...(lineLoss ? { line_loss: lineLoss } : {}), ...(structure ? { restructure: { facility_id: structure.facility_id, alternatives: structure.alternatives } } : {}) } };
}

/** Propostas em estudo de um cenário guardado (`funding.*`) de volta ao formulário. */
export const studyFrom = (values = {}) => (values['funding.proposal_ids'] ? { ids: values['funding.proposal_ids'].split('; '), received_on: values['funding.received_on'] ?? '',
  facility_id: values['funding.settles.facility_id'] ?? '', amount: values['funding.settles.amount_brl'] ?? '' } : null);

/** Perda de instituição de um cenário guardado (`line_loss.*`) de volta ao formulário. */
export function lossFrom(values = {}) {
  const institutions = Object.keys(values).filter((key) => /^line_loss\.institutions\.\d+$/.test(key)).sort().map((key) => values[key]);
  return institutions.length ? { institutions, month: values['line_loss.month'] ?? '' } : null;
}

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

/** O que falta para haver saldo, uma tarefa por item: o registro que não confere tem linha própria. */
export const missingTasks = (reason, coverage = {}) => [missingText(reason, coverage)].flat();

/** Texto de um motivo; lista quando ele reúne mais de uma operação. Motivo desconhecido passa com o plural acertado. */
function missingText(reason, coverage = {}) {
  if (reason.startsWith('nenhum compromisso em reais')) return 'uma dívida em reais com parcela neste período';
  if (reason.startsWith('caixa disponível não declarado')) return 'o caixa na data de corte, com a fonte';
  if (reason.startsWith('entradas não declaradas')) return 'a entrada líquida por mês, com a fonte';
  if (reason.startsWith('cobertura de saídas não declarada')) return 'quem conferiu que não há outra saída no período';
  // Prefixada com taxa e cronograma pede uma escolha; as outras pedem o valor.
  const waiting = coverage.fixed_rate?.basis === null ? coverage.fixed_rate.operations.map((row) => row.operation) : [];
  const gaps = coverage.interest_gaps ?? [], of = (test) => gaps.filter(test).map((row) => row.operation), unread = ['CDI', 'IPCA'].map((indicator) => [indicator, of((row) => row.reason === 'not_read' && row.indicator === indicator)]).filter(([, list]) => list.length);
  const incomplete = of((row) => row.reason === 'incomplete'), unrated = of((row) => row.reason === 'rate_missing'), short = of((row) => row.reason === 'schedule_short');
  if (reason.startsWith('compromissos incompletos') && (waiting.length || gaps.length)) {
    const said = new Set([...waiting, ...of(() => true)]), rest = (coverage.without_interest ?? []).filter((name) => !said.has(name));
    return [waiting.length ? `como contar os juros de ${waiting.join(', ')}` : null, ...unread.map(([indicator, list]) => `os juros por mês de ${list.join(', ')}: sem leitura completa do ${indicator} do Banco Central nesta data de corte`),
      rest.length ? `os juros por mês de ${rest.join(', ')}` : null, incomplete.length ? `completar o contrato de ${incomplete.join(', ')}, ou informar os juros por mês` : null,
      unrated.length ? `registrar a taxa de ${unrated.join(', ')}, ou informar os juros por mês` : null,
      short.length ? `completar o cronograma de ${short.join(', ')} até fechar com o saldo, ou informar os juros por mês` : null].filter(Boolean);
  }
  if (reason.startsWith('compromissos incompletos')) return `os juros por mês de ${coverage.without_interest?.length ? coverage.without_interest.join(', ') : 'operações sem cálculo'}`;
  if (/sem cronograma nem cálculo de serviço$/.test(reason) && coverage.not_covered?.length) {
    // Registro que existe e não confere pede correção; registro que não existe pede cadastro. São tarefas diferentes.
    const rows = coverage.not_covered_detail ?? [], stale = rows.filter((row) => leftKind(row.reason_text) === 'stale'), broken = rows.filter((row) => row.reason_text && !stale.includes(row)), absent = rows.length ? rows.filter((row) => !row.reason_text).map((row) => row.operation) : coverage.not_covered;
    // Saldo anterior a uma parcela vencida se resolve de uma vez, para todas: uma tarefa só.
    const since = [['payments_since_balance_unknown', 'há parcelas vencidas depois do último saldo'], ['payment_on_balance_date_unknown', 'há parcela na data do saldo, e não se sabe se ela já foi paga']]
      .map(([code, why]) => [stale.filter((row) => row.reason_text === LADDER_REASON[code]).map((row) => row.operation), why]).filter(([names]) => names.length);
    return [...since.map(([names, why]) => `atualizar o saldo de ${names.join(', ')}: ${why}`), absent.length ? `cronograma ou condições de ${absent.join(', ')}` : null, ...broken.map((row) => `${row.reason_text.startsWith('falta') ? 'completar' : 'corrigir'} o registro de ${row.operation}: ${row.reason_text}`)].filter(Boolean);
  }
  return pluralText(reason);
}

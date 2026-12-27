// Saldo × pagamentos × cronograma (ARA-34): do saldo anterior, tirado o principal pago no período, chega-se ao saldo novo?
//
// Função pura. A conta é uma só: esperado = saldo anterior − principal lançado; diferença = saldo novo − esperado. O cronograma é a
// terceira ponta: diz se o saldo acompanha as parcelas previstas quando não acompanha os lançamentos.
// Regras:
//   * só entram dois saldos da mesma operação, com valor informado; de cada data vale o registro mais novo, e dois valores
//     gravados no mesmo instante são conflito, nunca escolha;
//   * pagamento estornado ou rejeitado não entra; o que ainda não foi conferido entra e é contado;
//   * pagamento no próprio dia de um dos saldos pode ou não já estar nele: se a conta só fecha de um dos jeitos, isso é dito;
//   * linha rotativa fica fora: uso e devolução não são lançados como pagamento de principal;
//   * liberação, juros e correção incorporados não são registrados: a diferença é mostrada, a causa não é afirmada;
//   * operação encerrada entra só pelo período da quitação, por um ano: é o pagamento que mais falta lançar;
//   * moedas nunca são somadas; nada aqui é erro do banco, cobrança indevida ou valor recuperado.
export const BALANCE_RECONCILIATION_METHODOLOGY = 'balance-reconciliation-v1';
export const REVOLVING_KINDS = Object.freeze(['revolving_credit', 'overdraft', 'guarantee_line', 'receivables_line']);

/** Quitação mais antiga que um ano já não pede lançamento. O ano anterior a um bissexto não tem 29 de fevereiro. */
export const settledSince = (today) => `${Number(today.slice(0, 4)) - 1}${today.slice(4).replace('-02-29', '-02-28')}`;

const MONEY = /^-?\d+(?:\.\d{1,2})?$/;
const cents = (value) => {
  const raw = value === null || value === undefined || value === '' ? null : String(value);
  if (raw === null || !MONEY.test(raw)) return null;
  const [whole, fraction = ''] = raw.replace('-', '').split('.');
  const total = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return raw.startsWith('-') ? -total : total;
};
const text = (value) => { const size = value < 0n ? -value : value; return `${value < 0n ? '-' : ''}${size / 100n}.${String(size % 100n).padStart(2, '0')}`; };
const sum = (values) => values.reduce((total, value) => total + value, 0n);
const monthOf = (day) => day.slice(0, 7);
const groupBy = (rows, key) => { const map = new Map(); for (const row of rows) map.set(row[key], [...(map.get(row[key]) ?? []), row]); return map; };

/** De cada data, o saldo registrado por último. Valores diferentes no mesmo instante são conflito. */
function snapshots(rows, today) {
  const byDay = groupBy(rows.filter((row) => row.as_of <= today && row.outstanding_amount !== null && row.outstanding_amount !== undefined), 'as_of');
  return [...byDay].map(([as_of, day]) => {
    const last = Math.max(...day.map((row) => Date.parse(row.recorded_at)));
    const winners = day.filter((row) => Date.parse(row.recorded_at) === last), values = new Set(winners.map((row) => cents(row.outstanding_amount)));
    return { as_of, cents: values.size === 1 ? [...values][0] : null, conflict: values.size > 1, recorded_at: winners[0].recorded_at, source: winners[0].source ?? null, source_reference: winners[0].source_reference ?? null };
  }).sort((a, b) => a.as_of.localeCompare(b.as_of));
}

/** Lançamentos que valem: sem o estornado, sem o estorno e sem o rejeitado. */
function livePayments(rows) {
  const reversed = new Set(rows.filter((row) => row.entry_kind === 'reversal').map((row) => row.reverses_payment_id));
  return rows.filter((row) => row.entry_kind === 'payment' && !reversed.has(row.id) && row.verification_status !== 'rejected');
}

/** Mês a mês, onde o lançado não é a parcela prevista. A parcela citada no lançamento vale mais que a data do pagamento. */
function monthsApart(payments, installments) {
  const paid = new Map(), due = new Map();
  for (const row of payments) { const month = monthOf(row.schedule_due_on ?? row.paid_on); paid.set(month, (paid.get(month) ?? 0n) + (cents(row.principal_amount) ?? 0n)); }
  for (const row of installments) due.set(monthOf(row.due_on), (due.get(monthOf(row.due_on)) ?? 0n) + (cents(row.principal_amount) ?? 0n));
  return [...new Set([...paid.keys(), ...due.keys()])].sort().filter((month) => (paid.get(month) ?? null) !== (due.get(month) ?? null))
    .map((month) => ({ month, paid: paid.has(month) ? text(paid.get(month)) : null, scheduled: due.has(month) ? text(due.get(month)) : null }));
}

function readingOf({ opening, closing, residual, entries, byschedule }) {
  if (byschedule) return entries ? 'schedule' : 'schedule_without_payment';
  if (closing === opening) return 'unmoved';
  if (closing > opening) return 'rose';
  if (!entries) return 'no_payment';
  return residual > 0n ? 'fell_less' : 'fell_more';
}

function movement(from, to, payments, installments) {
  const side = (snapshot) => ({ as_of: snapshot.as_of, outstanding: snapshot.cents === null ? null : text(snapshot.cents), source: snapshot.source, source_reference: snapshot.source_reference });
  if (from.conflict || to.conflict) return { from: side(from), to: side(to), state: 'conflict' };
  const between = payments.filter((row) => row.paid_on > from.as_of && row.paid_on <= to.as_of);
  const principal = (rows) => sum(rows.map((row) => cents(row.principal_amount) ?? 0n));
  const paid = principal(between), residual = to.cents - (from.cents - paid);
  // Parcela com vencimento no período. Sem nenhuma, o cronograma não diz nada: pode ter sido refeito depois.
  const due = installments?.filter((row) => row.due_on > from.as_of && row.due_on <= to.as_of) ?? null;
  const scheduled = due?.length ? sum(due.map((row) => cents(row.principal_amount) ?? 0n)) : null;
  const byschedule = scheduled !== null && scheduled > 0n && to.cents === from.cents - scheduled;
  const first = payments.filter((row) => row.paid_on === from.as_of), last = between.filter((row) => row.paid_on === to.as_of);
  const day = residual === 0n ? null
    : first.length && residual + principal(first) === 0n ? { on: from.as_of, side: 'from' }
      : last.length && residual - principal(last) === 0n ? { on: to.as_of, side: 'to' } : null;
  const state = residual === 0n || day ? 'closed' : 'open';
  return {
    from: side(from), to: side(to), state, change: text(to.cents - from.cents), expected: text(from.cents - paid), residual: text(residual), assumed_day: day,
    paid: { principal: text(paid), entries: between.length, unverified: between.filter((row) => row.verification_status === 'unverified').length, without_principal: between.filter((row) => cents(row.principal_amount) === null).length },
    scheduled: scheduled === null ? null : { principal: text(scheduled), installments: due.length },
    reading: state === 'open' ? readingOf({ opening: from.cents, closing: to.cents, residual, entries: between.length, byschedule }) : null,
    months: state === 'open' && due?.length && between.length ? monthsApart(between, due) : []
  };
}

/** Dois períodos seguidos que se compensam são defasagem de registro, não diferença. */
function settleTiming(list) {
  return list.map((item, index) => {
    if (item.state !== 'open') return item;
    const mate = [list[index - 1], list[index + 1]].find((other) => other?.state === 'open' && cents(other.residual) === -cents(item.residual));
    return mate ? { ...item, state: 'timing', reading: null, months: [] } : item;
  });
}

/** Na operação encerrada, o principal que a quitação levou e ainda não tem lançamento. Nulo quando a conta fecha ou não é quitação. */
export function missingPayoff(operation) {
  const move = operation?.movements?.find((item) => item.settles), left = move?.state === 'open' ? cents(move.residual) : 0n;
  return left < 0n ? { on: move.to.as_of, principal: text(-left), opening: move.from.outstanding, opening_on: move.from.as_of } : null;
}

/**
 * @param {{today:string, facilities:object[], balances:object[], payments:object[]|null, repayments:object[]|null}} input
 *   `payments` nulo = pagamentos não lidos: nada é conferido. `repayments` nulo = cronograma não lido: a conta segue sem ele.
 */
export function reconcileBalances({ today, facilities, balances, payments, repayments }) {
  const balancesOf = groupBy(balances, 'facility_id'), paymentsOf = groupBy(payments ?? [], 'facility_id'), repaymentsOf = groupBy(repayments ?? [], 'facility_id');
  const operations = [], outside = [];
  for (const facility of facilities) {
    const subject = { facility_id: facility.id, operation: facility.name, contract_id: facility.contract_id ?? null, legal_entity_id: facility.legal_entity_id ?? null, currency: facility.currency };
    const known = snapshots(balancesOf.get(facility.id) ?? [], today);
    const settled = facility.status === 'matured';
    if (settled && !(known.length > 1 && known.at(-1).cents === 0n && known.at(-1).as_of >= settledSince(today))) continue;
    const own = livePayments(paymentsOf.get(facility.id) ?? []);
    const reason = REVOLVING_KINDS.includes(facility.kind) ? 'revolving' : known.length < 2 ? (known.length ? 'single' : 'no_balance')
      : payments === null ? 'unread' : own.some((row) => row.currency !== facility.currency) ? 'currency' : null;
    if (reason) { outside.push({ ...subject, reason, as_of: known.at(-1)?.as_of ?? null }); continue; }
    const rows = repaymentsOf.get(facility.id) ?? [], version = rows.length ? Math.max(...rows.map((row) => Number(row.schedule_version))) : null;
    const installments = repayments === null ? null : rows.filter((row) => Number(row.schedule_version) === version);
    const periods = settleTiming(known.slice(1).map((snapshot, index) => movement(known[index], snapshot, own, installments))).reverse();
    const movements = settled ? [{ ...periods[0], settles: true }] : periods;
    const open = movements.filter((item) => item.state === 'open'), conflict = movements.some((item) => item.state === 'conflict');
    operations.push({ ...subject, state: open.length ? 'open' : conflict ? 'conflict' : 'closed', open: open.length, movements });
  }
  const size = (row) => { const value = cents(row.movements.find((item) => item.state === 'open')?.residual ?? null) ?? 0n; return value < 0n ? -value : value; };
  const order = { open: 0, conflict: 1, closed: 2 };
  operations.sort((a, b) => order[a.state] - order[b.state] || a.currency.localeCompare(b.currency) || (size(b) > size(a) ? 1 : size(b) < size(a) ? -1 : 0) || a.operation.localeCompare(b.operation));
  const count = (state) => operations.filter((row) => row.state === state).length;
  return {
    methodology: BALANCE_RECONCILIATION_METHODOLOGY, as_of: today, payments_read: payments !== null, schedule_read: repayments !== null,
    counts: { compared: operations.length, closed: count('closed'), open: count('open'), conflict: count('conflict') }, operations, outside
  };
}

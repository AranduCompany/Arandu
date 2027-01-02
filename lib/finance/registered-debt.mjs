// Dívida registrada na carteira numa data (ARA-51, ARA-44): o que o Arandu já sabe quando alguém precisa da dívida de um índice.
// Função pura, em centavos inteiros. É referência para quem mede: a definição de dívida é a do contrato, e quem usa o valor é a pessoa.
//
//   * vale o último saldo até a data; saldo registrado depois dela nunca entra no lugar;
//   * operação sem saldo até a data, com parcela ou pagamento depois do saldo, ou com saldo além do prazo de revisão dela aparece pelo
//     nome, com o motivo, e a soma deixa de ser completa. Ausência de saldo nunca vira zero;
//   * operação que só começa depois da data fica fora. Encerrada com saldo zero depois da data ainda era devida nela;
//   * fiança e garantia ficam à parte: nem toda cláusula as conta como dívida;
//   * moedas não são somadas. Dólar só entra em reais com a cotação que a pessoa informa. Cláusula que fala só da dívida em dólar conta
//     só as operações em dólar; a que fala de outra parte da dívida (curto prazo) não é respondida pela soma inteira;
//   * soma de saldos registrados, não consolidação contábil: mútuo entre empresas não é eliminado.
import { debtLimit } from './covenant-proposals.mjs';
import { brDay } from './format.mjs';
import { DEFAULT_REVIEW_DAYS, latestBalances } from './portfolio.mjs';

export const REGISTERED_DEBT_METHODOLOGY = 'registered-debt-v1';
const DAY = 86400000;
const reviewDays = (row) => Number(row.review_after_days) || DEFAULT_REVIEW_DAYS;
const cents = (value) => { const m = /^(\d{1,15})(?:\.(\d{1,2}))?$/.exec(String(value ?? '')); return m ? BigInt(m[1]) * 100n + BigInt((m[2] ?? '').padEnd(2, '0')) : null; };
const money = (value) => { const a = value < 0n ? -value : value; return `${value < 0n ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`; };
const day = (value) => (/^\d{4}-\d{2}-\d{2}/.test(String(value ?? '')) ? String(value).slice(0, 10) : null);
const inForce = (payments) => { const undone = new Set(payments.map((row) => row.reverses_payment_id).filter(Boolean)); return payments.filter((row) => row.entry_kind !== 'reversal' && !undone.has(row.id)); };

/**
 * @param {{ on:string, facilities:object[], balances:object[], repayments?:object[]|null, payments?:object[]|null, repeated?:Map<string,object> }} input
 *   `repeated`: cada operação que parece repetida e a primeira registrada, por id (repeated-records.mjs). Continua na soma, com a dúvida dita.
 *   `balances`: de qualquer data. `repayments` e `payments` nulos = leitura que falhou: não dá para dizer que o saldo ainda valia.
 */
export function registeredDebt({ on, facilities, balances, repayments = [], payments = [], repeated = new Map() }) {
  const until = latestBalances(balances.filter((row) => day(row.as_of) <= on && cents(row.outstanding_amount) !== null)), later = new Map();
  for (const row of balances) if (day(row.as_of) > on && cents(row.outstanding_amount) !== null && !(later.get(row.facility_id)?.as_of <= row.as_of)) later.set(row.facility_id, row);
  const settledAfter = new Set(balances.filter((row) => day(row.as_of) > on && cents(row.outstanding_amount) === 0n).map((row) => row.facility_id));
  const moves = new Map();
  const moved = (id, date) => { if (date && date <= on) moves.set(id, [...(moves.get(id) ?? []), date]); };
  const version = new Map(facilities.map((row) => [row.id, row.schedule_version || 0]));
  for (const row of repayments ?? []) if (row.schedule_version === version.get(row.facility_id)) moved(row.facility_id, day(row.due_on));
  // Pagamento só de juros não muda o principal devido; sem dizer o principal, pode ter mudado.
  for (const row of inForce(payments ?? [])) if (row.principal_amount === null || row.principal_amount === undefined || Number(row.principal_amount) > 0) moved(row.facility_id, day(row.paid_on));

  const operations = [], missing = [], guarantees = [];
  for (const row of facilities) {
    const balance = until.get(row.id) ?? null, first = later.get(row.id) ?? null, starts = day(row.starts_on), ends = day(row.maturity_on), closed = row.status === 'matured';
    if (!['active', 'matured'].includes(row.status) || (!balance && starts && starts > on)) continue;
    // Encerrada: com saldo zero até a data, já estava quitada; sem saldo até ela, só interessa se houve saldo depois ou se o prazo ainda corria.
    if (closed && (balance ? cents(balance.outstanding_amount) === 0n : !first && (!ends || ends <= on))) continue;
    const item = { facility_id: row.id, operation: row.name || 'Operação sem nome', legal_entity_id: row.legal_entity_id ?? null, currency: row.currency ?? null };
    if (row.kind === 'guarantee_line') { if (!balance || cents(balance.outstanding_amount) > 0n) guarantees.push({ ...item, amount: balance ? money(cents(balance.outstanding_amount)) : null }); continue; }
    if (!balance) { missing.push({ ...item, reason: 'no_balance', balance_as_of: null, first_after: first ? day(first.as_of) : null }); continue; }
    const as_of = day(balance.as_of), owed = cents(balance.outstanding_amount), known = { ...item, amount: money(owed), balance_as_of: as_of };
    operations.push(known);
    const after = owed > 0n ? (moves.get(row.id) ?? []).filter((date) => date > as_of).sort()[0] : null;
    if (closed && !settledAfter.has(row.id)) missing.push({ ...known, reason: 'closed' });
    else if (after) missing.push({ ...known, reason: 'moved', moved_on: after });
    else if (owed > 0n && Date.parse(as_of) + reviewDays(row) * DAY < Date.parse(on)) missing.push({ ...known, reason: 'old', review_days: reviewDays(row) });
  }
  // Só há dobra quando os dois registros estão na soma.
  const counted = new Set(operations.map((row) => row.facility_id));
  for (const row of operations) { const first = repeated.get(row.facility_id); if (first && counted.has(first.id)) row.repeats = { facility_id: first.id, operation: first.name || 'Operação sem nome' }; }
  operations.sort((a, b) => (cents(b.amount) > cents(a.amount) ? 1 : cents(b.amount) < cents(a.amount) ? -1 : a.operation.localeCompare(b.operation, 'pt-BR')));
  return { methodology: REGISTERED_DEBT_METHODOLOGY, on, ...summed({ operations, missing, guarantees, movements_read: repayments !== null && payments !== null }) };
}

/** Soma por moeda, de quando são os saldos e se dá para usar o total. */
function summed({ operations, missing, guarantees, movements_read }) {
  const totals = new Map();
  for (const row of operations) { const entry = totals.get(row.currency) ?? { total: 0n, operations: 0 }; totals.set(row.currency, { total: entry.total + cents(row.amount), operations: entry.operations + 1 }); }
  const dates = operations.filter((row) => cents(row.amount) > 0n).map((row) => row.balance_as_of).sort();
  return {
    status: !operations.length && !missing.length ? 'none' : missing.length || !movements_read ? 'partial' : 'complete', movements_read,
    currencies: [...totals].map(([currency, { total, operations: count }]) => ({ currency, total: money(total), operations: count })).sort((a, b) => (b.currency === 'BRL') - (a.currency === 'BRL') || String(a.currency).localeCompare(String(b.currency))),
    operations, missing, guarantees, oldest: dates[0] ?? null, newest: dates.at(-1) ?? null
  };
}

const WHOLE = /^divida(?: (?:total|financeira|consolidada|bruta|liquida))*$/, DOLLAR = /^divida(?: (?:total|financeira|consolidada|bruta|liquida))* em (?:dolar(?:es)?|us\$|usd)$/, FOREIGN = /^divida(?: (?:total|financeira|consolidada|bruta|liquida))* em moeda estrangeira$/;
const plain = (text) => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
/** A parte da dívida que um termo diz: toda ('all'), só a em dólar ('usd'), só a em moeda estrangeira ('foreign') ou outra que o cadastro não separa ('part'). */
function termPart(name) {
  const text = plain(name);
  return WHOLE.test(text) ? 'all' : DOLLAR.test(text) ? 'usd' : FOREIGN.test(text) ? 'foreign' : 'part';
}
const titlePart = (title) => { const text = plain(title); return /(?:curto|longo) prazo/.test(text) ? 'part' : /em (?:dolar|us\$|usd)/.test(text) ? 'usd' : /em moeda estrangeira/.test(text) ? 'foreign' : 'all'; };
/**
 * A dívida que a cláusula limita, ou nulo quando ela não limita dívida. Termo desconhecido é 'part': a soma inteira não o responde. O
 * título também restringe: uma métrica "Dívida / EBITDA" com título "Dívida em dólar" fala só da dívida em dólar.
 * @returns {{net:boolean, part:'all'|'usd'|'foreign'|'part', said:string, entity:string|null}|null} `said`: onde a cláusula diz isso,
 *   para citar; `entity`: de quem é a cláusula, nulo = grupo
 */
export function debtOfClause(facts, title = null, entity = null) {
  const limit = facts && debtLimit(facts, title);
  if (!limit) return null;
  const own = termPart(limit.name), part = own === 'all' ? titlePart(title) : own;
  return { net: limit.net, part, said: own === 'all' && part !== 'all' ? title : limit.name, entity };
}
/** A leitura só com o que a cláusula conta. Operação sem moeda registrada continua: pode ser dela. */
export function registryOf(registry, part) {
  if (!['usd', 'foreign'].includes(part)) return registry;
  const kept = (row) => (part === 'usd' ? [null, 'USD'].includes(row.currency) : row.currency !== 'BRL');
  return { ...registry, ...summed({ operations: registry.operations.filter(kept), missing: registry.missing.filter(kept), guarantees: registry.guarantees.filter(kept), movements_read: registry.movements_read }) };
}

const RATE = /^(\d{1,3})(?:\.(\d{1,6}))?$/;
/**
 * A dívida em reais que a pessoa pode levar ao índice: só com a soma completa, com o dólar pela cotação que ela informa e, na dívida
 * líquida, menos o caixa que ela informa. Recusa com o motivo em vez de entregar um valor parcial.
 * @param {{ registry:object, net:boolean, cash?:string|null, usdRate?:string|null }} input textos decimais com ponto
 */
export function debtForIndex({ registry, net, cash = null, usdRate = null }) {
  if (registry.status !== 'complete') return { ok: false, reason: registry.status === 'none' ? 'no_debt' : 'incomplete' };
  const owed = registry.currencies.filter((row) => cents(row.total) > 0n), foreign = owed.filter((row) => row.currency !== 'BRL');
  if (foreign.some((row) => row.currency !== 'USD')) return { ok: false, reason: 'other_currency' };
  let gross = cents(owed.find((row) => row.currency === 'BRL')?.total ?? '0.00');
  if (foreign.length) {
    const rate = RATE.exec(String(usdRate ?? ''));
    if (!rate || !Number(usdRate)) return { ok: false, reason: 'rate_missing' };
    const scale = 10n ** BigInt((rate[2] ?? '').length), units = BigInt(rate[1] + (rate[2] ?? ''));
    gross += (cents(foreign[0].total) * units * 2n + scale) / (scale * 2n);
  }
  if (!net) return gross > 0n ? { ok: true, gross: money(gross), cash: null, debt: money(gross) } : { ok: false, reason: 'no_debt' };
  const kept = cents(cash);
  if (kept === null) return { ok: false, reason: 'cash_missing' };
  return gross > kept ? { ok: true, gross: money(gross), cash: money(kept), debt: money(gross - kept) } : { ok: false, reason: 'net_not_positive' };
}

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
/** Por que esta operação impede de usar a soma. `many`: a frase vale para mais de uma operação. */
export function missingText(row, on, many = false) {
  if (row.reason === 'no_balance') return `Sem saldo registrado até ${brDay(on)}${row.first_after ? `; o primeiro é de ${brDay(row.first_after)}` : ''}.`;
  if (row.reason === 'moved') return `Saldo de ${brDay(row.balance_as_of)}, com parcela ou pagamento depois dele, em ${brDay(row.moved_on)}.`;
  if (row.reason === 'closed') return many ? `Encerradas sem saldo zero registrado: não dá para dizer se ainda eram devidas em ${brDay(on)}.` : `Encerrada sem saldo zero registrado: não dá para dizer se ainda era devida em ${brDay(on)}.`;
  return `Saldo de ${brDay(row.balance_as_of)}, além dos ${row.review_days} dias de revisão ${many ? 'de cada uma' : 'desta operação'}.`;
}
/** Operações com o mesmo motivo numa linha só, na ordem em que aparecem. @returns {{text:string, rows:object[]}[]} */
export function missingGroups(missing, on) {
  const groups = new Map();
  for (const row of missing) { const text = missingText(row, on); groups.set(text, [...(groups.get(text) ?? []), row]); }
  return [...groups.values()].map((rows) => ({ text: missingText(rows[0], on, rows.length > 1), rows }));
}
/** De quando são os saldos somados. */
export const balanceDatesText = (registry) => (!registry.oldest ? null : registry.oldest === registry.newest ? `Saldos de ${brDay(registry.oldest)}.` : `Saldos de ${brDay(registry.oldest)} a ${brDay(registry.newest)}.`);
/** O que ficou fora da soma sem ser lacuna: garantias e, na cláusula de uma empresa, a dívida do nível do grupo. `clause`: a soma responde a uma cláusula. */
export function outsideTexts(registry, { clause = true } = {}) {
  return [
    registry.guarantees.length ? `Fora da soma: ${count(registry.guarantees.length, 'linha de fiança ou garantia', 'linhas de fiança ou garantia')} (${registry.guarantees.map((row) => row.operation).join(', ')}).${clause ? ' Confira se a cláusula conta garantias como dívida.' : ''}` : null,
    registry.group_level === null ? 'Não foi possível conferir se há dívida no nível do grupo.' : registry.group_level ? `Fora da soma: ${count(registry.group_level, 'operação', 'operações')} no nível do grupo, sem uma empresa específica.` : null,
    registry.scope === 'group' && new Set(registry.operations.map((row) => row.legal_entity_id)).size > 1 ? 'Soma de todas as empresas. Empréstimo entre elas não é descontado.' : null
  ].filter(Boolean);
}
const REFUSED = {
  incomplete: 'Falta saldo de alguma operação.', no_debt: 'Nenhuma dívida registrada nesta data.', other_currency: 'Há dívida em moeda que esta conta não converte.',
  rate_missing: 'Informe quantos reais valia um dólar nessa data.', cash_missing: 'Informe o caixa em reais. Use zero se não houver.', net_not_positive: 'O caixa cobre toda a dívida registrada: sem dívida líquida, não há índice a calcular.'
};
export const refusedText = (reason) => REFUSED[reason] ?? 'Não foi possível usar estes valores.';

import { displayPeriod } from './display-period.mjs';
import { moneyText } from './display-text.mjs';
import { brDay } from './format.mjs';
import { informedTotal, PAYMENT_FIELDS } from './payment-ledger.mjs';

// Parcelas pagas de várias operações de uma vez (ARA-34). A lista parte das parcelas que venceram sem lançamento. O valor do cronograma
// serve de sugestão para o principal, e só vale depois que a pessoa marca a parcela e confere no extrato: vencer não é ser paga.
const blank = (value) => value === undefined || value === null || String(value).trim() === '';
const cents = (value) => Math.round(Number(value) * 100);
const time = (day) => Date.parse(`${day}T00:00:00Z`);
const daysBetween = (from, to) => Math.round((time(to) - time(from)) / 86400000);
/** O banco recusa competência mais de 31 dias depois do pagamento. */
const EARLY_DAYS = 31;
/** Um lançamento feito a poucos dias do vencimento, em outra competência, costuma ser a própria parcela. */
const NEAR_DAYS = 5;
const FAR = 10;
const AMOUNTS = PAYMENT_FIELDS.map(([key]) => key);

/**
 * As parcelas vencidas sem lançamento, por mês, do mais novo ao mais antigo; em cada mês, por instituição, como os extratos chegam.
 * @param {{ facilities: object[], installments: {facility_id:string, month:string, principal:string, due_on:string}[], payments: object[] }} input
 *   `payments`: os lançamentos que valem, dessas operações.
 */
export function installmentsToPay({ facilities, installments, payments = [] }) {
  const byId = new Map(facilities.map((row) => [row.id, row])), own = paymentsOf(payments);
  const rows = installments.filter((row) => byId.has(row.facility_id)).map((row) => ({ facility: byId.get(row.facility_id), month: row.month, due_on: row.due_on, principal: row.principal, recorded: own.get(row.facility_id) ?? [] }))
    .sort((a, b) => b.month.localeCompare(a.month) || String(a.facility.provider_name ?? '').localeCompare(String(b.facility.provider_name ?? ''), 'pt-BR')
      || String(a.due_on).localeCompare(String(b.due_on)) || String(a.facility.name).localeCompare(String(b.facility.name), 'pt-BR'));
  const months = new Map();
  for (const row of rows) months.set(row.month, [...(months.get(row.month) ?? []), row]);
  return [...months].map(([month, list]) => ({ month, rows: list }));
}

/** Lançamentos que valem, por operação, do mais novo ao mais antigo. */
export function paymentsOf(payments) {
  const own = new Map();
  for (const row of payments) own.set(row.facility_id, [...(own.get(row.facility_id) ?? []), row]);
  for (const list of own.values()) list.sort((a, b) => String(b.paid_on).localeCompare(String(a.paid_on)));
  return own;
}

/**
 * Confere o que foi digitado numa parcela, ou num pagamento sem parcela (`due_on` nulo: a competência é o mês em que saiu).
 * @param {{ facility: object, month?: string|null, due_on?: string|null, principal?: string|null, recorded?: object[] }} row
 * @param {Record<string, any>} input `paid_on` e os componentes de PAYMENT_FIELDS; vazio é não informado, nunca zero.
 * @returns {{ errors: Record<string,string>, notes: {tone:'warn'|'info', text:string}[], values: object, competence: string|null, total: string|null }}
 */
export function readPaid(row, input, today) {
  const { facility, due_on: due = null, recorded = [] } = row, errors = {}, notes = [], paid = blank(input.paid_on) ? null : String(input.paid_on);
  const money = (value) => moneyText(Number(value).toFixed(2), facility.currency), warn = (text) => notes.push({ tone: 'warn', text });
  const values = Object.fromEntries(AMOUNTS.map((key) => [key, blank(input[key]) ? null : Number(input[key])]));
  const month = row.month ?? paid?.slice(0, 7) ?? null, competence = month && `${month}-01`;
  if (!paid) errors.paid_on = 'Informe a data do pagamento.';
  else if (paid > today) errors.paid_on = 'A data não pode ser futura.';
  else if (daysBetween(paid, competence) > EARLY_DAYS) errors.paid_on = `Esta data é mais de ${EARLY_DAYS} dias antes do mês da parcela. Confira o ano.`;
  const known = AMOUNTS.filter((key) => values[key] !== null), total = informedTotal(known.map((key) => values[key].toFixed(2)));
  if (!known.length) errors.principal_amount = 'Informe ao menos um valor pago.';
  else if (Number(total) === 0) errors.principal_amount = 'O total informado é zero. Se nada saiu, desmarque.';
  if (Object.keys(errors).length) return { errors, notes, values, competence, total };

  if (due) {
    const gap = values.principal_amount === null ? null : cents(values.principal_amount) - cents(row.principal);
    if (gap === null) warn('Sem o principal, a parcela continua sem conferência contra o cronograma.');
    else if (gap) warn(`Principal ${money(Math.abs(gap) / 100)} ${gap < 0 ? 'abaixo' : 'acima'} da parcela registrada.`);
    const late = daysBetween(due, paid);
    if (late > 0) notes.push({ tone: 'info', text: `Pago ${late} ${late === 1 ? 'dia' : 'dias'} depois do vencimento.` });
  }
  if (values.interest_amount === null) warn('Sem os juros, o custo pago desta operação fica incompleto.');
  const last = recorded.find((item) => Number(item.interest_amount) > 0), before = Number(last?.interest_amount ?? 0), now = values.interest_amount;
  if (before && now > 0 && (now >= before * FAR || before >= now * FAR)) warn(`Os juros são ${now > before ? 'dez vezes os do último pagamento ou mais' : 'um décimo dos do último pagamento ou menos'}, que foram de ${money(before)}. Confira as casas.`);
  // O mesmo dinheiro lançado em outra competência deixa a parcela em aberto: lançar de novo contaria duas vezes.
  const twin = recorded.find((item) => item.paid_on === paid || item.competence === competence || (due && Math.abs(daysBetween(due, item.paid_on)) <= NEAR_DAYS));
  if (twin) warn(`Já há um pagamento de ${money(informedTotal(AMOUNTS.map((key) => twin[key])) ?? 0)} em ${brDay(twin.paid_on)}, na competência de ${displayPeriod(twin.competence.slice(0, 7))}. Confira se não é este.`);
  return { errors, notes, values, competence, total };
}

/** O que sai para o servidor. Repetir o mesmo envio não duplica: ele reconhece operação, fonte, competência e data. */
export const paymentToSend = (row, read, { source_type, source_reference, evidence_reference }, paid_on) => ({
  facility_id: row.facility.id, competence: read.competence, paid_on, currency: row.facility.currency,
  ...Object.fromEntries(Object.entries(read.values).filter(([, value]) => value !== null)), ...(row.due_on ? { schedule_due_on: row.due_on } : {}),
  source_type, source_reference, evidence_reference
});

/** Total por moeda, para bater com o extrato: real primeiro, como no resto do produto. Moedas não se somam. */
export function totalsToSend(items) {
  const totals = new Map();
  for (const { facility, total } of items) totals.set(facility.currency, [...(totals.get(facility.currency) ?? []), total]);
  return [...totals].sort(([a], [b]) => Number(b === 'BRL') - Number(a === 'BRL') || a.localeCompare(b)).map(([currency, values]) => ({ currency, total: informedTotal(values) }));
}

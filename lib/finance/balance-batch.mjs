import { REVOLVING_KINDS } from './balance-reconciliation.mjs';
import { moneyText } from './display-text.mjs';
import { brDay } from './format.mjs';
import { scheduleGapText } from './maturity-only.mjs';
import { startsLater } from './operation-start.mjs';
import { scheduleCheck } from './schedule-fill.mjs';

// Saldos de várias operações de uma vez (ARA-34). A dívida, os cenários e o plano de caixa partem do último saldo registrado, e ele
// envelhece todo mês: aqui a pessoa copia os saldos dos extratos em uma tela só. Nada é presumido: o que fica em branco continua com o
// saldo anterior, e o cronograma serve para conferir o número digitado, nunca para preenchê-lo.
const blank = (value) => value === undefined || value === null || String(value).trim() === '';
const cents = (value) => Math.round(Number(value) * 100);
const newest = (a, b) => String(b.as_of).localeCompare(String(a.as_of)) || String(b.recorded_at ?? '').localeCompare(String(a.recorded_at ?? ''));
/** Dez vezes o anterior quase sempre é casa a mais ou a menos; é aviso, porque uma liberação grande também muda o saldo assim. */
const FAR = 10;

/** O saldo que vale hoje: o de data mais recente e, na mesma data, o último gravado. */
export const latestOf = (own) => [...own].sort(newest)[0] ?? null;
/** O saldo novo diante do último registrado. A variação só existe quando os dois lados informam o mesmo valor. */
export function balanceChange(own, values) {
  const last = latestOf(own);
  if (!last) return { kind: 'first', previous: null, delta: null };
  const key = ['outstanding_amount', 'used_limit_amount'].find((name) => (last[name] ?? null) !== null && values[name] !== undefined) ?? null;
  return {
    kind: values.balance_as_of > last.as_of ? 'newer' : values.balance_as_of < last.as_of ? 'older' : 'corrects',
    previous: { as_of: last.as_of, outstanding_amount: last.outstanding_amount ?? null, used_limit_amount: last.used_limit_amount ?? null },
    delta: key ? (cents(values[key]) - cents(last[key])) / 100 : null
  };
}

/**
 * Parcelas do cronograma vigente que venceram desde o último saldo, inclusive no dia dele: é o que o saldo novo já deveria refletir.
 * As que vencem de hoje em diante vêm em declaredDebtSchedule.
 */
export function dueSinceBalance({ facilities = [], balances = [], repayments = [], today }) {
  const last = new Map(), version = new Map(facilities.filter((row) => row.status === 'active').map((row) => [row.id, row.schedule_version || 0]));
  for (const row of balances) if (!last.has(row.facility_id) || newest(last.get(row.facility_id), row) > 0) last.set(row.facility_id, row);
  return repayments.filter((row) => version.get(row.facility_id) === row.schedule_version && last.has(row.facility_id) && row.due_on >= last.get(row.facility_id).as_of && row.due_on < today)
    .map(({ facility_id, due_on, principal_amount }) => ({ facility_id, due_on, principal_amount }));
}

/**
 * Operações ativas que já começaram, por instituição, que é como o extrato chega; em cada uma, quem está há mais tempo sem saldo vem antes.
 * `ending`: vencidas ou já substituídas. O que falta nelas é confirmar a quitação, e não um saldo novo.
 * @param {{ facilities: object[], balances: object[], leftovers?: object[]|null, due?: object[], ahead?: {facility_id:string, cashflows:object[]}[], today: string }} input
 */
export function operationsToBalance({ facilities, balances, leftovers = [], due = [], ahead = [], today }) {
  const over = new Set((leftovers ?? []).map((row) => row.facility_id)), history = new Map(), plan = new Map();
  for (const row of balances) history.set(row.facility_id, [...(history.get(row.facility_id) ?? []), row]);
  for (const row of due) plan.set(row.facility_id, [...(plan.get(row.facility_id) ?? []), row]);
  for (const row of ahead) plan.set(row.facility_id, [...(plan.get(row.facility_id) ?? []), ...(row.cashflows ?? []).map((item) => ({ due_on: item.due_on, principal_amount: item.principal }))]);
  const rows = facilities.filter((facility) => facility.status === 'active').map((facility) => {
    const snapshots = (history.get(facility.id) ?? []).sort(newest), last = snapshots[0] ?? null;
    return { facility, snapshots, last, schedule: plan.get(facility.id) ?? [], uses_limit: !blank(last?.used_limit_amount) || (!blank(facility.approved_limit) && REVOLVING_KINDS.includes(facility.kind)) };
  }).filter((row) => !startsLater(row.facility.starts_on, today, Boolean(row.last)));
  const ready = rows.filter((row) => !over.has(row.facility.id)).sort((a, b) => String(a.facility.provider_name ?? '').localeCompare(String(b.facility.provider_name ?? ''), 'pt-BR')
    || String(a.last?.as_of ?? '').localeCompare(String(b.last?.as_of ?? '')) || String(a.facility.name).localeCompare(String(b.facility.name), 'pt-BR'));
  return { ready, ending: rows.filter((row) => over.has(row.facility.id)).map((row) => row.facility) };
}

const problem = (code) => scheduleGapText([code]);
const UNMATCHED = {
  payments_since_balance_unknown: (on) => `Há parcela vencida depois de ${on}. Com um saldo mais recente, o cronograma volta a conferir.`,
  payment_on_balance_date_unknown: () => 'Há parcela no dia deste saldo, e não dá para saber se ela já foi descontada. Um saldo do dia seguinte resolve.',
  principal_exceeds_balance: () => 'As parcelas a vencer somam mais que este saldo. Confira o valor ou atualize o cronograma.'
};
/** Saldo novo contra o cronograma registrado: se passa a conferir, se deixa de conferir e se caiu o que as parcelas previam. */
function againstSchedule({ facility, last, schedule }, values, today) {
  if (!schedule.length || values.outstanding_amount === undefined) return [];
  const read = (balance) => scheduleCheck(schedule, { balance, today }).reasons.filter(problem);
  const after = read({ as_of: values.balance_as_of, recorded_at: '', outstanding_amount: values.outstanding_amount }), notes = [];
  for (const code of after) notes.push({ tone: 'warn', text: UNMATCHED[code]?.(brDay(values.balance_as_of)) ?? `O cronograma registrado não confere: ${problem(code)}.` });
  if (!after.length && last && read(last).length) notes.push({ tone: 'ok', text: 'O cronograma registrado passa a conferir com o saldo.' });
  if (blank(last?.outstanding_amount) || values.balance_as_of <= last.as_of) return notes;
  const sum = (rows) => rows.reduce((total, row) => total + cents(row.principal_amount), 0), on = (day) => sum(schedule.filter((row) => row.due_on === day));
  const inside = sum(schedule.filter((row) => row.due_on > last.as_of && row.due_on < values.balance_as_of)), first = on(last.as_of), end = on(values.balance_as_of);
  const fell = cents(last.outstanding_amount) - cents(values.outstanding_amount);
  // Parcela no próprio dia de um dos saldos pode ou não já estar nele: só há diferença quando a conta não fecha de nenhum dos jeitos.
  if (!inside && !end || [inside, inside + first, inside + end, inside + first + end].includes(fell)) return notes;
  const money = (value) => moneyText((value / 100).toFixed(2), facility.currency);
  notes.push({ tone: 'warn', text: `Pelo cronograma, venceram ${money(inside + end)} de principal desde o último saldo; ${fell > 0 ? `o saldo caiu ${money(fell)}` : fell < 0 ? `o saldo aumentou ${money(-fell)}` : 'o saldo não mudou'}.` });
  return notes;
}

/**
 * Confere o que foi digitado numa operação. Em branco devolve null: a operação não entra.
 * @param {{ facility: object, snapshots: object[], last: object|null, schedule: object[] }} row
 * @param {{ outstanding?: any, used?: any }} input
 * @returns {null | { errors: Record<string,string>, notes: {tone:'warn'|'ok', text:string}[], change: object, values: {outstanding_amount:number|null, used_limit_amount:number|null} }}
 */
export function readBalance(row, input, asOf, today) {
  if (blank(input.outstanding) && blank(input.used)) return null;
  const { facility, snapshots = [], last } = row, errors = {}, notes = [], money = (value) => moneyText(Number(value).toFixed(2), facility.currency);
  const typed = { balance_as_of: asOf, ...(blank(input.outstanding) ? {} : { outstanding_amount: Number(input.outstanding) }), ...(blank(input.used) ? {} : { used_limit_amount: Number(input.used) }) };
  const values = { outstanding_amount: typed.outstanding_amount ?? null, used_limit_amount: typed.used_limit_amount ?? null };
  const first = typed.outstanding_amount === undefined ? 'used' : 'outstanding', change = balanceChange(snapshots, typed);
  if (values.used_limit_amount !== null && !blank(facility.approved_limit) && values.used_limit_amount > Number(facility.approved_limit)) errors.used = `Passa do limite aprovado registrado, de ${money(facility.approved_limit)}. Se ele mudou, atualize a operação antes.`;
  // O registro que vale em cada data é o último gravado: repetir o mesmo valor só encheria o histórico.
  const sameDay = snapshots.find((item) => item.as_of === asOf);
  if (sameDay && sameSnapshot(sameDay, values)) errors[first] ??= `Já registrado com este valor em ${brDay(asOf)}. Deixe em branco.`;
  if (Object.keys(errors).length) return { errors, notes, change, values };
  if (change.kind !== 'older') {
    if (!blank(last?.used_limit_amount) && values.used_limit_amount === null) notes.push({ tone: 'warn', text: `Sem o uso do limite, que era de ${money(last.used_limit_amount)}, o limite disponível desta operação deixa de aparecer.` });
    if (!blank(last?.outstanding_amount) && values.outstanding_amount === null) notes.push({ tone: 'warn', text: `Sem o saldo devedor, que era de ${money(last.outstanding_amount)}, a operação sai da soma da dívida.` });
  }
  // No primeiro saldo, a referência é o principal contratado: a casa a mais aparece antes de entrar na dívida.
  const key = first === 'used' ? 'used_limit_amount' : 'outstanding_amount', contracted = !last && first !== 'used', before = Number((contracted ? facility.principal_amount : last?.[key]) ?? 0), now = values[key];
  if (before > 0 && now > 0 && (now >= before * FAR || before >= now * FAR)) notes.push({ tone: 'warn', text: `O valor é ${now > before ? `dez vezes o ${contracted ? 'principal contratado' : 'anterior'} ou mais` : `um décimo do ${contracted ? 'principal contratado' : 'anterior'} ou menos`}. Confira as casas.` });
  if (values.outstanding_amount === 0 && !REVOLVING_KINDS.includes(facility.kind)) notes.push({ tone: 'warn', text: 'Saldo zero não encerra a operação. Se ela foi quitada, use "Encerrar operação".' });
  if (facility.starts_on && asOf < facility.starts_on.slice(0, 10)) notes.push({ tone: 'warn', text: `A data é anterior ao início da operação, em ${brDay(facility.starts_on)}.` });
  if (change.kind !== 'older') notes.push(...againstSchedule(row, typed, today));
  return { errors, notes, change, values };
}

const equal = (a, b) => (blank(a) || blank(b) ? blank(a) && blank(b) : cents(a) === cents(b));
const sameSnapshot = (a, b) => equal(a.outstanding_amount, b.outstanding_amount) && equal(a.used_limit_amount, b.used_limit_amount);
/** Quantas vezes este mesmo saldo está no histórico lido. Depois de uma resposta que não chegou, uma a mais quer dizer que ele foi gravado. */
export const timesRecorded = (snapshots, sent) => snapshots.filter((row) => row.facility_id === sent.facility_id && row.as_of === sent.as_of && row.source === sent.source && String(row.source_reference ?? '') === String(sent.source_reference ?? '') && sameSnapshot(row, sent)).length;

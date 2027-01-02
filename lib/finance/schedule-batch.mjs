import { startsLater } from './operation-start.mjs';
import { fillSchedule, fillSystemsFor, installmentsUntil } from './schedule-fill.mjs';

// Cronogramas de várias operações de uma vez (ARA-34). A carteira que veio de planilha traz saldo e vencimento final, mas não as parcelas,
// e sem elas o calendário e o plano de caixa ficam parciais. Aqui o último saldo registrado é repartido pelas condições que a pessoa copia
// do contrato; nada é presumido, e a conta de cada parcela é a do formulário de uma operação só (schedule-fill.mjs).
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const blank = (value) => value === undefined || value === null || String(value).trim() === '';
const br = (day) => day.split('-').reverse().join('/');
const cents = (value) => Math.round(Number(value) * 100);

/**
 * Operações ativas sem nenhum cronograma. `ready`: têm saldo a repartir. `without_balance`: sem saldo não há o que repartir nem com que conferir.
 * @param {object[]} facilities
 * @param {{facility_id:string, as_of:string|null, outstanding:number|null}[]} declared itens de declaredDebtSchedule (último saldo de cada operação)
 * @param {string} today a que começa depois deste dia ainda não tem saldo a cobrar e fica fora das duas listas
 */
export function operationsWithoutSchedule(facilities, declared = [], today = '9999-12-31') {
  const read = new Map(declared.map((item) => [item.facility_id, item]));
  const rows = facilities.filter((row) => row.status === 'active' && !row.schedule_version).map((facility) => ({ facility, as_of: read.get(facility.id)?.as_of ?? null, outstanding: read.get(facility.id)?.outstanding ?? null }))
    .sort((a, b) => String(a.facility.name).localeCompare(String(b.facility.name), 'pt-BR'));
  return { ready: rows.filter((row) => row.as_of && row.outstanding > 0), without_balance: rows.filter((row) => (row.outstanding === null || !row.as_of) && !startsLater(row.facility.starts_on, today, Boolean(row.as_of))) };
}

const SYSTEMS = Object.freeze({ price: 'Price', sac: 'SAC', bullet: 'pagamento único', customizada: 'própria do contrato' });
/** A primeira data com este dia do mês depois de `day`; vazia quando o mês não tem o dia (31 em junho): aí quem diz é a pessoa. */
function nextOn(dueDay, day) {
  const month = Number(day.slice(5, 7)) - 1 + (Number(day.slice(8, 10)) >= dueDay ? 1 : 0), next = new Date(Date.UTC(Number(day.slice(0, 4)), month, dueDay));
  return next.getUTCDate() === dueDay ? next.toISOString().slice(0, 10) : '';
}
/**
 * O que a operação e o contrato dela já declaram sobre as parcelas, para a pessoa conferir em vez de copiar de novo.
 * A próxima parcela é a primeira depois do saldo, mesmo que já tenha vencido: nesse caso o que falta é um saldo mais novo, e a conferência diz isso.
 * @param {object} facility
 * @param {{contract_version:number, monthly:boolean, amortization:string|null}|null} contract linha de `facility-schedule/from-contracts`
 * @param {string|null} asOf data do último saldo
 * @returns {{ system:string, every:string, first:string, note:string|null, own:string|null }} vazio no que ninguém declarou; `own` diz por que a
 *   amortização registrada não dá para montar aqui (Price com taxa variável, ou própria do contrato): sem isso, a lista só com SAC e pagamento
 *   único convidaria a escolher outra
 */
export function conditionsFromContract(facility, contract, asOf) {
  const systems = fillSystemsFor(facility.indexer), declared = contract?.amortization ?? null;
  const system = [facility.amortization, facility.amortization ? null : declared].find((key) => systems.includes(key)) ?? '';
  const start = String(facility.starts_on ?? '').slice(8, 10), end = String(facility.maturity_on ?? '').slice(8, 10), monthly = Boolean(contract?.monthly) && system !== 'bullet';
  const first = monthly && start && start === end && DAY.test(asOf ?? '') ? nextOn(Number(end), asOf) : '';
  const said = [declared && !facility.amortization ? `amortização ${SYSTEMS[declared] ?? declared}` : null, monthly ? `pagamento mensal${first ? `, no dia ${Number(end)}` : ''}` : null].filter(Boolean);
  const differs = declared && facility.amortization && declared !== facility.amortization ? ` A amortização do contrato (${SYSTEMS[declared] ?? declared}) é diferente da que está na operação.` : '';
  const kept = facility.amortization ?? declared, own = !kept || systems.includes(kept) ? null
    : `A operação está registrada com ${kept === 'price' ? 'prestação fixa (Price)' : 'amortização própria do contrato'}. ${kept === 'price' ? 'Com taxa variável, o principal de cada parcela muda com o índice' : 'As parcelas não seguem uma conta padrão'}: use a planilha da instituição.`;
  return { system, every: monthly ? '1' : '', first, own, note: said.length || differs ? `${said.length ? `Do contrato, versão ${contract.contract_version}: ${said.join('; ')}. Confira.` : ''}${differs}`.trim() : null };
}

/**
 * Parcelas de uma operação a partir do último saldo e das condições informadas.
 * @param {{ facility: object, as_of: string, outstanding: number }} row
 * @param {{ system?:string, first?:string, every?:any, count?:any, rate?:any }} input
 * @param {string} today
 * @returns {{ errors: Record<string,string>, notes: string[], items: {due_on:string, principal_amount:number}[]|null }} erro por campo; `items` só quando não há nenhum.
 */
export function scheduleFromOperation({ facility, as_of: asOf, outstanding }, input, today) {
  const errors = {}, notes = [], single = input.system === 'bullet';
  if (blank(input.system)) errors.system = 'Escolha como está no contrato.';
  if (!DAY.test(input.first ?? '')) errors.first = single ? 'Informe a data do vencimento.' : 'Informe a data da próxima parcela.';
  // O saldo já desconta o que foi pago: parcela até a data dele, ou vencida depois, deixaria a conta sem saber o que falta.
  else if (input.first <= asOf) errors.first = `Informe a primeira parcela depois do saldo, que é de ${br(asOf)}.`;
  else if (input.first < today) errors.first = `Já venceu depois do último saldo, de ${br(asOf)}. Registre um saldo mais recente ou informe a próxima parcela.`;
  const every = Number(input.every), count = Number(input.count);
  if (!single && blank(input.every)) errors.every = 'Escolha a periodicidade.';
  if (!single && (blank(input.count) || !Number.isInteger(count) || count < 1 || count > 600)) errors.count = 'Informe de 1 a 600 parcelas.';
  if (input.system === 'price' && !(Number(input.rate) > 0)) errors.rate = 'Informe a taxa mensal do contrato: ela divide a prestação entre principal e juros.';
  if (Object.keys(errors).length) return { errors, notes, items: null };
  const made = fillSchedule({ system: input.system, total: outstanding, first: input.first, ...(single ? {} : { count, every }), monthlyRate: input.rate });
  if (!made.ok) return { errors: { system: made.reason }, notes, items: null };
  const last = made.items.at(-1).due_on, end = facility.maturity_on;
  if (end && last > end) notes.push(`A última parcela, em ${br(last)}, passa do vencimento registrado, ${br(end)}.`);
  else if (end && !single && installmentsUntil(input.first, end, every) > count) notes.push(`A última parcela, em ${br(last)}, fica antes do vencimento registrado, ${br(end)}.`);
  else if (end && single && last < end) notes.push(`O vencimento registrado é ${br(end)}.`);
  return { errors, notes, items: made.items };
}

/** O cronograma lido do servidor é este mesmo? Usado quando a resposta da gravação não chegou. */
export const sameSchedule = (a, b) => a.length === b.length && a.every((item, i) => item.due_on === b[i].due_on && cents(item.principal_amount) === cents(b[i].principal_amount));

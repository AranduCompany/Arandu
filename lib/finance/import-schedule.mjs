// Cronograma de principal montado com o que a planilha de operações já traz (ARA-34): amortização, próxima parcela, periodicidade e parcelas
// restantes. A conta é a do formulário (schedule-batch.mjs) sobre o mesmo saldo. Dado que falta ou que não combina não é escolhido aqui: a
// operação entra sem cronograma e o motivo é dito.
import { scheduleFromOperation } from './schedule-batch.mjs';
import { fillSchedule, installmentsUntil } from './schedule-fill.mjs';

export const SCHEDULE_COLUMNS = Object.freeze(['next_installment_on', 'installment_every', 'installments_left']);
const br = (day) => day.split('-').reverse().join('/');
const NAMES = { system: 'a amortização', first: 'a próxima parcela', every: 'a periodicidade', count: 'o número de parcelas restantes' };
const listed = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names.at(-1)}` : names[0]);

/**
 * @param {object} values linha da planilha, já tipada
 * @param {{ facility?: object|null, balance?: {as_of:string, outstanding:number|null}|null, today: string }} scope
 *   facility: a operação já registrada, se houver; balance: o último saldo depois que a linha entrar.
 * @returns {null | { kept: true } | { missing: string } | { system:string, every:number|null, count:number, first:string, last:string, total:number }}
 *   null quando a planilha não fala de parcelas; `kept` quando a operação já tem cronograma; `missing` diz por que não deu para montar.
 */
export function scheduleOfRow(values, { facility = null, balance = null, today }) {
  const told = SCHEDULE_COLUMNS.some((key) => values[key] !== undefined);
  if (!told && !(values.amortization === 'bullet' && (values.maturity_on ?? facility?.maturity_on))) return null;
  if (facility && (facility.status ?? 'active') !== 'active') return null;
  if (facility?.schedule_version) return told ? { kept: true } : null;
  if (!balance?.as_of || (balance.outstanding ?? null) === null) return { missing: 'falta o saldo devedor a repartir' };
  const total = Number(balance.outstanding), system = values.amortization ?? facility?.amortization ?? null, indexer = values.indexer ?? facility?.indexer ?? null, end = values.maturity_on ?? facility?.maturity_on ?? null;
  if (!(total > 0)) return null;
  if (system === 'customizada') return { missing: 'a amortização é própria do contrato, e as parcelas precisam vir dele' };
  if (system === 'price') return { missing: !indexer || indexer === 'pre' ? 'na Price, a conta precisa da taxa mensal do contrato' : 'na Price com taxa variável, o principal de cada parcela muda com o índice' };
  const single = system === 'bullet', every = values.installment_every ?? null;
  // No pagamento único o principal sai no vencimento; a próxima parcela, quando vem, costuma ser só de juros.
  const first = single ? end ?? values.next_installment_on ?? null : values.next_installment_on ?? null;
  const counted = single ? 1 : values.installments_left ?? (first && every ? installmentsUntil(first, end, every) : null);
  const lacking = [!system && 'system', !first && 'first', !single && !every && 'every', !single && !counted && first && every && 'count'].filter(Boolean);
  if (lacking.length) return { missing: `falta${lacking.length > 1 ? 'm' : ''} ${listed(lacking.map((key) => NAMES[key]))}` };
  const named = single ? 'o vencimento' : 'a próxima parcela';
  if (first <= balance.as_of) return { missing: `${named}, em ${br(first)}, não é depois do saldo, de ${br(balance.as_of)}` };
  if (first < today) return { missing: `${named}, em ${br(first)}, já passou, e o saldo é de ${br(balance.as_of)}` };
  const { errors, items } = scheduleFromOperation({ facility: { maturity_on: end }, as_of: balance.as_of, outstanding: total }, { system, first, every: every ?? '', count: counted }, today);
  if (!items) return { missing: Object.values(errors)[0].replace(/\.$/, '') };
  const last = items.at(-1).due_on;
  // Parcelas e vencimento que não combinam, ou a conta até o vencimento que não fecha no mês dele: quem diz qual vale é a pessoa.
  if (!single && end && last.slice(0, 7) !== end.slice(0, 7)) {
    return { missing: values.installments_left === undefined ? `falta ${NAMES.count}: a conta até o vencimento, em ${br(end)}, não fecha` : `as ${counted} parcelas terminariam em ${br(last)}, e o vencimento é ${br(end)}` };
  }
  return { system, every: single ? null : every, count: items.length, first, last, total };
}

/** As parcelas do cronograma que a prévia mostrou. */
export const scheduleItems = ({ system, total, first, count, every }) => fillSchedule({ system, total, first, count, every: every ?? 1 }).items;

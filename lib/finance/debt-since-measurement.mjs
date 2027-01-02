// Um covenant que mede dívida fala do dia em que o período terminou (ARA-51, ARA-44). A dívida que começa depois não está no número
// medido, e a cláusula segue com a mesma aparência até a próxima apuração. Aqui se diz o que mudou na carteira desde a medição.
// Funções puras. Nada recalcula o índice nem conclui sobre a cláusula: o que a pessoa vê é a mudança e a folga que a medição deixava.
import { covenantLink } from './covenant-reach.mjs';
import { brDay } from './format.mjs';
import { moneyText } from './display-text.mjs';

const SHOWN = 2;
const cents = (value) => { const m = /^(\d{1,15})(?:\.(\d{1,2}))?$/.exec(String(value ?? '')); return m ? BigInt(m[1]) * 100n + BigInt((m[2] ?? '').padEnd(2, '0')) : null; };
const text = (units) => { const a = units < 0n ? -units : units; return `${units < 0n ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`; };

/**
 * As operações que a cláusula conta e que começaram depois do fim do período medido, da maior para a menor. Vale o início declarado:
 * operação sem início registrado não entra, porque pode já estar na medição.
 * @param {object} item covenant do painel do Twin, com `reach` e `last_measurement`
 * @param {object[]} operations operações de economic-twin/structure
 */
export function debtAfterMeasurement(item, operations = []) {
  const measured = item?.last_measurement?.period_end;
  if (!measured || item.reach?.counts !== 'debt') return [];
  return operations.filter((row) => row.began_on > measured && cents(row.outstanding) > 0n && covenantLink({ ...item, contract_id: null }, row) === 'scope')
    .sort((a, b) => (cents(b.outstanding) > cents(a.outstanding) ? 1 : cents(b.outstanding) < cents(a.outstanding) ? -1 : a.operation.localeCompare(b.operation, 'pt-BR')));
}

/** Uma operação só: a cláusula que a conta foi medida antes de ela começar. @param {{starts_on?:string, began_on?:string}} operation */
export const measuredBefore = (item, operation) => Boolean(item?.last_measurement?.period_end && item.reach?.counts === 'debt' && (operation.began_on ?? operation.starts_on ?? '') > item.last_measurement.period_end);

/** "A medição de 31/03/2027 não inclui 1 dívida que começou depois: Capital de giro, R$ 2.000.000,00." Nulo sem dívida nova. */
export function afterMeasurementText(item, operations = []) {
  const rows = debtAfterMeasurement(item, operations);
  if (!rows.length) return null;
  const rest = rows.length - SHOWN, names = rows.slice(0, SHOWN).map((row) => `${row.operation}, ${moneyText(row.outstanding, row.currency)}`);
  return `A medição de ${brDay(item.last_measurement.period_end)} não inclui ${rows.length === 1 ? '1 dívida que começou' : `${rows.length} dívidas que começaram`} depois: ${names.join('; ')}${rest > 0 ? `; e mais ${rest}` : ''}.`;
}

/**
 * A dívida registrada no fim do período medido e hoje, pelas duas leituras de registeredDebt. Só há diferença quando as duas somas
 * estão completas; o que entrou e o que saiu vale mesmo sem isso.
 * @returns {{ state:'same'|'moved'|'partial', currencies:{currency:string,before:string,after:string,delta:string,share_pct:number|null}[], entered:object[], left:object[] }}
 *   `share_pct`: a alta ou queda sobre a dívida de antes, em % com uma casa. Nulo quando não havia dívida.
 */
export function debtSinceMeasurement(before, now) {
  const all = (registry) => new Map([...registry.operations, ...registry.missing].map((row) => [row.facility_id, row]));
  const was = all(before), is = all(now), complete = (registry) => ['complete', 'none'].includes(registry.status);
  const entered = [...is.values()].filter((row) => !was.has(row.facility_id)), left = [...was.values()].filter((row) => !is.has(row.facility_id));
  if (!complete(before) || !complete(now)) return { state: 'partial', currencies: [], entered, left };
  const total = (registry, currency) => cents(registry.currencies.find((row) => row.currency === currency)?.total ?? '0.00');
  const currencies = [...new Set([...before.currencies, ...now.currencies].map((row) => row.currency))].map((currency) => {
    const from = total(before, currency), to = total(now, currency), delta = to - from, size = delta < 0n ? -delta : delta;
    return { currency, before: text(from), after: text(to), delta: text(delta), share_pct: from > 0n ? Number((size * 1000n + from / 2n) / from) / 10 : null };
  });
  return { state: entered.length || left.length || currencies.some((row) => row.delta !== '0.00') ? 'moved' : 'same', currencies, entered, left };
}

/**
 * A alta diante da folga que a medição deixava, com o mesmo EBITDA. Só quando dá para comparar as duas: limite de dívida bruta, medição
 * dentro do limite, uma moeda só e soma completa. Na dívida líquida o caixa também mudou, e a carteira não o conhece.
 * @param {{ margin:{within:boolean, other_pct:number}|null, net:boolean }} clause `margin`: indexMargin da medição
 * @returns {{ reach:'beyond'|'level'|'within', room_pct:number }|null} `level`: com uma casa decimal, não dá para separar as duas
 */
export function riseAgainstRoom(change, { margin, net }) {
  const owed = change.currencies.filter((row) => row.before !== '0.00' || row.after !== '0.00');
  if (change.state !== 'moved' || net || !margin?.within || owed.length !== 1 || owed[0].share_pct === null || owed[0].delta.startsWith('-') || owed[0].delta === '0.00') return null;
  const rise = owed[0].share_pct, room = margin.other_pct;
  return { reach: rise > room ? 'beyond' : rise === room ? 'level' : 'within', room_pct: room };
}

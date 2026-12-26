// Parcelas de principal a vencer em dois momentos (ARA-44). Função pura.
//
// O banco guarda todas as versões do cronograma, imutáveis e com a data de gravação. Por isso a agenda de um momento passado se
// comprova: é a versão que o cadastro da operação apontava naquele instante, sem reconstruir nada.
//   * os dois lados usam os mesmos prazos, contados do segundo momento: a passagem do tempo sozinha não aparece como mudança;
//   * parcela da agenda anterior que venceu entre os momentos sai da comparação e é dita à parte. Não se afirma que foi paga;
//   * operação sem cronograma fica fora e é contada. Quando ela ganha um, a parcela é conhecimento novo, não dívida nova;
//   * só principal registrado: sem juros, correção ou conversão de moeda.
import { centsText } from './debt-concentration.mjs';

export const TWIN_INSTALLMENT_METHODOLOGY = 'twin-installment-changes-v1';
export const INSTALLMENT_PERIODS = Object.freeze([
  { key: 'd90', label: 'Até 90 dias', to: 90 }, { key: 'd180', label: 'De 91 a 180 dias', to: 180 }, { key: 'd365', label: 'De 181 dias a 1 ano', to: 365 },
  { key: 'y2', label: 'De 1 a 2 anos', to: 730 }, { key: 'y3', label: 'De 2 a 3 anos', to: 1095 }, { key: 'beyond', label: 'Depois de 3 anos', to: Infinity }
]);
const DAY = 86400000;

const cents = (value) => { const [whole, fraction = ''] = String(value).split('.'); return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2)); };
const sum = (values) => values.reduce((total, value) => total + value, 0n);
const abs = (value) => (value < 0n ? -value : value);
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
const known = (row) => (row.balance && !row.balance.conflict && row.balance.outstanding !== null ? cents(row.balance.outstanding) : null);

/**
 * @param {{ since:string, until:string, before:object[], after:object[], statesBefore:Map<string,object>, statesAfter:Map<string,object>,
 *   repayments:{facility_id:string, schedule_version:number, due_on:string, principal_amount:string}[] }} input
 * `states*`: cadastro de cada operação como estava em cada momento. `repayments`: parcelas de todas as versões, do primeiro dia em diante.
 */
export function installmentChanges({ since, until, before = [], after = [], statesBefore, statesAfter, repayments = [] }) {
  const from = since.slice(0, 10), day = until.slice(0, 10), byVersion = new Map();
  for (const row of repayments) {
    const key = `${row.facility_id}:${Number(row.schedule_version)}`;
    byVersion.set(key, [...(byVersion.get(key) ?? []), { due_on: row.due_on, amount: cents(row.principal_amount) }]);
  }
  const side = (exposures, states) => new Map(exposures.filter((row) => row.status === 'active').map((row) => {
    const version = Number(states.get(row.facility_id)?.schedule_version ?? 0), rows = version ? byVersion.get(`${row.facility_id}:${version}`) ?? [] : [];
    const ahead = rows.filter((flow) => flow.due_on >= day);
    return [row.facility_id, { row, version, ahead: sum(ahead.map((flow) => flow.amount)), expired: sum(rows.filter((flow) => flow.due_on > from && flow.due_on < day).map((flow) => flow.amount)),
      periods: INSTALLMENT_PERIODS.map(({ to }, i) => sum(ahead.filter((flow) => { const days = daysBetween(day, flow.due_on); return days <= to && days > (INSTALLMENT_PERIODS[i - 1]?.to ?? -1); }).map((flow) => flow.amount))) }];
  }));
  const was = side(before, statesBefore), is = side(after, statesAfter);
  const all = [...was.values(), ...is.values()], currencies = [...new Set(all.filter((o) => o.version).map((o) => o.row.currency))];
  const text = (value) => (value === null ? null : centsText(value));
  return { methodology: TWIN_INSTALLMENT_METHODOLOGY, currencies: currencies.sort((a, b) => Number(b === 'BRL') - Number(a === 'BRL') || String(a).localeCompare(String(b))).map((currency) => {
    const mine = (o) => (o && o.row.currency === currency ? o : null), b = [...was.values()].filter(mine), a = [...is.values()].filter(mine);
    // Sem nenhum cronograma em um dos lados não há agenda a comparar: vazio não é zero.
    const read = { before: b.some((o) => o.version), after: a.some((o) => o.version) }, both = read.before && read.after;
    const total = (rows, i) => sum(rows.map((o) => (i === undefined ? o.ahead : o.periods[i])));
    const line = (i) => ({ before: text(read.before ? total(b, i) : null), after: text(read.after ? total(a, i) : null), delta: text(both ? total(a, i) - total(b, i) : null) });
    const operations = [...new Set([...a, ...b].map((o) => o.row.facility_id))].flatMap((id) => {
      const then = mine(was.get(id)), now = mine(is.get(id));
      const moves = INSTALLMENT_PERIODS.map(({ key }, i) => ({ key, delta: (now?.periods[i] ?? 0n) - (then?.periods[i] ?? 0n) })).filter((move) => move.delta !== 0n);
      if (!moves.length) return [];
      return [{ facility_id: id, operation: (now ?? then).row.name || 'Operação sem nome', kind: !then ? 'entered' : !now ? 'left' : !then.version ? 'first' : 'revised',
        weight: sum(moves.map((move) => abs(move.delta))), moves: moves.map((move) => ({ key: move.key, delta: centsText(move.delta) })) }];
    }).sort((x, y) => (x.weight === y.weight ? x.operation.localeCompare(y.operation, 'pt-BR') : x.weight > y.weight ? -1 : 1)).map(({ weight: _weight, ...o }) => o);
    const missing = (rows) => rows.filter((o) => !o.version).length;
    return { currency, rows: INSTALLMENT_PERIODS.map(({ key, label }, i) => ({ key, label, ...line(i) })).filter((row) => Number(row.before) || Number(row.after)), total: line(), changed: !both || operations.length > 0,
      expired: text(sum(b.map((o) => o.expired))), operations, without_schedule: { before: missing(b), after: missing(a) },
      over_balance: a.filter((o) => o.version && known(o.row) !== null && o.ahead > known(o.row)).length };
  }) };
}

// Composição da dívida e cobertura dos dados em dois momentos (ARA-44). Função pura.
//
// Cada momento passa pelo mesmo motor da aba Estrutura (debt-structure-v1), com o cadastro como estava naquele momento: o histórico
// de alterações guarda instituição, vencimento final e versão do cronograma. As parcelas a vencer têm conta própria (twin-installment-changes.mjs).
//   * participação é sobre o saldo conhecido de cada momento, por moeda; moedas não se somam;
//   * grupo com operação sem saldo conhecido não vira zero: a diferença dele fica sem valor;
//   * prazo final é contado de cada momento, então também muda pela passagem do tempo;
//   * cobertura diz quais operações tiveram a lacuna resolvida e quais passaram a ter. Não diz por quê.
import { buildDebtStructure } from './debt-structure.mjs';
import { centsText } from './debt-concentration.mjs';

export const TWIN_COMPOSITION_METHODOLOGY = 'twin-composition-changes-v1';
export const COMPOSITION_DIMENSIONS = Object.freeze([
  { id: 'indexer', label: 'Indexador' }, { id: 'institution', label: 'Instituição' }, { id: 'maturity', label: 'Prazo final' }, { id: 'entity', label: 'Entidade' }
]);
const MATURITY = Object.freeze([
  ['past', 'Vencimento final já passado'], ['year', 'Vence em até 12 meses'], ['beyond', 'Vence depois de 12 meses'], ['missing', 'Vencimento final não informado']
]);
const ALL = 5000;

const cents = (value) => { const [whole, fraction = ''] = String(value).split('.'); return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2)); };
const bps = (part, total) => (total > 0n ? Number((part * 10000n + total / 2n) / total) : null);
/** Mesmo dia, doze meses depois. 29 de fevereiro cai em 28. */
function yearAfter(day) {
  const [y, m, d] = day.split('-').map(Number), last = new Date(Date.UTC(y + 1, m, 0)).getUTCDate();
  return `${y + 1}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

function maturityOf(day) {
  const limit = yearAfter(day);
  return (row) => (!row.maturity_on ? 'missing' : row.maturity_on < day ? 'past' : row.maturity_on <= limit ? 'year' : 'beyond');
}

/** Um momento: total, participações por dimensão e quais operações não entram nelas por falta de saldo. */
function moment({ day, exposures, states, versions, providers, entityNames, group }) {
  const registry = new Map(exposures.map((row) => {
    const state = states.get(row.facility_id) ?? {};
    return [row.facility_id, { provider_id: state.provider_id ?? null, provider: state.provider_id ? providers?.get(state.provider_id) ?? 'Instituição não consultada' : undefined, starts_on: state.starts_on ?? null, maturity_on: state.maturity_on ?? null, amortization: state.amortization ?? null }];
  }));
  const structure = buildDebtStructure({ asOf: day, exposures, registry, entityNames, contractVersions: versions, group, institutionLimit: ALL, shareLimit: ALL, missingLimit: ALL });
  const bucket = maturityOf(day);
  const keyOf = { indexer: (o) => o.indexer ?? 'unknown', institution: (o) => o.institution_id ?? 'unknown', maturity: bucket, entity: (o) => o.legal_entity_id ?? 'unknown' };
  const byCurrency = new Map(structure.by_currency.map((c) => {
    const mine = structure.operations.filter((o) => o.currency === c.currency), valued = mine.filter((o) => o.outstanding !== null);
    const total = c.outstanding === null ? null : cents(c.outstanding);
    const maturity = MATURITY.flatMap(([key, label]) => {
      const rows = valued.filter((o) => bucket(o) === key), amount = rows.reduce((sum, o) => sum + cents(o.outstanding), 0n);
      return rows.length ? [{ key, label, outstanding: centsText(amount), share_bps: bps(amount, total) }] : [];
    });
    const shares = { ...c.dimensions, maturity };
    const blind = Object.fromEntries(Object.entries(keyOf).map(([id, key]) => [id, new Set(mine.filter((o) => o.outstanding === null).map(key))]));
    return [c.currency, { outstanding: c.outstanding, without_balance: c.operations_without_balance, shares, blind }];
  }));
  const missing = new Map(structure.coverage.map((item) => [item.id, { label: item.label, total: item.total, rows: new Map(item.missing.map((row) => [row.facility_id, row.operation])) }]));
  // Contratada que ainda não começou não tem cronograma a cobrar.
  const running = structure.operations.filter((o) => o.balance_state !== 'not_started'), unscheduled = running.filter((o) => !Number(states.get(o.facility_id)?.schedule_version ?? 0));
  missing.set('schedule', { label: 'Cronograma de principal registrado', total: running.length, rows: new Map(unscheduled.map((o) => [o.facility_id, o.operation])) });
  return { byCurrency, missing, active: new Set(structure.operations.map((o) => o.facility_id)) };
}

function dimensionChange({ id, label }, was, is) {
  const before = new Map((was.shares[id] ?? []).map((row) => [row.key, row])), after = new Map((is.shares[id] ?? []).map((row) => [row.key, row]));
  const side = (row) => (row ? { outstanding: row.outstanding, share_bps: row.share_bps } : null);
  const rows = [...new Set([...after.keys(), ...before.keys()])].map((key) => {
    const b = before.get(key), a = after.get(key), unread = (!b && was.blind[id].has(key)) || (!a && is.blind[id].has(key));
    return { key, label: (a ?? b).label, before: side(b), after: side(a), unknown: { before: !b && was.blind[id].has(key), after: !a && is.blind[id].has(key) }, delta_bps: unread ? null : (a?.share_bps ?? 0) - (b?.share_bps ?? 0) };
  });
  const order = new Map(MATURITY.map(([key], i) => [key, i])), size = (row) => cents((row.after ?? row.before).outstanding);
  rows.sort(id === 'maturity' ? (a, b) => order.get(a.key) - order.get(b.key)
    : (a, b) => Number(Boolean(b.after)) - Number(Boolean(a.after)) || (size(a) === size(b) ? a.label.localeCompare(b.label, 'pt-BR') : size(a) > size(b) ? -1 : 1));
  return { id, label, changed: rows.some((row) => row.delta_bps !== 0), rows };
}

/**
 * @param {{ since:string, until:string, before:object[], after:object[], statesBefore:Map<string,object>, statesAfter:Map<string,object>, versionsBefore?:Map<string,number>,
 *   versionsAfter?:Map<string,number>, providers?:Map<string,string>|null, entityNames?:Map<string,string>, group?:boolean }} input
 * `states*`: cadastro de cada operação como estava em cada momento. `providers` nulo = nomes não lidos.
 */
export function compositionChanges({ since, until, before = [], after = [], statesBefore, statesAfter, versionsBefore = new Map(), versionsAfter = new Map(), providers = null, entityNames = new Map(), group = false }) {
  const shared = { providers, entityNames, group };
  const was = moment({ ...shared, day: since.slice(0, 10), exposures: before, states: statesBefore, versions: versionsBefore });
  const is = moment({ ...shared, day: until.slice(0, 10), exposures: after, states: statesAfter, versions: versionsAfter });
  const dimensions = COMPOSITION_DIMENSIONS.filter((d) => d.id !== 'entity' || group);
  const currencies = [...is.byCurrency.keys()].filter((currency) => was.byCurrency.has(currency)).sort((a, b) => Number(b === 'BRL') - Number(a === 'BRL') || String(a).localeCompare(String(b))).flatMap((currency) => {
    const b = was.byCurrency.get(currency), a = is.byCurrency.get(currency);
    // Sem saldo conhecido em um dos lados não há participação a comparar; a dívida por moeda já diz isso.
    if (b.outstanding === null || a.outstanding === null) return [];
    return [{ currency, before: b.outstanding, after: a.outstanding, without_balance: { before: b.without_balance, after: a.without_balance }, dimensions: dimensions.map((d) => dimensionChange(d, b, a)) }];
  });
  const name = ([facility_id, operation]) => ({ facility_id, operation });
  const coverage = [...is.missing].map(([id, now]) => {
    const then = was.missing.get(id);
    return { id, label: now.label, before: { covered: then.total - then.rows.size, total: then.total }, after: { covered: now.total - now.rows.size, total: now.total },
      resolved: [...then.rows].filter(([key]) => is.active.has(key) && !now.rows.has(key)).map(name),
      opened: [...now.rows].filter(([key]) => !then.rows.has(key)).map((row) => ({ ...name(row), entered: !was.active.has(row[0]) })) };
  });
  return { methodology: TWIN_COMPOSITION_METHODOLOGY, currencies, coverage };
}

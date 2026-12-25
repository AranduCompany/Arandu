// O que mudou no Digital Twin entre dois momentos (ARA-44). Função pura.
//
// Compara o que se sabia em cada momento, com a mesma leitura por data de corte que o Twin já usa: um registro feito depois do
// primeiro momento é mudança, mesmo que a data-base dele seja anterior. Nada é estimado e a causa não é inferida.
//   * operações: entraram, saíram, mudaram de situação, de saldo, de cadastro, de termos ou de cronograma;
//   * dívida por moeda: do total anterior ao atual, separado em parcelas que fecham ao centavo. Moedas não se somam, e operação sem
//     saldo conhecido nos dois momentos fica fora da conta e aparece contada;
//   * covenants medidos ou revisados no período, com a medição anterior de cada cláusula.
import { diffContractTerms } from './contract-terms.mjs';
import { centsText } from './debt-concentration.mjs';

export const TWIN_CHANGES_METHODOLOGY = 'twin-changes-v1';
/** Campos do cadastro que mudam a leitura econômica. Os demais (observações, responsável) não entram. */
export const TRACKED_FIELDS = Object.freeze(['name', 'legal_entity_id', 'contract_id', 'provider_id', 'currency', 'indexer', 'spread_pct_year', 'rate_pct_year', 'amortization', 'starts_on', 'maturity_on', 'approved_limit', 'principal_amount']);

const cents = (value) => { const [whole, fraction = ''] = String(value).split('.'); const units = BigInt(whole.replace('-', '')) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2)); return whole.startsWith('-') ? -units : units; };
const text = (units) => (units === null ? null : centsText(units));
const time = (value) => Date.parse(value);
const same = (a, b) => (a ?? null) === (b ?? null) || (a !== null && b !== null && a !== undefined && b !== undefined && String(a) === String(b));
const known = (row) => (row?.status === 'active' && row.balance && !row.balance.conflict && row.balance.outstanding !== null ? cents(row.balance.outstanding) : null);

/** Mudança líquida de cada campo: o valor antes da primeira alteração e o depois da última. Ida e volta não é mudança. */
function fieldChanges(history) {
  const net = new Map();
  for (const row of [...history].sort((a, b) => time(a.changed_at) - time(b.changed_at))) {
    for (const key of Object.keys(row.current ?? {})) {
      const held = net.get(key);
      net.set(key, { before: held ? held.before : row.previous?.[key] ?? null, after: row.current[key] ?? null, at: row.changed_at });
    }
  }
  return new Map([...net].filter(([, value]) => !same(value.before, value.after)));
}

export function versionAt(rows, momentMs, day) {
  return rows.filter((row) => time(row.recorded_at) <= momentMs && String(row.effective_from) <= day).sort((a, b) => Number(b.version) - Number(a.version))[0] ?? null;
}

function balanceChange(before, after) {
  if (after?.status !== 'active' || before?.status !== 'active') return null;
  const was = known(before), is = known(after);
  const side = (row, value) => ({ outstanding: text(value), as_of: row.balance?.as_of ?? null, conflict: Boolean(row.balance?.conflict) });
  const moved = was !== is || (before.balance?.as_of ?? null) !== (after.balance?.as_of ?? null) || Boolean(before.balance?.conflict) !== Boolean(after.balance?.conflict);
  if (!moved) return null;
  return { before: side(before, was), after: side(after, is), delta: was === null || is === null || before.currency !== after.currency ? null : text(is - was),
    state: is === null ? 'lost' : was === null ? 'first' : was === is ? 'reconfirmed' : 'changed' };
}

/**
 * Dívida de cada moeda: anterior + entradas − saídas ± variação ± conhecimento = atual, ao centavo. `learned` é o saldo que passou a
 * ser conhecido (ou deixou de ser, por conflito) numa operação que já existia: dado novo não é dívida nova.
 */
function bridges(rows) {
  const byCurrency = new Map();
  const at = (currency) => { if (!byCurrency.has(currency)) byCurrency.set(currency, { before: 0n, after: 0n, entered: 0n, left: 0n, changed: 0n, learned: 0n, known_before: 0, known_after: 0, unknown_before: 0, unknown_after: 0, counted: { entered: 0, left: 0, changed: 0, learned: 0 } }); return byCurrency.get(currency); };
  for (const { before, after } of rows) {
    const was = known(before), is = known(after);
    if (before?.status === 'active' && was === null) at(before.currency).unknown_before += 1;
    if (after?.status === 'active' && is === null) at(after.currency).unknown_after += 1;
    if (was !== null) { at(before.currency).before += was; at(before.currency).known_before += 1; }
    if (is !== null) { at(after.currency).after += is; at(after.currency).known_after += 1; }
    if (was !== null && is !== null && before.currency === after.currency) {
      if (was !== is) { const b = at(after.currency); b.changed += is - was; b.counted.changed += 1; }
      continue;
    }
    if (before?.status === 'active' && after?.status === 'active' && before.currency === after.currency) {
      if (was !== is) { const b = at(after.currency); b.learned += (is ?? 0n) - (was ?? 0n); b.counted.learned += 1; }
      continue;
    }
    if (is !== null) { const b = at(after.currency); b.entered += is; b.counted.entered += 1; }
    if (was !== null) { const b = at(before.currency); b.left += was; b.counted.left += 1; }
  }
  return [...byCurrency].map(([currency, b]) => {
    if (b.before + b.entered - b.left + b.changed + b.learned !== b.after) throw new Error('A comparação da dívida não fecha.');
    return { currency, before: text(b.before), after: text(b.after), delta: text(b.after - b.before), entered: text(b.entered), left: text(b.left), changed: text(b.changed), learned: text(b.learned), counted: b.counted, known_before: b.known_before, known_after: b.known_after, unknown_before: b.unknown_before, unknown_after: b.unknown_after };
  }).sort((a, b) => Number(b.currency === 'BRL') - Number(a.currency === 'BRL') || String(a.currency).localeCompare(String(b.currency)));
}

function covenantChanges({ periods, measurements, reviews, sinceMs, untilMs }) {
  if (periods === null || measurements === null || reviews === null) return null;
  const inWindow = (value) => time(value) > sinceMs && time(value) <= untilMs;
  const byId = new Map(periods.map((row) => [row.id, row]));
  const latest = (rows, obligation, test) => rows.filter((row) => byId.get(row.period_id)?.obligation_id === obligation && test(row)).sort((a, b) => time(b.recorded_at) - time(a.recorded_at))[0] ?? null;
  const touched = new Map();
  for (const row of measurements) if (byId.has(row.period_id) && inWindow(row.recorded_at)) touched.set(byId.get(row.period_id).obligation_id, true);
  for (const row of reviews) if (byId.has(row.period_id) && inWindow(row.reviewed_at)) touched.set(byId.get(row.period_id).obligation_id, true);
  return [...touched.keys()].map((obligation) => {
    const now = latest(measurements, obligation, (row) => time(row.recorded_at) <= untilMs), was = latest(measurements, obligation, (row) => time(row.recorded_at) <= sinceMs);
    const review = reviews.filter((row) => byId.get(row.period_id)?.obligation_id === obligation && inWindow(row.reviewed_at)).sort((a, b) => time(b.reviewed_at) - time(a.reviewed_at))[0] ?? null;
    const period = byId.get((now && inWindow(now.recorded_at) ? now : review)?.period_id) ?? byId.get(now?.period_id);
    const f = period?.facts ?? {};
    return { obligation_id: obligation, period_id: period?.id ?? null, title: period?.title ?? 'Covenant', metric: f.metric ?? null, unit: f.unit ?? null, currency: f.currency ?? null, operator: f.operator ?? null, threshold: f.threshold ?? null,
      period_end: period?.period_end ?? null, measured: now && inWindow(now.recorded_at) ? { value: String(now.measured_value), at: now.recorded_at } : null, previous: was ? { value: String(was.measured_value), period_end: byId.get(was.period_id)?.period_end ?? null } : null,
      review: review ? { status: review.status, at: review.reviewed_at } : null };
  }).sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'));
}

/**
 * @param {{ since:string, until:string, before:object[], after:object[], created?:Map<string,string>, history?:object[], versions?:object[], products?:Map<string,string>,
 *   payments?:object[]|null, periods?:object[]|null, measurements?:object[]|null, reviews?:object[]|null }} input
 * `before`/`after`: exposições do snapshot nos dois momentos. Fonte complementar nula = não lida, e a saída diz qual.
 */
export function twinChanges({ since, until, before = [], after = [], created = new Map(), history = [], versions = [], products = new Map(), payments = null, periods = null, measurements = null, reviews = null }) {
  const sinceMs = time(since), untilMs = time(until);
  if (!Number.isFinite(sinceMs) || !Number.isFinite(untilMs) || sinceMs >= untilMs) throw new Error('O primeiro momento precisa ser anterior ao segundo.');
  const was = new Map(before.map((row) => [row.facility_id, row])), is = new Map(after.map((row) => [row.facility_id, row]));
  const historyOf = new Map();
  for (const row of history) if (time(row.changed_at) > sinceMs && time(row.changed_at) <= untilMs) historyOf.set(row.facility_id, [...(historyOf.get(row.facility_id) ?? []), row]);
  const versionsOf = new Map();
  for (const row of versions) versionsOf.set(row.contract_id, [...(versionsOf.get(row.contract_id) ?? []), row]);
  const paid = new Map();
  for (const row of payments ?? []) {
    if (time(row.recorded_at) <= sinceMs || time(row.recorded_at) > untilMs) continue;
    const held = paid.get(row.facility_id) ?? { recorded: 0, reversed: 0 };
    held[row.entry_kind === 'reversal' ? 'reversed' : 'recorded'] += 1;
    paid.set(row.facility_id, held);
  }
  const pairs = [...new Set([...was.keys(), ...is.keys()])].map((id) => ({ id, before: was.get(id) ?? null, after: is.get(id) ?? null }));
  const operations = pairs.map(({ id, before: b, after: a }) => {
    const row = a ?? b, changes = fieldChanges(historyOf.get(id) ?? []), firstSeen = created.get(id) ?? null;
    const entered = !b && Boolean(a);
    const kind = entered ? (firstSeen !== null && time(firstSeen) <= sinceMs ? 'moved_in' : 'added') : !a ? 'moved_out'
      : b.status !== a.status ? (a.status === 'active' ? 'activated' : b.status === 'active' ? 'closed' : 'status') : 'continued';
    const contractRows = !entered && a?.contract_id && a.contract_id === b?.contract_id ? versionsOf.get(a.contract_id) ?? [] : [];
    const v0 = versionAt(contractRows, sinceMs, since.slice(0, 10)), v1 = versionAt(contractRows, untilMs, until.slice(0, 10));
    const terms = v1 && Number(v1.version) !== Number(v0?.version ?? 0)
      ? { from: v0 ? Number(v0.version) : null, to: Number(v1.version), changes: diffContractTerms(products.get(a.contract_id), v0?.terms ?? {}, v1.terms ?? {}) } : null;
    return {
      facility_id: id, operation: row.name || 'Operação sem nome', legal_entity_id: row.legal_entity_id, currency: row.currency, kind, status: { before: b?.status ?? null, after: a?.status ?? null },
      contract_id: row.contract_id ?? null, outstanding: text(known(a) ?? (a ? null : known(b))), balance: balanceChange(b, a),
      // Numa operação que acabou de entrar, preencher o cadastro faz parte da entrada, não é alteração.
      fields: entered ? [] : TRACKED_FIELDS.filter((key) => changes.has(key)).map((key) => ({ field: key, before: changes.get(key).before, after: changes.get(key).after, at: changes.get(key).at })),
      terms, schedule: !entered && changes.has('schedule_version') ? { first: !Number(changes.get('schedule_version').before), at: changes.get('schedule_version').at } : null,
      payments: paid.get(id) ?? null
    };
  }).filter((o) => (o.kind !== 'continued' || o.balance || o.fields.length || o.terms || o.schedule || o.payments) && !(o.kind === 'moved_out' && !o.status.before));
  const rank = { added: 0, moved_in: 0, activated: 0, closed: 1, moved_out: 1, status: 1, continued: 2 };
  const size = (o) => { const value = o.balance?.delta ?? null; return value === null ? 0n : cents(value) < 0n ? -cents(value) : cents(value); };
  operations.sort((a, b) => rank[a.kind] - rank[b.kind] || (size(b) > size(a) ? 1 : size(b) < size(a) ? -1 : 0) || a.operation.localeCompare(b.operation, 'pt-BR'));
  const covenants = covenantChanges({ periods, measurements, reviews, sinceMs, untilMs });
  return { methodology: TWIN_CHANGES_METHODOLOGY, since, until, debt: bridges(pairs), operations, covenants: covenants ?? [], unchanged: pairs.filter(({ after: a }) => a?.status === 'active').length - operations.filter((o) => o.status.after === 'active').length,
    unread: [payments === null ? 'payments' : null, covenants === null ? 'covenants' : null].filter(Boolean) };
}

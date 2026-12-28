// Contrapartes (ARA-51): quanto da dívida está com cada instituição, quanto vence em 12 meses e o que mais a empresa tem com ela.
// Função pura. Saldo, participação e parcelas vêm da estrutura da dívida (debt-structure); covenants, do quadro de covenants.
//
//  - a ordem dentro de cada moeda é a do saldo e descreve concentração: não é nota, preferência nem recomendação;
//  - moedas não se somam; operação sem saldo é contada à parte e nunca vale zero;
//  - o que vence em 12 meses é só principal, pelas parcelas declaradas ou, sem elas, pelo saldo no vencimento final. O que não
//    entra na conta fica em `undated`, e `undated_parts` separa por motivo (já venceu, saldo a atualizar, cronograma que não confere, sem data); sem cronograma e com vencimento final depois de 12 meses, em `unscheduled`: não é zero, e escada não lida deixa o campo nulo.
import { covenantBoard } from './covenant-board.mjs';
import { LEFT_KINDS, leftKind, maturityOnly, nextDue } from './maturity-only.mjs';

const WITHIN = new Set(['d30', 'd90', 'd180', 'd365']);
const cents = (text) => (typeof text === 'string' && /^\d+\.\d{2}$/.test(text) ? BigInt(text.replace('.', '')) : null);
const money = (value) => `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;
/** Valor fora da conta, somado por motivo. */
const partsOf = (map) => LEFT_KINDS.filter((kind) => map?.get(kind)).map((kind) => ({ kind, amount: money(map.get(kind)) }));
const groupBy = (rows, key) => { const out = new Map(); for (const row of rows) out.set(key(row), [...(out.get(key(row)) ?? []), row]); return out; };
const earliest = (values) => values.filter(Boolean).sort()[0] ?? null;

/** Por que nenhuma operação da instituição tem data: só quando o motivo é um só. Motivos diferentes ficam na própria operação. */
const undatedNote = (list) => { const notes = [...new Set(list.map((o) => nextDue(o).note).filter(Boolean))]; return list.some((o) => o.next_due_on) || notes.length !== 1 ? null : notes[0]; };

/**
 * @param {{today:string, structure:object, contracts?:object[]|null, guarantees?:object[]|null, covenants?:object[]|null, units?:{id:string}[], parent?:{id:string}|null}} input
 * `structure`: saída de buildDebtStructure com todas as instituições e todas as parcelas. Fonte nula = não lida.
 */
export function counterpartyBoard({ today, structure, contracts = null, guarantees = null, covenants = null, units = [], parent = null }) {
  const unitIds = new Set(units.map((unit) => unit.id));
  const operations = structure.operations;
  const facilityProvider = new Map(operations.map((o) => [o.facility_id, o.institution_id]));
  const maturityOf = new Map(operations.map((o) => [o.facility_id, o.maturity_on ?? null]));
  const contractProvider = new Map((contracts ?? []).map((c) => [c.id, c.provider_id]));
  const year = new Date(Date.parse(`${structure.as_of}T00:00:00Z`) + 365 * 86_400_000).toISOString().slice(0, 10);
  const blind = new Set(maturityOnly(structure, year).map((o) => o.facility_id));
  const byCurrency = structure.by_currency.map((view) => {
    const rows = operations.filter((o) => o.currency === view.currency);
    const known = view.ladder !== null;
    const due = new Map(), undated = new Map(), kinds = new Map(), allKinds = new Map();
    const add = (map, facility, amount) => { const key = facilityProvider.get(facility); map.set(key, (map.get(key) ?? 0n) + cents(amount)); };
    for (const bucket of known ? view.ladder.buckets : []) if (WITHIN.has(bucket.key)) for (const entry of bucket.entries) add(due, entry.facility_id, entry.amount);
    for (const left of known ? view.ladder.unallocated : []) {
      add(undated, left.facility_id, left.amount);
      const ends = maturityOf.get(left.facility_id), kind = leftKind(left.reason, Boolean(ends && ends < structure.as_of)), key = facilityProvider.get(left.facility_id);
      if (!kinds.has(key)) kinds.set(key, new Map());
      for (const map of [kinds.get(key), allKinds]) map.set(kind, (map.get(kind) ?? 0n) + cents(left.amount));
    }
    const shares = new Map(view.dimensions.institution.map((share) => [share.key, share]));
    const institutions = [...groupBy(rows, (o) => o.institution_id)].map(([id, list]) => {
      const share = shares.get(id ?? 'unknown') ?? null;
      // A que ainda não começou não tem saldo a cobrar: é contada à parte.
      const later = list.filter((o) => o.balance_state === 'not_started').length, missing = list.filter((o) => o.outstanding === null).length - later;
      const open = undated.get(id) ?? 0n;
      return { provider_id: id, name: list[0].institution, operations: list.length, without_balance: missing, not_started: later, outstanding: share?.outstanding ?? null, share_bps: share?.share_bps ?? null,
        due_12m: share && known ? money(due.get(id) ?? 0n) : null, undated: share && known && open > 0n ? money(open) : null, undated_parts: share && known ? partsOf(kinds.get(id)) : [], unscheduled: list.filter((o) => blind.has(o.facility_id)).length, next_due_on: earliest(list.map((o) => o.next_due_on)), next_due_note: undatedNote(list) };
    }).sort((a, b) => Number((cents(b.outstanding) ?? -1n) - (cents(a.outstanding) ?? -1n)) || a.name.localeCompare(b.name, 'pt-BR'));
    return { currency: view.currency, unscheduled: rows.filter((o) => blind.has(o.facility_id)).length, outstanding: view.outstanding, operations: view.operations, without_balance: view.operations_without_balance - (view.operations_not_started ?? 0), not_started: view.operations_not_started ?? 0,
      due_12m: known ? money(view.ladder.buckets.filter((b) => WITHIN.has(b.key)).reduce((total, b) => total + cents(b.amount), 0n)) : null,
      undated: known && undated.size ? money([...undated.values()].reduce((a, b) => a + b, 0n)) : null, undated_parts: partsOf(allKinds), institutions };
  });

  const live = contracts && contracts.filter((c) => ['active', 'renewing'].includes(c.status));
  const secured = guarantees && guarantees.map((g) => ({ ...g, provider: g.provider_id ?? facilityProvider.get(g.facility_id) ?? contractProvider.get(g.contract_id) ?? null }));
  const board = covenants && covenantBoard({ rows: covenants, waivers: [], today });
  const clauses = board && board.items.map((item) => ({ ...item, provider: item.provider_id ?? contractProvider.get(item.contract_id) ?? null }));
  const ids = new Set([...operations.map((o) => o.institution_id), ...(live ?? []).map((c) => c.provider_id), ...(secured ?? []).map((g) => g.provider), ...(clauses ?? []).map((c) => c.provider)].filter(Boolean));
  const relations = [...ids].map((id) => {
    const mine = (rows, key) => rows && rows.filter((row) => row[key] === id);
    const [own, guaranteed, terms] = [mine(live, 'provider_id'), mine(secured, 'provider'), mine(clauses, 'provider')];
    return { provider_id: id,
      debt: byCurrency.flatMap((view) => view.institutions.filter((row) => row.provider_id === id).map(({ provider_id: _id, name: _name, ...row }) => ({ currency: view.currency, ...row }))),
      contracts: own && { live: own.length, ended: own.filter((c) => c.ends_on && c.ends_on < today).length, next_end_on: earliest(own.map((c) => c.ends_on)), without_end: own.filter((c) => !c.ends_on).length },
      guarantees: guaranteed && [...groupBy(guaranteed, (g) => g.currency)].map(([currency, list]) => {
        const valued = list.map((g) => cents(g.committed_amount)).filter((v) => v !== null);
        return { currency, count: list.length, committed: valued.length ? money(valued.reduce((a, b) => a + b, 0n)) : null, without_amount: list.length - valued.length };
      }).sort((a, b) => String(a.currency).localeCompare(String(b.currency))),
      covenants: terms && { total: terms.length, act: terms.filter((c) => c.group === 'act').length, outside: terms.filter((c) => c.last?.within_limit === false).length, group_level: terms.filter((c) => !c.legal_entity_id).length,
        unit_level: terms.filter((c) => unitIds.has(String(c.legal_entity_id ?? '').toLowerCase())).length, ...(parent ? { company_level: terms.filter((c) => String(c.legal_entity_id ?? '').toLowerCase() === parent.id).length } : {}) } };
  });
  return { as_of: structure.as_of, scope: structure.scope, group_level: structure.group_level ?? null, unit_level: structure.unit_level ?? null, ladder_status: structure.ladder_status, by_currency: byCurrency,
    operations: operations.map((o) => ({ facility_id: o.facility_id, operation: o.operation, provider_id: o.institution_id, institution: o.institution, contract_id: o.contract_id ?? null, currency: o.currency, outstanding: o.outstanding })), relations, read: { contracts: contracts !== null, guarantees: guarantees !== null, covenants: covenants !== null } };
}

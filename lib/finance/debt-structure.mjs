// Estrutura da dívida para o Digital Twin (ARA-58): composição, escada de vencimentos por dias e cobertura.
//
// Só compõe o que já existe: exposições do snapshot canônico (economic-twin.mjs), cadastro das operações e o
// cronograma declarado (declaredDebtSchedule). Não projeta juros, não estima amortização e não altera motor.
//
// Regras:
//   * valores em centavos (BigInt) e por moeda; moedas nunca são somadas nem convertidas;
//   * operação sem saldo conhecido, ou com saldos em conflito, sai das participações e aparece na cobertura;
//   * contratada que ainda não começou também fica fora das participações, mas não é lacuna: não há saldo a registrar antes do início;
//   * a escada tem duas bases que não se misturam: principal do cronograma declarado e, quando não há
//     cronograma, o saldo no vencimento final. Cronograma inconsistente não é trocado por estimativa;
//   * saldo posto inteiro no vencimento final por falta de cronograma é marcado (`maturity_only`): pode haver parcela antes. Só
//     a operação declarada como pagamento único no vencimento dispensa o aviso;
//   * tudo que não cabe na escada é listado com o motivo. Faixas + não distribuído = saldo conhecido.
//   * soma por grupo é soma de saldos registrados, não consolidação contábil: mútuo entre empresas não é eliminado.
import { RATE_CLASS, RATE_CLASS_LABEL } from './capital-structure.mjs';
import { centsText } from './debt-concentration.mjs';
import { indexerLabel } from './economic-twin-copy.mjs';
import { LADDER_REASON, scheduleGapText, staleBalance } from './maturity-only.mjs';
import { started, startedText, startsLater } from './operation-start.mjs';

export { LADDER_REASON, scheduleGapText } from './maturity-only.mjs';

export const DEBT_STRUCTURE_METHODOLOGY = 'debt-structure-v1';
export const LADDER_BUCKETS = Object.freeze([
  { key: 'd30', label: 'Até 30 dias', to: 30 },
  { key: 'd90', label: '31 a 90 dias', to: 90 },
  { key: 'd180', label: '91 a 180 dias', to: 180 },
  { key: 'd365', label: '181 a 365 dias', to: 365 },
  { key: 'beyond', label: 'Acima de 365 dias', to: Infinity }
]);
const SHARE_LIMIT = 8;

const cents = (value) => {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value ?? ''));
  return match ? BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0')) : null;
};
const bps = (part, total) => (total > 0n ? Number((part * 10000n + total / 2n) / total) : null);
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
const sum = (values) => values.reduce((total, value) => total + value, 0n);

/** Participações por dimensão, da maior para a menor; o que passa do limite vira "Demais", nunca some. */
function shares(rows, keyOf, labelOf, total, limit = SHARE_LIMIT) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyOf(row) ?? 'unknown';
    const entry = groups.get(key) ?? { key, label: labelOf(row), amount: 0n, operations: 0 };
    entry.amount += row.cents; entry.operations += 1;
    groups.set(key, entry);
  }
  const sorted = [...groups.values()].sort((a, b) => (a.amount === b.amount ? a.label.localeCompare(b.label, 'pt-BR') : a.amount > b.amount ? -1 : 1));
  const shape = ({ key, label, amount, operations }) => ({ key, label, outstanding: centsText(amount), share_bps: bps(amount, total), operations });
  if (sorted.length <= limit + 1) return sorted.map(shape);
  const rest = sorted.slice(limit);
  return [...sorted.slice(0, limit).map(shape),
    shape({ key: 'others', label: `Demais (${rest.length})`, amount: sum(rest.map((r) => r.amount)), operations: rest.reduce((n, r) => n + r.operations, 0) })];
}

// Onde o saldo de uma operação cai na escada. Devolve entradas datadas e o que não pôde ser distribuído.
function placeOperation(row, item, asOf) {
  const out = { entries: [], unallocated: [], state: null };
  const leave = (code, amount = row.cents) => { if (amount > 0n) out.unallocated.push({ code, amount }); };
  if (item?.status === 'available') {
    out.state = 'declared';
    for (const flow of item.cashflows) {
      const amount = BigInt(Math.round(flow.principal * 100));
      if (amount > 0n) out.entries.push({ due_on: flow.due_on, amount, basis: 'schedule' });
    }
    leave('schedule_remainder', row.cents - sum(out.entries.map((e) => e.amount)));
    return out;
  }
  const reasons = item?.reasons ?? ['future_schedule_missing'];
  const inconsistent = reasons.find((code) => code !== 'future_schedule_missing');
  if (inconsistent) { out.state = 'inconsistent'; out.reasons = reasons.filter((code) => code !== 'future_schedule_missing'); leave(LADDER_REASON[inconsistent] ? inconsistent : 'schedule_inconsistent'); return out; }
  out.state = 'missing';
  if (!row.maturity_on) leave('maturity_missing');
  else if (row.maturity_on < asOf) leave('maturity_past');
  else if (row.cents > 0n) out.entries.push({ due_on: row.maturity_on, amount: row.cents, basis: 'final_maturity' });
  return out;
}

function ladderFor(rows, total, entryLimit) {
  const buckets = LADDER_BUCKETS.map((bucket) => ({ ...bucket, entries: [] }));
  const unallocated = [];
  for (const row of rows) {
    for (const entry of row.placement.entries) buckets.find((b) => entry.days <= b.to).entries.push({ ...entry, row });
    for (const left of row.placement.unallocated) unallocated.push({ ...left, row });
  }
  const line = ({ row, due_on, amount, basis }) => ({ facility_id: row.facility_id, operation: row.operation, entity: row.entity, due_on, amount: centsText(amount), basis });
  return {
    buckets: buckets.map(({ key, label, entries }) => {
      const by = (basis) => sum(entries.filter((e) => e.basis === basis).map((e) => e.amount));
      const amount = sum(entries.map((e) => e.amount));
      return { key, label, scheduled_principal: centsText(by('schedule')), final_maturity_balance: centsText(by('final_maturity')), amount: centsText(amount), share_bps: bps(amount, total),
        operations: new Set(entries.map((e) => e.row.facility_id)).size,
        entries: entries.sort((a, b) => a.due_on.localeCompare(b.due_on) || a.row.operation.localeCompare(b.row.operation, 'pt-BR')).slice(0, entryLimit).map(line), entries_total: entries.length };
    }),
    unallocated: unallocated.map(({ row, code, amount }) => ({ facility_id: row.facility_id, operation: row.operation, entity: row.entity, amount: centsText(amount), reason: LADDER_REASON[code] })),
    unallocated_total: centsText(sum(unallocated.map((u) => u.amount)))
  };
}

const COVERAGE = [
  { id: 'balance', label: 'Saldo conhecido na data de corte', test: (r) => r.balance_state === 'known', gap: (r) => (r.balance_state === 'conflict' ? 'saldos em conflito no mesmo instante' : r.began_on ? `${startedText(r.began_on)} e ainda não tem saldo registrado` : 'nenhum saldo registrado até a data de corte') },
  { id: 'indexer', label: 'Indexador informado', test: (r) => Boolean(r.indexer) && r.indexer !== 'other', gap: () => 'indexador não informado' },
  { id: 'contract', label: 'Contrato vinculado', test: (r) => Boolean(r.contract_id), gap: () => 'operação sem contrato vinculado' },
  { id: 'terms', label: 'Termos do contrato registrados', test: (r) => r.contract_version !== null, gap: (r) => (r.contract_id ? 'nenhuma versão dos termos registrada até a data de corte' : 'operação sem contrato vinculado') },
  { id: 'maturity', label: 'Vencimento final informado', test: (r) => Boolean(r.maturity_on), gap: () => 'vencimento final não informado' },
  { id: 'schedule', label: 'Cronograma de principal coerente com o saldo', test: (r) => r.schedule_state === 'declared', gap: (r) => ({ missing: 'sem cronograma de principal registrado', inconsistent: scheduleGapText(r.placement.reasons) ?? LADDER_REASON.schedule_inconsistent, no_balance: 'sem saldo para conferir o cronograma' })[r.schedule_state] ?? 'cronograma não verificado',
    // O passo quando não é o da própria linha: saldo atrasado se resolve no saldo, e cronograma que não existe se registra.
    fix: (r) => (r.schedule_state === 'missing' ? 'schedule_missing' : r.schedule_state === 'inconsistent' && staleBalance(r.placement.reasons) ? 'balance' : null) }
];

/**
 * @param {{asOf:string, exposures:object[], registry:Map<string,object>, entityNames?:Map<string,string>, contractVersions?:Map<string,number>,
 *   scheduleItems?:object[]|null, ladderReason?:string|null, group?:boolean, entryLimit?:number}} input
 * `exposures`: exposições do snapshot (uma ou várias entidades). `scheduleItems` nulo = cronograma não provável ou não lido;
 * nesse caso `ladderReason` diz por quê e não há escada.
 */
export function buildDebtStructure({ asOf, exposures = [], registry = new Map(), entityNames = new Map(), contractVersions = new Map(), scheduleItems = null, ladderReason = null, group = false, entryLimit = 30, institutionLimit = SHARE_LIMIT, shareLimit = SHARE_LIMIT, missingLimit = 20 } = {}) {
  const schedule = scheduleItems ? new Map(scheduleItems.map((item) => [item.facility_id, item])) : null;
  const rows = exposures.filter((e) => e.status === 'active').map((e) => {
    const info = registry.get(e.facility_id) ?? {};
    const known = e.balance?.conflict ? null : cents(e.balance?.outstanding);
    const later = startsLater(info.starts_on, asOf, Boolean(e.balance));
    const row = {
      facility_id: e.facility_id, operation: e.name || 'Operação sem nome', legal_entity_id: e.legal_entity_id, entity: entityNames.get(e.legal_entity_id) ?? 'Nível de grupo',
      institution_id: info.provider_id ?? null, institution: info.provider ?? 'Instituição não informada', contract_id: e.contract_id ?? null, contract_version: contractVersions.get(e.contract_id) ?? null,
      currency: e.currency ?? null, indexer: e.indexer ?? null, rate_class: RATE_CLASS[String(e.indexer ?? '').toLowerCase()] ?? 'unclassified',
      cents: known, balance_state: e.balance?.conflict ? 'conflict' : known !== null ? 'known' : later ? 'not_started' : 'missing', balance_as_of: e.balance?.as_of ?? null, starts_on: later, began_on: started(info.starts_on, asOf), maturity_on: info.maturity_on ?? null,
      // Percentual e spread do CDI declarados no contrato: a taxa é conhecida mesmo quando o cadastro da operação não a repete.
      rate_in_contract: ['di_percentage', 'spread_pct_year'].every((key) => (e.declared_terms?.[key] ?? null) !== null)
    };
    row.placement = schedule && known !== null ? placeOperation(row, schedule.get(e.facility_id), asOf) : { entries: [], unallocated: [], state: schedule ? 'no_balance' : 'not_verified' };
    for (const entry of row.placement.entries) entry.days = daysBetween(asOf, entry.due_on);
    row.schedule_state = row.placement.state;
    row.maturity_only = row.placement.state === 'missing' && row.placement.entries.length > 0 && info.amortization !== 'bullet';
    return row;
  });

  const currencies = [...new Set(rows.map((r) => r.currency))].sort((a, b) => String(a).localeCompare(String(b)));
  const byCurrency = currencies.map((currency) => {
    const all = rows.filter((r) => r.currency === currency);
    const valued = all.filter((r) => r.cents !== null);
    const total = sum(valued.map((r) => r.cents));
    return {
      currency, operations: all.length, operations_without_balance: all.length - valued.length, operations_not_started: all.filter((r) => r.balance_state === 'not_started').length,
      outstanding: valued.length ? centsText(total) : null,
      contract_share_bps: valued.length ? bps(sum(valued.filter((r) => r.contract_id).map((r) => r.cents)), total) : null,
      oldest_balance_on: valued.map((r) => r.balance_as_of).filter(Boolean).sort()[0] ?? null,
      dimensions: {
        rate_class: shares(valued, (r) => r.rate_class, (r) => RATE_CLASS_LABEL[r.rate_class], total),
        indexer: shares(valued, (r) => r.indexer, (r) => indexerLabel(r.indexer), total, shareLimit),
        institution: shares(valued, (r) => r.institution_id, (r) => r.institution, total, institutionLimit),
        ...(group ? { entity: shares(valued, (r) => r.legal_entity_id, (r) => r.entity, total, shareLimit) } : {})
      },
      ladder: schedule && valued.length ? ladderFor(valued, total, entryLimit) : null
    };
  });

  return {
    methodology: DEBT_STRUCTURE_METHODOLOGY, as_of: asOf, scope: group ? 'group' : 'entity',
    operations_total: rows.length,
    by_currency: byCurrency,
    ladder_status: schedule ? 'available' : ladderReason ?? 'unavailable',
    operations: rows.map((r) => ({
      facility_id: r.facility_id, operation: r.operation, legal_entity_id: r.legal_entity_id, entity: r.entity, institution_id: r.institution_id, institution: r.institution,
      contract_id: r.contract_id, contract_version: r.contract_version, currency: r.currency, indexer: r.indexer, indexer_label: indexerLabel(r.indexer), rate_class: r.rate_class,
      outstanding: r.cents === null ? null : centsText(r.cents), balance_state: r.balance_state, balance_as_of: r.balance_as_of, ...(r.starts_on ? { starts_on: r.starts_on } : {}), ...(['missing', 'known'].includes(r.balance_state) && r.began_on ? { began_on: r.began_on } : {}), maturity_on: r.maturity_on, schedule_state: r.schedule_state, schedule_reasons: r.placement.reasons ?? [], maturity_only: r.maturity_only, rate_in_contract: r.rate_in_contract,
      next_due_on: r.placement.entries.map((e) => e.due_on).sort()[0] ?? null
    })).sort((a, b) => a.entity.localeCompare(b.entity, 'pt-BR') || a.operation.localeCompare(b.operation, 'pt-BR')),
    coverage: COVERAGE.filter((c) => c.id !== 'schedule' || schedule).map((c) => {
      const asked = ['balance', 'schedule'].includes(c.id) ? rows.filter((r) => r.balance_state !== 'not_started') : rows;
      const missing = asked.filter((r) => !c.test(r));
      return { id: c.id, label: c.label, covered: asked.length - missing.length, total: asked.length,
        missing: missing.slice(0, missingLimit).map((r) => { const fix = c.fix?.(r); return { facility_id: r.facility_id, operation: r.operation, entity: r.entity, reason: c.gap(r), ...(fix ? { fix } : {}) }; }), missing_total: missing.length };
    }),
    limitations: [
      'Saldos são os registrados pela empresa; o Arandu não os verifica.',
      'A escada mostra só principal: sem juros, correção ou tarifas.',
      'Instituição e vencimento final vêm do cadastro atual da operação.',
      'Moedas diferentes não são somadas nem convertidas.',
      ...(group ? ['A soma do grupo reúne os saldos das entidades que você pode ler. Não é consolidação contábil: mútuos entre empresas do grupo não são eliminados.'] : [])
    ]
  };
}

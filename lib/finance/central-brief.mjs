// Resumo da Central (ARA-51): situação, compromissos próximos, exposição e o que mudou, a partir das leituras que a página
// já faz (estrutura da dívida, briefing, exposições e investigações). Função pura, sem DOM.
//
//  - só organiza o que foi lido: soma principal já declarado em centavos inteiros, por moeda, e nunca converte moeda;
//  - leitura que falhou ou dado que falta devolve `null` com o motivo; nunca zero;
//  - "mudou" é o que tem data de registro dentro da janela. Não mede efeito, não pontua e não recomenda.
import { centsText } from './debt-concentration.mjs';
import { maturityOnly } from './maturity-only.mjs';

export const COMMITMENT_DAYS = 90;
export const CHANGE_DAYS = 7;
const WINDOW_BUCKETS = ['d30', 'd90'];
const day = (value) => (/^\d{4}-\d{2}-\d{2}/.test(String(value ?? '')) ? String(value).slice(0, 10) : null);
const shift = (on, days) => new Date(Date.parse(`${on}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const cents = (text) => { const m = /^(\d+)\.(\d{2})$/.exec(String(text ?? '')); return m ? BigInt(m[1]) * 100n + BigInt(m[2]) : null; };

const readStructure = (data) => (data?.structure?.status === 'available' ? data.structure : null);

/** Principal declarado e prazos de covenant até `COMMITMENT_DAYS`, em ordem de data. Só principal: juros exigem cenário. */
export function upcomingCommitments(data, asOf) {
  const structure = readStructure(data);
  const until = shift(asOf, COMMITMENT_DAYS);
  if (!structure) return { status: 'unavailable', until, reason: null, items: [], totals: [], outside: null, unscheduled: 0, hidden: 0, covenants_read: false };
  const ladder = structure.ladder_status === 'available';
  const items = [];
  const totals = [];
  let hidden = 0;
  for (const block of ladder ? structure.by_currency ?? [] : []) {
    let total = 0n;
    let known = Boolean(block.ladder);
    for (const bucket of (block.ladder?.buckets ?? []).filter((b) => WINDOW_BUCKETS.includes(b.key))) {
      const amount = cents(bucket.amount);
      if (amount === null) known = false; else total += amount;
      hidden += Math.max(0, (bucket.entries_total ?? bucket.entries.length) - bucket.entries.length);
      for (const e of bucket.entries) items.push({ kind: e.basis === 'final_maturity' ? 'maturity' : 'principal', on: e.due_on, title: e.operation, facility_id: e.facility_id, amount: e.amount, currency: block.currency });
    }
    if (known) totals.push({ currency: block.currency, amount: centsText(total), any: total > 0n });
  }
  const covenants = data?.covenants?.status === 'available' ? data.covenants.items ?? [] : null;
  for (const c of covenants ?? []) {
    if (c.next?.due_on && c.next.due_on >= asOf && c.next.due_on <= until) items.push({ kind: 'covenant', on: c.next.due_on, title: c.title, contract_id: c.contract_id ?? null, obligation_id: c.obligation_id ?? null, state: c.next.state });
  }
  items.sort((a, b) => a.on.localeCompare(b.on) || a.title.localeCompare(b.title, 'pt-BR'));
  // Fora da conta: sem saldo, com cronograma que não fecha ou sem data nenhuma. Quem tem só o vencimento final entra nele.
  const outside = (structure.operations ?? []).filter((o) => !(o.schedule_state === 'declared' || (o.schedule_state === 'missing' && o.maturity_on && o.outstanding !== null))).length;
  return {
    status: ladder ? 'available' : 'no_schedule', until, reason: ladder ? null : structure.ladder_status ?? null, items, totals, hidden,
    outside, covenants_read: covenants !== null,
    // Só o vencimento final é conhecido, e ele cai depois da janela: pode haver parcela antes que não está na conta.
    unscheduled: ladder ? maturityOnly(structure, until).length : 0
  };
}

/** Saldo registrado por moeda, com o indexador e a instituição que mais pesam. Moedas não se somam. */
export function debtSnapshot(data) {
  const structure = readStructure(data);
  if (!structure?.by_currency) return null;
  const balance = structure.coverage?.find((c) => c.id === 'balance') ?? null;
  return {
    operations: structure.operations_total ?? structure.operations?.length ?? null,
    with_balance: balance ? balance.covered : null,
    currencies: structure.by_currency.filter((c) => c.outstanding !== null && c.outstanding !== undefined && c.operations > (c.operations_without_balance ?? 0)).map((c) => ({
      currency: c.currency, outstanding: c.outstanding, operations: c.operations - (c.operations_without_balance ?? 0),
      indexers: (c.dimensions?.indexer ?? []).slice(0, 4), top_institution: (c.dimensions?.institution ?? []).find((i) => i.key !== 'others') ?? null, institutions: (c.dimensions?.institution ?? []).length
    }))
  };
}

/** Operações que o CDI pode mexer, no snapshot do Twin: as em CDI e as sem indexador confirmado. `null` = snapshot não lido. */
export function cdiRows(twin) {
  if (!Number.isInteger(twin?.summary?.di_rows)) return null;
  return twin.summary.di_rows + Number(twin.summary.counts?.unknown_indexer ?? 0);
}

/**
 * O que foi registrado nos últimos `CHANGE_DAYS` dias, agrupado por tipo. Cada grupo traz quantos, quando foi o último e,
 * se for um só, o nome dele. `null` em uma fonte = não foi lida, e o grupo diz isso em vez de sumir.
 * `diRows` vem de `cdiRows`: sem operação em CDI, o monitor do CDI não tem o que avisar.
 */
export function recentChanges({ briefing = null, investigations = null, exposures = null, diRows = null, asOf, today = asOf }) {
  const from = shift(today, -CHANGE_DAYS);
  const recent = (rows, at) => rows.map((row) => ({ row, at: at(row) })).filter((x) => day(x.at) && day(x.at) >= from).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const group = (kind, rows, at, name) => { const found = recent(rows, at); return found.length ? { kind, count: found.length, at: found[0].at, name: found.length === 1 ? name(found[0].row) : null, first: found[0].row } : null; };
  const events = briefing?.material_events ?? [];
  const groups = [
    group('event', events, (e) => e.happened_at, () => null),
    group('proposal', (briefing?.pending_decisions ?? []), (m) => m.proposed_at, (m) => m.objective ?? null),
    group('result', briefing?.recent_results ?? [], (m) => m.closed_at, (m) => m.objective ?? null),
    group('investigation', investigations ?? [], (r) => r.updated_at, (r) => r.title ?? null),
    group('balance', (exposures ?? []).filter((e) => e.balance?.recorded_at), (e) => e.balance.recorded_at, (e) => e.name ?? null)
  ].filter(Boolean).sort((a, b) => (b.kind === 'event') - (a.kind === 'event') || String(b.at).localeCompare(String(a.at)));
  return { from, groups, total: groups.reduce((n, g) => n + g.count, 0), monitor_on: briefing?.monitor && diRows !== 0 ? Boolean(briefing.monitor.enabled) : null,
    unread: [investigations === null && 'investigações', exposures === null && 'saldos'].filter(Boolean) };
}

// Resumo da Central (ARA-51): situação, compromissos próximos, exposição e o que mudou, a partir das leituras que a página
// já faz (estrutura da dívida, briefing, exposições e investigações). Função pura, sem DOM.
//
//  - só organiza o que foi lido: soma principal já declarado em centavos inteiros, por moeda, e nunca converte moeda;
//  - leitura que falhou ou dado que falta devolve `null` com o motivo; nunca zero;
//  - "mudou" é o que tem data de registro dentro da janela. Não mede efeito, não pontua e não recomenda.
import { centsText } from './debt-concentration.mjs';
import { leftCounts, maturityOnly } from './maturity-only.mjs';

export const COMMITMENT_DAYS = 90;
export const CHANGE_DAYS = 7;
const WINDOW_BUCKETS = ['d30', 'd90'];
const day = (value) => (/^\d{4}-\d{2}-\d{2}/.test(String(value ?? '')) ? String(value).slice(0, 10) : null);
const shift = (on, days) => new Date(Date.parse(`${on}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const cents = (text) => { const m = /^(\d+)\.(\d{2})$/.exec(String(text ?? '')); return m ? BigInt(m[1]) * 100n + BigInt(m[2]) : null; };

const readStructure = (data) => (data?.structure?.status === 'available' ? data.structure : null);

/** Principal de uma moeda até `COMMITMENT_DAYS`: o mesmo total no topo da Central e na fila. `null` = a escada não foi lida. */
export function windowPrincipal(block) {
  if (!block?.ladder) return null;
  const amounts = block.ladder.buckets.filter((b) => WINDOW_BUCKETS.includes(b.key)).map((b) => cents(b.amount));
  return amounts.includes(null) ? null : centsText(amounts.reduce((sum, amount) => sum + amount, 0n));
}

/** Principal declarado e prazos de covenant até `COMMITMENT_DAYS`, em ordem de data. Só principal: juros exigem cenário. */
export function upcomingCommitments(data, asOf) {
  const structure = readStructure(data);
  const until = shift(asOf, COMMITMENT_DAYS);
  if (!structure) return { status: 'unavailable', until, reason: null, items: [], totals: [], left: [], unscheduled: 0, hidden: 0, covenants_read: false };
  const ladder = structure.ladder_status === 'available';
  const items = [];
  const totals = [];
  let hidden = 0;
  for (const block of ladder ? structure.by_currency ?? [] : []) {
    for (const bucket of (block.ladder?.buckets ?? []).filter((b) => WINDOW_BUCKETS.includes(b.key))) {
      hidden += Math.max(0, (bucket.entries_total ?? bucket.entries.length) - bucket.entries.length);
      for (const e of bucket.entries) items.push({ kind: e.basis === 'final_maturity' ? 'maturity' : 'principal', on: e.due_on, title: e.operation, facility_id: e.facility_id, amount: e.amount, currency: block.currency });
    }
    const total = windowPrincipal(block);
    if (total !== null) totals.push({ currency: block.currency, amount: total, any: total !== '0.00' });
  }
  const covenants = data?.covenants?.status === 'available' ? data.covenants.items ?? [] : null;
  for (const c of covenants ?? []) {
    if (c.next?.due_on && c.next.due_on >= asOf && c.next.due_on <= until) items.push({ kind: 'covenant', on: c.next.due_on, title: c.title, contract_id: c.contract_id ?? null, obligation_id: c.obligation_id ?? null, state: c.next.state });
  }
  for (const o of structure.operations ?? []) if (o.balance_state === 'not_started' && o.starts_on <= until) items.push({ kind: 'start', on: o.starts_on, title: o.operation, facility_id: o.facility_id });
  items.sort((a, b) => a.on.localeCompare(b.on) || a.title.localeCompare(b.title, 'pt-BR'));
  // Fora da conta, por motivo: já venceu, saldo anterior a uma parcela vencida, cronograma que não fecha, sem data ou sem saldo. Quem tem só o
  // vencimento final entra nele, e quem ainda não começou não deve nada.
  const left = ladder ? leftCounts([...(structure.by_currency ?? []).flatMap((c) => (c.ladder?.unallocated ?? []).map((u) => ({ id: u.facility_id, reason: u.reason, amount: u.amount }))),
    ...(structure.operations ?? []).filter((o) => o.outstanding === null && o.balance_state !== 'not_started').map((o) => ({ id: o.facility_id, reason: null, amount: null }))]) : [];
  return {
    status: ladder ? 'available' : 'no_schedule', until, reason: ladder ? null : structure.ladder_status ?? null, items, totals, hidden,
    left, covenants_read: covenants !== null,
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
    with_balance: balance ? balance.covered : null, not_started: (structure.operations ?? []).filter((o) => o.balance_state === 'not_started').length, group_level: structure.group_level ?? null, unit_level: structure.unit_level ?? null,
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

/** Dia de partida da comparação do Twin: ela conta do fim desse dia, e a janela da Central começa no dia seguinte. */
export const changesSince = (asOf) => shift(asOf, -CHANGE_DAYS - 1);

/** De que natureza é cada mudança: a taxa mudou, a dívida mudou, chegou dado sobre ela, ou alguém analisou, decidiu ou concluiu. */
export const CHANGE_NATURE = Object.freeze({ event: 'Mercado', entered: 'Dívida', left: 'Dívida', revised: 'Dívida', moved: 'Dívida', lost: 'Dados', confirmed: 'Dados', documented: 'Dados', payment: 'Dados', covenant: 'Dados', balance: 'Dados',
  investigation: 'Análise', proposal: 'Decisão', result: 'Resultado' });
const ENTERED = ['added', 'moved_in', 'activated'], LEFT = ['closed', 'moved_out'];

/** A comparação do Twin (economic-twin/changes) em linhas da Central. Saldo novo não é dívida nova, e uma operação que entrou é contada uma vez. */
function debtChanges({ operations = [], covenants = [] }) {
  const entered = operations.filter((o) => ENTERED.includes(o.kind) && o.status.after === 'active'), left = operations.filter((o) => LEFT.includes(o.kind)), stayed = operations.filter((o) => !ENTERED.includes(o.kind) && !LEFT.includes(o.kind));
  const balance = (...states) => stayed.filter((o) => states.includes(o.balance?.state));
  const paid = operations.filter((o) => o.payments), sum = (key) => paid.reduce((n, o) => n + o.payments[key], 0);
  const group = (kind, rows, name = (o) => o.operation, extra = {}) => (rows.length ? { kind, count: rows.length, at: null, name: null, names: rows.map(name), first: rows[0], ...extra } : null);
  return [group('entered', entered), group('left', left), group('revised', stayed.filter((o) => o.kind === 'status' || o.fields.length || (o.terms && o.terms.from !== null) || (o.schedule && !o.schedule.first))),
    group('moved', balance('changed')), group('lost', balance('lost')), group('confirmed', balance('first', 'reconfirmed')),
    group('documented', stayed.filter((o) => o.terms?.from === null || o.schedule?.first)), group('payment', paid, undefined, { count: sum('recorded') + sum('reversed'), reversed: sum('reversed') }), group('covenant', covenants, (o) => o.title)].filter(Boolean);
}

/**
 * O que foi registrado nos últimos `CHANGE_DAYS` dias, agrupado por tipo. Cada grupo traz quantos, quando foi o último e,
 * se for um só, o nome dele. `null` em uma fonte = não foi lida, e o grupo diz isso em vez de sumir.
 * `comparison` é a comparação do Twin desde `changesSince`; sem ela (`null`), sobram os saldos com data de registro, e a tela diz que faltou.
 * `diRows` vem de `cdiRows`: sem operação em CDI, o monitor do CDI não tem o que avisar.
 */
export function recentChanges({ briefing = null, investigations = null, exposures = null, comparison = null, diRows = null, asOf, today = asOf }) {
  const from = shift(today, -CHANGE_DAYS);
  const recent = (rows, at) => rows.map((row) => ({ row, at: at(row) })).filter((x) => day(x.at) && day(x.at) >= from).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const group = (kind, rows, at, name) => { const found = recent(rows, at); return found.length ? { kind, count: found.length, at: found[0].at, name: found.length === 1 ? name(found[0].row) : null, first: found[0].row } : null; };
  const events = briefing?.material_events ?? [];
  const dated = [
    group('event', events, (e) => e.happened_at, () => null),
    group('proposal', (briefing?.pending_decisions ?? []), (m) => m.proposed_at, (m) => m.objective ?? null),
    group('result', briefing?.recent_results ?? [], (m) => m.closed_at, (m) => m.objective ?? null),
    group('investigation', investigations ?? [], (r) => r.updated_at, (r) => r.title ?? null),
    comparison ? null : group('balance', (exposures ?? []).filter((e) => e.balance?.recorded_at), (e) => e.balance.recorded_at, (e) => e.name ?? null)
  ].filter(Boolean).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const market = dated.filter((g) => g.kind === 'event');
  const groups = [...market, ...(comparison ? debtChanges(comparison) : []), ...dated.filter((g) => g.kind !== 'event')];
  return { from, groups, total: groups.reduce((n, g) => n + g.count, 0), monitor_on: briefing?.monitor && diRows !== 0 ? Boolean(briefing.monitor.enabled) : null,
    unread: [investigations === null && 'investigações', comparison === null && 'mudanças da dívida', comparison?.unread?.includes('payments') && 'pagamentos', comparison?.unread?.includes('covenants') && 'covenants'].filter(Boolean) };
}

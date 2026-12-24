// GET /api/finance/economic-twin/events  acontecimentos econômicos lidos das capturas guardadas (ARA-24) e ligados às operações
//      registradas da entidade (ARA-44), com o efeito dos motores existentes. Só leitura: não consulta o Banco Central, não grava
//      evento, não cria missão. Com as_of no passado, só o que já tinha sido coletado naquele dia.
import { createHash } from 'node:crypto';
import { againstLimit, economicEvent, EVENT_KINDS, eventImpact, EVENTS_METHODOLOGY, exposedOperations, FX_WINDOW_DAYS, RATE_RECENT_DAYS, sortEvents } from '../../finance/economic-events.mjs';
import { replayIpca } from '../../finance/bcb-sgs-ipca.mjs';
import { prepareSgsCapture } from '../../finance/sgs-capture.mjs';
import { todayUtc } from '../../finance/economic-twin.mjs';
import { json } from '../../api-core.mjs';
import { query, rest } from './finance-core.mjs';
import { readDeclaredProfile } from './finance-declared-schedule.mjs';
import { loadSnapshotSources, projectSnapshot, scopeAccess, scopeFrom } from './finance-economic-twin.mjs';

// Cada captura traz um ano da série: poucas bastam para o valor atual e para mostrar uma revisão da fonte.
const RECENT_CAPTURES = 5;
const KINDS = Object.keys(EVENT_KINDS);

function verified(rows, seriesId) {
  return rows.map((row) => {
    const collected_at = new Date(row.collected_at).toISOString();
    const checked = prepareSgsCapture({ seriesId, from: row.requested_from, through: row.requested_through, rows: row.rows, collectedAt: collected_at, originUrl: row.origin_url });
    if (row.series_id !== seriesId || checked.content_hash !== row.content_hash) throw new Error('Captura adulterada');
    return { ...row, collected_at, collectedAt: collected_at };
  });
}

/** Capturas da série até o corte. Falha de leitura vira null: "não lido" é diferente de "não existe". */
export async function capturesOf(token, kind, cutoff) {
  const { id } = EVENT_KINDS[kind].series;
  const read = (filter, limit) => rest(token, 'fin_di_captures?select=series_id,requested_from,requested_through,rows,collected_at,origin_url,content_hash'
    + `&series_id=eq.${id}&collected_at=lte.${encodeURIComponent(cutoff)}${filter}&order=collected_at.desc,content_hash.asc&limit=${limit}`);
  try {
    const recent = await read('', RECENT_CAPTURES);
    if (!Array.isArray(recent)) return null;
    // O acumulado até o mês anterior precisa de 13 meses; cada captura traz 12. Uma captura mais antiga completa.
    const oldest = recent.map((r) => r.requested_from).sort()[0];
    const older = kind === 'ipca' && oldest ? await read(`&requested_from=lt.${oldest}`, 1) : [];
    return verified([...recent, ...(Array.isArray(older) ? older : [])], id);
  } catch { return null; }
}

const emptyProfile = { items: [] };

/**
 * A dívida da entidade no corte e o motor de cada indicador sobre ela. `impactOf` recebe o acontecimento de fora: a mesma dívida pode
 * ser medida com outra taxa, o que a verificação de uma missão usa.
 */
export async function loadEventInputs(token, { org, entity, asOf, kinds = KINDS, dues = false, now = () => new Date() }) {
  const cutoff = asOf < todayUtc() ? `${asOf}T23:59:59.999Z` : now().toISOString();
  const [sources, policies, ...captures] = await Promise.all([
    loadSnapshotSources(token, org, asOf),
    rest(token, `fin_events?select=metadata&organization_id=eq.${org}&legal_entity_id=eq.${entity}&event_type=eq.di_monitor_policy&happened_at=lte.${encodeURIComponent(cutoff)}&order=happened_at.desc,id.desc&limit=1`).catch(() => null),
    ...kinds.map((kind) => capturesOf(token, kind, cutoff))
  ]);
  const snapshot = projectSnapshot(sources, org, entity, asOf);
  const terms = new Map();
  for (const row of sources.versions) {
    const key = String(row.contract_id).toLowerCase(), held = terms.get(key);
    if (!held || Number(held.version) < Number(row.version)) terms.set(key, { version: Number(row.version), terms: row.terms ?? {} });
  }
  const policy = Array.isArray(policies) ? policies[0]?.metadata ?? null : null;
  const limitCents = policy?.enabled === true ? Number(policy.cents) : null;
  const byKind = new Map(kinds.map((kind, i) => [kind, captures[i]]));

  const dollars = snapshot.exposures.filter((r) => r.status === 'active' && r.currency === 'USD');
  const profile = kinds.includes('fx') && dollars.length
    ? await readDeclaredProfile(token, { organizationId: org, entityId: entity, asOf }, dollars.map((r) => ({ id: r.facility_id, name: r.name, currency: r.currency, status: 'active' }))).catch(() => emptyProfile) : emptyProfile;
  const fxCashflows = new Map(profile.items.map((i) => [i.facility_id, { status: i.status, reasons: i.reasons, cashflows: i.cashflows }]));

  const impactOf = (event) => {
    const { kind } = event, rows = byKind.get(kind);
    try {
      return eventImpact({ event, exposure: exposedOperations(kind, snapshot.exposures, terms), snapshot, asOf, cutoff, fxCashflows, diCaptures: kind === 'cdi' ? rows ?? [] : [], holidays: policy?.calendar || 'nenhum', dues,
        ipcaObservations: kind === 'ipca' && rows?.length ? replayIpca({ captures: rows, cutoff }).observations : [] });
    } catch { return { status: 'not_calculated', reason: 'engine_refused', stock: null, flow: null, operations: [] }; }
  };
  return { cutoff, snapshot, sources, terms, limitCents, captures: byKind, impactOf };
}

/** Leitura completa dos acontecimentos de uma entidade. `kinds` restringe a um indicador; `dues` traz a variação por parcela. */
export async function readEconomicEvents(token, { org, entity, asOf, kinds = KINDS, dues = false, now = () => new Date() }) {
  const { cutoff, snapshot, terms, limitCents, captures, impactOf } = await loadEventInputs(token, { org, entity, asOf, kinds, dues, now });
  const events = kinds.map((kind) => {
    const rows = captures.get(kind);
    const event = rows === null ? { id: null, kind, state: 'unreadable', before: null, after: null, read_at: null, source: { name: 'Banco Central do Brasil', series: EVENT_KINDS[kind].series.id, page: EVENT_KINDS[kind].series.page } }
      : economicEvent({ kind, captures: rows, cutoff });
    const impact = impactOf(event);
    return { ...event, exposure: exposedOperations(kind, snapshot.exposures, terms), impact, limit: againstLimit(impact, limitCents) };
  });
  const investigations = await eventInvestigations(token, org, entity, events);
  return { cutoff, events: sortEvents(events).map((e) => ({ ...e, investigation: investigations === null ? undefined : investigations.get(e.id) ?? null })), investigations_read: investigations !== null };
}

// Quantas vezes o mesmo acontecimento pode voltar a ser investigado depois de encerrado.
const ATTEMPTS = 5;
/** Chaves determinísticas do acontecimento: a mesma mudança leva todo mundo à mesma investigação, em vez de criar outra. */
export function eventRequestKeys(org, entity, eventId) {
  return Array.from({ length: ATTEMPTS }, (_, n) => {
    const h = createHash('sha256').update(`economic-event:${org}:${entity}:${eventId}:${n}`).digest('hex');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
  });
}
const ACTIVE = ['open', 'paused'];

/** Investigações já abertas para cada acontecimento; null quando a leitura falhou. */
export async function eventInvestigations(token, org, entity, events) {
  const keys = new Map(events.filter((e) => e.id).flatMap((e) => eventRequestKeys(org, entity, e.id).map((key) => [key, e.id])));
  if (!keys.size) return new Map();
  try {
    const rows = await rest(token, `fin_economic_investigations?select=id,title,state,request_key,created_at&organization_id=eq.${org}&legal_entity_id=eq.${entity}&request_key=in.(${[...keys.keys()].join(',')})&order=created_at.desc&limit=100`);
    if (!Array.isArray(rows)) return null;
    const found = new Map();
    for (const row of rows) {
      const id = keys.get(row.request_key), held = found.get(id);
      // A que está em curso vale mais que uma encerrada, mesmo que seja mais antiga.
      if (!held || (!ACTIVE.includes(held.state) && ACTIVE.includes(row.state))) found.set(id, { id: row.id, title: row.title, state: row.state, active: ACTIVE.includes(row.state), used: 0 });
      found.get(id).used = rows.filter((r) => keys.get(r.request_key) === id).length;
    }
    return found;
  } catch { return null; }
}

export async function handleEconomicEvents(req, res, { resource, sub, token, headers }) {
  if (resource !== 'economic-twin' || sub !== 'events' || req.method !== 'GET') return false;
  const params = query(req);
  const { org, entity } = await scopeAccess(token, params);
  const asOf = scopeFrom(params);
  const { cutoff, events, investigations_read } = await readEconomicEvents(token, { org, entity, asOf });
  json(res, 200, {
    ok: true, api_version: EVENTS_METHODOLOGY, as_of: asOf, cutoff, fx_window_days: FX_WINDOW_DAYS, rate_recent_days: RATE_RECENT_DAYS, events, investigations_read,
    boundary: 'Fatos publicados pelo Banco Central, lidos até a data de corte, e as operações registradas que dependem deles. Não é previsão nem recomendação.'
  }, headers);
  return true;
}

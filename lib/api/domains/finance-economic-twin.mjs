import { parseDiCalendar } from '../../finance/contract-terms.mjs';
import { HttpError, json, readBody, clean } from '../../api-core.mjs';
import { entityFilter, requireUuid, query, rest, rpc, memberOrganization } from './finance-core.mjs';
import { pagedRows } from './finance-paged-rows.mjs';
import { projectCovenantStress } from '../../finance/covenant-stress.mjs';
import { projectDiExposureSnapshot, todayUtc, validDay } from '../../finance/economic-twin.mjs';
import { ipcaCoverage } from '../../finance/economic-twin-ipca.mjs';
import { projectEconomicImpactReading, expectedBusinessWindow, baselineGap, exposuresAwaitingBaseline, BASELINE_WINDOW_DEFAULT, BASELINE_MAX_LAG_DAYS } from '../../finance/economic-impact-read.mjs';
import { fetchSgsDiRows } from '../../finance/bcb-sgs-di.mjs';
import { HISTORICAL_EPISODES, episodeOf, fetchRangeFor, replayEvent } from '../../finance/economic-replay.mjs';
import { fetchSgsSeriesRows, latestKnownObservation, SGS_SERIES_IDS } from '../../finance/bcb-sgs-series.mjs';
import { replayIpca } from '../../finance/bcb-sgs-ipca.mjs';
import { prepareSgsCapture } from '../../finance/sgs-capture.mjs';

// Economic Digital Twin (ARA-44): leitura as-of das exposições ao DI e leitura integrada de impacto
// (ARA-27 + ARA-24). Todas as leituras usam o JWT do usuário (RLS); nenhuma credencial privilegiada.
// Falha de leitura, resposta incompleta ou volume acima do limite não geram resposta parcial.
//
// GET  /api/finance/economic-twin/di-exposures   snapshot as-of (somente leitura).
// POST /api/finance/economic-twin/di-impact      leitura integrada: não grava nada; a série DI é
//      consultada na fonte oficial (SGS 12) e só vale para cortes cuja captura foi coletada até o corte.
//      Com `covenant_premises`, devolve também a margem estimada dos covenants de índice indicados
//      (ARA-27, covenant-stress.mjs), lidos sob RLS na organização e na entidade.
// GET  /api/finance/economic-twin/market-series  última observação oficial conhecida agora de uma série
//      do catálogo verificado (ARA-24): Selic diária, Meta Selic e dólar venda.
//
// Facilities são lidas no escopo da organização (não só da entidade), porque uma
// facility movida após a data de corte precisa ser reconstruída a partir do histórico.

const FACILITY_LIMIT = 2000;
const VERSION_LIMIT = 10000;
const BALANCE_LIMIT = 10000;
const HISTORY_LIMIT = 10000;
const PREMISE_KEYS = ['startDate', 'termMonths', 'system', 'holidays', 'source', 'feesAmount', 'graceMonths', 'settlement'];

// Lê uma coleção completa, ou falha. O corte da fonte abaixo do limite pedido (db-max-rows) é resolvido por páginas;
// só é completa quando as linhas em mãos são exatamente o total e ele cabe no limite da projeção.
export async function completeRows(token, resource, limit, only = {}) {
  const { rows, count, complete } = await pagedRows(token, resource, limit, { ...only, whole: true });
  if (!rows) {
    throw new HttpError(502, 'Fonte operacional indisponível. Tente novamente.', 'invalid_operational_response');
  }
  if (count >= limit) throw new HttpError(422, 'Volume acima do limite desta projeção. Reduza o recorte da entidade.', 'di_snapshot_too_large');
  if (!complete) {
    throw new HttpError(502, 'Fonte operacional truncada. Tente novamente.', 'operational_response_truncated');
  }
  return rows;
}

/**
 * As operações de um recorte: `null` quando não há recorte. O que é de uma operação (pagamento, parcela, saldo) segue a empresa dela, que
 * pode ter mudado depois do registro.
 */
export async function facilitiesOf(token, { org, entity = null, provider = null }) {
  if (!entity && !provider) return null;
  return completeRows(token, `fin_facilities?select=id,legal_entity_id&organization_id=eq.${org}${entity ? `&legal_entity_id=${entityFilter(entity)}` : ''}${provider ? `&provider_id=eq.${provider}` : ''}&order=id.asc&limit=${FACILITY_LIMIT}`, FACILITY_LIMIT);
}
export const facilityIds = (token, scope) => facilitiesOf(token, scope).then((rows) => rows && rows.map((row) => row.id));

export function scopeFrom(params) {
  const asOf = clean(params.get('as_of')) || todayUtc();
  if (!validDay(asOf)) throw new HttpError(400, 'as_of: data no formato AAAA-MM-DD.', 'invalid_as_of');
  if (asOf > todayUtc()) throw new HttpError(400, 'as_of não pode ser posterior à data atual.', 'invalid_as_of');
  return asOf;
}

// Fontes do snapshot no escopo da organização, sob RLS. Quem lê o grupo projeta várias entidades sobre a mesma leitura.
/** `historyFrom` recua só a leitura do histórico: com ele, as mesmas linhas reconstroem dois momentos (a comparação do Twin). */
export async function loadSnapshotSources(token, org, asOf, { historyFrom = null } = {}) {
  const cutoff = `${asOf}T23:59:59.999Z`;
  // Monetário e percentual em texto: evita perda de precisão do JSON numérico.
  const facilities = await completeRows(token,
    `fin_facilities?select=id,organization_id,legal_entity_id,contract_id,name,currency,indexer,spread_pct_year::text,amortization,starts_on,maturity_on,status,created_at${historyFrom ? ',provider_id,schedule_version' : ''}&organization_id=eq.${org}&order=id.asc&limit=${FACILITY_LIMIT}`, FACILITY_LIMIT);
  const [versions, balances, facilityHistory] = await Promise.all([
    completeRows(token, `fin_contract_versions?select=contract_id,organization_id,version,effective_from,recorded_at,terms&organization_id=eq.${org}&effective_from=lte.${asOf}&recorded_at=lte.${encodeURIComponent(cutoff)}&limit=${VERSION_LIMIT}`, VERSION_LIMIT, { contracts: facilities.map((row) => row.contract_id).filter(Boolean) }),
    completeRows(token, `fin_facility_balances?select=facility_id,organization_id,as_of,recorded_at,outstanding_amount::text&organization_id=eq.${org}&as_of=lte.${asOf}&recorded_at=lte.${encodeURIComponent(cutoff)}&order=as_of.desc&limit=${BALANCE_LIMIT}`, BALANCE_LIMIT, { facilities: facilities.map((row) => row.id) }),
    completeRows(token, `fin_facility_history?select=facility_id,organization_id,changed_at,previous${historyFrom ? ',current' : ''}&organization_id=eq.${org}&changed_at=gt.${encodeURIComponent(historyFrom ?? cutoff)}&order=changed_at.asc&limit=${HISTORY_LIMIT}`, HISTORY_LIMIT)
  ]);
  return { facilities, facilityHistory, versions, balances };
}

export function projectSnapshot(sources, org, entity, asOf, cutoff = undefined) {
  try {
    return projectDiExposureSnapshot({ organizationId: org, entityId: entity, asOf, cutoff, ...sources });
  } catch {
    // Identidade duplicada ou ausente indica resposta inconsistente da fonte, não erro do cliente.
    throw new HttpError(502, 'Fonte operacional inconsistente. Tente novamente.', 'invalid_operational_response');
  }
}

export async function loadSnapshot(token, org, entity, asOf) {
  return projectSnapshot(await loadSnapshotSources(token, org, asOf), org, entity, asOf);
}

export async function scopeAccess(token, params) {
  const organization = await memberOrganization(token, params.get('organization_id'), ['BUYER']);
  // UUID é aceito em qualquer caixa; o snapshot compara ids normalizados (minúsculas).
  const entity = requireUuid(params.get('legal_entity_id'), 'legal_entity_id').toLowerCase();
  const entityRows = await rest(token, `fin_legal_entities?select=id&organization_id=eq.${organization.id}&id=eq.${entity}&limit=1`);
  if (!entityRows?.length) throw new HttpError(404, 'Entidade indisponível para esta conta.', 'entity_not_found');
  return { org: organization.id, entity };
}

// Premissas por exposição vêm do chamador: cronograma, carência e calendário não são presumidos.
export function premisesFrom(input) {
  if (input === undefined || input === null) return {};
  if (typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, 'premises: objeto por facility_id.', 'invalid_premises');
  const out = {};
  for (const [facilityId, value] of Object.entries(input)) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(facilityId)) {
      throw new HttpError(400, 'premises: chave inválida.', 'invalid_premises');
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'premises: cada premissa é um objeto.', 'invalid_premises');
    out[facilityId.toLowerCase()] = Object.fromEntries(PREMISE_KEYS.filter((key) => key in value).map((key) => [key, value[key]]));
  }
  return out;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COVENANT_PREMISE_KEYS = ['formula', 'numerator_amount', 'numerator_source', 'other_amount', 'other_source', 'window_months'];
const COVENANT_LIMIT = 50;

export function covenantPremisesFrom(input) {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, 'covenant_premises: objeto por obrigação.', 'invalid_covenant_premises');
  const entries = Object.entries(input);
  if (entries.length < 1 || entries.length > COVENANT_LIMIT) throw new HttpError(400, `covenant_premises: de 1 a ${COVENANT_LIMIT} obrigações.`, 'invalid_covenant_premises');
  const out = {};
  for (const [id, value] of entries) {
    if (!UUID.test(id) || !value || typeof value !== 'object' || Array.isArray(value)) {
      throw new HttpError(400, 'covenant_premises: chave ou premissa inválida.', 'invalid_covenant_premises');
    }
    const key = id.toLowerCase();
    if (key in out) throw new HttpError(400, 'covenant_premises: obrigação repetida.', 'invalid_covenant_premises');
    out[key] = Object.fromEntries(COVENANT_PREMISE_KEYS.filter((name) => name in value).map((name) => [name, value[name]]));
  }
  return out;
}

// Covenant registrado depois do corte, ou de outra entidade, não entra: fica com motivo.
export async function loadCovenants(token, org, entity, cutoff, ids) {
  const list = `(${ids.join(',')})`;
  const [obligations, covenants] = await Promise.all([
    completeRows(token, `fin_obligations?select=id,contract_id,legal_entity_id,title,kind,status,created_at&organization_id=eq.${org}&id=in.${list}&limit=${COVENANT_LIMIT + 1}`, COVENANT_LIMIT + 1),
    completeRows(token, `fin_covenants?select=obligation_id,metric,operator,threshold::text,unit,currency&organization_id=eq.${org}&obligation_id=in.${list}&limit=${COVENANT_LIMIT + 1}`, COVENANT_LIMIT + 1)
  ]);
  const terms = new Map(covenants.map((row) => [String(row.obligation_id).toLowerCase(), row]));
  return obligations.map((row) => {
    const id = String(row.id).toLowerCase();
    const rule = terms.get(id) ?? {};
    const outOfScope = String(row.legal_entity_id ?? '').toLowerCase() !== entity
      ? 'covenant_outside_entity'
      : !(Date.parse(row.created_at) <= Date.parse(cutoff)) ? 'covenant_registered_after_cutoff' : null;
    return { ...rule, obligation_id: id, contract_id: row.contract_id, title: row.title, kind: row.kind, status: row.status, out_of_scope_reason: outOfScope };
  });
}

// PostgREST serializes timestamptz with an offset. Replay requires canonical UTC.
async function historyAt(token, seriesId, from, cutoff, through) {
  const rows = await completeRows(token, 'fin_di_captures?select=series_id,requested_from,requested_through,rows,collected_at,origin_url,content_hash' +
    '&series_id=eq.' + seriesId + '&requested_through=gte.' + from +
    (through ? '&requested_from=lte.' + through : '') +
    '&collected_at=lte.' + encodeURIComponent(cutoff) + '&order=collected_at.desc,content_hash.asc&limit=801', 801);
  if (through) {
    for (const row of rows) {
      const checked = prepareSgsCapture({ seriesId, from: row.requested_from, through: row.requested_through,
        rows: row.rows, collectedAt: new Date(row.collected_at).toISOString(), originUrl: row.origin_url });
      if (row.series_id !== seriesId || checked.content_hash !== row.content_hash) throw new Error('Captura adulterada');
    }
  } else if (seriesId === 433) replayIpca({ captures: rows.map(row => ({ ...row, collected_at: new Date(row.collected_at).toISOString() })), cutoff });
  return rows.map(row => ({
    rows: row.rows, collectedAt: new Date(row.collected_at).toISOString(),
    origin_url: row.origin_url, content_hash: row.content_hash
  }));
}

// Server-side contract for consumers that need the monthly history, not just
// the latest market observation. The caller supplies an authenticated JWT;
// the capture table's RLS applies and no current BCB request fills past gaps.
export async function readIpcaReplay(token, { cutoff }) {
  const instant = new Date(cutoff);
  if (typeof cutoff !== 'string' || !Number.isFinite(instant.getTime()) || instant.toISOString() !== cutoff) {
    throw new HttpError(400, 'Corte UTC inválido.', 'invalid_cutoff');
  }
  const from = new Date(instant.getTime() - 731 * 86400000).toISOString().slice(0, 10);
  const rows = await completeRows(token, 'fin_di_captures?select=series_id,requested_from,requested_through,rows,collected_at,origin_url,content_hash' +
    '&series_id=eq.433&requested_through=gte.' + from +
    '&collected_at=lte.' + encodeURIComponent(cutoff) + '&order=collected_at.desc,content_hash.asc&limit=801', 801);
  return replayIpca({ captures: rows.map(row => ({ ...row, collected_at: new Date(row.collected_at).toISOString() })), cutoff });
}

/**
 * Leitura integrada recalculada no servidor, sob o JWT do usuário (RLS). Usada pela rota
 * di-impact e pelas missões econômicas (ARA-43), que nunca aceitam a leitura do cliente.
 * `body` traz só parâmetros declarados (choque, janela, feriados, premissas).
 */
export async function prepareEconomicImpact(token, { org, entity, asOf, body, fetchSgs = fetch, loadedSnapshot }) {
  const windowBusinessDays = body.window_business_days ?? BASELINE_WINDOW_DEFAULT;
  if (!Number.isInteger(windowBusinessDays)) throw new HttpError(400, 'window_business_days: inteiro.', 'invalid_window');
  const holidays = body.holidays ?? 'nenhum';
  if (typeof holidays !== 'string') throw new HttpError(400, 'holidays: texto AAAA-MM-DD separado por vírgula, ou "nenhum".', 'invalid_calendar');
  const premisesByFacility = premisesFrom(body.premises);

  // Only server-side callers can supply an already authorized snapshot.
  const snapshot = loadedSnapshot ?? await loadSnapshot(token, org, entity, asOf);
  if (snapshot.as_of !== asOf || snapshot.scope.organization_id !== org || snapshot.scope.legal_entity_id !== entity) {
    throw new HttpError(400, 'O saldo escolhido não pertence ao recorte da simulação.', 'invalid_snapshot_scope');
  }
  const expected = expectedBusinessWindow({ asOf, windowBusinessDays, holidays });
  if (!expected.ok) throw new HttpError(400, 'Janela de referência DI inválida.', expected.reason);

  // A janela pode terminar até BASELINE_MAX_LAG_DAYS antes de `asOf` (política latest_known): as capturas e a consulta
  // do dia começam esse tanto antes, sem passar do limite de 366 dias da consulta ao SGS.
  const lagFrom = new Date(Math.max(Date.parse(expected.from) - BASELINE_MAX_LAG_DAYS * 86400000, Date.parse(asOf) - 366 * 86400000)).toISOString().slice(0, 10);
  const captures = await historyAt(token, 12, lagFrom, snapshot.cutoff);
  let sourceStatus = captures.length ? 'stored' : 'unavailable';
  if (asOf === todayUtc()) {
    try {
      const captured = await fetchSgsDiRows({ from: lagFrom, through: asOf }, { fetcher: fetchSgs });
      if (captured.collectedAt <= snapshot.cutoff) {
        captures.push(captured);
        sourceStatus = 'consulted';
      }
    } catch {
      // A falha da fonte não invalida capturas anteriores. O replay exige cobertura integral.
    }
  }

  // `only`: a mesma leitura para parte das operações, sem consultar a fonte de novo. A soma das partes é o agregado.
  const project = (shockPp, only = null) => {
    const reading = projectEconomicImpactReading({
      snapshot: only ? { ...snapshot, exposures: snapshot.exposures.filter((row) => only.includes(row.facility_id)) } : snapshot,
      asOf, baselinePolicy: 'latest_known', captures, windowBusinessDays, holidays, shockPp,
      premisesByFacility: only ? Object.fromEntries(Object.entries(premisesByFacility).filter(([id]) => only.includes(id))) : premisesByFacility
    });
    if (!reading.ok) throw new HttpError(422, 'Premissas ou choque inválidos para esta leitura.', reading.reason);
    return reading;
  };
  // Só para a tela explicar uma linha de base ausente (qual dia útil falta, quais operações esperam o cálculo).
  // Fica fora da leitura: não muda o resultado nem o hash das etapas de investigação.
  const baselineHelp = (reading) => reading?.calculation?.status !== 'baseline_unavailable' ? null : {
    gap: reading.calculation.reason === 'baseline_capture_incomplete'
      ? baselineGap({ captures, cutoff: snapshot.cutoff, asOf, windowBusinessDays, holidays })
      : null,
    awaiting: exposuresAwaitingBaseline({ snapshot, premisesByFacility })
  };
  // Nome de cada operação, para a tela. Também fora da leitura e do hash dela.
  const names = Object.fromEntries(snapshot.exposures.filter((e) => e.name).map((e) => [e.facility_id, e.name]));
  return { project, captures, sourceStatus, baselineHelp, names };
}

export async function readEconomicImpact(token, { org, entity, asOf, body, fetchSgs = fetch }) {
  const shockPp = body.shock_pp ?? '0';
  if (typeof shockPp !== 'string') throw new HttpError(400, 'shock_pp: texto decimal.', 'invalid_shock');
  const covenantPremises = covenantPremisesFrom(body.covenant_premises);
  const { project, captures, sourceStatus, baselineHelp, names } = await prepareEconomicImpact(token, { org, entity, asOf, body, fetchSgs });
  const reading = project(shockPp);
  let covenantStress = null;
  if (covenantPremises) {
    const covenants = await loadCovenants(token, org, entity, reading.cutoff, Object.keys(covenantPremises));
    covenantStress = projectCovenantStress({ reading, covenants, premisesByCovenant: covenantPremises });
    if (!covenantStress.ok) throw new HttpError(422, 'Premissas de covenant inválidas para esta leitura.', covenantStress.reason);
  }
  return { reading, captures, covenantStress, sourceStatus, baselineHelp: baselineHelp(reading), names };
}

async function handleDiImpact(req, res, { token, headers, params, fetchSgs }) {
  const { org, entity } = await scopeAccess(token, params);
  const asOf = scopeFrom(params);
  const body = await readBody(req);
  const { reading, captures, covenantStress, sourceStatus, baselineHelp, names } = await readEconomicImpact(token, { org, entity, asOf, body, fetchSgs });
  json(res, 200, {
    ...reading,
    operation_names: names,
    baseline_gap: baselineHelp?.gap ?? null,
    awaiting_baseline: baselineHelp ? { count: baselineHelp.awaiting.length, facility_ids: baselineHelp.awaiting } : null,
    captures: captures.map(({ collectedAt, origin_url, content_hash }) => ({ collected_at: collectedAt, origin_url, content_hash })),
    covenant_stress: covenantStress,
    source_status: sourceStatus,
    boundary: 'Estimativa dependente de premissas declaradas, a partir de CDI observado e de um choque declarado. Não é valor contratual, não é realizado e não aprova ações.'
  }, headers);
}

const MARKET_WINDOW_DAYS = 30;

// Série pública, mas a consulta exige membro BUYER: a rota não é um proxy aberto para o BCB.
// Com as_of, somente evidências persistidas até o corte.
export async function readMarketObservation(token, { seriesId, historical, through, fetchSgs, now = () => new Date() }) {
  const from = new Date(Date.parse(through) - (seriesId === 433 ? 120 : MARKET_WINDOW_DAYS) * 86400000).toISOString().slice(0, 10);
  let cutoff = historical ? through + 'T23:59:59.999Z' : now().toISOString();
  const captures = await historyAt(token, seriesId, from, cutoff);
  let sourceStatus = captures.length ? 'stored' : 'unavailable';
  if (!historical) {
    try {
      const captured = await fetchSgsSeriesRows({ seriesId, from, through }, { fetcher: fetchSgs, now });
      captures.push(captured);
      cutoff = captured.collectedAt;
      sourceStatus = 'consulted';
    } catch {
      // Sem captura conhecida, latestKnownObservation devolve unavailable.
    }
  }
  return { reading: latestKnownObservation({ seriesId, captures, cutoff }), sourceStatus, window: { from, through } };
}

async function handleMarketSeries(res, { token, headers, params, fetchSgs, now = () => new Date() }) {
  await memberOrganization(token, params.get('organization_id'), ['BUYER']);
  const seriesId = Number(clean(params.get('series_id')));
  if (!SGS_SERIES_IDS.includes(seriesId)) {
    throw new HttpError(400, `series_id: uma das séries verificadas (${SGS_SERIES_IDS.join(', ')}).`, 'invalid_series');
  }
  const historical = params.has('as_of');
  const through = historical ? scopeFrom(params) : now().toISOString().slice(0, 10);
  let result;
  if (params.has('history_from')) {
    const from = params.get('history_from');
    if (!historical || !validDay(params.get('as_of')) || !validDay(from) || from > through ||
        Date.parse(through) - Date.parse(from) > 366 * 86400000) {
      throw new HttpError(400, 'history_from exige as_of explícito e uma janela de até 367 dias corridos.', 'invalid_market_window');
    }
    const endOfDay = through + 'T23:59:59.999Z';
    const requestedAt = now().toISOString();
    const cutoff = endOfDay < requestedAt ? endOfDay : requestedAt;
    const window = { from, through };
    const captures = await historyAt(token, seriesId, from, cutoff, through);
    const reading = latestKnownObservation({ seriesId, captures, cutoff, window });
    result = { reading, window, sourceStatus: reading.observation ? 'stored' : 'unavailable' };
  } else {
    result = await readMarketObservation(token, { seriesId, historical, through, fetchSgs, now });
  }
  const { reading, sourceStatus, window } = result;
  json(res, 200, {
    ok: true,
    ...reading,
    source_status: sourceStatus,
    window,
    boundary: 'Observação oficial publicada pelo Banco Central, conhecida no corte. Não é projeção nem recomendação.'
  }, headers);
}

// Replay histórico (historical-cdi-replay-v1): consulta a série oficial nas duas pontas do episódio e devolve o evento
// observado e a variação. Só leitura: nada vira captura do monitor, evento material, investigação ou missão. Aplicar a
// variação à dívida é um passo separado (di-impact com o choque declarado), pedido pela pessoa.
const REPLAY_REASONS = { series_invalid: 'A série oficial veio em formato inesperado.', window_incomplete: 'A série oficial não trouxe 21 datas publicadas na janela.',
  window_stale: 'A última data publicada está longe demais da data do episódio.' };
async function handleDiReplay(res, { token, headers, params, fetchSgs }) {
  await memberOrganization(token, params.get('organization_id'), ['BUYER']);
  if (!params.has('episode')) {
    return json(res, 200, { ok: true, episodes: HISTORICAL_EPISODES.map(({ key, title, from, to }) => ({ key, title, from, to })) }, headers);
  }
  const episode = episodeOf(clean(params.get('episode')));
  if (!episode) throw new HttpError(400, 'episode: um dos episódios históricos do catálogo.', 'invalid_episode');
  let start, end;
  try {
    [start, end] = await Promise.all([fetchSgsDiRows(fetchRangeFor(episode.from), { fetcher: fetchSgs }), fetchSgsDiRows(fetchRangeFor(episode.to), { fetcher: fetchSgs })]);
  } catch {
    throw new HttpError(503, 'A série oficial do CDI não respondeu agora. Nada foi calculado; tente de novo.', 'replay_source_unavailable');
  }
  const event = replayEvent({ episode, start, end });
  if (!event.ok) throw new HttpError(502, `${REPLAY_REASONS[event.reason] || 'A série oficial não sustenta o episódio.'} Nada foi calculado.`, 'replay_source_invalid');
  json(res, 200, { ok: true, event }, headers);
}

async function handleDiCapture(res, { token, headers, params }) {
  await memberOrganization(token, params.get('organization_id'), ['BUYER']);
  const asOf = scopeFrom(params);
  const nextDay = new Date(Date.parse(asOf + 'T00:00:00.000Z') + 86400000).toISOString();
  const rows = await rest(token, 'fin_di_captures?select=series_id,requested_from,requested_through,collected_at,origin_url,rows,content_hash' +
    '&series_id=eq.12&collected_at=lt.' + encodeURIComponent(nextDay) + '&order=collected_at.desc,content_hash.asc&limit=1');
  if (!Array.isArray(rows)) throw new HttpError(502, 'Capturas DI indisponíveis.', 'invalid_operational_response');
  const capture = rows[0] ?? null;
  json(res, 200, {
    ok: true, series_id: 12, as_of: asOf,
    status: capture ? 'available' : 'unavailable',
    reason: capture ? null : 'no_capture_known_at_cutoff',
    capture
  }, headers);
}

/**
 * @returns {Promise<boolean>} true quando a rota foi tratada aqui.
 */
export async function handleEconomicTwin(req, res, { resource, sub, token, headers, fetchSgs = fetch }) {
  if (resource !== 'economic-twin') return false;
  if (sub === 'di-monitor' && ['GET', 'POST'].includes(req.method)) {
    const { org, entity } = await scopeAccess(token, query(req));
    if (req.method === 'POST') {
      const body = await readBody(req);
      const calendar = parseDiCalendar(body.calendar);
      if (typeof body.enabled !== 'boolean' || (body.enabled && (
        !Number.isSafeInteger(body.threshold_cents) || body.threshold_cents < 1 || body.threshold_cents > 99999999999999 ||
        typeof body.calendar !== 'string' || body.calendar.length > 2000 || !calendar.ok
      ))) throw new HttpError(400, 'Informe limite positivo em centavos e calendário explícito.', 'invalid_monitor_policy');
      const id = await rpc(token, 'fin_di_policy', {
        p_org: org, p_entity: entity, p_enabled: body.enabled,
        p_cents: body.enabled ? body.threshold_cents : null,
        p_calendar: body.enabled ? calendar.holidays.join(',') || 'nenhum' : null,
        p_expected: body.version == null ? null : requireUuid(body.version, 'version')
      });
      json(res, 200, { ok: true, version: id }, headers);
      return true;
    }
    const events = (filter, limit) => rest(token, 'fin_events?select=id,happened_at,event_type,metadata' +
      `&organization_id=eq.${org}&legal_entity_id=eq.${entity}&event_type=${filter}&order=happened_at.desc,id.desc&limit=${limit}`);
    const [policies, latest, material] = await Promise.all([
      events('eq.di_monitor_policy', 1), events('in.(di_monitor_assessed,di_material,di_monitor_retry)', 1), events('eq.di_material', 20)
    ]);
    if (![policies, latest, material].every(Array.isArray)) throw new HttpError(502, 'Monitor indisponível.', 'invalid_operational_response');
    json(res, 200, { ok: true, policy: policies[0] ?? null, latest: latest[0] ?? null, material }, headers);
    return true;
  }
  if (sub === 'di-captures' && req.method === 'GET') {
    await handleDiCapture(res, { token, headers, params: query(req) });
    return true;
  }
  if (sub === 'di-impact' && req.method === 'POST') {
    await handleDiImpact(req, res, { token, headers, params: query(req), fetchSgs });
    return true;
  }
  if (sub === 'di-replay' && req.method === 'GET') {
    await handleDiReplay(res, { token, headers, params: query(req), fetchSgs });
    return true;
  }
  if (sub === 'market-series' && req.method === 'GET') {
    await handleMarketSeries(res, { token, headers, params: query(req), fetchSgs });
    return true;
  }
  if (sub !== 'di-exposures' || req.method !== 'GET') return false;
  const params = query(req);
  const { org, entity } = await scopeAccess(token, params);
  const asOf = scopeFrom(params);
  const snapshot = await loadSnapshot(token, org, entity, asOf);
  json(res, 200, {
    ok: true,
    ...snapshot,
    ipca: ipcaCoverage(snapshot),
    boundary: 'Projeção de exposições ao DI a partir dos registros da empresa. Não calcula impacto, não aprova ações e não substitui contabilidade.'
  }, headers);
  return true;
}

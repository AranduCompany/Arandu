import { HttpError, json, readBody, clean } from '../../api-core.mjs';
import { requireUuid, query, rest, memberOrganization } from './finance-core.mjs';
import { userSupabaseRequest } from '../../supabase.mjs';
import { projectDiExposureSnapshot, todayUtc, validDay } from '../../finance/economic-twin.mjs';
import { projectEconomicImpactReading, expectedBusinessWindow, BASELINE_WINDOW_DEFAULT } from '../../finance/economic-impact-read.mjs';
import { fetchSgsDiRows } from '../../finance/bcb-sgs-di.mjs';
import { fetchSgsSeriesRows, latestKnownObservation, SGS_SERIES_IDS } from '../../finance/bcb-sgs-series.mjs';

// Economic Digital Twin (ARA-44): leitura as-of das exposições ao DI e leitura integrada de impacto
// (ARA-27 + ARA-24). Todas as leituras usam o JWT do usuário (RLS); nenhuma credencial privilegiada.
// Falha de leitura, resposta incompleta ou volume acima do limite não geram resposta parcial.
//
// GET  /api/finance/economic-twin/di-exposures   snapshot as-of (somente leitura).
// POST /api/finance/economic-twin/di-impact      leitura integrada: não grava nada; a série DI é
//      consultada na fonte oficial (SGS 12) e só vale para cortes cuja captura foi coletada até o corte.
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
const inList = (ids) => `(${ids.join(',')})`;

// Lê uma coleção completa. O limite do cliente não basta: o PostgREST pode cortar a resposta
// abaixo dele (db-max-rows). Com count=exact, o total real vem em Content-Range; só é completa
// quando as linhas recebidas são exatamente esse total e o total cabe no limite da projeção.
async function completeRows(token, resource, limit) {
  const result = await userSupabaseRequest(token, resource, { prefer: 'count=exact', returnMetadata: true });
  const rows = result?.data;
  if (!Array.isArray(rows) || !Number.isSafeInteger(result.count)) {
    throw new HttpError(502, 'Fonte operacional indisponível. Tente novamente.', 'invalid_operational_response');
  }
  if (result.count >= limit) throw new HttpError(422, 'Volume acima do limite desta projeção. Reduza o recorte da entidade.', 'di_snapshot_too_large');
  if (rows.length !== result.count) {
    throw new HttpError(502, 'Fonte operacional truncada. Tente novamente.', 'operational_response_truncated');
  }
  return rows;
}

function scopeFrom(params) {
  const asOf = clean(params.get('as_of')) || todayUtc();
  if (!validDay(asOf)) throw new HttpError(400, 'as_of: data no formato AAAA-MM-DD.', 'invalid_as_of');
  if (asOf > todayUtc()) throw new HttpError(400, 'as_of não pode ser posterior à data atual.', 'invalid_as_of');
  return asOf;
}

async function loadSnapshot(token, org, entity, asOf) {
  const cutoff = `${asOf}T23:59:59.999Z`;
  // Monetário e percentual em texto: evita perda de precisão do JSON numérico.
  const facilities = await completeRows(token,
    `fin_facilities?select=id,organization_id,legal_entity_id,contract_id,name,currency,indexer,spread_pct_year::text,status,created_at&organization_id=eq.${org}&order=id.asc&limit=${FACILITY_LIMIT}`, FACILITY_LIMIT);
  const contractIds = [...new Set(facilities.map((row) => row.contract_id).filter(Boolean))];
  const facilityIds = facilities.map((row) => row.id);
  const [versions, balances, facilityHistory] = await Promise.all([
    contractIds.length
      ? completeRows(token, `fin_contract_versions?select=contract_id,organization_id,version,effective_from,recorded_at,terms&organization_id=eq.${org}&contract_id=in.${inList(contractIds)}&effective_from=lte.${asOf}&recorded_at=lte.${encodeURIComponent(cutoff)}&limit=${VERSION_LIMIT}`, VERSION_LIMIT)
      : [],
    facilityIds.length
      ? completeRows(token, `fin_facility_balances?select=facility_id,organization_id,as_of,recorded_at,outstanding_amount::text&organization_id=eq.${org}&facility_id=in.${inList(facilityIds)}&as_of=lte.${asOf}&recorded_at=lte.${encodeURIComponent(cutoff)}&order=as_of.desc&limit=${BALANCE_LIMIT}`, BALANCE_LIMIT)
      : [],
    completeRows(token, `fin_facility_history?select=facility_id,organization_id,changed_at,previous&organization_id=eq.${org}&changed_at=gt.${encodeURIComponent(cutoff)}&order=changed_at.asc&limit=${HISTORY_LIMIT}`, HISTORY_LIMIT)
  ]);

  try {
    return projectDiExposureSnapshot({
      organizationId: org, entityId: entity, asOf, facilities, facilityHistory, versions, balances
    });
  } catch {
    // Identidade duplicada ou ausente indica resposta inconsistente da fonte, não erro do cliente.
    throw new HttpError(502, 'Fonte operacional inconsistente. Tente novamente.', 'invalid_operational_response');
  }
}

async function scopeAccess(token, params) {
  const organization = await memberOrganization(token, params.get('organization_id'), ['BUYER']);
  // UUID é aceito em qualquer caixa; o snapshot compara ids normalizados (minúsculas).
  const entity = requireUuid(params.get('legal_entity_id'), 'legal_entity_id').toLowerCase();
  const entityRows = await rest(token, `fin_legal_entities?select=id&organization_id=eq.${organization.id}&id=eq.${entity}&limit=1`);
  if (!entityRows?.length) throw new HttpError(404, 'Entidade indisponível para esta conta.', 'entity_not_found');
  return { org: organization.id, entity };
}

// Premissas por exposição vêm do chamador: cronograma, carência e calendário não são presumidos.
function premisesFrom(input) {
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

async function handleDiImpact(req, res, { token, headers, params, fetchSgs }) {
  const { org, entity } = await scopeAccess(token, params);
  const asOf = scopeFrom(params);
  const body = await readBody(req);
  const windowBusinessDays = body.window_business_days ?? BASELINE_WINDOW_DEFAULT;
  if (!Number.isInteger(windowBusinessDays)) throw new HttpError(400, 'window_business_days: inteiro.', 'invalid_window');
  const holidays = body.holidays ?? 'nenhum';
  if (typeof holidays !== 'string') throw new HttpError(400, 'holidays: texto AAAA-MM-DD separado por vírgula, ou "nenhum".', 'invalid_calendar');
  const shockPp = body.shock_pp ?? '0';
  if (typeof shockPp !== 'string') throw new HttpError(400, 'shock_pp: texto decimal.', 'invalid_shock');
  const premisesByFacility = premisesFrom(body.premises);

  const snapshot = await loadSnapshot(token, org, entity, asOf);
  const expected = expectedBusinessWindow({ asOf, windowBusinessDays, holidays });
  if (!expected.ok) throw new HttpError(400, 'Janela de referência DI inválida.', expected.reason);

  // A série é consultada agora. Para um corte anterior, a captura de hoje não é conhecimento do corte,
  // e o módulo recusa o baseline (baseline_capture_incomplete). Falha da fonte vira motivo, não zero.
  let captures = [];
  let sourceStatus = 'consulted';
  try {
    const captured = await fetchSgsDiRows({ from: expected.from, through: asOf }, { fetcher: fetchSgs });
    captures = [{ rows: captured.rows, collectedAt: captured.collectedAt, origin_url: captured.origin_url }];
  } catch {
    sourceStatus = 'unavailable';
  }

  const reading = projectEconomicImpactReading({
    snapshot, asOf, captures, windowBusinessDays, holidays, shockPp, premisesByFacility
  });
  if (!reading.ok) throw new HttpError(422, 'Premissas ou choque inválidos para esta leitura.', reading.reason);
  json(res, 200, {
    ...reading,
    source_status: sourceStatus,
    boundary: 'Estimativa dependente de premissas declaradas, a partir de CDI observado e de um choque declarado. Não é valor contratual, não é realizado e não aprova ações.'
  }, headers);
}

const MARKET_WINDOW_DAYS = 30;

// Série pública, mas a consulta exige membro BUYER: a rota não é um proxy aberto para o BCB.
// O corte é o instante da consulta; um corte passado exigiria captura feita naquela data.
async function handleMarketSeries(res, { token, headers, params, fetchSgs, now = () => new Date() }) {
  await memberOrganization(token, params.get('organization_id'), ['BUYER']);
  const seriesId = Number(clean(params.get('series_id')));
  if (!SGS_SERIES_IDS.includes(seriesId)) {
    throw new HttpError(400, `series_id: uma das séries verificadas (${SGS_SERIES_IDS.join(', ')}).`, 'invalid_series');
  }
  const through = now().toISOString().slice(0, 10);
  const from = new Date(Date.parse(`${through}T00:00:00Z`) - MARKET_WINDOW_DAYS * 86400000).toISOString().slice(0, 10);
  let captures = [];
  let sourceStatus = 'consulted';
  try {
    const captured = await fetchSgsSeriesRows({ seriesId, from, through }, { fetcher: fetchSgs, now });
    captures = [{ rows: captured.rows, collectedAt: captured.collectedAt }];
  } catch {
    sourceStatus = 'unavailable';
  }
  const cutoff = captures[0]?.collectedAt ?? now().toISOString();
  const reading = latestKnownObservation({ seriesId, captures, cutoff });
  json(res, 200, {
    ok: true,
    ...reading,
    source_status: sourceStatus,
    window: { from, through },
    boundary: 'Observação oficial publicada pelo Banco Central, como coletada agora. Não é projeção nem recomendação.'
  }, headers);
}

/**
 * @returns {Promise<boolean>} true quando a rota foi tratada aqui.
 */
export async function handleEconomicTwin(req, res, { resource, sub, token, headers, fetchSgs = fetch }) {
  if (resource !== 'economic-twin') return false;
  if (sub === 'di-impact' && req.method === 'POST') {
    await handleDiImpact(req, res, { token, headers, params: query(req), fetchSgs });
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
    boundary: 'Projeção de exposições ao DI a partir dos registros da empresa. Não calcula impacto, não aprova ações e não substitui contabilidade.'
  }, headers);
  return true;
}

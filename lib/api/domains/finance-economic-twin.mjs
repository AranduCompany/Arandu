import { HttpError, json, clean } from '../../api-core.mjs';
import { requireUuid, query, rest, memberOrganization } from './finance-core.mjs';
import { projectDiExposureSnapshot, todayUtc, validDay } from '../../finance/economic-twin.mjs';

// Economic Digital Twin (ARA-44): leitura as-of das exposições ao DI.
// Somente GET. Todas as leituras usam o JWT do usuário (RLS); nenhuma credencial
// privilegiada é usada. Falha de leitura ou volume acima do limite não gera
// resposta parcial silenciosa.

const FACILITY_LIMIT = 2000;
const VERSION_LIMIT = 10000;
const BALANCE_LIMIT = 10000;
const inList = (ids) => `(${ids.join(',')})`;

function assertComplete(rows, limit) {
  if (!Array.isArray(rows)) throw new HttpError(502, 'Fonte operacional indisponível. Tente novamente.', 'invalid_operational_response');
  if (rows.length >= limit) throw new HttpError(422, 'Volume acima do limite desta projeção. Reduza o recorte da entidade.', 'di_snapshot_too_large');
  return rows;
}

/**
 * @returns {Promise<boolean>} true quando a rota foi tratada aqui.
 */
export async function handleEconomicTwin(req, res, { resource, sub, token, headers }) {
  if (resource !== 'economic-twin' || sub !== 'di-exposures' || req.method !== 'GET') return false;
  const params = query(req);
  const organization = await memberOrganization(token, params.get('organization_id'), ['BUYER']);
  const org = organization.id;
  const entity = requireUuid(params.get('legal_entity_id'), 'legal_entity_id');
  const asOf = clean(params.get('as_of')) || todayUtc();
  if (!validDay(asOf)) throw new HttpError(400, 'as_of: data no formato AAAA-MM-DD.', 'invalid_as_of');
  if (asOf > todayUtc()) throw new HttpError(400, 'as_of não pode ser posterior à data atual.', 'invalid_as_of');

  const entityRows = await rest(token, `fin_legal_entities?select=id&organization_id=eq.${org}&id=eq.${entity}&limit=1`);
  if (!entityRows?.length) throw new HttpError(404, 'Entidade indisponível para esta conta.', 'entity_not_found');

  const cutoff = `${asOf}T23:59:59.999Z`;
  const facilities = assertComplete(await rest(token,
    `fin_facilities?select=id,organization_id,legal_entity_id,contract_id,kind,name,currency,indexer,spread_pct_year,status&organization_id=eq.${org}&or=(legal_entity_id.eq.${entity},legal_entity_id.is.null)&order=id.asc&limit=${FACILITY_LIMIT}`
  ), FACILITY_LIMIT);
  const contractIds = [...new Set(facilities.map((row) => row.contract_id).filter(Boolean))];
  const facilityIds = facilities.map((row) => row.id);
  const [versions, balances] = await Promise.all([
    contractIds.length
      ? rest(token, `fin_contract_versions?select=contract_id,organization_id,version,effective_from,recorded_at,terms&organization_id=eq.${org}&contract_id=in.${inList(contractIds)}&effective_from=lte.${asOf}&recorded_at=lte.${encodeURIComponent(cutoff)}&limit=${VERSION_LIMIT}`)
        .then((rows) => assertComplete(rows, VERSION_LIMIT))
      : [],
    facilityIds.length
      ? rest(token, `fin_facility_balances?select=facility_id,organization_id,as_of,recorded_at,outstanding_amount&organization_id=eq.${org}&facility_id=in.${inList(facilityIds)}&as_of=lte.${asOf}&recorded_at=lte.${encodeURIComponent(cutoff)}&order=as_of.desc&limit=${BALANCE_LIMIT}`)
        .then((rows) => assertComplete(rows, BALANCE_LIMIT))
      : []
  ]);

  const snapshot = projectDiExposureSnapshot({
    organizationId: org, entityId: entity, asOf, facilities, versions, balances
  });
  json(res, 200, {
    ok: true,
    ...snapshot,
    boundary: 'Projeção de exposições ao DI a partir dos registros da empresa. Não calcula impacto, não aprova ações e não substitui contabilidade.'
  }, headers);
  return true;
}

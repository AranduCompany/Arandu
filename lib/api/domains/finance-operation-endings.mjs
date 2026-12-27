// Operações que terminam em 90 dias e o que já existe para substituí-las (ARA-51, ARA-58). Só leitura, sob o JWT de quem pergunta.
// A solicitação é ligada ao contrato pelo evento que a própria renegociação grava (`rfq_created_from_contract`).
import { rest } from './finance-core.mjs';
import { completeRows } from './finance-economic-twin.mjs';
import { todayUtc } from '../../finance/economic-twin.mjs';
import { endingUntil, operationEndings, operationReplacements } from '../../finance/operation-endings.mjs';
import { GROUP_ENTITY } from '../../finance/financial-calendar.mjs';

const LIMIT = 200;
const inList = (ids) => `(${ids.join(',')})`;

/**
 * @param {{ org:string, asOf:string, entity?:string|null }} scope  `entity` ausente = todas as que a pessoa lê, com o nível do grupo
 * @returns {Promise<object[]|null>} null numa data passada: contrato e solicitação são lidos no estado de hoje
 */
export async function readOperationEndings(token, { org, asOf, entity = null }) {
  if (asOf < todayUtc()) return null;
  const mine = `&organization_id=eq.${org}`;
  const facilities = await completeRows(token, `fin_facilities?select=id,name,kind,legal_entity_id,contract_id,currency,status,maturity_on,amortization,schedule_version,approved_limit::text${mine}${entity ? `&legal_entity_id=eq.${entity}` : ''}&status=eq.active&maturity_on=gte.${asOf}&maturity_on=lte.${endingUntil(asOf)}&order=maturity_on.asc&limit=${LIMIT}`, LIMIT);
  if (!facilities.length) return [];
  const ids = inList(facilities.map((row) => row.id)), contractIds = [...new Set(facilities.map((row) => row.contract_id).filter(Boolean))];
  const attempt = (read) => read.catch(() => null);
  const [balances, repayments, contracts, events] = await Promise.all([
    attempt(completeRows(token, `fin_facility_balances?select=facility_id,as_of,recorded_at,outstanding_amount::text,used_limit_amount::text${mine}&facility_id=in.${ids}&as_of=lte.${asOf}&order=as_of.desc&limit=10000`, 10000)),
    attempt(completeRows(token, `fin_facility_repayments?select=facility_id,schedule_version,due_on,principal_amount::text${mine}&facility_id=in.${ids}&order=due_on.asc&limit=10000`, 10000)),
    contractIds.length ? attempt(rest(token, `fin_contracts?select=id,status${mine}&id=in.${inList(contractIds)}&limit=${LIMIT}`)) : [],
    contractIds.length ? attempt(completeRows(token, `fin_events?select=id,entity_id,metadata${mine}&entity_type=eq.rfq&event_type=eq.rfq_created_from_contract&metadata->>contract_id=in.${inList(contractIds)}&limit=1000`, 1000)) : []
  ]);
  const origins = events && events.map((row) => ({ contract_id: row.metadata?.contract_id, rfq_id: row.entity_id }));
  const rfqIds = [...new Set((origins ?? []).map((row) => row.rfq_id))];
  const requests = rfqIds.length ? await attempt(completeRows(token, `fin_rfqs?select=id,title,status,created_at${mine}&id=in.${inList(rfqIds)}&limit=1000`, 1000)) : [];
  return operationEndings({ asOf, facilities, balances, repayments, contracts, origins, requests });
}

/** Solicitação ou renovação já registrada no lugar de cada operação da carteira, em qualquer prazo. Pela organização, e não por
 *  uma lista de identificadores. Leitura que falha deixa a operação como não verificada; a carteira continua abrindo. */
export async function readReplacements(token, { org, facilities }) {
  if (!facilities.some((row) => row.status === 'active' && row.contract_id)) return [];
  const mine = `&organization_id=eq.${org}`, attempt = (path, limit) => completeRows(token, `${path}&limit=${limit}`, limit).catch(() => null);
  const [contracts, events, requests] = await Promise.all([
    attempt(`fin_contracts?select=id,status${mine}&order=id.asc`, 5000),
    attempt(`fin_events?select=id,entity_id,metadata${mine}&entity_type=eq.rfq&event_type=eq.rfq_created_from_contract&order=id.asc`, 5000),
    attempt(`fin_rfqs?select=id,title,status,created_at${mine}&status=neq.cancelled&order=id.asc`, 5000)
  ]);
  return operationReplacements({ facilities, contracts, requests, origins: events && events.map((row) => ({ contract_id: row.metadata?.contract_id, rfq_id: row.entity_id })) });
}

/** Operações do recorte que terminam em 90 dias. As do grupo e das unidades valem para a empresa e vêm com o lugar delas dito. */
export async function readScopeEndings(token, { org, asOf, entity, names, units = [] }) {
  const unitNames = new Map(units.map((unit) => [unit.id, unit.name]));
  const rows = await readOperationEndings(token, { org, asOf });
  return rows.map((row) => ({ ...row, legal_entity_id: row.legal_entity_id && String(row.legal_entity_id).toLowerCase() })).filter((row) => !entity || !row.legal_entity_id || row.legal_entity_id === entity || unitNames.has(row.legal_entity_id))
    .map((row) => ({ ...row, entity: row.legal_entity_id ? names.get(row.legal_entity_id) ?? 'Não informada' : GROUP_ENTITY, place: !entity || row.legal_entity_id === entity ? null : row.legal_entity_id ? `da unidade ${unitNames.get(row.legal_entity_id)}` : 'no nível do grupo' }));
}

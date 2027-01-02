// Dívida registrada na carteira numa data, no alcance de uma cláusula (ARA-51, ARA-44). Só leitura, sob o JWT de quem pergunta.
import { HttpError, json } from '../../api-core.mjs';
import { entityFilter, memberOrganization, query, requireUuid, rest } from './finance-core.mjs';
import { completeRows } from './finance-economic-twin.mjs';
import { readRelatives } from './finance-economic-structure.mjs';
import { todayUtc, validDay } from '../../finance/economic-twin.mjs';
import { repeatedRows, sameDebt } from '../../finance/repeated-records.mjs';
import { registeredDebt } from '../../finance/registered-debt.mjs';

const FACILITIES = 2000, ROWS = 20000;

/**
 * @param {{ org:string, entity:string|null, on:string }} scope  Sem `entity`, a cláusula é do grupo: entram todas as operações que a
 *   pessoa lê. De uma empresa, entram ela e as unidades dela; de uma unidade, só a unidade. É o alcance usado nos cenários de covenant.
 */
export async function readRegisteredDebt(token, { org, entity, on }) {
  const { units } = entity ? await readRelatives(token, { org, entity }) : { units: [] };
  const mine = `&organization_id=eq.${org}`, columns = 'id,name,kind,legal_entity_id,currency,status,starts_on,maturity_on,schedule_version,review_after_days,provider_id,contract_id,principal_amount::text,approved_limit::text,indexer,spread_pct_year,rate_pct_year,source_reference,created_at';
  const scope = entity ? `&legal_entity_id=${entityFilter(units.length ? [entity, ...units.map((unit) => unit.id)] : entity)}` : '';
  const [facilities, above] = await Promise.all([
    completeRows(token, `fin_facilities?select=${columns}${mine}${scope}&status=in.(active,matured)&order=id.asc&limit=${FACILITIES}`, FACILITIES),
    entity ? completeRows(token, `fin_facilities?select=id${mine}&legal_entity_id=is.null&status=eq.active&order=id.asc&limit=${FACILITIES}`, FACILITIES).catch(() => null) : []
  ]);
  const only = { facilities: entity ? facilities.map((row) => row.id) : null }, optional = (read) => read.catch(() => null);
  const [balances, repayments, payments] = facilities.length ? await Promise.all([
    completeRows(token, `fin_facility_balances?select=id,facility_id,as_of,recorded_at,outstanding_amount::text${mine}&order=as_of.desc,id.asc&limit=${ROWS}`, ROWS, only),
    // Sem o que aconteceu depois do saldo, a soma não se diz completa.
    optional(completeRows(token, `fin_facility_repayments?select=facility_id,schedule_version,due_on${mine}&due_on=lte.${on}&order=due_on.asc,facility_id.asc&limit=${ROWS}`, ROWS, only)),
    optional(completeRows(token, `fin_facility_payments?select=id,facility_id,entry_kind,reverses_payment_id,paid_on,principal_amount::text${mine}&paid_on=lte.${on}&order=paid_on.asc,id.asc&limit=${ROWS}`, ROWS, only))
  ]) : [[], [], []];
  return { ...registeredDebt({ on, facilities, balances, repayments, payments, repeated: repeatedRows(facilities.filter((row) => row.status === 'active'), sameDebt) }), scope: entity ? (units.length ? 'entity_with_units' : 'entity') : 'group',
    // Dívida do grupo que a cláusula de uma empresa não soma. Nulo: não foi lida.
    group_level: entity ? above && above.length : 0 };
}

// GET /api/finance/registered-debt?organization_id&on[&legal_entity_id]
export async function handleRegisteredDebt(req, res, { resource, sub, token, headers }) {
  if (resource !== 'registered-debt' || sub) return false;
  if (req.method !== 'GET') throw new HttpError(405, 'Método não permitido.', 'method_not_allowed');
  const params = query(req), on = params.get('on');
  const { id: org } = await memberOrganization(token, params.get('organization_id'), ['BUYER']);
  if (!validDay(on) || on > todayUtc()) throw new HttpError(400, 'on: data no formato AAAA-MM-DD, até hoje.', 'invalid_on');
  const entity = params.get('legal_entity_id') ? requireUuid(params.get('legal_entity_id'), 'legal_entity_id').toLowerCase() : null;
  // Empresa que a pessoa não lê não pode aparecer como empresa sem dívida.
  if (entity && !(await rest(token, `fin_legal_entities?select=id&organization_id=eq.${org}&id=eq.${entity}&limit=1`))?.length) throw new HttpError(404, 'Entidade indisponível para esta conta.', 'entity_not_found');
  json(res, 200, { ok: true, registry: await readRegisteredDebt(token, { org, entity, on }) }, headers);
  return true;
}

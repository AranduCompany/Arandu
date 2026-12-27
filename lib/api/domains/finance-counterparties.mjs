import { HttpError, json } from '../../api-core.mjs';
import { clauseHomes, entityOrGroup, query } from './finance-core.mjs';
import { completeRows } from './finance-economic-twin.mjs';
import { readScope, readStructure } from './finance-economic-structure.mjs';
import { counterpartyBoard } from '../../finance/counterparty-board.mjs';

// Contrapartes (ARA-51).
//
// GET /api/finance/counterparties?organization_id[&legal_entity_id]
//   Só leitura, sob o JWT da pessoa. A estrutura da dívida é a base; contratos, garantias e covenants que falharem voltam nulos
//   e a tela diz que não foram lidos.
const LIMIT = 5000;

/** O quadro de contrapartes do escopo; o agente usa a mesma leitura. */
export async function readCounterparties(token, scope) {
  const mine = `&organization_id=eq.${scope.org}`, scoped = `${mine}${scope.entity ? `&legal_entity_id=eq.${scope.entity}` : ''}`;
  const attempt = (path, within = scoped) => completeRows(token, `${path}${within}&limit=${LIMIT}`, LIMIT).catch(() => null);
  const [structure, contracts, guarantees, covenants] = await Promise.all([
    readStructure(token, scope, { entryLimit: LIMIT, institutionLimit: LIMIT }),
    attempt('fin_contracts?select=id,provider_id,status,ends_on'),
    attempt('fin_guarantees?select=id,provider_id,facility_id,contract_id,currency,committed_amount::text&status=eq.active'),
    attempt('fin_obligation_monitor?select=id,obligation_id,title,kind,contract_id,provider_id,legal_entity_id,due_on,period_start,period_end,cancellation_reason,facts', `${mine}${entityOrGroup(scope.entity, clauseHomes(scope))}`)
  ]);
  return counterpartyBoard({ today: scope.asOf, structure, contracts, guarantees, covenants, units: scope.units, parent: scope.parent });
}

export async function handleCounterparties(req, res, { resource, sub, token, headers }) {
  if (resource !== 'counterparties' || sub) return false;
  if (req.method !== 'GET') throw new HttpError(405, 'Método não permitido.', 'method_not_allowed');
  const params = query(req);
  if (params.has('as_of')) throw new HttpError(400, 'As contrapartes são lidas na data de hoje.', 'invalid_as_of');
  json(res, 200, { ok: true, api_version: 'counterparties-v1', ...await readCounterparties(token, await readScope(token, params)) }, headers);
  return true;
}

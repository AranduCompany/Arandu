import { HttpError } from '../../api-core.mjs';
import { requireUuid, rest, rpc, loadRfq } from './finance-core.mjs';

// Refinanciamento a partir de uma operação da carteira (ARA-51). A solicitação nasce pelo caminho canônico da renegociação
// (fin_start_contract_rfq), que grava o contrato de origem e devolve a renegociação em andamento em vez de abrir outra; em
// seguida recebe o que a pessoa escreveu, como primeira revisão do rascunho. Tudo sob o acesso de quem pede.
const same = (a, b) => JSON.stringify(Object.entries(a ?? {}).sort()) === JSON.stringify(Object.entries(b ?? {}).sort());

/**
 * @param {{ organization: {id:string}, facilityId: string, entityId?: string|null, content: { p_title:string, p_description:string|null, p_demand:object, p_deadline:string|null } }} input
 * @returns {Promise<{ id:string, state:'created'|'replayed'|'in_progress' }>}
 */
export async function createRefinancing(token, { organization, facilityId, entityId = null, content }) {
  const id = requireUuid(facilityId, 'origin_facility_id');
  const facility = (await rest(token, `fin_facilities?select=id,contract_id,status&organization_id=eq.${organization.id}&id=eq.${id}&limit=1`))?.[0];
  if (!facility || facility.status !== 'active') throw new HttpError(404, 'A operação de origem não está disponível nesta organização.', 'facility_not_found');
  const contract = facility.contract_id
    ? (await rest(token, `fin_contracts?select=id,product,status,legal_entity_id&organization_id=eq.${organization.id}&id=eq.${facility.contract_id}&limit=1`))?.[0] : null;
  if (!contract || contract.product !== 'credit' || !['active', 'renewing'].includes(contract.status))
    throw new HttpError(409, 'Esta operação não tem contrato de crédito vigente. Crie a solicitação sem a ligação ou registre o contrato antes.', 'refinancing_origin_unavailable');
  if (entityId && entityId !== contract.legal_entity_id) throw new HttpError(400, 'A solicitação de refinanciamento é da mesma empresa do contrato de origem.', 'refinancing_entity_mismatch');
  const rfqId = await rpc(token, 'fin_start_contract_rfq', { p_contract: contract.id });
  const rfq = await loadRfq(token, rfqId);
  // Reenvio depois de resposta perdida: o conteúdo já é este.
  if (rfq.title === content.p_title && same(rfq.demand, content.p_demand)) return { id: rfqId, state: 'replayed' };
  // Alguém já trabalhou nesta renegociação: o que a pessoa escreveu não passa por cima.
  if (rfq.status !== 'draft' || (rfq.revision ?? 1) > 1) return { id: rfqId, state: 'in_progress' };
  await rpc(token, 'fin_revise_rfq', { p_rfq: rfqId, p_expected: rfq.revision ?? 1, ...content });
  return { id: rfqId, state: 'created' };
}

import {HttpError} from '../../api-core.mjs';
import {rest,requireUuid} from './finance-core.mjs';
// Caller token throughout. Missing/hidden references stay unavailable.
// Documentos guardados no contrato, para escolher pelo nome em vez de digitar um código. Sem leitura, a lista vem nula
// e o formulário continua utilizável sem o documento, que é opcional.
export async function contractDocuments(token,organizationId,contractId) {
 if(!contractId)return [];
 try{
  return await rest(token,`fin_private_documents?select=id,title&buyer_organization_id=eq.${requireUuid(organizationId,'organization_id')}&entity_type=eq.contract&entity_id=eq.${requireUuid(contractId,'contract_id')}&removed_at=is.null&current_version=gt.0&order=created_at.desc,id.asc&limit=100`) || [];
 }catch(error){if(error?.status===401)throw error;return null;}
}
export async function presentationContext(token,organizationId) {
 const org=requireUuid(organizationId,'organization_id');
 const tables=[['providers','fin_providers','id,name'],['contracts','fin_contracts','id,title,provider_id,product'],['members','fin_members','user_id,display_name,role'],['entities','fin_legal_entities','id,legal_name']];
 const results=await Promise.all(tables.map(([,table,columns])=>rest(token,`${table}?select=${columns}&organization_id=eq.${org}&limit=501`)));
 if(results.some(r=>r?.length>500))throw new HttpError(409,'Referências excedem a cobertura desta tela; use o export governado.','presentation_coverage_limit');
 return Object.fromEntries(tables.map(([key],i)=>[key,results[i]||[]]));
}

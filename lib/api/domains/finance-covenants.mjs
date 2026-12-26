import {presentationContext,contractDocuments} from './finance-presentation.mjs';
import {HttpError,json,readBody} from '../../api-core.mjs';
import {entityOrGroup,requireUuid,query,rest,rpc,memberOrganization} from './finance-core.mjs';
import {presentCovenantPage,presentCovenantDetail} from '../../finance/covenant-presenter.mjs';
import {readObligationRecords} from './finance-obligation-pages.mjs';
import {completeRows} from './finance-economic-twin.mjs';
import {covenantBoard} from '../../finance/covenant-board.mjs';
import {todayUtc} from '../../finance/economic-twin.mjs';
import {covenantRoom} from '../../finance/covenant-room.mjs';
// Rótulos do seletor de contratos (Arandu 12.1 / P2-C): instituição e título da
// RFQ de origem, lidos em lote sob o JWT de quem chama (RLS + organização).
export async function labelContracts(token,orgId,contracts){
 if(!contracts.length)return contracts;
 const ids=(list)=>[...new Set(list.filter(Boolean))];
 const providerIds=ids(contracts.map(c=>c.provider_id)),proposalIds=ids(contracts.map(c=>c.proposal_id));
 const [providers,proposals]=await Promise.all([
  providerIds.length?rest(token,`fin_providers?select=id,name&organization_id=eq.${orgId}&id=in.(${providerIds.join(',')})`):[],
  proposalIds.length?rest(token,`fin_proposals?select=id,rfq_id&buyer_organization_id=eq.${orgId}&id=in.(${proposalIds.join(',')})`):[]]);
 const rfqIds=ids((proposals || []).map(p=>p.rfq_id));
 const rfqs=rfqIds.length?await rest(token,`fin_rfqs?select=id,title&organization_id=eq.${orgId}&id=in.(${rfqIds.join(',')})`):[];
 const provider=new Map((providers || []).map(p=>[p.id,p.name])),proposal=new Map((proposals || []).map(p=>[p.id,p.rfq_id])),rfq=new Map((rfqs || []).map(r=>[r.id,r.title]));
 return contracts.map(c=>({...c,provider_name:provider.get(c.provider_id) || null,rfq_title:rfq.get(proposal.get(c.proposal_id)) || null}));
}
const optional=(v,k)=>v?requireUuid(v,k):null;
const version=v=>{const n=Number(v);if(!Number.isSafeInteger(n)||n<1)throw new HttpError(400,'Versão inválida.','invalid_obligation');return n;};
const OPEN_EXCLUDES=['compliant','waived','not_applicable'];
const KNOWN_STATUS=['not_due','due_soon','awaiting_data','under_review','compliant','non_compliant','waived','not_applicable'];
const isDay=v=>/^\d{4}-\d{2}-\d{2}$/.test(v||'')&&new Date(`${v}T00:00:00Z`).toISOString().slice(0,10)===v;
export function obligationFilters(q){
 let out='';const bad=()=>{throw new HttpError(400,'Filtro de obrigações inválido.','invalid_query');};
 if(q.has('status')){const v=q.get('status');if(v==='open')out+=`&facts->>status=not.in.(${OPEN_EXCLUDES.join(',')})`;else{const list=v.split(',');if(!list.length||list.some(x=>!KNOWN_STATUS.includes(x)))bad();out+=`&facts->>status=in.(${list.join(',')})`;}}
 for(const [k,op] of [['due_after','gte'],['due_before','lte']])if(q.has(k)){if(!isDay(q.get(k)))bad();out+=`&due_on=${op}.${q.get(k)}`;}
 if(q.has('due_after')&&q.has('due_before')&&q.get('due_after')>q.get('due_before'))bad();
 if(q.has('owner_id'))out+=q.get('owner_id')==='none'?'&owner_id=is.null':`&owner_id=eq.${requireUuid(q.get('owner_id'),'owner_id')}`;
 if(q.has('no_due'))out+=q.get('no_due')==='true'?'&due_on=is.null':bad();
 return out;
}
const contractOptions=(token,orgId)=>rest(token,`fin_contracts?select=id,title,provider_id,product,ends_on,proposal_id&organization_id=eq.${orgId}&status=in.(active,renewing)&limit=500`);
// Uma linha por cláusula: exige todos os períodos do recorte. Pedidos de exceção são à parte; se falharem, a tela diz.
const BOARD_LIMIT=1000;
async function readCovenantBoard(token,orgId,filters){
 const [rows,waivers,members,contracts]=await Promise.all([
  completeRows(token,`fin_obligation_monitor?select=id,obligation_id,contract_id,provider_id,legal_entity_id,owner_id,title,kind,source_clause,period_start,period_end,due_on,cancellation_reason,facts&${filters}&order=due_on.asc,id.asc&limit=${BOARD_LIMIT}`,BOARD_LIMIT),
  completeRows(token,`fin_covenant_waivers?select=period_id,status&organization_id=eq.${orgId}&status=eq.requested&limit=${BOARD_LIMIT}`,BOARD_LIMIT).catch(()=>null),
  rest(token,`fin_members?select=user_id,role,display_name&organization_id=eq.${orgId}&limit=500`),
  contractOptions(token,orgId)]);
 const {forms,empty}=presentCovenantPage({rows:[],members:members || [],contracts:await labelContracts(token,orgId,contracts || []),next:null});
 return {ok:true,...covenantBoard({rows,waivers,today:todayUtc()}),forms,empty};
}
const pick=(b,keys)=>Object.fromEntries(keys.filter(k=>b[k]!==undefined && b[k]!=='').map(k=>[k,b[k]]));
export async function handleFinanceCovenants(req,res,{resource,sub,token,headers,session}){
 if(resource!=='covenants')return false;
 const q=query(req);
 if(req.method==='GET'){
 const records=q.get('format')==='records',board=q.get('format')==='board';
 if(q.getAll('format').length>1 || (q.has('format')&&!records&&!board) || (records&&sub&&sub!=='detail') || (board&&sub))throw new HttpError(400,'Formato de obrigação inválido.','invalid_query');
 const contractId=q.has('contract_id')?requireUuid(q.get('contract_id'),'contract_id'):null;
 if(q.getAll('contract_id').length>1 || (sub && contractId))throw new HttpError(400,'Filtro de contrato disponível apenas na lista, uma vez.','invalid_query');
 if(sub==='summary'){const org=await memberOrganization(token,q.get('organization_id'),['BUYER']);json(res,200,{ok:true,...await rpc(token,'fin_obligation_summary',{p_org:org.id,p_entity:optional(q.get('legal_entity_id'),'legal_entity_id')})},headers);return true;}
 if(sub && sub!=='detail')throw new HttpError(404,'Recurso indisponível.','not_found');
 if(sub==='detail'){
 const rows=await rest(token,`fin_obligation_monitor?select=*&id=eq.${requireUuid(q.get('id'),'id')}&limit=1`);if(!rows?.[0])throw new HttpError(404,'Período indisponível.','obligation_not_found');const p=rows[0];
 const tables=['fin_covenant_measurements','fin_obligation_evidence','fin_obligation_reviews','fin_covenant_waivers'];const data=await Promise.all(tables.map(t=>rest(token,`${t}?select=*&period_id=eq.${p.id}&limit=501`)));
 if(data.some(d=>d?.length>500))throw new HttpError(409,'Histórico excede a cobertura desta tela; use o export governado.','obligation_coverage_limit');
 if(records){json(res,200,{ok:true,record:p,measurements:data[0]||[],evidence:data[1]||[],reviews:data[2]||[],waivers:data[3]||[],coverage:{history_complete:true,limit_per_collection:500},consistency:'live_reads_not_transaction_snapshot',provenance:{facts:'database_obligation_facts',conclusion:'human_review_required'}},headers);return true;}
 const [context,documents]=await Promise.all([presentationContext(token,p.organization_id),contractDocuments(token,p.organization_id,p.contract_id)]);
 json(res,200,{ok:true,...presentCovenantDetail({...context,documents,period:p,measurements:data[0] || [],evidence:data[1] || [],reviews:data[2] || [],waivers:data[3] || []})},headers);return true;
 }
 const org=await memberOrganization(token,q.get('organization_id'),['BUYER']);let filters=`organization_id=eq.${org.id}`;
 if(records){json(res,200,await readObligationRecords(token,org.id,q,session.user.id),headers);return true;}
 // No acompanhamento por cláusula, o recorte de uma empresa traz também as do grupo e as das unidades dela, como no calendário: escondê-las pareceria ausência de prazo.
 const own=board&&q.get('legal_entity_id')?requireUuid(q.get('legal_entity_id'),'legal_entity_id'):null;
 const units=own?await rest(token,`fin_legal_entities?select=id&organization_id=eq.${org.id}&parent_id=eq.${own}&limit=500`) || []:[];
 for(const k of ['provider_id','legal_entity_id','obligation_id','contract_id'])if(q.get(k)){const id=requireUuid(q.get(k),k);filters+=board&&k==='legal_entity_id'?entityOrGroup(id,units):`&${k}=eq.${id}`;}
 if(board){json(res,200,await readCovenantBoard(token,org.id,filters),headers);return true;}
 filters+=obligationFilters(q);
 const offset=Number(q.get('after') || 0);if(!Number.isInteger(offset)||offset<0||offset>5000)throw new HttpError(400,'Página inválida.','invalid_page');
 const [rows,members,contracts]=await Promise.all([rest(token,`fin_obligation_monitor?select=*&${filters}&order=due_on.asc,id.asc&limit=26&offset=${offset}`),rest(token,`fin_members?select=user_id,role,display_name&organization_id=eq.${org.id}&limit=500`),contractOptions(token,org.id)]);
 json(res,200,{ok:true,...presentCovenantPage({rows:(rows || []).slice(0,25),members:members || [],contracts:await labelContracts(token,org.id,contracts || []),next:rows?.length>25?String(offset+25):null})},headers);return true;
 }
 if(req.method!=='POST')throw new HttpError(405,'Método indisponível.','method_not_allowed');const b=await readBody(req);let id;
 // Simulação sobre valores declarados: lê a cláusula sob o JWT de quem pede e não grava nada.
 if(sub==='room'){
 const p=(await rest(token,`fin_obligation_monitor?select=id,title,facts&id=eq.${requireUuid(b.period_id,'period_id')}&limit=1`))?.[0];if(!p)throw new HttpError(404,'Período indisponível.','obligation_not_found');
 const out=covenantRoom({facts:p.facts,title:p.title,ebitda:b.ebitda,other:b.other});
 if(!out.ok)throw new HttpError(400,out.reason==='covenant_not_supported'||out.reason==='threshold_not_supported'?'Esta conta só existe para índices simples de EBITDA com limite positivo.':'Informe os dois valores em reais, maiores que zero.','invalid_covenant_simulation');
 json(res,200,{ok:true,room:out},headers);return true;
 }
 if(sub==='open')id=await rpc(token,'fin_open_obligation',{p_contract:requireUuid(b.contract_id,'contract_id'),p_input:pick(b,['title','kind','source_clause','source_reference','owner_id','frequency','first_period_start','first_period_end','first_due_on','grace_days','due_soon_days','metric','operator','threshold','unit','currency'])});
 else if(sub==='data')id=await rpc(token,'fin_record_obligation_data',{p_period:requireUuid(b.period_id,'period_id'),p_input:{...pick(b,['measured_value','measured_on','source_reference','provenance']),document_id:optional(b.document_id,'document_id')}});
 else if(sub==='review')id=await rpc(token,'fin_review_obligation',{p_period:requireUuid(b.period_id,'period_id'),p_expected:optional(b.expected_review_id,'expected_review_id'),p_input:{status:b.status,reason:b.reason,measurement_id:optional(b.measurement_id,'measurement_id'),evidence_id:optional(b.evidence_id,'evidence_id')}});
 else if(sub==='waiver' || sub==='decide-waiver')id=await rpc(token,'fin_covenant_waiver',{p_period:requireUuid(b.period_id,'period_id'),p_waiver:sub==='decide-waiver'?requireUuid(b.waiver_id,'waiver_id'):null,p_expected:sub==='decide-waiver'?version(b.expected_version):null,p_input:sub==='decide-waiver'?pick(b,['status','decision_reason']):pick(b,['valid_until','reason','controls'])});
 else if(sub==='cancel')id=await rpc(token,'fin_cancel_obligation',{p_obligation:requireUuid(b.obligation_id,'obligation_id'),p_expected:version(b.expected_version),p_reason:b.reason});
 else throw new HttpError(404,'Recurso indisponível.','not_found');json(res,201,{ok:true,id:id || null},headers);return true;
}

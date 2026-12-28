import { HttpError, json, readBody, clean } from '../../api-core.mjs';
import { rest, rpc, requireUuid, query, memberOrganization, loadRfq } from './finance-core.mjs';
import { normalizeExternalTerms, externalComparisonProposal, EXTERNAL_PROPOSAL_NOTICE } from '../../finance/external-proposals.mjs';
import { buildComparison, comparableFields, applyUserWeights } from '../../finance/comparison.mjs';
import { validateAssignments, cleanDeclaredFacts } from '../../finance/policy.mjs';

const bad = () => new HttpError(400, 'Confira os campos, origem e versão do registro externo.', 'invalid_external_proposal');
const integer = (raw, minimum = 1) => {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < minimum || raw > 2147483647) throw bad();
  return raw;
};
const externalRpc = rpc;
export async function loadExternalComparison(token, rfqIds) {
  const scope = Array.isArray(rfqIds) ? `in.(${rfqIds.map((id) => requireUuid(id,'rfq_id')).join(',')})` : `eq.${requireUuid(rfqIds,'rfq_id')}`;
  const rows = await rest(token, `fin_external_proposal_current?select=*&rfq_id=${scope}&state=eq.reviewed&or=(document_id.is.null,document_available.eq.true)&rfq_revision_matches=eq.true&order=id.asc&limit=501`);
  if ((rows || []).length > 500) throw new HttpError(422, 'Há propostas externas demais para esta comparação. Reduza o escopo; nenhum resultado parcial foi produzido.', 'external_comparison_limit');
  return (rows || []).map(externalComparisonProposal);
}
/**
 * O mínimo para dizer em que pé está cada solicitação: a proposta recebida por outro canal para a revisão atual, até quando ela vale e se já
 * foi conferida. A conferida segue o recorte da comparação. Até 1001 linhas: quem chama decide o que fazer quando passa de 1000.
 */
export async function loadRecordedProposals(token, rfqIds) {
  if (!rfqIds.length) return [];
  const rows = await rest(token, `fin_external_proposal_current?select=id,rfq_id,provider_id,state,valid_until:terms->>valid_until&rfq_id=in.(${rfqIds.map((id) => requireUuid(id, 'rfq_id')).join(',')})&state=in.(reviewed,pending_review)&or=(state.eq.pending_review,document_id.is.null,document_available.eq.true)&rfq_revision_matches=eq.true&order=id.asc&limit=1001`) || [];
  return rows.map(({ id, rfq_id, provider_id, state, valid_until }) => ({ id, rfq_id, provider_id, state, terms: valid_until ? { valid_until } : {} }));
}
/** Os dois grupos de uma solicitação: a conferida conta como proposta; a que espera conferência, só como passo da empresa. */
export const recordedFields = (rows = []) => ({ recorded_proposals: rows.filter((row) => row.state === 'reviewed'), unconfirmed_proposals: rows.filter((row) => row.state === 'pending_review') });
export async function handleExternalProposals(req,res,{resource,sub,token,headers,loadComparisonProposals}) {
  if (resource !== 'external-proposals') return false;
  if (req.method === 'GET') {
    const q=query(req);
    await memberOrganization(token,q.get('organization_id'),['BUYER']);
    const limit=Number(q.get('limit') || 25);
    if (!Number.isInteger(limit) || limit<1 || limit>50) throw bad();
    if (sub==='result' || sub==='contracts') {
      const id=requireUuid(q.get('id'),'id');
      const [record]=await rest(token,`fin_external_proposal_current?select=*&id=eq.${id}&organization_id=eq.${requireUuid(q.get('organization_id'),'organization_id')}&limit=1`) || [];
      if (!record) throw new HttpError(404,'Registro indisponível.','external_proposal_not_found');
      if (sub==='result') {
        const key=q.get('request_key'), operation=q.get('operation');
        if (!/^[A-Za-z0-9._:-]{8,80}$/.test(key||'') || !['decision','approval','contract'].includes(operation)) throw bad();
        const table={decision:'fin_decisions',approval:'fin_approval_requests',contract:'fin_contracts'}[operation];
        const rows=await rest(token,`${table}?select=id&organization_id=eq.${record.organization_id}&external_proposal_id=eq.${id}&external_request_key=eq.${key}&limit=1`);
        json(res,200,{ok:true,state:rows?.[0]?'confirmed':'unconfirmed',id:rows?.[0]?.id||null},headers);return true;
      }
      const after=q.get('after')?`&id=gt.${requireUuid(q.get('after'),'after')}`:'';
      const entity=record.legal_entity_id?`eq.${record.legal_entity_id}`:'is.null';
      const rows=await rest(token,`fin_contracts?select=id,title,current_version,starts_on,ends_on,currency&organization_id=eq.${record.organization_id}&provider_id=eq.${record.provider_id}&product=eq.${record.product}&legal_entity_id=${entity}&origin=eq.imported&decision_id=is.null&current_version=gt.0${record.currency?`&currency=eq.${record.currency}`:''}${after}&order=id.asc&limit=${limit+1}`);
      const page=(rows||[]).slice(0,limit);
      json(res,200,{ok:true,rows:page,page:{has_more:(rows||[]).length>limit,next_after:(rows||[]).length>limit?page.at(-1).id:null}},headers);return true;
    }
    if (sub) throw new HttpError(404,'Rota indisponível.','route_not_found');
    if (q.get('id')) {
      const id=requireUuid(q.get('id'),'id');
      const [record]=await rest(token,`fin_external_proposal_current?select=*&id=eq.${id}&limit=1`) || [];
      if (!record || record.organization_id !== q.get('organization_id')) throw new HttpError(404,'Registro indisponível.','external_proposal_not_found');
      const before=q.get('before_version') ? Number(q.get('before_version')) : 2147483647;
      integer(before);
      // Pin history to the header version already read. A concurrent append
      // must not inherit that header's earlier reviewed state.
      const upper=Math.min(record.current_version,before-1);
      const versions=await rest(token,`fin_external_proposal_versions?select=proposal_id,version,terms,preparation_state,channel,received_at,source_reference,currency,rfq_revision,document_id,document_version,document_sha256,correction_reason,recorded_by,recorded_at&proposal_id=eq.${id}&version=lte.${upper}&order=version.desc&limit=${limit+1}`);
      const page=(versions||[]).slice(0,limit).map(version=>({...version,version_state:version.version<record.current_version?'superseded':record.state}));
      // Reviews are page-bound: no unbounded history scan and no N+1.
      const reviews=page.length ? await rest(token,`fin_external_proposal_reviews?select=id,version,action,reason,document_read,reviewed_by,reviewed_at&proposal_id=eq.${id}&version=in.(${page.map(v=>v.version).join(',')})&order=version.desc&limit=${limit*2}`) : [];
      const decisions=await rest(token,`fin_decisions?select=*&organization_id=eq.${record.organization_id}&rfq_id=eq.${record.rfq_id}&external_proposal_id=eq.${id}&limit=1`);
      const decision=decisions?.[0] || null;
      const contracts=decision ? await rest(token,`fin_contracts?select=id,title,current_version,external_proposal_version&decision_id=eq.${decision.id}&limit=1`) : [];
      json(res,200,{ok:true,record,decision,contract:contracts?.[0]||null,versions:page,reviews:reviews||[],page:{has_more:(versions||[]).length>limit,next_before:(versions||[]).length>limit?page.at(-1).version:null},decision_allowed:record.decision_allowed===true,notice:EXTERNAL_PROPOSAL_NOTICE},headers);
    } else {
      const rfq=await loadRfq(token,requireUuid(q.get('rfq_id'),'rfq_id'));
      if (rfq.organization_id!==q.get('organization_id')) throw new HttpError(403,'Registro indisponível.','organization_forbidden');
      const cursor=q.get('after') ? `&id=gt.${requireUuid(q.get('after'),'after')}` : '';
      const rows=await rest(token,`fin_external_proposal_current?select=*&organization_id=eq.${rfq.organization_id}&rfq_id=eq.${rfq.id}${cursor}&order=id.asc&limit=${limit+1}`);
      const page=(rows||[]).slice(0,limit);
      json(res,200,{ok:true,rows:page,page:{has_more:(rows||[]).length>limit,next_after:(rows||[]).length>limit?page.at(-1).id:null},notice:EXTERNAL_PROPOSAL_NOTICE},headers);
    }
    return true;
  }
  if (req.method !== 'POST') throw new HttpError(405,'Método indisponível.','method_not_allowed');
  const body=await readBody(req,{maxBytes:48000});
  if (['decision','approval','contract','preview'].includes(sub)) {
    const id=requireUuid(body.id,'id');
    const expected=integer(body.expected_version), revision=integer(body.rfq_revision);
    if (sub==='preview') {
      const evaluation=await rpc(token,'fin_external_preview',{p_id:id,p_expected:expected,p_revision:revision,p_declared:cleanDeclaredFacts(body.declared)});
      json(res,200,{ok:true,evaluation,notice:EXTERNAL_PROPOSAL_NOTICE},headers);return true;
    }
    if (typeof body.request_key!=='string' || !/^[A-Za-z0-9._:-]{8,80}$/.test(body.request_key)) throw bad();
    let payload;
    if (sub==='decision') {
      const [external]=await rest(token,`fin_external_proposal_current?select=*&id=eq.${id}&limit=1`) || [];
      if (!external) throw new HttpError(404,'Registro indisponível.','external_proposal_not_found');
      const rfq=await loadRfq(token,external.rfq_id);
      const allowed=new Set(comparableFields(rfq.product).map(f=>f.key)),weights={};
      for (const [key,value] of Object.entries(body.weights && typeof body.weights==='object' && !Array.isArray(body.weights)?body.weights:{})) {
        if (!allowed.has(key) || typeof value!=='number' || !Number.isFinite(value) || value<=0 || value>100) throw bad();
        weights[key]=value;
      }
      const proposals=await loadComparisonProposals(token,rfq.id);
      const comparison=buildComparison(rfq.product,proposals,rfq.demand||{},{revision:rfq.revision});
      const selectedIndex=comparison.columns.findIndex(column=>column.id===id);
      const comparisonEvidence={column:selectedIndex<0?null:comparison.columns[selectedIndex],fields:comparison.rows.map(row=>({key:row.key,value:row.values[selectedIndex]??null,state:row.states[selectedIndex]??'missing'})),groups:comparison.groups,notices:comparison.context_notices,methodology:comparison.methodology};
      // The financial engine is shared. This is a contextual snapshot, never a recommendation.
      payload={criteria:{weights,decided_by_human:true,source:Object.keys(weights).length?'user_weights':'manual',comparison:comparisonEvidence,weighted:Object.keys(weights).length?applyUserWeights(rfq.product,proposals,weights,rfq.demand||{}).results?.find(item=>item.id===id)||null:null},rationale:typeof body.rationale==='string'?clean(body.rationale).slice(0,4000):null};
    } else if (sub==='approval') {
      payload={rationale:typeof body.rationale==='string'?clean(body.rationale).slice(0,4000):''};
      if (body.assignments!==undefined) {
        if (!validateAssignments(body.assignments).ok) throw bad();
        Object.assign(payload,{assignments:body.assignments,justification:typeof body.justification==='string'?clean(body.justification).slice(0,2000):null,declared:cleanDeclaredFacts(body.declared)});
      } else {
        if (!Array.isArray(body.approver_ids) || body.approver_ids.length<1 || body.approver_ids.length>5) throw bad();
        payload.approver_ids=body.approver_ids.map(value=>requireUuid(value,'approver_id'));
      }
    } else payload={decision_id:requireUuid(body.decision_id,'decision_id'),contract_id:requireUuid(body.contract_id,'contract_id'),expected_contract_version:integer(body.expected_contract_version),confirmed_contract_record:body.confirmed_contract_record===true};
    const result=await rpc(token,'fin_external_command',{p_id:id,p_expected:expected,p_revision:revision,p_key:body.request_key,p_operation:sub,p_payload:payload});
    json(res,result.replayed?200:201,{ok:true,...result,notice:EXTERNAL_PROPOSAL_NOTICE},headers);return true;
  }
  if (sub==='confirm' || sub==='withdraw') {
    if (typeof body.reason!=='string') throw bad();
    const id=await externalRpc(token,'fin_external_proposal_review',{
      p_id:requireUuid(body.id,'id'),p_expected:integer(body.expected_version),
      p_action:sub==='confirm'?'confirm':'withdraw',p_reason:clean(body.reason),
      p_material_reviewed:body.material_reviewed===true,p_document_read:body.document_read===true
    });
    json(res,200,{ok:true,review_id:id,notice:EXTERNAL_PROPOSAL_NOTICE},headers);return true;
  }
  if (sub && sub!=='versions') throw new HttpError(404,'Rota indisponível.','route_not_found');
  const rfq=await loadRfq(token,requireUuid(body.rfq_id,'rfq_id'));
  await memberOrganization(token,rfq.organization_id,['BUYER']);
  if ((body.organization_id!=null && body.organization_id!==rfq.organization_id) || (Object.hasOwn(body,'legal_entity_id') && (body.legal_entity_id??null)!==(rfq.legal_entity_id??null)) || (body.product!=null && body.product!==rfq.product)) throw bad();
  if (typeof body.request_key!=='string' || typeof body.source_reference!=='string' || (sub==='versions' && typeof body.correction_reason!=='string')) throw bad();
  const normalized=normalizeExternalTerms(rfq.product,body.terms);
  if (normalized.errors.length || normalized.rejected.length || !body.terms || typeof body.terms!=='object' || Array.isArray(body.terms)) throw bad();
  if (!['preparing','pending_review'].includes(body.state) || !['email','document','spreadsheet','formal_communication','manual'].includes(body.channel)) throw bad();
  if (body.received_at!=null && (typeof body.received_at!=='string' || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(body.received_at) || !Number.isFinite(Date.parse(body.received_at)))) throw bad();
  if (body.currency!=null && !/^[A-Z]{3}$/.test(body.currency)) throw bad();
  if (!body.document_id && body.document_version!=null) throw bad();
  const id=body.id ? requireUuid(body.id,'id') : null;
  if (Boolean(id)!==Boolean(sub==='versions')) throw bad();
  const result=await externalRpc(token,'fin_external_proposal_save',{
    p_rfq:rfq.id,p_provider:requireUuid(body.provider_id,'provider_id'),p_key:clean(body.request_key),
    p_expected:id?integer(body.expected_version):0,p_id:id,
    p_input:{terms:normalized.values,state:body.state,channel:body.channel,received_at:body.received_at??null,
      source_reference:clean(body.source_reference),currency:body.currency||null,rfq_revision:integer(body.rfq_revision),
      document_id:body.document_id?requireUuid(body.document_id,'document_id'):null,
      document_version:body.document_id?integer(body.document_version):null,
      correction_reason:id?clean(body.correction_reason):null}
  });
  json(res,result.replayed?200:201,{ok:true,...result,notice:EXTERNAL_PROPOSAL_NOTICE},headers);return true;
}

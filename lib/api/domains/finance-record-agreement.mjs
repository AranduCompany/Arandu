import { HttpError, json } from '../../api-core.mjs';
import { query, requireUuid } from './finance-core.mjs';
import { completeRows } from './finance-economic-twin.mjs';
import { GROUP_LEVEL, readScope, readStructure } from './finance-economic-structure.mjs';
import { buildRecordAgreement } from '../../finance/record-agreement.mjs';
import { agreementTaskTitle } from '../../finance/record-agreement-copy.mjs';

// Documento × contrato × cadastro (ARA-34).
//
// GET /api/finance/record-agreement?organization_id[&legal_entity_id][&contract_id]
//   Só leitura, sob o JWT da pessoa: contrato, operação ou documento que ela não enxerga não entra na comparação.
//   Os documentos são leitura à parte: se falharem, contrato × cadastro continua e a resposta diz que os documentos não foram lidos.
const LIMIT = 5000;

export async function readRecordAgreement(token, scope, { contractId = null, structure = null } = {}) {
  const { org, entity, asOf } = scope;
  const mine = `&organization_id=eq.${org}`;
  const read = (path) => completeRows(token, `${path}&limit=${LIMIT}`, LIMIT);
  const [base, facilities] = await Promise.all([
    structure ?? readStructure(token, scope),
    read(`fin_facilities?select=id,contract_id,provider_id,currency,indexer,spread_pct_year,rate_pct_year,principal_amount,approved_limit,amortization,maturity_on${mine}&status=eq.active&contract_id=not.is.null${contractId ? `&contract_id=eq.${contractId}` : ''}`)
  ]);
  // Contrato no nível de grupo não tem entidade: no recorte de uma entidade ele entra pela operação que o usa.
  const linked = [...new Set(base.operations.map((o) => o.contract_id).filter(Boolean))];
  const reach = contractId ? `&id=eq.${contractId}` : entity ? (linked.length ? `&or=(legal_entity_id.eq.${entity},id.in.(${linked.join(',')}))` : `&legal_entity_id=eq.${entity}`) : '';
  const one = contractId ? `&contract_id=eq.${contractId}` : '';
  const documentsRead = Promise.all([
    read(`fin_private_documents?select=id,title,entity_id&buyer_organization_id=eq.${org}&entity_type=eq.contract&removed_at=is.null${contractId ? `&entity_id=eq.${contractId}` : ''}`),
    read(`fin_document_extractions?select=id,document_id,document_version,schema_key,created_at${mine}&schema_key=eq.contract_terms&status=eq.completed`),
    read(`fin_extraction_facts?select=extraction_id,document_id,field_key,status,value_state,normalized_value,unit,currency,page${mine}&schema_key=eq.contract_terms&value_state=eq.present&status=in.(extracted,needs_review,confirmed)`)
  ]).catch(() => [null, null, null]);
  const [contracts, versions, [documents, extractions, facts]] = await Promise.all([
    read(`fin_contracts?select=id,title,provider_id,legal_entity_id,currency,starts_on,ends_on,renewal_notice_days${mine}${reach}&status=in.(active,renewing)`),
    read(`fin_contract_versions?select=contract_id,version,effective_from,terms${mine}${one}`),
    documentsRead
  ]);
  // Nome é rótulo: sem ele, a diferença continua válida e o texto diz que a instituição não foi consultada.
  const providers = [...new Set([...facilities, ...contracts].map((row) => row.provider_id).filter(Boolean))].slice(0, 200);
  const names = providers.length ? await read(`fin_providers?select=id,name${mine}&id=in.(${providers.join(',')})`).catch(() => []) : [];
  return buildRecordAgreement({ today: asOf, operations: base.operations.map((o) => (o.legal_entity_id === GROUP_LEVEL ? { ...o, legal_entity_id: null } : o)), facilities, contracts, versions, documents, extractions, facts, providerNames: new Map(names.map((row) => [String(row.id).toLowerCase(), row.name])) });
}

export async function handleRecordAgreement(req, res, { resource, sub, token, headers }) {
  if (resource !== 'record-agreement' || sub) return false;
  if (req.method !== 'GET') throw new HttpError(405, 'Método não permitido.', 'method_not_allowed');
  const params = query(req);
  if (params.has('as_of')) throw new HttpError(400, 'Os registros são comparados na data de hoje.', 'invalid_as_of');
  const contractId = params.has('contract_id') ? requireUuid(params.get('contract_id'), 'contract_id').toLowerCase() : null;
  const scope = await readScope(token, params);
  const [data, tasks] = await Promise.all([
    readRecordAgreement(token, scope, { contractId }),
    // A tarefa aberta é reconhecida pelo título e pelo contrato. Sem essa leitura, a comparação continua válida, e a tela
    // diz que não sabe se alguém já cuida do item (`tasks_read`).
    completeRows(token, `fin_tasks?select=id,title,related_id,due_on,assignee_id&organization_id=eq.${scope.org}&status=eq.open&related_type=eq.contract&title=like.Conferir*&limit=${LIMIT}`, LIMIT).catch(() => null)
  ]);
  const open = new Map((tasks ?? []).map((task) => [`${task.related_id}|${task.title}`, { id: task.id, title: task.title, due_on: task.due_on, assignee_id: task.assignee_id }]));
  const items = data.items.map((item) => ({ ...item, task: open.get(`${item.contract_id}|${agreementTaskTitle(item)}`) ?? null }));
  json(res, 200, { ok: true, api_version: 'record-agreement-v1', ...data, tasks_read: tasks !== null, items }, headers);
  return true;
}

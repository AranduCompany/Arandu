import { HttpError, json, readBody, clean, limited } from '../../api-core.mjs';
import { requireUuid, query, rest, rpc, memberOrganization } from './finance-core.mjs';
import { contractTermSuggestions } from '../../finance/fact-application.mjs';
import { contractIntegrityRpc } from './finance-contract-import-integrity.mjs';
import { readContractSection, readContractOwnerContext } from './finance-contract-sections.mjs';
import { contractInformationQuality } from '../../finance/contract-operational.mjs';
import { handleContractOperations } from './finance-contract-operations.mjs';
import { markContracts } from './finance-operation-endings.mjs';
import { handleFinanceNegotiations } from './finance-negotiations.mjs';
import { handleFinanceInstitutional } from './finance-institutional.mjs';
import { handleFinanceEconomics } from './finance-economics.mjs';
import { CONTRACT_CATEGORIES, MILESTONE_KINDS, RECURRENCES, normalizeContractTerms, diffContractTerms, effectiveTerms, scheduledTerms } from '../../finance/contract-terms.mjs';

// Contract & Renewal Center v2: contrato como objeto operacional.
// Escrita só por RPC (papel + escopo de entidade no banco); leitura sob RLS.
// Termos passam pelo catálogo (allowlist) antes do banco; o que não é do
// catálogo é recusado e devolvido em `rejected`, nunca guardado.

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function requireDate(value, label, { optional = false } = {}) {
  const day = clean(value);
  if (!day && optional) return null;
  if (!DATE.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`)) || new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day) throw new HttpError(400, `${label}: informe a data no formato AAAA-MM-DD.`, 'invalid_date');
  const year = Number(day.slice(0, 4));
  if (year < 1950 || year > 2150) throw new HttpError(400, `${label}: confira o ano (${year}).`, 'invalid_date');
  return day;
}

function checkedTerms(category, raw) {
  const result = normalizeContractTerms(category, raw);
  if (result.errors.length) throw new HttpError(400, result.errors[0], 'invalid_contract_terms');
  if (result.rejected.length) throw new HttpError(400, `Campo fora do catálogo de termos: ${result.rejected.slice(0, 3).join(', ')}.`, 'unknown_contract_terms');
  return result.values;
}

function intOrNull(value, min, max, label) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) throw new HttpError(400, `${label} fora do intervalo aceito.`, 'invalid_number');
  return number;
}

// Fatos confirmados dos documentos deste contrato (e da proposta que o originou) → termos do catálogo.
async function contractFacts(token, contract) {
  const owners = [`and(entity_type.eq.contract,entity_id.eq.${contract.id})`];
  if (contract.proposal_id) owners.push(`and(entity_type.eq.proposal,entity_id.eq.${contract.proposal_id})`);
  const documents = await rest(token, `fin_private_documents?select=id,title&buyer_organization_id=eq.${contract.organization_id}&removed_at=is.null&or=(${owners.join(',')})&limit=50`);
  const titles = new Map((documents || []).map((row) => [row.id, row.title]));
  const facts = titles.size
    ? await rest(token, `fin_extraction_facts?select=document_id,schema_key,field_key,status,value_state,normalized_value,unit,currency,page,confirmed_at&organization_id=eq.${contract.organization_id}&document_id=in.(${[...titles.keys()].join(',')})&status=eq.confirmed&limit=500`)
    : [];
  return contractTermSuggestions(contract.product, (facts || []).map((fact) => ({ ...fact, document_title: titles.get(fact.document_id) || null })));
}

/**
 * @returns {Promise<boolean>} true quando a rota foi tratada aqui.
 */
export async function handleFinanceContracts(req, res, { resource, sub, token, headers, session }) {
  if (await handleContractOperations(req, res, { resource, token, headers }, contractFacts)) return true;
  if (await handleFinanceInstitutional(req, res, { resource, sub, token, headers })) return true;
  if (await handleFinanceNegotiations(req, res, { resource, sub, token, headers })) return true;
  if (await handleFinanceEconomics(req, res, { resource, sub, token, headers })) return true;
  if (resource==='contract-import-result' && req.method==='GET') {
    const q=query(req);
    const organization=await memberOrganization(token,q.get('organization_id'),['BUYER']);
    const result=await contractIntegrityRpc(token,'fin_contract_import_result',{
      p_org:organization.id,p_entity:q.get('legal_entity_id')?requireUuid(q.get('legal_entity_id'),'legal_entity_id'):null,
      p_key:requireUuid(q.get('request_key'),'request_key')
    });
    json(res,200,{ok:true,...result},headers);return true;
  }
  if (resource==='contract-owner' && req.method==='POST') {
    const body=await readBody(req);
    const changed=await contractIntegrityRpc(token,'fin_assign_contract_owner',{
      p_contract:requireUuid(body.contract_id,'contract_id'),p_expected_owner:requireUuid(body.expected_owner_id,'expected_owner_id'),p_owner:requireUuid(body.owner_id,'owner_id')
    });
    json(res,200,{ok:true,changed},headers);return true;
  }
  if (resource === 'contract-detail' && req.method === 'GET') {
    const contractId = requireUuid(query(req).get('id'), 'id');
    const rows = await rest(token, `fin_contracts?select=*&id=eq.${contractId}&limit=1`);
    let contract = rows?.[0];
    // Contrato de outra organização ou de outra entidade: o RLS devolve vazio.
    if (!contract) throw new HttpError(404, 'Contrato não encontrado ou sem acesso para a sua conta.', 'contract_not_found');
    if(query(req).has('section')) {
      json(res,200,await readContractSection(token,contract,query(req),session.user.id),headers);
      return true;
    }
    const org = contract.organization_id;
    // Resolve procurement provenance alongside independent sections. All reads
    // keep the caller JWT, RLS and organization filters; response shape is stable.
    const sourceRfqRead = async () => {
      if (!contract.proposal_id) return null;
      const proposal = (await rest(token, `fin_proposals?select=rfq_id&buyer_organization_id=eq.${org}&id=eq.${contract.proposal_id}&limit=1`))?.[0];
      return proposal?.rfq_id ? (await rest(token, `fin_rfqs?select=id,title&organization_id=eq.${org}&id=eq.${proposal.rfq_id}&limit=1`))?.[0] || null : null;
    };
    const [versions, amendments, milestones, renewals, children, providers, sourceRfq, ownerContext, marked] = await Promise.all([
      rest(token, `fin_contract_versions?select=version,effective_from,source,amendment_id,reason,terms,recorded_by,recorded_at&contract_id=eq.${contractId}&order=version.desc&limit=101`),
      rest(token, `fin_contract_amendments?select=id,number,title,signed_on,effective_from,summary,previous_ends_on,new_ends_on,previous_notice_days,new_notice_days,document_id,recorded_by,recorded_at&contract_id=eq.${contractId}&order=number.desc&limit=101`),
      rest(token, `fin_contract_milestones?select=id,kind,title,due_on,lead_days,recurrence,ends_after,owner_id,status,completed_at&contract_id=eq.${contractId}&order=status.desc,due_on.asc,id.asc&limit=201`),
      rest(token, `fin_renewal_milestones?select=milestone,triggered_at,task_id&contract_id=eq.${contractId}&order=triggered_at.desc&limit=21`),
      rest(token, `fin_contracts?select=id,title,product,status,ends_on&organization_id=eq.${org}&parent_contract_id=eq.${contractId}&order=created_at.desc,id.desc&limit=51`),
      rest(token, `fin_providers?select=id,name&organization_id=eq.${org}&id=eq.${contract.provider_id}&limit=1`),
      sourceRfqRead(),
      readContractOwnerContext(token,contract),
      markContracts(token, org, [contract])
    ]);
    [contract] = marked;
    const ordered = (versions || []).slice(0,100);
    // A bounded history can contain only future versions. Query the effective
    // version independently when truncated, instead of reporting false absence.
    const effectiveRows=(versions||[]).length>100?await rest(token,`fin_contract_versions?select=version,effective_from,source,amendment_id,reason,terms,recorded_by,recorded_at&contract_id=eq.${contractId}&effective_from=lte.${new Date().toISOString().slice(0,10)}&order=version.desc&limit=1`):ordered;
    const coverage=Object.fromEntries([['versions',versions,100],['amendments',amendments,100],['milestones',milestones,200],['renewal_milestones',renewals,20],['children',children,50]].map(([key,value,limit])=>[key,{limit,has_more:(value||[]).length>limit}]));
    const informationQuality=contractInformationQuality(contract,{ownerContext});
    // Diff factual de cada versão contra a anterior (sem juízo de valor).
    const withDiff = ordered.map((version, index) => ({
      ...version,
      changes: index + 1 < (versions||[]).length ? diffContractTerms(contract.product, versions[index + 1].terms, version.terms) : []
    }));
    const effective = effectiveTerms(effectiveRows||[]);
    json(res, 200, {
      ok: true,
      contract: { ...contract, provider_name: providers?.[0]?.name || 'Instituição' },
      source_rfq: sourceRfq || null,
      effective,
      scheduled: effective ? null : scheduledTerms(ordered),
      versions: withDiff,
      amendments: (amendments || []).slice(0,100),
      milestones: (milestones || []).slice(0,200),
      renewal_milestones: (renewals || []).slice(0,20),
      children: (children || []).slice(0,50),
      coverage:{sections:coverage,effective_terms:'authorized_applicable_version',operational_sections:'load_independently'},
      information_quality:informationQuality,
      owner_context:ownerContext,
      next_actions:informationQuality.signals,
      sections:Object.fromEntries(['documents','obligations','tasks','milestones','renewals'].map(section=>[section,{method:'GET',endpoint:`contract-detail?id=${contractId}&section=${section}`,loaded:false}])),
      consistency:'live_reads_not_transaction_snapshot'
    }, headers);
    return true;
  }

  // Valores confirmados em documentos do contrato (e da proposta que o
  // originou) para preencher o formulário de termos sem redigitar. Só leitura,
  // sob RLS: documento ou fato fora do alcance de quem chama não aparece.
  if (resource === 'contract-fact-suggestions' && req.method === 'GET') {
    const contractId = requireUuid(query(req).get('contract_id'), 'contract_id');
    const contract = (await rest(token, `fin_contracts?select=id,product,proposal_id,organization_id&id=eq.${contractId}&limit=1`))?.[0];
    if (!contract) throw new HttpError(404, 'Contrato não encontrado ou sem acesso para a sua conta.', 'contract_not_found');
    const result = await contractFacts(token, contract);
    json(res, 200, { ok: true, ...result }, headers);
    return true;
  }

  if (resource === 'contract-import' && req.method === 'POST') {
    const body = await readBody(req);
    const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
    const product = clean(body.product);
    if (!CONTRACT_CATEGORIES[product]) throw new HttpError(400, 'Categoria de contrato inválida.', 'invalid_product');
    const title = limited(body.title, 200);
    if (title.length < 2 || /[<>]/.test(title)) throw new HttpError(400, 'Dê um título ao contrato (2 a 200 caracteres, sem HTML).', 'invalid_title');
    const starts = requireDate(body.starts_on, 'Início');
    const ends = requireDate(body.ends_on, 'Fim');
    if (ends < starts) throw new HttpError(400, 'O fim do contrato não pode anteceder o início.', 'invalid_period');
    const notice = intOrNull(body.renewal_notice_days ?? 60, 0, 3650, 'Aviso prévio');
    const currency = clean(body.currency).toUpperCase() || null;
    if (currency && !/^[A-Z]{3}$/.test(currency)) throw new HttpError(400, 'Moeda inválida (código ISO de três letras).', 'invalid_currency');
    const terms = checkedTerms(product, body.terms || {});
    const headerKey=req.headers?.['x-arandu-request-key'];
    if(headerKey!==undefined && typeof headerKey!=='string') throw new HttpError(400,'Chave de intenção inválida.','invalid_request_key');
    if(body.request_key && headerKey && body.request_key!==headerKey) throw new HttpError(400,'As chaves de intenção precisam coincidir.','invalid_request_key');
    const key=body.request_key||headerKey;
    if(body.owner_id!==undefined && !key) throw new HttpError(400,'Atribuir responsável no registro exige uma chave de intenção.','request_key_required');
    const parameters = {
      p_org: organization.id,
      p_entity: clean(body.legal_entity_id) ? requireUuid(body.legal_entity_id, 'legal_entity_id') : null,
      p_provider: requireUuid(body.provider_id, 'provider_id'),
      p_product: product, p_title: title, p_starts: starts, p_ends: ends, p_notice: notice,
      p_auto_renew: body.auto_renew === true, p_currency: currency, p_terms: terms,
      p_parent: clean(body.parent_contract_id) ? requireUuid(body.parent_contract_id, 'parent_contract_id') : null
    };
    const receipt=key ? await contractIntegrityRpc(token,'fin_import_contract_intent',{
      p_org:parameters.p_org,p_entity:parameters.p_entity,p_key:requireUuid(key,'request_key'),p_owner:body.owner_id?requireUuid(body.owner_id,'owner_id'):null,
      p_input:{provider_id:parameters.p_provider,product:parameters.p_product,title:parameters.p_title,starts_on:parameters.p_starts,ends_on:parameters.p_ends,renewal_notice_days:parameters.p_notice,auto_renew:parameters.p_auto_renew,currency:parameters.p_currency,terms:parameters.p_terms,parent_contract_id:parameters.p_parent}
    }) : {id:await rpc(token,'fin_import_contract',parameters),replayed:false};
    const id=receipt.id;
    // Próxima ação criada junto com o contrato (tarefa de revisão de renovação),
    // lida sob RLS para a tela dizer o que vem depois sem nova consulta.
    const [saved, task] = await Promise.all([
      rest(token, `fin_contracts?select=status,ends_on,renewal_notice_days,owner_id,current_version&id=eq.${id}&limit=1`),
      rest(token, `fin_tasks?select=id,title,due_on&organization_id=eq.${organization.id}&related_type=eq.contract&related_id=eq.${id}&status=eq.open&order=created_at.asc&limit=1`)
    ]);
    json(res, receipt.replayed?200:201, { ok: true, id, replayed:receipt.replayed, creation_version:key?1:undefined, owner_id:saved?.[0]?.owner_id||null, current_version:saved?.[0]?.current_version||null, status: saved?.[0]?.status || null, next_task: task?.[0] || null }, headers);
    return true;
  }

  if (resource === 'contract-terms' && req.method === 'POST') {
    const body = await readBody(req);
    const contractId = requireUuid(body.contract_id, 'contract_id');
    const rows = await rest(token, `fin_contracts?select=id,product&id=eq.${contractId}&limit=1`);
    if (!rows?.[0]) throw new HttpError(404, 'Contrato não encontrado ou sem acesso para a sua conta.', 'contract_not_found');
    const expected = intOrNull(body.expected_version, 0, 100000, 'Versão esperada');
    if (expected === null) throw new HttpError(400, 'Informe a versão atual dos termos.', 'invalid_version');
    const reason = limited(body.reason, 1000);
    if (reason && /[<>]/.test(reason)) throw new HttpError(400, 'Justificativa sem HTML.', 'invalid_reason');
    const version = await rpc(token, 'fin_record_contract_terms', {
      p_contract: contractId, p_terms: checkedTerms(rows[0].product, body.terms || {}), p_expected: expected,
      p_reason: reason || null, p_effective_from: requireDate(body.effective_from, 'Vigência dos termos', { optional: true })
    });
    json(res, 201, { ok: true, version }, headers);
    return true;
  }

  if (resource === 'contract-amendments' && req.method === 'POST') {
    const body = await readBody(req);
    const contractId = requireUuid(body.contract_id, 'contract_id');
    const rows = await rest(token, `fin_contracts?select=id,product&id=eq.${contractId}&limit=1`);
    if (!rows?.[0]) throw new HttpError(404, 'Contrato não encontrado ou sem acesso para a sua conta.', 'contract_not_found');
    const title = limited(body.title, 200);
    if (title.length < 2 || /[<>]/.test(title)) throw new HttpError(400, 'Dê um título ao aditivo.', 'invalid_title');
    const summary = limited(body.summary, 4000);
    if (/[<>]/.test(summary)) throw new HttpError(400, 'Resumo sem HTML.', 'invalid_summary');
    const hasTerms = body.terms && typeof body.terms === 'object';
    const id = await rpc(token, 'fin_record_contract_amendment', {
      p_contract: contractId, p_title: title,
      p_effective_from: requireDate(body.effective_from, 'Vigência do aditivo'),
      p_signed_on: requireDate(body.signed_on, 'Assinatura', { optional: true }),
      p_summary: summary || null,
      p_terms: hasTerms ? checkedTerms(rows[0].product, body.terms) : null,
      p_new_ends_on: requireDate(body.new_ends_on, 'Novo fim', { optional: true }),
      p_new_notice_days: intOrNull(body.new_notice_days, 0, 3650, 'Novo aviso prévio'),
      p_document: clean(body.document_id) ? requireUuid(body.document_id, 'document_id') : null,
      p_expected: hasTerms ? intOrNull(body.expected_version, 0, 100000, 'Versão esperada') : null
    });
    json(res, 201, { ok: true, id }, headers);
    return true;
  }

  if (resource === 'contract-milestones' && !sub && req.method === 'POST') {
    const body = await readBody(req);
    const kind = clean(body.kind);
    if (!MILESTONE_KINDS[kind]) throw new HttpError(400, 'Tipo de marco inválido.', 'invalid_milestone');
    const recurrence = clean(body.recurrence) || 'none';
    if (!RECURRENCES[recurrence]) throw new HttpError(400, 'Recorrência inválida.', 'invalid_milestone');
    const title = limited(body.title, 200);
    if (title.length < 2 || /[<>]/.test(title)) throw new HttpError(400, 'Dê um título ao marco.', 'invalid_title');
    const id = await rpc(token, 'fin_create_contract_milestone', {
      p_contract: requireUuid(body.contract_id, 'contract_id'), p_kind: kind, p_title: title,
      p_due_on: requireDate(body.due_on, 'Data do marco'),
      p_lead_days: intOrNull(body.lead_days ?? 30, 0, 365, 'Antecedência'),
      p_recurrence: recurrence,
      p_ends_after: requireDate(body.ends_after, 'Fim da recorrência', { optional: true }),
      p_owner: clean(body.owner_id) ? requireUuid(body.owner_id, 'owner_id') : null
    });
    json(res, 201, { ok: true, id }, headers);
    return true;
  }

  if (resource === 'contract-milestones' && !sub && req.method === 'PATCH') {
    const body = await readBody(req);
    const action = clean(body.action);
    if (!['done', 'cancelled'].includes(action)) throw new HttpError(400, 'Ação de marco inválida.', 'invalid_milestone');
    const status = await rpc(token, 'fin_settle_contract_milestone', { p_milestone: requireUuid(body.milestone_id, 'milestone_id'), p_action: action });
    json(res, 200, { ok: true, status }, headers);
    return true;
  }

  if (resource === 'contract-milestones' && sub === 'process' && req.method === 'POST') {
    const body = await readBody(req);
    const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
    const created = await rpc(token, 'fin_process_contract_milestones', { p_org: organization.id, p_day: new Date().toISOString().slice(0, 10) });
    json(res, 200, { ok: true, tasks_created: Number(created) || 0 }, headers);
    return true;
  }

  return false;
}

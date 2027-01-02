import { relationshipPageControls, readRelationshipPage } from './finance-relationship-pages.mjs';
import { HttpError, json, readBody, clean, limited, validEmail } from '../../api-core.mjs';
import { GUARANTEE_DEBT, requireUuid, query, rest, rpc, memberOrganization } from './finance-core.mjs';
import { pagedRows } from './finance-paged-rows.mjs';
import { FACILITY_KINDS, GUARANTEE_KINDS, portfolioViews, relationshipMetrics, relationshipMap } from '../../finance/portfolio.mjs';
import { guaranteeOwner } from '../../finance/debt-guarantees.mjs';
import { debtIntelligence, declaredDebtSchedule } from '../../finance/debt-intelligence.mjs';
import { dueSinceBalance } from '../../finance/balance-batch.mjs';
import { INDEXERS, AMORTIZATION, CONTRACT_CATEGORIES } from '../../finance/contract-terms.mjs';
import { crmGraphContext } from './finance-crm-context.mjs';
import { readPortfolioContext } from './finance-portfolio-context.mjs';
import { readOperationLeftovers, readReplacements } from './finance-operation-endings.mjs';
import { readRelationshipOperatingSection } from './finance-relationship-operating.mjs';
import { readContractPayments } from './finance-schedule-terms.mjs';
import { answerRepeated } from './finance-repeated-records.mjs';
import { repeatedRows, sameDebt, sameGuarantee } from '../../finance/repeated-records.mjs';

// Relationship & Portfolio: memória institucional do provedor e visão de
// dívida/limites/garantias. Leituras sob RLS (entidade incluída); escrita só
// por RPC. Visões calculadas aqui sobre linhas já autorizadas, por moeda.

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CATEGORIES = ['credit', 'acquiring', 'cash_management', 'guarantee', 'fx', 'insurance', 'investment', 'other'];

function date(value, label, { optional = true } = {}) {
  const day = clean(value);
  if (!day && optional) return null;
  if (!DATE.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) throw new HttpError(400, `${label}: data no formato AAAA-MM-DD.`, 'invalid_date');
  return day;
}
function amount(value, label, { min = 0, max = 1e15 } = {}) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) throw new HttpError(400, `${label}: valor fora do intervalo aceito.`, 'invalid_amount');
  return Math.round(number * 100) / 100;
}
// Taxas são gravadas com quatro casas (numeric(9,4)): arredondar a centésimos perderia o spread contratado.
function ratePct(value, label, { min = 0, max }) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) throw new HttpError(400, `${label}: valor fora do intervalo aceito.`, 'invalid_amount');
  return Number(number.toFixed(4));
}
// Campos que uma edição pode omitir. A função SQL regrava a linha inteira: o que a tela não envia precisa voltar como
// estava, senão editar o nome apagaria o vínculo com o contrato, a taxa e as notas. Para limpar, envia-se vazio.
const EDITABLE = 'legal_entity_id,provider_id,contract_id,kind,name,currency,approved_limit,principal_amount,indexer,spread_pct_year,rate_pct_year,amortization,starts_on,maturity_on,status,source,source_reference,review_after_days,notes';
async function keepOmitted(token, organizationId, body) {
  const id = requireUuid(body.facility_id, 'facility_id');
  const current = (await rest(token, `fin_facilities?select=${EDITABLE}&organization_id=eq.${organizationId}&id=eq.${id}&limit=1`))?.[0];
  if (!current) throw new HttpError(404, 'Operação não encontrada ou sem acesso para a sua conta.', 'facility_not_found');
  return { ...current, ...body };
}
function optionalUuid(value, label) {
  return clean(value) ? requireUuid(value, label) : null;
}
function text(value, max, label, { min = 0 } = {}) {
  const out = limited(value, max);
  if (out && (out.length < min || /[<>]/.test(out))) throw new HttpError(400, `${label}: ${min ? `${min} a ` : 'até '}${max} caracteres, sem HTML.`, 'invalid_text');
  return out || null;
}
const inList = (ids) => `(${ids.join(',')})`;

/**
 * @returns {Promise<boolean>} true quando a rota foi tratada aqui.
 */
export async function handleFinancePortfolio(req, res, { resource, sub, token, headers, session }) {
  // ------------------------------------------- relacionamento com provedor
  if (resource === 'provider-relationship' && req.method === 'GET') {
    if (query(req).has('include_crm') && query(req).get('include_crm') !== 'true') throw new HttpError(400, 'Expansão CRM inválida.', 'invalid_crm');
    const organization = await memberOrganization(token, query(req).get('organization_id'), ['BUYER']);
    const org = organization.id;
    const providerId = requireUuid(query(req).get('provider_id'), 'provider_id');
    const providerRows = await rest(token, `fin_providers?select=id,name,kind,website,region,status,verification_state,regulator_checked_at,products,created_at&organization_id=eq.${org}&id=eq.${providerId}&limit=1`);
    const provider = providerRows?.[0];
    if (!provider) throw new HttpError(404, 'Instituição não encontrada nesta organização.', 'provider_not_found');
    const params=query(req),entity=params.has('legal_entity_id')?requireUuid(params.get('legal_entity_id'),'legal_entity_id'):null;
    if(params.getAll('legal_entity_id').length>1)throw new HttpError(400,'Filtro de entidade repetido.','invalid_relationship_page');
    if(entity) {
      if(!params.has('section'))throw new HttpError(400,'Use uma seção paginada para o contexto por entidade.','relationship_entity_requires_section');
      const exists=await rest(token,`fin_legal_entities?select=id&organization_id=eq.${org}&id=eq.${entity}&limit=1`);
      if(!exists?.length)throw new HttpError(404,'Entidade indisponível para esta conta.','relationship_entity_not_found');
    }
    const scope = { org, provider: providerId,...(entity?{entity}:{}) };
    if(['facilities','obligations','documents'].includes(params.get('section'))) {
      json(res,200,{...await readRelationshipOperatingSection(token,scope,params,session.user.id),provider},headers);return true;
    }
    const controls = relationshipPageControls(query(req), scope);
    if (controls.section) {
      const result = await readRelationshipPage(token, scope, controls.section, controls.limit, controls.cursor);
      json(res, 200, { ok: true, ...result }, headers);
      return true;
    }
    const [contacts, relationships, issues, reviews, templates, invites, proposals, contractPage, facilities, events, taskPage, crm] = await Promise.all([
      rest(token, `fin_provider_contacts?select=id,legal_entity_id,name,title,email,phone,is_primary,created_at&organization_id=eq.${org}&provider_id=eq.${providerId}&archived_at=is.null&order=is_primary.desc,name.asc&limit=100`),
      rest(token, `fin_provider_relationships?select=id,legal_entity_id,status,owner_id,categories,since_on,notes,updated_at&organization_id=eq.${org}&provider_id=eq.${providerId}&limit=200`),
      rest(token, `fin_provider_issues?select=id,legal_entity_id,contract_id,title,description,category,severity,status,opened_on,due_on,resolved_at,resolution,owner_id,created_at&organization_id=eq.${org}&provider_id=eq.${providerId}&order=created_at.desc&limit=200`),
      rest(token, `fin_provider_reviews?select=id,template_id,legal_entity_id,period_start,period_end,scores,weighted_result,answered_weight,comment,reviewer_id,created_at&organization_id=eq.${org}&provider_id=eq.${providerId}&order=period_end.desc&limit=50`),
      rest(token, `fin_scorecard_templates?select=id,template_key,version,name,criteria,status&organization_id=eq.${org}&order=template_key.asc,version.desc&limit=100`),
      rest(token, `fin_rfq_invites?select=id,rfq_id,status,created_at&buyer_organization_id=eq.${org}&provider_id=eq.${providerId}&order=created_at.desc&limit=500`),
      rest(token, `fin_proposals?select=id,invite_id,rfq_id,status,current_version,updated_at&buyer_organization_id=eq.${org}&provider_id=eq.${providerId}&limit=500`),
      readRelationshipPage(token, scope, 'contracts', controls.limit),
      rest(token, `fin_facilities?select=id,legal_entity_id,name,kind,currency,approved_limit,status,maturity_on&organization_id=eq.${org}&provider_id=eq.${providerId}&limit=200`),
      rest(token, `fin_events?select=event_type,happened_at,legal_entity_id&organization_id=eq.${org}&entity_type=eq.provider&entity_id=eq.${providerId}&order=happened_at.desc&limit=50`),
      readRelationshipPage(token, scope, 'tasks', controls.limit),
      params.get('include_crm') === 'true' ? crmGraphContext(token, org, 'provider', providerId) : null
    ]);
    const contracts = contractPage.rows;
    const proposalIds = (proposals || []).filter((row) => row.current_version > 0).map((row) => row.id);
    const facilityIds = (facilities || []).map((row) => row.id);
    const rfqIds = [...new Set([...(invites || []).map(row => row.rfq_id), ...(proposals || []).map(row => row.rfq_id)].filter(Boolean))];
    const [firstVersions, balances, rfqs] = await Promise.all([
      proposalIds.length ? rest(token, `fin_proposal_versions?select=proposal_id,submitted_at&proposal_id=in.${inList(proposalIds)}&version=eq.1&limit=500`) : [],
      facilityIds.length ? rest(token, `fin_facility_balances?select=facility_id,as_of,recorded_at,used_limit_amount,outstanding_amount,source,source_reference&facility_id=in.${inList(facilityIds)}&order=as_of.desc,recorded_at.desc&limit=2000`) : [],
      rfqIds.length ? rest(token, `fin_rfqs?select=id,title,product,status,response_deadline,revision&organization_id=eq.${org}&id=in.${inList(rfqIds)}&order=created_at.desc&limit=500`) : []
    ]);
    const timeline = [
      ...(invites || []).map((row) => ({ at: row.created_at, kind: 'invite', text: 'Convidado para uma solicitação', ref: row.rfq_id })),
      ...(contracts || []).map((row) => ({ at: row.starts_on, kind: 'contract', text: `Contrato ${row.title || (CONTRACT_CATEGORIES[row.product] ? `de ${CONTRACT_CATEGORIES[row.product].toLowerCase()}` : 'sem título')} iniciado`, ref: row.id })),
      ...(issues || []).map((row) => ({ at: row.created_at, kind: 'issue', text: `Pendência aberta: ${row.title}`, ref: row.id })),
      ...(issues || []).filter((row) => row.resolved_at).map((row) => ({ at: row.resolved_at, kind: 'issue_closed', text: `Pendência ${row.status === 'resolved' ? 'resolvida' : 'cancelada'}: ${row.title}`, ref: row.id })),
      ...(reviews || []).map((row) => ({ at: row.created_at, kind: 'review', text: 'Avaliação registrada pela empresa', ref: row.id })),
      ...(events || []).filter((row) => /contact|relationship/.test(row.event_type)).map((row) => ({ at: row.happened_at, kind: 'event', text: ({ provider_contact_added: 'Contato adicionado', provider_contact_archived: 'Contato arquivado', provider_relationship_set: 'Relacionamento atualizado' })[row.event_type] || 'Registro de relacionamento', ref: null }))
    ].filter((row) => row.at).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 60);
    json(res, 200, {
      ok: true,
      provider,
      ...(crm ? { crm } : {}),
      contacts: contacts || [],
      relationships: relationships || [],
      issues: issues || [],
      reviews: reviews || [],
      templates: (templates || []).filter((row) => row.status === 'active'),
      contracts: contracts || [],
      tasks: taskPage.rows,
      pages: { contracts: contractPage.page, tasks: taskPage.page },
      operational_sections:Object.fromEntries(['facilities','obligations','documents'].map(section=>[section,{method:'GET',endpoint:`provider-relationship?organization_id=${org}&provider_id=${providerId}&section=${section}`,loaded:false}])),
      facilities: facilities || [],
      balances: balances || [],
      rfqs: rfqs || [],
      invites: invites || [],
      proposals: proposals || [],
      coverage: { partial: true, tasks_truncated: taskPage.page.has_more, contracts_truncated: contractPage.page.has_more, limits: { tasks: controls.limit, contacts: 100, relationships: 200, issues: 200, reviews: 50, invites: 500, proposals: 500, contracts: controls.limit, facilities: 200, balances: 2000, rfqs: 500, events: 50 } },
      metrics: relationshipMetrics({ invites: invites || [], proposals: proposals || [], firstVersions: firstVersions || [], contracts: contracts || [], facilities: facilities || [], issues: issues || [], reviews: reviews || [] }),
      map: relationshipMap({ contracts: contracts || [], facilities: facilities || [], balances: balances || [], relationships: relationships || [] }),
      timeline,
      neutrality: 'Fatos do histórico da sua empresa e avaliações definidas por ela. O Arandu não classifica nem recomenda instituições.'
    }, headers);
    return true;
  }

  if (resource === 'provider-contacts' && req.method === 'POST') {
    const body = await readBody(req);
    const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
    const name = text(body.name, 120, 'Nome', { min: 2 });
    if (!name || /@/.test(name)) throw new HttpError(400, 'Informe o nome do contato (sem e-mail no nome).', 'invalid_contact');
    const email = clean(body.email).toLowerCase();
    if (email && !validEmail(email)) throw new HttpError(400, 'E-mail de contato inválido.', 'invalid_contact');
    const phone = clean(body.phone);
    if (phone && !/^[0-9+() .-]{6,40}$/.test(phone)) throw new HttpError(400, 'Telefone inválido.', 'invalid_contact');
    const id = await rpc(token, 'fin_add_provider_contact', {
      p_org: organization.id, p_provider: requireUuid(body.provider_id, 'provider_id'), p_name: name, p_title: text(body.title, 120, 'Cargo'),
      p_email: email || null, p_phone: phone || null, p_entity: optionalUuid(body.legal_entity_id, 'legal_entity_id'), p_primary: body.is_primary === true
    });
    json(res, 201, { ok: true, id }, headers);
    return true;
  }
  if (resource === 'provider-contacts' && req.method === 'DELETE') {
    const body = await readBody(req);
    await rpc(token, 'fin_archive_provider_contact', { p_contact: requireUuid(body.contact_id, 'contact_id') });
    json(res, 200, { ok: true }, headers);
    return true;
  }

  if (resource === 'provider-relationships' && req.method === 'POST') {
    const body = await readBody(req);
    const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
    const status = clean(body.status) || 'active';
    if (!['prospect', 'active', 'inactive'].includes(status)) throw new HttpError(400, 'Estado de relacionamento inválido.', 'invalid_relationship');
    const categories = Array.isArray(body.categories) ? [...new Set(body.categories.map((item) => clean(item)))] : [];
    if (categories.some((item) => !CATEGORIES.includes(item)) || categories.length > 10) throw new HttpError(400, 'Categoria de relacionamento inválida.', 'invalid_relationship');
    const id = await rpc(token, 'fin_set_provider_relationship', {
      p_org: organization.id, p_provider: requireUuid(body.provider_id, 'provider_id'), p_entity: requireUuid(body.legal_entity_id, 'legal_entity_id'),
      p_status: status, p_owner: optionalUuid(body.owner_id, 'owner_id'), p_categories: categories,
      p_since: date(body.since_on, 'Início do relacionamento'), p_notes: text(body.notes, 2000, 'Notas')
    });
    json(res, 200, { ok: true, id }, headers);
    return true;
  }

  if (resource === 'provider-issues' && req.method === 'POST') {
    const body = await readBody(req);
    const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
    const category = clean(body.category) || 'service';
    const severity = clean(body.severity) || 'medium';
    if (!['service', 'billing', 'implementation', 'compliance', 'documentation', 'other'].includes(category) || !['low', 'medium', 'high'].includes(severity)) {
      throw new HttpError(400, 'Categoria ou severidade inválida.', 'invalid_issue');
    }
    const title = text(body.title, 200, 'Título', { min: 3 });
    if (!title) throw new HttpError(400, 'Dê um título à issue.', 'invalid_issue');
    const id = await rpc(token, 'fin_open_provider_issue', {
      p_org: organization.id, p_provider: requireUuid(body.provider_id, 'provider_id'), p_title: title, p_category: category, p_severity: severity,
      p_description: text(body.description, 4000, 'Descrição'), p_entity: optionalUuid(body.legal_entity_id, 'legal_entity_id'),
      p_contract: optionalUuid(body.contract_id, 'contract_id'), p_due: date(body.due_on, 'Prazo'), p_owner: optionalUuid(body.owner_id, 'owner_id')
    });
    json(res, 201, { ok: true, id }, headers);
    return true;
  }
  if (resource === 'provider-issues' && req.method === 'PATCH') {
    const body = await readBody(req);
    const status = clean(body.status);
    if (!['in_progress', 'resolved', 'cancelled'].includes(status)) throw new HttpError(400, 'Estado de issue inválido.', 'invalid_issue');
    await rpc(token, 'fin_update_provider_issue', { p_issue: requireUuid(body.issue_id, 'issue_id'), p_status: status, p_resolution: text(body.resolution, 2000, 'Resolução') });
    json(res, 200, { ok: true }, headers);
    return true;
  }

  if (resource === 'scorecard-templates' && req.method === 'GET') {
    const organization = await memberOrganization(token, query(req).get('organization_id'), ['BUYER']);
    const rows = await rest(token, `fin_scorecard_templates?select=id,template_key,version,name,criteria,status,created_at&organization_id=eq.${organization.id}&order=template_key.asc,version.desc&limit=200`);
    json(res, 200, { ok: true, rows: rows || [], notice: 'Critérios e pesos são da sua empresa. O Arandu não fornece score padrão de instituições.' }, headers);
    return true;
  }
  if (resource === 'scorecard-templates' && req.method === 'POST') {
    const body = await readBody(req);
    const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
    const key = clean(body.template_key);
    if (!/^[a-z][a-z0-9_]{1,40}$/.test(key)) throw new HttpError(400, 'Dê ao modelo um nome que comece por letra.', 'invalid_scorecard');
    const criteria = Array.isArray(body.criteria) ? body.criteria.slice(0, 21).map((item) => ({
      key: clean(item?.key), label: limited(item?.label, 120), weight: Number(item?.weight), scale_max: Number(item?.scale_max || 5)
    })) : [];
    if (!criteria.length || criteria.length > 20 || criteria.some((item) => !/^[a-z][a-z0-9_]{1,40}$/.test(item.key) || item.label.length < 2 || /[<>]/.test(item.label)
      || !(item.weight > 0 && item.weight <= 100) || ![5, 10, 100].includes(item.scale_max))) {
      throw new HttpError(400, 'Cada critério precisa de um nome que comece por letra, peso maior que 0 e até 100 e nota de 0 a 5, 10 ou 100.', 'invalid_scorecard');
    }
    const id = await rpc(token, 'fin_create_scorecard_template', { p_org: organization.id, p_key: key, p_name: text(body.name, 120, 'Nome', { min: 2 }), p_criteria: criteria });
    json(res, 201, { ok: true, id }, headers);
    return true;
  }

  if (resource === 'provider-reviews' && req.method === 'POST') {
    const body = await readBody(req);
    const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
    const scores = {};
    for (const [key, value] of Object.entries(body.scores && typeof body.scores === 'object' ? body.scores : {}).slice(0, 20)) {
      if (!/^[a-z][a-z0-9_]{1,40}$/.test(key) || value === '' || value === null) continue;
      const number = Number(value);
      if (!Number.isFinite(number) || number < 0) throw new HttpError(400, 'Nota inválida.', 'invalid_review');
      scores[key] = number;
    }
    if (!Object.keys(scores).length) throw new HttpError(400, 'Responda ao menos um critério.', 'invalid_review');
    const start = date(body.period_start, 'Início do período', { optional: false });
    const end = date(body.period_end, 'Fim do período', { optional: false });
    if (end < start) throw new HttpError(400, 'O período termina antes de começar.', 'invalid_period');
    const id = await rpc(token, 'fin_record_provider_review', {
      p_org: organization.id, p_provider: requireUuid(body.provider_id, 'provider_id'), p_template: requireUuid(body.template_id, 'template_id'),
      p_period_start: start, p_period_end: end, p_scores: scores, p_entity: optionalUuid(body.legal_entity_id, 'legal_entity_id'),
      p_comment: text(body.comment, 2000, 'Comentário')
    });
    json(res, 201, { ok: true, id }, headers);
    return true;
  }

  // ------------------------------------------------------------ portfólio
  if (resource === 'portfolio' && sub === 'context' && req.method === 'GET') {
    json(res,200,await readPortfolioContext(token,query(req),session.user.id),headers);
    return true;
  }
  if (resource === 'portfolio' && !sub && req.method === 'GET') {
    const organization = await memberOrganization(token, query(req).get('organization_id'), ['BUYER']);
    const org = organization.id;
    const horizon = Number(query(req).get('horizon_months') || 12);
    if (![3, 6, 12, 18, 24, 36].includes(horizon)) throw new HttpError(400, 'Horizonte inválido.', 'invalid_horizon');
    const shocks = {};
    for (const key of ['cdi', 'selic', 'ipca', 'sofr']) {
      const raw = query(req).get(`shock_${key}`);
      if (raw === null || raw === '') continue;
      const value = Number(raw);
      if (!Number.isFinite(value) || Math.abs(value) > 50) throw new HttpError(400, 'Choque de indexador inválido.', 'invalid_shock');
      shocks[key] = value;
    }
    // Entidade em foco: as visões somam só ela e as unidades abaixo dela (ou só o nível de grupo). A lista segue inteira, porque
    // os formulários ligam operações de outras entidades que a pessoa já lê.
    const asked = clean(query(req).get('legal_entity_id')) || null;
    const focus = asked && asked !== 'group' ? requireUuid(asked, 'legal_entity_id') : asked;
    // Um lote que a fonte não entregou inteiro sai nomeado: total sobre parte das linhas pareceria dívida menor.
    const incomplete = [];
    const whole = async (name, path, limit) => {
      const { rows, complete } = await pagedRows(token, `${path}&limit=${limit}`, limit);
      if (!rows) throw new HttpError(502, 'Fonte operacional indisponível. Tente novamente.', 'invalid_operational_response');
      if (!complete) incomplete.push(name);
      return rows;
    };
    const [facilities, guarantees, providers, units] = await Promise.all([
      whole('facilities', `fin_facilities?select=*&organization_id=eq.${org}&order=maturity_on.asc.nullslast`, 2000),
      whole('guarantees', `fin_guarantees?select=*${GUARANTEE_DEBT}&organization_id=eq.${org}&order=created_at.desc`, 2000),
      whole('providers', `fin_providers?select=id,name&organization_id=eq.${org}`, 2000),
      focus && focus !== 'group' ? rest(token, `fin_legal_entities?select=id&organization_id=eq.${org}&parent_id=eq.${focus}&limit=500`) : []
    ]);
    const entities = new Set([focus, ...(units || []).map((row) => row.id)]);
    const focused = (rows) => (rows || []).filter((row) => !focus || (focus === 'group' ? !row.legal_entity_id : entities.has(row.legal_entity_id)));
    // A garantia é da empresa da dívida que ela cobre; `legal_entity_id` continua sendo onde ela foi registrada.
    const owned = (guarantees || []).map(({ facility, contract, ...row }) => ({ ...row, owner_entity_id: guaranteeOwner({ ...row, facility, contract }) }));
    // Pela organização, e não por uma lista de identificadores: com centenas de operações o endereço ficaria longo demais.
    const snapshots = facilities.length ? whole('balances', `fin_facility_balances?select=facility_id,as_of,recorded_at,outstanding_amount,used_limit_amount,source,source_reference&organization_id=eq.${org}&order=as_of.desc`, 10000) : [];
    const [balances, repayments, replacements, leftovers] = facilities.length ? await Promise.all([
      snapshots,
      whole('repayments', `fin_facility_repayments?select=facility_id,schedule_version,due_on,principal_amount&organization_id=eq.${org}&order=due_on.asc`, 20000),
      readReplacements(token, { org, facilities }),
      // Aviso a mais na tela: se esta leitura falhar, a carteira abre e diz que não verificou.
      readOperationLeftovers(token, { org, asOf: new Date().toISOString().slice(0, 10), held: { facilities, balances: snapshots } }).catch(() => null)
    ]) : [[], [], [], []];
    const names = new Map((providers || []).map((row) => [row.id, row.name]));
    json(res, 200, {
      ok: true,
      facilities: (facilities || []).map((row) => ({ ...row, provider_name: names.get(row.provider_id) || 'Instituição' })),
      guarantees: owned.map((row) => ({ ...row, provider_name: row.provider_id ? names.get(row.provider_id) || 'Instituição' : null })),
      balances: balances || [],
      replacements,
      leftovers,
      repeated: [...repeatedRows((facilities || []).filter((row) => row.status === 'active'), sameDebt)].map(([facility_id, first]) => ({ facility_id, first_id: first.id })),
      focus,
      incomplete,
      views: portfolioViews({ facilities: focused(facilities), balances: balances || [], repayments: repayments || [], guarantees: focused(owned.map((row) => ({ ...row, legal_entity_id: row.owner_entity_id }))), providers: providers || [], horizonMonths: horizon }),
      debt: debtIntelligence({ facilities: focused(facilities), balances: balances || [], shocks, today: new Date().toISOString().slice(0, 10) }),
      debt_schedule: declaredDebtSchedule({ facilities: facilities || [], balances: balances || [], repayments: repayments || [] }),
      due_since_balance: dueSinceBalance({ facilities, balances: balances || [], repayments: repayments || [], today: new Date().toISOString().slice(0, 10) }),
      boundary: 'Visão de procurement e relacionamento. Saldos e cronogramas são os registrados pela empresa; o Arandu não calcula juros nem substitui contabilidade ou TMS.'
    }, headers);
    return true;
  }

  if (resource === 'facilities' && !sub && req.method === 'POST') {
    const sent = await readBody(req);
    const organization = await memberOrganization(token, sent.organization_id, ['BUYER']);
    const body = clean(sent.facility_id) ? await keepOmitted(token, organization.id, sent) : sent;
    const kind = clean(body.kind);
    if (!FACILITY_KINDS[kind]) throw new HttpError(400, 'Tipo de operação inválido.', 'invalid_facility');
    const currency = clean(body.currency || 'BRL').toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) throw new HttpError(400, 'Moeda inválida.', 'invalid_currency');
    const indexer = clean(body.indexer) || null;
    if (indexer && !INDEXERS.includes(indexer)) throw new HttpError(400, 'Indexador inválido.', 'invalid_facility');
    const amortization = clean(body.amortization) || null;
    if (amortization && !AMORTIZATION.includes(amortization)) throw new HttpError(400, 'Amortização inválida.', 'invalid_facility');
    const status = clean(body.status) || 'active';
    if (!['prospective', 'active', 'matured', 'cancelled'].includes(status)) throw new HttpError(400, 'Estado inválido.', 'invalid_facility');
    const source = clean(body.source) || 'declared';
    if (!['declared', 'contract', 'import', 'integration'].includes(source)) throw new HttpError(400, 'Origem inválida.', 'invalid_facility');
    const name = text(body.name, 200, 'Nome', { min: 2 });
    if (!name) throw new HttpError(400, 'Dê um nome à operação.', 'invalid_facility');
    const approved = amount(body.approved_limit, 'Limite aprovado');
    const principal = amount(body.principal_amount, 'Principal');
    if (approved === null && principal === null) throw new HttpError(400, 'Informe o limite aprovado ou o principal contratado.', 'invalid_facility');
    const review = body.review_after_days === undefined || body.review_after_days === '' ? 90 : Number(body.review_after_days);
    if (!Number.isInteger(review) || review < 7 || review > 1825) throw new HttpError(400, 'Período de revisão entre 7 e 1825 dias.', 'invalid_facility');
    const write = {
      p_org: organization.id, p_facility: optionalUuid(body.facility_id, 'facility_id'), p_entity: optionalUuid(body.legal_entity_id, 'legal_entity_id'),
      p_provider: requireUuid(body.provider_id, 'provider_id'), p_kind: kind, p_name: name, p_currency: currency,
      p_approved_limit: approved, p_principal: principal, p_indexer: indexer,
      p_spread: ratePct(body.spread_pct_year, 'Spread', { min: -100, max: 100 }), p_rate: ratePct(body.rate_pct_year, 'Taxa', { max: 1000 }),
      p_amortization: amortization, p_starts: date(body.starts_on, 'Início'), p_maturity: date(body.maturity_on, 'Vencimento'), p_status: status,
      p_contract: optionalUuid(body.contract_id, 'contract_id'), p_source: source, p_source_reference: text(body.source_reference, 300, 'Referência'),
      p_review_days: review, p_notes: text(body.notes, 2000, 'Notas'), p_owner: optionalUuid(body.owner_id, 'owner_id')
    };
    // Registro novo: a mesma dívida pode já estar lá, porque a resposta do envio anterior se perdeu ou porque outra pessoa registrou.
    if (!write.p_facility && body.repeated !== true && await answerRepeated(res, headers, { token, same: sameDebt, noun: 'operação',
      path: `fin_facilities?select=id,name,provider_id,legal_entity_id,contract_id,kind,currency,principal_amount::text,approved_limit::text,indexer,spread_pct_year,rate_pct_year,starts_on,maturity_on,source_reference,created_at&organization_id=eq.${organization.id}&provider_id=eq.${write.p_provider}&status=in.(active,prospective)`,
      wanted: { name, provider_id: write.p_provider, legal_entity_id: write.p_entity, contract_id: write.p_contract, kind, currency, principal_amount: principal, approved_limit: approved, indexer, spread_pct_year: write.p_spread,
        rate_pct_year: write.p_rate, starts_on: write.p_starts, maturity_on: write.p_maturity, source_reference: write.p_source_reference } })) return true;
    const id = await rpc(token, 'fin_save_facility', write);
    json(res, body.facility_id ? 200 : 201, { ok: true, id }, headers);
    return true;
  }
  if (resource === 'facilities' && sub === 'confirm' && req.method === 'POST') {
    const body = await readBody(req);
    const verifiedAt = await rpc(token, 'fin_confirm_facility', { p_facility: requireUuid(body.facility_id, 'facility_id') });
    json(res, 200, { ok: true, verified_at: verifiedAt }, headers);
    return true;
  }
  if (resource === 'facility-balances' && req.method === 'POST') {
    const body = await readBody(req);
    const source = clean(body.source) || 'declared';
    if (!['declared', 'statement', 'import', 'integration'].includes(source)) throw new HttpError(400, 'Origem inválida.', 'invalid_balance');
    const outstanding = amount(body.outstanding_amount, 'Saldo devedor');
    const used = amount(body.used_limit_amount, 'Uso do limite');
    if (outstanding === null && used === null) throw new HttpError(400, 'Informe saldo devedor ou uso do limite.', 'invalid_balance');
    const id = await rpc(token, 'fin_record_facility_balance', {
      p_facility: requireUuid(body.facility_id, 'facility_id'), p_as_of: date(body.as_of, 'Data de referência', { optional: false }),
      p_outstanding: outstanding, p_used_limit: used, p_source: source, p_source_reference: text(body.source_reference, 300, 'Referência')
    });
    json(res, 201, { ok: true, id }, headers);
    return true;
  }
  // A versão vigente inteira, inclusive o que já venceu: quem corrige o cronograma parte dela, e não do zero. O saldo vem junto para a conferência da soma.
  // O que os contratos já declaram sobre as parcelas, para quem vai registrar cronogramas não copiar de novo.
  if (resource === 'facility-schedule' && sub === 'from-contracts' && req.method === 'GET') {
    const organization = await memberOrganization(token, query(req).get('organization_id'), ['BUYER']);
    json(res, 200, { ok: true, rows: await readContractPayments(token, organization.id) }, headers);
    return true;
  }
  if (resource === 'facility-schedule' && !sub && req.method === 'GET') {
    const id = requireUuid(query(req).get('facility_id'), 'facility_id');
    const facility = (await rest(token, `fin_facilities?select=id,organization_id,contract_id,schedule_version&id=eq.${id}&limit=1`))?.[0];
    if (!facility) throw new HttpError(404, 'Operação indisponível.', 'facility_not_found');
    const [items, balances, contracts] = await Promise.all([
      facility.schedule_version ? rest(token, `fin_facility_repayments?select=due_on,principal_amount&facility_id=eq.${id}&schedule_version=eq.${facility.schedule_version}&order=due_on.asc&limit=600`) : [],
      rest(token, `fin_facility_balances?select=as_of,recorded_at,outstanding_amount&facility_id=eq.${id}&order=as_of.desc,recorded_at.desc&limit=1`),
      // Só adianta o preenchimento: sem essa leitura o cronograma continua disponível, com os campos em branco.
      facility.contract_id ? readContractPayments(token, facility.organization_id, facility.contract_id).catch(() => []) : []
    ]);
    json(res, 200, { ok: true, version: facility.schedule_version || 0, items: items || [], balance: balances?.[0] ?? null, contract: contracts.find((row) => row.facility_id === id.toLowerCase()) ?? null }, headers);
    return true;
  }

  if (resource === 'facility-schedule' && req.method === 'POST') {
    const body = await readBody(req);
    const items = Array.isArray(body.items) ? body.items.slice(0, 601).map((item) => ({ due_on: date(item?.due_on, 'Vencimento da parcela', { optional: false }), principal_amount: amount(item?.principal_amount, 'Principal da parcela') })) : [];
    if (!items.length || items.length > 600 || items.some((item) => item.principal_amount === null)) throw new HttpError(400, 'Informe de 1 a 600 parcelas com data e principal.', 'invalid_schedule');
    const expected = Number(body.expected_version);
    if (!Number.isInteger(expected) || expected < 0) throw new HttpError(400, 'Informe a versão atual do cronograma.', 'invalid_version');
    const version = await rpc(token, 'fin_record_facility_schedule', { p_facility: requireUuid(body.facility_id, 'facility_id'), p_items: items, p_expected: expected });
    json(res, 201, { ok: true, version }, headers);
    return true;
  }
  if (resource === 'facility-payments' && !sub && req.method === 'POST') {
    const body = await readBody(req);
    const PAYMENT_SOURCES = ['manual', 'bank_statement', 'erp', 'bank_file', 'confirmed_document_extraction', 'other_import'];
    const source = clean(body.source_type);
    if (!PAYMENT_SOURCES.includes(source)) throw new HttpError(400, 'Origem do pagamento inválida.', 'invalid_payment');
    const components = {
      principal_amount: amount(body.principal_amount, 'Principal pago'), interest_amount: amount(body.interest_amount, 'Juros pagos'),
      monetary_correction_amount: amount(body.monetary_correction_amount, 'Correção monetária paga'), fees_amount: amount(body.fees_amount, 'Tarifas pagas'),
      charges_amount: amount(body.charges_amount, 'Encargos pagos')
    };
    // Componente não informado segue ausente (nulo): nunca vira zero.
    if (Object.values(components).every((v) => v === null)) throw new HttpError(400, 'Informe ao menos um componente pago (principal, juros, correção, tarifas ou encargos).', 'invalid_payment');
    const feeObservation = optionalUuid(body.fee_observation_id, 'fee_observation_id');
    if (feeObservation && components.fees_amount !== null) throw new HttpError(400, 'Tarifa já lançada como observação não se informa de novo como valor pago.', 'invalid_payment');
    const input = {
      competence: date(body.competence, 'Competência', { optional: false }), paid_on: date(body.paid_on, 'Data do pagamento', { optional: false }),
      currency: clean(body.currency || 'BRL').toUpperCase(), source_type: source,
      source_reference: text(body.source_reference, 200, 'Referência da fonte', { min: 3 }), evidence_reference: text(body.evidence_reference, 200, 'Evidência', { min: 3 }),
      schedule_due_on: date(body.schedule_due_on, 'Vencimento previsto'), fee_observation_id: feeObservation
    };
    if (!input.source_reference || !input.evidence_reference) throw new HttpError(400, 'Informe a referência da fonte e a evidência do pagamento.', 'invalid_payment');
    const id = await rpc(token, 'fin_record_facility_payment', {
      p_facility: requireUuid(body.facility_id, 'facility_id'),
      p_input: Object.fromEntries(Object.entries({ ...input, ...components }).filter(([, v]) => v !== null && v !== undefined))
    });
    json(res, 201, { ok: true, id }, headers);
    return true;
  }
  if (resource === 'facility-payments' && sub === 'reverse' && req.method === 'POST') {
    const body = await readBody(req);
    const id = await rpc(token, 'fin_reverse_facility_payment', { p_payment: requireUuid(body.payment_id, 'payment_id'), p_reason: text(body.reason, 200, 'Motivo do estorno', { min: 3 }) });
    json(res, 201, { ok: true, id }, headers);
    return true;
  }
  if (resource === 'facility-payments' && sub === 'verify' && req.method === 'POST') {
    const body = await readBody(req);
    const status = clean(body.status);
    if (!['verified', 'rejected'].includes(status)) throw new HttpError(400, 'Situação de verificação inválida.', 'invalid_verification');
    const id = await rpc(token, 'fin_verify_facility_payment', { p_payment: requireUuid(body.payment_id, 'payment_id'), p_input: { status, reason: text(body.reason, 1000, 'Motivo', { min: 3 }) } });
    json(res, 200, { ok: true, id }, headers);
    return true;
  }
  if (resource === 'guarantees' && req.method === 'POST') {
    const body = await readBody(req);
    const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
    const kind = clean(body.kind);
    if (!GUARANTEE_KINDS[kind]) throw new HttpError(400, 'Tipo de garantia inválido.', 'invalid_guarantee');
    const status = clean(body.status) || 'active';
    if (!['active', 'released', 'expired'].includes(status)) throw new HttpError(400, 'Estado inválido.', 'invalid_guarantee');
    const currency = clean(body.currency || 'BRL').toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) throw new HttpError(400, 'Moeda inválida.', 'invalid_currency');
    const description = text(body.description, 500, 'Descrição', { min: 3 });
    if (!description) throw new HttpError(400, 'Descreva a garantia.', 'invalid_guarantee');
    const write = {
      p_org: organization.id, p_guarantee: optionalUuid(body.guarantee_id, 'guarantee_id'), p_entity: optionalUuid(body.legal_entity_id, 'legal_entity_id'),
      p_kind: kind, p_description: description, p_currency: currency, p_committed: amount(body.committed_amount, 'Valor comprometido'),
      p_facility: optionalUuid(body.facility_id, 'facility_id'), p_contract: optionalUuid(body.contract_id, 'contract_id'),
      p_provider: optionalUuid(body.provider_id, 'provider_id'), p_starts: date(body.starts_on, 'Início'), p_ends: date(body.ends_on, 'Fim'),
      p_status: status, p_source: ['declared', 'contract', 'import', 'integration'].includes(clean(body.source)) ? clean(body.source) : 'declared'
    };
    if (!write.p_guarantee && body.repeated !== true && await answerRepeated(res, headers, { token, same: sameGuarantee, noun: 'garantia',
      path: `fin_guarantees?select=id,description,kind,currency,legal_entity_id,facility_id,contract_id,provider_id,committed_amount::text,starts_on,ends_on,created_at&organization_id=eq.${organization.id}&kind=eq.${kind}&status=eq.active`,
      wanted: { description, kind, currency, legal_entity_id: write.p_entity, facility_id: write.p_facility, contract_id: write.p_contract, provider_id: write.p_provider, committed_amount: write.p_committed,
        starts_on: write.p_starts, ends_on: write.p_ends } })) return true;
    const id = await rpc(token, 'fin_save_guarantee', write);
    json(res, body.guarantee_id ? 200 : 201, { ok: true, id }, headers);
    return true;
  }

  return false;
}

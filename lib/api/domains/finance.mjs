import { handleFinanceLabScenarios } from './finance-lab-scenarios.mjs';
import { handleWorkIntelligence } from './finance-work-intelligence.mjs';
import { handleFinanceScenarios } from './finance-scenarios.mjs';
import { operationalPage, orderedPageFilters, operationalPageResult, CREATED_DESC } from './finance-operational-pages.mjs';
import { institutionalPage, assignmentPage } from './finance-institutional-pages.mjs';
import { rfqPageContext, rfqEntityScope } from './finance-rfq-pages.mjs';
import { approvalReadContext } from './finance-approval-context.mjs';
import { handleFinanceTasks, projectTaskAssignees } from './finance-tasks.mjs';
import { handleFinanceDocuments } from './finance-documents.mjs';
import { handleNegotiation } from './finance-negotiation.mjs';
import { productRegistry } from '../../finance/product-registry.mjs';
import { providerIntegrityRpc } from './finance-provider-intent-integrity.mjs';
import { HttpError, json, readBody, clean, limited, safeObject, validEmail } from '../../api-core.mjs';
import { adminSupabaseRpc } from '../../supabase.mjs';
import { PRODUCT_IDS, PRODUCTS, normalizeDemand, normalizeProposal, normalize, demandFields, proposalFields } from '../../finance/products.mjs';
import { validateCnpj } from '../../finance/cnpj.mjs';
import { toCents } from '../../finance/split-award.mjs';
import { buildComparison, applyUserWeights, comparableFields, NEUTRAL_RANKING_NOTICE } from '../../finance/comparison.mjs';
import { nextStates, canTransition, RFQ_STATES, CONTRACT_STATES } from '../../finance/workflow.mjs';
import { createOpsMfa, requireFinanceOps, OpsAccessError } from '../../finance/ops-access.mjs';
import { buildPassport, resolvePassportRows, validatePassportValue, validatePassportUsage, catalogField, WRITABLE_SOURCES, MIN_REVIEW_DAYS, MAX_REVIEW_DAYS } from '../../finance/passport.mjs';
import { passportEvidence } from '../passport-evidence.mjs';
import { handleExternalProposals, loadExternalComparison } from './finance-external-proposals.mjs';
import { requireUuid, query, rest, rpc, upstream, memberOrganization, loadRfq, INVITE_INVALID_MESSAGE } from './finance-core.mjs';
import { handleFinanceEnterprise } from './finance-enterprise.mjs';
import { handleFinanceWorkspace } from './finance-workspace.mjs';
import { handleFinanceSearch } from './finance-search.mjs';
import { validateAssignments, cleanDeclaredFacts, STEP_REASON_CODES } from '../../finance/policy.mjs';
import { resolveRuntime } from '../../runtime-mode.mjs';
import { dispatchProductAnalytics } from '../../product-analytics-dispatch.mjs';

// Domínio de API do Arandu Financial Procurement.
//
// Três invariantes são mantidas aqui, e repetidas no banco:
//   1. Nenhum campo financeiro entra sem estar declarado em lib/finance/products.mjs.
//   2. organization_id / provider_organization_id vêm sempre da sessão ou da
//      linha do banco — nunca de um valor arbitrário do corpo da requisição.
//   3. Transições de estado só existem na máquina declarada; strings livres
//      são recusadas antes de chegar ao Postgres.

const TOKEN = /^[0-9a-f]{64}$/;
const PROFILE_COLUMNS = 'legal_entity_id,id,field_key,field_value,source,status,valid_until,review_after_days,document_id,updated_at,updated_by,verified_at,verified_by';
const CLIENT_EVENTS = [
  'invite_opened', 'proposal_started', 'comparison_viewed', 'weights_applied',
  'onboarding_step_completed', 'export_generated'
];

function requireProduct(value) {
  const product = clean(value);
  if (!PRODUCT_IDS.includes(product)) throw new HttpError(400, 'Produto financeiro inválido.', 'invalid_product');
  return product;
}

function rejectInvalid(result) {
  if (result.errors.length) throw new HttpError(400, result.errors[0], 'invalid_fields');
  return result.values;
}

// A projeção é a mesma nas duas leituras do provedor: termos vêm do snapshot
// imutável enviado, nunca da versão atual ou de um rascunho ainda não publicado.
function providerVersionSnapshot({ version, submitted_at, note, rfq_revision, terms }) {
  return { version, submitted_at, note, rfq_revision: rfq_revision ?? null, terms: safeObject(terms) };
}

/**
 * Propostas com a versão corrente resolvida, para uma ou várias RFQs.
 *
 * O número de consultas é fixo (propostas, versões, provedores) mesmo com
 * dezenas de RFQs: a versão anterior fazia uma rodada por RFQ, e o portal
 * fazia uma chamada de API por RFQ em cima disso.
 *
 * O que a empresa compara é sempre a última versão enviada; as anteriores
 * continuam no histórico e não são sobrescritas.
 */
async function loadProposalsWithTerms(token, rfqIds) {
  const ids = (Array.isArray(rfqIds) ? rfqIds : [rfqIds]).filter(Boolean);
  if (!ids.length) return [];
  const proposals = await rest(token, `fin_proposals?select=id,rfq_id,provider_id,provider_organization_id,status,current_version,updated_at&rfq_id=in.(${ids.join(',')})&order=created_at.asc&limit=501`);
  if ((proposals || []).length > 500) throw new HttpError(422, 'Há propostas demais para esta consulta. Reduza o escopo; nenhum resultado parcial foi produzido.', 'proposal_coverage_limit');
  const active = (proposals || []).filter((row) => row.current_version > 0 && row.status !== 'withdrawn');
  if (!active.length) return [];
  const providerIds = [...new Set(active.map((row) => row.provider_id))];
  const [versions, providers] = await Promise.all([
    rest(token, `fin_proposal_versions?select=proposal_id,version,terms,submitted_at,note,rfq_revision&proposal_id=in.(${active.map((row) => row.id).join(',')})&order=version.desc&limit=2001`),
    rest(token, `fin_providers?select=id,name,kind,verification_state&id=in.(${providerIds.join(',')})&limit=500`)
  ]);
  if ((versions || []).length > 2000) throw new HttpError(422, 'O histórico excede o limite desta consulta. Nenhuma comparação parcial foi produzida.', 'proposal_coverage_limit');
  const providerById = new Map((providers || []).map((row) => [row.id, row]));
  const currentByProposal = new Map();
  const previousByProposal = new Map();
  const proposalById = new Map(active.map((row) => [row.id, row]));
  const versionCounts = new Map();
  for (const version of versions || []) {
    const proposal = proposalById.get(version.proposal_id);
    versionCounts.set(version.proposal_id, (versionCounts.get(version.proposal_id) || 0) + 1);
    if (proposal && version.version === proposal.current_version) currentByProposal.set(version.proposal_id, version);
    if (proposal && version.version === proposal.current_version - 1) previousByProposal.set(version.proposal_id, version);
  }
  return active.map((proposal) => {
    const version = currentByProposal.get(proposal.id);
    const provider = providerById.get(proposal.provider_id);
    return {
      id: proposal.id,
      rfq_id: proposal.rfq_id,
      provider_id: proposal.provider_id,
      provider_name: provider?.name || 'Instituição',
      provider_kind: provider?.kind || null,
      provider_verification: provider?.verification_state || 'NAO_VERIFICADO',
      status: proposal.status,
      version: proposal.current_version,
      versions_count: versionCounts.get(proposal.id) || 0,
      previous_version: previousByProposal.get(proposal.id) || null,
      submitted_at: version?.submitted_at || null,
      note: version?.note || null,
      rfq_revision: version?.rfq_revision ?? null,
      terms: safeObject(version?.terms)
    };
  });
}

// The analysis and its factual export must contain the same eligible channels.
async function loadComparisonProposals(token, rfqId) {
  const [portal, external] = await Promise.all([loadProposalsWithTerms(token, [rfqId]), loadExternalComparison(token, rfqId)]);
  if (portal.length + external.length > 500) throw new HttpError(422, 'Há propostas demais para esta comparação. Reduza o escopo; nenhum resultado parcial foi produzido.', 'proposal_coverage_limit');
  return [...portal, ...external];
}

/** Catálogo público de produtos: alimenta formulários e documentação da UI. */
function productCatalog() {
  return PRODUCT_IDS.map((id) => ({
    id,
    label: PRODUCTS[id].label,
    summary: PRODUCTS[id].summary,
    demand_fields: demandFields(id),
    proposal_fields: proposalFields(id),
    comparable_fields: comparableFields(id)
  }));
}

export async function handleFinance(req, res, path, { requireUser, enforceRateLimit, documentStorage = null, adminRpc = adminSupabaseRpc, env = process.env, opsMfa = null, productAnalytics = dispatchProductAnalytics }) {
  const segments = String(path || '').split('/').filter(Boolean);
  const [resource, sub] = segments;

  // Metadados de produto não expõem dado de nenhuma organização.
  if (resource === 'products' && req.method === 'GET') {
    await enforceRateLimit(req, 'finance-products', 120, 600000);
    return json(res, 200, {
      ok: true,
      products: productCatalog(),
      states: { rfq: RFQ_STATES, contract: CONTRACT_STATES },
      notice: NEUTRAL_RANKING_NOTICE
    }, { 'Cache-Control': 'no-store' });
  }

  // Registro de produtos financeiros: taxonomia e suporte derivados do código, sem dado de organização.
  if (resource === 'product-registry' && req.method === 'GET' && !sub) {
    await enforceRateLimit(req, 'finance-products', 120, 600000);
    return json(res, 200, { ok: true, ...productRegistry() }, { 'Cache-Control': 'no-store' });
  }

  const session = await requireUser(req);
  const token = session.accessToken;
  const headers = { ...session.headers, 'Cache-Control': 'no-store' };
  if (req.method === 'GET' && ['rfqs', 'invites', 'proposals', 'assignments'].includes(resource)
      && query(req).has('paged') && query(req).get('paged') !== '1')
    throw new HttpError(400, 'Modo de paginação inválido.', 'invalid_operational_page');
  // Inputs are projected at each confirmed operation. Never pass request bodies,
  // tokens, financial terms or user-supplied organization IDs to this adapter.
  const recordProductEvent = (event, organizationId, operationId, properties, operationVersion = 1) => {
    try { productAnalytics({ event, actorId: session.user.id, organizationId, operationId, properties, operationVersion }, { env }); }
    catch { /* product telemetry is independent of persistence and audit */ }
  };
  await enforceRateLimit(req, 'finance-account', 240, 600000, session.user.id);
  const writing = req.method !== 'GET';
  if (writing) await enforceRateLimit(req, 'finance-write', 60, 600000, session.user.id);

  if (resource === 'workspace' && !sub && !writing) return handleFinanceWorkspace(req, res, { session, headers, route: (inner, sink, part, context) => handleFinance(inner, sink, part, { ...context, env }) });
  if (await handleWorkIntelligence(req, res, { resource, sub, token, session, headers })) return;
  if (resource === 'negotiation' && !sub && await handleNegotiation(req, res, { token, headers, query: query(req) })) return;

  if (await handleFinanceLabScenarios(req, res, { resource, sub, token, session, headers })) return;
  if (await handleFinanceScenarios(req, res, { resource, sub, token, session, headers, loadComparisonProposals })) return;

  if (await handleExternalProposals(req, res, { resource, sub, token, headers, loadComparisonProposals })) return;

  // Fundação enterprise (multi-entity): módulo próprio, mesmas garantias.
  if (await handleFinanceEnterprise(req, res, { resource, sub, token, session, headers, documentStorage, env, enforceRateLimit })) return;

  // ------------------------------------------------------------ organizações
  if (resource === 'organizations') {
    if (req.method === 'GET') {
      const rows = await rest(token, 'fin_organizations?select=id,legal_name,trade_name,kind,country,sector,revenue_band,created_at&order=created_at.desc&limit=100');
      // O ambiente de demonstração é o produto real com outro banco: a única
      // diferença visível é o selo do ambiente, decidido por lib/runtime-mode.mjs.
      const runtime = resolveRuntime(env);
      const environment = runtime.isDemo ? 'demo' : runtime.isStaging ? 'staging' : null;
      return json(res, 200, { ok: true, rows, environment, capabilities: { operational_pagination: true } }, headers);
    }
    if (req.method === 'POST') {
      const body = await readBody(req);
      const kind = clean(body.kind).toUpperCase();
      if (!['BUYER', 'PROVIDER'].includes(kind)) throw new HttpError(400, 'Tipo de organização inválido.', 'invalid_kind');
      const country = clean(body.country || 'BR').toUpperCase();
      if (!/^[A-Z]{2}$/.test(country)) throw new HttpError(400, 'País inválido.', 'invalid_country');
      const id = await rpc(token, 'fin_create_organization', { p_name: limited(body.legal_name, 200), p_kind: kind, p_country: country });
      recordProductEvent('organization_created', id, id, { organization_kind: kind });
      return json(res, 201, { ok: true, id }, headers);
    }
    if (req.method === 'PATCH') {
      // Completar o cadastro depois de criado: sem isto a organização nascia
      // só com a razão social e o onboarding não tinha como terminar.
      const body = await readBody(req);
      const organization = await memberOrganization(token, body.organization_id);
      let cnpj = null;
      if (clean(body.tax_identifier)) {
        const check = validateCnpj(body.tax_identifier);
        // Dígitos conferidos aqui; existência, não. A resposta diz as duas coisas.
        if (!check.format_valid) throw new HttpError(400, check.reason, 'invalid_cnpj');
        cnpj = check.digits;
      }
      const band = clean(body.revenue_band);
      if (band && !['ate_360k', '360k_4_8m', '4_8m_30m', '30m_300m', 'acima_300m'].includes(band)) {
        throw new HttpError(400, 'Faixa de faturamento inválida.', 'invalid_revenue_band');
      }
      await rpc(token, 'fin_update_organization', {
        p_org: organization.id,
        p_trade_name: limited(body.trade_name, 200) || null,
        p_tax_identifier: cnpj,
        p_sector: limited(body.sector, 120) || null,
        p_revenue_band: band || null
      });
      return json(res, 200, {
        ok: true,
        tax_identifier: cnpj ? { format_valid: true, externally_verified: false } : null
      }, headers);
    }
  }

  if (resource === 'members' && req.method === 'GET') {
    // Membros da própria organização (empresa ou provedor): o RLS só devolve a
    // organização de quem pergunta, e a resposta nunca traz e-mail.
    const organization = await memberOrganization(token, query(req).get('organization_id'));
    // Nome e cargo, nunca e-mail: é o que aprovações, comentários e tarefas precisam.
    const members = await rest(token, `fin_members?select=user_id,role,entity_scope,created_at,display_name,job_title&organization_id=eq.${organization.id}&order=created_at.asc&limit=100`);
    const rows = (members || []).map(({ job_title: title, ...row }) => ({ ...row, title: title || null }));
    return json(res, 200, { ok: true, rows, viewer_id: session.user.id }, headers);
  }

  if (resource === 'members' && sub === 'me' && req.method === 'PATCH') {
    const body = await readBody(req);
    const organization = await memberOrganization(token, body.organization_id);
    const displayName = limited(body.display_name, 120);
    const jobTitle = limited(body.title, 80);
    if (displayName && (displayName.length < 2 || /[<>@]/.test(displayName))) throw new HttpError(400, 'Use seu nome, com pelo menos 2 caracteres e sem e-mail.', 'invalid_display_name');
    if (jobTitle && (jobTitle.length < 2 || /[<>]/.test(jobTitle))) throw new HttpError(400, 'Informe um cargo com pelo menos 2 caracteres.', 'invalid_job_title');
    await upstream(rpc(token, 'fin_update_my_member_profile', { p_org: organization.id, p_display_name: displayName || null, p_job_title: jobTitle || null }));
    return json(res, 200, { ok: true }, headers);
  }

  if (resource === 'members' && sub === 'invite' && req.method === 'POST') {
    const body = await readBody(req);
    const organization = await memberOrganization(token, body.organization_id);
    const invitationToken = await rpc(token, 'fin_invite_member', {
      p_org: organization.id, p_email: limited(body.email, 254), p_role: clean(body.role)
    });
    return json(res, 201, { ok: true, invitationToken }, headers);
  }

  if (resource === 'members' && sub === 'accept' && req.method === 'POST') {
    const body = await readBody(req);
    if (!TOKEN.test(clean(body.token))) throw new HttpError(400, 'Convite inválido.', 'invalid_token');
    const organizationId = await rpc(token, 'fin_accept_member_invitation', { p_token: clean(body.token) });
    return json(res, 200, { ok: true, organizationId }, headers);
  }

  async function passportContext(organization, raw) {
    const id = clean(raw) && raw !== 'group' ? requireUuid(raw, 'legal_entity_id') : null;
    if (!id) return null;
    const rows = await rest(token, `fin_legal_entities?select=id,legal_name,tax_identifier,kind,status&organization_id=eq.${organization.id}&id=eq.${id}&limit=1`);
    if (!rows?.length || rows[0].kind !== 'legal_entity') throw new HttpError(404, 'Entidade indisponível.', 'entity_not_found');
    return rows[0];
  }
  // -------------------------------------------------------- perfil financeiro
  // Financial Passport: o perfil reutilizável da empresa compradora. Leitura só
  // de membros da compradora (RLS); escrita só pelas RPCs, que validam papel,
  // origem e documento no banco. O provedor nunca alcança estas rotas com dado.
  if (resource === 'profile' && !sub && req.method === 'GET') {
    const organization = await memberOrganization(token, query(req).get('organization_id'), ['BUYER']);
    const org = organization.id;
    const entity = await passportContext(organization, query(req).get('legal_entity_id'));
    const scopeFilter = entity ? `&or=(legal_entity_id.is.null,legal_entity_id.eq.${entity.id})` : '&legal_entity_id=is.null';
    const [rows, identity, documents, members] = await Promise.all([
      rest(token, `fin_company_profiles?select=${PROFILE_COLUMNS}&organization_id=eq.${org}${scopeFilter}&order=field_key.asc&limit=200`),
      rest(token, `fin_organizations?select=legal_name,tax_identifier,sector,revenue_band&id=eq.${org}&limit=1`),
      rest(token, `fin_private_documents?select=id,title,current_version,removed_at&organization_id=eq.${org}&entity_type=eq.profile&entity_id=eq.${entity?.id || org}&removed_at=is.null&order=created_at.desc&limit=100`),
      rest(token, `fin_members?select=user_id,display_name&organization_id=eq.${org}&limit=200`)
    ]);
    const names = new Map((members || []).map((row) => [row.user_id, row.display_name]));
    const passport = buildPassport({ organization: { ...organization, ...(identity?.[0] || {}) }, rows: rows || [], legalEntityId: entity?.id || null, entity, documents: documents || [], members: names });
    const resolved = resolvePassportRows(rows || [], entity?.id || null);
    return json(res, 200, { ok: true, rows: resolved, legal_entity_id: entity?.id || null, passport,
      evidence: passportEvidence(resolved, documents || []),
      documents: (documents || []).map(({ removed_at: _removed, ...doc }) => doc) }, headers);
  }

  if (resource === 'profile' && sub === 'search' && req.method === 'GET') {
    const organization = await memberOrganization(token, query(req).get('organization_id'), ['BUYER']);
    const entity = await passportContext(organization, query(req).get('legal_entity_id'));
    const text = clean(query(req).get('q'));
    const limit = Number(query(req).get('limit') || 20), offset = Number(query(req).get('offset') || 0);
    if (text.length < 2 || text.length > 100 || !Number.isInteger(limit) || limit < 1 || limit > 50 || !Number.isInteger(offset) || offset < 0 || offset > 1000) throw new HttpError(400, 'Busca inválida.', 'invalid_search');
    const rows = await rpc(token, 'fin_search_passport', { p_org: organization.id, p_entity: entity?.id || null, p_query: text, p_limit: limit, p_offset: offset });
    return json(res, 200, { ok: true, rows: rows || [], limit, offset }, headers);
  }

  if (resource === 'profile' && !sub && req.method === 'POST') {
    const body = await readBody(req);
    const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
    const fieldKey = clean(body.field_key).toLowerCase();
    if (!/^[a-z][a-z0-9_]{1,48}$/.test(fieldKey)) throw new HttpError(400, 'Identificador de campo inválido.', 'invalid_field_key');
    const checked = validatePassportValue(fieldKey, body.field_value);
    if (!checked.ok) throw new HttpError(400, checked.error, 'invalid_field_value');
    const source = clean(body.source) || 'declarado_pela_empresa';
    if (!WRITABLE_SOURCES.includes(source)) throw new HttpError(400, 'Origem do dado inválida.', 'invalid_source');
    const documentId = clean(body.document_id) ? requireUuid(body.document_id, 'document_id') : null;
    if (catalogField(fieldKey)?.type === 'document' && !documentId) throw new HttpError(400, 'Vincule o arquivo do documento antes de salvar este campo.', 'document_required');
    const validUntil = clean(body.valid_until);
    if (validUntil && !/^\d{4}-\d{2}-\d{2}$/.test(validUntil)) throw new HttpError(400, 'Informe a validade no formato AAAA-MM-DD.', 'invalid_valid_until');
    const reviewRaw = body.review_after_days;
    const reviewDays = reviewRaw === undefined || reviewRaw === null || reviewRaw === '' ? catalogField(fieldKey)?.review_days ?? null : Number(reviewRaw);
    if (reviewDays !== null && (!Number.isInteger(reviewDays) || reviewDays < MIN_REVIEW_DAYS || reviewDays > MAX_REVIEW_DAYS)) {
      throw new HttpError(400, `O período de revisão precisa ficar entre ${MIN_REVIEW_DAYS} e ${MAX_REVIEW_DAYS} dias.`, 'invalid_review_period');
    }
    // Upsert por (organization_id, field_key): o histórico de cada gravação
    // fica em fin_company_profile_history, escrito pelo banco.
    const entity = await passportContext(organization, body.legal_entity_id);
    const id = await rpc(token, entity ? 'fin_passport_set_scoped_field' : 'fin_passport_set_field', {
      ...(entity ? { p_entity: entity.id } : {}),
      p_org: organization.id, p_key: fieldKey, p_value: checked.value, p_source: source,
      p_document_id: documentId, p_valid_until: validUntil || null, p_review_after_days: reviewDays
    });
    return json(res, 201, { ok: true, id }, headers);
  }

  if (resource === 'profile' && sub === 'confirm' && req.method === 'POST') {
    const body = await readBody(req);
    const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
    const fieldKey = clean(body.field_key).toLowerCase();
    if (!/^[a-z][a-z0-9_]{1,48}$/.test(fieldKey)) throw new HttpError(400, 'Identificador de campo inválido.', 'invalid_field_key');
    const entity = await passportContext(organization, body.legal_entity_id);
    const verifiedAt = await rpc(token, entity ? 'fin_passport_confirm_scoped_field' : 'fin_passport_confirm_field', { p_org: organization.id, p_key: fieldKey, ...(entity ? { p_entity: entity.id } : {}) });
    return json(res, 200, { ok: true, verified_at: verifiedAt }, headers);
  }

  if (resource === 'profile' && sub === 'history' && req.method === 'GET') {
    const organization = await memberOrganization(token, query(req).get('organization_id'), ['BUYER']);
    const fieldKey = clean(query(req).get('field_key')).toLowerCase();
    if (!/^[a-z][a-z0-9_]{1,48}$/.test(fieldKey)) throw new HttpError(400, 'Identificador de campo inválido.', 'invalid_field_key');
    const entity = await passportContext(organization, query(req).get('legal_entity_id'));
    const historyScope = entity ? `&legal_entity_id=eq.${entity.id}` : '&legal_entity_id=is.null';
    const [rows, members] = await Promise.all([
      rest(token, `fin_company_profile_history?select=change_type,previous_value,new_value,previous_source,new_source,document_id,valid_until,review_after_days,changed_by,changed_at&organization_id=eq.${organization.id}&field_key=eq.${fieldKey}${historyScope}&order=changed_at.desc&limit=50`),
      rest(token, `fin_members?select=user_id,display_name&organization_id=eq.${organization.id}&limit=200`)
    ]);
    const names = new Map((members || []).map((row) => [row.user_id, row.display_name]));
    return json(res, 200, { ok: true, rows: (rows || []).map(({ changed_by: by, ...row }) => ({ ...row, changed_by_name: names.get(by) || null })) }, headers);
  }

  if (resource === 'rfq-passport' && req.method === 'GET') {
    const organization = await memberOrganization(token, query(req).get('organization_id'), ['BUYER']);
    const rfqId = requireUuid(query(req).get('rfq_id'), 'rfq_id');
    const rows = await rest(token, `fin_rfq_profile_snapshots?select=legal_entity_id,source_legal_entity_id,original_scope,vintage,profile_updated_by,field_key,demand_key,field_value,source,profile_updated_at,verified_at,review_due_on,freshness,used_as_is,captured_at&organization_id=eq.${organization.id}&rfq_id=eq.${rfqId}&order=demand_key.asc&limit=20`);
    return json(res, 200, { ok: true, rows: rows || [] }, headers);
  }

  if (resource === 'provider-creation-result' && req.method === 'GET') {
    const q = query(req);
    const organization = await memberOrganization(token, q.get('organization_id'), ['BUYER']);
    const result = await providerIntegrityRpc(token, 'fin_provider_creation_result', {
      p_org: organization.id, p_key: requireUuid(q.get('request_key'), 'request_key')
    });
    return json(res, 200, { ok: true, ...result }, headers);
  }

  // --------------------------------------------------------------- provedores
  if (resource === 'providers') {
    if (req.method === 'GET') {
      const organization = await memberOrganization(token, query(req).get('organization_id'));
      const rows = await rest(token, `fin_providers?select=*&organization_id=eq.${organization.id}&order=name.asc&limit=200`);
      return json(res, 200, { ok: true, rows }, headers);
    }
    if (req.method === 'POST') {
      const body = await readBody(req);
      const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
      const kind = clean(body.kind);
      if (!['bank', 'fintech', 'acquirer', 'subacquirer', 'credit_provider', 'payment_provider', 'other'].includes(kind)) {
        throw new HttpError(400, 'Tipo de instituição inválido.', 'invalid_provider_kind');
      }
      const website = clean(body.website);
      if (website && !/^https:\/\//.test(website)) throw new HttpError(400, 'O site da instituição precisa usar https.', 'invalid_website');
      // O convite de um provedor com contato só pode ser aceito por esse e-mail
      // exato: um contato digitado errado deixaria o convite inutilizável.
      const contactEmail = clean(body.contact_email).toLowerCase();
      if (contactEmail && !validEmail(contactEmail)) throw new HttpError(400, 'Informe um e-mail de contato válido — só ele poderá aceitar o convite.', 'invalid_contact_email');
      // `verification_state` nunca vem do cliente: afirmar que um provedor é
      // regulado exige evidência registrada por um caminho administrativo.
      const payload = {
        organization_id: organization.id,
        name: limited(body.name, 200),
        kind,
        website: website || null,
        contact_name: limited(body.contact_name, 200) || null,
        contact_email: limited(contactEmail, 254) || null,
        contact_phone: limited(body.contact_phone, 40) || null,
        region: limited(body.region, 120) || null,
        notes: limited(body.notes, 1000) || null,
        products: Array.isArray(body.products) ? body.products.slice(0, 10).map((item) => limited(item, 60)).filter(Boolean) : [],
        created_by: session.user.id
      };
      if (payload.name.length < 2) throw new HttpError(400, 'Informe o nome da instituição.', 'invalid_provider_name');
      const key = body.request_key === undefined ? null : requireUuid(body.request_key, 'request_key');
      const { organization_id: _org, created_by: _actor, ...input } = payload;
      const result = await providerIntegrityRpc(token, 'fin_create_provider_intent', { p_org: organization.id, p_key: key, p_input: input });
      return json(res, result.replayed ? 200 : 201, { ok: true, ...result }, headers);
    }
  }

  if (resource === 'providers' && sub === 'evidence' && req.method === 'POST') {
    const body = await readBody(req);
    const evidenceUrl = clean(body.regulator_evidence_url);
    if (!/^https:\/\//.test(evidenceUrl)) throw new HttpError(400, 'A evidência regulatória precisa de um endereço https.', 'invalid_evidence_url');
    const checkedAt = clean(body.regulator_checked_at);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(checkedAt)) throw new HttpError(400, 'Informe a data de consulta no formato AAAA-MM-DD.', 'invalid_check_date');
    await rpc(token, 'fin_record_provider_evidence', {
      p_provider: requireUuid(body.provider_id, 'provider_id'),
      p_authority: limited(body.regulator_authority, 200),
      p_registry: limited(body.regulator_registry, 120),
      p_evidence_url: evidenceUrl,
      p_checked_at: checkedAt
    });
    // O estado diz que uma evidência foi registrada, com fonte e data. Ele não
    // diz que o provedor é regulado, aprovado, seguro ou recomendado.
    return json(res, 200, { ok: true, verification_state: 'EVIDENCIA_REGISTRADA' }, headers);
  }

  // --------------------------------------------------------------------- RFQ
  if (resource === 'rfqs') {
    if (req.method === 'GET') {
      const organization = await memberOrganization(token, query(req).get('organization_id'));
      // Filtro por entidade é conveniência de tela; quem limita o que volta é o RLS.
      const entityFilter = clean(query(req).get('legal_entity_id'));
      const scopeFilter = !entityFilter ? '' : entityFilter === 'group' ? '&legal_entity_id=is.null' : `&legal_entity_id=eq.${requireUuid(entityFilter, 'legal_entity_id')}`;
      if (query(req).get('paged') === '1') {
        const params = query(req);
        const allowed = new Set(['organization_id', 'legal_entity_id', 'paged', 'limit', 'cursor', 'status', 'product', 'context', 'include_children', 'order']);
        if ([...params.keys()].some(key => !allowed.has(key) || params.getAll(key).length !== 1)) throw new HttpError(400, 'Filtro de solicitações inválido.', 'invalid_rfq_query');
        const status = params.get('status');
        const product = params.get('product');
        const context = params.get('context');
        const order = params.get('order') || 'id_asc';
        const includeChildren = params.get('include_children');
        if (context !== null && context !== '1') throw new HttpError(400, 'Contexto inválido.', 'invalid_rfq_query');
        if (!['id_asc', 'created_desc', 'deadline_asc'].includes(order) || (params.has('order') && !params.get('order'))
          || (includeChildren !== null && (includeChildren !== '1' || !entityFilter || entityFilter === 'group')))
          throw new HttpError(400, 'Ordenação ou escopo de entidade inválido.', 'invalid_rfq_query');
        if (status !== null && !RFQ_STATES.includes(status)) throw new HttpError(400, 'Situação de solicitação inválida.', 'invalid_rfq_query');
        if (product !== null && !PRODUCT_IDS.includes(product)) throw new HttpError(400, 'Produto financeiro inválido.', 'invalid_rfq_query');
        const entityScope = await rfqEntityScope(token, organization.id, entityFilter, includeChildren === '1');
        const keys = order === 'created_desc' ? CREATED_DESC : order === 'deadline_asc'
          ? [{ name: 'response_deadline', direction: 'asc', type: 'date', nullable: true }, { name: 'id', direction: 'asc', type: 'uuid' }]
          : [{ name: 'id', direction: 'asc', type: 'uuid' }];
        const controls = operationalPage(params, { resource: 'rfqs', actor: session.user.id, organization: organization.id, entity: entityScope, status, product, context, order }, keys);
        const filters = orderedPageFilters(controls);
        filters.set('select', '*');
        filters.set('organization_id', `eq.${organization.id}`);
        if (entityScope) filters.set('legal_entity_id', entityScope);
        if (status) filters.set('status', `eq.${status}`);
        if (product) filters.set('product', `eq.${product}`);
        const result = operationalPageResult(await rest(token, `fin_rfqs?${filters}`), controls);
        if (context) result.rows = await rfqPageContext(token, organization.id, result.rows);
        return json(res, 200, { ok: true, ...result, next_states: Object.fromEntries(result.rows.map(row => [row.id, nextStates('rfq', row.status)])) }, headers);
      }
      const rows = await rest(token, `fin_rfqs?select=*&organization_id=eq.${organization.id}${scopeFilter}&order=created_at.desc&limit=100`);
      return json(res, 200, { ok: true, rows, next_states: Object.fromEntries((rows || []).map((row) => [row.id, nextStates('rfq', row.status)])) }, headers);
    }
    if (req.method === 'POST') {
      const body = await readBody(req);
      const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
      const product = requireProduct(body.product);
      const title = limited(body.title, 200);
      if (title.length < 3) throw new HttpError(400, 'Informe um título para a solicitação.', 'invalid_title');
      const normalized = normalizeDemand(product, body.demand);
      const demand = rejectInvalid(normalized);
      const usage = validatePassportUsage(product, body.passport_fields);
      if (usage === null) throw new HttpError(400, 'Campos do perfil inválidos para este produto.', 'invalid_passport_usage');
      // Só fotografa o que está na demanda enviada: campo apagado pela pessoa
      // antes de criar não entra no snapshot.
      const used = usage.filter((item) => demand[item.demand_key] !== undefined);
      const base = {
        p_org: organization.id, p_product: product, p_title: title,
        p_description: limited(body.description, 4000) || null,
        p_demand: demand, p_deadline: clean(body.response_deadline) || null
      };
      // Com entidade, a RFQ nasce nela (o banco confere se a pessoa a alcança).
      const entityId = clean(body.legal_entity_id) ? requireUuid(body.legal_entity_id, 'legal_entity_id') : null;
      // Chave por intenção de criar: repetir o envio depois de um resultado
      // desconhecido devolve a RFQ já registrada em vez de criar outra.
      const requestKey = clean(body.request_key) ? requireUuid(body.request_key, 'request_key').toLowerCase() : null;
      const options = requestKey ? { headers: { 'x-arandu-request-key': requestKey } } : {};
      let id;
      try {
        id = entityId
          ? await rpc(token, 'fin_create_rfq_in_entity', { ...base, p_entity: entityId, p_usage: used.length ? used : null }, options)
          : used.length
            ? await rpc(token, 'fin_create_rfq_from_passport', { ...base, p_usage: used }, options)
            : await rpc(token, 'fin_create_rfq', base, options);
      } catch (error) {
        if (!requestKey || error?.code !== 'duplicate_request') throw error;
        const receipt = (await rest(token, `fin_request_receipts?select=rfq_id&request_key=eq.${requestKey}&organization_id=eq.${organization.id}&limit=1`))?.[0];
        if (!receipt?.rfq_id) throw error;
        return json(res, 200, { ok: true, id: receipt.rfq_id, replayed: true, warnings: [] }, headers);
      }
      recordProductEvent('rfq_created', organization.id, id, { product });
      // Um mix que não fecha 100% não é erro fatal, mas some se não for dito.
      return json(res, 201, { ok: true, id, warnings: normalized.warnings }, headers);
    }
    if (req.method === 'PATCH') {
      const body = await readBody(req);
      const rfq = await loadRfq(token, body.rfq_id);
      const normalized = normalizeDemand(rfq.product, body.demand);
      const demand = rejectInvalid(normalized);
      const expectedRevision = Number(body.expected_revision);
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw new HttpError(400, 'Informe a revisão atual da RFQ.', 'invalid_revision');
      const revision = await rpc(token, 'fin_revise_rfq', {
        p_rfq: rfq.id, p_expected: expectedRevision, p_title: limited(body.title, 200) || rfq.title,
        p_description: limited(body.description, 4000) || null,
        p_demand: demand, p_deadline: clean(body.response_deadline) || null
      });
      return json(res, 200, { ok: true, revision, warnings: normalized.warnings }, headers);
    }
  }

  if (resource === 'rfq' && sub && req.method === 'GET') {
    const rfq = await loadRfq(token, sub);
    const [invites, proposals] = await Promise.all([
      rest(token, `fin_rfq_invites?select=id,provider_id,provider_organization_id,status,expires_at,accepted_at,created_at,recipient_mode&rfq_id=eq.${rfq.id}&order=created_at.asc&limit=101`),
      loadProposalsWithTerms(token, [rfq.id])
    ]);
    if (invites.length > 100) throw new HttpError(422, 'O processo excede o limite de convites desta consulta. Nenhum contexto parcial foi aberto.', 'invite_coverage_limit');
    const providerIds = [...new Set(invites.map(row=>row.provider_id))];
    const providers = providerIds.length ? await rest(token, `fin_providers?select=id,name&organization_id=eq.${rfq.organization_id}&id=in.(${providerIds.join(',')})&limit=100`) : [];
    const names = new Map(providers.map(row=>[row.id,row.name]));
    return json(res, 200, {
      ok: true, rfq, invites:invites.map(row=>({...row,provider_name:names.get(row.provider_id) || 'Instituição'})), proposals,
      next_states: nextStates('rfq', rfq.status),
      notice: NEUTRAL_RANKING_NOTICE
    }, headers);
  }

  if (resource === 'rfq-revisions' && req.method === 'GET') {
    const organization = await memberOrganization(token, query(req).get('organization_id'));
    const rfqId = requireUuid(query(req).get('rfq_id'), 'rfq_id');
    const params = query(req);
    const from = params.get('from_revision'), to = params.get('to_revision');
    const exact = from !== null || to !== null;
    if (exact && ![from, to].every(value => typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value) && Number(value) <= 2147483647)) throw new HttpError(400, 'Informe as duas revisões válidas para comparação.', 'invalid_rfq_revision');
    const revisionFilter = exact ? `&revision=in.(${Number(from)},${Number(to)})` : '';
    const rows = await rest(token, `fin_rfq_revisions?select=revision,snapshot,changed_by,published_at&rfq_id=eq.${rfqId}${revisionFilter}&order=revision.desc&limit=${exact ? 2 : 20}`);
    // The RLS policy allows an accepted provider to inspect only the RFQ
    // versions it can already see; buyer membership is not inferred from ID.
    return json(res, 200, { ok: true, rows }, headers);
  }

  // ---------------------------------------------------------------- convites
  if (resource === 'invites' && sub === 'send' && req.method === 'POST') {
    const body = await readBody(req);
    const rfq = await loadRfq(token, body.rfq_id);
    const providerId = requireUuid(body.provider_id, 'provider_id');
    // Comando canônico e idempotente: repetir o envio (duplo clique, retry
    // após timeout, outra aba) devolve o mesmo convite aberto sem novo e-mail.
    // Até a migration ser aplicada, cai no caminho legado (que já impede
    // duplicata pela unique (rfq_id, provider_id), mas responde 409).
    let sent;
    try {
      sent = await rpc(token, 'fin_send_provider_invite', { p_rfq: rfq.id, p_provider: providerId });
    } catch (error) {
      if (error?.code !== 'schema_incompatible') throw error;
      const invitationToken = await rpc(token, 'fin_invite_provider', { p_rfq: rfq.id, p_provider: providerId });
      const provider = (await rest(token, `fin_providers?select=contact_email&id=eq.${providerId}&limit=1`))?.[0];
      sent = { token: invitationToken, recipient_mode: clean(provider?.contact_email) ? 'exact_email' : 'organization_open', outcome: 'created' };
    }
    // exact_email: só a conta com o e-mail do contato cadastrado aceita.
    // organization_open: sem contato, qualquer conta provedora com o link aceita.
    return json(res, sent.outcome === 'created' ? 201 : 200,
      { ok: true, invitationToken: sent.token, recipient_mode: sent.recipient_mode, outcome: sent.outcome }, headers);
  }

  // Prévia minimizada do convite (só o que o e-mail já revelou) antes de
  // aceitar ou recusar. Sem a migration, responde 'unavailable' e a tela
  // mantém o comportamento anterior.
  if (resource === 'invites' && sub === 'preview' && req.method === 'POST') {
    const body = await readBody(req);
    if (!TOKEN.test(clean(body.token))) throw new HttpError(400, 'Convite inválido.', 'invalid_token');
    const organization = await memberOrganization(token, body.provider_organization_id, ['PROVIDER']);
    try {
      const preview = await rpc(token, 'fin_invite_preview', { p_token: clean(body.token), p_provider_org: organization.id });
      return json(res, 200, { ok: true, available: true, preview }, headers);
    } catch (error) {
      if (error?.code === 'schema_incompatible') return json(res, 200, { ok: true, available: false }, headers);
      throw error;
    }
  }

  if (resource === 'invites' && sub === 'accept' && req.method === 'POST') {
    const body = await readBody(req);
    if (!TOKEN.test(clean(body.token))) throw new HttpError(400, 'Convite inválido.', 'invalid_token');
    // A organização provedora vem do corpo, mas o banco só aceita se o
    // chamador for membro dela: trocar de identidade é impossível.
    const organization = await memberOrganization(token, body.provider_organization_id, ['PROVIDER']);
    const inviteId = await rpc(token, 'fin_accept_provider_invite', {
      p_token: clean(body.token), p_provider_org: organization.id
    });
    // O banco devolve null quando recusa por destinatário ou vínculo (e registra
    // o motivo só para o console operacional): mesma resposta de token inválido.
    if (!inviteId) throw new HttpError(409, INVITE_INVALID_MESSAGE, 'invite_invalid');
    return json(res, 200, { ok: true, inviteId }, headers);
  }

  if (resource === 'invites' && req.method === 'GET') {
    const organization = await memberOrganization(token, query(req).get('organization_id'));
    if (query(req).get('paged') === '1') return json(res, 200, { ok: true, ...await institutionalPage(token, session.user.id, organization, 'invites', query(req)) }, headers);
    const rows = await rest(token, `fin_rfq_invites?select=id,rfq_id,provider_id,provider_organization_id,status,expires_at,accepted_at&or=(buyer_organization_id.eq.${organization.id},provider_organization_id.eq.${organization.id})&order=created_at.desc&limit=100`);
    return json(res, 200, { ok: true, rows }, headers);
  }

  // --------------------------------------------------------------- propostas
  if (resource === 'proposals') {
    if (req.method === 'GET') {
      const organization = await memberOrganization(token, query(req).get('organization_id'));
      if (query(req).get('paged') === '1') return json(res, 200, { ok: true, ...await institutionalPage(token, session.user.id, organization, 'proposals', query(req)) }, headers);
      const rfqId = query(req).get('rfq_id');
      if (rfqId) {
        const rfq = await loadRfq(token, rfqId);
        return json(res, 200, { ok: true, rows: await loadProposalsWithTerms(token, [rfq.id]) }, headers);
      }
      // Sem rfq_id, devolve as propostas da organização provedora: é a visão do
      // portal do provedor, que jamais alcança propostas de concorrentes.
      const rows = await rest(token, `fin_proposals?select=id,rfq_id,product,status,current_version,updated_at&provider_organization_id=eq.${organization.id}&order=updated_at.desc&limit=100`);
      const ids = (rows || []).map((row) => row.id);
      const versions = ids.length
        ? await rest(token, `fin_proposal_versions?select=proposal_id,version,terms,submitted_at,note,rfq_revision&proposal_id=in.(${ids.join(',')})&order=version.desc&limit=500`)
        : [];
      return json(res, 200, {
        ok: true,
        rows: (rows || []).map((row) => ({
          ...row,
          terms: safeObject((versions || []).find((item) => item.proposal_id === row.id && item.version === row.current_version)?.terms),
          history: (versions || []).filter((item) => item.proposal_id === row.id).map(providerVersionSnapshot)
        }))
      }, headers);
    }
    if (req.method === 'POST') {
      const body = await readBody(req);
      const proposalId = requireUuid(body.proposal_id, 'proposal_id');
      // O produto vem da linha do banco, não do corpo: assim os campos aceitos
      // são sempre os da RFQ que originou o convite.
      const rows = await rest(token, `fin_proposals?select=id,product,status,provider_organization_id&id=eq.${proposalId}&limit=1`);
      if (!rows?.length) throw new HttpError(404, 'Proposta não encontrada.', 'proposal_not_found');
      const terms = rejectInvalid(normalizeProposal(rows[0].product, body.terms));
      const version = await rpc(token, 'fin_submit_proposal', {
        p_proposal: proposalId, p_terms: terms, p_note: limited(body.note, 1000) || null
      });
      recordProductEvent('proposal_submitted', rows[0].provider_organization_id, proposalId, { product: rows[0].product }, version);
      return json(res, 201, { ok: true, version }, headers);
    }
    if (req.method === 'DELETE') {
      const body = await readBody(req);
      await rpc(token, 'fin_withdraw_proposal', { p_proposal: requireUuid(body.proposal_id, 'proposal_id') });
      return json(res, 200, { ok: true }, headers);
    }
  }

  if (resource === 'proposal-draft') {
    const proposalId = req.method === 'GET'
      ? requireUuid(query(req).get('proposal_id'), 'proposal_id')
      : null;
    if (req.method === 'GET') {
      const proposals = await rest(token, `fin_proposals?select=id,provider_organization_id,current_version&id=eq.${proposalId}&limit=1`);
      const proposal = proposals?.[0];
      if (!proposal) throw new HttpError(404, 'Proposta não encontrada.', 'proposal_not_found');
      await memberOrganization(token, proposal.provider_organization_id, ['PROVIDER']);
      const rows = await rest(token, `fin_proposal_drafts?select=proposal_id,base_version,revision,terms,updated_at&proposal_id=eq.${proposalId}&limit=1`);
      const draft = rows?.[0];
      return json(res, 200, { ok: true, draft: draft?.base_version === proposal.current_version ? draft : null }, headers);
    }
    if (req.method === 'PATCH') {
      const body = await readBody(req);
      const id = requireUuid(body.proposal_id, 'proposal_id');
      const proposals = await rest(token, `fin_proposals?select=id,product,provider_organization_id&id=eq.${id}&limit=1`);
      const proposal = proposals?.[0];
      if (!proposal) throw new HttpError(404, 'Proposta não encontrada.', 'proposal_not_found');
      const terms = rejectInvalid(normalize(proposalFields(proposal.product).map((field) => ({ ...field, required: false })), body.terms));
      const expected = Number(body.expected_revision);
      const base = Number(body.base_version);
      if (!Number.isSafeInteger(expected) || expected < 0 || !Number.isSafeInteger(base) || base < 0) {
        throw new HttpError(400, 'Versão do rascunho inválida.', 'invalid_revision');
      }
      const revision = await rpc(token, 'fin_save_proposal_draft', {
        p_proposal: id, p_terms: terms, p_expected_revision: expected, p_base_version: base
      });
      return json(res, 200, { ok: true, revision }, headers);
    }
  }

  if (resource === 'rfq-editor') {
    if (req.method === 'GET') {
      const organization = await memberOrganization(token, query(req).get('organization_id'), ['BUYER']);
      const rows = await rest(token, `fin_rfq_editor_drafts?select=payload,revision,updated_at&organization_id=eq.${organization.id}&user_id=eq.${session.user.id}&limit=1`);
      return json(res, 200, { ok: true, draft: rows?.[0] ?? null }, headers);
    }
    if (req.method === 'PATCH') {
      const body = await readBody(req);
      const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
      const product = requireProduct(body.product);
      const expected = Number(body.expected_revision);
      if (!Number.isSafeInteger(expected) || expected < 0) throw new HttpError(400, 'Revisão inválida.', 'invalid_revision');
      const demand = rejectInvalid(normalize(demandFields(product).map((field) => ({ ...field, required: false })), body.demand));
      const payload = {
        product, title: limited(body.title, 200),
        response_deadline: clean(body.response_deadline) || null, demand
      };
      const rows = await rpc(token, 'fin_save_rfq_editor', { p_org: organization.id, p_payload: payload, p_expected: expected });
      return json(res, 200, { ok: true, revision: rows?.[0]?.revision, updated_at: rows?.[0]?.updated_at }, headers);
    }
    if (req.method === 'DELETE') {
      const body = await readBody(req);
      const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
      await rpc(token, 'fin_clear_rfq_editor', { p_org: organization.id, p_expected: Number(body.expected_revision) });
      return json(res, 200, { ok: true }, headers);
    }
  }

  // -------------------------------------------------------------- comparação
  if (resource === 'comparison' && req.method === 'POST') {
    const body = await readBody(req);
    const rfq = await loadRfq(token, body.rfq_id);
    // A comparação é da empresa compradora. O RLS já devolveria ao provedor
    // apenas a própria proposta, mas a rota é fechada aqui também: o provedor
    // não tem por que ver a tela de comparação nem os pesos do comprador.
    await memberOrganization(token, rfq.organization_id, ['BUYER']);
    const proposals = await loadComparisonProposals(token, rfq.id);
    const comparison = buildComparison(rfq.product, proposals, safeObject(rfq.demand), { revision: rfq.revision });
    // A ponderação só existe quando a própria empresa envia pesos. Sem pesos,
    // a resposta é estritamente factual — o Arandu não ordena por conta própria.
    const weighted = body.weights && Object.keys(safeObject(body.weights)).length
      ? applyUserWeights(rfq.product, proposals, safeObject(body.weights))
      : { applied: false, notice: NEUTRAL_RANKING_NOTICE, criteria: [], results: [] };
    recordProductEvent('proposal_comparison_generated', rfq.organization_id, rfq.id, { product: rfq.product });
    return json(res, 200, { ok: true, comparison, weighted, criteria: comparableFields(rfq.product) }, headers);
  }

  if (resource === 'approval-policy') {
    if (req.method === 'GET') {
      const organization = await memberOrganization(token, query(req).get('organization_id'), ['BUYER']);
      const rows = await rest(token, `fin_approval_policies?select=required_for_decision,updated_at,updated_by&organization_id=eq.${organization.id}&limit=1`);
      return json(res, 200, { ok: true, required_for_decision: rows?.[0]?.required_for_decision ?? false,
        updated_at: rows?.[0]?.updated_at ?? null }, headers);
    }
    if (req.method === 'POST') {
      const body = await readBody(req);
      const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
      if (typeof body.required_for_decision !== 'boolean') throw new HttpError(400, 'Política inválida.', 'invalid_policy');
      await rpc(token, 'fin_set_approval_policy', { p_org: organization.id, p_required: body.required_for_decision });
      return json(res, 200, { ok: true }, headers);
    }
  }

  // Approval requests are the only path for assigned members to vote. SQL RPCs
  // serialize on the RFQ and recheck proposal version and request ownership.
  // Pedidos com policy (docs/FINANCIAL_POLICY_ENGINE.md) trazem etapas,
  // exceções e a avaliação gravada; `viewer_can_act` diz se a pessoa tem uma
  // etapa ativa (própria ou por delegação vigente) — o banco reconfere no voto.
  if (resource === 'approvals') {
    if (req.method === 'GET') {
      const organization = await memberOrganization(token, query(req).get('organization_id'), ['BUYER']);
      const rfqId = query(req).get('rfq_id');
      const filter = rfqId ? `&rfq_id=eq.${requireUuid(rfqId, 'rfq_id')}` : '';
      const viewer = requireUuid(session.user.id, 'user_id');
      const approvalPage = operationalPage(query(req), { kind:'approvals-v1', organization:organization.id, rfq:rfqId||null, viewer }, [{name:'requested_at',direction:'desc',type:'timestamp'},{name:'id',direction:'desc',type:'uuid'}], {defaultLimit:100});
      const approvalFilters = orderedPageFilters(approvalPage);
      const fetchedRequests = await rest(token, `fin_approval_requests?select=id,organization_id,rfq_id,proposal_id,external_proposal_id,external_rfq_revision,proposal_version,rfq_updated_at,requested_by,requested_at,status,rationale,resolved_at,snapshot,policy_snapshot,policy_version_ids,evaluated_at,justification,declared_facts,expires_at,resolution_note&organization_id=eq.${organization.id}${filter}&${approvalFilters}`);
      const requestPage = operationalPageResult(fetchedRequests, approvalPage);
      const requests = requestPage.rows;
      const ids = (requests || []).map((row) => row.id);
      const [steps, stages, exceptions, delegations, contextual] = ids.length ? await Promise.all([
        rest(token, `fin_approval_steps?select=id,request_id,position,approver_id,status,comment,acted_at,stage_id,acted_by,delegation_id,reason_code&request_id=in.(${ids.join(',')})&order=position.asc&limit=1000`),
        rest(token, `fin_approval_stages?select=id,request_id,stage_key,label,sequence,roles,scope,min_approvals,due_hours,allow_delegation,sources,status,opened_at,due_at,escalated_at,completed_at,waived_by&request_id=in.(${ids.join(',')})&order=sequence.asc&limit=400`),
        rest(token, `fin_policy_exceptions?select=id,request_id,policy_version_id,rule_id,requested_by,reason_code,reason,evidence,status,decided_by,decided_at,decision_comment,created_at&request_id=in.(${ids.join(',')})&order=created_at.asc&limit=400`),
        rest(token, `fin_approval_delegations?select=delegator_id,starts_at,ends_at&organization_id=eq.${organization.id}&delegate_id=eq.${viewer}&revoked_at=is.null&limit=50`),
        approvalReadContext(token, organization.id, requests)
      ]) : [[], [], [], [], []];
      const assignmentComplete = steps.length < 1000 && stages.length < 400 && exceptions.length < 400 && delegations.length < 50;
      const now = Date.now();
      const delegators = new Set((delegations || []).filter((row) => Date.parse(row.starts_at) <= now && Date.parse(row.ends_at) > now).map((row) => row.delegator_id));
      return json(res, 200, { ok: true, viewer_id: viewer, page:requestPage.page, consistency:requestPage.consistency, coverage:{assignments:assignmentComplete?'complete':'incomplete',counts:'page_only'}, rows: contextual.map((row) => {
        const ownSteps = (steps || []).filter((step) => step.request_id === row.id);
        const ownStages = (stages || []).filter((stage) => stage.request_id === row.id);
        const active = new Set(ownStages.filter((stage) => stage.status === 'active').map((stage) => stage.id));
        const firstPending = ownSteps.filter((step) => step.status === 'pending').sort((a, b) => a.position - b.position)[0];
        const canAct = assignmentComplete && row.status === 'pending' && !row.stale && !row.expired && row.requested_by !== viewer && (row.policy_snapshot
          ? ownSteps.some((step) => step.status === 'pending' && active.has(step.stage_id) && (step.approver_id === viewer
              || (delegators.has(step.approver_id) && ownStages.find((stage) => stage.id === step.stage_id)?.allow_delegation)))
          : firstPending?.approver_id === viewer);
        return { ...row, engine: row.policy_snapshot ? 'policy' : 'manual', viewer_can_act: Boolean(canAct), steps: ownSteps, stages: ownStages,
          exceptions: (exceptions || []).filter((item) => item.request_id === row.id) };
      }) }, headers);
    }
    if (req.method === 'POST' && sub === 'request') {
      const body = await readBody(req);
      const rfq = requireUuid(body.rfq_id, 'rfq_id');
      const proposal = requireUuid(body.proposal_id, 'proposal_id');
      const rationale = limited(body.rationale, 4000);
      // Com plano da policy: indicações por etapa. Sem plano: aprovadores em ordem.
      if (body.assignments !== undefined) {
        const checked = validateAssignments(body.assignments);
        if (!checked.ok) throw new HttpError(400, checked.error, 'invalid_approvers');
        const id = await rpc(token, 'fin_request_policy_approval', {
          p_rfq: rfq, p_proposal: proposal, p_assignments: body.assignments, p_rationale: rationale,
          p_justification: body.justification ? limited(body.justification, 2000) : null, p_declared: cleanDeclaredFacts(body.declared)
        });
        return json(res, 201, { ok: true, id, engine: 'policy' }, headers);
      }
      const approvers = Array.isArray(body.approver_ids) ? body.approver_ids : [];
      if (approvers.length < 1 || approvers.length > 5) throw new HttpError(400, 'Escolha de um a cinco aprovadores.', 'invalid_approvers');
      const id = await rpc(token, 'fin_request_approval', {
        p_rfq: rfq, p_proposal: proposal,
        p_approvers: approvers.map((value) => requireUuid(value, 'approver_id')),
        p_rationale: rationale
      });
      return json(res, 201, { ok: true, id, engine: 'manual' }, headers);
    }
    if (req.method === 'POST' && sub === 'act') {
      const body = await readBody(req);
      const action = clean(body.action);
      if (!['approved', 'rejected', 'changes_requested'].includes(action)) throw new HttpError(400, 'Ação de aprovação inválida.', 'invalid_action');
      const reasonCode = clean(body.reason_code) || null;
      if (reasonCode && !Object.hasOwn(STEP_REASON_CODES, reasonCode)) throw new HttpError(400, 'Motivo inválido.', 'invalid_action');
      const status = await rpc(token, 'fin_act_on_approval_v2', {
        p_request: requireUuid(body.request_id, 'request_id'), p_action: action,
        p_comment: limited(body.comment, 2000) || null, p_reason_code: reasonCode
      }).catch((error) => {
        // Aqui "sem permissão" tem um motivo concreto: não é a vez desta pessoa.
        if (error?.code === 'forbidden') throw new HttpError(403, 'Você não tem permissão para decidir esta etapa. Só um aprovador da etapa ativa (ou quem o substitui por delegação vigente) pode aprovar, devolver ou rejeitar.', 'not_your_step');
        throw error;
      });
      return json(res, 200, { ok: true, status }, headers);
    }
    if (req.method === 'POST' && sub === 'cancel') {
      const body = await readBody(req);
      await rpc(token, 'fin_cancel_approval', { p_request: requireUuid(body.request_id, 'request_id') });
      return json(res, 200, { ok: true }, headers);
    }
    if (req.method === 'POST' && sub === 'supersede') {
      const body = await readBody(req);
      const reason = limited(body.reason, 1000);
      if (!reason || reason.length < 3) throw new HttpError(400, 'Informe por que o pedido será substituído.', 'comment_required');
      await rpc(token, 'fin_supersede_approval', { p_request: requireUuid(body.request_id, 'request_id'), p_reason: reason });
      return json(res, 200, { ok: true }, headers);
    }
  }

  // ----------------------------------------------------- decisões e contratos
  if (resource === 'decisions') {
    if (req.method === 'GET') {
      const organization = await memberOrganization(token, query(req).get('organization_id'));
      const rfqId = query(req).get('rfq_id');
      const scoped = rfqId ? requireUuid(rfqId, 'rfq_id') : null;
      if (scoped) {
        if (organization.kind !== 'BUYER') throw new HttpError(403, 'Somente a empresa pode consultar a decisão.', 'forbidden');
        const parent = await loadRfq(token, scoped);
        if (parent.organization_id !== organization.id) throw new HttpError(404, 'Solicitação não encontrada.', 'rfq_not_found');
      }
      const rows = await rest(token, `fin_decisions?select=id,rfq_id,proposal_id,external_proposal_id,external_proposal_version,external_rfq_revision,decided_by,decided_at,criteria,rationale${scoped ? ',snapshot' : ''}&organization_id=eq.${organization.id}${scoped ? `&rfq_id=eq.${scoped}` : ''}&order=decided_at.desc&limit=${scoped ? 2 : 100}`);
      if (scoped && rows.length > 1) throw new HttpError(409, 'O processo tem decisões inconsistentes. Confira o histórico antes de continuar.', 'decision_context_conflict');
      const contracts = scoped && rows.length ? await rest(token, `fin_contracts?select=*&organization_id=eq.${organization.id}&decision_id=eq.${rows[0].id}&limit=2`) : [];
      if (contracts.length > 1) throw new HttpError(409, 'O processo tem contratos inconsistentes. Confira o histórico antes de continuar.', 'contract_context_conflict');
      return json(res, 200, { ok: true, rows: rows.map(({snapshot, ...row}) => {
        if (!scoped) return row;
        if (row.external_proposal_id) return {...row,selected_proposal:snapshot?.selected_source?{proposal_id:null,external_proposal_id:row.external_proposal_id,provider_id:snapshot.selected_source.provider_id,provider_name:snapshot.selected_source.provider_name,version:row.external_proposal_version,terms:snapshot.selected_source.terms,currency:snapshot.selected_source.currency,provenance:snapshot.selected_source}:null,contract:contracts[0]||null};
        const selected = Array.isArray(snapshot?.proposals) ? snapshot.proposals.find(item=>item.proposal_id===row.proposal_id) : null;
        const valid = selected && Number.isInteger(selected.version) && selected.version > 0 && selected.terms && typeof selected.terms === 'object' && !Array.isArray(selected.terms);
        return {...row, selected_proposal: valid ? {proposal_id:row.proposal_id, provider_id:selected.provider_id,
          version:selected.version, terms:selected.terms, submitted_at:selected.submitted_at} : null, contract:contracts[0] || null};
      }) }, headers);
    }
    if (req.method === 'POST') {
      const body = await readBody(req);
      const rfq = await loadRfq(token, body.rfq_id);
      const proposalId = requireUuid(body.proposal_id, 'proposal_id');
      const criteria = safeObject(body.criteria);
      const allowed = new Set(comparableFields(rfq.product).map((field) => field.key));
      const weights = {};
      for (const [key, value] of Object.entries(safeObject(criteria.weights))) {
        if (!allowed.has(key)) continue;
        const weight = Number(value);
        if (Number.isFinite(weight) && weight > 0 && weight <= 100) weights[key] = weight;
      }
      // A versão que a pessoa estava vendo: se o provedor revisou a proposta
      // depois disso, a decisão é recusada em vez de valer para termos não vistos.
      const expected = Number(body.expected_version);
      if (!Number.isInteger(expected) || expected < 1) {
        throw new HttpError(400, 'Recarregue a página: a decisão precisa indicar a versão da proposta que você está vendo.', 'expected_version_required');
      }
      const id = await rpc(token, 'fin_record_decision_v2', {
        p_rfq: rfq.id, p_proposal: proposalId, p_expected_version: expected,
        p_criteria: { weights, decided_by_human: true, source: Object.keys(weights).length ? 'user_weights' : 'manual' },
        p_rationale: limited(body.rationale, 4000) || null
      });
      recordProductEvent('decision_recorded', rfq.organization_id, id, { product: rfq.product });
      return json(res, 201, { ok: true, id }, headers);
    }
  }

  if (resource === 'contracts') {
    if (req.method === 'GET' && query(req).get('paged') === '1') {
      // Carteira completa paginada (#FOS8): filtros no servidor e keyset por id
      // (ordem estável mesmo com inserções concorrentes). O modo legado abaixo
      // (100 por ordem de fim, sem filtros) fica intacto para quem já o consome.
      const q = query(req);
      const organization = await memberOrganization(token, q.get('organization_id'));
      const params = contractPageQuery(q, organization.id);
      const rows = (await rest(token, `fin_contracts?select=*&${params.filter}&order=id.asc&limit=${params.limit + 1}`)) || [];
      const page = rows.slice(0, params.limit);
      const ids = [...new Set(page.map((row) => row.provider_id).filter(Boolean))];
      const providers = ids.length ? await rest(token, `fin_providers?select=id,name&organization_id=eq.${organization.id}&id=in.(${ids.join(',')})`) : [];
      const names = new Map((providers || []).map((row) => [row.id, row.name]));
      return json(res, 200, { ok: true, rows: page.map((row) => withRenewalWindow({ ...row, provider_name: names.get(row.provider_id) || 'Instituição' })), next: rows.length > params.limit ? page.at(-1).id : null, limit: params.limit }, headers);
    }
    if (req.method === 'GET') {
      const organization = await memberOrganization(token, query(req).get('organization_id'));
      const [rows, providers] = await Promise.all([
        rest(token, `fin_contracts?select=*&organization_id=eq.${organization.id}&order=ends_on.asc&limit=100`),
        rest(token, `fin_providers?select=id,name&organization_id=eq.${organization.id}&limit=200`)
      ]);
      const names = new Map((providers || []).map((row) => [row.id, row.name]));
      return json(res, 200, { ok: true, rows: (rows || []).map((row) => withRenewalWindow({ ...row, provider_name: names.get(row.provider_id) || 'Instituição' })) }, headers);
    }
    if (req.method === 'POST') {
      const body = await readBody(req);
      // Decisão tradicional (vencedor único) ou linha de um grupo de
      // contratação fracionada (ARA-20): mesma RPC de resultado, uma função
      // autoritativa por origem — ambas fazem o resto da validação no banco.
      const hasAwardLine = body.award_line_id !== undefined && body.award_line_id !== null;
      const starts = clean(body.starts_on);
      const ends = clean(body.ends_on);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(starts) || !/^\d{4}-\d{2}-\d{2}$/.test(ends)) {
        throw new HttpError(400, 'Informe início e fim do contrato no formato AAAA-MM-DD.', 'invalid_dates');
      }
      if (ends < starts) throw new HttpError(400, 'O fim do contrato não pode anteceder o início.', 'invalid_period');
      const notice = Number(body.renewal_notice_days ?? 60);
      if (!Number.isInteger(notice) || notice < 0 || notice > 3650) throw new HttpError(400, 'Aviso prévio inválido.', 'invalid_notice');
      const reference = clean(body.document_reference);
      if (reference && !/^https:\/\//.test(reference)) throw new HttpError(400, 'A referência documental precisa usar https.', 'invalid_reference');
      const common = {
        p_starts: starts, p_ends: ends, p_notice: notice,
        p_cost: limited(body.cost_summary, 1000) || null,
        p_conditions: limited(body.main_conditions, 4000) || null,
        p_reference: reference || null
      };
      const id = hasAwardLine
        ? await rpc(token, 'fin_register_group_contract', { p_line: requireUuid(body.award_line_id, 'award_line_id'), ...common })
        : await rpc(token, 'fin_register_contract', { p_decision: requireUuid(body.decision_id, 'decision_id'), ...common });
      return json(res, 201, { ok: true, id }, headers);
    }
  }

  if (resource === 'search' && req.method === 'GET') return handleFinanceSearch(req, res, { token, headers });

  if (resource === 'renewals' && req.method === 'POST') {
    const body = await readBody(req);
    const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
    const count = await rpc(token, 'fin_process_renewals', { p_org: organization.id });
    return json(res, 200, { ok: true, tasks_created: count }, headers);
  }
  // Aprovação de grupo da contratação fracionada (ARA-20): mesmas linhas que seriam
  // gravadas, com a mesma cadeia sequencial de aprovadores do fluxo manual tradicional.
  if (resource === 'award-approvals') {
    if (req.method === 'GET' && !sub) {
      const organization = await memberOrganization(token, query(req).get('organization_id'), ['BUYER']);
      const rfqId = requireUuid(query(req).get('rfq_id'), 'rfq_id');
      const rows = await rest(token, `fin_award_approval_requests?select=id,rfq_id,lines,demanded_amount,requested_by,requested_at,status,rationale,resolved_at&organization_id=eq.${organization.id}&rfq_id=eq.${rfqId}&order=requested_at.desc&limit=20`);
      const ids = (rows || []).map((row) => row.id);
      const steps = ids.length ? await rest(token, `fin_award_approval_steps?select=id,request_id,position,approver_id,status,comment,acted_at&request_id=in.(${ids.join(',')})&order=position.asc&limit=100`) : [];
      return json(res, 200, { ok: true, rows: (rows || []).map((row) => ({ ...row, steps: (steps || []).filter((step) => step.request_id === row.id) })) }, headers);
    }
    if (req.method === 'POST' && sub === 'request') {
      const body = await readBody(req);
      const rfqId = requireUuid(body.rfq_id, 'rfq_id');
      if (!Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > 10) throw new HttpError(400, 'Informe de 1 a 10 instituições na contratação.', 'invalid_award_lines');
      const lines = body.lines.map((line) => {
        const amount = toCents(line?.amount);
        if (amount === null) throw new HttpError(400, 'Valor da instituição inválido: mínimo R$ 0,01, até 2 casas decimais.', 'invalid_award_amount');
        const version = Number(line?.version);
        if (!Number.isInteger(version) || version < 1) throw new HttpError(400, 'Versão da proposta inválida.', 'invalid_award_lines');
        return { proposal_id: requireUuid(line?.proposal_id, 'proposal_id'), version, amount };
      });
      const approvers = Array.isArray(body.approver_ids) ? body.approver_ids : [];
      if (approvers.length < 1 || approvers.length > 5) throw new HttpError(400, 'Escolha de um a cinco aprovadores.', 'invalid_approvers');
      const rationale = limited(body.rationale, 4000);
      if (!rationale) throw new HttpError(400, 'Informe a justificativa do pedido de aprovação.', 'invalid_approval_request');
      const criteria = body.criteria && typeof body.criteria === 'object' && !Array.isArray(body.criteria) ? body.criteria : {};
      const id = await rpc(token, 'fin_request_award_approval', {
        p_rfq: rfqId, p_lines: lines, p_approvers: approvers.map((value) => requireUuid(value, 'approver_id')),
        p_rationale: rationale, p_criteria: criteria
      });
      return json(res, 201, { ok: true, id }, headers);
    }
    if (req.method === 'POST' && sub === 'act') {
      const body = await readBody(req);
      const action = clean(body.action);
      if (!['approved', 'rejected', 'changes_requested'].includes(action)) throw new HttpError(400, 'Ação de aprovação inválida.', 'invalid_action');
      const status = await rpc(token, 'fin_act_on_award_approval', {
        p_request: requireUuid(body.request_id, 'request_id'), p_action: action, p_comment: limited(body.comment, 2000) || null
      });
      return json(res, 200, { ok: true, status }, headers);
    }
    if (req.method === 'POST' && sub === 'cancel') {
      const body = await readBody(req);
      await rpc(token, 'fin_cancel_award_approval', { p_request: requireUuid(body.request_id, 'request_id') });
      return json(res, 200, { ok: true }, headers);
    }
  }
  // Contratação fracionada (ARA-20): gravação autoritativa pela RPC, com o JWT do usuário.
  // A organização da RFQ, os papéis, o aceite, os limites e a alocação são decididos no banco.
  if (resource === 'split-awards' && req.method === 'POST' && !sub) {
    const body = await readBody(req);
    const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
    const rfqId = requireUuid(body.rfq_id, 'rfq_id');
    const idempotencyKey = typeof body.idempotency_key === 'string' ? body.idempotency_key.trim() : '';
    if (idempotencyKey.length < 8 || idempotencyKey.length > 120) throw new HttpError(400, 'Chave de idempotência inválida: use de 8 a 120 caracteres.', 'invalid_idempotency_key');
    if (!Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > 10) throw new HttpError(400, 'Informe de 1 a 10 instituições na contratação.', 'invalid_award_lines');
    const lines = body.lines.map((line) => {
      const amount = toCents(line?.amount);
      if (amount === null) throw new HttpError(400, 'Valor da instituição inválido: mínimo R$ 0,01, até 2 casas decimais.', 'invalid_award_amount');
      const version = Number(line?.version);
      if (!Number.isInteger(version) || version < 1) throw new HttpError(400, 'Versão da proposta inválida.', 'invalid_award_lines');
      return { proposal_id: requireUuid(line?.proposal_id, 'proposal_id'), version, amount };
    });
    const criteria = body.criteria && typeof body.criteria === 'object' && !Array.isArray(body.criteria) ? body.criteria : {};
    const rationale = typeof body.rationale === 'string' && body.rationale.trim() ? body.rationale.trim().slice(0, 4000) : null;
    const id = await rpc(token, 'fin_record_split_award', { p_rfq: rfqId, p_idempotency_key: idempotencyKey, p_lines: lines, p_criteria: criteria, p_rationale: rationale });
    return json(res, 201, { ok: true, id, organization_id: organization.id }, headers);
  }
  // Leitura da contratação registrada: RLS restringe a leitura à organização compradora.
  if (resource === 'split-awards' && req.method === 'GET' && !sub) {
    const organization = await memberOrganization(token, query(req).get('organization_id'), ['BUYER']);
    const rfqId = requireUuid(query(req).get('rfq_id'), 'rfq_id');
    const groups = await rest(token, `fin_award_groups?select=id,rfq_id,demanded_amount,currency,criteria,rationale,decided_at&organization_id=eq.${organization.id}&rfq_id=eq.${rfqId}&limit=1`);
    if (!groups?.length) return json(res, 200, { ok: true, award: null }, headers);
    const lines = await rest(token, `fin_award_lines?select=proposal_id,proposal_version,provider_id,allocated_amount,offered_amount,min_award_amount,max_award_amount,created_at&group_id=eq.${groups[0].id}&order=created_at.asc&limit=10`);
    return json(res, 200, { ok: true, award: { ...groups[0], lines: lines || [] } }, headers);
  }

  if (resource === 'contract-renewal-rfq' && req.method === 'POST') {
    const body = await readBody(req);
    const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
    const contractId = requireUuid(body.contract_id, 'contract_id');
    const existing = await rest(token, `fin_contracts?select=id&organization_id=eq.${organization.id}&id=eq.${contractId}&limit=1`);
    if (!existing?.length) throw new HttpError(404, 'Contrato não encontrado.', 'not_found');
    const id = await rpc(token, 'fin_start_contract_rfq', { p_contract: contractId });
    return json(res, 201, { ok: true, id }, headers);
  }

  // Contextual collaboration: object ownership, provider visibility and actor
  // identity are rechecked by the SQL RPC, never accepted from the body.
  if (resource === 'comments') {
    if (req.method === 'GET') {
      const organization = await memberOrganization(token, query(req).get('organization_id'));
      const objectType = clean(query(req).get('object_type'));
      if (!['rfq','proposal','approval','decision','contract','task'].includes(objectType)) throw new HttpError(400, 'Objeto inválido.', 'invalid_object');
      const objectId = requireUuid(query(req).get('object_id'), 'object_id');
      const offset = Number(query(req).get('offset') || 0);
      if (!Number.isInteger(offset) || offset < 0 || offset > 1000) throw new HttpError(400, 'Página inválida.', 'invalid_page');
      const filter = organization.kind === 'BUYER' ? `&organization_id=eq.${organization.id}` : '';
      const rows = await rest(token, `fin_comments?select=id,organization_id,object_type,object_id,author_id,visibility,body,created_at,parent_id&object_type=eq.${objectType}&object_id=eq.${objectId}${filter}&order=created_at.desc&limit=50&offset=${offset}`);
      // Nome e instituição de quem escreveu, só para comentários que a pessoa já lê.
      const authors = new Map(((await rpc(token, 'fin_comment_authors', { p_type: objectType, p_id: objectId }).catch(() => [])) || [])
        .map((row) => [row.author_id, row]));
      const named = (rows || []).map((row) => {
        const author = authors.get(row.author_id);
        return { ...row, author_name: author?.display_name || null, author_org: author?.organization_name || null, author_is_provider: author?.organization_kind === 'PROVIDER' };
      });
      return json(res, 200, { ok: true, rows: named, has_more: named.length === 50 }, headers);
    }
    if (req.method === 'POST') {
      const body = await readBody(req);
      await memberOrganization(token, body.organization_id);
      const mentionIds = Array.isArray(body.mention_ids) ? body.mention_ids.slice(0, 11).map((value) => requireUuid(value, 'mention_id')) : [];
      // Resposta: objeto e visibilidade vêm do comentário pai, no banco — nunca do corpo.
      if (clean(body.parent_id)) {
        const id = await rpc(token, 'fin_reply_comment', {
          p_parent: requireUuid(body.parent_id, 'parent_id'), p_body: limited(body.body, 4000),
          p_mention_ids: mentionIds, p_client_id: requireUuid(body.client_id, 'client_id')
        });
        return json(res, 201, { ok: true, id }, headers);
      }
      const id = await rpc(token, 'fin_add_comment', {
        p_type: clean(body.object_type), p_id: requireUuid(body.object_id, 'object_id'),
        p_visibility: clean(body.visibility), p_body: limited(body.body, 4000),
        p_mention_ids: mentionIds,
        p_client_id: requireUuid(body.client_id, 'client_id')
      });
      return json(res, 201, { ok: true, id }, headers);
    }
  }

  if (resource === 'notifications') {
    if (req.method === 'GET') {
      const organization = await memberOrganization(token, query(req).get('organization_id'));
      const offset = Number(query(req).get('offset') || 0);
      if (!Number.isInteger(offset) || offset < 0 || offset > 1000) throw new HttpError(400, 'Página inválida.', 'invalid_page');
      const rows = await rest(token, `fin_notifications?select=id,event_type,object_type,object_id,title,body,created_at,read_at&organization_id=eq.${organization.id}&user_id=eq.${session.user.id}&order=created_at.desc&limit=50&offset=${offset}`);
      // Missão não vem na visão geral: o objetivo dela é lido aqui, sob a mesma permissão, para o aviso dizer do que trata.
      const missions = [...new Set((rows || []).filter((row) => row.object_type === 'economic_mission').map((row) => row.object_id))];
      const objectives = missions.length ? new Map((await rest(token, `fin_economic_missions?select=id,objective&id=in.(${missions.join(',')})&limit=50`).catch(() => []) || []).map((mission) => [mission.id, mission.objective])) : new Map();
      const named = (rows || []).map((row) => (objectives.get(row.object_id) ? { ...row, subject: objectives.get(row.object_id) } : row));
      return json(res, 200, { ok: true, rows: named, has_more: named.length === 50 }, headers);
    }
    if (req.method === 'PATCH') {
      const body = await readBody(req);
      const organization = await memberOrganization(token, body.organization_id);
      const ids = body.ids == null ? null : Array.isArray(body.ids) ? body.ids.map((value) => requireUuid(value, 'notification_id')) : [];
      const count = await rpc(token, 'fin_mark_notifications', { p_org: organization.id, p_ids: ids });
      return json(res, 200, { ok: true, count }, headers);
    }
  }

  if (resource === 'notification-preferences') {
    if (req.method === 'GET') {
      const organization = await memberOrganization(token, query(req).get('organization_id'));
      const rows = await rest(token, `fin_notification_preferences?select=event_type,in_app,email&organization_id=eq.${organization.id}&user_id=eq.${session.user.id}&limit=30`);
      return json(res, 200, { ok: true, rows }, headers);
    }
    if (req.method === 'POST') {
      const body = await readBody(req);
      const organization = await memberOrganization(token, body.organization_id);
      if (typeof body.in_app !== 'boolean' || typeof body.email !== 'boolean') throw new HttpError(400, 'Preferência inválida.', 'invalid_preference');
      await rpc(token, 'fin_set_notification_preference', {
        p_org: organization.id, p_event: clean(body.event_type),
        p_in_app: body.in_app, p_email: body.email
      });
      return json(res, 200, { ok: true }, headers);
    }
  }

  // ------------------------------------------------------ transições e painel
  if (resource === 'transition' && req.method === 'POST') {
    const body = await readBody(req);
    const kind = clean(body.kind);
    const status = clean(body.status);
    const from = clean(body.from);
    if (!['rfq', 'contract'].includes(kind)) throw new HttpError(400, 'Transição inválida.', 'invalid_transition');
    // O par (estado atual, estado alvo) tem de existir na máquina declarada.
    // O banco repete a checagem, então uma corrida entre duas abas não
    // consegue atravessar um estado.
    if (!canTransition(kind, from, status)) {
      throw new HttpError(409, 'Transição não permitida a partir do estado atual.', 'invalid_transition');
    }
    await rpc(token, 'fin_transition', { p_kind: kind, p_id: requireUuid(body.id, 'id'), p_status: status });
    return json(res, 200, { ok: true }, headers);
  }

  // Uma chamada para montar o portal da empresa inteiro. Antes o navegador
  // fazia 4 chamadas mais uma por RFQ; com 40 RFQs eram 44 requisições em
  // série só para abrir o painel.
  if (resource === 'overview' && req.method === 'GET') {
    const organization = await memberOrganization(token, query(req).get('organization_id'));
    const org = organization.id;
    const [rfqs, providers, contracts, profile, tasks, terms, invites, members, pendingApprovals, decisions] = await Promise.all([
      rest(token, `fin_rfqs?select=*&organization_id=eq.${org}&order=created_at.desc&limit=200`),
      rest(token, `fin_providers?select=*&organization_id=eq.${org}&order=name.asc&limit=200`),
      rest(token, `fin_contracts?select=*&organization_id=eq.${org}&order=ends_on.asc&limit=200`),
      rest(token, `fin_company_profiles?select=${PROFILE_COLUMNS}&organization_id=eq.${org}&order=field_key.asc&limit=200`),
      rest(token, `fin_tasks?select=id,title,due_on,status,related_type,related_id,assignee_id&organization_id=eq.${org}&status=eq.open&order=due_on.asc.nullslast&limit=100`),
      rest(token, `fin_terms_acceptances?select=terms_version,context,accepted_at&organization_id=eq.${org}&order=accepted_at.desc&limit=10`),
      rest(token, `fin_rfq_invites?select=id,rfq_id,provider_id,status,created_at,accepted_at&buyer_organization_id=eq.${org}&order=created_at.asc&limit=1000`),
      rest(token, `fin_members?select=user_id,display_name&organization_id=eq.${org}&limit=200`),
      rest(token, `fin_approval_requests?select=id,rfq_id,status,proposal_id,external_proposal_id,proposal_version,rfq_updated_at,expires_at&organization_id=eq.${org}&status=eq.pending&limit=200`),
      rest(token, `fin_decisions?select=id,rfq_id&organization_id=eq.${org}&limit=200`)
    ]);
    const proposals = await loadProposalsWithTerms(token, (rfqs || []).map((row) => row.id));
    const approvalContext = await approvalReadContext(token, org, pendingApprovals || [], { rfqs: rfqs || [], proposals: proposals.map(row => ({ ...row, current_version: row.version })) });
    const byRfq = new Map();
    for (const proposal of proposals) {
      if (!byRfq.has(proposal.rfq_id)) byRfq.set(proposal.rfq_id, []);
      byRfq.get(proposal.rfq_id).push(proposal);
    }
    // Contexto que as telas exibem: quem foi convidado e respondeu, quem é o
    // responsável, se há aprovação em curso ou decisão registrada. Tudo da
    // própria organização, lido com o token do usuário (RLS).
    const providerName = new Map((providers || []).map((row) => [row.id, row.name]));
    const memberName = new Map((members || []).map((row) => [row.user_id, row.display_name]));
    const pendingRfqs = new Set(approvalContext.filter(row => !row.stale && !row.expired).map(row => row.rfq_id));
    const decisionByRfq = new Map((decisions || []).map((row) => [row.rfq_id, row.id]));
    const decorated = (rfqs || []).map((rfq) => {
      const rfqProposals = byRfq.get(rfq.id) || [];
      const rfqInvites = (invites || []).filter((row) => row.rfq_id === rfq.id).map((row) => ({
        ...row, provider_name: providerName.get(row.provider_id) || 'Instituição',
        responded: rfqProposals.some((proposal) => proposal.provider_id === row.provider_id)
      }));
      return {
        ...rfq,
        proposals: rfqProposals,
        invites: rfqInvites,
        invites_count: rfqInvites.length,
        owner_name: memberName.get(rfq.owner_id) || null,
        pending_approval: pendingRfqs.has(rfq.id),
        decision_id: decisionByRfq.get(rfq.id) || null,
        next_states: nextStates('rfq', rfq.status)
      };
    });
    const taskAssigneeIds = [...new Set((tasks || []).map((row) => row.assignee_id).filter(Boolean))];
    const taskAssignees = taskAssigneeIds.length
      ? await rest(token, `fin_members?select=user_id,display_name&organization_id=eq.${org}&user_id=in.(${taskAssigneeIds.join(',')})&limit=${taskAssigneeIds.length}`)
      : [];
    const taskRows = projectTaskAssignees(tasks, [...(members || []), ...(taskAssignees || [])]);
    return json(res, 200, {
      ok: true,
      organization,
      rfqs: decorated,
      providers: providers || [],
      contracts: (contracts || []).map((row) => withRenewalWindow({ ...row, provider_name: providerName.get(row.provider_id) || 'Instituição' })),
      profile: profile || [],
      coverage: { kind: 'bounded_workspace_summary', possibly_incomplete: (rfqs || []).length >= 200 || (providers || []).length >= 200 || (contracts || []).length >= 200 || (tasks || []).length >= 100 || (profile || []).length >= 200 || (invites || []).length >= 1000 || (members || []).length >= 200 || (pendingApprovals || []).length >= 200 || (decisions || []).length >= 200, limits: { rfqs: 200, providers: 200, contracts: 200, tasks: 100, profile: 200, invites: 1000, members: 200, approvals: 200, decisions: 200 } },
      tasks: taskRows,
      terms: terms || [],
      summary: summarize({ rfqs: decorated, contracts: contracts || [], providers: providers || [], proposals })
    }, headers);
  }

  // Visão do provedor: RFQs atribuídas com a própria proposta resolvida, em um
  // número fixo de consultas.
  if (resource === 'assignments' && req.method === 'GET') {
    const organization = await memberOrganization(token, query(req).get('organization_id'), ['PROVIDER']);
    if (query(req).get('paged') === '1') return json(res, 200, { ok: true, ...await assignmentPage(token, session.user.id, organization, query(req)) }, headers);
    const proposalId = query(req).get('proposal_id');
    const exact = proposalId ? requireUuid(proposalId, 'proposal_id') : null;
    const proposals = await rest(token, `fin_proposals?select=id,rfq_id,product,status,current_version,updated_at&provider_organization_id=eq.${organization.id}${exact ? `&id=eq.${exact}` : ''}&order=updated_at.desc&limit=${exact ? 1 : 200}`);
    if (!proposals?.length) return json(res, 200, { ok: true, rows: [] }, headers);
    const rfqIds = [...new Set(proposals.map((row) => row.rfq_id))];
    const [rfqs, versions, drafts, buyers] = await Promise.all([
      rest(token, `fin_rfqs?select=id,title,description,product,status,response_deadline,demand,revision&id=in.(${[...new Set(proposals.map((row) => row.rfq_id))].join(',')})&limit=200`),
      rest(token, `fin_proposal_versions?select=proposal_id,version,terms,submitted_at,note,rfq_revision&proposal_id=in.(${proposals.map((row) => row.id).join(',')})&order=version.desc&limit=${exact ? 1001 : 1000}`),
      // Rascunho salvo e não enviado: o portal mostra "Continuar" em vez de "Responder" (RLS: só o próprio provedor lê).
      rest(token, `fin_proposal_drafts?select=proposal_id&proposal_id=in.(${proposals.map((row) => row.id).join(',')})&limit=200`),
      rpc(token, 'fin_assignment_buyer_names', { p_org: organization.id, p_rfqs: rfqIds })
    ]);
    if (exact && versions.length > 1000) throw new HttpError(422, 'O histórico desta proposta excede o limite de leitura. Nenhum formulário parcial foi aberto.', 'proposal_coverage_limit');
    if (exact && proposals.some(proposal=>proposal.current_version > 0 && !versions.some(version=>version.proposal_id===proposal.id && version.version===proposal.current_version))) throw new HttpError(503, 'Não foi possível recuperar a versão enviada. Recarregue antes de responder.', 'proposal_version_unavailable');
    const drafted = new Set((drafts || []).map((row) => row.proposal_id));
    const rfqById = new Map((rfqs || []).map((row) => [row.id, row]));
    const buyerByRfq = new Map((buyers || []).map((row) => [row.rfq_id, row.buyer_name]));
    const rows = proposals.map((proposal) => {
      const rfq = rfqById.get(proposal.rfq_id);
      const history = (versions || []).filter((row) => row.proposal_id === proposal.id);
      return {
        proposal_id: proposal.id,
        rfq_id: proposal.rfq_id,
        product: proposal.product,
        status: proposal.status,
        version: proposal.current_version,
        title: rfq?.title || 'Solicitação',
        buyer_name: buyerByRfq.get(proposal.rfq_id) || null,
        description: rfq?.description || null,
        rfq_status: rfq?.status || null,
        rfq_revision: rfq?.revision || 1,
        // Revisão que o provedor efetivamente viu ao enviar; null enquanto não houver envio.
        submitted_rfq_revision: history.find((row) => row.version === proposal.current_version)?.rfq_revision ?? null,
        response_deadline: rfq?.response_deadline || null,
        has_draft: drafted.has(proposal.id),
        // O provedor precisa entender a necessidade para responder. O que ele
        // não recebe, aqui nem em lugar nenhum, é proposta de concorrente,
        // nota interna do comprador ou a comparação.
        demand: safeObject(rfq?.demand),
        terms: safeObject(history.find((row) => row.version === proposal.current_version)?.terms),
        history: history.map(providerVersionSnapshot)
      };
    });
    return json(res, 200, { ok: true, rows, coverage: { complete: exact ? true : false, limit: exact ? 1 : 200, continuation: exact ? null : 'assignments?paged=1' } }, headers);
  }

  if (resource === 'dashboard' && req.method === 'GET') {
    const organization = await memberOrganization(token, query(req).get('organization_id'));
    const [rfqs, contracts, decisions, providers] = await Promise.all([
      rest(token, `fin_rfqs?select=id,product,status,demand,created_at&organization_id=eq.${organization.id}&limit=200`),
      rest(token, `fin_contracts?select=id,product,status,starts_on,ends_on,renewal_notice_days&organization_id=eq.${organization.id}&limit=200`),
      rest(token, `fin_decisions?select=id,decided_at&organization_id=eq.${organization.id}&limit=200`),
      rest(token, `fin_providers?select=id,status&organization_id=eq.${organization.id}&limit=200`)
    ]);
    return json(res, 200, { ok: true, summary: summarize({ rfqs, contracts, decisions, providers }) }, headers);
  }

  if (['documents', 'private-documents'].includes(resource)) return handleFinanceDocuments(req, res, {resource, sub, token, headers, session, documentStorage, adminRpc, env, enforceRateLimit});

  // ---------------------------------------------------- console operacional
  // Operadores da plataforma, com MFA. Nada de conteúdo de clientes: o banco
  // devolve só contagens, estados e identificadores.
  if (resource === 'ops') {
    try {
      // Segundo fator do finance_ops: papel exigido, aal2 ainda não.
      if (sub === 'mfa' && req.method === 'POST') {
        const body = await readBody(req);
        await enforceRateLimit(req, 'finance-ops-mfa', 10, 600000, session.user.id);
        const mfa = opsMfa || createOpsMfa({ env });
        if (clean(body.step) === 'challenge') return json(res, 201, { ok: true, ...(await mfa.challenge(token)) }, headers);
        if (clean(body.step) === 'verify') {
          const { cookie } = await mfa.verify(token, body);
          return json(res, 200, { ok: true, mfa_verified: true }, { ...headers, 'Set-Cookie': cookie });
        }
        throw new HttpError(400, 'Etapa de verificação inválida.', 'invalid_step');
      }
      requireFinanceOps(token);
    } catch (error) {
      if (error instanceof OpsAccessError) throw new HttpError(error.status, error.message, error.code);
      throw error;
    }
    if (sub === 'overview' && req.method === 'GET') {
      const overview = await upstream(rpc(token, 'fin_ops_overview', {}));
      const health = {
        database_configured: Boolean(env.SUPABASE_URL && env.SUPABASE_ANON_KEY),
        server_key_configured: Boolean(env.SUPABASE_SERVICE_ROLE_KEY),
        cron_secret_configured: String(env.CRON_SECRET || '').length >= 32,
        email_provider_configured: Boolean(env.RESEND_API_KEY),
        dependencies: [
          { name: 'Supabase REST', state: env.SUPABASE_URL && env.SUPABASE_ANON_KEY ? 'configured' : 'unconfigured' },
          { name: 'Jobs', state: env.SUPABASE_SERVICE_ROLE_KEY && String(env.CRON_SECRET || '').length >= 32 ? 'configured' : 'unconfigured' },
          { name: 'E-mail', state: env.RESEND_API_KEY ? 'configured' : 'unconfigured' },
          { name: 'SSO broker', state: env.ARANDU_SSO_BROKER === 'supabase' && String(env.ARANDU_SSO_STATE_SECRET || '').length >= 32 ? 'configured' : 'unconfigured' }
        ],
        dependency_evidence: 'configuration_only',
        deployment: String(env.VERCEL_ENV || 'local').replace(/[^a-z]/g, '').slice(0, 20),
        commit: String(env.VERCEL_GIT_COMMIT_SHA || '').replace(/[^0-9a-f]/g, '').slice(0, 12) || null
      };
      return json(res, 200, { ok: true, overview, health }, headers);
    }
    if (sub === 'trace' && req.method === 'GET') {
      const requestId = clean(query(req).get('request_id'));
      const entityId = clean(query(req).get('entity_id'));
      if (!requestId && !entityId) throw new HttpError(400, 'Informe um request ID ou um identificador de entidade válido.', 'invalid_lookup');
      if (requestId && !/^[A-Za-z0-9-]{1,80}$/.test(requestId)) throw new HttpError(400, 'Informe um request ID ou um identificador de entidade válido.', 'invalid_lookup');
      const trace = await upstream(rpc(token, 'fin_ops_trace', { p_request_id: requestId || null, p_entity_id: entityId ? requireUuid(entityId, 'entity_id') : null }));
      return json(res, 200, { ok: true, trace }, headers);
    }
    throw new HttpError(404, 'Recurso não encontrado.', 'not_found');
  }

  if (resource === 'tasks') return handleFinanceTasks(req, res, {resource, sub, token, headers, session});

  // Aceite de termos: registra versão, quem e quando. O CONTEÚDO dos termos
  // não vive aqui e continua LEGAL_REVIEW_REQUIRED — o produto não finge que
  // existe aceite válido de um texto que ninguém revisou.
  if (resource === 'terms') {
    if (req.method === 'GET') {
      const organization = await memberOrganization(token, query(req).get('organization_id'));
      const rows = await rest(token, `fin_terms_acceptances?select=id,user_id,terms_version,context,accepted_at&organization_id=eq.${organization.id}&order=accepted_at.desc&limit=100`);
      return json(res, 200, { ok: true, rows, legal_review_required: true }, headers);
    }
    if (req.method === 'POST') {
      const body = await readBody(req);
      const organization = await memberOrganization(token, body.organization_id);
      const version = clean(body.terms_version);
      if (!/^\d{4}-\d{2}-\d{2}(-[a-z0-9-]{1,40})?$/.test(version)) {
        throw new HttpError(400, 'Versão de termos inválida.', 'invalid_terms_version');
      }
      const context = clean(body.context) || 'pilot';
      if (!['pilot', 'production', 'test'].includes(context)) throw new HttpError(400, 'Contexto inválido.', 'invalid_context');
      await rpc(token, 'fin_accept_terms', { p_org: organization.id, p_version: version, p_context: context });
      return json(res, 201, { ok: true, terms_version: version, legal_review_required: true }, headers);
    }
  }

  // Sinais que só existem no navegador. Vocabulário fechado no banco; aqui
  // repetido para recusar antes de gastar uma ida ao Postgres.
  if (resource === 'signals' && req.method === 'POST') {
    const body = await readBody(req);
    const organization = await memberOrganization(token, body.organization_id);
    const event = clean(body.event);
    if (!CLIENT_EVENTS.includes(event)) throw new HttpError(400, 'Evento desconhecido.', 'unknown_event');
    const entityType = clean(body.entity_type);
    if (!['rfq', 'proposal', 'contract', 'organization', 'invite'].includes(entityType)) {
      throw new HttpError(400, 'Entidade desconhecida.', 'unknown_entity');
    }
    await rpc(token, 'fin_record_client_event', {
      p_org: organization.id, p_entity_type: entityType,
      p_entity_id: requireUuid(body.entity_id, 'entity_id'), p_event: event
    });
    return json(res, 202, { ok: true }, headers);
  }

  // Exportação factual do processo: o que foi pedido, o que foi ofertado, o que
  // foi decidido e quando. Sem recomendação, sem parecer, sem ranking.
  if (resource === 'export' && req.method === 'GET') {
    const rfq = await loadRfq(token, query(req).get('rfq_id'));
    await memberOrganization(token, rfq.organization_id, ['BUYER']);
    const [proposals, decisions] = await Promise.all([
      loadComparisonProposals(token, rfq.id),
      rest(token, `fin_decisions?select=id,rfq_id,proposal_id,external_proposal_id,external_proposal_version,external_rfq_revision,decided_by,decided_at,criteria,rationale,snapshot&rfq_id=eq.${rfq.id}&limit=1`)
    ]);
    const decision = decisions?.[0] ?? null;
    return json(res, 200, {
      ok: true,
      export: {
        generated_at: new Date().toISOString(),
        notice: NEUTRAL_RANKING_NOTICE,
        comparison: buildComparison(rfq.product, proposals, safeObject(rfq.demand), { revision: rfq.revision }),
        rfq: {
          id: rfq.id, product: rfq.product, title: rfq.title, description: rfq.description,
          status: rfq.status, response_deadline: rfq.response_deadline,
          demand: safeObject(rfq.demand), created_at: rfq.created_at
        },
        proposals: proposals.map((proposal) => ({
          id: proposal.id, provider_name: proposal.provider_name, status: proposal.status,
          version: proposal.version, submitted_at: proposal.submitted_at, terms: proposal.terms,
          ...(proposal.origin === 'buyer_recorded_external' ? { origin: proposal.origin, recorded_at: proposal.recorded_at, decision_allowed: false, provenance: proposal.provenance } : {})
        })),
        decision: decision && {
          id: decision.id, proposal_id: decision.proposal_id, decided_at: decision.decided_at,
          criteria: safeObject(decision.criteria), rationale: decision.rationale,
          snapshot: safeObject(decision.snapshot)
        },
        disclaimer: 'Registro factual do processo. O Arandu não emite recomendação, parecer nem classificação de instituições.'
      }
    }, headers);
  }

  // Métricas operacionais do próprio piloto. Contagens do que aconteceu nesta
  // organização — não é benchmark de mercado e não compara com ninguém.
  if (resource === 'pilot-metrics' && req.method === 'GET') {
    const organization = await memberOrganization(token, query(req).get('organization_id'));
    const rows = await rest(token, `fin_events?select=entity_type,entity_id,event_type,happened_at&organization_id=eq.${organization.id}&order=happened_at.asc&limit=2000`);
    return json(res, 200, { ok: true, metrics: pilotMetrics(rows || []) }, headers);
  }

  if (resource === 'events' && req.method === 'GET') {
    const organization = await memberOrganization(token, query(req).get('organization_id'));
    const type = clean(query(req).get('entity_type'));
    const id = clean(query(req).get('entity_id'));
    const offset = Number(query(req).get('offset') || 0);
    if (!Number.isInteger(offset) || offset < 0 || offset > 1000) throw new HttpError(400, 'Página inválida.', 'invalid_page');
    if (type && !['rfq','proposal','approval','decision','contract','task'].includes(type)) throw new HttpError(400, 'Objeto inválido.', 'invalid_object');
    const filter = type && id ? `&entity_type=eq.${type}&entity_id=eq.${requireUuid(id,'entity_id')}` : '';
    const rows = await rest(token, `fin_events?select=id,entity_type,entity_id,event_type,happened_at,metadata&organization_id=eq.${organization.id}${filter}&order=happened_at.desc&limit=50&offset=${offset}`);
    return json(res, 200, { ok: true, rows }, headers);
  }

  throw new HttpError(404, 'Recurso financeiro não encontrado.', 'finance_route_not_found');
}

/**
 * Janela em que a empresa precisa decidir sobre renovação ou repricing.
 * days_to_end é a diferença entre datas de calendário UTC (DATE no banco),
 * não períodos de 24h a partir do instante da consulta. Zero no vencimento;
 * negativo depois dele. O fuso do navegador não altera o contrato da API.
 */
export function withRenewalWindow(contract) {
  const ends = Date.parse(`${contract.ends_on}T00:00:00Z`);
  if (!Number.isFinite(ends)) return { ...contract, review_from: null, days_to_end: null };
  const notice = Number(contract.renewal_notice_days ?? 0);
  const reviewFrom = new Date(ends - notice * 86400000).toISOString().slice(0, 10);
  const today = Math.floor(Date.now() / 86400000) * 86400000;
  const days = (ends - today) / 86400000;
  return { ...contract, review_from: reviewFrom, days_to_end: days };
}

/**
 * Métricas operacionais do piloto, derivadas só da trilha de eventos.
 *
 * Toda linha é contagem ou diferença de tempo entre dois eventos que
 * aconteceram. Quando não houve tráfego, o valor é `null` — "sem dados" — e
 * nunca zero disfarçado de medição.
 */
export function pilotMetrics(events) {
  const list = Array.isArray(events) ? events : [];
  const count = (type) => list.filter((row) => row.event_type === type).length;
  const firstByEntity = (type) => {
    const map = new Map();
    for (const row of list) {
      if (row.event_type !== type) continue;
      const at = Date.parse(row.happened_at);
      if (!Number.isFinite(at)) continue;
      if (!map.has(row.entity_id) || at < map.get(row.entity_id)) map.set(row.entity_id, at);
    }
    return map;
  };
  const created = firstByEntity('rfq_created');
  const firstProposal = new Map();
  for (const row of list) {
    if (row.event_type !== 'proposal_submitted') continue;
    const at = Date.parse(row.happened_at);
    if (!Number.isFinite(at)) continue;
    if (!firstProposal.has(row.entity_id) || at < firstProposal.get(row.entity_id)) firstProposal.set(row.entity_id, at);
  }
  // `proposal_submitted` é registrado sobre a proposta, não sobre a RFQ, então
  // o tempo até a primeira resposta usa o primeiro envio de qualquer proposta
  // depois da criação da RFQ correspondente.
  const cycles = [];
  for (const [, createdAt] of created) {
    const candidates = [...firstProposal.values()].filter((at) => at >= createdAt);
    if (candidates.length) cycles.push((Math.min(...candidates) - createdAt) / 86400000);
  }
  const invited = count('provider_invited');
  const accepted = count('invite_accepted');
  const submitted = count('proposal_submitted');
  const rfqs = created.size;
  const average = (values) => (values.length
    ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10
    : null);
  return {
    organizations_onboarded: count('buyer_onboarded') + count('provider_onboarded'),
    rfqs_created: rfqs,
    rfqs_opened: count('rfq_open'),
    invites_sent: invited,
    invites_opened: count('invite_opened'),
    invites_accepted: accepted,
    invite_acceptance_rate: invited ? Math.round((accepted / invited) * 100) / 100 : null,
    proposals_submitted: submitted,
    proposals_revised: count('proposal_revised'),
    proposals_per_rfq: rfqs ? Math.round((submitted / rfqs) * 100) / 100 : null,
    response_rate: invited ? Math.round((submitted / invited) * 100) / 100 : null,
    days_to_first_proposal: average(cycles),
    comparisons_viewed: count('comparison_viewed'),
    weights_applied: count('weights_applied'),
    decisions_recorded: count('decision_recorded'),
    contracts_registered: count('contract_registered'),
    renewal_tasks_created: count('contract_registered'),
    terms_accepted: count('terms_accepted'),
    note: 'Métricas operacionais deste piloto, contadas a partir da trilha de eventos. Não são benchmark de mercado e não comparam com nenhuma outra empresa.'
  };
}

/**
 * Números do painel. Todos são contagens ou somas de valores efetivamente
 * declarados. Nenhuma "economia gerada" é estimada: sem metodologia explícita,
 * o campo simplesmente não existe.
 */
export function summarize({ rfqs = [], contracts = [], decisions = [], providers = [], proposals = [] }) {
  const open = rfqs.filter((row) => ['open', 'collecting'].includes(row.status));
  const comparing = rfqs.filter((row) => row.status === 'comparing');
  const activeContracts = contracts.filter((row) => ['active', 'renewing'].includes(row.status)).map(withRenewalWindow);
  const today = new Date().toISOString().slice(0, 10);
  const requestedCredit = rfqs
    .filter((row) => row.product === 'credit')
    .reduce((total, row) => total + (Number(safeObject(row.demand).amount) || 0), 0);
  const awaitingResponse = open.filter((row) => !(row.proposals || []).length).length;
  return {
    rfqs_open: open.length,
    rfqs_comparing: comparing.length,
    rfqs_total: rfqs.length,
    rfqs_awaiting_first_proposal: awaitingResponse,
    proposals_total: proposals.length || rfqs.reduce((total, row) => total + (row.proposals?.length || 0), 0),
    decisions_total: decisions.length,
    contracts_active: activeContracts.length,
    contracts_expiring: activeContracts.filter((row) => row.review_from && row.review_from <= today).length,
    repricing_opportunities: activeContracts.filter((row) => row.product === 'acquiring' && row.review_from && row.review_from <= today).length,
    providers_active: providers.filter((row) => row.status === 'active').length,
    requested_credit_amount: Math.round(requestedCredit * 100) / 100,
    savings: null,
    savings_note: 'Economia só é exibida quando houver metodologia explícita e dados comparáveis; nesta fase o Arandu não estima economia.'
  };
}

/**
 * Filtros da carteira paginada (#FOS8). Tudo validado: parâmetro desconhecido
 * ou fora do domínio é 400 (nunca filtro ignorado em silêncio). O escopo por
 * organização vem do servidor; RLS do chamador continua valendo.
 */
const CONTRACT_PAGE_KEYS = new Set(['organization_id', 'paged', 'limit', 'after', 'provider_id', 'product', 'status', 'owner', 'legal_entity_id', 'q']);
export function contractPageQuery(q, organizationId) {
  const bad = () => { throw new HttpError(400, 'Filtro de contratos inválido.', 'invalid_query'); };
  for (const key of q.keys()) if (!CONTRACT_PAGE_KEYS.has(key)) bad();
  const limit = q.has('limit') ? Number(q.get('limit')) : 100;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) bad();
  let filter = `organization_id=eq.${organizationId}`;
  if (q.get('after')) filter += `&id=gt.${requireUuid(q.get('after'), 'after')}`;
  if (q.get('provider_id')) filter += `&provider_id=eq.${requireUuid(q.get('provider_id'), 'provider_id')}`;
  if (q.get('legal_entity_id')) filter += `&legal_entity_id=eq.${requireUuid(q.get('legal_entity_id'), 'legal_entity_id')}`;
  if (q.get('product')) { if (!/^[a-z_]{2,40}$/.test(q.get('product'))) bad(); filter += `&product=eq.${q.get('product')}`; }
  if (q.get('status')) {
    const map = { live: 'in.(active,renewing)', active: 'eq.active', renewing: 'eq.renewing', ended: 'not.in.(active,renewing)' };
    if (!map[q.get('status')]) bad();
    filter += `&status=${map[q.get('status')]}`;
  }
  if (q.get('owner')) filter += q.get('owner') === 'none' ? '&owner_id=is.null' : `&owner_id=eq.${requireUuid(q.get('owner'), 'owner')}`;
  if (q.get('q')) {
    const term = q.get('q').trim();
    // Só letras, números, espaço e pontuação simples: sem curingas nem operadores PostgREST.
    if (!/^[\p{L}\p{N} .\-/]{2,80}$/u.test(term)) bad();
    filter += `&title=ilike.*${encodeURIComponent(term)}*`;
  }
  return { filter, limit };
}

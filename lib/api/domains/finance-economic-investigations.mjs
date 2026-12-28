import { createHash } from 'node:crypto';
import { compareDivergenceFollowUp, CURRENT_KNOWLEDGE } from '../../finance/economic-divergence-followup.mjs';
import { recordedPaymentsMethodology } from '../../finance/realized-payments.mjs';
import { competenceStart, paidAfterCutoffCount } from '../../finance/divergence-evidence.mjs';
import { compactRealizedPayments } from '../../finance/economic-agent.mjs';
import { HttpError, json, readBody } from '../../api-core.mjs';
import { buildDecisionBriefing, buildInvestigationReport } from '../../finance/economic-investigation-report.mjs';
import { investigationProgress, newerInvestigation, recutTitle } from '../../finance/investigation-list.mjs';
import { brl } from '../../finance/economic-impact-copy.mjs';
import { compareInvestigationSteps } from '../../finance/economic-investigation-comparison.mjs';
import { gapText, originLines } from '../../finance/economic-investigation-copy.mjs';
import { readableText } from '../../finance/tool-labels.mjs';
import { ownGaps } from '../../finance/group-level-debt.mjs';
import { adminSupabaseRpc, hasSupabaseAccess } from '../../supabase.mjs';
import { requireUuid, query, rest, rpc, upstream, memberOrganization } from './finance-core.mjs';
import { facilityIds, scopeAccess, scopeFrom } from './finance-economic-twin.mjs';
import { pagedRows } from './finance-paged-rows.mjs';
import { todayUtc } from '../../finance/economic-twin.mjs';
import { EVENT_OBJECTIVE, investigationTitle } from '../../finance/economic-event-copy.mjs';
import { safeErrorEvent } from '../../observability.mjs';
import { eventInvestigations, eventRequestKeys, readEconomicEvents } from './finance-economic-events.mjs';
import { declaredContext, economicAgentTools, impactBody, impactSignature, shapedImpactSignature } from './finance-economic-agent.mjs';
import { proposeFromIndicator, proposeFromReading, proposeDivergence } from './finance-economic-missions.mjs';
import { MISSION_SOURCE_TOOLS } from '../../finance/mission-origins.mjs';

// Investigações econômicas persistentes (ARA-31). Uma investigação guarda objetivo, entidade, data de
// corte e premissas declaradas; cada etapa guarda a ferramenta determinística executada, os parâmetros,
// a cobertura, as lacunas, as metodologias, as fontes e o resultado estruturado, com hash calculado no banco.
//
// Autoridade: a organização, a entidade, o corte e as premissas vêm da linha da investigação (lida com o
// JWT da pessoa, sob RLS), nunca do cliente nem de um modelo. A ferramenta sai de um catálogo fechado e os
// parâmetros passam pelo esquema da própria ferramenta. O servidor executa o motor com o JWT da pessoa e
// grava, com service_role, uma atestação curta e de uso único do que calculou; a pessoa consome a atestação
// com o próprio JWT (papel, entidade, versão e estado verificados no banco). Uma chamada direta ao PostgREST
// não consegue inventar resultado. Investigação não autoriza operação: prepara, no máximo, uma ação que a
// pessoa confirma pelo endpoint da missão, que recalcula tudo e ainda exige aprovação humana.
//
// GET  /api/finance/economic-investigations?organization_id&legal_entity_id            lista da entidade
// GET  /api/finance/economic-investigations?organization_id&investigation_id[&format=markdown]
// POST /api/finance/economic-investigations/create      { organization_id, legal_entity_id, objective_kind, title, as_of, premises, request_key, supersedes_id }
// POST /api/finance/economic-investigations/from-event  { organization_id, legal_entity_id, event_id, request_key } — cria ou recupera a investigação de um evento material
// POST /api/finance/economic-investigations/from-indicator { organization_id, legal_entity_id, event_id } — o mesmo para IPCA, dólar, Selic ou CDI lidos das capturas
// POST /api/finance/economic-investigations/steps       { organization_id, investigation_id, version, tool, args }
// POST /api/finance/economic-investigations/premises    { organization_id, investigation_id, version, premises }
// POST /api/finance/economic-investigations/transition  { organization_id, investigation_id, version, action, reason }
// POST /api/finance/economic-investigations/verify      { organization_id, investigation_id, seq }

export const INVESTIGATION_COLUMNS = 'id,organization_id,legal_entity_id,objective_kind,title,as_of,state,version,premises,premises_version,supersedes_id,request_key,consolidation,created_by,created_at,updated_by,updated_at,paused_at,closed_by,closed_at,cancel_reason,origin_event_id,origin';
export const INVESTIGATION_LIST_COLUMNS = 'id,objective_kind,title,as_of,state,version,premises_version,supersedes_id,cancel_reason,created_at,updated_at,closed_at,origin_event_id';
export const STEP_COLUMNS = 'id,seq,tool,args,as_of,premises_version,premises_hash,status,error_code,coverage,coverage_gaps,methodologies,sources,result,result_hash,computed_at,executed_by,executed_at';
export const OBJECTIVE_KINDS = ['full_review', 'risk', 'scenario', 'concentration', 'refinancing', 'covenants', 'event', 'mission', 'inflation', 'costs', 'debt_service'];

/**
 * Catálogo fechado das etapas. `reads`: leitura determinística dos registros e das séries oficiais;
 * `scenarios`: hipóteses que a pessoa escreve nos parâmetros da etapa; `prepare`: prévia de ação, sem gravar.
 * Ficam fora a troca de entidade e as leituras genéricas de registros do Copilot.
 */
export const INVESTIGATION_TOOLS = Object.freeze({
  reads: ['plan_investigation', 'get_company_context', 'get_facilities', 'get_di_exposures', 'get_debt_concentration', 'get_covenants', 'get_market_observation',
    'calculate_cdi_impact', 'get_financial_costs', 'get_realized_payments', 'get_financial_performance', 'get_payment_divergences', 'get_liquidity_commitments',
    'get_fx_exposures', 'get_capital_structure', 'get_projected_debt_service', 'get_debt_service_profile', 'get_ipca_exposures', 'list_material_events', 'list_economic_missions',
    'list_economic_events', 'trace_economic_impact', 'get_data_quality', 'compare_debt_records', 'get_debt_guarantees', 'get_operation_endings', 'reconcile_debt_balances', 'get_twin_changes', 'check_mission_estimate', 'get_covenant_status', 'list_credit_proposals'],
  scenarios: ['compare_cdi_scenarios', 'compare_ipca_scenarios', 'compare_multifactor_scenarios', 'compare_fx_scenarios', 'compare_covenant_ebitda', 'compare_refinancing_alternative', 'compare_debt_alternatives', 'project_liquidity_position', 'compare_proposal_debt_effect', 'compare_proposal_interest_coverage'],
  prepare: ['prepare_mission_proposal']
});
const ALLOWED_TOOLS = new Set([...INVESTIGATION_TOOLS.reads, ...INVESTIGATION_TOOLS.scenarios, ...INVESTIGATION_TOOLS.prepare]);

// Erro da ferramenta que significa ausência de dado (não falha): a etapa entra como "sem cobertura".
const NO_COVERAGE_ERRORS = new Set(['fx_rate_unavailable', 'no_calculable_channel', 'no_calculable_ipca_operation', 'no_ipca_exposure', 'no_observation_known_at_cutoff']);
const NO_COVERAGE = new Set(['none', 'none_registered', 'none_calculable', 'unavailable', 'historical_cutoff_not_provable']);
const CODE = /^[a-z][a-z0-9_]{2,59}$/;
const COVERAGE = /^[a-z][a-z0-9_]{1,59}$/;
const METHODOLOGY = /^[a-z0-9][a-z0-9._-]{1,79}$/i;
const RESULT_BUDGET = 100000;
const SOURCES_BUDGET = 12000;
const GAPS_BUDGET = 6000;

export const INVESTIGATION_ERRORS = [
  [/investigation event unavailable/i, 404, 'Evento não encontrado para esta entidade na sua conta.', 'investigation_event_not_found'],
  [/investigation event evidence invalid/i, 409, 'O registro do evento não tem a evidência necessária para abrir uma investigação. Peça a um operador para revisar o monitor.', 'investigation_event_evidence_invalid'],
  [/investigation origin immutable/i, 409, 'A origem de uma investigação não pode ser alterada.', 'investigation_origin_immutable'],
  [/investigation not found/i, 404, 'Investigação não encontrada ou fora do seu escopo.', 'investigation_not_found'],
  [/investigation version conflict/i, 409, 'A investigação mudou desde que você a abriu. Recarregue antes de continuar.', 'investigation_version_conflict'],
  [/investigation state conflict/i, 409, 'A investigação não está mais neste estado. Recarregue.', 'investigation_state_conflict'],
  [/investigation attestation invalid/i, 409, 'O resultado calculado expirou ou não vale mais para esta investigação. Execute a etapa de novo.', 'investigation_attestation_invalid'],
  [/investigation without results/i, 409, 'Consolide só depois de ao menos uma etapa com resultado.', 'investigation_without_results'],
  [/investigation step limit/i, 409, 'A investigação atingiu o limite de etapas. Consolide e abra uma nova.', 'investigation_step_limit'],
  [/investigation conflict/i, 409, 'Já existe uma investigação com esta chave e conteúdo diferente.', 'investigation_conflict'],
  [/invalid investigation step/i, 400, 'Etapa inválida.', 'invalid_investigation_step'],
  [/invalid investigation/i, 400, 'Dados da investigação inválidos.', 'invalid_investigation'],
  [/invalid legal entity/i, 400, 'Entidade inválida, arquivada ou fora do seu escopo.', 'invalid_legal_entity'],
  [/organization offboarding/i, 409, 'A organização está em encerramento: nada novo é registrado.', 'organization_offboarding'],
  [/forbidden/i, 403, 'Seu papel não permite esta ação na investigação.', 'investigation_forbidden']
];

async function investigationRpc(token, name, body) {
  try { return await upstream(rpc(token, name, body)); }
  catch (error) {
    const raw = String(error?.details?.message || error?.message || '');
    for (const [pattern, status, message, code] of INVESTIGATION_ERRORS) if (pattern.test(raw)) throw new HttpError(status, message, code);
    throw error;
  }
}

/** Atestação do servidor: sem a chave de serviço configurada nenhuma etapa é registrada. */
async function attestStep(body) {
  if (!hasSupabaseAccess('admin')) throw new HttpError(503, 'Registro de etapas indisponível neste ambiente.', 'investigation_attestation_unavailable');
  return requireUuid(await upstream(adminSupabaseRpc('fin_economic_investigation_attest_step', body)), 'attestation');
}

function onlyKeys(body, keys) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((key) => !keys.includes(key))) {
    throw new HttpError(400, 'Confira os campos da investigação.', 'invalid_investigation_request');
  }
}

const requireVersion = (value) => {
  if (!Number.isInteger(value) || value < 1) throw new HttpError(400, 'version: inteiro positivo.', 'invalid_investigation_version');
  return value;
};

export async function loadInvestigation(token, organizationId, investigationId) {
  const row = (await rest(token, `fin_economic_investigations?select=${INVESTIGATION_COLUMNS}&organization_id=eq.${organizationId}&id=eq.${investigationId}&limit=1`))?.[0];
  if (!row) throw new HttpError(404, 'Investigação não encontrada ou fora do seu escopo.', 'investigation_not_found');
  return row;
}

async function loadSteps(token, organizationId, investigationId) {
  const rows = await rest(token, `fin_economic_investigation_steps?select=${STEP_COLUMNS}&organization_id=eq.${organizationId}&investigation_id=eq.${investigationId}&order=seq.asc&limit=200`);
  if (!Array.isArray(rows)) throw new HttpError(502, 'Fonte indisponível. Tente novamente.', 'invalid_operational_response');
  return rows;
}

async function handleCompare(req, res, { token, headers }) {
  const body = await readBody(req);
  onlyKeys(body, ['organization_id', 'reference_id', 'reference_version', 'reference_seq', 'compared_id', 'compared_version', 'compared_seq']);
  const org = await memberOrganization(token, body.organization_id, ['BUYER']);
  return json(res, 200, { ok: true, comparison: await verifiedComparison(token, org, body) }, headers);
}

/**
 * Comparação verificada no servidor (rota de comparação e Briefing de decisão): lê as duas etapas sob o JWT da
 * pessoa, confere versão, estado, hash do resultado e das premissas, e recalcula. Nenhum valor vem do cliente.
 */
async function verifiedComparison(token, org, body) {
  const sides = await Promise.all(['reference', 'compared'].map(async (side) => {
    const id = requireUuid(body[`${side}_id`], `${side}_id`).toLowerCase();
    const version = requireVersion(body[`${side}_version`]);
    const seq = body[`${side}_seq`];
    if (!Number.isInteger(seq) || seq < 1) throw new HttpError(400, 'Etapa inválida.', 'invalid_investigation_step');
    const investigation = await loadInvestigation(token, org.id, id);
    if (investigation.version !== version) throw new HttpError(409, 'A investigação mudou. Recarregue.', 'investigation_version_conflict');
    if (!['open', 'paused', 'consolidated'].includes(investigation.state)) throw new HttpError(409, 'Investigação cancelada não pode ser comparada.', 'investigation_state_conflict');
    const step = (await loadSteps(token, org.id, id)).find((s) => s.seq === seq);
    if (!step) throw new HttpError(404, 'Etapa não encontrada.', 'investigation_step_not_found');
    const hash = await upstream(rpc(token, 'fin_economic_investigation_hash', { p_value: step.result }));
    if (hash !== step.result_hash) throw new HttpError(409, 'A evidência gravada não confere.', 'step_evidence_tampered');
    if (step.premises_version === investigation.premises_version) {
      const premisesHash = await upstream(rpc(token, 'fin_economic_investigation_hash', { p_value: investigation.premises }));
      if (premisesHash !== step.premises_hash) throw new HttpError(409, 'As premissas gravadas não conferem com a etapa.', 'step_premises_mismatch');
    }
    return { investigation, step };
  }));
  if (sides[0].investigation.legal_entity_id !== sides[1].investigation.legal_entity_id) throw new HttpError(403, 'As investigações pertencem a entidades diferentes.', 'investigation_scope_mismatch');
  for (const side of sides) {
    const current = await loadInvestigation(token, org.id, side.investigation.id);
    if (current.version !== side.investigation.version || current.state !== side.investigation.state) throw new HttpError(409, 'A investigação mudou. Recarregue.', 'investigation_version_conflict');
  }
  return compareInvestigationSteps(...sides);
}

export async function entityLabel(token, row) {
  const rows = await rest(token, `fin_legal_entities?select=legal_name,short_name&organization_id=eq.${row.organization_id}&id=eq.${row.legal_entity_id}&limit=1`);
  return rows?.[0]?.short_name || rows?.[0]?.legal_name || 'Entidade selecionada';
}

// Nos parâmetros o ponto é sempre decimal; no texto de uma pessoa, "5.125" é cinco mil cento e vinte e cinco. Cada número vai
// também com vírgula, para uma taxa com três casas não ser lida como milhar e recusada.
const decimalComma = (_key, value) => (typeof value === 'number' || typeof value === 'string' && /^-?\d+\.\d+$/.test(value) ? String(value).replace('.', ',') : value);
const writtenArgs = (input) => [JSON.stringify(input), JSON.stringify(input, decimalComma)];

/**
 * Executa uma ferramenta do catálogo no escopo da linha. Parâmetros validados pelo esquema da ferramenta.
 * `recorded`: etapa gravada que está sendo reproduzida ou acompanhada. A comparação de pagamentos usa a versão com que ela foi gravada,
 * senão toda etapa anterior passaria por "não reproduzida" sem que nenhum registro tivesse mudado.
 */
export async function runInvestigationTool({ token, investigation, label, tool, args, fetchSgs = fetch, now = () => new Date(), recordsKnownUntil = null, recorded = null }) {
  if (typeof tool !== 'string' || !ALLOWED_TOOLS.has(tool)) throw new HttpError(400, 'Ferramenta fora do catálogo das investigações.', 'invalid_investigation_tool');
  const input = args ?? {};
  if (typeof input !== 'object' || Array.isArray(input) || JSON.stringify(input).length > 1800) throw new HttpError(400, 'Parâmetros da etapa inválidos.', 'invalid_investigation_args');
  const tools = economicAgentTools({
    token, organizationId: investigation.organization_id, entityId: String(investigation.legal_entity_id).toLowerCase(), entityLabel: label,
    asOf: investigation.as_of, declared: declaredContext(investigation.premises ?? {}), fetchSgs, now, recordsKnownUntil,
    ...(recorded ? { paymentsMethodology: recordedPaymentsMethodology([recorded.result?.data?.methodology, ...(recorded.methodologies ?? [])]) } : {}),
    // Hipóteses de cenário só valem se escritas pela pessoa: aqui, nos próprios parâmetros que ela enviou.
    userTexts: writtenArgs(input)
  });
  const definition = tools[tool];
  if (tool === 'plan_investigation') {
    const { cdi_scenarios: scenarios, ...planArgs } = input;
    const checked = definition.schema.validate(planArgs);
    if (!checked?.success || (scenarios !== undefined && planArgs.goal !== investigation.objective_kind)) {
      throw new HttpError(400, 'Objetivo do plano incompatível com a investigação.', 'invalid_investigation_args');
    }
    if (scenarios !== undefined && !tools.compare_cdi_scenarios.schema.validate({ scenarios })?.success) {
      throw new HttpError(400, 'Cenários de CDI inválidos.', 'invalid_investigation_args');
    }
    const result = await definition.execute(checked.value ?? planArgs);
    // O perfil de principal é a evidência de origem da leitura de compromissos.
    // Ambos usam o horizonte padrão de 12 meses, sem assumir parâmetros pessoais.
    if (planArgs.goal === 'debt_service') {
      const profile = result.data.steps.find((step) => step.tool === 'get_debt_service_profile');
      const commitments = result.data.steps.find((step) => step.tool === 'get_liquidity_commitments');
      profile.args = {};
      commitments.depends_on = [...commitments.depends_on, { tool: profile.tool, args: profile.args }];
    }
    const cdi = result.data.steps.find((step) => step.tool === 'compare_cdi_scenarios');
    if (!cdi && scenarios !== undefined) throw new HttpError(400, 'O objetivo não inclui cenários de CDI.', 'invalid_investigation_args');
    if (cdi) {
      if (scenarios === undefined) {
        cdi.hypothesis_pending = true;
        if (cdi.status === 'available') {
          cdi.status = 'needs_input';
          cdi.needs_input = ['choques ou níveis de CDI declarados'];
          result.blocks[0].rows[cdi.n - 1].status = 'Aguarda hipóteses de CDI';
        }
      } else {
        cdi.args = { scenarios };
      }
    }
    return result;
  }
  const checked = definition.schema.validate(input);
  if (!checked?.success) throw new HttpError(400, 'Parâmetros da etapa inválidos para esta ferramenta.', 'invalid_investigation_args');
  return definition.execute(checked.value ?? input);
}

const fits = (value, budget) => JSON.stringify(value).length <= budget;

/** Normaliza a saída da ferramenta no formato gravado. Nada aqui calcula valor: só classifica e limita tamanho. */
export function stepPayload(outcome, { tool, legacyOmission = false } = {}) {
  const raw = outcome && typeof outcome === 'object' ? outcome : {};
  const errorCode = raw.error ? (typeof raw.error === 'string' && CODE.test(raw.error) ? raw.error : 'tool_error') : null;
  let coverage = typeof raw.coverage === 'string' && COVERAGE.test(raw.coverage) ? raw.coverage : null;
  let status = 'ok';
  let error_code = null;
  if (errorCode && NO_COVERAGE_ERRORS.has(errorCode)) { status = 'no_coverage'; coverage = errorCode; }
  else if (errorCode) { status = 'error'; error_code = errorCode; }
  else if (coverage && NO_COVERAGE.has(coverage)) status = 'no_coverage';
  const coverage_gaps = [];
  for (const gap of Array.isArray(raw.coverage_gaps) ? raw.coverage_gaps : []) {
    if (typeof gap !== 'string' || !gap.trim()) continue;
    const next = [...coverage_gaps, gap.slice(0, 400)];
    if (!fits(next, GAPS_BUDGET)) break;
    coverage_gaps.push(gap.slice(0, 400));
  }
  const sources = [];
  for (const s of Array.isArray(raw.sources) ? raw.sources : []) {
    if (!s || typeof s !== 'object') continue;
    const item = Object.fromEntries(['source_id', 'label', 'basis', 'href', 'methodology', 'collected_at', 'status'].filter((k) => s[k] !== undefined && s[k] !== null).map((k) => [k, typeof s[k] === 'string' ? s[k].slice(0, 300) : s[k]]));
    if (!fits([...sources, item], SOURCES_BUDGET)) { coverage_gaps.push('lista de fontes resumida por tamanho'); break; }
    sources.push(item);
  }
  const methodologies = [...new Set([raw.data?.methodology, ...sources.map((s) => s.methodology)].filter((m) => typeof m === 'string' && METHODOLOGY.test(m)))].sort().slice(0, 12);
  let result = { data: raw.data ?? {}, blocks: Array.isArray(raw.blocks) ? raw.blocks : [], ...(raw.prepared_action ? { prepared_action: raw.prepared_action } : {}) };
  if (!fits(result, RESULT_BUDGET) && tool === 'get_realized_payments' && !legacyOmission) {
    const omitted = [];
    const compact = compactRealizedPayments(result.data, omitted);
    if (omitted.length) {
      const structured_hash = createHash('sha256').update(canonicalArgs(result.data)).digest('hex');
      const projected = { ...result, data: { ...compact, storage_view: { version: 1, omitted, structured_hash } } };
      if (fits(projected, RESULT_BUDGET)) {
        result = projected;
        coverage_gaps.push('linhas detalhadas excederam o limite de armazenamento; totais e contagens registrados');
      }
    }
  }
  if (!fits(result, RESULT_BUDGET)) {
    // O resultado estruturado completo não cabe: guarda a apresentação e declara a lacuna (nunca corta números no meio).
    result = { data: { omitted: 'size' }, blocks: result.blocks, ...(result.prepared_action ? { prepared_action: result.prepared_action } : {}) };
    coverage_gaps.push('resultado estruturado excede o limite de armazenamento; ficou registrada a apresentação');
    if (!fits(result, RESULT_BUDGET)) return { status: 'error', error_code: 'result_too_large', coverage, coverage_gaps, methodologies, sources, result: { data: {}, blocks: [] } };
  }
  return { status, error_code, coverage, coverage_gaps, methodologies, sources, result };
}

async function handleCreate(req, res, { token, headers }) {
  const body = await readBody(req);
  onlyKeys(body, ['organization_id', 'legal_entity_id', 'objective_kind', 'title', 'as_of', 'premises', 'request_key', 'supersedes_id']);
  const { org, entity } = await scopeAccess(token, new URLSearchParams({ organization_id: String(body.organization_id ?? ''), legal_entity_id: String(body.legal_entity_id ?? '') }));
  if (!OBJECTIVE_KINDS.includes(body.objective_kind)) throw new HttpError(400, 'Objetivo da investigação desconhecido.', 'invalid_investigation_objective');
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (title.length < 3 || title.length > 160 || /[<>]/.test(title)) throw new HttpError(400, 'Título: de 3 a 160 caracteres, sem < ou >.', 'invalid_investigation_title');
  const asOf = scopeFrom(new URLSearchParams(body.as_of ? { as_of: String(body.as_of) } : {}));
  const premises = declaredContext(body.premises ?? {});
  if (JSON.stringify(premises).length > 7000) throw new HttpError(400, 'Premissas grandes demais para uma investigação.', 'invalid_declared');
  const input = { objective_kind: body.objective_kind, title: body.supersedes_id ? recutTitle(title, asOf) : title, as_of: asOf, premises, request_key: requireUuid(body.request_key, 'request_key').toLowerCase(),
    ...(body.supersedes_id ? { supersedes_id: requireUuid(body.supersedes_id, 'supersedes_id').toLowerCase() } : {}) };
  const created = await investigationRpc(token, 'fin_economic_investigation_create', { p_org: org, p_entity: entity, p_input: input });
  const investigation = await loadInvestigation(token, org, requireUuid(created?.id, 'investigation_id'));
  return json(res, created?.reused ? 200 : 201, { ok: true, created: !created?.reused, reused: Boolean(created?.reused), investigation }, headers);
}

// Investigação a partir de um evento econômico. O cliente só aponta o evento; o banco resolve e valida a identidade
// (organização, entidade, tipo, evidência) sob o papel de quem pede, grava a origem imutável e garante uma única
// investigação ativa por evento. Repetir o pedido recupera a mesma. Nada aqui cria missão, tarefa ou operação.
async function handleFromEvent(req, res, { token, headers }) {
  const body = await readBody(req);
  onlyKeys(body, ['organization_id', 'legal_entity_id', 'event_id', 'request_key']);
  const { org, entity } = await scopeAccess(token, new URLSearchParams({ organization_id: String(body.organization_id ?? ''), legal_entity_id: String(body.legal_entity_id ?? '') }));
  const eventId = requireUuid(body.event_id, 'event_id').toLowerCase();
  const linked = await investigationRpc(token, 'fin_economic_investigation_from_event', { p_org: org, p_entity: entity, p_event: eventId, p_request_key: requireUuid(body.request_key, 'request_key').toLowerCase() });
  if (!['created', 'existing'].includes(linked?.linked)) throw new HttpError(502, 'Fonte indisponível. Tente novamente.', 'invalid_operational_response');
  const investigation = await loadInvestigation(token, org, requireUuid(linked?.id, 'investigation_id'));
  // Defesa em profundidade: a investigação devolvida tem de ser deste evento e desta entidade.
  if (investigation.origin_event_id !== eventId || investigation.legal_entity_id !== entity) throw new HttpError(502, 'Fonte indisponível. Tente novamente.', 'invalid_operational_response');
  const created = linked.linked === 'created';
  return json(res, created ? 201 : 200, { ok: true, created, linked: linked.linked, investigation }, headers);
}

// Investigação a partir de um acontecimento lido das séries oficiais (IPCA, dólar, Selic, CDI). O cliente só aponta o acontecimento;
// o servidor relê as capturas, confere que ele ainda é o atual e escreve o título. A chave é derivada do acontecimento: quem
// pedir de novo volta à mesma investigação enquanto ela estiver em curso. Nada aqui cria missão, tarefa ou operação.
async function handleFromIndicator(req, res, { token, session, headers, fetchSgs }) {
  const body = await readBody(req);
  onlyKeys(body, ['organization_id', 'legal_entity_id', 'event_id']);
  const { org, entity } = await scopeAccess(token, new URLSearchParams({ organization_id: String(body.organization_id ?? ''), legal_entity_id: String(body.legal_entity_id ?? '') }));
  const [, kind] = /^(ipca|fx|selic|cdi):\d{4}-\d{2}(?:-\d{2})?$/.exec(String(body.event_id ?? '')) ?? [];
  if (!kind) throw new HttpError(400, 'Acontecimento inválido.', 'invalid_economic_event');
  const { events, investigations_read } = await readEconomicEvents(token, { org, entity, asOf: todayUtc(), kinds: [kind] });
  const [event] = events;
  if (event.id !== body.event_id) throw new HttpError(409, 'O indicador mudou desde a última leitura. Atualize a tela e confira de novo.', 'economic_event_changed');
  if (!event.exposure.direct.length && !event.exposure.related.length) throw new HttpError(422, 'Nenhuma operação ativa desta entidade depende deste indicador.', 'economic_event_without_exposure');
  if (!investigations_read) throw new HttpError(502, 'Fonte indisponível. Tente novamente.', 'invalid_operational_response');
  if (event.investigation?.active) return json(res, 200, { ok: true, created: false, linked: 'existing', investigation: await loadInvestigation(token, org, event.investigation.id) }, headers);
  const key = eventRequestKeys(org, entity, event.id)[event.investigation?.used ?? 0];
  if (!key) throw new HttpError(409, 'Este acontecimento já foi investigado várias vezes. Abra uma nova análise na página Investigações.', 'economic_event_exhausted');
  let created;
  try {
    created = await investigationRpc(token, 'fin_economic_investigation_create', { p_org: org, p_entity: entity,
      p_input: { objective_kind: EVENT_OBJECTIVE[kind], title: investigationTitle(event), as_of: todayUtc(), premises: declaredContext({}), request_key: key } });
  } catch (error) {
    // Pedido repetido ao mesmo tempo (duas abas): o banco aceita um só. Quem perdeu a corrida recebe a que ficou.
    const held = (await eventInvestigations(token, org, entity, [event]))?.get(event.id);
    if (!held?.active) throw error;
    created = { id: held.id, reused: true };
  }
  let investigation = await loadInvestigation(token, org, requireUuid(created?.id, 'investigation_id'));
  if (created?.reused) return json(res, 200, { ok: true, created: false, linked: 'existing', investigation }, headers);
  // A cadeia do acontecimento entra como primeira evidência. Se o registro falhar, a investigação continua valendo sem ela.
  let evidence = null;
  try {
    const recorded = await recordStep({ token, session, investigation, version: investigation.version, tool: 'trace_economic_impact', args: { indicator: kind }, fetchSgs });
    evidence = { seq: recorded.seq, status: recorded.payload.status };
    investigation = await loadInvestigation(token, org, investigation.id);
  } catch (error) { console.error(JSON.stringify(safeErrorEvent({ service: 'arandu-api', operation: 'economic-investigations/from-indicator', status: error?.status ?? 500, event: 'finance.event_evidence_failed', outcome: 'investigation_without_evidence', error }))); }
  return json(res, 201, { ok: true, created: true, linked: 'created', investigation, evidence }, headers);
}

/** Executa a ferramenta com o contexto da investigação, atesta o resultado e o registra. O banco revalida ator, versão e estado. */
async function recordStep({ token, session, investigation, version, tool, args, fetchSgs }) {
  const outcome = await runInvestigationTool({ token, investigation, label: await entityLabel(token, investigation), tool, args, fetchSgs });
  const payload = stepPayload(outcome, { tool });
  const attestation = await attestStep({ p_actor: session.user.id, p_investigation: investigation.id, p_version: version, p_tool: tool, p_args: args, p_payload: payload });
  const recorded = await investigationRpc(token, 'fin_economic_investigation_record_step', { p_attestation: attestation });
  return { payload, seq: recorded?.seq ?? null, version: recorded?.version ?? null, result_hash: recorded?.result_hash ?? null };
}

async function handleStep(req, res, { token, session, headers, fetchSgs, enforceRateLimit }) {
  const body = await readBody(req);
  onlyKeys(body, ['organization_id', 'investigation_id', 'version', 'tool', 'args']);
  const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
  const investigation = await loadInvestigation(token, organization.id, requireUuid(body.investigation_id, 'investigation_id').toLowerCase());
  const version = requireVersion(body.version);
  // Atalhos de leitura; o banco revalida tudo ao registrar.
  if (investigation.state !== 'open') throw new HttpError(409, 'A investigação não está aberta. Retome antes de executar etapas.', 'investigation_state_conflict');
  if (investigation.version !== version) throw new HttpError(409, 'A investigação mudou desde que você a abriu. Recarregue antes de continuar.', 'investigation_version_conflict');
  if (enforceRateLimit) {
    await enforceRateLimit(req, 'finance-economic-investigation-user', 60, 600000, session.user.id);
    await enforceRateLimit(req, 'finance-economic-investigation-organization', 240, 600000, organization.id);
  }
  const { payload, ...recorded } = await recordStep({ token, session, investigation, version, tool: body.tool, args: body.args ?? {}, fetchSgs });
  return json(res, 201, { ok: true, version: recorded.version, step: { seq: recorded.seq, tool: body.tool, status: payload.status, error_code: payload.error_code,
    coverage: payload.coverage, coverage_gaps: payload.coverage_gaps, methodologies: payload.methodologies, sources: payload.sources, result: payload.result, result_hash: recorded.result_hash } }, headers);
}

async function handlePremises(req, res, { token, headers }) {
  const body = await readBody(req);
  onlyKeys(body, ['organization_id', 'investigation_id', 'version', 'premises']);
  const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
  const premises = declaredContext(body.premises ?? {});
  if (JSON.stringify(premises).length > 7000) throw new HttpError(400, 'Premissas grandes demais para uma investigação.', 'invalid_declared');
  const changed = await investigationRpc(token, 'fin_economic_investigation_set_premises', {
    p_investigation: requireUuid(body.investigation_id, 'investigation_id').toLowerCase(), p_version: requireVersion(body.version), p_premises: premises
  });
  const investigation = await loadInvestigation(token, organization.id, requireUuid(changed?.id, 'investigation_id'));
  return json(res, 200, { ok: true, changed: Boolean(changed?.changed), investigation }, headers);
}

async function handleTransition(req, res, { token, headers }) {
  const body = await readBody(req);
  onlyKeys(body, ['organization_id', 'investigation_id', 'version', 'action', 'reason']);
  const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
  if (!['pause', 'resume', 'consolidate', 'cancel'].includes(body.action)) throw new HttpError(400, 'Ação desconhecida.', 'invalid_investigation_action');
  if (body.reason !== undefined && body.reason !== null && typeof body.reason !== 'string') throw new HttpError(400, 'reason: texto.', 'invalid_investigation_action');
  const moved = await investigationRpc(token, 'fin_economic_investigation_transition', {
    p_investigation: requireUuid(body.investigation_id, 'investigation_id').toLowerCase(), p_version: requireVersion(body.version), p_action: body.action,
    p_reason: typeof body.reason === 'string' ? body.reason.slice(0, 500) : null
  });
  const investigation = await loadInvestigation(token, organization.id, requireUuid(moved?.id, 'investigation_id'));
  return json(res, 200, { ok: true, investigation }, headers);
}

/**
 * Reprodução histórica: reexecuta a etapa com os mesmos parâmetros, corte e premissas, sem gravar, e compara o
 * hash calculado pelo banco. Premissas diferentes não são reprodução: é uma nova etapa (mudança de premissa).
 */
// Reprodução compara o CONTEÚDO econômico: o instante da coleta (`collected_at`) muda a cada busca da mesma
// série e não é observação nem cálculo. Valores, datas de referência, cobertura e metodologia continuam comparados.
export function withoutRetrievalTimes(value) {
  if (Array.isArray(value)) return value.map(withoutRetrievalTimes);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'collected_at').map(([key, v]) => [key, withoutRetrievalTimes(v)]));
}
export const reproductionHash = (token, result) => upstream(rpc(token, 'fin_economic_investigation_hash', { p_value: withoutRetrievalTimes(result) }));

async function handleVerify(req, res, { token, headers, fetchSgs, session, enforceRateLimit }) {
  const body = await readBody(req);
  onlyKeys(body, ['organization_id', 'investigation_id', 'seq']);
  const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
  const investigation = await loadInvestigation(token, organization.id, requireUuid(body.investigation_id, 'investigation_id').toLowerCase());
  if (!Number.isInteger(body.seq) || body.seq < 1) throw new HttpError(400, 'seq: inteiro positivo.', 'invalid_investigation_step');
  const step = (await rest(token, `fin_economic_investigation_steps?select=${STEP_COLUMNS}&organization_id=eq.${organization.id}&investigation_id=eq.${investigation.id}&seq=eq.${body.seq}&limit=1`))?.[0];
  if (!step) throw new HttpError(404, 'Etapa não encontrada.', 'investigation_step_not_found');
  if (enforceRateLimit) await enforceRateLimit(req, 'finance-economic-investigation-user', 60, 600000, session.user.id);
  const premisesHash = await upstream(rpc(token, 'fin_economic_investigation_hash', { p_value: investigation.premises }));
  const base = { ok: true, seq: step.seq, tool: step.tool, as_of: step.as_of, recorded_hash: step.result_hash, executed_at: step.executed_at };
  if (premisesHash !== step.premises_hash) {
    return json(res, 200, { ...base, outcome: 'premises_changed', note: 'As premissas atuais diferem das usadas na etapa. Reexecutar agora seria uma nova etapa sob outras premissas, não uma reprodução.' }, headers);
  }
  const outcome = await runInvestigationTool({ token, investigation, label: await entityLabel(token, investigation), tool: step.tool, args: step.args, fetchSgs, recorded: step });
  const payload = stepPayload(outcome, { tool: step.tool, legacyOmission: step.result?.data?.omitted === 'size' });
  const currentHash = await upstream(rpc(token, 'fin_economic_investigation_hash', { p_value: payload.result }));
  const reproduced = currentHash === step.result_hash || (await reproductionHash(token, payload.result)) === (await reproductionHash(token, step.result));
  return json(res, 200, { ...base, outcome: reproduced ? 'reproduced' : 'diverged', current_hash: currentHash, current_status: payload.status,
    current: reproduced ? null : { coverage: payload.coverage, coverage_gaps: payload.coverage_gaps, methodologies: payload.methodologies, result: payload.result },
    note: reproduced ? 'Mesmo resultado com os mesmos parâmetros, corte e premissas.' : 'Resultado diferente com os mesmos parâmetros, corte e premissas: houve registro novo, revisão de fonte ou mudança de metodologia depois da etapa.' }, headers);
}

// ---------------------------------------------------------------- investigação → missão (ARA-43)
// Elegível para originar missão: o único efeito do catálogo (tarefa interna de revisão) nasce do choque no CDI, da cadeia de um
// acontecimento (dólar, IPCA ou CDI) ou das divergências de pagamento. Outras ferramentas não originam missão.
// A lista (MISSION_SOURCE_TOOLS) fica em mission-origins.mjs, a mesma que a tela usa para dizer por onde começar.
const INVESTIGATION_STATES_FOR_MISSION = new Set(['open', 'consolidated']);

/**
 * POST /api/finance/economic-investigations/propose-mission
 * { organization_id, investigation_id, investigation_version, seq, threshold_amount, threshold_source, confirm: true }
 * O servidor carrega investigação e etapa pelo JWT (RLS), confere estado, versão, premissas vigentes, cobertura e
 * ferramenta, REPRODUZ a etapa (mesmo hash do resultado gravado) e só então recalcula a leitura da missão com os
 * mesmos parâmetros e premissas. Hash, valor ou texto do cliente não valem. Propor não aprova nem executa nada.
 */
async function handleProposeFromInvestigation(req, res, { token, session, headers, fetchSgs, enforceRateLimit }) {
  const body = await readBody(req);
  const allowed = ['organization_id', 'investigation_id', 'investigation_version', 'seq', 'threshold_amount', 'threshold_source', 'confirm'];
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((k) => !allowed.includes(k))) {
    throw new HttpError(400, 'Campos não reconhecidos no pedido.', 'invalid_mission_origin');
  }
  if (body.confirm !== true) throw new HttpError(400, 'Confirme a preparação da proposta.', 'mission_origin_unconfirmed');
  if (!Number.isInteger(body.seq) || body.seq < 1 || !Number.isInteger(body.investigation_version)) {
    throw new HttpError(400, 'Informe a etapa e a versão da investigação exibidas.', 'invalid_mission_origin');
  }
  const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
  // Papel de proponente antes de qualquer recálculo (o banco confere de novo ao propor).
  const role = (await rest(token, `fin_members?select=role&organization_id=eq.${organization.id}&user_id=eq.${session.user.id}&limit=1`))?.[0]?.role;
  if (!['admin', 'finance_manager', 'analyst'].includes(role)) throw new HttpError(403, 'Seu papel não propõe missões.', 'forbidden');
  const investigation = await loadInvestigation(token, organization.id, requireUuid(body.investigation_id, 'investigation_id').toLowerCase());
  const org = organization.id;
  const entity = String(investigation.legal_entity_id).toLowerCase();
  const entityRows = await rest(token, `fin_legal_entities?select=id&organization_id=eq.${org}&id=eq.${entity}&limit=1`);
  if (!entityRows?.length) throw new HttpError(404, 'Entidade indisponível para esta conta.', 'entity_not_found');
  if (!INVESTIGATION_STATES_FOR_MISSION.has(investigation.state)) {
    throw new HttpError(409, 'Investigação cancelada ou interrompida não origina missão.', 'investigation_not_eligible');
  }
  if (investigation.version !== body.investigation_version) {
    throw new HttpError(409, 'A investigação mudou depois de exibida. Recarregue antes de preparar a proposta.', 'investigation_version_conflict');
  }
  const step = (await rest(token, `fin_economic_investigation_steps?select=${STEP_COLUMNS}&organization_id=eq.${org}&investigation_id=eq.${investigation.id}&seq=eq.${body.seq}&limit=1`))?.[0];
  if (!step) throw new HttpError(404, 'Etapa não encontrada nesta investigação.', 'investigation_step_not_found');
  if (!MISSION_SOURCE_TOOLS.includes(step.tool)) throw new HttpError(409, 'Esta etapa não é uma fonte elegível para missão econômica.', 'step_not_eligible');
  if (step.status !== 'ok') throw new HttpError(409, 'Etapa sem resultado (sem cobertura ou com erro) não origina missão.', 'step_without_result');
  if (step.premises_version !== investigation.premises_version) throw new HttpError(409, 'A etapa usou premissas de uma versão anterior. Execute-a de novo com as premissas vigentes.', 'step_premises_outdated');
  const premisesHash = await upstream(rpc(token, 'fin_economic_investigation_hash', { p_value: investigation.premises }));
  if (premisesHash !== step.premises_hash) throw new HttpError(409, 'As premissas registradas na etapa diferem das vigentes.', 'step_premises_outdated');
  // O resultado gravado tem de bater com o próprio hash atestado: resultado alterado depois da gravação não vale.
  const storedHash = await upstream(rpc(token, 'fin_economic_investigation_hash', { p_value: step.result }));
  if (storedHash !== step.result_hash) throw new HttpError(409, 'O resultado gravado na etapa não confere com o hash atestado.', 'step_evidence_tampered');
  if (enforceRateLimit) await enforceRateLimit(req, 'finance-economic-investigation-user', 60, 600000, session.user.id);
  // Reprodução: mesma ferramenta, mesmos parâmetros, corte e premissas, recalculada agora no servidor.
  const outcome = await runInvestigationTool({ token, investigation, label: await entityLabel(token, investigation), tool: step.tool, args: step.args, fetchSgs, recorded: step });
  const payload = stepPayload(outcome);
  const currentHash = await reproductionHash(token, payload.result);
  if (payload.status !== 'ok' || currentHash !== (await reproductionHash(token, step.result))) {
    throw new HttpError(409, 'A etapa não se reproduz com os dados atuais (registro novo, revisão de fonte ou resultado gravado alterado). Execute-a de novo antes de propor.', 'step_not_reproduced');
  }
  if (step.tool === 'get_payment_divergences') {
    const again = await loadInvestigation(token, org, investigation.id);
    if (again.version !== investigation.version || !INVESTIGATION_STATES_FOR_MISSION.has(again.state)) {
      throw new HttpError(409, 'A investigação mudou durante a preparação.', 'investigation_version_conflict');
    }
    return proposeDivergence(res, { token, session, headers, org, entity, investigation, step, payload, body, currentHash });
  }
  // Investigação alterada (premissas, cancelamento, versão) durante a reprodução: a proveniência deixaria de valer.
  const stillValid = async () => {
    const again = await loadInvestigation(token, org, investigation.id);
    if (again.version !== investigation.version || !INVESTIGATION_STATES_FOR_MISSION.has(again.state) || again.premises_version !== investigation.premises_version) {
      throw new HttpError(409, 'A investigação mudou durante a preparação da proposta. Recarregue e confirme de novo.', 'investigation_version_conflict');
    }
  };
  const link = {
    id: investigation.id, objective_kind: investigation.objective_kind, title: investigation.title, state: investigation.state,
    version: investigation.version, as_of: investigation.as_of, premises_version: investigation.premises_version, premises_hash: step.premises_hash,
    step_seq: step.seq, step_id: step.id, tool: step.tool, args: step.args ?? {}, result_hash: step.result_hash, computed_at: step.computed_at,
    coverage: step.coverage ?? null, coverage_gaps: step.coverage_gaps ?? [], methodologies: step.methodologies ?? [],
    sources: (step.sources ?? []).slice(0, 8).map((s) => ({ label: s.label ?? null, basis: s.basis ?? null, methodology: s.methodology ?? null })),
    reproduced: true, reproduction_hash: currentHash, reproduction_basis: 'resultado sem instantes de coleta (collected_at)',
    eligibility: `${step.tool} com resultado, premissas vigentes e reprodução idêntica no servidor`,
    confirmed_by: session.user.id
  };
  if (step.tool === 'trace_economic_impact') return proposeFromIndicator(res, { token, session, headers, org, entity, investigation, step, payload, body, link, stillValid });
  const inputs = { as_of: investigation.as_of, ...impactBody(declaredContext(investigation.premises ?? {}), step.args?.shock_pp) };
  const expected = shapedImpactSignature(step.result?.data);
  return proposeFromReading(res, { token, session, headers, fetchSgs, org, entity, asOf: investigation.as_of, inputs, body,
    trigger: `Proposta confirmada pela pessoa a partir da investigação (etapa ${step.seq}); sem criação automática`, investigation: link,
    verifyReading: async (reading) => {
      // A leitura da missão é outra busca da fonte: tem de dar a mesma janela, taxas e diferença que a etapa reproduzida.
      if (impactSignature(reading) !== expected) throw new HttpError(409, 'A fonte econômica mudou entre a reprodução da etapa e o cálculo da proposta. Tente de novo.', 'mission_reading_diverged');
      await stillValid();
    } });
}

/** Recarrega a evidência autorizada e reproduz a etapa antes de criar o efeito. */
export async function loadDivergenceForExecution(token, org, mission, fetchSgs) {
  const inputs = mission.inputs;
  const investigation = await loadInvestigation(token, org, requireUuid(inputs?.investigation_id, 'investigation_id'));
  if (investigation.legal_entity_id !== mission.legal_entity_id || investigation.as_of !== mission.as_of
    || investigation.version !== inputs.investigation_version || investigation.premises_version !== inputs.premises_version
    || !INVESTIGATION_STATES_FOR_MISSION.has(investigation.state)) {
    throw new HttpError(409, 'Investigação alterada ou fora do escopo.', 'investigation_version_conflict');
  }
  const step = (await rest(token, `fin_economic_investigation_steps?select=${STEP_COLUMNS}&organization_id=eq.${org}&investigation_id=eq.${investigation.id}&seq=eq.${inputs.step_seq}&limit=1`))?.[0];
  if (!step || step.tool !== 'get_payment_divergences' || step.status !== 'ok'
    || step.premises_version !== investigation.premises_version
    || step.premises_hash !== await upstream(rpc(token, 'fin_economic_investigation_hash', { p_value: investigation.premises }))
    || step.result_hash !== mission.origin?.investigation?.result_hash
    || await upstream(rpc(token, 'fin_economic_investigation_hash', { p_value: step.result })) !== step.result_hash) {
    throw new HttpError(409, 'Evidência da investigação indisponível ou alterada.', 'step_evidence_tampered');
  }
  const outcome = await runInvestigationTool({ token, investigation, label: await entityLabel(token, investigation), tool: step.tool, args: step.args, fetchSgs, recorded: step });
  const payload = stepPayload(outcome, { tool: step.tool });
  if (payload.status !== 'ok' || await reproductionHash(token, payload.result) !== await reproductionHash(token, step.result)) {
    throw new HttpError(409, 'A evidência econômica mudou.', 'step_not_reproduced');
  }
  return payload;
}

const LATE_PAYMENT_LIMIT = 900;
/**
 * Acompanhamento de uma missão de divergência concluída: recupera a evidência original atestada, relê a MESMA ferramenta
 * no MESMO corte e com os mesmos parâmetros sobre os registros de hoje, e compara de forma determinística. O corte prende a
 * competência e a data do pagamento; o que foi registrado ou corrigido depois dele entra, senão a revisão nunca veria a correção. Só leitura,
 * sob o JWT da pessoa: o isolamento por organização e entidade vem do RLS e das conferências abaixo.
 * Qualquer falha de escopo, identidade, hash ou cobertura vira "comparação impossível"; nunca "resolvida".
 */
export async function loadDivergenceFollowUp(token, org, mission, { fetchSgs = fetch } = {}) {
  const origin = mission?.origin?.investigation;
  if (!origin?.id || !Number.isInteger(origin.step_seq) || typeof origin.result_hash !== 'string') return { ok: false, reason: 'origin_missing' };
  const investigation = await loadInvestigation(token, org, requireUuid(origin.id, 'investigation_id'));
  if (investigation.legal_entity_id !== mission.legal_entity_id || investigation.as_of !== mission.as_of) return { ok: false, reason: 'scope_mismatch' };
  const step = (await rest(token, `fin_economic_investigation_steps?select=${STEP_COLUMNS}&organization_id=eq.${org}&investigation_id=eq.${investigation.id}&seq=eq.${origin.step_seq}&limit=1`))?.[0];
  if (!step || step.tool !== 'get_payment_divergences' || step.status !== 'ok' || step.result_hash !== origin.result_hash) return { ok: false, reason: 'evidence_unavailable' };
  // A evidência original só vale se ainda confere com o hash atestado: resultado alterado depois da gravação não serve de base.
  if (await upstream(rpc(token, 'fin_economic_investigation_hash', { p_value: step.result })) !== step.result_hash) return { ok: false, reason: 'evidence_tampered' };
  const months = step.args?.months ?? 12, asOf = investigation.as_of;
  const [outcome, late] = await Promise.all([
    entityLabel(token, investigation).then((label) => runInvestigationTool({ token, investigation, label, tool: step.tool, args: step.args, fetchSgs, recorded: step, recordsKnownUntil: new Date().toISOString() })),
    facilityIds(token, { org, entity: investigation.legal_entity_id }).then((facilities) => pagedRows(token, `fin_facility_payments?select=id,entry_kind,reverses_payment_id,competence,paid_on,verification_status&organization_id=eq.${org}&competence=gte.${competenceStart(asOf, months)}&competence=lte.${asOf}&or=(paid_on.gt.${asOf},entry_kind.eq.reversal)&order=id.asc&limit=${LATE_PAYMENT_LIMIT + 1}`, LATE_PAYMENT_LIMIT + 1, { facilities }))
      .then((read) => (read.complete || read.count > LATE_PAYMENT_LIMIT ? read.rows : null)).catch(() => null)
  ]);
  const payload = stepPayload(outcome, { tool: step.tool });
  if (payload.status !== 'ok' || !Array.isArray(late) || late.length > LATE_PAYMENT_LIMIT) return { ok: false, reason: 'current_reading_unavailable' };
  const compared = compareDivergenceFollowUp({ original: step.result?.data, current: payload.result?.data,
    originalCoverage: step.coverage, currentCoverage: payload.coverage, knowledge: CURRENT_KNOWLEDGE, paidAfterCutoff: paidAfterCutoffCount({ asOf, months, payments: late }) });
  return compared.ok ? { ...compared, investigation: { id: investigation.id, step_seq: step.seq }, mission_id: mission.id } : compared;
}

const latestOf = async (token, path, column) => {
  try {
    const rows = await rest(token, path);
    if (!Array.isArray(rows)) return { checked: false, latest: null };
    return { checked: true, latest: rows[0]?.[column] ?? null };
  } catch { return { checked: false, latest: null }; }
};

/** Sinais de obsolescência: registros gravados depois de cada etapa e premissas trocadas. Não afirma que mudou o resultado. */
export async function freshnessSignals(token, investigation, steps) {
  return freshnessFrom(await recordDates(token, investigation.organization_id, investigation.legal_entity_id), investigation, steps);
}

/** Último registro de cada tipo na entidade. Serve a todas as investigações dela: a lista lê uma vez só. */
async function recordDates(token, org, entity) {
  // Saldo, parcela e pagamento seguem a operação. Sem saber quais são as da empresa, o sinal fica "não conferido".
  const ids = facilityIds(token, { org, entity });
  const latestOfDebt = async (table) => {
    try {
      const { rows } = await pagedRows(token, `${table}?select=recorded_at&organization_id=eq.${org}&order=recorded_at.desc&limit=1`, 1, { facilities: await ids });
      return rows ? { checked: true, latest: rows[0]?.recorded_at ?? null } : { checked: false, latest: null };
    } catch { return { checked: false, latest: null }; }
  };
  const [facility, balance, schedule, payment, contract, fee, market] = await Promise.all([
    latestOf(token, `fin_facilities?select=updated_at&organization_id=eq.${org}&legal_entity_id=eq.${entity}&order=updated_at.desc.nullslast&limit=1`, 'updated_at'),
    latestOfDebt('fin_facility_balances'), latestOfDebt('fin_facility_repayments'), latestOfDebt('fin_facility_payments'),
    latestOf(token, `fin_contract_versions?select=recorded_at&organization_id=eq.${org}&order=recorded_at.desc&limit=1`, 'recorded_at'),
    latestOf(token, `fin_fee_observations?select=ingested_at&organization_id=eq.${org}&legal_entity_id=eq.${entity}&order=ingested_at.desc&limit=1`, 'ingested_at'),
    latestOf(token, 'fin_di_captures?select=collected_at&order=collected_at.desc&limit=1', 'collected_at')
  ]);
  return { facility_updated: facility, balance_recorded: balance, schedule_recorded: schedule, payment_recorded: payment, contract_version_recorded: contract, fee_recorded: fee, market_capture_collected: market };
}

function freshnessFrom(kinds, investigation, steps) {
  const unchecked = Object.entries(kinds).filter(([, v]) => !v.checked).map(([k]) => k);
  // O corte é o mesmo das leituras: registro feito depois do fim do dia (UTC) não entra em nenhuma etapa desta investigação.
  const cutoff = Date.parse(`${investigation.as_of}T23:59:59.999Z`);
  return {
    unchecked,
    after_cutoff: Object.entries(kinds).filter(([, v]) => v.checked && v.latest && Date.parse(v.latest) > cutoff).map(([k]) => k),
    steps: steps.map((s) => {
      const after = Object.entries(kinds).filter(([, v]) => v.checked && v.latest && Date.parse(v.latest) > Date.parse(s.executed_at)).map(([k]) => k);
      const premisesChanged = s.premises_version !== investigation.premises_version;
      return { seq: s.seq, premises_changed: premisesChanged, records_after_step: after, possibly_stale: premisesChanged || after.length > 0 };
    })
  };
}

/** Investigação que esta continua, a que a continua e a mais recente com a mesma análise, sob a leitura de quem pede. Nulo = não lido ou não há. */
async function linkedChain(token, investigation) {
  const read = (filter, select = 'id,title,as_of,state', page = 'order=created_at.desc&limit=1') => rest(token, `fin_economic_investigations?select=${select}&organization_id=eq.${investigation.organization_id}&legal_entity_id=eq.${investigation.legal_entity_id}&${filter}&${page}`)
    .then((rows) => (Array.isArray(rows) ? rows : null)).catch(() => null);
  const [before, after, alike] = await Promise.all([investigation.supersedes_id ? read(`id=eq.${investigation.supersedes_id}`) : [], read(`supersedes_id=eq.${investigation.id}`),
    investigation.state === 'open' ? read(`objective_kind=eq.${investigation.objective_kind}&state=neq.cancelled&as_of=gte.${investigation.as_of}`, 'id,objective_kind,title,as_of,state,premises,supersedes_id,updated_at', 'order=as_of.desc,updated_at.desc&limit=50') : []]);
  return { continues: before?.[0] ?? null, continued_by: after?.[0] ?? null, newer: newerInvestigation(investigation, alike) };
}

/** Próximas etapas: as do plano mais recente (sob as premissas atuais) que ainda não rodaram nessa versão. */
export function nextSteps(investigation, steps) {
  const matchesScope = (step) => ['organization_id', 'legal_entity_id', 'as_of'].every((key) =>
    step[key] === undefined || investigation[key] === undefined || step[key] === investigation[key]);
  steps = steps.filter(matchesScope);
  const plan = [...steps].reverse().find((s) => s.tool === 'plan_investigation' && s.status === 'ok');
  if (!plan) return { planned: false, steps: [], sufficiency: null };
  // Identidade da ANÁLISE = ferramenta + parâmetros canônicos, na versão vigente das premissas. Vale a última execução de
  // cada análise; análises com parâmetros diferentes (ex.: dois cenários) são independentes e uma não apaga a outra.
  // "Executada" não é "com resultado": sem dado ou com erro não conta como feita nem satisfaz dependência.
  const RANK = { complete: 4, partial: 3, no_coverage: 2, error: 1, pending: 0 };
  const outcomeOf = (s) => (!s ? 'pending' : s.status !== 'ok' ? s.status : s.coverage === 'partial' || ownGaps(s.coverage_gaps).length > 0 ? 'partial' : 'complete');
  const latestByAnalysis = new Map();
  for (const s of steps) if (s.premises_version === investigation.premises_version && s.tool !== 'plan_investigation') latestByAnalysis.set(`${s.tool}|${canonicalArgs(s.args ?? {})}`, s);
  const byTool = new Map();
  for (const s of latestByAnalysis.values()) {
    if (s.tool === 'get_realized_payments' && (s.args?.operation || s.args?.facility_id)) continue;
    const cur = byTool.get(s.tool);
    if (!cur || RANK[outcomeOf(s)] > RANK[outcomeOf(cur)] || (RANK[outcomeOf(s)] === RANK[outcomeOf(cur)] && s.seq > cur.seq)) byTool.set(s.tool, s);
  }
  const planned = Array.isArray(plan.result?.data?.steps) ? plan.result.data.steps : [];
  // Planos antigos sem argumentos descrevem a capacidade da ferramenta. Um plano
  // que declara argumentos requer exatamente essa análise e sua última execução.
  const keyOf = (p) => Object.hasOwn(p, 'args') ? `${p.tool}|${canonicalArgs(p.args)}` : p.tool;
  const resultFor = (p) => {
    if (p.hypothesis_pending) return undefined;
    if (!Object.hasOwn(p, 'args')) return byTool.get(p.tool);
    const result = latestByAnalysis.get(keyOf(p));
    // A hipótese pertence à edição do plano que a declarou.
    if (p.tool === 'compare_cdi_scenarios' && result?.seq <= plan.seq) return undefined;
    return result;
  };
  const own = new Map(planned.map((p) => [keyOf(p), outcomeOf(resultFor(p))]));
  const dependencies = new Map(planned.map((p) => [keyOf(p), Array.isArray(p.depends_on) ? p.depends_on : []]));
  const dependencyKey = (dep) => typeof dep === 'string' ? dep : keyOf(dep);
  const dependencyLabel = (dep) => typeof dep === 'string' ? dep : dep.tool;
  // A suficiência de um resultado depende também da suficiência transitiva; ciclos não comprovam completude.
  const effective = (tool, visiting = new Set()) => {
    const value = own.get(tool) ?? 'pending';
    if (value !== 'complete') return value;
    if (visiting.has(tool)) return 'partial';
    const seen = new Set(visiting).add(tool);
    return (dependencies.get(tool) ?? []).some((dep) => effective(dependencyKey(dep), seen) !== 'complete') ? 'partial' : 'complete';
  };
  const items = planned.map((p) => {
    const last = resultFor(p);
    const deps = dependencies.get(keyOf(p));
    const waiting_on = deps.filter((dep) => !['complete', 'partial'].includes(effective(dependencyKey(dep)))).map(dependencyLabel);
    // Dependência parcial não satisfaz integralmente: o dado que falta nela pode ser justamente o que esta etapa usa.
    // A leitura continua executável (leituras independentes valem), mas o resultado desta etapa não passa de parcial.
    const partial_dependencies = deps.filter((dep) => effective(dependencyKey(dep)) === 'partial').map(dependencyLabel);
    const base = own.get(keyOf(p));
    const outcome = base === 'complete' ? effective(keyOf(p)) : base;
    return { n: p.n, tool: p.tool, competence: p.competence, why: p.why, ready: Boolean(p.ready) && (p.status === undefined || p.status === 'available' || p.status === 'needs_input'), status: typeof p.status === 'string' ? p.status : null,
      blocked_by: Array.isArray(p.blocked_by) ? p.blocked_by : typeof p.blocked_by === 'string' ? [p.blocked_by] : null, note: p.note ?? null,
      done: outcome === 'complete' || outcome === 'partial', outcome, latest_seq: last?.seq ?? null, waiting_on, partial_dependencies,
      analyses: [...latestByAnalysis.values()].filter((s) => s.tool === p.tool).length,
      args: p.args, hypothesis_pending: p.hypothesis_pending,
      // Leitura que o plano já traz com os parâmetros roda sozinha; hipótese é sempre da pessoa.
      needs_input: INVESTIGATION_TOOLS.scenarios.includes(p.tool) || INVESTIGATION_TOOLS.prepare.includes(p.tool) || p.tool === 'calculate_cdi_impact' || (p.tool === 'get_market_observation' && !Object.hasOwn(p, 'args')) };
  });
  // Suficiência para o objetivo: o plano é da versão vigente e toda etapa que o plano diz executável tem resultado completo.
  // Consolidar continua possível sem isso; a lacuna fica registrada, não some.
  const executable = items.filter((i) => i.status === null || i.status === 'available' || i.status === 'needs_input');
  const count = (o) => executable.filter((i) => i.outcome === o).length;
  const plan_stale = plan.premises_version !== investigation.premises_version;
  const sufficiency = { executable: executable.length, with_result: count('complete') + count('partial'), partial: count('partial'), no_coverage: count('no_coverage'), error: count('error'), pending: count('pending'),
    uncovered_in_plan: items.length - executable.length, complete: !plan_stale && executable.length > 0 && count('complete') === executable.length && items.length === executable.length };
  return { planned: true, plan_seq: plan.seq, plan_stale, steps: items, sufficiency };
}

const canonicalArgs = (v) => (Array.isArray(v) ? `[${v.map(canonicalArgs).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalArgs(v[k])}`).join(',')}}` : JSON.stringify(v));
const STATE_TEXT = { open: 'Aberta', paused: 'Interrompida', consolidated: 'Consolidada', cancelled: 'Cancelada' };
const STATUS_TEXT = { ok: 'Com resultado', no_coverage: 'Sem cobertura', error: 'Não concluída' };
const OBJECTIVE_TEXT = { full_review: 'Revisão completa', risk: 'Riscos', scenario: 'Cenários', concentration: 'Concentração', refinancing: 'Refinanciamento', covenants: 'Covenants',
  event: 'Evento material', mission: 'Missão', inflation: 'Inflação', costs: 'Custos', debt_service: 'Serviço da dívida' };
const md = (text) => String(text ?? '').replace(/\r?\n/g, ' ').replace(/[|\\`*_<>[\]]/g, (c) => `\\${c}`);
const cell = (value) => (value === null || value === undefined ? '—' : typeof value === 'object' ? md(value.text ?? value.label ?? JSON.stringify(value)) : md(value));

/** Exportação em Markdown: apresentação registrada de cada etapa, com cobertura, lacunas, metodologias, fontes e hashes. */
export function investigationMarkdown({ investigation, steps, label }) {
  const lines = [
    `# ${md(investigation.title)}`, '',
    `- Entidade: ${md(label)}`, `- Objetivo: ${md(OBJECTIVE_TEXT[investigation.objective_kind] ?? investigation.objective_kind)}`,
    `- Data de corte: ${investigation.as_of}`, `- Situação: ${STATE_TEXT[investigation.state] ?? investigation.state}`, `- Versão das premissas: ${investigation.premises_version}`,
    ...(investigation.consolidation ? [`- Resumo consolidado: ${investigation.consolidation.ok} de ${investigation.consolidation.steps} etapas com resultado; digest ${investigation.consolidation.results_digest}`] : []),
    ...(investigation.cancel_reason ? [`- Motivo do cancelamento: ${md(investigation.cancel_reason)}`] : []),
    ...originLines(investigation).map((line) => `- ${md(line)}`),
    '', '> Registro de análise. Não é recomendação, previsão nem autorização de operação; decisões materiais são humanas.', ''
  ];
  for (const s of steps) {
    lines.push(`## Etapa ${s.seq}`, '', `- Situação: ${STATUS_TEXT[s.status] ?? s.status}${s.error_code ? ` (${md(s.error_code)})` : ''}`, `- Executada em: ${s.executed_at}`,
      `- Premissas: versão ${s.premises_version}`, `- Metodologias: ${s.methodologies?.length ? s.methodologies.map(md).join(', ') : 'não declaradas'}`, `- Hash do resultado: ${s.result_hash}`);
    for (const gap of s.coverage_gaps ?? []) lines.push(`- Lacuna: ${md(gapText(gap))}`);
    lines.push('');
    for (const block of s.result?.blocks ?? []) {
      if (block.title) lines.push(`### ${md(block.title)}`, '');
      if (block.type === 'table' && Array.isArray(block.columns) && Array.isArray(block.rows)) {
        lines.push(`| ${block.columns.map((c) => md(c.label)).join(' | ')} |`, `| ${block.columns.map(() => '---').join(' | ')} |`);
        for (const row of block.rows.slice(0, 60)) lines.push(`| ${block.columns.map((c) => cell(readableText(row[c.key]))).join(' | ')} |`);
        if (block.rows.length > 60) lines.push('', `${block.rows.length - 60} linhas omitidas na exportação.`);
        lines.push('');
      } else if (block.type === 'metrics' && Array.isArray(block.items)) {
        for (const item of block.items) lines.push(`- ${md(item.label)}: ${cell(item.value)}`);
        lines.push('');
      } else if (block.type === 'callout' && block.text) {
        lines.push(`> ${md(block.text)}`, '');
      }
    }
    const sources = (s.sources ?? []).slice(0, 20).map((src) => md(src.label)).filter(Boolean);
    if (sources.length) lines.push(`Fontes: ${sources.join('; ')}`, '');
  }
  return `${lines.join('\n').trim()}\n`;
}

// Comparação pedida junto com o Briefing: a investigação do briefing é sempre a referência. Só identificadores
// chegam do cliente; parâmetros parciais são recusados, nunca completados.
const BRIEFING_COMPARISON_KEYS = ['reference_seq', 'compared_id', 'compared_version', 'compared_seq'];
async function briefingComparison(token, organization, investigation, params) {
  const given = BRIEFING_COMPARISON_KEYS.filter((key) => params.has(key));
  if (!given.length) return null;
  if (given.length !== BRIEFING_COMPARISON_KEYS.length) throw new HttpError(400, 'Comparação incompleta: informe a etapa de referência e a investigação, a versão e a etapa comparadas.', 'invalid_briefing_comparison');
  const integer = (key) => { const raw = params.get(key); if (!/^[1-9]\d{0,8}$/.test(raw)) throw new HttpError(400, 'Comparação inválida.', 'invalid_briefing_comparison'); return Number(raw); };
  return verifiedComparison(token, organization, {
    reference_id: investigation.id, reference_version: investigation.version, reference_seq: integer('reference_seq'),
    compared_id: params.get('compared_id'), compared_version: integer('compared_version'), compared_seq: integer('compared_seq')
  });
}

async function handleRead(req, res, { token, headers }) {
  const params = query(req);
  if (!params.get('investigation_id')) {
    const { org, entity } = await scopeAccess(token, params);
    const progress = params.get('include') === 'progress';
    const rows = await rest(token, `fin_economic_investigations?select=${INVESTIGATION_LIST_COLUMNS}${progress ? ',premises' : ''}&organization_id=eq.${org}&legal_entity_id=eq.${entity}&order=updated_at.desc&limit=50`);
    if (!Array.isArray(rows)) throw new HttpError(502, 'Fonte indisponível. Tente novamente.', 'invalid_operational_response');
    const investigations = progress && rows.length ? await withProgress(token, org, entity, rows) : rows;
    return json(res, 200, { ok: true, investigations, objective_kinds: OBJECTIVE_KINDS }, headers);
  }
  const organization = await memberOrganization(token, params.get('organization_id'), ['BUYER']);
  const investigation = await loadInvestigation(token, organization.id, requireUuid(params.get('investigation_id'), 'investigation_id').toLowerCase());
  const steps = await loadSteps(token, organization.id, investigation.id);
  const cfoFormat = { 'cfo-markdown': ['markdown', 'text/markdown', 'relatorio-cfo.md'], 'cfo-csv': ['csv', 'text/csv', 'relatorio-cfo.csv'],
    'briefing-markdown': ['markdown', 'text/markdown', 'briefing-decisao.md'], 'briefing-csv': ['csv', 'text/csv', 'briefing-decisao.csv'] }[params.get('format')];
  if (cfoFormat) {
    if (investigation.state !== 'consolidated') throw new HttpError(409, 'Consolide a investigação antes de gerar o relatório executivo.', 'investigation_not_consolidated');
    const input = { investigation, steps, label: await entityLabel(token, investigation), next: nextSteps(investigation, steps) };
    const report = params.get('format').startsWith('briefing-')
      ? buildDecisionBriefing({ ...input, missions: await pendingMissions(token, organization.id, investigation.legal_entity_id, investigation.id),
        comparison: await briefingComparison(token, organization, investigation, params) })
      : buildInvestigationReport(input);
    res.statusCode = 200;
    res.setHeader('Content-Type', `${cfoFormat[1]}; charset=utf-8`);
    res.setHeader('Content-Disposition', `attachment; filename="${cfoFormat[2]}"`);
    res.setHeader('Cache-Control', 'no-store');
    Object.entries(headers ?? {}).forEach(([key, value]) => res.setHeader(key, value));
    res.end(report[cfoFormat[0]]);
    return undefined;
  }
  if (params.get('format') === 'markdown') {
    const text = investigationMarkdown({ investigation, steps, label: await entityLabel(token, investigation) });
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="investigacao.md"');
    res.setHeader('Cache-Control', 'no-store');
    Object.entries(headers ?? {}).forEach(([key, value]) => res.setHeader(key, value));
    res.end(text);
    return undefined;
  }
  const [events, freshness, label, missions, chain] = await Promise.all([
    rest(token, `fin_events?select=id,event_type,actor_id,metadata,happened_at&organization_id=eq.${organization.id}&entity_type=eq.economic_investigation&entity_id=eq.${investigation.id}&order=happened_at.asc,id.asc&limit=300`).catch(() => []),
    freshnessSignals(token, investigation, steps),
    entityLabel(token, investigation),
    linkedMissions(token, organization.id, investigation),
    linkedChain(token, investigation)
  ]);
  return json(res, 200, { ok: true, ...chain, entity: label, investigation, steps, events: Array.isArray(events) ? events : [], freshness, next: nextSteps(investigation, steps), tools: INVESTIGATION_TOOLS, missions }, headers);
}

const PROGRESS_STEPS = 1000;
const spokenDate = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace('.', '');
/** Lista com o passo em que cada investigação está, sob a leitura de quem pede. O resultado das etapas não é lido, só o plano. */
async function withProgress(token, org, entity, rows) {
  const ids = rows.map((row) => row.id).join(',');
  const read = (path) => rest(token, path).then((list) => (Array.isArray(list) ? list : null)).catch(() => null);
  const [steps, missions, dates] = await Promise.all([
    read(`fin_economic_investigation_steps?select=investigation_id,seq,tool,args,as_of,premises_version,status,coverage,coverage_gaps,executed_at,planned:result->data->steps,effect:result->data->effect->>status&organization_id=eq.${org}&legal_entity_id=eq.${entity}&investigation_id=in.(${ids})&order=investigation_id.asc,seq.asc&limit=${PROGRESS_STEPS + 1}`),
    read(`fin_economic_missions?select=id,legal_entity_id,state,task_id,proposed_at,decided_at,closed_at,investigation_id:origin->investigation->>id&organization_id=eq.${org}&legal_entity_id=eq.${entity}&origin->investigation->>id=in.(${ids})&order=created_at.desc&limit=200`),
    rows.some((row) => row.state === 'open') ? recordDates(token, org, entity) : null
  ]);
  // Acima do teto a leitura viria cortada: melhor dizer que não foi lida do que mostrar um passo errado.
  const whole = steps && steps.length <= PROGRESS_STEPS;
  // As premissas só servem para reconhecer a mesma análise: não vão para a lista.
  return rows.map(({ premises: _premises, ...row }, n) => {
    const own = whole ? steps.filter((s) => s.investigation_id === row.id).map(({ planned, ...s }) => (s.tool === 'plan_investigation' ? { ...s, result: { data: { steps: planned } } } : s)) : null;
    return { ...row, progress: own && investigationProgress({ investigation: row, steps: own, next: nextSteps(row, own), missions: missions && missions.filter((m) => m.investigation_id === row.id),
      freshness: dates && row.state === 'open' ? freshnessFrom(dates, row, own) : null, newer: row.state === 'open' ? newerInvestigation(rows[n], rows) : null, format: { money: brl, date: spokenDate } }) };
  });
}

export async function handleEconomicInvestigations(req, res, { resource, sub, token, session, headers, fetchSgs = fetch, enforceRateLimit = null }) {
  if (resource !== 'economic-investigations') return false;
  const context = { token, session, headers, fetchSgs, enforceRateLimit };
  if (!sub && req.method === 'GET') { await handleRead(req, res, context); return true; }
  if (req.method !== 'POST') throw new HttpError(405, 'Operação de investigação indisponível.', 'method_not_allowed');
  if (sub === 'create') { await handleCreate(req, res, context); return true; }
  if (sub === 'from-event') { await handleFromEvent(req, res, context); return true; }
  if (sub === 'from-indicator') { await handleFromIndicator(req, res, context); return true; }
  if (sub === 'steps') { await handleStep(req, res, context); return true; }
  if (sub === 'premises') { await handlePremises(req, res, context); return true; }
  if (sub === 'transition') { await handleTransition(req, res, context); return true; }
  if (sub === 'verify') { await handleVerify(req, res, context); return true; }
  if (sub === 'compare') { await handleCompare(req, res, context); return true; }
  if (sub === 'propose-mission') { await handleProposeFromInvestigation(req, res, context); return true; }
  throw new HttpError(404, 'Operação de investigação desconhecida.', 'not_found');
}

// Decisões pendentes do briefing: leitura sob o JWT do usuário (RLS). Falha de leitura vira null ("não consultado"),
// nunca lista vazia. `linked` vem SÓ da proveniência persistida e atestada pelo servidor (origin.investigation.id),
// nunca de título, data ou valor parecidos.
async function pendingMissions(token, org, entity, investigationId) {
  try {
    const rows = await rest(token, `fin_economic_missions?select=state,objective,linked_investigation:origin->investigation->>id&organization_id=eq.${org}&legal_entity_id=eq.${entity}&state=in.(proposed,approved,blocked)&order=created_at.asc&limit=50`);
    return Array.isArray(rows) ? rows.map(({ linked_investigation: linked, ...m }) => ({ ...m, linked: Boolean(investigationId) && linked === investigationId })) : null;
  } catch { return null; }
}

// Missões originadas desta investigação: mesma organização e entidade, filtradas pela proveniência persistida.
// Leitura do usuário (RLS); falha vira null ("não consultado") e a tela diz isso.
async function linkedMissions(token, org, investigation) {
  try {
    const rows = await rest(token, `fin_economic_missions?select=id,legal_entity_id,state,objective,task_id,proposed_at,decided_at,closed_at,step_seq:origin->investigation->>step_seq&organization_id=eq.${org}&legal_entity_id=eq.${investigation.legal_entity_id}&origin->investigation->>id=eq.${investigation.id}&order=created_at.desc&limit=20`);
    return Array.isArray(rows) ? rows : null;
  } catch { return null; }
}

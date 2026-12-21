import { supabaseApiKeyHeaders } from '../supabase-api-headers.mjs';
// Diagnóstico de prontidão do piloto financeiro (`npm run finance:pilot:doctor`).
//
// SOMENTE LEITURA: faz apenas GET/HEAD. Não cria organização, usuário, bucket,
// migration, operador nem entrada de allowlist, e nunca chama RPC.
// Nunca imprime segredo, chave, token, senha, JWT nem e-mail: só presença,
// formato, comprimento, contagem e estado.
//
// Níveis: OK · WARN (não bloqueia) · ERROR (bloqueia: NO-GO) · UNSAFE
// (configuração perigosa). Saída: 0 = GO, 1 = NO-GO, 2 = UNSAFE.
import { inspectEmailConfiguration } from '../email.mjs';
import { DOCUMENT_BUCKET, DOCUMENT_MAX_BYTES, DOCUMENT_MIME_TYPES } from './document-storage.mjs';
import { FINANCE_OPS_ROLE } from './ops-access.mjs';
import { publicHostname } from '../public-site-url.mjs';
import { DATA_REGISTRY } from './data-governance.mjs';
import { resolveRuntime, CANONICAL_BRANCH } from '../runtime-mode.mjs';
import { ACTIVE_SUPABASE_ASSIGNMENTS, permanentSupabaseAssignmentProblem } from '../deployment-topology.mjs';
import { demoPersonaSecretReady, demoPoolStatus, demoPoolTotal, DEMO_POOL_READINESS_PATH } from './demo-entry-readiness.mjs';

export const EXPECTED_SCHEMA_VERSION = 'financial-economic-notifications-1';
// Release sem janela de incompatibilidade (docs/DEMO_PROMOTION_ARA15.md, "Migration sem janela"). Este código também
// opera sobre o marcador imediatamente anterior: a migration de EXPECTED_SCHEMA_VERSION é só aditiva (trigger de
// avisos e tipos novos) e nenhum caminho do código depende dela para funcionar. Só a DEMO aceita este marcador
// (readiness com runtime.isDemo, pool e preflight de status, que só existem na Demo). Production, staging e qualquer
// outro ambiente continuam exigindo igualdade exata, assim como o doctor e o executor de release. Um teste exige que o valor seja null ou o
// marcador anterior à última migration do manifesto: a próxima migration invalida a tolerância até ser revista.
export const TOLERATED_PREDECESSOR_SCHEMA = 'financial-mission-followups-1';
/**
 * 'expected' | 'predecessor' | 'incompatible' para um marcador observado. A tolerância é opt-in: sem
 * `allowPredecessor: true` (só quem roda na Demo passa), o marcador anterior é incompatível.
 */
export function schemaCompatibility(value, { allowPredecessor = false } = {}) {
  if (value === EXPECTED_SCHEMA_VERSION) return 'expected';
  if (allowPredecessor === true && TOLERATED_PREDECESSOR_SCHEMA && value === TOLERATED_PREDECESSOR_SCHEMA) return 'predecessor';
  return 'incompatible';
}
export const CATEGORIES = ['ENVIRONMENT', 'SECURITY', 'DATABASE', 'STORAGE', 'AUTH', 'PILOT', 'EMAIL', 'CRON', 'OPERATIONS'];
export const EXIT = { GO: 0, 'NO-GO': 1, UNSAFE: 2 };

// O registro canônico inclui tabelas e views sensíveis de todas as capabilities.
export const REQUIRED_TABLES = Object.freeze([...new Set([...Object.keys(DATA_REGISTRY), 'transactional_email_outbox'])]);
export const REQUIRED_RPCS = [
  'fin_scenario_command', 'fin_scenario_context',
  'fin_crm_command', 'fin_fee_integration', 'fin_list_fee_integrations', 'fin_configure_fee_integration', 'fin_import_fee_batch',
  'fin_create_provider_intent', 'fin_provider_creation_result',
  'fin_external_proposal_save', 'fin_external_proposal_review', 'fin_external_command', 'fin_external_preview',
  'fin_demo_require_environment', 'fin_demo_workspace_claim', 'fin_demo_workspace_resume', 'fin_demo_workspace_active',
  'fin_open_implementation', 'fin_update_implementation_milestone', 'fin_implementation_issue', 'fin_accept_implementation', 'fin_cancel_implementation',
  'fin_open_obligation', 'fin_record_obligation_data', 'fin_review_obligation', 'fin_covenant_waiver', 'fin_obligation_facts', 'fin_cancel_obligation', 'fin_obligation_summary', 'fin_run_obligations',
  'fin_performance_dimension', 'fin_open_performance_period', 'fin_performance_source', 'fin_measure_performance', 'fin_review_performance', 'fin_close_performance', 'fin_performance_summary', 'fin_run_performance',
  'fin_record_spend', 'fin_reconcile_spend', 'fin_spend_summary',
  'fin_set_qualification_requirement', 'fin_open_provider_qualification', 'fin_record_qualification_evidence', 'fin_review_qualification_evidence', 'fin_request_qualification_exception', 'fin_decide_qualification_exception', 'fin_transition_provider_qualification', 'fin_provider_qualification_status', 'fin_run_qualification_expiry',
  'fin_record_value', 'fin_observe_value', 'fin_invalidate_value', 'fin_list_value', 'fin_value_totals',
  'fin_create_fee_schedule', 'fin_version_fee_schedule', 'fin_record_fee_observation', 'fin_verify_fee_observation', 'fin_review_fee_variance', 'fin_list_fee_variances', 'fin_fee_summary',
  'fin_document_extraction_begin', 'fin_document_extraction_record', 'fin_document_extraction_fail', 'fin_review_extraction_fact',
  'fin_complete_opportunity_negotiation', 'fin_decline_provider_invite', 'fin_send_provider_invite', 'fin_invite_preview',
  'fin_set_opportunity_rule', 'fin_transition_opportunity', 'fin_opportunity_start_rfq', 'fin_list_opportunities', 'fin_opportunity_summary', 'fin_run_opportunity_engine',
  'fin_di_policy', 'fin_job_begin', 'fin_job_finish', 'fin_query_graph', 'fin_request_policy_approval', 'fin_act_on_approval_v2', 'fin_preview_approval_policy', 'fin_run_approval_deadlines',
  'fin_api_whoami', 'fin_webhook_claim', 'fin_webhook_complete', 'fin_create_service_account',
  'fin_sso_discover', 'fin_sso_password_allowed', 'fin_sso_authorize', 'fin_sso_session_valid',
  'consume_rate_limit', 'fin_create_organization', 'fin_invite_provider', 'fin_accept_provider_invite', 'fin_submit_proposal',
  'fin_request_approval', 'fin_record_decision_v2', 'fin_record_split_award', 'fin_request_award_approval', 'fin_act_on_award_approval', 'fin_cancel_award_approval', 'fin_assignment_buyer_names', 'fin_register_contract', 'fin_register_group_contract', 'fin_economic_mission_propose', 'fin_economic_mission_decide', 'fin_economic_mission_cancel', 'fin_economic_mission_claim', 'fin_economic_mission_perform', 'fin_economic_mission_verify', 'fin_economic_mission_authorize_proposals', 'fin_record_facility_payment', 'fin_reverse_facility_payment', 'fin_verify_facility_payment', 'fin_economic_investigation_create', 'fin_economic_investigation_hash', 'fin_economic_investigation_record_step', 'fin_economic_investigation_set_premises', 'fin_economic_investigation_transition', 'fin_economic_investigation_from_event', 'fin_document_begin_upload', 'fin_document_finalize_upload',
  'fin_document_authorize_download', 'fin_run_renewal_schedule', 'fin_record_job_run', 'fin_ops_overview', 'fin_platform_role',
  'fin_passport_set_field', 'fin_passport_confirm_field', 'fin_passport_set_scoped_field', 'fin_passport_confirm_scoped_field', 'fin_create_rfq_from_passport',
  // Contratos HTTP de entidades, portfólio, integração e governança.
  'fin_accept_member_invitation', 'fin_accept_terms', 'fin_activate_policy_version', 'fin_add_comment', 'fin_add_provider_contact',
  'fin_archive_provider_contact', 'fin_assign_contract_entity', 'fin_cancel_approval', 'fin_cancel_policy_exception', 'fin_clear_rfq_editor',
  'fin_comment_authors', 'fin_confirm_facility', 'fin_create_contract_milestone', 'fin_create_legal_entity', 'fin_create_rfq',
  'fin_create_rfq_in_entity', 'fin_create_scorecard_template', 'fin_create_webhook_endpoint', 'fin_decide_policy_exception', 'fin_discard_policy_draft',
  'fin_document_pending_upload', 'fin_document_remove', 'fin_governance_activate_retention_policy', 'fin_governance_create_legal_hold', 'fin_governance_export_manifest',
  'fin_governance_export_part', 'fin_governance_export_part_range', 'fin_governance_export_parts', 'fin_governance_offboarding_action', 'fin_governance_release_legal_hold',
  'fin_governance_request_export', 'fin_governance_request_offboarding', 'fin_governance_retention_run', 'fin_governance_retire_retention_policy', 'fin_governance_save_retention_policy',
  'fin_governance_summary', 'fin_import_contract', 'fin_invite_member', 'fin_issue_api_credential', 'fin_mark_notifications',
  'fin_open_provider_issue', 'fin_ops_trace', 'fin_process_approval_deadlines', 'fin_process_contract_milestones', 'fin_process_renewals',
  'fin_record_client_event', 'fin_record_contract_amendment', 'fin_record_contract_terms', 'fin_record_facility_balance', 'fin_record_facility_schedule',
  'fin_record_provider_evidence', 'fin_record_provider_review', 'fin_replay_webhook_delivery', 'fin_reply_comment', 'fin_request_policy_exception',
  'fin_retire_policy', 'fin_retire_qualification_requirement', 'fin_revise_rfq', 'fin_revoke_api_credential', 'fin_revoke_approval_delegation',
  'fin_revoke_service_account', 'fin_save_facility', 'fin_save_guarantee', 'fin_save_policy_draft', 'fin_save_proposal_draft',
  'fin_save_rfq_editor', 'fin_search', 'fin_search_passport', 'fin_set_approval_delegation', 'fin_set_approval_policy',
  'fin_set_base_currency', 'fin_set_member_entity_scope', 'fin_set_notification_preference', 'fin_set_policy_flag', 'fin_set_provider_relationship',
  'fin_set_rfq_entity', 'fin_set_webhook_status', 'fin_settle_contract_milestone', 'fin_simulate_policy_version', 'fin_sso_claim_domain',
  'fin_sso_link_domain', 'fin_sso_revoke_sessions', 'fin_sso_save_connection', 'fin_sso_set_status', 'fin_start_contract_rfq',
  'fin_supersede_approval', 'fin_transition', 'fin_update_legal_entity', 'fin_update_my_member_profile', 'fin_update_organization',
  'fin_update_provider_issue', 'fin_update_service_account', 'fin_withdraw_proposal'
];
// Tabelas que a chave pública (anon) nunca pode ler.
const ANON_PROBES = REQUIRED_TABLES;
const TRUTHY = new Set(['1', 'true', 'yes', 'sim']);
// Projeto Supabase histórico da vertical de arte: o piloto nunca aponta para ele.
export const LEGACY_SUPABASE_REFS = ACTIVE_SUPABASE_ASSIGNMENTS.legacy;
// Projeto Supabase dedicado ao piloto. A produção oficial nunca aponta para ele.
export const PILOT_SUPABASE_REFS = ACTIVE_SUPABASE_ASSIGNMENTS.pilot;
// Projetos Supabase dedicados à demonstração (Vitta Foods) e à produção. Ficam
// vazios até cada projeto existir; quando o ref for conhecido, registre-o aqui
// para que nenhum ambiente aponte para o banco do outro. Enquanto vazios, a
// separação continua garantida pelo marcador `deployment_environment` em
// fin_settings (gravado só pelo seed da demo; ver lib/finance/demo-guard.mjs).
export const DEMO_SUPABASE_REFS = ACTIVE_SUPABASE_ASSIGNMENTS.demo;
export const PRODUCTION_SUPABASE_REFS = ACTIVE_SUPABASE_ASSIGNMENTS.production;
export const DOCTOR_ENVIRONMENTS = ['demo', 'pilot', 'production'];
// Únicas RPCs que a chave pública pode executar (funções puras, sem dado).
export const ANON_RPC_ALLOWLIST = ['fin_document_mime_allowed', 'fin_jwt_aal'];

export function demoCapacityStatus(response, now) {
  return response.ok ? demoPoolStatus(response.data, { now, total: demoPoolTotal(response.headers?.get?.('content-range')) })
    : [401, 403].includes(response.status) ? 'access_blocked' : 'unavailable';
}

function jwtClaims(key) {
  try { return JSON.parse(Buffer.from(String(key || '').split('.')[1] || '', 'base64url').toString('utf8')) || {}; } catch { return {}; }
}
function projectRef(url) {
  try { const host = new URL(url).hostname.toLowerCase(); return host.endsWith('.supabase.co') ? host.split('.')[0] : null; } catch { return null; }
}

/**
 * Diz, em texto, por que um ref de Supabase não pode servir a um ambiente;
 * null quando pode. Demo, piloto e produção nunca compartilham banco, e
 * nenhum usa o projeto legado de arte.
 */
export function foreignSupabaseRef(environment, ref) {
  if (!ref) return permanentSupabaseAssignmentProblem(environment, ref);
  if (LEGACY_SUPABASE_REFS.includes(ref)) return 'SUPABASE_URL aponta para o projeto legado de arte — cada ambiente tem Supabase dedicado';
  const owners = { pilot: PILOT_SUPABASE_REFS, demo: DEMO_SUPABASE_REFS, production: PRODUCTION_SUPABASE_REFS };
  for (const [owner, refs] of Object.entries(owners)) {
    if (owner !== environment && refs.includes(ref)) return `${environment || 'ambiente'} apontando para o Supabase ${owner === 'pilot' ? 'do piloto' : owner === 'demo' ? 'da demonstração' : 'da produção'} — cada ambiente tem banco próprio`;
  }
  return permanentSupabaseAssignmentProblem(environment, ref);
}

function jwtRole(key) {
  const value = String(key || '');
  if (value.startsWith('sb_secret_')) return 'service_role';
  if (value.startsWith('sb_publishable_')) return 'anon';
  try { return JSON.parse(Buffer.from(value.split('.')[1] || '', 'base64url').toString('utf8')).role || null; } catch { return null; }
}

export async function runDoctor({ env = process.env, fetchImpl = globalThis.fetch, vercelConfig = null, now = () => new Date(), timeoutMs = 5000, expectedCommit = null } = {}) {
  const checks = [];
  // Additive automation contract; retain level/detail for existing operators.
  const add = (category, name, level, detail = '') => {
    const outcome = level === 'OK' ? 'PASS' : level === 'WARN' ? 'INCONCLUSIVE'
      : detail.includes('ACCESS_BLOCKED') ? 'ACCESS_BLOCKED'
        : detail.includes('NOT_CONFIGURED') ? 'BLOCKED' : 'FAIL';
    checks.push({ category, name, level, detail, outcome,
      code: `${category}_${outcome}`, next_action: level === 'OK' ? null
        : 'Conferir o componente no alvo autorizado; não alterar grants, secrets, schema ou dados para contornar o bloqueio.' });
  };
  const flag = (name) => TRUTHY.has(String(env[name] || '').trim().toLowerCase());
  const value = (name) => String(env[name] || '').trim();

  // ------------------------------------------------------------ ENVIRONMENT
  const declared = value('ARANDU_ENV').toLowerCase();
  const known = DOCTOR_ENVIRONMENTS.includes(declared);
  add('ENVIRONMENT', 'ARANDU_ENV', known ? 'OK' : 'ERROR', known ? declared : `"${declared || 'ausente'}" — este diagnóstico avalia demo, piloto ou produção; use ARANDU_ENV=demo, pilot ou production`);
  if (declared === 'pilot') add('ENVIRONMENT', 'ciclo de vida do ambiente', 'WARN', 'TO_BE_DECOMMISSIONED: compatibilidade transitória; Pilot é uma etapa de validação, não terceiro ambiente permanente');
  const siteUrl = value('ARANDU_SITE_URL').replace(/\/+$/, '');
  // Prefixo https não basta: o placeholder `https://sua-url-da-vercel` passava.
  // localhost só vale para o ensaio local de demo/piloto.
  const siteHost = (() => { try { return new URL(siteUrl).hostname.toLowerCase(); } catch { return ''; } })();
  const siteHostOk = publicHostname(siteHost) || (siteHost === 'localhost' && declared !== 'production');
  add('ENVIRONMENT', 'ARANDU_SITE_URL', /^https:\/\/[^/\s]+/.test(siteUrl) && siteHostOk ? 'OK' : 'ERROR',
    !siteUrl ? 'ausente' : !/^https:\/\//.test(siteUrl) ? 'precisa ser https' : siteHostOk ? 'https' : 'não é um domínio publicável (placeholder, sem TLD ou localhost)');
  const supabaseUrl = value('SUPABASE_URL').replace(/\/+$/, '');
  const urlOk = /^https:\/\/[^/\s]+$/.test(supabaseUrl);
  add('ENVIRONMENT', 'SUPABASE_URL', urlOk ? 'OK' : 'ERROR', supabaseUrl ? (urlOk ? 'https' : 'formato inválido (https://<projeto>)') : 'ausente');
  const anon = value('SUPABASE_ANON_KEY');
  const service = value('SUPABASE_SERVICE_ROLE_KEY');
  const cron = value('CRON_SECRET');
  if (declared === 'demo') add('ENVIRONMENT', 'entrada das personas', demoPersonaSecretReady(env.ARANDU_DEMO_PASSWORD) ? 'OK' : 'ERROR', demoPersonaSecretReady(env.ARANDU_DEMO_PASSWORD) ? 'segredo de servidor configurado' : 'ARANDU_DEMO_PASSWORD ausente ou fraco; configurar somente no alvo Demo autorizado');
  add('ENVIRONMENT', 'SUPABASE_ANON_KEY', anon ? 'OK' : 'ERROR', anon ? `presente (${anon.length} caracteres)` : 'ausente');
  add('ENVIRONMENT', 'SUPABASE_SERVICE_ROLE_KEY', service ? 'OK' : 'ERROR', service ? `presente só no servidor (${service.length} caracteres)` : 'ausente — documentos e cron não funcionam');
  add('ENVIRONMENT', 'CRON_SECRET', cron.length >= 32 ? 'OK' : 'ERROR', cron ? (cron.length >= 32 ? `${cron.length} caracteres` : `curto (${cron.length}; mínimo 32)`) : 'ausente');

  // --------------------------------------------------------------- SECURITY
  const demo = flag('ARANDU_DEMO_MODE') || flag('ARANDU_PRESENTATION_MODE') || value('ARANDU_DEPLOYMENT_KIND').toLowerCase() === 'demo';
  add('SECURITY', 'sandbox de demonstração desligado', demo ? 'UNSAFE' : 'OK', demo ? 'sandbox/apresentação ligado num ambiente com banco próprio' : 'desligado');
  if (anon) {
    const role = jwtRole(anon);
    add('SECURITY', 'chave pública é anon', role === 'service_role' ? 'UNSAFE' : role === 'anon' ? 'OK' : 'WARN',
      role === 'service_role' ? 'SUPABASE_ANON_KEY é uma chave de serviço (atravessa o RLS no navegador)' : role === 'anon' ? 'papel anon' : 'papel não identificado');
  }
  if (service) {
    const role = jwtRole(service);
    add('SECURITY', 'chave de servidor é service_role', role === 'service_role' ? 'OK' : 'ERROR', role === 'service_role' ? 'papel service_role' : 'SUPABASE_SERVICE_ROLE_KEY não é chave de serviço');
  }
  const ref = projectRef(supabaseUrl);
  const foreignRef = foreignSupabaseRef(declared, ref);
  let localPilot = false;
  try { localPilot = declared === 'pilot' && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(supabaseUrl).hostname); } catch { /* formato reportado acima */ }
  if (foreignRef) add('SECURITY', 'projeto Supabase do ambiente', 'UNSAFE', foreignRef);
  else if (declared === 'pilot' && !PILOT_SUPABASE_REFS.includes(ref)) {
    add('SECURITY', 'projeto Supabase do ambiente', localPilot ? 'WARN' : 'ERROR', localPilot
      ? 'ensaio local: identidade de projeto hospedado não comprovada'
      : 'identidade ou atribuição do projeto Pilot não comprovada; conferir o destino autorizado');
  } else if (!known || !ref) add('SECURITY', 'projeto Supabase do ambiente', 'WARN', 'identidade do ambiente ou projeto não comprovada');
  else add('SECURITY', 'projeto Supabase do ambiente', 'OK', 'ref consta da atribuição ativa do ambiente');
  const keys = [['SUPABASE_ANON_KEY', anon], ['SUPABASE_SERVICE_ROLE_KEY', service]];
  const foreign = keys.filter(([, key]) => key && ref && jwtClaims(key).ref && jwtClaims(key).ref !== ref).map(([name]) => name);
  const unverifiable = !ref || keys.some(([, key]) => !key || !jwtClaims(key).ref);
  add('SECURITY', 'chaves do mesmo projeto', foreign.length ? 'UNSAFE' : unverifiable ? 'WARN' : 'OK', foreign.length
    ? `${foreign.join(', ')} de outro projeto Supabase (ref da chave diferente de SUPABASE_URL)`
    : unverifiable ? 'vínculo das chaves ao projeto não comprovado pelos metadados; verificar acesso ao destino autorizado'
      : 'refs declarados nas chaves coincidem com SUPABASE_URL; assinatura não verificada nesta checagem');
  const reused = cron && (cron === service || cron === anon);
  add('SECURITY', 'CRON_SECRET próprio', reused ? 'UNSAFE' : 'OK', reused ? 'CRON_SECRET igual a uma chave do Supabase' : 'distinto das chaves');
  const secrets = [service, cron].filter((item) => item.length >= 12);
  const exposed = Object.keys(env).filter((name) => /^(VITE_|NEXT_PUBLIC_|PUBLIC_)/.test(name) && secrets.includes(String(env[name] || '').trim()));
  add('SECURITY', 'segredo fora de variável pública', exposed.length ? 'UNSAFE' : 'OK', exposed.length ? `segredo em variável exposta ao navegador (${exposed.join(', ')})` : 'nenhum segredo em VITE_/NEXT_PUBLIC_/PUBLIC_');

  // --------------------------------------------------------- acesso remoto
  const request = async (url, { key, method = 'GET', headers = {} } = {}) => {
    try {
      const response = await fetchImpl(url, {
        method, redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
        headers: key ? supabaseApiKeyHeaders(key, { headers }) : headers
      });
      const text = method === 'HEAD' ? '' : await response.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = null; }
      return { ok: response.ok, status: response.status, data, headers: response.headers };
    } catch (error) {
      return { ok: false, status: 0, data: null, error: error?.name === 'TimeoutError' ? 'timeout' : 'network_error' };
    }
  };
  const rest = (path, key = service, options) => request(`${supabaseUrl}/rest/v1/${path}`, { key, ...options });
  const count = async (table, filter = '') => {
    const response = await rest(`${table}?select=*${filter ? `&${filter}` : ''}`, service, { method: 'HEAD', headers: { Prefer: 'count=exact' } });
    if (!response.ok) return null;
    const range = String(response.headers?.get?.('content-range') || '');
    const match = /^(?:\*|\d+-\d+)\/(\d+)$/.exec(range);
    const total = match ? Number(match[1]) : NaN;
    return Number.isSafeInteger(total) && total >= 0 ? total : null;
  };
  const why = (response) => [401,403].includes(response.status)
    ? `ACCESS_BLOCKED — HTTP ${response.status}`
    : response.status >= 500 ? `SERVICE_FAILURE — HTTP ${response.status}`
      : response.status ? `HTTP ${response.status}` : 'CONNECTION_FAILED';

  // Nunca envie credenciais de serviço a um destino cuja atribuição falhou.
  // O ensaio explícito em loopback continua disponível para o Pilot local.
  const approvedTarget = known && !foreignRef && (declared !== 'pilot' || localPilot || PILOT_SUPABASE_REFS.includes(ref));
  const remote = urlOk && service && anon && approvedTarget && !foreign.length;
  let reachable = false;
  if (!remote) {
    const detail = !urlOk || !service || !anon ? 'NOT_CONFIGURED — sem SUPABASE_URL, chave anon e service role não há como diagnosticar'
      : 'NOT_CONFIGURED — diagnóstico remoto suspenso: destino ou vínculo das chaves não aprovado';
    for (const category of ['DATABASE', 'STORAGE', 'AUTH', 'PILOT']) add(category, 'conexão', 'ERROR', detail);
  } else {
    // --------------------------------------------------------------- DATABASE
    const openapi = await rest('');
    const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
    reachable = openapi.ok && object(openapi.data?.definitions) && object(openapi.data?.paths);
    add('DATABASE', 'conexão (PostgREST)', reachable ? 'OK' : 'ERROR', reachable ? 'respondendo' : why(openapi));
    if (declared === 'demo') {
      const pool = await rest(DEMO_POOL_READINESS_PATH, service, { headers: { Prefer: 'count=exact' } });
      const status = demoCapacityStatus(pool, now().getTime());
      add('DATABASE', 'capacidade de visitantes', status === 'ok' ? 'OK' : 'ERROR', status === 'ok' ? 'pool sintético disponível no baseline esperado' : `DEMO_WORKSPACES_${status.toUpperCase()} — verificar provisionamento autorizado; não executar reset global`);
    }
    if (reachable) {
      const tables = new Set(Object.keys(openapi.data.definitions || {}));
      const rpcs = new Set(Object.keys(openapi.data.paths || {}).filter((path) => path.startsWith('/rpc/')).map((path) => path.slice(5)));
      const missingTables = REQUIRED_TABLES.filter((table) => !tables.has(table));
      const missingRpcs = REQUIRED_RPCS.filter((rpc) => !rpcs.has(rpc));
      add('DATABASE', 'tabelas obrigatórias', missingTables.length ? 'ERROR' : 'OK', missingTables.length ? `ausentes: ${missingTables.join(', ')}` : `${REQUIRED_TABLES.length} presentes`);
      add('DATABASE', 'funções obrigatórias', missingRpcs.length ? 'ERROR' : 'OK', missingRpcs.length ? `ausentes: ${missingRpcs.join(', ')} — aplique docs/supabase-migrations.json` : `${REQUIRED_RPCS.length} presentes`);
      const version = await rest('fin_settings?select=value&key=eq.schema_version');
      const current = version.ok ? version.data?.[0]?.value || null : null;
      add('DATABASE', 'versão das migrations', current === EXPECTED_SCHEMA_VERSION ? 'OK' : 'ERROR', current ? `${current}${current === EXPECTED_SCHEMA_VERSION ? '' : ` (esperado ${EXPECTED_SCHEMA_VERSION})`}` : `marcador ausente (esperado ${EXPECTED_SCHEMA_VERSION})`);
      // Marcador gravado só pelo seed da demonstração (scripts/demo/seed.mjs).
      // Num banco de piloto ou produção ele nunca existe; na demo ele precisa existir.
      const marker = await rest('fin_settings?select=value&key=eq.deployment_environment');
      const markedAs = marker.ok ? marker.data?.[0]?.value || null : null;
      if (!marker.ok || !Array.isArray(marker.data) || marker.data.length > 1 || (marker.data.length && typeof marker.data[0]?.value !== 'string')) add('DATABASE', 'marcador de ambiente', 'ERROR', 'leitura indisponível ou inválida');
      else if (declared === 'demo') add('DATABASE', 'marcador de ambiente', markedAs === 'demo' ? 'OK' : markedAs ? 'UNSAFE' : 'ERROR', markedAs === 'demo' ? 'banco marcado como demonstração' : markedAs ? `banco marcado como "${markedAs}"` : 'ausente — rode npm run demo:seed neste banco');
      else if (known) add('DATABASE', 'marcador de ambiente', markedAs && markedAs !== declared ? 'UNSAFE' : 'OK', markedAs && markedAs !== declared ? 'banco marcado como outro ambiente' : 'sem marcador de outro ambiente');
      const leaks = [];
      const inconclusive = [];
      for (const table of ANON_PROBES) {
        const probe = await rest(`${table}?select=*&limit=1`, anon);
        if (probe.ok && Array.isArray(probe.data)) {
          if (probe.data.length) leaks.push(table);
        } else if (![401, 403].includes(probe.status) || !['42501', 'PGRST301', 'PGRST302', 'PGRST303'].includes(probe.data?.code)) {
          // A timeout, missing table, malformed success or backend failure is
          // not proof that anonymous access was refused.
          inconclusive.push(table);
        }
      }
      add('DATABASE', 'RLS/grants contra a chave pública', leaks.length ? 'UNSAFE' : inconclusive.length ? 'ERROR' : 'OK', leaks.length ? `anon lê: ${leaks.join(', ')}` : inconclusive.length ? `probes inconclusivos: ${inconclusive.join(', ')}` : `${ANON_PROBES.length} tabelas sensíveis sem leitura anônima`);
      // O que a chave pública enxerga pelo PostgREST (a OpenAPI lista só o que o
      // papel anon pode usar): prova, no projeto real, que o hardening da
      // superfície (docs/supabase-financial-pilot-surface-hardening.sql) valeu.
      const anonSpec = await rest('', anon);
      if (anonSpec.ok && anonSpec.data &&
          [anonSpec.data.definitions, anonSpec.data.paths].every(value => value && typeof value === 'object' && !Array.isArray(value))) {
        const anonRpcs = Object.keys(anonSpec.data.paths || {}).filter((path) => path.startsWith('/rpc/')).map((path) => path.slice(5))
          .filter((rpc) => !ANON_RPC_ALLOWLIST.includes(rpc));
        const anonRelations = Object.keys(anonSpec.data.definitions || {}).filter((name) => /^(fin_|v_)/.test(name) || name === 'artwork_events');
        add('DATABASE', 'RPCs executáveis pela chave pública', anonRpcs.length ? 'UNSAFE' : 'OK', anonRpcs.length
          ? `anon executa: ${anonRpcs.slice(0, 8).join(', ')}${anonRpcs.length > 8 ? ` (+${anonRpcs.length - 8})` : ''}`
          : `só ${ANON_RPC_ALLOWLIST.length} funções puras`);
        add('DATABASE', 'tabelas financeiras e views legadas fora da chave pública', anonRelations.length ? 'UNSAFE' : 'OK', anonRelations.length
          ? `anon alcança: ${anonRelations.slice(0, 8).join(', ')}` : 'nenhuma fin_*, view legada ou artwork_events visível');
      } else add('DATABASE', 'RPCs executáveis pela chave pública', 'ERROR', `superfície anônima não conferida (${why(anonSpec)})`);
    }

    // ---------------------------------------------------------------- STORAGE
    const bucket = await request(`${supabaseUrl}/storage/v1/bucket/${DOCUMENT_BUCKET}`, { key: service });
    if (!bucket.ok || !bucket.data?.id) {
      add('STORAGE', `${DOCUMENT_BUCKET} existe`, 'ERROR', bucket.status === 404 || bucket.status === 400 ? 'bucket ausente — a migration financeira o cria' : why(bucket));
    } else {
      add('STORAGE', `${DOCUMENT_BUCKET} existe`, 'OK', 'presente');
      add('STORAGE', 'bucket privado', bucket.data.public === false ? 'OK' : 'UNSAFE', bucket.data.public === false ? 'public=false' : 'bucket PÚBLICO: documentos acessíveis sem autorização');
      add('STORAGE', 'limite de tamanho', Number(bucket.data.file_size_limit) === DOCUMENT_MAX_BYTES ? 'OK' : 'ERROR', `${bucket.data.file_size_limit ?? 'sem limite'} bytes (esperado ${DOCUMENT_MAX_BYTES})`);
      const mimes = [...(bucket.data.allowed_mime_types || [])].sort();
      const expected = Object.keys(DOCUMENT_MIME_TYPES).sort();
      add('STORAGE', 'tipos permitidos', JSON.stringify(mimes) === JSON.stringify(expected) ? 'OK' : 'ERROR', `${mimes.length} tipos${JSON.stringify(mimes) === JSON.stringify(expected) ? '' : ` (esperado ${expected.length}: PDF, JPG, PNG, XLSX, DOCX)`}`);
    }

    // ------------------------------------------------------------------- AUTH
    const health = await request(`${supabaseUrl}/auth/v1/health`, { key: anon });
    add('AUTH', 'Supabase Auth acessível', health.ok ? 'OK' : 'ERROR', health.ok ? 'respondendo' : why(health));
    const settings = await request(`${supabaseUrl}/auth/v1/settings`, { key: anon });
    if (settings.ok && typeof settings.data?.external?.email === 'boolean' && typeof settings.data?.mailer_autoconfirm === 'boolean') {
      add('AUTH', 'login por e-mail', settings.data.external?.email ? 'OK' : 'ERROR', settings.data.external?.email ? 'habilitado' : 'desabilitado');
      add('AUTH', 'confirmação de e-mail', settings.data.mailer_autoconfirm ? 'UNSAFE' : 'OK', settings.data.mailer_autoconfirm
        ? 'autoconfirm ligado: qualquer um cria conta com e-mail alheio e aceita convite destinado a ele'
        : 'exigida (convite por e-mail exato depende disso)');
    } else add('AUTH', 'configuração do Auth', 'ERROR', `não lida (${why(settings)})`);
    const users = [];
    let usersOk = true;
    for (let page = 1; page <= 20; page += 1) {
      const response = await request(`${supabaseUrl}/auth/v1/admin/users?page=${page}&per_page=500`, { key: service });
      if (!response.ok || !Array.isArray(response.data?.users)) { usersOk = false; break; }
      const batch = Array.isArray(response.data?.users) ? response.data.users : [];
      users.push(...batch);
      if (batch.length < 500) break;
      if (page === 20) usersOk = false;
    }
    const roleOf = (user) => String(user?.app_metadata?.arandu_role || '').toLowerCase();
    const financeOps = users.filter((user) => roleOf(user) === FINANCE_OPS_ROLE);
    // A listagem administrativa não traz os fatores MFA; a leitura por usuário traz.
    const withMfa = [];
    for (const user of financeOps.slice(0, 50)) {
      const detail = await request(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(user.id)}`, { key: service });
      if ((detail.data?.factors || []).some((factor) => factor?.factor_type === 'totp' && factor?.status === 'verified')) withMfa.push(user);
    }
    if (!usersOk) add('AUTH', 'contas de plataforma', 'ERROR', 'lista administrativa de usuários indisponível');

    // ------------------------------------------------------------------ PILOT
    const allowlist = await count('fin_pilot_allowlist');
    add('PILOT', 'allowlist', allowlist > 0 ? 'OK' : 'ERROR', allowlist == null ? 'não lida' : allowlist > 0 ? `${allowlist} entradas` : 'vazia — ninguém consegue criar organização');
    const buyers = await count('fin_organizations', 'kind=eq.BUYER');
    const providers = await count('fin_organizations', 'kind=eq.PROVIDER');
    add('PILOT', 'empresas compradoras', buyers > 0 ? 'OK' : 'WARN', buyers == null ? 'não lida' : `${buyers}`);
    add('PILOT', 'organizações provedoras', providers > 0 ? 'OK' : 'WARN', providers == null ? 'não lida' : `${providers}`);
    const approval = await count('fin_approval_policies', 'required_for_decision=eq.true');
    add('PILOT', 'política de aprovação', approval > 0 ? 'OK' : 'WARN', approval == null ? 'não lida' : approval > 0 ? `${approval} empresa(s) exigem aprovação` : 'nenhuma empresa exige aprovação antes da decisão');
    const operators = await rest('fin_platform_operators?select=user_id');
    const operatorIds = new Set(operators.ok && Array.isArray(operators.data) ? operators.data.map((row) => row.user_id) : []);
    const registeredOps = financeOps.filter((user) => operatorIds.has(user.id));
    const orphanGrants = usersOk ? [...operatorIds].filter((id) => !financeOps.some((user) => user.id === id)).length : 0;
    add('PILOT', 'operadores finance_ops', registeredOps.length ? 'OK' : 'WARN', usersOk ? `${registeredOps.length} com papel e registro${orphanGrants ? `; ${orphanGrants} registro(s) sem papel finance_ops (não abrem o console)` : ''}` : 'não conferido');

    // ------------------------------------------------------------- OPERATIONS
    const readyOps = registeredOps.filter((user) => withMfa.includes(user));
    add('OPERATIONS', 'finance_ops com MFA', readyOps.length ? 'OK' : 'WARN', usersOk ? `${readyOps.length} pronto(s) para o console` : 'não conferido');
    const legacy = users.filter((user) => roleOf(user) === 'operator').length;
    if (legacy) add('OPERATIONS', 'operador legado', 'WARN', `${legacy} conta(s) com arandu_role=operator: admin de arte, sem acesso ao console financeiro`);
    const stuck = await count('fin_document_versions', `status=eq.pending&created_at=lt.${encodeURIComponent(new Date(now().getTime() - 3600_000).toISOString())}`);
    const failed = await count('fin_document_versions', `status=eq.failed&completed_at=gt.${encodeURIComponent(new Date(now().getTime() - 86_400_000).toISOString())}`);
    add('OPERATIONS', 'envios presos (> 1 h)', stuck == null ? 'ERROR' : stuck ? 'WARN' : 'OK', stuck == null ? 'não lido' : `${stuck}`);
    add('OPERATIONS', 'envios com falha (24 h)', failed == null ? 'ERROR' : failed ? 'WARN' : 'OK', failed == null ? 'não lido' : `${failed}`);
  }

  // ------------------------------------------------------------------ EMAIL
  const email = inspectEmailConfiguration(env);
  let emailEnabled = null;
  if (remote && reachable) {
    const setting = await rest('fin_settings?select=value&key=eq.email_enabled');
    emailEnabled = setting.ok ? setting.data?.[0]?.value === 'true' : null;
  }
  const dispatch = flag('ARANDU_EMAIL_DISPATCH_ENABLED');
  add('EMAIL', 'provedor', email.ready ? 'OK' : emailEnabled ? 'ERROR' : 'WARN',
    email.ready ? `${email.provider} pronto` : `não configurado (${email.provider})${emailEnabled ? ' — mas email_enabled=true: avisos ficariam presos na fila' : ' — convites entregues manualmente'}`);
  add('EMAIL', 'email_enabled', emailEnabled == null ? 'WARN' : 'OK', emailEnabled == null ? 'não lido' : String(emailEnabled));
  if (email.ready) add('EMAIL', 'despachante', dispatch ? 'OK' : (emailEnabled ? 'ERROR' : 'WARN'), dispatch ? 'ARANDU_EMAIL_DISPATCH_ENABLED ligado' : 'ARANDU_EMAIL_DISPATCH_ENABLED desligado');
  if (remote && reachable) {
    const dead = await count('transactional_email_outbox', 'status=eq.dead&template=in.(finance_notification,finance_provider_invite)');
    add('EMAIL', 'falhas definitivas na fila', dead == null ? 'ERROR' : dead ? 'WARN' : 'OK', dead == null ? 'não lido' : `${dead}`);
  }

  // ------------------------------------------------------------------- CRON
  const scheduled = (vercelConfig?.crons || []).some((item) => String(item.path).split('?')[0] === '/api/jobs/renewals');
  add('CRON', 'agenda de renovação', scheduled ? 'OK' : 'ERROR', scheduled ? '/api/jobs/renewals em vercel.json' : 'ausente de vercel.json');
  add('CRON', 'segredo do cron', cron.length >= 32 ? 'OK' : 'ERROR', cron.length >= 32 ? 'configurado' : 'ausente ou curto');
  if (remote && reachable) {
    const last = await rest('fin_job_runs?select=status,error_code,finished_at&job=eq.renewals&order=finished_at.desc&limit=1');
    const run = last.ok ? last.data?.[0] : null;
    if (!run) add('CRON', 'última execução', 'WARN', 'nunca executou');
    else {
      const hours = (now().getTime() - Date.parse(run.finished_at)) / 3600_000;
      add('CRON', 'última execução', run.status === 'succeeded' && hours <= 26 ? 'OK' : 'WARN',
        `${run.status}${run.error_code ? ` (${run.error_code})` : ''} há ${Math.max(0, Math.round(hours))} h`);
    }
  }

  // ------------------------------------------------------ app publicada
  if (/^https:\/\//.test(siteUrl)) {
    const probe = (path) => request(`${siteUrl}${path}`);
    const [health, readiness, products, renewals, legacyForms] = await Promise.all([probe('/api/health'), probe('/api/health?probe=ready'), probe('/api/finance/products'), probe('/api/jobs/renewals'), probe('/api/forms')]);
    add('OPERATIONS', 'API publicada', health.ok ? 'OK' : 'ERROR', health.ok ? '/api/health respondendo' : why(health));
    const runtime = resolveRuntime(env);
    const release = health.data?.release;
    const localRehearsal = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(siteUrl).hostname) && expectedCommit === null;
    const identityOk = health.ok && health.data?.ok === true && release?.environment === declared
      && release?.mode === runtime.mode && release?.datasource === 'supabase' && release?.misconfigured === false
      && (localRehearsal || (release?.branch === CANONICAL_BRANCH && /^[a-f0-9]{40}$/.test(release?.commit || '')));
    add('OPERATIONS', 'identidade do release publicado', identityOk ? 'OK' : 'ERROR', identityOk ? (localRehearsal ? 'runtime local conferido; sem atestação de branch/SHA hospedado' : 'ambiente, runtime, banco, main e SHA conferidos') : 'health sem identidade válida do ambiente hospedado');
    if (expectedCommit !== null) {
      const matches = /^[a-f0-9]{40}$/.test(expectedCommit) && identityOk && release.commit === expectedCommit;
      add('OPERATIONS', 'SHA esperado do release', matches ? 'OK' : 'ERROR', matches ? 'SHA exato conferido' : 'SHA esperado inválido ou diferente do deploy público');
    }
    // A healthy datasource reached directly by the operator does not prove the
    // deployed app uses it. Its own readiness and identity must agree as well.
    const readyIdentity = readiness.data?.release;
    const appReady = readiness.ok && readiness.data?.ok === true && readiness.data?.status === 'ready' && identityOk
      && ['environment', 'mode', 'datasource', 'branch', 'commit', 'misconfigured'].every(key => readyIdentity?.[key] === release?.[key]);
    add('OPERATIONS', 'readiness do release publicado', appReady ? 'OK' : 'ERROR', appReady
      ? 'dependências do app prontas na mesma identidade; não substitui canário ou jornada'
      : `readiness ausente, divergente ou não pronta (${why(readiness)})`);
    add('OPERATIONS', 'API financeira', products.ok ? 'OK' : 'ERROR', products.ok ? '/api/finance/products respondendo'
      : `${why(products)}${products.data?.code ? ` ${products.data.code}` : ''}${products.data?.code === 'rate_limit_unavailable' ? ' — consume_rate_limit ausente no banco' : ''}`);
    // 'route_not_found' depois da remoção do runtime de arte; 'legacy_surface_closed' em deploy anterior.
    const legacyClosed = legacyForms.status === 404 && ['route_not_found', 'legacy_surface_closed'].includes(legacyForms.data?.code);
    add('OPERATIONS', 'rotas legadas de arte fechadas', legacyClosed ? 'OK' : 'ERROR',
      legacyClosed ? '/api/forms responde 404 no piloto'
        : `/api/forms ${why(legacyForms)} — a vertical de arte gravaria no banco do piloto (deploy sem ARANDU_ENV=pilot?)`);
    const requestId = products.headers?.get?.('x-request-id') || '';
    add('OPERATIONS', 'identificador de requisição', /^[A-Za-z0-9-]{8,80}$/.test(requestId) ? 'OK' : 'WARN',
      requestId ? 'X-Request-ID devolvido pela API financeira' : 'API financeira sem X-Request-ID — erros não rastreáveis nos logs');
    add('OPERATIONS', 'rota do cron', renewals.status === 401 && renewals.data?.code === 'cron_unauthorized' ? 'OK' : 'ERROR',
      renewals.status === 401 && renewals.data?.code === 'cron_unauthorized' ? 'chega ao código e exige segredo' : `${why(renewals)} (esperado 401 cron_unauthorized)`);
  }

  const levels = checks.map((check) => check.level);
  const result = levels.includes('UNSAFE') ? 'UNSAFE' : levels.includes('ERROR') ? 'NO-GO' : 'GO';
  const summary = Object.fromEntries(['OK', 'WARN', 'ERROR', 'UNSAFE'].map((level) => [level.toLowerCase(), levels.filter((item) => item === level).length]));
  return { tool: 'arandu-financial-pilot-doctor', generated_at: now().toISOString(), environment: declared || null, result, exit_code: EXIT[result], summary, checks };
}

export function formatDoctor(report) {
  const lines = ['ARANDU FINANCIAL PILOT DOCTOR', ''];
  for (const category of CATEGORIES) {
    const rows = report.checks.filter((check) => check.category === category);
    if (!rows.length) continue;
    lines.push(category);
    for (const row of rows) lines.push(`[${row.level}]${' '.repeat(Math.max(1, 7 - row.level.length))}${row.name}${row.detail ? ` — ${row.detail}` : ''}`);
    lines.push('');
  }
  lines.push('RESULT', `${report.result} (exit ${report.exit_code}) — ${report.summary.ok} OK, ${report.summary.warn} WARN, ${report.summary.error} ERROR, ${report.summary.unsafe} UNSAFE`);
  return lines.join('\n');
}

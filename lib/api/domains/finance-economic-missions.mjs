import { HttpError, json, readBody, clean } from '../../api-core.mjs';
import { adminSupabaseRpc, hasSupabaseAccess } from '../../supabase.mjs';
import { requireUuid, query, rest, rpc, upstream, memberOrganization } from './finance-core.mjs';
import { readEconomicImpact, scopeAccess, scopeFrom, premisesFrom } from './finance-economic-twin.mjs';
import { planEconomicMission } from '../../finance/economic-mission-plan.mjs';
import { executeReasonText } from '../../finance/economic-mission-copy.mjs';
import { STEP_COLUMNS, entityLabel, loadInvestigation, reproductionHash, runInvestigationTool, stepPayload } from './finance-economic-investigations.mjs';
import { declaredContext, impactBody } from './finance-economic-agent.mjs';

// Missão econômica supervisionada (ARA-43): alteração econômica → leitura integrada recalculada
// no servidor → materialidade → plano com alternativas → aprovação humana da versão exata →
// execução de um único efeito interno (tarefa) com lease/fencing → verificação → encerramento.
//
// Autoridade: papéis, escopo, segregação, versão, hash do plano, expiração e lease são
// verificados no banco (docs/supabase-financial-economic-missions.sql). A leitura vem sempre
// do servidor; valores, hashes, materialidade, aprovação ou permissões do cliente não valem.
// Todas as transições usam o JWT do usuário (RLS, papel, entidade, segregação). A única
// chamada privilegiada é a atestação: depois de recalcular a leitura, o servidor grava com
// service_role uma evidência curta e de uso único, em nome do usuário da sessão verificada
// (fin_economic_mission_attest_*). Proposta e primeira execução só aceitam essa evidência,
// então uma chamada direta ao PostgREST não substitui a revalidação. A chave de serviço
// nunca sai do servidor e não é usada para nenhuma outra operação da missão.
//
// Motor (Frente A): missões com origin_kind='policy' são propostas pelo job economic_missions a
// partir de eventos materiais do monitor DI (lib/finance/economic-mission-intake.mjs). Não têm
// autor humano nem atestação: a primeira execução manda p_attestation nulo e o banco revalida
// política, captura e contexto econômico. Aprovação continua humana e passa pelas mesmas RPCs.
//
// GET  /api/finance/economic-missions?organization_id&legal_entity_id[&mission_id]
// GET  /api/finance/economic-missions?organization_id&queue=decisions   (propostas aguardando decisão)
// POST /api/finance/economic-missions/propose?organization_id&legal_entity_id&as_of
// POST /api/finance/economic-missions/propose-from-investigation { organization_id, investigation_id, investigation_version, seq, threshold_amount, threshold_source, confirm }
// POST /api/finance/economic-missions/decide   { organization_id, mission_id, version, plan_hash, decision, note }
// POST /api/finance/economic-missions/cancel   { organization_id, mission_id, version, reason }
// POST /api/finance/economic-missions/execute  { organization_id, mission_id }

export const MISSION_COLUMNS = 'id,organization_id,legal_entity_id,kind,state,version,objective,origin,inputs,as_of,reading_fingerprint,plan,plan_hash,materiality,proposed_by,proposed_at,decided_by,decided_at,decision_note,approved_plan_hash,approval_expires_at,lease_expires_at,fence,claimed_by,task_id,evidence,closed_reason,closed_at,created_at,updated_at,origin_kind,source_event_id,policy_event_id,policy_authorized_by,proposed_by_job,priority,proposal_authorization_id,proposal_authorized_by';
const LEASE_SECONDS = 60;
export const MISSION_ERRORS = [
  [/mission not found/i, 404, 'Missão não encontrada ou fora do seu escopo.', 'mission_not_found'],
  [/mission version conflict/i, 409, 'A missão mudou desde que você a abriu. Recarregue antes de decidir.', 'mission_version_conflict'],
  [/mission state conflict/i, 409, 'A missão não está mais neste estado. Recarregue.', 'mission_state_conflict'],
  [/mission segregation/i, 403, 'Quem propôs a missão não pode aprová-la.', 'mission_segregation'],
  [/mission in execution/i, 409, 'A missão está em execução. Aguarde a verificação.', 'mission_in_execution'],
  [/mission lease invalid/i, 409, 'A execução perdeu a reserva (outro executor ou prazo vencido). Tente executar de novo.', 'mission_lease_invalid'],
  [/mission attestation invalid/i, 409, 'A leitura recalculada expirou ou não vale para esta missão. Tente de novo.', 'mission_attestation_invalid'],
  [/invalid mission/i, 400, 'Dados da missão inválidos.', 'invalid_mission'],
  [/invalid legal entity/i, 400, 'Entidade inválida, arquivada ou fora do seu escopo.', 'invalid_legal_entity']
];

async function missionRpc(token, name, body) {
  try { return await upstream(rpc(token, name, body)); }
  catch (error) {
    const raw = String(error?.details?.message || error?.message || '');
    for (const [pattern, status, message, code] of MISSION_ERRORS) if (pattern.test(raw)) throw new HttpError(status, message, code);
    throw error;
  }
}

/** Evidência do servidor: só existe com a chave de serviço configurada; sem ela, nada é proposto nem executado. */
async function attest(name, body) {
  if (!hasSupabaseAccess('admin')) throw new HttpError(503, 'Revalidação econômica indisponível neste ambiente.', 'mission_attestation_unavailable');
  const id = await upstream(adminSupabaseRpc(name, body));
  return requireUuid(id, 'attestation');
}

export async function loadMission(token, organizationId, missionId) {
  const row = (await rest(token, `fin_economic_missions?select=${MISSION_COLUMNS}&organization_id=eq.${organizationId}&id=eq.${missionId}&limit=1`))?.[0];
  if (!row) throw new HttpError(404, 'Missão não encontrada ou fora do seu escopo.', 'mission_not_found');
  return row;
}

export async function missionEvents(token, organizationId, missionId) {
  return rest(token, `fin_events?select=id,event_type,actor_id,metadata,happened_at&organization_id=eq.${organizationId}&entity_type=eq.economic_mission&entity_id=eq.${missionId}&order=happened_at.asc,id.asc&limit=200`);
}

/** Parâmetros declarados que o servidor usa para recalcular a leitura; nada calculado vem daqui. */
function declaredInputs(body, asOf) {
  const inputs = {
    as_of: asOf,
    shock_pp: body.shock_pp ?? '0',
    window_business_days: body.window_business_days ?? 21,
    holidays: body.holidays ?? 'nenhum',
    premises: premisesFrom(body.premises)
  };
  if (typeof inputs.shock_pp !== 'string' || !Number.isInteger(inputs.window_business_days) || typeof inputs.holidays !== 'string') {
    throw new HttpError(400, 'Parâmetros da leitura inválidos.', 'invalid_mission_inputs');
  }
  return inputs;
}

async function handlePropose(req, res, { token, session, headers, fetchSgs }) {
  const params = query(req);
  const { org, entity } = await scopeAccess(token, params);
  const asOf = scopeFrom(params);
  const body = await readBody(req);
  const inputs = declaredInputs(body, asOf);
  return proposeFromReading(res, { token, session, headers, fetchSgs, org, entity, asOf, inputs, body,
    trigger: 'Pedido manual do usuário; sem disparo automático por nova observação' });
}

/**
 * Recalcula a leitura no servidor, planeja, atesta e propõe. Origem e entradas vêm só do servidor;
 * `investigation` (quando houver) já foi carregada e reproduzida pelo chamador.
 */
async function proposeFromReading(res, { token, session, headers, fetchSgs, org, entity, asOf, inputs, body, trigger, investigation = null }) {
  const { reading, sourceStatus } = await readEconomicImpact(token, { org, entity, asOf, body: inputs, fetchSgs });
  const planned = planEconomicMission({ reading, organizationId: org, entityId: entity, thresholdAmount: clean(body.threshold_amount), thresholdSource: body.threshold_source });
  if (!planned.ok) {
    // Sem materialidade ou sem dado suficiente não há missão: a resposta diz por quê.
    const status = planned.reason === 'materiality_invalid' ? 400 : 200;
    return json(res, status, { ok: false, created: false, reason: planned.reason, detail: planned.detail ?? null, source_status: sourceStatus, calculation: reading.calculation }, headers);
  }
  const origin = {
    event: 'cdi_shock_scenario',
    shock_pp: reading.alternative?.shock_pp ?? null,
    baseline_annual_di_pct: reading.baseline?.annual_di_pct ?? null,
    series: 'BCB SGS 12',
    collected_at: reading.baseline?.collected_at ?? null,
    reading_methodology: reading.methodology,
    // O que é observado, premissa humana, cálculo do servidor, inferência e decisão.
    provenance: {
      observed: 'Série oficial BCB SGS 12 (CDI) e contratos cadastrados',
      human_premises: ['choque declarado', 'janela', 'feriados', 'premissas de contrato', 'limiar de materialidade e sua fonte'],
      server_computed: `${reading.methodology} recalculada no servidor`,
      inference: 'Plano economic-mission-plan-v1 (determinístico)',
      decision: 'Pendente de aprovação humana',
      trigger
    },
    ...(investigation ? { investigation } : {})
  };
  const attestation = await attest('fin_economic_mission_attest_reading', {
    p_actor: session.user.id, p_org: org, p_entity: entity, p_as_of: asOf, p_fingerprint: planned.fingerprint,
    p_inputs: inputs, p_origin: origin, p_plan: planned.plan
  });
  const created = await missionRpc(token, 'fin_economic_mission_propose', { p_attestation: attestation });
  const mission = await loadMission(token, org, requireUuid(created?.id, 'mission_id'));
  // Reenvio da mesma leitura reaproveita a missão existente, com a origem que ela já tinha: o vínculo
  // com esta investigação só é afirmado quando está gravado na própria missão.
  const linked = investigation ? mission.origin?.investigation?.id === investigation.id && mission.origin?.investigation?.step_seq === investigation.step_seq : null;
  return json(res, created?.reused ? 200 : 201, { ok: true, created: !created?.reused, reused: Boolean(created?.reused), mission,
    ...(investigation ? { investigation_linked: linked, ...(linked ? {} : { link_note: 'Já existe uma missão aberta com a mesma leitura e o mesmo plano; ela foi reaproveitada e mantém a origem com que foi proposta.' }) } : {}) }, headers);
}

// Elegível para originar missão: o único efeito do catálogo (revisão interna do serviço da dívida) nasce
// da leitura de choque no CDI. Outras ferramentas não originam missão.
export const MISSION_SOURCE_TOOLS = Object.freeze(['calculate_cdi_impact']);
const INVESTIGATION_STATES_FOR_MISSION = new Set(['open', 'consolidated']);

/**
 * POST /api/finance/economic-missions/propose-from-investigation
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
  if (!MISSION_SOURCE_TOOLS.includes(step.tool)) throw new HttpError(409, 'Esta etapa não origina missão: só a leitura de choque no CDI alimenta a revisão do serviço da dívida.', 'step_not_eligible');
  if (step.status !== 'ok') throw new HttpError(409, 'Etapa sem resultado (sem cobertura ou com erro) não origina missão.', 'step_without_result');
  if (step.premises_version !== investigation.premises_version) throw new HttpError(409, 'A etapa usou premissas de uma versão anterior. Execute-a de novo com as premissas vigentes.', 'step_premises_outdated');
  const premisesHash = await upstream(rpc(token, 'fin_economic_investigation_hash', { p_value: investigation.premises }));
  if (premisesHash !== step.premises_hash) throw new HttpError(409, 'As premissas registradas na etapa diferem das vigentes.', 'step_premises_outdated');
  // O resultado gravado tem de bater com o próprio hash atestado: resultado alterado depois da gravação não vale.
  const storedHash = await upstream(rpc(token, 'fin_economic_investigation_hash', { p_value: step.result }));
  if (storedHash !== step.result_hash) throw new HttpError(409, 'O resultado gravado na etapa não confere com o hash atestado.', 'step_evidence_tampered');
  if (enforceRateLimit) await enforceRateLimit(req, 'finance-economic-investigation-user', 60, 600000, session.user.id);
  // Reprodução: mesma ferramenta, mesmos parâmetros, corte e premissas, recalculada agora no servidor.
  const outcome = await runInvestigationTool({ token, investigation, label: await entityLabel(token, investigation), tool: step.tool, args: step.args, fetchSgs });
  const payload = stepPayload(outcome);
  const currentHash = await reproductionHash(token, payload.result);
  if (payload.status !== 'ok' || currentHash !== (await reproductionHash(token, step.result))) {
    throw new HttpError(409, 'A etapa não se reproduz com os dados atuais (registro novo, revisão de fonte ou resultado gravado alterado). Execute-a de novo antes de propor.', 'step_not_reproduced');
  }
  const declared = declaredContext(investigation.premises ?? {});
  const inputs = { as_of: investigation.as_of, ...impactBody(declared, step.args?.shock_pp) };
  const link = {
    id: investigation.id, objective_kind: investigation.objective_kind, title: investigation.title, state: investigation.state,
    version: investigation.version, as_of: investigation.as_of, premises_version: investigation.premises_version, premises_hash: step.premises_hash,
    step_seq: step.seq, step_id: step.id, tool: step.tool, args: step.args ?? {}, result_hash: step.result_hash, computed_at: step.computed_at,
    coverage: step.coverage ?? null, coverage_gaps: step.coverage_gaps ?? [], methodologies: step.methodologies ?? [],
    sources: (step.sources ?? []).slice(0, 8).map((s) => ({ label: s.label ?? null, basis: s.basis ?? null, methodology: s.methodology ?? null })),
    reproduced: true, reproduction_hash: currentHash, reproduction_basis: 'resultado sem instantes de coleta (collected_at)',
    eligibility: 'calculate_cdi_impact com resultado, premissas vigentes e reprodução idêntica no servidor',
    confirmed_by: session.user.id
  };
  return proposeFromReading(res, { token, session, headers, fetchSgs, org, entity, asOf: investigation.as_of, inputs, body,
    trigger: `Proposta confirmada pela pessoa a partir da investigação (etapa ${step.seq}); sem criação automática`, investigation: link });
}

async function handleDecide(req, res, { token, headers }) {
  const body = await readBody(req);
  const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
  const missionId = requireUuid(body.mission_id, 'mission_id');
  if (!['approve', 'reject'].includes(body.decision) || !Number.isInteger(body.version) || typeof body.plan_hash !== 'string') {
    throw new HttpError(400, 'Informe decisão, versão e plano exibido.', 'invalid_mission_decision');
  }
  await missionRpc(token, 'fin_economic_mission_decide', {
    p_mission: missionId, p_version: body.version, p_plan_hash: body.plan_hash, p_decision: body.decision,
    p_note: typeof body.note === 'string' ? body.note.slice(0, 500) : null, p_ttl_minutes: 240
  });
  return json(res, 200, { ok: true, mission: await loadMission(token, organization.id, missionId) }, headers);
}

async function handleCancel(req, res, { token, headers }) {
  const body = await readBody(req);
  const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
  const missionId = requireUuid(body.mission_id, 'mission_id');
  if (!Number.isInteger(body.version)) throw new HttpError(400, 'Informe a versão exibida.', 'invalid_mission_decision');
  await missionRpc(token, 'fin_economic_mission_cancel', { p_mission: missionId, p_version: body.version, p_reason: typeof body.reason === 'string' ? body.reason.slice(0, 200) : null });
  return json(res, 200, { ok: true, mission: await loadMission(token, organization.id, missionId) }, headers);
}

/**
 * Executor supervisionado. Ordem: missão elegível → leitura recalculada (só antes do efeito) →
 * reivindicação com lease/fencing (aprovação, versão, hash e prazo conferidos no banco) →
 * único efeito permitido (tarefa, com reconciliação pela chave) → leitura da tarefa sob RLS →
 * verificação no banco → encerramento. Falha no meio deixa a missão recuperável: a próxima
 * execução, depois da lease, reconcilia sem duplicar o efeito.
 */
async function handleExecute(req, res, { token, session, headers, fetchSgs }) {
  const body = await readBody(req);
  const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
  const missionId = requireUuid(body.mission_id, 'mission_id');
  const mission = await loadMission(token, organization.id, missionId);
  if (!['approved', 'executing', 'verifying'].includes(mission.state)) {
    throw new HttpError(409, 'Esta missão não está aprovada para execução.', 'mission_not_executable');
  }
  // Antes do efeito, a decisão só vale para a mesma leitura: o servidor recalcula agora.
  let attestation = null;
  // Proposta automática: o banco revalida política e contexto; nenhuma evidência é enviada.
  if (!mission.task_id && mission.origin_kind !== 'policy') {
    const { reading } = await readEconomicImpact(token, {
      org: organization.id, entity: mission.legal_entity_id, asOf: mission.as_of, body: mission.inputs, fetchSgs
    });
    const replanned = planEconomicMission({ reading, organizationId: organization.id, entityId: mission.legal_entity_id,
      thresholdAmount: mission.materiality?.threshold_amount, thresholdSource: mission.materiality?.threshold_source });
    const fingerprint = replanned.ok ? replanned.fingerprint : `${'0'.repeat(63)}1`;
    attestation = await attest('fin_economic_mission_attest_execution', {
      p_actor: session.user.id, p_mission: missionId, p_mission_version: mission.version,
      p_plan_hash: mission.approved_plan_hash, p_fingerprint: fingerprint
    });
  }
  const claim = await missionRpc(token, 'fin_economic_mission_claim', { p_mission: missionId, p_attestation: attestation, p_lease_seconds: LEASE_SECONDS });
  if (!claim?.ok) {
    const reason = claim?.reason || 'not_executable';
    return json(res, 409, { ok: false, reason, code: reason, error: executeReasonText(reason), mission: await loadMission(token, organization.id, missionId) }, headers);
  }
  const lease = { p_mission: missionId, p_fence: claim.fence, p_token: claim.lease_token };
  const effect = await missionRpc(token, 'fin_economic_mission_perform', lease);
  if (effect?.ok === false) {
    const reason = effect.reason || 'not_executable';
    return json(res, 409, { ok: false, reason, code: reason, error: executeReasonText(reason), mission: await loadMission(token, organization.id, missionId) }, headers);
  }
  const taskId = requireUuid(effect?.task_id, 'task_id');
  // Observa o efeito pelo mesmo caminho de leitura de tarefas do produto (RLS do usuário).
  const task = (await rest(token, `fin_tasks?select=id,title,status,related_type,related_id,legal_entity_id,created_at&organization_id=eq.${organization.id}&id=eq.${taskId}&limit=1`))?.[0];
  if (!task || task.related_type !== 'economic_mission' || task.related_id !== missionId) {
    throw new HttpError(409, 'A tarefa criada não pôde ser confirmada. Execute novamente para reconciliar.', 'mission_effect_unconfirmed');
  }
  const verified = await missionRpc(token, 'fin_economic_mission_verify', lease);
  const after = await loadMission(token, organization.id, missionId);
  const failure = verified?.ok ? {} : { code: verified?.reason, error: executeReasonText(verified?.reason) };
  return json(res, verified?.ok ? 200 : 409, { ok: Boolean(verified?.ok), reason: verified?.reason ?? null, ...failure, reconciled: Boolean(effect.reconciled), task, mission: after }, headers);
}

const TIER_RANK = { alta: 0, media: 1, base: 2 };
/** Ordem objetiva: faixa de prioridade, depois magnitude estimada, depois a proposta mais antiga. */
export function sortDecisionQueue(rows) {
  const tier = (row) => TIER_RANK[row.priority?.tier] ?? 3;
  const impact = (row) => {
    const raw = row.priority?.impact_cents ?? (row.materiality?.estimated_magnitude != null ? Math.round(Number(row.materiality.estimated_magnitude) * 100) : null);
    const n = Number(raw);
    return Number.isFinite(n) ? n : -1;
  };
  return [...rows].sort((a, b) => tier(a) - tier(b) || impact(b) - impact(a) || String(a.created_at).localeCompare(String(b.created_at)));
}

/** Autorização de propostas automáticas (separada do monitoramento): declarada por um
 * administrador do grupo com o próprio JWT, versionada e revogável; só permite propor. */
async function handleAutopropose(req, res, { token, headers }) {
  const body = await readBody(req);
  const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
  const entity = requireUuid(body.legal_entity_id, 'legal_entity_id').toLowerCase();
  if (typeof body.enabled !== 'boolean') throw new HttpError(400, 'Informe se as propostas automáticas ficam ativas.', 'invalid_mission');
  const expected = body.expected == null ? null : requireUuid(body.expected, 'expected');
  let result;
  try {
    result = await upstream(rpc(token, 'fin_economic_mission_authorize_proposals',
      { p_org: organization.id, p_entity: entity, p_enabled: body.enabled, p_expected: expected }));
  } catch (error) {
    const raw = String(error?.details?.message || error?.message || '');
    if (/version conflict/i.test(raw)) throw new HttpError(409, 'A autorização de propostas mudou desde que você a abriu. Recarregue.', 'proposal_authorization_conflict');
    if (/forbidden/i.test(raw)) throw new HttpError(403, 'Só administradores do grupo autorizam propostas automáticas.', 'proposal_authorization_forbidden');
    throw error;
  }
  return json(res, 200, { ok: true, authorization: await proposalAuthorization(token, organization.id, entity), closed_missions: Number(result?.closed_missions || 0) }, headers);
}

async function proposalAuthorization(token, organizationId, entity) {
  const row = (await rest(token, `fin_events?select=id,actor_id,happened_at,metadata&organization_id=eq.${organizationId}&entity_type=eq.legal_entity&entity_id=eq.${entity}&event_type=eq.mission_proposal_authorization&order=happened_at.desc,id.desc&limit=1`))?.[0];
  if (!row) return { id: null, enabled: false, authorized_by: null, changed_at: null };
  return { id: row.id, enabled: row.metadata?.enabled === true, authorized_by: row.actor_id, changed_at: row.happened_at, grants: row.metadata?.grants ?? null };
}

async function handleList(req, res, { token, headers }) {
  const params = query(req);
  const organization = await memberOrganization(token, params.get('organization_id'), ['BUYER']);
  if (params.has('mission_id')) {
    const missionId = requireUuid(params.get('mission_id'), 'mission_id');
    const mission = await loadMission(token, organization.id, missionId);
    const [events, task] = await Promise.all([
      missionEvents(token, organization.id, missionId),
      mission.task_id ? rest(token, `fin_tasks?select=id,title,status,created_at&organization_id=eq.${organization.id}&id=eq.${mission.task_id}&limit=1`).then((rows) => rows?.[0] ?? null) : null
    ]);
    return json(res, 200, { ok: true, mission, events: events || [], task }, headers);
  }
  if (params.get('authorization') === 'proposals') {
    const entity = requireUuid(params.get('legal_entity_id'), 'legal_entity_id').toLowerCase();
    return json(res, 200, { ok: true, authorization: await proposalAuthorization(token, organization.id, entity) }, headers);
  }
  if (params.get('queue') === 'decisions') {
    // Central de decisões: propostas abertas nas entidades visíveis (RLS), ordenadas por
    // prioridade declarada (mission-priority-v1) e, dentro dela, por magnitude e antiguidade.
    const rows = await rest(token, `fin_economic_missions?select=${MISSION_COLUMNS}&organization_id=eq.${organization.id}&state=eq.proposed&order=created_at.asc&limit=100`);
    return json(res, 200, { ok: true, rows: sortDecisionQueue(rows || []) }, headers);
  }
  const entity = requireUuid(params.get('legal_entity_id'), 'legal_entity_id').toLowerCase();
  const rows = await rest(token, `fin_economic_missions?select=${MISSION_COLUMNS}&organization_id=eq.${organization.id}&legal_entity_id=eq.${entity}&order=created_at.desc&limit=20`);
  return json(res, 200, { ok: true, rows: rows || [] }, headers);
}

/** @returns {Promise<boolean>} true quando a rota foi tratada aqui. */
export async function handleEconomicMissions(req, res, { resource, sub, token, session, headers, fetchSgs = fetch, enforceRateLimit = null }) {
  if (resource !== 'economic-missions') return false;
  const context = { token, session, headers, fetchSgs, enforceRateLimit };
  if (!sub && req.method === 'GET') { await handleList(req, res, context); return true; }
  if (req.method !== 'POST') return false;
  if (sub === 'propose') { await handlePropose(req, res, context); return true; }
  if (sub === 'propose-from-investigation') { await handleProposeFromInvestigation(req, res, context); return true; }
  if (sub === 'decide') { await handleDecide(req, res, context); return true; }
  if (sub === 'cancel') { await handleCancel(req, res, context); return true; }
  if (sub === 'autopropose') { await handleAutopropose(req, res, context); return true; }
  if (sub === 'execute') { await handleExecute(req, res, context); return true; }
  return false;
}

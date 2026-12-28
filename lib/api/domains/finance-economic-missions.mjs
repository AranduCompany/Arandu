import { HttpError, json, readBody, clean } from '../../api-core.mjs';
import { adminSupabaseRpc, hasSupabaseAccess } from '../../supabase.mjs';
import { pagedRows } from './finance-paged-rows.mjs';
import { requireUuid, query, rest, rpc, upstream, memberOrganization } from './finance-core.mjs';
import { facilitiesOf, readEconomicImpact, scopeAccess, scopeFrom, premisesFrom } from './finance-economic-twin.mjs';
import { planDivergenceMission, DIVERGENCE_MISSION_KIND } from '../../finance/economic-divergence-mission.mjs';
import { planEconomicMission } from '../../finance/economic-mission-plan.mjs';
import { planIndicatorMission } from '../../finance/indicator-mission-plan.mjs';
import { executeReasonText } from '../../finance/economic-mission-copy.mjs';
import { INDICATOR_EVENT, isIndicatorMission, missionIndicator, OPEN_MISSION_STATES } from '../../finance/mission-state.mjs';
import { EVENT_OF } from '../../finance/economic-event-copy.mjs';
import { readRelatives } from './finance-economic-structure.mjs';
import { readEconomicChain } from './finance-impact-chain.mjs';
import { missionOutcome, comparisonWindows, OUTCOME_PORTFOLIO } from '../../finance/economic-mission-outcome.mjs';
import { followUpReview, followUpChanges } from '../../finance/economic-divergence-followup.mjs';
import { reevaluationSchedule } from '../../finance/economic-mission-reevaluation.mjs';
import { buildOperationsQueue } from '../../finance/economic-operations-queue.mjs';
import { divergenceEvidence, evidenceKnownUntil } from '../../finance/divergence-evidence.mjs';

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
// GET  /api/finance/economic-missions?organization_id&queue=operations[&legal_entity_id]   (o que precisa de ação, só leitura)
// POST /api/finance/economic-missions/propose?organization_id&legal_entity_id&as_of
// Proposta a partir de investigação: POST /api/finance/economic-investigations/propose-mission (finance-economic-investigations.mjs).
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
export async function proposeFromReading(res, { token, session, headers, fetchSgs, org, entity, asOf, inputs, body, trigger, investigation = null, verifyReading = null }) {
  const { reading, sourceStatus } = await readEconomicImpact(token, { org, entity, asOf, body: inputs, fetchSgs });
  // Origem declarada tem de corresponder à leitura efetivamente calculada; o chamador confere antes da atestação.
  if (verifyReading) await verifyReading(reading);
  const planned = planEconomicMission({ reading, organizationId: org, entityId: entity, thresholdAmount: clean(body.threshold_amount), thresholdSource: body.threshold_source });
  if (!planned.ok) {
    // Sem materialidade ou sem dado suficiente não há missão: a resposta diz por quê.
    const status = planned.reason === 'materiality_invalid' ? 400 : 200;
    return json(res, status, { ok: false, created: false, reason: planned.reason, detail: planned.detail ?? null, source_status: sourceStatus, calculation: reading.calculation }, headers);
  }
  await refuseOtherIndicator(token, org, entity, 'cdi');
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

/** A cadeia do indicador, recalculada agora no corte da missão ou da investigação. */
// Com as unidades e a empresa acima: a cláusula delas também pode medir esta dívida.
const chainAt = async (token, org, entity, asOf, indicator) => (await readEconomicChain(token, { org, entity, asOf, names: new Map([[entity, null]]), ...await readRelatives(token, { org, entity }) }, indicator)).transmission;

/**
 * O banco mantém uma missão de dívida aberta por entidade, e a proposta nova encerra a anterior. Isso vale para uma leitura mais nova do
 * mesmo indicador; uma missão de dólar não pode encerrar a de CDI, nem o contrário.
 */
async function refuseOtherIndicator(token, org, entity, indicator) {
  const open = await rest(token, `fin_economic_missions?select=id,kind,state,origin&organization_id=eq.${org}&legal_entity_id=eq.${entity}&kind=eq.debt_service_review&state=in.(${OPEN_MISSION_STATES.join(',')})&limit=5`);
  const other = (open || []).find((row) => missionIndicator(row) !== indicator);
  if (other) throw new HttpError(409, `Esta entidade já tem uma missão ${EVENT_OF[missionIndicator(other)] ?? 'de dívida'} em andamento. Conclua ou encerre essa missão antes de propor a ${EVENT_OF[indicator]}.`, 'mission_other_indicator_open');
}

/** Propõe revisão da dívida a partir da cadeia de um acontecimento, já reproduzida pelo chamador. Selic não tem valor e não chega aqui. */
export async function proposeFromIndicator(res, { token, session, headers, org, entity, investigation, step, payload, body, link, stillValid }) {
  const { indicator } = step.args, asOf = investigation.as_of;
  const transmission = await chainAt(token, org, entity, asOf, indicator);
  // A leitura da missão é outra consulta: tem de trazer o mesmo acontecimento e o mesmo efeito que a etapa reproduzida.
  const shown = payload.result?.data ?? {};
  const same = transmission.event.id === shown.event_id && (transmission.flow.total ?? null) === (shown.effect?.installments_brl ?? null) && (transmission.flow.stock ?? null) === (shown.effect?.balance_brl ?? null);
  if (!same) throw new HttpError(409, 'A fonte econômica mudou entre a reprodução da etapa e o cálculo da proposta. Tente de novo.', 'mission_reading_diverged');
  const planned = planIndicatorMission({ transmission, organizationId: org, entityId: entity, asOf, thresholdAmount: clean(body.threshold_amount), thresholdSource: body.threshold_source });
  if (!planned.ok) return json(res, planned.reason === 'materiality_invalid' ? 400 : 200, { ok: false, created: false, reason: planned.reason, detail: planned.detail ?? null }, headers);
  await refuseOtherIndicator(token, org, entity, indicator);
  await stillValid();
  const { event } = transmission;
  const attestation = await attest('fin_economic_mission_attest_reading', {
    p_actor: session.user.id, p_org: org, p_entity: entity, p_as_of: asOf, p_fingerprint: planned.fingerprint, p_inputs: { as_of: asOf, indicator, event_id: event.id },
    p_origin: {
      event: INDICATOR_EVENT, indicator, event_id: event.id, series: `BCB SGS ${event.source.series}`, reading_methodology: transmission.methodology,
      provenance: { observed: `Série oficial BCB SGS ${event.source.series} e contratos cadastrados`, human_premises: ['limiar de materialidade e sua fonte'], server_computed: `${transmission.methodology} recalculada no servidor`,
        inference: 'Plano economic-mission-plan-v1 (determinístico)', decision: 'Pendente de aprovação humana', trigger: `Proposta confirmada pela pessoa a partir da investigação (etapa ${step.seq}); sem criação automática` },
      investigation: link
    }, p_plan: planned.plan
  });
  return proposed(res, { token, headers, org, attestation, investigation, step });
}

async function proposed(res, { token, headers, org, attestation, investigation, step }) {
  const created = await missionRpc(token, 'fin_economic_mission_propose', { p_attestation: attestation });
  const mission = await loadMission(token, org, requireUuid(created?.id, 'mission_id'));
  const linked = mission.origin?.investigation?.id === investigation.id && mission.origin?.investigation?.step_seq === step.seq;
  return json(res, created?.reused ? 200 : 201, { ok: true, created: !created?.reused, reused: Boolean(created?.reused), mission,
    investigation_linked: linked, ...(linked ? {} : { link_note: 'A missão reaproveitada mantém a investigação com que foi proposta.' }) }, headers);
}

/** Propõe revisão de divergências somente a partir de etapa reproduzida e atestada. */
export async function proposeDivergence(res, { token, session, headers, org, entity, investigation, step, payload, body, currentHash }) {
  const planned = planDivergenceMission({
    result: payload.result.data, coverage: payload.coverage, organizationId: org, entityId: entity,
    asOf: investigation.as_of, thresholdAmount: clean(body.threshold_amount), thresholdSource: body.threshold_source
  });
  if (!planned.ok) return json(res, planned.reason === 'materiality_invalid' ? 400 : 200,
    { ok: false, created: false, reason: planned.reason }, headers);
  const inputs = { investigation_id: investigation.id, investigation_version: investigation.version, step_seq: step.seq,
    premises_version: investigation.premises_version, args: step.args };
  const origin = { event: 'payment_divergence', investigation: { id: investigation.id, version: investigation.version,
    step_seq: step.seq, tool: step.tool, result_hash: step.result_hash, reproduced: true, reproduction_hash: currentHash },
    provenance: { observed: 'Pagamentos e cronograma declarados', decision: 'Pendente de aprovação humana' } };
  const attestation = await attest('fin_economic_mission_attest_reading', {
    p_actor: session.user.id, p_org: org, p_entity: entity, p_as_of: investigation.as_of,
    p_fingerprint: planned.fingerprint, p_inputs: inputs, p_origin: origin, p_plan: planned.plan
  });
  return proposed(res, { token, headers, org, attestation, investigation, step });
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
    let replanned;
    if (mission.kind === DIVERGENCE_MISSION_KIND) {
      const { loadDivergenceForExecution } = await import('./finance-economic-investigations.mjs');
      const payload = await loadDivergenceForExecution(token, organization.id, mission, fetchSgs);
      replanned = planDivergenceMission({ result: payload.result.data, coverage: payload.coverage,
        organizationId: organization.id, entityId: mission.legal_entity_id, asOf: mission.as_of,
        thresholdAmount: mission.materiality?.threshold_amount, thresholdSource: mission.materiality?.threshold_source });
    } else if (isIndicatorMission(mission)) {
      replanned = planIndicatorMission({ transmission: await chainAt(token, organization.id, mission.legal_entity_id, mission.as_of, mission.inputs.indicator),
        organizationId: organization.id, entityId: mission.legal_entity_id, asOf: mission.as_of,
        thresholdAmount: mission.materiality?.threshold_amount, thresholdSource: mission.materiality?.threshold_source });
    } else {
      const { reading } = await readEconomicImpact(token, {
        org: organization.id, entity: mission.legal_entity_id, asOf: mission.as_of, body: mission.inputs, fetchSgs
      });
      replanned = planEconomicMission({ reading, organizationId: organization.id, entityId: mission.legal_entity_id,
        thresholdAmount: mission.materiality?.threshold_amount, thresholdSource: mission.materiality?.threshold_source });
    }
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

/**
 * Resultado econômico da missão: lê só registros canônicos sob o JWT (tarefa, registros da equipe,
 * operações CDI da entidade e pagamentos realizados nos dois períodos). Leitura que falha vira "não consultado", não zero.
 */
const OUTCOME_FACILITY_LIMIT = 200;
const OUTCOME_PAYMENT_LIMIT = 2000;

// O corte da fonte abaixo do limite (db-max-rows) é resolvido por páginas. Total acima do limite, ou que mudou no meio,
// é leitura cortada: o resultado não é medido.
async function countedRows(token, resource, limit, kind, truncated) {
  const { rows, complete } = await pagedRows(token, resource, limit);
  if (rows && !complete) truncated[kind] = true;
  return rows;
}

export async function readOutcome(token, org, mission, task) {
  // Leituras independentes em paralelo: comentários da tarefa, operações do indicador da missão (e depois os pagamentos) e a própria tarefa,
  // que pode chegar como promessa. Profundidade de duas idas ao PostgREST em vez de quatro; o resultado é o mesmo.
  const safe = async (fn) => { try { return await fn(); } catch { return null; } };
  const today = new Date();
  const windows = comparisonWindows(mission.decided_at, today);
  const truncated = {};
  const readNotes = mission.task_id ? safe(async () => (await rest(token, `fin_comments?select=id&organization_id=eq.${org}&object_type=eq.task&object_id=eq.${mission.task_id}&limit=200`))?.length ?? null) : 0;
  const portfolio = missionIndicator(mission);
  const readPayments = windows.ok && OUTCOME_PORTFOLIO[portfolio] ? (async () => {
    const ids = await safe(async () => (await countedRows(token, `fin_facilities?select=id&organization_id=eq.${org}&legal_entity_id=eq.${mission.legal_entity_id}&indexer=eq.${portfolio}&order=id.asc&limit=${OUTCOME_FACILITY_LIMIT}`, OUTCOME_FACILITY_LIMIT, 'facilities', truncated))?.map((r) => r.id) ?? null);
    if (!Array.isArray(ids) || truncated.facilities) return { facilities: null, payments: null };
    const payments = ids.length ? await safe(() => countedRows(token, `fin_facility_payments?select=facility_id,paid_on,currency,interest_amount,entry_kind,verification_status&organization_id=eq.${org}&facility_id=in.(${ids.join(',')})&verification_status=neq.rejected&recorded_at=lte.${today.toISOString()}&paid_on=gte.${windows.before.from}&paid_on=lte.${windows.after.to}&order=paid_on.asc,id.asc&limit=${OUTCOME_PAYMENT_LIMIT}`, OUTCOME_PAYMENT_LIMIT, 'payments', truncated)) : [];
    return { facilities: ids, payments };
  })() : { facilities: null, payments: null };
  // Divergência concluída: relê a evidência no mesmo corte e compara. Falha de consulta vira "não consultado", nunca "resolvida".
  const readFollowUp = mission.kind === DIVERGENCE_MISSION_KIND && mission.task_id ? (async () => {
    try {
      const { loadDivergenceFollowUp } = await import('./finance-economic-investigations.mjs');
      return await loadDivergenceFollowUp(token, org, mission);
    } catch { return null; }
  })() : Promise.resolve(undefined);
  const [notes, { facilities, payments }, readTask, followUp] = await Promise.all([readNotes, readPayments, Promise.resolve(task).catch(() => null), readFollowUp]);
  return missionOutcome({ mission, task: readTask, notes, payments, facilities, truncated, today, followUp });
}

// ---------------------------------------------------------------- memória longitudinal (observações persistidas)
// Consulta ≠ observação: o detalhe da missão relê a evidência a cada abertura (temporário, nunca gravado); só esta ação,
// pedida por uma pessoa, grava. O servidor recalcula a comparação; o banco confere papel, escopo, missão e origem atestada.
const FOLLOWUP_COLUMNS = 'id,seq,observed_at,as_of,review_status,new_investigation_suggested,outcome,impossible_reason,changes,recorded_by,records:comparison->>records,portfolio:comparison->>portfolio,counts:comparison->counts,knowledge:comparison->>knowledge';
const FOLLOWUP_MAX_ATTEMPTS = 3;
export const FOLLOWUP_ERRORS = [
  [/followup predecessor changed/i, 409, 'Outra observação foi registrada ao mesmo tempo. Recarregue e registre de novo se ainda fizer sentido.', 'followup_concurrent'],
  [/forbidden/i, 403, 'Seu papel ou escopo não permite registrar a observação desta missão.', 'followup_forbidden'],
  [/mission not found/i, 404, 'Missão não encontrada ou fora do seu escopo.', 'mission_not_found'],
  [/followup not allowed/i, 409, 'Só missões de divergência concluídas aceitam observação.', 'followup_not_allowed'],
  [/followup origin invalid/i, 409, 'A evidência original não confere mais com o registro atestado; a observação não foi gravada.', 'followup_origin_invalid'],
  [/followup limit/i, 409, 'Esta missão atingiu o limite de observações registradas.', 'followup_limit'],
  [/invalid followup/i, 400, 'Observação inválida.', 'invalid_followup']
];

export async function listFollowUps(token, org, missionId, limit = 20) {
  const rows = await rest(token, `fin_economic_mission_followups?select=${FOLLOWUP_COLUMNS}&organization_id=eq.${org}&mission_id=eq.${missionId}&order=seq.desc&limit=${limit}`).catch(() => null);
  return Array.isArray(rows) ? rows : null;
}

async function handleRecordFollowUp(req, res, { token, session, headers, fetchSgs }) {
  const body = await readBody(req);
  const organization = await memberOrganization(token, body.organization_id, ['BUYER']);
  const missionId = requireUuid(body.mission_id, 'mission_id');
  const mission = await loadMission(token, organization.id, missionId);
  if (mission.kind !== DIVERGENCE_MISSION_KIND || mission.state !== 'completed' || !mission.task_id) {
    throw new HttpError(409, 'Só missões de divergência concluídas aceitam observação.', 'followup_not_allowed');
  }
  if (!hasSupabaseAccess('admin')) throw new HttpError(503, 'Registro de observações indisponível neste ambiente.', 'followup_unavailable');
  const { loadDivergenceFollowUp } = await import('./finance-economic-investigations.mjs');
  const followUp = await loadDivergenceFollowUp(token, organization.id, mission, { fetchSgs });
  // Leitura atual indisponível é falha transitória: não vira observação ("impossível") nem "sem mudança".
  if (!followUp.ok && followUp.reason === 'current_reading_unavailable') {
    throw new HttpError(503, 'A leitura atual não está disponível agora. Nada foi registrado; tente de novo.', 'followup_reading_unavailable');
  }
  const task = (await rest(token, `fin_tasks?select=status&organization_id=eq.${organization.id}&id=eq.${mission.task_id}&limit=1`))?.[0];
  const review = followUpReview(followUp, { taskDone: task?.status === 'done' });
  // `changes` é calculado contra o predecessor LIDO aqui; o banco confere, sob o lock da missão, que ele ainda é o último.
  // Se outra observação entrou no intervalo, nada foi gravado: relê, recalcula contra o novo predecessor e tenta de novo,
  // um número limitado de vezes. Assim `changes` sempre corresponde ao previous_id efetivamente persistido.
  let result;
  for (let attempt = 1; ; attempt += 1) {
    const previousRows = await rest(token, `fin_economic_mission_followups?select=id,comparison&organization_id=eq.${organization.id}&mission_id=eq.${missionId}&order=seq.desc&limit=1`).catch(() => null);
    if (previousRows === null) throw new HttpError(503, 'O histórico de observações não pôde ser lido. Nada foi registrado.', 'followup_unavailable');
    const previous = previousRows[0] ?? null;
    const changes = followUpChanges(previous?.comparison ?? null, followUp);
    try {
      result = await upstream(adminSupabaseRpc('fin_economic_mission_record_followup', {
        p_actor: session.user.id, p_mission: missionId, p_comparison: followUp, p_review_status: review.status, p_changes: changes,
        p_expected_previous: previous?.id ?? null }));
      break;
    } catch (error) {
      const raw = String(error?.details?.message || error?.message || '');
      if (/followup predecessor changed/i.test(raw) && attempt < FOLLOWUP_MAX_ATTEMPTS) continue;
      for (const [pattern, status, message, code] of FOLLOWUP_ERRORS) if (pattern.test(raw)) throw new HttpError(status, message, code);
      throw error;
    }
  }
  const rows = await listFollowUps(token, organization.id, missionId, 20);
  return json(res, 200, { ok: true, deduped: result?.deduped === true, seq: result?.seq ?? null, followups: rows ?? [] }, headers);
}

// Fila de operações: missões abertas e concluídas nas entidades visíveis (RLS), com tarefa e observações lidas em lote.
// Só leitura. Sem as missões não há fila (erro); sem tarefas ou observações, a fila sai com a lacuna declarada.
const OPERATIONS_OPEN_LIMIT = 200;
const OPERATIONS_COMPLETED_LIMIT = 100;
const OPERATIONS_OBSERVATION_LIMIT = 900;
const OPERATIONS_COLUMNS = 'id,legal_entity_id,kind,state,as_of,origin,objective,plan,priority,materiality,proposed_by,proposed_at,decided_at,approval_expires_at,lease_expires_at,task_id,evidence,closed_at,created_at,updated_at';

// Evidência nova das missões de divergência concluídas: a janela vem da etapa de origem; as datas, de pagamentos e cronogramas
// registrados depois dela. Uma leitura em lote por tipo, só datas. Falha ou corte no limite vira "não lido" (null): o limite fica
// abaixo do teto de linhas do PostgREST (1000), senão a leitura cortada pareceria completa.
const EVIDENCE_LIMIT = 900;
const DIVERGENCE_MONTHS = 12;
export async function readDivergenceEvidence(token, org, missions) {
  const found = new Map();
  const wanted = missions.filter((m) => m.kind === DIVERGENCE_MISSION_KIND && m.state === 'completed' && m.as_of && m.origin?.investigation?.id);
  if (!wanted.length) return found;
  try {
    const ids = (list) => [...new Set(list)].join(',');
    const entities = [...new Set(wanted.map((m) => m.legal_entity_id))], lastCut = wanted.map((m) => m.as_of).sort().at(-1);
    const steps = await rest(token, `fin_economic_investigation_steps?select=investigation_id,seq,args,executed_at&organization_id=eq.${org}&investigation_id=in.(${ids(wanted.map((m) => m.origin.investigation.id))})&tool=eq.get_payment_divergences&status=eq.ok&limit=${EVIDENCE_LIMIT + 1}`);
    if (!Array.isArray(steps) || steps.length > EVIDENCE_LIMIT) return null;
    const reads = wanted.flatMap((mission) => {
      const step = steps.find((row) => row.investigation_id === mission.origin.investigation.id && row.seq === mission.origin.investigation.step_seq);
      return step ? [{ mission, months: step.args?.months ?? DIVERGENCE_MONTHS, knownUntil: evidenceKnownUntil({ asOf: mission.as_of, executedAt: step.executed_at }) }] : [];
    });
    if (!reads.length) return found;
    const since = reads.map((read) => read.knownUntil).sort()[0];
    const owner = new Map((await facilitiesOf(token, { org, entity: entities })).map((row) => [row.id, row.legal_entity_id]));
    const newest = async (resource) => {
      const read = await pagedRows(token, `${resource}&order=recorded_at.desc&limit=${EVIDENCE_LIMIT + 1}`, EVIDENCE_LIMIT + 1, { facilities: [...owner.keys()] });
      return read.complete ? read.rows : null;
    };
    const [payments, repayments] = await Promise.all([
      newest(`fin_facility_payments?select=id,facility_id,entry_kind,reverses_payment_id,competence,paid_on,recorded_at,verified_at&organization_id=eq.${org}&competence=lte.${lastCut}&or=(recorded_at.gt.${since},verified_at.gt.${since})`),
      newest(`fin_facility_repayments?select=facility_id,schedule_version,due_on,recorded_at&organization_id=eq.${org}&due_on=lte.${lastCut}&recorded_at=gt.${since}`)
    ]);
    if (![payments, repayments].every((rows) => Array.isArray(rows) && rows.length <= EVIDENCE_LIMIT)) return null;
    for (const { mission, months, knownUntil } of reads) {
      found.set(mission.id, divergenceEvidence({ asOf: mission.as_of, months, knownUntil,
        payments: payments.filter((row) => owner.get(row.facility_id) === mission.legal_entity_id), repayments: repayments.filter((row) => owner.get(row.facility_id) === mission.legal_entity_id) }));
    }
    return found;
  } catch { return null; }
}

export async function readOperationsQueue(token, org, entity, now = new Date()) {
  const scope = `organization_id=eq.${org}${entity ? `&legal_entity_id=eq.${entity}` : ''}`;
  const [open, completed] = await Promise.all([
    rest(token, `fin_economic_missions?select=${OPERATIONS_COLUMNS}&${scope}&state=in.(proposed,approved,executing,verifying)&order=created_at.asc&limit=${OPERATIONS_OPEN_LIMIT + 1}`),
    rest(token, `fin_economic_missions?select=${OPERATIONS_COLUMNS}&${scope}&state=eq.completed&order=closed_at.desc&limit=${OPERATIONS_COMPLETED_LIMIT + 1}`)
  ]);
  if (!Array.isArray(open) || !Array.isArray(completed)) throw new HttpError(502, 'Fonte indisponível. Tente novamente.', 'invalid_operational_response');
  const truncated = { open: open.length > OPERATIONS_OPEN_LIMIT, completed: completed.length > OPERATIONS_COMPLETED_LIMIT };
  const done = completed.slice(0, OPERATIONS_COMPLETED_LIMIT);
  const safe = async (path) => { try { const rows = await rest(token, path); return Array.isArray(rows) ? rows : null; } catch { return null; } };
  const taskIds = [...new Set(done.map((m) => m.task_id).filter(Boolean))];
  const watched = done.filter((m) => m.kind === DIVERGENCE_MISSION_KIND).map((m) => m.id);
  const [taskRows, observed, evidence] = await Promise.all([
    taskIds.length ? safe(`fin_tasks?select=id,status&organization_id=eq.${org}&id=in.(${taskIds.join(',')})&limit=${taskIds.length}`) : [],
    watched.length ? safe(`fin_economic_mission_followups?select=mission_id,observed_at&organization_id=eq.${org}&mission_id=in.(${watched.join(',')})&order=observed_at.desc&limit=${OPERATIONS_OBSERVATION_LIMIT + 1}`) : [],
    readDivergenceEvidence(token, org, done)
  ]);
  // Histórico cortado não prova que falta observação: vira "não lido", nunca "reavaliação devida".
  const history = observed && observed.length <= OPERATIONS_OBSERVATION_LIMIT ? new Map() : null;
  if (history) for (const row of observed) history.set(row.mission_id, [...(history.get(row.mission_id) ?? []), row]);
  return buildOperationsQueue({ open: open.slice(0, OPERATIONS_OPEN_LIMIT), completed: done, truncated, now, sortDecisions: sortDecisionQueue,
    tasks: taskRows ? new Map(taskRows.map((row) => [row.id, row.status])) : null, observations: history, evidence });
}

async function handleList(req, res, { token, headers }) {
  const params = query(req);
  const organization = await memberOrganization(token, params.get('organization_id'), ['BUYER']);
  if (params.has('mission_id')) {
    const missionId = requireUuid(params.get('mission_id'), 'mission_id');
    const mission = await loadMission(token, organization.id, missionId);
    const taskRead = mission.task_id ? rest(token, `fin_tasks?select=id,title,status,created_at&organization_id=eq.${organization.id}&id=eq.${mission.task_id}&limit=1`).then((rows) => rows?.[0] ?? null) : Promise.resolve(null);
    const [events, task, outcome, followups, evidence] = await Promise.all([missionEvents(token, organization.id, missionId), taskRead, readOutcome(token, organization.id, mission, taskRead),
      mission.kind === DIVERGENCE_MISSION_KIND ? listFollowUps(token, organization.id, missionId) : Promise.resolve(undefined), readDivergenceEvidence(token, organization.id, [mission])]);
    // Agenda de reavaliação (mission-reevaluation-v1): só datas e marcos, sem valor; não grava nem muda o resultado.
    const reevaluation = reevaluationSchedule({ mission, today: new Date(), observations: followups === undefined ? [] : followups, taskStatus: task?.status ?? null, recordsChangedAt: evidence?.get(mission.id)?.changed_at ?? null, recordsRead: evidence?.has(mission.id) ?? false });
    return json(res, 200, { ok: true, mission, events: events || [], task, outcome, reevaluation, ...(followups === undefined ? {} : { followups }) }, headers);
  }
  if (params.get('authorization') === 'proposals') {
    const entity = requireUuid(params.get('legal_entity_id'), 'legal_entity_id').toLowerCase();
    return json(res, 200, { ok: true, authorization: await proposalAuthorization(token, organization.id, entity) }, headers);
  }
  if (params.get('queue') === 'operations') {
    const entity = params.has('legal_entity_id') ? requireUuid(params.get('legal_entity_id'), 'legal_entity_id').toLowerCase() : null;
    return json(res, 200, { ok: true, ...(await readOperationsQueue(token, organization.id, entity)) }, headers);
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
export async function handleEconomicMissions(req, res, { resource, sub, token, session, headers, fetchSgs = fetch }) {
  if (resource !== 'economic-missions') return false;
  const context = { token, session, headers, fetchSgs };
  if (!sub && req.method === 'GET') { await handleList(req, res, context); return true; }
  if (req.method !== 'POST') return false;
  if (sub === 'propose') { await handlePropose(req, res, context); return true; }
  if (sub === 'decide') { await handleDecide(req, res, context); return true; }
  if (sub === 'cancel') { await handleCancel(req, res, context); return true; }
  if (sub === 'autopropose') { await handleAutopropose(req, res, context); return true; }
  if (sub === 'execute') { await handleExecute(req, res, context); return true; }
  if (sub === 'record-followup') { await handleRecordFollowUp(req, res, context); return true; }
  return false;
}

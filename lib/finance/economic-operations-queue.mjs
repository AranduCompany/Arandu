// Fila de operações econômicas (contrato economic-operations-queue-v1, ARA-43).
//
// Responde "o que precisa de ação agora, em qual entidade e por quê" a partir das missões já gravadas. É uma leitura
// derivada: não grava, não agenda job, não muda estado e não executa nada. Por isso é idempotente por construção; a chave
// de cada item é estável e serve para a tela não repetir o mesmo aviso. Quem decide, retoma ou registra é uma pessoa, na
// própria missão, onde o banco confere de novo papel, segregação, prazo, plano e leitura econômica.
import { reachedText, reevaluationSchedule, reevaluationText } from './economic-mission-reevaluation.mjs';
import { missionIndicator } from './mission-state.mjs';

export const OPERATIONS_QUEUE_CONTRACT = 'economic-operations-queue-v1';
/** Aprovação com menos que isto de validade aparece como "vence em breve". A aprovação vale 4 horas. */
export const EXPIRING_MINUTES = 60;

const TASK_OPEN = new Set(['open']);
const at = (value) => { const t = Date.parse(value ?? ''); return Number.isFinite(t) ? t : null; };

/** Situação operacional de uma missão aberta. A ordem dos testes segue o que o banco conferiria na retomada. */
export function missionWorkState(mission, now) {
  if (mission.state === 'proposed') return { group: 'decide', reason: 'awaiting_decision', since: mission.proposed_at ?? mission.created_at ?? null };
  if (mission.state === 'approved') {
    const until = at(mission.approval_expires_at);
    if (until === null) return { group: 'act_now', reason: 'approval_without_deadline', since: mission.decided_at ?? null };
    if (until <= now) return { group: 'act_now', reason: 'approval_expired', since: mission.approval_expires_at };
    return until - now <= EXPIRING_MINUTES * 60000
      ? { group: 'act_now', reason: 'approval_expiring', since: mission.decided_at ?? null, until: mission.approval_expires_at }
      : { group: 'act_now', reason: 'approved_not_executed', since: mission.decided_at ?? null, until: mission.approval_expires_at };
  }
  if (['executing', 'verifying'].includes(mission.state)) {
    const lease = at(mission.lease_expires_at);
    if (lease !== null && lease > now) return { group: 'running', reason: 'in_execution', since: mission.updated_at ?? null };
    // Sem lease válida, ninguém está executando: o efeito é incerto até alguém retomar e o banco reconciliar.
    return { group: 'act_now', reason: mission.task_id ? 'effect_not_verified_yet' : 'effect_unknown', since: mission.lease_expires_at ?? mission.updated_at ?? null };
  }
  return null;
}

const ORDER = ['effect_unknown', 'effect_not_verified_yet', 'approval_expired', 'approval_without_deadline', 'approval_expiring', 'approved_not_executed'];

/**
 * @param {{ open: object[], completed: object[], tasks: Map<string,string>|null, observations: Map<string,object[]>|null,
 *           evidence?: Map<string,{changed_at:string|null}>|null, now: Date|string, sortDecisions?: (rows: object[]) => object[], truncated?: {open?:boolean, completed?:boolean} }} input
 *   tasks: estado da tarefa por id; null = não consultado. observations: observações por missão; null = não consultado.
 *   evidence: registros novos por missão de divergência; null = não consultado, missão ausente do mapa = não foi possível provar.
 */
export function buildOperationsQueue({ open, completed, tasks, observations, evidence = new Map(), now, sortDecisions = (rows) => rows, truncated = {} }) {
  const instant = new Date(now).getTime();
  const base = (mission) => ({ mission_id: mission.id, legal_entity_id: mission.legal_entity_id, kind: mission.kind,
    state: mission.state, objective: mission.plan?.objective || mission.objective, proposed_by: mission.proposed_by ?? null, task_id: mission.task_id ?? null,
    // Impacto calculado quando a proposta foi feita, como está no plano. Plano sem estimativa fica sem valor.
    estimate: mission.plan?.estimates?.delta_installments ? { delta_installments: String(mission.plan.estimates.delta_installments), horizon_months: mission.plan.estimates.horizon_months ?? null } : null });
  const item = (mission, fields) => ({ ...base(mission), ...fields, key: `${mission.id}:${OPERATIONS_QUEUE_CONTRACT}:${fields.due_key ?? fields.reason}` });
  const groups = { act_now: [], decide: [], reevaluate: [], comparable: [], running: [], review_open: [], scheduled: [] };

  for (const mission of open) {
    const found = missionWorkState(mission, instant);
    if (found && found.group !== 'decide') { const { group, ...rest } = found; groups[group].push(item(mission, rest)); }
  }
  groups.decide = sortDecisions(open.filter((m) => m.state === 'proposed')).map((mission) => {
    const { group, ...rest } = missionWorkState(mission, instant);
    return item(mission, rest);
  });
  groups.act_now.sort((a, b) => ORDER.indexOf(a.reason) - ORDER.indexOf(b.reason) || String(a.until ?? a.since).localeCompare(String(b.until ?? b.since)));

  let historyUnread = 0;
  for (const mission of completed) {
    if (mission.state !== 'completed') continue;
    const status = tasks && mission.task_id ? tasks.get(mission.task_id) ?? null : null;
    // Tarefa aberta: o efeito aprovado existe, mas a revisão humana ainda não terminou.
    if (TASK_OPEN.has(status)) groups.review_open.push(item(mission, { reason: 'review_task_open', since: mission.closed_at }));
    const schedule = reevaluationSchedule({ mission, today: new Date(instant), taskStatus: status,
      observations: observations ? observations.get(mission.id) ?? [] : null, recordsChangedAt: evidence?.get(mission.id)?.changed_at ?? null, recordsRead: evidence?.has(mission.id) ?? false });
    if (schedule.reason === 'history_unavailable') { historyUnread += 1; continue; }
    if (!schedule.applicable) continue;
    if (schedule.reached) groups.comparable.push(item(mission, { reason: 'comparison_ready', since: schedule.reached.on, due_key: schedule.reached.key, note: reachedText(schedule, missionIndicator(mission)) }));
    if (schedule.due) groups.reevaluate.push(item(mission, { reason: 'reevaluation_due', since: schedule.due.since, trigger: schedule.due.trigger, due_key: schedule.due.key, note: reevaluationText(schedule) }));
    else if (schedule.next_on) groups.scheduled.push(item(mission, { reason: 'reevaluation_scheduled', since: null, on: schedule.next_on }));
  }
  groups.reevaluate.sort((a, b) => a.since.localeCompare(b.since));
  groups.comparable.sort((a, b) => b.since.localeCompare(a.since));
  groups.review_open.sort((a, b) => String(a.since).localeCompare(String(b.since)));
  groups.scheduled.sort((a, b) => a.on.localeCompare(b.on));

  const gaps = [];
  if (tasks === null) gaps.push('tasks_not_read');
  if (historyUnread) gaps.push('observations_not_read');
  if (evidence === null) gaps.push('evidence_not_read');
  if (truncated.open) gaps.push('open_truncated');
  if (truncated.completed) gaps.push('completed_truncated');
  return {
    contract: OPERATIONS_QUEUE_CONTRACT, generated_at: new Date(instant).toISOString(), groups,
    counts: Object.fromEntries(Object.entries(groups).map(([key, rows]) => [key, rows.length])),
    gaps, writes: 'none'
  };
}

const REASONS = Object.freeze({
  effect_unknown: { label: 'Execução interrompida', tone: 'danger', text: 'A execução parou antes de confirmar se a tarefa foi criada. Retomar confere primeiro e não cria uma segunda tarefa.' },
  effect_not_verified_yet: { label: 'Falta conferir o efeito', tone: 'warning', text: 'A tarefa foi registrada, mas a conferência não terminou. Retomar só confere.' },
  approval_expired: { label: 'Aprovação vencida', tone: 'warning', text: 'O prazo da aprovação passou sem execução e nada foi feito. Para seguir, é preciso uma proposta nova com a leitura atual.' },
  approval_without_deadline: { label: 'Aprovação sem prazo', tone: 'warning', text: 'A aprovação não tem prazo registrado. Revogue e proponha de novo.' },
  approval_expiring: { label: 'Aprovação vence em breve', tone: 'warning', text: 'Aprovada e ainda não executada. Depois do prazo, a aprovação deixa de valer.' },
  approved_not_executed: { label: 'Aprovada, falta executar', tone: 'accent', text: 'Aprovada e ainda não executada. Executar cria só a tarefa interna aprovada.' },
  awaiting_decision: { label: 'Aguardando decisão', tone: 'warning', text: 'Proposta esperando aprovação ou rejeição de quem tem esse papel e não a propôs.' },
  in_execution: { label: 'Em execução', tone: 'accent', text: 'Outra pessoa está executando agora.' },
  reevaluation_due: { label: 'Reavaliação devida', tone: 'warning', text: 'Já é possível reler os registros e guardar uma nova observação.' },
  comparison_ready: { label: 'Já dá para comparar', tone: 'accent', text: 'Passou o prazo mínimo para comparar o antes e o depois da aprovação.' },
  review_task_open: { label: 'Revisão em aberto', tone: 'accent', text: 'A tarefa interna foi criada e a revisão ainda não foi concluída.' },
  reevaluation_scheduled: { label: 'Reavaliação futura', tone: 'neutral', text: 'Próximo marco de acompanhamento.' }
});
/** O verbo do passo, igual na Central e no Painel, para quem pode dá-lo. */
export const OPERATION_NEXT = Object.freeze({ effect_unknown: 'Retomar', effect_not_verified_yet: 'Conferir efeito', approval_expired: 'Ver missão', approval_without_deadline: 'Ver missão', approval_expiring: 'Executar',
  approved_not_executed: 'Executar', reevaluation_due: 'Reavaliar', comparison_ready: 'Comparar', review_task_open: 'Concluir revisão' });
export const operationReason = (reason) => REASONS[reason] ?? { label: 'Acompanhar', tone: 'neutral', text: 'Abra a missão para ver o estado.' };

const GAPS = Object.freeze({
  tasks_not_read: 'O estado das tarefas não pôde ser lido: revisões em aberto podem estar faltando nesta lista.',
  observations_not_read: 'O histórico de observações não pôde ser lido: reavaliações devidas podem estar faltando nesta lista.',
  evidence_not_read: 'Não foi possível conferir se chegaram registros novos: reavaliações por evidência nova podem estar faltando nesta lista.',
  open_truncated: 'Há mais missões abertas do que esta lista mostra. Escolha uma entidade para ver as demais.',
  completed_truncated: 'Só as missões concluídas mais recentes entram no acompanhamento desta lista.'
});
export const operationGapText = (gap) => GAPS[gap] ?? 'Parte dos registros não pôde ser lida.';

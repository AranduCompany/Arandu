// Cronologia da missão e comparação do plano aprovado com o atual (ARA-43). Só organiza o que o banco gravou em
// fin_events, nas observações e na própria missão; não infere passo que não esteja registrado.
import { eventLabel, closedReasonText } from './economic-mission-copy.mjs';

/** @returns {Array<{at:string, title:string, actor:string|null, automatic:boolean, details:string[]}>} do mais antigo ao mais novo */
export function missionTimeline({ events = [], followups = null, formatDateTime }) {
  const rows = events.map((event, order) => {
    const meta = event.metadata ?? {};
    const details = [];
    if (event.event_type === 'mission_approved' && meta.expires_at) details.push(`Vale até ${formatDateTime(meta.expires_at)}.`);
    if (event.event_type === 'mission_effect_recorded') details.push(meta.reconciled === true ? 'A tarefa já existia de uma tentativa anterior e foi reaproveitada.' : 'Tarefa criada nesta execução.');
    if (event.event_type === 'mission_recovery_claimed') details.push('A tentativa anterior parou antes do fim.');
    if (meta.reason) details.push(closedReasonText(meta.reason));
    if (meta.note) details.push(`Nota: ${meta.note}`);
    return { at: event.happened_at, order, title: eventLabel(event.event_type), actor: event.actor_id ?? null, automatic: !event.actor_id, details };
  });
  for (const row of followups ?? []) rows.push({ at: row.observed_at, order: 1000 + (row.seq ?? 0), title: 'Observação registrada', actor: row.recorded_by ?? null, automatic: false, details: [] });
  return rows.sort((a, b) => (Date.parse(a.at) - Date.parse(b.at)) || a.order - b.order).map(({ order, ...row }) => row);
}

/** Plano aprovado × plano atual e leitura econômica aprovada × conferida. Linhas [rótulo, texto]; vazio antes da aprovação. */
export function approvalComparison(mission) {
  if (!mission?.approved_plan_hash) return [];
  const same = mission.plan_hash === mission.approved_plan_hash;
  const reason = mission.closed_reason;
  const evidence = mission.evidence?.reading_fingerprint;
  let reading;
  if (reason === 'economic_context_changed') reading = 'Mudou depois da aprovação. A execução foi bloqueada e nada foi criado.';
  else if (reason === 'investigation_changed') reading = 'A investigação de origem mudou depois da aprovação. A execução foi bloqueada e nada foi criado.';
  else if (mission.state === 'completed') reading = evidence && evidence === mission.reading_fingerprint ? 'Conferida de novo antes de executar e igual à aprovada.' : 'A conferência não consta na evidência registrada.';
  else if (mission.state === 'approved') reading = 'Será recalculada e comparada imediatamente antes de executar. Se mudar, a execução é bloqueada.';
  else if (['executing', 'verifying'].includes(mission.state)) reading = 'Conferida ao iniciar a execução.';
  else reading = 'Não chegou a ser conferida para execução.';
  return [
    ['Plano aprovado × atual', same ? 'O plano exibido aqui é o mesmo que foi aprovado.' : 'O plano exibido difere do aprovado. A execução não é permitida.'],
    ['Leitura econômica', reading]
  ];
}

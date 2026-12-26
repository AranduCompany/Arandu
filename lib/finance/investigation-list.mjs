// Onde cada investigação da lista está e o que a destrava (ARA-51/ARA-31). Função pura sobre o que já foi lido.
// O passo é o mesmo da trilha aberta (investigationTrail): a lista e a investigação nunca dizem coisas diferentes.
// Leitura que falhou vira "não lido", nunca investigação parada nem sem missão.
import { investigationTrail } from './resolution-trail.mjs';
import { investigationFollowUp } from './investigation-followup.mjs';

const CLOSED = ['consolidated', 'cancelled'];
/** Grupos na ordem em que pedem alguém. */
export const INVESTIGATION_GROUPS = Object.freeze([
  Object.freeze({ key: 'act', title: 'Precisam de alguém' }),
  Object.freeze({ key: 'mission', title: 'Seguem numa missão' }),
  Object.freeze({ key: 'saved', title: 'Cenários guardados' }),
  Object.freeze({ key: 'closed', title: 'Encerradas' })
]);

/**
 * @param {{investigation:object, steps:object[]|null, missions:object[]|null, next:object|null, freshness?:object|null, format:{money:Function,date:Function}}} input
 * @returns {{group:string, title:string, text:string, tone:string, steps_done:number, steps_total:number, results:number|null, planned:number|null, mission:object|null}|null}
 */
export function investigationProgress({ investigation, steps, missions, next, freshness = null, format }) {
  if (!Array.isArray(steps)) return null;
  const trail = investigationTrail({ investigation, steps, next, missions, format, followUp: investigationFollowUp({ investigation, steps, next, freshness }) });
  const mission = trail.headline.mission ?? (missions?.length ? missions.toSorted((a, b) => String(b.proposed_at ?? '').localeCompare(String(a.proposed_at ?? '')))[0] : null);
  const active = trail.headline.action === 'mission' && !trail.headline.ended;
  const s = next?.planned && !next.plan_stale ? next.sufficiency : null;
  return {
    group: active ? 'mission' : trail.headline.ended || CLOSED.includes(investigation.state) ? 'closed' : trail.headline.saved ? 'saved' : 'act',
    title: trail.headline.title, text: trail.headline.text, tone: trail.headline.tone,
    steps_done: trail.done, steps_total: trail.steps.length,
    results: s ? s.with_result : null, planned: s ? s.executable : null,
    mission: mission ? { id: mission.id, legal_entity_id: mission.legal_entity_id, state: mission.state } : null
  };
}

/** Investigações em curso com o mesmo objetivo e a mesma data de corte, da mexida por último para a mais antiga. Cenário guardado não é uma delas. */
export const sameInvestigation = (rows, { kind, asOf }) => (rows ?? []).filter((row) => row.objective_kind === kind && row.as_of === asOf && !CLOSED.includes(row.state) && row.progress?.group !== 'saved')
  .toSorted((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));

/** Título padrão que ainda não está na lista: a segunda vira "(2)". O título que a pessoa escreve nunca é mudado. */
export function freshTitle(base, rows) {
  const used = new Set((rows ?? []).map((row) => row.title));
  let title = base;
  for (let n = 2; used.has(title); n += 1) title = `${base} (${n})`;
  return title;
}

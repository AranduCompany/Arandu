// Onde cada investigação da lista está e o que a destrava (ARA-51/ARA-31). Função pura sobre o que já foi lido.
// O passo é o mesmo da trilha aberta (investigationTrail): a lista e a investigação nunca dizem coisas diferentes.
// Leitura que falhou vira "não lido", nunca investigação parada nem sem missão.
import { investigationTrail } from './resolution-trail.mjs';
import { canonical, investigationFollowUp, uncheckedRecords } from './investigation-followup.mjs';

const CLOSED = ['consolidated', 'cancelled'];
/** Grupos na ordem em que pedem alguém. */
export const INVESTIGATION_GROUPS = Object.freeze([
  Object.freeze({ key: 'act', title: 'Precisam de alguém' }),
  Object.freeze({ key: 'mission', title: 'Seguem numa missão' }),
  Object.freeze({ key: 'saved', title: 'Cenários guardados' }),
  Object.freeze({ key: 'older', title: 'Já têm uma mais recente' }),
  Object.freeze({ key: 'closed', title: 'Encerradas' })
]);

// Final do título padrão, com o número da repetida. O que a pessoa escreveu fica fora disto.
const CUT = / · corte em \d{2}\/\d{2}\/\d{4}(?: \(\d+\))?$/;
/** Título padrão na continuação: a data de corte é a nova. Título escrito pela pessoa segue igual. */
export const recutTitle = (title, asOf) => title.replace(CUT, ` · corte em ${asOf.split('-').reverse().join('/')}`);
const family = (row) => canonical([row.objective_kind, String(row.title ?? '').replace(CUT, ''), row.premises ?? {}]);
const order = (row) => `${row.as_of} ${row.updated_at} ${row.id}`;
/**
 * A investigação que já segue no lugar desta: a que a continuou ou outra com o mesmo objetivo, nome e premissas, de corte posterior
 * ou, no mesmo corte, ainda em curso e mexida depois. Premissas não lidas nunca contam como iguais.
 */
export function newerInvestigation(row, rows) {
  const others = (rows ?? []).filter((other) => other.id !== row.id && other.state !== 'cancelled'), known = row.premises !== undefined ? family(row) : null;
  const found = others.filter((other) => other.supersedes_id === row.id || (known && other.premises !== undefined && family(other) === known
    && (other.as_of > row.as_of || (other.as_of === row.as_of && !CLOSED.includes(other.state) && order(other) > order(row))))).toSorted((a, b) => order(b).localeCompare(order(a)))[0];
  return found ? { id: found.id, title: found.title, as_of: found.as_of } : null;
}

/**
 * @param {{investigation:object, steps:object[]|null, missions:object[]|null, next:object|null, freshness?:object|null, newer?:object|null, format:{money:Function,date:Function}}} input
 * @returns {{group:string, title:string, text:string, tone:string, steps_done:number, steps_total:number, results:number|null, planned:number|null, mission:object|null}|null}
 */
export function investigationProgress({ investigation, steps, missions, next, freshness = null, newer = null, format }) {
  if (!Array.isArray(steps)) return null;
  const trail = investigationTrail({ investigation, steps, next, missions, format, newer, followUp: investigationFollowUp({ investigation, steps, next, freshness }) });
  const mission = trail.headline.mission ?? (missions?.length ? missions.toSorted((a, b) => String(b.proposed_at ?? '').localeCompare(String(a.proposed_at ?? '')))[0] : null);
  const active = trail.headline.action === 'mission' && !trail.headline.ended;
  const s = next?.planned && !next.plan_stale ? next.sufficiency : null;
  return {
    group: active ? 'mission' : trail.headline.ended || CLOSED.includes(investigation.state) ? 'closed' : trail.headline.saved ? 'saved' : trail.headline.newer ? 'older' : 'act',
    title: trail.headline.title, text: trail.headline.text, tone: trail.headline.tone,
    steps_done: trail.done, steps_total: trail.steps.length,
    results: s ? s.with_result : null, planned: s ? s.executable : null,
    mission: mission ? { id: mission.id, legal_entity_id: mission.legal_entity_id, state: mission.state } : null,
    newer: trail.headline.newer ?? null, ...(trail.headline.action === 'redo' ? { redo: true } : {}),
    ...(missions === null ? { missions_unread: true } : {}), ...(uncheckedRecords(freshness).length ? { unchecked: uncheckedRecords(freshness) } : {})
  };
}

/** Investigações em curso com o mesmo objetivo e a mesma data de corte, da mexida por último para a mais antiga. Cenário guardado e a que já tem uma mais recente não contam. */
export const sameInvestigation = (rows, { kind, asOf }) => (rows ?? []).filter((row) => row.objective_kind === kind && row.as_of === asOf && !CLOSED.includes(row.state) && !['saved', 'older'].includes(row.progress?.group))
  .toSorted((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));

/** Título padrão que ainda não está na lista: a segunda vira "(2)". O título que a pessoa escreve nunca é mudado. */
export function freshTitle(base, rows) {
  const used = new Set((rows ?? []).map((row) => row.title));
  let title = base;
  for (let n = 2; used.has(title); n += 1) title = `${base} (${n})`;
  return title;
}

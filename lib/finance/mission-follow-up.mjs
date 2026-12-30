// Fila de operações econômicas (economic-operations-queue-v1) na forma que o agente lê e cita (ARA-31, ARA-43). Função pura.
// Não decide, não reordena e não conclui: repete grupo, motivo e texto que a tela de Missões já mostra.
import { displayPeriod } from './display-period.mjs';
import { operationGapText, operationReason } from './economic-operations-queue.mjs';

const LIMIT = 20;
const GROUPS = Object.freeze([
  ['act_now', 'precisam de ação', 'precisa de ação'], ['reevaluate', 'podem ser reavaliadas', 'pode ser reavaliada'], ['comparable', 'já podem ser comparadas', 'já pode ser comparada'], ['decide', 'aguardam decisão', 'aguarda decisão'],
  ['review_open', 'com revisão em aberto'], ['running', 'em execução'], ['scheduled', 'com próximo marco marcado']
]);
export const FOLLOW_UP_BOUNDARY = 'Reavaliar acrescenta uma observação. A decisão tomada e a conclusão anterior não mudam, e quem decide é uma pessoa.';

/**
 * @param {object} queue saída de buildOperationsQueue
 * @returns {{ data: object, rows: {mission_id:string, legal_entity_id:string, objective:string, situation:string, when:string|null, text:string}[], total: number, summary: string[], gaps: string[] }}
 */
export function missionFollowUp(queue) {
  const all = GROUPS.flatMap(([group]) => queue.groups[group].map((item) => ({ group, item })));
  // Missão concluída com a revisão em aberto também tem marco: a situação de agora vem primeiro e a missão aparece uma vez.
  const seen = new Set(), unique = all.filter(({ item }) => !seen.has(item.mission_id) && seen.add(item.mission_id));
  const shown = unique.slice(0, LIMIT);
  const rows = shown.map(({ item }) => {
    const reason = operationReason(item.reason);
    return { mission_id: item.mission_id, legal_entity_id: item.legal_entity_id, objective: item.objective || 'Missão econômica', situation: reason.label, when: displayPeriod(item.on ?? item.since ?? null), text: item.note ?? reason.text };
  });
  const counts = Object.fromEntries(GROUPS.map(([group, label]) => [label, unique.filter((row) => row.group === group).length]));
  return {
    rows, total: unique.length,
    summary: GROUPS.map(([group, many, one = many]) => { const n = unique.filter((row) => row.group === group).length; return n ? `${n} ${n === 1 ? one : many}` : null; }).filter(Boolean),
    gaps: [...queue.gaps.map(operationGapText), ...(unique.length > shown.length ? [`Mostrando ${shown.length} de ${unique.length} missões.`] : [])],
    data: {
      counts, boundary: FOLLOW_UP_BOUNDARY,
      missions: shown.map(({ item }, i) => ({ mission_id: item.mission_id, objective: rows[i].objective, situation: rows[i].situation, what_to_do: rows[i].text, since: displayPeriod(item.since ?? null), next_on: displayPeriod(item.on ?? null),
        ...(item.trigger ? { why_now: item.trigger === 'records_changed' ? 'registros novos depois da última leitura' : 'marco de acompanhamento vencido' } : {}) })),
      note: unique.length ? null : queue.gaps.length ? 'Nenhuma missão encontrada no que foi possível ler.' : 'Nenhuma missão pede acompanhamento nesta entidade.'
    }
  };
}

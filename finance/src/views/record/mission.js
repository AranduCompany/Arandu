// Missão no painel: em que etapa está, a proposta e o resultado já apurado. Aprovar, executar e encerrar ficam na página da
// missão, com as premissas inteiras à vista; aqui o painel só leva até lá.
import { el, formatDate, formatDateTime } from '../../core.js';
import { linkButton, mutedText, tag } from '../../ui.js';
import { closedReasonText, investigationHref, missionActions, missionHref, missionOrigin, missionStages, missionStateLabel, missionStateTone } from '../../../../lib/finance/economic-mission-copy.mjs';
import { memberName } from '../shared/people.js';
import { definitionList, recordLink } from '../context-panel.js';
import { missionSections } from '../mission-context.js';

const TASK = { open: 'Aberta', done: 'Concluída', cancelled: 'Cancelada' };

export async function readRecord(ctx, { id }) {
  const { mission: m, task, outcome } = await ctx.api(`economic-missions?${new URLSearchParams({ organization_id: ctx.organization.id, mission_id: id })}`);
  const can = missionActions(m, ctx.viewer);
  const stages = missionStages(m);
  const doneCount = stages.filter((stage) => stage.done).length;
  const closed = closedReasonText(m.closed_reason);
  const from = m.origin?.investigation;
  const decides = can.approve || can.reject;
  const who = (member) => memberName(ctx.members, member);
  const next = decides ? 'Falta a sua decisão.' : can.segregationNote ? 'Você propôs esta missão: a decisão é de outra pessoa.' : can.expired ? 'A aprovação venceu sem execução.' : can.execute ? 'Aprovada: falta criar a tarefa interna.'
    : m.state === 'proposed' ? 'Espera a decisão de um administrador ou gestor financeiro.' : null;
  return {
    title: m.objective, subtitle: 'Missão econômica', page: null,
    status: el('div', { class: 'context-status' }, [tag(missionStateLabel(m.state), missionStateTone(m.state)), next || closed ? mutedText(next ?? closed, 'span') : null].filter(Boolean)),
    sections: [
      { title: 'Andamento', testid: 'record-stages', body: el('ol', { class: 'record-stages', 'aria-label': `${doneCount} de ${stages.length} etapas feitas` }, stages.map((stage) => el('li', { 'data-done': String(stage.done) }, [el('span', { text: stage.label }), mutedText(stage.done ? 'Feito' : 'Pendente', 'span')]))) },
      ...missionSections(m.plan ?? {}, { deciding: m.state === 'proposed' }),
      outcome ? { title: 'Resultado', testid: 'record-outcome', body: definitionList([
        task ? ['Tarefa interna', el('a', { href: ctx.href(`/finance/tasks.html#task-${task.id}`), text: `${task.title} (${(TASK[task.status] ?? 'situação não informada').toLowerCase()})` })] : null,
        ['Observado', outcome.observed?.text ?? 'Não apurado'], ['Atribuível à missão', outcome.attribution?.text ?? 'Não comprovado']]) } : null,
      { title: 'Registro', body: definitionList([
        ['Origem', from?.id ? recordLink(ctx, 'investigacao', from.id, from.title ?? 'Investigação de origem', { href: investigationHref({ id: from.id, legal_entity_id: m.legal_entity_id }) }) : missionOrigin(m).label],
        ['Corte', formatDate(m.as_of)], ['Proposta', `${m.proposed_by ? who(m.proposed_by) : 'Sistema'}${m.proposed_at ? `, ${formatDateTime(m.proposed_at)}` : ''}`],
        m.decided_at ? ['Decisão', `${who(m.decided_by)}, ${formatDateTime(m.decided_at)}`] : null, m.decision_note ? ['Justificativa', m.decision_note] : null]) }
    ].filter(Boolean),
    actions: [linkButton(decides ? 'Revisar e decidir' : can.execute ? 'Ir para a execução' : 'Abrir missão', ctx.href(missionHref(m)), { variant: 'primary' })]
  };
}

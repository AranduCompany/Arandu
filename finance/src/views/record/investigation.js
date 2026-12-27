// Investigação no painel: em que pé está, o que já foi apurado, o que falta e as missões que saíram dela. Executar etapa,
// mudar premissa e consolidar continuam na página da investigação, onde a versão é conferida.
import { el, formatDate, moneyIn, plural } from '../../core.js';
import { linkButton, mutedText, tag } from '../../ui.js';
import { consolidationText, freshnessText, objectiveLabel, originLines, stateLabel, statusLabel, toolLabel, gapText, uncheckedText } from '../../../../lib/finance/economic-investigation-copy.mjs';
import { canPropose, investigationHref, missionStateLabel, missionStateTone } from '../../../../lib/finance/mission-state.mjs';
import { investigationFollowUp } from '../../../../lib/finance/investigation-followup.mjs';
import { investigationTrail } from '../../../../lib/finance/resolution-trail.mjs';
import { trailNode } from '../resolution-trail.js';
import { memberName } from '../shared/people.js';
import { definitionList, recordLink, recordRows } from '../context-panel.js';
import { renderBlock } from '../economic-blocks.js';

const GAPS = 4;
const bullets = (rows) => (rows.length ? el('ul', { class: 'impact-list', role: 'list' }, rows.map((text) => el('li', { text }))) : null);

export async function readRecord(ctx, { id }) {
  const data = await ctx.api(`economic-investigations?${new URLSearchParams({ organization_id: ctx.organization.id, investigation_id: id })}`);
  const { investigation: i, steps = [], next = null, freshness = null, missions = [] } = data;
  const [label, tone] = stateLabel(i.state);
  const done = steps.filter((step) => step.status === 'ok');
  const last = done.at(-1);
  // O quadro principal da última etapa; o gráfico e os avisos ficam na página.
  const block = (last?.result?.blocks ?? []).find((b) => ['metrics', 'table'].includes(b.type));
  const gaps = [...new Set(steps.flatMap((step) => step.coverage_gaps ?? []).map(gapText))];
  const stale = [...new Set((freshness?.steps ?? []).map(freshnessText).filter(Boolean)), uncheckedText(freshness)].filter(Boolean);
  const active = ['open', 'paused'].includes(i.state);
  return {
    title: i.title, subtitle: `${objectiveLabel(i.objective_kind)} · ${data.entity ?? 'Entidade'}`, page: null,
    status: el('div', { class: 'context-status' }, [tag(label, tone), mutedText(`Corte em ${formatDate(i.as_of)}`, 'span')]),
    sections: [
      { node: trailNode(investigationTrail({ investigation: i, steps, next, missions, viewer: ctx.viewer, newer: data.newer, followUp: investigationFollowUp({ investigation: i, steps, next, freshness }), format: { money: (v) => moneyIn(v, 'BRL'), date: formatDate } })) },
      { title: 'Último resultado', testid: 'record-result', body: last ? [el('p', { text: toolLabel(last.tool) }), block ? renderBlock(block) : mutedText('Esta etapa não traz quadro de números.')] : mutedText('Nenhuma etapa com resultado ainda.') },
      { title: 'O que falta', body: [bullets(gaps.slice(0, GAPS)), gaps.length > GAPS ? mutedText(`Mais ${plural(gaps.length - GAPS, 'item', 'itens')} na investigação.`) : null] },
      { title: 'Pode ter mudado', body: [bullets(stale)] },
      { title: 'Etapas', body: steps.length ? recordRows(steps.map((step) => [toolLabel(step.tool), tag(...statusLabel(step.status))])) : mutedText('Nenhuma etapa executada.') },
      { title: 'Missões preparadas', testid: 'record-missions', body: missions?.length ? recordRows(missions.map((m) => [recordLink(ctx, 'missao', m.id ?? m.mission_id, m.objective ?? 'Missão'), tag(missionStateLabel(m.state), missionStateTone(m.state))])) : null },
      { title: 'Registro', body: [definitionList([['Aberta por', memberName(ctx.members, i.created_by)], ['Aberta em', formatDate(i.created_at)], ['Última mudança', formatDate(i.updated_at)], i.consolidation ? ['Consolidação', consolidationText(i.consolidation)] : null]), bullets(originLines(i).slice(0, 1))] }
    ],
    actions: [linkButton(active && canPropose(ctx.viewer?.role) ? 'Continuar investigação' : 'Abrir investigação', ctx.href(investigationHref(i)), { variant: 'primary' })]
  };
}

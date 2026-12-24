// Missões que esperam decisão, dentro de Aprovações (ARA-51): quem decide encontra tudo no mesmo lugar. A leitura e a regra
// de quem pode decidir são as da página Missões; a decisão continua lá, com as premissas à vista e o servidor conferindo.
import { el, icon, formatDate, moneyIn, plural, textSpan, timeAgo } from '../../core.js';
import { button, errorState, linkButton, pill } from '../../ui.js';
import { missionActions, missionEstimate, missionHref } from '../../../../lib/finance/mission-state.mjs';
import { linkAttrs, recordRef } from '../../../../lib/finance/record-links.mjs';
import { openRecord } from '../record-panel.js';
import { entityName, loadEntities } from '../entities.js';
import { memberName } from '../shared/people.js';

/** `{ rows, entities, error }`. Sem acesso ou ambiente sem missões não é leitura que falhou. */
export async function loadMissionDecisions(ctx) {
  try {
    const { rows = [] } = await ctx.api(`economic-missions?${new URLSearchParams({ organization_id: ctx.orgId, queue: 'decisions' })}`);
    return { rows, entities: rows.length ? await loadEntities(ctx) : null, error: null };
  } catch (error) {
    return { rows: [], entities: null, error: [403, 404].includes(error?.status) ? null : error };
  }
}
export const canDecideMission = (ctx, mission) => missionActions(mission, ctx.viewer).approve;
export const missionSearchText = (ctx, mission) => `${mission.objective} ${mission.origin?.investigation?.title ?? ''} ${memberName(ctx.members, mission.proposed_by)}`;

const signed = (value) => `${Number(value) > 0 ? '+' : ''}${moneyIn(value, 'BRL')}`;
function facts(mission) {
  const { facts: read, materiality } = mission.plan ?? {}, estimate = missionEstimate(mission);
  return [
    read?.headline ? ['Acontecimento', read.headline] : null,
    estimate ? [estimate.label, signed(estimate.value)] : null,
    estimate?.horizon_months ? ['Horizonte', plural(estimate.horizon_months, 'mês', 'meses')] : null,
    read?.material_count ? ['Divergências acima do limite', String(read.material_count)] : null,
    materiality?.threshold_amount ? ['Limite da empresa', moneyIn(materiality.threshold_amount, materiality.currency ?? 'BRL')] : null,
    mission.as_of ? ['Data de corte', formatDate(mission.as_of)] : null
  ].filter(Boolean);
}

export function missionDecisionRow(ctx, mission, entities) {
  const mine = canDecideMission(ctx, mission);
  const path = missionHref(mission);
  const from = mission.origin?.investigation?.title;
  const terms = facts(mission);
  return el('article', { class: `inbox-row${mine ? ' mine' : ''}`, id: `mission-${mission.id}`, 'data-testid': 'mission-decision' }, [
    el('div', { class: 'inbox-main' }, [
      el('p', { class: 'inbox-kicker', text: `Missão econômica · ${entityName(entities, mission.legal_entity_id)}` }),
      el('h2', { class: 'inbox-title' }, el('a', { ...linkAttrs(ctx, path), text: mission.objective })),
      el('p', { class: 'inbox-meta', text: `Proposta ${mission.proposed_by ? `por ${memberName(ctx.members, mission.proposed_by)}` : 'pelo monitoramento do CDI'} ${timeAgo(mission.proposed_at)}` }),
      from ? el('p', { class: 'inbox-proposal' }, [icon('layers', { size: 14 }), textSpan(`Da investigação “${from}”`)]) : null,
      terms.length ? el('dl', { class: 'key-terms' }, terms.map(([term, value]) => el('div', { class: 'key-term' }, [el('dt', { text: term }), el('dd', { text: value })]))) : null,
      el('p', { class: 'inbox-progress', text: 'Aprovar autoriza só a tarefa interna do plano. Nada é contratado, pago ou enviado.' })
    ].filter(Boolean)),
    el('div', { class: 'inbox-side' }, [
      pill(mine ? { label: 'Aguardando você', tone: 'warning', icon: 'clock' } : { label: 'Outra pessoa decide', tone: 'info', icon: 'clock' }),
      el('div', { class: 'inbox-actions' }, [
        button('Ver contexto', { size: 'sm', iconName: 'eye', onClick: () => openRecord(ctx, recordRef('missao', mission.id)) }),
        mine ? linkButton('Revisar e decidir', ctx.href(path), { variant: 'primary', size: 'sm' }) : null
      ].filter(Boolean))
    ])
  ]);
}
export const missionReadError = (ctx, error) => errorState({ title: 'As missões que esperam decisão não puderam ser lidas', error, onRetry: () => ctx.reload() });

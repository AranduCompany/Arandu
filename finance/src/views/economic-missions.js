// Missão econômica supervisionada (ARA-43) dentro da tela Impacto econômico.
// Propor usa a mesma leitura que a tela calculou, mas o servidor recalcula tudo: daqui só
// saem parâmetros declarados (recorte, choque, premissas e limite de materialidade).
// Aprovar, revogar e executar passam pelas regras do servidor; os botões são só atalhos.

import { attrsForHref } from '../../../lib/finance/record-links.mjs';
import { el, icon, formatDate, formatDateTime, textSpan, uid, plural } from '../core.js';
import { card, button, linkButton, field, emptyState, errorState, loading, mutedText, tag, onSubmit, toast, toastError, confirmDialog, promptDialog } from '../ui.js';
import { brl, nothingInCdi } from '../../../lib/finance/economic-impact-copy.mjs';
import { outcomeRows } from '../../../lib/finance/economic-mission-outcome.mjs';
import { reevaluationText } from '../../../lib/finance/economic-mission-reevaluation.mjs';
import { missionTimeline, approvalComparison } from '../../../lib/finance/mission-timeline.mjs';
import { pluralText } from '../../../lib/finance/display-text.mjs';
import { missionTrailNode } from './mission-context.js';
import { missionEstimateSection } from './mission-estimate.js';
import { operationsPanel, quietLine } from './economic-operations.js';
import { missingReviewer } from './shared/people.js';
import { MISSION_BOUNDARY, closedReasonText, proposeReasonText, eventLabel, confidenceText, indicatorFactRows, isDivergenceMission, divergenceMissionRows, divergenceFollowUpView, followUpHistoryView, FOLLOWUP_TEMPORARY_NOTE, FOLLOWUP_DEDUP_NOTE, outcomeNote, thresholdFromForm, missionOrigin, investigationProvenance, proposalAuthorizationText } from '../../../lib/finance/economic-mission-copy.mjs';
import { MISSION_ORIGINS, MISSION_ORIGINS_TEXT } from '../../../lib/finance/mission-origins.mjs';
import { missionStateLabel, missionStateTone, alternativeLabel, missionActions, missionEstimate, canPropose, missionPriority, investigationHref } from '../../../lib/finance/mission-state.mjs';

function defs(rows) {
  return el('dl', { class: 'impact-defs' }, rows.filter(Boolean).flatMap(([label, value]) => [el('dt', { text: label }), el('dd', { text: pluralText(value) })]));
}
function list(items, label) {
  return el('ul', { class: 'impact-list', role: 'list', 'aria-label': label }, items.map((text) => el('li', { text: pluralText(text) })));
}
const who = (ctx, id) => {
  if (!id) return 'Não informado';
  if (id === ctx.viewer?.id) return 'Você';
  const member = (ctx.members || []).find((row) => row.user_id === id);
  return member?.display_name || (member ? 'Membro da equipe' : 'Pessoa sem acesso atual');
};

/**
 * @param {object} ctx contexto da aplicação
 * @param {{scope: () => ({entity:string, asOf:string, body:object}|null)}} options
 */
export function missionPanel(ctx, { scope, entityLabel = () => 'Entidade', canAdmin = () => false, withOperations = false, withQueue = true, listAbove = false }) {
  const authzSlot = el('div', { class: 'stack', 'aria-live': 'polite', 'data-testid': 'proposal-authorization' });
  const queueSlot = el('div', { class: 'stack', 'aria-live': 'polite', 'data-testid': 'decision-queue' });
  const proposeSlot = el('div', { class: 'stack' });
  const listSlot = el('div', { class: 'stack', 'aria-live': 'polite' });
  const operations = withOperations ? operationsPanel(ctx, { entityLabel }) : null;
  const drafts = new Map();
  let entity = null;
  let requestedId = null;

  function proposeCard(result) {
    if (!canPropose(ctx.viewer?.role)) {
      return card({ title: 'Missão econômica', body: [mutedText('Sua função pode acompanhar missões, mas não propor. Peça a alguém de finanças.')] });
    }
    if (result?.calculation?.status !== 'calculated' || !result?.totals) {
      return card({ title: 'Missão econômica', body: [mutedText(nothingInCdi(result) ? 'Esta missão parte de um impacto calculado em operações de CDI, e não há nenhuma nesta leitura.' : 'Uma missão só é proposta a partir de uma leitura calculada. Complete as premissas e recalcule.')] });
    }
    const amount = el('input', { class: 'input', name: 'threshold_amount', inputmode: 'decimal', placeholder: 'Ex.: 50000,00', required: true });
    const source = el('input', { class: 'input', name: 'threshold_source', placeholder: 'Ex.: Política de tesouraria, item 3', required: true, maxlength: '300' });
    const message = el('p', { class: 'field-error', role: 'alert', hidden: true });
    const outcome = el('div', { 'aria-live': 'polite' });
    const submit = button('Propor missão', { variant: 'primary', type: 'submit', iconName: 'flag' });
    const form = el('form', { class: 'impact-premises', novalidate: 'novalidate', 'aria-label': 'Propor missão econômica' }, [
      el('div', { class: 'impact-form-grid' }, [
        field({ label: 'Limite de materialidade (R$)', control: amount, required: true, hint: 'Diferença nas parcelas a partir da qual a empresa quer revisão.' }),
        field({ label: 'Fonte do limite', control: source, required: true, hint: 'De onde vem o limite: política, ata ou decisão.' })
      ]),
      message,
      el('div', { class: 'form-actions' }, [submit]),
      outcome
    ]);
    onSubmit(form, async (event) => {
      event.preventDefault();
      const parsed = thresholdFromForm(amount.value);
      const errors = [parsed.ok ? null : parsed.error, source.value.trim().length < 3 ? 'Fonte do limite: informe de onde vem.' : null].filter(Boolean);
      if (errors.length) { message.textContent = errors.join(' '); message.hidden = false; return; }
      message.hidden = true;
      const current = scope();
      if (!current) return;
      const query = new URLSearchParams({ organization_id: ctx.organization.id, legal_entity_id: current.entity, as_of: current.asOf });
      try {
        const response = await ctx.send(`economic-missions/propose?${query}`, { ...current.body, threshold_amount: parsed.value, threshold_source: source.value.trim() });
        if (!response.ok) {
          outcome.replaceChildren(el('p', { class: 'callout callout-attention compact' }, [icon('info', { size: 14 }), textSpan(proposeReasonText(response.reason))]));
          return;
        }
        outcome.replaceChildren(el('p', { class: 'callout callout-info compact' }, [icon('check', { size: 14 }),
          textSpan(response.reused ? 'Esta leitura já tem uma missão aberta. Ela aparece abaixo.' : 'Missão proposta. Ela aguarda aprovação de outra pessoa com papel de aprovação.')]));
        await refresh(response.mission?.id);
      } catch (error) { toastError(error); }
    });
    return card({
      title: 'Missão econômica',
      subtitle: 'Transforme esta leitura em uma proposta de revisão, com aprovação humana antes de qualquer efeito.',
      body: [mutedText(MISSION_BOUNDARY), form]
    });
  }

  // Central de decisões: propostas aguardando decisão humana em todas as entidades visíveis.
  async function refreshQueue(after = null) {
    queueSlot.replaceChildren(loading('Carregando decisões pendentes…'));
    try {
      const result = await ctx.api(`economic-missions?organization_id=${ctx.organization.id}&queue=decisions`);
      const all = result.rows || [];
      const above = await after;
      const rows = above?.size ? all.filter((mission) => !above.has(mission.id)) : all;
      if (!rows.length) queueSlot.replaceChildren(all.length ? el('span', { hidden: true }) : quietLine('Nenhuma decisão pendente. Uma missão proposta pela equipe ou pelo monitoramento do CDI aparece aqui.'));
      else queueSlot.replaceChildren(card({ title: rows.length < all.length ? 'Outras decisões pendentes' : 'Decisões pendentes',
        subtitle: 'Da prioridade mais alta para a mais baixa. Nada é executado sem aprovação.', body: rows.map((mission) => missionItem(mission, rows.length === 1 && !after, true)) }));
      return new Set(rows.map((mission) => mission.id));
    } catch (error) {
      queueSlot.replaceChildren(errorState({ title: 'Não foi possível carregar as decisões pendentes', error, onRetry: () => refreshQueue() }));
      return new Set();
    }
  }

  // Propostas automáticas: autorização própria, separada do monitoramento e desligada por padrão.
  async function refreshAuthorization() {
    if (!entity) { authzSlot.replaceChildren(); return; }
    const current = entity;
    try {
      const result = await ctx.api(`economic-missions?organization_id=${ctx.organization.id}&legal_entity_id=${current}&authorization=proposals`);
      if (current !== entity) return;
      const authorization = result.authorization || {};
      const text = proposalAuthorizationText(authorization);
      const body = [el('p', { text: text.detail })];
      if (authorization.enabled) body.push(mutedText(`Autorizado por ${who(ctx, authorization.authorized_by)} em ${formatDateTime(authorization.changed_at)}.`));
      if (canAdmin()) {
        const toggle = button(authorization.enabled ? 'Revogar propostas automáticas' : 'Autorizar propostas automáticas',
          { type: 'button', variant: authorization.enabled ? 'secondary' : 'primary' });
        toggle.addEventListener('click', async () => {
          const enabling = !authorization.enabled;
          const confirmed = await confirmDialog({
            title: enabling ? 'Autorizar propostas automáticas?' : 'Revogar propostas automáticas?',
            description: enabling
              ? 'Eventos materiais do CDI capturados depois desta autorização viram propostas para decisão humana. Nada é aprovado ou executado automaticamente.'
              : 'Nenhuma nova proposta automática será criada, e as propostas automáticas abertas desta entidade serão bloqueadas.',
            confirmLabel: enabling ? 'Autorizar' : 'Revogar', tone: enabling ? 'primary' : 'danger'
          });
          if (!confirmed) return;
          toggle.disabled = true;
          try {
            const response = await ctx.send('economic-missions/autopropose', { organization_id: ctx.organization.id, legal_entity_id: current, enabled: enabling, expected: authorization.id });
            toast(enabling ? 'Propostas automáticas autorizadas.' : `Propostas automáticas revogadas${response.closed_missions ? `; ${plural(response.closed_missions, 'proposta aberta bloqueada', 'propostas abertas bloqueadas')}` : ''}.`);
            await refresh();
          } catch (error) { toastError(error); toggle.disabled = false; }
        });
        body.push(el('div', { class: 'form-actions' }, [toggle]));
      } else body.push(mutedText('Só administradores do grupo autorizam ou revogam propostas automáticas.'));
      authzSlot.replaceChildren(card({ title: text.label, body }));
    } catch (error) {
      authzSlot.replaceChildren(errorState({ title: 'Não foi possível carregar a autorização de propostas', error, onRetry: refreshAuthorization }));
    }
  }

  // Primeira leitura de cada parte: a página mostra uma por vez, na ordem, e nada desce quando a de cima chega.
  let started = null;
  const first = new Promise((resolve) => { started = resolve; });
  async function refresh(openId = null) {
    // Vinda de um link, a lista da entidade fica em cima; sem link, a fila de decisões.
    const listFirst = withQueue && listAbove;
    const queueFirst = withQueue && !listFirst ? refreshQueue() : null;
    const list = entity ? refreshList(openId, queueFirst) : null;
    const queue = listFirst ? refreshQueue(list) : queueFirst;
    const parts = { queue, operations: operations?.refresh() ?? null, authorization: refreshAuthorization(), list };
    started?.(parts);
    started = null;
    await parts.list;
  }

  // Sem missão: na área Missões, quais leituras viram proposta, o que cada uma exige e onde começar. Em Cenários, a leitura está na própria tela.
  function emptyMissions() {
    const guide = withOperations && canPropose(ctx.viewer?.role);
    return [emptyState({ title: 'Nenhuma missão registrada', iconName: 'flag', compact: true,
      text: guide ? 'Uma missão começa por uma destas leituras. Você propõe, e outra pessoa com papel de aprovação decide.'
        : canPropose(ctx.viewer?.role) ? `Uma missão nasce de ${MISSION_ORIGINS_TEXT}. Ela aparece aqui com o histórico.` : 'Quando alguém da equipe propuser uma, ela aparece aqui com o histórico.',
      action: !guide && canPropose(ctx.viewer?.role) ? linkButton('Ver como começar', ctx.href(`/finance/missions.html${entity ? `?entidade=${encodeURIComponent(entity)}` : ''}`), { size: 'sm' }) : null }),
    guide ? el('ul', { class: 'impact-list', role: 'list', 'aria-label': 'Leituras que originam missão' }, MISSION_ORIGINS.map((origin) => el('li', {}, [
      el('strong', { text: origin.title }), textSpan(`. ${origin.needs} `), el('a', { href: ctx.href(origin.path(entity)), text: origin.action })]))) : null].filter(Boolean);
  }

  async function refreshList(openId, after = null) {
    listSlot.replaceChildren(loading('Carregando missões desta entidade…'));
    try {
      const result = await ctx.api(`economic-missions?organization_id=${ctx.organization.id}&legal_entity_id=${entity}`);
      const all = result.rows || [];
      const above = await after;
      const rows = above?.size ? all.filter((m) => !above.has(m.id) || m.id === openId) : all;
      if (all.length && !rows.length) {
        listSlot.replaceChildren(quietLine(`${all.length === 1 ? 'A única missão desta entidade está' : 'As missões desta entidade estão'} acima, em Decisões pendentes.`));
        return new Set();
      }
      if (!rows.length) {
        listSlot.replaceChildren(card({ title: 'Missões desta entidade', body: emptyMissions() }));
        return new Set();
      }
      const items = rows.map((mission) => missionItem(mission, mission.id === openId || (withQueue && all.length === 1 && !openId && mission.state !== 'proposed')));
      // Link vindo de outra tela: só abre se a missão estiver na lista desta entidade, lida sob o acesso do usuário.
      // Fora dela, a mesma mensagem vale para "não existe" e "não é sua": nada vaza entre organizações ou entidades.
      const wanted = requestedId && requestedId === openId;
      const found = wanted && rows.some((m) => m.id === openId);
      const notice = wanted && !found ? el('p', { class: 'callout callout-attention compact', role: 'status', 'data-testid': 'mission-link-unavailable' }, [icon('info', { size: 14 }), textSpan('A missão do link não está entre as missões recentes desta entidade disponíveis para a sua conta.')]) : null;
      const first = found ? items.splice(rows.findIndex((m) => m.id === openId), 1) : [];
      listSlot.replaceChildren(card({ title: 'Missões desta entidade', subtitle: `${found ? 'A missão aberta primeiro; as demais, da mais recente para a mais antiga.' : 'Da mais recente para a mais antiga.'}${rows.length < all.length ? ` ${plural(all.length - rows.length, 'que espera decisão está', 'que esperam decisão estão')} acima.` : ''}`, body: [notice, ...first, ...items].filter(Boolean) }));
      if (found && listSlot.getBoundingClientRect().top > window.innerHeight / 2) first[0].scrollIntoView({ block: 'start' });
      requestedId = null;
      return new Set(rows.map((m) => m.id));
    } catch (error) {
      listSlot.replaceChildren(errorState({ title: 'Não foi possível carregar as missões', error, onRetry: () => refresh(openId) }));
      return new Set();
    }
  }

  function missionItem(mission, open, inQueue = false) {
    const origin = missionOrigin(mission);
    const priority = missionPriority(mission);
    const can = mission.state === 'proposed' ? missionActions(mission, ctx.viewer) : null;
    const turn = can && (can.approve ? 'Você pode decidir' : can.segregationNote ? 'Você propôs: outra pessoa decide' : 'Espera um administrador ou gestor financeiro');
    const details = el('details', { class: 'mission-item', 'data-mission-state': mission.state, 'data-mission-origin': origin.automatic ? 'automatic' : origin.investigation ? 'investigation' : 'manual', ...(open ? { open: 'open' } : {}) });
    const summary = el('summary', { class: 'mission-summary' }, [
      el('strong', { text: mission.plan?.objective || mission.objective }),
      tag(missionStateLabel(mission.state), missionStateTone(mission.state)),
      tag(origin.label, origin.automatic || origin.investigation ? 'accent' : 'neutral'),
      priority ? tag(priority.label, priority.tone) : null,
      turn ? el('strong', { class: 'mission-turn small', text: turn }) : null,
      el('span', { class: 'muted small', text: `${inQueue ? `${entityLabel(mission.legal_entity_id)} · ` : ''}Proposta em ${formatDateTime(mission.proposed_at)} · corte ${formatDate(mission.as_of)}${missionEstimate(mission) ? ` · impacto estimado ${brl(missionEstimate(mission).value)} ${missionEstimate(mission).where}` : ''}` })
    ].filter(Boolean));
    const body = el('div', { class: 'stack mission-body' });
    details.append(summary, body);
    // Abrir de novo redesenha o cartão; a comparação com o publicado é lida uma vez só.
    let estimate = null;
    const estimateSection = () => (estimate ??= missionEstimateSection(ctx, mission));
    const fill = () => {
      body.replaceChildren(...missionBody(mission, estimateSection));
      if (mission.task_id) {
        const status = el('p', { class: 'muted small', text: 'Consultando estado da tarefa…' });
        // Resultado e releitura ficam junto da revisão, antes do que está recolhido.
        const record = body.querySelector('[data-testid="mission-why"]');
        if (record) record.before(status); else body.append(status);
        ctx.api(`economic-missions?organization_id=${ctx.organization.id}&mission_id=${mission.id}`).then((detail) => {
          const labels = { open: 'Aberta', done: 'Concluída', cancelled: 'Cancelada' };
          status.textContent = detail.task && labels[detail.task.status]
            ? `Estado atual da tarefa: ${labels[detail.task.status]}.`
            : 'Estado atual da tarefa indisponível.';
          // Cinco conceitos distintos: efeito, tarefa, declaração, resultado observado e benefício atribuível.
          const agenda = reevaluationText(detail.reevaluation);
          body.querySelector('.trail')?.replaceWith(trailOf(detail.mission ?? mission, detail));
          const rows = [...outcomeRows(detail.outcome), ...(agenda && detail.outcome ? [['Agenda de reavaliação', agenda]] : [])];
          if (rows.length) status.after(el('section', { class: 'mission-outcome', 'aria-label': 'Resultado da missão' }, [
            el('h3', { class: 'impact-subhead', text: 'Resultado da missão' }), defs(rows),
            mutedText(outcomeNote(mission))]));
          const followup = isDivergenceMission(mission) ? divergenceFollowUpView(detail.outcome?.followup, { formatDate }) : null;
          if (followup) status.after(divergenceFollowUpSection(followup, mission, detail.followups));
        }).catch(() => { status.textContent = 'Não foi possível consultar o estado atual da tarefa nem o resultado.'; });
      }
    };
    if (open) fill();
    details.addEventListener('toggle', () => { if (details.open) fill(); });
    return details;
  }

  // Acompanhamento das divergências: releitura no mesmo corte, sem inferir causa nem benefício. A nova investigação é sugerida, nunca aberta sozinha.
  function divergenceFollowUpSection(view, mission, followups) {
    const memory = followUpMemory(mission, followups);
    if (view.impossible) return el('section', { class: 'mission-followup', tabindex: '-1', 'aria-label': 'Acompanhamento das divergências', 'data-followup': 'impossible' }, [
      el('h3', { class: 'impact-subhead', text: 'Acompanhamento das divergências' }), mutedText(view.text), ...memory]);
    const originHref = investigationHref({ id: mission.origin?.investigation?.id, legal_entity_id: mission.legal_entity_id });
    const link = originHref
      ? el('p', {}, [el('a', { class: 'link-arrow', href: originHref, ...attrsForHref(originHref), 'data-testid': 'followup-investigation-link' },
        [textSpan(view.newInvestigation ? 'Abrir a investigação para uma nova leitura' : 'Abrir a investigação de origem'), icon('arrowRight', { size: 14 })])]) : null;
    return el('section', { class: 'mission-followup', tabindex: '-1', 'aria-label': 'Acompanhamento das divergências', 'data-followup': view.newInvestigation ? 'new-investigation' : 'ok' }, [
      el('h3', { class: 'impact-subhead', text: 'Acompanhamento das divergências' }), defs(view.summary),
      view.items.length ? el('ul', { class: 'impact-list', role: 'list', 'aria-label': 'Divergências acompanhadas' }, view.items.map((item) => el('li', {}, [el('strong', { text: item.label }), textSpan(` — ${item.detail}`)]))) : mutedText('A investigação original não tinha diferença confirmada para acompanhar.'),
      mutedText(view.boundary), link, ...memory]);
  }

  // Memória da missão: consulta temporária x observações persistidas. Registrar é uma ação explícita de quem pode propor missões.
  function followUpMemory(mission, followups) {
    const history = followUpHistoryView(followups, { formatDateTime, who: (id) => who(ctx, id) });
    const nodes = [el('h3', { class: 'impact-subhead', text: 'Observações registradas' }), mutedText(FOLLOWUP_TEMPORARY_NOTE)];
    if (canPropose(ctx.viewer?.role)) {
      nodes.push(el('div', { class: 'form-actions' }, [button('Registrar esta leitura', { iconName: 'check', attrs: { 'data-testid': 'followup-record' }, onClick: async () => {
        try {
          const response = await ctx.send('economic-missions/record-followup', { organization_id: ctx.organization.id, mission_id: mission.id });
          toast(response?.deduped ? 'Leitura igual à última observação: nada novo foi gravado.' : 'Observação registrada.');
        } catch (error) { toastError(error); }
        await refresh(mission.id);
      } })]), mutedText(FOLLOWUP_DEDUP_NOTE));
    }
    if (history === null) nodes.push(mutedText('O histórico de observações não pôde ser consultado agora.'));
    else if (!history.length) nodes.push(mutedText('Nenhuma observação registrada ainda.'));
    else nodes.push(el('ol', { class: 'impact-list', role: 'list', 'aria-label': 'Histórico de observações', 'data-testid': 'followup-history' }, history.map((entry) =>
      el('li', {}, [el('strong', { text: entry.title }), textSpan(` — ${entry.detail}`),
        entry.changes.length ? el('ul', { class: 'impact-list', role: 'list' }, entry.changes.map((text) => el('li', { text }))) : mutedText(entry.first ? 'Primeira observação: base para as seguintes.' : 'Sem mudança desde a observação anterior.')]))));
    return nodes;
  }

  const trailOf = (mission, detail = {}) => missionTrailNode(ctx, { ...detail, mission }, { actions: (trail) => [...missionButtons(mission), trail.headline.restart ? restartLink(mission) : null, trail.headline.reread ? button('Conferir a releitura', { variant: 'primary', onClick: (event) => showFollowUp(event) }) : null,
    // Uma tarefa, um link: é a ação do aviso enquanto a revisão está aberta e segue ali, discreta, depois dela.
    mission.task_id ? linkButton('Abrir a tarefa de revisão', ctx.href(`/finance/tasks.html#task-${mission.task_id}`), { variant: trail.headline.review ? (trail.headline.reread ? 'secondary' : 'primary') : 'ghost' }) : null] });
  /** Leva à releitura, onde está o registro da observação. Nada é gravado por chegar lá. */
  function showFollowUp(event) {
    const section = event.currentTarget.closest('.mission-item')?.querySelector('.mission-followup');
    section?.scrollIntoView({ block: 'start' }); section?.focus({ preventScroll: true });
  }
  /** Encerrada sem efeito: a retomada é uma leitura nova, na investigação de origem ou em Cenários. */
  function restartLink(mission) {
    const origin = investigationHref({ id: mission.origin?.investigation?.id, legal_entity_id: mission.legal_entity_id });
    return linkButton(origin ? 'Refazer na investigação' : 'Refazer em Cenários', ctx.href(origin ?? `/finance/economic-impact.html?entidade=${encodeURIComponent(mission.legal_entity_id)}`), { variant: 'primary' });
  }
  const subhead = (text) => el('h3', { class: 'impact-subhead', text });
  const fold = (title, nodes, attrs = {}) => el('details', { class: 'eco-details mission-fold', ...attrs }, [el('summary', { text: title }), el('div', { class: 'stack' }, nodes.filter(Boolean))]);

  function missionBody(mission, estimateSection) {
    const plan = mission.plan || {};
    const origin = missionOrigin(mission);
    const divergence = isDivergenceMission(mission);
    const indicatorRows = indicatorFactRows(mission, { formatDate, money: brl });
    const closed = closedReasonText(mission.closed_reason);
    const priority = missionPriority(mission);
    const out = [trailOf(mission)];
    const alone = missionActions(mission, ctx.viewer).segregationNote ? missingReviewer(ctx, 'Ainda não há quem decida: é preciso outro administrador ou gestor financeiro.') : null;
    if (alone) out.push(alone);
    // Antes de decidir ou executar, e depois de concluir: o que foi registrado na dívida desde a decisão (ou desde a proposta).
    out.push(el('p', { class: 'small' }, linkButton(`Ver o que mudou na dívida desde a ${mission.decided_at ? 'decisão' : 'proposta'}`,
      ctx.href(`/finance/twin.html?${new URLSearchParams({ entidade: mission.legal_entity_id, desde: `missao:${mission.id}` })}#mudancas`), { variant: 'ghost', size: 'sm' })));
    // O encerramento sem efeito já está na trilha; o motivo da conclusão fica à vista aqui.
    if (closed && mission.state === 'completed') out.push(el('p', { class: 'callout callout-info compact' }, [icon('info', { size: 14 }), textSpan(closed)]));

    // À vista: o que decide a proposta. O registro completo fica recolhido logo abaixo.
    // Concluída, a proposta já foi decidida: a revisão e o resultado vêm primeiro, e o porquê fica recolhido.
    const done = mission.state === 'completed' && Boolean(mission.task_id);
    const why = [];
    if (divergence) {
      why.push(...(done ? [] : [subhead('Por que esta missão existe')]), el('p', { text: plan.objective || mission.objective || 'Revisar divergências de principal entre pagamentos e cronograma.' }),
        defs(divergenceMissionRows(mission, { formatDate })),
        subhead('Limitações'), list(plan.limitations || [], 'Limitações'),
        defs([['Proposta', 'Criar uma tarefa interna de revisão. Nenhuma ação financeira é executada.'], ['Decisão', 'Humana. A missão não decide nada financeiro.']]));
    } else {
      why.push(...(done ? [] : [subhead('Por que esta missão existe')]), el('p', { text: plan.problem?.statement || 'Problema não informado.' }),
        defs([
          ['Limite de materialidade', `${brl(plan.materiality?.threshold_amount)} (${plan.materiality?.threshold_source || 'fonte não informada'})`],
          ['Diferença estimada nas parcelas', plan.estimates?.delta_installments == null ? 'Não calculada' : brl(plan.estimates.delta_installments)],
          indicatorRows ? (plan.estimates?.delta_balance == null ? null : ['Diferença no saldo em reais', `${brl(plan.estimates.delta_balance)}, sem somar às parcelas`]) : ['Diferença estimada nos juros', brl(plan.estimates?.delta_interest)],
          ['Horizonte', plan.estimates?.horizon_months ? `${plan.estimates.horizon_months} meses` : indicatorRows ? 'Até o fim de cada operação' : 'Não informado'],
          ['Confiança', confidenceText(plan.confidence, indicatorRows ? 'indicator' : null)]
        ]),
        done ? null : estimateSection(),
        subhead('Alternativas consideradas'), el('div', { class: 'table-scroll' }, el('table', { class: 'data-table compact', 'aria-label': 'Alternativas consideradas' }, [
          el('thead', {}, el('tr', {}, ['Alternativa', 'Benefícios', 'Custos', 'Riscos', 'Executável aqui'].map((text) => el('th', { scope: 'col', text })))),
          el('tbody', {}, (plan.alternatives || []).map((alt) => el('tr', {}, [
            el('td', { class: 'cell-primary', 'data-label': 'Alternativa', text: `${alternativeLabel(alt.key)}${plan.proposal?.alternative === alt.key ? ' (proposta)' : ''}` }),
            el('td', { 'data-label': 'Benefícios', text: (alt.benefits || []).join('; ') }),
            el('td', { 'data-label': 'Custos', text: (alt.costs || []).join('; ') }),
            el('td', { 'data-label': 'Riscos', text: (alt.risks || []).join('; ') }),
            el('td', { 'data-label': 'Executável aqui', text: alt.executable ? 'Sim, após aprovação' : 'Não' })
          ])))
        ])),
        defs([['Proposta', plan.proposal?.rationale || 'Não informada.'], ['Decisão', 'Humana. A missão não decide nada financeiro.']]),
        subhead('O que falta e o que invalida a proposta'), list([...(plan.missing_information || []), ...(plan.invalidated_if || []).map((line) => `Invalida: ${line}`)], 'Limitações'));
    }
    if (done) out.push(reviewNotes(mission.task_id), ...(divergence ? [] : [estimateSection()]), fold('Por que esta missão existe', why, { 'data-testid': 'mission-why' }));
    else out.push(...why.filter(Boolean));

    const policy = mission.origin?.policy || {};
    const originHref = origin.investigation ? investigationHref({ id: mission.origin.investigation.id, legal_entity_id: mission.legal_entity_id }) : null;
    // Volta à investigação pela relação gravada na origem (mesma entidade da missão), não por título ou data.
    if (originHref) out.push(el('p', {}, [el('a', { class: 'link-arrow', href: originHref, ...attrsForHref(originHref), 'data-testid': 'mission-investigation-link' }, [textSpan('Abrir a investigação de origem'), icon('arrowRight', { size: 14 })])]));
    out.push(fold('Origem e prioridade', [
      el('p', { text: origin.detail }),
      origin.automatic ? defs([
        ['Evento', `Mudança material do CDI na captura oficial de ${formatDateTime(mission.origin?.collected_at)}`],
        ['CDI anualizado', plan.facts?.baseline_annual_di_pct && plan.facts?.observed_annual_di_pct ? `${plan.facts.baseline_annual_di_pct.replace('.', ',')}% → ${plan.facts.observed_annual_di_pct.replace('.', ',')}%` : 'Não informado'],
        ['Política que permitiu a proposta', `Limite de ${brl(Number(policy.threshold_cents) / 100)} por operação`],
        ['Política autorizada por', `${who(ctx, mission.policy_authorized_by)} em ${formatDateTime(policy.authorized_at)}`],
        ['Propostas autorizadas por', mission.proposal_authorized_by ? `${who(ctx, mission.proposal_authorized_by)} em ${formatDateTime(mission.origin?.proposal_authorization?.authorized_at)}` : 'Não informado'],
        ['Quem propôs', 'Sistema (monitoramento do CDI), sem autor humano'],
        ['Metodologias', (mission.origin?.methodologies || []).length ? `${mission.origin.methodologies.length} registradas na trilha` : 'Não informadas']
      ]) : null,
      origin.investigation ? defs(investigationProvenance(mission.origin.investigation, { formatDate, formatDateTime, who: (id) => who(ctx, id) })) : null,
      priority ? defs([
        ['Faixa', `${priority.label}: ${priority.rule}`],
        ['Múltiplo do limite', priority.multiple ? `${priority.multiple} vezes` : 'Não informado'],
        ['Operações acima do limite', priority.materialExposures != null ? `${priority.materialExposures} de ${priority.exposures}` : 'Não informado'],
        ['Horizonte', priority.horizonMonths ? `${priority.horizonMonths} meses` : 'Não informado'],
        ['Exposições fora do cálculo', priority.gaps != null ? String(priority.gaps) : 'Não informado']
      ]) : null,
      priority ? mutedText('A prioridade ordena a fila; não é nota de risco nem recomendação de instituição.') : null
    ]));
    if (!divergence) out.push(fold('Fatos, premissas e inferência', [
      defs(indicatorRows ?? [
        ['Data de corte', formatDate(plan.facts?.as_of)],
        ['CDI de referência (anualizado)', plan.facts?.baseline_annual_di_pct ? `${plan.facts.baseline_annual_di_pct.replace('.', ',')}%` : 'Não informado'],
        ['Fonte', plan.facts?.source || 'Não informada'],
        ['Saldo elegível', brl(plan.facts?.eligible_outstanding_brl)],
        ['Saldo registrado em CDI', brl(plan.facts?.di_registered_outstanding_brl)],
        ['Exposições', plan.facts?.exposures ? `${plan.facts.exposures.eligible} elegíveis · ${plan.facts.exposures.incomplete} incompletas · ${plan.facts.exposures.excluded} excluídas` : 'Não informado']
      ]),
      subhead('Premissas'), list(plan.assumptions || [], 'Premissas'), subhead('Inferência'), el('p', { text: plan.inference || 'Não informada.' })
    ]));
    const history = el('div', { class: 'stack' }, [button('Ver histórico de eventos', { variant: 'ghost', size: 'sm', iconName: 'clock', onClick: () => loadHistory(mission, history) })]);
    out.push(fold('Autorização e registro', [
      defs([
        ['Estado', missionStateLabel(mission.state)],
        ['Versão', String(mission.version)],
        ['Proposta por', origin.automatic ? 'Sistema, sob política autorizada' : who(ctx, mission.proposed_by)],
        mission.decided_by ? ['Decidida por', `${who(ctx, mission.decided_by)} em ${formatDateTime(mission.decided_at)}`] : null,
        mission.decision_note ? ['Nota da decisão', mission.decision_note] : null,
        mission.approval_expires_at && ['approved', 'executing', 'verifying'].includes(mission.state) ? ['Aprovação vale até', formatDateTime(mission.approval_expires_at)] : null,
        ...approvalComparison(mission),
        ['Ação autorizável', plan.action?.task_title ? `Criar a tarefa “${plan.action.task_title}”` : 'Não informada'],
        mission.evidence ? ['Resultado verificado', `Tarefa criada em ${formatDateTime(mission.evidence.task_created_at)} e conferida em ${formatDateTime(mission.evidence.verified_at)}`] : null
      ]), history
    ]));
    if (mission.task_id && !done) out.push(reviewNotes(mission.task_id));
    return out;
  }

  function reviewNotes(taskId) {
    const section = el('section', { class: 'stack', 'aria-label': 'Registros da revisão' });
    const items = el('div', { 'aria-live': 'polite' }, loading('Carregando registros…'));
    const load = async () => {
      try {
        const result = await ctx.api(`comments?organization_id=${ctx.organization.id}&object_type=task&object_id=${encodeURIComponent(taskId)}`);
        const rows = result.rows || [];
        items.replaceChildren(rows.length ? el('ul', { class: 'impact-list' }, rows.map(row =>
          el('li', {}, [el('strong', { text: row.author_name || who(ctx, row.author_id) }),
            textSpan(` · ${formatDateTime(row.created_at)} · ${row.body}`)]))) : mutedText('Nenhum registro da revisão.'));
        if (result.has_more) items.append(mutedText('Mostrando os 50 registros mais recentes.'));
      } catch (error) {
        items.replaceChildren(errorState({ title: 'Registros da revisão indisponíveis', error, onRetry: load }));
      }
    };
    section.append(el('h3', { class: 'impact-subhead', text: 'Registros da revisão' }),
      mutedText('Declarações da equipe na tarefa. Não comprovam resultado financeiro.'), items);
    if (['admin', 'finance_manager', 'analyst'].includes(ctx.viewer?.role)) {
      // Registrar a leitura redesenha a missão: o que a pessoa já escreveu aqui volta com ela.
      const input = el('textarea', { rows: '3', maxlength: '4000', 'aria-label': 'Registro da revisão', oninput: () => drafts.set(taskId, input.value) });
      input.value = drafts.get(taskId) ?? '';
      const submit = button('Registrar na tarefa', { type: 'submit', variant: 'secondary' });
      const form = el('form', { class: 'stack' }, [input, submit]);
      let clientId = uid(), lastBody = null;
      onSubmit(form, async event => {
        event.preventDefault();
        const body = input.value.trim();
        if (!body || /[<>]/.test(body)) { toastError(new Error('Informe texto simples, sem < ou >.')); return; }
        if (lastBody !== null && lastBody !== body) clientId = uid();
        lastBody = body;
        submit.disabled = true;
        try {
          await ctx.send('comments', { organization_id: ctx.organization.id, object_type: 'task', object_id: taskId,
            visibility: 'internal', body, mention_ids: [], client_id: clientId });
          input.value = ''; drafts.delete(taskId); lastBody = null; clientId = uid();
          await load();
        } catch (error) { toastError(error); }
        finally { submit.disabled = false; }
      });
      section.append(form);
    }
    void load();
    return section;
  }

  async function loadHistory(mission, slot) {
    slot.replaceChildren(loading('Carregando histórico…'));
    try {
      const detail = await ctx.api(`economic-missions?organization_id=${ctx.organization.id}&mission_id=${mission.id}`);
      const rows = missionTimeline({ events: detail.events || [], followups: detail.followups, formatDateTime });
      slot.replaceChildren(el('h3', { class: 'impact-subhead', text: 'Histórico da missão' }), rows.length
        ? el('ol', { class: 'impact-list mission-history', 'aria-label': 'Histórico da missão' }, rows.map((row) => el('li', {}, [
          el('strong', { text: row.title }), textSpan(` · ${row.automatic ? 'Sistema' : who(ctx, row.actor)} · ${formatDateTime(row.at)}`),
          ...row.details.map((text) => mutedText(text))])))
        : mutedText('Nenhum evento registrado para esta missão.'));
    } catch (error) { slot.replaceChildren(errorState({ title: 'Histórico indisponível', error, onRetry: () => loadHistory(mission, slot) })); }
  }

  /** Ações que esta pessoa pode pedir agora; o servidor confere papel, segregação, versão e prazo. */
  function missionButtons(mission) {
    const can = missionActions(mission, ctx.viewer);
    const buttons = [];
    const act = async (path, body, success) => {
      try {
        const response = await ctx.send(`economic-missions/${path}`, { organization_id: ctx.organization.id, mission_id: mission.id, ...body });
        toast(success);
      } catch (error) { toastError(error); }
      await refresh(mission.id);
    };
    if (can.approve) buttons.push(button('Aprovar esta versão', { variant: 'primary', iconName: 'check', onClick: async () => {
      const ok = await confirmDialog({ title: 'Aprovar a missão?', description: `Autoriza somente criar a tarefa “${mission.plan?.action?.task_title}”. A aprovação vale por 4 horas e cai se a leitura econômica mudar.`, confirmLabel: 'Aprovar' });
      if (ok) await act('decide', { version: mission.version, plan_hash: mission.plan_hash, decision: 'approve' }, 'Missão aprovada.');
    } }));
    if (can.reject) buttons.push(button('Rejeitar', { iconName: 'x', onClick: async () => {
      const note = await promptDialog({ title: 'Rejeitar a missão', keep: `missao:${mission.id}`, label: 'Motivo (opcional)', confirmLabel: 'Rejeitar', tone: 'danger' });
      if (note !== null && note !== undefined) await act('decide', { version: mission.version, plan_hash: mission.plan_hash, decision: 'reject', note }, 'Missão rejeitada.');
    } }));
    if (can.execute) buttons.push(button(mission.state === 'approved' ? 'Executar ação aprovada' : 'Retomar e verificar', { variant: 'primary', iconName: 'arrowRight', onClick: () => act('execute', {}, 'Tarefa criada e verificada. Missão concluída.') }));
    if (can.revoke) buttons.push(button(can.expired ? 'Encerrar missão vencida' : 'Revogar aprovação', { iconName: 'x', onClick: async () => {
      const ok = await confirmDialog({ title: can.expired ? 'Encerrar a missão vencida?' : 'Revogar a aprovação?', description: 'A missão é encerrada sem executar nada.', confirmLabel: can.expired ? 'Encerrar' : 'Revogar', tone: 'danger' });
      if (ok) await act('cancel', { version: mission.version }, can.expired ? 'Missão encerrada.' : 'Aprovação revogada.');
    } }));
    if (can.cancel) buttons.push(button('Cancelar proposta', { iconName: 'x', onClick: async () => {
      const ok = await confirmDialog({ title: 'Cancelar a proposta?', confirmLabel: 'Cancelar proposta', tone: 'danger' });
      if (ok) await act('cancel', { version: mission.version }, 'Proposta cancelada.');
    } }));
    return buttons;
  }

  return {
    first,
    queue: queueSlot,
    operations: operations?.node ?? null,
    nodes: { authorization: authzSlot, propose: proposeSlot, list: listSlot },
    onReading(result) { proposeSlot.replaceChildren(proposeCard(result)); },
    async onEntity(nextEntity) { if (nextEntity !== entity) { entity = nextEntity; proposeSlot.replaceChildren(); } await refresh(); },
    /** Abre uma missão pedida por link, dentro da entidade escolhida. */
    async openRequested(nextEntity, missionId) { requestedId = missionId; entity = nextEntity; proposeSlot.replaceChildren(); await refresh(missionId); }
  };
}

const MISSION_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Área Missões (/finance/missions.html): fila de decisão e missões da entidade, com o mesmo painel usado em
 * Cenários. Propor exige uma leitura calculada, por isso a proposta continua em Cenários ou numa investigação.
 * Aceita ?entidade=&missao= (os mesmos parâmetros de Cenários) e ?missao= sozinha (link de aviso).
 */
export async function economicMissionsPage(ctx) {
  const { economicEntitySelect, entitiesGate, loadEntities, entityName } = await import('./entities.js');
  const entities = await loadEntities(ctx);
  ctx.header({ title: 'Missões econômicas', subtitle: 'Propostas de ação com decisão humana e resultado verificado. O Arandu não executa ação externa nem financeira.' });
  const root = el('div', { class: 'stack' });
  if (!entities.available || !entities.rows.length) {
    root.append(entitiesGate(ctx, entities, { text: 'Cada missão pertence a uma empresa.' }));
    return root;
  }
  const entitySelect = economicEntitySelect(entities);
  const panel = missionPanel(ctx, { scope: () => null, entityLabel: (id) => entityName(entities, id), canAdmin: () => Boolean(entities?.canAdmin), withOperations: true, listAbove: new URLSearchParams(location.search).has('missao') });
  // Vindo de um link, a missão pedida abre no topo; as filas da empresa vêm depois.
  const queues = [['queue', panel.queue], ['operations', panel.operations]];
  const mine = ['list', panel.nodes.list];
  const linkSlot = el('div', { hidden: true, 'aria-live': 'polite', 'data-testid': 'mission-link' });
  const parts = [...(new URLSearchParams(location.search).has('missao') ? [mine, ...queues] : [...queues, mine]), ['authorization', panel.nodes.authorization]];
  root.append(
    el('div', { class: 'eco-scope' }, [field({ label: 'Entidade', control: entitySelect })]),
    el('p', { class: 'muted' }, [textSpan('Uma missão nasce de uma leitura calculada: proponha a partir de '), el('a', { href: ctx.href('/finance/economic-impact.html'), text: 'Cenários' }), textSpan(' ou de uma '), el('a', { href: ctx.href('/finance/investigations.html'), text: 'investigação' }), textSpan('. Tarefas e aprovações da equipe ficam em '), el('a', { href: ctx.href('/finance/tasks.html'), text: 'Tarefas' }), textSpan(' e '), el('a', { href: ctx.href('/finance/approvals.html'), text: 'Aprovações' }), textSpan('.')]),
    linkSlot, ...parts.map(([, node]) => node)
  );
  for (const [, node] of parts.slice(1)) node.hidden = true;
  panel.first.then(async (ready) => { for (const [index, [key]] of parts.entries()) { await Promise.allSettled([ready[key]]); if (parts[index + 1]) parts[index + 1][1].hidden = false; } });
  const entry = new URLSearchParams(location.search);
  const wantedEntity = entry.get('entidade');
  if (wantedEntity && [...entitySelect.options].some((o) => o.value === wantedEntity)) entitySelect.value = wantedEntity;
  entitySelect.addEventListener('change', () => { linkSlot.hidden = true; panel.onEntity(entitySelect.value); });
  const wanted = String(entry.get('missao') ?? '').toLowerCase();
  // A missão do link não abriu: a tela diz isso antes das missões da empresa que mostra no lugar. "Não existe" e "não é sua" têm a mesma frase.
  const missed = (error = null) => {
    const below = `Abaixo estão as missões de ${entityName(entities, entitySelect.value)}.`;
    linkSlot.replaceChildren(!error || [403, 404].includes(error.status)
      ? el('p', { class: 'callout callout-attention compact' }, [icon('info', { size: 14 }), textSpan(`A missão do link não está disponível para a sua conta. ${below}`)])
      : card({ body: [errorState({ title: 'Não foi possível abrir a missão do link agora', error, onRetry: openLinked }), mutedText(below)] }));
    linkSlot.hidden = false;
    return panel.onEntity(entitySelect.value);
  };
  // Link de aviso (Notificações): só a missão. A empresa vem do detalhe lido sob o acesso do usuário.
  function openLinked() {
    return ctx.api(`economic-missions?${new URLSearchParams({ organization_id: ctx.organization.id, mission_id: wanted })}`).then(({ mission }) => {
      const owner = String(mission?.legal_entity_id ?? '');
      if (!mission?.id || ![...entitySelect.options].some((o) => o.value === owner)) return missed();
      linkSlot.hidden = true; entitySelect.value = owner;
      return panel.openRequested(owner, wanted);
    }).catch(missed);
  }
  if (wanted && MISSION_UUID.test(wanted) && entitySelect.value === wantedEntity) panel.openRequested(entitySelect.value, wanted);
  else if (wanted && MISSION_UUID.test(wanted)) { if (wantedEntity) missed(); else openLinked(); }
  else panel.onEntity(entitySelect.value);
  return root;
}

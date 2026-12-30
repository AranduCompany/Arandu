/* global __ARANDU_DEMO__ */
import { graphContextCard } from './graph-context.js';
import { negotiationOrigin } from './negotiation-origin.js';
// Detalhe da solicitação: contexto no topo, operação separada em abas.

import { PRODUCTS, missingDemand, missingDemandText } from '../../../lib/finance/product-fields.mjs';
import { el, icon, fieldValue, formatDate, relativeDays, daysUntil, plural, productLabel, RFQ_STATUS, PROPOSAL_STATUS, PROVIDER_KINDS, todayIso, timeAgo, textSpan, textStrong } from '../core.js';
import { card, pill, tag, button, linkButton, emptyState, errorState, loading, tabs, definitionList, toast, confirmDialog, drawer, field, catalogControl, formValues, moneyBlocked, person, menu, progress, onSubmit, mutedText, toastError, optionNodes } from '../ui.js';
import { loadEntities } from './entities.js';
import { hiddenBorrower, hiddenBorrowerText } from '../../../lib/finance/borrower-name.mjs';
import { rfqEntityControl } from './entity-forms.js';
import { revisionTimeline, collaboration, activityLog } from './shared/collaboration.js';
import { askDone, askedText, askHref } from './shared/ask-institutions.js';
import { closingNotice, unanswered } from '../../../lib/finance/process-closing.mjs';
import { COMMENT_ROLES } from './shared/tasks.js';
import { proposalDataRequest } from '../../../lib/finance/proposal-cashflow.mjs';
import { blankConditions } from '../../../lib/finance/comparison.mjs';
import { currentStep, isViewerTurn, approvalNextAction } from './shared/approvals.js';
import { memberName } from './shared/people.js';
import { coverage, keyTerms, proposalTermFields } from './shared/terms.js';
import { lazyDocuments } from './shared/documents.js';
import { negotiationNextStep, offersOf } from '../../../lib/finance/negotiation-next-step.mjs';
import { CHOOSING, expiredText, proposalValidity, requestValidity, validityLine } from '../../../lib/finance/proposal-validity.mjs';
import { CLOSED_INVITE_NOTE } from '../../../lib/finance/incumbent-onboarding.mjs';
import { exportProcess } from './rfq/export.js';
import { sendInvite } from './rfq/invite-delivery.js';

const FLOW = [['draft', 'Rascunho'], ['open', 'Aberta'], ['collecting', 'Coleta'], ['comparing', 'Avaliação'], ['decided', 'Decisão'], ['contracted', 'Contrato']];

function lifecycle(rfq, pendingApproval) {
  const index = FLOW.findIndex(([status]) => status === rfq.status);
  const list = el('ol', { class: 'lifecycle', 'aria-label': 'Etapas do processo' });
  FLOW.forEach(([status, label], position) => {
    const state = rfq.status === 'cancelled' ? 'todo' : position < index ? 'done' : position === index ? 'current' : 'todo';
    list.append(el('li', { class: `lifecycle-step ${state}`, 'aria-current': state === 'current' ? 'step' : null }, [
      el('span', { class: 'lifecycle-mark' }, state === 'done' ? icon('check', { size: 12 }) : null),
      el('span', { class: 'lifecycle-label', text: status === 'comparing' && pendingApproval ? 'Aprovação' : label }),
      state === 'done' ? el('span', { class: 'sr-only', text: '(concluída)' }) : null
    ]));
  });
  return list;
}

/** Documentos carregados só quando a pessoa abre a seção: evita uma chamada por cartão. */
// Convites que não aceitam mais resposta: rótulo em português, nunca o código.
const INVITE_CLOSED = Object.freeze({
  declined: { label: 'Recusou', tone: 'neutral', icon: 'x', detail: 'Recusou o convite' },
  revoked: { label: 'Revogado', tone: 'neutral', icon: 'x', detail: 'Convite revogado pela empresa' },
  expired: { label: 'Expirado', tone: 'neutral', icon: 'clock', detail: 'Convite expirou sem aceite' }
});

export async function rfqDetail(ctx) {
  const id = new URLSearchParams(location.search).get('id');
  // Os módulos que a aba aberta vai precisar são pedidos já, junto com os dados: o conteúdo entra inteiro, sem empurrar o resto.
  const boardModule = !__ARANDU_DEMO__ ? import('./negotiation-board.js').catch(() => null) : null;
  if (location.hash.startsWith('#comparacao')) import('./rfq/comparison-tab.js').catch(() => {});
  let rfq = (ctx.data.rfqs || []).find((item) => item.id === id);
  if (!rfq && id && !(__ARANDU_DEMO__ && ctx.mode === 'demo')) {
    try {
      const detail = await ctx.api(`rfq/${encodeURIComponent(id)}`);
      if (detail.rfq?.id !== id || detail.rfq.organization_id !== ctx.organization.id) throw Object.assign(new Error('Solicitação fora da organização em foco.'), {status:404});
      rfq = {...detail.rfq, invites:detail.invites || [], proposals:detail.proposals || []};
    } catch (error) {
      if (error.status !== 404) return errorState({error, onRetry:()=>ctx.reload()});
    }
  }
  if (!rfq) {
    ctx.header({ title: 'Detalhe da solicitação', crumbs: [{ label: 'Solicitações', href: ctx.href('/finance/rfqs.html') }] });
    return emptyState({ title: id ? 'Solicitação não encontrada' : 'Escolha uma solicitação', text: id ? 'Ela pode ter sido removida ou pertencer a outra organização. Confira o link.' : 'Abra uma solicitação na lista para ver os detalhes.', iconName: 'search',
      action: linkButton('Ver solicitações', ctx.href('/finance/rfqs.html'), { iconName: 'arrowRight' }) });
  }
  let externalUi=null;
  if (!(__ARANDU_DEMO__ && ctx.mode === 'demo')) {
    try { externalUi=await import('./external-proposals.js');rfq=await externalUi.loadExternalDecisionChoices(ctx,rfq); }
    catch { rfq={...rfq,external_decision_error:true,external_decision_alternatives:[]}; }
  }
  document.title = `${rfq.title} | Arandu`;
  const manage = ctx.can('create_rfq');
  const proposals = rfq.proposals || [];
  // Leitura de governança que falhou não vira "sem decisão" nem "aprovação não
  // exigida": a tela diz o que faltou e não oferece decidir nem pedir aprovação.
  const gaps = new Set();
  const [approvals, decisions, generalPolicy, evaluation, entities] = await Promise.all([
    ((__ARANDU_DEMO__ && ctx.mode === 'demo') ? ctx.loadApprovals() : ctx.api(`approvals?organization_id=${ctx.orgId}&rfq_id=${encodeURIComponent(rfq.id)}`).then(result=>result.rows || [])).then((rows) => rows.filter((row) => row.rfq_id === rfq.id)).catch(()=>{gaps.add('as aprovações'); return [];}),
    ctx.api(`decisions?organization_id=${ctx.orgId}${(__ARANDU_DEMO__ && ctx.mode === 'demo') ? '' : `&rfq_id=${encodeURIComponent(rfq.id)}`}`).then((result) => result.rows || []).catch(() => { gaps.add('a decisão registrada'); return []; }),
    ctx.api(`approval-policy?organization_id=${ctx.orgId}`).catch(() => { gaps.add('a política de aprovação'); return { required_for_decision: false }; }),
    // Exigência pela policy v2 (sem proposta escolhida ainda): a decisão sem
    // pedido só passa quando nenhuma policy pede etapa ou bloqueio.
    CHOOSING.includes(rfq.status) && (proposals.length || rfq.external_decision_alternatives?.length)
      ? ctx.send('approval-policies/preview', { rfq_id: rfq.id }).then((out) => out.evaluation).catch((error) => { if (error.status !== 404) gaps.add('a exigência de aprovação'); return null; })
      : Promise.resolve(null),
    // Entidades não dependem da avaliação da política. Não serializar uma
    // consulta de contexto depois das consultas de aprovação.
    loadEntities(ctx)
  ]);
  externalUi?.normalizeExternalApprovals(approvals,rfq);
  // Enquanto a leitura de aprovações não expuser `stale` (pendência do backend
  // no contrato 9.1), a tela fica do lado conservador: se a proposta aprovada já
  // tem versão mais nova, a aprovação não aparece como válida. Só marca como
  // desatualizada, nunca o contrário; o banco continua decidindo (approval_stale).
  for (const request of approvals) {
    if (typeof request.stale === 'boolean' || !['pending', 'approved'].includes(request.status) || !request.proposal_id || request.proposal_version == null) continue;
    const current = (rfq.proposals || []).find((row) => row.id === request.proposal_id);
    if (current?.version != null && Number(current.version) !== Number(request.proposal_version)) request.stale = true;
  }
  if ((__ARANDU_DEMO__ && ctx.mode === 'demo') && ctx.approvalsError) gaps.add('as aprovações');
  const governanceGap = gaps.size ? ['a decisão registrada', 'a política de aprovação', 'a exigência de aprovação', 'as aprovações'].filter(item=>gaps.has(item)) : null;
  const policy = { ...generalPolicy, required_for_decision: Boolean(generalPolicy.required_for_decision || evaluation?.approval_required), evaluation };
  const decision = decisions.find((row) => row.rfq_id === rfq.id) || null;
  const contract = decision ? (Object.hasOwn(decision, 'contract') ? decision.contract : (ctx.data.contracts || []).find((row) => row.decision_id === decision.id)) : null;
  // A decisão e seu contrato são fatos posteriores ao resumo: projetar a etapa
  // já comprovada por esses vínculos, sem escrever nem reabrir o processo.
  if (!(__ARANDU_DEMO__ && ctx.mode === 'demo') && decision) rfq = {...rfq, status:contract ? 'contracted' : 'decided'};
  const pending = approvals.find((row) => row.status === 'pending') || null;
  const days = daysUntil(rfq.response_deadline);
  const live = ['open', 'collecting'].includes(rfq.status);

  // ---------------------------------------------------------- cabeçalho
  const transition = async (status, { title, description, body = null, tone = 'primary', confirmLabel }) => {
    if (!await confirmDialog({ title, description, body, confirmLabel, tone })) return;
    try {
      await ctx.send('transition', { kind: 'rfq', id: rfq.id, from: rfq.status, status });
      toast({ open: 'Solicitação aberta para propostas.', comparing: 'Coleta encerrada. Propostas prontas para avaliação.', collecting: 'Coleta reaberta.', cancelled: 'Solicitação cancelada.' }[status] || 'Estado atualizado.');
      ctx.reload();
    } catch (error) { toastError(error); }
  };
  const actions = [];
  if (manage) {
    const lapsed = rfq.status === 'draft' && days !== null && days < 0;
    if (rfq.status === 'draft') actions.push(button('Abrir para propostas', { variant: 'primary', iconName: 'send', onClick: () => transition('open', {
      title: 'Abrir para propostas?', confirmLabel: 'Abrir solicitação',
      description: `${lapsed ? `O prazo de resposta informado, ${formatDate(rfq.response_deadline)}, já passou. Se ele mudou, edite a solicitação antes de abrir. ` : ''}${missingDemand(rfq).length ? `A demanda está incompleta: falta informar ${missingDemandText(missingDemand(rfq))}. ` : ''}${(rfq.invites || []).length ? 'As instituições convidadas passam a ver a solicitação e podem enviar propostas até o prazo.' : 'Ainda não há instituições convidadas. Você pode abrir agora e convidar em seguida.'}` }) }));
    if (rfq.status === 'collecting') actions.push(button('Encerrar coleta e avaliar', { variant: 'primary', iconName: 'scale', onClick: () => transition('comparing', {
      title: 'Encerrar a coleta?', confirmLabel: 'Encerrar coleta', body: blankNotice(ctx, rfq, proposals),
      description: `${plural(proposals.length, 'proposta recebida', 'propostas recebidas')}. Instituições não poderão mais enviar ou revisar propostas, a menos que você reabra a coleta.` }) }));
    if (rfq.status === 'comparing' && !pending && !decision && !governanceGap) {
      const next = approvalNextAction(approvals, { required: policy.required_for_decision });
      actions.push(next.kind === 'decide'
        ? linkButton('Registrar decisão', '#decisao', { variant: 'primary', iconName: 'flag' })
        : linkButton(next.kind === 'rerequest' ? 'Solicitar nova aprovação' : 'Solicitar aprovação', '#aprovacoes', { variant: 'primary', iconName: 'checkCircle' }));
    }
    if (rfq.status === 'decided' && !contract && !governanceGap) actions.push(linkButton('Registrar contrato', '#decisao', { variant: 'primary', iconName: 'briefcase' }));
    if (['draft', 'open', 'collecting'].includes(rfq.status)) actions.push(button('Editar', { iconName: 'edit', onClick: () => editDrawer(ctx, rfq) }));
  }
  if (pending) actions.push(linkButton(isViewerTurn(pending, ctx.viewer?.id) ? 'Decidir aprovação' : 'Acompanhar aprovação', '#aprovacoes', { variant: 'primary', iconName: 'clock' }));
  if (contract) actions.push(linkButton('Ver contrato', ctx.href(`/finance/contracts.html?abrir=contrato#contract-${contract.id}`), { iconName: 'briefcase' }));
  const more = [
    { label: 'Exportar processo (JSON)', icon: 'download', onClick: () => exportProcess(ctx, rfq) },
    manage && rfq.status === 'comparing' && !decision ? { label: 'Reabrir coleta', icon: 'refresh', onClick: () => transition('collecting', { title: 'Reabrir a coleta?', description: 'Instituições voltam a poder enviar e revisar propostas.', confirmLabel: 'Reabrir' }) } : null,
    manage && ['draft', 'open', 'collecting', 'comparing'].includes(rfq.status) ? { label: 'Cancelar solicitação', icon: 'x', danger: true, onClick: () => transition('cancelled', { title: 'Cancelar esta solicitação?', description: 'O processo é encerrado sem decisão. O histórico é preservado. Esta ação não pode ser desfeita.', confirmLabel: 'Cancelar solicitação', tone: 'danger' }) } : null
  ].filter(Boolean);
  actions.push(menu('Mais ações', more, { visibleLabel: 'Mais' }));
  const originParam = new URLSearchParams(location.search).get('contrato') || '';
  const originContract = /^[0-9a-f-]{36}$/i.test(originParam) ? originParam : null;
  ctx.header({
    // Chegada pelo plano de renovações / Contract 360 (?contrato=): o caminho de volta ao contrato é preservado.
    crumbs: originContract ? [{ label: 'Contratos', href: ctx.href('/finance/contracts.html') }, { label: 'Contrato de origem', href: ctx.href(`/finance/contracts.html?abrir=contrato#contract-${encodeURIComponent(originContract)}`) }, { label: rfq.title }]
      : [{ label: 'Solicitações', href: ctx.href('/finance/rfqs.html') }, { label: rfq.title }],
    title: rfq.title,
    meta: [
      tag(productLabel(rfq.product, { short: true })), pill(pending ? { label: 'Em aprovação', tone: 'warning', icon: 'clock' } : RFQ_STATUS[rfq.status]),
      el('span', { class: 'meta-item', title: 'Revisão publicada atual' }, [icon('repeat', { size: 14 }), textSpan(`Revisão ${rfq.revision || 1}`)]),
      el('span', { class: 'meta-item' }, [icon('users', { size: 14 }), textSpan(rfq.owner_name || memberName(ctx.members, rfq.owner_id))]),
      entities.rows.length ? el('span', { class: 'meta-item meta-entity' }, rfqEntityControl(ctx, entities, rfq)) : null,
      el('span', { class: `meta-item${live && days !== null && days <= 2 ? ' urgent' : ''}` }, [icon('calendar', { size: 14 }),
        textSpan(rfq.response_deadline ? `Prazo de resposta ${formatDate(rfq.response_deadline)}${live || (rfq.status === 'draft' && days < 0) ? ` · ${relativeDays(rfq.response_deadline)}` : ''}` : 'Sem prazo definido')])
    ],
    actions
  });

  const root = el('div', { class: 'detail' });
  if (new URLSearchParams(location.search).get('created')) {
    root.append(el('div', { class: 'callout callout-success', role: 'status' }, [icon('checkCircle'), el('span', {}, [textStrong('Solicitação criada como rascunho. '), 'Próximo passo: convide instituições e abra para propostas.'])]));
  }
  root.append(lifecycle(rfq, Boolean(pending)));
  // Próximo passo acima das abas: visível em qualquer aba e no celular, com a
  // ação que o estado permite e quem pode agir — a máquina de estados não muda.
  const next = nextStepCard(ctx, rfq, { pending, approvals, decision, contract, policy, governanceGap, manage });
  // Contratado não é fechado: enquanto a carteira não troca a operação antiga pela nova, esse é o próximo passo.
  root.append(next, negotiationOrigin(ctx, rfq, { decision, contract, pending, onEdit: manage ? (key) => editDrawer(ctx, rfq, { focusKey: key }) : null, onCloseout: ({ title, text }) => {
    next.querySelector('.next-step-title').textContent = title;
    next.querySelector('.next-step-text').textContent = text;
  } }));
  if (!(__ARANDU_DEMO__ && ctx.mode === 'demo')) {
    // Copilot da negociação: pergunta sobre esta solicitação, não sobre a organização inteira.
    import('./copilot.js').then((m) => m.setCopilotContext({ type: 'rfq', id: rfq.id, label: rfq.title })).catch(() => {});
  }
  if (governanceGap) root.append(governanceGapNotice(ctx, governanceGap));

  const tabset = tabs([
    { id: 'visao-geral', label: 'Visão geral', render: async () => overviewTab(ctx, rfq, { manage, pending, approvals, decision, contract, policy, governanceGap, boards: await boardModule, entity: entities.byId.get(rfq.legal_entity_id) ?? null }) },
    { id: 'propostas', label: 'Propostas', count: proposals.length+(rfq.external_proposal_count||0), render: () => proposalsTab(ctx, rfq) },
    { id: 'comparacao', label: 'Comparação', render: () => import('./rfq/comparison-tab.js').then((m) => boardModule?.then((boards) => m.comparisonTab(ctx, rfq, decision, { approvals, contract, boards })) ?? m.comparisonTab(ctx, rfq, decision, { approvals, contract })) },
    // Mesa de negociação de crédito (ARA-38): rodadas, comparação econômica e contrapropostas.
    ...(rfq.product === 'credit' ? [{ id: 'mesa', label: 'Mesa de negociação', render: () => import('./negotiation-rounds.js').then((m) => m.roundsTab(ctx, rfq)) }] : []),
    { id: 'aprovacoes', label: 'Aprovações', count: pending ? 1 : null, render: () => governanceGap ? governanceGapTab() : import('./rfq/approvals-tab.js').then((m) => m.approvalsTab(ctx, rfq, approvals, { manage })) },
    { id: 'decisao', label: 'Decisão', render: () => governanceGap ? governanceGapTab() : import('./rfq/decision-tab.js').then((m) => m.decisionTab(ctx, rfq, { decision, contract, policy, approvals, manage, externalUi, entities })) },
    { id: 'atividade', label: 'Atividade', render: () => activityTab(ctx, rfq) }
  ], { label: 'Seções da solicitação', initial: PROPOSAL_HASH.test(location.hash) ? 'propostas' : null });
  // Link de uma proposta (#proposal-<id>, vindo da comparação, de busca ou de
  // aviso) abre a aba de propostas e leva até o cartão; voltar (#comparacao)
  // reabre a comparação com a leitura guardada no endereço.
  const showProposal = () => {
    if (!PROPOSAL_HASH.test(location.hash)) return;
    tabset.select('propostas', { push: false });
    let tries = 0;
    const reach = () => {
      const card = document.getElementById(location.hash.slice(1));
      if (!card) { if (++tries < 20) setTimeout(reach, 100); return; }
      card.classList.add('highlighted');
      if (!card.hasAttribute('tabindex')) card.setAttribute('tabindex', '-1');
      card.scrollIntoView({ block: 'start' });
      card.focus({ preventScroll: true });
    };
    reach();
  };
  if (proposalHashListener) window.removeEventListener('hashchange', proposalHashListener);
  proposalHashListener = showProposal;
  window.addEventListener('hashchange', showProposal);
  queueMicrotask(showProposal);
  root.append(tabset.node);
  return root;
}

const PROPOSAL_HASH = /^#proposal-[A-Za-z0-9-]{1,64}$/;
let proposalHashListener = null;

function governanceGapNotice(ctx, gaps) {
  const list = gaps.length > 1 ? `${gaps.slice(0, -1).join(', ')} e ${gaps.at(-1)}` : gaps[0];
  return el('div', { class: 'callout callout-warning governance-gap', role: 'alert' }, [icon('alert'), el('div', { class: 'stack' }, [
    textStrong(`Não conseguimos carregar ${list} desta solicitação.`),
    el('p', { text: 'Enquanto isso, decisão e aprovação ficam indisponíveis nesta tela para não agir sobre informação incompleta. Nada foi alterado.' }),
    el('div', {}, button('Recarregar', { size: 'sm', iconName: 'refresh', onClick: () => ctx.reload() }))
  ])]);
}
// Dentro das abas, sem repetir o alerta do topo (leitor de tela o anunciaria duas vezes).
const governanceGapTab = () => emptyState({ title: 'Indisponível até recarregar', text: 'O aviso no topo da página diz o que não carregou. Nada foi alterado.', iconName: 'alert', compact: true });

// ------------------------------------------------------------ visão geral
function overviewTab(ctx, rfq, { manage, pending, approvals, decision, contract, policy, governanceGap, boards = null, entity = null }) {
  const grid = el('div', { class: 'split' });
  const spec = PRODUCTS[rfq.product];
  const editable = manage && ['draft', 'open', 'collecting'].includes(rfq.status), hidden = editable ? hiddenBorrower({ organization: ctx.organization, entity, title: rfq.title, description: rfq.description }) : null;
  const demand = card({ title: 'Demanda', subtitle: 'O que a empresa pediu, como as instituições convidadas veem.', id: 'demanda', body: [
    rfq.description ? el('p', { class: 'prose', text: rfq.description }) : null,
    hidden ? el('p', { class: 'callout callout-info compact', 'data-testid': 'borrower-note' }, [icon('info', { size: 14 }), textSpan(`${hiddenBorrowerText(hidden)} Para identificá-la, cite o nome no contexto.`)]) : null,
    definitionList(spec.demandFields, rfq.demand)
  ], actions: editable ? [button('Editar demanda', { size: 'sm', iconName: 'edit', onClick: () => editDrawer(ctx, rfq) })] : null });
  // Prontidão do rascunho conferida no servidor (somente com servidor real).
  const readinessSlot = rfq.status === 'draft' && !(__ARANDU_DEMO__ && ctx.mode === 'demo') ? el('div') : null;
  if (readinessSlot) import('./rfq/demand-readiness.js').then((m) => {
    const panel = m.demandReadinessPanel(ctx, rfq, { onEditField: manage ? (key) => editDrawer(ctx, rfq, { focusKey: key }) : null });
    readinessSlot.replaceWith(panel);
    if (location.hash === `#${panel.id}`) panel.scrollIntoView({ block: 'start' });
  }).catch(() => readinessSlot.remove());
  const revisions = card({ title: 'Revisões publicadas', subtitle: 'Propostas ficam ligadas à revisão que a instituição viu.', id: 'revisoes', body: revisionTimeline(ctx, rfq) });

  const invites = rfq.invites || [];
  // Só proposta enviada (submitted/revised) é resposta: rascunho e proposta
  // retirada não contam como "respondeu" (workflow PROPOSAL_STATES).
  const sent = (proposal) => (proposal.status ? ['submitted', 'revised'].includes(proposal.status) : Number(proposal.version || proposal.current_version) > 0);
  const byProvider = new Map((rfq.proposals || []).map((proposal) => [proposal.provider_id, proposal]));
  const answered = new Map([...byProvider].filter(([, proposal]) => sent(proposal)));
  // Transcrita e conferida pela empresa: encerra a espera, e a linha diz que não foi a instituição que enviou.
  const recorded = new Set((rfq.recorded_proposals ?? []).map((row) => row.provider_id)), unconfirmed = new Set((rfq.unconfirmed_proposals ?? []).map((row) => row.provider_id)), registered = invites.filter((invite) => recorded.has(invite.provider_id) && !answered.has(invite.provider_id)).length;
  const collecting = ['draft', 'open', 'collecting'].includes(rfq.status), inviting = manage && collecting;
  const inviteList = el('ul', { class: 'invite-list', role: 'list' });
  // O convite tem validade própria: com um prazo de resposta mais longo, quem não aceitar antes fica sem poder responder.
  const endsFirst = (invite) => Boolean(invite.expires_at && rfq.response_deadline) && daysUntil(invite.expires_at) < daysUntil(rfq.response_deadline);
  for (const invite of invites) {
    const proposal = answered.get(invite.provider_id);
    const withdrawn = byProvider.get(invite.provider_id)?.status === 'withdrawn';
    const byCompany = !proposal && recorded.has(invite.provider_id), toConfer = !proposal && !byCompany && unconfirmed.has(invite.provider_id);
    const silent = !proposal && !byCompany && !toConfer && !withdrawn && !collecting ? unanswered(invite) : null;
    const state = proposal ? { label: 'Respondeu', tone: 'success', icon: 'checkCircle' }
      : byCompany ? { label: 'Proposta registrada', tone: 'success', icon: 'checkCircle' }
      : toConfer ? { label: 'A conferir', tone: 'warning', icon: 'edit' }
      : silent ? { label: silent.label, tone: 'neutral', icon: 'clock' }
      : withdrawn ? { label: 'Proposta retirada', tone: 'warning', icon: 'x' }
      : invite.status === 'accepted' ? { label: 'Preparando', tone: 'info', icon: 'edit' }
        : invite.status === 'invited' ? { label: 'Convidado', tone: 'neutral', icon: 'send' } : INVITE_CLOSED[invite.status] || { label: 'Convite encerrado', tone: 'neutral', icon: 'x' };
    const detail = proposal ? `Proposta v${proposal.version}${proposal.rfq_revision ? ` · respondeu à revisão ${proposal.rfq_revision}` : ''}`
      : byCompany ? 'Recebida fora do portal, registrada e conferida pela empresa' : toConfer ? 'Recebida fora do portal e transcrita; falta conferir' : silent ? silent.detail : withdrawn ? 'A instituição retirou a proposta; ela não entra na comparação' : invite.status === 'accepted' ? 'Aceitou o convite' : invite.status === 'invited' ? `Aguardando aceite${invite.expires_at ? ` até ${formatDate(invite.expires_at)}` : ''}${inviting && endsFirst(invite) ? ', antes do prazo de resposta. Sem o aceite até lá, o convite fecha' : ''}${invite.contact_changed ? '. O contato da instituição mudou depois do convite' : ''}` : INVITE_CLOSED[invite.status]?.detail || 'Não pode mais responder por este convite';
    inviteList.append(el('li', { class: 'invite-row', dataset: { provider: invite.provider_id } }, [person(invite.provider_name || 'Instituição', detail), pill(state, { size: 'sm' }), inviting && invite.status === 'invited' && !proposal ? inviteLink(ctx, rfq, invite) : null]));
  }
  const closed = inviting && invites.some((invite) => INVITE_CLOSED[invite.status] && !answered.has(invite.provider_id) && !recorded.has(invite.provider_id));
  const inviteCard = card({ title: 'Instituições convidadas', subtitle: invites.length ? `${plural(invites.length, 'convidado', 'convidados')} · ${answered.size} ${answered.size === 1 ? 'respondeu' : 'responderam'}${registered ? ` · ${registered} com proposta registrada pela empresa` : ''}` : 'Ninguém convidado ainda.', id: 'convites',
    body: [invites.length ? inviteList : emptyState({ title: 'Convide pelo menos três instituições', text: 'Com menos de três propostas, a comparação diz pouco.', iconName: 'users', compact: true }),
      closed ? el('p', { class: 'muted small' }, [`${CLOSED_INVITE_NOTE} Se a proposta chegar por outro canal, `, el('a', { href: '#propostas', text: 'registre em Propostas' }), '.']) : null,
      inviting ? inviteForm(ctx, rfq) : null, closingSlot(ctx, rfq, decision)] });

  const reuse = card({ title: 'Reaproveitar', id: 'reaproveitar', body: [mutedText('Comece outra solicitação com esta demanda. Convites, propostas e decisões não são copiados.'),
    linkButton('Criar nova solicitação com estes dados', ctx.href(`/finance/new-rfq.html?clone=${encodeURIComponent(rfq.id)}`), { size: 'sm', iconName: 'repeat' })] });
  const documents = card({ title: 'Documentos', subtitle: 'Balanços, minutas e anexos do processo, em armazenamento privado.', id: 'documentos', body: el('div', {}, loading()) });
  import('./documents.js').then(({ documentsPanel }) => documents.querySelector('.card-body').replaceChildren(documentsPanel(ctx, {
    entityType: 'rfq', entityId: rfq.id, canUpload: manage || ctx.can('upload_document'), shareLabel: 'Visível às instituições convidadas' })));
  // Quadro de respostas (portal + propostas externas, de quem é a vez): fora do
  // build de demonstração, que não tem API nem empacota o módulo.
  const board = boards?.responseBoardCard(ctx, rfq) ?? null;
  // Processos e atividades de relacionamento vinculados a esta negociação (CRM), no fim da coluna lateral: contexto, não o
  // assunto da tela.
  const crm = !(__ARANDU_DEMO__ && ctx.mode === 'demo') ? el('div') : null;
  if (crm) import('./crm/linked-panel.js').then((m) => crm.replaceWith(m.crmLinkedPanel(ctx, { relatedId: rfq.id, noun: 'esta negociação' }))).catch(() => crm.remove());
  grid.append(el('div', { class: 'split-main' }, [board, readinessSlot, demand, passportSnapshotCard(ctx, rfq), revisions, graphContextCard(ctx, { type: 'rfq', id: rfq.id })].filter(Boolean)), el('div', { class: 'split-side' }, [inviteCard, documents, reuse, crm].filter(Boolean)));
  return grid;
}

// Fotografia dos campos do Financial Passport usados na criação. Só a
// compradora lê (RLS); o cartão some quando a RFQ não veio do Passport.
function passportSnapshotCard(ctx, rfq) {
  // Marcador vazio: o cartão só entra quando há fotografia (sem estado de carga sobrando).
  const slot = el('div', { hidden: true });
  const body = el('div');
  const node = card({ title: 'Dados do perfil financeiro', subtitle: 'O perfil como estava quando a solicitação foi criada. Mudanças posteriores no perfil não alteram este processo.', id: 'passport', body });
  ctx.api(`rfq-passport?organization_id=${ctx.orgId}&rfq_id=${encodeURIComponent(rfq.id)}`).then(async ({ rows }) => {
    if (!rows?.length) return;
    // Rótulos do Passport só quando há fotografia: fora do carregamento inicial da rota.
    const { SOURCE_LABELS, fieldLabel } = await import('../../../lib/finance/passport.mjs');
    const spec = PRODUCTS[rfq.product];
    body.replaceChildren(el('ul', { class: 'passport-snapshot', role: 'list' }, rows.map((row) => {
      const demandSpec = spec.demandFields.find((item) => item.key === row.demand_key);
      const numeric = demandSpec && ['money', 'percent', 'number', 'int'].includes(demandSpec.type);
      const shown = demandSpec ? fieldValue(demandSpec, numeric ? Number(row.field_value) : row.field_value) : null;
      return el('li', { class: 'passport-snapshot-row' }, [
      el('span', { class: 'passport-label', text: demandSpec?.label || fieldLabel(row.field_key) }),
      el('span', { class: 'passport-value', text: shown ?? row.field_value }),
      el('span', { class: 'passport-meta', text: [
        row.original_scope === 'entity' ? 'Origem: perfil da entidade legal' : 'Origem: perfil do grupo',
        SOURCE_LABELS[row.source] || row.source,
        row.profile_updated_at ? `atualizado em ${formatDate(row.profile_updated_at)}` : null,
        row.freshness === 'stale' ? 'desatualizado na criação' : row.freshness === 'review_due' ? 'revisão próxima na criação' : null,
        row.used_as_is ? 'usado sem alteração' : 'alterado na solicitação'
      ].filter(Boolean).join(' · ') })
      ]);
    })));
    slot.replaceWith(node);
  }).catch(() => {});
  return slot;
}

function nextStepCard(ctx, rfq, { pending, approvals = [], decision, contract, policy, governanceGap = null, manage = false } = {}) {
  // Crédito contratado tem o próprio fechamento (contractCloseout); nos demais, o que falta são os termos.
  const untermed = manage && rfq.product !== 'credit' && contract?.current_version === 0 && contract.status === 'active';
  // O cartão acompanha o estado real do processo, não só o status da RFQ.
  const latest = [...approvals].sort((a, b) => String(b.requested_at).localeCompare(String(a.requested_at)))[0];
  // Refinanciamento e cotação por e-mail: sem convite, mas com propostas já conferidas, o passo é comparar, não esperar.
  const step = negotiationNextStep(rfq, todayIso()), confer = step.code === 'confer', canonical = confer || ['draft', 'open', 'collecting'].includes(rfq.status) ? step : null;
  const { received, recorded } = offersOf(rfq), onlyRecorded = canonical?.code === 'decide';
  const deciding = rfq.status === 'comparing' || onlyRecorded;
  // Aprovação pedida antes de todas responderem vale do mesmo jeito: o resultado dela não pode ficar escondido atrás da espera.
  const choosing = CHOOSING.includes(rfq.status) && received > 0;
  const approved = choosing && !decision && approvalNextAction(approvals, { required: true }).kind === 'decide';
  // A validade do que está em aprovação, ou já aprovado e à espera da decisão, acompanha o passo.
  const dated = (request) => { const line = validityLine(requestValidity(request, rfq, todayIso()), formatDate); return line ? ` ${line}` : ''; };
  const situational = (() => {
    if (governanceGap && (choosing || ['collecting', 'comparing', 'decided'].includes(rfq.status))) return ['Recarregue antes de seguir', 'Parte do contexto de aprovação e decisão não carregou. Nada foi alterado.'];
    if (pending) {
      const step = currentStep(pending);
      const total = (pending.steps || []).length;
      if (pending.policy_snapshot) {
        const active = (pending.stages || []).filter((stage) => stage.status === 'active').map((stage) => stage.label);
        return pending.viewer_can_act
          ? ['Sua aprovação é necessária', `Etapa ativa: ${active.join(' e ')}. Veja a política e o contexto na aba Aprovações.${dated(pending)}`]
          : [active.length ? `Aguardando: ${active.join(' e ')}` : 'Aguardando exceção pendente', `O fluxo segue a política gravada no pedido. Você será avisado quando avançar.${dated(pending)}`];
      }
      return step?.approver_id === ctx.viewer?.id
        ? ['Sua aprovação é necessária', `Etapa ${step.position} de ${total}. Veja o contexto na aba Aprovações e decida.${dated(pending)}`]
        : [`Aguardando ${step ? memberName(ctx.members, step.approver_id) : 'aprovação'}`, `Etapa ${step?.position || '—'} de ${total}. Você será avisado quando a etapa for concluída.${dated(pending)}`];
    }
    if (choosing && latest?.status === 'changes_requested') return ['Alterações pedidas na aprovação', 'Revise a justificativa ou a escolha e solicite aprovação de novo.'];
    if (choosing && latest?.status === 'rejected') return ['Aprovação rejeitada', 'Veja o motivo na aba Aprovações antes de decidir o próximo passo.'];
    if (approved) return ['Aprovação concluída: registre a decisão', `A aprovação cobre a proposta escolhida. Registre a decisão para seguir ao contrato.${dated(latest)}`];
    if (choosing && !decision && latest?.status === 'approved' && latest.stale) return ['Aprovação desatualizada', 'A proposta mudou depois da aprovação. Solicite nova aprovação antes de decidir.'];
    if (confer) return null; // Antes de comparar: a proposta transcrita e não conferida ficaria de fora.
    if (deciding && policy?.required_for_decision) return ['Compare e peça aprovação', 'A política da empresa exige aprovação antes da decisão. A comparação é factual; a decisão é sempre da empresa.'];
    if (rfq.status === 'decided' && contract) return ['Contrato registrado', 'Os marcos de renovação aparecem em Contratos.'];
    if (onlyRecorded) return [`Compare ${recorded === 1 ? 'a proposta registrada' : `as ${recorded} propostas registradas`}`, `${recorded === 1 ? 'Ela chegou fora do portal e já pode' : 'Elas chegaram fora do portal e já podem'} ir para aprovação ou decisão. Convidar outras instituições continua possível.${canonical.detail ? ` ${canonical.detail}.` : ''}`];
    return null;
  })();
  // Rascunho e coleta: mesma regra da lista de solicitações (prazo, quem respondeu,
  // revisão anterior), em vez de um texto fixo por estado.
  const shown = situational ? null : canonical;
  const expired = expiredText(rfq.proposals ?? [], todayIso());
  const text = situational || (shown && [shown.text, shown.detail || {
    draft: 'Instituições só veem a solicitação depois de convidadas e com ela aberta.',
    open: 'Você será avisado quando uma proposta chegar.',
    collecting: 'Encerre a coleta quando tiver propostas suficientes para avaliar.' }[rfq.status]]) || {
    draft: ['Convide instituições e abra para propostas', 'Instituições só veem a solicitação depois de convidadas e com ela aberta.'],
    open: ['Aguardando as primeiras respostas', 'Você será avisado quando uma proposta chegar.'],
    collecting: ['Acompanhe as respostas até o prazo', 'Encerre a coleta quando tiver propostas suficientes para avaliar.'],
    comparing: ['Compare, peça aprovação e decida', `A comparação é factual; a decisão é sempre da empresa.${expired ? ` ${expired}.` : ''}`],
    decided: ['Registre o contrato', 'Com vigência e aviso prévio, o Arandu acompanha a renovação.'],
    contracted: untermed ? ['Registre os termos do contrato', 'Sem eles, não há como comparar a tarifa contratada com a cobrada. Os marcos de renovação já aparecem em Contratos.'] : ['Contrato em acompanhamento', 'Os marcos de renovação aparecem em Contratos.'],
    cancelled: ['Solicitação cancelada', 'O histórico fica preservado para consulta.']
  }[rfq.status] || ['—', ''];
  // Onde agir: aba do processo correspondente. Só um atalho de navegação; as
  // ações continuam nos lugares de sempre e o servidor decide quem pode.
  const where = governanceGap ? null : pending ? ['#aprovacoes', 'Ver aprovação'] : approved ? ['#decisao', 'Registrar decisão'] : shown?.code === 'confer' ? ['#propostas', 'Conferir em Propostas'] : onlyRecorded ? ['#comparacao', 'Ver comparação'] : {
    draft: ['#convites', 'Ver convites'], open: recorded ? ['#comparacao', 'Ver comparação'] : ['#convites', 'Ver convites'], collecting: shown?.text.startsWith('Convidar') ? ['#convites', 'Ver convites'] : ['#propostas', 'Ver propostas'],
    comparing: received ? ['#comparacao', 'Ver comparação'] : ['#propostas', 'Ver propostas'], decided: ['#decisao', 'Ver decisão'],
    contracted: untermed ? [ctx.href(`/finance/contracts.html?abrir=termos#contract-${contract.id}`), 'Registrar os termos'] : null
  }[rfq.status] || null;
  const missing = shown && rfq.status === 'draft' ? missingDemand(rfq) : [], reschedule = shown?.code === 'no_answer' || (shown && rfq.status === 'draft' && !missing.length && daysUntil(rfq.response_deadline) < 0);
  const viewerTurn = pending && isViewerTurn(pending, ctx.viewer?.id);
  const who = shown?.actor === 'institution' ? 'Ação das instituições convidadas; você acompanha. Para registrar um follow-up, abra o relacionamento da instituição no Quadro de respostas.'
    : governanceGap || ['contracted', 'cancelled'].includes(rfq.status) ? null
    : pending ? (viewerTurn || pending.viewer_can_act ? 'Você pode agir nesta etapa.' : 'Ação de quem aprova esta etapa; você acompanha.')
      : manage ? 'Você pode agir nesta etapa.' : 'Ação de quem gerencia a solicitação; você acompanha.';
  return el('section', { class: 'next-step next-step-bar', 'aria-label': 'Próximo passo' }, [
    el('div', { class: 'next-step-copy' }, [el('span', { class: 'next-step-kicker', text: 'Próximo passo' }), el('p', { class: 'next-step-title', text: text[0] }), el('p', { class: 'next-step-text', text: text[1] }),
      who ? el('p', { class: 'next-step-who', text: who }) : null]),
    missing.length && manage ? button('Completar demanda', { size: 'sm', onClick: () => editDrawer(ctx, rfq, { focusKey: missing[0].key }) })
      : reschedule && manage ? button('Rever o prazo', { size: 'sm', onClick: () => editDrawer(ctx, rfq, { focusKey: 'response_deadline' }) })
      : where ? el('a', { class: 'btn btn-sm btn-secondary next-step-link', href: where[0], text: where[1] }) : null
  ]);
}

/** Terminado o processo, a tela lembra que as instituições não veem a decisão. O aviso é escrito e publicado por uma pessoa. */
function closingSlot(ctx, rfq, decision) {
  if (__ARANDU_DEMO__ && ctx.mode === 'demo') return null;
  const base = { status: rfq.status, invites: rfq.invites || [], since: rfq.status === 'cancelled' ? rfq.updated_at ?? null : decision?.decided_at ?? null }, cancelled = rfq.status === 'cancelled';
  if (!closingNotice(base)) return null;
  const slot = el('div', { 'data-testid': 'closing-notice' });
  ctx.api(`comments?organization_id=${ctx.orgId}&object_type=rfq&object_id=${encodeURIComponent(rfq.id)}`).then((result) => result.rows ?? null).catch(() => null).then((comments) => {
    const notice = closingNotice({ ...base, comments });
    if (notice.state === 'told') { slot.append(mutedText(`A empresa escreveu às instituições em ${formatDate(notice.at)}, depois ${cancelled ? 'do cancelamento' : 'da decisão'}.`)); return; }
    slot.append(el('div', { class: 'callout callout-info compact', role: 'note' }, el('div', { class: 'stack' }, [
      el('p', { class: 'small', text: cancelled ? 'O portal mostra às instituições que a solicitação foi cancelada, sem o motivo.' : `As instituições não veem a decisão no portal.${notice.state === 'pending' ? ' Nenhuma mensagem foi publicada para elas depois disso.' : ''}` }),
      COMMENT_ROLES.includes(ctx.viewer?.role) ? el('div', {}, linkButton('Escrever às instituições', ctx.href(askHref(rfq.id, 'encerramento')), { size: 'sm', variant: 'secondary' })) : null].filter(Boolean))));
  });
  return slot;
}

/** Validade no rodapé da proposta. Só chama atenção enquanto a escolha está em aberto; depois é registro. */
function validityFoot(rfq, proposal) {
  const v = proposalValidity(proposal.terms, todayIso());
  if (!v) return el('span', { class: 'muted small', text: 'Validade não informada' });
  const choosing = CHOOSING.includes(rfq.status);
  return el('span', { class: `small ${choosing && (v.expired || v.soon) ? 'warn-text' : 'muted'}`, text: v.expired && choosing ? `A validade venceu em ${formatDate(v.on)}` : `Válida até ${formatDate(v.on)}` });
}

/** Encerrar a coleta tira da instituição a chance de completar a proposta: quem encerra vê antes o que ficou em branco. */
function blankNotice(ctx, rfq, proposals) {
  const blank = blankConditions(rfq.product, proposals), late = proposals.map((row) => [row, proposalValidity(row.terms, todayIso())]).filter(([, v]) => v?.expired);
  const notes = [blank.length ? blankNote(ctx, rfq, proposals, blank) : null, late.length ? lateNote(ctx, rfq, late) : null].filter(Boolean);
  return notes.length ? el('div', { class: 'stack' }, notes) : null;
}
function lateNote(ctx, rfq, late) {
  const ask = COMMENT_ROLES.includes(ctx.viewer?.role) ? linkButton('Perguntar antes de encerrar', ctx.href(askHref(rfq.id, 'validade')), { size: 'sm', variant: 'secondary' }) : null;
  return el('div', { class: 'callout callout-warning compact', role: 'note', 'data-testid': 'late-proposals' }, el('div', { class: 'stack' }, [textStrong('Propostas com a validade vencida'),
    el('ul', { class: 'plain-list small' }, late.map(([row, v]) => el('li', { text: `${row.provider_name}: venceu em ${formatDate(v.on)}.` }))),
    el('p', { class: 'small', text: 'Depois de encerrar, a instituição só envia outra versão se a coleta for reaberta.' }), ask ? el('div', {}, ask) : null].filter(Boolean)));
}
function blankNote(ctx, rfq, proposals, blank) {
  const list = new Intl.ListFormat('pt-BR', { type: 'conjunction' });
  const ask = rfq.product === 'credit' && proposalDataRequest(proposals) ? linkButton('Pedir antes de encerrar', ctx.href(askHref(rfq.id)), { size: 'sm', variant: 'secondary' }) : null;
  return el('div', { class: 'callout callout-warning compact', role: 'note' }, el('div', { class: 'stack' }, [textStrong('Condições em branco, que ficam fora da comparação'),
    el('ul', { class: 'plain-list small' }, blank.map((row) => el('li', { text: `${row.name}: ${list.format(row.labels)}.` }))), ask ? el('div', {}, ask) : null].filter(Boolean)));
}

// O link só aparecia uma vez, ao criar o convite. Pedir de novo devolve o mesmo, sem outro e-mail (invites/send é idempotente).
// Se o contato da instituição mudou, o mesmo pedido passa o convite a ele, e o botão diz isso antes.
function inviteLink(ctx, rfq, invite) {
  if (__ARANDU_DEMO__ && ctx.mode === 'demo') return null;
  const name = invite.provider_name || 'Instituição';
  const label = invite.contact_changed ? 'Passar ao contato atual' : 'Ver link';
  const show = button(label, { size: 'sm', variant: 'ghost', onClick: () => sendInvite(ctx, { rfqId: rfq.id, providerId: invite.provider_id, name, trigger: show }) });
  show.setAttribute('aria-label', `${label}: convite de ${name}`);
  return show;
}

// Tipo registrado pela empresa em cada instituição. Só agrupa a lista: todas continuam disponíveis e nenhuma é sugerida.
const INVITE_KINDS = { credit: ['Banco, fintech ou crédito', ['bank', 'fintech', 'credit_provider']], acquiring: ['Adquirência ou pagamentos', ['acquirer', 'subacquirer', 'payment_provider']] };

function inviteForm(ctx, rfq) {
  // Convite fechado também sai da lista: o servidor não o refaz nesta solicitação.
  const invited = new Set((rfq.invites || []).map((row) => row.provider_id));
  const options = (ctx.data.providers || []).filter((provider) => provider.status === 'active' && !invited.has(provider.id));
  if (!options.length) return mutedText('Todas as instituições cadastradas já foram convidadas. Cadastre outras em Contrapartes.');
  const select = el('select', { name: 'provider_id' });
  const [groupLabel, kinds] = INVITE_KINDS[rfq.product] ?? ['', []], usual = options.filter((provider) => kinds.includes(provider.kind)), others = options.filter((provider) => !kinds.includes(provider.kind));
  const choices = (rows) => rows.map((provider) => [provider.id, `${provider.name} · ${PROVIDER_KINDS[provider.kind] || 'tipo não informado'}`]);
  select.append(...optionNodes(usual.length && others.length ? [[groupLabel, choices(usual)], ['Outros tipos', choices(others)]] : choices(options)));
  const submit = button('Convidar', { variant: 'secondary', type: 'submit', size: 'sm', iconName: 'send' });
  const form = el('form', { class: 'inline-form' }, [field({ label: 'Convidar instituição', control: select }), submit]);
  onSubmit(form, async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    await sendInvite(ctx, { rfqId: rfq.id, providerId: select.value, name: select.selectedOptions[0].textContent.split(' · ')[0], trigger: submit });
  });
  return form;
}

function editDrawer(ctx, rfq, { focusKey = null } = {}) {
  const spec = PRODUCTS[rfq.product];
  const form = el('form', { class: 'stack', id: 'revision-form', novalidate: true });
  const title = el('input', { name: 'title', value: rfq.title, maxlength: '200' });
  const description = el('textarea', { name: 'description', rows: '3', maxlength: '4000' });
  description.value = rfq.description || '';
  const deadline = el('input', { name: 'response_deadline', type: 'date', value: rfq.response_deadline || '' });
  form.append(field({ label: 'Título', control: title, required: true }), field({ label: 'Contexto', control: description, optionalLabel: true }), field({ label: 'Prazo de resposta', control: deadline }));
  if (rfq.product === 'credit' && !(__ARANDU_DEMO__ && ctx.mode === 'demo')) import('./shared/refinancing-deadline.js').then((m) => deadline.closest('.field').append(m.editDeadlineNote(ctx, rfq, deadline))).catch(() => {});
  const grid = el('div', { class: 'field-grid' });
  for (const item of spec.demandFields) grid.append(field({ label: item.label, control: catalogControl(item, rfq.demand?.[item.key]), required: Boolean(item.required) }));
  form.append(grid);
  const willNotify = rfq.status !== 'draft' && (rfq.invites || []).length;
  const status = el('p', { class: 'callout callout-info', role: 'status' }, [icon('info'), textSpan(`Você está editando a revisão ${rfq.revision || 1}. ${willNotify ? 'Uma mudança material cria a revisão ' + ((rfq.revision || 1) + 1) + ' e avisa as instituições convidadas. Propostas já enviadas continuam ligadas à revisão que responderam.' : 'Enquanto é rascunho, nenhuma instituição é avisado.'}`)]);
  const save = button(rfq.status === 'draft' ? 'Salvar alterações' : 'Publicar revisão', { variant: 'primary', type: 'submit', iconName: 'check' });
  const offer = el('div', { hidden: true });
  if (missingDemand(rfq).length && !(__ARANDU_DEMO__ && ctx.mode === 'demo')) import('./rfq/operation-fill.js').then((m) => offer.replaceWith(m.operationFillOffer(ctx, rfq, form))).catch(() => offer.remove());
  const dialog = drawer({ title: 'Editar solicitação', subtitle: rfq.title, body: [status, offer, form], footer: [button('Cancelar', { variant: 'ghost', onClick: () => dialog.dismiss() }), save] });
  save.setAttribute('form', 'revision-form');
  // Atalho da prontidão: leva direto ao campo pendente.
  if (focusKey) queueMicrotask(() => { const target = form.querySelector(`[name="${CSS.escape(focusKey)}"]`); target?.scrollIntoView?.({ block: 'center' }); target?.focus(); });
  onSubmit(form, async (event) => {
    event.preventDefault();
    if (moneyBlocked(form)) return;
    const entries = formValues(form);
    if ((entries.title || '').trim().length < 3) { form.querySelector('[name=title]').closest('.field').setError('Use pelo menos 3 caracteres.'); return; }
    const demand = {};
    for (const item of spec.demandFields) if (entries[item.key] !== undefined && entries[item.key] !== '') demand[item.key] = entries[item.key];
    save.disabled = true;
    save.querySelector('.btn-label').textContent = 'Publicando…';
    try {
      const result = await ctx.send('rfqs', { rfq_id: rfq.id, expected_revision: rfq.revision || 1, title: entries.title, description: entries.description, response_deadline: entries.response_deadline, demand }, 'PATCH');
      dialog.close();
      toast(result.revision > (rfq.revision || 1) ? `Revisão ${result.revision} publicada.` : 'Nenhuma mudança material: a revisão continua a mesma.');
      ctx.reload();
    } catch (error) {
      save.disabled = false;
      save.querySelector('.btn-label').textContent = rfq.status === 'draft' ? 'Salvar alterações' : 'Publicar revisão';
      status.className = 'callout callout-danger';
      status.replaceChildren(...[icon('alert'), textSpan(error.message), error.status === 409 ? button('Recarregar versão atual', { size: 'sm', onClick: () => location.reload() }) : null].filter(Boolean));
    }
  });
}

// ------------------------------------------------------------- propostas
function proposalsTab(ctx, rfq) {
  const proposals = rfq.proposals || [];
  const wrap = el('div', { class: 'stack' });
  if (!proposals.length) {
    wrap.append(emptyState({ title: 'Nenhuma proposta pelo portal', text: ['draft'].includes(rfq.status) ? 'Convide instituições e abra a solicitação para começar a receber propostas.' : ['open', 'collecting'].includes(rfq.status) ? (rfq.recorded_proposals?.length || rfq.unconfirmed_proposals?.length ? 'As propostas que chegaram por outro canal estão logo abaixo.' : 'As instituições convidadas ainda estão preparando as respostas.') : 'A coleta terminou sem proposta pelo portal.', iconName: 'inbox' }));
  }
  for (const proposal of proposals) {
    const cov = coverage(rfq.product, proposal.terms);
    const outdated = proposal.rfq_revision && proposal.rfq_revision < (rfq.revision || 1);
    const details = el('details', { class: 'proposal-details' }, [el('summary', { text: 'Ver todas as condições' }), definitionList(proposalTermFields(rfq.product, proposal.terms).filter((item) => item.key !== 'institution'), proposal.terms, { showMissing: true })]);
    wrap.append(el('article', { class: 'proposal-card', id: `proposal-${proposal.id}` }, [
      el('header', { class: 'proposal-head' }, [
        el('div', {}, [el('h3', { class: 'proposal-name', text: proposal.provider_name }), mutedText(`${PROVIDER_KINDS[proposal.provider_kind] || 'Instituição'} · enviada ${timeAgo(proposal.submitted_at)} · versão ${proposal.version}${proposal.versions_count > 1 ? ` de ${proposal.versions_count}` : ''}`)]),
        el('div', { class: 'proposal-badges' }, [pill(PROPOSAL_STATUS[proposal.status], { size: 'sm' }), proposal.rfq_revision ? tag(`Respondeu à rev. ${proposal.rfq_revision}`, outdated ? 'warning' : 'neutral') : null])
      ]),
      outdated ? el('p', { class: 'callout callout-warning compact' }, [icon('alert', { size: 14 }), textSpan(`Esta proposta foi enviada antes da revisão ${rfq.revision}. As condições respondem à revisão ${proposal.rfq_revision}.`)]) : null,
      keyTerms(rfq.product, proposal.terms),
      el('div', { class: 'proposal-foot' }, [el('span', { class: 'coverage-inline' }, [el('span', { class: 'coverage-bar' }, el('span', { class: 'coverage-fill', style: `width:${Math.round(cov.ratio * 100)}%` })), textSpan(`${cov.filled} de ${cov.total} condições comparáveis informadas`)]),
        validityFoot(rfq, proposal)]),
      proposal.note ? el('p', { class: 'proposal-note' }, [icon('message', { size: 14 }), textSpan(proposal.note)]) : null,
      details,
      lazyDocuments(ctx, 'proposal', proposal.id, 'Documentos enviados pela instituição'),
      proposals.length > 1 ? el('p', { class: 'small' }, el('a', { href: '#comparacao', text: 'Ver esta proposta na comparação' })) : null
    ]));
  }
  // Convite recusado, revogado ou expirado não está "aguardando".
  const waiting = (rfq.invites || []).filter((invite) => ['invited', 'accepted'].includes(invite.status) && !offersOf(rfq).has.has(invite.provider_id));
  if (waiting.length) wrap.append(card({ title: ['draft', 'open', 'collecting'].includes(rfq.status) ? 'Ainda sem resposta' : 'Não responderam', headingLevel: 3, body: el('ul', { class: 'invite-list', role: 'list' }, waiting.map((invite) =>
    el('li', { class: 'invite-row' }, [person(invite.provider_name), mutedText(!['draft', 'open', 'collecting'].includes(rfq.status) ? unanswered(invite).detail : invite.status === 'accepted' ? 'aceitou o convite e está preparando' : 'ainda não aceitou o convite', 'span')]))) }));
  // Ofertas recebidas fora do portal ficam em seção própria: os contadores do
  // portal não dizem nada sobre elas (contrato v3.7).
  if (ctx.audience === 'company') {
    const slot = el('div', {}, loading('Carregando propostas externas…'));
    wrap.append(slot);
    import('./external-proposals.js').then(({ externalProposalsSection }) => slot.replaceChildren(externalProposalsSection(ctx, rfq)))
      .catch(() => slot.replaceChildren(errorState({ title: 'Propostas externas indisponíveis', error: 'O módulo não carregou. Recarregue a página.' })));
  }
  return wrap;
}

// ------------------------------------------------------------ comparação
function activityTab(ctx, rfq) {
  return el('div', { class: 'split' }, [
    el('div', { class: 'split-main' }, card({ title: 'Conversa do processo', subtitle: 'Cada comentário mostra quem pode lê-lo.', body: collaboration(ctx, rfq, { asked: askedText(rfq), onPublished: askDone }) })),
    el('div', { class: 'split-side' }, card({ title: 'Histórico', subtitle: 'Registro automático de cada etapa.', body: activityLog(ctx, 'rfq', rfq.id, { rfq }) }))
  ]);
}

export { progress, loading, errorState };


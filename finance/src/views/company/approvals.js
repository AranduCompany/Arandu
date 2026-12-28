// Caixa de aprovações: pedidos que dependem do usuário e os que ele acompanha.
// Extraído de company.js (v7.0): uma capability por módulo e rota.

import { PRODUCTS } from '../../../../lib/finance/product-fields.mjs';
import { el, icon, formatDate, productLabel, demandHeadline, timeAgo, textSpan, todayIso } from '../../core.js';
import { pill, button, linkButton, toastError, emptyState, errorState, loading, tabs, definitionList, drawer, mutedText } from '../../ui.js';
import { memberName } from '../shared/people.js';
import { currentStep, approvalSummaryLine, approvalActions, approvalSteps, isViewerTurn, contextBlocked } from '../shared/approvals.js';
import { approvalBrief, staleReasons } from '../shared/approval-brief.js';
import { validityNotice } from '../shared/validity-notice.js';
import { requestValidity, validityLine } from '../../../../lib/finance/proposal-validity.mjs';
import { APPROVAL_OUTCOME, requestedProposal } from '../../../../lib/finance/approval-turn.mjs';
import { coverageText } from '../shared/operational.js';
import { keyTerms, offerLine } from '../shared/terms.js';
import { requestTasks } from '../shared/request-tasks.js';
import { mods, need } from './capabilities.js';

export async function approvalsInbox(ctx) {
  ctx.header({ title: 'Aprovações', subtitle: 'Decisões que dependem de você e pedidos que você acompanha.' });
  // Missões que esperam decisão entram na mesma caixa. O sandbox legado não tem missões.
  const economic = __ARANDU_DEMO__ && ctx.mode === 'demo' ? null : import('./approval-missions.js').then(async (view) => ({ view, ...await view.loadMissionDecisions(ctx) }));
  const approvals = await ctx.loadApprovals();
  // Leitura que falhou não é caixa vazia: "Nada aguardando você" seria falso.
  if (ctx.approvalsError) return errorState({ title: 'Não foi possível carregar as aprovações', error: ctx.approvalsError, onRetry: () => ctx.reload() });
  const rfqs = new Map((ctx.data.rfqs || []).map((rfq) => [rfq.id, rfq]));
  const viewer = ctx.viewer?.id;
  // Pedido com policy: o servidor diz se a pessoa tem etapa ativa (própria ou delegada).
  const isTurn = (row) => isViewerTurn(row, viewer);
  // Pedido desatualizado não aceita decisão: não conta como pendência sua.
  const mine = approvals.filter(isTurn);
  const requested = approvals.filter((row) => row.requested_by === viewer && row.status === 'pending');
  const done = approvals.filter((row) => row.status !== 'pending');
  const missions = await economic;
  const decide = (missions?.rows ?? []).filter((mission) => missions.view.canDecideMission(ctx, mission));
  const proposed = (missions?.rows ?? []).filter((mission) => mission.proposed_by === viewer);

  const row = (request) => {
    const rfq = rfqs.get(request.rfq_id);
    if (!rfq) return null;
    const proposal = requestedProposal(request, rfq);
    const step = currentStep(request);
    const isMine = isTurn(request);
    const total = (request.steps || []).length;
    const dots = el('span', { class: 'step-dots', 'aria-hidden': 'true' }, (request.steps || []).sort((a, b) => a.position - b.position)
      .map((item) => el('span', { class: `step-dot ${item.status}${item === step ? ' current' : ''}` })));
    const open = () => approvalContext(ctx, request, rfq);
    const validity = request.status === 'pending' && !request.stale ? requestValidity(request, rfq, todayIso()) : null, dated = validityLine(validity, formatDate);
    return el('article', { class: `inbox-row${isMine ? ' mine' : ''}`, id: `request-${request.id}` }, [
      el('div', { class: 'inbox-main' }, [
        el('p', { class: 'inbox-kicker' }, [textSpan(productLabel(rfq.product, { short: true })), textSpan(' · '), textSpan(demandHeadline(rfq))]),
        el('h2', { class: 'inbox-title' }, el('a', { href: ctx.href(`/finance/rfq.html?id=${rfq.id}#aprovacoes`), text: rfq.title })),
        el('p', { class: 'inbox-meta', text: `Solicitado por ${memberName(ctx.members, request.requested_by)} ${timeAgo(request.requested_at)}` }),
        el('p', { class: 'inbox-proposal' }, [icon('inbox', { size: 14 }), textSpan(proposal ? `${proposal.provider_name} — proposta selecionada (v${request.proposal_version})${byCompany(proposal) ? ', recebida fora do portal' : ''}` : 'Proposta selecionada')]),
        // Quem decide vê valor, taxa e prazo antes do botão, sem abrir outra tela.
        isMine && !request.stale && proposal ? keyTerms(rfq.product, proposal.terms, currencyOf(proposal)) : null,
        dated ? el('p', { class: `${validity.expired ? 'inbox-stale' : 'inbox-meta'} small`, role: 'note', 'data-testid': 'inbox-validity' }, [icon(validity.expired ? 'alert' : 'clock', { size: 14 }), textSpan(validity.expired ? `${dated} Confirme com a instituição se as condições continuam valendo.` : dated)]) : null,
        request.status === 'pending' && !request.stale && contextBlocked(request) ? el('p', { class: 'inbox-stale small', role: 'note' }, [icon('alert', { size: 14 }), textSpan('Contexto não pôde ser conferido: decisão bloqueada.')]) : null,
        request.status === 'pending' && request.stale ? el('p', { class: 'inbox-stale small', role: 'note' }, [icon('alert', { size: 14 }), textSpan(staleReasons(request).join(' '))]) : null,
        request.status === 'pending' && step && !isMine ? el('p', { class: 'inbox-meta', text: `Etapa atual com ${memberName(ctx.members, step.approver_id)}` }) : null,
        el('p', { class: 'inbox-progress' }, [dots, textSpan(request.status === 'pending' ? `${approvalSummaryLine(request)} · ${(request.steps || []).filter((item) => item.status === 'approved').length} de ${total} aprovadores` : `${(request.steps || []).filter((item) => item.status === 'approved').length} de ${total} aprovaram`)])
      ]),
      el('div', { class: 'inbox-side' }, [
        pill(request.stale && request.status === 'pending' ? { label: 'Desatualizada', tone: 'danger', icon: 'alert' } : isMine ? { label: 'Aguardando você', tone: 'warning', icon: 'clock' } : { pending: { label: 'Em andamento', tone: 'info', icon: 'clock' } }[request.status] || { label: APPROVAL_OUTCOME[request.status], tone: request.status === 'approved' ? 'success' : request.status === 'rejected' ? 'danger' : 'neutral' }),
        el('div', { class: 'inbox-actions' }, [
          button('Ver contexto', { size: 'sm', iconName: 'eye', onClick: open }),
          ...(isMine && !request.stale ? [...approvalActions(ctx, request, { onDone: () => ctx.reload(), offer: () => offerLine(rfq.product, proposal), notice: () => validityNotice(ctx, rfq, validity, { ask: false }) }).children].map((node) => { if (node.tagName === 'BUTTON') node.classList.add('btn-sm'); return node; }) : [])
        ])
      ])
    ]);
  };
  // Busca local sobre os pedidos já carregados (título, instituição, quem pediu).
  let query = '';
  const matches = (request) => {
    if (!query) return true;
    const rfq = rfqs.get(request.rfq_id);
    const proposal = requestedProposal(request, rfq);
    return `${rfq?.title || ''} ${proposal?.provider_name || ''} ${memberName(ctx.members, request.requested_by)}`.toLocaleLowerCase('pt-BR').includes(query);
  };
  const found = (mission) => !query || missions.view.missionSearchText(ctx, mission).toLocaleLowerCase('pt-BR').includes(query);
  const list = (rows, empty, economicRows = []) => {
    const box = el('div', { class: 'inbox' });
    const draw = () => {
      const built = [...rows.filter(matches).map(row).filter(Boolean), ...economicRows.filter(found).map((mission) => missions.view.missionDecisionRow(ctx, mission, missions.entities))];
      box.replaceChildren(...(built.length ? built : [query && (rows.length || economicRows.length) ? emptyState({ title: 'Nenhum pedido corresponde à busca', iconName: 'search', compact: true }) : emptyState(empty)]));
    };
    box.addEventListener('approvals:filter', draw);
    draw();
    return box;
  };
  const set = tabs([
    { id: 'aguardando', label: 'Aguardando você', count: mine.length + decide.length, render: () => list(mine, { title: 'Nenhuma decisão esperando por você', text: 'Quando alguém pedir sua aprovação, ela aparece aqui e você recebe uma notificação.', iconName: 'checkCircle' }, decide) },
    { id: 'solicitadas', label: 'Solicitadas por você', count: requested.length + proposed.length, render: () => list(requested, { title: 'Nenhum pedido em andamento', text: 'Peça aprovação na aba Aprovações de uma solicitação com propostas.', iconName: 'send' }, proposed) },
    { id: 'concluidas', label: 'Concluídas', count: done.length, render: () => list(done, { title: 'Nenhuma aprovação concluída ainda', iconName: 'clock' }) }
  ], { label: 'Filtrar aprovações', initial: mine.length + decide.length ? 'aguardando' : requested.length + proposed.length ? 'solicitadas' : 'aguardando' });
  const search = el('input', { class: 'input', type: 'search', placeholder: 'Solicitação, missão, instituição ou quem pediu', 'aria-label': 'Buscar aprovações' });
  search.addEventListener('input', () => { query = search.value.trim().toLocaleLowerCase('pt-BR'); for (const box of set.node.querySelectorAll('.inbox')) box.dispatchEvent(new Event('approvals:filter')); });
  const wanted = location.hash.startsWith('#request-') ? approvals.find((item) => `#request-${item.id}` === location.hash) : null;
  if (wanted && rfqs.get(wanted.rfq_id)) queueMicrotask(() => approvalContext(ctx, wanted, rfqs.get(wanted.rfq_id)));
  // Paginação (Arandu 10): contagens das abas são desta leitura, não da organização.
  const page = ctx.approvalsPage;
  const more = page?.has_more ? el('p', { class: 'callout callout-info compact', role: 'note', id: 'approvals-coverage' }, [icon('info', { size: 14 }),
    textSpan(`${coverageText({ shown: approvals.length, page })} As contagens das abas referem-se só aos pedidos carregados. `),
    button('Carregar mais pedidos', { size: 'sm', iconName: 'chevronDown', onClick: async (event) => { event.currentTarget.disabled = true; await loadMoreApprovals(ctx); ctx.rerender(); } })]) : null;
  const assignments = ctx.approvalsCoverage?.assignments === 'incomplete' ? el('p', { class: 'callout callout-warning compact', role: 'note' }, [icon('alert', { size: 14 }), textSpan('Parte das etapas não pôde ser lida por completo; nesses pedidos a decisão fica bloqueada até a releitura.')]) : null;
  const unread = missions?.error ? missions.view.missionReadError(ctx, missions.error) : null;
  return el('div', { class: 'stack' }, [el('div', { class: 'toolbar' }, [el('div', { class: 'toolbar-search' }, [icon('search'), search])]), assignments, more, unread, set.node].filter(Boolean));
}

const byCompany = (proposal) => proposal?.origin === 'buyer_recorded_external';
// Proposta do portal é em reais; a transcrita traz a moeda do material, que pode não estar declarada.
const currencyOf = (proposal) => (byCompany(proposal) ? { currency: proposal.currency } : {});

/** Contexto completo para o aprovador decidir sem sair da caixa ou da Central. */
export function approvalContext(ctx, request, rfq) {
  const proposal = requestedProposal(request, rfq), chosen = request.external_proposal_id ?? request.proposal_id;
  const step = currentStep(request);
  // A comparação, o histórico e o fluxo só são baixados quando alguém abre um pedido; a lista não usa nenhum deles.
  const evidence = el('section', { class: 'drawer-section' }, loading('Carregando comparação e etapas…'));
  const section = (title, ...content) => el('section', { class: 'drawer-section' }, [el('h3', { text: title }), ...content]);
  // Crédito: o que a proposta faz com o caixa, segundo os planos que alguém calculou e guardou.
  const cash = rfq.product === 'credit' && proposal && !(__ARANDU_DEMO__ && ctx.mode === 'demo') ? el('section', { class: 'drawer-section', 'data-testid': 'approval-cash' }, [el('h3', { text: 'Efeito no caixa' }), loading('Lendo os planos guardados…')]) : null;
  if (cash) import('../rfq/cash-plans.js').then(({ approvalCashEffect }) => cash.lastElementChild.replaceWith(approvalCashEffect(ctx, rfq, proposal)))
    .catch((error) => cash.lastElementChild.replaceWith(errorState({ title: 'Não foi possível abrir o efeito no caixa', error })));
  // E o que ela faz com a dívida: concentração por instituição e limite de covenant.
  const debt = cash ? el('section', { class: 'drawer-section', 'data-testid': 'approval-debt' }, [el('h3', { text: 'Efeito na dívida' }), loading('Lendo a dívida por instituição…')]) : null;
  if (debt) import('../rfq/exposure-effect.js').then(({ approvalDebtEffect }) => debt.lastElementChild.replaceWith(approvalDebtEffect(ctx, rfq, proposal)))
    .catch((error) => debt.lastElementChild.replaceWith(errorState({ title: 'Não foi possível abrir o efeito na dívida', error })));
  // O que a empresa registrou de fora do portal também foi comparado por quem pediu: a leitura que falha é dita, e não vira "não há outras".
  const recorded = __ARANDU_DEMO__ && ctx.mode === 'demo' ? [] : import('../external-proposals.js').then((m) => m.loadExternalDecisionChoices(ctx, rfq)).then((full) => full.external_decision_alternatives).catch(() => null);
  Promise.all([import('../shared/comparison.js'), import('../shared/collaboration.js'), recorded, request.policy_snapshot ? need('policy') : null]).then(([{ comparisonMatrix }, { revisionTimeline }, external]) => evidence.replaceWith(
    section('Comparação com as demais propostas', comparisonMatrix(rfq, [proposal, ...[...(rfq.proposals || []), ...(external ?? [])].filter((item) => item.id !== chosen)].filter(Boolean),
      { brief: true, marks: { [chosen]: 'Em aprovação' } }),
    external ? null : mutedText('Não foi possível ler as propostas recebidas fora do portal. Podem existir outras além destas.'),
    el('p', {}, el('a', { href: ctx.href(`/finance/rfq.html?id=${rfq.id}#comparacao`), text: 'Ver a comparação completa, com a origem de cada condição' }))),
    section('Mudanças na solicitação', revisionTimeline(ctx, rfq)),
    section(request.policy_snapshot ? 'Fluxo pela política' : 'Etapas de aprovação',
      request.policy_snapshot ? mods.policy.policyTimeline(ctx, request, { onChange: () => ctx.reload() }) : approvalSteps(request, ctx.members))
  )).catch((error) => evidence.replaceChildren(errorState({ title: 'Não foi possível abrir a comparação e as etapas', error })));
  const tasks = request.status === 'pending' ? requestTasks(ctx, rfq.id) : null;
  tasks?.classList.add('drawer-section');
  const body = [
    approvalBrief(ctx, request, rfq),
    tasks,
    proposal ? el('section', { class: 'drawer-section' }, [el('h3', { text: 'Termos da proposta em aprovação' }), keyTerms(rfq.product, proposal.terms, currencyOf(proposal))]) : null,
    el('section', { class: 'drawer-section' }, [el('h3', { text: 'Por que esta proposta' }), el('blockquote', { class: 'rationale' }, [el('span', { class: 'rationale-label', text: memberName(ctx.members, request.requested_by) }), el('p', { text: request.rationale || 'Sem justificativa.' })])]),
    cash,
    debt,
    el('section', { class: 'drawer-section' }, [el('h3', { text: 'Demanda' }), mutedText(`${productLabel(rfq.product)} · revisão ${rfq.revision || 1} · prazo de resposta ${formatDate(rfq.response_deadline)}`),
      rfq.description ? el('p', { class: 'prose', text: rfq.description }) : null, definitionList(PRODUCTS[rfq.product].demandFields, rfq.demand)]),
    evidence
  ].filter(Boolean);
  const footer = (request.viewer_can_act ?? step?.approver_id === ctx.viewer?.id) && !request.stale && !contextBlocked(request)
    ? [approvalActions(ctx, request, { onDone: () => { dialog.close(); ctx.reload(); }, offer: () => offerLine(rfq.product, proposal), notice: () => validityNotice(ctx, rfq, requestValidity(request, rfq, todayIso()), { ask: false }) })]
    : [linkButton('Abrir a solicitação', ctx.href(`/finance/rfq.html?id=${rfq.id}#aprovacoes`), { iconName: 'arrowRight' })];
  const dialog = drawer({ title: rfq.title, subtitle: [approvalSummaryLine(request), proposal?.provider_name].filter(Boolean).join(' · '), body, footer,
    onClose: () => { if (location.hash.startsWith('#request-')) history.replaceState(null, '', location.pathname + location.search); } });
}

// -------------------------------------------------------------- propostas

// Próxima página de aprovações (cursor opaco, mesmos filtros). Falha não apaga o que já foi lido.
async function loadMoreApprovals(ctx) {
  const current = await ctx.loadApprovals();
  const cursor = ctx.approvalsPage?.next_cursor;
  if (!cursor) return current;
  try {
    const result = await ctx.api(`approvals?organization_id=${ctx.orgId}&cursor=${encodeURIComponent(cursor)}`);
    const seen = new Set(current.map((row) => row.id));
    const merged = [...current, ...(result.rows || []).filter((row) => !seen.has(row.id))];
    ctx.approvalsPage = result.page || null;
    if (result.coverage?.assignments === 'incomplete') ctx.approvalsCoverage = result.coverage;
    ctx.approvalsPromise = Promise.resolve(merged);
    return merged;
  } catch (error) { toastError(error); return current; }
}

/* global __ARANDU_DEMO__ */
// Painel: começa pelo que precisa da pessoa agora, não por números.

import { linkAttrs, attrsForHref } from '../../../lib/finance/record-links.mjs';
import { resolvesElsewhere, reviewTurn, taskOwnerId, taskSource } from '../../../lib/finance/task-source.mjs';
import { CLOSE_CONTRACT, debtClosed, debtClosedText, endingsUnread } from '../../../lib/finance/settled-contracts.mjs';
import { showFirstValue } from '../../../lib/finance/first-value.mjs';
import { unreadNote } from './shared/unread-note.js';
import { replacedStep } from '../../../lib/finance/contract-successor.mjs';
import { greeting, el, icon, todayIso, daysUntil, relativeDays, plural, formatDate, formatDateTime, productLabel, demandHeadline, RFQ_STATUS, timeAgo, money, renewalStage, textSpan, textStrong, notHere } from '../core.js';
import { card, disclosureHead, pill, linkButton, emptyState, person, progress, button, tabs, toast, mutedText } from '../ui.js';
import { memberName } from './shared/people.js';
import { currentStep, approvalSummaryLine, isViewerTurn } from './shared/approvals.js';
import { eventTitle } from './shared/collaboration.js';
import { requestValidityTag } from './shared/validity-notice.js';
import { answeredText, negotiationNextStep, offersOf, receivedText } from '../../../lib/finance/negotiation-next-step.mjs';
import { CHOOSING, expiredAskText, expiredText, requestValidity, validityLine } from '../../../lib/finance/proposal-validity.mjs';
import { TASK_EDITORS, taskChangeError, taskOwnerText } from './shared/tasks.js';
import { entityName, loadEntities } from './entities.js';
import { entitySummaryCard } from './entity-forms.js';
import { startButton } from './intake.js';
// Sinais entre módulos (CRM, tarifas, espera por instituições): carregados sob
// demanda e fora do build de demonstração, que não tem API nem empacota o módulo.
let S = null;
const loadSignals = async () => {
  if (!S && !__ARANDU_DEMO__) S = await Promise.all([import('../../../lib/finance/central-signals.mjs'), import('../../../lib/finance/debt-signals.mjs')]).then(([signals, debt]) => ({ ...signals, ...debt }), () => null);
  return S;
};
const sourceOf = (item) => (S ? S.sourceOf(item) : 'negotiation');

// Pendências visíveis antes de "Mostrar mais" (Constitution §1.3: uma próxima ação clara).
const FIRST_ITEMS = 5;
const FIRST_TASKS = 3;
// Linhas por aba de acompanhamento; a lista completa fica a um clique, na página própria.
const PANE_ROWS = 6;
const PIPELINE = [['draft', 'Rascunho'], ['open', 'Aberta'], ['collecting', 'Em coleta'], ['comparing', 'Em avaliação'], ['decided', 'Decidida'], ['contracted', 'Contratada']];


/**
 * Itens de ação ordenados por urgência. Cada item diz o quê, por quê e leva
 * direto ao lugar certo — o painel nunca pede para a pessoa procurar.
 */
export function actionItems(ctx, approvals, { companyOf = () => null } = {}) {
  const data = ctx.data;
  const items = [];
  const rfqs = data.rfqs || [];
  const byId = new Map(rfqs.map((rfq) => [rfq.id, rfq]));
  const viewer = ctx.viewer?.id;
  const manage = ctx.can('create_rfq');
  // Solicitações nascem com título igual em empresas diferentes: a linha diz de qual é.
  const at = (rfq) => (rfq.legal_entity_id && companyOf(rfq.legal_entity_id) ? `${companyOf(rfq.legal_entity_id)} · ` : '');
  const tail = (text) => (text ? ` · ${text}` : ''), after = (text) => (text ? ` ${text}` : '');

  for (const request of approvals) {
    const step = currentStep(request);
    const rfq = byId.get(request.rfq_id);
    if (!rfq) continue;
    if (isViewerTurn(request, viewer)) {
      items.push({ rank: 0, tone: 'warning', icon: 'checkCircle', kind: 'Aprovação',
        title: `Aprovar: ${rfq.title}`, detail: `${at(rfq)}Solicitado por ${memberName(ctx.members, request.requested_by)} · ${approvalSummaryLine(request)}${tail(requestValidityTag(request, rfq))}`,
        when: request.requested_at ? timeAgo(request.requested_at) : '', cta: 'Revisar', href: ctx.href(`/finance/approvals.html#request-${request.id}`) });
    }
  }
  if (manage) {
    const latestByRfq = new Map();
    for (const request of approvals) if (!latestByRfq.has(request.rfq_id)) latestByRfq.set(request.rfq_id, request);
    for (const [rfqId, request] of latestByRfq) {
      const rfq = byId.get(rfqId);
      if (!rfq || !CHOOSING.includes(rfq.status)) continue;
      if (['changes_requested', 'rejected'].includes(request.status)) {
        const actor = (request.steps || []).find((step) => step.status === request.status);
        items.push({ rank: 1, tone: 'danger', icon: 'edit', kind: 'Aprovação', title: `${request.status === 'rejected' ? 'Rejeitada' : 'Alterações pedidas'}: ${rfq.title}`,
          detail: `${at(rfq)}${actor?.comment ? `${memberName(ctx.members, actor.approver_id)}: “${actor.comment}”` : 'Revise e solicite nova aprovação.'}`, cta: 'Ver motivo', href: ctx.href(`/finance/rfq.html?id=${rfq.id}#aprovacoes`) });
      } else if (request.status === 'approved' && !rfq.decision_id && !request.stale) {
        items.push({ rank: 1, tone: 'success', icon: 'flag', kind: 'Decisão', title: `Registrar decisão: ${rfq.title}`,
          detail: `${at(rfq)}Aprovação concluída. Falta registrar a escolha para seguir ao contrato.${after(validityLine(requestValidity(request, rfq, todayIso()), formatDate))}`, cta: 'Registrar', href: ctx.href(`/finance/rfq.html?id=${rfq.id}#decisao`) });
      }
    }
    for (const rfq of rfqs) {
      const offers = [...(rfq.proposals ?? []), ...(rfq.recorded_proposals ?? [])], { received, recorded, institutions: invited } = offersOf(rfq);
      const step = negotiationNextStep(rfq, todayIso()), confer = step.code === 'confer', next = !confer && ['open', 'collecting'].includes(rfq.status) ? step : null, choose = !confer && (rfq.status === 'comparing' || next?.code === 'decide');
      // Com pedido de aprovação em qualquer estado, a ação já aparece pela aprovação.
      const asked = rfq.pending_approval || ['pending', 'approved', 'changes_requested', 'rejected'].includes(latestByRfq.get(rfq.id)?.status);
      if (confer && !asked) {
        items.push({ rank: 1, tone: 'warning', icon: 'edit', kind: 'Conferência', rfq: rfq.id, title: `Conferir proposta transcrita: ${rfq.title}`, detail: `${at(rfq)}${step.detail}`, cta: 'Conferir', href: ctx.href(`/finance/rfq.html?id=${rfq.id}#propostas`) });
      } else if (next && !choose) {
        const days = daysUntil(rfq.response_deadline);
        const answered = (rfq.proposals || []).length, expired = expiredAskText(offers, todayIso());
        if (next.code === 'no_answer') {
          items.push({ rank: 1, due: days, tone: 'warning', icon: 'clock', kind: 'Prazo', title: `Prazo encerrado sem proposta: ${rfq.title}`, detail: `${at(rfq)}Reveja o prazo, convide outras instituições ou cancele a solicitação.`, cta: 'Rever', href: ctx.href(`/finance/rfq.html?id=${rfq.id}`) });
        } else if (days !== null && days >= 0 && days <= 7) {
          items.push({ rank: days <= 2 ? 1 : 2, due: days, tone: days <= 2 ? 'danger' : 'warning', icon: 'clock', kind: 'Prazo', title: `Encerra ${relativeDays(rfq.response_deadline)}: ${rfq.title}`,
            detail: `${at(rfq)}${recorded ? answeredText(rfq) : `${answered} de ${invited || '—'} instituições responderam`}`, cta: 'Acompanhar', href: ctx.href(`/finance/rfq.html?id=${rfq.id}`) });
        } else if (days !== null && days < 0) {
          items.push({ rank: 1, due: days, rfq: rfq.id, settledBy: 'comparison', late: 'Prazo de resposta terminou', tone: 'warning', icon: 'clock', kind: 'Prazo', title: `Prazo encerrado: ${rfq.title}`, detail: `${at(rfq)}${recorded ? receivedText(rfq) : plural(answered, 'proposta', 'propostas')}. ${expired ? `${expired} antes de encerrar a coleta.` : 'Encerre a coleta para avaliar.'}`, cta: 'Avaliar', href: ctx.href(`/finance/rfq.html?id=${rfq.id}#comparacao`) });
        }
        if (!invited) items.push({ rank: 2, tone: 'accent', icon: 'send', kind: 'Convites', title: `Convide instituições: ${rfq.title}`, detail: `${at(rfq)}A solicitação está aberta, mas ninguém foi convidado.`, cta: 'Convidar', href: ctx.href(`/finance/rfq.html?id=${rfq.id}#visao-geral`) });
      }
      const late = expiredText(offers, todayIso());
      if (choose && !asked) {
        items.push({ rank: 2, rfq: rfq.id, settledBy: 'comparison', tone: 'accent', icon: 'scale', kind: 'Avaliação', title: `Avaliar propostas: ${rfq.title}`, detail: `${at(rfq)}${recorded && recorded === received ? `${receivedText(rfq)}, ${received === 1 ? 'pronta' : 'prontas'} para comparar` : `${plural(received, 'proposta pronta', 'propostas prontas')} para comparar${recorded ? `, ${recorded} ${recorded === 1 ? 'recebida' : 'recebidas'} fora do portal` : ''}`}${late ? `. ${late}.` : ''}`, cta: 'Comparar', href: ctx.href(`/finance/rfq.html?id=${rfq.id}#comparacao`) });
      }
      if (rfq.status === 'decided') items.push({ rank: 2, tone: 'accent', icon: 'briefcase', kind: 'Contrato', title: `Registrar contrato: ${rfq.title}`, detail: `${at(rfq)}Decisão registrada. Informe vigência e aviso prévio para acompanhar a renovação.`, cta: 'Registrar', href: ctx.href(`/finance/rfq.html?id=${rfq.id}#decisao`) });
      if (rfq.status === 'draft' && rfq.owner_id === viewer) items.push({ rank: 3, tone: 'neutral', icon: 'edit', kind: 'Rascunho', rfq: rfq.id, title: `Revisar e abrir: ${rfq.title}`, detail: `${at(rfq)}Rascunho ainda não enviado a nenhuma instituição.${daysUntil(rfq.response_deadline) < 0 ? ` O prazo de resposta informado passou em ${formatDate(rfq.response_deadline)}.` : ''}`, cta: 'Abrir', href: ctx.href(`/finance/rfq.html?id=${rfq.id}`) });
    }
    const incomplete = [];
    for (const contract of data.contracts || []) {
      const stage = renewalStage(contract);
      // Quitada a dívida, prazo de aviso e dado incompleto não decidem nada: falta encerrar o contrato.
      if (debtClosed(contract)) {
        items.push({ rank: stage.stage === 'expired' ? 1 : 2, due: stage.daysToEnd ?? null, tone: 'warning', icon: 'alert', kind: 'Contrato', title: `${CLOSE_CONTRACT}: ${contract.provider_name}`,
          detail: debtClosedText(contract.debt_closed), cta: CLOSE_CONTRACT, renews: contract.id, href: ctx.href(`/finance/contracts.html?abrir=contrato#contract-${contract.id}`) });
        continue;
      }
      // Assinado o substituto, não há renovação a decidir: só entra o que ainda cabe a alguém agora.
      const swap = replacedStep(contract, todayIso());
      if (swap) {
        const href = ctx.href(`/finance/contracts.html?abrir=contrato#contract-${contract.id}`), due = swap.kind === 'notice' ? stage.daysToDeadline : stage.daysToEnd ?? null;
        const started = swap.kind === 'close' && Boolean(swap.next.starts_on) && swap.next.starts_on <= todayIso();
        if (swap.tone !== 'info' || started) items.push({ rank: swap.tone === 'danger' || (due !== null && due <= 7) ? 1 : 2, due, tone: swap.tone === 'danger' ? 'danger' : 'warning', icon: 'alert', kind: 'Contrato',
          title: `${started ? 'Encerrar contrato substituído' : swap.label}: ${contract.provider_name}`, detail: swap.text, cta: 'Ver', renews: contract.id, href, secondary: { label: 'Ver o novo contrato', href: ctx.href(`/finance/contracts.html?abrir=contrato#contract-${swap.next.contract_id}`) } });
        continue;
      }
      const live = ['active', 'renewing'].includes(contract.status);
      const gaps = live ? contractGaps(contract) : [];
      // Sem aviso prévio registrado a data-limite é desconhecida: renewalStage
      // usaria 0 dias e o Painel afirmaria um prazo que ninguém registrou.
      if (gaps.includes('notice') && ['window', 'past_notice'].includes(stage.stage)) {
        items.push({ rank: stage.daysToEnd <= 30 ? 1 : 2, due: stage.daysToEnd, tone: 'warning', icon: 'alert', kind: 'Renovação', title: `Confirmar aviso prévio: ${contract.provider_name}`,
          detail: `${productLabel(contract.product, { short: true })} · vence ${relativeDays(contract.ends_on)} (${formatDate(contract.ends_on)}) · aviso prévio não registrado, a data-limite para avisar a não renovação é desconhecida`,
          cta: 'Conferir', renews: contract.id, href: ctx.href(`/finance/contracts.html?abrir=contrato#contract-${contract.id}`), secondary: { label: 'Plano de renovações', href: ctx.href('/finance/contracts.html?plano=renovacoes') } });
        gaps.splice(gaps.indexOf('notice'), 1);
        if (gaps.length) incomplete.push({ contract, gaps });
        continue;
      }
      if (gaps.length) incomplete.push({ contract, gaps });
      if (gaps.includes('notice')) continue;
      if (stage.stage === 'window' && contract.status === 'active') {
        items.push({ rank: stage.daysToDeadline <= 7 ? 1 : 2, due: stage.daysToDeadline, tone: 'warning', icon: 'repeat', kind: 'Renovação', title: `Decidir renovação: ${contract.provider_name}`,
          detail: `${productLabel(contract.product, { short: true })} · aviso prévio ${relativeDays(stage.deadline)} (${formatDate(stage.deadline)}) · vence ${formatDate(contract.ends_on)}`, cta: 'Decidir', renews: contract.id, href: ctx.href(`/finance/contracts.html?abrir=contrato#contract-${contract.id}`), secondary: { label: 'Plano de renovações', href: ctx.href('/finance/contracts.html?plano=renovacoes') } });
      } else if (stage.stage === 'past_notice') {
        const moving = contract.status === 'renewing';
        items.push({ rank: 1, due: stage.daysToDeadline, ...(moving ? { settledBy: 'request', late: 'Aviso prévio venceu', fact: `O aviso prévio do contrato com ${contract.provider_name} venceu em ${formatDate(stage.deadline)}.` } : {}), tone: 'danger', icon: 'alert', kind: 'Renovação', title: `Aviso prévio vencido: ${contract.provider_name}`,
          detail: `Vence ${relativeDays(contract.ends_on)} (${formatDate(contract.ends_on)}). ${moving ? 'A renegociação já está em curso: acompanhe as propostas.' : 'Negocie ou prepare a substituição.'}`, cta: 'Ver', renews: contract.id, href: ctx.href(`/finance/contracts.html?abrir=contrato#contract-${contract.id}`), secondary: { label: 'Plano de renovações', href: ctx.href('/finance/contracts.html?plano=renovacoes') } });
      } else if (stage.stage === 'window' && contract.status === 'renewing') {
        items.push({ rank: 3, settledBy: 'request', fact: `O aviso prévio do contrato com ${contract.provider_name} vai até ${formatDate(stage.deadline)}.`, tone: 'accent', icon: 'repeat', kind: 'Renovação', title: `Renovação em andamento: ${contract.provider_name}`,
          detail: `Compare as propostas antes de ${formatDate(stage.deadline)}.`, cta: 'Acompanhar', renews: contract.id, href: ctx.href(`/finance/contracts.html?abrir=contrato#contract-${contract.id}`) });
      }
    }
    // Dados que impedem acompanhar o contrato: cada um leva ao Contract 360,
    // onde a lacuna aparece com a ação que a resolve. Muitos viram um só item.
    if (incomplete.length > 3) {
      items.push({ rank: 3, tone: 'neutral', icon: 'info', kind: 'Dados', title: `${plural(incomplete.length, 'contrato vigente com dados incompletos', 'contratos vigentes com dados incompletos')}`,
        detail: 'Sem fim de vigência, aviso prévio ou responsável, a renovação não pode ser acompanhada. O plano de renovações lista cada um.', cta: 'Ver', href: ctx.href('/finance/contracts.html?plano=renovacoes') });
    } else {
      for (const { contract, gaps } of incomplete) items.push({ rank: 3, tone: 'neutral', icon: 'info', kind: 'Dados', title: `Completar contrato: ${contract.provider_name}`,
        detail: `${productLabel(contract.product, { short: true })} · ${gaps.map((gap) => GAP_LABEL[gap]).join(', ')}`, cta: 'Completar', href: ctx.href(`/finance/contracts.html?abrir=contrato#contract-${contract.id}`) });
    }
  }
  const contractsById = new Map((data.contracts || []).map((row) => [row.id, row]));
  // Leitor não conclui nem assume tarefa (fin_task_edit): tarefa sem responsável não é
  // "precisa de você" para ele. Só a que foi atribuída a ele aparece aqui.
  const worksTasks = TASK_EDITORS.includes(ctx.viewer?.role);
  const renewing = new Map(items.filter((item) => item.renews).map((item) => [item.renews, item]));
  for (const task of data.tasks || []) {
    // O contrato já pede a decisão acima, com o prazo do aviso: a tarefa de renovação dele não entra outra vez. Com outra
    // pessoa, ela segue em "Outras tarefas", que diz quem é.
    const same = task.source?.kind === 'renewal' && [viewer, null, undefined].includes(task.assignee_id) ? renewing.get(task.source.id) : null;
    if (same) { same.covers = [...(same.covers ?? []), task.id]; continue; }
    const days = daysUntil(task.due_on);
    const holder = taskOwnerId(task);
    // Com os dados registrados, a vez é de quem revisa, e não de quem responde pela cláusula.
    const turn = reviewTurn(task, ctx.viewer?.role, viewer);
    if (turn === null ? (holder ? holder !== viewer : !worksTasks) : !turn) continue;
    // Tarefa de contrato diz de qual contrato é: "Obrigação: Dívida líquida"
    // sozinha não dizia com qual instituição.
    const contract = task.related_type === 'contract' ? contractsById.get(task.related_id) : null;
    const about = contract ? ` · ${contract.provider_name || 'Contrato'} · ${productLabel(contract.product, { short: true })}` : '';
    // Tarefa sem responsável aparece para a equipe, mas não como se fosse de quem lê.
    const owner = turn ? 'Espera a sua revisão' : holder ? 'Com você' : 'Sem responsável';
    const source = taskSource(task, ctx.viewer?.role, contract, viewer);
    if (turn || (days !== null && days <= 2)) items.push({ rank: days !== null && days < 0 ? 1 : turn ? 2 : 3, due: days, taskId: task.id, canComplete: worksTasks, resolvesElsewhere: resolvesElsewhere(task), unassigned: !holder && !turn, tone: days !== null && days < 0 ? 'danger' : 'neutral', icon: 'tasks', kind: 'Tarefa', title: task.title,
      // Quantos dias faltam ou passaram já está ao lado; a data separa duas tarefas de mesmo nome (cada período de uma obrigação).
      detail: `${owner}${about}${task.due_on ? ` · prazo em ${formatDate(task.due_on)}` : ''}`, cta: source?.label || 'Ver', href: ctx.href(source?.href || `/finance/tasks.html#task-${task.id}`) });
  }
  // Tarefas abertas sem responsável (qualquer prazo, inclusive sem prazo): um
  // item de triagem que leva ao filtro existente da Caixa de Trabalho. A visão
  // geral traz até 100 tarefas abertas; além disso a contagem é parcial e diz isso.
  if (worksTasks) {
    const open = data.tasks || [];
    // As que já aparecem uma a uma acima não contam duas vezes.
    const alone = new Set(items.map((item) => item.taskId).filter(Boolean));
    const unassigned = open.filter((task) => !taskOwnerId(task) && !alone.has(task.id)).map((task) => task.id), listed = items.some((item) => item.unassigned);
    const titleOf = (n) => `${listed ? 'Mais ' : ''}${plural(n, 'tarefa aberta sem responsável', 'tarefas abertas sem responsável')}${open.length >= 100 ? ' (entre as 100 mais próximas)' : ''}`;
    if (unassigned.length) items.push({ rank: 2, tone: 'warning', icon: 'tasks', kind: 'Atribuição', source: 'task', unassignedIds: unassigned, titleOf, title: titleOf(unassigned.length),
      detail: 'Sem responsável, ninguém responde pelo prazo. Atribua na Caixa de Trabalho.', cta: 'Atribuir', href: ctx.href('/finance/tasks.html?filtro=sem-responsavel') });
  }
  // Mesmo nível de prioridade: o que vence antes vem primeiro.
  const due = (item) => (Number.isFinite(item.due) ? item.due : 9999);
  return items.sort((a, b) => a.rank - b.rank || due(a) - due(b));
}

const GAP_LABEL = { end: 'sem fim de vigência', notice: 'sem aviso prévio registrado', owner: 'sem responsável' };
/**
 * Lacunas de um contrato vigente que impedem acompanhar a renovação. Aviso
 * prévio segue renewalStage (nulo, ausente ou inválido = desconhecido; 0 é válido).
 * Responsável ausente da resposta não é lacuna; só o nulo é.
 * Mesma regra do resumo do Contract 360 (contract-center/summary.js).
 */
export function contractGaps(contract) {
  const gaps = [];
  if (!/^\d{4}-\d{2}-\d{2}/.test(contract.ends_on || '')) gaps.push('end');
  else if (!renewalStage(contract).noticeKnown && ['active', 'renewing'].includes(contract.status)) gaps.push('notice');
  if ('owner_id' in contract && !contract.owner_id) gaps.push('owner');
  return gaps;
}

/** Onde ver o que não carregou aqui. */
const FAILED_AT = { Relacionamentos: ['/finance/providers.html#crm-agenda', 'Abrir agenda comercial'], Tarifas: ['/finance/fees.html', 'Abrir Tarifas'], 'Dívida': ['/finance/portfolio.html', 'Abrir Carteira'],
  'Missões econômicas': ['/finance/missions.html', 'Abrir Missões'], 'Missões em andamento': ['/finance/missions.html', 'Abrir Missões'], 'Exceções de covenant': ['/finance/covenants.html', 'Abrir Covenants'], 'o rascunho em edição': ['/finance/new-rfq.html', 'Abrir Nova solicitação'] };
const inWords = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names.at(-1)}` : names[0]);
/**
 * Por que o item está nesta posição: explicação curta a partir do estado e do
 * prazo já usados na ordenação. Não é pontuação nem recomendação.
 */
export function priorityReason(item) {
  if (item.why) return item.why;
  // Missão pode ser decidida por qualquer pessoa com o papel; na aprovação, a etapa é dela.
  if (item.rank === 0) return item.source === 'economic' ? 'Você pode decidir' : 'Sua vez de decidir';
  if (Number.isFinite(item.due)) {
    if (item.due < 0) return `Prazo vencido há ${plural(-item.due, 'dia', 'dias')}`;
    if (item.due === 0) return 'Prazo hoje';
    if (item.due <= 7) return `Prazo em ${plural(item.due, 'dia', 'dias')}`;
    return `Prazo em ${plural(item.due, 'dia', 'dias')}`;
  }
  if (item.kind === 'Atribuição' || item.unassigned) return 'Sem responsável definido';
  if (item.kind === 'Dados') return 'Falta informação para acompanhar prazos';
  if (item.rank === 1) return 'Processo parado aguardando ação';
  return 'Próximo passo do processo, sem prazo registrado';
}

/**
 * Sinais de Relacionamentos (CRM) e Tarifas para "Precisa de você". Cada fonte
 * falha sozinha: o que não carregou vira aviso explícito, nunca fila vazia.
 * Só o que o servidor diz não existir neste ambiente é informativo (`notHere`); o resto é falha de agora.
 */
export async function crossModuleSignals(ctx, { today = todayIso() } = {}) {
  const org = ctx.orgId;
  const result = { items: [], debt: { items: [], notes: [] }, work: [], failed: [], unavailable: [] };
  if ((__ARANDU_DEMO__ && ctx.mode === 'demo') || !(await loadSignals())) return result;
  const { relationshipSignals, feeSignals, feeWindow, shiftDay, missionSignals, debtSignals, exceptionSignals, missionWorkSignals } = S;
  const horizon = 2;
  const editor = TASK_EDITORS.includes(ctx.viewer?.role);
  const crm = (resource, params) => ctx.api(`${resource}?${new URLSearchParams({ organization_id: ctx.organization.id, limit: '100', ...params })}`);
  const span = feeWindow(today);
  // Fila de decisões econômicas: só para quem tem papel de aprovação (a API confere de novo).
  const decides = ['admin', 'finance_manager'].includes(ctx.viewer?.role);
  // Dívida e missões em andamento: o passo é de quem edita. Quem só consulta lê o mesmo na Central, sem cobrança aqui.
  const [activities, processes, fees, missions, attention, entities] = await Promise.allSettled([
    crm('crm-activities', { status: 'planned', sort: 'due_on.asc.nullslast,id.asc', due_before: shiftDay(today, horizon) }),
    crm('crm-processes', { status: 'active' }),
    ctx.can('create_rfq') ? ctx.api(`fees/summary?organization_id=${org}&start=${span.start}&end=${span.end}`) : Promise.resolve(null),
    decides ? ctx.api(`economic-missions?${new URLSearchParams({ organization_id: ctx.organization.id, queue: 'decisions' })}`) : Promise.resolve(null),
    editor ? ctx.api(`attention?organization_id=${org}`) : Promise.resolve(null),
    loadEntities(ctx)
  ]);
  const nameOf = (id) => entityName(entities.value, id);
  const note = (label, outcome) => { if (outcome.status === 'rejected') (notHere(outcome.reason) ? result.unavailable : result.failed).push(label); };
  if (missions.status === 'rejected') note('Missões econômicas', missions);
  else if (missions.value) result.items.push(...missionSignals(missions.value.rows || [], { viewer: ctx.viewer }));
  if (activities.status === 'rejected' || processes.status === 'rejected') note('Relacionamentos', activities.status === 'rejected' ? activities : processes);
  else result.items.push(...relationshipSignals({ activities: activities.value.rows || [], processes: processes.value.rows || [], providers: ctx.data.providers || [],
    contracts: ctx.data.contracts || [], viewerId: ctx.viewer?.id, editor, today, horizon }));
  if (fees.status === 'rejected') note('Tarifas', fees);
  else if (fees.value) result.items.push(...feeSignals(fees.value.summary || [], span));
  if (attention.status === 'rejected') for (const label of ['Dívida', 'Missões em andamento', ...(decides ? ['Exceções de covenant'] : [])]) note(label, attention);
  else if (attention.value) {
    const { debt = null, missions: work = null, exceptions = null } = attention.value;
    if (debt) result.debt = debtSignals({ debt, manage: ctx.can('create_rfq'), edits: editor, today, nameOf });
    if (!debt || result.debt.unread) result.failed.push('Dívida');
    if (work) result.work = missionWorkSignals({ groups: work.groups, tasks: ctx.data.tasks || [], viewer: ctx.viewer, edits: editor, executes: decides, nameOf });
    if (!work || work.gaps.length) result.failed.push('Missões em andamento');
    if (!exceptions && decides) result.failed.push('Exceções de covenant');
    result.work.push(...exceptionSignals({ exceptions, manage: decides, nameOf }));
  }
  for (const item of [...result.items, ...result.debt.items, ...result.work]) { item.href = ctx.href(item.href); if (item.secondary) item.secondary.href = ctx.href(item.secondary.href); }
  return result;
}

function actionRow(item, ctx = null) {
  const status = el('span', { class: 'action-status small', role: 'status', 'aria-live': 'polite' });
  // Ação no próprio item (tarefa urgente): mesma rota da Caixa de Trabalho
  // (PATCH tasks) e só aparece como concluída depois de a leitura do servidor confirmar.
  const complete = ctx && item.taskId && item.canComplete && !item.resolvesElsewhere ? button('Concluir', { size: 'sm', variant: 'secondary', attrs: { 'aria-label': `Concluir tarefa: ${item.title}` }, onClick: async () => {
    complete.disabled = true;
    status.textContent = 'Conferindo no servidor…';
    try {
      await ctx.send('tasks', { organization_id: ctx.organization.id, task_id: item.taskId, status: 'done' }, 'PATCH');
      const check = await ctx.api(`tasks?organization_id=${ctx.orgId}&task_id=${encodeURIComponent(item.taskId)}`);
      if (check.rows?.find((row) => row.id === item.taskId)?.status !== 'done') throw Object.assign(new Error('Não confirmamos a conclusão. Abra a tarefa antes de tentar de novo.'), { unknown: true });
      row.classList.add('action-done');
      status.textContent = 'Concluída · confirmada pelo servidor.';
      complete.remove();
    } catch (error) {
      const unknown = error.unknown || !error.status || error.status >= 500;
      status.textContent = unknown ? 'Não confirmamos a conclusão. Abra a tarefa para ver o estado registrado antes de tentar de novo.' : (error.message || 'A tarefa não foi concluída.');
      complete.disabled = unknown;
    }
  } }) : null;
  complete?.classList.add('action-inline');
  // Assumir tarefa sem responsável: mesma rota da Caixa de Trabalho (PATCH
  // assignee_id) e confirmação pela releitura do servidor.
  const assume = ctx && item.taskId && item.canComplete && item.unassigned && ctx.viewer?.id ? button('Assumir', { size: 'sm', variant: 'ghost', attrs: { 'aria-label': `Assumir tarefa: ${item.title}` }, onClick: async () => {
    assume.disabled = true;
    status.textContent = 'Conferindo no servidor…';
    try {
      await ctx.send('tasks', { organization_id: ctx.organization.id, task_id: item.taskId, assignee_id: ctx.viewer.id }, 'PATCH');
      const check = await ctx.api(`tasks?organization_id=${ctx.orgId}&task_id=${encodeURIComponent(item.taskId)}`);
      if (check.rows?.find((r) => r.id === item.taskId)?.assignee_id !== ctx.viewer.id) throw Object.assign(new Error('Não confirmamos a atribuição.'), { unknown: true });
      status.textContent = 'Atribuída a você · confirmada pelo servidor.';
      assume.remove();
    } catch (error) {
      const unknown = error.unknown || !error.status || error.status >= 500;
      status.textContent = unknown ? 'Não confirmamos a atribuição. Abra a tarefa para ver o responsável registrado.' : (error.message || 'A tarefa não foi atribuída.');
      assume.disabled = unknown;
    }
  } }) : null;
  assume?.classList.add('action-inline');
  const row = el('li', { class: `action-row tone-${item.tone}`, dataset: { source: sourceOf(item) } }, [
    el('span', { class: 'action-icon' }, icon(item.icon, { size: 16 })),
    el('div', { class: 'action-text' }, [
      el('a', { class: 'action-title stretched', href: item.href, ...(item.href.includes('providers.html') ? {} : attrsForHref(item.href)), text: item.title }),
      el('span', { class: 'action-detail' }, [el('span', { class: 'action-kind', text: item.kind }), textSpan(item.detail), item.secondary ? ' ' : null, item.secondary ? el('a', { class: 'action-secondary', href: item.secondary.href, text: item.secondary.label }) : null].filter(Boolean)),
      status
    ].filter(Boolean)),
    el('span', { class: `action-why${item.due < 0 ? ' is-late' : ''}` }, [el('span', { class: 'sr-only', text: 'Por que aqui: ' }), textSpan(priorityReason(item))]),
    item.when ? el('span', { class: 'action-when', text: item.when }) : null,
    complete, assume,
    el('span', { class: 'action-cta', 'aria-hidden': 'true' }, [textSpan(item.cta), icon('chevronRight', { size: 14 })])
  ].filter(Boolean));
  return row;
}

const KIND_GROUPS = [['decide', 'Aprovações e decisões', ['Aprovação', 'Decisão', 'Avaliação', 'Missão']], ['deadline', 'Prazos e convites', ['Prazo', 'Convites', 'Parcela', 'Vencimento', 'Quitação']],
  ['contract', 'Contratos e renovações', ['Renovação', 'Contrato']], ['task', 'Tarefas', ['Tarefa', 'Atribuição', 'Conferência']], ['data', 'Dados incompletos', ['Dados']]];
/** Grupo de tipo do item para o filtro do Painel (outros tipos ficam só em "Todas"). Exportada para teste. */
export const kindGroup = (item) => KIND_GROUPS.find(([, , kinds]) => kinds.includes(item.kind))?.[0] || 'other';

export async function dashboard(ctx) {
  const data = ctx.data;
  const rfqs = data.rfqs || [];
  ctx.header({
    title: 'Painel',
    subtitle: `${greeting(ctx.viewer?.name)} · ${ctx.organization.legal_name}`,
    // Entrada por objetivo: um único primário; cada intenção leva ao fluxo existente.
    actions: [button('Consultas', { iconName: 'search', attrs: { 'data-intent': 'consultas' }, onClick: () => import('./guided-queries.js').then((m) => m.openGuidedQueries(ctx)) }), startButton(ctx)].filter(Boolean)
  });
  // Leituras independentes partem juntas: a página espera a mais lenta, não a soma delas.
  // Sinais (Central 360°): compromissos comerciais e revisões de tarifa entram na mesma fila.
  const [approvals, editor, signals, entities] = await Promise.all([
    ctx.loadApprovals(),
    ctx.can('create_rfq') ? ctx.api(`rfq-editor?organization_id=${ctx.orgId}`).catch((error) => (notHere(error) || [403, 404].includes(error?.status) ? null : { failed: true })) : null,
    crossModuleSignals(ctx).catch(() => ({ items: [], failed: ['Relacionamentos', 'Tarifas', 'Dívida', 'Missões em andamento', 'Exceções de covenant'], unavailable: [] })),
    loadEntities(ctx)
  ]);
  const own = actionItems(ctx, approvals, { companyOf: (id) => (entities?.byId?.has(id) ? entityName(entities, id) : null) });
  const items = S ? S.withDebt(own, signals.debt, signals.work) : own;
  // Rascunho do assistente ainda não criado: sem isso, quem sai no meio só
  // reencontra o que digitou abrindo "Nova solicitação" por acaso.
  if (editor) {
    const payload = editor?.draft?.payload;
    if (payload && (payload.title || payload.product)) {
      items.push({ rank: 2, tone: 'neutral', icon: 'edit', kind: 'Rascunho em edição', title: `Continuar: ${payload.title || 'nova solicitação sem título'}`,
        detail: `Salvo ${formatDateTime(editor.draft.updated_at)}. Ainda não foi criado nem enviado a instituições.`, cta: 'Continuar', href: ctx.href('/finance/new-rfq.html') });
      items.sort((a, b) => a.rank - b.rank || (Number.isFinite(a.due) ? a.due : 9999) - (Number.isFinite(b.due) ? b.due : 9999));
    }
  }

  if (editor?.failed) signals.failed.push('o rascunho em edição');
  items.push(...signals.items);
  if (S) S.sortSignals(items);

  const root = el('div', { class: 'dashboard' });
  const attention = el('section', { class: 'attention card', id: 'precisa-de-voce', 'aria-labelledby': 'attention-title' });
  attention.append(el('div', { class: 'card-head' }, [
    el('div', { class: 'card-head-text' }, [el('h2', { class: 'card-title', id: 'attention-title', text: 'Precisa de você' }),
      el('p', { class: 'card-subtitle', text: items.length ? `${items.length} ${items.length === 1 ? 'item pede' : 'itens pedem'} ação, do mais urgente ao menos urgente.` : ctx.approvalsError || signals.failed.length ? 'Parte das pendências não carregou.' : 'Nada pendente com você agora.' })])
  ]));
  // Poucas pendências à vista; o restante continua inteiro na mesma lista,
  // aberto sob demanda — nada some, só deixa de competir com o mais urgente.
  // Tarefas soltas não escondem o passo de um processo (aprovação, prazo,
  // renovação): no máximo FIRST_TASKS delas entram no bloco visível.
  const shown = [];
  let shownTasks = 0;
  for (const item of items) {
    if (shown.length >= FIRST_ITEMS) break;
    if (item.kind === 'Tarefa') { if (shownTasks >= FIRST_TASKS) continue; shownTasks += 1; }
    shown.push(item);
  }
  const hidden = items.filter((item) => !shown.includes(item));
  const rowOf = (item) => actionRow(item, ctx);
  const list = el('ul', { class: 'action-list', role: 'list' }, shown.map(rowOf));
  const rest = hidden.length ? el('details', { class: 'action-more' }, [
    el('summary', { text: `Mostrar mais ${plural(hidden.length, 'pendência', 'pendências')}` }),
    el('ul', { class: 'action-list', role: 'list' }, hidden.map(rowOf))]) : null;
  // Filtro por origem: com mais de uma origem, a pessoa isola o que é dela
  // (ex.: só Relacionamentos) sem sair do Painel. "Todas" volta à fila priorizada.
  const counts = S ? S.sourceCounts(items) : [];
  const filtered = el('ul', { class: 'action-list', role: 'list', hidden: true });
  const chips = counts.length > 1 ? el('div', { class: 'chips attention-filter', role: 'group', 'aria-label': 'Filtrar pendências por origem' }) : null;
  const kinds = KIND_GROUPS.map(([key, label]) => ({ key, label, count: items.filter((item) => kindGroup(item) === key).length })).filter((k) => k.count);
  // Tipo e origem que separam a lista do mesmo jeito são o mesmo filtro escrito duas vezes: fica só a origem.
  const pairs = new Set(items.map((item) => `${kindGroup(item)}|${sourceOf(item)}`)).size;
  const sameSplit = chips && pairs === counts.length && pairs === new Set(items.map(kindGroup)).size;
  const kindChips = kinds.length > 1 && !sameSplit ? el('div', { class: 'chips attention-filter', role: 'group', 'aria-label': 'Filtrar pendências por tipo' }) : null;
  const state = { source: 'all', kind: 'all' };
  const apply = () => {
    for (const chip of chips?.children || []) chip.setAttribute('aria-pressed', String(chip.dataset.source === state.source));
    for (const chip of kindChips?.children || []) chip.setAttribute('aria-pressed', String(chip.dataset.kind === state.kind));
    const all = state.source === 'all' && state.kind === 'all';
    list.hidden = !all; if (rest) rest.hidden = !all; filtered.hidden = all;
    const picked = all ? [] : items.filter((item) => (state.source === 'all' || sourceOf(item) === state.source) && (state.kind === 'all' || kindGroup(item) === state.kind));
    filtered.replaceChildren(...(all ? [] : picked.length ? picked.map(rowOf) : [el('li', { class: 'muted small', text: 'Nenhuma pendência nesta combinação de filtros.' })]));
  };
  const pick = (key) => { state.source = key; apply(); };
  if (kindChips) for (const { key, label, count } of [{ key: 'all', label: 'Todos os tipos', count: items.length }, ...kinds]) {
    const chip = el('button', { type: 'button', class: 'chip', 'aria-pressed': String(key === 'all'), dataset: { kind: key } }, [label, el('span', { class: 'chip-count', text: String(count) })]);
    chip.addEventListener('click', () => { state.kind = key; apply(); });
    kindChips.append(chip);
  }
  if (chips) for (const { key, label, count } of [{ key: 'all', label: 'Todas', count: items.length }, ...counts]) {
    const chip = el('button', { type: 'button', class: 'chip', 'aria-pressed': String(key === 'all'), dataset: { source: key } }, [label, el('span', { class: 'chip-count', text: String(count) })]);
    chip.addEventListener('click', () => pick(key));
    chips.append(chip);
  }
  // Aprovações que não carregaram não podem virar fila vazia.
  const approvalsMissing = ctx.approvalsError ? el('p', { class: 'callout callout-warning compact', role: 'alert' }, [icon('alert'),
    textSpan('Não conseguimos carregar as aprovações agora; pode haver pedido aguardando você. '),
    el('a', { href: ctx.href('/finance/approvals.html'), text: 'Abrir Aprovações' })]) : null;
  if (approvalsMissing) attention.append(approvalsMissing);
  // Fonte que falhou não pode virar fila vazia (mesma regra das aprovações).
  const failedAt = [...new Map(signals.failed.map((label) => FAILED_AT[label]).map((to) => [to[0], to])).values()];
  const signalsMissing = signals.failed.length ? el('p', { class: 'callout callout-warning compact', role: 'alert', 'data-signals': 'failed' }, [icon('alert'),
    // Aviso e caminhos no mesmo texto: com várias fontes fora, a linha quebra em vez de alargar a página.
    el('span', {}, [textSpan(`Não conseguimos carregar ${inWords(signals.failed)} agora; pode haver pendência fora desta lista. `),
      ...failedAt.flatMap(([path, text], index) => [...(index ? [textSpan(' · ')] : []), el('a', { href: ctx.href(path), text })])])]) : null;
  const signalsOff = signals.unavailable.length ? el('p', { class: 'muted small', 'data-signals': 'unavailable', text: `${inWords(signals.unavailable)}: ainda não disponível neste ambiente; não entra nesta lista.` }) : null;
  // Filtros a um clique: a lista já vem priorizada, e duas fileiras de filtros acima dela empurravam o trabalho para baixo.
  const filters = kindChips || chips ? el('details', { class: 'attention-filters' }, [el('summary', {}, el('span', { text: 'Filtrar' })), el('div', { class: 'attention-filter-rows' }, [kindChips, chips].filter(Boolean))]) : null;
  for (const node of [signalsMissing, unreadNote(endingsUnread(data.contracts), 'endings-unread'), signalsOff, filters]) if (node) attention.append(node);
  attention.append(items.length ? el('div', {}, [list, rest, filtered].filter(Boolean)) : approvalsMissing || signalsMissing ? mutedText('Os demais itens (prazos, renovações e tarefas) não pedem ação agora.')
    // Sem nenhum registro não há prazo a conferir: a lista vazia não quer dizer que está tudo em dia.
    : ['contracts', 'rfqs', 'tasks'].every((key) => Array.isArray(data[key]) && !data[key].length) ? emptyState({ compact: true, iconName: 'info', title: 'Ainda não há o que acompanhar', text: 'Nenhum contrato, solicitação ou tarefa foi registrado. Prazos e aprovações aparecem aqui quando houver registro.' })
    // A lista é só o que espera esta pessoa: vazia, ela não diz que a dívida está em dia. O sandbox não tem a Central.
    : __ARANDU_DEMO__ && ctx.mode === 'demo' ? emptyState({ title: 'Nenhum passo espera você', text: 'Aprovações, prazos e renovações aparecem aqui.', iconName: 'checkCircle' })
    : emptyState({ title: 'Nenhum passo espera você', text: 'O que vence, o que falta registrar e o que mudou na dívida continuam na Central.', iconName: 'checkCircle', action: linkButton('Abrir a Central', ctx.href('/finance/economic-center.html')) }));

  const contracts = (data.contracts || []).filter((row) => ['active', 'renewing'].includes(row.status));

  // Pipeline clicável.
  const pipeline = el('ol', { class: 'pipeline', 'aria-label': 'Solicitações por etapa' });
  for (const [status, label] of PIPELINE) {
    const count = rfqs.filter((rfq) => rfq.status === status).length;
    pipeline.append(el('li', {}, el('a', { class: `pipeline-stage${count ? '' : ' empty'}`, href: ctx.href(`/finance/rfqs.html?status=${status}`) }, [
      el('span', { class: 'pipeline-count', text: String(count) }), el('span', { class: 'pipeline-label', text: label })
    ])));
  }
  const inFlight = rfqs.filter((rfq) => ['open', 'collecting', 'comparing'].includes(rfq.status))
    .sort((a, b) => String(a.response_deadline || '9999').localeCompare(String(b.response_deadline || '9999')));
  const processes = el('ul', { class: 'process-list', role: 'list' }, inFlight.map((rfq) => {
    const { answered, institutions: invited, recorded } = offersOf(rfq);
    return el('li', { class: 'process-row' }, [
      el('div', { class: 'process-main' }, [
        el('a', { class: 'process-title stretched', href: ctx.href(`/finance/rfq.html?id=${rfq.id}`), text: rfq.title }),
        el('span', { class: 'process-meta', text: `${productLabel(rfq.product, { short: true })} · ${demandHeadline(rfq)} · rev. ${rfq.revision || 1}` })
      ]),
      pill(RFQ_STATUS[rfq.status], { size: 'sm' }),
      progress(answered, invited || answered, { label: recorded ? answeredText(rfq) : `${answered} de ${invited} responderam` }),
      // Prazo de resposta só é urgência enquanto a coleta está aberta; em
      // avaliação, "há 3 dias" em vermelho sugeria atraso que não existe.
      rfq.status === 'comparing'
        ? el('span', { class: 'process-deadline', text: 'coleta encerrada' })
        : el('span', { class: `process-deadline${daysUntil(rfq.response_deadline) !== null && daysUntil(rfq.response_deadline) <= 2 ? ' urgent' : ''}`, text: rfq.response_deadline ? relativeDays(rfq.response_deadline) : 'sem prazo' })
    ]);
  }));
  // Contagens que levam à lista que as explica: número sem consequência não entra (Constitution §2).
  const received = rfqs.reduce((sum, rfq) => sum + offersOf(rfq).received, 0);
  const pending = approvals.filter((row) => row.status === 'pending').length;
  const totals = [received ? [plural(received, 'proposta recebida', 'propostas recebidas'), '/finance/proposals.html'] : null, pending ? [`${pending} aguardando aprovação`, '/finance/approvals.html'] : null].filter(Boolean);
  const pipelineCard = () => card({ title: 'Concorrências em andamento', subtitle: 'Da abertura à avaliação, com prazo e respostas.',
    actions: [linkButton('Ver todas', ctx.href('/finance/rfqs.html'), { variant: 'ghost', size: 'sm', iconName: 'arrowRight' })],
    body: [inFlight.length ? processes : emptyState({ title: 'Nenhuma concorrência em andamento', text: 'Solicitações abertas aparecem aqui com prazo e número de respostas.', compact: true,
      action: ctx.can('create_rfq') ? linkButton('Nova solicitação', ctx.href('/finance/new-rfq.html'), { variant: 'secondary', size: 'sm', iconName: 'plus' }) : null }),
      totals.length ? el('p', { class: 'pane-links' }, totals.map(([text, path]) => el('a', { class: 'link-button', href: ctx.href(path), text }))) : null,
      // Contagem por etapa é consulta, não tarefa: fica sob demanda.
      el('details', { class: 'pipeline-more' }, [el('summary', { text: 'Ver solicitações por etapa' }), pipeline])].filter(Boolean) });

  // Contratos: próximos marcos.
  const upcoming = contracts.sort((a, b) => String(a.review_from).localeCompare(String(b.review_from))).slice(0, PANE_ROWS);
  const contractList = el('ul', { class: 'mini-list', role: 'list' }, upcoming.map((contract) => {
    const days = daysUntil(contract.ends_on);
    const stage = renewalStage(contract);
    const closed = debtClosed(contract), swap = replacedStep(contract, todayIso()), inWindow = closed || (swap ? swap.tone !== 'info' : ['window', 'past_notice'].includes(stage.stage));
    return el('li', { class: 'mini-row' }, [
      el('span', { class: `mini-icon ${inWindow ? 'tone-warning' : 'tone-neutral'}` }, icon(inWindow ? 'repeat' : 'calendar', { size: 14 })),
      el('div', { class: 'mini-main' }, [
        el('a', { class: 'mini-title stretched', ...linkAttrs(ctx, `/finance/contracts.html?abrir=contrato#contract-${contract.id}`), text: contract.provider_name }),
        el('span', { class: 'mini-meta', text: `${productLabel(contract.product, { short: true })} · ${closed ? 'dívida já encerrada' : swap ? 'substituto já contratado' : stage.stage === 'past_notice' ? 'aviso prévio vencido' : inWindow ? `decidir até ${formatDate(stage.deadline, { withYear: 'auto' })}` : `janela abre ${formatDate(stage.opensAt, { withYear: 'auto' })}`}` })
      ]),
      // Mesma conta e mesmo texto da página Contratos ("vence em N dias"): um
      // número solto ao lado de "decidir até" lia como prazo da decisão.
      el('span', { class: `mini-side${inWindow ? ' warn' : ''}`, text: days === null ? '—' : days === 0 ? 'vence hoje' : days === 1 ? 'vence amanhã' : days < 0 ? 'vencido' : `vence em ${days} dias` })
    ]);
  }));
  const contractsCard = () => card({ title: 'Contratos e renovações', subtitle: contracts.length > upcoming.length ? `Os ${upcoming.length} próximos de ${contracts.length} contratos vigentes.` : null, actions: [linkButton('Contratos', ctx.href('/finance/contracts.html'), { variant: 'ghost', size: 'sm', iconName: 'arrowRight' })],
    // Primeiro valor (§35.10): contrato que a empresa já tem entra sem concorrência.
    body: upcoming.length ? contractList : emptyState({ title: 'Nenhum contrato vigente', text: 'Registre um contrato que a empresa já tem ou feche uma concorrência: vencimento, aviso prévio e renovação passam a ser acompanhados aqui.', compact: true,
      action: ctx.can('create_rfq') ? linkButton('Registrar contrato existente', ctx.href('/finance/contracts.html?acao=registrar-contrato'), { size: 'sm', iconName: 'plus' }) : null }) });

  // Tarefas com conclusão rápida. O que já está em "Precisa de você" não se repete aqui.
  const listed = new Set(items.flatMap((item) => [item.taskId, ...(item.covers ?? [])]).filter(Boolean));
  const openTasks = (data.tasks || []).filter((task) => !listed.has(task.id));
  const tasks = openTasks.slice(0, PANE_ROWS);
  const taskList = el('ul', { class: 'mini-list', role: 'list' });
  // Mesma regra do banco (fin_task_edit): leitor acompanha, não conclui.
  const canEdit = TASK_EDITORS.includes(ctx.viewer?.role);
  for (const task of tasks) {
    const days = daysUntil(task.due_on);
    const source = taskSource(task, ctx.viewer?.role, (data.contracts || []).find((row) => row.id === task.related_id), ctx.viewer?.id);
    const check = canEdit && !resolvesElsewhere(task) ? el('input', { type: 'checkbox', 'aria-label': `Concluir: ${task.title}` }) : null;
    check?.addEventListener('change', async () => {
      check.disabled = true;
      row.setAttribute('aria-busy', 'true');
      try {
        await ctx.send('tasks', { organization_id: ctx.organization.id, task_id: task.id, status: 'done' }, 'PATCH');
        // Desde #206 o 200 confirma a linha gravada; sem alteração a API devolve 404 (tratado abaixo).
        row.classList.add('done');
        toast('Tarefa concluída.');
      } catch (error) {
        check.checked = false; check.disabled = false;
        toast(taskChangeError(error), 'error');
      } finally { row.removeAttribute('aria-busy'); }
    });
    const row = el('li', { class: 'mini-row task-row' }, [check || el('span', { class: 'mini-icon tone-neutral' }, icon('tasks', { size: 14 })), el('div', { class: 'mini-main' }, [
      source ? el('a', { class: 'mini-title stretched', href: ctx.href(source.href), text: task.title }) : el('span', { class: 'mini-title', text: task.title }),
      el('span', { class: 'mini-meta', text: [source?.label, taskOwnerText(ctx, task), task.due_on ? `prazo ${formatDate(task.due_on, { withYear: 'auto' })}` : 'sem prazo'].filter(Boolean).join(' · ') })
    ]), el('span', { class: `mini-side${days !== null && days < 0 ? ' danger' : ''}`, text: days === null ? '' : relativeDays(task.due_on) })]);
    taskList.append(row);
  }
  const tasksCard = () => card({ title: listed.size ? 'Outras tarefas' : 'Tarefas', subtitle: openTasks.length > tasks.length ? `As ${tasks.length} mais próximas entre ${openTasks.length} da equipe${(data.tasks || []).length >= 100 ? ', das 100 carregadas' : ''}.` : null, actions: [linkButton('Radar de prazos', ctx.href('/finance/tasks.html#deadline-radar'), { variant: 'ghost', size: 'sm', iconName: 'calendar' }), linkButton('Todas', ctx.href('/finance/tasks.html'), { variant: 'ghost', size: 'sm', iconName: 'arrowRight' })],
    body: tasks.length ? taskList : emptyState({ title: listed.size ? 'Nenhuma outra tarefa aberta' : 'Nenhuma tarefa aberta', text: listed.size ? 'As tarefas com prazo próximo estão em "Precisa de você".' : undefined, compact: true, iconName: 'checkCircle' }) });

  // Aguardando outras pessoas: aprovações na vez de outro aprovador e convites
  // sem resposta. É espera, não tarefa de quem lê; cada linha diz de quem.
  const rfqById = new Map(rfqs.map((rfq) => [rfq.id, rfq]));
  const waitingApprovals = approvals.filter((request) => request.status === 'pending' && !request.stale && !isViewerTurn(request, ctx.viewer?.id) && rfqById.has(request.rfq_id))
    .map((request) => {
      const step = currentStep(request);
      return { title: rfqById.get(request.rfq_id).title, href: `/finance/approvals.html#request-${request.id}`, icon: 'checkCircle',
        detail: `Aprovação · ${step?.approver_id ? `com ${memberName(ctx.members, step.approver_id)}` : 'aprovador da etapa não informado'} · ${approvalSummaryLine(request)}${request.requested_at ? ` · pedida ${timeAgo(request.requested_at)}` : ''}${requestValidityTag(request, rfqById.get(request.rfq_id)) ? ` · ${requestValidityTag(request, rfqById.get(request.rfq_id))}` : ''}` };
    });
  const waitingInstitutions = (S ? S.waitingOnInstitutions(rfqs, todayIso()) : []).map((row) => ({ ...row, icon: 'send' }));
  const waiting = [...waitingApprovals, ...waitingInstitutions];
  const waitingCard = () => card({ title: 'Aguardando outras pessoas', id: 'aguardando-terceiros', subtitle: 'Aprovações na vez de outro aprovador e convites ainda sem resposta.',
    body: [el('ul', { class: 'mini-list', role: 'list' }, waiting.slice(0, PANE_ROWS).map((row) => el('li', { class: 'mini-row', dataset: { waiting: row.icon === 'send' ? 'institution' : 'approval' } }, [
      el('span', { class: 'mini-icon tone-neutral' }, icon(row.icon, { size: 14 })),
      el('div', { class: 'mini-main' }, [el('a', { class: 'mini-title stretched', ...linkAttrs(ctx, row.href), text: row.title }), el('span', { class: 'mini-meta', text: row.detail })])
    ]))), waiting.length > PANE_ROWS ? mutedText(`Mais ${plural(waiting.length - PANE_ROWS, 'item', 'itens')} em Aprovações e Solicitações.`) : null].filter(Boolean) });

  // Atividade recente da organização.
  const feed = el('ol', { class: 'activity compact' }, el('li', { class: 'muted', text: 'Carregando…' }));
  // Histórico é nível 4: só é buscado quando a pessoa abre a seção.
  const loadFeed = () => ctx.api(`events?organization_id=${ctx.orgId}`).then(({ rows }) => {
    feed.replaceChildren();
    // Contexto legível do objeto: título da solicitação ou instituição do contrato.
    const titles = new Map([...rfqs.map((rfq) => [rfq.id, rfq.title]), ...rfqs.flatMap((rfq) => (rfq.proposals || []).map((row) => [row.id, `${row.provider_name} · ${rfq.title}`])), ...(data.contracts || []).map((contract) => [contract.id, contract.provider_name || contract.title])]);
    // Eventos iguais em sequência (ex.: várias regras versionadas) viram uma linha com contagem.
    const groups = [];
    for (const row of rows || []) {
      const last = groups.at(-1);
      if (last && last.row.event_type === row.event_type && last.row.entity_id === row.entity_id) last.count += 1;
      else groups.push({ row, count: 1 });
    }
    for (const { row, count } of groups.slice(0, 6)) {
      const label = eventTitle(row.event_type);
      // metadata.provider só é nome de instituição em eventos de proposta/convite;
      // em extração é o extrator técnico e nunca aparece na tela.
      const providerEvent = /^(proposal_|provider_invited|invite_accepted)/.test(row.event_type);
      const context = (providerEvent && row.metadata?.provider) || titles.get(row.entity_id) || '';
      feed.append(el('li', { class: 'activity-item' }, [el('span', { class: 'activity-dot', 'aria-hidden': 'true' }), el('span', { class: 'activity-text' }, [
        textStrong(label), count > 1 ? ` (${count})` : '', context ? ` · ${context}` : '']), el('time', { class: 'activity-time', datetime: row.happened_at, text: timeAgo(row.happened_at) })]));
    }
    if (!feed.children.length) feed.append(el('li', { class: 'muted', text: 'Sem atividade recente.' }));
  }).catch(() => feed.replaceChildren(el('li', { class: 'muted', text: 'Atividade indisponível no momento.' })));
  const activity = el('details', { class: 'card card-disclosure activity-disclosure', id: 'atividade' }, [
    disclosureHead('Atividade recente da empresa', ''), feed]);
  let feedLoaded = false;
  activity.addEventListener('toggle', () => { if (activity.open && !feedLoaded) { feedLoaded = true; loadFeed(); } });

  // Caixa de trabalho canônica (work-intelligence): só com servidor real; o
  // sandbox legado não simula essa API e não ganha capability nova.
  // Carregada sob demanda (orçamento de JS da jornada): o módulo só baixa ao
  // abrir; quem deixou aberta da última vez a reencontra aberta (preferência local).
  const legacy = __ARANDU_DEMO__ && ctx.mode === 'demo';
  const workCard = legacy ? null : lazyWorkQueue(ctx);
  // Acompanhamento em abas: a contagem de cada frente fica à vista e só a que a pessoa abre ocupa a tela.
  // Trabalho antes de indicador (guideline §35.8): processos, renovações e tarefas primeiro. Consolidado e
  // inteligência de valor só são lidos do servidor, e o módulo de valor só é baixado, quando a aba abre.
  const follow = tabs([
    { id: 'concorrencias', label: 'Concorrências', count: inFlight.length || null, render: pipelineCard },
    { id: 'renovacoes', label: 'Contratos', count: contracts.length || null, render: contractsCard },
    { id: 'tarefas', label: listed.size ? 'Outras tarefas' : 'Tarefas', count: openTasks.length || null, render: tasksCard },
    waiting.length ? { id: 'aguardando', label: 'Aguardando outros', count: waiting.length, render: waitingCard } : null,
    entities.rows.length ? { id: 'entidades', label: 'Por entidade', render: () => entitySummaryCard(ctx) } : null,
    legacy ? null : { id: 'valor', label: 'Valor', render: () => import('./executive.js').then((m) => m.executiveSection(ctx, entities)) }
  ].filter(Boolean), { label: 'Acompanhamento', initial: inFlight.length || !contracts.length ? 'concorrencias' : 'renovacoes' });
  root.append(attention, follow.node, el('div', { class: 'disclosure-group' }, [workCard, goalsCard(ctx), activity].filter(Boolean)));
  if (showFirstValue(ctx.data)) root.prepend(firstUse(ctx));
  return root;
}

const WORK_OPEN_KEY = 'arandu:caixa-de-trabalho:aberta';
function lazyWorkQueue(ctx) {
  const slot = el('div', { class: 'card-body' }, el('p', { class: 'muted small', text: 'Tarefas, aprovações, demandas e contratos que pedem ação, lidos do servidor.' }));
  const box = el('details', { class: 'card card-disclosure work-queue-toggle', id: 'caixa-de-trabalho-toggle' }, [
    disclosureHead('Caixa de trabalho', 'Tarefas, aprovações e contratos, por seção'), slot]);
  let loaded = false;
  const load = () => {
    if (loaded) return;
    loaded = true;
    slot.replaceChildren(el('p', { class: 'muted small', role: 'status', text: 'Carregando caixa de trabalho…' }));
    import('./work-queue.js').then((m) => slot.replaceWith(m.workQueue(ctx)))
      .catch((error) => { loaded = false; slot.replaceChildren(el('p', { class: 'muted small', role: 'alert', text: `Não foi possível carregar a caixa de trabalho. ${error?.message || ''}` })); });
  };
  box.addEventListener('toggle', () => {
    try { localStorage.setItem(WORK_OPEN_KEY, box.open ? '1' : '0'); } catch { /* preferência opcional */ }
    if (box.open) load();
  });
  let remembered = false;
  try { remembered = localStorage.getItem(WORK_OPEN_KEY) === '1'; } catch { /* sem storage: fechada */ }
  if (remembered || location.hash === '#caixa-de-trabalho') { box.open = true; load(); }
  return box;
}

// Primeiro valor permanente: o mesmo painel por objetivo dos primeiros passos,
// depois que a empresa começou, recolhido e carregado só ao abrir. Não é
// outro onboarding: os passos e o estado vêm da mesma fonte (first-value.mjs).
const GOALS_OPEN_KEY = 'arandu:objetivos:aberto';
function goalsCard(ctx) {
  if (showFirstValue(ctx.data) || !ctx.can('create_rfq')) return null;
  const slot = el('div', { class: 'card-body' }, el('p', { class: 'muted small', text: 'Registrar outro contrato, acompanhar relacionamentos ou preparar a próxima negociação, a partir do que já está registrado.' }));
  const box = el('details', { class: 'card card-disclosure goals-toggle', id: 'objetivos' }, [
    disclosureHead('Objetivos', 'O que já está registrado e o próximo passo'), slot]);
  let loaded = false;
  const load = () => {
    if (loaded) return;
    loaded = true;
    import('./first-value.js').then((m) => slot.replaceChildren(m.firstValuePanel(ctx)))
      .catch(() => { loaded = false; slot.replaceChildren(el('p', { class: 'muted small', role: 'alert', text: 'Não foi possível carregar os objetivos. Feche e abra de novo para tentar outra vez.' })); });
  };
  box.addEventListener('toggle', () => {
    try { localStorage.setItem(GOALS_OPEN_KEY, box.open ? '1' : '0'); } catch { /* preferência opcional */ }
    if (box.open) load();
  });
  let remembered = false;
  try { remembered = localStorage.getItem(GOALS_OPEN_KEY) === '1'; } catch { /* sem storage: fechado */ }
  if (remembered || location.hash === '#objetivos') { box.open = true; load(); }
  return box;
}

function firstUse(ctx) {
  // Os passos são de gestão (o servidor recusa a quem só lê). Quem
  // acompanha não recebe uma lista de ações impossíveis: lê quem faz e onde
  // acompanhar o que já existe.
  if (!ctx.can('edit_profile')) {
    const known = [['Contratos registrados', (ctx.data.contracts || []).length, '/finance/contracts.html'], ['Instituições cadastradas', (ctx.data.providers || []).length, '/finance/providers.html']];
    return card({ title: 'Primeiros passos', id: 'buyer-onboarding', subtitle: 'A empresa ainda não abriu nenhuma solicitação no Arandu.', body: [
      el('p', { class: 'prose', text: 'Cadastrar instituições, registrar contratos existentes e abrir solicitações fica com administradores e gestores financeiros. Sua conta acompanha o que eles registram e responde ao que for atribuído a você.' }),
      el('ul', { class: 'onboarding' }, known.map(([title, count, path]) => el('li', { class: 'onboarding-step' }, [el('span', { class: 'onboarding-mark' }, icon('eye', { size: 14 })),
        el('span', {}, [el('a', { href: ctx.href(path), text: title }), el('span', { class: 'muted', text: count ? ` — ${count} na lista carregada` : ' — nenhum ainda' })])])))
    ] });
  }
  // Painel por objetivo carregado sob demanda: só empresas sem solicitação o veem.
  const slot = card({ title: 'Primeiros passos', id: 'buyer-onboarding', subtitle: ctx.can('create_rfq') ? 'Escolha o que quer conseguir primeiro; o Arandu mostra o que já está registrado e o próximo passo.' : 'O que já está registrado sobre a dívida da empresa e o próximo passo.',
    body: el('p', { class: 'muted small', role: 'status', text: 'Carregando os primeiros passos…' }) });
  import('./first-value.js').then((m) => slot.querySelector('.card-body')?.replaceChildren(m.firstValuePanel(ctx)))
    .catch(() => slot.querySelector('.card-body')?.replaceChildren(el('p', { class: 'muted small', role: 'alert', text: 'Não foi possível carregar os primeiros passos. Use "Começar" no topo para escolher o que fazer.' })));
  return slot;
}

export { money, person, button, greeting };

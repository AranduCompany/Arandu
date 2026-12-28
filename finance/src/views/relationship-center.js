// Central de Relacionamentos 2.0: fila de trabalho por instituição.
// Deriva só dos registros já carregados (contratos, solicitações, tarefas);
// nenhum armazenamento, cálculo financeiro ou ranking novo. Cada item diz a
// situação, quem pode agir, de onde vem a informação e para onde seguir.

import { linkAttrs } from '../../../lib/finance/record-links.mjs';
import { groupPlanTasks, taskOwnerId, taskSource } from '../../../lib/finance/task-source.mjs';
import { el, icon, formatDate, relativeDays, plural, productLabel, renewalStage, RFQ_STATUS, textSpan, todayIso } from '../core.js';
import { button, emptyState, mutedText, tag } from '../ui.js';
import { CONTRACT_CATEGORIES } from '../../../lib/finance/contract-terms.mjs';
import { CLOSE_CONTRACT, debtClosed, debtClosedText, endingsUnread } from '../../../lib/finance/settled-contracts.mjs';
import { unreadNote } from './shared/unread-note.js';
import { replacedStep } from '../../../lib/finance/contract-successor.mjs';
import { negotiationNextStep, offersOf } from '../../../lib/finance/negotiation-next-step.mjs';
import { TASK_EDITORS } from './shared/tasks.js';
import { canRole } from '../../../lib/finance/permissions.mjs';
import { entityName } from './entities.js';
import { canRenegotiate, renegotiationButton } from './shared/renegotiation.js';

// Limites do resumo (`overview`): atingir um deles significa que pode haver mais registros.
export const OVERVIEW_LIMITS = Object.freeze({ contracts: 200, tasks: 100, rfqs: 200, providers: 200 });

const LIVE_RFQ = ['open', 'collecting', 'comparing'];
const LIVE_CONTRACT = ['active', 'renewing'];
export const SITUATIONS = Object.freeze({
  expired: { label: 'Vigência terminou', tone: 'danger', rank: 0 },
  debt_closed: { label: 'Dívida encerrada, contrato vigente', tone: 'warning', rank: 1 },
  replaced_due: { label: 'Substituto contratado, falta um passo', tone: 'warning', rank: 1 },
  replaced: { label: 'Substituto contratado', tone: 'info', rank: 3 },
  past_notice: { label: 'Aviso prévio registrado já passou', tone: 'danger', rank: 1 },
  task_overdue: { label: 'Tarefa vencida', tone: 'danger', rank: 1 },
  window: { label: 'Janela de renovação aberta', tone: 'warning', rank: 2 },
  renewing: { label: 'Renovação em andamento', tone: 'info', rank: 3 },
  negotiation: { label: 'Negociação em andamento', tone: 'info', rank: 3 },
  proposals_waiting: { label: 'Propostas aguardando análise', tone: 'warning', rank: 2 },
  approval_running: { label: 'Aprovação em andamento', tone: 'info', rank: 3 },
  task: { label: 'Tarefa aberta', tone: 'neutral', rank: 4 },
  no_end: { label: 'Término não informado', tone: 'warning', rank: 5 },
  no_notice: { label: 'Aviso prévio não informado', tone: 'warning', rank: 5 },
  // Radar: saídas do Opportunity Engine (regra da empresa + fato + fonte).
  signal_overdue: { label: 'Sinal com prazo vencido', tone: 'danger', rank: 1 },
  signal_review: { label: 'Sinal em revisão', tone: 'info', rank: 3 },
  signal: { label: 'Sinal da regra da empresa', tone: 'warning', rank: 2 }
});
// Link vindo da API só vira âncora se for caminho interno do produto
// (nunca javascript:, data: ou outro domínio).
export const internalPath = (value) => (typeof value === 'string' && /^\/(finance|provider)\/[\w./?=&%#-]*$/.test(value) && !value.includes('//') ? value : null);
/** Situações em que o contrato já está na fila por causa da renovação. */
const RENEWING = ['window', 'past_notice', 'renewing', 'expired', 'debt_closed', 'replaced', 'replaced_due'];
const RADAR_STATUSES = ['open', 'acknowledged', 'under_review'];

/**
 * Converte linhas já apresentadas pelo servidor (`opportunities`) em itens da
 * fila. Não recalcula nada: título, motivo, prazo, ação e estado vêm prontos.
 */
export function radarWorkItems(rows = [], { providerId = null, providerName = null, providers = [] } = {}) {
  return rows.map(({ id, note = null, cells = [], status, context = null }) => {
    const [type, why, deadline, action, state] = cells;
    const pid = context?.provider_id || providerId;
    const overdue = context ? context.overdue : String(deadline || '').includes('(vencido)');
    const reviewing = (context?.status || status) === 'under_review';
    return { id: `o-${id}`, type: context?.opportunity_type ?? null, situation: overdue ? 'signal_overdue' : reviewing ? 'signal_review' : 'signal',
      providerId: pid, providerIds: pid ? [pid] : null, providerName: (pid && providers.find((row) => row.id === pid)?.name) || (pid === providerId ? providerName : null),
      // Com `context` a entidade é a da fonte (null = grupo); sem ele, desconhecida.
      entityId: context ? context.legal_entity_id : null, entityUnknown: !context, signalNoProvider: Boolean(context) && !pid, category: null, title: type || 'Sinal registrado',
      detail: `${note ? `${note}. ` : ''}${why || 'Fato registrado pela regra.'}${deadline && deadline !== '—' ? ` Prazo: ${deadline}.` : ' Sem prazo registrado.'}`,
      due: context?.deadline || null, who: null, role: 'sinal', actor: 'manage', href: `/finance/opportunities.html?id=${encodeURIComponent(id)}`, cta: action ? `Ver sinal: ${action.toLowerCase()}` : 'Ver sinal',
      sourceHref: internalPath(context?.source_href), linkedRfqHref: context?.linked_rfq_id ? `/finance/rfq.html?id=${encodeURIComponent(context.linked_rfq_id)}` : null,
      source: `Regra de oportunidade configurada pela sua empresa · estado: ${state || 'não informado'}. Ação possível é sugestão para uma pessoa avaliar, não decisão.` };
  });
}
const categoryLabel = (key) => CONTRACT_CATEGORIES[key] || (key ? productLabel(key) : 'Categoria não informada');

/**
 * O sinal que cita o mesmo registro que uma tarefa já leva a resolver (o mesmo período, a mesma implantação), ou a renovação
 * de um contrato que já está na fila por ela, vira um caminho dentro do item: ele diz com quem está e até quando. Os outros
 * sinais seguem como itens próprios.
 */
export function withSignals(items, signals) {
  const tasks = new Map(items.filter((item) => item.role === 'tarefa').map((item) => [item.href.split('&')[0], item]));
  const renewing = new Map(items.filter((item) => item.contractId && RENEWING.includes(item.situation)).map((item) => [item.href, item]));
  const merged = new Map();
  const rest = signals.filter((signal) => {
    const same = signal.type === 'contract_renewal' ? renewing.get(signal.sourceHref) : tasks.get(signal.sourceHref);
    if (same && !merged.has(same.id)) merged.set(same.id, signal.href);
    return !same;
  });
  return [...items.map((item) => (merged.has(item.id) ? { ...item, signalHref: merged.get(item.id) } : item)), ...rest];
}

/** Itens de trabalho, do mais urgente ao menos; ausência nunca vira "em dia". */
export function relationshipWorkItems({ contracts = [], rfqs = [], tasks = [], members = [], viewerId = null, role = null }) {
  const items = [], decides = !role || canRole(role, 'create_rfq');
  const contractsById = new Map(contracts.map((row) => [row.id, row]));
  // Pessoa fora da lista atual de membros não vira "Membro": a ausência é dita.
  const owner = (id) => {
    if (!id) return null;
    const member = members.find((row) => row.user_id === id);
    const name = member ? member.display_name || 'Membro da equipe' : 'pessoa sem acesso atual à organização';
    return id === viewerId ? `${name} (você)` : name;
  };
  for (const contract of contracts) {
    if (!LIVE_CONTRACT.includes(contract.status) || !contract.provider_id) continue;
    const name = contract.title || categoryLabel(contract.product);
    const base = { contractId: contract.id, contractStatus: contract.status, providerId: contract.provider_id, providerName: contract.provider_name, entityId: contract.legal_entity_id || null, category: contract.product || null,
      who: owner(contract.owner_id), role: 'contrato', actor: 'manage', href: `/finance/contracts.html?abrir=contrato#contract-${contract.id}`, cta: 'Abrir contrato',
      source: `Contrato ${contract.origin === 'imported' ? 'registrado pela empresa (carteira existente)' : 'registrado a partir de decisão no Arandu'}${contract.current_version ? ` · termos v${contract.current_version}` : ' · termos não estruturados'}` };
    if (debtClosed(contract)) { items.push({ ...base, id: `c-${contract.id}`, situation: 'debt_closed', title: name, detail: debtClosedText(contract.debt_closed), due: contract.ends_on || null, cta: decides ? CLOSE_CONTRACT : base.cta }); continue; }
    const swap = replacedStep(contract, todayIso());
    if (swap) { items.push({ ...base, id: `c-${contract.id}`, situation: swap.tone === 'info' ? 'replaced' : 'replaced_due', title: name, detail: swap.text, due: swap.kind === 'notice' ? swap.deadline : contract.ends_on || null }); continue; }
    if (!contract.ends_on) { items.push({ ...base, id: `c-${contract.id}`, situation: 'no_end', title: name, detail: 'Sem data de término o Arandu não acompanha renovação nem aviso prévio.', due: null }); continue; }
    // Sem aviso prévio registrado, renewalStage presumiria 0 dias: a data-limite
    // é desconhecida e o item diz isso em vez de afirmar um prazo.
    if (!renewalStage(contract).noticeKnown) {
      const ended = renewalStage(contract).stage === 'expired';
      items.push({ ...base, id: `c-${contract.id}`, situation: ended ? 'expired' : 'no_notice', title: name, due: ended ? contract.ends_on : null,
        detail: ended ? `Término em ${formatDate(contract.ends_on)}; ainda registrado como vigente. Abra o contrato para encerrá-lo ou registrar a renovação.`
          : `Término em ${formatDate(contract.ends_on)}. Aviso prévio não registrado: a data-limite para avisar a não renovação é desconhecida. Confira no documento e registre um aditivo.` });
      continue;
    }
    const stage = renewalStage(contract);
    const notice = `aviso prévio de ${contract.renewal_notice_days} dias registrado no cadastro; confira no documento`;
    const situation = stage.stage === 'expired' ? 'expired' : stage.stage === 'past_notice' ? 'past_notice' : contract.status === 'renewing' ? 'renewing' : stage.stage === 'window' ? 'window' : null;
    if (!situation) continue;
    const detail = {
      expired: `Término em ${formatDate(contract.ends_on)}; ainda registrado como vigente. Abra o contrato para encerrá-lo ou registrar a renovação.`,
      past_notice: `Marco de aviso em ${formatDate(stage.deadline)} (${notice}). Término em ${formatDate(contract.ends_on)}.`,
      renewing: `Contrato em renovação; término em ${formatDate(contract.ends_on)}. Compare as propostas antes do marco de aviso (${formatDate(stage.deadline)}).`,
      window: `Decidir até ${formatDate(stage.deadline)} (${relativeDays(stage.deadline)}), ${notice}. Término em ${formatDate(contract.ends_on)}.`
    }[situation];
    items.push({ ...base, id: `c-${contract.id}`, situation, title: name, detail, due: situation === 'expired' ? contract.ends_on : stage.deadline,
      cta: decides && ['window', 'past_notice'].includes(situation) ? 'Decidir renovação no contrato' : base.cta });
  }
  for (const rfq of rfqs) {
    if (!LIVE_RFQ.includes(rfq.status)) continue;
    // Uma negociação, um item: as instituições convidadas vão juntas (o filtro por
    // instituição continua casando cada uma). Repetir por convite enchia a fila.
    const invited = (rfq.invites || []).filter((row) => !['revoked', 'expired'].includes(row.status));
    const names = invited.map((row) => row.provider_name).filter(Boolean);
    const collecting = ['open', 'collecting'].includes(rfq.status);
    const accepted = invited.filter((row) => row.status === 'accepted').length;
    // Proposta recebida e coleta encerrada, ou só propostas de outro canal e ninguém a esperar: o trabalho é da empresa (comparar e decidir).
    // O servidor só manda proposta enviada e não retirada (loadProposalsWithTerms). Com aprovação pedida, a vez é de quem aprova.
    const submitted = offersOf(rfq).received, choose = rfq.status === 'comparing' || (submitted > 0 && (rfq.pending_approval || negotiationNextStep(rfq, todayIso()).code === 'decide'));
    const approval = choose && Boolean(rfq.pending_approval), waiting = choose && !approval && submitted > 0;
    items.push({ id: `r-${rfq.id}`, situation: approval ? 'approval_running' : waiting ? 'proposals_waiting' : 'negotiation', providerId: invited[0]?.provider_id || null, providerIds: invited.map((row) => row.provider_id),
      providerName: names.length ? names.join(', ') : null, entityId: rfq.legal_entity_id || null, category: rfq.product || null, title: rfq.title || 'Solicitação',
      detail: `${RFQ_STATUS[rfq.status]?.label || 'Em andamento'}${!rfq.response_deadline ? ' · sem prazo de resposta' : collecting ? ` · prazo de resposta ${formatDate(rfq.response_deadline)}` : ` · coleta encerrada (prazo era ${formatDate(rfq.response_deadline)})`}${invited.length ? '' : ' · nenhuma instituição convidada ainda'}.`,
      due: collecting ? rfq.response_deadline || null : null, who: rfq.owner_id ? owner(rfq.owner_id) : rfq.owner_name || null, role: 'negociação', actor: 'manage', href: `/finance/rfq.html?id=${rfq.id}${approval ? '#aprovacoes' : waiting ? '#comparacao' : ''}`, cta: approval ? 'Acompanhar aprovação' : waiting ? `Comparar ${submitted} ${submitted === 1 ? 'proposta' : 'propostas'}` : 'Abrir negociação',
      source: `Solicitação revisão ${rfq.revision || 1}${invited.length ? ` · ${invited.length} ${invited.length === 1 ? 'instituição convidada' : 'instituições convidadas'}, ${accepted} com convite aceito` : ''}` });
  }
  const renewing = new Set(items.filter((item) => RENEWING.includes(item.situation)).map((item) => item.contractId));
  for (const { task, plan } of groupPlanTasks(tasks)) {
    if (task.related_type !== 'contract') continue;
    const contract = contractsById.get(task.related_id);
    // O contrato já está na fila pela renovação: a tarefa dele só entra se estiver com outra pessoa.
    if (task.source?.kind === 'renewal' && renewing.has(task.source.id) && (!task.assignee_id || task.assignee_id === contract?.owner_id)) continue;
    // Tarefa de contrato fora do recorte carregado: aparece (sem inventar instituição) em vez de sumir.
    if (contract && !contract.provider_id) continue;
    const due = plan ? plan.due_on : task.due_on, record = plan || taskSource(task, role, contract, viewerId);
    const overdue = due && due < todayIso();
    items.push({ id: `t-${task.id}`, situation: overdue ? 'task_overdue' : 'task', providerId: contract?.provider_id || null, providerName: contract?.provider_name || null, entityId: contract?.legal_entity_id ?? null, entityUnknown: !contract,
      category: contract?.product || null, title: plan ? plan.title : task.title, detail: `${plan ? `O próximo é ${plan.next}. ` : ''}${due ? `Prazo ${formatDate(due)} (${relativeDays(due)}).` : 'Sem prazo definido (não é atraso).'}`,
      due: due || null, who: owner(taskOwnerId(task)), role: 'tarefa', actor: 'task', href: record?.href || `/finance/tasks.html#task-${task.id}`, cta: record?.label || 'Abrir tarefa',
      contractHref: `/finance/contracts.html?abrir=contrato#contract-${task.related_id}`,
      source: contract ? `Tarefa ligada ao contrato ${contract.title || categoryLabel(contract.product)}` : 'Tarefa ligada a um contrato fora dos contratos carregados nesta tela' });
  }
  return items.sort(order);
}
const order = (a, b) => SITUATIONS[a.situation].rank - SITUATIONS[b.situation].rank || (a.due || '9999-12-31').localeCompare(b.due || '9999-12-31');

/** Fila de trabalho com filtros por instituição, entidade, condição e situação. */
export function relationshipWorkQueue(ctx, { entities, onOpenProvider = null, importButton = null }) {
  const contracts = ctx.data.contracts || [];
  const base = relationshipWorkItems({ contracts, rfqs: ctx.data.rfqs || [], tasks: ctx.data.tasks || [], members: ctx.members || [], viewerId: ctx.viewer?.id || null, role: ctx.viewer?.role });
  let items = base;
  // Radar: sinais vivos do Opportunity Engine, buscados por estado (e por
  // instituição quando o filtro está ativo, porque a linha apresentada não traz o provedor).
  const radarNote = el('p', { class: 'rel-note', id: 'rel-radar-note', role: 'status' });
  let radarSeq = 0;
  const loadRadar = async () => {
    const seq = ++radarSeq;
    const providerId = byProvider.value || null;
    const providerName = providerId ? (ctx.data.providers || []).find((row) => row.id === providerId)?.name || null : null;
    radarNote.textContent = 'Carregando sinais das regras da empresa…';
    try {
      const pages = await Promise.all(RADAR_STATUSES.map((status) => ctx.api(`opportunities?${new URLSearchParams({ organization_id: ctx.organization.id, status, limit: '25', ...(providerId ? { provider_id: providerId } : {}) })}`)
        .then((page) => ({ status, page }))));
      if (seq !== radarSeq) return;
      const rows = pages.flatMap(({ status, page }) => (page.rows || []).map((row) => ({ ...row, status })));
      const more = pages.some(({ page }) => page.next);
      items = withSignals(base, radarWorkItems(rows, { providerId, providerName, providers: ctx.data.providers || [] })).sort(order);
      radarNote.textContent = rows.length
        ? `${plural(rows.length, 'sinal ativo', 'sinais ativos')} das regras da empresa${providerName ? ` ligados a ${providerName}` : ''}${more ? ' (há mais em Oportunidades)' : ''}.`
        : `Nenhum sinal ativo das regras da empresa${providerName ? ` ligado a ${providerName}` : ''}. Sem regra ativa nada dispara.`;
    } catch {
      if (seq !== radarSeq) return;
      items = base;
      radarNote.textContent = 'Sinais das regras da empresa indisponíveis agora; a fila mostra contratos, negociações e tarefas. Tente de novo pela página Oportunidades.';
    }
    draw();
  };
  const capped = Object.entries(OVERVIEW_LIMITS).filter(([key, limit]) => (ctx.data[key] || []).length >= limit).map(([key]) => ({ contracts: 'contratos', tasks: 'tarefas abertas', rfqs: 'solicitações', providers: 'instituições' })[key]);
  const providers = ctx.data.providers || [];
  const withContract = new Set(contracts.filter((row) => LIVE_CONTRACT.includes(row.status)).map((row) => row.provider_id));
  const select = (label, options) => {
    const node = el('select', { 'aria-label': label }, [el('option', { value: '', text: `${label}: todas` }), ...options.map(([value, text]) => el('option', { value, text }))]);
    return node;
  };
  const byProvider = select('Instituição', providers.map((row) => [row.id, row.name]));
  const byEntity = entities?.rows?.length ? select('Entidade', [['__group__', 'Grupo (sem entidade)'], ...entities.rows.map((row) => [row.id, entityName(entities, row.id)])]) : null;
  const categories = [...new Set(items.map((item) => item.category).filter(Boolean))];
  const byCategory = categories.length > 1 ? select('Condição', categories.map((key) => [key, categoryLabel(key)])) : null;
  const bySituation = select('Situação', Object.entries(SITUATIONS).filter(([key]) => items.some((item) => item.situation === key) || (key.startsWith('signal') && ctx.can('create_rfq'))).map(([key, meta]) => [key, meta.label]));
  const status = el('p', { class: 'rel-note', role: 'status', 'aria-live': 'polite' });
  const list = el('ol', { class: 'rel-queue', 'aria-label': 'Fila de próximas ações' });
  const more = button('Mostrar todos', { size: 'sm', variant: 'ghost' });
  let expanded = false;
  const LIMIT = 6;
  const draw = () => {
    const visible = items.filter((item) => (!byProvider.value || (item.providerIds || [item.providerId]).includes(byProvider.value))
      && (!byEntity?.value || (item.entityUnknown ? false : byEntity.value === '__group__' ? !item.entityId : item.entityId === byEntity.value || entities.byId?.get(item.entityId)?.parent_id === byEntity.value))
      && (!byCategory?.value || item.category === byCategory.value) && (!bySituation.value || item.situation === bySituation.value));
    const urgent = visible.filter((item) => SITUATIONS[item.situation].tone === 'danger').length;
    const scope = capped.length ? ' nos registros carregados' : '';
    status.textContent = visible.length ? `${plural(visible.length, 'item pede atenção', 'itens pedem atenção')}${scope}${urgent ? `, ${urgent} com prazo vencido` : ''}.` : '';
    // Redesenho (ex.: sinais do Radar chegando depois) não pode tirar o foco de quem navega por teclado.
    const active = list.contains(document.activeElement) ? document.activeElement : null;
    const owner = active?.closest('[data-key]');
    const focus = owner ? { key: owner.dataset.key, index: [...owner.querySelectorAll('a,button')].indexOf(active) } : null;
    list.replaceChildren(...visible.slice(0, expanded ? visible.length : LIMIT).map((item) => queueItem(ctx, item, onOpenProvider, entities)));
    if (focus) [...list.querySelectorAll('[data-key]')].find((node) => node.dataset.key === focus.key)?.querySelectorAll('a,button')[focus.index]?.focus({ preventScroll: true });
    if (!visible.length) list.replaceChildren(el('li', { class: 'rel-queue-empty' }, emptyState({ compact: true, iconName: 'checkCircle', title: 'Nada pendente neste filtro',
      text: capped.length ? 'Nada pendente entre os registros carregados, mas o resumo atingiu o limite de leitura: pode haver pendências fora dele. Abra Contratos ou Tarefas para consultar a lista completa.' : 'Nenhum contrato vencido, em janela de renovação, sem término, negociação ou tarefa aberta nos registros carregados. Isso não cobre contratos que ainda não foram registrados.' })));
    more.hidden = expanded || visible.length <= LIMIT;
  };
  more.addEventListener('click', () => { expanded = true; draw(); });
  for (const control of [byProvider, byEntity, byCategory, bySituation].filter(Boolean)) control.addEventListener('change', () => { expanded = false; draw(); });
  byProvider.addEventListener('change', () => { if (ctx.can('create_rfq')) loadRadar(); });
  draw();
  if (ctx.can('create_rfq')) loadRadar(); else radarNote.textContent = 'Sinais das regras da empresa são revisados por administração e gestão financeira.';
  const missing = providers.filter((row) => !withContract.has(row.id));
  return el('section', { class: 'card rel-center', id: 'relationship-center', 'aria-labelledby': 'rel-center-title' }, [
    el('div', { class: 'card-head' }, el('div', { class: 'card-head-text' }, [el('h2', { class: 'card-title', id: 'rel-center-title', text: 'O que pede ação nos relacionamentos' }),
      el('p', { class: 'card-subtitle', text: 'Contratos, renovações, negociações, tarefas e sinais. Primeiro o que venceu, depois o prazo mais próximo.' })])),
    el('div', { class: 'card-body stack' }, [
      el('div', { class: 'rel-filters' }, [byProvider, byEntity, byCategory, bySituation].filter(Boolean)),
      capped.length ? el('p', { class: 'callout callout-info compact', role: 'note', id: 'rel-center-scope' }, [icon('info', { size: 14 }), textSpan(`Recorte: o resumo lê até ${OVERVIEW_LIMITS.contracts} contratos, ${OVERVIEW_LIMITS.tasks} tarefas abertas e ${OVERVIEW_LIMITS.rfqs} solicitações, e chegou ao limite em ${capped.join(', ')}. A fila mostra só o que foi carregado; as listas de Contratos e Tarefas consultam o restante.`)]) : null,
      unreadNote(endingsUnread(ctx.data.contracts), 'endings-unread'),
      el('div', { class: 'rel-notes' }, [status, radarNote]), list, more,
      missing.length ? el('details', { class: 'rel-missing' }, [el('summary', { text: `${plural(missing.length, 'instituição sem contrato vigente registrado', 'instituições sem contrato vigente registrado')}` }),
        mutedText('Comece pelo que a empresa já tem: registre o contrato existente para acompanhar condições, prazo e renovação, mesmo que a instituição não use o Arandu.'),
        el('ul', { class: 'plain-list' }, missing.map((row) => el('li', { class: 'rel-missing-row' }, [textSpan(row.name), importButton ? importButton(row.id) : null].filter(Boolean))))]) : null
    ].filter(Boolean))
  ]);
}

const ACTORS = { manage: 'Pode agir: administração e gestão financeira', task: 'Pode agir: administração, gestão financeira e análise' };
const UNOWNED = { tarefa: 'Tarefa sem responsável', sinal: 'Revisor e histórico no detalhe do sinal' };
function queueItem(ctx, item, onOpenProvider, entities) {
  const meta = SITUATIONS[item.situation];
  const canAct = item.actor === 'task' ? TASK_EDITORS.includes(ctx.viewer?.role) : ctx.can('create_rfq');
  const entityText = !entities?.rows?.length || (item.role === 'sinal' && item.entityUnknown) ? null : item.entityUnknown ? 'Entidade não carregada' : entityName(entities, item.entityId);
  // Negociação com várias instituições não abre um relacionamento só.
  const provider = item.providerIds && item.providerIds.length > 1 ? null : (ctx.data.providers || []).find((row) => row.id === item.providerId);
  const name = item.providerName || provider?.name || (item.signalNoProvider ? 'Sem instituição vinculada na fonte' : item.role === 'sinal' ? 'Instituição no detalhe do sinal' : item.entityUnknown ? 'Instituição do contrato não carregada' : 'Sem instituição convidada');
  const line = [provider && onOpenProvider ? el('button', { type: 'button', class: 'row-open rel-item-provider', 'aria-label': `Relacionamento com ${provider.name}`, 'aria-haspopup': 'dialog', text: provider.name, onclick: () => onOpenProvider(provider) }) : el('span', { text: name }),
    entityText ? el('span', { text: ` · ${entityText}` }) : null, item.who ? el('span', { text: ` · ${item.who}` }) : null].filter(Boolean);
  const more = [item.contractHref ? ['Contrato', item.contractHref] : null, item.sourceHref ? ['Origem do sinal', item.sourceHref] : null, item.signalHref ? ['Sinal da regra da empresa', item.signalHref] : null, item.linkedRfqHref ? ['Negociação ligada', item.linkedRfqHref] : null].filter(Boolean);
  return el('li', { class: `rel-item tone-${meta.tone}`, dataset: { situation: item.situation, key: item.id } }, [
    el('div', { class: 'rel-item-main' }, [
      el('div', { class: 'rel-item-head' }, [el('h3', { class: 'rel-item-title', text: item.title }), tag(meta.label, meta.tone)]),
      el('p', { class: 'rel-item-detail', text: item.detail }),
      el('p', { class: 'rel-item-meta' }, [...line, ...more.flatMap(([label, href]) => [textSpan(' · '), el('a', { ...linkAttrs(ctx, href), text: label })])]),
      el('details', { class: 'rel-item-more' }, [el('summary', { text: item.who ? 'Origem e quem pode agir' : 'Responsável e origem' }),
        el('ul', { role: 'list' }, [
          el('li', { text: item.who ? `Responsável pela ${item.role === 'contrato' ? 'relação contratual' : item.role}: ${item.who}` : UNOWNED[item.role] ?? 'Responsável não informado no registro' }),
          el('li', { text: canAct ? 'Você pode agir neste item.' : `${ACTORS[item.actor]}; seu papel acompanha.` }),
          el('li', { text: `Origem: ${item.source}` })
        ])])
    ]),
    el('div', { class: 'rel-item-actions' }, [
      el('a', { class: 'btn btn-secondary btn-sm', ...linkAttrs(ctx, item.href) }, el('span', { class: 'btn-label', text: item.cta })),
      renegotiateButton(ctx, item)
    ].filter(Boolean))
  ]);
}

// Negotiation Studio: iniciar ou retomar a renegociação sem sair da fila
// (caminho único em shared/renegotiation.js).
function renegotiateButton(ctx, item) {
  if (item.role !== 'contrato' || !RENEWING.includes(item.situation)
    || !canRenegotiate(ctx, { contractId: item.contractId, category: item.category, contractStatus: item.contractStatus === 'renewing' ? 'renewing' : 'active' })) return null;
  return renegotiationButton(ctx, { contractId: item.contractId, contractStatus: item.contractStatus, providerName: item.providerName, title: item.title, from: 'relacionamentos' });
}

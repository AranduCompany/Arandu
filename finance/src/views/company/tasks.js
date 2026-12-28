// Tarefas operacionais: criação, atribuição, filtros e conclusão.
// Extraído de company.js (v7.0): uma capability por módulo e rota.

import { linkAttrs, recordAttrs } from '../../../../lib/finance/record-links.mjs';
import { dueText, el, icon, formatDate, relativeDays, daysUntil, todayIso, textSpan } from '../../core.js';
import { card, button, emptyState, errorState, loading, toast, confirmDialog, field, onSubmit, toastError, mutedText } from '../../ui.js';
import { TASK_EDITORS, taskChangeError, assigneeSelect, taskOwnerText, unknownOutcome } from '../shared/tasks.js';
import { CONTRACT_CATEGORIES } from '../../../../lib/finance/contract-terms.mjs';
import { missionHref } from '../../../../lib/finance/mission-state.mjs';
import { renewalOver } from '../../../../lib/finance/settled-contracts.mjs';
import { taskOwnerId, taskSource, resolvesElsewhere, inPlanOrder, sourceNote } from '../../../../lib/finance/task-source.mjs';

const TASK_FILTERS = [['abertas', 'Abertas'], ['minhas', 'Comigo'], ['sem-responsavel', 'Sem responsável'], ['concluidas', 'Concluídas']];

export async function tasks(ctx) {
  ctx.header({ title: 'Tarefas', subtitle: 'Pendências da equipe: quem responde, até quando e de onde cada uma vem.' });
  const canAssign = ctx.can('create_rfq');
  const canEdit = TASK_EDITORS.includes(ctx.viewer?.role);
  const root = el('div', { class: 'stack' });
  const box = el('div', {}, loading());
  const form = el('form', { class: 'inline-form task-new', id: 'task-new', novalidate: true });
  const title = el('input', { name: 'title', maxlength: '200', placeholder: 'Nova tarefa…' });
  const due = el('input', { name: 'due_on', type: 'date', min: todayIso() });
  const assignee = canAssign ? assigneeSelect(ctx, '', null) : null;
  const submit = button('Adicionar', { variant: 'primary', type: 'submit', iconName: 'plus' });
  const pendingNote = el('p', { class: 'callout callout-warning compact', role: 'status', hidden: true });
  form.append(...[field({ label: 'Nova tarefa', control: title }), field({ label: 'Prazo', control: due, optionalLabel: true }),
    assignee && field({ label: 'Responsável', control: assignee, optionalLabel: true }), submit,
    !canAssign && el('p', { class: 'muted small task-new-note', text: 'A tarefa é criada sem responsável. Gestores financeiros e administradores definem quem responde.' }), pendingNote].filter(Boolean));
  // Uma intenção de criação = uma chave. Repetir depois de resultado desconhecido
  // reaproveita a chave (o servidor não duplica); confirmação ou recusa definitiva a encerram.
  let pending = null;
  let submitting = false;
  const payload = () => ({ organization_id: ctx.organization.id, title: title.value.trim(), due_on: due.value || null, ...(assignee && assignee.value ? { assignee_id: assignee.value } : {}) });
  const samePayload = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  onSubmit(form, async (event) => {
    event.preventDefault();
    if (submitting) return;
    if (title.value.trim().length < 2) { title.closest('.field').setError('Descreva a tarefa.'); title.focus(); return; }
    const body = payload();
    if (pending && !samePayload(pending.body, body)) {
      const discard = await confirmDialog({ title: 'Descartar a tentativa anterior?', description: 'Não confirmamos se a tarefa anterior foi registrada. A lista será recarregada para você conferir; a nova tarefa usa os dados atuais.', confirmLabel: 'Descartar e criar nova' });
      if (!discard) return;
      pending = null;
      pendingNote.hidden = true;
      await draw();
    }
    pending ||= { key: crypto.randomUUID(), body };
    submitting = true;
    submit.disabled = true;
    try {
      const result = await ctx.send('tasks', { ...pending.body, idempotency_key: pending.key });
      pending = null;
      pendingNote.hidden = true;
      title.value = ''; due.value = ''; if (assignee) assignee.value = '';
      toast('Tarefa criada.');
      await draw(result?.row?.id);
    } catch (error) {
      if (unknownOutcome(error)) {
        // Reconciliação segura: relê a lista persistida (o servidor pede isso no 409
        // task_creation_unknown) e diz o que encontrou. A chave da tentativa é mantida;
        // nada é reenviado sozinho.
        // Título igual NÃO prova que a tarefa é desta tentativa (pode haver
        // homônimas antigas ou de colegas). Só o servidor confirma, pela mesma
        // chave: "Conferir com o servidor" reenvia a tentativa idempotente e ele
        // devolve a tarefa já gravada ou a grava uma única vez.
        pendingNote.replaceChildren('Não confirmamos se a tarefa foi criada. Conferindo a lista…');
        pendingNote.hidden = false;
        const rows = await draw();
        const sameTitle = (rows || []).filter((row) => row.title === pending.body.title && row.status === 'open').length;
        pendingNote.replaceChildren(
          textSpan(`Não confirmamos se a tarefa foi criada. ${sameTitle ? `A lista mostra ${sameTitle === 1 ? 'uma tarefa aberta' : `${sameTitle} tarefas abertas`} com este título, mas o título sozinho não prova que é a sua. ` : ''}Use “Conferir com o servidor”: ele repete a mesma tentativa e nunca cria uma segunda tarefa.`),
          ' ',
          button('Conferir com o servidor', { size: 'sm', iconName: 'refresh', onClick: () => form.requestSubmit() })
        );
        toast('Não foi possível confirmar a criação da tarefa. Seus dados continuam no formulário.', 'error');
      } else {
        pending = null;
        pendingNote.hidden = true;
        toastError(error);
      }
    } finally { submitting = false; submit.disabled = false; }
  });

  const url = new URL(location.href);
  const requestedTask = /^#task-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(location.hash)?.[1] || null;
  const filter = el('select', { class: 'input', 'aria-label': 'Mostrar tarefas' });
  if (requestedTask) filter.add(new Option('Tarefa deste link', 'vinculada'));
  for (const [value, text] of TASK_FILTERS) filter.add(new Option(text, value));
  filter.value = [...filter.options].some(({value}) => value === url.searchParams.get('filtro')) ? url.searchParams.get('filtro') : requestedTask ? 'vinculada' : 'abertas';
  const scopeNote = el('span', { class: 'muted small', role: 'status', 'aria-live': 'polite' });
  // Recorte por contrato (?contrato=<id>): vai ao servidor como contract_id e
  // combina com situação e responsável; nunca é um filtro sobre o que já carregou.
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  let contractScope = UUID.test(url.searchParams.get('contrato') || '') ? url.searchParams.get('contrato') : null;
  const scopedContract = contractScope ? (ctx.data.contracts || []).find((row) => row.id === contractScope) : null;
  const contractChip = contractScope ? el('span', { class: 'callout callout-info compact task-contract-scope' }, [
    textSpan(`Somente tarefas do contrato ${scopedContract ? `${scopedContract.provider_name || 'Contrato'} · ${scopedContract.title || CONTRACT_CATEGORIES[scopedContract.product] || 'contrato'}` : 'selecionado'}`),
    el('a', { class: 'btn btn-ghost btn-sm', ...linkAttrs(ctx, `/finance/contracts.html?abrir=contrato#contract-${contractScope}`), text: 'Abrir contrato' }),
    button('Ver todas as tarefas', { variant: 'ghost', size: 'sm', onClick: () => {
      contractScope = null; contractChip.remove();
      const next = new URL(location.href); next.searchParams.delete('contrato');
      history.replaceState(null, '', next.pathname + next.search + next.hash);
      draw();
    } })
  ]) : null;
  filter.addEventListener('change', () => {
    const next = new URL(location.href);
    if (filter.value === 'abertas' && !requestedTask) next.searchParams.delete('filtro'); else next.searchParams.set('filtro', filter.value);
    history.replaceState(null, '', next.pathname + next.search + next.hash);
    draw();
  });
  // Cada filtro é uma consulta ao servidor (#206): status, responsável e cursor.
  // A tela nunca soma um total global que a API não informa; diz quantas
  // tarefas carregou e se há mais.
  const PAGE = 50;
  const query = (cursor) => {
    const q = new URLSearchParams({ organization_id: ctx.organization.id, limit: String(PAGE) });
    if (filter.value === 'vinculada') { q.set('task_id', requestedTask); return `tasks?${q}`; }
    if (filter.value === 'concluidas') q.set('status', 'done'); else q.set('status', 'open');
    if (filter.value === 'minhas' && ctx.viewer?.id) q.set('assignee_id', ctx.viewer.id);
    if (filter.value === 'sem-responsavel') q.set('unassigned', 'true');
    if (contractScope) q.set('contract_id', contractScope);
    if (cursor) q.set('cursor', cursor);
    return `tasks?${q}`;
  };
  let loaded = [];
  let nextCursor = null;
  let generation = 0;
  let laterOpen = null;
  // O que vence depois de 30 dias fica recolhido quando há algo mais próximo: a lista abre no que pede ação. Aberto, continua aberto.
  const group = (key, label, lists) => {
    const list = lists.get(key), count = list.children.length;
    const title = el('h2', { class: 'notice-group-title', text: `${label} · ${count}` });
    const folds = key === 'later' && count > 5 && ['overdue', 'week', 'month'].some((sooner) => lists.get(sooner).children.length);
    if (!folds) return el('section', { class: `notice-group task-group task-group-${key}`, 'aria-label': label }, [title, list]);
    const node = el('details', { class: 'task-fold', open: laterOpen ?? Boolean(list.querySelector('.highlighted')) }, [el('summary', {}, [title, icon('chevronDown', { size: 16 })]), list]);
    node.addEventListener('toggle', () => { laterOpen = node.open; });
    return el('section', { class: 'notice-group task-group task-group-later', 'aria-label': label }, node);
  };
  const more = button('Carregar mais tarefas', { iconName: 'chevronDown', onClick: () => loadMore() });
  more.hidden = true;
  const outcomeError = { unknown: 'Não foi possível confirmar a alteração. Recarregue a lista antes de tentar de novo.' };
  // PATCH 200 confirma a linha gravada (desde #206 a API devolve 404 quando nada
  // foi alterado). A lista é relida no filtro atual para mostrar o estado salvo.
  async function confirmed(task) {
    const rows = await draw(task.id);
    return rows ? 'yes' : 'unknown';
  }

  async function changeStatus(task, check) {
    const wanted = check.checked ? 'done' : 'open';
    // Até a confirmação a linha fica ocupada e diz que está salvando: nada aparece como concluído sem o servidor.
    check.disabled = true;
    const row = check.closest('.task-item');
    row?.setAttribute('aria-busy', 'true');
    row?.querySelector('.task-meta')?.append(el('span', { class: 'task-saving', text: ' · Salvando…' }));
    try {
      await ctx.send('tasks', { organization_id: ctx.organization.id, task_id: task.id, status: wanted }, 'PATCH');
      const outcome = await confirmed(task);
      if (outcome === 'yes') toast(wanted === 'done' ? 'Tarefa concluída.' : 'Tarefa reaberta.');
      else toast(outcomeError[outcome], 'error');
    } catch (error) {
      toast(taskChangeError(error), 'error');
      await draw(task.id);
    }
  }

  async function changeAssignee(task, select) {
    const persisted = task.assignee_id || '';
    if (select.value === persisted) return;
    select.disabled = true;
    try {
      // Nunca mostra o novo responsável antes do servidor confirmar: recarrega a lista persistida.
      await ctx.send('tasks', { organization_id: ctx.organization.id, task_id: task.id, assignee_id: select.value || null }, 'PATCH');
      const wanted = select.value || null;
      const outcome = await confirmed(task);
      if (outcome === 'yes') toast(wanted ? 'Responsável atualizado.' : 'Tarefa ficou sem responsável.');
      else toast(outcomeError[outcome], 'error');
    } catch (error) {
      select.value = persisted;
      select.disabled = false;
      // O mesmo 403 cobre papel de quem atribui e elegibilidade de quem recebe (escopo de entidade).
      toast(error.status === 403 ? 'A alteração de responsável não foi permitida (permissão ou escopo da pessoa escolhida). Nada mudou.' : taskChangeError(error), 'error');
    }
  }

  // Primeira página do filtro atual; respostas de um filtro anterior são descartadas.
  async function draw(focusId = null) {
    const mine = ++generation;
    box.setAttribute('aria-busy', 'true');
    more.hidden = true;
    try {
      const data = await ctx.api(query(null));
      if (mine !== generation) return null;
      loaded = (data.rows || []).filter((row) => filter.value !== 'vinculada' || row.id === requestedTask);
      nextCursor = filter.value !== 'vinculada' && data.page?.has_more ? data.page.next_cursor : null;
      render(focusId);
      return loaded;
    } catch (error) {
      if (mine !== generation) return null;
      box.replaceChildren(errorState({ error, onRetry: () => draw() }));
      scopeNote.textContent = '';
      return null;
    } finally { if (mine === generation) box.removeAttribute('aria-busy'); }
  }
  async function loadMore() {
    if (!nextCursor) return;
    const mine = generation;
    more.disabled = true;
    try {
      const data = await ctx.api(query(nextCursor));
      if (mine !== generation) return;
      const known = new Set(loaded.map((row) => row.id));
      loaded = [...loaded, ...(data.rows || []).filter((row) => !known.has(row.id))];
      nextCursor = data.page?.has_more ? data.page.next_cursor : null;
      // Quem pediu mais tarefas quer vê-las: o grupo recolhido abre com elas.
      laterOpen = true;
      render();
    } catch (error) {
      if (mine === generation) toast(error.status === 400 ? 'A lista mudou desde a última página. Recarregamos do início.' : 'Não foi possível carregar mais tarefas. As já exibidas continuam como estavam.', 'error');
      if (mine === generation && error.status === 400) await draw();
    } finally { more.disabled = false; }
  }
  function render(focusId = null) {
    {
      const visible = loaded;
      scopeNote.textContent = `${visible.length} ${visible.length === 1 ? 'tarefa carregada' : 'tarefas carregadas'}${nextCursor ? ' · há mais neste filtro' : visible.length ? ' · todas deste filtro' : ''}`;
      more.hidden = !nextCursor;
      // Abertas agrupadas por urgência (§35.8): o que venceu, o que vence nesta
      // semana, neste mês e o resto. A ordem do servidor (prazo) é mantida dentro de cada grupo.
      const grouped = !['concluidas', 'vinculada'].includes(filter.value);
      const BUCKETS = [['overdue', 'Vencidas'], ['week', 'Próximos 7 dias'], ['month', 'Próximos 30 dias'], ['later', 'Mais adiante'], ['none', 'Sem prazo']];
      const bucketOf = (task) => {
        if (task.status !== 'open' || !task.due_on) return task.due_on ? 'later' : 'none';
        const days = daysUntil(task.due_on);
        return days < 0 ? 'overdue' : days <= 7 ? 'week' : days <= 30 ? 'month' : 'later';
      };
      const lists = new Map(BUCKETS.map(([key]) => [key, el('ul', { class: 'task-group-list', role: 'list' })]));
      const single = el('ul', { class: 'task-list', role: 'list' });
      const rfqs = new Map((ctx.data.rfqs || []).map((rfq) => [rfq.id, rfq]));
      const contractsById = new Map((ctx.data.contracts || []).map((row) => [row.id, row]));
      for (const task of inPlanOrder(visible)) {
        const days = daysUntil(task.due_on);
        // Leitor vê o estado como texto; quem pode alterar recebe a caixa.
        // Tarefa que o registro conclui sozinho se resolve lá: a caixa dá lugar ao caminho.
        const contract = task.related_type === 'contract' ? contractsById.get(task.related_id) : null, over = renewalOver(contract);
        const source = task.status !== 'cancelled' ? taskSource(task, ctx.viewer?.role, contract, ctx.viewer?.id) : null;
        const elsewhere = resolvesElsewhere(task);
        const auto = source && elsewhere && canEdit ? el('span', { class: 'task-auto', title: sourceNote(task) }, [icon(task.status === 'done' ? 'checkCircle' : 'arrowRight', { size: 16 }), el('span', { class: 'sr-only', text: task.status === 'done' ? 'Concluída pelo registro' : sourceNote(task) })]) : null;
        const check = canEdit && !elsewhere && task.status !== 'cancelled' ? el('input', { type: 'checkbox', checked: task.status === 'done', 'aria-label': `${task.status === 'done' ? 'Reabrir' : 'Concluir'}: ${task.title}` }) : null;
        check?.addEventListener('change', () => changeStatus(task, check));
        const state = check || auto ? null : el('span', { class: 'task-state', text: task.status === 'cancelled' ? 'Cancelada' : task.status === 'done' ? 'Concluída' : 'Aberta' });
        // Tarefa de contrato diz qual contrato. A de renovação, a de covenant e a criada à mão dizem também quando ele vence de fato:
        // concluir a tarefa não muda o vencimento nem o aviso prévio. No marco, na performance e nos fatos, vale o prazo da tarefa.
        const related = task.related_type === 'rfq' && rfqs.get(task.related_id) ? el('a', { href: ctx.href(`/finance/rfq.html?id=${task.related_id}`), text: rfqs.get(task.related_id).title })
          // Tarefa criada por missão econômica: volta à missão (com a revisão e o resultado), na entidade da própria tarefa.
          : task.related_type === 'economic_mission' && missionHref({ mission_id: task.related_id, legal_entity_id: task.legal_entity_id })
            ? el('a', { href: missionHref({ mission_id: task.related_id, legal_entity_id: task.legal_entity_id }), ...recordAttrs('missao', task.related_id), 'data-testid': 'task-mission-link', text: 'Missão econômica: revisão e resultado' })
          : task.related_type === 'contract' ? el('a', { ...linkAttrs(ctx, `/finance/contracts.html?abrir=contrato#contract-${task.related_id}`), text: contract ? `${contract.provider_name || 'Contrato'} · ${contract.title || CONTRACT_CATEGORIES[contract.product] || 'contrato'}` : 'Ver contrato' }) : null;
        // Volta ao relacionamento pela instituição registrada no próprio contrato (sem inferência).
        const providerLink = contract?.provider_id ? el('a', { ...linkAttrs(ctx, `/finance/providers.html?provider_id=${encodeURIComponent(contract.provider_id)}`), text: 'Relacionamento', 'aria-label': `Relacionamento com ${contract.provider_name || 'a instituição'}` }) : null;
        const contractDue = contract && (!source || ['renewal', 'covenant'].includes(task.source.kind)) && ['active', 'renewing'].includes(contract.status) && contract.ends_on
          ? el('span', { class: 'task-contract-due', text: `Contrato ${dueText(contract.ends_on)}${over ? ` · ${over[0].toLowerCase()}${over.slice(1)}` : contract.endings_unread ? ' · não foi possível conferir se já há um novo assinado' : ''}${contract.review_from && (!over || contract.auto_renew || contract.review_from >= todayIso()) ? ` · aviso prévio ${contract.review_from < todayIso() ? 'venceu em' : 'até'} ${formatDate(contract.review_from)}` : ''}` }) : null;
        const owner = `${taskOwnerText(ctx, task)}${taskOwnerId(task) && taskOwnerId(task) === ctx.viewer?.id ? ' (você)' : ''}`;
        const assigns = canAssign && task.status === 'open';
        const ownerNode = assigns
          ? (() => { const select = assigneeSelect(ctx, task.assignee_id, `Responsável: ${task.title}`, task.record_owner_id); select.classList.toggle('unassigned', !taskOwnerId(task)); select.addEventListener('change', () => changeAssignee(task, select)); return select; })()
          : el('span', { class: `task-owner${taskOwnerId(task) ? '' : ' muted'}`, text: owner });
        (grouped ? lists.get(bucketOf(task)) : single).append(el('li', { class: `task-item${task.status === 'done' ? ' done' : ''}${location.hash === `#task-${task.id}` || focusId === task.id ? ' highlighted' : ''}`, id: `task-${task.id}`, dataset: { assignee: taskOwnerId(task) ? 'set' : 'none' } }, [
          check || auto, el('div', { class: 'task-main' }, [state, el('span', { class: 'task-title', text: task.title }),
            el('span', { class: 'task-meta' }, [assigns ? null : el('span', {}, [el('span', { class: 'sr-only', text: 'Responsável: ' }), owner]), source ? el('a', { class: 'task-source', href: ctx.href(source.href), ...(task.source.kind === 'renewal' ? recordAttrs('contrato', task.source.id) : {}), text: source.label, 'aria-label': `${source.label}: ${task.title}` }) : null, source?.waits ? el('span', { text: source.waits }) : null, related, providerLink, contractDue].filter(Boolean))]),
          assigns ? el('label', { class: 'task-owner-field' }, [el('span', { class: 'sr-only', text: 'Responsável' }), ownerNode]) : null,
          task.due_on ? el('span', { class: `task-due${task.status === 'open' && days < 0 ? ' overdue' : task.status === 'open' && days <= 2 ? ' soon' : ''}` }, [icon('calendar', { size: 12 }), textSpan(`${formatDate(task.due_on, { withYear: Math.abs(days) > 60 ? 'auto' : false })}${task.status === 'open' ? ` · ${relativeDays(task.due_on)}` : ''}`)]) : el('span', { class: 'task-due muted', text: 'sem prazo' })
        ]));
      }
      const empty = { abertas: ['Nenhuma tarefa aberta', 'Tarefas de renovação são criadas automaticamente a partir dos contratos.'], minhas: ['Nenhuma tarefa aberta com você', 'Aqui ficam as tarefas atribuídas a você e as que nascem de registros pelos quais você responde.'],
        vinculada: ['Tarefa não disponível neste escopo', 'Atualize a lista ou confira o acesso à entidade desta tarefa.'], 'sem-responsavel': ['Toda tarefa aberta tem responsável', null], concluidas: ['Nenhuma tarefa concluída', null] }[filter.value].slice();
      // No recorte por contrato, o vazio vale só para aquele contrato.
      if (contractScope && filter.value !== 'vinculada') empty[0] = `${empty[0]} neste contrato`;
      const list = grouped
        ? el('div', { class: 'task-list task-groups' }, BUCKETS.filter(([key]) => lists.get(key).children.length).map(([key, label]) => group(key, label, lists)))
        : single;
      box.replaceChildren(visible.length ? list : emptyState({ title: empty[0], text: empty[1], iconName: 'checkCircle', compact: true }));
      const target = focusId ? document.getElementById(`task-${focusId}`) : requestedTask ? document.getElementById(`task-${requestedTask}`) : null;
      target?.scrollIntoView({ block: 'center' });
    }
  }
  draw();
  const readOnly = el('p', { class: 'callout callout-info compact task-readonly' }, [icon('lock', { size: 14 }), textSpan('Seu papel acompanha as tarefas da equipe: criar, concluir e reabrir ficam com administradores, gestores financeiros e analistas.')]);
  // Duas leituras do mesmo trabalho, uma de cada vez: a lista de tarefas e o radar, que junta a elas os prazos de contratos,
  // covenants, respostas e aprovações. Uma embaixo da outra, cada tarefa aparecia duas vezes na página.
  const list = el('div', { class: 'stack' }, [card({ body: canEdit ? form : readOnly }), el('div', { class: 'toolbar task-toolbar' }, [field({ label: 'Mostrar', control: filter }), scopeNote]), contractChip, card({ flush: true, body: box }), el('div', { class: 'task-more' }, more)].filter(Boolean));
  const radarSlot = el('div', { class: 'deadline-radar-slot', hidden: true });
  const choices = [['lista', 'Lista de tarefas'], ['radar', 'Radar de prazos']].map(([key, label]) => el('button', { type: 'button', class: 'segment', 'aria-pressed': 'false', dataset: { visao: key }, text: label, onclick: () => show(key, { byPerson: true }) }));
  let radarAsked = false;
  function show(key, { byPerson = false } = {}) {
    for (const choice of choices) choice.setAttribute('aria-pressed', String(choice.dataset.visao === key));
    list.hidden = key !== 'lista'; radarSlot.hidden = key !== 'radar';
    if (byPerson) history.replaceState(null, '', location.pathname + location.search + (key === 'radar' ? '#deadline-radar' : ''));
    if (key !== 'radar' || radarAsked) return;
    radarAsked = true;
    radarSlot.replaceChildren(mutedText('Carregando o radar de prazos…'));
    // Só baixa quando alguém abre o radar: contratos, solicitações e tarefas vêm da visão geral já carregada.
    import('../deadline-radar.js').then((m) => {
      const radar = m.deadlineRadar(ctx);
      radarSlot.replaceChildren(radar);
      // Link direto (Painel → "Radar de prazos"): leva o foco ao radar quando ele chega.
      if (!byPerson) { radar.setAttribute('tabindex', '-1'); radar.scrollIntoView({ block: 'start' }); radar.focus({ preventScroll: true }); }
    }).catch(() => radarSlot.replaceChildren(el('p', { class: 'callout callout-warning compact', role: 'alert', text: 'O radar de prazos não carregou. Recarregue a página para tentar de novo; a lista de tarefas não foi afetada.' })));
  }
  root.append(el('div', { class: 'segmented', role: 'group', 'aria-label': 'Visão das tarefas' }, choices), list, radarSlot);
  if (!__ARANDU_DEMO__ || ctx.mode !== 'demo') root.firstChild.after(el('p', { class: 'muted small' }, [textSpan('Parcelas e vencimentos da dívida, com 12 meses à frente, ficam no '), el('a', { href: ctx.href('/finance/calendar.html'), text: 'calendário financeiro' }), textSpan('.')]));
  show(location.hash === '#deadline-radar' ? 'radar' : 'lista');
  return root;
}

// ----------------------------------------------------------- notificações

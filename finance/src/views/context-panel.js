// Painel lateral de contexto: a mesma leitura de uma operação (ou de um item da Central) aparece aqui, ao lado da tela em
// que a pessoa está, com os caminhos para as telas completas. Só mostra o que a tela já leu; não calcula nem grava, a não
// ser a tarefa interna que a pessoa pede, pela mesma rota da Caixa de Trabalho.
import { el, formatDate, todayIso, textSpan, moneyIn } from '../core.js';
import { button, drawer, field, linkButton, loading, mutedText, onSubmit, tag } from '../ui.js';
import { assigneeSelect, unknownOutcome, TASK_EDITORS } from './shared/tasks.js';
import { dataStep, rootGaps } from '../../../lib/finance/resolution-queue.mjs';
import { recordAttrs, recordPage } from '../../../lib/finance/record-links.mjs';
import { alternativesHref, factorHref, hasAlternatives, operationFactor } from '../../../lib/finance/debt-links.mjs';
import { covenantLink, REACH_TITLE, reachText } from '../../../lib/finance/covenant-reach.mjs';
import { covenantOverdue } from '../../../lib/finance/covenant-panel-copy.mjs';
import { measuredBefore } from '../../../lib/finance/debt-since-measurement.mjs';
import { nextDue } from '../../../lib/finance/maturity-only.mjs';
import { guaranteeFor, guaranteeNote, guaranteeSituation } from '../../../lib/finance/debt-guarantees.mjs';

/** Seções vazias não aparecem (`node` é conteúdo próprio, já com título). */
export const contextBody = ({ status = null, sections = [] }) => el('div', { class: 'context-panel' }, [status, ...sections.filter((s) => s && (s.node || [s.body].flat().filter(Boolean).length))
  .map((s) => s.node ?? el('section', { class: 'context-section', ...(s.testid ? { 'data-testid': s.testid } : {}) }, [el('h3', { text: s.title }), ...[s.body].flat().filter(Boolean)]))].filter(Boolean));

/** Painel com o que a tela já leu; o rodapé leva só as ações que existem. */
export function contextPanel({ title, subtitle = null, status = null, sections = [], actions = [] }) {
  const footer = actions.filter(Boolean);
  return drawer({ title, subtitle, body: contextBody({ status, sections }), footer: footer.length ? footer : null, className: 'drawer-context' });
}

/** Link para um registro: abre o painel dele ao lado; Ctrl/⌘+clique abre a página. */
export const recordLink = (ctx, kind, id, text, { href = null, ...attrs } = {}) => el('a', { href: ctx.href(href ?? recordPage(kind, id)), ...recordAttrs(kind, id), ...attrs, text });
export const recordButton = (ctx, kind, id, label) => linkButton(label, ctx.href(recordPage(kind, id)), { size: 'sm', variant: 'ghost', attrs: recordAttrs(kind, id) });

/** Linhas de registros: o que é, o valor ou a data à direita, uma nota embaixo e, se houver, o caminho do que a sustenta. */
export const recordRows = (rows) => el('ul', { class: 'context-amounts', role: 'list' }, rows.map(([what, value = null, note = null, link = null]) => el('li', {}, [
  what instanceof Node ? what : textSpan(what), value === null ? null : value instanceof Node ? value : el('strong', { text: value }), note ? mutedText(note, 'span') : null, link].filter(Boolean))));

/** Seção que lê o próprio dado depois que o painel abriu. Falha diz que não leu e deixa tentar de novo; nunca vira "nenhum". */
export function lazySection(title, { read, render, empty = null, testid = null }) {
  const head = () => el('h3', { text: title });
  const node = el('section', { class: 'context-section', ...(testid ? { 'data-testid': testid } : {}) });
  const load = async () => {
    node.replaceChildren(head(), loading('Lendo…'));
    try {
      const content = [render(await read())].flat().filter(Boolean);
      if (content.length) node.replaceChildren(head(), ...content);
      else if (empty) node.replaceChildren(head(), mutedText(empty));
      else node.remove();
    } catch { node.replaceChildren(head(), el('p', { class: 'context-unread' }, [mutedText('Não foi possível ler isto agora. ', 'span'), button('Tentar de novo', { size: 'sm', variant: 'ghost', onClick: load })])); }
  };
  load();
  return { node };
}

/** Contrato sem título é chamado pela instituição, sem se confundir com o registro dela. */
export const contractLabel = (contract) => contract?.title || (contract?.provider_name ? `Contrato com ${contract.provider_name}` : 'Contrato');

export function definitionList(rows) {
  return el('dl', { class: 'context-facts' }, rows.filter(Boolean).flatMap(([label, value]) => [el('dt', { text: label }), el('dd', {}, value instanceof Node ? value : textSpan(value))]));
}

/** Próxima parcela numa linha: a data e, quando ela não é uma parcela ou não existe, o motivo. */
export function nextDueText(o) {
  const due = nextDue(o);
  return [due.on ? formatDate(due.on) : due.text, due.note ? `${due.on ? ' (' : ': '}${due.note[0].toLowerCase()}${due.note.slice(1)}${due.on ? ')' : ''}` : ''].join('');
}

/** O que está registrado sobre uma operação de dívida, no formato de economic-twin/structure. */
export function operationFacts(o) {
  return definitionList([
    ['Instituição', o.institution],
    ['Saldo', o.outstanding !== null && o.outstanding !== undefined ? `${moneyIn(o.outstanding, o.currency)}${o.balance_as_of ? ` em ${formatDate(o.balance_as_of)}` : ''}` : o.balance_state === 'conflict' ? 'Saldos em conflito na mesma data' : o.balance_state === 'not_started' ? `Ainda não há: começa em ${formatDate(o.starts_on)}` : 'Sem saldo registrado até a data de corte'],
    ['Indexador', o.indexer_label ?? 'Não informado'],
    ['Próxima parcela', nextDueText(o)],
    ['Vencimento final', o.maturity_on ? formatDate(o.maturity_on) : 'Não informado']
  ]);
}
export const operationLinks = (ctx, o) => el('div', { class: 'context-links' }, [
  linkButton('Ver na carteira', ctx.href(recordPage('operacao', o.facility_id)), { size: 'sm', variant: 'ghost' }),
  o.contract_id ? recordButton(ctx, 'contrato', o.contract_id, 'Abrir contrato') : null,
  o.legal_entity_id && hasAlternatives(o) ? linkButton('Comparar estruturas', ctx.href(alternativesHref(o)), { size: 'sm', variant: 'ghost' }) : null,
  linkButton('Simular cenário', ctx.href(factorHref(operationFactor(o), o.legal_entity_id)), { size: 'sm', variant: 'ghost' })
].filter(Boolean));

/**
 * Operação de dívida ao lado da tela em que a pessoa está. `data` é a resposta de economic-twin/structure já lida: o painel
 * junta o que ela traz sobre esta operação (pago no período, covenants do contrato, garantias, dado que falta) sem pedir nada de novo.
 * Seção não lida diz que não foi lida.
 */
export function openOperation(ctx, o, data) {
  const paid = data?.costs?.status === 'available' ? data.costs.by_currency.flatMap((c) => c.by_operation.filter((x) => x.facility_id === o.facility_id).map((x) => ({ ...x, currency: c.currency }))) : null;
  const covenants = data?.covenants?.status === 'available' ? data.covenants.items : null, reached = (link) => (covenants ?? []).filter((c) => covenantLink(c, o) === link), own = reached('contract'), wide = reached('scope');
  const measuredLine = (c) => [c.last_measurement ? `Última medição em ${formatDate(c.last_measurement.period_end)}${measuredBefore(c, o) ? ', antes de esta dívida começar' : ''}` : 'Sem medição', covenantOverdue(c, formatDate), c.next ? `próximo prazo ${formatDate(c.next.due_on)}` : 'nenhum período aberto'].filter(Boolean).join('; ');
  const gaps = rootGaps((data?.structure?.coverage ?? []).flatMap((c) => (c.missing ?? []).filter((m) => m.facility_id === o.facility_id).map((m) => ({ id: c.id, step: m.fix ?? c.id, label: c.label, reason: m.reason }))));
  const window = data?.costs?.window;
  const guarantees = data?.guarantees?.status === 'available' ? data.guarantees.items.filter((g) => g.facility_ids.includes(o.facility_id)).map((g) => guaranteeFor(g, o.facility_id)) : null;
  return contextPanel({ title: o.operation, subtitle: o.entity, sections: [
    { title: 'Registro', body: [operationFacts(o), operationLinks(ctx, o)] },
    { title: 'O que falta', body: gaps.map((g) => { const step = dataStep(g.step, o, null, ctx.can('edit_profile')); return el('div', { class: 'context-gap' }, [textSpan(`${g.label}: ${g.reason}.`), linkButton(step.verb, ctx.href(step.href), { size: 'sm' })]); }) },
    { title: window ? `Pago de ${formatDate(window.from)} a ${formatDate(window.to)}` : 'Pagamentos', body: paid === null ? mutedText('Os pagamentos não puderam ser lidos agora.') : paid.length
      ? paid.map((x) => definitionList([['Custo informado', moneyIn(x.cost_informed_total, x.currency) ?? 'Não informado'], ['Principal', moneyIn(x.principal, x.currency) ?? 'Não informado'], ['Componentes', x.cost_complete ? 'Completos' : 'Parciais: o que falta não conta como zero']]))
      : mutedText('Nenhum pagamento lançado no período. Isso não é custo zero.') },
    o.contract_id ? { title: 'Covenants do contrato', body: covenants === null ? mutedText('Os covenants não puderam ser lidos agora.') : own.length
      ? definitionList(own.map((c) => [c.title, measuredLine(c)])) : mutedText('Nenhum covenant financeiro ativo neste contrato.') } : null,
    wide.length ? { title: REACH_TITLE.scope, testid: 'operation-wide-covenants', body: definitionList(wide.map((c) => [c.title, `${reachText(c)}. ${measuredLine(c)}`])) } : null,
    { title: 'Garantias', testid: 'operation-guarantees', body: guarantees === null ? mutedText(data?.guarantees?.reason === 'historical_cutoff_not_provable' ? 'O cadastro de garantias só diz como elas estão hoje. Use a data de hoje para vê-las.' : 'As garantias não puderam ser lidas agora.')
      : guarantees.length ? recordRows(guarantees.map((g) => [g.title, moneyIn(g.amount, g.currency) ?? 'Valor não informado', [`${g.kind_label}. ${guaranteeSituation(g, formatDate)[0]}.`,
        guaranteeNote(g, { date: formatDate, own: o.maturity_on })].filter(Boolean).join(' ')]))
        : mutedText('Nenhuma garantia registrada para esta operação.') }
  ].filter(Boolean) });
}

/**
 * Atribuir um item a alguém: cria a tarefa interna ligada ao contrato (POST tasks, com chave idempotente). O título é fixo
 * porque é por ele, junto com o contrato, que a Central reconhece que o item já tem dono. Quem não gere a equipe cria a
 * tarefa sem responsável; a API confere o papel de novo.
 */
export function assignForm(ctx, options, { onDone }) {
  if (!TASK_EDITORS.includes(ctx.viewer?.role) || !options.length) return null;
  const free = options.filter((o) => !o.task);
  if (!free.length) return null;
  const canAssign = ctx.can('create_rfq');
  const which = free.length > 1 ? el('select', { class: 'input' }, free.map((o, i) => el('option', { value: String(i), text: o.title }))) : null;
  const current = () => free[Number(which?.value ?? 0)];
  const who = canAssign ? assigneeSelect(ctx, '', null) : null;
  const due = el('input', { class: 'input', type: 'date', min: todayIso() });
  const fillDue = () => { due.value = current().due_on && current().due_on >= todayIso() ? current().due_on : ''; };
  fillDue();
  which?.addEventListener('change', fillDue);
  const status = el('p', { class: 'small', role: 'status' });
  const submit = button(canAssign ? 'Atribuir' : 'Criar tarefa', { variant: 'primary', type: 'submit' });
  const form = el('form', { class: 'context-assign', novalidate: true }, [
    which ? field({ label: 'Tarefa', control: which }) : mutedText(`Tarefa: ${current().title}`),
    el('div', { class: 'context-assign-row' }, [who ? field({ label: 'Responsável', control: who }) : null, field({ label: 'Prazo', control: due, optionalLabel: true }), submit].filter(Boolean)),
    canAssign ? null : mutedText('A tarefa é criada sem responsável. Gestores financeiros e administradores definem quem responde.'), status
  ].filter(Boolean));
  let pending = null;
  onSubmit(form, async (event) => {
    event.preventDefault();
    if (who && !who.value) { who.closest('.field').setError('Escolha quem responde.'); who.focus(); return; }
    const option = current();
    const body = { organization_id: ctx.organization.id, title: option.title, due_on: due.value || null, related_type: 'contract', related_id: option.contract_id, ...(who ? { assignee_id: who.value } : {}) };
    // Mesma intenção, mesma chave: repetir depois de resposta perdida não duplica a tarefa.
    if (!pending || JSON.stringify(pending.body) !== JSON.stringify(body)) pending = { key: crypto.randomUUID(), body };
    submit.disabled = true;
    status.textContent = 'Registrando…';
    try {
      const result = await ctx.send('tasks', { ...body, idempotency_key: pending.key });
      if (!result?.row?.id) throw Object.assign(new Error('Não confirmamos a tarefa.'), { code: 'task_creation_unknown' });
      pending = null;
      form.replaceChildren(el('p', { class: 'context-done', role: 'status' }, [textSpan(canAssign ? 'Tarefa registrada e atribuída. ' : 'Tarefa registrada. '), el('a', { href: ctx.href(`/finance/tasks.html#task-${result.row.id}`), text: 'Abrir em Tarefas' })]));
      onDone?.(result.row);
    } catch (error) {
      status.textContent = unknownOutcome(error) ? 'Não confirmamos se a tarefa foi registrada. Tente de novo: a mesma tentativa não cria outra.' : (error.message || 'A tarefa não foi registrada.');
      submit.disabled = false;
    }
  });
  return form;
}

export const taskLine = (ctx, task) => el('p', { class: 'context-task' }, [tag('Tarefa aberta', 'info'), ' ', el('a', { href: ctx.href(`/finance/tasks.html#task-${task.id}`), text: task.title }),
  mutedText(` · ${task.assignee_name ?? (task.assignee_id ? 'responsável fora da sua leitura' : 'sem responsável')}${task.due_on ? ` · prazo ${formatDate(task.due_on)}` : ''}`, 'span')]);

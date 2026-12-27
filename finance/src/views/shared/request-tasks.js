/* global __ARANDU_DEMO__ */
// Tarefas abertas de uma solicitação, para quem aprova ou registra a decisão: o que a equipe ainda não terminou aparece
// antes do botão. É aviso, não trava: seguir com pendência é escolha de quem decide.
import { el, daysUntil, formatDate, plural, relativeDays, textSpan } from '../../core.js';
import { errorState, loading, mutedText } from '../../ui.js';
import { taskOwnerText } from './tasks.js';

const READ = 50, SHOWN = 5, NAMED = 3;
const overdue = (task) => Boolean(task.due_on) && daysUntil(task.due_on) < 0;

async function openTasks(ctx, rfqId) {
  const out = await ctx.api(`tasks?${new URLSearchParams({ organization_id: ctx.organization.id, rfq_id: rfqId, status: 'open', limit: String(READ) })}`);
  return { rows: out.rows ?? [], more: Boolean(out.page?.has_more) };
}

/** "5 tarefas abertas nesta solicitação, 1 com prazo vencido". Lista cortada diz que há mais. */
export function openTasksText({ rows, more }) {
  const late = rows.filter(overdue).length;
  return `${more ? 'Mais de ' : ''}${plural(rows.length, 'tarefa aberta', 'tarefas abertas')} nesta solicitação${late ? `, ${late} com prazo vencido` : ''}`;
}

function taskRow(ctx, task) {
  const late = overdue(task), due = task.due_on ? `${late ? 'Venceu' : 'Prazo'} ${formatDate(task.due_on)} · ${relativeDays(task.due_on)}` : 'Sem prazo';
  return el('li', { class: 'request-task' }, [
    el('a', { href: ctx.href(`/finance/tasks.html#task-${task.id}`), text: task.title }),
    el('span', { class: 'request-task-meta' }, [textSpan(taskOwnerText(ctx, task)), el('span', { class: late ? 'overdue' : null, text: due })])
  ]);
}

/** Bloco da tela. O sandbox legado não tem o recorte por solicitação. */
export function requestTasks(ctx, rfqId, { heading = 'h3' } = {}) {
  if (__ARANDU_DEMO__ && ctx.mode === 'demo') return null;
  const title = el(heading, { text: 'Tarefas desta solicitação' }), body = el('div', {}, loading('Lendo as tarefas abertas…'));
  const load = async () => {
    body.replaceChildren(loading('Lendo as tarefas abertas…'));
    try {
      const found = await openTasks(ctx, rfqId);
      if (!found.rows.length) return body.replaceChildren(mutedText('Nenhuma tarefa aberta nesta solicitação.'));
      const list = el('ul', { class: 'request-tasks-list', role: 'list' }, found.rows.slice(0, SHOWN).map((task) => taskRow(ctx, task)));
      const rest = found.rows.slice(SHOWN);
      body.replaceChildren(...[el('p', { class: 'request-tasks-count', text: `${openTasksText(found)}.` }), list,
        rest.length ? el('details', { class: 'request-tasks-rest' }, [el('summary', { text: `Ver mais ${rest.length}` }), el('ul', { class: 'request-tasks-list', role: 'list' }, rest.map((task) => taskRow(ctx, task)))]) : null].filter(Boolean));
    } catch (error) { body.replaceChildren(errorState({ title: 'Não foi possível ler as tarefas desta solicitação', error, onRetry: load })); }
  };
  load();
  return el('section', { class: 'request-tasks', 'data-testid': 'request-tasks' }, [title, body]);
}

/** Linha da confirmação: a pergunta abre na hora, e a leitura chega nela. Falha não vira "nenhuma tarefa". */
export function fillOpenTasksNote(ctx, rfqId, node) {
  if (!rfqId || (__ARANDU_DEMO__ && ctx.mode === 'demo')) return;
  node.replaceChildren(mutedText('Conferindo as tarefas abertas desta solicitação…'));
  openTasks(ctx, rfqId).then((found) => {
    if (!found.rows.length) return node.replaceChildren(mutedText('Nenhuma tarefa aberta nesta solicitação.'));
    const rest = found.rows.length - NAMED;
    node.replaceChildren(el('p', { text: `${openTasksText(found)}:` }),
      el('ul', {}, found.rows.slice(0, NAMED).map((task) => el('li', { text: overdue(task) ? `${task.title} (venceu ${relativeDays(task.due_on)})` : task.title }))),
      ...(rest > 0 ? [mutedText(`e mais ${rest}.`)] : []), mutedText('Seguir não conclui nem cancela essas tarefas.'));
  }).catch(() => node.replaceChildren(mutedText('Não foi possível conferir as tarefas abertas desta solicitação agora.')));
}

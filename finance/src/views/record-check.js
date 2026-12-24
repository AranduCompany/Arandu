// Peças comuns às conferências entre registros (ARA-34): pedir que alguém confira e o cartão que relê sob o escopo da tela.
import { el } from '../core.js';
import { button, card, errorState, loading } from '../ui.js';
import { assignForm, taskLine } from './context-panel.js';

/** A tarefa aberta, se houver, ou o botão que abre a atribuição. `slot` recebe o formulário, logo abaixo das ações. */
export function askCheck(ctx, { task, title, contract_id, what }, onDone) {
  if (task) return { line: taskLine(ctx, { ...task, assignee_name: (ctx.members ?? []).find((m) => m.user_id === task.assignee_id)?.display_name ?? null }), ask: null, slot: null };
  const form = contract_id ? assignForm(ctx, [{ title, contract_id, due_on: null, task: null }], { onDone }) : null;
  if (!form) return { line: null, ask: null, slot: null };
  const slot = el('div', {});
  const ask = button('Pedir conferência', { size: 'sm', variant: 'ghost', attrs: { 'aria-expanded': 'false', 'aria-label': `Pedir conferência: ${what}` }, onClick: () => {
    const open = !slot.childElementCount;
    slot.replaceChildren(...(open ? [form] : []));
    ask.setAttribute('aria-expanded', String(open));
    if (open) form.querySelector('select,input')?.focus();
  } });
  return { line: null, ask, slot };
}

/** `load(query)` relê; o nó é sempre o mesmo, para a tela poder reposicioná-lo. `body(data, reload)` devolve subtítulo e conteúdo. */
export function scopedCard(ctx, { id, testid, title, path, waiting, failure, body }) {
  const node = el('div', { class: 'agr-slot', id, 'data-testid': testid });
  let seq = 0, last = null;
  const put = (options) => node.replaceChildren(card({ headingLevel: 2, title, ...options }));
  async function load(query) {
    const mine = ++seq;
    last = query;
    if (!node.childElementCount) node.replaceChildren(loading(waiting));
    try { const data = await ctx.api(`${path}?${query}`); if (mine === seq) put(body(data, () => load(last))); }
    catch (error) { if (mine === seq) put({ body: errorState({ title: failure, error, onRetry: () => load(last) }) }); }
  }
  return { node, load };
}

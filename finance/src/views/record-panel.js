// Painel de registro: abre um contrato, uma operação, um covenant, uma instituição, uma investigação, uma missão ou um
// documento ao lado da tela em que a pessoa está. A página de baixo não muda: filtros, abas e rolagem ficam onde estavam. De
// um registro dá para seguir a outro e voltar. Cada tipo lê o próprio dado pelas rotas que já existem (views/record/*).
import { el, icon } from '../core.js';
import { button, drawer, emptyState, errorState, linkButton, loading } from '../ui.js';
import { parseRecordRef, recordPage } from '../../../lib/finance/record-links.mjs';
import { contextBody } from './context-panel.js';

const READERS = {
  operacao: () => import('./portfolio-operation.js'),
  contrato: () => import('./record/contract.js'),
  covenant: () => import('./record/covenant.js'),
  obrigacao: () => import('./record/covenant.js'),
  instituicao: () => import('./record/provider.js'),
  investigacao: () => import('./record/investigation.js'),
  missao: () => import('./record/mission.js'),
  documento: () => import('./record/document.js')
};
const PARAM = 'painel';

// O registro aberto fica no endereço: recarregar ou mandar o link abre a mesma tela com o mesmo painel.
const readParam = () => new URLSearchParams(location.search).get(PARAM);
function writeParam(value) {
  const url = new URL(location.href);
  if (value) url.searchParams.set(PARAM, value); else url.searchParams.delete(PARAM);
  // Só o próprio parâmetro muda; o ":" fica legível no endereço.
  history.replaceState(history.state, '', url.pathname + url.search.replace(/(painel=[a-z]+)%3A/, '$1:') + url.hash);
}

let current = null;
const onTop = (dialog) => [...document.querySelectorAll('dialog[open]')].at(-1) === dialog;

/**
 * Abre o registro (`contrato:<id>`). Com um painel de registro já aberto na frente, o novo entra nele, com volta.
 * `act` abre direto uma ação do registro (`view.acts[act]`), quando a pessoa clicou no verbo e não no nome.
 */
export function openRecord(ctx, value, { act = null } = {}) {
  const ref = parseRecordRef(value);
  if (!ref) throw new Error('Registro inválido.');
  const target = act ? { ...ref, act } : ref;
  if (current && onTop(current.dialog)) return current.push(target);

  const before = readParam() === target.ref ? null : readParam();
  const outer = current;
  const stack = [];
  const body = el('div', { class: 'record-body' });
  const foot = el('div', { class: 'record-foot' });
  let run = 0;
  let changed = false;
  const dialog = drawer({ title: 'Abrindo…', subtitle: ' ', body, footer: foot, className: 'drawer-context drawer-record',
    onClose: () => { run += 1; writeParam(before); if (current === panel) current = outer; if (changed) ctx.reload(); } });
  const title = dialog.querySelector('.drawer-title');
  const subtitle = dialog.querySelector('.drawer-subtitle');
  const scroller = dialog.querySelector('.drawer-body');
  const footBar = foot.parentElement;
  title.tabIndex = -1;

  function show(entry, { focus = false } = {}) {
    title.textContent = entry.title;
    subtitle.textContent = entry.subtitle ?? '';
    subtitle.hidden = !entry.subtitle;
    const previous = stack[stack.indexOf(entry) - 1];
    body.replaceChildren(...[previous ? el('button', { type: 'button', class: 'record-back', onclick: back }, [icon('chevronLeft', { size: 14 }), el('span', { text: `Voltar para ${previous.title}` })]) : null, entry.node].filter(Boolean));
    foot.replaceChildren(...entry.actions);
    footBar.hidden = !entry.actions.length;
    dialog.setAttribute('aria-busy', String(Boolean(entry.pending)));
    scroller.scrollTop = entry.scroll ?? 0;
    if (focus) title.focus({ preventScroll: true });
  }

  async function read(entry, { focus = false } = {}) {
    const mine = ++run;
    Object.assign(entry, { title: entry.title ?? 'Abrindo…', node: loading('Lendo o registro…'), actions: [], pending: true });
    show(entry);
    try {
      const module = await READERS[entry.kind]();
      const view = await module.readRecord(ctx, entry, tools);
      if (mine !== run) return;
      // Na própria página do registro, o link para ela não leva a nada novo.
      const own = view.page === undefined ? recordPage(entry.kind, entry.id) : view.page;
      const page = own && new URL(own, location.href).pathname !== location.pathname ? own : null;
      Object.assign(entry, { title: view.title, subtitle: view.subtitle ?? null, acts: view.acts ?? null, node: contextBody(view), pending: false,
        actions: [page ? linkButton(view.pageLabel ?? 'Abrir página', ctx.href(page), { variant: 'ghost', attrs: { class: 'btn btn-ghost record-page' } }) : null, ...(view.actions ?? [])].filter(Boolean) });
    } catch (error) {
      if (mine !== run) return;
      const missing = error?.status === 404 || error?.code === 'record_not_found';
      Object.assign(entry, { title: missing ? 'Registro não encontrado' : 'Não foi possível abrir', subtitle: null, pending: false, actions: [],
        node: missing ? emptyState({ title: 'Nada para mostrar aqui', iconName: 'search', compact: true, text: 'O registro não existe mais ou está fora do acesso da sua conta.' }) : errorState({ error, onRetry: () => read(entry) }) });
    }
    if (stack.at(-1) !== entry) return;
    show(entry, { focus });
    // Uma vez só: voltar ao registro ou relê-lo depois de gravar não reabre o formulário.
    const wanted = entry.act;
    entry.act = null;
    if (wanted) entry.acts?.[wanted]?.();
  }
  function push(next) {
    const top = stack.at(-1);
    if (top?.ref === next.ref) return;
    if (top) top.scroll = scroller.scrollTop;
    // Voltar a um registro da trilha não a alonga.
    const known = stack.findIndex((entry) => entry.ref === next.ref);
    if (known >= 0) { stack.length = known + 1; run += 1; show(stack[known], { focus: true }); } else { stack.push(next); read(next, { focus: Boolean(top) }); }
    writeParam(next.ref);
  }
  function back() {
    stack.pop();
    run += 1;
    writeParam(stack.at(-1).ref);
    const entry = stack.at(-1);
    if (entry.pending) read(entry, { focus: true }); else show(entry, { focus: true });
  }

  const tools = {
    close: () => dialog.close(),
    /** Depois de gravar: relê o registro agora e a página de baixo ao fechar. */
    saved: () => { changed = true; return read(stack.at(-1)); },
    reread: () => read(stack.at(-1))
  };
  const panel = { dialog, push };
  current = panel;
  push(target);
  return dialog;
}

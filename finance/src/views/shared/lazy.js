// Partes de uma tela que só baixam o próprio código quando a pessoa abre. Módulo que não carrega vira o aviso da casa
// (errorState): o navegador guarda a falha, então o caminho honesto é recarregar, e não tentar de novo no mesmo lugar.
import { el } from '../../core.js';
import { errorState, loading } from '../../ui.js';

/**
 * Painel sob demanda, no mesmo formato do painel comum ({ node, …métodos }). A primeira chamada busca o módulo; as que
 * vierem antes de ele chegar rodam na ordem em que foram feitas. `node` é fixo: quem chama pode esconder ou mover.
 */
export function lazyPanel(load, methods) {
  const node = el('div');
  let panel = null;
  // O aviso de carga só existe enquanto algo carrega: antes do primeiro pedido, nada está sendo buscado.
  const start = () => { node.replaceChildren(loading()); return load(); };
  const get = () => (panel ??= start().then((ready) => { node.replaceChildren(ready.node); return ready; }));
  const api = { node };
  for (const method of methods) api[method] = (...args) => get().then((ready) => ready[method](...args), (error) => { node.replaceChildren(errorState({ error })); });
  return api;
}

/** Análise recolhida: o resumo aparece já; o `details` de verdade (mesmo id) entra no lugar na primeira abertura. */
export function lazyDetails({ id, className, summary, load }) {
  const body = el('div', { class: 'stack' });
  const node = el('details', { id, class: className }, [el('summary', { text: summary }), body]);
  node.addEventListener('toggle', () => { body.replaceChildren(loading()); load().then((panel) => {
    const focused = node.contains(document.activeElement);
    panel.classList.add(...node.classList);
    panel.open = node.open;
    node.replaceWith(panel);
    if (focused) panel.querySelector('summary').focus();
  }, (error) => body.replaceChildren(errorState({ error }))); }, { once: true });
  return node;
}

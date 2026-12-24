// Barra de filtros de lista. No computador, tudo à vista; no celular, a busca fica e os filtros vão para trás de um botão
// que diz quantos estão ativos, para a lista começar na primeira tela.
import { el, icon, plural, textSpan } from '../../core.js';

export function filterToolbar({ search, controls, count = null }) {
  const filters = controls.filter(Boolean);
  const badge = el('span', { class: 'chip-count', hidden: true });
  const node = el('div', { class: 'toolbar toolbar-folds' });
  const toggle = el('button', { type: 'button', class: 'btn btn-secondary toolbar-fold', 'aria-expanded': 'false', onclick: () => {
    const open = node.classList.toggle('open');
    toggle.setAttribute('aria-expanded', String(open));
    if (open) filters[0].focus();
  } }, [textSpan('Filtros'), badge, icon('chevronDown', { size: 14 })]);
  // A primeira opção de cada filtro é o "sem recorte"; qualquer outra conta como ativa.
  const sync = () => {
    const active = filters.filter((control) => control.selectedIndex > 0).length;
    badge.textContent = String(active);
    badge.hidden = !active;
    toggle.setAttribute('aria-label', active ? `Filtros, ${plural(active, 'ativo', 'ativos')}` : 'Filtros');
  };
  node.addEventListener('change', sync);
  node.append(...[el('div', { class: 'toolbar-search' }, [icon('search'), search]), toggle, ...filters, count].filter(Boolean));
  sync();
  return { node, sync };
}

/** No celular os recortes viram uma faixa: o que está ativo precisa aparecer ao abrir por um link. */
export const revealActiveChip = (chips) => requestAnimationFrame(() => {
  const active = chips.querySelector('[aria-pressed="true"]');
  if (active) chips.scrollLeft += active.getBoundingClientRect().left - chips.getBoundingClientRect().left - 16;
});

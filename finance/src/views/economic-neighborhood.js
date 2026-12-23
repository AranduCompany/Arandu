import { el, formatDate } from '../core.js';
import { button, field, mutedText, linkButton } from '../ui.js';
import { recordAttrs, recordPage } from '../../../lib/finance/record-links.mjs';
import { startInvestigationHref } from '../../../lib/finance/economic-investigation-copy.mjs';
import { neighborhood, relations } from '../../../lib/finance/economic-neighborhood.mjs';

const kinds = { operation: 'operacao', contract: 'contrato', institution: 'instituicao' };
export function dependencyPanel(ctx, structure) {
  const summary = el('summary', { text: 'Explorar dependências da dívida' });
  const panel = el('details', { class: 'eco-details' }, summary);
  panel.addEventListener('toggle', () => {
    if (!panel.open || panel.children.length > 1) return;
    const operations = structure.operations;
    const picker = el('select', { class: 'input' }, operations.map((r) =>
      el('option', { value: 'operation:' + r.facility_id, text: r.operation + ' · ' + r.entity })));
    const filter = el('select', { class: 'input' }, Object.entries({ '': 'Todos', ...relations })
      .map(([value, text]) => el('option', { value, text })));
    const view = el('section', { tabindex: '-1', 'aria-label': 'Vínculos diretos' });
    const controls = el('div', { class: 'form-actions' });
    panel.append(field({ label: 'Operação de partida', control: picker }), controls, view);

    function record(node) {
      const kind = kinds[node.kind];
      const href = recordPage(kind, node.id);
      return href ? el('a', { ...recordAttrs(kind, node.id), href: ctx.href(href), text: 'Abrir ' + node.label }) : null;
    }
    function show(focus, offset = 0, move = true) {
      const { root, neighbors, total } = neighborhood(structure, { focus, offset, relation: filter.value });
      const operation = root.kind === 'operation';
      if (operation) picker.value = focus;
      controls.replaceChildren(operation ? field({ label: 'Vínculo', control: filter }) :
        button('Voltar à operação', { onClick: () => start(picker.value) }));
      const impact = root.kind === 'indexer';
      view.replaceChildren(...[
        el('h3', { text: root.label }),
        mutedText('Fonte: operações ativas do Twin em ' + formatDate(structure.as_of) + '. A instituição reflete o cadastro atual.'),
        record(root),
        impact ? mutedText('Hipótese de mudança em ' + root.label + '. Operações vinculadas podem ter custos alterados. Sem magnitude, prazo e validação dos termos, o impacto permanece sem quantificação.') : null,
        total ? mutedText(`Vínculos ${offset + 1} a ${offset + neighbors.length} de ${total}`) : mutedText('Nenhum vínculo identificado neste filtro.'),
        el('ul', { class: 'twin-exposures', role: 'list' }, neighbors.map(({ node, relation, entity, entity_id, balance_state, contract_id }) =>
          el('li', { class: 'twin-exposure' }, [
            mutedText(operation ? relations[relation] : 'Operação · ' + entity),
            button('Explorar ' + node.label, { onClick: () => start(node.key) }),
            record(node),
            !operation && !contract_id ? mutedText('Sem contrato vinculado') : null,
            !operation && balance_state !== 'known' ? mutedText('Saldo ausente ou conflitante') : null,
            impact && entity_id ? el('div', { class: 'form-actions' }, [
              linkButton('Abrir cenários da entidade', ctx.href('/finance/economic-impact.html?entidade=' + encodeURIComponent(entity_id))),
              root.id === 'cdi' ? linkButton('Investigar exposição ao CDI', ctx.href(startInvestigationHref({ journey: 'exposure', entity: entity_id, asOf: structure.as_of }))) : null
            ]) : null
          ]))),
        el('div', { class: 'form-actions' }, [
          offset ? button('Anteriores', { onClick: () => show(focus, offset - 10) }) : null,
          offset + neighbors.length < total ? button('Próximos', { onClick: () => show(focus, offset + 10) }) : null
        ])
      ].filter(Boolean));
      if (move) view.focus();
    }
    function start(key) {
      filter.value = '';
      show(key);
    }
    picker.onchange = () => start(picker.value);
    filter.onchange = () => show(picker.value);
    show(picker.value, 0, false);
  });
  return panel;
}

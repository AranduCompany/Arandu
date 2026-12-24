// O que falta nos registros para as análises de uma investigação, com o formulário que resolve ali mesmo (ARA-51/ARA-53).
// A situação de cada dado é a da Qualidade dos dados; gravar relê a investigação, e o servidor diz se há o que refazer.
import { el, plural, textSpan } from '../core.js';
import { button, card, errorState, linkButton, loading, mutedText } from '../ui.js';
import { gapText } from '../../../lib/finance/economic-investigation-copy.mjs';
import { loadEntities } from './entities.js';
import { operationRow, resolver } from './data-quality.js';

/** @param {{info:object, gaps:string[], onSaved:() => void, onClose:() => void}} input `gaps`: lacunas que as etapas gravaram. */
export function investigationGaps(ctx, { info, gaps, onSaved, onClose }) {
  const body = el('div', { class: 'stack' }, loading('Conferindo os registros…'));
  // Os formulários gravam e pedem releitura da tela: aqui, a releitura é a da investigação, sem voltar à lista.
  const local = Object.create(ctx, { reload: { value: onSaved } });
  const manage = ctx.can('edit_profile');
  const load = async () => {
    try {
      const [data, entities] = await Promise.all([ctx.api(`data-quality?${new URLSearchParams({ organization_id: ctx.organization.id, legal_entity_id: info.legal_entity_id })}`), loadEntities(ctx)]);
      const rows = data.operations.filter((o) => Object.values(o.cells).some((cell) => cell.state === 'gap'));
      const resolve = resolver(local, entities);
      body.replaceChildren(...[
        rows.length ? el('p', { text: `${plural(rows.length, 'operação desta entidade tem dado que falta', 'operações desta entidade têm dados que faltam')}. ${manage ? 'Registre aqui; depois, refaça as análises.' : 'Peça o registro a quem edita a carteira.'}` })
          : el('p', { text: 'As operações desta entidade têm todos os dados registrados. O que ficou de fora depende de uma hipótese sua, de outro registro ou de uma fonte que ainda não foi consultada.' }),
        rows.length ? el('ul', { class: 'dq-rows', role: 'list' }, rows.map((o) => operationRow(local, o, data.dimensions, { manage, resolve, picked: null, expand: true }))) : null,
        gaps.length ? el('details', { class: 'eco-details', open: rows.length ? null : 'open' }, [el('summary', { text: `Lacunas gravadas pelas análises (${gaps.length})` }),
          el('ul', { class: 'impact-list', role: 'list' }, gaps.map((gap) => el('li', {}, textSpan(gapText(gap)))))]) : null,
        el('div', { class: 'form-actions' }, [linkButton('Ver tudo em Qualidade dos dados', ctx.href(`/finance/data-quality.html?entidade=${encodeURIComponent(info.legal_entity_id)}`), { size: 'sm', variant: 'ghost' })])
      ].filter(Boolean));
    } catch (error) { body.replaceChildren(errorState({ title: 'Não foi possível conferir os registros', error, onRetry: load })); }
  };
  load();
  const node = card({ title: 'Dados que faltam', headingLevel: 2, subtitle: 'O que as análises não encontraram nos registros da empresa.', actions: button('Fechar', { size: 'sm', variant: 'ghost', onClick: onClose }), body: [body, manage ? null : mutedText('Sua conta consulta estes registros, sem alterar.')].filter(Boolean) });
  node.dataset.testid = 'investigation-gaps';
  node.tabIndex = -1;
  return node;
}

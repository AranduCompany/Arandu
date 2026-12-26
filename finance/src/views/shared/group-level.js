// Aviso de dívida no nível do grupo, nas telas de uma empresa (ARA-44, ARA-58). O caminho leva à visão do grupo no Twin.
import { groupLevelText } from '../../../../lib/finance/group-level-debt.mjs';
import { el, textSpan } from '../../core.js';

export function groupLevelNote(ctx, structure) {
  const text = groupLevelText(structure?.group_level);
  return text ? el('p', { class: 'focus-note', 'data-testid': 'group-level-debt' }, [textSpan(text.replace(/\$ /g, '$\u00a0')), el('a', { href: ctx.href('/finance/twin.html?entidade=grupo#estrutura'), text: 'Ver o grupo' })]) : null;
}

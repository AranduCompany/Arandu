// No formulário do Perfil financeiro (ARA-34): o que a carteira já tem para o campo aberto. A pessoa vê o texto, decide usar e ainda pode mudar.
import { cutoffToday, el, plural, textSpan } from '../../core.js';
import { button, mutedText } from '../../ui.js';
import { fromDebt } from '../../../../lib/finance/passport-from-debt.mjs';
import { outsideTexts } from '../../../../lib/finance/group-level-debt.mjs';
import { registeredDebt } from './registered-debt.js';

/** @param {{ key:string, entity:string|null, control:HTMLInputElement|HTMLTextAreaElement }} options */
export function profileFromDebt(ctx, { key, entity, control }) {
  const put = (value) => { control.value = value; control.dispatchEvent(new Event('input', { bubbles: true })); control.focus(); };
  if (key === 'endividamento_bancario') return registeredDebt(ctx, { entity, on: cutoffToday(), limit: { net: false, part: 'all', said: '' }, clause: false, onUse: ({ debt }) => put(Number(debt).toLocaleString('pt-BR', { minimumFractionDigits: 2 })) });
  const box = el('div', { class: 'reg-debt', 'data-testid': 'profile-from-debt' });
  async function load() {
    box.replaceChildren(el('p', { role: 'status', text: 'Lendo a carteira…' }));
    try {
      const { structure } = await ctx.api(`economic-twin/structure?${new URLSearchParams({ organization_id: ctx.organization.id, ...(entity ? { legal_entity_id: entity } : {}) })}`);
      const found = structure?.status === 'available' ? fromDebt(key, structure) : null;
      if (!found) throw new Error('structure_unavailable');
      const notes = [...found.left, ...outsideTexts(structure)].map((text) => mutedText(text));
      if (!found.text) { box.replaceChildren(el('p', { role: 'status', text: 'A carteira não tem este dado em nenhuma operação ativa.' }), ...notes); return; }
      box.replaceChildren(el('p', { role: 'status' }, [el('strong', { text: 'Na carteira: ' }), textSpan(found.text)]),
        button('Usar este texto', { size: 'sm', onClick: () => put(found.text) }), mutedText(`De ${plural(found.operations, 'operação ativa', 'operações ativas')}, na data de hoje. Confira antes de salvar.`), ...notes);
    } catch {
      box.replaceChildren(el('p', { role: 'alert', text: 'Não foi possível ler a carteira agora.' }), button('Tentar de novo', { size: 'sm', onClick: load }));
    }
  }
  load();
  return box;
}

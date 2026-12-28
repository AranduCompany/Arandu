// Instituição cadastrada dentro do formulário que precisa dela (contrato, operação), sem sair para Contrapartes e voltar.
import { el, PROVIDER_KINDS } from '../../core.js';
import { field, mutedText } from '../../ui.js';

export const NEW_PROVIDER = '__nova__';
export const NEW_PROVIDER_LABEL = '+ Cadastrar nova instituição';

/** Campos da instituição nova. `withWhat`: o registro que a leva junto. */
export function newProviderFields(withWhat) {
  const name = el('input', { name: 'provider_name', maxlength: '200', autocomplete: 'organization' });
  const kind = el('select', { name: 'provider_kind' });
  for (const [value, text] of Object.entries(PROVIDER_KINDS)) kind.add(new Option(text, value));
  const nameField = field({ label: 'Nome da instituição', control: name, required: true });
  const node = el('fieldset', { class: 'stack inline-create' }, [el('legend', { class: 'small', text: 'Nova instituição' }), nameField,
    field({ label: 'Tipo da instituição', control: kind }), mutedText(`Cadastrada junto com ${withWhat}. Contato, site e evidências ficam em Contrapartes.`)]);
  return { node, name, kind, nameField };
}

// Cadastro de empresa do grupo: o formulário de Configurações e o caminho curto de quem ainda não tem nenhuma. Carregado sob demanda.
import { el } from '../core.js';
import { button, drawer, field, fieldsBlocked, onSubmit, toast, toastError } from '../ui.js';
import { entityTree } from '../../../lib/finance/entities.mjs';
import { loadEntities } from './entities.js';

const cnpjText = (value) => (value ? String(value).replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : '');

/**
 * Formulário de empresa ou unidade. `first`: ainda não há nenhuma, então não há unidade a pendurar e os dados da organização já
 * vêm preenchidos; a pessoa confere e troca se a dívida é de outra empresa do grupo. `onSaved` recebe o id gravado.
 */
export function entityForm(ctx, entities, { first = false, submit = true, onSaved }) {
  const kind = el('select', { name: 'kind' });
  kind.add(new Option('Entidade legal', 'legal_entity'));
  if (!first) kind.add(new Option('Unidade de negócio (abaixo de uma entidade)', 'business_unit'));
  const parent = el('select', { name: 'parent_id' });
  for (const row of entityTree(entities.rows).filter((item) => item.kind === 'legal_entity' && item.status === 'active')) parent.add(new Option(row.legal_name, row.id));
  const parentField = field({ label: 'Entidade legal acima', control: parent });
  parentField.hidden = true;
  kind.addEventListener('change', () => { parentField.hidden = kind.value !== 'business_unit'; });
  const legalName = el('input', { name: 'legal_name', maxlength: '200', required: true, autocomplete: 'off', value: first ? ctx.organization.legal_name || '' : '' });
  const shortName = el('input', { name: 'short_name', maxlength: '60', autocomplete: 'off' });
  const cnpj = el('input', { name: 'tax_identifier', inputmode: 'numeric', placeholder: '00.000.000/0000-00', autocomplete: 'off', value: first ? cnpjText(ctx.organization.tax_identifier) : '' });
  const country = el('input', { name: 'country', maxlength: '2', value: 'BR', class: 'input-short' });
  const currency = el('input', { name: 'currency', maxlength: '3', value: entities.baseCurrency || 'BRL', class: 'input-short' });
  const kindField = field({ label: 'Tipo', control: kind });
  kindField.hidden = first;
  const form = el('form', { class: 'field-grid', id: first ? 'first-entity-form' : 'entity-form', novalidate: true }, [
    kindField, parentField,
    field({ label: first ? 'Razão social' : 'Razão social ou nome da unidade', control: legalName, required: true, hint: first ? 'Veio do cadastro da organização. Troque se a dívida é de outra empresa do grupo.' : null }),
    field({ label: 'Nome curto', control: shortName, optionalLabel: true }),
    field({ label: 'CNPJ', control: cnpj, optionalLabel: true, hint: 'Conferimos formato e dígitos; não consultamos base oficial.' }),
    field({ label: 'País (ISO)', control: country }), field({ label: 'Moeda local (ISO)', control: currency }),
    submit ? el('div', { class: 'form-actions span-2' }, button('Cadastrar entidade', { variant: 'primary', type: 'submit', iconName: 'plus' })) : null
  ].filter(Boolean));
  onSubmit(form, async (event) => {
    event.preventDefault();
    if (fieldsBlocked([[legalName, legalName.value.trim().length < 2, first ? 'Informe a razão social.' : 'Informe a razão social ou o nome da unidade.']])) return;
    const body = Object.fromEntries(new FormData(form));
    if (body.kind !== 'business_unit') delete body.parent_id;
    for (const [key, value] of Object.entries(body)) if (value === '') delete body[key];
    try {
      const saved = await ctx.send('entities', { organization_id: ctx.organization.id, ...body });
      await onSaved(saved?.id ?? null);
    } catch (error) { toastError(error); }
  });
  return form;
}

/**
 * Primeira empresa, num painel, sem sair de onde a pessoa está. Com `next`, ela ia registrar algo: depois de cadastrar, ou de
 * escolher seguir sem empresa, `next(entities)` abre o que ela tinha pedido. Sem `next`, a tela é lida de novo.
 */
export function openFirstEntity(ctx, entities, { next = null } = {}) {
  const form = entityForm(ctx, entities, { first: true, submit: false, onSaved: async () => {
    dialog.close();
    toast('Empresa cadastrada.');
    if (!next) { ctx.reload(); return; }
    ctx.entitiesPromise = null;
    next(await loadEntities(ctx));
  } });
  const dialog = drawer({
    title: 'Cadastre a empresa que tem a dívida',
    subtitle: 'O Twin, os cenários e o relatório leem uma empresa por vez. Outras empresas e unidades do grupo entram depois, em Configurações.',
    body: form,
    footer: [next ? button('Seguir sem empresa', { variant: 'ghost', onClick: () => { dialog.close(); next(entities); } }) : button('Cancelar', { variant: 'ghost', onClick: () => dialog.dismiss() }),
      button('Cadastrar empresa', { variant: 'primary', type: 'submit', iconName: 'check', attrs: { form: form.id } })]
  });
  return dialog;
}

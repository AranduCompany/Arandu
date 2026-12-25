// Cadastro da Carteira: operação, saldo, cronograma e garantia. Carregado só quando a pessoa vai gravar algo.
import { el, enumLabel, formatDate, todayIso } from '../core.js';
import { button, linkButton, field, drawer, toast, emptyState, mutedText, readableError, toastError } from '../ui.js';
import { FACILITY_KINDS, GUARANTEE_KINDS } from '../../../lib/finance/portfolio.mjs';
import { INDEXERS, AMORTIZATION, CONTRACT_CATEGORIES } from '../../../lib/finance/contract-terms.mjs';
import { entityTree } from '../../../lib/finance/entities.mjs';
import { SOURCES } from './portfolio-shared.js';

// Quem veio da Central para completar um dado volta a ela com um toque depois de gravar.
let resolving = null;
export function resolvingFromCentral(facilityId) { resolving = facilityId; }
function saved(ctx, text, facilityId = null) {
  const back = Boolean(facilityId) && facilityId === resolving;
  resolving = null;
  toast(text, 'success', back ? { action: linkButton('Voltar à Central', ctx.href('/finance/economic-center.html'), { size: 'sm' }) } : undefined);
}
export const importPayments = (ctx, entities, facilities, options = {}) => import('./payment-import.js').then((m) => m.openPaymentImport(ctx, entities, { facilities, ...options }));
export const importSchedules = (ctx, entities, facilities, facilityId = null) => import('./schedule-import.js').then((m) => m.openScheduleImport(ctx, entities, { facilities, facilityId }));

function select(name, options, value = '') {
  const control = el('select', { name });
  for (const [optionValue, label] of options) control.add(new Option(label, optionValue));
  // Sem valor válido, fica a primeira opção (um select nunca fica sem seleção).
  if ([...control.options].some((option) => option.value === String(value ?? ''))) control.value = String(value ?? '');
  return control;
}
function entitySelect(entities, value) {
  const options = entities.scope === 'group' ? [['', 'Nível de grupo']] : [];
  for (const row of entityTree(entities.rows)) if (row.status === 'active') options.push([row.id, `${row.depth ? '— ' : ''}${row.short_name || row.legal_name}`]);
  return select('legal_entity_id', options, value || '');
}

function submitDrawer({ title, subtitle, form, onSubmit, label }) {
  const save = button(label, { variant: 'primary', type: 'submit', iconName: 'check', attrs: { form: form.id } });
  const dialog = drawer({ title, subtitle, body: form, footer: [button('Cancelar', { variant: 'ghost', onClick: () => dialog.close() }), save] });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    save.disabled = true;
    try { if (await onSubmit()) dialog.close(); } catch (error) { toastError(error); } finally { save.disabled = false; }
  });
  return dialog;
}

/** `draft` abre o cadastro com valores de outro registro (um contrato, por exemplo); a pessoa confere e grava. `entity`: a entidade em foco na tela. */
export function facilityForm(ctx, entities, facility = null, draft = null, { entity = '' } = {}) {
  const providers = [...(ctx.data.providers || [])];
  if (facility?.provider_id && !providers.some(row => row.id === facility.provider_id)) providers.push({ id: facility.provider_id, name: facility.provider_name || 'Instituição desta operação' });
  if (!facility && !providers.length) {
    const canRegister = ctx.can('create_rfq');
    return drawer({ title: 'Instituição necessária', body: emptyState({
      title: 'Vincule a operação a uma instituição',
      text: canRegister ? 'Cadastre a instituição no fluxo existente e depois registre a operação ou o limite. Não é necessário configurar todas as entidades do grupo.' : 'Nenhuma instituição está disponível no seu recorte. Uma pessoa administradora ou gestora financeira precisa cadastrar a instituição antes do registro desta operação.',
      action: canRegister ? el('a', { class: 'btn btn-primary', href: ctx.href('/finance/providers.html?acao=cadastrar-instituicao'), text: 'Cadastrar instituição' }) : null
    }) });
  }
  const value = (key) => (facility ?? draft)?.[key] ?? '';
  const form = el('form', { class: 'field-grid', id: 'facility-form', novalidate: true });
  const controls = {
    name: el('input', { name: 'name', maxlength: '200', value: value('name') }),
    kind: select('kind', draft ? [['', 'Escolha o tipo'], ...Object.entries(FACILITY_KINDS)] : Object.entries(FACILITY_KINDS), value('kind') || (draft ? '' : 'term_loan')),
    provider_id: select('provider_id', providers.map((row) => [row.id, row.name]), value('provider_id')),
    legal_entity_id: entitySelect(entities, facility || draft ? value('legal_entity_id') : entity),
    currency: el('input', { name: 'currency', maxlength: '3', class: 'input-short', value: value('currency') || 'BRL' }),
    approved_limit: el('input', { name: 'approved_limit', type: 'number', min: '0', step: 'any', value: value('approved_limit') }),
    principal_amount: el('input', { name: 'principal_amount', type: 'number', min: '0', step: 'any', value: value('principal_amount') }),
    indexer: select('indexer', [['', 'Não informado'], ...INDEXERS.map((item) => [item, item.toUpperCase()])], value('indexer')),
    spread_pct_year: el('input', { name: 'spread_pct_year', type: 'number', step: 'any', value: value('spread_pct_year') }),
    rate_pct_year: el('input', { name: 'rate_pct_year', type: 'number', min: '0', step: 'any', value: value('rate_pct_year') }),
    amortization: select('amortization', [['', 'Não informado'], ...AMORTIZATION.map((item) => [item, enumLabel(item)])], value('amortization')),
    contract_id: el('select', { name: 'contract_id' }),
    starts_on: el('input', { name: 'starts_on', type: 'date', value: value('starts_on') }),
    maturity_on: el('input', { name: 'maturity_on', type: 'date', value: value('maturity_on') }),
    source: select('source', [['declared', SOURCES.declared], ['contract', SOURCES.contract], ['import', SOURCES.import]], value('source') || 'declared'),
    source_reference: el('input', { name: 'source_reference', maxlength: '300', value: value('source_reference'), placeholder: 'Ex.: CCB 123, aditivo 2' }),
    review_after_days: el('input', { name: 'review_after_days', type: 'number', min: '7', max: '1825', value: value('review_after_days') || '90' })
  };
  // Só contratos da mesma entidade podem ser ligados (o servidor recusa os demais); os da mesma instituição vêm primeiro.
  const linked = value('contract_id');
  const contractName = (row) => row.title || CONTRACT_CATEGORIES[row.product] || 'Contrato';
  const contractOptions = () => {
    const chosen = controls.contract_id.options.length ? controls.contract_id.value : linked;
    const same = (row) => Number(row.provider_id === controls.provider_id.value);
    const rows = (ctx.data.contracts || []).filter((row) => (row.legal_entity_id ?? '') === controls.legal_entity_id.value).sort((a, b) => same(b) - same(a) || contractName(a).localeCompare(contractName(b), 'pt-BR'));
    controls.contract_id.replaceChildren(new Option('Sem contrato vinculado', ''), ...rows.map((row) => new Option(contractName(row), row.id)));
    if (linked && controls.legal_entity_id.value === (value('legal_entity_id') || '') && !rows.some((row) => row.id === linked)) controls.contract_id.add(new Option('Contrato já vinculado', linked));
    controls.contract_id.value = [...controls.contract_id.options].some((option) => option.value === chosen) ? chosen : '';
  };
  contractOptions();
  for (const key of ['legal_entity_id', 'provider_id']) controls[key].addEventListener('change', contractOptions);
  const contractField = field({ label: 'Contrato', control: controls.contract_id, hint: 'Contratos da entidade escolhida.' });
  // Operação que veio de planilha costuma não ter contrato no Arandu: registrar parte dela, sem redigitar, e o vínculo é feito no fim.
  if (facility && !linked && ctx.can('create_rfq')) contractField.append(button('Registrar o contrato desta operação', { size: 'sm', iconName: 'plus', onClick: () => {
    const typed = read();
    if (Object.keys(typed).some((key) => typed[key] !== shown[key])) { toast('Grave ou descarte as alterações desta operação antes de registrar o contrato.', 'error'); return; }
    dialog.close();
    registerContractFor(ctx, entities, facility).catch(toastError);
  } }));
  form.append(
    field({ label: 'Nome', control: controls.name, required: true }), field({ label: 'Tipo', control: controls.kind }),
    field({ label: 'Instituição', control: controls.provider_id, required: true }), ...(entities.rows.length ? [field({ label: 'Entidade devedora', control: controls.legal_entity_id })] : []),
    contractField,
    field({ label: 'Moeda', control: controls.currency }), field({ label: 'Limite aprovado', control: controls.approved_limit, optionalLabel: true }),
    field({ label: 'Principal contratado', control: controls.principal_amount, optionalLabel: true, hint: 'Informe limite ou principal (ou os dois).' }),
    field({ label: 'Indexador', control: controls.indexer }), field({ label: 'Spread (% a.a.)', control: controls.spread_pct_year, optionalLabel: true }),
    field({ label: 'Taxa (% a.a.)', control: controls.rate_pct_year, optionalLabel: true, hint: 'Para operação prefixada.' }),
    field({ label: 'Amortização', control: controls.amortization }), field({ label: 'Início', control: controls.starts_on, optionalLabel: true }),
    field({ label: 'Vencimento final', control: controls.maturity_on, optionalLabel: true }), field({ label: 'Origem do dado', control: controls.source }),
    field({ label: 'Referência da origem', control: controls.source_reference, optionalLabel: true }), field({ label: 'Revisar a cada (dias)', control: controls.review_after_days })
  );
  const read = () => Object.fromEntries(Object.entries(controls).map(([key, control]) => [key, control.value.trim()]));
  const shown = read();
  const dialog = submitDrawer({ title: facility ? 'Editar operação' : 'Registrar operação', subtitle: draft?.contract_id ? `Ligada ao contrato ${draft.name ?? ''}`.trim() + '. Confira cada valor antes de gravar.' : 'Alterações ficam no histórico da operação.', form, label: facility ? 'Salvar' : 'Registrar', onSubmit: async () => {
    if (controls.name.value.trim().length < 2 || !controls.provider_id.value) { toast('Informe nome e instituição.', 'error'); return false; }
    if (!controls.kind.value) { toast('Escolha o tipo da operação.', 'error'); return false; }
    const typed = read();
    // Edição envia só o que a pessoa mudou (inclusive o que ela limpou): o servidor mantém o resto como estava.
    const body = facility ? Object.fromEntries(Object.entries(typed).filter(([key, item]) => item !== shown[key]))
      : Object.fromEntries(Object.entries(typed).filter(([, item]) => item !== ''));
    await ctx.send('facilities', { organization_id: ctx.organization.id, ...(facility ? { facility_id: facility.id } : {}), ...body });
    saved(ctx, facility ? 'Operação atualizada.' : 'Operação registrada.', facility?.id);
    ctx.reload();
    return true;
  } });
  return dialog;
}

/** Contrato novo a partir de uma operação sem contrato: registra e vincula. O vínculo é outra gravação, e pode falhar sozinha. */
async function registerContractFor(ctx, entities, facility) {
  const { openImportContract } = await import('./contract-center/import.js');
  openImportContract(ctx, entities, { operation: { ...facility, onSaved: async (contractId) => {
    try {
      await ctx.send('facilities', { organization_id: ctx.organization.id, facility_id: facility.id, contract_id: contractId });
      saved(ctx, 'Contrato registrado e vinculado à operação.', facility.id);
    } catch (error) {
      toast(`O contrato foi registrado, mas não foi vinculado à operação. Abra a operação e escolha o contrato. ${readableError(error)}`, 'error');
    }
    ctx.reload();
  } } });
}

export function balanceForm(ctx, facility) {
  const asOf = el('input', { type: 'date', name: 'as_of', required: true, value: todayIso() });
  const outstanding = el('input', { type: 'number', min: '0', step: 'any', name: 'outstanding_amount' });
  const used = el('input', { type: 'number', min: '0', step: 'any', name: 'used_limit_amount' });
  const source = select('source', [['declared', SOURCES.declared], ['statement', SOURCES.statement], ['import', SOURCES.import]], 'declared');
  const reference = el('input', { name: 'source_reference', maxlength: '300' });
  const form = el('form', { class: 'field-grid', id: 'balance-form', novalidate: true }, [
    field({ label: 'Data de referência', control: asOf, required: true }), field({ label: 'Saldo devedor', control: outstanding, optionalLabel: true }),
    field({ label: 'Uso do limite', control: used, optionalLabel: true }), field({ label: 'Origem', control: source }), field({ label: 'Referência', control: reference, optionalLabel: true }),
    el('p', { class: 'muted small span-2', text: 'Cada fotografia é guardada com data e origem; fotografias anteriores não são alteradas.' })]);
  return submitDrawer({ title: `Saldo de ${facility.name}`, form, label: 'Registrar fotografia', onSubmit: async () => {
    if (!outstanding.value && !used.value) { toast('Informe saldo devedor ou uso do limite.', 'error'); return false; }
    await ctx.send('facility-balances', { facility_id: facility.id, as_of: asOf.value, outstanding_amount: outstanding.value || null, used_limit_amount: used.value || null, source: source.value, source_reference: reference.value || null });
    saved(ctx, 'Fotografia de saldo registrada.', facility.id);
    ctx.reload();
    return true;
  } });
}

/**
 * Quitação ou fim de uma operação: a última fotografia com saldo zero, na data informada, e a operação sai das ativas. O que já
 * foi registrado fica no histórico. Nada é pago por aqui.
 */
export function settleForm(ctx, { facility, last = null }) {
  const on = el('input', { type: 'date', name: 'settled_on', required: true, max: todayIso(), value: todayIso() });
  if (last?.as_of) on.min = last.as_of;
  const source = select('source', [['statement', SOURCES.statement], ['declared', SOURCES.declared]], 'statement');
  const reference = el('input', { name: 'source_reference', maxlength: '300', required: true, placeholder: 'Ex.: termo de quitação, comprovante' });
  const form = el('form', { class: 'field-grid', id: 'settle-form', novalidate: true }, [
    field({ label: 'Data da quitação', control: on, required: true, hint: last?.as_of ? `A partir do último saldo registrado, em ${formatDate(last.as_of)}.` : null }), field({ label: 'Origem', control: source }),
    field({ label: 'Referência', control: reference, required: true }),
    el('p', { class: 'muted small span-2', text: 'Registra saldo zero nesta data e tira a operação das ativas: ela sai do saldo, do calendário e dos cenários. O histórico fica. O pagamento da quitação é registrado à parte, em Pagamentos da operação.' })]);
  let zeroed = null;
  return submitDrawer({ title: `Encerrar ${facility.name}`, form, label: 'Encerrar operação', onSubmit: async () => {
    if (!on.value || on.value > todayIso() || (on.min && on.value < on.min)) { toast('Informe a data da quitação, até hoje e não antes do último saldo.', 'error'); return false; }
    if (reference.value.trim().length < 3) { toast('Informe a referência da quitação.', 'error'); return false; }
    // São dois registros. Se o segundo falhar, tentar de novo não repete a fotografia.
    if (zeroed !== on.value) {
      await ctx.send('facility-balances', { facility_id: facility.id, as_of: on.value, outstanding_amount: 0, used_limit_amount: facility.approved_limit === null || facility.approved_limit === undefined ? null : 0, source: source.value, source_reference: reference.value.trim() });
      zeroed = on.value;
    }
    try { await ctx.send('facilities', { organization_id: ctx.organization.id, facility_id: facility.id, status: 'matured' }); } catch (error) {
      throw Object.assign(new Error(`O saldo zero foi registrado, mas a operação continua ativa. ${error.message || 'Tente de novo.'}`), { status: error.status });
    }
    saved(ctx, 'Operação encerrada.', facility.id);
    ctx.reload();
    return true;
  } });
}

/** Pagamento de uma operação já escolhida, aberto pelo endereço (`?acao=registrar-pagamento`). */
export const registerPayment = (ctx, facility) => import('./portfolio-payments.js').then((m) => m.paymentForm(ctx, { operations: [{ facility_id: facility.id, operation: facility.name, currency: facility.currency }],
  onSaved: () => { resolving = null; ctx.reload(); } }));

export function scheduleForm(ctx, entities, facilities, facility) {
  const rows = el('div', { class: 'schedule-rows' });
  const addRow = () => {
    const due = el('input', { type: 'date', 'aria-label': 'Vencimento da parcela' });
    const principal = el('input', { type: 'number', min: '0', step: 'any', 'aria-label': 'Principal da parcela' });
    const row = el('div', { class: 'fee-row' }, [due, principal, button('Remover', { size: 'sm', variant: 'ghost', onClick: () => row.remove() })]);
    row.read = () => (due.value && principal.value !== '' ? { due_on: due.value, principal_amount: Number(principal.value) } : null);
    rows.append(row);
  };
  addRow();
  const form = el('form', { class: 'stack', id: 'schedule-form', novalidate: true }, [
    mutedText(`Cronograma declarado de amortização (versão atual: ${facility.schedule_version || 0}). Registrar substitui como nova versão; a anterior continua no histórico.`),
    rows, el('div', { class: 'row-actions' }, [button('Adicionar parcela', { size: 'sm', iconName: 'plus', onClick: addRow }),
      button('Importar de uma planilha', { size: 'sm', variant: 'ghost', iconName: 'download', onClick: () => { panel.close(); importSchedules(ctx, entities, facilities, facility.id); } })])]);
  const panel = submitDrawer({ title: `Cronograma de ${facility.name}`, form, label: 'Registrar cronograma', onSubmit: async () => {
    const items = [...rows.children].map((row) => row.read()).filter(Boolean);
    if (!items.length) { toast('Informe ao menos uma parcela com data e principal.', 'error'); return false; }
    await ctx.send('facility-schedule', { facility_id: facility.id, expected_version: facility.schedule_version || 0, items });
    saved(ctx, 'Cronograma registrado.', facility.id);
    ctx.reload();
    return true;
  } });
  return panel;
}

export function guaranteeForm(ctx, entities, guarantee = null, result = null, { entity = '' } = {}) {
  const value = (key) => guarantee?.[key] ?? '';
  const controls = {
    kind: select('kind', Object.entries(GUARANTEE_KINDS), value('kind') || 'receivables'),
    description: el('input', { name: 'description', maxlength: '500', value: value('description') }),
    legal_entity_id: entitySelect(entities, guarantee ? value('legal_entity_id') : entity),
    currency: el('input', { name: 'currency', maxlength: '3', class: 'input-short', value: value('currency') || 'BRL' }),
    committed_amount: el('input', { name: 'committed_amount', type: 'number', min: '0', step: 'any', value: value('committed_amount') }),
    facility_id: select('facility_id', [['', 'Nenhuma'], ...((result?.facilities || []).map((row) => [row.id, row.name]))], value('facility_id')),
    starts_on: el('input', { name: 'starts_on', type: 'date', value: value('starts_on') }),
    ends_on: el('input', { name: 'ends_on', type: 'date', value: value('ends_on') }),
    status: select('status', [['active', 'Ativa'], ['released', 'Liberada'], ['expired', 'Expirada']], value('status') || 'active')
  };
  const form = el('form', { class: 'field-grid', id: 'guarantee-form', novalidate: true }, [
    field({ label: 'Tipo', control: controls.kind }), field({ label: 'Descrição', control: controls.description, required: true }),
    entities.rows.length ? field({ label: 'Entidade', control: controls.legal_entity_id }) : null, field({ label: 'Moeda', control: controls.currency }),
    field({ label: 'Valor comprometido', control: controls.committed_amount, optionalLabel: true }), field({ label: 'Operação vinculada', control: controls.facility_id }),
    field({ label: 'Início', control: controls.starts_on, optionalLabel: true }), field({ label: 'Fim', control: controls.ends_on, optionalLabel: true }), field({ label: 'Estado', control: controls.status })]);
  return submitDrawer({ title: guarantee ? 'Editar garantia' : 'Registrar garantia', form, label: 'Salvar', onSubmit: async () => {
    if (controls.description.value.trim().length < 3) { toast('Descreva a garantia.', 'error'); return false; }
    const body = Object.fromEntries(Object.entries(controls).map(([key, control]) => [key, control.value.trim?.() ?? control.value]));
    for (const key of Object.keys(body)) if (body[key] === '') delete body[key];
    await ctx.send('guarantees', { organization_id: ctx.organization.id, ...(guarantee ? { guarantee_id: guarantee.id } : {}), ...body });
    toast('Garantia salva.');
    ctx.reload();
    return true;
  } });
}


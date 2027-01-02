// Cadastro da Carteira: operação, saldo, cronograma e garantia. Carregado só quando a pessoa vai gravar algo.
import { el, enumLabel, formatDate, moneyIn, todayIso } from '../core.js';
import { button, linkButton, field, drawer, toast, emptyState, fieldsBlocked, moneyBlocked, moneyControl, mutedText, rateControl, readableError, toastError } from '../ui.js';
import { FACILITY_KINDS, GUARANTEE_KINDS } from '../../../lib/finance/portfolio.mjs';
import { INDEXERS, AMORTIZATION, CONTRACT_CATEGORIES } from '../../../lib/finance/contract-terms.mjs';
import { entityTree } from '../../../lib/finance/entities.mjs';
import { entitiesReady, entityName } from './entities.js';
import { SOURCES, indexerLabel, lastBalanceText } from './portfolio-shared.js';
import { wholeMoney } from '../../../lib/finance/display-text.mjs';
import { operationsToBalance, readBalance } from '../../../lib/finance/balance-batch.mjs';
import { REVOLVING_KINDS, missingPayoff } from '../../../lib/finance/balance-reconciliation.mjs';
import { recordRef } from '../../../lib/finance/record-links.mjs';
import { NEW_PROVIDER, NEW_PROVIDER_LABEL, newProviderFields } from './shared/new-provider.js';
import { registerOnce } from './shared/register-once.js';
import { readSettlement } from './shared/settlement.js';
import { returnButton } from './return-point.js';

// Quem veio da Central, ou de um estudo, para completar um dado volta com um toque depois de gravar.
let resolving = null;
export function resolvingFromCentral(facilityId) { resolving = facilityId; }
export function saved(ctx, text, facilityId = null) {
  const back = Boolean(facilityId) && facilityId === resolving;
  resolving = null;
  const action = facilityId ? returnButton(ctx) ?? (back ? linkButton('Voltar à Central', ctx.href('/finance/economic-center.html'), { size: 'sm' }) : null) : null;
  toast(text, 'success', action ? { action } : undefined);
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

/**
 * Contratos que podem ser ligados: só os da mesma entidade (o servidor recusa os demais), os da mesma instituição primeiro.
 * O contrato já vinculado continua escolhido mesmo que não venha na lista, e volta se a pessoa muda a empresa e desfaz a troca.
 */
function contractPicker(ctx, controls, { linked = '', entity = '' } = {}) {
  const nameOf = (row) => row.title || CONTRACT_CATEGORIES[row.product] || 'Contrato';
  let chosen = linked;
  controls.contract_id.addEventListener('change', () => { chosen = controls.contract_id.value; });
  const refresh = () => {
    if (controls.contract_id.value) chosen = controls.contract_id.value;
    const same = (row) => Number(row.provider_id === controls.provider_id.value);
    const rows = (ctx.data.contracts || []).filter((row) => (row.legal_entity_id ?? '') === controls.legal_entity_id.value).sort((a, b) => same(b) - same(a) || nameOf(a).localeCompare(nameOf(b), 'pt-BR'));
    controls.contract_id.replaceChildren(new Option('Sem contrato vinculado', ''), ...rows.map((row) => new Option(nameOf(row), row.id)));
    if (linked && controls.legal_entity_id.value === entity && !rows.some((row) => row.id === linked)) controls.contract_id.add(new Option('Contrato já vinculado', linked));
    controls.contract_id.value = [...controls.contract_id.options].some((option) => option.value === chosen) ? chosen : '';
  };
  refresh();
  for (const key of ['legal_entity_id', 'provider_id']) controls[key].addEventListener('change', refresh);
}

const chosenScope = (controls) => (controls.legal_entity_id.value ? 'da empresa escolhida' : 'do nível do grupo');

/** Garantias ativas que cobrem a operação. Quando ela muda de empresa, passam junto, a menos que a pessoa desmarque: a cobertura
 * continua pelo vínculo, mas quem só acessa a empresa nova não veria uma garantia registrada na outra. */
function guaranteeMove(ctx, controls, facility, guarantees) {
  const from = facility.legal_entity_id ?? '', rows = guarantees.filter((row) => row.status === 'active' && row.facility_id === facility.id);
  const one = rows.length === 1, carry = el('input', { type: 'checkbox', name: 'move_guarantees', checked: true });
  const text = el('p', { class: 'field-hint' });
  const node = el('div', { class: 'stack-sm span-2', role: 'status', hidden: true }, [
    el('label', { class: 'check' }, [carry, el('span', { text: one ? `Passar também a garantia “${rows[0].description}”.` : `Passar também as ${rows.length} garantias desta operação.` })]), text]);
  // O contrato da garantia precisa ser da mesma empresa: vai o que estiver na escolha de agora, o próprio ou o que passa junto.
  const keeps = (row) => !row.contract_id || [...controls.contract_id.options].some((option) => option.value === row.contract_id);
  const sync = () => {
    node.hidden = !rows.length || controls.legal_entity_id.value === from;
    text.textContent = carry.checked ? (rows.every(keeps) ? '' : 'O contrato dela não é da mesma empresa e sai do registro da garantia; a cobertura desta operação continua.')
      : `Ela${one ? '' : 's'} continua${one ? '' : 'm'} cobrindo esta operação, mas quem só acessa a empresa escolhida pode não ver.`;
    text.hidden = !text.textContent;
  };
  for (const control of [controls.legal_entity_id, controls.provider_id, carry]) control.addEventListener('change', sync);
  return { node, sync, save: async () => {
    if (node.hidden || !carry.checked) return;
    for (const row of rows) {
      const body = Object.fromEntries(['kind', 'description', 'currency', 'committed_amount', 'facility_id', 'provider_id', 'starts_on', 'ends_on', 'status', 'source'].map((key) => [key, row[key]]).filter(([, item]) => item !== null && item !== undefined));
      await ctx.send('guarantees', { organization_id: ctx.organization.id, guarantee_id: row.id, ...body, ...(row.contract_id && keeps(row) ? { contract_id: row.contract_id } : {}), ...(controls.legal_entity_id.value ? { legal_entity_id: controls.legal_entity_id.value } : {}) });
    }
  } };
}

/** Mudar a empresa de uma operação com contrato: o vínculo só vale dentro da mesma empresa. A tela diz que ele sai e, quando o
 * contrato está no nível do grupo, deixa passá-lo junto, por escolha explícita: essa atribuição é feita uma única vez. */
function contractMove(ctx, entities, controls, facility) {
  const linked = facility.contract_id, from = facility.legal_entity_id ?? '';
  const contract = (ctx.data.contracts || []).find((row) => row.id === linked);
  const name = contract?.title || CONTRACT_CATEGORIES[contract?.product] || 'Contrato';
  const carry = el('input', { type: 'checkbox', name: 'move_contract' });
  const text = el('p', { class: 'field-hint' });
  const choice = el('label', { class: 'check' }, [carry, el('span', { text: 'Passar o contrato para esta empresa também. A atribuição do contrato é feita uma única vez.' })]);
  const node = el('div', { class: 'stack-sm', role: 'status', hidden: true }, [text, choice]);
  const movable = () => Boolean(contract && !contract.legal_entity_id && controls.legal_entity_id.value && entities.scope === 'group' && ctx.can('create_rfq'));
  const sync = () => {
    const away = controls.legal_entity_id.value !== from && ![...controls.contract_id.options].some((option) => option.value === linked && !option.dataset.moving);
    const offer = away && movable();
    if (!offer) carry.checked = false;
    controls.contract_id.querySelector('[data-moving]')?.remove();
    if (carry.checked) { const option = new Option(name, linked); option.dataset.moving = 'true'; controls.contract_id.add(option); controls.contract_id.value = linked; }
    text.textContent = carry.checked ? 'O contrato e a operação passam juntos quando você salvar.'
      : `O contrato “${name}” não é ${chosenScope(controls)}: ao salvar, a operação fica sem contrato, e os covenants e termos dele deixam de se ligar a ela.`;
    choice.hidden = !offer; node.hidden = !away;
  };
  for (const key of ['legal_entity_id', 'provider_id']) controls[key].addEventListener('change', sync);
  carry.addEventListener('change', sync);
  controls.contract_id.addEventListener('change', () => { if (carry.checked && controls.contract_id.value !== linked) { carry.checked = false; const picked = controls.contract_id.value; sync(); controls.contract_id.value = picked; } });
  return { node, save: async () => {
    if (!carry.checked) return false;
    // Se só a operação falhar, salvar de novo não repete a atribuição, que o servidor recusaria: o contrato já é da empresa.
    if (contract.legal_entity_id !== controls.legal_entity_id.value) await ctx.send('contract-entity', { contract_id: linked, legal_entity_id: controls.legal_entity_id.value });
    contract.legal_entity_id = controls.legal_entity_id.value;
    return true;
  } };
}

function submitDrawer({ title, subtitle, form, onSubmit, label }) {
  const save = button(label, { variant: 'primary', type: 'submit', iconName: 'check', attrs: { form: form.id } });
  const dialog = drawer({ title, subtitle, body: form, footer: [button('Cancelar', { variant: 'ghost', onClick: () => dialog.dismiss() }), save] });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (moneyBlocked(form)) return;
    save.disabled = true;
    try { if (await onSubmit()) dialog.close(); } catch (error) { toastError(error); } finally { save.disabled = false; }
  });
  return dialog;
}

// O que identifica o registro que já existe, para a pessoa dizer se é o mesmo.
const filled = (value) => value !== null && value !== undefined && value !== '';
const SAME_DEBT = { question: 'Esta operação já está registrada?', intro: 'Já existe uma operação com a mesma instituição, moeda e valor. Se for a mesma dívida, registrar de novo a contaria em dobro.', other: 'É outra dívida: registrar',
  rows: (row) => [['Operação', row.name], filled(row.principal_amount) ? ['Principal contratado', moneyIn(row.principal_amount, row.currency)] : null, filled(row.approved_limit) ? ['Limite aprovado', moneyIn(row.approved_limit, row.currency)] : null,
    row.maturity_on ? ['Vencimento final', formatDate(row.maturity_on)] : null, row.source_reference ? ['Referência', row.source_reference] : null] };
const SAME_GUARANTEE = { question: 'Esta garantia já está registrada?', intro: 'Já existe uma garantia ativa do mesmo tipo, com a mesma descrição. Se for a mesma, registrar de novo contaria o valor comprometido em dobro.', other: 'É outra garantia: registrar',
  rows: (row) => [['Garantia', row.description], filled(row.committed_amount) ? ['Valor comprometido', moneyIn(row.committed_amount, row.currency)] : null, row.ends_on ? ['Fim', formatDate(row.ends_on)] : null] };

const FROM_PROPOSAL = { name: 'nome', currency: 'moeda', principal_amount: 'principal', indexer: 'indexador', spread_pct_year: 'spread', rate_pct_year: 'taxa', amortization: 'amortização' };
/** De onde vieram os valores que a pessoa vai conferir. Taxa mensal que virou anual é dita, com a conta. */
function acceptedNote(accepted) {
  if (accepted?.status === 'unavailable') return el('p', { class: 'callout callout-warning compact span-2', role: 'status', text: 'As condições da proposta aceita não puderam ser lidas agora. Preencha com o contrato assinado.' });
  const names = (accepted?.draft_fields ?? []).map((key) => FROM_PROPOSAL[key]).filter(Boolean);
  const rate = accepted?.monthly_rate_pct ? `A taxa ao ano equivale a ${accepted.monthly_rate_pct.toLocaleString('pt-BR', { maximumFractionDigits: 8 })}% ao mês, com juros compostos.` : null;
  const parts = [names.length ? `Da proposta aceita, versão ${accepted.version}: ${new Intl.ListFormat('pt-BR', { type: 'conjunction' }).format(names)}.` : null, rate].filter(Boolean);
  return parts.length ? el('p', { class: 'callout callout-info compact span-2', role: 'note', text: `${parts.join(' ')} Confira no contrato assinado.` }) : null;
}

/** `draft` abre o cadastro com valores de outro registro (um contrato, por exemplo); a pessoa confere e grava. `accepted`: o que veio da proposta aceita. `entity`: a entidade em foco na tela. */
export function facilityForm(ctx, entities, facility = null, draft = null, { entity = '', guarantees = [], accepted = null } = {}) {
  if (!entitiesReady(entities)) return null;
  const providers = [...(ctx.data.providers || [])];
  if (facility?.provider_id && !providers.some(row => row.id === facility.provider_id)) providers.push({ id: facility.provider_id, name: facility.provider_name || 'Instituição desta operação' });
  // Cadastrar instituição é de quem contrata; quem só registra a carteira escolhe uma que já existe.
  const canRegister = ctx.can('create_rfq');
  if (!facility && !providers.length && !canRegister) return drawer({ title: 'Instituição necessária', body: emptyState({ title: 'Nenhuma instituição cadastrada',
    text: 'A operação precisa da instituição credora. Uma pessoa administradora ou gestora financeira precisa cadastrá-la antes do registro.' }) });
  const value = (key) => (facility ?? draft)?.[key] ?? '';
  const form = el('form', { class: 'field-grid', id: 'facility-form', novalidate: true });
  const controls = {
    name: el('input', { name: 'name', maxlength: '200', value: value('name') }),
    kind: select('kind', draft ? [['', 'Escolha o tipo'], ...Object.entries(FACILITY_KINDS)] : Object.entries(FACILITY_KINDS), value('kind') || (draft ? '' : 'term_loan')),
    provider_id: select('provider_id', [...providers.map((row) => [row.id, row.name]), ...(canRegister ? [[NEW_PROVIDER, NEW_PROVIDER_LABEL]] : [])], value('provider_id')),
    legal_entity_id: entitySelect(entities, facility || draft ? value('legal_entity_id') : entity),
    currency: el('input', { name: 'currency', maxlength: '3', class: 'input-short', value: value('currency') || 'BRL' }),
    approved_limit: moneyControl({ name: 'approved_limit', value: value('approved_limit') }),
    principal_amount: moneyControl({ name: 'principal_amount', value: value('principal_amount') }),
    indexer: select('indexer', [['', 'Não informado'], ...INDEXERS.map((item) => [item, indexerLabel(item)])], value('indexer')),
    spread_pct_year: rateControl({ name: 'spread_pct_year', min: null, value: value('spread_pct_year') }),
    rate_pct_year: rateControl({ name: 'rate_pct_year', value: value('rate_pct_year') }),
    amortization: select('amortization', [['', 'Não informado'], ...AMORTIZATION.map((item) => [item, enumLabel(item)])], value('amortization')),
    contract_id: el('select', { name: 'contract_id' }),
    starts_on: el('input', { name: 'starts_on', type: 'date', value: value('starts_on') }),
    maturity_on: el('input', { name: 'maturity_on', type: 'date', value: value('maturity_on') }),
    source: select('source', [['declared', SOURCES.declared], ['contract', SOURCES.contract], ['import', SOURCES.import]], value('source') || 'declared'),
    source_reference: el('input', { name: 'source_reference', maxlength: '300', value: value('source_reference'), placeholder: 'Ex.: CCB 123, aditivo 2' }),
    review_after_days: el('input', { name: 'review_after_days', type: 'number', min: '7', max: '1825', value: value('review_after_days') || '90' })
  };
  const linked = value('contract_id');
  contractPicker(ctx, controls, { linked, entity: value('legal_entity_id') || '' });
  const contractField = field({ label: 'Contrato', control: controls.contract_id, hint: 'Contratos da entidade escolhida.' });
  const together = facility && linked ? contractMove(ctx, entities, controls, facility) : null;
  if (together) contractField.append(together.node);
  // Depois do contrato: o que passa junto com a operação muda o que a garantia pode manter.
  const covers = facility ? guaranteeMove(ctx, controls, facility, guarantees) : null;
  if (covers) contractField.addEventListener('change', covers.sync);
  // Operação que veio de planilha costuma não ter contrato no Arandu: registrar parte dela, sem redigitar, e o vínculo é feito no fim.
  if (facility && !linked && ctx.can('create_rfq')) contractField.append(button('Registrar o contrato desta operação', { size: 'sm', iconName: 'plus', onClick: () => {
    const typed = read();
    if (Object.keys(typed).some((key) => typed[key] !== shown[key])) { toast('Grave ou descarte as alterações desta operação antes de registrar o contrato.', 'error'); return; }
    dialog.close();
    registerContractFor(ctx, entities, facility).catch(toastError);
  } }));
  const added = newProviderFields('a operação');
  added.node.classList.add('span-2');
  const providerField = field({ label: 'Instituição', control: controls.provider_id, required: true });
  // Os campos da instituição nova só existem no formulário enquanto ela é a escolhida.
  const isNew = () => controls.provider_id.value === NEW_PROVIDER;
  controls.provider_id.addEventListener('change', () => { if (isNew()) { providerField.after(added.node); added.name.focus(); } else added.node.remove(); });
  // A instituição é gravada antes da operação. Se a operação for recusada, tentar de novo usa a mesma, sem duplicar.
  let created = null;
  const providerId = async () => {
    if (!isNew()) return controls.provider_id.value;
    const wanted = { name: added.name.value.trim(), kind: added.kind.value }, same = JSON.stringify(wanted);
    if (created?.same !== same) created = { same, key: crypto.randomUUID(), id: null };
    created.id ??= (await ctx.send('providers', { organization_id: ctx.organization.id, ...wanted, request_key: created.key })).id;
    return created.id;
  };
  const origin = acceptedNote(accepted);
  form.append(
    ...(origin ? [origin] : []), field({ label: 'Nome', control: controls.name, required: true }), field({ label: 'Tipo', control: controls.kind, required: true }),
    providerField, ...(isNew() ? [added.node] : []), ...(entities.rows.length ? [field({ label: 'Entidade devedora', control: controls.legal_entity_id })] : []),
    contractField, ...(covers ? [covers.node] : []),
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
    if (fieldsBlocked([[controls.name, controls.name.value.trim().length < 2, 'Informe o nome da operação.'], [controls.kind, !controls.kind.value, 'Escolha o tipo da operação.'],
      [controls.provider_id, !controls.provider_id.value, 'Escolha a instituição.'], ...(isNew() ? [[added.name, added.name.value.trim().length < 2, 'Informe o nome da nova instituição.']] : [])])) return false;
    const typed = { ...read(), provider_id: await providerId() };
    // Edição envia só o que a pessoa mudou (inclusive o que ela limpou): o servidor mantém o resto como estava.
    const body = facility ? Object.fromEntries(Object.entries(typed).filter(([key, item]) => item !== shown[key]))
      : Object.fromEntries(Object.entries(typed).filter(([, item]) => item !== ''));
    if (!facility) {
      const done = await registerOnce(ctx, 'facilities', { organization_id: ctx.organization.id, ...body }, SAME_DEBT);
      if (!done) return false;
      saved(ctx, done.existing ? 'Nada foi gravado de novo: a operação já estava registrada.' : 'Operação registrada.');
      ctx.reload();
      return true;
    }
    const moved = await together?.save();
    try { await ctx.send('facilities', { organization_id: ctx.organization.id, facility_id: facility.id, ...body }); } catch (error) {
      if (!moved) throw error;
      throw Object.assign(new Error(`O contrato já passou para a empresa, mas a operação não foi gravada. ${readableError(error)} Salve de novo para concluir.`), { status: error.status ?? 500 });
    }
    try { await covers?.save(); } catch (error) {
      throw Object.assign(new Error(`A operação foi gravada, mas a garantia não passou para a mesma empresa. ${readableError(error)} Salve de novo para concluir.`), { status: error.status ?? 500 });
    }
    saved(ctx, 'Operação atualizada.', facility.id);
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

/**
 * Saldo de uma operação. `book` é a leitura da carteira que a tela já tem: com ela, o último saldo e o cronograma ficam à vista
 * enquanto a pessoa digita. São avisos: quem grava decide.
 */
export function balanceForm(ctx, facility, book = null) {
  const asOf = el('input', { type: 'date', name: 'as_of', required: true, max: todayIso(), value: todayIso() });
  const outstanding = moneyControl({ name: 'outstanding_amount' });
  const used = moneyControl({ name: 'used_limit_amount' });
  const source = select('source', [['declared', SOURCES.declared], ['statement', SOURCES.statement], ['import', SOURCES.import]], 'declared');
  const reference = el('input', { name: 'source_reference', maxlength: '300' });
  const { ready } = book ? operationsToBalance({ facilities: [facility], balances: book.balances ?? [], due: book.due_since_balance?.filter((row) => row.facility_id === facility.id), ahead: book.debt_schedule?.items?.filter((row) => row.facility_id === facility.id), today: todayIso() }) : { ready: [] };
  // Empréstimo com parcelas não tem limite a usar: o campo só aparece em linha rotativa ou quando a operação já o registra.
  const hasLimit = !ready[0] || ready[0].uses_limit || REVOLVING_KINDS.includes(facility.kind) || !facility.kind;
  const known = ready[0] ?? null, notes = el('ul', { class: 'plain-list small span-2', 'aria-live': 'polite', 'data-testid': 'balance-notes', hidden: true });
  const review = () => {
    const read = known && asOf.value ? readBalance(known, { outstanding: outstanding.value, used: used.value }, asOf.value, todayIso()) : null;
    const lines = read ? [...Object.values(read.errors).map((text) => ({ tone: 'warn', text })), ...read.notes] : [];
    notes.replaceChildren(...lines.map((line) => el('li', { class: line.tone === 'warn' ? 'warn-text' : null, text: wholeMoney(line.text) }))); notes.hidden = !lines.length;
  };
  for (const control of [asOf, outstanding, used]) control.addEventListener('change', review);
  const form = el('form', { class: 'field-grid', id: 'balance-form', novalidate: true }, [
    known ? el('p', { class: 'small span-2', text: lastBalanceText(known) }) : null,
    field({ label: 'Data de referência', control: asOf, required: true }), field({ label: 'Saldo devedor', control: outstanding, required: !hasLimit, optionalLabel: hasLimit }),
    hasLimit ? field({ label: 'Uso do limite', control: used, optionalLabel: true }) : null, field({ label: 'Origem', control: source }), field({ label: 'Referência', control: reference, optionalLabel: true }),
    notes, el('p', { class: 'muted small span-2', text: 'Cada saldo fica guardado com a data e a origem. Os anteriores não são alterados.' })].filter(Boolean));
  return submitDrawer({ title: `Saldo de ${facility.name}`, form, label: 'Registrar saldo', onSubmit: async () => {
    if (fieldsBlocked([[asOf, !asOf.value || asOf.value > todayIso(), 'Informe a data do saldo, até hoje.'], [outstanding, !outstanding.value && !used.value, hasLimit ? 'Informe o saldo devedor ou o uso do limite.' : 'Informe o saldo devedor.']])) return false;
    await ctx.send('facility-balances', { facility_id: facility.id, as_of: asOf.value, outstanding_amount: outstanding.value || null, used_limit_amount: used.value || null, source: source.value, source_reference: reference.value || null });
    saved(ctx, 'Saldo registrado.', facility.id);
    ctx.reload();
    return true;
  } });
}

/**
 * Quitação ou fim de uma operação: a última fotografia com saldo zero, na data informada, e a operação sai das ativas. O que já
 * foi registrado fica no histórico. Nada é pago por aqui. Depois, o painel da operação diz o que ainda falta (`follow`).
 */
export function settleForm(ctx, { facility, last = null, leftover = null }, { follow = true } = {}) {
  // Vencida ou substituída: a data vem do vencimento ou do início da substituta, dita como sugestão. Antes do último saldo não vale.
  const suggested = leftover && !(last?.as_of > leftover.since) ? leftover.since : null;
  const on = el('input', { type: 'date', name: 'settled_on', required: true, max: todayIso(), value: suggested ?? todayIso() });
  if (last?.as_of) on.min = last.as_of;
  const source = select('source', [['statement', SOURCES.statement], ['declared', SOURCES.declared]], 'statement');
  const reference = el('input', { name: 'source_reference', maxlength: '300', required: true, placeholder: 'Ex.: termo de quitação, comprovante' });
  const form = el('form', { class: 'field-grid', id: 'settle-form', novalidate: true }, [
    field({ label: 'Data da quitação', control: on, required: true, hint: [suggested ? `Sugerida pela data em que ${leftover.reason === 'replaced' ? 'a substituta começou' : 'ela venceu'}. Confira no comprovante.` : null, last?.as_of ? `A partir do último saldo registrado, em ${formatDate(last.as_of)}.` : null].filter(Boolean).join(' ') || null }), field({ label: 'Origem', control: source }),
    field({ label: 'Referência', control: reference, required: true }),
    el('p', { class: 'muted small span-2', text: 'Registra saldo zero nesta data e tira a operação das ativas: ela sai do saldo, do calendário e dos cenários. O histórico fica. O pagamento da quitação é lançado no passo seguinte.' })]);
  let zeroed = null;
  return submitDrawer({ title: `Encerrar ${facility.name}`, form, label: 'Encerrar operação', onSubmit: async () => {
    if (fieldsBlocked([[on, !on.value || on.value > todayIso() || (on.min && on.value < on.min), 'Informe a data da quitação, até hoje e não antes do último saldo.'],
      [reference, reference.value.trim().length < 3, 'Informe a referência da quitação.']])) return false;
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
    if (follow && (facility.contract_id || Number(last?.outstanding_amount) > 0)) import('./record-panel.js').then((m) => m.openRecord(ctx, recordRef('operacao', facility.id))).catch(toastError);
    return true;
  } });
}

/** Pagamento de uma operação já escolhida, aberto pelo endereço (`?acao=registrar-pagamento`). Na encerrada, é o da quitação. */
export const registerPayment = async (ctx, facility) => {
  const [m, payoff] = await Promise.all([import('./portfolio-payments.js'), facility.status === 'matured' ? readSettlement(ctx, facility).then(missingPayoff).catch(() => { toast('A quitação registrada não carregou: o formulário abre sem os valores dela.', 'error'); return null; }) : null]);
  return m.paymentForm(ctx, { operations: [{ facility_id: facility.id, operation: facility.name, currency: facility.currency }], payoff, onSaved: () => { resolving = null; ctx.reload(); } });
};

/** Cronograma de uma operação: parte da versão gravada e pode ser preenchido pelas condições do contrato. */
export const scheduleForm = (ctx, entities, facilities, facility) => import('./schedule-form.js').then((m) => m.openScheduleForm(ctx, facility, { drawerFor: submitDrawer,
  onSheet: () => importSchedules(ctx, entities, facilities, facility.id), onSaved: () => { saved(ctx, 'Cronograma registrado.', facility.id); ctx.reload(); } })).catch(toastError);

export function guaranteeForm(ctx, entities, guarantee = null, result = null, { entity = '' } = {}) {
  if (!entitiesReady(entities)) return null;
  const value = (key) => guarantee?.[key] ?? '';
  const operation = (result?.facilities || []).find((row) => row.id === value('facility_id')), agreement = (ctx.data.contracts || []).find((row) => row.id === value('contract_id'));
  // A dívida coberta mudou de empresa depois do registro: o formulário abre na empresa dela. Aberto na antiga, o vínculo sairia calado.
  const owner = (operation ?? agreement ?? guarantee)?.legal_entity_id ?? '', stray = Boolean(guarantee) && owner !== value('legal_entity_id');
  const providers = [...(ctx.data.providers || [])];
  if (value('provider_id') && !providers.some((row) => row.id === value('provider_id'))) providers.push({ id: value('provider_id'), name: guarantee.provider_name || 'Instituição desta garantia' });
  const controls = {
    kind: select('kind', Object.entries(GUARANTEE_KINDS), value('kind') || 'receivables'),
    description: el('input', { name: 'description', maxlength: '500', value: value('description') }),
    legal_entity_id: entitySelect(entities, guarantee ? owner : entity),
    currency: el('input', { name: 'currency', maxlength: '3', class: 'input-short', value: value('currency') || 'BRL' }),
    committed_amount: moneyControl({ name: 'committed_amount', value: value('committed_amount') }),
    facility_id: el('select', { name: 'facility_id' }),
    contract_id: el('select', { name: 'contract_id' }),
    provider_id: select('provider_id', [['', 'Não informada'], ...providers.map((row) => [row.id, row.name])], value('provider_id')),
    starts_on: el('input', { name: 'starts_on', type: 'date', value: value('starts_on') }),
    ends_on: el('input', { name: 'ends_on', type: 'date', value: value('ends_on') }),
    status: select('status', [['active', 'Ativa'], ['released', 'Liberada'], ['expired', 'Expirada']], value('status') || 'active'),
    source: select('source', ['declared', 'contract', 'import', ...(value('source') === 'integration' ? ['integration'] : [])].map((key) => [key, SOURCES[key]]), value('source') || 'declared')
  };
  // Operação e contrato da mesma entidade: o servidor recusa os demais. O que já está vinculado continua escolhido.
  let chosen = value('facility_id');
  controls.facility_id.addEventListener('change', () => { chosen = controls.facility_id.value; });
  const facilityOptions = () => {
    const rows = (result?.facilities || []).filter((row) => (row.legal_entity_id ?? '') === controls.legal_entity_id.value);
    controls.facility_id.replaceChildren(new Option('Nenhuma', ''), ...rows.map((row) => new Option(row.name, row.id)));
    controls.facility_id.value = rows.some((row) => row.id === chosen) ? chosen : '';
  };
  facilityOptions();
  controls.legal_entity_id.addEventListener('change', facilityOptions);
  contractPicker(ctx, controls, { linked: value('contract_id'), entity: value('legal_entity_id') || '' });
  // Trocar a empresa tira da escolha a operação e o contrato da outra: a garantia deixaria de cobrir essa dívida sem ninguém dizer.
  const lost = el('p', { class: 'field-hint', role: 'status', hidden: true });
  const names = { facility_id: operation?.name ?? 'vinculada', contract_id: agreement?.title ?? 'vinculado' };
  const moved = stray ? el('p', { class: 'field-hint', role: 'status' }) : null;
  const syncLost = () => {
    const gone = Object.keys(names).filter((key) => value(key) && ![...controls[key].options].some((option) => option.value === value(key)));
    // Com a operação escolhida, é ela que a garantia cobre: só o registro do contrato sai.
    const effect = gone.length > 1 ? 'a garantia deixa de cobrir essa dívida' : gone[0] === 'facility_id' ? 'a garantia deixa de cobrir essa operação'
      : controls.facility_id.value ? 'ele sai do registro, e a cobertura da operação continua' : 'a garantia deixa de cobrir as operações desse contrato';
    lost.hidden = !gone.length;
    lost.textContent = gone.length ? `${gone.map((key) => (key === 'facility_id' ? `a operação “${names[key]}”` : `o contrato “${names[key]}”`)).join(' e ').replace(/^./, (c) => c.toUpperCase())} ${gone.length > 1 ? 'não são' : 'não é'} ${chosenScope(controls)}: ao salvar, ${effect}.` : '';
    if (!moved) return;
    moved.hidden = controls.legal_entity_id.value !== owner;
    moved.textContent = `Esta garantia está ${value('legal_entity_id') ? `em ${entityName(entities, value('legal_entity_id'))}` : 'no nível do grupo'}, e ${operation ? `a operação “${operation.name}”` : `o contrato “${names.contract_id}”`} é ${owner ? `de ${entityName(entities, owner)}` : 'do nível do grupo'}. Ao salvar, ela passa para a mesma empresa e continua cobrindo essa dívida.`;
  };
  for (const key of ['legal_entity_id', 'provider_id']) controls[key].addEventListener('change', syncLost);
  if (stray) syncLost();
  const form = el('form', { class: 'field-grid', id: 'guarantee-form', novalidate: true }, [
    field({ label: 'Tipo', control: controls.kind }), field({ label: 'Descrição', control: controls.description, required: true }),
    entities.rows.length ? field({ label: 'Entidade', control: controls.legal_entity_id }) : null, moved, lost, field({ label: 'Moeda', control: controls.currency }),
    field({ label: 'Valor comprometido', control: controls.committed_amount, optionalLabel: true }), field({ label: 'Operação vinculada', control: controls.facility_id, hint: 'Operações da entidade escolhida.' }),
    field({ label: 'Contrato', control: controls.contract_id, hint: 'Sem operação indicada, a garantia vale para as operações deste contrato.' }), field({ label: 'Instituição', control: controls.provider_id, optionalLabel: true }),
    field({ label: 'Início', control: controls.starts_on, optionalLabel: true }), field({ label: 'Fim', control: controls.ends_on, optionalLabel: true }), field({ label: 'Estado', control: controls.status }), field({ label: 'Origem do dado', control: controls.source })].filter(Boolean));
  return submitDrawer({ title: guarantee ? 'Editar garantia' : 'Registrar garantia', form, label: 'Salvar', onSubmit: async () => {
    if (fieldsBlocked([[controls.description, controls.description.value.trim().length < 3, 'Descreva a garantia.']])) return false;
    const body = Object.fromEntries(Object.entries(controls).map(([key, control]) => [key, control.value.trim?.() ?? control.value]));
    for (const key of Object.keys(body)) if (body[key] === '') delete body[key];
    const done = guarantee ? await ctx.send('guarantees', { organization_id: ctx.organization.id, guarantee_id: guarantee.id, ...body })
      : await registerOnce(ctx, 'guarantees', { organization_id: ctx.organization.id, ...body }, SAME_GUARANTEE);
    if (!done) return false;
    toast(done.existing ? 'Nada foi gravado de novo: a garantia já estava registrada.' : 'Garantia salva.');
    ctx.reload();
    return true;
  } });
}


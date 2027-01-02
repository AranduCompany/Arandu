// Contratos das operações em CDI e IPCA, de uma vez: preencher, conferir e gravar. As regras do que entra estão em contract-batch.mjs; a
// gravação usa as mesmas funções do registro de um contrato (registro e, depois, vínculo com a operação).
import { el, enumLabel, formatDate, plural, percent, textSpan } from '../core.js';
import { button, emptyState, field, mutedText, onSubmit, rateControl } from '../ui.js';
import { CALENDARS, LAGS, PAYMENTS, SHARED_TERMS, batchIndexers, contractFromOperation, indexersText, operationsWithoutContract } from '../../../lib/finance/contract-batch.mjs';
import { contractTermFields } from '../../../lib/finance/contract-terms.mjs';
import { operationActionHref } from '../../../lib/finance/intent-actions.mjs';
import { batchDrawer, batchItem, batchRunner, clearOnInput, definite, LONG_LIST, notSent, openItems, pickBar, stopsBatch } from './batch-common.js';
import { entityName } from './entities.js';
import { alertBox, picker, showError } from './import-common.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const termSpec = (key) => contractTermFields('credit').find((spec) => spec.key === key);
const termOptions = (key) => termSpec(key).options.map((option) => [option, termSpec(key).labels?.[option] ?? enumLabel(option)]);
// O que se declara uma vez para todos: rótulo, opções e, quando ajuda a achar no contrato, como ler. Nada vem escolhido.
const SHARED = {
  convention: ['Convenção de cálculo do DI', 'Escolha a convenção', termOptions('di_convention')],
  calendar: ['Feriados do calendário DI', 'Escolha os feriados', Object.entries(CALENDARS)],
  di_payments: ['Quando os contratos em CDI pagam', 'Escolha', Object.entries(PAYMENTS)],
  ipca_convention: ['Convenção de atualização pelo IPCA', 'Escolha a convenção', termOptions('ipca_convention')],
  ipca_lag_months: ['Qual IPCA corrige a parcela', 'Escolha o mês', Object.entries(LAGS), 'Parcela de julho corrigida pelo IPCA de junho: do mês anterior.'],
  ipca_negative_policy: ['Quando a inflação é negativa', 'Escolha a regra', termOptions('ipca_negative_policy')],
  payments: ['Quando os contratos em IPCA pagam', 'Escolha', Object.entries(PAYMENTS)]
};
/** Campos em branco na operação que o contrato completa. */
const COMPLETES = { starts_on: 'início', maturity_on: 'vencimento final', amortization: 'amortização' };
const RESULT = {
  done: 'Contrato registrado e vinculado', unlinked: 'Contrato registrado, ainda sem o vínculo com a operação', refused: 'Não registrado',
  unknown: 'O servidor não confirmou', waiting: 'Ainda não enviado'
};
const interest = ({ indexer, di_percentage: share, spread_pct_year: spread }) => (indexer === 'ipca' ? (spread ? `IPCA + ${percent(spread, 4)} a.a.` : 'IPCA') : share === 100 ? `CDI + ${percent(spread, 4)} a.a.` : `${percent(share, 4)} do CDI${spread ? ` + ${percent(spread, 4)} a.a.` : ''}`);

/** @param {{ facilities: object[] }} options operações do recorte aberto na carteira. */
export function openContractBatch(ctx, entities, { facilities }) {
  const items = operationsWithoutContract(facilities, ctx.data.contracts || []).map(({ facility, existing }) => ({ facility, existing, state: null, key: null, material: null, contractId: null, sent: false, reason: null }));
  const area = el('div', { class: 'stack import-area', 'aria-live': 'polite' });
  const flags = { dirty: false, wrote: false, saving: false };
  const open = () => openItems(items);

  // Uma vez para todos do mesmo índice: é o que costuma ser igual no mesmo grupo de contratos.
  const pickers = Object.fromEntries(Object.entries(SHARED).map(([key, [, empty, options]]) => [key, picker([['', empty], ...options])]));
  const notice = el('input', { type: 'number', min: '0', max: '3650', step: '1', inputmode: 'numeric', placeholder: 'Ex.: 60' });
  const shared = Object.fromEntries(Object.entries(SHARED).map(([key, [label, , , hint]]) => [key, field({ label, control: pickers[key], required: true, hint: hint ?? null })]));
  const sharedNotice = field({ label: 'Aviso prévio de todos (dias)', control: notice, hint: 'Preencha aqui ou em cada contrato. Se o contrato não define, informe o marco interno que a empresa adota.' });
  const share = rateControl({ name: 'di_percentage_all', max: 1000, decimals: 4 });
  const sharedShare = field({ label: 'Percentual do CDI de todos (%)', control: share, hint: 'Preencha aqui ou em cada contrato: 100 em "CDI + spread".' });
  /** A escolha como frase: "inflação negativa conta como zero", não só "conta como zero". */
  const declared = (term) => { const text = pickers[term].selectedOptions[0].text, plain = /^[A-Z]{2}/.test(text) ? text : text[0].toLowerCase() + text.slice(1); return term === 'ipca_negative_policy' ? `inflação negativa ${plain}` : plain; };
  const present = (rows) => batchIndexers(rows.map((item) => item.facility));

  clearOnInput({ ...shared, sharedNotice, sharedShare });

  function card(item) {
    const { facility, existing } = item;
    const controls = {
      ...(facility.indexer === 'cdi' ? { di_percentage: rateControl({ name: 'di_percentage', max: 1000, decimals: 4 }) } : {}), spread_pct_year: rateControl({ name: 'spread_pct_year', max: 100, decimals: 4, value: facility.spread_pct_year }),
      amortization: picker([['', 'Escolha a amortização'], ...termOptions('amortization')]),
      notice: el('input', { type: 'number', min: '0', max: '3650', step: '1', inputmode: 'numeric' }),
      starts_on: el('input', { type: 'date', value: facility.starts_on ?? '' }), ends_on: el('input', { type: 'date', value: facility.maturity_on ?? '' })
    };
    controls.amortization.value = facility.amortization ?? '';
    const labels = { di_percentage: 'Percentual do CDI (%)', spread_pct_year: 'Spread (% a.a.)', amortization: 'Amortização', starts_on: 'Início', ends_on: 'Fim', notice: 'Aviso prévio (dias)' };
    item.fields = Object.fromEntries(Object.entries(controls).map(([key, control]) => [key, field({ label: labels[key], control, required: !['notice', 'di_percentage'].includes(key) })]));
    item.controls = controls;
    // Contrato que já existe e ninguém usa pode ser o desta operação: a escolha de registrar outro é da pessoa.
    // Numa lista longa, só vem marcado o que a operação já preencheu: o resto a pessoa marca quando for preencher.
    const filled = ['spread_pct_year', 'amortization', 'starts_on', 'ends_on'].every((key) => controls[key].value !== '');
    const fields = el('div', { class: 'batch-fields' }, Object.values(item.fields)), folded = items.length > LONG_LIST && filled;
    const summary = el('summary'), say = () => { summary.textContent = `${controls.di_percentage?.value ? `${controls.di_percentage.value.replace('.', ',')}% do CDI · ` : ''}Spread ${controls.spread_pct_year.value.replace('.', ',')}% · ${controls.amortization.selectedOptions[0].text} · ${[controls.starts_on, controls.ends_on].map(({ value }) => (value ? formatDate(value) : 'sem data')).join(' a ')}`; };
    if (folded) { say(); fields.addEventListener('change', say); item.fold = el('details', { class: 'inline-details' }, [summary, fields]); }
    return batchItem(item, { checked: !existing && (items.length <= LONG_LIST || filled), sub: [facility.provider_name, facility.source_reference, entities.rows.length ? entityName(entities, facility.legal_entity_id) : null], body: item.fold ?? fields,
      note: existing ? el('p', { class: 'small' }, [textSpan(`${plural(existing, 'contrato desta instituição e empresa ainda não está ligado', 'contratos desta instituição e empresa ainda não estão ligados')} a nenhuma operação. Se um deles for o desta, `),
        el('a', { href: ctx.href(operationActionHref('vincular-contrato', facility.id)), text: 'vincule em vez de registrar outro' }), textSpan('.')]) : null });
  }

  // ------------------------------------------------------------ preencher
  const error = alertBox();
  const list = el('div', { class: 'stack' });
  const form = el('form', { class: 'stack', id: 'contract-batch-form', novalidate: true });
  function draw() {
    for (const item of open()) item.node ??= card(item);
    list.replaceChildren(...open().map((item) => item.node));
  }
  function stepFill() {
    draw(); error.hidden = true;
    const keys = present(open()), group = (nodes) => el('div', { class: 'import-mapping' }, nodes);
    form.replaceChildren(
      mutedText('Copie de cada contrato assinado. Número, moeda e valor vêm da operação registrada. O Arandu não presume nenhum destes termos.'),
      ...(keys.length > 1 ? [...keys.flatMap((key) => [el('h3', { class: 'field-label', text: `Em todos os contratos em ${indexersText([key])}` }), group([...SHARED_TERMS[key].map((term) => shared[term]), ...(key === 'cdi' ? [sharedShare] : [])])]), group([sharedNotice])]
        : [group([...SHARED_TERMS[keys[0]].map((term) => shared[term]), ...(keys[0] === 'cdi' ? [sharedShare] : []), sharedNotice])]),
      mutedText('Se um contrato for diferente em algum destes pontos, desmarque-o e registre pela operação.'),
      ...[pickBar(open())].filter(Boolean), list, error, el('div', { class: 'form-actions' }, [button('Conferir contratos', { variant: 'primary', type: 'submit', iconName: 'arrowRight' })]));
    area.replaceChildren(form);
  }
  onSubmit(form, (event) => {
    event.preventDefault();
    const chosen = open().filter((item) => item.include.checked);
    if (!chosen.length) return showError(error, 'Marque ao menos uma operação.');
    const common = { ...Object.fromEntries(Object.entries(pickers).map(([key, control]) => [key, control.value])), notice: notice.value, di_percentage: share.value };
    const failures = [];
    for (const wrap of [...Object.values(shared), sharedNotice, sharedShare]) wrap.setError('');
    // Faltando em vários, o aviso prévio e o percentual do CDI são pedidos uma vez, no campo que vale para todos.
    const blankNotice = notice.value === '' && chosen.filter((item) => item.controls.notice.value === '').length > 1;
    if (blankNotice) { sharedNotice.setError('Informe o de todos aqui, ou o de cada contrato.'); failures.push(notice); }
    const blankShare = share.value === '' && chosen.filter((item) => item.controls.di_percentage?.value === '').length > 1;
    if (blankShare) { sharedShare.setError('Informe o percentual de todos aqui, ou o de cada contrato.'); failures.push(share); }
    for (const item of chosen) {
      const out = contractFromOperation(item.facility, Object.fromEntries(Object.entries(item.controls).map(([key, control]) => [key, control.value])), common);
      if (blankNotice && item.controls.notice.value === '') delete out.errors.notice;
      if (blankShare && item.controls.di_percentage?.value === '') delete out.errors.di_percentage;
      for (const [key, wrap] of Object.entries(item.fields)) { wrap.setError(out.errors[key] ?? ''); if (out.errors[key]) { failures.push(item.controls[key]); if (item.fold) item.fold.open = true; } }
      for (const key of Object.keys(shared)) if (out.errors[key]) { shared[key].setError(out.errors[key]); failures.push(pickers[key]); }
      // Conteúdo novo é outra intenção; o mesmo conteúdo reenviado usa a mesma chave e não duplica.
      if (out.material && JSON.stringify(out.material) !== JSON.stringify(item.material)) Object.assign(item, { material: out.material, key: crypto.randomUUID() });
      item.notes = out.notes; item.completes = out.completes;
    }
    if (failures.length) { showError(error, `Falta completar ${plural(new Set(failures).size, 'campo', 'campos')}.`); ([...Object.values(pickers), share, notice].find((control) => failures.includes(control)) ?? failures[0]).focus(); return undefined; }
    return stepReview(chosen);
  });

  // ------------------------------------------------------------- conferir
  function stepReview(chosen) {
    const save = button(`Registrar ${plural(chosen.length, 'contrato', 'contratos')}`, { variant: 'primary', iconName: 'check', onClick: () => run(chosen) });
    const title = el('h3', { class: 'card-title', tabindex: '-1', text: 'Confira antes de gravar' });
    // Ressalva que vale para muitos contratos é dita uma vez, com a contagem; a de poucos fica na linha de cada um.
    const counted = new Map(); for (const { notes } of chosen) for (const text of notes) counted.set(text, (counted.get(text) ?? 0) + 1);
    const common = [...counted].filter(([, count]) => count > LONG_LIST);
    area.replaceChildren(title, ...common.map(([text, count]) => el('p', { class: 'callout callout-warning small' }, textSpan(`Em ${count} de ${chosen.length} contratos. ${text}`))),
      el('div', { class: 'table-card' }, el('table', { class: 'data-table compact import-preview' }, [
        el('thead', {}, el('tr', {}, ['Operação', 'Juros', 'Vigência', 'Aviso prévio'].map((text) => el('th', { scope: 'col', text })))),
        el('tbody', {}, chosen.map(({ facility, material, notes, completes }) => el('tr', { dataset: { facility: facility.id } }, [
          el('td', { 'data-label': 'Operação', class: 'cell-primary' }, [el('strong', { text: facility.name }), el('span', { class: 'row-sub', text: facility.provider_name || '' }), ...notes.filter((text) => !common.some(([shared]) => shared === text)).map((text) => el('span', { class: 'row-sub warn-text', text })), Object.keys(completes).length ? el('span', { class: 'row-sub', text: `Completa na operação: ${Object.keys(completes).map((key) => COMPLETES[key]).join(', ')}.` }) : null].filter(Boolean)),
          el('td', { 'data-label': 'Juros' }, [textSpan(interest(material.terms)), el('span', { class: 'row-sub', text: `Amortização: ${enumLabel(material.terms.amortization)}` })]), el('td', { 'data-label': 'Vigência', text: `${formatDate(material.starts_on)} a ${formatDate(material.ends_on)}` }),
          el('td', { 'data-label': 'Aviso prévio', text: plural(material.renewal_notice_days, 'dia', 'dias') })])))])),
      ...present(chosen).map((key) => mutedText(`Nos contratos em ${indexersText([key])}: ${SHARED_TERMS[key].map(declared).join('; ')}.`)),
      mutedText('Cada contrato em vigor cria a tarefa de revisar a renovação. Nada foi gravado ainda.'),
      el('div', { class: 'form-actions' }, [button('Voltar e corrigir', { variant: 'ghost', onClick: stepFill }), save]));
    title.focus();
  }

  // --------------------------------------------------------------- gravar
  /** Registra e vincula um contrato. Resposta incerta nunca vira novo envio cego: o recibo da mesma chave é lido antes. */
  async function saveOne(item, send) {
    const org = ctx.organization.id;
    let checking = false;
    try {
      if (!item.contractId && item.sent) {
        checking = true;
        const query = new URLSearchParams({ organization_id: org, request_key: item.key, ...(item.material.legal_entity_id ? { legal_entity_id: item.material.legal_entity_id } : {}) });
        const receipt = await ctx.api(`contract-import-result?${query}`);
        if (receipt.state === 'confirmed' && UUID.test(receipt.id || '')) item.contractId = receipt.id;
        else if (receipt.state !== 'unconfirmed') { item.state = 'unknown'; return null; }
        checking = false;
      }
      if (!item.contractId) {
        item.sent = true;
        const out = await send('contract-import', { organization_id: org, ...item.material, request_key: item.key });
        if (!UUID.test(out?.id || '')) { item.state = 'unknown'; return null; }
        item.contractId = out.id; flags.wrote = true;
      }
      item.state = 'unlinked';
      await send('facilities', { organization_id: org, facility_id: item.facility.id, contract_id: item.contractId, ...item.completes });
      Object.assign(item, { state: 'done', reason: null });
      return null;
    } catch (cause) {
      if (item.contractId) item.reason = definite(cause) ? cause.message : null;
      // O recibo não pôde ser lido: a tentativa anterior continua sem resposta, com a mesma chave.
      else if (checking) item.state = 'unknown';
      else if (notSent(cause)) Object.assign(item, { state: 'waiting', sent: false });
      else if (definite(cause)) Object.assign(item, { state: 'refused', sent: false, key: null, material: null, reason: cause.message });
      else item.state = 'unknown';
      return stopsBatch(cause);
    }
  }
  const run = batchRunner({ ctx, area, flags, saveOne, onFix: () => stepFill(),
    words: { done: (n) => `${plural(n, 'contrato registrado e vinculado', 'contratos registrados e vinculados')}.`, none: 'Nenhum contrato vinculado ainda.', state: RESULT,
      complete: 'A posição econômica já lê estes termos. Se ainda faltar algo, como o saldo na data, ela diz em cada operação.' },
    next: (chosen) => {
      const entity = chosen.map((item) => item.facility.legal_entity_id).find(Boolean);
      return entity ? el('a', { class: 'btn btn-primary', href: ctx.href(`/finance/twin.html?entidade=${encodeURIComponent(entity)}#cdi`) }, el('span', { class: 'btn-label', text: 'Ver posição econômica' })) : null;
    } });

  if (items.length) stepFill();
  else area.replaceChildren(emptyState({ compact: true, title: 'Nenhuma operação em CDI ou IPCA sem contrato', text: 'Toda operação ativa em CDI ou IPCA deste recorte já está ligada a um contrato.' }));
  form.addEventListener('input', () => { flags.dirty = true; error.hidden = true; });
  return batchDrawer({ ctx, area, flags, title: `Registrar contratos das operações em ${indexersText(present(items))}`, subtitle: 'Os termos que o cálculo do índice usa, contrato a contrato.', unsaved: 'Os contratos ainda não foram gravados.' });
}

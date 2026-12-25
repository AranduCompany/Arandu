// Contratos das operações em CDI, de uma vez: preencher, conferir e gravar. As regras do que entra estão em contract-batch.mjs; a
// gravação usa as mesmas funções do registro de um contrato (registro e, depois, vínculo com a operação).
import { el, formatDate, plural, percent, textSpan } from '../core.js';
import { button, confirmDialog, drawer, emptyState, field, loading, mutedText, onSubmit, rateControl, sessionLink } from '../ui.js';
import { CALENDARS, contractFromOperation, operationsWithoutContract } from '../../../lib/finance/contract-batch.mjs';
import { DI_CONVENTIONS, contractTermFields } from '../../../lib/finance/contract-terms.mjs';
import { operationActionHref } from '../../../lib/finance/intent-actions.mjs';
import { entityName } from './entities.js';
import { alertBox, picker, showError } from './import-common.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CONVENTION_LABELS = contractTermFields('credit').find((spec) => spec.key === 'di_convention').labels;
const RESULT = {
  done: 'Contrato registrado e vinculado', unlinked: 'Contrato registrado, ainda sem o vínculo com a operação', refused: 'Não registrado',
  unknown: 'O servidor não confirmou', waiting: 'Ainda não enviado'
};
const interest = ({ di_percentage: share, spread_pct_year: spread }) => (share === 100 ? `CDI + ${percent(spread, 4)} a.a.` : `${percent(share, 4)} do CDI${spread ? ` + ${percent(spread, 4)} a.a.` : ''}`);

/** @param {{ facilities: object[] }} options operações do recorte aberto na carteira. */
export function openContractBatch(ctx, entities, { facilities }) {
  const items = operationsWithoutContract(facilities, ctx.data.contracts || []).map(({ facility, existing }) => ({ facility, existing, state: null, key: null, material: null, contractId: null, sent: false, reason: null }));
  const area = el('div', { class: 'stack import-area', 'aria-live': 'polite' });
  let dirty = false, wrote = false, saving = false;
  const open = () => items.filter((item) => item.state === null || item.state === 'refused');

  // Uma vez para todos: é o que costuma ser igual no mesmo grupo de contratos. Nada vem escolhido.
  const convention = picker([['', 'Escolha a convenção'], ...DI_CONVENTIONS.map((key) => [key, CONVENTION_LABELS[key] ?? key])]);
  const calendar = picker([['', 'Escolha os feriados'], ...Object.entries(CALENDARS)]);
  const notice = el('input', { type: 'number', min: '0', max: '3650', step: '1', inputmode: 'numeric', placeholder: 'Ex.: 60' });
  const shared = {
    convention: field({ label: 'Convenção de cálculo do DI', control: convention, required: true }), calendar: field({ label: 'Feriados do calendário DI', control: calendar, required: true }),
    notice: field({ label: 'Aviso prévio de todos (dias)', control: notice, optionalLabel: true, hint: 'Vale para o contrato que ficar sem valor próprio.' })
  };

  function card(item) {
    const { facility, existing } = item;
    const controls = {
      di_percentage: rateControl({ name: 'di_percentage', max: 1000, decimals: 4 }), spread_pct_year: rateControl({ name: 'spread_pct_year', max: 100, decimals: 4, value: facility.spread_pct_year }),
      notice: el('input', { type: 'number', min: '0', max: '3650', step: '1', inputmode: 'numeric' }),
      starts_on: el('input', { type: 'date', value: facility.starts_on ?? '' }), ends_on: el('input', { type: 'date', value: facility.maturity_on ?? '' })
    };
    const labels = { di_percentage: 'Percentual do CDI (%)', spread_pct_year: 'Spread (% a.a.)', starts_on: 'Início', ends_on: 'Fim', notice: 'Aviso prévio (dias)' };
    item.fields = Object.fromEntries(Object.entries(controls).map(([key, control]) => [key, field({ label: labels[key], control, required: key !== 'notice', optionalLabel: key === 'notice' })]));
    item.controls = controls;
    // Contrato que já existe e ninguém usa pode ser o desta operação: a escolha de registrar outro é da pessoa.
    item.include = el('input', { type: 'checkbox', checked: !existing });
    const body = el('div', { class: 'batch-fields' }, Object.values(item.fields));
    const sync = () => { body.hidden = !item.include.checked; };
    item.include.addEventListener('change', sync); sync();
    return el('fieldset', { class: 'batch-item', dataset: { facility: facility.id } }, [
      el('legend', { class: 'sr-only', text: facility.name }),
      el('label', { class: 'check-row' }, [item.include, el('span', {}, [el('strong', { text: facility.name }),
        el('span', { class: 'row-sub', text: [facility.provider_name, facility.source_reference, entities.rows.length ? entityName(entities, facility.legal_entity_id) : null].filter(Boolean).join(' · ') })])]),
      existing ? el('p', { class: 'small' }, [textSpan(`${plural(existing, 'contrato desta instituição e empresa ainda não está ligado', 'contratos desta instituição e empresa ainda não estão ligados')} a nenhuma operação. Se um deles for o desta, `),
        el('a', { href: ctx.href(operationActionHref('vincular-contrato', facility.id)), text: 'vincule em vez de registrar outro' }), textSpan('.')]) : null,
      item.state === 'refused' ? el('p', { class: 'callout callout-warning compact', text: `Não registrado. ${item.reason ?? ''}`.trim() }) : null,
      body].filter(Boolean));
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
    form.replaceChildren(
      mutedText('Copie de cada contrato assinado. Número, moeda, valor e amortização vêm da operação registrada. O Arandu não presume nenhum destes termos.'),
      el('div', { class: 'import-mapping' }, [shared.convention, shared.calendar, shared.notice]),
      mutedText('Se um contrato usar outra convenção ou outros feriados, desmarque-o e registre pela operação.'),
      list, error, el('div', { class: 'form-actions' }, [button('Conferir contratos', { variant: 'primary', type: 'submit', iconName: 'arrowRight' })]));
    area.replaceChildren(form);
  }
  onSubmit(form, (event) => {
    event.preventDefault();
    const chosen = open().filter((item) => item.include.checked);
    if (!chosen.length) return showError(error, 'Marque ao menos uma operação.');
    const common = { convention: convention.value, calendar: calendar.value, notice: notice.value };
    const failures = [];
    for (const key of ['convention', 'calendar']) shared[key].setError('');
    for (const item of chosen) {
      const out = contractFromOperation(item.facility, Object.fromEntries(Object.entries(item.controls).map(([key, control]) => [key, control.value])), common);
      for (const [key, wrap] of Object.entries(item.fields)) { wrap.setError(out.errors[key] ?? ''); if (out.errors[key]) failures.push(item.controls[key]); }
      for (const key of ['convention', 'calendar']) if (out.errors[key]) { shared[key].setError(out.errors[key]); failures.unshift(key === 'convention' ? convention : calendar); }
      // Conteúdo novo é outra intenção; o mesmo conteúdo reenviado usa a mesma chave e não duplica.
      if (out.material && JSON.stringify(out.material) !== JSON.stringify(item.material)) Object.assign(item, { material: out.material, key: crypto.randomUUID() });
      item.notes = out.notes;
    }
    if (failures.length) { showError(error, `Falta completar ${plural(new Set(failures).size, 'campo', 'campos')}.`); (failures.includes(convention) ? convention : failures[0]).focus(); return undefined; }
    return stepReview(chosen);
  });

  // ------------------------------------------------------------- conferir
  function stepReview(chosen) {
    const save = button(`Registrar ${plural(chosen.length, 'contrato', 'contratos')}`, { variant: 'primary', iconName: 'check', onClick: () => run(chosen) });
    const title = el('h3', { class: 'card-title', tabindex: '-1', text: 'Confira antes de gravar' });
    area.replaceChildren(title,
      el('div', { class: 'table-card' }, el('table', { class: 'data-table compact import-preview' }, [
        el('thead', {}, el('tr', {}, ['Operação', 'Juros', 'Vigência', 'Aviso prévio'].map((text) => el('th', { scope: 'col', text })))),
        el('tbody', {}, chosen.map(({ facility, material, notes }) => el('tr', { dataset: { facility: facility.id } }, [
          el('td', { 'data-label': 'Operação', class: 'cell-primary' }, [el('strong', { text: facility.name }), el('span', { class: 'row-sub', text: facility.provider_name || '' }), ...notes.map((text) => el('span', { class: 'row-sub warn-text', text }))]),
          el('td', { 'data-label': 'Juros', text: interest(material.terms) }), el('td', { 'data-label': 'Vigência', text: `${formatDate(material.starts_on)} a ${formatDate(material.ends_on)}` }),
          el('td', { 'data-label': 'Aviso prévio', text: plural(material.renewal_notice_days, 'dia', 'dias') })])))])),
      mutedText(`Em todos: ${(CONVENTION_LABELS[convention.value] ?? '').toLowerCase()}; ${CALENDARS[calendar.value].toLowerCase()}. Cada contrato em vigor cria a tarefa de revisar a renovação. Nada foi gravado ainda.`),
      el('div', { class: 'form-actions' }, [button('Voltar e corrigir', { variant: 'ghost', onClick: stepFill }), save]));
    title.focus();
  }

  // --------------------------------------------------------------- gravar
  /** Registra e vincula um contrato. Resposta incerta nunca vira novo envio cego: o recibo da mesma chave é lido antes. */
  async function saveOne(item) {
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
        const out = await ctx.send('contract-import', { organization_id: org, ...item.material, request_key: item.key });
        if (!UUID.test(out?.id || '')) { item.state = 'unknown'; return null; }
        item.contractId = out.id; wrote = true;
      }
      item.state = 'unlinked';
      await ctx.send('facilities', { organization_id: org, facility_id: item.facility.id, contract_id: item.contractId });
      Object.assign(item, { state: 'done', reason: null });
      return null;
    } catch (cause) {
      const definite = cause.status >= 400 && cause.status < 500;
      if (item.contractId) item.reason = definite ? cause.message : null;
      // O recibo não pôde ser lido: a tentativa anterior continua sem resposta, com a mesma chave.
      else if (checking) item.state = 'unknown';
      else if (cause.status === 401 || (cause.status === 0 && !cause.code)) Object.assign(item, { state: 'waiting', sent: false });
      else if (definite) Object.assign(item, { state: 'refused', sent: false, key: null, material: null, reason: cause.message });
      else item.state = 'unknown';
      // Sessão vencida ou sem conexão: insistir nas seguintes só repetiria a falha.
      return cause.status === 401 || !cause.status ? cause : null;
    }
  }
  async function run(chosen, first = true) {
    if (saving) return;
    if (first) for (const item of chosen) item.state = 'waiting';
    const queue = chosen.filter((item) => !['done', 'refused'].includes(item.state));
    let stop = null;
    saving = true;
    for (const [at, item] of queue.entries()) {
      area.replaceChildren(loading(`Registrando ${at + 1} de ${queue.length}: ${item.facility.name}`));
      stop = await saveOne(item);
      if (stop) break;
    }
    saving = false; dirty = false;
    stepResult(chosen, stop);
  }
  function stepResult(chosen, stop) {
    const left = chosen.filter((item) => item.state !== 'done'), retry = left.filter((item) => item.state !== 'refused'), done = chosen.length - left.length;
    const entity = [...new Set(chosen.map((item) => item.facility.legal_entity_id).filter(Boolean))];
    const again = button('Continuar o que faltou', { variant: 'primary', iconName: 'refresh', onClick: () => run(chosen, false) });
    area.replaceChildren(...[
      el('div', { class: `callout callout-${left.length ? 'warning' : 'success'}`, role: 'status', text: `${done ? `${plural(done, 'contrato registrado e vinculado', 'contratos registrados e vinculados')}.` : 'Nenhum contrato vinculado ainda.'}${left.length ? ` ${plural(left.length, 'ficou pendente', 'ficaram pendentes')}.` : ''}` }),
      stop && sessionLink(stop) ? el('p', { class: 'small' }, [textSpan('Sua sessão expirou. '), sessionLink(stop)]) : null,
      left.length ? el('ul', { class: 'plain-list small' }, left.map((item) => el('li', { text: `${item.facility.name}: ${RESULT[item.state]}.${item.reason ? ` ${item.reason}` : ''}` }))) : null,
      retry.some((item) => item.state === 'unknown') ? mutedText('Continuar confere primeiro o que o servidor já gravou. Nada é duplicado.') : null,
      !left.length ? mutedText('A posição econômica já lê estes termos. Se ainda faltar algo, como o saldo na data, ela diz em cada operação.') : null,
      el('div', { class: 'form-actions' }, [
        left.some((item) => item.state === 'refused') ? button('Corrigir os recusados', { variant: 'ghost', onClick: () => { for (const item of left) if (item.state === 'refused') item.node = null; stepFill(); } }) : null,
        retry.length ? again : null,
        done && !retry.length && entity.length ? el('a', { class: 'btn btn-primary', href: ctx.href(`/finance/twin.html?entidade=${encodeURIComponent(entity[0])}#cdi`) }, el('span', { class: 'btn-label', text: 'Ver posição econômica' })) : null].filter(Boolean))
    ].filter(Boolean));
  }

  if (items.length) stepFill();
  else area.replaceChildren(emptyState({ compact: true, title: 'Nenhuma operação em CDI sem contrato', text: 'Toda operação ativa em CDI deste recorte já está ligada a um contrato.' }));
  form.addEventListener('input', () => { dirty = true; });
  return drawer({
    title: 'Registrar contratos das operações em CDI', subtitle: 'Os termos que o cálculo do CDI usa, contrato a contrato.', className: 'drawer-wide import-drawer', body: area,
    confirmClose: () => (saving ? false : !dirty || confirmDialog({ title: 'Descartar o que foi preenchido?', description: 'Os contratos ainda não foram gravados.', confirmLabel: 'Descartar', tone: 'danger' })),
    onClose: () => { if (wrote) ctx.reload(); }
  });
}

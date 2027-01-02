// Pagamentos de várias operações, de uma vez: a lista traz as parcelas que venceram sem lançamento, por mês e por instituição, e a pessoa
// marca as que encontrou no extrato. As regras estão em payment-batch.mjs; a gravação é a mesma do formulário de uma operação.
import { el, formatDate, moneyIn, plural, textSpan, todayIso } from '../core.js';
import { button, emptyState, errorState, field, linkButton, loading, moneyBlocked, moneyControl, mutedText, onSubmit } from '../ui.js';
import { wholeMoney } from '../../../lib/finance/display-text.mjs';
import { portfolioHref } from '../../../lib/finance/intent-actions.mjs';
import { installmentsToPay, paymentsOf, paymentToSend, readPaid, totalsToSend } from '../../../lib/finance/payment-batch.mjs';
import { PAYMENT_FIELDS, PAYMENT_SOURCES } from '../../../lib/finance/payment-ledger.mjs';
import { batchDrawer, batchItem, batchRunner, definite, notSent, openItems, stopsBatch } from './batch-common.js';
import { entityName, GROUP } from './entities.js';
import { alertBox, picker, showError } from './import-common.js';
import { reviewersText } from './payment-review.js';
import { missingReviewer } from './shared/people.js';

const RESULT = { refused: 'Não registrado', unknown: 'O servidor não confirmou', waiting: 'Ainda não enviado' };
const LABEL = Object.fromEntries(PAYMENT_FIELDS);
const LINKED = ['ipca', 'igpm'];
/** Acima disto, a planilha dá menos trabalho do que marcar uma a uma. */
const MANY = 20;
const monthName = (month) => new Date(`${month}-01T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** @param {{ facilities: object[], entity: string|null }} options operações do recorte aberto na carteira e a empresa dele. */
export function openPaymentBatch(ctx, entities, { facilities, entity = null }) {
  const today = todayIso();
  const area = el('div', { class: 'stack import-area', 'aria-live': 'polite' });
  const flags = { dirty: false, wrote: false, saving: false };
  let items = [], own = new Map();
  const live = facilities.filter((row) => ['active', 'matured'].includes(row.status));

  // ------------------------------------------------------------ preencher
  const source = picker(Object.entries(PAYMENT_SOURCES), { value: 'bank_statement' });
  source.value = 'bank_statement';
  const reference = el('input', { maxlength: '200', placeholder: 'Ex.: extratos de dezembro' }), evidence = el('input', { maxlength: '200', placeholder: 'Ex.: pasta de comprovantes de dezembro' });
  const shared = { reference: field({ label: 'Referência da fonte', control: reference, required: true }), evidence: field({ label: 'Comprovantes', control: evidence, required: true }) };
  for (const wrap of Object.values(shared)) wrap.addEventListener('input', () => wrap.setError(''));
  const common = el('div', { class: 'batch-fields' }, [field({ label: 'De onde veio o dado', control: source }), shared.reference, shared.evidence]);

  function row(item) {
    const { facility } = item, unit = facility.currency === 'BRL' ? '' : ` em ${facility.currency}`;
    // Recusado pelo servidor volta marcado e com o que a pessoa digitou, para ela mudar só o que precisa.
    const kept = item.state === 'refused' ? { paid_on: item.controls.paid_on.value, ...item.read.values } : { paid_on: item.due_on ?? '', principal_amount: item.principal };
    const c = item.controls = { paid_on: el('input', { type: 'date', max: today, value: kept.paid_on }), ...Object.fromEntries(PAYMENT_FIELDS.map(([key]) => [key, moneyControl({ decimals: 2, value: kept[key] ?? null })])) };
    item.fields = { paid_on: field({ label: 'Pago em', control: c.paid_on, required: true }), ...Object.fromEntries(PAYMENT_FIELDS.map(([key, label]) => [key, field({ label: `${label}${unit}`, control: c[key] })])) };
    const main = ['paid_on', 'principal_amount', 'interest_amount', ...(LINKED.includes(facility.indexer) ? ['monetary_correction_amount'] : [])], rest = PAYMENT_FIELDS.map(([key]) => key).filter((key) => !main.includes(key));
    item.more = el('details', { class: 'inline-details', open: rest.some((key) => (kept[key] ?? null) !== null) }, [el('summary', { text: capital(new Intl.ListFormat('pt-BR').format(rest.map((key) => LABEL[key].toLowerCase()))) }), el('div', { class: 'batch-fields' }, rest.map((key) => item.fields[key]))]);
    return batchItem(item, { checked: item.added || item.state === 'refused', sub: [item.due_on ? `Parcela de ${moneyIn(item.principal, facility.currency)}, vencida em ${formatDate(item.due_on)}` : 'Sem parcela no cronograma: a competência é o mês do pagamento',
      item.added ? facility.provider_name : null, entities.rows.length > 1 ? entityName(entities, facility.legal_entity_id) : null], body: el('div', { class: 'stack' }, [el('div', { class: 'batch-fields' }, main.map((key) => item.fields[key])), item.more]) });
  }

  const error = alertBox(), list = el('div', { class: 'stack' }), extra = el('div', { class: 'stack' });
  const form = el('form', { class: 'stack', id: 'payment-batch-form', novalidate: true });
  const other = picker([['', 'Escolha a operação'], ...live.map((facility) => [facility.id, `${facility.name}${facility.provider_name ? `, ${facility.provider_name}` : ''}`])]);
  const include = button('Incluir', { onClick: () => {
    const facility = live.find((one) => one.id === other.value);
    if (!facility) return other.focus();
    const item = { facility, month: null, due_on: null, principal: null, recorded: own.get(facility.id) ?? [], label: `${facility.name}, sem parcela`, added: true, state: null, reason: null };
    items.push(item); other.value = ''; flags.dirty = true; drawExtra();
    return item.controls.paid_on.focus();
  } });
  function drawExtra() {
    const added = openItems(items).filter((item) => item.added);
    extra.replaceChildren(...[el('h3', { class: 'card-title', text: 'Pagamento fora do cronograma' }), mutedText('Só juros, tarifa ou amortização extra. Também serve para operação sem cronograma.'),
      ...added.map((item) => item.node ??= row(item)), el('div', { class: 'batch-add' }, [field({ label: 'Operação', control: other }), include])]);
  }
  const months = new Map();
  function stepFill() {
    const open = openItems(items).filter((item) => !item.added), groups = new Map();
    for (const item of open) groups.set(item.month, [...(groups.get(item.month) ?? []), item]);
    list.replaceChildren(...(open.length ? [...groups].map(([month, rows], at) => {
      const banks = new Map();
      for (const item of rows) { const name = item.facility.provider_name || 'Instituição não informada'; banks.set(name, [...(banks.get(name) ?? []), item.node ??= row(item)]); }
      const fold = el('details', { class: 'eco-details batch-month', open: months.get(month)?.open ?? at === 0 }, [
        el('summary', {}, [el('strong', { text: capital(monthName(month)) }), textSpan(` · ${plural(rows.length, 'parcela', 'parcelas')}`)]),
        ...[...banks].map(([name, nodes]) => el('section', { class: 'stack' }, [el('h3', { class: 'card-title', text: name }), ...nodes]))]);
      months.set(month, fold);
      return fold;
    }) : [emptyState({ compact: true, title: 'Nenhuma parcela vencida sem pagamento', text: 'Operação sem cronograma de principal não aparece aqui.' })]));
    drawExtra(); error.hidden = true;
    form.replaceChildren(...[mutedText('Marque só o que encontrou no extrato e confira os valores. O principal vem do cronograma; os juros, do comprovante.'),
      open.length > MANY ? el('p', { class: 'small' }, [textSpan('São muitas parcelas. '), el('a', { href: ctx.href(portfolioHref(entity, 'importar-pagamentos')), text: 'Importar de uma planilha' }), textSpan(' pode ser mais rápido.')]) : null,
      common, list, extra, error, el('div', { class: 'form-actions' }, [button('Conferir pagamentos', { variant: 'primary', type: 'submit', iconName: 'arrowRight' })])].filter(Boolean));
    area.replaceChildren(form);
  }
  const reveal = (item) => { for (let node = item.node.parentElement; node && node !== form; node = node.parentElement) if (node.matches('details')) node.open = true; };
  onSubmit(form, (event) => {
    event.preventDefault();
    const chosen = openItems(items).filter((item) => item.include.checked);
    if (!chosen.length) return showError(error, 'Marque ao menos um pagamento.');
    const failures = [];
    for (const [key, control] of [['reference', reference], ['evidence', evidence]]) {
      const text = control.value.trim(), problem = text.length < 3 ? 'Informe ao menos 3 letras.' : /[<>]/.test(text) ? 'Tire os sinais < e >.' : '';
      shared[key].setError(problem); if (problem) failures.push(control);
    }
    const unread = chosen.filter((item) => { reveal(item); return moneyBlocked(item.node); });
    if (unread.length) return showError(error, 'Há valor que não foi entendido.');
    for (const item of chosen) {
      item.read = readPaid(item, Object.fromEntries(Object.entries(item.controls).map(([key, control]) => [key, control.value])), today);
      for (const [key, wrap] of Object.entries(item.fields)) { wrap.setError(item.read.errors[key] ?? ''); if (item.read.errors[key]) failures.push(item.controls[key]); }
    }
    if (failures.length) { showError(error, `Falta acertar ${plural(failures.length, 'campo', 'campos')}.`); failures[0].focus(); return undefined; }
    return stepReview(chosen);
  });

  // ------------------------------------------------------------- conferir
  const COLUMNS = [['Principal', ['principal_amount']], ['Juros', ['interest_amount']], ['Outros', ['monetary_correction_amount', 'fees_amount', 'charges_amount']]];
  function stepReview(chosen) {
    const title = el('h3', { class: 'card-title', tabindex: '-1', text: 'Confira antes de gravar' });
    const amounts = ({ facility, read }, keys) => { const known = keys.filter((key) => read.values[key] !== null);
      return el('div', {}, known.length ? known.map((key) => el('span', { class: 'batch-line', text: `${keys.length > 1 ? `${LABEL[key]}: ` : ''}${moneyIn(read.values[key].toFixed(2), facility.currency)}` })) : textSpan('Não informado')); };
    const rest = chosen.some((item) => COLUMNS[2][1].some((key) => item.read.values[key] !== null)), columns = rest ? COLUMNS : COLUMNS.slice(0, 2);
    const totals = totalsToSend(chosen.map((item) => ({ facility: item.facility, total: item.read.total })));
    area.replaceChildren(title, mutedText(`${PAYMENT_SOURCES[source.value]}: ${reference.value.trim()}. Comprovantes: ${evidence.value.trim()}.`),
      el('div', { class: 'table-card' }, el('table', { class: 'data-table compact import-preview' }, [
        el('thead', {}, el('tr', {}, [el('th', { scope: 'col', text: 'Pagamento' }), ...[...columns.map(([name]) => name), 'Total'].map((text) => el('th', { scope: 'col', class: 'num', text }))])),
        el('tbody', {}, chosen.map((item) => el('tr', { dataset: { facility: item.facility.id } }, [
          el('td', { 'data-label': 'Pagamento', class: 'cell-primary' }, [el('strong', { text: item.facility.name }), el('span', { class: 'row-sub', text: `${capital(monthName(item.read.competence.slice(0, 7)))}, pago em ${formatDate(item.controls.paid_on.value)}` }),
            ...item.read.notes.map((note) => el('span', { class: `row-sub${note.tone === 'warn' ? ' warn-text' : ''}`, text: wholeMoney(note.text) }))]),
          ...columns.map(([name, keys]) => el('td', { 'data-label': name, class: 'num' }, amounts(item, keys))),
          el('td', { 'data-label': 'Total', class: 'num' }, el('strong', { text: moneyIn(item.read.total, item.facility.currency) }))])))])),
      el('p', { class: 'small', 'data-testid': 'payment-batch-total' }, [textSpan('Total a lançar: '), el('strong', { text: totals.map((one) => moneyIn(one.total, one.currency)).join(' e ') }), textSpan('. Compare com o extrato. Nada foi gravado ainda.')]),
      el('div', { class: 'form-actions' }, [button('Voltar e corrigir', { variant: 'ghost', onClick: stepFill }),
        button(`Registrar ${plural(chosen.length, 'pagamento', 'pagamentos')}`, { variant: 'primary', iconName: 'check', onClick: () => run(chosen) })]));
    title.focus();
  }

  // --------------------------------------------------------------- gravar
  /** Reenviar é seguro: o servidor reconhece o mesmo pagamento pela operação, fonte, competência e data, e devolve o que já existe. */
  async function saveOne(item, send) {
    try {
      item.sent ??= paymentToSend(item, item.read, { source_type: source.value, source_reference: reference.value.trim(), evidence_reference: evidence.value.trim() }, item.controls.paid_on.value);
      await send('facility-payments', item.sent);
      Object.assign(item, { state: 'done', reason: null }); flags.wrote = true;
      return null;
    } catch (cause) {
      if (notSent(cause)) item.state = 'waiting';
      else if (definite(cause)) Object.assign(item, { state: 'refused', sent: null, reason: cause.message });
      else item.state = 'unknown';
      return stopsBatch(cause);
    }
  }
  const words = { done: (n) => `${plural(n, 'pagamento registrado', 'pagamentos registrados')}.`, none: 'Nenhum pagamento registrado ainda.', state: RESULT, complete: `Falta outra pessoa conferir cada um. ${reviewersText(ctx)}`.trim(),
    after: () => missingReviewer(ctx, 'É preciso outro administrador ou gestor financeiro.') };
  const run = batchRunner({ ctx, area, flags, saveOne, onFix: () => stepFill(), words,
    next: () => linkButton('Ver contra o cronograma', ctx.href(`/finance/spend.html${entity && entity !== GROUP ? `?entidade=${encodeURIComponent(entity)}` : ''}#cronograma`), { variant: 'primary' }) });

  // ----------------------------------------------------------------- ler
  async function load() {
    area.replaceChildren(loading('Procurando parcelas vencidas sem pagamento…'));
    try {
      const read = await ctx.api(`facility-payments/open?organization_id=${encodeURIComponent(ctx.organization.id)}`);
      own = paymentsOf(read.payments);
      items = installmentsToPay({ facilities: live, installments: read.installments, payments: read.payments }).flatMap(({ month, rows }) => rows.map((one) => ({ ...one, label: `${one.facility.name}, ${monthName(month)}`, added: false, state: null, reason: null })));
      if (live.length) stepFill();
      else area.replaceChildren(emptyState({ compact: true, title: 'Nenhuma operação neste recorte', text: 'Registre a dívida na carteira para lançar os pagamentos dela.' }));
    } catch (cause) { area.replaceChildren(errorState({ title: 'Não foi possível ler as parcelas', error: cause, onRetry: load })); }
  }
  load();
  form.addEventListener('input', () => { flags.dirty = true; error.hidden = true; });
  return batchDrawer({ ctx, area, flags, title: 'Registrar pagamentos', subtitle: 'As parcelas que venceram e ainda não têm lançamento.', unsaved: 'Os pagamentos digitados ainda não foram gravados.' });
}

// Cronograma declarado de uma operação. As parcelas gravadas vêm na abertura; sem elas, a pessoa informa as condições do
// contrato e confere cada parcela antes de gravar. O servidor cria uma versão nova e a anterior fica no histórico.
import { el, formatDate, plural, textSpan, todayIso } from '../core.js';
import { button, errorState, field, loading, moneyControl, mutedText, rateControl } from '../ui.js';
import { FILL_PERIODS, FILL_SYSTEMS, fillSchedule, fillSystemsFor, installmentsUntil, scheduleCheck } from '../../../lib/finance/schedule-fill.mjs';
import { conditionsFromContract } from '../../../lib/finance/schedule-batch.mjs';
import { SCHEDULE_COVERAGE } from '../../../lib/finance/schedule-import-fields.mjs';
import { amount } from './portfolio-shared.js';

const input = (name, attrs = {}) => el('input', { name, type: 'number', min: '0', step: 'any', ...attrs });
const select = (name, options) => el('select', { name }, options.map(([value, text]) => el('option', { value, text })));

export function openScheduleForm(ctx, facility, { drawerFor, onSheet, onSaved }) {
  const form = el('form', { class: 'stack', id: 'schedule-form', novalidate: true });
  let current = null; // versão, parcelas e saldo lidos na abertura
  let pendingFill = () => null; // o botão de preencher, quando as condições já bastam e as parcelas não foram montadas
  const rows = el('ol', { class: 'schedule-rows', role: 'list' });
  const status = el('div', { class: 'schedule-check', role: 'status' });
  const money = (cents) => amount(cents / 100, facility.currency, 2);

  function addRow(item = null) {
    const due = el('input', { type: 'date', 'aria-label': 'Vencimento da parcela', value: item?.due_on ?? '' });
    const principal = moneyControl({ 'aria-label': 'Principal da parcela', value: item?.principal_amount });
    const row = el('li', { class: 'fee-row' }, [due, principal, button('Remover', { size: 'sm', variant: 'ghost', onClick: () => { row.remove(); check(); } })]);
    row.read = () => (due.value && principal.value !== '' && principal.validity.valid ? { due_on: due.value, principal_amount: Number(principal.value) } : null);
    row.due = due;
    row.gap = () => (!principal.validity.valid || (due.value && principal.value === '') ? principal : principal.value !== '' && !due.value ? due : null);
    rows.append(row);
    return row;
  }
  const typed = () => [...rows.children].map((row) => row.read()).filter(Boolean);
  // O que impede o registro é dito junto da lista, com o foco na parcela a corrigir.
  const refusal = el('p', { class: 'field-error', role: 'alert', hidden: true });
  const accept = () => { refusal.hidden = true; for (const control of rows.querySelectorAll('[aria-invalid]')) control.removeAttribute('aria-invalid'); };
  const refuse = (text, control, wrong = true) => { accept(); refusal.textContent = text; refusal.hidden = false; if (wrong) control?.setAttribute('aria-invalid', 'true'); control?.focus(); return false; };
  // A soma contra o saldo, pela regra do calendário: o que não fecha é dito antes de gravar.
  function check() {
    accept();
    const items = typed();
    if (!items.length) { status.replaceChildren(); return; }
    const read = scheduleCheck(items, { balance: current.balance, today: todayIso() });
    const balance = current.balance?.outstanding_amount != null ? `saldo de ${amount(current.balance.outstanding_amount, facility.currency, 2)} em ${formatDate(current.balance.as_of)}` : null;
    const lines = [`${plural(read.count, 'parcela', 'parcelas')}, ${money(read.total_cents)} de principal${read.past ? `; ${plural(read.past, 'já venceu', 'já venceram')}` : ''}.`];
    const problems = read.repeated ? [`Há mais de uma parcela em ${formatDate(read.repeated)}: some as do mesmo dia.`] : read.reasons.map((code) => SCHEDULE_COVERAGE[code]).filter(Boolean);
    if (!problems.length && read.left_cents === 0) lines.push(`As parcelas futuras fecham com o ${balance}.`);
    if (!problems.length && read.left_cents > 0) problems.push(`Faltam ${money(read.left_cents)} para o ${balance}. Esse valor fica sem data nos vencimentos.`);
    status.replaceChildren(mutedText(lines.join(' ')), ...problems.map((text) => el('p', { class: 'callout callout-warning compact', text })));
  }

  /** Condições do contrato → parcelas à vista. Substitui o que estiver na lista, sem gravar. */
  function filler() {
    const systems = fillSystemsFor(facility.indexer), known = conditionsFromContract(facility, current.contract, current.balance?.as_of);
    const c = {
      system: select('fill_system', [['', 'Escolha, como está no contrato'], ...systems.map((key) => [key, FILL_SYSTEMS[key]])]),
      total: moneyControl({ name: 'fill_total', value: current.balance?.outstanding_amount }), first: el('input', { name: 'fill_first', type: 'date', value: known.first }),
      every: select('fill_every', FILL_PERIODS), count: input('fill_count', { min: '1', step: '1' }), rate: rateControl({ name: 'fill_rate' })
    };
    c.system.value = known.system;
    const first = field({ label: 'Primeira parcela', control: c.first }), every = field({ label: 'Periodicidade', control: c.every }), count = field({ label: 'Número de parcelas', control: c.count });
    const rate = field({ label: 'Taxa mensal (%)', control: c.rate, hint: 'A do contrato. Só divide a prestação entre principal e juros; não é gravada.' });
    const problem = el('p', { class: 'field-error', role: 'alert', hidden: true });
    let counted = false;
    const suggest = () => { if (!counted) c.count.value = installmentsUntil(c.first.value, facility.maturity_on, Number(c.every.value)) ?? ''; };
    const shape = () => {
      const system = c.system.value;
      rate.hidden = system !== 'price'; every.hidden = system === 'price' || system === 'bullet'; count.hidden = system === 'bullet';
      if (system === 'price') c.every.value = '1';
      first.querySelector('label').textContent = system === 'bullet' ? 'Vencimento' : 'Primeira parcela';
      // A data sugerida muda com o sistema: no pagamento único é o vencimento, nos outros a próxima parcela. A que a pessoa digitou fica.
      if (system === 'bullet' && (!c.first.value || c.first.value === known.first)) c.first.value = facility.maturity_on ?? '';
      else if (system !== 'bullet' && known.first && c.first.value === facility.maturity_on) c.first.value = known.first;
      suggest();
    };
    c.count.addEventListener('input', () => { counted = c.count.value !== ''; });
    for (const control of [c.first, c.every]) control.addEventListener('change', suggest);
    c.system.addEventListener('change', shape);
    shape();
    const fill = button('Preencher parcelas', { size: 'sm', onClick: () => {
      const made = fillSchedule({ system: c.system.value, total: c.total.value, first: c.first.value, count: c.count.value === '' ? NaN : Number(c.count.value), every: Number(c.every.value), monthlyRate: c.rate.value });
      problem.hidden = made.ok; problem.textContent = made.ok ? '' : made.reason;
      if (!made.ok) return;
      rows.replaceChildren(); made.items.forEach(addRow); check();
      status.scrollIntoView({ block: 'nearest' });
    } });
    pendingFill = () => (c.system.value && c.first.value && (c.system.value === 'bullet' || c.count.value !== '') ? fill : null);
    return el('details', { class: 'eco-details schedule-fill', ...(current.items.length || known.own ? {} : { open: '' }) }, [el('summary', { text: 'Preencher pelas condições do contrato' }), el('div', { class: 'stack' }, [
      ...(known.note ? [mutedText(known.note)] : []),
      el('div', { class: 'form-grid' }, [field({ label: 'Como o principal é pago', control: c.system, className: 'span-2',
        hint: systems.includes('price') || known.own ? null : 'Com taxa variável, o principal da prestação fixa (Price) muda com o índice. Nesse caso, use a planilha da instituição.' }),
      field({ label: `Principal a distribuir (${facility.currency})`, control: c.total, hint: current.balance?.outstanding_amount != null ? `Último saldo, de ${formatDate(current.balance.as_of)}.` : null }), first, every, count, rate]),
      problem, el('div', { class: 'row-actions' }, fill), mutedText('As parcelas aparecem abaixo para você conferir com o contrato. Dia que não é útil não é ajustado.')])]);
  }

  // A planilha não depende da leitura do cronograma atual: o caminho fica aberto também quando ela falha.
  const sheet = () => button('Importar de uma planilha', { size: 'sm', variant: 'ghost', iconName: 'download', onClick: () => { panel.close(); onSheet(); } });
  async function open() {
    form.replaceChildren(loading());
    try {
      const read = await ctx.api(`facility-schedule?facility_id=${encodeURIComponent(facility.id)}`);
      if (!Array.isArray(read.items)) throw new Error('O cronograma atual não pôde ser lido.');
      current = read;
    } catch (error) { form.replaceChildren(errorState({ error, onRetry: open }), el('div', { class: 'row-actions' }, sheet())); return; }
    current.items.forEach(addRow);
    if (!current.items.length) addRow();
    const own = current.items.length ? null : conditionsFromContract(facility, current.contract, current.balance?.as_of).own;
    form.replaceChildren(...[
      mutedText(current.version ? `Versão ${current.version}, com ${plural(current.items.length, 'parcela', 'parcelas')}. Ao registrar, a lista abaixo vira a versão ${current.version + 1}; a anterior continua no histórico.` : 'Só o principal de cada parcela, sem juros nem correção.'),
      own ? el('div', { class: 'callout callout-info compact' }, el('div', { class: 'stack' }, [el('p', { text: own }), el('div', { class: 'row-actions' }, button('Importar da planilha', { size: 'sm', iconName: 'download', onClick: () => { panel.close(); onSheet(); } }))])) : null,
      filler(),
      el('div', { class: 'schedule-list' }, [el('div', { class: 'fee-row schedule-head', 'aria-hidden': 'true' }, [textSpan('Vencimento'), textSpan(`Principal (${facility.currency})`)]), rows]), refusal, status,
      el('div', { class: 'row-actions' }, [button('Adicionar parcela', { size: 'sm', iconName: 'plus', onClick: () => addRow().querySelector('input').focus() }), own ? null : sheet()].filter(Boolean))].filter(Boolean));
    check();
  }
  rows.addEventListener('input', check);

  const panel = drawerFor({ title: `Cronograma de ${facility.name}`, form, label: 'Registrar cronograma', onSubmit: async () => {
    if (!current) return false;
    const items = typed();
    const gap = [...rows.children].map((row) => row.gap()).find(Boolean), repeated = scheduleCheck(items, { today: todayIso() }).repeated;
    if (gap) return refuse('Há parcela sem data ou sem valor. Complete ou remova.', gap);
    const asked = items.length ? null : pendingFill();
    if (asked) return refuse('As condições foram informadas, mas as parcelas ainda não. Use "Preencher parcelas" e confira antes de registrar.', asked, false);
    if (!items.length) return refuse('Informe ao menos uma parcela com data e principal.', (rows.firstElementChild ?? addRow()).due);
    if (repeated) return refuse('Há duas parcelas na mesma data. Some as do mesmo dia.', [...rows.children].filter((row) => row.due.value === repeated).at(-1)?.due);
    await ctx.send('facility-schedule', { facility_id: facility.id, expected_version: current.version, items });
    onSaved();
    return true;
  } });
  open();
  return panel;
}

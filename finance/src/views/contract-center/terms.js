// Termos contratuais por categoria: valor, lista e editor (semântica do catálogo canônico).
// Extraído de views/contract-center.js (v7.0).

import { el, formatDate, plural, money, moneyIn, percent, enumLabel } from '../../core.js';
import { button, field, catalogControl, moneyControl, mutedText } from '../../ui.js';
import { FEE_UNITS, MONTHLY_SCHEDULE, contractTermFields, indexTermGaps } from '../../../../lib/finance/contract-terms.mjs';
import { nationalBankHolidaysBetween } from '../../../../lib/finance/brazil-bank-holidays.mjs';
import { holidaysText, mergeHolidays } from '../../../../lib/finance/holidays-text.mjs';

const FEE_UNIT_LABELS = {
  per_month: 'por mês', per_transaction: 'por transação', per_item: 'por item', percent_of_volume: '% do volume',
  percent_of_amount: '% do valor', one_off: 'única', per_year: 'por ano'
};

export function termValue(spec, value, currency) {
  if (value === null || value === undefined || value === '') return null;
  if (spec.type === 'fees') return value.map((fee) => `${fee.service}: ${fee.unit.startsWith('percent') ? percent(fee.amount) : money(fee.amount)} ${FEE_UNIT_LABELS[fee.unit] || fee.unit}`).join(' · ');
  if (spec.type === 'money') return currency && currency !== 'BRL' ? moneyIn(value, currency) : money(value);
  if (spec.type === 'percent') return percent(value, 4); // taxa contratual tem até quatro casas
  if (spec.type === 'enum') return spec.labels?.[value] ?? enumLabel(value);
  if (spec.key === 'di_calendar') {
    const days = value === 'nenhum' ? [] : String(value).split(',').map((day) => day.trim()).sort();
    return days.length ? `${plural(days.length, 'data', 'datas')}, de ${formatDate(days[0])} a ${formatDate(days.at(-1))}` : 'Nenhum feriado declarado';
  }
  return String(value);
}

export function termsList(category, terms, currency) {
  const rows = contractTermFields(category).map((spec) => [spec, termValue(spec, terms?.[spec.key], terms?.currency || currency)]).filter(([, value]) => value !== null);
  if (!rows.length) return el('p', { class: 'muted', text: 'Nenhum termo registrado ainda.' });
  return el('dl', { class: 'deflist deflist-2' }, rows.map(([spec, value]) => el('div', { class: 'deflist-row' }, [el('dt', { text: spec.label }), el('dd', { text: value })])));
}

// Como ler no contrato o que os cálculos de CDI e IPCA exigem. É orientação de leitura: nenhum campo recebe valor por causa dela.
const TERM_HINTS = {
  spread_pct_year: 'Em "110% do CDI", sem acréscimo, informe 0.',
  di_calendar: 'Datas DD/MM/AAAA separadas por vírgula, ou "nenhum".',
  di_percentage: 'Em "CDI + 2,9% a.a.", informe 100 aqui e 2,9 no spread. Em "110% do CDI", informe 110.',
  ipca_lag_months: 'Parcela de julho corrigida pelo IPCA de junho: 1. Pelo de maio: 2. Pelo do próprio mês: 0.',
  ipca_negative_policy: 'O que o contrato faz num mês de IPCA negativo: reduzir o saldo ou contar como zero.',
  payment_schedule: 'Os cálculos leem daqui só o pagamento mensal, sem carência, no fim do período. Outro texto fica como registro.'
};
// Termos que só existem num índice. Com outro índice escolhido, o campo vazio sai da tela; campo com valor continua à vista.
const TERM_INDEXER = { di_percentage: 'cdi', di_convention: 'cdi', di_calendar: 'cdi', ipca_convention: 'ipca', ipca_lag_months: 'ipca', ipca_negative_policy: 'ipca' };
// O contrato guarda as datas em AAAA-MM-DD; na tela, elas aparecem e são digitadas em DD/MM/AAAA.
const CALENDAR_LIMIT = 2000;
const shownTerm = (key, value) => (key === 'di_calendar' && holidaysText(value).ok ? mergeHolidays(value) : value);
const storedTerm = (key, value) => (key === 'di_calendar' && holidaysText(value).ok ? holidaysText(value).value : value);

/**
 * Editor de termos do catálogo (com tarifas como linhas). `period` devolve a vigência do contrato ({ from, to }), usada só pelo botão que
 * escreve os feriados bancários nacionais no calendário do CDI. O texto fica à vista e pode ser editado antes de gravar.
 */
export function termsEditor(category, initial = {}, { period = null } = {}) {
  const wrap = el('div', { class: 'field-grid terms-editor' });
  const controls = new Map();
  for (const spec of contractTermFields(category)) {
    if (spec.type === 'fees') continue;
    const control = spec.type === 'currency' ? el('input', { name: spec.key, maxlength: '3', class: 'input-short', value: initial[spec.key] || '' }) : catalogControl(spec, initial[spec.key] === undefined || initial[spec.key] === null ? null : shownTerm(spec.key, initial[spec.key]));
    const row = field({ label: spec.label, control, optionalLabel: true, hint: TERM_HINTS[spec.key] ?? null, className: spec.type === 'text' && (spec.max ?? 0) > 400 ? 'span-2' : '' });
    controls.set(spec.key, { spec, control, row });
    if (spec.key === 'di_calendar') { control.removeAttribute('maxlength'); if (period) row.append(el('div', {}, holidaysButton(control, row))); }
    if (spec.key === 'payment_schedule' && category === 'credit') row.append(el('div', {}, scheduleButton(control, row)));
    wrap.append(row);
  }
  function showIndexTerms() {
    const chosen = controls.get('indexer')?.control.value;
    for (const [key, own] of Object.entries(TERM_INDEXER)) {
      const entry = controls.get(key);
      if (entry) entry.row.hidden = Boolean(chosen) && chosen !== own && !String(entry.control.value).trim();
    }
  }
  for (const type of ['input', 'change']) controls.get('indexer')?.control.addEventListener(type, showIndexTerms);
  showIndexTerms();
  /** Declara o cronograma que os cálculos reconhecem. Texto que a pessoa já escreveu não é trocado. */
  function scheduleButton(control, row) {
    return button('Declarar pagamento mensal, sem carência, no fim do período', { size: 'sm', variant: 'ghost', iconName: 'calendar', onClick: () => {
      const written = control.value.trim();
      row.setError(written && written !== MONTHLY_SCHEDULE ? 'O campo já tem outro texto. Apague o texto para usar esta declaração.' : '');
      if (written) return;
      control.value = MONTHLY_SCHEDULE;
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.focus();
    } });
  }
  function holidaysButton(control, row) {
    return button('Usar feriados bancários nacionais da vigência', { size: 'sm', variant: 'ghost', iconName: 'calendar', onClick: () => {
      const { from, to } = period();
      const days = from && to ? nationalBankHolidaysBetween(from, to) : [], long = days.join(',').length > CALENDAR_LIMIT;
      row.setError(!from || !to ? 'Informe o início e o fim do contrato antes.' : long ? 'A vigência é longa demais para este campo. Informe os feriados que o contrato lista.' : !days.length ? 'Nenhum feriado bancário nacional nessa vigência.' : '');
      if (!days.length || long) return;
      control.value = mergeHolidays('nenhum', days);
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.focus();
    } });
  }
  /** O que ainda falta para a dívida em CDI ou IPCA entrar nos cenários, dito enquanto a pessoa preenche. Não impede gravar. */
  function indexNote() {
    const terms = Object.fromEntries([...controls].map(([key, { control }]) => [key, storedTerm(key, String(control.value || '').trim())])), gaps = indexTermGaps(terms);
    note.hidden = !gaps;
    if (!gaps) return;
    const go = ({ key, label }) => button(label, { size: 'sm', attrs: { 'aria-label': `${label}: ir para o campo` }, onClick: () => { const { control } = controls.get(key); control.scrollIntoView({ block: 'center' }); control.focus({ preventScroll: true }); } });
    note.replaceChildren(...(gaps.missing.length || gaps.unread.length ? [
      gaps.missing.length ? mutedText(`Falta para a dívida entrar nos cenários de ${gaps.index}:`) : null, gaps.missing.length ? el('div', { class: 'row-actions' }, gaps.missing.map(go)) : null,
      gaps.unread.length ? mutedText(`O registro vale, mas os cenários de ${gaps.index} ainda não leem o que está em ${gaps.unread.map((spec) => `"${spec.label}"`).join(' e ')}.`) : null
    ].filter(Boolean) : [mutedText(`Estes termos bastam para os cenários de ${gaps.index}.`)]));
  }
  const note = el('div', { class: 'stack span-2', hidden: true, role: 'group', 'aria-label': 'O que falta para os cenários' });
  if (category === 'credit') for (const type of ['input', 'change']) wrap.addEventListener(type, indexNote);
  const sent = (value) => (value === '' || !Number.isFinite(Number(value)) ? value : Number(value));
  const fees = el('div', { class: 'fee-rows span-2' });
  const addFee = (fee = {}) => {
    const service = el('input', { maxlength: '120', placeholder: 'Serviço (ex.: TED, PIX enviado)', value: fee.service || '', 'aria-label': 'Serviço da tarifa' });
    const unit = el('select', { 'aria-label': 'Unidade de cobrança' });
    for (const value of FEE_UNITS) unit.add(new Option(FEE_UNIT_LABELS[value], value));
    unit.value = fee.unit || 'per_transaction';
    const amount = moneyControl({ value: fee.amount, 'aria-label': 'Valor contratado' });
    const row = el('div', { class: 'fee-row' }, [service, unit, amount, button('Remover', { size: 'sm', variant: 'ghost', onClick: () => row.remove() })]);
    row.read = () => (service.value.trim() ? { service: service.value.trim(), unit: unit.value, amount: sent(amount.value) } : null);
    fees.append(row);
  };
  for (const fee of initial.fees || []) addFee(fee);
  wrap.append(el('div', { class: 'span-2' }, [el('p', { class: 'field-label', text: 'Tarifas contratadas' }), fees,
    button('Adicionar tarifa', { size: 'sm', iconName: 'plus', onClick: () => addFee() })]), note);
  if (category === 'credit') indexNote();
  wrap.read = () => {
    const terms = {};
    // O que falta ou não dá para ler segue como está: o servidor recusa e diz o campo. Number('') gravaria zero.
    for (const [key, { spec, control }] of controls) {
      const value = storedTerm(key, String(control.value || '').trim());
      if (!value) continue;
      terms[key] = ['money', 'percent', 'int', 'number'].includes(spec.type) ? sent(value) : spec.type === 'currency' ? value.toUpperCase() : value;
    }
    const feeRows = [...fees.children].map((row) => row.read()).filter(Boolean);
    if (feeRows.length) terms.fees = feeRows;
    return terms;
  };
  /** Preenche só campo vazio; devolve 'filled', 'same' ou 'kept' (a pessoa já digitou outro valor). */
  wrap.fillIfEmpty = (key, value, hint) => {
    const entry = controls.get(key);
    if (!entry) return 'kept';
    value = shownTerm(key, value);
    const current = String(entry.control.value || '').trim();
    if (current && current.toLowerCase() !== String(value).toLowerCase() && Number(current) !== Number(value)) return 'kept';
    if (current) return 'same';
    entry.control.value = String(value);
    entry.control.dispatchEvent(new Event('input', { bubbles: true }));
    const holder = entry.control.closest('.field');
    if (holder && hint) holder.append(el('p', { class: 'field-hint field-source', text: hint }));
    return 'filled';
  };
  return wrap;
}

/**
 * Condições que já estão no Arandu (proposta escolhida, operação da carteira), à vista de quem estrutura os termos. Levá-las para o
 * formulário é um clique da pessoa, que confere no documento. `known` devolve [{ key, value }]; `editor`, o editor em tela (a categoria pode trocá-lo).
 */
export function knownConditions({ label, heading, body = null, origin, editor, known, onFill = null }) {
  const filledNote = el('p', { class: 'muted small', role: 'status' });
  const fill = known().length ? button('Preencher os termos com estas condições', { size: 'sm', iconName: 'check', onClick: () => {
    const kept = known().map(({ key, value }) => editor().fillIfEmpty(key, value, `${origin}. Confira no contrato assinado.`)).filter((result) => result === 'kept').length;
    onFill?.();
    filledNote.textContent = `Termos preenchidos.${kept ? ` ${kept === 1 ? '1 campo que você já tinha digitado ficou como estava.' : `${kept} campos que você já tinha digitado ficaram como estavam.`}` : ''} Corrija abaixo o que o contrato assinado tiver de diferente.`;
  } }) : null;
  return el('section', { class: 'decided-terms', 'aria-label': label }, [el('p', { class: 'field-label', text: heading }), body, fill, filledNote].filter(Boolean));
}

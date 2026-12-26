// Importação de pagamentos por planilha: arquivo → colunas → prévia por linha → confirmação → resultado.
// O servidor lê, reconhece o que já foi lançado e compara o principal com o cronograma (`payment-imports/preview`), e refaz a
// leitura ao gravar. Aqui nada é somado nem estimado. Lançar não é conferir: outra pessoa confere cada pagamento depois.
import { el, icon, formatDate, moneyIn, plural, textSpan, textItem } from '../core.js';
import { button, confirmDialog, drawer, field, mutedText } from '../ui.js';
import { alertBox, busy, importShell, picker, showError } from './import-common.js';
import { entityName } from './entities.js';
import { recordAttrs, recordPage } from '../../../lib/finance/record-links.mjs';
import {
  COMPETENCE_RULES, PAYMENT_COMPONENT_FIELDS, PAYMENT_IMPORT_FIELDS, PAYMENT_IMPORT_ROWS, PAYMENT_IMPORT_SOURCES, PAYMENT_REVIEW, PAYMENT_ROW_PROBLEMS, REQUIRED_PAYMENT_FIELDS
} from '../../../lib/finance/payment-import-fields.mjs';

const STATE = { new: ['Pagamento novo', 'success'], review: ['Confira antes', 'warning'], duplicate: ['Já lançado', 'neutral'], unresolved: ['Operação não reconhecida', 'warning'], invalid: ['Com problema', 'danger'] };
const WRITABLE = ['new', 'review'];
const RESULT = { failed: 'não lançado', unknown: 'sem confirmação do servidor; gere a prévia de novo para conferir' };
const LABEL = Object.fromEntries(PAYMENT_IMPORT_FIELDS.map(([key, label]) => [key, label]));
const SHORT = { principal_amount: 'principal', interest_amount: 'juros', monetary_correction_amount: 'correção', fees_amount: 'tarifas', charges_amount: 'encargos' };
const monthName = (day) => new Date(`${day.slice(0, 7)}-01T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const sentence = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** Principal do mês contra o cronograma, já com as linhas novas. Só descreve: diferença não diz de quem é o erro. */
function scheduleText(row, currency) {
  const money = (value) => moneyIn(value, currency);
  const gap = row.difference === null ? null : money(String(row.difference).replace('-', ''));
  return {
    matched: `Principal igual ao do cronograma: ${money(row.scheduled_principal)}.`,
    matched_paid_late: `Principal igual ao do cronograma, pago ${plural(row.days_late ?? 0, 'dia', 'dias')} depois do vencimento.`,
    below_schedule: `Principal ${gap} abaixo do cronograma, que prevê ${money(row.scheduled_principal)}.`,
    above_schedule: `Principal ${gap} acima do cronograma, que prevê ${money(row.scheduled_principal)}.`,
    principal_without_schedule: 'O cronograma não tem parcela neste mês.', principal_not_informed: 'A planilha não informa o principal do mês.', no_schedule: 'A operação não tem cronograma registrado.'
  }[row.status] ?? 'Sem comparação com o cronograma.';
}

/** @param {{facilities: object[], facilityId?: string|null, onSaved?: () => void}} options facilityId: planilha de uma operação só. */
export function openPaymentImport(ctx, entities, { facilities, facilityId = null, onSaved = ctx.reload }) {
  const shell = importShell({
    ctx, route: 'payment-imports', forbidden: 'Seu papel não permite registrar pagamentos nesta empresa.',
    intro: `CSV ou XLSX, sem fórmulas nas colunas usadas, uma linha por pagamento, até ${PAYMENT_IMPORT_ROWS} linhas. Pode ter várias operações, identificadas pelo contrato. Nada é gravado antes da sua confirmação.`,
    template: { fields: PAYMENT_IMPORT_FIELDS, name: 'modelo-pagamentos.csv' }, onRead: () => { state.facilityMap = {}; stepTwo(); }
  });
  const { state, area, setStep, failure, numbers } = shell;
  Object.assign(state, { facilityMap: {}, selected: new Set() });
  const active = facilities.filter((row) => row.status === 'active');
  const operation = (row) => `${row.name}${row.provider_name ? ` · ${row.provider_name}` : ''}`;
  const single = picker([['', 'A planilha informa o contrato'], ...active.map((row) => [row.id, operation(row)])]);
  if (facilityId) single.value = facilityId;
  const source = picker(Object.entries(PAYMENT_IMPORT_SOURCES));
  const competence = picker(Object.entries(COMPETENCE_RULES));

  function stepTwo() {
    setStep(2);
    const columns = shell.columnControls(PAYMENT_IMPORT_FIELDS, REQUIRED_PAYMENT_FIELDS);
    const error = alertBox();
    const go = button('Gerar prévia', { variant: 'primary', iconName: 'eye', onClick: () => busy(go, async () => {
      error.hidden = true;
      const problem = columns.read() ?? (!state.mapping.contract_number && !single.value ? 'Relacione a coluna do contrato ou escolha a operação da planilha.'
        : !PAYMENT_COMPONENT_FIELDS.some((key) => state.mapping[key]) ? 'Relacione ao menos um valor pago: principal, juros, correção, tarifas ou encargos.' : null);
      if (problem) return showError(error, problem);
      try { await runPreview(); } catch (cause) { showError(error, failure(cause)); }
      return undefined;
    }) });
    area.replaceChildren(
      el('p', { class: 'small', text: `${state.file.name}: ${plural(state.inspection.row_count, 'linha', 'linhas')} e ${plural(state.inspection.columns.length, 'coluna', 'colunas')}. As colunas de nome conhecido já vieram relacionadas; confira.` }),
      ...shell.reading(),
      el('div', { class: 'import-mapping' }, columns.nodes),
      el('h3', { class: 'small', text: 'Quando a planilha não informa' }),
      el('div', { class: 'import-mapping' }, [field({ label: 'De onde veio a planilha', control: source }), field({ label: 'Competência das linhas sem competência', control: competence }), field({ label: 'Operação das linhas sem contrato', control: single })]),
      error, el('div', { class: 'form-actions' }, [button('Voltar', { variant: 'ghost', onClick: shell.start }), go]));
  }
  const request = () => ({ ...shell.payload(), mapping: state.mapping, number_format: numbers.value, competence_rule: competence.value, source_type: source.value, facility_map: state.facilityMap, ...(single.value ? { facility_id: single.value } : {}) });
  async function runPreview() {
    state.preview = (await ctx.send('payment-imports/preview', request())).preview;
    state.selected = new Set(state.preview.rows.filter((row) => row.state === 'new').map((row) => row.line));
    stepThree();
  }

  function unresolvedPanel(error) {
    const { unresolved, facilities: options } = state.preview;
    if (!unresolved.length) return null;
    const controls = unresolved.map((row) => ({ row, control: picker([['', 'Escolha a operação'], ...options.map((item) => [item.id, operation(item)])]) }));
    const apply = button('Aplicar e atualizar prévia', { onClick: () => busy(apply, async () => {
      error.hidden = true;
      const chosen = controls.filter(({ control }) => control.value);
      if (!chosen.length) return showError(error, 'Escolha a operação de ao menos um contrato.');
      for (const { row, control } of chosen) state.facilityMap[row.key] = control.value;
      try { await runPreview(); } catch (cause) { showError(error, failure(cause)); }
      return undefined;
    }) });
    return el('section', { class: 'callout callout-warning stack-sm', 'aria-label': 'Contratos não reconhecidos' }, [
      el('strong', { text: plural(unresolved.length, 'contrato da planilha não reconhecido', 'contratos da planilha não reconhecidos') }),
      el('div', { class: 'import-mapping' }, controls.map(({ row, control }) => field({ label: [row.contract_number, row.provider].filter(Boolean).join(' · '), control, hint: `${plural(row.lines.length, 'pagamento', 'pagamentos')}.` }))),
      el('div', { class: 'form-actions' }, [apply])]);
  }
  function situation(row) {
    if (row.state === 'invalid') return el('ul', { class: 'plain-list small' }, row.errors.map((error) => textItem(`${error.column || LABEL[error.field] || 'Linha'}: ${PAYMENT_ROW_PROBLEMS[error.code] || 'Confira o valor'}.`)));
    if (row.state === 'review') return el('span', { class: 'small', text: `${PAYMENT_REVIEW[row.reason] ?? 'Confira antes de marcar.'}${row.repeats ? ` É a linha ${row.repeats}.` : ''}` });
    const check = row.state === 'new' ? state.preview.schedule.find((item) => item.facility_id === row.facility_id && item.month === row.values.competence.slice(0, 7)) : null;
    return check ? el('span', { class: 'small', text: scheduleText(check, row.currency) }) : null;
  }

  function stepThree() {
    setStep(3);
    const { preview } = state;
    const error = alertBox();
    const count = el('p', { class: 'small', role: 'status' });
    const confirm = button('Lançar pagamentos', { variant: 'primary', iconName: 'check' });
    const sync = () => { count.textContent = `${plural(state.selected.size, 'pagamento selecionado', 'pagamentos selecionados')} para lançar.`; confirm.disabled = !state.selected.size; };
    const line = (row) => {
      const [label, tone] = STATE[row.state] ?? ['Situação desconhecida', 'neutral'];
      const box = el('input', { type: 'checkbox', 'aria-label': `Lançar linha ${row.line}`, disabled: !WRITABLE.includes(row.state) });
      box.checked = state.selected.has(row.line);
      box.addEventListener('change', () => { if (box.checked) state.selected.add(row.line); else state.selected.delete(row.line); sync(); });
      const v = row.values, parts = PAYMENT_COMPONENT_FIELDS.filter((key) => v[key] !== undefined);
      return el('tr', { dataset: { line: String(row.line), state: row.state } }, [
        el('td', { 'data-label': 'Lançar' }, box),
        el('td', { 'data-label': 'Operação', class: 'cell-primary' }, [el('strong', { text: row.name || v.contract_number || 'Sem contrato' }),
          el('span', { class: 'row-sub', text: [row.provider_name, row.legal_entity_id && entityName(entities, row.legal_entity_id), `linha ${row.line}`].filter(Boolean).join(' · ') })]),
        el('td', { 'data-label': 'Pagamento' }, el('div', { class: 'stack-sm' }, [textSpan(v.paid_on ? formatDate(v.paid_on) : 'Sem data'),
          v.competence ? el('span', { class: 'row-sub', text: `${sentence(monthName(v.competence))}${row.competence_stated ? '' : ', pela regra da planilha'}` }) : null].filter(Boolean))),
        el('td', { 'data-label': 'Valores', class: 'cell-block import-values' }, parts.length ? el('ul', { class: 'plain-list small' }, parts.map((key) => textItem(`${sentence(SHORT[key])}: ${row.currency ? moneyIn(v[key], row.currency) : v[key].toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`))) : mutedText('Não informados')),
        el('td', { 'data-label': 'Situação', class: 'cell-block' }, el('div', { class: 'stack-sm' }, [el('span', { class: `tag tag-${tone}`, text: label }), situation(row)].filter(Boolean)))
      ]);
    };
    confirm.addEventListener('click', async () => {
      const ok = await confirmDialog({ title: `Lançar ${plural(state.selected.size, 'pagamento', 'pagamentos')}?`,
        description: 'O servidor relê a planilha. Se algo mudou desde a prévia, nada é gravado. Cada pagamento fica sem conferência até outra pessoa comparar com o comprovante.', confirmLabel: 'Lançar' });
      if (!ok) return;
      await busy(confirm, async () => {
        try { stepFour(await ctx.send('payment-imports/confirm', { ...request(), confirmation: true, preview_fingerprint: preview.fingerprint, selected_lines: [...state.selected].sort((a, b) => a - b) })); } catch (cause) { showError(error, failure(cause)); }
      });
    });
    const totals = preview.totals.map((total) => {
      const parts = PAYMENT_COMPONENT_FIELDS.map((key) => [key, total.components[key]]).filter(([, item]) => item.informed);
      return textItem(`${total.currency}, ${plural(total.rows, 'pagamento', 'pagamentos')}: ${parts.map(([key, item]) => `${SHORT[key]} ${moneyIn(item.total, total.currency)}${item.informed < total.rows ? ` em ${item.informed}` : ''}`).join(', ')}.`);
    });
    area.replaceChildren(...[
      el('ul', { class: 'import-stats', 'aria-label': 'Resumo da prévia' }, Object.entries(STATE).filter(([key]) => preview.stats[key]).map(([key, [label, tone]]) => el('li', { class: `tag tag-${tone}`, text: `${label}: ${preview.stats[key]}` }))),
      unresolvedPanel(error),
      totals.length ? el('section', { class: 'stack-sm', 'aria-label': 'Totais para conferência' }, [el('h3', { class: 'small', text: 'Confira com o seu controle' }), el('ul', { class: 'plain-list small' }, totals)]) : null,
      el('div', { class: 'table-card' }, el('table', { class: 'data-table compact import-preview import-payments' }, [
        el('thead', {}, el('tr', {}, ['Lançar', 'Operação', 'Pagamento', 'Valores', 'Situação'].map((text) => el('th', { scope: 'col', text })))),
        el('tbody', {}, preview.rows.map(line))])),
      mutedText('Diferença contra o cronograma não indica, por si, cobrança indevida nem atraso: pode ser aditivo, amortização antecipada ou cronograma desatualizado.'),
      count, error, el('div', { class: 'form-actions' }, [button('Voltar às colunas', { variant: 'ghost', onClick: stepTwo }), confirm])
    ].filter(Boolean));
    sync();
  }

  function stepFour(out) {
    setStep(4);
    state.wrote = true; state.open = false;
    const clean = !out.failed && !out.unknown;
    const parts = [out.recorded && plural(out.recorded, 'pagamento lançado', 'pagamentos lançados'), out.failed && plural(out.failed, 'não lançado', 'não lançados'), out.unknown && plural(out.unknown, 'sem confirmação', 'sem confirmação')].filter(Boolean);
    const pending = out.rows.filter((row) => row.state !== 'recorded');
    const done = new Map(out.rows.filter((row) => row.state === 'recorded').map((row) => [row.facility_id, row.name]));
    area.replaceChildren(
      el('div', { class: `callout callout-${clean ? 'success' : 'warning'}`, role: 'status' }, [icon(clean ? 'checkCircle' : 'alert', { size: 16 }), textSpan(`${parts.join(', ')}.`)]),
      ...(pending.length ? [el('ul', { class: 'plain-list small' }, pending.map((row) => textItem(`Linha ${row.line}, ${row.name}: ${RESULT[row.state] || 'confira'}${row.reason ? `. ${row.reason}` : ''}`)))] : []),
      ...(done.size ? [mutedText('Falta outra pessoa conferir com o comprovante, em cada operação:'), el('ul', { class: 'plain-list small' }, [...done].map(([id, name]) => el('li', {}, recordPage('operacao', id)
        ? el('a', { href: ctx.href(recordPage('operacao', id)), ...recordAttrs('operacao', id), text: name }) : textSpan(name))))] : []),
      el('div', { class: 'form-actions' }, [button('Importar outra planilha', { variant: 'ghost', onClick: shell.restart }),
        el('a', { class: 'btn btn-secondary', href: ctx.href('/finance/data-quality.html#saldos') }, el('span', { class: 'btn-label', text: 'Conferir saldos e pagamentos' })),
        el('a', { class: 'btn btn-primary', href: ctx.href('/finance/spend.html#cronograma') }, el('span', { class: 'btn-label', text: 'Ver pago e previsto' }))]));
  }

  shell.start();
  return drawer({
    title: 'Importar pagamentos de uma planilha', subtitle: 'Principal, juros, tarifas e encargos pagos, com prévia antes de lançar.', className: 'drawer-wide import-drawer',
    body: el('div', { class: 'stack' }, [shell.steps, area]), onClose: () => { if (state.wrote) onSaved?.(); }, confirmClose: shell.confirmClose
  });
}

// Importação de cronogramas de amortização por planilha: arquivo → colunas → prévia por operação → confirmação → resultado.
// O servidor lê, agrupa e confere com o saldo (`schedule-imports/preview`) e refaz a leitura ao gravar. Uma parcela com
// problema segura a operação inteira, e trocar um cronograma existente depende de a pessoa marcar a linha.
import { el, icon, formatDate, moneyIn, plural, textSpan, textItem } from '../core.js';
import { button, confirmDialog, drawer, field, mutedText } from '../ui.js';
import { alertBox, busy, importShell, picker, showError } from './import-common.js';
import { entityName } from './entities.js';
import { REQUIRED_SCHEDULE_FIELDS, SCHEDULE_COVERAGE, SCHEDULE_IMPORT_FIELDS, SCHEDULE_IMPORT_ROWS, SCHEDULE_ROW_PROBLEMS } from '../../../lib/finance/schedule-import-fields.mjs';

const STATE = { new: ['Novo cronograma', 'success'], replace: ['Substitui o atual', 'warning'], duplicate: ['Já registrado', 'neutral'], invalid: ['Com problema', 'danger'] };
const RESULT = { failed: 'não registrado', unknown: 'sem confirmação do servidor; gere a prévia de novo para conferir' };
const LABEL = Object.fromEntries(SCHEDULE_IMPORT_FIELDS.map(([key, label]) => [key, label]));
const ERRORS_SHOWN = 5;

/** @param {{facilities: object[], facilityId?: string|null}} options facilities: operações ativas visíveis; facilityId: planilha de uma operação só. */
export function openScheduleImport(ctx, entities, { facilities, facilityId = null }) {
  const shell = importShell({
    ctx, route: 'schedule-imports', forbidden: 'Seu papel não permite registrar cronogramas nesta empresa.',
    intro: `CSV ou XLSX, sem fórmulas nas colunas usadas, uma linha por parcela, até ${SCHEDULE_IMPORT_ROWS} parcelas. Pode ter várias operações, identificadas pelo contrato. Nada é gravado antes da sua confirmação.`,
    template: { fields: SCHEDULE_IMPORT_FIELDS, name: 'modelo-cronograma-de-amortizacao.csv' }, onRead: () => { state.facilityMap = {}; stepTwo(); }
  });
  const { state, area, setStep, failure, numbers } = shell;
  Object.assign(state, { facilityMap: {}, selected: new Set() });
  const active = facilities.filter((row) => row.status === 'active');
  const single = picker([['', 'A planilha informa o contrato'], ...active.map((row) => [row.id, `${row.name}${row.provider_name ? ` · ${row.provider_name}` : ''}`])]);
  if (facilityId) single.value = facilityId;

  function stepTwo() {
    setStep(2);
    const columns = shell.columnControls(SCHEDULE_IMPORT_FIELDS, REQUIRED_SCHEDULE_FIELDS);
    const error = alertBox();
    const go = button('Gerar prévia', { variant: 'primary', iconName: 'eye', onClick: () => busy(go, async () => {
      error.hidden = true;
      const problem = columns.read() ?? (!state.mapping.contract_number && !single.value ? 'Relacione a coluna do contrato ou escolha a operação da planilha.' : null);
      if (problem) return showError(error, problem);
      try { await runPreview(); } catch (cause) { showError(error, failure(cause)); }
      return undefined;
    }) });
    area.replaceChildren(
      el('p', { class: 'small', text: `${state.file.name}: ${plural(state.inspection.row_count, 'parcela', 'parcelas')} e ${plural(state.inspection.columns.length, 'coluna', 'colunas')}. As colunas de nome conhecido já vieram relacionadas; confira cada uma.` }),
      ...shell.reading(),
      el('div', { class: 'import-mapping' }, columns.nodes),
      field({ label: 'Operação das linhas sem contrato', control: single }),
      error, el('div', { class: 'form-actions' }, [button('Voltar', { variant: 'ghost', onClick: shell.start }), go]));
  }
  const request = () => ({ ...shell.payload(), mapping: state.mapping, number_format: numbers.value, facility_map: state.facilityMap, ...(single.value ? { facility_id: single.value } : {}) });
  async function runPreview() {
    state.preview = (await ctx.send('schedule-imports/preview', request())).preview;
    state.selected = new Set(state.preview.operations.filter((row) => row.state === 'new').map((row) => row.facility_id));
    stepThree();
  }

  function unresolvedPanel(error) {
    const { unresolved, facilities: options } = state.preview;
    if (!unresolved.length) return null;
    const controls = unresolved.map((row) => ({ row, control: picker([['', 'Escolha a operação'], ...options.map((item) => [item.id, `${item.name}${item.provider_name ? ` · ${item.provider_name}` : ''}`])]) }));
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
      el('div', { class: 'import-mapping' }, controls.map(({ row, control }) => field({ label: [row.contract_number, row.provider].filter(Boolean).join(' · '), control, hint: `${plural(row.lines.length, 'parcela', 'parcelas')}.` }))),
      el('div', { class: 'form-actions' }, [apply])]);
  }
  const problemText = (error) => `${error.line ? `Linha ${error.line}, ` : ''}${error.column || LABEL[error.field] || 'cadastro'}: ${SCHEDULE_ROW_PROBLEMS[error.code] || 'Confira o valor'}.`;
  function situation(row) {
    if (row.state === 'invalid') {
      return [el('ul', { class: 'plain-list small' }, row.errors.slice(0, ERRORS_SHOWN).map((error) => textItem(problemText(error)))), row.errors.length > ERRORS_SHOWN ? mutedText(`Mais ${row.errors.length - ERRORS_SHOWN} problemas.`) : null,
        el('span', { class: 'small', text: 'Nada desta operação será gravado até todas as parcelas estarem certas.' })];
    }
    if (row.state !== 'replace') return [];
    return [el('span', { class: 'small', text: `O atual tem ${plural(row.current.count, 'parcela', 'parcelas')} e soma ${moneyIn(row.current.total, row.currency)}. Marque para gravar este no lugar; o atual continua no histórico.` })];
  }
  /** Diferença entre saldo e parcelas futuras, e se o calendário vai usar o cronograma. Valores do servidor. */
  function check(row) {
    const { coverage, currency } = row;
    const balance = coverage.outstanding === null ? null : `Saldo de ${moneyIn(coverage.outstanding, currency)}${coverage.as_of ? ` em ${formatDate(coverage.as_of)}` : ''}.`;
    const gap = coverage.difference === null ? null : coverage.difference === 0 ? 'As parcelas futuras somam o saldo.' : `As parcelas futuras somam ${moneyIn(Math.abs(coverage.difference), currency)} ${coverage.difference > 0 ? 'a menos' : 'a mais'}.`;
    return [balance, gap, ...coverage.reasons.map((reason) => SCHEDULE_COVERAGE[reason]).filter(Boolean)].filter(Boolean);
  }

  function stepThree() {
    setStep(3);
    const { preview } = state;
    const error = alertBox();
    const count = el('p', { class: 'small', role: 'status' });
    const confirm = button('Registrar cronogramas', { variant: 'primary', iconName: 'check' });
    const sync = () => { count.textContent = `${plural(state.selected.size, 'operação selecionada', 'operações selecionadas')} para gravar.`; confirm.disabled = !state.selected.size; };
    const line = (row) => {
      const [label, tone] = STATE[row.state];
      const box = el('input', { type: 'checkbox', 'aria-label': `Registrar cronograma de ${row.name}`, disabled: !['new', 'replace'].includes(row.state) });
      box.checked = state.selected.has(row.facility_id);
      box.addEventListener('change', () => { if (box.checked) state.selected.add(row.facility_id); else state.selected.delete(row.facility_id); sync(); });
      const s = row.summary;
      return el('tr', { dataset: { state: row.state } }, [
        el('td', { 'data-label': 'Registrar' }, box),
        el('td', { 'data-label': 'Operação', class: 'cell-primary' }, [el('strong', { text: row.name }), el('span', { class: 'row-sub', text: [row.provider_name, row.legal_entity_id && entityName(entities, row.legal_entity_id)].filter(Boolean).join(' · ') })]),
        el('td', { 'data-label': 'Situação', class: 'cell-block' }, el('div', { class: 'stack-sm' }, [el('span', { class: `tag tag-${tone}`, text: label }), ...situation(row)].filter(Boolean))),
        el('td', { 'data-label': 'Principal e saldo', class: 'cell-block' }, el('div', { class: 'stack-sm' }, s ? [
          el('strong', { text: moneyIn(s.total, row.currency) }),
          el('details', {}, [el('summary', { class: 'small', text: `${plural(s.count, 'parcela', 'parcelas')}, de ${formatDate(s.first_due)} a ${formatDate(s.last_due)}` }),
            el('ul', { class: 'plain-list small' }, row.items.map((item) => textItem(`${formatDate(item.due_on)}: ${moneyIn(item.principal_amount, row.currency)}`)))]),
          el('ul', { class: 'plain-list small', 'aria-label': 'Conferência com o saldo' }, check(row).map((text) => textItem(text)))
        ] : [mutedText(`${plural(row.lines.length, 'linha', 'linhas')} da planilha, sem soma até corrigir.`)]))
      ]);
    };
    confirm.addEventListener('click', async () => {
      const replacing = preview.operations.filter((row) => row.state === 'replace' && state.selected.has(row.facility_id)).length;
      const ok = await confirmDialog({ title: `Registrar ${plural(state.selected.size, 'cronograma', 'cronogramas')}?`,
        description: `O servidor relê a planilha. Se algo mudou desde a prévia, nada é gravado.${replacing ? ` ${plural(replacing, 'cronograma atual será substituído', 'cronogramas atuais serão substituídos')} e continua no histórico.` : ''}`, confirmLabel: 'Registrar' });
      if (!ok) return;
      await busy(confirm, async () => {
        try { stepFour(await ctx.send('schedule-imports/confirm', { ...request(), confirmation: true, preview_fingerprint: preview.fingerprint, selected_facilities: [...state.selected] })); } catch (cause) { showError(error, failure(cause)); }
      });
    });
    area.replaceChildren(...[
      el('ul', { class: 'import-stats', 'aria-label': 'Resumo da prévia' }, Object.entries(STATE).filter(([key]) => preview.stats[key]).map(([key, [label, tone]]) => el('li', { class: `tag tag-${tone}`, text: `${label}: ${preview.stats[key]}` }))),
      unresolvedPanel(error),
      preview.loose.length ? el('p', { class: 'callout callout-warning compact' }, [icon('alert', { size: 14 }), textSpan(`${plural(preview.loose.length, 'linha sem contrato fica fora', 'linhas sem contrato ficam fora')} (${preview.loose.slice(0, 8).map((row) => row.line).join(', ')}${preview.loose.length > 8 ? '…' : ''}). Volte às colunas para escolher a operação delas.`)]) : null,
      preview.operations.length ? el('div', { class: 'table-card' }, el('table', { class: 'data-table compact import-preview import-schedule' }, [
        el('thead', {}, el('tr', {}, ['Registrar', 'Operação', 'Situação', 'Principal e saldo'].map((text) => el('th', { scope: 'col', text })))),
        el('tbody', {}, preview.operations.map(line))])) : mutedText('Nenhuma operação reconhecida na planilha.'),
      count, error, el('div', { class: 'form-actions' }, [button('Voltar às colunas', { variant: 'ghost', onClick: stepTwo }), confirm])
    ].filter(Boolean));
    sync();
  }

  function stepFour(out) {
    setStep(4);
    state.wrote = true; state.open = false;
    const clean = !out.failed && !out.unknown;
    const parts = [out.recorded && plural(out.recorded, 'cronograma registrado', 'cronogramas registrados'), out.failed && plural(out.failed, 'não registrado', 'não registrados'), out.unknown && plural(out.unknown, 'sem confirmação', 'sem confirmação')].filter(Boolean);
    const pending = out.rows.filter((row) => row.state !== 'recorded');
    const recorded = state.preview.operations.filter((row) => out.rows.some((done) => done.facility_id === row.facility_id && done.state === 'recorded'));
    const uncovered = recorded.filter((row) => !row.coverage.usable);
    const entity = recorded.find((row) => row.legal_entity_id)?.legal_entity_id;
    area.replaceChildren(
      el('div', { class: `callout callout-${clean ? 'success' : 'warning'}`, role: 'status' }, [icon(clean ? 'checkCircle' : 'alert', { size: 16 }), textSpan(`${parts.join(', ')}.`)]),
      ...(pending.length ? [el('ul', { class: 'plain-list small' }, pending.map((row) => textItem(`${row.name}: ${RESULT[row.state] || 'confira'}${row.reason ? `. ${row.reason}` : ''}`)))] : []),
      ...(uncovered.length ? [mutedText('Registrados, mas ainda fora do calendário:'), el('ul', { class: 'plain-list small' }, uncovered.map((row) => textItem(`${row.name}: ${row.coverage.reasons.map((reason) => SCHEDULE_COVERAGE[reason]).filter(Boolean).join(' ')}`)))] : []),
      mutedText('O cronograma traz só o principal. Juros vêm do cálculo de cada indexador ou do valor que você declarar no cenário de liquidez.'),
      el('div', { class: 'form-actions' }, [button('Importar outra planilha', { variant: 'ghost', onClick: shell.restart }),
        ...(entity ? [el('a', { class: 'btn btn-primary', href: ctx.href(`/finance/twin.html?entidade=${encodeURIComponent(entity)}#vencimentos`) }, el('span', { class: 'btn-label', text: 'Ver vencimentos' }))] : [])]));
  }

  shell.start();
  return drawer({
    title: 'Importar cronogramas de amortização', subtitle: 'Vencimento e principal de cada parcela, com prévia antes de gravar.', className: 'drawer-wide import-drawer',
    body: el('div', { class: 'stack' }, [shell.steps, area]), onClose: () => { if (state.wrote) ctx.reload(); }, confirmClose: shell.confirmClose
  });
}

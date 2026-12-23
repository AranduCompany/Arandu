// Importação de operações de dívida por planilha (CSV/XLSX): arquivo → colunas → prévia por linha → confirmação → resultado.
// A tela não valida nem calcula: quem lê a planilha e decide a situação de cada linha é o servidor
// (`facility-imports/preview`), que refaz a leitura na confirmação. Nada é gravado antes de confirmar.

import { el, icon, formatDate, moneyIn, uid, plural, textSpan, textItem, enumLabel } from '../core.js';
import { button, drawer, field, confirmDialog, mutedText, sessionLink } from '../ui.js';
import { toBase64 } from './fee-import.js';
import { entityName } from './entities.js';
import { FACILITY_KINDS } from '../../../lib/finance/portfolio.mjs';
import { FACILITY_IMPORT_FIELDS, REQUIRED_FACILITY_FIELDS, ROW_PROBLEMS } from '../../../lib/finance/facility-import-fields.mjs';

const STATE = {
  new: ['Nova operação', 'success'], balance: ['Já registrada, saldo novo', 'accent'], review: ['Parecida com outra já registrada', 'warning'], duplicate: ['Já registrada', 'neutral'],
  conflicting: ['Difere do registro atual', 'danger'], unresolved: ['Instituição não cadastrada', 'warning'], invalid: ['Com problema', 'danger']
};
const WRITABLE = ['new', 'balance', 'review'];
const RESULT = {
  imported: 'registrada', balance_recorded: 'saldo novo registrado', imported_without_balance: 'registrada, mas o saldo não foi confirmado; registre-o pela operação',
  failed: 'não registrada', unknown: 'sem confirmação do servidor; gere a prévia de novo para conferir'
};
const PROVIDER_KINDS = [['bank', 'banco'], ['fintech', 'fintech'], ['credit_provider', 'provedor de crédito'], ['other', 'outra instituição']];
const LABEL = Object.fromEntries(FACILITY_IMPORT_FIELDS.map(([key, label]) => [key, label]));
LABEL.legal_entity_id = LABEL.entity;
const MAX_BYTES = 65536;

export function facilityImportError(error) {
  if (error?.status === 403) return 'Seu papel não permite registrar operações nesta empresa.';
  if (error?.status >= 400 && error.status < 500 && error.message) return error.message;
  return 'Não recebemos confirmação do servidor. Gere a prévia de novo: o que já foi gravado aparece como já registrado.';
}

/** Modelo só com o cabeçalho: nenhum dado de exemplo que possa ser importado por engano. */
export const templateCsv = () => `\uFEFF${FACILITY_IMPORT_FIELDS.map(([, label]) => label).join(';')}\r\n`;

const option = ([value, label]) => new Option(label, value);
const picker = (options, attrs = {}) => el('select', { class: 'input', ...attrs }, options.map(option));
const alertBox = () => el('div', { class: 'callout callout-error compact', role: 'alert', hidden: true });
function showError(box, content) { box.replaceChildren(...(Array.isArray(content) ? content : [el('p', { text: content })])); box.hidden = false; }
const failure = (error) => [textSpan(facilityImportError(error)), ...(sessionLink(error) ? [' ', sessionLink(error)] : [])];
const busy = async (control, run) => { control.disabled = true; try { await run(); } finally { control.disabled = false; } };

const rateText = (value) => `${Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 4 })}% a.a.`;

/** Condição legível: só o que a planilha trouxe; o que falta é dito, não preenchido. */
export function conditionText(values) {
  const rate = values.rate_pct_year === undefined ? null : rateText(values.rate_pct_year);
  const spread = values.spread_pct_year === undefined ? null : rateText(values.spread_pct_year);
  const index = values.indexer ? (values.indexer === 'pre' ? 'Prefixado' : values.indexer === 'other' ? 'Outro indexador' : values.indexer.toUpperCase()) : null;
  const parts = [index, spread && (index && values.indexer !== 'pre' ? `+ ${spread}` : `spread ${spread}`), rate].filter(Boolean);
  return parts.length ? parts.join(' ') : 'Não informada';
}

export function openFacilityImport(ctx, entities) {
  const state = { file: null, bytes: null, format: null, inspection: null, mapping: {}, providerMap: {}, preview: null, selected: new Set() };
  const steps = el('ol', { class: 'import-steps', 'aria-label': 'Etapas da importação' }, ['Arquivo', 'Colunas', 'Prévia', 'Resultado'].map((label, i) => el('li', { dataset: { step: String(i + 1) }, text: label })));
  const area = el('div', { class: 'stack import-area', 'aria-live': 'polite' });
  const setStep = (n) => { for (const li of steps.children) { const s = Number(li.dataset.step); li.setAttribute('aria-current', s === n ? 'step' : 'false'); li.dataset.done = String(s < n); } if (n > 1) steps.scrollIntoView({ block: 'nearest' }); };

  // ------------------------------------------------------------ 1. arquivo
  const fileInput = el('input', { type: 'file', class: 'input', accept: '.csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const delimiter = picker([[';', 'Ponto e vírgula (;)'], [',', 'Vírgula (,)']]);
  const numbers = picker([['br', '1.234,56'], ['intl', '1,234.56']]);
  const csvOnly = [field({ label: 'Separador do CSV', control: delimiter }), field({ label: 'Formato dos números', control: numbers })];
  fileInput.addEventListener('change', () => { for (const node of csvOnly) node.hidden = /\.xlsx$/i.test(fileInput.files?.[0]?.name || ''); });
  const payload = () => ({
    organization_id: ctx.organization.id, file: { name: state.file.name, format: state.format, content_base64: toBase64(state.bytes) }, ...(state.format === 'csv' ? { delimiter: delimiter.value } : {})
  });
  function stepOne() {
    setStep(1);
    const error = alertBox();
    const next = button('Ler planilha', { variant: 'primary', iconName: 'arrowRight', onClick: () => busy(next, () => readFile(error)) });
    area.replaceChildren(
      mutedText('CSV (UTF-8) ou XLSX sem fórmulas, com cabeçalho na primeira linha e até 100 operações. Use a planilha que você já tem ou o modelo. Nada é gravado antes da sua confirmação.'),
      field({ label: 'Arquivo', control: fileInput, required: true }), ...csvOnly, error,
      el('div', { class: 'form-actions' }, [
        el('a', { class: 'btn btn-ghost', href: `data:text/csv;charset=utf-8,${encodeURIComponent(templateCsv())}`, download: 'modelo-operacoes-de-divida.csv' }, el('span', { class: 'btn-label', text: 'Baixar modelo' })), next]));
  }
  async function readFile(error) {
    error.hidden = true;
    const f = fileInput.files?.[0];
    const format = f && (/\.xlsx$/i.test(f.name) ? 'xlsx' : /\.csv$/i.test(f.name) ? 'csv' : null);
    if (!f) return showError(error, 'Escolha um arquivo CSV ou XLSX.');
    if (!format) return showError(error, 'Formato não suportado: use .csv ou .xlsx.');
    if (!f.size || f.size > MAX_BYTES) return showError(error, f.size ? 'O arquivo passa de 64 KiB. Divida a planilha.' : 'Arquivo vazio.');
    Object.assign(state, { file: f, format, bytes: new Uint8Array(await f.arrayBuffer()), providerMap: {}, preview: null });
    try { state.inspection = (await ctx.send('facility-imports/inspect', payload())).inspection; } catch (cause) { return showError(error, failure(cause)); }
    state.mapping = { ...state.inspection.mapping };
    return stepTwo();
  }

  // ------------------------------------------------------------ 2. colunas
  const defaultKind = picker([['', 'Informar por linha'], ...Object.entries(FACILITY_KINDS)]);
  const defaultCurrency = picker([['BRL', 'Real (BRL)'], ['USD', 'Dólar (USD)'], ['EUR', 'Euro (EUR)'], ['', 'Informar por linha']]);
  const active = entities.rows.filter((row) => row.status === 'active');
  const defaultEntity = picker([...(entities.scope === 'group' ? [['', 'Nível de grupo']] : []), ...active.map((row) => [row.id, entityName(entities, row.id)])]);
  if (active.length === 1) defaultEntity.value = active[0].id;
  const rates = picker([['percent', '2,5 significa 2,5% ao ano'], ['fraction', '0,025 significa 2,5% ao ano']]);
  function stepTwo() {
    setStep(2);
    const controls = new Map();
    const rows = FACILITY_IMPORT_FIELDS.map(([key, label, hint]) => {
      const required = REQUIRED_FACILITY_FIELDS.includes(key);
      const control = picker([['', required ? 'Escolha a coluna' : 'Não está na planilha'], ...state.inspection.columns.map((column) => [column, column])], { dataset: { field: key } });
      control.value = state.mapping[key] || '';
      controls.set(key, control);
      return field({ label, control, required, optionalLabel: !required, hint });
    });
    const error = alertBox();
    const go = button('Gerar prévia', { variant: 'primary', iconName: 'eye', onClick: () => busy(go, async () => {
      error.hidden = true;
      state.mapping = Object.fromEntries([...controls].filter(([, control]) => control.value).map(([key, control]) => [key, control.value]));
      const missing = REQUIRED_FACILITY_FIELDS.filter((key) => !state.mapping[key]).map((key) => LABEL[key]);
      const columns = Object.values(state.mapping);
      const repeated = columns.find((column, i) => columns.indexOf(column) !== i);
      if (missing.length) return showError(error, `Escolha a coluna de: ${missing.join(', ')}.`);
      if (repeated) return showError(error, `A coluna "${repeated}" foi usada em mais de um campo.`);
      try { await runPreview(); } catch (cause) { showError(error, failure(cause)); }
      return undefined;
    }) });
    area.replaceChildren(
      el('p', { class: 'small', text: `${state.file.name}: ${plural(state.inspection.row_count, 'linha', 'linhas')} e ${plural(state.inspection.columns.length, 'coluna', 'colunas')}. As colunas de nome conhecido já vieram relacionadas; confira cada uma.` }),
      el('div', { class: 'import-mapping' }, rows),
      el('h3', { class: 'small', text: 'Quando a planilha não informa' }),
      el('div', { class: 'import-mapping' }, [
        field({ label: 'Tipo da operação', control: defaultKind }), field({ label: 'Moeda das linhas sem moeda', control: defaultCurrency }),
        ...(entities.rows.length ? [field({ label: 'Empresa das linhas sem empresa', control: defaultEntity })] : []), field({ label: 'Como ler as taxas', control: rates })]),
      error, el('div', { class: 'form-actions' }, [button('Voltar', { variant: 'ghost', onClick: stepOne }), go]));
  }
  const request = () => ({
    ...payload(), mapping: state.mapping, number_format: numbers.value, rate_format: rates.value, provider_map: state.providerMap,
    defaults: Object.fromEntries([['kind', defaultKind.value], ['currency', defaultCurrency.value], ['legal_entity_id', entities.rows.length ? defaultEntity.value : '']].filter(([, value]) => value))
  });
  async function runPreview() {
    state.preview = (await ctx.send('facility-imports/preview', request())).preview;
    state.selected = new Set(state.preview.rows.filter((row) => ['new', 'balance'].includes(row.state)).map((row) => row.line));
    stepThree();
  }

  // ------------------------------------------------------------- 3. prévia
  // Instituições da planilha sem cadastro: a pessoa escolhe uma existente ou cadastra com o tipo que declarar.
  function providersPanel(error) {
    const pending = state.preview.unresolved_providers;
    if (!pending.length) return null;
    const existing = (ctx.data.providers || []).map((row) => [row.id, row.name]);
    const canCreate = ctx.can('create_rfq');
    const controls = pending.map((row) => {
      const control = picker([['', 'Escolha uma opção'], ...(canCreate ? PROVIDER_KINDS.map(([kind, label]) => [`new:${kind}`, `Cadastrar como ${label}`]) : []), ...existing]);
      return { row, control, keys: {} };
    });
    const apply = button('Aplicar e atualizar prévia', { onClick: () => busy(apply, async () => {
      error.hidden = true;
      const chosen = controls.filter(({ control }) => control.value);
      if (!chosen.length) return showError(error, 'Escolha o que fazer com ao menos uma instituição.');
      try {
        for (const { row, control, keys } of chosen) {
          let id = control.value;
          if (id.startsWith('new:')) {
            const created = await ctx.send('providers', { organization_id: ctx.organization.id, name: row.name, kind: id.slice(4), request_key: (keys[id] ||= uid()) });
            id = created.id;
          }
          state.providerMap[row.key] = id;
        }
        await runPreview();
      } catch (cause) { showError(error, failure(cause)); }
      return undefined;
    }) });
    return el('section', { class: 'callout callout-warning stack-sm', 'aria-label': 'Instituições sem cadastro' }, [
      el('strong', { text: plural(pending.length, 'instituição da planilha sem cadastro', 'instituições da planilha sem cadastro') }),
      el('div', { class: 'import-mapping' }, controls.map(({ row, control }) => field({ label: row.name, control, hint: `Usada em ${plural(row.lines.length, 'linha', 'linhas')}.` }))),
      el('div', { class: 'form-actions' }, [apply])]);
  }
  function problems(row) {
    if (row.errors.length) {
      return el('ul', { class: 'plain-list small' }, row.errors.map((error) => textItem(`${error.column || LABEL[error.field] || 'Linha'}: ${ROW_PROBLEMS[error.code] || 'Confira o valor'}${error.line ? ` (linha ${error.line})` : ''}.`)));
    }
    if (row.state === 'conflicting') return el('span', { class: 'small', text: `Mesmo contrato, com diferença em: ${row.differences.map((key) => LABEL[key] || key).join(', ')}. O registro atual não é alterado.` });
    if (row.state === 'review') return el('span', { class: 'small', text: `Confira se não é a operação "${row.similar}". Marque a linha só se for outra.` });
    return null;
  }
  function stepThree() {
    setStep(3);
    const { preview } = state;
    const error = alertBox();
    const count = el('p', { class: 'small', role: 'status' });
    const confirm = button('Registrar operações', { variant: 'primary', iconName: 'check' });
    const sync = () => { count.textContent = `${plural(state.selected.size, 'linha selecionada', 'linhas selecionadas')} para gravar.`; confirm.disabled = !state.selected.size; };
    const row = (item) => {
      const [label, tone] = STATE[item.state] || ['Situação desconhecida', 'neutral'];
      const v = item.values;
      const box = el('input', { type: 'checkbox', 'aria-label': `Registrar linha ${item.line}`, disabled: !WRITABLE.includes(item.state) });
      box.checked = state.selected.has(item.line);
      box.addEventListener('change', () => { if (box.checked) state.selected.add(item.line); else state.selected.delete(item.line); sync(); });
      const contracted = v.principal_amount ?? v.approved_limit;
      const balance = v.outstanding_amount ?? v.used_limit_amount;
      return el('tr', { dataset: { line: String(item.line), state: item.state } }, [
        el('td', { 'data-label': 'Registrar' }, box),
        el('td', { 'data-label': 'Operação', class: 'cell-primary' }, [el('strong', { text: v.name || 'Sem nome' }), el('span', { class: 'row-sub', text: [item.provider_name, v.contract_number && `contrato ${v.contract_number}`, v.legal_entity_id && entityName(entities, v.legal_entity_id), `linha ${item.line}`].filter(Boolean).join(' · ') })]),
        el('td', { 'data-label': 'Situação' }, el('div', { class: 'stack-sm' }, [el('span', { class: `tag tag-${tone}`, text: label }), problems(item)].filter(Boolean))),
        el('td', { 'data-label': 'Condição', text: `${conditionText(v)}${v.amortization ? ` · ${enumLabel(v.amortization)}` : ''}` }),
        el('td', { 'data-label': 'Principal ou limite', class: 'num', text: moneyIn(contracted, v.currency) || 'Não informado' }),
        el('td', { 'data-label': 'Saldo ou uso', class: 'num', text: balance === undefined ? 'Não informado' : `${moneyIn(balance, v.currency)}${v.balance_as_of ? ` em ${formatDate(v.balance_as_of)}` : ''}` }),
        el('td', { 'data-label': 'Vencimento', text: v.maturity_on ? formatDate(v.maturity_on) : 'Não informado' })
      ]);
    };
    confirm.addEventListener('click', async () => {
      const ok = await confirmDialog({ title: `Registrar ${plural(state.selected.size, 'linha', 'linhas')}?`, description: 'O servidor relê a planilha. Se algo mudou desde a prévia, nada é gravado. Operações já registradas não são alteradas.', confirmLabel: 'Registrar' });
      if (!ok) return;
      await busy(confirm, async () => {
        try {
          stepFour(await ctx.send('facility-imports/confirm', { ...request(), confirmation: true, preview_fingerprint: preview.fingerprint, selected_lines: [...state.selected].sort((a, b) => a - b) }));
        } catch (cause) { showError(error, failure(cause)); }
      });
    });
    const totals = preview.totals.map((total) => textItem(`${total.currency}: ${total.outstanding === null ? 'nenhum saldo informado' : `saldo devedor de ${moneyIn(total.outstanding, total.currency)}`} em ${plural(total.rows, 'operação', 'operações')}${total.without_outstanding && total.outstanding !== null ? `, ${total.without_outstanding} sem saldo` : ''}`));
    const panel = providersPanel(error);
    area.replaceChildren(...[
      el('ul', { class: 'import-stats', 'aria-label': 'Resumo da prévia' }, Object.entries(STATE).filter(([key]) => preview.stats[key]).map(([key, [label, tone]]) => el('li', { class: `tag tag-${tone}`, text: `${label}: ${preview.stats[key]}` }))),
      panel,
      totals.length ? el('section', { class: 'stack-sm', 'aria-label': 'Totais para conferência' }, [el('h3', { class: 'small', text: 'Confira com o seu controle' }), el('ul', { class: 'plain-list small' }, totals)]) : null,
      el('div', { class: 'table-card' }, el('table', { class: 'data-table compact import-preview' }, [
        el('thead', {}, el('tr', {}, ['Registrar', 'Operação', 'Situação', 'Condição', 'Principal ou limite', 'Saldo ou uso', 'Vencimento'].map((text) => el('th', { scope: 'col', text })))),
        el('tbody', {}, preview.rows.map(row))])),
      count, error, el('div', { class: 'form-actions' }, [button('Voltar às colunas', { variant: 'ghost', onClick: stepTwo }), confirm])
    ].filter(Boolean));
    sync();
  }

  // ---------------------------------------------------------- 4. resultado
  function stepFour(out) {
    setStep(4);
    const clean = !out.failed && !out.unknown && !out.without_balance;
    const parts = [out.imported && plural(out.imported, 'operação registrada', 'operações registradas'), out.balances && plural(out.balances, 'saldo novo registrado', 'saldos novos registrados'),
      out.failed && plural(out.failed, 'linha não registrada', 'linhas não registradas'), out.unknown && plural(out.unknown, 'linha sem confirmação', 'linhas sem confirmação')].filter(Boolean);
    const entity = [...new Set(state.preview.rows.filter((row) => out.rows.some((done) => done.line === row.line && done.facility_id)).map((row) => row.values.legal_entity_id).filter(Boolean))];
    const pending = clean ? [] : out.rows.filter((row) => !['imported', 'balance_recorded'].includes(row.state));
    area.replaceChildren(
      el('div', { class: `callout callout-${clean ? 'success' : 'warning'}`, role: 'status' }, [icon(clean ? 'checkCircle' : 'alert', { size: 16 }), textSpan(`${parts.join(', ')}.`)]),
      ...(pending.length ? [el('ul', { class: 'plain-list small' }, pending.map((row) => textItem(`Linha ${row.line}, ${row.name}: ${RESULT[row.state] || 'confira'}${row.reason ? `. ${row.reason}` : ''}`)))] : []),
      mutedText('A posição econômica já lê estas operações. Percentual do CDI, convenção de juros e cronograma de amortização não vêm da planilha: a posição mostra o que falta em cada uma.'),
      el('div', { class: 'form-actions' }, [
        button('Importar outra planilha', { variant: 'ghost', onClick: () => { fileInput.value = ''; stepOne(); } }),
        ...(entity.length ? [el('a', { class: 'btn btn-primary', href: ctx.href(`/finance/twin.html?entidade=${encodeURIComponent(entity[0])}`) }, el('span', { class: 'btn-label', text: 'Ver posição econômica' }))] : [])]));
    state.wrote = true;
  }

  stepOne();
  return drawer({
    title: 'Importar dívidas de uma planilha', subtitle: 'Empréstimos, linhas e saldos, com prévia antes de gravar.', className: 'drawer-wide import-drawer',
    body: el('div', { class: 'stack' }, [steps, area]), onClose: () => { if (state.wrote) ctx.reload(); }
  });
}

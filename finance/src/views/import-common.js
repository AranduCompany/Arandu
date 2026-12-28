// Peças comuns das importações por planilha (dívidas e cronogramas): etapas, leitura do arquivo e mensagens de erro.
// Nada aqui lê célula: o arquivo vai inteiro para o servidor, que devolve colunas e prévia.
import { el, textSpan } from '../core.js';
import { button, discardDialog, field, mutedText, sessionLink } from '../ui.js';
import { readingNotes } from '../../../lib/finance/facility-import-fields.mjs';
import { toBase64 } from './fee-import.js';

const MAX_BYTES = 65536;
export const picker = (options, attrs = {}) => el('select', { class: 'input', ...attrs }, options.map(([value, label]) => new Option(label, value)));
export const alertBox = () => el('div', { class: 'callout callout-error compact', role: 'alert', hidden: true });
export function showError(box, content) { box.replaceChildren(...(Array.isArray(content) ? content : [el('p', { text: content })])); box.hidden = false; }
export const busy = async (control, run) => { control.disabled = true; try { await run(); } finally { control.disabled = false; } };
export const leaveImport = () => discardDialog({ title: 'Sair da importação?', description: 'A planilha foi lida, mas nada foi gravado. As colunas e as escolhas feitas aqui serão perdidas.' });
export const templateFor = (fields) => `\uFEFF${fields.map(([, label]) => label).join(';')}\r\n`;

export function importError(error, forbidden) {
  if (error?.status === 403) return forbidden;
  if (error?.status >= 400 && error.status < 500 && error.message) return error.message;
  return 'Não recebemos confirmação do servidor. Gere a prévia de novo: o que já foi gravado aparece como já registrado.';
}

/**
 * Etapas e área da importação, com a primeira etapa (arquivo) pronta.
 * @param {{ctx: object, route: string, intro: string, forbidden: string, template: {fields: any[], name: string}, extra?: Node[], onRead: () => void}} options
 *   extra: nós a mais na etapa do arquivo; onRead: chamado depois que o servidor devolveu as colunas (em `state.inspection`).
 */
export function importShell({ ctx, route, intro, forbidden, template, extra = [], onRead }) {
  const state = { file: null, bytes: null, format: null, inspection: null, mapping: {}, notes: [], preview: null, open: false };
  const steps = el('ol', { class: 'import-steps', 'aria-label': 'Etapas da importação' }, ['Arquivo', 'Colunas', 'Prévia', 'Resultado'].map((label, i) => el('li', { dataset: { step: String(i + 1) }, text: label })));
  const area = el('div', { class: 'stack import-area', 'aria-live': 'polite' });
  const setStep = (n) => { for (const li of steps.children) { const s = Number(li.dataset.step); li.setAttribute('aria-current', s === n ? 'step' : 'false'); li.dataset.done = String(s < n); } if (n > 1) steps.scrollIntoView({ block: 'nearest' }); };
  const failure = (error) => [textSpan(importError(error, forbidden)), ...(sessionLink(error) ? [' ', sessionLink(error)] : [])];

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
    area.replaceChildren(mutedText(intro), field({ label: 'Arquivo', control: fileInput, required: true }), ...csvOnly, ...extra, error,
      el('div', { class: 'form-actions' }, [
        el('a', { class: 'btn btn-ghost', href: `data:text/csv;charset=utf-8,${encodeURIComponent(templateFor(template.fields))}`, download: template.name }, el('span', { class: 'btn-label', text: 'Baixar modelo' })), next]));
  }
  async function readFile(error) {
    error.hidden = true;
    const f = fileInput.files?.[0];
    const format = f && (/\.xlsx$/i.test(f.name) ? 'xlsx' : /\.csv$/i.test(f.name) ? 'csv' : null);
    if (!f) return showError(error, 'Escolha um arquivo CSV ou XLSX.');
    if (!format) return showError(error, 'Formato não suportado: use .csv ou .xlsx.');
    if (!f.size || f.size > MAX_BYTES) return showError(error, f.size ? 'O arquivo passa de 64 KiB. Divida a planilha.' : 'Arquivo vazio.');
    Object.assign(state, { file: f, format, bytes: new Uint8Array(await f.arrayBuffer()), preview: null });
    try { state.inspection = (await ctx.send(`${route}/inspect`, payload())).inspection; } catch (cause) { return showError(error, failure(cause)); }
    state.notes = readingNotes(state.inspection.reading, format === 'csv' ? delimiter.value : null);
    // O separador que leu o cabeçalho é o que vale daqui em diante, na prévia e na confirmação.
    if (state.inspection.reading?.delimiter) delimiter.value = state.inspection.reading.delimiter;
    state.mapping = { ...state.inspection.mapping };
    state.open = true;
    return onRead();
  }
  /** Como o arquivo foi lido: o que ficou de fora ou foi ajustado na forma, nunca no valor. */
  const reading = () => (state.notes.length ? [el('ul', { class: 'plain-list small', 'data-testid': 'import-reading', 'aria-label': 'Como o arquivo foi lido' }, state.notes.map((text) => el('li', { text })))] : []);
  /** Um seletor de coluna por campo; `read` devolve o mapeamento ou o texto do que falta. `twin`: par de campos que podem vir da mesma coluna. */
  function columnControls(fields, requiredKeys, { twin = [] } = {}) {
    const controls = new Map();
    const nodes = fields.map(([key, label, hint]) => {
      const required = requiredKeys.includes(key);
      const control = picker([['', required ? 'Escolha a coluna' : 'Não está na planilha'], ...state.inspection.columns.map((column) => [column, column])], { dataset: { field: key } });
      control.value = state.mapping[key] || '';
      controls.set(key, control);
      return field({ label, control, required, optionalLabel: !required, hint });
    });
    return { nodes, control: (key) => controls.get(key), read() {
      state.mapping = Object.fromEntries([...controls].filter(([, control]) => control.value).map(([key, control]) => [key, control.value]));
      const missing = fields.filter(([key]) => requiredKeys.includes(key) && !state.mapping[key]).map(([, label]) => label);
      const columns = Object.entries(state.mapping).filter(([key, column]) => key !== twin[0] || column !== state.mapping[twin[1]]).map(([, column]) => column);
      const repeated = columns.find((column, i) => columns.indexOf(column) !== i);
      return missing.length ? `Escolha a coluna de: ${missing.join(', ')}.` : repeated ? `A coluna "${repeated}" foi usada em mais de um campo.` : null;
    } };
  }
  return { state, steps, area, setStep, failure, payload, numbers, reading, columnControls, start: stepOne, restart() { state.open = false; fileInput.value = ''; stepOne(); },
    /** Planilha lida e ainda não gravada: colunas e escolhas por linha se perdem ao fechar. */
    confirmClose: () => !state.open || leaveImport() };
}

// Documento, contrato e cadastro lado a lado (ARA-34): onde a mesma condição está escrita de formas diferentes, quanto isso pesa e
// onde se resolve. A comparação vem pronta de lib/finance/record-agreement.mjs; aqui nada é calculado nem escolhido.
import { el, icon, plural, textSpan } from '../core.js';
import { button, linkButton, mutedText, tag } from '../ui.js';
import { recordAttrs, recordPage } from '../../../lib/finance/record-links.mjs';
import { AGREEMENT_BOUNDARY, AGREEMENT_STATE, BLOCKED, SOURCE_NAME, TO_CONFIRM, agreementHeadline, agreementTaskTitle, agreementValue, differenceText, notComparedText, sourceNote } from '../../../lib/finance/record-agreement-copy.mjs';
import { recordLink } from './context-panel.js';
import { askCheck, scopedCard, unreadTasksNote } from './record-check.js';

const SMALL = { size: 'sm', variant: 'ghost' };
const documentHref = (id) => `/finance/extractions.html?id=${encodeURIComponent(id)}`;

function valueCell(item, kind) {
  const found = item.sources.filter((s) => s.source === kind);
  return el('div', { 'data-source': kind }, [el('dt', { text: SOURCE_NAME[kind] }), ...(found.length ? found.map((s) => el('dd', {}, [el('strong', { text: agreementValue(item, s.value) }), mutedText(sourceNote(s) ?? '', 'span')])) : [el('dd', {}, mutedText('Não informado', 'span'))])]);
}

function actions(ctx, item, { manage, resolve, onTask }) {
  const registry = item.sources.find((s) => s.source === 'registry'), documents = [...new Set(item.sources.filter((s) => s.source === 'document').map((s) => s.extraction_id))];
  const fix = manage && resolve && registry && item.state === 'conflict' ? button('Corrigir cadastro', { ...SMALL, attrs: { 'aria-label': `Corrigir cadastro: ${item.contract}, ${item.label.toLowerCase()}` },
    onClick: () => resolve({ facility_id: item.facility_id }, { action: 'complete', field: registry.field }, fix) }) : null;
  const read = documents.map((id) => linkButton('Conferir no documento', ctx.href(documentHref(id)), item.state === 'to_confirm' ? { size: 'sm' } : SMALL));
  const { line, ask, slot } = askCheck(ctx, { task: item.task, title: agreementTaskTitle(item), contract_id: item.contract_id, what: `${item.contract}, ${item.label.toLowerCase()}` }, onTask);
  return [line, el('div', { class: 'agr-actions' }, [...read, fix, ask].filter(Boolean)), slot].filter(Boolean);
}

export function agreementRow(ctx, item, options = {}) {
  const [label, tone] = AGREEMENT_STATE[item.state];
  const kinds = ['registry', 'contract', 'document'].filter((kind) => kind !== 'registry' || item.facility_id);
  return el('li', { class: 'agr-row', 'data-testid': 'agreement-item', 'data-state': item.state }, [
    el('div', { class: 'agr-head' }, [el('strong', { text: item.label }), options.named === false ? null : recordLink(ctx, 'contrato', item.contract_id, item.contract), tag(label, tone)].filter(Boolean)),
    el('dl', { class: 'agr-values' }, kinds.map((kind) => valueCell(item, kind))),
    el('p', {}, [textSpan([differenceText(item), item.effect].filter(Boolean).join(' ')), item.blocks_scenarios ? el('strong', { text: ` ${BLOCKED}` }) : null].filter(Boolean)),
    item.state === 'to_confirm' ? mutedText(TO_CONFIRM) : null,
    ...actions(ctx, item, options)
  ].filter(Boolean));
}

/** A comparação de um contrato só, para o painel dele. Nada quando nenhuma condição aparece em dois lugares. */
export const contractAgreement = (ctx, data, options) => (data.compared ? [mutedText(agreementHeadline(data)), unreadTasksNote(ctx, data, data.items.length),
  data.items.length ? el('ul', { class: 'agr-rows', role: 'list' }, data.items.map((item) => agreementRow(ctx, item, { ...options, named: false }))) : null].filter(Boolean) : null);

function outside(ctx, data) {
  const names = (rows) => el('ul', { class: 'agr-names' }, rows.map((row) => el('li', {}, el('a', { href: ctx.href(recordPage('contrato', row.contract_id)), ...recordAttrs('contrato', row.contract_id), text: row.contract }))));
  const groups = [
    data.not_compared.length ? ['Não comparado', el('ul', { class: 'agr-names' }, data.not_compared.map((row) => el('li', { text: notComparedText(row) })))] : null,
    data.without_document.length ? ['Sem documento lido', names(data.without_document)] : null,
    data.without_terms.length ? ['Sem termos registrados no contrato', names(data.without_terms)] : null
  ].filter(Boolean);
  if (!groups.length) return null;
  const n = new Set([...data.not_compared, ...data.without_document, ...data.without_terms].map((row) => row.contract_id)).size;
  return el('details', { class: 'agr-more' }, [el('summary', { text: `O que ficou fora da comparação em ${plural(n, 'contrato', 'contratos')}` }), ...groups.map(([title, body]) => el('section', {}, [el('h3', { text: title }), body]))]);
}

export const agreementCard = (ctx, { manage, resolve }) => scopedCard(ctx, {
  id: 'divergencias', testid: 'record-agreement', title: 'Documento, contrato e cadastro', path: 'record-agreement', waiting: 'Comparando os registros…', failure: 'Não foi possível comparar os registros',
  body: (data, reload) => ({ subtitle: agreementHeadline(data), body: [
    data.documents_read ? null : el('p', { class: 'callout callout-warning compact' }, [icon('alert', { size: 14 }), textSpan('Os documentos não puderam ser lidos agora. A comparação abaixo é só entre contrato e cadastro.')]),
    unreadTasksNote(ctx, data, data.items.length),
    data.items.length ? el('ul', { class: 'agr-rows', role: 'list' }, data.items.map((item) => agreementRow(ctx, item, { manage, resolve, onTask: reload }))) : null,
    data.items.length ? mutedText(AGREEMENT_BOUNDARY) : null, outside(ctx, data)
  ].filter(Boolean) })
});

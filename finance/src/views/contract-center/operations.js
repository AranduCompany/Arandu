// Do contrato à exposição (ARA-31): operações de dívida deste contrato, o que contrato e operação registram de cada
// campo, o uso no Digital Twin e as divergências de pagamento. Leitura do servidor; a tela não calcula nem aponta causa.
import { el, enumLabel, formatDate, moneyIn, percent } from '../../core.js';
import { button, confirmDialog, loading, mutedText, tag, toast, toastError } from '../../ui.js';
import { classificationView, exposureGaps, indexerLabel } from '../../../../lib/finance/economic-twin-copy.mjs';
import { startInvestigationHref } from '../../../../lib/finance/economic-investigation-copy.mjs';
import { termField } from '../../../../lib/finance/contract-terms.mjs';
import { termValue } from './terms.js';

const STATE = {
  same: ['Igual', 'success'], different: ['Diferente', 'warning'], only_contract: ['Falta na operação', 'neutral'],
  only_operation: ['Falta no contrato', 'neutral'], not_comparable: ['Contrato com várias operações', 'neutral']
};
const DIVERGENCE = { confirmed_difference: ['Diferença confirmada', 'warning'], explainable_difference: ['Diferença explicável', 'neutral'], insufficient_data: ['Dado insuficiente', 'neutral'] };
const STATUS = { prospective: 'Em prospecção', matured: 'Encerrada', cancelled: 'Cancelada' };
// Taxas são guardadas com quatro casas; arredondar a duas esconderia a diferença que a linha aponta.
const rate = (value) => percent(value, 4);
// Contratos que não são dívida: a seção só aparece quando há operação ligada ou diferença com documento.
const NOT_DEBT = new Set(['acquiring', 'cash_management', 'insurance']);
const month = (value) => value.split('-').reverse().join('/');

function shown(row, value, currency) {
  if (value === null) return 'Não informado';
  if (row.key === 'indexer') return indexerLabel(value);
  if (row.type === 'money') return moneyIn(value, currency);
  if (row.type === 'percent') return rate(value);
  if (row.type === 'date') return formatDate(value);
  return row.type === 'enum' ? enumLabel(value) : String(value);
}

function comparison(operation) {
  const table = el('table', { class: 'data-table compact' }, [el('caption', { class: 'sr-only', text: `Contrato e operação ${operation.name}` }),
    el('thead', {}, el('tr', {}, ['Campo', 'Contrato', 'Operação', 'Situação'].map((text) => el('th', { scope: 'col', text })))),
    el('tbody', {}, operation.comparison.map((row) => el('tr', {}, [el('td', { class: 'cell-primary', 'data-label': 'Campo' }, el('strong', { text: row.label })),
      el('td', { class: 'num', 'data-label': 'Contrato', text: shown(row, row.contract, operation.currency) }),
      el('td', { class: 'num', 'data-label': 'Operação', text: shown(row, row.operation, operation.currency) }),
      el('td', { 'data-label': 'Situação' }, tag(...STATE[row.state]))])))]);
  const different = operation.comparison.filter((row) => row.state === 'different');
  const summary = different.length ? `${different.length} ${different.length === 1 ? 'campo diferente' : 'campos diferentes'}: ${different.map((row) => row.label.toLowerCase()).join(', ')}` : 'Nenhum campo comparável difere';
  return el('details', { class: 'cc-history', open: different.length > 0 }, [el('summary', { text: `Contrato e operação. ${summary}` }), el('div', { class: 'table-scroll', tabindex: '0', role: 'group', 'aria-label': `Comparação de ${operation.name}` }, table)]);
}

function exposure(out, operation) {
  if (out.exposures.status !== 'available') return mutedText('Uso no Digital Twin indisponível agora. Nada foi presumido.');
  const row = out.exposures.rows.find((item) => item.facility_id === operation.id);
  if (!row) return mutedText('Esta operação não aparece no Digital Twin nesta data.');
  const view = classificationView(row.classification);
  const gaps = exposureGaps(row);
  return el('div', { class: 'stack' }, [el('p', { class: 'small' }, [tag(view.label, view.tone), ` ${view.text}`]),
    mutedText(row.balance?.outstanding ? `Saldo de ${moneyIn(row.balance.outstanding, operation.currency)}${row.balance.as_of ? ` em ${formatDate(row.balance.as_of)}` : ''}.` : 'Nenhum saldo registrado. Ausência de saldo não é saldo zero.'),
    gaps.length ? mutedText(`Pendências: ${gaps.join('; ')}.`) : null].filter(Boolean));
}

function divergences(out, operation) {
  if (out.divergences.status !== 'available') return mutedText('Pagamentos indisponíveis agora. Isso não significa ausência de divergência.');
  const items = out.divergences.items.filter((item) => item.facility_id === operation.id);
  if (!items.length) return mutedText(`Nenhuma divergência de principal nos últimos ${out.divergences.months} meses entre os lançamentos e o cronograma registrados.`);
  return el('ul', { class: 'plain-list small' }, items.slice(0, 6).map((item) => el('li', {}, [tag(...DIVERGENCE[item.category]),
    ` ${month(item.month)}${item.difference ? `: ${moneyIn(item.difference, item.currency)}` : ''}. ${item.explanation ?? item.reason ?? item.note}`]))
    .concat(items.length > 6 ? [el('li', { class: 'muted', text: `Mais ${items.length - 6} no detalhe da investigação.` })] : []));
}

function documentNotes(out, contract) {
  const docs = out.documents;
  if (docs.status !== 'available') return mutedText('Não foi possível comparar com os documentos revisados agora.');
  const read = (item, value) => termValue(termField(contract.product, item.key), value, contract.currency);
  const source = (item) => [item.source.document_title ? `documento "${item.source.document_title}"` : 'documento do contrato', item.source.page ? `página ${item.source.page}` : null].filter(Boolean).join(', ');
  const lines = [
    ...docs.different.map((item) => `${item.label}: o contrato registra ${read(item, item.contract)} e o ${source(item)} confirma ${read(item, item.document)}.`),
    ...docs.conflicts.map((item) => `${item.label}: documentos confirmados não concordam entre si.`),
    ...docs.missing_in_terms.map((item) => `${item.label}: ${read(item, item.document)} confirmado no ${source(item)}, ainda fora dos termos.`)
  ];
  if (!lines.length) return null;
  return el('div', { class: 'callout callout-warning compact', role: 'note' }, el('div', { class: 'stack' }, [el('strong', { text: 'Documento e termos do contrato' }), el('ul', { class: 'plain-list small' }, lines.map((text) => el('li', { text })))]));
}

export function contractOperationsSection(ctx, contract, { manage = false } = {}) {
  const headId = `ops-${contract.id}`;
  const head = el('div', { class: 'cc-head' }, el('h3', { id: headId, text: 'Operações e exposição' }));
  const box = el('section', { class: 'cc-section contract-operations', 'aria-labelledby': headId }, [head, loading('Carregando operações do contrato…')]);

  async function link(candidate) {
    if (!await confirmDialog({ title: 'Vincular operação ao contrato?', description: `${candidate.name} passa a usar os termos deste contrato no Digital Twin. Os valores da operação não mudam, e o vínculo fica no histórico.`, confirmLabel: 'Vincular' })) return;
    try {
      await ctx.send('facilities', { organization_id: ctx.organization.id, facility_id: candidate.id, contract_id: contract.id });
      toast('Operação vinculada ao contrato.');
      load();
    } catch (error) { toastError(error); }
  }
  async function register(draft) {
    try {
      const [{ loadEntities }, { facilityForm }] = await Promise.all([import('../entities.js'), import('../portfolio-forms.js')]);
      facilityForm({ ...ctx, reload: load }, await loadEntities(ctx), null, draft);
    } catch (error) { toastError(error); }
  }

  function render(out) {
    const open = out.operations.filter((row) => row.status === 'active');
    const diverged = out.divergences.status === 'available' && out.divergences.items.length > 0;
    const investigate = open.length ? el('a', { class: 'btn btn-sm btn-secondary', href: ctx.href(startInvestigationHref({ journey: diverged ? 'costs' : 'exposure', entity: contract.legal_entity_id ?? null, asOf: out.as_of })), text: diverged ? 'Investigar custos' : 'Investigar exposição' }) : null;
    const add = manage ? button('Registrar operação deste contrato', { size: 'sm', iconName: 'plus', onClick: () => register(out.draft) }) : null;
    head.replaceChildren(...[el('h3', { id: headId, text: 'Operações e exposição' }), investigate].filter(Boolean));
    const notes = documentNotes(out, contract);
    if (NOT_DEBT.has(contract.product) && !out.operations.length) {
      if (notes) box.replaceChildren(el('h3', { id: headId, text: 'Documento e termos' }), notes); else box.remove();
      return;
    }
    const nodes = [head, notes];
    if (!out.operations.length) nodes.push(el('p', { class: 'muted', text: 'Nenhuma operação de dívida está ligada a este contrato. Sem o vínculo, os termos dele não entram no Digital Twin nem nos cenários.' }));
    for (const row of out.operations) nodes.push(el('article', { class: 'version-row', dataset: { operation: row.id }, 'aria-label': row.name }, [
      el('div', { class: 'version-head' }, [el('strong', { text: row.name }), STATUS[row.status] ? tag(STATUS[row.status], 'neutral') : null, mutedText(`${row.currency} · ${indexerLabel(row.indexer)}`, 'span')].filter(Boolean)),
      comparison(row), exposure(out, row), divergences(out, row)]));
    if (manage && out.candidates.length) nodes.push(el('details', { class: 'cc-history', open: !out.operations.length }, [
      el('summary', { text: `Operações da mesma instituição sem contrato (${out.candidates.length})` }),
      el('ul', { class: 'milestone-list', role: 'list' }, out.candidates.slice(0, 20).map((item) => el('li', { class: 'milestone-row' }, [
        el('div', { class: 'milestone-main' }, [el('strong', { text: item.name }), mutedText([item.reference || 'Sem referência registrada', item.same_number ? 'mesmo número do contrato' : null].filter(Boolean).join(' · '), 'span')]),
        button('Vincular', { size: 'sm', attrs: { 'aria-label': `Vincular ${item.name}` }, onClick: () => link(item) })]))),
      ...(out.candidates.length > 20 ? [mutedText(`Mostrando 20 de ${out.candidates.length}. As demais podem ser vinculadas depois.`)] : [])]));
    if (add) nodes.push(el('div', { class: 'form-actions' }, add));
    nodes.push(mutedText(out.boundary));
    box.replaceChildren(...nodes.filter(Boolean));
  }
  const load = () => ctx.api(`contract-operations?contract_id=${encodeURIComponent(contract.id)}`).then(render).catch((error) => {
    const quiet = [404, 503].includes(error.status);
    box.replaceChildren(head, quiet ? mutedText('Operações deste contrato indisponíveis neste ambiente.') : el('div', { class: 'callout callout-warning compact', role: 'alert' }, [
      el('span', { text: error.status === 403 ? 'Seu acesso não permite ver as operações deste contrato.' : 'Não conseguimos carregar as operações agora. Isso não significa que não existam.' }), error.status === 403 ? null : button('Tentar de novo', { size: 'sm', onClick: load })].filter(Boolean)));
  });
  load();
  return box;
}

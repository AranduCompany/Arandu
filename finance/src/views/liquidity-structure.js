// Outra forma de pagar uma operação dentro do plano de liquidez (ARA-51): o que veio da aba Alternativas e a leitura do resultado.
// As condições são montadas e editadas lá, onde estão o contrato e os limites de cada operação; aqui elas só entram e saem do plano.
import { el, plural } from '../core.js';
import { button, card, linkButton, mutedText } from '../ui.js';
import { basisTag } from './economic-blocks.js';
import { recordLink } from './context-panel.js';
import { outcomeCell, outcomeCells, outcomeColumns } from './liquidity-outcome.js';
import { brl } from '../../../lib/finance/economic-impact-copy.mjs';
import { alternativeRequestHref, changeTexts, hypothesisTexts, rateText, systemText } from '../../../lib/finance/debt-alternatives-copy.mjs';
import { displayPeriod } from '../../../lib/finance/display-period.mjs';
import { STRUCTURE_NOTE, structureReading } from '../../../lib/finance/structure-cash.mjs';

/**
 * @param {{ structure?: {facility_id:string,alternatives:object[],operation?:string}|null, openAlternatives: (target?:object)=>void, basis: ()=>string, onRemove: ()=>void }} options
 *   `basis`: a contagem de dias escolhida no plano, que a edição em Alternativas também precisa
 */
export function structureStudy({ structure = null, openAlternatives, basis, onRemove }) {
  const node = el('div', { class: 'liq-study' });
  let current = structure;
  function paint() {
    if (!current) {
      node.replaceChildren(mutedText('E se uma operação fosse amortizada, alongada ou tivesse outra taxa? Monte em Alternativas e traga para cá.'),
        el('div', {}, button('Montar em Alternativas', { size: 'sm', variant: 'secondary', onClick: () => openAlternatives() })));
      return;
    }
    node.replaceChildren(
      el('div', { class: 'liq-structure' }, [el('strong', { text: current.operation ?? 'Operação do plano guardado' }),
        el('ul', {}, current.alternatives.map((row) => el('li', { text: `${row.label}: ${hypothesisTexts(row).filter((text) => text !== row.label).join(', ')}` })))]),
      el('div', { class: 'liq-actions' }, [
        button('Mudar em Alternativas', { size: 'sm', variant: 'ghost', onClick: () => openAlternatives({ study: { facility_id: current.facility_id, alternatives: current.alternatives, ...(basis() ? { fixed_rate_basis: basis() } : {}) } }) }),
        button('Tirar do plano', { size: 'sm', variant: 'ghost', onClick: () => { current = null; paint(); onRemove(); } })
      ]));
  }
  paint();
  return { node, count: () => (current ? 1 : 0), read: () => current,
    /** O nome da operação só vem com o resultado quando o estudo volta de um cenário guardado. */
    named(operation) { if (current && operation && current.operation !== operation) { current = { ...current, operation }; paint(); } } };
}

/** O caixa com cada estrutura, ao lado da de hoje. */
export function structureCard(ctx, plan) {
  const { structure } = plan;
  if (!structure) return null;
  const end = displayPeriod(plan.months.at(-1).month), columns = ['Estrutura', 'Pago agora', 'Parcelas da operação', ...outcomeColumns(plan)];
  const paid = (row) => outcomeCell('Parcelas da operação', brl(row.payments_in_period), Number(row.payments_after_period) ? `mais ${brl(row.payments_after_period)} depois de ${end}` : 'nada depois do período');
  const name = (label, text) => el('td', { class: 'cell-primary', 'data-label': 'Estrutura' }, [el('span', { text: label }), el('span', { class: 'cell-sub muted small', text })]);
  const { current } = structure;
  const rows = [
    el('tr', {}, [name('Hoje', `${plural(current.term_months, 'mês', 'meses')}, ${systemText(current.system)}, ${rateText(current.rate)}`), outcomeCell('Pago agora', '—'), paid(current), ...outcomeCells(plan, { outcome: plan.base, stressed: plan.stressed, total: plan.known_total })]),
    ...structure.alternatives.map((row) => el('tr', {}, [name(row.label, changeTexts(row).join(', ')), outcomeCell('Pago agora', Number(row.upfront) ? brl(row.upfront) : '—'), paid(row), ...outcomeCells(plan, { outcome: row.outcome, stressed: row.stressed, total: row.known_total })]))
  ];
  const reading = structureReading(plan), requests = ctx.can('create_rfq') ? structure.alternatives.filter((row) => Number(row.balance_after_brl) > 0) : [];
  return card({ className: 'liq-card', headingLevel: 3, title: structure.alternatives.length === 1 ? 'O caixa com a outra estrutura' : 'O caixa com cada estrutura', actions: basisTag('simulated'),
    body: [
      el('p', { class: 'muted' }, [recordLink(ctx, 'operacao', structure.facility_id, structure.operation), structure.alternatives.length > 1 ? ' · cada linha supõe mudar só daquela forma' : '']),
      reading.length ? el('div', { class: 'liq-missing', role: 'note' }, reading.length === 1 ? el('span', { text: reading[0] }) : el('ul', {}, reading.map((text) => el('li', { text })))) : null,
      el('div', { class: 'table-scroll' }, el('table', { class: 'data-table compact liq-table liq-offers-table', 'aria-label': 'Caixa com cada estrutura' }, [
        el('thead', {}, el('tr', {}, columns.map((label, i) => el('th', { scope: 'col', class: i ? 'num' : '', text: label })))), el('tbody', {}, rows)])),
      mutedText(STRUCTURE_NOTE),
      requests.length ? mutedText('Para pedir condições reais, a solicitação leva o saldo e o prazo da estrutura. A taxa que você testou não vai.') : null,
      requests.length ? el('div', { class: 'liq-actions' }, requests.map((row) => linkButton(requests.length === 1 ? 'Preparar solicitação' : `Solicitar: ${row.label}`, ctx.href(alternativeRequestHref(structure, { balance_after_brl: row.balance_after_brl, term_months: row.changes.term_months ?? current.term_months })), { size: 'sm', variant: 'ghost', iconName: 'file' }))) : null
    ].filter(Boolean) });
}

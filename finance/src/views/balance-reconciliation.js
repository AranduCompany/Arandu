// Saldo × pagamentos × cronograma (ARA-34): do saldo anterior ao novo, com a conta à vista e onde se resolve. A conta vem pronta de
// lib/finance/balance-reconciliation.mjs; aqui nada é calculado.
import { el, formatDate, icon, moneyIn, plural, textSpan } from '../core.js';
import { button, linkButton, mutedText, tag } from '../ui.js';
import { recordAttrs, recordPage } from '../../../lib/finance/record-links.mjs';
import { OUTSIDE_ORDER, RECONCILIATION_BOUNDARY, RECONCILIATION_STATE, movementLines, originText, outsideTitle, pendingMovement, reconciliationHeadline, reconciliationTaskTitle } from '../../../lib/finance/balance-reconciliation-copy.mjs';
import { missingPayoff } from '../../../lib/finance/balance-reconciliation.mjs';
import { recordLink } from './context-panel.js';
import { askCheck, scopedCard, unreadTasksNote } from './record-check.js';

// Falta lançamento: registrar o pagamento resolve. Saldo igual ao cronograma: o que se confere é o lançamento. Nos demais, o saldo.
const PAYMENT_MISSING = ['no_payment', 'schedule_without_payment', 'fell_more'];
const cell = (label, value, note) => el('div', {}, [el('dt', { text: label }), el('dd', {}, [el('strong', { text: value }), note ? mutedText(note, 'span') : null].filter(Boolean))]);

function account(move, currency) {
  const money = (value) => moneyIn(value, currency);
  if (move.state === 'conflict') return null;
  return el('dl', { class: 'agr-values' }, [
    cell(`Saldo em ${formatDate(move.from.as_of)}`, money(move.from.outstanding)),
    cell('Principal lançado', move.paid.entries ? money(move.paid.principal) : 'Nenhum', move.paid.entries ? plural(move.paid.entries, 'pagamento', 'pagamentos') : 'pagamento no período'),
    move.scheduled ? cell('Principal no cronograma', money(move.scheduled.principal), plural(move.scheduled.installments, 'parcela', 'parcelas')) : null,
    cell('Saldo esperado', money(move.expected), 'anterior menos o lançado'),
    cell(`Saldo em ${formatDate(move.to.as_of)}`, money(move.to.outstanding))
  ].filter(Boolean));
}

function period(move, currency) {
  const origin = originText(move), cells = account(move, currency);
  return [cells, // Com a conta à vista, a primeira frase só repetiria os números dela.
    ...movementLines(move, currency).slice(cells ? 1 : 0).map((line, index) => el('p', index || move.state !== 'open' ? { class: 'muted' } : {}, textSpan(line))),
    origin ? el('details', { class: 'agr-more' }, [el('summary', { text: 'De onde vieram os saldos' }), mutedText(origin)]) : null].filter(Boolean);
}

function row(ctx, operation, { manage, resolve, onTask }) {
  const move = pendingMovement(operation), payoff = missingPayoff(operation), missing = Boolean(payoff) || PAYMENT_MISSING.includes(move.reading) || move.months?.some((m) => m.paid === null);
  const act = (label, action) => { const node = button(label, { size: 'sm', attrs: { 'aria-label': `${label}: ${operation.operation}` }, onClick: () => resolve(operation, { action, months: [], payoff }, node) }); return node; };
  const { line, ask, slot } = askCheck(ctx, { task: operation.task, title: reconciliationTaskTitle(operation), contract_id: operation.contract_id, what: `saldo de ${operation.operation}` }, onTask);
  return el('li', { class: 'agr-row', 'data-testid': 'reconciliation-item', 'data-state': move.state }, [
    el('div', { class: 'agr-head' }, [recordLink(ctx, 'operacao', operation.facility_id, operation.operation), tag(...RECONCILIATION_STATE[move.state])]),
    ...period(move, operation.currency),
    operation.open > 1 ? mutedText(`Mais ${plural(operation.open - 1, 'período anterior também não fecha', 'períodos anteriores também não fecham')}. Abra a operação para ver todos.`) : null,
    line, el('div', { class: 'agr-actions' }, [(move.reading === 'schedule' || move.settles) && !missing ? linkButton('Ver pagamentos', ctx.href(recordPage('operacao', operation.facility_id)), { size: 'sm', attrs: { ...recordAttrs('operacao', operation.facility_id), 'aria-label': `Ver pagamentos: ${operation.operation}` } })
      : manage ? act(missing ? 'Registrar pagamento' : 'Registrar saldo', missing ? 'payment' : 'balance') : null, ask].filter(Boolean)), slot
  ].filter(Boolean));
}

function outside(ctx, data) {
  if (!data.outside.length) return null;
  const groups = OUTSIDE_ORDER.map((reason) => [reason, data.outside.filter((o) => o.reason === reason)]).filter(([, rows]) => rows.length);
  return el('details', { class: 'agr-more' }, [el('summary', { text: `O que ficou fora da conferência: ${plural(data.outside.length, 'operação', 'operações')}` }), ...groups.map(([reason, rows]) => el('section', {}, [
    el('h3', { text: outsideTitle(reason) }), el('ul', { class: 'agr-names' }, rows.map((o) => el('li', {}, el('a', { href: ctx.href(recordPage('operacao', o.facility_id)), ...recordAttrs('operacao', o.facility_id), text: o.operation }))))]))]);
}

/** Todos os períodos de uma operação, para o painel dela. */
export function operationReconciliation(data) {
  const operation = data.operations?.[0];
  if (!operation) return null;
  return [el('ul', { class: 'agr-rows', role: 'list' }, operation.movements.map((move) => el('li', { class: 'agr-row', 'data-testid': 'reconciliation-item', 'data-state': move.state }, [
    el('div', { class: 'agr-head' }, [el('strong', { text: `${formatDate(move.from.as_of)} a ${formatDate(move.to.as_of)}` }), tag(...RECONCILIATION_STATE[move.state])]), ...period(move, operation.currency)
  ]))), operation.state === 'open' ? mutedText(RECONCILIATION_BOUNDARY) : null].filter(Boolean);
}

export const reconciliationCard = (ctx, { manage, resolve }) => scopedCard(ctx, {
  id: 'saldos', testid: 'balance-reconciliation', title: 'Saldos e pagamentos', path: 'balance-reconciliation', waiting: 'Conferindo os saldos…', failure: 'Não foi possível conferir os saldos',
  body: (data, reload) => {
    const pending = data.operations.filter((o) => pendingMovement(o));
    return { subtitle: reconciliationHeadline(data), body: [
      data.payments_read && !data.schedule_read ? el('p', { class: 'callout callout-warning compact' }, [icon('alert', { size: 14 }), textSpan('O cronograma não pôde ser lido agora. A conferência abaixo usa só os pagamentos lançados.')]) : null,
      unreadTasksNote(ctx, data, pending.length),
      pending.length ? el('ul', { class: 'agr-rows', role: 'list' }, pending.map((o) => row(ctx, o, { manage, resolve, onTask: reload }))) : null,
      pending.length ? mutedText(RECONCILIATION_BOUNDARY) : null, outside(ctx, data)
    ].filter(Boolean) };
  }
});

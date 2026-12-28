// Depois de encerrar uma operação (ARA-51): o pagamento da quitação sem lançamento e o contrato que continuou vigente sem dívida.
// O estado vem dos registros, então a lista é a mesma logo depois da quitação ou semanas mais tarde. Nada é encerrado sozinho.
import { el, formatDate, moneyIn } from '../../core.js';
import { button, tag, toastError } from '../../ui.js';
import { missingPayoff } from '../../../../lib/finance/balance-reconciliation.mjs';
import { CLOSE_CONTRACT, debtClosed, ENDING_UNREAD } from '../../../../lib/finance/settled-contracts.mjs';
import { contractLabel, lazySection, recordButton } from '../context-panel.js';

const TAGS = { true: ['Feito', 'success'], false: ['Falta', 'warning'], later: ['Depois', 'neutral'], unread: ['Não lido', 'neutral'] };
/** Passo de um fechamento: a situação, o que é e a ação que resolve. */
export const closeoutStep = (done, text, action) => el('li', { class: 'refi-step', dataset: { done: String(done) } }, [tag(...TAGS[done]), el('span', { class: 'refi-step-text', text }), action].filter(Boolean));

/** A conferência do saldo da operação encerrada. Pagamento não lido não é pagamento que falta. */
export const readSettlement = async (ctx, facility) => {
  const data = await ctx.api(`balance-reconciliation?${new URLSearchParams({ organization_id: ctx.orgId ?? ctx.organization.id, facility_id: facility.id })}`);
  if (data.payments_read === false) throw new Error('Os pagamentos não puderam ser lidos agora.');
  return data.operations?.[0] ?? null;
};

/** Passo do pagamento da quitação. Sem dois saldos para comparar não há o que afirmar, e o passo não existe. */
export function payoffStep(ctx, facility, operation, { onSaved, named = false }) {
  const missing = missingPayoff(operation), what = `Pagamento da quitação${named ? ` de ${facility.name}` : ''}`;
  if (!missing) return operation?.state === 'closed' ? closeoutStep(true, `${what} lançado.`) : null;
  const register = () => import('../portfolio-payments.js').then((m) => m.paymentForm(ctx, { operations: [{ facility_id: facility.id, operation: facility.name, currency: facility.currency }], payoff: missing, onSaved })).catch(toastError);
  return closeoutStep(false, `${what}, em ${formatDate(missing.on)}: ${moneyIn(missing.principal, facility.currency)} de principal sem lançamento.`,
    ctx.can('edit_profile') ? button('Registrar pagamento', { size: 'sm', attrs: { 'aria-label': `Registrar pagamento da quitação de ${facility.name}` }, onClick: register }) : null);
}

function contractStep(ctx, contract, { onSaved }) {
  if (contract?.endings_unread && !debtClosed(contract)) return closeoutStep('unread', ENDING_UNREAD, recordButton(ctx, 'contrato', contract.id, 'Abrir contrato'));
  if (!debtClosed(contract)) return null;
  const close = () => import('../contract-center/close-contract.js').then((m) => m.closeContract(ctx, contract, { onClosed: onSaved })).catch(toastError);
  return closeoutStep(false, `O contrato ${contract.title ? `"${contract.title}"` : contract.provider_name ? `com ${contract.provider_name}` : 'dela'} continua entre os vigentes e não tem outra dívida.`, ctx.can('create_rfq')
    ? button(CLOSE_CONTRACT, { size: 'sm', attrs: { 'aria-label': `${CLOSE_CONTRACT}: ${contractLabel(contract)}` }, onClick: close }) : recordButton(ctx, 'contrato', contract.id, 'Abrir contrato'));
}

/** Seção do painel da operação encerrada. Some quando não falta nada. */
export const settlementSection = (ctx, facility, { onSaved }) => lazySection('O que falta desta quitação', { testid: 'operation-settlement',
  read: () => Promise.all([readSettlement(ctx, facility), facility.contract_id ? ctx.api(`contract-detail?id=${encodeURIComponent(facility.contract_id)}`).then((detail) => detail.contract) : null]),
  render: ([operation, contract]) => {
    const steps = [payoffStep(ctx, facility, operation, { onSaved }), contractStep(ctx, contract, { onSaved })].filter(Boolean);
    return steps.some((step) => step.dataset.done !== 'true') ? el('ul', { class: 'refi-steps', role: 'list' }, steps) : null;
  } });

// Renovação a partir de um contrato: abre a concorrência de renovação já em
// andamento ou cria um rascunho com a demanda do contrato (servidor decide).
// Convites, propostas e decisões anteriores nunca são copiados.
import { button, confirmDialog, linkButton, toast, toastError } from '../../ui.js';
import { linkAttrs } from '../../../../lib/finance/record-links.mjs';
import { CLOSE_CONTRACT, debtClosed, replacedBy } from '../../../../lib/finance/settled-contracts.mjs';
import { renewalSourceable } from '../../../../lib/finance/contract-portfolio.mjs';

export function renewalButton(ctx, contract, { variant = 'secondary', short = false } = {}) {
  if (!ctx.can('create_rfq') || !renewalSourceable(contract)) return null;
  // Com o substituto assinado, a concorrência de renovação já terminou: outra começaria do zero.
  const renewing = contract.status === 'renewing' && !replacedBy(contract);
  return button(short ? (renewing ? 'Abrir concorrência' : 'Nova concorrência') : renewing ? 'Abrir concorrência de renovação' : 'Iniciar nova concorrência', { variant, size: 'sm', iconName: 'repeat', onClick: async (event) => {
    const target = event.currentTarget;
    if (!await confirmDialog({ title: renewing ? 'Abrir concorrência de renovação?' : 'Iniciar nova concorrência?',
      description: `Se já houver uma concorrência de renovação em andamento para este contrato com ${contract.provider_name || 'a instituição'}, ela é aberta. Senão, criamos um rascunho com a demanda do contrato atual; convites, propostas e decisões anteriores não são copiados, e o contrato passa para “Em renovação”.`,
      confirmLabel: renewing ? 'Continuar' : 'Criar rascunho' })) return;
    target.disabled = true;
    try {
      const result = await ctx.send('contract-renewal-rfq', { organization_id: ctx.organization.id, contract_id: contract.id });
      toast('Abrindo a concorrência de renovação.');
      location.assign(ctx.href(`/finance/rfq.html?id=${encodeURIComponent(result.id)}&contrato=${encodeURIComponent(contract.id)}`));
    } catch (error) { toastError(error); target.disabled = false; }
  } });
}

/** Abre o contrato que foi assinado no lugar deste. */
export function successorButton(ctx, contract, { variant = 'secondary' } = {}) {
  const [next] = replacedBy(contract) ?? [];
  if (!next) return null;
  const { href, ...attrs } = linkAttrs(ctx, `/finance/contracts.html?abrir=contrato#contract-${next.contract_id}`);
  return linkButton('Ver o novo contrato', href, { variant, size: 'sm', attrs });
}

/** O passo que cabe ao contrato: com a dívida já encerrada, encerrar; com o substituto assinado, vê-lo; senão, a concorrência de renovação. */
export function contractStepButton(ctx, contract, { variant = 'secondary', short = false, onClosed = undefined } = {}) {
  if (replacedBy(contract)) return successorButton(ctx, contract, { variant: variant === 'primary' ? 'secondary' : variant });
  if (!debtClosed(contract)) return renewalButton(ctx, contract, { variant, short });
  if (!ctx.can('create_rfq') || (__ARANDU_DEMO__ && ctx.mode === 'demo')) return null;
  return button(CLOSE_CONTRACT, { variant, size: 'sm', attrs: { 'aria-label': `${CLOSE_CONTRACT}: ${contract.title || contract.provider_name || 'contrato'}` },
    onClick: () => import('./close-contract.js').then((m) => m.closeContract(ctx, contract, onClosed ? { onClosed } : {})).catch(toastError) });
}

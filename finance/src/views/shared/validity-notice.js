/* global __ARANDU_DEMO__ */
// Validade vencida, ou perto de vencer, ao lado do botão de quem aprova ou decide. É aviso, não trava: a instituição pode manter as
// condições, e seguir é escolha de quem decide. A regra e os textos vêm de lib/finance/proposal-validity.mjs.
import { el, formatDate, relativeDays, textStrong, todayIso } from '../../core.js';
import { linkButton } from '../../ui.js';
import { proposalValidity, requestValidity, validityAdvice, validityLine } from '../../../../lib/finance/proposal-validity.mjs';
import { askHref } from './ask-href.js';
import { COMMENT_ROLES } from './tasks.js';

/** "validade venceu em 19 de jan de 2027" para rótulos curtos; vazio quando a validade não pede atenção. */
const short = (v) => (v?.expired ? `validade venceu em ${formatDate(v.on)}` : v?.soon ? `vale até ${formatDate(v.on)}` : null);
export const validityTag = (terms) => short(proposalValidity(terms, todayIso()));
/** O mesmo rótulo para o que um pedido de aprovação leva, em linhas do Painel. */
export const requestValidityTag = (request, rfq) => { const text = short(requestValidity(request, rfq, todayIso())); return text ? `proposta: ${text}` : null; };

/** Linha da ficha: o que foi declarado, e quando vence. Sem validade, diz isso. */
export const validityFact = (validity) => !validity ? 'Não informada pela instituição' : validity.expired ? `Venceu em ${formatDate(validity.on)}, ${relativeDays(validity.on)}` : `Até ${formatDate(validity.on)}, ${relativeDays(validity.on)}`;

/**
 * Aviso completo; nulo quando a validade não foi informada ou está longe. `ask` acrescenta o atalho para a conversa com as
 * instituições, com a pergunta pronta, a quem pode escrever nela.
 */
export function validityNotice(ctx, rfq, validity, { ask = true } = {}) {
  const line = validityLine(validity, formatDate);
  if (!line) return null;
  const canAsk = ask && validity.expired && !validity.external && ['open', 'collecting', 'comparing'].includes(rfq?.status) && COMMENT_ROLES.includes(ctx.viewer?.role) && !(__ARANDU_DEMO__ && ctx.mode === 'demo');
  const advice = validityAdvice(validity, rfq?.status);
  return el('div', { class: `callout ${validity.expired ? 'callout-warning' : 'callout-info'} compact`, role: 'note', 'data-testid': 'validity-notice' }, el('div', { class: 'stack-sm' }, [
    el('p', { class: 'small' }, [textStrong(line), advice ? ` ${advice}` : '']),
    canAsk ? el('div', {}, linkButton('Perguntar às instituições', ctx.href(askHref(rfq.id, 'validade')), { size: 'sm', variant: 'secondary' })) : null].filter(Boolean)));
}

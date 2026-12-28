// Escrever às instituições o que falta nas propostas, se a que venceu continua valendo, ou que o processo terminou: abre a
// conversa da solicitação com o texto pronto. Nada é enviado daqui; a pessoa lê, ajusta e publica.
import { closingMessage } from '../../../../lib/finance/process-closing.mjs';
import { proposalDataRequest } from '../../../../lib/finance/proposal-cashflow.mjs';
import { validityQuestion } from '../../../../lib/finance/proposal-validity.mjs';
import { todayIso } from '../../core.js';
import { ASK_PARAM as PARAM } from './ask-href.js';

export { askHref } from './ask-href.js';

/** Texto que o link pediu, conforme a solicitação de agora; `null` sem o pedido, ou quando ele não cabe mais. */
export function askedText(rfq) {
  const what = new URLSearchParams(location.search).get(PARAM);
  if (what === 'encerramento') return closingMessage(rfq.status);
  if (what === 'validade') return validityQuestion(rfq, todayIso());
  if (what !== 'parcelas') return null;
  return rfq.product === 'credit' && ['open', 'collecting'].includes(rfq.status) ? proposalDataRequest(rfq.proposals || []) : null;
}
/**
 * Leva a pessoa à pergunta e a mantém ali enquanto o que fica acima (contrato, próximo passo) ainda carrega e empurra a página.
 * Para no primeiro gesto dela, para nunca disputar a rolagem.
 */
export function showQuestion(box) {
  const reveal = () => box.scrollIntoView({ block: 'center' });
  box.focus({ preventScroll: true });
  reveal();
  if (typeof ResizeObserver !== 'function') return;
  const watch = new ResizeObserver(reveal), gestures = ['wheel', 'touchstart', 'pointerdown', 'keydown'], limit = new AbortController();
  const stop = () => { watch.disconnect(); limit.abort(); };
  for (const type of gestures) window.addEventListener(type, stop, { passive: true, signal: limit.signal });
  watch.observe(document.body);
  setTimeout(stop, 5000);
}
/** Depois de publicada, recarregar a página não escreve a pergunta de novo. */
export function askDone() {
  const url = new URL(location.href);
  if (!url.searchParams.has(PARAM)) return;
  url.searchParams.delete(PARAM);
  history.replaceState(history.state, '', url);
}

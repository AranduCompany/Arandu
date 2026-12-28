// Validade declarada da proposta, lida igual em toda tela que pede uma decisão sobre ela. Vencida não quer dizer retirada: a
// instituição pode manter as condições, e só ela diz isso. Aqui há o fato e o que conferir; aprovar ou decidir continua com a pessoa.
import { brDay } from './format.mjs';

const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v);
const diffDays = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
const SOON = 5;
/** Etapas em que ainda há escolha a fazer. Depois delas a validade é registro histórico. */
export const CHOOSING = Object.freeze(['open', 'collecting', 'comparing']);
const RECEIVING = ['open', 'collecting'];

/** Nulo quando a validade não foi informada: ausência não é "válida" nem "vencida". */
export function proposalValidity(terms, today) {
  if (!isDay(terms?.valid_until)) return null;
  const on = terms.valid_until.slice(0, 10), days = diffDays(today, on);
  return { on, days, expired: days < 0, soon: days >= 0 && days <= SOON };
}

/** Validade do que um pedido de aprovação leva: as condições preservadas no pedido, ou a proposta que ele aponta. */
export function requestValidity(request, rfq, today) {
  const external = request?.snapshot?.selected_source;
  const terms = external?.terms ?? request?.snapshot?.terms ?? (rfq?.proposals ?? []).find((row) => row.id === request?.proposal_id)?.terms;
  const validity = proposalValidity(terms, today);
  return validity && { ...validity, external: Boolean(external || request?.external_proposal_id) };
}

/** Uma frase para linhas e resumos: só quando já venceu ou está para vencer. */
export function validityLine(validity, format = brDay) {
  if (validity?.expired) return `A validade da proposta venceu em ${format(validity.on)}.`;
  return validity?.soon ? `A proposta vale até ${format(validity.on)}${validity.days === 0 ? ', hoje' : ''}.` : null;
}

/** O que fazer com uma proposta vencida, conforme o canal e a etapa. */
export function validityAdvice(validity, status) {
  if (!validity?.expired) return null;
  if (!CHOOSING.includes(status)) return 'Confirme com a instituição se as condições continuam valendo antes de assinar.';
  const next = validity.external ? 'Se mudaram, registre a nova versão que ela enviar.'
    : RECEIVING.includes(status) ? 'Enquanto a coleta está aberta, ela pode enviar uma nova versão pelo portal.' : 'Para receber uma nova versão pelo portal, a coleta precisa ser reaberta.';
  return `Confirme com a instituição se as condições continuam valendo. ${next}`;
}

/** O mesmo fato, dito à instituição dona da proposta. */
export const ownValidityAdvice = (status) => (RECEIVING.includes(status) ? 'Se as condições continuam valendo, envie uma nova versão com outra data.' : 'Se as condições continuam valendo, diga à empresa na conversa da solicitação.');

/** Quantas de tantas propostas já venceram, em palavras. Nulo quando nenhuma. */
export function expiredCount(count, total) {
  if (!count) return null;
  if (total === 1) return 'A validade da proposta recebida venceu';
  return count === total ? `A validade das ${count} propostas venceu` : `A validade de ${count} das ${total} propostas venceu`;
}
const countExpired = (proposals, today) => proposals.filter((row) => proposalValidity(row.terms, today)?.expired).length;
export const expiredText = (proposals = [], today) => expiredCount(countExpired(proposals, today), proposals.length);
/** O mesmo, já com quem pode confirmar. */
export const expiredAsk = (count, total) => (count ? `${expiredCount(count, total)}: confirme com ${count === 1 ? 'a instituição' : 'as instituições'}` : null);
export const expiredAskText = (proposals = [], today) => expiredAsk(countExpired(proposals, today), proposals.length);

/** Pergunta neutra para a conversa da solicitação, que todas as convidadas leem: não diz de quem é a proposta vencida. */
export function validityQuestion(rfq, today) {
  if (!CHOOSING.includes(rfq?.status) || !expiredText(rfq.proposals ?? [], today)) return null;
  return `Se a validade da sua proposta já passou, responda se as condições continuam valendo e até quando. ${RECEIVING.includes(rfq.status)
    ? 'Se alguma condição mudou, envie uma nova versão da proposta.' : 'Se alguma condição mudou, diga qual, para reabrirmos a coleta e receber a nova versão.'}`;
}

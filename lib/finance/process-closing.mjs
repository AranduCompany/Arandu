// Fim de uma solicitação, dito aos dois lados (ARA-51). O banco não deixa a instituição ler a decisão nem o contrato da empresa, e o
// Arandu não conta por ela: o portal diz que não sabe, e a tela da empresa lembra que ninguém foi avisado.

export const PROCESS_ENDED = Object.freeze(['decided', 'contracted', 'cancelled']);
const ended = (status) => PROCESS_ENDED.includes(status);

/** Mensagem neutra para a pessoa conferir e publicar. Vai a todas as convidadas: não diz quem foi escolhido nem cita condições. */
export function closingMessage(status) {
  if (!ended(status)) return null;
  return status === 'cancelled' ? 'Esta solicitação foi cancelada e não vai seguir para contratação. Agradecemos a participação.'
    : 'Este processo foi encerrado. Agradecemos a participação. Sobre o resultado da sua proposta, falamos com cada instituição em separado.';
}

/**
 * A empresa já escreveu às instituições depois do fim? `comments` nulo é conversa não lida; `since` é a data da decisão, quando existe.
 * @returns {{state:'told', at:string} | {state:'pending'|'unknown'} | null} nulo quando não há a quem avisar
 */
export function closingNotice({ status, invites = [], comments, since = null }) {
  if (!ended(status) || !invites.some((invite) => invite.status === 'accepted')) return null;
  if (!comments || !since) return { state: 'unknown' };
  const told = comments.filter((row) => row.visibility === 'provider_visible' && !row.author_is_provider && Date.parse(row.created_at) >= Date.parse(since)).map((row) => row.created_at).sort().at(-1);
  return told ? { state: 'told', at: told } : { state: 'pending' };
}

/** O que a instituição lê depois do fim. `row.selected` só existe quando quem respondeu sabe o resultado. */
export function institutionOutcome(row) {
  const kept = row.version ? `Sua última versão (v${row.version}) continua registrada para a empresa.` : 'Nenhuma proposta foi enviada.';
  if (row.rfq_status === 'cancelled') return { title: 'A empresa cancelou esta solicitação.', text: kept };
  const silent = row.version && ended(row.rfq_status) && row.selected === undefined;
  return { title: 'Esta solicitação não está mais recebendo propostas.', text: silent ? `${kept} O portal não mostra se ela foi escolhida: para saber, pergunte à empresa na conversa desta página.` : kept };
}

/** Resultado da própria instituição numa rodada de negociação. Quem não foi escolhido não recebe `your_decision`, e a tela não deduz. */
export function chosenText(round) {
  const decision = round?.your_decision;
  return decision ? `A empresa decidiu pela sua oferta${Number(decision.offer_version) > 0 ? ` (v${decision.offer_version} da rodada ${round.number})` : ''}.` : null;
}

/** Convite sem proposta depois da coleta: ninguém mais está preparando nada. */
export const unanswered = (invite) => (invite.status === 'accepted' ? { label: 'Não respondeu', detail: 'Aceitou o convite e não enviou proposta' } : invite.status === 'invited' ? { label: 'Não respondeu', detail: 'Não aceitou o convite' } : null);

// Próximo passo da negociação durante rascunho e coleta. Módulo pequeno e
// puro: entra no carregamento inicial da lista e da página da solicitação;
// o Quadro de respostas (negotiation-board.mjs) continua sob demanda.
import { missingDemand, missingDemandText } from './product-fields.mjs';
import { brDay } from './format.mjs';
import { expiredAskText } from './proposal-validity.mjs';

const OPEN_INVITE = ['invited', 'accepted'];
const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v);
const diffDays = (from, to) => Math.round((Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

/** Registro externo que já conta como proposta: conferido, para a revisão atual, com o material ainda disponível. */
export const recordedCounts = (row) => row?.state === 'reviewed' && row.rfq_revision_matches === true && (!row.document_id || row.document_available === true);

/** Registro externo gravado e ainda não conferido: espera a empresa, e até lá fica fora da comparação e da decisão. */
export const recordedAwaitsReview = (row) => row?.state === 'pending_review' && row.rfq_revision_matches === true;

/**
 * Instituições com proposta na solicitação: a enviada por ela no portal e a que chegou por outro canal, transcrita e conferida pela
 * empresa (`recorded_proposals`). As duas encerram a espera e podem ser comparadas; o canal continua dito à parte, porque
 * registrada não é enviada. `institutions` soma às convidadas as que só têm registro externo.
 */
export function offersOf(rfq = {}) {
  const invites = rfq.invites ?? [], sent = rfq.proposals ?? [], recorded = rfq.recorded_proposals ?? [];
  const has = new Set([...sent, ...recorded].map((p) => p.provider_id)), outside = new Set(recorded.map((p) => p.provider_id).filter((id) => !invites.some((i) => i.provider_id === id)));
  const institutions = invites.length ? invites.length + outside.size : Math.max(Number(rfq.invites_count) || 0, outside.size);
  return { has, answered: has.size, institutions, recorded: recorded.length, received: new Set(sent.map((p) => p.provider_id)).size + recorded.length };
}

/** "2 propostas recebidas, 1 fora do portal": o total e o canal, sem dizer que a instituição enviou o que a empresa transcreveu. */
export function receivedText(rfq) {
  const { received, recorded } = offersOf(rfq), total = `${received} ${received === 1 ? 'proposta recebida' : 'propostas recebidas'}`;
  return !recorded ? total : recorded === received ? `${total} fora do portal` : `${total}, ${recorded} fora do portal`;
}

/** "1 de 3 respondeu" quando só há portal; com registro externo, "2 de 3 instituições com proposta, 1 fora do portal". */
export function answeredText(rfq) {
  const { answered, institutions, recorded } = offersOf(rfq);
  return recorded ? `${answered} de ${institutions} ${institutions === 1 ? 'instituição' : 'instituições'} com proposta, ${recorded} fora do portal` : `${answered} de ${institutions} ${answered === 1 ? 'respondeu' : 'responderam'}`;
}

/**
 * Próximo passo da negociação a partir do que a lista já carrega (estado,
 * prazo, convites, propostas do portal e as externas, conferidas ou não). Fonte
 * única para a lista de solicitações, a página, a Central e o relatório.
 * actor: 'company' | 'institution' | 'approver' | 'none'. code: o passo da empresa, para quem monta a própria frase (a fila da Central).
 */
export function negotiationNextStep(rfq = {}, today) {
  if (!isDay(today)) throw new Error('today inválido');
  const live = (rfq.invites || []).filter((i) => OPEN_INVITE.includes(i.status));
  const { has, answered, institutions: invited, recorded } = offersOf(rfq);
  const waiting = live.filter((i) => !has.has(i.provider_id)).length;
  const outdated = (rfq.proposals || []).filter((p) => p.rfq_revision && rfq.revision && p.rfq_revision < rfq.revision && !(rfq.recorded_proposals ?? []).some((r) => r.provider_id === p.provider_id)).length;
  const passed = isDay(rfq.response_deadline) && diffDays(today, rfq.response_deadline) < 0;
  const responded = answeredText(rfq);
  const step = (actor, text, detail = null, code = null) => ({ actor, text, detail, ...(code ? { code } : {}) });
  // Encerrada a coleta, a instituição não envia outra versão: a validade vencida precisa aparecer antes.
  const expired = expiredAskText([...(rfq.proposals ?? []), ...(rfq.recorded_proposals ?? [])], today), beforeClosing = (detail) => (expired ? `${detail.replace(/\.$/, '')}. ${expired} ou peça nova versão antes de encerrar.` : detail);
  if (rfq.pending_approval) return step('approver', 'Aguardando aprovação');
  // Transcrita e parada: a instituição já respondeu, e quem falta agir é a empresa. Vem antes de esperar, comparar ou encerrar sem ela.
  const unconfirmed = (rfq.unconfirmed_proposals ?? []).length;
  if (unconfirmed && ['open', 'collecting', 'comparing'].includes(rfq.status) && !rfq.decision_id) return step('company', unconfirmed === 1 ? 'Conferir a proposta transcrita' : `Conferir as ${unconfirmed} propostas transcritas`,
    `${unconfirmed === 1 ? 'Ela só entra' : 'Elas só entram'} na comparação e na decisão depois de conferida${unconfirmed === 1 ? '' : 's'} com o material recebido.`, 'confer');
  switch (rfq.status) {
    case 'draft': {
      const missing = missingDemand(rfq);
      if (missing.length) return step('company', 'Completar a demanda', `Falta informar ${missingDemandText(missing)}. É o que as instituições convidadas leem para propor.`, 'complete');
      if (passed) return step('company', 'Rever o prazo de resposta antes de abrir', `O prazo informado no rascunho passou em ${brDay(rfq.response_deadline)}.`, 'deadline');
      return step('company', invited ? 'Abrir para propostas' : 'Convidar instituições e abrir', null, 'open');
    }
    case 'open': case 'collecting':
      if (!invited) return step('company', 'Convidar instituições', null, 'invite');
      // Sem proposta pelo portal: com registro externo, compara-se e decide-se daqui mesmo; aberta e sem nenhuma, não há coleta a encerrar.
      if (!(rfq.proposals ?? []).length) {
        if (recorded && (passed || !waiting)) return step('company', 'Comparar, pedir aprovação e decidir', [passed && `O prazo de resposta passou em ${brDay(rfq.response_deadline)}`, expired].filter(Boolean).join('. ') || null, 'decide');
        if (passed && rfq.status === 'open') return step('company', 'Prazo encerrado sem proposta: rever o prazo ou convidar outras', 'Nenhuma instituição enviou proposta até o prazo.', 'no_answer');
      }
      if (passed) return step('company', 'Prazo encerrado: encerrar a coleta e avaliar', beforeClosing(responded), 'close');
      if (!live.length && !answered && (rfq.invites || []).length) return step('company', 'Convidar outras instituições', 'Os convites foram recusados, venceram ou foram revogados. Ninguém mais pode responder pelo portal.', 'invite');
      if (waiting) return step('institution', `Aguardando ${waiting} de ${invited} ${invited === 1 ? 'instituição' : 'instituições'}`, [outdated && `${outdated} ${outdated === 1 ? 'resposta é' : 'respostas são'} de revisão anterior`,
        recorded && `${recorded} ${recorded === 1 ? 'proposta recebida fora do portal já pode ser comparada' : 'propostas recebidas fora do portal já podem ser comparadas'}`].filter(Boolean).join('. ') || null);
      if (outdated) return step('institution', `Aguardando nova versão de ${outdated} ${outdated === 1 ? 'instituição' : 'instituições'}`, 'Responderam a uma revisão anterior');
      if (answered < invited) return step('company', 'Ninguém mais a esperar: encerrar a coleta e avaliar', beforeClosing(`${responded}. Os outros convites fecharam sem proposta.`), 'close');
      return step('company', 'Todas responderam: encerrar a coleta e avaliar', beforeClosing(responded), 'close');
    case 'comparing': return step('company', answered ? 'Comparar, pedir aprovação e decidir' : 'Sem proposta pelo portal: conferir propostas externas ou reabrir', expired && `${expired}.`, answered ? 'decide' : 'no_offers');
    case 'decided': return step('company', 'Registrar o contrato', null, 'contract');
    case 'contracted': return step('none', 'Contrato em acompanhamento');
    default: return step('none', 'Processo encerrado');
  }
}
export const ACTOR_LABEL = Object.freeze({ company: 'Empresa', institution: 'Instituições', approver: 'Aprovadores', none: 'Sem ação pendente' });

// Próximo passo da negociação durante rascunho e coleta. Módulo pequeno e
// puro: entra no carregamento inicial da lista e da página da solicitação;
// o Quadro de respostas (negotiation-board.mjs) continua sob demanda.
import { missingDemand, missingDemandText } from './product-fields.mjs';
import { brDay } from './format.mjs';
import { expiredText } from './proposal-validity.mjs';

const OPEN_INVITE = ['invited', 'accepted'];
const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v);
const diffDays = (from, to) => Math.round((Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

/**
 * Próximo passo da negociação a partir do que a lista já carrega (estado,
 * prazo, convites e propostas do portal). Fonte única para a lista de
 * solicitações e para o cartão "Próximo passo" da página. Propostas externas
 * não entram aqui: a lista não as carrega (ver o Quadro de respostas).
 * actor: 'company' | 'institution' | 'approver' | 'none'. code: o passo da empresa, para quem monta a própria frase (a fila da Central).
 */
export function negotiationNextStep(rfq = {}, today) {
  if (!isDay(today)) throw new Error('today inválido');
  const live = (rfq.invites || []).filter((i) => OPEN_INVITE.includes(i.status));
  const invited = (rfq.invites || []).length || Number(rfq.invites_count) || 0;
  const answered = new Set((rfq.proposals || []).map((p) => p.provider_id)).size;
  const waiting = live.filter((i) => !(rfq.proposals || []).some((p) => p.provider_id === i.provider_id)).length;
  const outdated = (rfq.proposals || []).filter((p) => p.rfq_revision && rfq.revision && p.rfq_revision < rfq.revision).length;
  const passed = isDay(rfq.response_deadline) && diffDays(today, rfq.response_deadline) < 0;
  const responded = `${answered} de ${invited} ${answered === 1 ? 'respondeu' : 'responderam'}`;
  const step = (actor, text, detail = null, code = null) => ({ actor, text, detail, ...(code ? { code } : {}) });
  // Encerrada a coleta, a instituição não envia outra versão: a validade vencida precisa aparecer antes.
  const expired = expiredText(rfq.proposals ?? [], today), beforeClosing = (detail) => (expired ? `${detail.replace(/\.$/, '')}. ${expired}: confirme com as instituições ou peça nova versão antes de encerrar.` : detail);
  if (rfq.pending_approval) return step('approver', 'Aguardando aprovação');
  switch (rfq.status) {
    case 'draft': {
      const missing = missingDemand(rfq);
      if (missing.length) return step('company', 'Completar a demanda', `Falta informar ${missingDemandText(missing)}. É o que as instituições convidadas leem para propor.`, 'complete');
      if (passed) return step('company', 'Rever o prazo de resposta antes de abrir', `O prazo informado no rascunho passou em ${brDay(rfq.response_deadline)}.`, 'deadline');
      return step('company', invited ? 'Abrir para propostas' : 'Convidar instituições e abrir', null, 'open');
    }
    case 'open': case 'collecting':
      if (!invited) return step('company', 'Convidar instituições', null, 'invite');
      if (passed) return step('company', 'Prazo encerrado: encerrar a coleta e avaliar', beforeClosing(responded), 'close');
      if (!live.length && !answered && (rfq.invites || []).length) return step('company', 'Convidar outras instituições', 'Os convites foram recusados, venceram ou foram revogados. Ninguém mais pode responder pelo portal.', 'invite');
      if (waiting) return step('institution', `Aguardando ${waiting} de ${invited} ${invited === 1 ? 'instituição' : 'instituições'}`, outdated ? `${outdated} ${outdated === 1 ? 'resposta é' : 'respostas são'} de revisão anterior` : null);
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

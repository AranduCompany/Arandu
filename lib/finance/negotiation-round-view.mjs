// Apresentação da mesa de negociação (ARA-38 e ARA-39): texto, ações disponíveis por papel e
// comparação de condições para a tela. Puro: sem DOM, sem rede, sem relógio próprio.
//
// Regras:
// - Usa a visão que a API já devolve (fin_negotiation_read); não recalcula estado nem regra de
//   autorização. As ações são sugestões de tela: o banco continua sendo a autoridade final.
// - Transições vêm de TRANSITIONS (lib/finance/negotiation-rounds.mjs): a mesma tabela do domínio.
// - Comparação econômica lado a lado, SEM ranking, sem "melhor proposta" e sem recomendação
//   (decisão e pesos pertencem à empresa).
// - Nomes de instituição vêm do mapa fornecido pela tela (convites já carregados). Nunca um UUID.

import { canTransition } from './negotiation-rounds.mjs';

export const STATE_LABEL = Object.freeze({
  draft: 'Rascunho',
  open: 'Aberta para propostas',
  bafo: 'Oferta final (BAFO)',
  closed: 'Encerrada, aguardando decisão',
  decided: 'Decidida',
  cancelled: 'Cancelada'
});

export const AMORTIZATION_LABEL = Object.freeze({ price: 'PRICE', sac: 'SAC', bullet: 'Pagamento único' });

export const EVENT_LABEL = Object.freeze({
  created: 'Rodada criada em rascunho',
  opened: 'Rodada publicada',
  offer_submitted: 'Proposta enviada',
  counter_sent: 'Contraproposta enviada',
  counter_answered: 'Contraproposta respondida',
  bafo_opened: 'Oferta final (BAFO) aberta',
  bafo_submitted: 'Oferta final enviada',
  closed: 'Rodada encerrada',
  approval_recorded: 'Aprovação registrada',
  proposals_linked: 'Ofertas finais gravadas como propostas',
  decided: 'Decisão registrada',
  cancelled: 'Rodada cancelada'
});

const COMPARABLE = Object.freeze(['offered_amount', 'interest_rate_month', 'fees_amount', 'term_months', 'amortization']);

/** Nome exibido de uma instituição; sem nome conhecido, rótulo neutro (nunca o id). */
export function institutionName(providerId, names = {}, index = null) {
  if (names[providerId]) return names[providerId];
  return index === null ? 'Instituição' : `Instituição ${index + 1}`;
}

/** Oferta vigente de cada instituição: a de maior versão, de qualquer tipo (proposta, resposta ou BAFO). */
export function latestOffers(round) {
  const byProvider = new Map();
  for (const offer of round?.offers || []) {
    const current = byProvider.get(offer.provider_id);
    if (!current || offer.version > current.version) byProvider.set(offer.provider_id, offer);
  }
  return byProvider;
}

/** Contraproposta aberta de uma instituição (a mais recente, se houver). */
export function openCounterFor(round, providerId) {
  const open = (round?.counters || []).filter((c) => c.provider_id === providerId && c.status === 'open');
  return open.length ? open.at(-1) : null;
}

/**
 * Linhas da comparação econômica (empresa). Uma por instituição convidada, na ordem alfabética
 * do nome: a ordem não indica preferência. `stale` marca oferta feita sobre outra revisão da
 * solicitação; `missing` lista condições ausentes (dado incompleto nunca vira zero).
 */
export function comparisonRows(round, names = {}) {
  const offers = latestOffers(round);
  const rows = (round?.institutions || []).map((providerId, index) => {
    const offer = offers.get(providerId) || null;
    const terms = offer?.terms || {};
    const missing = COMPARABLE.filter((key) => terms[key] === undefined || terms[key] === null);
    return {
      providerId,
      name: institutionName(providerId, names, index),
      hasOffer: Boolean(offer),
      version: offer?.version ?? null,
      kind: offer?.kind ?? null,
      offered_amount: terms.offered_amount ?? null,
      interest_rate_month: terms.interest_rate_month ?? null,
      fees_amount: terms.fees_amount ?? null,
      term_months: terms.term_months ?? null,
      amortization: terms.amortization ? (AMORTIZATION_LABEL[terms.amortization] || terms.amortization) : null,
      stale: Boolean(offer) && offer.rfq_revision !== round.rfq_revision,
      missing,
      openCounter: openCounterFor(round, providerId)
    };
  });
  return rows.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

/** Ações da empresa para o estado atual. `enabled=false` traz o motivo para a tela explicar. */
export function companyActions(round, { decisionState = null } = {}) {
  const state = round?.state;
  const actions = [];
  const add = (id, label, enabled, reason = null) => actions.push({ id, label, enabled, reason });
  if (state === 'draft') add('publish', 'Publicar rodada', (round.institutions || []).length > 0, 'Selecione ao menos uma instituição.');
  if (state === 'open') {
    add('bafo_open', 'Abrir oferta final (BAFO)', canTransition('open', 'bafo', 'company'), null);
    add('close', 'Encerrar rodada', canTransition('open', 'closed', 'company'), null);
  }
  if (state === 'bafo') add('close', 'Encerrar rodada', canTransition('bafo', 'closed', 'company'), null);
  if (state === 'closed') {
    // A decisão passa pelo fluxo corporativo: primeiro as ofertas finais viram a proposta vigente de cada
    // instituição; a aprovação e a decisão seguem por instituição (decisionRows).
    const linked = Boolean(decisionState?.linked);
    add('link_proposals', 'Preparar decisão', !linked, linked ? 'As ofertas finais já foram gravadas como propostas.' : null);
  }
  if (['open', 'bafo', 'closed'].includes(state)) add('cancel', 'Cancelar rodada', canTransition(state, 'cancelled', 'company'), null);
  return actions;
}

/** Ação da instituição: enviar proposta, responder contraproposta, oferta final ou nenhuma. */
export function institutionAction(round, providerId) {
  const mine = (round?.your_offers || []).length > 0;
  // A visão da instituição não traz provider_id em your_counters: já é só a dela.
  const openMine = (round?.your_counters || []).filter((c) => c.status === 'open');
  const counter = openMine.length ? openMine.at(-1) : null;
  if (round?.state === 'open') {
    if (counter) return { kind: 'respond_counter', counter, label: 'Responder contraproposta' };
    if (!mine) return { kind: 'offer', label: 'Enviar proposta' };
    return { kind: 'waiting_company', label: 'Aguardando a empresa' };
  }
  if (round?.state === 'bafo') {
    if (round.you_are_eligible_for_bafo) return { kind: 'bafo_offer', label: 'Enviar oferta final' };
    return { kind: 'not_eligible', label: 'Não elegível para a oferta final' };
  }
  return { kind: 'none', label: null };
}

const APPROVAL_TEXT = Object.freeze({
  pending: 'Aprovação em andamento',
  approved: 'Aprovada',
  rejected: 'Aprovação rejeitada',
  changes_requested: 'Ajustes solicitados na aprovação',
  cancelled: 'Pedido de aprovação cancelado'
});

/**
 * Linhas de decisão por instituição (rodada encerrada e já preparada). Sem ordem de preferência:
 * ordem alfabética. `canDecide` só é verdadeiro com a proposta negociada ainda vigente e, quando
 * a decisão exige aprovação, com aprovação concedida e não desatualizada. O banco confere de novo.
 */
export function decisionRows(decisionState, names = {}) {
  if (!decisionState?.visible || !decisionState.linked) return [];
  const required = decisionState.approval_required !== false;
  const decided = Boolean(decisionState.decision);
  const rows = (decisionState.providers || []).map((entry, index) => {
    const approval = entry.approval || null;
    const current = entry.proposal_current !== false;
    let approvalText = required ? 'Sem pedido de aprovação' : 'Aprovação não exigida';
    if (approval) approvalText = approval.status === 'approved' && approval.stale ? 'Aprovação desatualizada: solicite de novo' : (APPROVAL_TEXT[approval.status] || 'Situação da aprovação desconhecida');
    const approved = approval?.status === 'approved' && !approval.stale;
    let reason = null;
    if (decided) reason = 'A decisão desta solicitação já foi registrada.';
    else if (!current) reason = 'A proposta da instituição mudou depois da rodada: refaça a aprovação sobre a versão atual.';
    else if (required && !approved) reason = 'Peça e conclua a aprovação pela proposta desta instituição antes de decidir.';
    return {
      providerId: entry.provider_id,
      name: institutionName(entry.provider_id, names, index),
      offerVersion: entry.offer_version,
      proposalCurrent: current,
      approvalText,
      canDecide: reason === null,
      reason
    };
  });
  return rows.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

/** De quem é a vez nesta rodada, para a tela da empresa. */
export function ballFor(round, providerId) {
  if (!['open', 'bafo'].includes(round?.state)) return 'none';
  if (openCounterFor(round, providerId)) return 'institution';
  const offer = latestOffers(round).get(providerId);
  if (round.state === 'bafo') return offer && offer.kind === 'bafo' ? 'company' : 'institution';
  return offer ? 'company' : 'institution';
}

/** Histórico em linguagem da tela: sem ids, sem payload técnico. */
export function historyRows(round, names = {}) {
  return (round?.history || []).map((entry) => ({
    seq: entry.seq,
    at: entry.at,
    text: EVENT_LABEL[entry.type] || 'Evento da rodada',
    who: entry.provider_id ? institutionName(entry.provider_id, names) : null
  }));
}

/** Texto curto do estado, sem enum. */
export function stateText(state) {
  return STATE_LABEL[state] || 'Estado não reconhecido';
}

// De quem é a vez num pedido de aprovação. Regras puras, usadas pela caixa de aprovações, pelo Painel, pela solicitação e
// pela Central: a resposta é a mesma em toda tela. Quem autoriza é o servidor, que confere tudo de novo ao gravar.

export function currentStep(request) {
  if (request.status !== 'pending') return null;
  return (request.steps || []).filter((step) => step.status === 'pending').sort((a, b) => a.position - b.position)[0] || null;
}

/**
 * Bloqueio pelo contexto (Arandu 10): cobertura incompleta/histórica,
 * frescor desconhecido ou condição de ação negativa nunca habilitam voto,
 * mesmo que viewer_can_act venha true. A autoridade final segue no servidor.
 */
export function contextBlocked(request) {
  if (!request) return true;
  if (request.context_coverage && request.context_coverage !== 'complete') return true;
  if (request.freshness === 'unknown' || request.freshness === 'historical') return true;
  const c = request.action_conditions;
  if (c && (c.context_current === false || c.pending === false || c.unexpired === false)) return true;
  return false;
}

// Vez de quem vê a tela: com policy, o servidor informa (etapa ativa própria
// ou delegada); sem policy, o próximo aprovador em ordem. Pedido
// desatualizado não aceita decisão de ninguém. Fonte única para caixa,
// início, Central e detalhe da solicitação.
export function isViewerTurn(request, viewerId) {
  if (!request || request.status !== 'pending' || request.stale) return false;
  if (contextBlocked(request)) return false;
  return request.viewer_can_act ?? (Boolean(viewerId) && currentStep(request)?.approver_id === viewerId);
}

/** Pedido que só anda se for refeito: venceu ou ficou para trás da solicitação. Contexto que não foi lido não prova mudança. */
export const needsNewRequest = (request) => Boolean(request.expired || (request.stale && !request.stale_reasons?.includes('context_unavailable')));

/** Proposta de um pedido: a do portal, ou a transcrição gravada no próprio pedido quando ela chegou por fora. Nulo quando nenhuma das duas foi lida. */
export function requestedProposal(request, rfq) {
  const source = request?.snapshot?.selected_source;
  if (source) return { id: request.external_proposal_id ?? null, provider_id: source.provider_id ?? null, provider_name: source.provider_name || 'Instituição declarada', version: request.proposal_version, terms: source.terms ?? {}, currency: source.currency ?? null, origin: 'buyer_recorded_external' };
  return (rfq?.proposals ?? []).find((row) => row.id === request?.proposal_id) ?? null;
}

/** Valor da proposta enviada para aprovação. Moeda não declarada fica sem moeda: nunca é tratada como real. */
export function offeredAmount(request, terms = request.snapshot?.terms) {
  if (!(Number(terms?.offered_amount) > 0)) return null;
  return { amount: String(terms.offered_amount), currency: request.external_proposal_id ? request.context_reference?.currency ?? null : 'BRL' };
}

export function approvalSummaryLine(request) {
  const done = (request.steps || []).filter((step) => step.status === 'approved').length;
  const total = (request.steps || []).length;
  const current = currentStep(request);
  return current ? `Etapa ${current.position} de ${total}` : `${done} de ${total} aprovaram`;
}
/** Como o pedido terminou, no vocabulário das telas. `pending` não está aqui: ainda espera. */
export const APPROVAL_OUTCOME = Object.freeze({ approved: 'Aprovada', rejected: 'Rejeitada', changes_requested: 'Alterações pedidas', cancelled: 'Cancelada', expired: 'Expirada', superseded: 'Substituída' });

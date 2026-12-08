// API da mesa de negociação de crédito (ARA-37). Fina: autentica pelo token do usuário,
// valida o formato e os termos com o domínio (lib/finance/negotiation-rounds.mjs) e delega
// as regras de autorização, versão, prazo, idempotência e histórico às funções do banco
// (docs/supabase-financial-negotiation-rounds.sql), que são a autoridade final.
//
// Contratos:
// - GET  ?round_id=<uuid>[&provider_id=<uuid>] → visão por papel (fin_negotiation_read).
//   Instituição não convidada recebe { visible: false }, sem qualquer dado.
// - POST { action, command_id, round_id|rfq_id, ...campos } → executa um comando.
//   `command_id` (8 a 120 caracteres) é obrigatório: repetir o mesmo comando devolve o
//   resultado sem novo evento; reutilizar o id com outro conteúdo ou outro usuário é recusado.
//   `expected_version` (opcional) recusa a ação se a rodada mudou desde a leitura.
// Mensagens internas do banco não atravessam a API: cada exceção conhecida vira uma
// mensagem em português com código estável; o resto vira recusa genérica.

import { HttpError, json, readBody, clean } from '../../api-core.mjs';
import { rpc as defaultRpc, requireUuid } from './finance-core.mjs';
import { validateTerms } from '../../finance/negotiation-rounds.mjs';

const UUID_LIST_MAX = 10;
const COUNTER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}#[0-9]{1,4}$/i;
const MAX_ROUNDS_NUMBER = 999;

/** Erros do banco (texto em inglês, interno) → resposta segura em português. */
export const NEGOTIATION_ERRORS = Object.freeze([
  [/negotiation history is append-only|negotiation rounds are not deletable|round identity is immutable|decision is immutable/i, 409, 'O histórico da mesa é preservado: rodadas, decisões e eventos não são alterados nem apagados. Nada foi gravado.', 'negotiation_immutable'],
  [/round is final|invalid round transition/i, 409, 'A rodada já está encerrada e não aceita esta ação.', 'negotiation_state_conflict'],
  [/round version must advance/i, 409, 'A rodada mudou desde a sua leitura. Recarregue antes de agir.', 'negotiation_version_conflict'],
  [/command id required/i, 400, 'Identificador do comando é obrigatório: use de 8 a 120 caracteres.', 'invalid_command_id'],
  [/authentication required/i, 401, 'Sessão expirada ou não autenticada. Entre novamente.', 'negotiation_unauthenticated'],
  [/command id reused/i, 409, 'Este identificador de comando já foi usado com outro conteúdo ou por outro usuário. Nada foi gravado: use um identificador novo.', 'negotiation_command_conflict'],
  [/round version changed/i, 409, 'A rodada mudou desde a sua leitura. Recarregue antes de agir.', 'negotiation_version_conflict'],
  [/rfq revision changed|revision mismatch|reopen the round/i, 409, 'A solicitação foi revisada depois da rodada. A rodada precisa ser reaberta.', 'negotiation_revision_changed'],
  [/rfq does not accept negotiation|rfq state does not allow rounds/i, 409, 'A solicitação não está em um estado que aceita negociação.', 'negotiation_rfq_state'],
  [/round not found/i, 404, 'Rodada não encontrada.', 'negotiation_not_found'],
  [/segregation of duties/i, 403, 'Segregação de funções: quem solicitou, quem aprovou e quem decide precisam ser pessoas diferentes. Nada foi gravado.', 'negotiation_segregation_of_duties'],
  [/forbidden/i, 403, 'Você não tem permissão para esta ação na mesa de negociação.', 'negotiation_forbidden'],
  [/not invited|not eligible for bafo|not accepted/i, 403, 'Instituição não convidada, não aceita ou não elegível para esta rodada.', 'negotiation_institution_not_allowed'],
  [/worsens/i, 422, 'A oferta final piora custo, valor ou condição fixa em relação à última oferta. Nada foi gravado.', 'negotiation_bafo_worsens'],
  [/round is under corporate approval/i, 409, 'Esta rodada já está sob aprovação corporativa: peça a aprovação pela proposta da instituição e decida pela mesa. Nada foi gravado.', 'negotiation_under_corporate_approval'],
  [/proposals already linked|proposals can only be linked|proposals are not linked|no offers to link|institution has no proposal record/i,
    409, 'As ofertas finais precisam ser gravadas como propostas uma única vez, com a rodada encerrada, antes da aprovação e da decisão.', 'negotiation_link_state'],
  [/negotiated offer is no longer the current proposal/i, 409, 'A proposta da instituição mudou depois da rodada. A oferta negociada não é mais a vigente e a aprovação precisa ser refeita.', 'negotiation_offer_superseded'],
  [/decision already recorded/i, 409, 'Esta solicitação já tem uma decisão registrada.', 'negotiation_decision_exists'],
  [/proposal version changed|proposal not eligible/i, 409, 'A proposta mudou ou não está elegível. Recarregue e confira a versão atual.', 'negotiation_proposal_changed'],
  [/approval required|approval is not approved|does not match the current offer|another policy|approval already recorded|approval id required|invalid approval status/i,
    422, 'A aprovação não confere com a versão atual da oferta ou com a política vigente. Solicite uma nova aprovação.', 'negotiation_approval_mismatch'],
  [/deadline must be in the future|deadline already passed/i, 422, 'O prazo precisa estar no futuro.', 'negotiation_deadline_invalid'],
  [/cannot publish|round already|only a closed round|cannot be cancelled|not accepting|bafo phase|final offer only|only while open|counter proposals only|approval only for a closed|approval requires an offer|decision must point|cannot open bafo|requires at least two|already sent|already answered|superseded|not found|equals the latest offer|has not submitted|counter proposal equals/i,
    409, 'Esta ação não é possível no estado atual da rodada.', 'negotiation_state_conflict'],
  [/credit requests only|outside scope|missing term|unknown term|invalid|unsupported|institutions required|invalid round number|cancellation reason required/i,
    422, 'Dados fora do escopo suportado ou incompletos. Revise os campos e tente de novo.', 'negotiation_input_rejected']
]);

export function mapNegotiationError(error) {
  if (error instanceof HttpError) return error;
  const raw = String(error?.details?.message || error?.message || '');
  for (const [pattern, status, message, code] of NEGOTIATION_ERRORS) {
    if (pattern.test(raw)) return new HttpError(status, message, code);
  }
  return new HttpError(422, 'A mesa de negociação recusou a operação. Nada foi gravado.', 'negotiation_refused');
}

async function call(rpcFn, token, name, args) {
  try {
    return await rpcFn(token, name, args);
  } catch (error) {
    throw mapNegotiationError(error);
  }
}

function commandId(body) {
  const id = clean(body.command_id);
  if (id.length < 8 || id.length > 120) throw new HttpError(400, 'Identificador do comando inválido: use de 8 a 120 caracteres.', 'invalid_command_id');
  return id;
}

function expectedVersion(body) {
  if (body.expected_version === undefined || body.expected_version === null) return null;
  const value = Number(body.expected_version);
  if (!Number.isSafeInteger(value) || value < 0) throw new HttpError(400, 'Versão esperada inválida.', 'invalid_expected_version');
  return value;
}

function revision(body) {
  const value = Number(body.rfq_revision);
  if (!Number.isSafeInteger(value) || value < 1) throw new HttpError(400, 'Revisão da solicitação inválida.', 'invalid_revision');
  return value;
}

function terms(body) {
  const checked = validateTerms(body.terms);
  if (!checked.ok) throw new HttpError(422, checked.reason, 'negotiation_terms_rejected');
  return checked.value;
}

function uuidList(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > UUID_LIST_MAX) {
    throw new HttpError(400, `Informe de 1 a ${UUID_LIST_MAX} instituições.`, 'invalid_institutions');
  }
  const ids = value.map((item, index) => requireUuid(item, `institutions[${index}]`));
  if (new Set(ids).size !== ids.length) throw new HttpError(400, 'Instituição repetida na rodada.', 'duplicate_institution');
  return ids;
}

function counterId(value) {
  const id = clean(value);
  if (!COUNTER_ID.test(id)) throw new HttpError(400, 'Contraproposta inválida.', 'invalid_counter');
  return id;
}

/** Ações da mesa. Cada uma valida o corpo e devolve a chamada ao banco. */
export const NEGOTIATION_ACTIONS = Object.freeze({
  create(body) {
    const rfqId = requireUuid(body.rfq_id, 'rfq_id');
    const number = Number(body.number);
    if (!Number.isSafeInteger(number) || number < 1 || number > MAX_ROUNDS_NUMBER) throw new HttpError(400, 'Número da rodada inválido.', 'invalid_round_number');
    const deadline = clean(body.deadline);
    if (!deadline || Number.isNaN(Date.parse(deadline))) throw new HttpError(400, 'Prazo inválido.', 'invalid_deadline');
    return { name: 'fin_negotiation_create', args: {
      p_rfq: rfqId, p_number: number, p_deadline: new Date(deadline).toISOString(),
      p_institutions: uuidList(body.institutions), p_approval_required: body.approval_required !== false
    } };
  },
  publish: (body) => ({ name: 'fin_negotiation_publish', args: { p_round: requireUuid(body.round_id, 'round_id'), p_expected: expectedVersion(body) } }),
  offer: (body) => ({ name: 'fin_negotiation_submit_offer', args: {
    p_round: requireUuid(body.round_id, 'round_id'), p_provider: requireUuid(body.provider_id, 'provider_id'),
    p_terms: terms(body), p_rfq_revision: revision(body), p_expected: expectedVersion(body)
  } }),
  counter: (body) => ({ name: 'fin_negotiation_counter', args: {
    p_round: requireUuid(body.round_id, 'round_id'), p_provider: requireUuid(body.provider_id, 'provider_id'),
    p_terms: terms(body), p_expected: expectedVersion(body)
  } }),
  counter_response: (body) => ({ name: 'fin_negotiation_respond_counter', args: {
    p_round: requireUuid(body.round_id, 'round_id'), p_provider: requireUuid(body.provider_id, 'provider_id'),
    p_counter: counterId(body.counter_id), p_terms: terms(body), p_rfq_revision: revision(body), p_expected: expectedVersion(body)
  } }),
  bafo_open: (body) => ({ name: 'fin_negotiation_open_bafo', args: { p_round: requireUuid(body.round_id, 'round_id'), p_expected: expectedVersion(body) } }),
  bafo_offer: (body) => ({ name: 'fin_negotiation_submit_bafo', args: {
    p_round: requireUuid(body.round_id, 'round_id'), p_provider: requireUuid(body.provider_id, 'provider_id'),
    p_terms: terms(body), p_rfq_revision: revision(body), p_expected: expectedVersion(body)
  } }),
  close: (body) => ({ name: 'fin_negotiation_close', args: { p_round: requireUuid(body.round_id, 'round_id'), p_expected: expectedVersion(body) } }),
  approval(body) {
    const status = clean(body.status);
    if (!['approved', 'rejected'].includes(status)) throw new HttpError(400, 'Situação da aprovação inválida.', 'invalid_approval_status');
    return { name: 'fin_negotiation_record_approval', args: {
      p_round: requireUuid(body.round_id, 'round_id'), p_provider: requireUuid(body.provider_id, 'provider_id'),
      p_approval: requireUuid(body.approval_id, 'approval_id'), p_status: status, p_expected: expectedVersion(body)
    } };
  },
  link_proposals: (body) => ({ name: 'fin_negotiation_link_proposals', args: { p_round: requireUuid(body.round_id, 'round_id'), p_expected: expectedVersion(body) } }),
  decide_corporate(body) {
    const criteria = body.criteria === undefined || body.criteria === null ? {} : body.criteria;
    if (typeof criteria !== 'object' || Array.isArray(criteria)) throw new HttpError(400, 'Critérios da decisão inválidos.', 'invalid_criteria');
    const rationale = clean(body.rationale);
    if (rationale.length > 4000) throw new HttpError(400, 'A justificativa passa de 4000 caracteres.', 'invalid_rationale');
    return { name: 'fin_negotiation_decide_corporate', args: {
      p_round: requireUuid(body.round_id, 'round_id'), p_provider: requireUuid(body.provider_id, 'provider_id'),
      p_criteria: criteria, p_rationale: rationale || null, p_expected: expectedVersion(body)
    } };
  },
  decide: (body) => ({ name: 'fin_negotiation_decide', args: {
    p_round: requireUuid(body.round_id, 'round_id'), p_provider: requireUuid(body.provider_id, 'provider_id'),
    p_approval: body.approval_id ? requireUuid(body.approval_id, 'approval_id') : null, p_expected: expectedVersion(body)
  } }),
  cancel(body) {
    const reason = clean(body.reason);
    if (!reason) throw new HttpError(400, 'Informe o motivo do cancelamento.', 'cancel_reason_required');
    return { name: 'fin_negotiation_cancel', args: { p_round: requireUuid(body.round_id, 'round_id'), p_reason: reason.slice(0, 500), p_expected: expectedVersion(body) } };
  }
});

/**
 * Roteador do recurso `negotiation`. Retorna true quando tratou a requisição.
 * `rpcFn` é injetável para teste; em produção usa o RPC com o token do usuário.
 */
export async function handleNegotiation(req, res, { token, headers = {}, rpcFn = defaultRpc, query }) {
  if (req.method === 'GET') {
    const providerRaw = query.get('provider_id');
    const providerId = providerRaw ? requireUuid(providerRaw, 'provider_id') : null;
    // Listagem: rodadas da solicitação que o ator pode ver (ARA-39). Não vaza id de rodada oculta.
    if (query.get('rfq_id') && !query.get('round_id')) {
      const rfqId = requireUuid(query.get('rfq_id'), 'rfq_id');
      const rounds = await call(rpcFn, token, 'fin_negotiation_list', { p_rfq: rfqId, p_provider: providerId });
      json(res, 200, { ok: true, rounds: Array.isArray(rounds) ? rounds : [] }, headers);
      return true;
    }
    const roundId = requireUuid(query.get('round_id'), 'round_id');
    if (query.get('view') === 'decision') {
      const state = await call(rpcFn, token, 'fin_negotiation_decision_state', { p_round: roundId });
      json(res, 200, { ok: true, decision: state ?? { visible: false } }, headers);
      return true;
    }
    const view = await call(rpcFn, token, 'fin_negotiation_read', { p_round: roundId, p_provider: providerId });
    json(res, 200, { ok: true, round: view ?? { visible: false } }, headers);
    return true;
  }
  if (req.method !== 'POST') throw new HttpError(405, 'Método não permitido.', 'method_not_allowed');

  const body = await readBody(req);
  const action = clean(body.action);
  const handler = Object.prototype.hasOwnProperty.call(NEGOTIATION_ACTIONS, action) ? NEGOTIATION_ACTIONS[action] : null;
  if (!handler) throw new HttpError(400, 'Ação de negociação não suportada.', 'unsupported_negotiation_action');
  const command = commandId(body);
  const { name, args } = handler(body);
  const result = await call(rpcFn, token, name, { ...args, p_command: command });
  json(res, 200, { ok: true, action, result }, headers);
  return true;
}


// Mesa de negociação: rodadas formais de uma solicitação (RFQ) de crédito, com estados,
// transições autorizadas, prazo, versões, contrapropostas por instituição, BAFO, aprovação
// e histórico imutável. ARA-22: domínio (primeiro incremento) e regras da persistência.
//
// Domínio puro: sem banco, sem rede, sem relógio próprio. Cada comando recebe o instante
// `now` (ISO), um `commandId` de idempotência e, quando houver, `expectedVersion` (controle
// de concorrência). A idempotência fica presa ao ator, à operação e ao conteúdo: repetir o
// mesmo comando devolve o estado sem novo evento; reutilizar o identificador com outro
// conteúdo é recusado. A API autentica o ator; o banco aplica as mesmas regras (ver a
// migration de persistência), e este módulo é a especificação executável delas.
//
// Regras:
// - Escopo: apenas solicitações de crédito (`product = 'credit'`). Condições suportadas:
//   valor, taxa mensal, tarifa, prazo e amortização (PRICE, SAC ou pagamento único), com as
//   mesmas regras numéricas de `validateScheduleInput`. Carência e indexador NÃO são
//   suportados nesta versão (ARA-21) e são recusados.
// - Estados: draft → open → bafo → closed → decided; cancelled a partir de open, bafo ou
//   closed. decided e cancelled são finais.
// - Só a empresa publica, abre o BAFO, contrapõe, encerra, registra aprovação, decide e
//   cancela. A instituição envia proposta, responde contraproposta e envia a oferta final.
// - Toda oferta declara TODAS as condições suportadas. No BAFO nenhuma condição pode ser
//   omitida, piorar custo (taxa, tarifa), reduzir valor ou mudar condições fixas (prazo,
//   amortização).
// - Prazo autoritativo: passado o `deadline`, rodada aberta ou em BAFO vira `closed` no
//   próprio histórico (evento de sistema), antes de qualquer outro comando.
// - Versão: cada oferta fica presa ao `rfq_revision` da rodada. Resposta sobre outra revisão
//   é recusada; a rodada precisa ser refeita.
// - Contrapropostas são por instituição. Uma nova substitui a aberta anterior dela. Só uma
//   contraproposta aberta pode ser respondida.
// - Aprovação: registrada pela empresa contra a versão exata da oferta, a revisão da rodada
//   e o marcador da política vigente. Decisão só usa aprovação `approved` que ainda confere.
// - Decisão é da empresa: o domínio não ranqueia nem escolhe vencedora.
// - Histórico: eventos só se acrescentam e são congelados. Nada é editado ou apagado.
// - Isolamento: instituição não convidada, ou rodada em rascunho, não recebe nenhum dado
//   (nem metadados). Instituição convidada vê só os próprios dados e eventos de rodada.

import { validateScheduleInput } from './amortization.mjs';

export const ROUND_STATES = Object.freeze(['draft', 'open', 'bafo', 'closed', 'decided', 'cancelled']);

export const TRANSITIONS = Object.freeze({
  draft: Object.freeze({ open: Object.freeze(['company']) }),
  open: Object.freeze({ bafo: Object.freeze(['company']), closed: Object.freeze(['company']), cancelled: Object.freeze(['company']) }),
  bafo: Object.freeze({ closed: Object.freeze(['company']), cancelled: Object.freeze(['company']) }),
  closed: Object.freeze({ decided: Object.freeze(['company']), cancelled: Object.freeze(['company']) }),
  decided: Object.freeze({}),
  cancelled: Object.freeze({})
});

/** Condições suportadas. Toda oferta declara todas elas. */
export const TERM_KEYS = Object.freeze(['offered_amount', 'interest_rate_month', 'fees_amount', 'term_months', 'amortization']);
/** Condições reconhecidas mas fora do escopo desta versão. Recusadas com motivo. */
export const UNSUPPORTED_TERM_KEYS = Object.freeze(['grace_months', 'index']);
export const SUPPORTED_PRODUCT = 'credit';
const COST_KEYS = Object.freeze(['interest_rate_month', 'fees_amount']);
const FIXED_KEYS = Object.freeze(['term_months', 'amortization']);
// Eventos de rodada: visíveis a todas as instituições convidadas, sem dados de terceiros.
const ROUND_EVENTS = Object.freeze(['created', 'opened', 'bafo_opened', 'closed', 'decided', 'cancelled']);

// Estados da solicitação em que a mesa pode existir: depois da decisão, a negociação encerrou.
export const RFQ_STATUSES_FOR_ROUNDS = Object.freeze(['open', 'collecting', 'comparing']);

const LABEL = Object.freeze({ draft: 'em rascunho', open: 'aberta', bafo: 'em BAFO', closed: 'encerrada', decided: 'decidida', cancelled: 'cancelada' });

const freeze = (value) => Object.freeze(value);
const refuse = (reason, state = null) => ({ ok: false, reason, state });
const isIso = (value) => typeof value === 'string' && value.length >= 10 && !Number.isNaN(Date.parse(value));

/** Pode o ator levar a rodada de `from` para `to`? Tabela única de transições. */
export function canTransition(from, to, actor) {
  const allowed = TRANSITIONS[from]?.[to];
  return Array.isArray(allowed) && allowed.includes(actor);
}

/** Valida as condições de uma oferta ou contraproposta com as regras financeiras de crédito. */
export function validateTerms(terms) {
  if (!terms || typeof terms !== 'object' || Array.isArray(terms)) return refuse('Condições ausentes ou em formato inválido.');
  const unsupported = Object.keys(terms).filter((key) => UNSUPPORTED_TERM_KEYS.includes(key));
  if (unsupported.length) return refuse(`Condição fora do escopo desta mesa: ${unsupported.join(', ')}. Carência e indexador ainda não são suportados.`);
  const unknown = Object.keys(terms).filter((key) => !TERM_KEYS.includes(key));
  if (unknown.length) return refuse(`Campo não reconhecido nas condições: ${unknown.join(', ')}.`);
  for (const key of TERM_KEYS) {
    if (terms[key] === undefined || terms[key] === null) return refuse(`Condição obrigatória ausente: ${key}. Toda oferta declara todas as condições.`);
  }
  for (const key of ['offered_amount', 'interest_rate_month', 'fees_amount', 'term_months']) {
    if (typeof terms[key] !== 'number' || !Number.isFinite(terms[key])) return refuse(`${key} inválido: informe um número.`);
  }
  if (typeof terms.amortization !== 'string') return refuse('amortization inválida: informe price, sac ou bullet.');
  const checked = validateScheduleInput({
    principal: terms.offered_amount,
    monthlyRatePct: terms.interest_rate_month,
    termMonths: terms.term_months,
    feesAmount: terms.fees_amount,
    system: terms.amortization
  });
  if (!checked.ok) return refuse(checked.reason);
  return {
    ok: true,
    value: freeze({
      offered_amount: terms.offered_amount,
      interest_rate_month: terms.interest_rate_month,
      fees_amount: terms.fees_amount,
      term_months: terms.term_months,
      amortization: terms.amortization.trim().toLowerCase()
    })
  };
}

/** Cria a rodada em rascunho. Só para solicitação de crédito, em estado e revisão válidos. */
export function createRound({ id, rfqId, rfqProduct, rfqStatus, rfqRevision, number, deadline, institutions, approvalRequired = true, createdBy, commandId, now }) {
  if (!isIso(now)) return refuse('Instante do comando inválido.');
  if (typeof createdBy !== 'string' || !createdBy) return refuse('Rodada sem solicitante identificado.');
  if (!commandId || typeof commandId !== 'string') return refuse('Comando sem identificador de idempotência.');
  if (typeof id !== 'string' || !id) return refuse('Rodada sem identificador.');
  if (typeof rfqId !== 'string' || !rfqId) return refuse('Rodada sem solicitação de origem.');
  if (rfqProduct !== SUPPORTED_PRODUCT) return refuse('A mesa de negociação está disponível apenas para solicitações de crédito nesta versão.');
  if (!RFQ_STATUSES_FOR_ROUNDS.includes(rfqStatus)) return refuse(`A solicitação está ${rfqStatus ? `em ${rfqStatus}` : 'sem estado'}: a mesa só abre com a solicitação aberta, em coleta ou em comparação.`);
  if (!Number.isInteger(rfqRevision) || rfqRevision < 1) return refuse('Revisão da solicitação inválida.');
  if (!Number.isInteger(number) || number < 1) return refuse('Número da rodada inválido.');
  if (!isIso(deadline) || Date.parse(deadline) <= Date.parse(now)) return refuse('O prazo da rodada precisa ser posterior ao instante atual.');
  const list = Array.isArray(institutions) ? [...new Set(institutions)] : [];
  if (!list.length || list.some((provider) => typeof provider !== 'string' || !provider)) return refuse('Informe as instituições convidadas da rodada.');
  const payload = { actor: 'company', id, rfqId, rfqRevision, number, deadline, institutions: [...list].sort(), approvalRequired: Boolean(approvalRequired) };
  const base = freeze({
    id, rfq_id: rfqId, rfq_product: rfqProduct, rfq_revision: rfqRevision, number, state: 'draft', version: 0, deadline,
    created_by: createdBy, institutions: freeze([...list].sort()), eligible: freeze([]), approval_required: Boolean(approvalRequired),
    decision: null, cancel_reason: null, offers: freeze([]), counters: freeze([]), approvals: freeze([]),
    commands: freeze([]), history: freeze([])
  });
  return { ok: true, state: record(base, { type: 'created', actor: 'company', at: now, rfq_revision: rfqRevision }, { commandId, fingerprint: commandFingerprint('create', payload), op: 'create' }) };
}

/** Estado vigente no instante `now`: rodada aberta ou em BAFO com prazo vencido é `closed`. */
export function effectiveState(state, now) {
  if ((state.state === 'open' || state.state === 'bafo') && Date.parse(now) >= Date.parse(state.deadline)) return 'closed';
  return state.state;
}

// ---- núcleo interno -------------------------------------------------------

/** Serialização estável: chaves ordenadas, para comparar conteúdo de comandos. */
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value).filter((key) => value[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

/** Impressão do comando: operação, ator e conteúdo. Reuso do id com outra impressão é recusado. */
export function commandFingerprint(op, payload) {
  return stableStringify({ op, ...payload });
}

function record(state, event, command, patch = {}) {
  const to = patch.state ?? state.state;
  const entry = freeze({ seq: state.history.length + 1, ...event, from: state.state, to, command_id: command?.commandId ?? null });
  const commands = command
    ? freeze([...state.commands, freeze({ id: command.commandId, fingerprint: command.fingerprint, op: command.op, seq: entry.seq })])
    : state.commands;
  return freeze({
    ...state,
    ...patch,
    version: state.version + 1,
    history: freeze([...state.history, entry]),
    commands
  });
}

/**
 * Idempotência e concorrência antes de qualquer efeito. Retorna `{ stop }` se o comando deve
 * encerrar sem novo evento (repetição idêntica) ou for recusado; `command` se pode prosseguir.
 */
function begin(state, { commandId, now, expectedVersion, op, payload }) {
  if (!isIso(now)) return { stop: refuse('Instante do comando inválido.', state) };
  if (!commandId || typeof commandId !== 'string') return { stop: refuse('Comando sem identificador de idempotência.', state) };
  const fingerprint = commandFingerprint(op, payload);
  const previous = state.commands.find((item) => item.id === commandId);
  if (previous) {
    if (previous.fingerprint === fingerprint) return { stop: { ok: true, replayed: true, state, event: null } };
    return { stop: refuse('Identificador de comando já usado com outro conteúdo ou outro ator.', state) };
  }
  if (expectedVersion !== undefined && expectedVersion !== state.version) {
    return { stop: refuse(`A rodada mudou desde a leitura (versão ${state.version}, esperada ${expectedVersion}): recarregue antes de agir.`, state) };
  }
  return { command: { commandId, fingerprint, op } };
}

/** Aplica o vencimento do prazo como evento de sistema antes de qualquer comando. */
function settle(state, now) {
  if (effectiveState(state, now) === 'closed' && state.state !== 'closed') {
    return record(state, { type: 'closed', actor: 'system', at: now, reason: 'prazo vencido' }, null, { state: 'closed' });
  }
  return state;
}

function participant(state, providerId, rfqRevision) {
  if (typeof providerId !== 'string' || !providerId) return 'Informe a instituição.';
  if (!state.institutions.includes(providerId)) return 'Instituição não convidada para esta rodada.';
  if (!Number.isInteger(rfqRevision)) return 'Informe a revisão da solicitação usada na resposta.';
  if (rfqRevision !== state.rfq_revision) return `A solicitação está na revisão ${state.rfq_revision}; a resposta foi feita sobre a revisão ${rfqRevision}. Reabra a rodada.`;
  return null;
}

function latestOffer(state, providerId) {
  for (let index = state.offers.length - 1; index >= 0; index -= 1) {
    if (state.offers[index].provider_id === providerId) return state.offers[index];
  }
  return null;
}

function nextVersion(state, providerId) {
  return state.offers.filter((offer) => offer.provider_id === providerId).length + 1;
}

function sameTerms(a, b) {
  return TERM_KEYS.every((key) => a[key] === b[key]);
}

/** Lista o que o BAFO piora em relação à última oferta. Oferta completa: nada pode faltar. */
function worseOnBafo(last, next) {
  const worse = [];
  for (const key of COST_KEYS) {
    if (next[key] > last[key]) worse.push(key);
  }
  if (next.offered_amount < last.offered_amount) worse.push('offered_amount');
  for (const key of FIXED_KEYS) {
    if (next[key] !== last[key]) worse.push(`${key} (condição fixa)`);
  }
  return worse;
}

const ok = (state, extra = {}) => ({ ok: true, replayed: false, state, ...extra });

// ---- comandos -------------------------------------------------------------

/** Empresa publica a rodada: draft → open. */
export function publishRound(state, { commandId, now, expectedVersion }) {
  const gate = begin(state, { commandId, now, expectedVersion, op: 'publish', payload: { actor: 'company' } });
  if (gate.stop) return gate.stop;
  const s = settle(state, now);
  if (!canTransition(s.state, 'open', 'company')) return refuse(`Não é possível publicar uma rodada ${LABEL[s.state]}.`, state);
  if (Date.parse(now) >= Date.parse(s.deadline)) return refuse('O prazo já venceu: defina um novo prazo antes de publicar.', state);
  return ok(record(s, { type: 'opened', actor: 'company', at: now, rfq_revision: s.rfq_revision }, gate.command, { state: 'open' }));
}

/** Instituição envia proposta (nova versão) na fase aberta. */
export function submitOffer(state, { commandId, now, expectedVersion, providerId, terms, rfqRevision }) {
  const gate = begin(state, { commandId, now, expectedVersion, op: 'offer', payload: { actor: 'institution', providerId, terms, rfqRevision } });
  if (gate.stop) return gate.stop;
  const s = settle(state, now);
  if (s.state === 'bafo') return refuse('Fase BAFO: envie a oferta final.', state);
  if (s.state !== 'open') return refuse(`Rodada ${LABEL[s.state]}: não aceita propostas.`, state);
  const blocked = participant(s, providerId, rfqRevision);
  if (blocked) return refuse(blocked, state);
  const checked = validateTerms(terms);
  if (!checked.ok) return refuse(checked.reason, state);
  const version = nextVersion(s, providerId);
  const offer = freeze({ provider_id: providerId, version, kind: 'offer', terms: checked.value, rfq_revision: s.rfq_revision, at: now, counter_id: null });
  return ok(record(s, { type: 'offer_submitted', actor: 'institution', provider_id: providerId, version, at: now, terms: checked.value }, gate.command, { offers: freeze([...s.offers, offer]) }));
}

/** Empresa contrapõe a uma instituição que já tem oferta. Substitui a contraproposta aberta anterior dela. */
export function counterpropose(state, { commandId, now, expectedVersion, providerId, terms }) {
  const gate = begin(state, { commandId, now, expectedVersion, op: 'counter', payload: { actor: 'company', providerId, terms } });
  if (gate.stop) return gate.stop;
  const s = settle(state, now);
  if (s.state !== 'open') return refuse(`Contrapropostas só na fase aberta (estado atual: ${LABEL[s.state]}).`, state);
  if (!s.institutions.includes(providerId)) return refuse('Instituição não convidada para esta rodada.', state);
  const last = latestOffer(s, providerId);
  if (!last) return refuse('A instituição ainda não enviou proposta para contrapor.', state);
  const checked = validateTerms(terms);
  if (!checked.ok) return refuse(checked.reason, state);
  if (sameTerms(last.terms, checked.value)) return refuse('A contraproposta é igual à última oferta da instituição.', state);
  const number = s.counters.filter((counter) => counter.provider_id === providerId).length + 1;
  const id = `${providerId}#${number}`;
  const counters = s.counters.map((counter) => (counter.provider_id === providerId && counter.status === 'open' ? freeze({ ...counter, status: 'superseded' }) : counter));
  const counter = freeze({ id, provider_id: providerId, number, terms: checked.value, status: 'open', at: now, based_on_version: last.version });
  return ok(record(s, { type: 'counter_sent', actor: 'company', provider_id: providerId, counter_id: id, at: now, terms: checked.value }, gate.command, { counters: freeze([...counters, counter]) }));
}

/** Instituição responde à contraproposta aberta endereçada a ela: vira nova versão da oferta. */
export function respondToCounter(state, { commandId, now, expectedVersion, providerId, counterId, terms, rfqRevision }) {
  const gate = begin(state, { commandId, now, expectedVersion, op: 'counter_response', payload: { actor: 'institution', providerId, counterId, terms, rfqRevision } });
  if (gate.stop) return gate.stop;
  const s = settle(state, now);
  if (s.state !== 'open') return refuse(`Rodada ${LABEL[s.state]}: não aceita respostas.`, state);
  const blocked = participant(s, providerId, rfqRevision);
  if (blocked) return refuse(blocked, state);
  const counter = s.counters.find((item) => item.id === counterId && item.provider_id === providerId && item.status === 'open');
  if (!counter) return refuse('Contraproposta não encontrada, já respondida ou substituída.', state);
  const checked = validateTerms(terms);
  if (!checked.ok) return refuse(checked.reason, state);
  const version = nextVersion(s, providerId);
  const offer = freeze({ provider_id: providerId, version, kind: 'counter_response', terms: checked.value, rfq_revision: s.rfq_revision, at: now, counter_id: counterId });
  const counters = s.counters.map((item) => (item.id === counterId ? freeze({ ...item, status: 'answered', answered_at: now }) : item));
  return ok(record(s, { type: 'counter_answered', actor: 'institution', provider_id: providerId, counter_id: counterId, version, at: now, terms: checked.value }, gate.command, { offers: freeze([...s.offers, offer]), counters: freeze(counters) }));
}

/** Empresa abre o BAFO entre as instituições que têm oferta: open → bafo. */
export function openBafo(state, { commandId, now, expectedVersion }) {
  const gate = begin(state, { commandId, now, expectedVersion, op: 'bafo_open', payload: { actor: 'company' } });
  if (gate.stop) return gate.stop;
  const s = settle(state, now);
  if (!canTransition(s.state, 'bafo', 'company')) return refuse(`Não é possível abrir BAFO com a rodada ${LABEL[s.state]}.`, state);
  const eligible = s.institutions.filter((provider) => latestOffer(s, provider));
  if (eligible.length < 2) return refuse('BAFO exige ao menos duas instituições com oferta.', state);
  return ok(record(s, { type: 'bafo_opened', actor: 'company', at: now, eligible_count: eligible.length }, gate.command, { state: 'bafo', eligible: freeze(eligible) }));
}

/** Instituição elegível envia a oferta final, uma vez, sem piorar a última oferta. */
export function submitBafo(state, { commandId, now, expectedVersion, providerId, terms, rfqRevision }) {
  const gate = begin(state, { commandId, now, expectedVersion, op: 'bafo_offer', payload: { actor: 'institution', providerId, terms, rfqRevision } });
  if (gate.stop) return gate.stop;
  const s = settle(state, now);
  if (s.state !== 'bafo') return refuse(`Oferta final só na fase BAFO (estado atual: ${LABEL[s.state]}).`, state);
  if (!s.eligible.includes(providerId)) return refuse('Instituição não elegível ao BAFO.', state);
  const blocked = participant(s, providerId, rfqRevision);
  if (blocked) return refuse(blocked, state);
  if (s.offers.some((offer) => offer.provider_id === providerId && offer.kind === 'bafo')) return refuse('A oferta final já foi enviada; cada instituição envia uma única.', state);
  const checked = validateTerms(terms);
  if (!checked.ok) return refuse(checked.reason, state);
  const last = latestOffer(s, providerId);
  const worse = worseOnBafo(last.terms, checked.value);
  if (worse.length) return refuse(`A oferta final piora: ${worse.join(', ')}. No BAFO só é aceita oferta igual ou melhor, com todas as condições declaradas.`, state);
  const version = nextVersion(s, providerId);
  const offer = freeze({ provider_id: providerId, version, kind: 'bafo', terms: checked.value, rfq_revision: s.rfq_revision, at: now, counter_id: null });
  return ok(record(s, { type: 'bafo_submitted', actor: 'institution', provider_id: providerId, version, at: now, terms: checked.value }, gate.command, { offers: freeze([...s.offers, offer]) }));
}

/** Empresa encerra a coleta: open|bafo → closed. */
export function closeRound(state, { commandId, now, expectedVersion }) {
  const gate = begin(state, { commandId, now, expectedVersion, op: 'close', payload: { actor: 'company' } });
  if (gate.stop) return gate.stop;
  const s = settle(state, now);
  if (!canTransition(s.state, 'closed', 'company')) return refuse(`Rodada já ${LABEL[s.state]}.`, state);
  return ok(record(s, { type: 'closed', actor: 'company', at: now, reason: 'encerrada pela empresa' }, gate.command, { state: 'closed' }));
}

/**
 * Empresa registra a aprovação de uma oferta concreta. Só se aplica a rodada encerrada, com
 * a oferta mais recente da instituição (mesma versão) e a política vigente (marcador).
 */
export function recordApproval(state, { commandId, now, expectedVersion, actorId, providerId, approvalId, status, policyMarker }) {
  const gate = begin(state, { commandId, now, expectedVersion, op: 'approval', payload: { actor: 'company', providerId, approvalId, status, policyMarker } });
  if (gate.stop) return gate.stop;
  const s = settle(state, now);
  if (typeof actorId !== 'string' || !actorId) return refuse('Aprovação sem aprovador identificado.', state);
  // Segregação de funções: o solicitante da rodada não aprova a própria rodada.
  if (actorId === s.created_by) return refuse('Segregação de funções: o solicitante não aprova a própria rodada.', state);
  if (s.state !== 'closed') return refuse(`Aprovação só para rodada encerrada (estado atual: ${LABEL[s.state]}).`, state);
  if (!s.institutions.includes(providerId) || !latestOffer(s, providerId)) return refuse('A aprovação precisa apontar uma instituição com oferta na rodada.', state);
  if (typeof approvalId !== 'string' || !approvalId) return refuse('Aprovação sem identificador.', state);
  if (!['approved', 'rejected'].includes(status)) return refuse('Situação da aprovação inválida.', state);
  if (typeof policyMarker !== 'string' || !policyMarker) return refuse('Política vigente não informada.', state);
  if (s.approvals.some((item) => item.id === approvalId)) return refuse('Aprovação já registrada.', state);
  const offer = latestOffer(s, providerId);
  const approval = freeze({ id: approvalId, provider_id: providerId, offer_version: offer.version, rfq_revision: s.rfq_revision, policy_marker: policyMarker, status, approved_by: actorId, at: now });
  return ok(record(s, { type: 'approval_recorded', actor: 'company', approval_id: approvalId, status, offer_version: offer.version, at: now }, gate.command, { approvals: freeze([...s.approvals, approval]) }));
}

/**
 * Empresa decide, apontando uma instituição com oferta. A exigência de aprovação é a da
 * rodada ou a da política vigente (`policyRequired`). A aprovação precisa conferir com a
 * oferta atual e com o marcador de política vigente.
 */
export function decideRound(state, { commandId, now, expectedVersion, actorId, providerId, approvalId = null, policyRequired = false, policyMarker }) {
  const gate = begin(state, { commandId, now, expectedVersion, op: 'decide', payload: { actor: 'company', providerId, approvalId, policyRequired, policyMarker } });
  if (gate.stop) return gate.stop;
  const s = settle(state, now);
  if (typeof actorId !== 'string' || !actorId) return refuse('Decisão sem decisor identificado.', state);
  if (!canTransition(s.state, 'decided', 'company')) return refuse(`Só é possível decidir rodada encerrada (estado atual: ${LABEL[s.state]}).`, state);
  if (!s.institutions.includes(providerId) || !latestOffer(s, providerId)) return refuse('A decisão precisa apontar uma instituição com oferta na rodada.', state);
  const offer = latestOffer(s, providerId);
  const required = s.approval_required || Boolean(policyRequired);
  if (required) {
    // Segregação de funções: o solicitante não decide rodada que exige aprovação.
    if (actorId === s.created_by) return refuse('Segregação de funções: o solicitante não decide rodada que exige aprovação.', state);
    const approval = s.approvals.find((item) => item.id === approvalId);
    if (!approval) return refuse('A decisão exige aprovação registrada.', state);
    // O aprovador não decide a rodada que aprovou.
    if (approval.approved_by === actorId) return refuse('Segregação de funções: o aprovador não decide.', state);
    if (approval.status !== 'approved') return refuse('A aprovação informada não está aprovada.', state);
    if (approval.provider_id !== providerId || approval.offer_version !== offer.version || approval.rfq_revision !== s.rfq_revision) {
      return refuse('A aprovação não corresponde à versão atual da oferta desta instituição.', state);
    }
    if (approval.policy_marker !== policyMarker) return refuse('A aprovação foi dada sob outra política: solicite nova aprovação.', state);
  }
  const decision = freeze({ provider_id: providerId, offer_version: offer.version, approval_id: required ? approvalId : null, at: now });
  return ok(record(s, { type: 'decided', actor: 'company', provider_id: providerId, offer_version: offer.version, approval_id: decision.approval_id, at: now }, gate.command, { state: 'decided', decision }));
}

/** Empresa cancela a rodada com motivo: open|bafo|closed → cancelled. */
export function cancelRound(state, { commandId, now, expectedVersion, reason }) {
  const gate = begin(state, { commandId, now, expectedVersion, op: 'cancel', payload: { actor: 'company', reason } });
  if (gate.stop) return gate.stop;
  if (typeof reason !== 'string' || !reason.trim()) return refuse('Informe o motivo do cancelamento.', state);
  const s = settle(state, now);
  if (!canTransition(s.state, 'cancelled', 'company')) return refuse(`Rodada ${LABEL[s.state]} não pode ser cancelada.`, state);
  const trimmed = reason.trim().slice(0, 500);
  return ok(record(s, { type: 'cancelled', actor: 'company', at: now, reason: trimmed }, gate.command, { state: 'cancelled', cancel_reason: trimmed }));
}

// ---- visões ---------------------------------------------------------------

/**
 * Visão por papel. Empresa: rodada completa. Instituição convidada: só as próprias ofertas,
 * contrapropostas e decisão, e eventos de rodada sem dados de terceiros. Instituição não
 * convidada, ou rodada em rascunho para qualquer instituição: nada (`visible: false`).
 */
export function viewFor(state, viewer, now) {
  if (viewer?.role === 'company') {
    return freeze({
      visible: true, id: state.id, rfq_id: state.rfq_id, number: state.number, rfq_revision: state.rfq_revision,
      state: effectiveState(state, now), deadline: state.deadline, version: state.version,
      institutions: state.institutions, eligible: state.eligible, approval_required: state.approval_required,
      offers: state.offers, counters: state.counters, approvals: state.approvals,
      decision: state.decision, cancel_reason: state.cancel_reason, history: state.history
    });
  }
  const provider = viewer?.providerId;
  const invited = viewer?.role === 'institution' && typeof provider === 'string' && state.institutions.includes(provider);
  if (!invited || state.state === 'draft') return freeze({ visible: false });
  const base = freeze({ visible: true, id: state.id, rfq_id: state.rfq_id, number: state.number, rfq_revision: state.rfq_revision, state: effectiveState(state, now), deadline: state.deadline, version: state.version });
  const history = state.history
    .filter((e) => e.provider_id === provider || ROUND_EVENTS.includes(e.type))
    .map((e) => (e.provider_id === provider ? own(e) : roundOnly(e)));
  return freeze({
    ...base,
    you_are_eligible_for_bafo: state.eligible.includes(provider),
    your_offers: freeze(state.offers.filter((o) => o.provider_id === provider)),
    your_counters: freeze(state.counters.filter((c) => c.provider_id === provider)),
    your_decision: state.decision && state.decision.provider_id === provider ? state.decision : null,
    history: freeze(history)
  });
}

function roundOnly(entry) {
  return freeze({ seq: entry.seq, type: entry.type, at: entry.at, from: entry.from, to: entry.to });
}

function own(entry) {
  const { command_id: _commandId, ...rest } = entry;
  return freeze(rest);
}

// Mesa de negociação: rodadas formais de uma solicitação (RFQ), com estados,
// transições autorizadas, prazo, versões, contrapropostas por instituição, BAFO e
// histórico imutável. ARA-22, primeiro incremento (domínio).
//
// Domínio puro: sem banco, sem rede, sem relógio próprio. Cada comando recebe o
// instante `now` (ISO) e um `commandId` de idempotência. A API autentica o ator e
// chama estas funções; o domínio confia no papel que recebe.
//
// Regras:
// - Estados: draft → open → bafo → closed → decided; cancelled a partir de open, bafo
//   ou closed. decided e cancelled são finais.
// - Só a empresa publica, abre o BAFO, contrapõe, encerra, decide e cancela. A
//   instituição envia proposta, responde contraproposta e envia a oferta final.
// - Prazo autoritativo: passado o `deadline`, uma rodada aberta ou em BAFO vira
//   `closed` no próprio histórico (evento de sistema), antes de qualquer outro comando.
// - Versão: cada oferta fica presa ao `rfq_revision` da rodada. Resposta feita sobre
//   outra revisão é recusada; a rodada precisa ser refeita.
// - Contrapropostas são por instituição. Uma nova substitui a aberta anterior dessa
//   instituição. Só uma contraproposta aberta pode ser respondida.
// - BAFO: elegível quem tem oferta na rodada; uma oferta final por instituição; ela não
//   pode piorar custo (taxa, tarifa) nem reduzir valor, e não pode mudar as condições
//   fixas (prazo, amortização, carência, indexador).
// - Decisão é da empresa: o domínio não ranqueia nem escolhe vencedora. A decisão aponta
//   explicitamente uma instituição com oferta e, se a política exigir, uma aprovação.
// - Histórico: eventos só se acrescentam e são congelados. Nada é editado ou apagado.
// - Isolamento: `viewFor` entrega à instituição só dados dela e eventos de rodada sem
//   dados de terceiros.
// - Fora de escopo deste incremento: persistência, API, interface e migrations (ver
//   subtarefas no Linear).

export const ROUND_STATES = Object.freeze(['draft', 'open', 'bafo', 'closed', 'decided', 'cancelled']);

export const TRANSITIONS = Object.freeze({
  draft: Object.freeze({ open: Object.freeze(['company']) }),
  open: Object.freeze({ bafo: Object.freeze(['company']), closed: Object.freeze(['company']), cancelled: Object.freeze(['company']) }),
  bafo: Object.freeze({ closed: Object.freeze(['company']), cancelled: Object.freeze(['company']) }),
  closed: Object.freeze({ decided: Object.freeze(['company']), cancelled: Object.freeze(['company']) }),
  decided: Object.freeze({}),
  cancelled: Object.freeze({})
});

export const TERM_KEYS = Object.freeze(['offered_amount', 'interest_rate_month', 'fees_amount', 'term_months', 'amortization', 'grace_months', 'index']);
const CORE_KEYS = Object.freeze(['offered_amount', 'interest_rate_month', 'term_months']);
const COST_KEYS = Object.freeze(['interest_rate_month', 'fees_amount']);
const FIXED_KEYS = Object.freeze(['term_months', 'amortization', 'grace_months', 'index']);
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

/** Valida as condições de uma oferta ou contraproposta. Campos desconhecidos são recusados. */
export function validateTerms(terms) {
  if (!terms || typeof terms !== 'object' || Array.isArray(terms)) return refuse('Condições ausentes ou em formato inválido.');
  const unknown = Object.keys(terms).filter((key) => !TERM_KEYS.includes(key));
  if (unknown.length) return refuse(`Campo não reconhecido nas condições: ${unknown.join(', ')}.`);
  for (const key of CORE_KEYS) {
    if (terms[key] === undefined) return refuse(`Condição obrigatória ausente: ${key}.`);
  }
  for (const key of ['offered_amount', 'interest_rate_month', 'fees_amount']) {
    if (terms[key] !== undefined && (!Number.isFinite(terms[key]) || terms[key] < 0)) return refuse(`${key} inválido: informe um número igual ou maior que zero.`);
  }
  if (!Number.isInteger(terms.term_months) || terms.term_months < 1 || terms.term_months > 600) return refuse('Prazo inválido: informe um inteiro de 1 a 600 meses.');
  return { ok: true, value: freeze({ ...terms }) };
}

/** Cria a rodada em rascunho. Prazo deve ser posterior ao instante do comando. */
export function createRound({ id, rfqId, rfqStatus, rfqRevision, number, deadline, institutions, approvalRequired = true, commandId, now }) {
  if (!isIso(now)) return refuse('Instante do comando inválido.');
  if (!commandId || typeof commandId !== 'string') return refuse('Comando sem identificador de idempotência.');
  if (typeof id !== 'string' || !id) return refuse('Rodada sem identificador.');
  if (typeof rfqId !== 'string' || !rfqId) return refuse('Rodada sem solicitação de origem.');
  if (!RFQ_STATUSES_FOR_ROUNDS.includes(rfqStatus)) return refuse(`A solicitação está ${rfqStatus ? `em ${rfqStatus}` : 'sem estado'}: a mesa só abre com a solicitação aberta, em coleta ou em comparação.`);
  if (!Number.isInteger(rfqRevision) || rfqRevision < 1) return refuse('Revisão da solicitação inválida.');
  if (!Number.isInteger(number) || number < 1) return refuse('Número da rodada inválido.');
  if (!isIso(deadline) || Date.parse(deadline) <= Date.parse(now)) return refuse('O prazo da rodada precisa ser posterior ao instante atual.');
  const list = Array.isArray(institutions) ? [...new Set(institutions)] : [];
  if (!list.length || list.some((provider) => typeof provider !== 'string' || !provider)) return refuse('Informe as instituições convidadas da rodada.');
  const base = freeze({
    id, rfq_id: rfqId, rfq_revision: rfqRevision, number, state: 'draft', deadline,
    institutions: freeze([...list].sort()), eligible: freeze([]), approval_required: Boolean(approvalRequired),
    decision: null, cancel_reason: null, offers: freeze([]), counters: freeze([]),
    commandIds: freeze([]), history: freeze([])
  });
  return { ok: true, state: record(base, { type: 'created', actor: 'company', at: now, rfq_revision: rfqRevision }, commandId) };
}

/** Estado vigente no instante `now`: rodada aberta ou em BAFO com prazo vencido é `closed`. */
export function effectiveState(state, now) {
  if ((state.state === 'open' || state.state === 'bafo') && Date.parse(now) >= Date.parse(state.deadline)) return 'closed';
  return state.state;
}

// ---- núcleo interno -------------------------------------------------------

function record(state, event, commandId, patch = {}) {
  const to = patch.state ?? state.state;
  const entry = freeze({ seq: state.history.length + 1, ...event, from: state.state, to, command_id: commandId ?? null });
  return freeze({
    ...state,
    ...patch,
    history: freeze([...state.history, entry]),
    commandIds: commandId ? freeze([...state.commandIds, commandId]) : state.commandIds
  });
}

/** Idempotência: comando já aplicado devolve o estado atual sem novo evento. */
function begin(state, commandId, now) {
  if (!isIso(now)) return { stop: refuse('Instante do comando inválido.', state) };
  if (!commandId || typeof commandId !== 'string') return { stop: refuse('Comando sem identificador de idempotência.', state) };
  if (state.commandIds.includes(commandId)) return { stop: { ok: true, replayed: true, state, event: null } };
  return null;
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

function worseOnBafo(last, next) {
  const worse = [];
  for (const key of COST_KEYS) {
    if (last[key] !== undefined && next[key] !== undefined && next[key] > last[key]) worse.push(key);
  }
  if (next.offered_amount < last.offered_amount) worse.push('offered_amount');
  for (const key of FIXED_KEYS) {
    if (last[key] !== undefined && next[key] !== last[key]) worse.push(`${key} (condição fixa)`);
  }
  return worse;
}

const ok = (state, extra = {}) => ({ ok: true, replayed: false, state, ...extra });

// ---- comandos -------------------------------------------------------------

/** Empresa publica a rodada: draft → open. */
export function publishRound(state, { commandId, now }) {
  const gate = begin(state, commandId, now);
  if (gate) return gate.stop;
  const s = settle(state, now);
  if (!canTransition(s.state, 'open', 'company')) return refuse(`Não é possível publicar uma rodada ${LABEL[s.state]}.`, state);
  if (Date.parse(now) >= Date.parse(s.deadline)) return refuse('O prazo já venceu: defina um novo prazo antes de publicar.', state);
  return ok(record(s, { type: 'opened', actor: 'company', at: now, rfq_revision: s.rfq_revision }, commandId, { state: 'open' }));
}

/** Instituição envia proposta (nova versão) na fase aberta. */
export function submitOffer(state, { commandId, now, providerId, terms, rfqRevision }) {
  const gate = begin(state, commandId, now);
  if (gate) return gate.stop;
  const s = settle(state, now);
  if (s.state === 'bafo') return refuse('Fase BAFO: envie a oferta final.', state);
  if (s.state !== 'open') return refuse(`Rodada ${LABEL[s.state]}: não aceita propostas.`, state);
  const blocked = participant(s, providerId, rfqRevision);
  if (blocked) return refuse(blocked, state);
  const checked = validateTerms(terms);
  if (!checked.ok) return refuse(checked.reason, state);
  const version = nextVersion(s, providerId);
  const offer = freeze({ provider_id: providerId, version, kind: 'offer', terms: checked.value, rfq_revision: s.rfq_revision, at: now, counter_id: null });
  return ok(record(s, { type: 'offer_submitted', actor: 'institution', provider_id: providerId, version, at: now, terms: checked.value }, commandId, { offers: freeze([...s.offers, offer]) }));
}

/** Empresa contrapõe a uma instituição que já tem oferta. Substitui a contraproposta aberta anterior dela. */
export function counterpropose(state, { commandId, now, providerId, terms }) {
  const gate = begin(state, commandId, now);
  if (gate) return gate.stop;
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
  return ok(record(s, { type: 'counter_sent', actor: 'company', provider_id: providerId, counter_id: id, at: now, terms: checked.value }, commandId, { counters: freeze([...counters, counter]) }));
}

/** Instituição responde à contraproposta aberta endereçada a ela: vira nova versão da oferta. */
export function respondToCounter(state, { commandId, now, providerId, counterId, terms, rfqRevision }) {
  const gate = begin(state, commandId, now);
  if (gate) return gate.stop;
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
  return ok(record(s, { type: 'counter_answered', actor: 'institution', provider_id: providerId, counter_id: counterId, version, at: now, terms: checked.value }, commandId, { offers: freeze([...s.offers, offer]), counters: freeze(counters) }));
}

/** Empresa abre o BAFO entre as instituições que têm oferta: open → bafo. */
export function openBafo(state, { commandId, now }) {
  const gate = begin(state, commandId, now);
  if (gate) return gate.stop;
  const s = settle(state, now);
  if (!canTransition(s.state, 'bafo', 'company')) return refuse(`Não é possível abrir BAFO com a rodada ${LABEL[s.state]}.`, state);
  const eligible = s.institutions.filter((provider) => latestOffer(s, provider));
  if (eligible.length < 2) return refuse('BAFO exige ao menos duas instituições com oferta.', state);
  return ok(record(s, { type: 'bafo_opened', actor: 'company', at: now, eligible_count: eligible.length }, commandId, { state: 'bafo', eligible: freeze(eligible) }));
}

/** Instituição elegível envia a oferta final, uma vez, sem piorar a última oferta. */
export function submitBafo(state, { commandId, now, providerId, terms, rfqRevision }) {
  const gate = begin(state, commandId, now);
  if (gate) return gate.stop;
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
  if (worse.length) return refuse(`A oferta final piora: ${worse.join(', ')}. No BAFO só é aceita oferta igual ou melhor.`, state);
  const version = nextVersion(s, providerId);
  const offer = freeze({ provider_id: providerId, version, kind: 'bafo', terms: checked.value, rfq_revision: s.rfq_revision, at: now, counter_id: null });
  return ok(record(s, { type: 'bafo_submitted', actor: 'institution', provider_id: providerId, version, at: now, terms: checked.value }, commandId, { offers: freeze([...s.offers, offer]) }));
}

/** Empresa encerra a coleta: open|bafo → closed. */
export function closeRound(state, { commandId, now }) {
  const gate = begin(state, commandId, now);
  if (gate) return gate.stop;
  const s = settle(state, now);
  if (!canTransition(s.state, 'closed', 'company')) return refuse(`Rodada já ${LABEL[s.state]}.`, state);
  return ok(record(s, { type: 'closed', actor: 'company', at: now, reason: 'encerrada pela empresa' }, commandId, { state: 'closed' }));
}

/** Empresa decide, apontando uma instituição com oferta. Não há escolha automática. */
export function decideRound(state, { commandId, now, providerId, approvalId = null }) {
  const gate = begin(state, commandId, now);
  if (gate) return gate.stop;
  const s = settle(state, now);
  if (!canTransition(s.state, 'decided', 'company')) return refuse(`Só é possível decidir rodada encerrada (estado atual: ${LABEL[s.state]}).`, state);
  if (!s.institutions.includes(providerId) || !latestOffer(s, providerId)) return refuse('A decisão precisa apontar uma instituição com oferta na rodada.', state);
  if (s.approval_required && !approvalId) return refuse('A decisão exige aprovação registrada.', state);
  const offer = latestOffer(s, providerId);
  const decision = freeze({ provider_id: providerId, offer_version: offer.version, approval_id: approvalId, at: now });
  return ok(record(s, { type: 'decided', actor: 'company', provider_id: providerId, offer_version: offer.version, approval_id: approvalId, at: now }, commandId, { state: 'decided', decision }));
}

/** Empresa cancela a rodada com motivo: open|bafo|closed → cancelled. */
export function cancelRound(state, { commandId, now, reason }) {
  const gate = begin(state, commandId, now);
  if (gate) return gate.stop;
  if (typeof reason !== 'string' || !reason.trim()) return refuse('Informe o motivo do cancelamento.', state);
  const s = settle(state, now);
  if (!canTransition(s.state, 'cancelled', 'company')) return refuse(`Rodada ${LABEL[s.state]} não pode ser cancelada.`, state);
  const trimmed = reason.trim().slice(0, 500);
  return ok(record(s, { type: 'cancelled', actor: 'company', at: now, reason: trimmed }, commandId, { state: 'cancelled', cancel_reason: trimmed }));
}

// ---- visões ---------------------------------------------------------------

/**
 * Visão por papel. Empresa: rodada completa. Instituição: só as próprias ofertas e
 * contrapropostas, a própria decisão e eventos de rodada sem dados de terceiros.
 * Uma instituição fora da rodada não recebe nada além dos metadados de estado e prazo.
 */
export function viewFor(state, viewer, now) {
  const base = freeze({ id: state.id, rfq_id: state.rfq_id, number: state.number, rfq_revision: state.rfq_revision, state: effectiveState(state, now), deadline: state.deadline });
  if (viewer?.role === 'company') {
    return freeze({ ...base, institutions: state.institutions, eligible: state.eligible, approval_required: state.approval_required, offers: state.offers, counters: state.counters, decision: state.decision, cancel_reason: state.cancel_reason, history: state.history });
  }
  const provider = viewer?.providerId;
  if (viewer?.role !== 'institution' || !state.institutions.includes(provider)) {
    return freeze({ ...base, you_are_invited: false, history: freeze(state.history.filter((e) => ROUND_EVENTS.includes(e.type)).map(roundOnly)) });
  }
  const history = state.history
    .filter((e) => e.provider_id === provider || ROUND_EVENTS.includes(e.type))
    .map((e) => (e.provider_id === provider ? own(e) : roundOnly(e)));
  return freeze({
    ...base,
    you_are_invited: true,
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

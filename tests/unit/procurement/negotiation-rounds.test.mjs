import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRound, publishRound, submitOffer, counterpropose, respondToCounter, openBafo, submitBafo,
  closeRound, decideRound, cancelRound, recordApproval, viewFor, effectiveState, canTransition, validateTerms, TRANSITIONS
} from '../../../lib/finance/negotiation-rounds.mjs';

const NOW = '2026-12-03T12:00:00Z';
const DEADLINE = '2026-12-10T18:00:00Z';
const AFTER = '2026-12-11T09:00:00Z';
let seq = 0;
const REQ = "user-solicitante";
const APR = "user-aprovador";
const DEC = "user-decisor";
const cmd = (label = 'c') => `${label}-${(seq += 1)}`;

const terms = (over = {}) => ({ offered_amount: 500000, interest_rate_month: 1.4, term_months: 24, fees_amount: 0, amortization: 'price', ...over });

function openRound({ institutions = ['bank-a', 'bank-b', 'bank-c'], approvalRequired = true, deadline = DEADLINE } = {}) {
  const created = createRound({ createdBy: REQ, id: 'r1', rfqId: 'rfq-1', rfqProduct: 'credit', rfqStatus: 'open', rfqRevision: 2, number: 1, deadline, institutions, approvalRequired, commandId: cmd('create'), now: NOW });
  assert.equal(created.ok, true, created.reason);
  const published = publishRound(created.state, { commandId: cmd('publish'), now: NOW });
  assert.equal(published.ok, true, published.reason);
  return published.state;
}
const offer = (state, providerId, over = {}, at = NOW) => submitOffer(state, { commandId: cmd('offer'), now: at, providerId, terms: terms(over), rfqRevision: 2 });

test('transições: tabela única, só a empresa avança a rodada; estados finais não têm saída', () => {
  assert.equal(canTransition('draft', 'open', 'company'), true);
  assert.equal(canTransition('draft', 'open', 'institution'), false, 'instituição não publica rodada');
  assert.equal(canTransition('open', 'bafo', 'institution'), false, 'instituição não abre BAFO');
  assert.equal(canTransition('closed', 'decided', 'company'), true);
  assert.equal(canTransition('closed', 'open', 'company'), false, 'não há reabertura por transição');
  assert.deepEqual(Object.keys(TRANSITIONS.decided), []);
  assert.deepEqual(Object.keys(TRANSITIONS.cancelled), []);
});

test('criação recusa prazo passado, instituições vazias e comando sem identificador', () => {
  assert.equal(createRound({ createdBy: REQ, id: 'x', rfqId: 'q', rfqProduct: 'credit', rfqStatus: 'open', rfqRevision: 1, number: 1, deadline: NOW, institutions: ['a'], commandId: 'k', now: NOW }).ok, false);
  assert.equal(createRound({ createdBy: REQ, id: 'x', rfqId: 'q', rfqProduct: 'credit', rfqStatus: 'open', rfqRevision: 1, number: 1, deadline: DEADLINE, institutions: [], commandId: 'k', now: NOW }).ok, false);
  assert.equal(createRound({ createdBy: REQ, id: 'x', rfqId: 'q', rfqProduct: 'credit', rfqStatus: 'open', rfqRevision: 1, number: 1, deadline: DEADLINE, institutions: ['a'], now: NOW }).ok, false);
});

test('associação à RFQ: a mesa só abre com a solicitação aberta, em coleta ou em comparação', () => {
  const base = { id: 'r9', rfqId: 'rfq-1', rfqProduct: 'credit', rfqRevision: 2, number: 1, deadline: DEADLINE, institutions: ['bank-a'], commandId: 'k', now: NOW };
  for (const status of ['open', 'collecting', 'comparing']) assert.equal(createRound({ createdBy: REQ, ...base, rfqStatus: status }).ok, true, status);
  for (const status of ['draft', 'decided', 'contracted', undefined]) {
    const refused = createRound({ createdBy: REQ, ...base, rfqStatus: status });
    assert.equal(refused.ok, false, String(status));
    assert.match(refused.reason, /a mesa só abre/);
  }
});

test('oferta só de instituição convidada, na revisão atual e em rodada aberta', () => {
  const state = openRound({ institutions: ['bank-a', 'bank-b'] });
  assert.match(offer(state, 'intruder').reason, /não convidada/);
  assert.match(submitOffer(state, { commandId: cmd(), now: NOW, providerId: 'bank-a', terms: terms(), rfqRevision: 1 }).reason, /revisão 2/);
  const bafoless = publishRound(createRound({ createdBy: REQ, id: 'r2', rfqId: 'q', rfqProduct: 'credit', rfqStatus: 'open', rfqRevision: 2, number: 1, deadline: DEADLINE, institutions: ['bank-a'], commandId: cmd(), now: NOW }).state, { commandId: cmd(), now: NOW });
  assert.equal(bafoless.ok, true);
});

test('versões: cada nova oferta da mesma instituição incrementa a versão e fica no histórico', () => {
  let state = openRound();
  state = offer(state, 'bank-a', { interest_rate_month: 1.5 }).state;
  const second = offer(state, 'bank-a', { interest_rate_month: 1.3 });
  assert.equal(second.ok, true);
  assert.deepEqual(second.state.offers.filter((o) => o.provider_id === 'bank-a').map((o) => o.version), [1, 2]);
});

test('prazo é autoritativo: após o vencimento a rodada se comporta como encerrada e registra o evento', () => {
  let state = openRound();
  assert.equal(effectiveState(state, AFTER), 'closed');
  const late = offer(state, 'bank-a', {}, AFTER);
  assert.equal(late.ok, false);
  assert.match(late.reason, /encerrada/);
  // Decisão após o vencimento passa pelo fechamento de sistema, que fica no histórico.
  state = offer(state, 'bank-a', {}).state;
  const approved = recordApproval(state, { actorId: APR, commandId: cmd('approve'), now: AFTER, providerId: 'bank-a', approvalId: 'ap-1', status: 'approved', policyMarker: 'pm-1' });
  assert.equal(approved.ok, true, approved.reason);
  const decided = decideRound(approved.state, { actorId: DEC, commandId: cmd('decide'), now: AFTER, providerId: 'bank-a', approvalId: 'ap-1', policyMarker: 'pm-1' });
  assert.equal(decided.ok, true, decided.reason);
  assert.ok(decided.state.history.some((e) => e.type === 'closed' && e.actor === 'system'));
});

test('publicar com prazo já vencido é recusado', () => {
  const created = createRound({ createdBy: REQ, id: 'r3', rfqId: 'q', rfqProduct: 'credit', rfqStatus: 'open', rfqRevision: 2, number: 1, deadline: '2026-12-03T13:00:00Z', institutions: ['bank-a'], commandId: cmd(), now: NOW });
  const result = publishRound(created.state, { commandId: cmd(), now: '2026-12-03T14:00:00Z' });
  assert.equal(result.ok, false);
  assert.match(result.reason, /prazo já venceu/);
});

test('contrapropostas são por instituição; uma nova substitui a aberta anterior; resposta vincula o counter', () => {
  let state = openRound();
  state = offer(state, 'bank-a', { interest_rate_month: 1.6 }).state;
  state = offer(state, 'bank-b', { interest_rate_month: 1.5 }).state;
  const same = counterpropose(state, { commandId: cmd(), now: NOW, providerId: 'bank-a', terms: terms({ interest_rate_month: 1.6 }) });
  assert.match(same.reason, /igual à última oferta/);
  const first = counterpropose(state, { commandId: cmd(), now: NOW, providerId: 'bank-a', terms: terms({ interest_rate_month: 1.2 }) });
  assert.equal(first.ok, true, first.reason);
  const second = counterpropose(first.state, { commandId: cmd(), now: NOW, providerId: 'bank-a', terms: terms({ interest_rate_month: 1.1 }) });
  assert.equal(second.ok, true);
  assert.equal(second.state.counters.find((c) => c.id === 'bank-a#1').status, 'superseded');
  // Resposta à contraproposta substituída é recusada.
  const stale = respondToCounter(second.state, { commandId: cmd(), now: NOW, providerId: 'bank-a', counterId: 'bank-a#1', terms: terms({ interest_rate_month: 1.2 }), rfqRevision: 2 });
  assert.match(stale.reason, /não encontrada|substituída/);
  const answered = respondToCounter(second.state, { commandId: cmd(), now: NOW, providerId: 'bank-a', counterId: 'bank-a#2', terms: terms({ interest_rate_month: 1.25 }), rfqRevision: 2 });
  assert.equal(answered.ok, true, answered.reason);
  assert.equal(answered.state.counters.find((c) => c.id === 'bank-a#2').status, 'answered');
  assert.equal(answered.state.offers.at(-1).counter_id, 'bank-a#2');
  assert.equal(answered.state.offers.at(-1).kind, 'counter_response');
  // Não se responde duas vezes à mesma contraproposta.
  const twice = respondToCounter(answered.state, { commandId: cmd(), now: NOW, providerId: 'bank-a', counterId: 'bank-a#2', terms: terms({ interest_rate_month: 1.3 }), rfqRevision: 2 });
  assert.equal(twice.ok, false);
});

test('isolamento: a instituição não vê ofertas, contrapropostas nem eventos de terceiros', () => {
  let state = openRound();
  state = offer(state, 'bank-a', { interest_rate_month: 1.5, fees_amount: 777 }).state;
  state = offer(state, 'bank-b', { interest_rate_month: 1.7, fees_amount: 999 }).state;
  state = counterpropose(state, { commandId: cmd(), now: NOW, providerId: 'bank-b', terms: terms({ interest_rate_month: 1.6, fees_amount: 999 }) }).state;
  const view = viewFor(state, { role: 'institution', providerId: 'bank-a' }, NOW);
  const json = JSON.stringify(view);
  assert.equal(json.includes('bank-b'), false, 'id de outra instituição');
  assert.equal(json.includes('999'), false, 'condição de outra instituição');
  assert.equal(view.your_offers.length, 1);
  assert.equal(view.your_counters.length, 0);
  assert.equal(view.history.some((e) => e.provider_id === 'bank-b'), false);
  // A empresa vê tudo.
  const company = viewFor(state, { role: 'company' }, NOW);
  assert.equal(company.offers.length, 2);
  assert.equal(company.counters.length, 1);
});

test('isolamento: instituição fora da rodada recebe só estado e prazo', () => {
  const state = openRound({ institutions: ['bank-a', 'bank-b'] });
  const outsider = viewFor(state, { role: 'institution', providerId: 'stranger' }, NOW);
  assert.deepEqual(outsider, { visible: false }, 'instituição fora da rodada não recebe nenhum campo');
  assert.equal(JSON.stringify(outsider).includes('bank-a'), false);
});

test('histórico é imutável: eventos congelados e só se acrescentam', () => {
  let state = openRound();
  const before = state.history;
  state = offer(state, 'bank-a').state;
  state = counterpropose(state, { commandId: cmd(), now: NOW, providerId: 'bank-a', terms: terms({ interest_rate_month: 1.2 }) }).state;
  assert.equal(state.history.length, before.length + 2);
  assert.deepEqual(state.history.slice(0, before.length), before);
  assert.equal(Object.isFrozen(state.history[0]), true);
  assert.throws(() => { state.history[0].type = 'tampered'; }, TypeError);
});

test('idempotência: mesmo comando repetido não gera novo evento', () => {
  const state = openRound();
  const id = cmd('dup');
  const first = submitOffer(state, { commandId: id, now: NOW, providerId: 'bank-a', terms: terms(), rfqRevision: 2 });
  const replay = submitOffer(first.state, { commandId: id, now: NOW, providerId: 'bank-a', terms: terms(), rfqRevision: 2 });
  assert.equal(replay.ok, true);
  assert.equal(replay.replayed, true);
  assert.equal(replay.state.history.length, first.state.history.length);
  assert.equal(replay.state.offers.length, 1);
});

test('comando sem identificador é recusado', () => {
  const state = openRound();
  assert.equal(submitOffer(state, { now: NOW, providerId: 'bank-a', terms: terms(), rfqRevision: 2 }).ok, false);
});

test('BAFO: exige duas instituições com oferta; só elegíveis enviam; uma oferta final cada', () => {
  let state = openRound();
  state = offer(state, 'bank-a').state;
  assert.match(openBafo(state, { commandId: cmd(), now: NOW }).reason, /ao menos duas/);
  state = offer(state, 'bank-b', { interest_rate_month: 1.5 }).state;
  const bafo = openBafo(state, { commandId: cmd(), now: NOW });
  assert.equal(bafo.ok, true, bafo.reason);
  assert.deepEqual([...bafo.state.eligible], ['bank-a', 'bank-b']);
  assert.match(submitBafo(bafo.state, { commandId: cmd(), now: NOW, providerId: 'bank-c', terms: terms(), rfqRevision: 2 }).reason, /não elegível|não convidada/);
  const final = submitBafo(bafo.state, { commandId: cmd(), now: NOW, providerId: 'bank-a', terms: terms({ interest_rate_month: 1.2 }), rfqRevision: 2 });
  assert.equal(final.ok, true, final.reason);
  assert.match(submitBafo(final.state, { commandId: cmd(), now: NOW, providerId: 'bank-a', terms: terms({ interest_rate_month: 1.1 }), rfqRevision: 2 }).reason, /única/);
});

test('BAFO: oferta final que piora custo, valor ou condição fixa é recusada', () => {
  let state = openRound();
  state = offer(state, 'bank-a', { interest_rate_month: 1.4, fees_amount: 100, offered_amount: 500000 }).state;
  state = offer(state, 'bank-b').state;
  state = openBafo(state, { commandId: cmd(), now: NOW }).state;
  const raisedRate = submitBafo(state, { commandId: cmd(), now: NOW, providerId: 'bank-a', terms: terms({ interest_rate_month: 1.5, fees_amount: 100 }), rfqRevision: 2 });
  assert.match(raisedRate.reason, /interest_rate_month/);
  const raisedFee = submitBafo(state, { commandId: cmd(), now: NOW, providerId: 'bank-a', terms: terms({ interest_rate_month: 1.4, fees_amount: 150 }), rfqRevision: 2 });
  assert.match(raisedFee.reason, /fees_amount/);
  const smaller = submitBafo(state, { commandId: cmd(), now: NOW, providerId: 'bank-a', terms: terms({ offered_amount: 400000, interest_rate_month: 1.3 }), rfqRevision: 2 });
  assert.match(smaller.reason, /offered_amount/);
  const changedTerm = submitBafo(state, { commandId: cmd(), now: NOW, providerId: 'bank-a', terms: terms({ term_months: 36, interest_rate_month: 1.3 }), rfqRevision: 2 });
  assert.match(changedTerm.reason, /term_months \(condição fixa\)/);
  const better = submitBafo(state, { commandId: cmd(), now: NOW, providerId: 'bank-a', terms: terms({ interest_rate_month: 1.3, fees_amount: 50 }), rfqRevision: 2 });
  assert.equal(better.ok, true, better.reason);
});

test('decisão: só rodada encerrada; aponta instituição com oferta; exige aprovação quando a política exige', () => {
  let state = openRound();
  state = offer(state, 'bank-a').state;
  assert.match(decideRound(state, { actorId: DEC, commandId: cmd(), now: NOW, providerId: 'bank-a', approvalId: 'ap', policyMarker: 'pm-1' }).reason, /encerrada/);
  state = closeRound(state, { commandId: cmd(), now: NOW }).state;
  assert.match(decideRound(state, { actorId: DEC, commandId: cmd(), now: NOW, providerId: 'bank-c', approvalId: 'ap', policyMarker: 'pm-1' }).reason, /com oferta/);
  assert.match(decideRound(state, { actorId: DEC, commandId: cmd(), now: NOW, providerId: 'bank-a', policyMarker: 'pm-1' }).reason, /aprovação/);
  const approved = recordApproval(state, { actorId: APR, commandId: cmd(), now: NOW, providerId: 'bank-a', approvalId: 'ap-9', status: 'approved', policyMarker: 'pm-1' });
  assert.equal(approved.ok, true, approved.reason);
  const decided = decideRound(approved.state, { actorId: DEC, commandId: cmd(), now: NOW, providerId: 'bank-a', approvalId: 'ap-9', policyMarker: 'pm-1' });
  assert.equal(decided.ok, true, decided.reason);
  assert.equal(decided.state.decision.provider_id, 'bank-a');
  assert.equal(decided.state.decision.approval_id, 'ap-9');
});

test('decisão sem aprovação exigida pela política dispensa approvalId; nada é escolhido automaticamente', () => {
  let state = openRound({ approvalRequired: false });
  state = offer(state, 'bank-a', { interest_rate_month: 1.1 }).state;
  state = offer(state, 'bank-b', { interest_rate_month: 1.0 }).state;
  state = closeRound(state, { commandId: cmd(), now: NOW }).state;
  assert.equal(state.decision, null, 'domínio não escolhe a melhor oferta');
  const decided = decideRound(state, { actorId: DEC, commandId: cmd(), now: NOW, providerId: 'bank-a' });
  assert.equal(decided.ok, true, decided.reason);
  assert.equal(decided.state.decision.provider_id, 'bank-a', 'a escolha é a da empresa, não a de menor taxa');
});

test('cancelamento exige motivo; rodada cancelada e decidida não recebem comandos', () => {
  const state = openRound();
  assert.equal(cancelRound(state, { commandId: cmd(), now: NOW, reason: '   ' }).ok, false);
  const cancelled = cancelRound(state, { commandId: cmd(), now: NOW, reason: 'Demanda alterada pela empresa' });
  assert.equal(cancelled.ok, true, cancelled.reason);
  assert.match(offer(cancelled.state, 'bank-a').reason, /cancelada/);
  assert.equal(cancelRound(cancelled.state, { commandId: cmd(), now: NOW, reason: 'outra' }).ok, false);
});

test('termos: campo desconhecido, taxa negativa, prazo fora de 1–600 e condição ausente são recusados', () => {
  assert.match(validateTerms({ ...terms(), cet_year: 19 }).reason, /não reconhecido/);
  assert.equal(validateTerms(terms({ interest_rate_month: -1 })).ok, false);
  assert.equal(validateTerms(terms({ term_months: 0 })).ok, false);
  assert.equal(validateTerms(terms({ term_months: 601 })).ok, false);
  const { offered_amount: _omit, ...missing } = terms();
  assert.match(validateTerms(missing).reason, /offered_amount/);
  assert.equal(validateTerms(terms()).ok, true);
});

test('revisão da solicitação: resposta sobre outra revisão é recusada e não altera a rodada', () => {
  const state = openRound();
  const result = submitOffer(state, { commandId: cmd(), now: NOW, providerId: 'bank-a', terms: terms(), rfqRevision: 1 });
  assert.equal(result.ok, false);
  assert.equal(result.state, state, 'estado original devolvido sem mudança');
});

// ---- revisão de segurança e consistência (ARA-36) -------------------------

test('BAFO não pode omitir condição declarada para parecer melhor: toda oferta declara todas as condições', () => {
  let state = openRound({ institutions: ['bank-a', 'bank-b'] });
  state = offer(state, 'bank-a', { fees_amount: 500 }).state;
  state = offer(state, 'bank-b', { interest_rate_month: 1.3 }).state;
  state = openBafo(state, { commandId: cmd(), now: NOW }).state;
  const { fees_amount: _omitted, ...withoutFees } = terms({ interest_rate_month: 1.0 });
  const omitted = submitBafo(state, { commandId: cmd(), now: NOW, providerId: 'bank-a', terms: withoutFees, rfqRevision: 2 });
  assert.equal(omitted.ok, false);
  assert.match(omitted.reason, /fees_amount/);
  const worseFee = submitBafo(state, { commandId: cmd(), now: NOW, providerId: 'bank-a', terms: terms({ interest_rate_month: 1.0, fees_amount: 900 }), rfqRevision: 2 });
  assert.equal(worseFee.ok, false, 'taxa menor com tarifa maior é piora');
  assert.match(worseFee.reason, /fees_amount/);
});

test('idempotência presa ao conteúdo e ao ator: mesmo id com outro payload ou outro ator é recusado', () => {
  let state = openRound();
  const id = cmd('shared');
  const first = submitOffer(state, { commandId: id, now: NOW, providerId: 'bank-a', terms: terms(), rfqRevision: 2 });
  assert.equal(first.ok, true);
  const replay = submitOffer(first.state, { commandId: id, now: NOW, providerId: 'bank-a', terms: terms(), rfqRevision: 2 });
  assert.equal(replay.replayed, true);
  assert.equal(replay.state.version, first.state.version, 'repetição idêntica não muda a versão');
  const otherPayload = submitOffer(first.state, { commandId: id, now: NOW, providerId: 'bank-a', terms: terms({ interest_rate_month: 1.1 }), rfqRevision: 2 });
  assert.equal(otherPayload.ok, false);
  assert.match(otherPayload.reason, /outro conteúdo ou outro ator/);
  const otherActor = counterpropose(first.state, { commandId: id, now: NOW, providerId: 'bank-a', terms: terms({ interest_rate_month: 1.1 }) });
  assert.equal(otherActor.ok, false, 'mesmo id por ator diferente é recusado');
  assert.equal(first.state.history.length, replay.state.history.length, 'nenhum evento extra');
});

test('controle de concorrência: comando com versão esperada antiga é recusado sem efeito', () => {
  const state = openRound();
  const fresh = offer(state, 'bank-a', {}).state;
  const stale = submitOffer(fresh, { commandId: cmd(), now: NOW, expectedVersion: state.version, providerId: 'bank-b', terms: terms(), rfqRevision: 2 });
  assert.equal(stale.ok, false);
  assert.match(stale.reason, /mudou desde a leitura/);
  const current = submitOffer(fresh, { commandId: cmd(), now: NOW, expectedVersion: fresh.version, providerId: 'bank-b', terms: terms(), rfqRevision: 2 });
  assert.equal(current.ok, true, current.reason);
});

test('aprovação vale só para a versão exata da oferta, a revisão e a política vigente', () => {
  let state = openRound({ institutions: ['bank-a', 'bank-b'] });
  state = offer(state, 'bank-a', {}).state;
  state = offer(state, 'bank-b', {}).state;
  state = closeRound(state, { commandId: cmd(), now: NOW }).state;
  const approved = recordApproval(state, { actorId: APR, commandId: cmd(), now: NOW, providerId: 'bank-a', approvalId: 'ap-v1', status: 'approved', policyMarker: 'pm-1' });
  assert.equal(approved.ok, true);
  const rejected = recordApproval(state, { actorId: APR, commandId: cmd(), now: NOW, providerId: 'bank-b', approvalId: 'ap-rej', status: 'rejected', policyMarker: 'pm-1' });
  assert.equal(rejected.ok, true);
  const rejectedDecision = decideRound(rejected.state, { actorId: DEC, commandId: cmd(), now: NOW, providerId: 'bank-b', approvalId: 'ap-rej', policyMarker: 'pm-1' });
  assert.match(rejectedDecision.reason, /não está aprovada/);
  const otherPolicy = decideRound(approved.state, { actorId: DEC, commandId: cmd(), now: NOW, providerId: 'bank-a', approvalId: 'ap-v1', policyMarker: 'pm-2' });
  assert.match(otherPolicy.reason, /outra política/);
  const otherInstitution = decideRound(approved.state, { actorId: DEC, commandId: cmd(), now: NOW, providerId: 'bank-b', approvalId: 'ap-v1', policyMarker: 'pm-1' });
  assert.match(otherInstitution.reason, /não corresponde/);
  const duplicate = recordApproval(approved.state, { actorId: APR, commandId: cmd(), now: NOW, providerId: 'bank-a', approvalId: 'ap-v1', status: 'approved', policyMarker: 'pm-1' });
  assert.match(duplicate.reason, /já registrada/);
  const exact = decideRound(approved.state, { actorId: DEC, commandId: cmd(), now: NOW, providerId: 'bank-a', approvalId: 'ap-v1', policyMarker: 'pm-1' });
  assert.equal(exact.ok, true, exact.reason);
});

test('aprovação exigida pela política vigente vale mesmo se a rodada foi criada sem exigência', () => {
  let state = openRound({ approvalRequired: false });
  state = offer(state, 'bank-a', {}).state;
  state = closeRound(state, { commandId: cmd(), now: NOW }).state;
  const blocked = decideRound(state, { actorId: DEC, commandId: cmd(), now: NOW, providerId: 'bank-a', policyRequired: true, policyMarker: 'pm-1' });
  assert.match(blocked.reason, /aprovação/);
});

test('escopo: só crédito, só condições suportadas e tipos numéricos exatos', () => {
  const base = { id: 'r7', rfqId: 'q', rfqRevision: 1, rfqStatus: 'open', number: 1, deadline: DEADLINE, institutions: ['bank-a'], commandId: cmd(), now: NOW };
  assert.match(createRound({ createdBy: REQ, ...base, rfqProduct: 'acquiring' }).reason, /apenas para solicitações de crédito/);
  assert.match(validateTerms(terms({ grace_months: 3 })).reason, /fora do escopo/);
  assert.match(validateTerms(terms({ index: 'cdi' })).reason, /fora do escopo/);
  assert.equal(validateTerms(terms({ amortization: 'annuity' })).ok, false);
  assert.equal(validateTerms(terms({ offered_amount: 1000.555 })).ok, false, 'mais de 2 casas decimais é recusado');
  assert.equal(validateTerms(terms({ offered_amount: '1000' })).ok, false, 'valor como texto é recusado');
  assert.equal(validateTerms(terms({ amortization: 'SAC' })).value.amortization, 'sac', 'normaliza caixa');
});

test('visibilidade: rascunho é invisível para instituições, inclusive convidadas; empresa vê tudo', () => {
  const created = createRound({ createdBy: REQ, id: 'r8', rfqId: 'q', rfqProduct: 'credit', rfqStatus: 'open', rfqRevision: 2, number: 1, deadline: DEADLINE, institutions: ['bank-a'], commandId: cmd(), now: NOW });
  assert.deepEqual(viewFor(created.state, { role: 'institution', providerId: 'bank-a' }, NOW), { visible: false });
  assert.equal(viewFor(created.state, { role: 'company' }, NOW).visible, true);
});

test('repetir um comando já aplicado não altera o histórico nem a versão', () => {
  const state = openRound();
  const id = cmd('dup');
  const once = closeRound(state, { commandId: id, now: NOW });
  const twice = closeRound(once.state, { commandId: id, now: NOW });
  assert.equal(twice.replayed, true);
  assert.equal(twice.state.history.length, once.state.history.length);
});

test('aprovação é controle interno da empresa: não aparece no histórico da instituição', () => {
  let state = openRound();
  state = offer(state, 'bank-a', {}).state;
  state = closeRound(state, { commandId: cmd(), now: NOW }).state;
  state = recordApproval(state, { actorId: APR, commandId: cmd(), now: NOW, providerId: 'bank-a', approvalId: 'ap-x', status: 'approved', policyMarker: 'pm-1' }).state;
  const view = viewFor(state, { role: 'institution', providerId: 'bank-a' }, NOW);
  assert.equal(view.history.some((e) => e.type === 'approval_recorded'), false);
  assert.equal(JSON.stringify(view).includes('ap-x'), false);
  assert.equal(viewFor(state, { role: 'company' }, NOW).approvals.length, 1);
});

test('segregação de funções: solicitante, aprovador e decisor são pessoas distintas quando há aprovação (ARA-40)', () => {
  const offered = offer(openRound(), 'bank-a', {}, NOW).state;
  // Solicitante não aprova a própria rodada.
  const selfApproval = recordApproval(offered, { actorId: REQ, commandId: cmd('self'), now: AFTER, providerId: 'bank-a', approvalId: 'ap-self', status: 'approved', policyMarker: 'pm-1' });
  assert.equal(selfApproval.ok, false);
  assert.match(selfApproval.reason, /solicitante não aprova/);
  const approved = recordApproval(offered, { actorId: APR, commandId: cmd('approve'), now: AFTER, providerId: 'bank-a', approvalId: 'ap-1', status: 'approved', policyMarker: 'pm-1' });
  assert.equal(approved.ok, true, approved.reason);
  // Aprovador não decide a rodada que aprovou; solicitante não decide rodada que exige aprovação.
  const approverDecides = decideRound(approved.state, { actorId: APR, commandId: cmd('d-apr'), now: AFTER, providerId: 'bank-a', approvalId: 'ap-1', policyMarker: 'pm-1' });
  assert.equal(approverDecides.ok, false);
  assert.match(approverDecides.reason, /aprovador não decide/);
  const requesterDecides = decideRound(approved.state, { actorId: REQ, commandId: cmd('d-req'), now: AFTER, providerId: 'bank-a', approvalId: 'ap-1', policyMarker: 'pm-1' });
  assert.equal(requesterDecides.ok, false);
  assert.match(requesterDecides.reason, /solicitante não decide/);
  // Decisor distinto, com a aprovação que confere, decide.
  const decided = decideRound(approved.state, { actorId: DEC, commandId: cmd('d-dec'), now: AFTER, providerId: 'bank-a', approvalId: 'ap-1', policyMarker: 'pm-1' });
  assert.equal(decided.ok, true, decided.reason);
  assert.equal(decided.state.state, 'decided');
  assert.equal(decided.state.approvals[0].approved_by, APR);
});

test('segregação: sem exigência de aprovação, o caminho atual permanece (solicitante decide sem aprovação)', () => {
  const offered = offer(openRound({ approvalRequired: false }), 'bank-a', {}, NOW).state;
  const decided = decideRound(offered, { actorId: REQ, commandId: cmd('d-noapr'), now: AFTER, providerId: 'bank-a', policyMarker: 'pm-1' });
  assert.equal(decided.ok, true, decided.reason);
  assert.equal(decided.state.decision.approval_id, null);
});

test('segregação: criação sem solicitante identificado e ações sem ator são recusadas', () => {
  const orphan = createRound({ id: 'r-orphan', rfqId: 'rfq-1', rfqProduct: 'credit', rfqStatus: 'open', rfqRevision: 2, number: 1, deadline: DEADLINE, institutions: ['bank-a'], commandId: cmd('o'), now: NOW });
  assert.equal(orphan.ok, false);
  assert.match(orphan.reason, /solicitante/);
  const offered = offer(openRound(), 'bank-a', {}, NOW).state;
  assert.equal(recordApproval(offered, { commandId: cmd('no-actor'), now: AFTER, providerId: 'bank-a', approvalId: 'ap-x', status: 'approved', policyMarker: 'pm-1' }).ok, false);
  assert.equal(decideRound(offered, { commandId: cmd('no-actor-d'), now: AFTER, providerId: 'bank-a', policyMarker: 'pm-1' }).ok, false);
});

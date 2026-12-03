import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRound, publishRound, submitOffer, counterpropose, respondToCounter, openBafo, submitBafo,
  closeRound, decideRound, cancelRound, viewFor, effectiveState, canTransition, validateTerms, TRANSITIONS
} from '../../../lib/finance/negotiation-rounds.mjs';

const NOW = '2026-12-03T12:00:00Z';
const DEADLINE = '2026-12-10T18:00:00Z';
const AFTER = '2026-12-11T09:00:00Z';
let seq = 0;
const cmd = (label = 'c') => `${label}-${(seq += 1)}`;

const terms = (over = {}) => ({ offered_amount: 500000, interest_rate_month: 1.4, term_months: 24, fees_amount: 0, amortization: 'price', grace_months: 0, index: 'pre', ...over });

function openRound({ institutions = ['bank-a', 'bank-b', 'bank-c'], approvalRequired = true, deadline = DEADLINE } = {}) {
  const created = createRound({ id: 'r1', rfqId: 'rfq-1', rfqStatus: 'open', rfqRevision: 2, number: 1, deadline, institutions, approvalRequired, commandId: cmd('create'), now: NOW });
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
  assert.equal(createRound({ id: 'x', rfqId: 'q', rfqStatus: 'open', rfqRevision: 1, number: 1, deadline: NOW, institutions: ['a'], commandId: 'k', now: NOW }).ok, false);
  assert.equal(createRound({ id: 'x', rfqId: 'q', rfqStatus: 'open', rfqRevision: 1, number: 1, deadline: DEADLINE, institutions: [], commandId: 'k', now: NOW }).ok, false);
  assert.equal(createRound({ id: 'x', rfqId: 'q', rfqStatus: 'open', rfqRevision: 1, number: 1, deadline: DEADLINE, institutions: ['a'], now: NOW }).ok, false);
});

test('associação à RFQ: a mesa só abre com a solicitação aberta, em coleta ou em comparação', () => {
  const base = { id: 'r9', rfqId: 'rfq-1', rfqRevision: 2, number: 1, deadline: DEADLINE, institutions: ['bank-a'], commandId: 'k', now: NOW };
  for (const status of ['open', 'collecting', 'comparing']) assert.equal(createRound({ ...base, rfqStatus: status }).ok, true, status);
  for (const status of ['draft', 'decided', 'contracted', undefined]) {
    const refused = createRound({ ...base, rfqStatus: status });
    assert.equal(refused.ok, false, String(status));
    assert.match(refused.reason, /a mesa só abre/);
  }
});

test('oferta só de instituição convidada, na revisão atual e em rodada aberta', () => {
  const state = openRound({ institutions: ['bank-a', 'bank-b'] });
  assert.match(offer(state, 'intruder').reason, /não convidada/);
  assert.match(submitOffer(state, { commandId: cmd(), now: NOW, providerId: 'bank-a', terms: terms(), rfqRevision: 1 }).reason, /revisão 2/);
  const bafoless = publishRound(createRound({ id: 'r2', rfqId: 'q', rfqStatus: 'open', rfqRevision: 2, number: 1, deadline: DEADLINE, institutions: ['bank-a'], commandId: cmd(), now: NOW }).state, { commandId: cmd(), now: NOW });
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
  const decided = decideRound(state, { commandId: cmd('decide'), now: AFTER, providerId: 'bank-a', approvalId: 'ap-1' });
  assert.equal(decided.ok, true, decided.reason);
  assert.ok(decided.state.history.some((e) => e.type === 'closed' && e.actor === 'system'));
});

test('publicar com prazo já vencido é recusado', () => {
  const created = createRound({ id: 'r3', rfqId: 'q', rfqStatus: 'open', rfqRevision: 2, number: 1, deadline: '2026-12-03T13:00:00Z', institutions: ['bank-a'], commandId: cmd(), now: NOW });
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
  assert.equal(outsider.you_are_invited, false);
  assert.equal('your_offers' in outsider, false);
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
  assert.match(decideRound(state, { commandId: cmd(), now: NOW, providerId: 'bank-a', approvalId: 'ap' }).reason, /encerrada/);
  state = closeRound(state, { commandId: cmd(), now: NOW }).state;
  assert.match(decideRound(state, { commandId: cmd(), now: NOW, providerId: 'bank-c', approvalId: 'ap' }).reason, /com oferta/);
  assert.match(decideRound(state, { commandId: cmd(), now: NOW, providerId: 'bank-a' }).reason, /aprovação/);
  const decided = decideRound(state, { commandId: cmd(), now: NOW, providerId: 'bank-a', approvalId: 'ap-9' });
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
  const decided = decideRound(state, { commandId: cmd(), now: NOW, providerId: 'bank-a' });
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

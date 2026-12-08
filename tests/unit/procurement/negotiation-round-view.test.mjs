import test from 'node:test';
import assert from 'node:assert/strict';
import { comparisonRows, companyActions, decisionRows, institutionAction, ballFor, historyRows, stateText, latestOffers, institutionName } from '../../../lib/finance/negotiation-round-view.mjs';

const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000b1';
const TERMS = { offered_amount: 500000, interest_rate_month: 1.4, fees_amount: 0, term_months: 24, amortization: 'price' };
const NAMES = { [A]: 'Banco Alfa', [B]: 'Banco Beta' };

function round(patch = {}) {
  return { id: 'r1', rfq_revision: 2, state: 'open', institutions: [B, A], offers: [], counters: [], history: [], ...patch };
}

test('estados têm rótulo em português e nenhum enum cru', () => {
  for (const state of ['draft', 'open', 'bafo', 'closed', 'decided', 'cancelled']) {
    assert.match(stateText(state), /[A-Za-zÀ-ú]/);
    assert.doesNotMatch(stateText(state), /_/);
  }
  assert.equal(stateText('weird'), 'Estado não reconhecido');
});

test('empresa: publicar só com instituição selecionada; BAFO e encerrar só na fase certa', () => {
  const empty = companyActions(round({ state: 'draft', institutions: [] }));
  assert.equal(empty.find((a) => a.id === 'publish').enabled, false);
  assert.ok(empty.find((a) => a.id === 'publish').reason);

  const open = companyActions(round({ state: 'open' })).map((a) => a.id);
  assert.deepEqual(open.sort(), ['bafo_open', 'cancel', 'close']);

  const bafo = companyActions(round({ state: 'bafo' })).map((a) => a.id);
  assert.ok(!bafo.includes('bafo_open'));
  assert.ok(bafo.includes('close'));
});

test('empresa: rodada encerrada oferece "Preparar decisão" uma única vez; a decisão é por instituição', () => {
  const before = companyActions(round({ state: 'closed' }));
  assert.equal(before.find((a) => a.id === 'link_proposals').enabled, true);
  assert.equal(before.some((a) => a.id === 'approval' || a.id === 'decide'), false, 'aprovação e decisão não são ações da rodada');
  const linked = companyActions(round({ state: 'closed' }), { decisionState: { linked: true } });
  assert.equal(linked.find((a) => a.id === 'link_proposals').enabled, false);
  assert.ok(linked.find((a) => a.id === 'link_proposals').reason);
});

test('decisão: linhas por instituição, só decide com proposta vigente e aprovação concedida, sem ranking', () => {
  const state = (patch = {}, providerPatch = {}) => ({ visible: true, linked: true, approval_required: true, decision: null,
    providers: [
      { provider_id: B, offer_version: 2, proposal_current: true, approval: { status: 'approved', stale: false }, ...providerPatch },
      { provider_id: A, offer_version: 1, proposal_current: true, approval: null }
    ], ...patch });
  const rows = decisionRows(state(), NAMES);
  assert.deepEqual(rows.map((r) => r.name), ['Banco Alfa', 'Banco Beta']);
  assert.equal(rows.find((r) => r.providerId === B).canDecide, true);
  assert.equal(rows.find((r) => r.providerId === A).canDecide, false);
  assert.match(rows.find((r) => r.providerId === A).reason, /aprovação/i);
  // Aprovação desatualizada e proposta que mudou depois da rodada não decidem.
  assert.equal(decisionRows(state({}, { approval: { status: 'approved', stale: true } }), NAMES).find((r) => r.providerId === B).canDecide, false);
  assert.equal(decisionRows(state({}, { proposal_current: false }), NAMES).find((r) => r.providerId === B).canDecide, false);
  // Sem exigência de aprovação, decide direto; com decisão já registrada, ninguém decide.
  assert.equal(decisionRows(state({ approval_required: false }), NAMES).find((r) => r.providerId === A).canDecide, true);
  assert.equal(decisionRows(state({ decision: { decision_id: 'x' } }), NAMES).some((r) => r.canDecide), false);
  for (const row of rows) { assert.doesNotMatch(row.name, /[0-9a-f]{8}-[0-9a-f]{4}/i); assert.equal('rank' in row || 'score' in row, false); }
  // Estado não preparado ou invisível não gera linhas.
  assert.deepEqual(decisionRows({ visible: true, linked: false, providers: [] }, NAMES), []);
  assert.deepEqual(decisionRows({ visible: false }, NAMES), []);
});

test('estados finais não oferecem ação', () => {
  assert.deepEqual(companyActions(round({ state: 'decided' })), []);
  assert.deepEqual(companyActions(round({ state: 'cancelled' })), []);
});

test('comparação: uma linha por instituição, nome sem UUID, ordem alfabética, sem ranking', () => {
  const rows = comparisonRows(round({
    offers: [{ provider_id: A, version: 1, kind: 'offer', terms: TERMS, rfq_revision: 2 }],
    institutions: [B, A]
  }), NAMES);
  assert.deepEqual(rows.map((r) => r.name), ['Banco Alfa', 'Banco Beta']);
  const beta = rows.find((r) => r.providerId === B);
  assert.equal(beta.hasOffer, false);
  assert.equal(beta.offered_amount, null);
  for (const row of rows) assert.doesNotMatch(row.name, /[0-9a-f]{8}-[0-9a-f]{4}/i);
  // Nenhum campo de "melhor" ou "score": a comparação é só leitura lado a lado.
  assert.equal(rows.some((r) => 'rank' in r || 'score' in r || 'winner' in r), false);
});

test('comparação: usa a oferta de maior versão e marca oferta de outra revisão como desatualizada', () => {
  const r = round({ offers: [
    { provider_id: A, version: 1, kind: 'offer', terms: { ...TERMS, offered_amount: 100 }, rfq_revision: 1 },
    { provider_id: A, version: 2, kind: 'counter_response', terms: { ...TERMS, offered_amount: 200 }, rfq_revision: 1 }
  ] });
  const row = comparisonRows(r, NAMES).find((x) => x.providerId === A);
  assert.equal(row.offered_amount, 200);
  assert.equal(row.version, 2);
  assert.equal(row.stale, true);
  assert.equal(latestOffers(r).get(A).version, 2);
});

test('comparação: condição ausente aparece como faltante, nunca como zero', () => {
  const partial = { ...TERMS, fees_amount: undefined };
  const row = comparisonRows(round({ offers: [{ provider_id: A, version: 1, kind: 'offer', terms: partial, rfq_revision: 2 }] }), NAMES).find((x) => x.providerId === A);
  assert.deepEqual(row.missing, ['fees_amount']);
  assert.equal(row.fees_amount, null);
});

test('instituição: ação conforme estado, contraproposta aberta e elegibilidade do BAFO', () => {
  assert.equal(institutionAction(round({ state: 'open', your_offers: [], your_counters: [] }), A).kind, 'offer');
  assert.equal(institutionAction(round({ state: 'open', your_offers: [{ version: 1 }], your_counters: [] }), A).kind, 'waiting_company');
  const countered = round({ state: 'open', your_offers: [{ version: 1 }], your_counters: [{ id: 'c1#1', number: 1, status: 'open' }] });
  assert.equal(institutionAction(countered, A).kind, 'respond_counter');
  assert.equal(institutionAction(round({ state: 'bafo', you_are_eligible_for_bafo: true }), A).kind, 'bafo_offer');
  assert.equal(institutionAction(round({ state: 'bafo', you_are_eligible_for_bafo: false }), A).kind, 'not_eligible');
  assert.equal(institutionAction(round({ state: 'closed' }), A).kind, 'none');
});

test('de quem é a vez: contraproposta aberta é da instituição; proposta recebida é da empresa', () => {
  const r = round({ offers: [{ provider_id: A, version: 1, kind: 'offer', terms: TERMS, rfq_revision: 2 }],
    counters: [{ id: 'x#1', provider_id: B, number: 1, status: 'open', terms: TERMS }] });
  assert.equal(ballFor(r, A), 'company');
  assert.equal(ballFor(r, B), 'institution');
  assert.equal(ballFor(round({ state: 'closed' }), A), 'none');
});

test('histórico: textos em português, sem payload técnico nem command_id', () => {
  const rows = historyRows(round({ history: [
    { seq: 1, type: 'offer_submitted', at: '2026-12-01T10:00:00Z', provider_id: A, command_id: 'secret-cmd', terms: TERMS },
    { seq: 2, type: 'closed', at: '2026-12-02T10:00:00Z' }
  ] }), NAMES);
  assert.equal(rows[0].text, 'Proposta enviada');
  assert.equal(rows[0].who, 'Banco Alfa');
  assert.equal(rows[1].who, null);
  assert.equal(JSON.stringify(rows).includes('secret-cmd'), false);
  assert.equal(JSON.stringify(rows).includes(A), false);
});

test('nome de instituição sem convite conhecido usa rótulo neutro, nunca o id', () => {
  assert.equal(institutionName(A, {}, 0), 'Instituição 1');
  assert.equal(institutionName(A, {}), 'Instituição');
  assert.equal(institutionName(A, {}, 0).includes(A), false);
});

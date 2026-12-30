import test from 'node:test';
import assert from 'node:assert/strict';
import { proposalRate, proposalRateText, rateFieldIdle } from '../../../lib/finance/proposal-rate.mjs';
import { proposalTermsText } from '../../../lib/finance/proposal-cashflow.mjs';
import { blankConditions, buildComparison } from '../../../lib/finance/comparison.mjs';
import { commonCreditScenarios } from '../../../lib/finance/credit-scenario.mjs';
import { missingComparable } from '../../../lib/finance/negotiation-board.mjs';
import { requestedProposal } from '../../../lib/finance/approval-turn.mjs';
import { proposalFields } from '../../../lib/finance/product-fields.mjs';

const CDI = { index: 'cdi', index_spread: 3.2 };

test('a taxa sai como a instituição declarou: prefixada ao mês ou índice mais spread', () => {
  assert.equal(proposalRate({ index: 'pre', interest_rate_month: 1.45 }), '1,45% a.m.');
  assert.equal(proposalRate({ interest_rate_month: '1.4' }), '1,4% a.m.');
  assert.equal(proposalRate(CDI), 'CDI + 3,2% a.a.');
  assert.equal(proposalRate({ index: 'outro', index_spread: 2 }), 'outro indexador + 2% a.a.');
  // Spread zero é uma condição declarada.
  assert.equal(proposalRate({ index: 'cdi', index_spread: 0 }), 'CDI + 0% a.a.');
  assert.equal(proposalRate({}), null);
  assert.equal(proposalRate(undefined), null);
  assert.equal(proposalTermsText({ ...CDI, term_months: 24, grace_months: 3, amortization: 'sac' }).startsWith('CDI + 3,2% a.a.'), true);
});

test('a forma completa não faz um crédito em CDI parecer prefixado e diz o que falta para definir a taxa', () => {
  assert.equal(proposalRateText({ index: 'cdi', index_spread: 4.5, interest_rate_month: 1.29 }), 'CDI + 4,5% a.a. · 1,29% a.m. informada');
  assert.equal(proposalRateText({ index: 'cdi' }), 'CDI, spread não informado');
  assert.equal(proposalRateText({ index_spread: 3 }), 'spread de 3% a.a., indexador não informado');
  assert.equal(proposalRateText({ index: 'pre', interest_rate_month: 1.45 }), '1,45% a.m.');
  assert.equal(proposalRateText({ index: 'pre' }), null);
});

test('só o campo que a própria proposta dispensa deixa de contar como informação que falta', () => {
  assert.equal(rateFieldIdle('interest_rate_month', CDI), true);
  assert.equal(rateFieldIdle('interest_rate_month', { index: 'cdi' }), false, 'sem spread, a taxa mensal ainda faz falta');
  assert.equal(rateFieldIdle('interest_rate_month', { index: 'pre' }), false);
  assert.equal(rateFieldIdle('index_spread', { index: 'pre' }), true);
  assert.equal(rateFieldIdle('index_spread', { index: 'cdi' }), false);
  assert.equal(rateFieldIdle('cet_year', CDI), false);
  const fields = proposalFields('credit');
  assert.ok(!missingComparable(fields, CDI).includes('Taxa'));
  assert.ok(missingComparable(fields, { index: 'cdi' }).includes('Taxa'));
  const blank = (terms) => blankConditions('credit', [{ provider_name: 'Banco Um', terms }])[0].labels;
  assert.ok(!blank(CDI).includes('taxa') && blank({ index: 'cdi' }).includes('taxa'));
});

test('a comparação separa "não se aplica" de "não informado" e não calcula nada com isso', () => {
  const proposals = [{ id: 'a', provider_name: 'Banco Um', terms: CDI }, { id: 'b', provider_name: 'Banco Dois', terms: { index: 'pre', interest_rate_month: 1.45 } }, { id: 'c', provider_name: 'Banco Três', terms: {} }];
  const { rows, estimates } = buildComparison('credit', proposals, {}, { asOf: '2026-12-27' });
  const row = (key) => rows.find((item) => item.key === key);
  assert.deepEqual(row('interest_rate_month').states, ['not_applicable', 'present', 'missing']);
  assert.deepEqual(row('interest_rate_month').values.slice(0, 2), [null, 1.45]);
  assert.equal(row('interest_rate_month').missing_count, 1);
  assert.deepEqual(row('index_spread').states, ['present', 'not_applicable', 'missing']);
  // Preencher a taxa mensal não tornaria a proposta calculável: o motivo dito é o indexador.
  assert.match(estimates.a.reason, /indexada a CDI depende de projeção/);
  const [{ rows: [common] }] = commonCreditScenarios('credit', [{ id: 'a', provider_name: 'Banco Um', terms: { ...CDI, amortization: 'sac', grace_months: 0, fees_amount: 0 } }], [{ label: 'Base', amount: 1000000, term: 24 }]).scenarios;
  assert.equal(common.estimate, false);
  assert.match(common.reason, /indexada a CDI/);
});

test('o pedido de aprovação encontra a proposta do portal ou a transcrição gravada nele', () => {
  const rfq = { proposals: [{ id: 'p1', provider_name: 'Atlas Bank', terms: {} }] };
  assert.equal(requestedProposal({ proposal_id: 'p1' }, rfq).provider_name, 'Atlas Bank');
  assert.equal(requestedProposal({ proposal_id: 'p2' }, rfq), null);
  assert.equal(requestedProposal({ proposal_id: 'p1' }, null), null);
  const external = requestedProposal({ external_proposal_id: 'x1', proposal_version: 2, snapshot: { selected_source: { provider_name: 'Banco Horizonte', terms: CDI, currency: null } } }, rfq);
  assert.deepEqual([external.id, external.version, external.provider_name, external.currency, external.origin], ['x1', 2, 'Banco Horizonte', null, 'buyer_recorded_external']);
});

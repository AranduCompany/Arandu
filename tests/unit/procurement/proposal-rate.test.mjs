import test from 'node:test';
import assert from 'node:assert/strict';
import { proposalRate, proposalRateText, rateFieldIdle } from '../../../lib/finance/proposal-rate.mjs';
import { proposalTermsText } from '../../../lib/finance/proposal-cashflow.mjs';
import { blankConditions, buildComparison } from '../../../lib/finance/comparison.mjs';
import { commonCreditScenarios } from '../../../lib/finance/credit-scenario.mjs';
import { missingComparable } from '../../../lib/finance/negotiation-board.mjs';
import { requestedProposal } from '../../../lib/finance/approval-turn.mjs';
import { normalizeProposal, proposalFields } from '../../../lib/finance/product-fields.mjs';
import { indexedRateReason } from '../../../lib/finance/products.mjs';
import { splitAward } from '../../../lib/finance/split-award.mjs';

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

test('envio pelo portal: índice com spread dispensa a taxa mensal; sem um dos dois ela continua obrigatória', () => {
  const base = { institution: 'Banco', product_name: 'Giro', offered_amount: '5000000', term_months: '12' };
  const errors = (terms) => normalizeProposal('credit', { ...base, ...terms }).errors;
  const RATE = ['Taxa (% a.m.): campo obrigatório.'];
  for (const index of ['cdi', 'ipca', 'selic', 'tr', 'outro']) {
    assert.deepEqual(errors({ index, index_spread: '3.2' }), [], index);
    assert.deepEqual(errors({ index, index_spread: '0' }), [], `${index} com spread zero declarado`);
    assert.deepEqual(errors({ index }), RATE, `${index} sem spread`);
    // O que já era aceito continua aceito: "110% do CDI" não tem spread, e a instituição informa a taxa equivalente.
    assert.deepEqual(errors({ index, interest_rate_month: '1.2' }), []);
  }
  for (const terms of [{}, { index: 'pre' }, { index: 'pre', index_spread: '3' }, { index_spread: '3' }]) assert.deepEqual(errors(terms), RATE, JSON.stringify(terms));
  assert.deepEqual(errors({ index: 'cdi', index_spread: 'abc' }).length, 1, 'spread inválido é dito como erro do spread');
  const { values } = normalizeProposal('credit', { ...base, index: 'cdi', index_spread: '3.2' });
  assert.equal('interest_rate_month' in values, false, 'nada é gravado no lugar da taxa');
  assert.equal(proposalRateText(values), 'CDI + 3,2% a.a.');
  assert.ok(normalizeProposal('acquiring', { institution: 'A', product_name: 'B', index: 'cdi', index_spread: 1 }).errors.length >= 2, 'adquirência não muda');
});

test('oferta indexada sem taxa mensal: o motivo dito é o índice, não um campo que falta', () => {
  assert.match(indexedRateReason({ index: 'outro' }), /indexada a outro indexador depende/);
  const offer = (id, terms) => ({ id, status: 'submitted', provider_name: id, currency: 'BRL', terms: { offered_amount: 100, term_months: 12, min_award_amount: 1, ...terms } });
  const out = splitAward({ amount: 100 }, [{ proposal_id: 'a', amount: '50' }, { proposal_id: 'b', amount: '50' }],
    [offer('a', CDI), offer('b', { index: 'pre', interest_rate_month: 1, amortization: 'price', grace_months: 0, fees_amount: 0 })]);
  assert.deepEqual(out.consolidated.per_line.map((row) => row.estimate), [false, true]);
  assert.match(out.consolidated.per_line[0].reason, /indexada a CDI depende de projeção/);
});

test('percentual do CDI: define a taxa sozinho, só vale em CDI e só vira linha da comparação quando alguém o declara', () => {
  const PCT = { index: 'cdi', index_percentage: 110 };
  assert.equal(proposalRate(PCT), '110% do CDI');
  assert.equal(proposalRate({ ...PCT, index_spread: 0 }), '110% do CDI');
  assert.equal(proposalRateText({ ...PCT, index_spread: 2, interest_rate_month: 1.3 }), '110% do CDI + 2% a.a. · 1,3% a.m. informada');
  assert.equal(proposalRate({ index: 'ipca', index_spread: 6, index_percentage: 110 }), 'IPCA + 6% a.a.', 'fora do CDI o percentual não é lido');
  assert.deepEqual(['interest_rate_month', 'index_spread', 'index_percentage'].map((key) => rateFieldIdle(key, PCT)), [true, true, false]);
  assert.equal(rateFieldIdle('index_percentage', CDI), true, 'quem oferta por spread não deve um percentual');

  const base = { institution: 'Banco', product_name: 'Giro', offered_amount: 5000000, term_months: 12 };
  const sent = normalizeProposal('credit', { ...base, index: 'cdi', index_percentage: '110' });
  assert.deepEqual([sent.errors, sent.values.index_percentage, 'interest_rate_month' in sent.values], [[], 110, false]);
  assert.match(normalizeProposal('credit', { ...base, index: 'ipca', index_spread: 6, index_percentage: 110 }).errors.join(), /só vale com o indexador CDI/);
  assert.match(normalizeProposal('credit', { ...base, index: 'cdi', index_percentage: 0 }).errors.join(), /Percentual do CDI \(%\): abaixo do mínimo/);

  const row = (id, terms, previous) => ({ id, status: 'submitted', version: previous ? 2 : 1, provider_name: id, terms: { ...base, ...terms }, ...(previous ? { previous_version: { version: 1, terms: { ...base, ...previous } } } : {}) });
  const rowsOf = (...list) => buildComparison('credit', list).rows.filter((item) => item.key === 'index_percentage');
  assert.deepEqual(rowsOf(row('a', CDI), row('b', { index: 'pre', interest_rate_month: 1.4 })), []);
  const [line] = rowsOf(row('a', PCT), row('b', CDI));
  assert.deepEqual([line.values, line.states, line.missing_count], [[110, null], ['present', 'not_applicable'], 0]);
  assert.equal(rowsOf(row('a', CDI, PCT)).length, 1, 'declarado só na versão anterior também aparece');
});

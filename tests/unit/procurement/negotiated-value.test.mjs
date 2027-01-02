import test from 'node:test';
import assert from 'node:assert/strict';
import { negotiatedValue, negotiatedValueCard, negotiatedValueInput } from '../../../lib/finance/negotiated-value.mjs';
import { validateValueInput, valueAmount } from '../../../lib/finance/value-realization.mjs';
import { buildAmortizationSchedule } from '../../../lib/finance/amortization.mjs';

const contract = { id: '00000000-0000-4000-8000-0000000000c1', title: 'Capital de giro', provider_name: 'Meridian', starts_on: '2027-01-14', current_version: 1 };
const terms = { offered_amount: 4200000, term_months: 24, grace_months: 0, index: 'pre', amortization: 'price', interest_rate_month: 1.35, fees_amount: 42000, collateral_required: 'Aval dos sócios' };
const version = (n, more = {}, extra = {}) => ({ version: n, submitted_at: '2026-12-10T12:00:00Z', terms: { ...terms, ...more }, ...extra });
const find = (versions, accepted = versions.length, over = {}) => negotiatedValue({ contract: { ...contract, ...over }, versions, accepted });
const plain = (value) => JSON.stringify(value).replace(/\u00a0/g, ' ');

test('custo sai do cronograma das duas versões: juros do prazo mais as tarifas', () => {
  const found = find([version(1), version(2, { interest_rate_month: 1.2, fees_amount: 30000 })]);
  const interest = (rate) => buildAmortizationSchedule({ system: 'price', principal: 4200000, monthlyRatePct: rate, termMonths: 24 }).totals.interest;
  assert.deepEqual([found.before, found.after], [1.35, 1.2].map((rate, i) => Math.round((interest(rate) + [42000, 30000][i]) * 100) / 100));
  assert.equal(found.difference, Math.round((found.before - found.after) * 100) / 100);
  assert.ok(found.difference > 0);
  assert.deepEqual([found.from, found.to, found.period_start, found.period_end, found.as_of, found.reason], [1, 2, '2027-01-14', '2029-01-14', '2026-12-10', null]);
  assert.equal(plain(found.change), '"Taxa de 1,35% para 1,20% ao mês; tarifas de R$ 42.000,00 para R$ 30.000,00"');
});

test('condição diferente ou não informada tira o cálculo e diz qual é', () => {
  const why = (before, after = {}, over = {}) => find([version(1, before), version(2, { interest_rate_month: 1.2, ...after })], 2, over).reason;
  assert.equal(why({ index: undefined, grace_months: undefined }), 'A versão 1 da proposta não informou carência e indexador.');
  assert.equal(why({ offered_amount: 4000000, term_months: 18 }), 'Mudou valor e prazo entre as versões 1 e 2: os custos não são do mesmo crédito.');
  assert.equal(why({ fees_amount: undefined }), 'Só uma das versões informa as tarifas.');
  assert.equal(why({ collateral_required: 'Recebíveis' }), 'Mudaram as garantias exigidas entre as versões 1 e 2.');
  assert.match(why({ index: 'cdi' }, { index: 'cdi' }), /^A taxa acompanha um índice/);
  // Em CDI não há total a calcular, mas o spread e as tarifas que a instituição informou continuam sendo o que mudou.
  const cdi = { index: 'cdi', interest_rate_month: 1.29, index_spread: 3.4, fees_amount: 96000 };
  assert.equal(plain(find([version(1, cdi), version(2, { ...cdi, interest_rate_month: 1.24, index_spread: 3.1, fees_amount: 60000 })]).change), '"Spread de 3,40% para 3,10% ao ano; tarifas de R$ 96.000,00 para R$ 60.000,00"');
  const share = { index: 'cdi', interest_rate_month: undefined, index_percentage: 114 };
  assert.equal(plain(find([version(1, share), version(2, { ...share, index_percentage: 110 })]).change), '"Percentual do CDI de 114,00% para 110,00%"');
  assert.equal(find([version(1, { offered_amount: 1 }), version(2)]).change, null, 'com o valor diferente, comparar a taxa enganaria');
  assert.match(why({ grace_months: 3 }, { grace_months: 3 }), /há carência/);
  assert.match(why({ term_months: 72 }, { term_months: 72 }), /72 meses, e um registro de valor cobre até cinco anos/);
  assert.equal(why({}, {}, { starts_on: '2026-12-01' }), 'O contrato começa em 01/12/2026, antes do envio da versão 1 da proposta.');
  const external = [version(1, {}, { origin: 'buyer_recorded_external' }), version(2, { interest_rate_month: 1.2 }, { origin: 'buyer_recorded_external', currency: 'BRL' })];
  assert.match(find(external).reason, /^A moeda não é a mesma, ou não foi informada/);
});

test('uma versão só não é negociação, custo igual é dito; a linha de base é a primeira versão que se compara', () => {
  assert.equal(find([version(1)]), null);
  assert.match(plain(find([version(1), version(2)]).reason), /^"Juros e tarifas são os mesmos nas versões 1 e 2: R\$ [\d.,]+ no prazo inteiro\."$/);
  const found = find([version(1, { offered_amount: 3000000 }), version(2), version(3, { interest_rate_month: 1.2 }), version(4, { interest_rate_month: 1 })], 3);
  assert.deepEqual([found.from, found.to], [2, 3], 'versão posterior à contratada não entra');
});

test('o registro passa pela validação de sempre, com os nove critérios iguais, e o que ninguém informou é a pessoa que declara', () => {
  const found = find([version(1, { fees_amount: undefined, collateral_required: undefined }), version(2, { interest_rate_month: 1.2, fees_amount: undefined, collateral_required: undefined })]);
  assert.deepEqual([found.fees_known, found.guarantee], [false, null]);
  const input = (more) => negotiatedValueInput(found, { organization_id: 'o', contract_id: 'c', title: 'Negociação', reason: 'Taxa menor', provider: 'Meridian <x>', request: 'Capital de giro', ...more });
  assert.match(validateValueInput(input()), /Todos os critérios econômicos precisam ser conhecidos/);
  const ready = input({ guarantee: 'sem garantia' });
  assert.equal(validateValueInput(ready), null);
  assert.equal(valueAmount(ready), found.difference);
  assert.equal(ready.baseline.reference, 'Versão 1 da proposta de Meridian x em “Capital de giro”');
  assert.deepEqual(ready.baseline.dimensions, ready.target_dimensions);
  const [item] = negotiatedValueCard([{ contract, found }]).items;
  assert.deepEqual(item.form.fields.map(([key]) => key), ['title', 'no_fees', 'guarantee', 'reason']);
});

test('cartão: mostra a conta, chama aumento de aumento, e separa o que não dá para calcular', () => {
  const less = find([version(1), version(2, { interest_rate_month: 1.2 })]), more = find([version(1), version(2, { interest_rate_month: 1.5 })]);
  const card = negotiatedValueCard([{ contract, found: less }, { contract, found: more }, { contract: { ...contract, current_version: 0 }, found: less }, { contract, found: { reason: 'Mudou o prazo.' } }]);
  assert.match(plain(card.items[0].details[0]), /^"Juros e tarifas em 24 meses: R\$ [\d.,]+ a menos na versão contratada\. Taxa de 1,35% para 1,20% ao mês\./);
  assert.match(card.items[1].details[0], /a mais na versão contratada/);
  assert.deepEqual(card.items[0].form.fields.map(([key]) => key), ['title', 'reason']);
  assert.deepEqual([card.items[2].form, card.items[2].link.label], [undefined, 'Estruturar termos'], 'sem os termos registrados o banco recusaria o registro');
  assert.deepEqual([card.more.label, card.more.items[0].details], ['1 sem valor a registrar', ['Mudou o prazo.']]);
  assert.match(card.note, /não é economia realizada/);
  assert.doesNotMatch(plain(card).replaceAll(contract.id, ''), /undefined|null,|NaN|melhor/);
  assert.equal(negotiatedValueCard([]), null);
});

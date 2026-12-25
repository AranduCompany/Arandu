import test from 'node:test';
import assert from 'node:assert/strict';
import { covenantWithProposals, debtLimit, validEbitdaDrop } from '../../../lib/finance/covenant-proposals.mjs';

const net = { metric: 'Dívida líquida / EBITDA', operator: 'le', threshold: 2.5, unit: 'ratio' };
const gross = { ...net, metric: 'Dívida bruta / EBITDA' };
const offer = (id, amount, extra = {}) => ({ id, provider_name: id, amount, currency: 'BRL', ...extra });
const run = (input) => covenantWithProposals({ facts: net, ebitda: '20000000.00', debt: '40000000.00', proposals: [offer('a', '10000000.00'), offer('b', 12000000)], ...input });

test('só limite máximo de dívida sobre EBITDA entra; cobertura, piso e fórmula composta ficam fora', () => {
  assert.deepEqual(debtLimit(net), { name: 'Dívida líquida', net: true });
  assert.deepEqual(debtLimit(gross), { name: 'Dívida bruta', net: false });
  for (const facts of [{ ...net, metric: 'EBITDA / despesa financeira', operator: 'ge' }, { ...net, operator: 'ge' }, { ...net, unit: 'amount' }, { ...net, threshold: 0 },
    { ...net, metric: 'Dívida bruta - caixa / EBITDA' }, { ...net, metric: 'Despesa financeira / EBITDA' }, {}]) assert.equal(debtLimit(facts), null, JSON.stringify(facts));
});

test('dívida que chega exatamente ao limite atende "no máximo" e não atende "menor que"', () => {
  const out = run();
  assert.deepEqual(out.today, [{ key: 'declared', ratio: '2.0000', within: true, room: '10000000.00' }]);
  assert.deepEqual(out.rows.map((row) => [row.debt_after, row.cases[0].ratio, row.cases[0].within, row.cases[0].room]),
    [['50000000.00', '2.5000', true, '0.00'], ['52000000.00', '2.6000', false, '-2000000.00']]);
  assert.equal(run({ facts: { ...net, operator: 'lt' } }).rows[0].cases[0].within, false);
});

test('um centavo acima do limite aparece como acima, mesmo com o índice arredondado igual', () => {
  const [row] = run({ proposals: [offer('a', '10000000.01')] }).rows;
  assert.deepEqual([row.cases[0].ratio, row.cases[0].within], ['2.5000', false]);
});

test('queda do EBITDA vale ao mesmo tempo para hoje e para cada proposta', () => {
  const out = run({ ebitdaDropPct: 20 });
  assert.equal(out.bases[1].ebitda, '16000000.00');
  assert.deepEqual(out.today.map((c) => [c.key, c.ratio, c.within, c.room]), [['declared', '2.0000', true, '10000000.00'], ['stress', '2.5000', true, '0.00']]);
  assert.deepEqual(out.rows[0].cases.map((c) => c.within), [true, false]);
});

test('quitação: reduz a dívida bruta; a líquida nunca cai por pagar dívida com caixa', () => {
  assert.equal(run({ payoff: '4000000.00' }).rows[0].debt_after, '46000000.00');
  // Proposta menor que o saldo quitado: a diferença sai do caixa da empresa.
  assert.equal(run({ payoff: '15000000.00' }).rows[0].debt_after, '40000000.00');
  assert.equal(run({ facts: gross, payoff: '15000000.00' }).rows[0].debt_after, '35000000.00');
});

test('sem valor, em outra moeda ou sem dívida: a linha diz isso e nenhum número é inventado', () => {
  const out = run({ proposals: [offer('a', null), offer('b', '0'), offer('c', '5000000.00', { currency: 'USD' }), offer('d', '5000000.00', { currency: null })] });
  assert.deepEqual(out.rows.map((row) => [row.amount, row.reason, row.cases]), [[null, 'amount_missing', undefined], [null, 'amount_missing', undefined], [null, 'other_currency', undefined], [null, 'currency_missing', undefined]]);
  assert.deepEqual(run({ debt: '0' }).today, [{ key: 'declared', ratio: null, within: true, room: null }]);
});

test('valores ausentes, negativos ou queda fora da faixa são recusados', () => {
  for (const input of [{ ebitda: '0' }, { ebitda: '-5.00' }, { ebitda: null }, { debt: '' }, { debt: '-1.00' }, { payoff: 'x' }]) assert.equal(run(input).reason, 'values_not_declared', JSON.stringify(input));
  for (const pct of [0, 100, -5, 10.123, NaN, '20']) { assert.equal(validEbitdaDrop(pct), false); assert.equal(run({ ebitdaDropPct: pct }).reason, 'drop_not_valid'); }
  assert.equal(run({ facts: { ...net, operator: 'ge' } }).reason, 'covenant_not_supported');
});

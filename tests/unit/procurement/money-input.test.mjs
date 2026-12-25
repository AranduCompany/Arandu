import test from 'node:test';
import assert from 'node:assert/strict';
import { moneyCanonical, moneyInput, moneyProblem, moneyShown, moneyTyped, rateInput } from '../../../lib/finance/money-input.mjs';
import { buildArgs } from '../../../lib/finance/economic-investigation-params.mjs';
import { validateCommonScenario } from '../../../lib/finance/credit-scenario.mjs';
import { buildScenarioQuestion } from '../../../lib/finance/economic-scenario-question.mjs';
import { normalizeContractTerms } from '../../../lib/finance/contract-terms.mjs';
import { toCents } from '../../../lib/finance/split-award.mjs';

test('ponto de milhar é milhar: "400.000" nunca vira quatrocentos', () => {
  for (const [text, value] of [['400.000', 400000], ['1.234.567', 1234567], ['1.234,56', 1234.56], ['1234,5', 1234.5], ['1234.56', 1234.56], ['R$ 12.500', 12500], ['0', 0], ['0.125', 0.125], ['-0.250', -0.25], ['-300,00', -300], [' 5 000,10 ', 5000.1]]) assert.equal(moneyInput(text), value, text);
  for (const text of ['', null, 'abc', '1,2,3', '1.234.56', ',5', '.', '1e6']) assert.ok(Number.isNaN(moneyInput(text)), String(text));
});

test('formulário de cenário e contratação fracionada leem o valor do mesmo jeito; taxa continua como estava', () => {
  assert.equal(buildArgs('project_liquidity_position', { cash_brl: '400.000', cash_source: 'Saldo dos bancos' }).args.cash_brl, 400000);
  assert.equal(buildArgs('compare_refinancing_alternative', { 'current.balance_brl': '1.200.000', 'current.monthly_rate_pct': '1.25', 'current.remaining_months': '24', 'current.system': 'price', 'alternative.monthly_rate_pct': '1,1', 'alternative.term_months': '24', 'alternative.system': 'sac' }).args.current.monthly_rate_pct, 1.25);
  assert.equal(toCents('400.000'), 400000);
  assert.equal(toCents('1.234,567'), null, 'mais de duas casas continua recusado');
  assert.equal(toCents(1500.5), 1500.5);
});

test('campo de dinheiro: o que se digita vira valor canônico, e o valor do código volta igual', () => {
  for (const [typed, value] of [['400.000', '400000'], ['1.500.000,50', '1500000.5'], ['', ''], ['  ', ''], ['1.500.', '1.500.'], ['mil', 'mil']]) assert.equal(moneyCanonical(typed), value, typed);
  for (const stored of ['400.125', '0.125', '1500000.5', '182000000', '-3.250', '']) assert.equal(moneyInput(moneyShown(stored)) || 0, Number(stored), stored);
  assert.equal(moneyShown(null), '');
});

test('o campo diz por que não aceita, e vazio não é erro dele', () => {
  assert.equal(moneyProblem(''), null);
  assert.equal(moneyProblem('400.000,00', { min: 0, max: 1e6, decimals: 2 }), null);
  assert.match(moneyProblem('1.500.'), /como 1\.500\.000,00/);
  assert.match(moneyProblem('-1', { min: 0 }), /a partir de 0/);
  assert.match(moneyProblem('2.000.000', { max: 1e6 }), /até 1\.000\.000/);
  assert.match(moneyProblem('1,005', { decimals: 2 }), /até 2 casas/);
});

test('cenário comum e pergunta ao agente leem "400.000" e "3.000.000" como estão escritos', () => {
  assert.equal(validateCommonScenario({ label: 'A', amount: '400.000', term: '12', graceMonths: '0' }).value.amount, 400000);
  assert.equal(validateCommonScenario({ label: 'A', amount: '1.500.000,00', term: '12', graceMonths: '0' }).value.amount, 1500000);
  const ask = buildScenarioQuestion({ scenarios: [{ label: 'a', ebitda_shock_pct: '0' }, { label: 'b', ebitda_shock_pct: '-10' }], ebitda_brl: '3.000.000', denominator_brl: '1600000', covenant_title: 'Dívida sobre EBITDA' });
  assert.match(ask.text, /EBITDA de R\$ 3\.000\.000,00, denominador do índice de R\$ 1\.600\.000,00/);
});

test('tarifa contratada sem valor é recusada, nunca gravada como zero', () => {
  const fees = (amount) => normalizeContractTerms('banking', { fees: [{ service: 'TED', unit: 'per_transaction', amount }] });
  for (const amount of [null, '', undefined]) assert.match(fees(amount).errors[0], /Tarifa 1: informe o valor/);
  assert.equal(fees(0).values.fees[0].amount, 0);
  assert.equal(fees(8.5).values.fees[0].amount, 8.5);
});

test('taxa: vírgula e ponto são decimal, e o que mistura os dois é recusado', () => {
  for (const [text, value] of [['1,45', 1.45], ['1.45', 1.45], ['12,5%', 12.5], ['-0,5', -0.5], ['1.250', 1.25], ['100', 100]]) assert.equal(rateInput(text), value, text);
  for (const text of ['', '1.250,5', '1,2,3', 'dois', '1e2']) assert.ok(Number.isNaN(rateInput(text)), text);
  assert.equal(moneyCanonical('1,45', rateInput), '1.45');
  assert.match(moneyProblem('1.250,5', { read: rateInput, example: '1,45' }), /como 1,45/);
});

test('valor lido volta ao campo como se escreve, e relido dá o mesmo número', () => {
  for (const [value, text] of [[42000000, '42.000.000,00'], ['2000000.00', '2.000.000,00'], [400.125, '400,13'], [0, '0,00'], [-1500.5, '-1.500,50']]) assert.equal(moneyTyped(value), text);
  for (const value of [42000000, 1250, 100000.5]) assert.equal(moneyInput(moneyTyped(value)), value);
  assert.deepEqual(['1.500.000,00', '', undefined].map(moneyTyped), ['1.500.000,00', '', '']);
});

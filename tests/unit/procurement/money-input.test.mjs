import test from 'node:test';
import assert from 'node:assert/strict';
import { moneyInput } from '../../../lib/finance/money-input.mjs';
import { buildArgs } from '../../../lib/finance/economic-investigation-params.mjs';
import { toCents } from '../../../lib/finance/split-award.mjs';

test('ponto de milhar é milhar: "400.000" nunca vira quatrocentos', () => {
  for (const [text, value] of [['400.000', 400000], ['1.234.567', 1234567], ['1.234,56', 1234.56], ['1234,5', 1234.5], ['1234.56', 1234.56], ['R$ 12.500', 12500], ['0', 0], ['-300,00', -300], [' 5 000,10 ', 5000.1]]) assert.equal(moneyInput(text), value, text);
  for (const text of ['', null, 'abc', '1,2,3', '1.234.56', ',5', '.', '1e6']) assert.ok(Number.isNaN(moneyInput(text)), String(text));
});

test('formulário de cenário e contratação fracionada leem o valor do mesmo jeito; taxa continua como estava', () => {
  assert.equal(buildArgs('project_liquidity_position', { cash_brl: '400.000', cash_source: 'Saldo dos bancos' }).args.cash_brl, 400000);
  assert.equal(buildArgs('compare_refinancing_alternative', { 'current.balance_brl': '1.200.000', 'current.monthly_rate_pct': '1.25', 'current.remaining_months': '24', 'current.system': 'price', 'alternative.monthly_rate_pct': '1,1', 'alternative.term_months': '24', 'alternative.system': 'sac' }).args.current.monthly_rate_pct, 1.25);
  assert.equal(toCents('400.000'), 400000);
  assert.equal(toCents('1.234,567'), null, 'mais de duas casas continua recusado');
  assert.equal(toCents(1500.5), 1500.5);
});

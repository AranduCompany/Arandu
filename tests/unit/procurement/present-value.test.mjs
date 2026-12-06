import test from 'node:test';
import assert from 'node:assert/strict';
import { presentValueSchedule } from '../../../lib/finance/amortization.mjs';
const input = { system:'bullet', principal:1000, monthlyRatePct:0, termMonths:1, feesAmount:10 };
test('VP desconta parcelas, com tarifa à vista e arredondamento em centavos', () => {
  const x = presentValueSchedule(input, 10);
  assert.equal(x.ok, true); assert.equal(x.rows[0].present_value, 909.09); assert.equal(x.total, 919.09);
  assert.equal(presentValueSchedule(input, 0).total, 1010);
});
test('VP recusa desconto ausente ou inválido e preserva recusas do cronograma', () => {
  for (const rate of [undefined, '', -1, Infinity, 1001]) assert.equal(presentValueSchedule(input, rate).ok, false);
  assert.equal(presentValueSchedule({ ...input, principal:0 }, 1).ok, false);
});
test('meio centavo arredonda para cima e prazo extremo não perde centavos', () => {
  assert.equal(presentValueSchedule({ ...input, principal:0.01, feesAmount:0 }, 100).total, 0.01);
  const x = presentValueSchedule({ system:'bullet', principal:600, monthlyRatePct:0, termMonths:600 }, 0);
  assert.equal(x.ok, true); assert.equal(x.total, 600);
});
test('exemplo PRICE do Banco Central: primeira parcela publicada e VP com desconto mensal', () => {
  // https://bcb.gov.br/content/estabilidadefinanceira/Leiaute_de_documentos/scrdoc3040/SCR_exemplo_PRICE_Doc3040.pdf
  // BCB publica 60 prestações de R$ 507,87 para R$ 20.000 a 1,5% a.m.
  const x = presentValueSchedule({system:'price', principal:20000, monthlyRatePct:1.5, termMonths:60}, 1.5);
  assert.equal(x.ok, true); assert.equal(x.rows[0].cash_flow, 507.87);
  assert.equal(x.rows[0].present_value, 500.36); // 507,87 / 1,015, meio para cima
  assert.equal(x.total, 20000.01); // soma de cada VP arredondado, incluindo resíduo do cronograma
});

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
test('VP desconta cronogramas com taxas variáveis para os três sistemas', () => {
  // Principal 1000, taxas de 10% e 20%: PRICE e SAC pagam 600 em cada período;
  // bullet capitaliza 1000 × 1,1 × 1,2. Desconto de 10% e tarifa inicial de 10.
  for (const system of ['price', 'sac', 'bullet']) {
    const x = presentValueSchedule({ system, principal:1000, monthlyRatePct:0, periodRatesPct:[10, 20], termMonths:2, feesAmount:10 }, 10);
    assert.equal(x.ok, true);
    assert.deepEqual(x.rows.map(({ cash_flow, present_value }) => [cash_flow, present_value]), system === 'bullet' ? [[0, 0], [1320, 1090.91]] : [[600, 545.45], [600, 495.87]]);
    assert.equal(x.total, system === 'bullet' ? 1100.91 : 1051.32);
  }
  assert.equal(presentValueSchedule({ ...input, periodRatesPct:[1, 2] }, 10).ok, false);
});

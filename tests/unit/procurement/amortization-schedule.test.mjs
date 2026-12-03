import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAmortizationSchedule, validateScheduleInput, presentable, SCHEDULE_SYSTEMS } from '../../../lib/finance/amortization.mjs';

// Valores de referência calculados com aritmética decimal de precisão arbitrária
// (Python `decimal`, 80 dígitos), fora deste código:
//   PRICE 1.000,00 a 1% a.m. em 12 meses: parcela exata 88,8487886…; total exato 1.066,1854641…
//   SAC   1.000,00 a 1% a.m. em 12 meses: primeira parcela 93,3333…; juros totais exatos 65,00
//   Único 1.000,00 a 1% a.m. em 12 meses: 1000 × 1,01^12 = 1.126,825030…
//   PRICE 50.000.000,00 a 6% a.m. em 120 meses: parcela exata 3.002.759,4130…; total exato 360.331.129,5595…

const run = (overrides) => buildAmortizationSchedule({ system: 'price', principal: 1000, monthlyRatePct: 1, termMonths: 12, ...overrides });

test('PRICE: parcela e total conferem com a aritmética exata, arredondados em centavos', () => {
  const out = run();
  assert.equal(out.ok, true);
  assert.equal(out.first_installment, 88.85);
  assert.equal(out.totals.total_cost, 1066.19);
  assert.equal(out.totals.principal, 1000);
  // Resíduo de um centavo fica na última parcela (88,84), sem mudar o total de forma relevante.
  assert.equal(out.last_installment, 88.84);
  assert.equal(out.residue, -0.01);
});

test('PRICE: taxa zero divide o principal em parcelas iguais e o resíduo cai na última', () => {
  const out = run({ monthlyRatePct: 0, principal: 1000, termMonths: 3 });
  assert.deepEqual(out.rows.map((row) => row.installment), [333.33, 333.33, 333.34]);
  assert.equal(out.totals.interest, 0);
  assert.equal(out.totals.total_cost, 1000);
});

test('PRICE: operação grande e longa fica dentro de meio centavo por período do valor exato', () => {
  const out = run({ principal: 50_000_000, monthlyRatePct: 6, termMonths: 120 });
  assert.equal(out.ok, true);
  assert.equal(out.first_installment, 3002759.41);
  const exactTotal = 360_331_129.5595;
  assert.ok(Math.abs(out.totals.total_cost - exactTotal) <= 0.005 * 120, `total ${out.totals.total_cost} longe do exato`);
  assert.equal(out.rows.at(-1).closing_balance, 0);
});

test('SAC: amortização constante, juros totais exatos e resíduo de centavos na última amortização', () => {
  const out = run({ system: 'sac' });
  assert.equal(out.ok, true);
  assert.equal(out.first_installment, 93.33);
  assert.equal(out.totals.interest, 65);
  assert.equal(out.totals.total_cost, 1065);
  // 100.000 centavos / 12 = 8.333 com resto 4: as 11 primeiras amortizações são 8.333 e a última é 8.337.
  assert.equal(out.rows[0].amortization, 83.33);
  assert.equal(out.rows.at(-1).amortization, 83.37);
  assert.equal(out.residue, 0.04);
  // Parcelas decrescentes em SAC.
  for (let k = 1; k < out.rows.length; k += 1) assert.ok(out.rows[k].installment <= out.rows[k - 1].installment);
});

test('pagamento único: juros capitalizam mês a mês e a única parcela aparece no vencimento', () => {
  const out = run({ system: 'bullet' });
  assert.equal(out.ok, true);
  const paying = out.rows.filter((row) => row.installment > 0);
  assert.equal(paying.length, 1);
  assert.equal(paying[0].period, 12);
  assert.equal(paying[0].amortization, 1000);
  assert.equal(out.rows.slice(0, 11).every((row) => row.capitalized && row.installment === 0), true);
  // Exato 1.126,825…; a diferença de 1 centavo é o arredondamento mensal dos juros capitalizados.
  assert.ok(Math.abs(out.totals.total_cost - 1126.825030) <= 0.005 * 12);
  assert.equal(out.first_installment, out.last_installment);
});

test('tarifas entram no custo total, não nas parcelas', () => {
  const out = run({ feesAmount: 50 });
  assert.equal(out.totals.fees, 50);
  assert.equal(out.first_installment, 88.85);
  assert.equal(out.totals.total_cost, 1116.19);
});

test('reconciliação vale para qualquer entrada válida: saldo zera, amortizações somam o principal, linha fecha', () => {
  let seed = 0x0a11ce;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  for (let n = 0; n < 300; n += 1) {
    const system = SCHEDULE_SYSTEMS[Math.floor(rand() * SCHEDULE_SYSTEMS.length)];
    const principal = Math.round((10_000 + rand() * 50_000_000) * 100) / 100;
    const monthlyRatePct = Math.round(rand() * 6 * 10_000) / 10_000;
    const termMonths = 1 + Math.floor(rand() * 120);
    const out = buildAmortizationSchedule({ system, principal, monthlyRatePct, termMonths, feesAmount: 0 });
    assert.equal(out.ok, true, `${system} ${principal} ${monthlyRatePct} ${termMonths}`);
    assert.equal(out.rows.length, termMonths);
    assert.equal(out.rows.at(-1).closing_balance, 0);
    const amort = out.rows.reduce((sum, row) => sum + Math.round(row.amortization * 100), 0);
    assert.equal(amort, Math.round(principal * 100), 'amortizações somam o principal');
    for (const row of out.rows) {
      // saldo final = saldo inicial + juros − parcela, em centavos.
      // Comparação por === porque assert.equal distingue -0 de 0 (ruído de ponto flutuante).
      const lhs = Math.round(row.closing_balance * 100);
      const rhs = Math.round((row.opening_balance + row.interest - row.installment) * 100);
      assert.ok(lhs === rhs, `linha ${row.period} de ${system}: ${lhs} ≠ ${rhs}`);
    }
    const paid = out.rows.reduce((sum, row) => sum + Math.round(row.installment * 100), 0);
    const interest = out.rows.reduce((sum, row) => sum + Math.round(row.interest_paid * 100), 0);
    assert.equal(paid, Math.round(principal * 100) + interest, 'parcelas = principal + juros pagos');
  }
});

test('entradas inválidas são recusadas com motivo, nunca calculadas por suposição', () => {
  const cases = [
    [{ system: 'customizada' }, /Suportados: PRICE, SAC e pagamento único/],
    [{ system: undefined }, /ausente/],
    [{ principal: 0 }, /Principal inválido/],
    [{ principal: -5 }, /Principal inválido/],
    [{ principal: 10.005 }, /centavos/],
    [{ principal: 'abc' }, /Principal inválido/],
    [{ monthlyRatePct: -1 }, /Taxa mensal inválida/],
    [{ monthlyRatePct: null }, /Taxa mensal inválida/],
    [{ termMonths: 0 }, /Prazo inválido/],
    [{ termMonths: 12.5 }, /Prazo inválido/],
    [{ termMonths: 601 }, /Prazo inválido/],
    [{ feesAmount: -1 }, /Tarifas inválidas/],
    [{ feesAmount: 0.005 }, /centavos/]
  ];
  for (const [overrides, pattern] of cases) {
    const out = run(overrides);
    assert.equal(out.ok, false, JSON.stringify(overrides));
    assert.match(out.reason, pattern);
    assert.equal('rows' in out, false, 'recusa não traz linhas');
  }
});

test('validação devolve valores em centavos inteiros para uso do motor', () => {
  // Vírgula decimal é convertida pela interface antes do motor; o motor aceita só ponto.
  const checked = validateScheduleInput({ system: 'SAC', principal: '1234.50', monthlyRatePct: '1.5', termMonths: 24 });
  assert.equal(checked.ok, true);
  assert.equal(checked.value.system, 'sac');
  assert.equal(checked.value.principalCents, 123450);
  assert.equal(checked.value.monthlyRatePct, 1.5);
});

// Os quatro casos reportados na PR #402. Totais exatos: como (1 + i)^−n < 10^−12 nesses
// prazos, a parcela exata é P × i; o total exato é n × P × i (8%/360 = 2.880.000,00;
// 10%/360 = 3.600.000,00; 5%/600 = 3.000.000,00; 6%/600 = 3.600.000,00). Tolerância: 1 centavo
// por parcela (n + 1 centavos), sem alargamento.
test('regressão PR #402: PRICE de R$ 100 mil em 8%/360, 10%/360, 5%/600 e 6%/600 fica dentro de n + 1 centavos', () => {
  const cases = [
    { monthlyRatePct: 8, termMonths: 360, exactTotal: 2_880_000 },
    { monthlyRatePct: 10, termMonths: 360, exactTotal: 3_600_000 },
    { monthlyRatePct: 5, termMonths: 600, exactTotal: 3_000_000 },
    { monthlyRatePct: 6, termMonths: 600, exactTotal: 3_600_000 }
  ];
  for (const { monthlyRatePct, termMonths, exactTotal } of cases) {
    const out = run({ principal: 100_000, monthlyRatePct, termMonths });
    assert.equal(out.ok, true, `${monthlyRatePct}%/${termMonths}`);
    assert.ok(Math.abs(out.totals.total_cost - exactTotal) <= (termMonths + 1) / 100, `${monthlyRatePct}%/${termMonths}: total ${out.totals.total_cost}`);
    assert.equal(out.rows.at(-1).closing_balance, 0);
    // Parcela constante até a última: o resíduo não vira deriva no meio do cronograma.
    const regular = out.rows[0].installment;
    assert.ok(out.rows.slice(0, -1).every((row) => row.installment === regular), `${monthlyRatePct}%/${termMonths}: parcela muda antes da última`);
  }
});

test('regressão PR #402: 8%/360 usa a parcela exata de R$ 8.000,00 em cada período', () => {
  const out = run({ principal: 100_000, monthlyRatePct: 8, termMonths: 360 });
  assert.equal(out.first_installment, 8000);
  assert.equal(out.rows.at(-2).installment, 8000);
});

test('resíduo de PRICE longo e de juros altos fica na última parcela, dentro de 1 centavo por período', () => {
  // R$ 58,55 a 10% a.m. em 430 meses: parcela exata R$ 5,855…; a última absorve o resíduo acumulado.
  const out = run({ principal: 58.55, monthlyRatePct: 10, termMonths: 430 });
  assert.equal(out.ok, true);
  assert.ok(Math.abs(out.residue) <= 430 / 100, `resíduo ${out.residue}`);
  // Comparação em centavos inteiros (evita ruído de ponto flutuante na diferença).
  assert.equal(Math.round(out.last_installment * 100) - Math.round(out.first_installment * 100), Math.round(out.residue * 100));
  assert.equal(out.rows.at(-1).closing_balance, 0);
});

test('principal abaixo de um centavo por parcela é recusado, nunca calculado como zero', () => {
  // R$ 0,10 em 1% a.m. em 12 meses: a parcela é ~0,9 centavo; o arredondamento quitaria antes do prazo.
  const out = run({ principal: 0.1, monthlyRatePct: 1, termMonths: 12 });
  assert.equal(out.ok, false);
  assert.match(out.reason, /quitaria|zerada/);
  assert.equal('rows' in out, false);
});

test('SAC com amortização inicial nula é recusado com motivo', () => {
  const out = run({ system: 'sac', principal: 0.05, monthlyRatePct: 1, termMonths: 12 });
  assert.equal(out.ok, false);
  assert.match(out.reason, /amortização mensal fica zerada/);
});

test('quitação antecipada por arredondamento é recusada', () => {
  const out = run({ principal: 0.5, monthlyRatePct: 0.5, termMonths: 60 });
  assert.equal(out.ok, false);
  assert.match(out.reason, /quitaria/);
});

test('pagamento único que estoura o limite de centavos seguros é recusado, não arredondado', () => {
  // R$ 1 trilhão a 2% a.m. em 600 meses: dívida ~1,7 × 10^17 centavos, acima de 2^53 − 1.
  const out = run({ system: 'bullet', principal: 1e12, monthlyRatePct: 2, termMonths: 600 });
  assert.equal(out.ok, false);
  assert.match(out.reason, /limite de representação/);
});

test('limite de valor: R$ 1 trilhão em PRICE 1% a.m. em 12 meses é calculado dentro de 1 centavo por parcela', () => {
  const out = run({ principal: 1e12, monthlyRatePct: 1, termMonths: 12 });
  assert.equal(out.ok, true);
  // Exato: 1.066.185.464.140,10; tolerância de 13 centavos.
  assert.ok(Math.abs(out.totals.total_cost - 1_066_185_464_140.1) <= 0.13, `total ${out.totals.total_cost}`);
});

test('custo total acima de 2^53 − 1 centavos é recusado (PRICE 1 trilhão a 1000% a.m.)', () => {
  const out = run({ principal: 1e12, monthlyRatePct: 1000, termMonths: 12 });
  assert.equal(out.ok, false);
  assert.match(out.reason, /limite de representação/);
});

// Referência independente (Decimal, 200 dígitos): R$ 100 mi, pagamento único, 3,000000000049% a.m., 240 meses.
// Exato: 120.485.262.806,54. Arredondar a taxa para 3% daria 120.485.262.792,79 (diferença de R$ 13,75).
test('taxa com precisão de 12 casas é usada sem arredondamento: pagamento único exato a centavos', () => {
  const out = buildAmortizationSchedule({ system: 'bullet', principal: 100_000_000, monthlyRatePct: 3.000000000049, termMonths: 240 });
  assert.equal(out.ok, true);
  assert.equal(out.totals.total_cost, 120_485_262_806.54);
  const rounded = buildAmortizationSchedule({ system: 'bullet', principal: 100_000_000, monthlyRatePct: 3, termMonths: 240 });
  assert.equal(rounded.totals.total_cost, 120_485_262_792.79);
});

test('taxa com mais de 28 casas decimais em percentual é recusada, nunca arredondada', () => {
  const out = run({ monthlyRatePct: 1e-30 });
  assert.equal(out.ok, false);
  assert.match(out.reason, /28 casas decimais/);
});

test('taxa com 11 casas decimais em PRICE pequeno é usada exatamente', () => {
  const out = run({ principal: 1000, monthlyRatePct: 1.00000000001, termMonths: 12 });
  assert.equal(out.ok, true);
  assert.equal(out.first_installment, 88.85);
});

test('valor que não reproduz os centavos em reais é recusado, nunca apresentado arredondado', () => {
  // Caso reproduzido: R$ 999.999.999.999,07 a 110% a.m. por 6 meses, pagamento único.
  // Exato: 85.766.120.999.920,24; em Number, formatado, sai ...,23. Recusa explícita.
  const out = run({ system: 'bullet', principal: 999_999_999_999.07, monthlyRatePct: 110, termMonths: 6 });
  assert.equal(out.ok, false);
  assert.match(out.reason, /precisão de centavos exatos/);
  assert.equal('rows' in out, false);
});

test('apresentação em reais: só centavos que a formatação com duas casas reproduz exatamente', () => {
  assert.equal(presentable(106618546414010n), 1066185464140.1);
  assert.equal(presentable(0n), 0);
  assert.equal(presentable(-5n), -0.05);
  // 85.766.120.999.920,24 não reproduz os centavos em Number: recusado.
  assert.equal(presentable(8576612099992024n), null);
});

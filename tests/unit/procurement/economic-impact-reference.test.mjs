import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { projectDiServiceImpact } from '../../../lib/finance/di-impact.mjs';

// Benchmark de impacto DI (ARA-27) contra referência independente em decimal de 80 dígitos
// (tests/fixtures/economic-impact/generate_reference.py). Nenhum código do motor participa da referência.
//
// Tolerância derivada da precisão declarada do motor. O fator de DI (diário, a 8 casas, como na
// convenção B3), o fator de spread e a taxa efetiva do período são quantizados a 8 casas na fração:
// a taxa de período tem erro de até 1e-8, então o juro de um período erra no máximo principal x 1e-8.
// Somado ao arredondamento de centavos (R$ 0,01 por parcela), a tolerância por vencimento é
// principal x 1e-8 + R$ 0,01. O desvio de centavos do saldo (até 1 centavo por período, absorvido
// pelo último vencimento) entra no último vencimento e nos totais. Erro acima disso é defeito.

const REF = JSON.parse(fs.readFileSync(new URL('../../../tests/fixtures/economic-impact/reference-cases.json', import.meta.url), 'utf8'));
const CASES = REF.cases;

const toCents = (text) => {
  const negative = text.startsWith('-');
  const [whole, fraction = '00'] = (negative ? text.slice(1) : text).split('.');
  const value = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return negative ? -value : value;
};
const absCents = (a, b) => (a > b ? a - b : b - a);

function exposureFor(index, c) {
  return {
    classification: 'calculable_di_252',
    facility_id: `synthetic-${index}`,
    contract_id: 'synthetic-contract',
    contract_version: 1,
    currency: 'BRL',
    declared_terms: {
      di_percentage: c.percentage,
      di_convention: 'di_252_effective_multiplicative',
      spread_pct_year: c.spread_pct_year,
      di_calendar_holidays: c.holidays.length
    },
    balance: { as_of: '2026-11-30', recorded_at: '2026-12-01T00:00:00Z', outstanding: c.principal },
    indexer: 'cdi'
  };
}

function premisesFor(c) {
  return {
    startDate: c.start_date,
    termMonths: c.term_months,
    system: c.system,
    holidays: c.holidays.length ? c.holidays.join(',') : 'nenhum',
    source: 'referência sintética independente'
  };
}

test(`benchmark: ${CASES.length} casos rotulados, com recusas esperadas`, () => {
  assert.ok(CASES.length >= 30, 'guideline: benchmark inicial de pelo menos 30 casos');
  const categories = new Set(CASES.map((c) => c.category));
  for (const required of ['cdi_constante', 'choque', 'saldo_parcial', 'calendario', 'spread', 'convencao', 'extremo', 'cdi_zero']) {
    assert.ok(categories.has(required), `categoria coberta: ${required}`);
  }
  assert.ok(CASES.filter((c) => c.expected.refused).length >= 2, 'recusas explícitas cobertas');
  assert.ok(new Set(CASES.map((c) => c.term_months)).size >= 3, 'horizontes distintos');
  assert.ok(new Set(CASES.map((c) => c.system)).size === 3, 'PRICE, SAC e bullet');
});

for (const [index, c] of CASES.entries()) {
  test(`caso ${String(index).padStart(2, '0')} ${c.description}`, () => {
    const result = projectDiServiceImpact({
      exposure: exposureFor(index, c),
      premises: premisesFor(c),
      baselineAnnualDiPct: c.baseline_annual_di_pct,
      alternativeAnnualDiPct: c.alternative_annual_di_pct
    });
    if (c.expected.refused) {
      assert.equal(result.ok, false, 'caso fora do limite deve ser recusado, não calculado');
      return;
    }
    assert.equal(result.ok, true, result.reason);
    const e = c.expected;
    const principal = Number(c.principal);
    const perPeriodTol = principal * 1e-8 + 0.01;
    const driftTol = c.term_months * 0.01;
    const totalTol = c.term_months * perPeriodTol + driftTol;
    assert.equal(result.payments.length, c.term_months, 'um vencimento por mês de prazo');

    for (const side of ['baseline', 'alternative']) {
      result.payments.forEach((row, k) => {
        const diff = absCents(toCents(row[side].installment), toCents(e[side].installments[k]));
        const tol = k === c.term_months - 1 ? perPeriodTol + driftTol : perPeriodTol;
        assert.ok(Number(diff) / 100 <= tol, `${side} parcela ${k + 1}: diferença ${Number(diff) / 100} acima de ${tol}`);
      });
      const installments = Number(toCents(result[side].installments) - toCents(e[side].installments_total)) / 100;
      const interest = Number(toCents(result[side].interest) - toCents(e[side].interest_total)) / 100;
      assert.ok(Math.abs(installments) <= totalTol, `${side} total de parcelas: ${installments} acima de ${totalTol}`);
      assert.ok(Math.abs(interest) <= totalTol, `${side} total de juros: ${interest} acima de ${totalTol}`);
    }
    const delta = Number(toCents(result.delta.installments) - toCents(e.delta_installments_total)) / 100;
    assert.ok(Math.abs(delta) <= 2 * totalTol, `delta de parcelas: ${delta} acima de ${2 * totalTol}`);
    // Invariante exata em centavos: em cada vencimento, parcela = juros + principal.
    for (const row of result.payments) {
      for (const side of ['baseline', 'alternative']) {
        assert.equal(toCents(row[side].installment), toCents(row[side].interest) + toCents(row[side].principal), `${side}: parcela = juros + principal`);
      }
    }
    assert.equal(result.labels.realized, null);
    assert.equal(result.labels.direct_contractual_impact, false);
  });
}

test('tolerância é apertada: erro de um dia útil em R$ 2,5 mi é detectado', () => {
  const c = CASES.find((item) => item.description === 'price 12m, constante');
  const shifted = { ...c, start_date: '2026-12-02' };
  const result = projectDiServiceImpact({
    exposure: exposureFor(999, c),
    premises: premisesFor(shifted),
    baselineAnnualDiPct: c.baseline_annual_di_pct,
    alternativeAnnualDiPct: c.alternative_annual_di_pct
  });
  assert.equal(result.ok, true);
  const totalTol = c.term_months * (Number(c.principal) * 1e-8 + 0.01) + c.term_months * 0.01;
  const gap = Math.abs(Number(toCents(result.baseline.installments) - toCents(c.expected.baseline.installments_total)) / 100);
  assert.ok(gap > totalTol, `calendário deslocado deve ultrapassar a tolerância (${gap} x ${totalTol})`);
});


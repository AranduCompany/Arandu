import assert from 'node:assert/strict';
import test from 'node:test';
import { projectDiServiceImpact, DI_IMPACT_METHODOLOGY } from '../../../lib/finance/di-impact.mjs';
import { CASES } from '../../fixtures/economic-impact/cases.mjs';

const exposureOf = (outstanding = '100000.00', extra = {}) => ({
  classification: 'calculable_di_252', facility_id: 'f1', contract_id: 'c1', contract_version: 1, currency: 'BRL',
  declared_terms: { di_percentage: '100', di_convention: 'di_252_effective_multiplicative', spread_pct_year: '0', di_calendar_holidays: 0 },
  balance: { as_of: '2024-01-01', recorded_at: '2024-01-02T10:00:00Z', outstanding },
  ...extra
});
const premisesOf = (overrides = {}) => ({
  startDate: '2024-01-02', termMonths: 1, system: 'bullet', holidays: 'nenhum', source: 'Premissa sintética', ...overrides
});
const run = (overrides = {}) => projectDiServiceImpact({
  exposure: exposureOf(), premises: premisesOf(), baselineAnnualDiPct: '10', alternativeAnnualDiPct: '12', ...overrides
});
const toCents = (text) => Math.round(Number(text) * 100);

// ------------------------------------------------ referência independente (float)
// Dias úteis contados pelo próprio teste: segunda a sexta, exceto feriados declarados.
function businessDays(fromMs, toMs, holidays) {
  let count = 0;
  for (let t = fromMs; t < toMs; t += 86400000) {
    const day = new Date(t);
    const weekday = day.getUTCDay();
    if (weekday !== 0 && weekday !== 6 && !holidays.has(day.toISOString().slice(0, 10))) count += 1;
  }
  return count;
}
// Taxa diária 252 arredondada a 8 casas, como no motor.
const dailyRate = (annualPct) => Number((Math.pow(1 + Number(annualPct) / 100, 1 / 252) - 1).toFixed(8));
// Fator do período: CDI e spread capitalizados diariamente no calendário.
function periodRates(caseDef, annualPct) {
  const holidays = new Set(caseDef.premises.holidays === 'nenhum' ? [] : caseDef.premises.holidays.split(','));
  const start = new Date(`${caseDef.premises.startDate}T00:00:00Z`);
  const spread = Number(caseDef.exposure.declared_terms.spread_pct_year) / 100;
  const rates = [];
  for (let k = 0; k < caseDef.premises.termMonths; k += 1) {
    const from = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + k, start.getUTCDate());
    const to = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + k + 1, start.getUTCDate());
    const days = businessDays(from, to, holidays);
    const di = Math.pow(1 + Number(caseDef.exposure.declared_terms.di_percentage) / 100 * dailyRate(annualPct), days);
    const sp = Math.pow(1 + Number(Number(dailyRate(spread * 100 || 0)).toFixed(8)), days);
    rates.push(di * sp - 1);
  }
  return rates;
}

for (const caseDef of CASES.filter((item) => item.premises.system !== 'price')) {
  test(`caso sintético ${caseDef.id}: resultado confere com referência independente`, () => {
    const result = projectDiServiceImpact({
      exposure: caseDef.exposure, premises: caseDef.premises,
      baselineAnnualDiPct: caseDef.baseline, alternativeAnnualDiPct: caseDef.alternative
    });
    assert.equal(result.ok, true, result.reason);
    const principal = Number(caseDef.exposure.balance.outstanding);
    const basePeriods = periodRates(caseDef, caseDef.baseline);
    if (caseDef.premises.system === 'bullet') {
      // Pagamento único: principal × fator do período.
      const expected = principal * basePeriods[0] + principal;
      assert.ok(Math.abs(Number(result.baseline.installments) - expected) < 0.01, `ref ${expected} vs ${result.baseline.installments}`);
    } else {
      // SAC: amortização constante; juros sobre saldo devedor a cada período.
      let balance = principal;
      const n = caseDef.premises.termMonths;
      const expectedTotal = (() => {
        let total = 0;
        const rates = periodRates(caseDef, caseDef.baseline);
        for (let k = 0; k < n; k += 1) {
          const interest = balance * rates[k];
          total += principal / n + interest;
          balance -= principal / n;
        }
        return total;
      })();
      assert.ok(Math.abs(Number(result.baseline.installments) - expectedTotal) < 0.5, `ref ${expectedTotal} vs ${result.baseline.installments}`);
    }
  });
}

test('caso PRICE: invariantes de principal e juros, sem referência fechada', () => {
  const caseDef = CASES.find((item) => item.premises.system === 'price');
  const result = projectDiServiceImpact({
    exposure: caseDef.exposure, premises: caseDef.premises,
    baselineAnnualDiPct: caseDef.baseline, alternativeAnnualDiPct: caseDef.alternative
  });
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.payments.length, 12);
  assert.ok(Math.abs(Number(result.baseline.principal) - 250000) < 0.05, `principal base ${result.baseline.principal}`);
  assert.ok(Math.abs(Number(result.alternative.principal) - 250000) < 0.05, `principal alt ${result.alternative.principal}`);
  assert.equal(result.delta.principal_cents, 0);
  assert.equal(result.delta.installments_cents, result.delta.interest_cents, 'diferença de parcelas = diferença de juros');
  assert.ok(result.delta.interest_cents > 0);
});

test('bullet com DI zero em ambos os cenários não gera diferença', () => {
  const caseDef = CASES.find((item) => item.id === 'zero-rates-bullet');
  const result = projectDiServiceImpact({
    exposure: caseDef.exposure, premises: caseDef.premises,
    baselineAnnualDiPct: caseDef.baseline, alternativeAnnualDiPct: caseDef.alternative
  });
  assert.equal(result.ok, true);
  assert.equal(result.delta.installments_cents, 0);
  assert.equal(result.delta.installments_percent, '0.0000');
  assert.equal(result.delta.interest_cents, 0);
});

test('bullet de referência: diferença absoluta e percentual com arredondamento meio para cima', () => {
  const result = run();
  assert.equal(result.ok, true);
  assert.equal(result.baseline.installments, '100873.70');
  assert.equal(result.alternative.installments, '101039.72');
  assert.equal(result.delta.installments, '166.02');
  assert.equal(result.delta.installments_percent, '0.1646');
  assert.equal(result.delta.interest, '166.02');
  assert.equal(result.delta.principal, '0.00');
});

test('decomposição por vencimento: parcela = juros + principal em cada cenário', () => {
  const result = run();
  for (const row of result.payments) {
    assert.equal(toCents(row.baseline.installment), toCents(row.baseline.interest) + toCents(row.baseline.principal));
    assert.equal(toCents(row.alternative.installment), toCents(row.alternative.interest) + toCents(row.alternative.principal));
  }
});

test('rótulos separam cenário, contrafactual, impacto contratual direto e premissa', () => {
  const result = run();
  assert.equal(result.methodology, DI_IMPACT_METHODOLOGY);
  assert.equal(result.labels.realized, null);
  assert.equal(result.labels.direct_contractual_impact, false);
  assert.equal(result.labels.premise_dependent_estimate, true);
  assert.equal(result.labels.counterfactual.annual_di_pct, '10');
  assert.equal(result.labels.scenario.annual_di_pct, '12');
  assert.ok(result.limitations.includes('schedule_is_declared_premise_not_contract'));
  assert.ok(result.limitations.includes('payments_only_at_period_end'));
});

test('sensibilidade é monotônica e limitada', () => {
  const result = run({ sensitivityAnnualDiPct: ['10', '12', '15', '20'] });
  assert.deepEqual(result.sensitivity.map((row) => row.status), ['ok', 'ok', 'ok', 'ok']);
  const deltas = result.sensitivity.map((row) => row.delta_cents);
  assert.deepEqual(deltas, [...deltas].sort((a, b) => a - b));
  assert.equal(result.sensitivity[1].delta_cents, 16602);
  assert.equal(run({ sensitivityAnnualDiPct: Array(11).fill('10') }).reason, 'sensitivity_too_large');
});

test('horizonte longo de 120 meses mantém o principal e produz diferença positiva', () => {
  const result = run({
    exposure: exposureOf('2500000.00'),
    premises: premisesOf({ termMonths: 120, system: 'price' }),
    baselineAnnualDiPct: '10', alternativeAnnualDiPct: '14'
  });
  assert.equal(result.ok, true);
  assert.equal(result.payments.length, 120);
  assert.ok(Math.abs(Number(result.baseline.principal) - 2500000) < 0.5);
  assert.ok(Number(result.delta.interest) > 0);
});

test('recusa exposição não calculável, moeda fora de escopo e saldo ausente', () => {
  assert.equal(run({ exposure: exposureOf('1', { classification: 'candidate_incomplete' }) }).reason, 'exposure_not_calculable');
  assert.equal(run({ exposure: exposureOf('1', { classification: 'confirmed_calculable' }) }).reason, 'exposure_not_calculable');
  assert.equal(run({ exposure: exposureOf('1', { currency: 'USD' }) }).reason, 'currency_outside_scope');
  assert.equal(run({ exposure: exposureOf(null) }).reason, 'balance_unavailable');
});

test('recusa convenção ausente e premissas inválidas sem presumir valores', () => {
  assert.equal(run({ exposure: exposureOf('1', { declared_terms: { di_percentage: '100', di_convention: null, spread_pct_year: '0' } }) }).reason, 'convention_unsupported');
  assert.equal(run({ premises: premisesOf({ system: 'customizada' }) }).reason, 'system_unsupported');
  assert.equal(run({ premises: premisesOf({ startDate: '2024-01-29' }) }).reason, 'start_date_invalid');
  assert.equal(run({ premises: premisesOf({ termMonths: 0 }) }).reason, 'term_invalid');
  assert.equal(run({ premises: premisesOf({ holidays: '2024-02-30' }) }).reason, 'calendar_invalid');
  assert.equal(run({ premises: premisesOf({ source: '  ' }) }).reason, 'source_required');
  assert.equal(run({ premises: null }).reason, 'premises_required');
});

test('recusa carência e liquidação fora do suporte, em vez de ignorar a premissa', () => {
  assert.equal(run({ premises: premisesOf({ graceMonths: 3 }) }).reason, 'grace_unsupported');
  assert.equal(run({ premises: premisesOf({ graceMonths: 0 }) }).ok, true);
  assert.equal(run({ premises: premisesOf({ settlement: 'daily' }) }).reason, 'settlement_unsupported');
  assert.equal(run({ premises: premisesOf({ settlement: 'period_end' }) }).ok, true);
});

test('tarifa fixa fica fora das parcelas e não altera o delta entre cenários', () => {
  const without = run();
  const withFees = run({ premises: premisesOf({ feesAmount: 500 }) });
  assert.equal(withFees.ok, true);
  assert.equal(withFees.premises.fees, '500.00');
  const { feesAmount, ...untold } = premisesOf({});
  assert.equal(run({ premises: untold }).premises.fees, null, 'não informada não é zero');
  assert.equal(withFees.baseline.installments, without.baseline.installments);
  assert.equal(withFees.delta.installments, without.delta.installments);
  assert.equal(run({ premises: premisesOf({ feesAmount: -1 }) }).reason, 'fees_invalid');
});

test('spread declarado entra na capitalização; calendário diferente altera o resultado', () => {
  const withSpread = run({ exposure: exposureOf('100000.00', { declared_terms: { di_percentage: '100', di_convention: 'di_252_effective_multiplicative', spread_pct_year: '2' } }) });
  assert.ok(withSpread.ok && withSpread.baseline.installments !== run().baseline.installments);
  const withHoliday = run({ premises: premisesOf({ holidays: '2024-01-15' }) });
  assert.ok(withHoliday.ok && withHoliday.baseline.installments !== run().baseline.installments);
});

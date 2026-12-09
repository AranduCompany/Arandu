import assert from 'node:assert/strict';
import test from 'node:test';
import { projectDiServiceImpact, DI_IMPACT_METHODOLOGY } from '../../../lib/finance/di-impact.mjs';

// Exposição no formato do Economic Digital Twin (somente campos usados pelo impacto).
const exposure = (overrides = {}) => ({
  classification: 'confirmed_calculable', facility_id: 'f1', contract_id: 'c1', contract_version: 1,
  currency: 'BRL',
  declared_terms: { di_percentage: '100', di_convention: 'di_252_effective_multiplicative', spread_pct_year: '0', di_calendar_holidays: 0 },
  balance: { as_of: '2024-01-01', recorded_at: '2024-01-02T10:00:00Z', outstanding: '100000.00' },
  ...overrides
});
const premises = (overrides = {}) => ({
  startDate: '2024-01-02', termMonths: 1, system: 'bullet', holidays: 'nenhum', source: 'Premissa sintética', ...overrides
});
const run = (overrides = {}) => projectDiServiceImpact({
  exposure: exposure(), premises: premises(), baselineAnnualDiPct: '10', alternativeAnnualDiPct: '12', ...overrides
});

test('pagamento único confere com referência independente (float, 23 dias úteis)', () => {
  const result = run();
  assert.equal(result.ok, true);
  // Referência independente: taxa a.a. → diária 252 arredondada a 8 casas → (1+d)^23.
  const daily = Number((Math.pow(1.10, 1 / 252) - 1).toFixed(8));
  const reference = 100000 * Math.pow(1 + daily, 23);
  assert.ok(Math.abs(Number(result.baseline.total) - reference) < 0.01, `ref ${reference} vs ${result.baseline.total}`);
  assert.equal(result.payments.length, 1);
  assert.equal(result.delta.absolute, '166.02');
  assert.equal(result.delta.absolute_cents, 16602);
  assert.equal(result.delta.percent, '0.1646');
});

test('mesmo DI nos dois cenários produz diferença zero e percentual zero', () => {
  const result = run({ alternativeAnnualDiPct: '10' });
  assert.equal(result.delta.absolute, '0.00');
  assert.equal(result.delta.percent, '0.0000');
});

test('taxa zero e taxa elevada são calculadas sem perda de monotonicidade', () => {
  const zero = run({ baselineAnnualDiPct: '0', alternativeAnnualDiPct: '0' });
  assert.equal(zero.delta.absolute_cents, 0);
  const high = run({ baselineAnnualDiPct: '10', alternativeAnnualDiPct: '100' });
  assert.ok(high.ok && high.delta.absolute_cents > 0);
});

test('séries de sensibilidade são monotônicas em relação ao DI do cenário', () => {
  const result = run({ sensitivityAnnualDiPct: ['10', '12', '15', '20'] });
  assert.deepEqual(result.sensitivity.map((row) => row.status), ['ok', 'ok', 'ok', 'ok']);
  const deltas = result.sensitivity.map((row) => row.delta_cents);
  assert.deepEqual(deltas, [...deltas].sort((a, b) => a - b));
  assert.equal(result.sensitivity[1].delta_cents, 16602);
});

test('horizonte longo com PRICE mantém pagamentos crescentes em relação à referência', () => {
  const result = run({ exposure: exposure({ balance: { as_of: '2024-01-01', recorded_at: '2024-01-02T10:00:00Z', outstanding: '2500000.00' } }),
    premises: premises({ termMonths: 60, system: 'price', holidays: '2024-03-29' }), baselineAnnualDiPct: '10', alternativeAnnualDiPct: '14' });
  assert.equal(result.ok, true);
  assert.equal(result.payments.length, 60);
  assert.ok(Number(result.delta.absolute) > 0);
  assert.ok(result.payments.every((row) => Number(row.delta) >= 0));
});

test('rotula separação entre cenário, contrafactual, impacto contratual e premissa', () => {
  const result = run();
  assert.equal(result.methodology, DI_IMPACT_METHODOLOGY);
  assert.equal(result.labels.realized, null);
  assert.equal(result.labels.direct_contractual_impact, false);
  assert.equal(result.labels.premise_dependent_estimate, true);
  assert.equal(result.labels.counterfactual.annual_di_pct, '10');
  assert.equal(result.labels.scenario.annual_di_pct, '12');
  assert.ok(result.limitations.includes('schedule_is_declared_premise_not_contract'));
});

test('recusa exposição fora de confirmada, moeda fora de escopo e saldo ausente', () => {
  assert.equal(run({ exposure: exposure({ classification: 'candidate_incomplete' }) }).reason, 'exposure_not_confirmed');
  assert.equal(run({ exposure: exposure({ currency: 'USD' }) }).reason, 'currency_outside_scope');
  assert.equal(run({ exposure: exposure({ balance: { as_of: '2024-01-01', recorded_at: 'x', outstanding: null } }) }).reason, 'balance_unavailable');
  assert.equal(run({ exposure: exposure({ balance: null }) }).reason, 'balance_unavailable');
});

test('recusa convenção ausente e premissas inválidas sem presumir valores', () => {
  assert.equal(run({ exposure: exposure({ declared_terms: { di_percentage: '100', di_convention: null, spread_pct_year: '0' } }) }).reason, 'convention_unsupported');
  assert.equal(run({ premises: premises({ system: 'customizada' }) }).reason, 'system_unsupported');
  assert.equal(run({ premises: premises({ startDate: '2024-01-29' }) }).reason, 'start_date_invalid');
  assert.equal(run({ premises: premises({ termMonths: 0 }) }).reason, 'term_invalid');
  assert.equal(run({ premises: premises({ holidays: '2024-02-30' }) }).reason, 'calendar_invalid');
  assert.equal(run({ premises: premises({ source: '  ' }) }).reason, 'source_required');
  assert.equal(run({ premises: null }).reason, 'premises_required');
  assert.equal(run({ sensitivityAnnualDiPct: Array(11).fill('10') }).reason, 'sensitivity_too_large');
});

test('spread declarado entra na capitalização; calendário diferente altera o resultado', () => {
  const withSpread = run({ exposure: exposure({ declared_terms: { di_percentage: '100', di_convention: 'di_252_effective_multiplicative', spread_pct_year: '2' } }) });
  assert.ok(withSpread.ok && withSpread.baseline.total !== run().baseline.total);
  const withHoliday = run({ premises: premises({ holidays: '2024-01-15' }) });
  assert.ok(withHoliday.ok && withHoliday.baseline.total !== run().baseline.total);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { projectDiExposureSnapshot } from '../../../lib/finance/economic-twin.mjs';
import { projectEconomicImpactReading, ECONOMIC_IMPACT_READ_METHODOLOGY } from '../../../lib/finance/economic-impact-read.mjs';
import { projectCovenantStress, COVENANT_STRESS_METHODOLOGY } from '../../../lib/finance/covenant-stress.mjs';

// ARA-27: margem de covenant de índice sob choque de DI. Dados sintéticos; referências calculadas à mão.

const OB = '00000000-0000-4000-8000-0000000000d1';
const OB2 = '00000000-0000-4000-8000-0000000000d2';
const AS_OF = '2026-10-30';

// Leitura sintética: 12 parcelas mensais de 250.000,00 (juros 100.000,00) no cenário observado e
// 262.500,00 (juros 112.500,00) no alternativo.
function reading({ periods = 12, coverage = {}, status = 'calculated' } = {}) {
  const maturities = Array.from({ length: periods }, (_, index) => {
    const month = new Date(Date.UTC(2026, 10 + index, 30)).toISOString().slice(0, 10);
    return {
      period_end: month, delta_installment: '12500.00',
      baseline_installment: '250000.00', alternative_installment: '262500.00',
      baseline_interest: '100000.00', alternative_interest: '112500.00', exposures: 1
    };
  });
  return {
    methodology: ECONOMIC_IMPACT_READ_METHODOLOGY, as_of: AS_OF,
    calculation: { status }, alternative: { shock_pp: '1.0000' },
    coverage: { incomplete_count: 0, unknown_balance_count: 0, ...coverage },
    maturities: status === 'calculated' ? maturities : null
  };
}

const covenant = (extra = {}) => ({
  obligation_id: OB, contract_id: 'c1', title: 'DSCR mínimo', kind: 'financial_covenant', status: 'active',
  metric: 'Índice de cobertura do serviço da dívida', operator: 'ge', threshold: '2.9000', unit: 'ratio', currency: null, ...extra
});
const premise = (extra = {}) => ({
  formula: 'debt_service_coverage', numerator_amount: '12000000.00', numerator_source: 'EBITDA 12m informado pela tesouraria',
  other_amount: '1000000.00', other_source: 'Serviço da dívida não DI, orçamento 2027', window_months: 12, ...extra
});

test('DSCR: 12.000.000 / (3.000.000 + 1.000.000) = 3,0000 e, sob choque, 12.000.000 / 4.150.000 = 2,8916', () => {
  const out = projectCovenantStress({ reading: reading(), covenants: [covenant()], premisesByCovenant: { [OB]: premise() } });
  assert.equal(out.ok, true);
  assert.equal(out.methodology, COVENANT_STRESS_METHODOLOGY);
  const [row] = out.covenants;
  assert.equal(row.status, 'evaluated');
  assert.equal(row.formula.di_component_baseline, '3000000.00');
  assert.equal(row.formula.di_component_alternative, '3150000.00');
  assert.equal(row.formula.window.periods, 12);
  assert.deepEqual(row.baseline, { ratio: '3.0000', denominator: '4000000.00', status: 'within_threshold', headroom: '0.1000' });
  assert.deepEqual(row.alternative, { ratio: '2.8916', denominator: '4150000.00', status: 'beyond_threshold', headroom: '-0.0084' });
  assert.equal(row.crosses_threshold_under_alternative, true);
  assert.equal(row.delta_ratio, '-0.1084');
  assert.equal(out.labels.compliance_determination, false);
  assert.equal(out.labels.realized, null);
});

test('cobertura de juros usa só os juros; janela menor conta só os períodos dentro dela', () => {
  const out = projectCovenantStress({
    reading: reading(), covenants: [covenant({ operator: 'gt', threshold: '3' })],
    premisesByCovenant: { [OB]: premise({ formula: 'interest_coverage', numerator_amount: '1800000.00', other_amount: '0.00', other_source: 'Sem outras dívidas com juros', window_months: 6 }) }
  });
  const [row] = out.covenants;
  assert.equal(row.formula.window.periods, 6);
  assert.equal(row.formula.window.through, '2027-04-30');
  assert.equal(row.baseline.ratio, '3.0000');
  assert.equal(row.baseline.status, 'beyond_threshold', '> 3 exige mais que 3,0000');
  assert.equal(row.alternative.ratio, '2.6667', '1.800.000 / 675.000 = 2,66666…, meia para cima');
});

test('premissa ausente ou incompleta não vira zero nem fórmula presumida', () => {
  const cases = [
    [undefined, 'formula_premises_missing'],
    [premise({ formula: 'net_debt_to_ebitda' }), 'formula_unsupported'],
    [premise({ numerator_amount: '12000000' }), 'numerator_invalid'],
    [premise({ numerator_amount: '-1.00' }), 'numerator_invalid'],
    [premise({ numerator_source: 'curto' }), 'numerator_source_missing'],
    [(({ other_amount, ...rest }) => rest)(premise()), 'other_amount_not_declared'],
    [premise({ other_source: '' }), 'other_source_missing'],
    [premise({ window_months: 0 }), 'window_invalid'],
    [premise({ window_months: 25 }), 'window_invalid']
  ];
  for (const [value, reason] of cases) {
    const out = projectCovenantStress({ reading: reading(), covenants: [covenant()], premisesByCovenant: { [OB]: value ?? null } });
    assert.equal(out.covenants[0].status, 'not_evaluated');
    assert.equal(out.covenants[0].reason, reason);
    assert.equal('baseline' in out.covenants[0], false);
  }
});

test('covenant registrado decide o que pode ser avaliado', () => {
  const run = (row) => projectCovenantStress({ reading: reading(), covenants: [row], premisesByCovenant: { [OB]: premise() } }).covenants[0].reason;
  assert.equal(run(covenant({ unit: 'amount', currency: 'BRL' })), 'unit_not_ratio');
  assert.equal(run(covenant({ kind: 'reporting_covenant' })), 'covenant_not_active_financial');
  assert.equal(run(covenant({ status: 'cancelled' })), 'covenant_not_active_financial');
  assert.equal(run(covenant({ threshold: '1.23456' })), 'threshold_not_supported');
  assert.equal(run(covenant({ out_of_scope_reason: 'covenant_outside_entity' })), 'covenant_outside_entity');
  const missing = projectCovenantStress({ reading: reading(), covenants: [], premisesByCovenant: { [OB2]: premise() } });
  assert.equal(missing.covenants[0].reason, 'covenant_not_found');
});

test('leitura sem cálculo ou com cobertura DI incompleta recusa a avaliação', () => {
  const run = (r) => projectCovenantStress({ reading: r, covenants: [covenant()], premisesByCovenant: { [OB]: premise() } }).covenants[0].reason;
  assert.equal(run(reading({ status: 'baseline_unavailable' })), 'impact_reading_unavailable');
  assert.equal(run(reading({ coverage: { incomplete_count: 1 } })), 'di_coverage_incomplete');
  assert.equal(run(reading({ coverage: { unknown_balance_count: 2 } })), 'di_coverage_incomplete');
  assert.equal(projectCovenantStress({ reading: { methodology: 'outra' } }).reason, 'reading_invalid');
  const zero = projectCovenantStress({ reading: reading({ periods: 0 }), covenants: [covenant()], premisesByCovenant: { [OB]: premise({ other_amount: '0.00' }) } });
  assert.equal(zero.covenants[0].reason, 'denominator_not_positive');
});

test('integração: a leitura real expõe por vencimento os componentes que somam os totais', () => {
  const ORG = '00000000-0000-4000-8000-0000000000b1';
  const ENT = '00000000-0000-4000-8000-00000000e0a1';
  const F1 = '00000000-0000-4000-8000-0000000000f1';
  const C1 = '00000000-0000-4000-8000-0000000000c1';
  const TERMS = { indexer: 'cdi', spread_pct_year: 2, di_percentage: 100, di_convention: 'di_252_effective_multiplicative', di_calendar: 'nenhum' };
  const snapshot = projectDiExposureSnapshot({
    organizationId: ORG, entityId: ENT, asOf: AS_OF, facilityHistory: [],
    facilities: [{ id: F1, organization_id: ORG, legal_entity_id: ENT, contract_id: C1, currency: 'BRL', indexer: 'cdi', spread_pct_year: '2.0000', status: 'active', name: 'f1', created_at: '2026-01-01T00:00:00Z' }],
    versions: [{ contract_id: C1, organization_id: ORG, version: 1, effective_from: '2026-01-01', recorded_at: '2026-01-02T10:00:00Z', terms: TERMS }],
    balances: [{ facility_id: F1, organization_id: ORG, as_of: '2026-09-30', recorded_at: '2026-10-01T09:00:00Z', outstanding_amount: '2500000.00' }]
  });
  const rows = [];
  for (let cursor = new Date(`${AS_OF}T00:00:00Z`); rows.length < 21; cursor = new Date(cursor.getTime() - 86400000)) {
    if (cursor.getUTCDay() !== 0 && cursor.getUTCDay() !== 6) rows.unshift({ data: cursor.toISOString().slice(0, 10).split('-').reverse().join('/'), valor: '0.050000' });
  }
  const real = projectEconomicImpactReading({
    snapshot, asOf: AS_OF, captures: [{ rows, collectedAt: '2026-10-30T23:00:00.000Z' }], shockPp: '1.0000',
    premisesByFacility: { [F1]: { startDate: '2026-11-01', termMonths: 12, system: 'price', holidays: 'nenhum', source: 'premissa sintética' } }
  });
  assert.equal(real.calculation.status, 'calculated');
  const total = (key) => real.maturities.reduce((sum, row) => sum + Math.round(Number(row[key]) * 100), 0);
  assert.equal(total('baseline_installment'), Math.round(Number(real.totals.baseline_installments) * 100));
  assert.equal(total('alternative_interest'), Math.round(Number(real.totals.alternative_interest) * 100));
  const out = projectCovenantStress({ reading: real, covenants: [covenant({ threshold: '1' })], premisesByCovenant: { [OB]: premise({ other_amount: '0.00', other_source: 'Sem outra dívida declarada', window_months: 24 }) } });
  const [row] = out.covenants;
  assert.equal(row.status, 'evaluated');
  assert.equal(row.formula.di_component_baseline, real.totals.baseline_installments, 'janela cobre todo o horizonte');
  assert.ok(Number(row.alternative.ratio) < Number(row.baseline.ratio), 'choque positivo reduz a cobertura');
});

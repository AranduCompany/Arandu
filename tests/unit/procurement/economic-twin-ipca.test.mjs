import assert from 'node:assert/strict';
import test from 'node:test';
import { projectDiExposureSnapshot } from '../../../lib/finance/economic-twin.mjs';
import { normalizeContractTerms } from '../../../lib/finance/contract-terms.mjs';
import { projectIpcaExposures, projectIpcaImpact } from '../../../lib/finance/economic-twin-ipca.mjs';

const ORG = 'org-a';
const ENT = 'ent-a';
const TERMS = {
  indexer: 'ipca', spread_pct_year: 6, ipca_convention: 'ipca_monthly_lag_real_12m_v1', ipca_lag_months: 1,
  ipca_negative_policy: 'allowed', amortization: 'bullet', currency: 'BRL', payment_schedule: 'Mensal; sem carência; pagamento: no fim do período'
};
const facility = (o) => ({
  id: 'i1', organization_id: ORG, legal_entity_id: ENT, status: 'active', currency: 'BRL', name: 'Debênture sintética', contract_id: 'c-i1',
  indexer: 'ipca', spread_pct_year: '6.0000', starts_on: '2026-03-15', maturity_on: '2027-03-15', amortization: 'bullet',
  created_at: '2026-01-01T00:00:00Z', ...o
});
const version = (o) => ({ contract_id: 'c-i1', organization_id: ORG, version: 1, effective_from: '2026-01-01', recorded_at: '2026-01-02T10:00:00Z', terms: TERMS, ...o });
const balance = (o) => ({ facility_id: 'i1', organization_id: ORG, as_of: '2026-10-15', recorded_at: '2026-10-16T09:00:00Z', outstanding_amount: '500000.00', ...o });
const obs = (competence, value) => ({ competence, value, known_at: '2026-10-20T00:00:00.000Z', basis: 'observed' });
const SCEN = [{ id: 'base', assumption: { kind: 'annual_pct', value: '4' } }, { id: 'alta', assumption: { kind: 'annual_pct', value: '8' } }];
const snap = ({ facilities = [facility()], versions = [version()], balances = [balance()], asOf = '2026-10-31' } = {}) =>
  projectDiExposureSnapshot({ organizationId: ORG, entityId: ENT, asOf, facilities, facilityHistory: [], versions, balances });
const row = (snapshot, id = 'i1') => projectIpcaExposures(snapshot).exposures.find((e) => e.facility_id === id);

test('operação IPCA com termos fechados é calculável e a agenda restante nasce do corte', () => {
  const r = row(snap());
  assert.equal(r.classification, 'calculable_ipca');
  assert.deepEqual(r.contract, { balance: '500000.00', firstPaymentCompetence: '2026-11', termMonths: 5, system: 'bullet', spreadPctYear: '6', lagMonths: 1, negativeAllowed: true });
});

test('a leitura DI continua tratando IPCA como fora do escopo DI', () => {
  const s = snap();
  assert.equal(s.exposures[0].classification, 'outside_di');
  assert.equal(s.summary.di_rows, 0);
});

test('convenção, defasagem e política de inflação negativa ausentes viram cobertura insuficiente, sem número', () => {
  const terms = { ...TERMS };
  delete terms.ipca_convention; delete terms.ipca_lag_months; delete terms.ipca_negative_policy;
  const r = row(snap({ versions: [version({ terms })] }));
  assert.equal(r.classification, 'candidate_incomplete');
  assert.deepEqual(r.missing_terms, ['ipca_convention', 'ipca_lag_months', 'ipca_negative_policy']);
  assert.equal(r.contract, null);
  const other = row(snap({ versions: [version({ terms: { ...TERMS, ipca_convention: 'ipca_pro_rata_du' } })] }));
  assert.deepEqual(other.missing_terms, ['ipca_convention_supported']);
});

test('divergências de contrato, spread, contrato compartilhado e moeda não são resolvidas por escolha', () => {
  assert.deepEqual(row(snap({ versions: [version({ terms: { ...TERMS, spread_pct_year: 7 } })] })).conflicts, ['spread_mismatch']);
  assert.deepEqual(row(snap({ versions: [version({ terms: { ...TERMS, indexer: 'cdi' } })] })).conflicts, ['indexer_mismatch']);
  assert.deepEqual(row(snap({ versions: [version({ terms: { ...TERMS, amortization: 'price' } })] })).conflicts, ['amortization_mismatch']);
  const shared = snap({ facilities: [facility(), facility({ id: 'i2' })], balances: [balance(), balance({ facility_id: 'i2' })] });
  assert.ok(row(shared).conflicts.includes('shared_contract_split_not_declared'));
  assert.ok(row(snap({ facilities: [facility({ currency: 'USD' })] })).missing_terms.includes('currency_brl'));
});

test('saldo ausente, divergente no mesmo instante ou anterior ao último vencimento impede o cálculo', () => {
  assert.ok(row(snap({ balances: [] })).missing_terms.includes('balance_known_at_cutoff'));
  const conflict = snap({ balances: [balance(), balance({ outstanding_amount: '1.00' })] });
  assert.ok(row(conflict).conflicts.includes('balance_conflict_same_instant'));
  assert.ok(row(snap({ balances: [balance({ as_of: '2026-09-01' })] })).missing_terms.includes('balance_older_than_last_due_date'));
});

test('alteração contratual: versão registrada depois do corte não vale; versão nova vale após o corte', () => {
  const v2 = version({ version: 2, recorded_at: '2026-11-20T00:00:00Z', terms: { ...TERMS, ipca_lag_months: 2 } });
  assert.equal(row(snap({ versions: [version(), v2], asOf: '2026-10-31' })).contract.lagMonths, 1);
  const later = balance({ as_of: '2026-11-15', recorded_at: '2026-11-16T09:00:00Z', outstanding_amount: '505000.00' });
  assert.equal(row(snap({ versions: [version(), v2], balances: [balance(), later], asOf: '2026-11-30' })).contract.lagMonths, 2);
});

test('carteira parcial: total só é consolidado quando todas as operações IPCA são calculáveis', () => {
  const noTerms = version({ contract_id: 'c-i2', terms: { indexer: 'ipca' } });
  const partial = projectIpcaExposures(snap({
    facilities: [facility(), facility({ id: 'i2', contract_id: 'c-i2' })], versions: [version(), noTerms], balances: [balance(), balance({ facility_id: 'i2' })]
  }));
  assert.equal(partial.coverage.status, 'partial');
  assert.equal(partial.coverage.calculable, 1);
  assert.equal(partial.coverage.total, 2);
  assert.equal(projectIpcaExposures(snap()).coverage.status, 'complete');
  assert.equal(projectIpcaExposures(snap({ facilities: [] })).coverage.status, 'no_ipca_exposure_registered');
});

test('impacto por operação: calculada, não calculável e refugo por observação ausente permanecem distintos', () => {
  const ok = projectIpcaImpact({ snapshot: snap(), observations: [obs('2026-10', '0.40')], cutoff: '2026-10-31T23:59:59.999Z', scenarios: SCEN });
  assert.equal(ok.results[0].status, 'calculated');
  assert.ok(ok.results[0].comparison.scenarios[1].delta_vs_base.service_cents > 0n);
  const gap = projectIpcaImpact({ snapshot: snap(), observations: [obs('2026-10', '0.40'), obs('2026-12', '0.30')], cutoff: '2026-10-31T23:59:59.999Z', scenarios: SCEN });
  assert.equal(gap.results[0].status, 'refused');
  assert.equal(gap.results[0].reason, 'observation_missing');
  const blocked = projectIpcaImpact({ snapshot: snap({ balances: [] }), observations: [], scenarios: SCEN });
  assert.equal(blocked.results[0].status, 'not_calculable');
});

test('o catálogo de termos aceita os campos IPCA e recusa valores fora do contrato fechado', () => {
  const ok = normalizeContractTerms('credit', { indexer: 'ipca', ipca_convention: 'ipca_monthly_lag_real_12m_v1', ipca_lag_months: 0, ipca_negative_policy: 'floor_zero' });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.rejected, []);
  assert.equal(ok.values.ipca_lag_months, 0);
  assert.equal(ok.values.ipca_negative_policy, 'floor_zero');
  for (const bad of [{ ipca_convention: 'pro_rata_du' }, { ipca_lag_months: 3 }, { ipca_lag_months: 1.5 }, { ipca_negative_policy: 'true' }]) {
    assert.ok(normalizeContractTerms('credit', bad).errors.length, JSON.stringify(bad));
  }
});

test('termos como os da operação IPCA sintética atual (sem convenção, defasagem e política) listam exatamente o que falta', () => {
  const seeded = { indexer: 'ipca', amortization: 'bullet', spread_pct_year: 6, currency: 'BRL', payment_schedule: 'Mensal; sem carência; pagamento: fim do período' };
  const r = row(snap({ versions: [version({ terms: seeded })] }));
  assert.equal(r.classification, 'candidate_incomplete');
  assert.deepEqual(r.missing_terms, ['ipca_convention', 'ipca_lag_months', 'ipca_negative_policy']);
  const complete = row(snap({ versions: [version({ terms: { ...seeded, ipca_convention: 'ipca_monthly_lag_real_12m_v1', ipca_lag_months: 1, ipca_negative_policy: 'allowed' } })] }));
  assert.equal(complete.classification, 'calculable_ipca');
});

test('vencimento que passou, dia depois do 28 e prazo longo têm motivo próprio: não são datas a corrigir', () => {
  const missing = (over) => row(snap({ facilities: [facility(over)] })).missing_terms;
  assert.deepEqual(missing({ starts_on: '2026-03-30', maturity_on: '2027-03-30' }), ['due_day_after_28']);
  assert.deepEqual(missing({ starts_on: '2026-03-15', maturity_on: '2040-03-15' }), ['term_over_120_months']);
  assert.deepEqual(missing({ starts_on: '2025-03-15', maturity_on: '2026-09-15' }), ['maturity_passed']);
  assert.deepEqual(missing({ starts_on: '2026-03-15', maturity_on: '2027-03-16' }), ['term_dates']);
});

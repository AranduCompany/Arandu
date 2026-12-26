import test from 'node:test';
import assert from 'node:assert/strict';
import { batchIndexers, contractFromOperation, indexersText, operationsWithoutContract } from '../../../lib/finance/contract-batch.mjs';
import { normalizeContractTerms } from '../../../lib/finance/contract-terms.mjs';
import { projectDiExposureSnapshot } from '../../../lib/finance/economic-twin.mjs';
import { projectIpcaExposures } from '../../../lib/finance/economic-twin-ipca.mjs';

// Contratos de várias operações em CDI e IPCA (ARA-34). Dados sintéticos.
const BANK = '00000000-0000-4000-8000-000000000003', ENT = '00000000-0000-4000-8000-000000000002';
const op = (over = {}) => ({ id: 'f1', name: 'Giro', status: 'active', indexer: 'cdi', provider_id: BANK, legal_entity_id: ENT, contract_id: null, currency: 'BRL', principal_amount: 1000000,
  spread_pct_year: 2.1, amortization: 'sac', starts_on: '2026-03-01', maturity_on: '2027-03-01', source_reference: 'Contrato CCB-X1', ...over });
const INPUT = { di_percentage: '100', spread_pct_year: '2.1', starts_on: '2026-03-01', ends_on: '2027-03-01', notice: '' };
const SHARED = { convention: 'di_252_effective_multiplicative', calendar: 'national', notice: '30' };

test('entram só operações ativas em CDI ou IPCA sem contrato; contrato sem operação na mesma instituição e empresa é avisado', () => {
  const rows = operationsWithoutContract([op({ id: 'b', name: 'B' }), op({ id: 'a', name: 'A' }), op({ id: 'x', indexer: 'ipca', name: 'C' }), op({ id: 'p', indexer: 'pre' }), op({ id: 'y', status: 'matured' }), op({ id: 'z', contract_id: 'c1' }), op({ id: 'w', indexer: null })], []);
  assert.deepEqual(rows.map((row) => [row.facility.id, row.existing]), [['a', 0], ['b', 0], ['x', 0]]);
  const contract = (over) => ({ id: 'c2', provider_id: BANK, legal_entity_id: ENT, product: 'credit', ...over });
  const existing = (contracts) => operationsWithoutContract([op(), op({ id: 'z', contract_id: 'c1' })], contracts)[0].existing;
  assert.equal(existing([contract({})]), 1);
  assert.equal(existing([contract({ id: 'c1' }), contract({ legal_entity_id: null }), contract({ product: 'acquiring' }), contract({ provider_id: 'outra' })]), 0);
});

test('o que a operação informa vem dela; o resto é o declarado, e o conjunto passa no catálogo de termos', () => {
  const { material, errors, notes } = contractFromOperation(op(), INPUT, SHARED);
  assert.deepEqual([errors, notes], [{}, []]);
  assert.deepEqual([material.title, material.starts_on, material.ends_on, material.renewal_notice_days, material.legal_entity_id], ['Giro', '2026-03-01', '2027-03-01', 30, ENT]);
  assert.deepEqual([material.terms.contract_number, material.terms.di_percentage, material.terms.spread_pct_year, material.terms.amortization], ['CCB-X1', 100, 2.1, 'sac']);
  assert.match(material.terms.di_calendar, /2026-04-03.*2026-12-25.*2027-01-01/);
  assert.deepEqual(normalizeContractTerms('credit', material.terms).errors ?? [], []);
  assert.equal(contractFromOperation(op(), { ...INPUT, notice: '0' }, SHARED).material.renewal_notice_days, 0, 'o valor do contrato vale mais que o de todos, inclusive zero');
  assert.equal(contractFromOperation(op(), INPUT, { ...SHARED, calendar: 'none' }).material.terms.di_calendar, 'nenhum');
});

test('nada que falta é presumido: cada campo diz o que informar', () => {
  const out = contractFromOperation(op({ spread_pct_year: null }), { di_percentage: '', spread_pct_year: '', starts_on: '', ends_on: '', notice: '' }, { convention: '', calendar: '', notice: '' });
  assert.equal(out.material, null);
  assert.deepEqual(Object.keys(out.errors).sort(), ['calendar', 'convention', 'di_percentage', 'ends_on', 'notice', 'spread_pct_year', 'starts_on']);
  const error = (input, shared = {}) => Object.keys(contractFromOperation(op(), { ...INPUT, ...input }, { ...SHARED, ...shared }).errors);
  assert.deepEqual(error({ di_percentage: '0' }), ['di_percentage']);
  assert.deepEqual(error({ di_percentage: '110,5x' }), ['di_percentage']);
  assert.deepEqual(error({ di_percentage: '100.12345' }), ['di_percentage']);
  assert.deepEqual(error({ spread_pct_year: '-1' }), ['spread_pct_year']);
  assert.deepEqual(error({ ends_on: '2025-01-01' }), ['ends_on']);
  assert.deepEqual(error({ notice: '1.5' }), ['notice']);
  assert.deepEqual(error({ ends_on: '2060-01-01' }), ['ends_on'], 'calendário que não cabe no termo não é cortado');
  assert.deepEqual(error({}, { calendar: 'toString' }), ['calendar']);
});

test('spread diferente do cadastro é avisado: o Twin trataria como conflito', () => {
  assert.equal(contractFromOperation(op(), { ...INPUT, spread_pct_year: '2.4' }, SHARED).notes.length, 1);
  assert.equal(contractFromOperation(op({ spread_pct_year: null }), { ...INPUT, spread_pct_year: '2.4' }, SHARED).notes.length, 0);
});

test('a lacuna corrigida muda a cobertura: a operação passa de incompleta a calculável no Twin', () => {
  const stamp = '2026-12-01T10:00:00Z';
  const read = (facility, versions) => projectDiExposureSnapshot({ organizationId: 'org', entityId: ENT, asOf: '2026-12-10', facilities: [{ ...facility, organization_id: 'org', created_at: stamp }], versions,
    balances: [{ facility_id: 'f1', organization_id: 'org', as_of: '2026-11-30', recorded_at: stamp, outstanding_amount: '800000.00' }] }).exposures[0];
  const before = read(op(), []);
  assert.deepEqual([before.classification, before.missing_terms], ['candidate_incomplete', ['contract']]);
  const { material } = contractFromOperation(op(), INPUT, SHARED);
  const after = read(op({ contract_id: 'c1' }), [{ contract_id: 'c1', organization_id: 'org', version: 1, effective_from: material.starts_on, recorded_at: stamp, terms: material.terms }]);
  assert.deepEqual([after.classification, after.missing_terms, after.conflicts], ['calculable_di_252', [], []]);
});

const REAL = { spread_pct_year: '6.5', amortization: 'sac', starts_on: '2026-03-01', ends_on: '2028-03-01', notice: '' };
const REAL_SHARED = { ipca_convention: 'ipca_monthly_lag_real_12m_v1', ipca_lag_months: '1', ipca_negative_policy: 'floor_zero', payments: 'monthly', notice: '30' };
const debenture = (over = {}) => op({ indexer: 'ipca', name: 'Debênture', spread_pct_year: 6.5, maturity_on: '2028-03-01', ...over });

test('IPCA: os termos do índice entram, os do CDI não, e a operação passa de incompleta a calculável no Twin', () => {
  const { material, errors, notes } = contractFromOperation(debenture(), REAL, REAL_SHARED);
  assert.deepEqual([errors, notes], [{}, []]);
  assert.deepEqual(normalizeContractTerms('credit', material.terms).errors ?? [], []);
  assert.deepEqual([material.terms.indexer, material.terms.spread_pct_year, material.terms.ipca_lag_months, material.terms.ipca_negative_policy], ['ipca', 6.5, 1, 'floor_zero']);
  assert.equal(Object.keys(material.terms).some((key) => key.startsWith('di_')), false);
  const stamp = '2026-12-01T10:00:00Z';
  const read = (facility, versions) => projectIpcaExposures(projectDiExposureSnapshot({ organizationId: 'org', entityId: ENT, asOf: '2026-12-10', facilities: [{ ...facility, organization_id: 'org', created_at: stamp }], versions,
    balances: [{ facility_id: 'f1', organization_id: 'org', as_of: '2026-12-01', recorded_at: stamp, outstanding_amount: '800000.00' }] })).exposures[0];
  assert.deepEqual([read(debenture(), []).classification, read(debenture(), []).missing_terms], ['candidate_incomplete', ['contract']]);
  const version = (terms) => [{ contract_id: 'c1', organization_id: 'org', version: 1, effective_from: material.starts_on, recorded_at: stamp, terms }];
  const after = read(debenture({ contract_id: 'c1' }), version(material.terms));
  assert.deepEqual([after.classification, after.missing_terms, after.conflicts], ['calculable_ipca', [], []]);
  // Quem não paga todo mês é registrado como é: o cálculo não trata como mensal, e a tela avisa antes de gravar.
  const other = contractFromOperation(debenture(), REAL, { ...REAL_SHARED, payments: 'other' });
  assert.equal(other.material.terms.payment_schedule, undefined);
  assert.match(other.notes[0], /Sem pagamento mensal/);
  assert.deepEqual(read(debenture({ contract_id: 'c1' }), version(other.material.terms)).missing_terms, ['payment_schedule_monthly_period_end']);
});

test('IPCA: nada que falta é presumido, e o que diverge da operação é avisado', () => {
  const out = contractFromOperation(debenture({ amortization: null }), { spread_pct_year: '', amortization: '', starts_on: '', ends_on: '', notice: '' }, { notice: '' });
  assert.equal(out.material, null);
  assert.deepEqual(Object.keys(out.errors).sort(), ['amortization', 'ends_on', 'ipca_convention', 'ipca_lag_months', 'ipca_negative_policy', 'notice', 'payments', 'spread_pct_year', 'starts_on']);
  const error = (shared) => Object.keys(contractFromOperation(debenture(), REAL, { ...REAL_SHARED, ...shared }).errors);
  assert.deepEqual([error({ ipca_lag_months: '' }), error({ ipca_lag_months: '3' }), error({ ipca_negative_policy: 'x' }), error({ payments: 'toString' })], [['ipca_lag_months'], ['ipca_lag_months'], ['ipca_negative_policy'], ['payments']]);
  assert.equal(contractFromOperation(debenture(), { ...REAL, spread_pct_year: '0' }, { ...REAL_SHARED, ipca_lag_months: '0' }).material.terms.ipca_lag_months, 0, 'zero declarado é zero, não falta');
  assert.match(contractFromOperation(debenture(), { ...REAL, spread_pct_year: '7' }, REAL_SHARED).notes[0], /^Spread diferente/);
  assert.match(contractFromOperation(debenture(), { ...REAL, amortization: 'price' }, REAL_SHARED).notes[0], /^Amortização diferente/);
  assert.match(contractFromOperation(debenture({ amortization: null }), { ...REAL, amortization: 'customizada' }, REAL_SHARED).notes[0], /ainda não calcula/);
});

test('a tela fala só dos índices presentes', () => {
  assert.deepEqual([indexersText(batchIndexers([debenture(), op()])), indexersText(batchIndexers([debenture()])), indexersText(batchIndexers([]))], ['CDI e IPCA', 'IPCA', 'CDI e IPCA']);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { projectDiExposureSnapshot, DI_TWIN_CLASSIFICATIONS } from '../../../lib/finance/economic-twin.mjs';
import { normalizeContractTerms, parseDiCalendar } from '../../../lib/finance/contract-terms.mjs';

const ORG = 'org-a';
const ENT = 'ent-a';
const DI_TERMS = {
  indexer: 'cdi', spread_pct_year: 2, di_percentage: '100',
  di_convention: 'di_252_effective_multiplicative', di_calendar: 'nenhum', currency: 'BRL'
};
const facility = (overrides) => ({
  id: 'f1', organization_id: ORG, legal_entity_id: ENT, status: 'active', currency: 'BRL',
  name: 'Linha sintética', contract_id: 'c1', indexer: 'cdi', spread_pct_year: 2, ...overrides
});
const version = (overrides) => ({
  contract_id: 'c1', organization_id: ORG, version: 1, effective_from: '2026-01-01',
  recorded_at: '2026-01-02T10:00:00Z', terms: DI_TERMS, ...overrides
});
const balance = (overrides) => ({
  facility_id: 'f1', organization_id: ORG, as_of: '2026-09-30',
  recorded_at: '2026-10-01T09:00:00Z', outstanding_amount: 1000000.5, ...overrides
});
const snap = ({ facilities = [facility()], versions = [version()], balances = [balance()], asOf = '2026-10-31' } = {}) =>
  projectDiExposureSnapshot({ organizationId: ORG, entityId: ENT, asOf, facilities, versions, balances });
const byId = (result, id) => result.exposures.find((row) => row.facility_id === id);

test('exposição CDI com termos comprovados e saldo conhecido é calculável', () => {
  const result = snap();
  const row = byId(result, 'f1');
  assert.equal(row.classification, 'confirmed_calculable');
  assert.deepEqual(row.missing_terms, []);
  assert.deepEqual(row.conflicts, []);
  assert.equal(row.balance.outstanding, '1000000.50');
  assert.equal(row.contract_version, 1);
  assert.equal(result.methodology, 'economic-twin-di-exposure-v1');
  assert.equal(result.cutoff, '2026-10-31T23:59:59.999Z');
});

test('saldo revisado depois do corte não altera a análise histórica', () => {
  const revised = balance({ recorded_at: '2026-11-15T08:00:00Z', outstanding_amount: 999 });
  assert.equal(byId(snap({ balances: [balance(), revised], asOf: '2026-10-31' }), 'f1').balance.outstanding, '1000000.50');
  assert.equal(byId(snap({ balances: [balance(), revised], asOf: '2026-11-30' }), 'f1').balance.outstanding, '999.00');
});

test('saldo com data de competência posterior ao corte é ignorado', () => {
  const later = balance({ as_of: '2026-11-01', recorded_at: '2026-10-02T00:00:00Z', outstanding_amount: 7 });
  assert.equal(byId(snap({ balances: [balance(), later], asOf: '2026-10-31' }), 'f1').balance.outstanding, '1000000.50');
});

test('versão contratual registrada após o corte não é usada; prevalece a conhecida', () => {
  const v2 = version({ version: 2, effective_from: '2026-03-01', recorded_at: '2026-11-01T00:00:00Z', terms: { ...DI_TERMS, di_percentage: '110' } });
  const row = byId(snap({ versions: [version(), v2] }), 'f1');
  assert.equal(row.contract_version, 1);
  assert.equal(row.declared_terms.di_percentage, '100');
  assert.equal(row.classification, 'confirmed_calculable');
});

test('saldo sem instante de registro comprovado não é usado', () => {
  const row = byId(snap({ balances: [balance({ recorded_at: null })] }), 'f1');
  assert.equal(row.balance, null);
  assert.deepEqual(row.missing_terms, ['balance_known_at_cutoff']);
  assert.equal(row.classification, 'candidate_incomplete');
});

test('falta de percentual e calendário gera candidata incompleta, sem presumir valores', () => {
  const terms = { ...DI_TERMS };
  delete terms.di_percentage;
  delete terms.di_calendar;
  const result = snap({ versions: [version({ terms })] });
  const row = byId(result, 'f1');
  assert.equal(row.classification, 'candidate_incomplete');
  assert.deepEqual(row.missing_terms, ['di_calendar', 'di_percentage']);
  assert.equal(row.declared_terms.di_percentage, null);
  assert.equal(result.summary.counts.candidate_incomplete, 1);
});

test('facility CDI sem contrato ou sem versão conhecida é candidata incompleta', () => {
  assert.deepEqual(byId(snap({ facilities: [facility({ contract_id: null })] }), 'f1').missing_terms, ['contract']);
  assert.deepEqual(byId(snap({ versions: [] }), 'f1').missing_terms, ['contract_version_known_at_cutoff']);
});

test('saldo nulo fica indisponível, nunca zero, e não entra nos totais', () => {
  const result = snap({ balances: [balance({ outstanding_amount: null })] });
  const row = byId(result, 'f1');
  assert.equal(row.balance.outstanding, null);
  assert.deepEqual(row.missing_terms, ['balance_amount_unavailable']);
  assert.equal(result.summary.unavailable_balance_count, 1);
  assert.deepEqual(result.summary.outstanding_by_currency, {});
});

test('separa indexador fora do DI, indexador desconhecido e facility fora do estado ativo', () => {
  const result = snap({
    facilities: [
      facility({ id: 'pre', contract_id: null, indexer: 'pre', spread_pct_year: null }),
      facility({ id: 'unk', contract_id: null, indexer: null, spread_pct_year: null }),
      facility({ id: 'old', status: 'matured', contract_id: null, indexer: 'cdi' })
    ],
    versions: [],
    balances: [balance({ facility_id: 'pre', outstanding_amount: 10 }), balance({ facility_id: 'unk', outstanding_amount: 20 })]
  });
  assert.equal(byId(result, 'pre').classification, 'outside_di');
  assert.equal(byId(result, 'unk').classification, 'unknown_indexer');
  assert.equal(byId(result, 'old').classification, 'out_of_scope');
  assert.deepEqual(byId(result, 'old').reasons, ['status_matured']);
});

test('conflito de indexador e de spread entre contrato e registro vira evidência em conflito', () => {
  const indexer = byId(snap({ versions: [version({ terms: { ...DI_TERMS, indexer: 'ipca' } })] }), 'f1');
  assert.equal(indexer.classification, 'evidence_conflict');
  assert.deepEqual(indexer.conflicts, ['indexer_mismatch']);
  const spread = byId(snap({ versions: [version({ terms: { ...DI_TERMS, spread_pct_year: 3 } })] }), 'f1');
  assert.deepEqual(spread.conflicts, ['spread_mismatch']);
});

test('facilities que compartilham contrato não são somadas silenciosamente', () => {
  const result = snap({
    facilities: [facility({ id: 'f1' }), facility({ id: 'f2' })],
    balances: [balance({ facility_id: 'f1' }), balance({ facility_id: 'f2', outstanding_amount: 5 })]
  });
  assert.equal(byId(result, 'f1').classification, 'evidence_conflict');
  assert.equal(byId(result, 'f2').classification, 'evidence_conflict');
  assert.deepEqual(byId(result, 'f2').conflicts, ['shared_contract_split_not_declared']);
});

test('exclui por organização e entidade com contagem sem vazar identidades', () => {
  const result = snap({
    facilities: [
      facility(),
      facility({ id: 'x-org', organization_id: 'org-b' }),
      facility({ id: 'x-ent', legal_entity_id: 'ent-b' }),
      facility({ id: 'x-null', legal_entity_id: null })
    ]
  });
  assert.deepEqual(result.excluded, { other_organization: 1, other_entity_or_unassigned: 2 });
  assert.deepEqual(result.exposures.map((row) => row.facility_id), ['f1']);
  assert.doesNotMatch(JSON.stringify(result), /org-b|ent-b|x-org|x-ent/);
});

test('totais por moeda são separados e exatos, sem somar moedas', () => {
  const result = snap({
    facilities: [facility(), facility({ id: 'usd', currency: 'USD', indexer: 'sofr', contract_id: null, spread_pct_year: null })],
    balances: [balance(), balance({ facility_id: 'usd', outstanding_amount: '5.00' })]
  });
  assert.deepEqual(result.summary.outstanding_by_currency, {
    BRL: { confirmed_calculable: '1000000.50', candidate_incomplete: '0.00', evidence_conflict: '0.00', outside_di: '0.00', unknown_indexer: '0.00' },
    USD: { confirmed_calculable: '0.00', candidate_incomplete: '0.00', evidence_conflict: '0.00', outside_di: '5.00', unknown_indexer: '0.00' }
  });
});

test('precisão monetária é preservada como texto exato', () => {
  const row = byId(snap({ balances: [balance({ outstanding_amount: '12345678901234.56' })] }), 'f1');
  assert.equal(row.balance.outstanding, '12345678901234.56');
});

test('resultado é determinístico independentemente da ordem das linhas', () => {
  const facilities = [facility({ id: 'b' }), facility({ id: 'a', contract_id: null, indexer: 'pre' })];
  const balances = [balance({ facility_id: 'b' })];
  assert.deepEqual(snap({ facilities, balances: balances }), snap({ facilities: [...facilities].reverse(), balances }));
});

test('recusa data de corte inválida e facility duplicada', () => {
  assert.throws(() => snap({ asOf: '2026-02-30' }), /AAAA-MM-DD/);
  assert.throws(() => snap({ facilities: [facility(), facility()] }), /duplicada/);
  assert.throws(() => projectDiExposureSnapshot({ organizationId: ORG, entityId: '', asOf: '2026-10-31' }), /organização e a entidade/);
});

test('todas as classificações estão previstas no contrato', () => {
  assert.deepEqual(DI_TWIN_CLASSIFICATIONS, ['confirmed_calculable', 'candidate_incomplete', 'outside_di', 'unknown_indexer', 'out_of_scope', 'evidence_conflict']);
});

test('calendário DI declarado é validado: datas reais, sem duplicidade', () => {
  assert.deepEqual(parseDiCalendar('2026-12-25, 2026-01-01'), { ok: true, holidays: ['2026-01-01', '2026-12-25'] });
  assert.equal(parseDiCalendar('nenhum').ok, true);
  assert.equal(parseDiCalendar('2026-02-30').ok, false);
  assert.equal(parseDiCalendar('2026-01-01,2026-01-01').ok, false);
  assert.equal(parseDiCalendar('').ok, false);
});

test('catálogo de termos aceita os campos DI e recusa calendário inválido', () => {
  const ok = normalizeContractTerms('credit', { di_percentage: '100', di_convention: 'di_252_effective_multiplicative', di_calendar: 'nenhum' });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.values, { di_percentage: 100, di_convention: 'di_252_effective_multiplicative', di_calendar: 'nenhum' });
  assert.equal(normalizeContractTerms('credit', { di_calendar: '2026-13-01' }).errors.length, 1);
  assert.equal(normalizeContractTerms('credit', { di_convention: 'act_365' }).errors.length, 1);
});

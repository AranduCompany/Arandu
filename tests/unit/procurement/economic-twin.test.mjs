import assert from 'node:assert/strict';
import test from 'node:test';
import { projectDiExposureSnapshot, DI_TWIN_CLASSIFICATIONS, DI_TWIN_METHODOLOGY } from '../../../lib/finance/economic-twin.mjs';
import { projectIpcaExposures } from '../../../lib/finance/economic-twin-ipca.mjs';
import { normalizeContractTerms, parseDiCalendar } from '../../../lib/finance/contract-terms.mjs';

const ORG = 'org-a';
const ENT = 'ent-a';
const DI_TERMS = {
  indexer: 'cdi', spread_pct_year: 2, di_percentage: '100',
  di_convention: 'di_252_effective_multiplicative', di_calendar: 'nenhum', currency: 'BRL'
};
const facility = (overrides) => ({
  id: 'f1', organization_id: ORG, legal_entity_id: ENT, status: 'active', currency: 'BRL',
  name: 'Linha sintética', contract_id: 'c1', indexer: 'cdi', spread_pct_year: '2.0000',
  created_at: '2026-01-01T00:00:00Z', ...overrides
});
const version = (overrides) => ({
  contract_id: 'c1', organization_id: ORG, version: 1, effective_from: '2026-01-01',
  recorded_at: '2026-01-02T10:00:00Z', terms: DI_TERMS, ...overrides
});
const balance = (overrides) => ({
  facility_id: 'f1', organization_id: ORG, as_of: '2026-09-30',
  recorded_at: '2026-10-01T09:00:00Z', outstanding_amount: '1000000.50', ...overrides
});
const history = (overrides) => ({
  facility_id: 'f1', organization_id: ORG, changed_at: '2026-11-10T00:00:00Z', previous: {}, ...overrides
});
const snap = ({ facilities = [facility()], facilityHistory = [], versions = [version()], balances = [balance()], asOf = '2026-10-31', entityId = ENT } = {}) =>
  projectDiExposureSnapshot({ organizationId: ORG, entityId, asOf, facilities, facilityHistory, versions, balances });
const byId = (result, id) => result.exposures.find((row) => row.facility_id === id);
const shuffled = (rows, seed) => [...rows].sort((a, b) => (JSON.stringify(a) > JSON.stringify(b) ? seed : -seed));

test('exposição CDI com termos comprovados e saldo conhecido é calculável pelo método 252', () => {
  const result = snap();
  const row = byId(result, 'f1');
  assert.equal(row.classification, 'calculable_di_252');
  assert.deepEqual(row.missing_terms, []);
  assert.deepEqual(row.conflicts, []);
  assert.equal(row.balance.outstanding, '1000000.50');
  assert.equal(result.methodology, DI_TWIN_METHODOLOGY);
  assert.equal(result.cutoff, '2026-10-31T23:59:59.999Z');
});

test('capacidades são separadas: cronograma e covenant não se presumem pelo DI', () => {
  const row = byId(snap(), 'f1');
  assert.deepEqual(row.capabilities, {
    di_indexed_exposure: true, calculable_di_252: true, full_schedule_declared: false,
    debt_service_projection_eligible: false, covenant_evaluation_eligible: false,
    limits: ['schedule_not_canonical', 'covenant_rules_not_modeled']
  });
});

test('garantias temporais explicitam que replay integral não é comprovado', () => {
  const result = snap();
  assert.equal(result.temporal_guarantees.replay_integral, false);
  assert.match(result.temporal_guarantees.facility_attributes, /fin_facility_history/);
  assert.ok(result.limitations.includes('facility_history_coverage_before_trigger_unproven'));
});

test('saldo revisado depois do corte não altera a análise histórica', () => {
  const revised = balance({ recorded_at: '2026-11-15T08:00:00Z', outstanding_amount: '999.00' });
  assert.equal(byId(snap({ balances: [balance(), revised], asOf: '2026-10-31' }), 'f1').balance.outstanding, '1000000.50');
  assert.equal(byId(snap({ balances: [balance(), revised], asOf: '2026-11-30' }), 'f1').balance.outstanding, '999.00');
});

test('saldo com data de competência posterior ao corte é ignorado', () => {
  const later = balance({ as_of: '2026-11-01', recorded_at: '2026-10-02T00:00:00Z', outstanding_amount: '7.00' });
  assert.equal(byId(snap({ balances: [balance(), later], asOf: '2026-10-31' }), 'f1').balance.outstanding, '1000000.50');
});

test('versão contratual registrada após o corte não é usada; prevalece a conhecida', () => {
  const v2 = version({ version: 2, effective_from: '2026-03-01', recorded_at: '2026-11-01T00:00:00Z', terms: { ...DI_TERMS, di_percentage: '110' } });
  const row = byId(snap({ versions: [version(), v2] }), 'f1');
  assert.equal(row.contract_version, 1);
  assert.equal(row.declared_terms.di_percentage, '100');
  assert.equal(row.classification, 'calculable_di_252');
});

test('saldo sem instante de registro comprovado não é usado', () => {
  const row = byId(snap({ balances: [balance({ recorded_at: null })] }), 'f1');
  assert.equal(row.balance, null);
  assert.deepEqual(row.missing_terms, ['balance_known_at_cutoff']);
  assert.equal(row.classification, 'candidate_incomplete');
});

test('mudança de status após o corte não altera a análise do corte', () => {
  const matured = facility({ status: 'matured' });
  const past = snap({ facilities: [matured], facilityHistory: [history({ previous: { status: 'active' } })], asOf: '2026-10-31' });
  assert.equal(byId(past, 'f1').classification, 'calculable_di_252');
  const after = snap({ facilities: [matured], facilityHistory: [history({ previous: { status: 'active' } })], asOf: '2026-11-30' });
  assert.equal(byId(after, 'f1').classification, 'out_of_scope');
});

test('mudança de indexador após o corte é desfeita para o corte', () => {
  const current = facility({ indexer: 'cdi' });
  const row = byId(snap({ facilities: [current], facilityHistory: [history({ previous: { indexer: 'pre' } })], asOf: '2026-10-31' }), 'f1');
  assert.equal(row.classification, 'outside_di');
  assert.equal(row.attributes_changed_after_cutoff, true);
});

test('transferência de entidade após o corte pertence à entidade do corte', () => {
  const moved = facility({ legal_entity_id: 'ent-b' });
  const entries = [history({ previous: { legal_entity_id: ENT } })];
  assert.equal(byId(snap({ facilities: [moved], facilityHistory: entries, asOf: '2026-10-31' }), 'f1').classification, 'calculable_di_252');
  const other = snap({ facilities: [moved], facilityHistory: entries, asOf: '2026-10-31', entityId: 'ent-b' });
  assert.equal(other.exposures.length, 0);
  assert.equal(other.excluded.other_entity_at_cutoff, 1);
});

test('facility criada após o corte não entra na análise do corte', () => {
  const result = snap({ facilities: [facility({ created_at: '2026-11-01T00:00:00Z' })], asOf: '2026-10-31' });
  assert.equal(result.exposures.length, 0);
  assert.equal(result.excluded.created_after_cutoff, 1);
});

test('histórico ambíguo no mesmo instante vira conflito, não escolha silenciosa', () => {
  const entries = [
    history({ changed_at: '2026-11-10T00:00:00Z', previous: { status: 'active' } }),
    history({ changed_at: '2026-11-10T00:00:00Z', previous: { status: 'pre' } })
  ];
  const row = byId(snap({ facilityHistory: entries }), 'f1');
  assert.equal(row.classification, 'evidence_conflict');
  assert.deepEqual(row.conflicts, ['facility_history_ambiguous']);
});

test('saldos divergentes no mesmo instante são conflito e não são somados', () => {
  const rows = [balance({ outstanding_amount: '100.00' }), balance({ outstanding_amount: '200.00' })];
  const row = byId(snap({ balances: rows }), 'f1');
  assert.equal(row.classification, 'evidence_conflict');
  assert.deepEqual(row.conflicts, ['balance_conflict_same_instant']);
  assert.equal(snap({ balances: rows }).summary.calculable_outstanding_by_currency.BRL, undefined);
});

test('saldos duplicados idênticos não geram conflito', () => {
  const row = byId(snap({ balances: [balance(), balance()] }), 'f1');
  assert.equal(row.classification, 'calculable_di_252');
});

test('versões divergentes na mesma chave são conflito; idênticas não', () => {
  const different = version({ terms: { ...DI_TERMS, di_percentage: '110' } });
  assert.equal(byId(snap({ versions: [version(), different] }), 'f1').classification, 'evidence_conflict');
  assert.deepEqual(byId(snap({ versions: [version(), version()] }), 'f1').conflicts, []);
});

test('resultado é idêntico independentemente da ordem de todas as entradas', () => {
  const facilities = [facility({ id: 'b' }), facility({ id: 'a', contract_id: null, indexer: 'pre' }), facility({ id: 'c', legal_entity_id: 'ent-b' })];
  const facilityHistory = [history({ facility_id: 'b', changed_at: '2026-11-10T00:00:00Z', previous: { status: 'active' } }), history({ facility_id: 'b', changed_at: '2026-11-12T00:00:00Z', previous: { status: 'pre' } })];
  const versions = [version(), version({ version: 2, effective_from: '2026-03-01', recorded_at: '2026-03-02T00:00:00Z' })];
  const balances = [balance({ facility_id: 'b' }), balance({ facility_id: 'b', as_of: '2026-08-31', recorded_at: '2026-09-01T00:00:00Z', outstanding_amount: '5.00' })];
  const base = snap({ facilities, facilityHistory, versions, balances, asOf: '2026-10-31' });
  for (const seed of [1, -1]) {
    assert.deepEqual(snap({ facilities: shuffled(facilities, seed), facilityHistory: shuffled(facilityHistory, seed), versions: shuffled(versions, seed), balances: shuffled(balances, seed), asOf: '2026-10-31' }), base);
  }
  assert.deepEqual(snap({ facilities: [...facilities].reverse(), facilityHistory: [...facilityHistory].reverse(), versions: [...versions].reverse(), balances: [...balances].reverse(), asOf: '2026-10-31' }), base);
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
  assert.deepEqual(result.excluded, { other_organization: 1, other_entity_at_cutoff: 2, created_after_cutoff: 0 });
  assert.deepEqual(result.exposures.map((row) => row.facility_id), ['f1']);
  assert.doesNotMatch(JSON.stringify(result), /org-b|ent-b|x-org|x-ent/);
});

test('saldo registrado, elegível para cálculo e consolidado são leituras distintas', () => {
  const result = snap({
    facilities: [facility(), facility({ id: 'cand', contract_id: null })],
    balances: [balance(), balance({ facility_id: 'cand', outstanding_amount: '50.00' })]
  });
  assert.equal(result.summary.registered_outstanding_by_currency.BRL, '1000050.50');
  assert.equal(result.summary.calculable_outstanding_by_currency.BRL, '1000000.50');
  assert.equal(result.summary.consolidated_di_exposure.status, 'partial');
  assert.equal(result.summary.consolidated_di_exposure.by_currency, null);
  assert.deepEqual(result.summary.consolidated_di_exposure.blocking, ['candidate_incomplete']);
});

test('consolidado só é publicado quando todas as exposições DI são calculáveis', () => {
  const result = snap({ facilities: [facility()] });
  assert.equal(result.summary.consolidated_di_exposure.status, 'complete');
  assert.deepEqual(result.summary.consolidated_di_exposure.by_currency, { BRL: '1000000.50' });
});

test('moedas nunca se somam entre si', () => {
  const result = snap({
    facilities: [facility(), facility({ id: 'usd', currency: 'USD', indexer: 'sofr', contract_id: null, spread_pct_year: null })],
    balances: [balance(), balance({ facility_id: 'usd', outstanding_amount: '5.00' })]
  });
  assert.deepEqual(result.summary.registered_outstanding_by_currency, { BRL: '1000000.50', USD: '5.00' });
  assert.deepEqual(result.summary.calculable_outstanding_by_currency, { BRL: '1000000.50' });
});

test('precisão monetária de texto é preservada integralmente', () => {
  const row = byId(snap({ balances: [balance({ outstanding_amount: '12345678901234.56' })] }), 'f1');
  assert.equal(row.balance.outstanding, '12345678901234.56');
});

test('número com perda de precisão na fonte é indisponível, nunca arredondado', () => {
  const row = byId(snap({ balances: [balance({ outstanding_amount: 0.1 + 0.2 })] }), 'f1');
  assert.equal(row.balance.outstanding, null);
  assert.deepEqual(row.missing_terms, ['balance_amount_unavailable']);
});

test('spread com mais de 4 casas não é aceito pelo motor e fica como pendência', () => {
  const row = byId(snap({ versions: [version({ terms: { ...DI_TERMS, spread_pct_year: 2.00001 } })] }), 'f1');
  assert.equal(row.classification, 'candidate_incomplete');
  assert.ok(row.missing_terms.includes('spread_precision_unsupported'));
});

test('recusa data de corte inválida e facility duplicada', () => {
  assert.throws(() => snap({ asOf: '2026-02-30' }), /AAAA-MM-DD/);
  assert.throws(() => snap({ facilities: [facility(), facility()] }), /duplicada/);
  assert.throws(() => projectDiExposureSnapshot({ organizationId: ORG, entityId: '', asOf: '2026-10-31' }), /organização e a entidade/);
});

test('todas as classificações estão previstas no contrato', () => {
  assert.deepEqual(DI_TWIN_CLASSIFICATIONS, ['calculable_di_252', 'candidate_incomplete', 'outside_di', 'unknown_indexer', 'out_of_scope', 'evidence_conflict']);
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

test('contratada que ainda não começou não é lacuna: sai do total com a data e não o impede', () => {
  const next = facility({ id: 'f2', contract_id: 'c2', name: 'Nova linha', starts_on: '2026-11-15' });
  const terms = version({ contract_id: 'c2', effective_from: '2026-11-15' });
  const now = snap({ facilities: [facility({ starts_on: '2026-01-15' }), next], versions: [version(), terms] });
  const row = byId(now, 'f2');
  assert.deepEqual([row.classification, row.reasons, row.missing_terms, row.begins_on], ['out_of_scope', ['starts_after_cutoff'], [], '2026-11-15']);
  assert.deepEqual(now.summary.consolidated_di_exposure, { status: 'complete', by_currency: { BRL: '1000000.50' }, blocking: [] });
  assert.equal(now.summary.di_rows, 1);
  assert.equal(byId(now, 'f1').begins_on, undefined);
  // No dia do início ela volta a ser cobrada: o que falta então é o saldo.
  const started = byId(snap({ facilities: [facility(), next], versions: [version(), terms], asOf: '2026-11-15' }), 'f2');
  assert.deepEqual([started.classification, started.missing_terms], ['candidate_incomplete', ['balance_known_at_cutoff']]);
});

test('com saldo registrado, a data de início não tira a operação da conta; histórico ambíguo continua conflito', () => {
  const early = snap({ facilities: [facility({ starts_on: '2026-11-15' })] });
  assert.deepEqual([byId(early, 'f1').classification, byId(early, 'f1').begins_on], ['calculable_di_252', undefined]);
  const entries = ['2026-12-01', '2026-10-01'].map((starts_on) => history({ previous: { starts_on } }));
  assert.equal(byId(snap({ facilities: [facility({ starts_on: '2026-11-15' })], facilityHistory: entries, balances: [] }), 'f1').classification, 'evidence_conflict');
});

test('outro índice continua fora do CDI, e a de IPCA que não começou não conta como cobertura faltando', () => {
  const row = (id, indexer) => facility({ id, indexer, contract_id: null, starts_on: '2026-11-15' });
  const result = snap({ facilities: [row('pre', 'pre'), row('ipca', 'ipca'), row('sem', null)], versions: [], balances: [] });
  assert.deepEqual(['pre', 'ipca', 'sem'].map((id) => [byId(result, id).classification, byId(result, id).begins_on, Boolean(byId(result, id).ipca_source)]),
    [['outside_di', '2026-11-15', false], ['outside_di', '2026-11-15', false], ['out_of_scope', '2026-11-15', false]]);
  assert.equal(projectIpcaExposures(result).coverage.status, 'no_ipca_exposure_registered');
});

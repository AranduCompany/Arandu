import test from 'node:test';
import assert from 'node:assert/strict';
import { projectDiExposureSnapshot } from '../../../lib/finance/economic-twin.mjs';
import { noCdiNotice, nothingInCdi } from '../../../lib/finance/economic-impact-copy.mjs';
import {
  projectEconomicImpactReading, expectedBusinessWindow, observedBaseline, baselineGap, exposuresAwaitingBaseline, BASELINE_METHOD
} from '../../../lib/finance/economic-impact-read.mjs';

// Leitura econômica integrada (ARA-44 + ARA-27 + ARA-24): regras de baseline, janela, choque,
// duplicidade, moeda e cobertura. Dados sintéticos.

const ORG = '00000000-0000-4000-8000-0000000000b1';
const ENT = '00000000-0000-4000-8000-00000000e0a1';
const F1 = '00000000-0000-4000-8000-0000000000f1';
const F2 = '00000000-0000-4000-8000-0000000000f2';
const F3 = '00000000-0000-4000-8000-0000000000f3';
const C1 = '00000000-0000-4000-8000-0000000000c1';
const C2 = '00000000-0000-4000-8000-0000000000c2';
const AS_OF = '2026-10-30';
const CUTOFF = `${AS_OF}T23:59:59.999Z`;
const TERMS = { indexer: 'cdi', spread_pct_year: 2, di_percentage: 100, di_convention: 'di_252_effective_multiplicative', di_calendar: 'nenhum' };
const PREMISES = { startDate: '2026-11-01', termMonths: 12, system: 'price', holidays: 'nenhum', source: 'premissa sintética' };

const facility = (id, contract, extra = {}) => ({
  id, organization_id: ORG, legal_entity_id: ENT, contract_id: contract, currency: 'BRL', indexer: 'cdi',
  spread_pct_year: '2.0000', status: 'active', name: id.slice(-2), created_at: '2026-01-01T00:00:00Z', ...extra
});
const version = (contract, terms = TERMS) => ({ contract_id: contract, organization_id: ORG, version: 1, effective_from: '2026-01-01', recorded_at: '2026-01-02T10:00:00Z', terms });
const balance = (id, amount) => ({ facility_id: id, organization_id: ORG, as_of: '2026-09-30', recorded_at: '2026-10-01T09:00:00Z', outstanding_amount: amount });

function snapshot({ facilities, versions, balances }) {
  return projectDiExposureSnapshot({ organizationId: ORG, entityId: ENT, asOf: AS_OF, facilities, facilityHistory: [], versions, balances });
}

// Série SGS sintética: CDI diário de 0,05% em cada dia útil da janela, menos os dias pulados.
function captures({ skip = [], collectedAt = '2026-10-30T23:00:00.000Z', rate = '0.050000', through = AS_OF, days = 21 } = {}) {
  const rows = [];
  let cursor = new Date(`${through}T00:00:00Z`);
  while (rows.length < days) {
    const weekday = cursor.getUTCDay();
    const iso = cursor.toISOString().slice(0, 10);
    if (weekday !== 0 && weekday !== 6 && !skip.includes(iso)) rows.unshift({ data: iso.split('-').reverse().join('/'), valor: rate });
    cursor = new Date(cursor.getTime() - 86400000);
  }
  return [{ rows, collectedAt }];
}

const twoFacilities = () => snapshot({
  facilities: [facility(F1, C1), facility(F2, C2)],
  versions: [version(C1), version(C2)],
  balances: [balance(F1, '2500000.00'), balance(F2, '500000.00')]
});

test('baseline: CDI de 0,05% ao dia útil equivale a 13,4246% a.a. em 252 dias úteis, na janela declarada', () => {
  const baseline = observedBaseline({ captures: captures(), cutoff: CUTOFF, expected: expectedBusinessWindow({ asOf: AS_OF, windowBusinessDays: 21 }) });
  assert.equal(baseline.ok, true, baseline.reason);
  assert.equal(baseline.method, BASELINE_METHOD);
  assert.equal(baseline.annual_di_pct, '13.4246');
  assert.equal(baseline.window_business_days, 21);
  assert.equal(baseline.series_id, 12);
});

test('observação recebida depois do corte não entra na leitura do corte (sem look-ahead)', () => {
  const late = captures({ collectedAt: '2026-10-31T09:00:00.000Z' });
  const baseline = observedBaseline({ captures: late, cutoff: CUTOFF, expected: expectedBusinessWindow({ asOf: AS_OF, windowBusinessDays: 21 }) });
  assert.equal(baseline.ok, false, 'captura posterior ao corte não estabelece o conhecimento do corte');
  assert.equal(baseline.reason, 'baseline_capture_incomplete');
});

test('dia útil esperado sem observação recusa o baseline: ausência não vira taxa', () => {
  const missing = captures({ skip: ['2026-10-20'] });
  const baseline = observedBaseline({ captures: missing, cutoff: CUTOFF, expected: expectedBusinessWindow({ asOf: AS_OF, windowBusinessDays: 21 }) });
  assert.equal(baseline.ok, false);
  assert.equal(baseline.missing_dates, 1);
});

test('feriado declarado sai da janela esperada; sem declaração, a mesma série fica incompleta', () => {
  const skip = ['2026-10-20'];
  const declared = expectedBusinessWindow({ asOf: AS_OF, windowBusinessDays: 21, holidays: '2026-10-20' });
  assert.equal(declared.ok, true);
  assert.equal(declared.days.includes('2026-10-20'), false);
  assert.equal(observedBaseline({ captures: captures({ skip }), cutoff: CUTOFF, expected: declared }).ok, true, 'calendário declarado é respeitado');
  const undeclared = expectedBusinessWindow({ asOf: AS_OF, windowBusinessDays: 21 });
  assert.equal(observedBaseline({ captures: captures({ skip }), cutoff: CUTOFF, expected: undeclared }).ok, false, 'feriado não declarado não é presumido');
});

test('janela fora da faixa e calendário inválido são recusados', () => {
  assert.equal(expectedBusinessWindow({ asOf: AS_OF, windowBusinessDays: 3 }).reason, 'window_invalid');
  assert.equal(expectedBusinessWindow({ asOf: AS_OF, windowBusinessDays: 300 }).reason, 'window_invalid');
  assert.equal(expectedBusinessWindow({ asOf: AS_OF, windowBusinessDays: 21, holidays: '2026-02-30' }).reason, 'calendar_invalid');
  assert.equal(expectedBusinessWindow({ asOf: '2026-02-30' }).reason, 'as_of_invalid');
});

test('leitura integrada: total só existe com exposição elegível e premissas completas', () => {
  const reading = projectEconomicImpactReading({
    snapshot: twoFacilities(), asOf: AS_OF, captures: captures(), windowBusinessDays: 21, shockPp: '1.0000',
    premisesByFacility: { [F1]: PREMISES }
  });
  assert.equal(reading.calculation.status, 'calculated');
  assert.equal(reading.exposures.counts.eligible, 1);
  assert.equal(reading.exposures.incomplete.find((row) => row.facility_id === F2)?.reason, 'schedule_premises_missing');
  // Cobertura: só a exposição F1 (2,5 mi) entra em 3,0 mi registrados de DI.
  assert.equal(reading.coverage.di_registered_outstanding_brl, '3000000.00');
  assert.equal(reading.coverage.eligible_outstanding_brl, '2500000.00');
  assert.equal(reading.coverage.ratio_bps, 8333);
  assert.equal(reading.totals.outstanding, '2500000.00', 'saldo comprovado da exposição elegível');
  assert.ok(reading.totals.delta_installments.startsWith('1'), 'choque positivo eleva o serviço');
  assert.equal(reading.labels.realized, null);
  assert.equal(reading.labels.premise_dependent_estimate, true);
});

test('sem premissa para nenhuma exposição: sem total, sem exposição zero', () => {
  const reading = projectEconomicImpactReading({ snapshot: twoFacilities(), asOf: AS_OF, captures: captures(), shockPp: '1.0000' });
  assert.equal(reading.calculation.status, 'no_eligible_exposure');
  assert.equal(reading.totals, null);
  assert.equal(reading.maturities, null);
  assert.equal(reading.coverage.ratio_bps, null);
});

test('choque que leva a taxa abaixo de zero ou acima de 100% a.a. é recusado como alternativa fora de faixa', () => {
  const low = projectEconomicImpactReading({ snapshot: twoFacilities(), asOf: AS_OF, captures: captures(), shockPp: '-20.0000', premisesByFacility: { [F1]: PREMISES } });
  assert.equal(low.calculation.status, 'alternative_out_of_range');
  const high = projectEconomicImpactReading({ snapshot: twoFacilities(), asOf: AS_OF, captures: captures(), shockPp: '90.0000', premisesByFacility: { [F1]: PREMISES } });
  assert.equal(high.calculation.status, 'alternative_out_of_range');
});

test('choque negativo dentro da faixa reduz o serviço e preserva o principal', () => {
  const reading = projectEconomicImpactReading({ snapshot: twoFacilities(), asOf: AS_OF, captures: captures(), shockPp: '-2.0000', premisesByFacility: { [F1]: PREMISES } });
  assert.equal(reading.calculation.status, 'calculated');
  assert.ok(reading.totals.delta_installments.startsWith('-'), 'choque negativo reduz o serviço');
  assert.equal(reading.totals.delta_principal, '0.00');
});

test('entradas inválidas são recusadas sem valor presumido', () => {
  assert.equal(projectEconomicImpactReading({ snapshot: twoFacilities(), asOf: AS_OF, captures: captures(), shockPp: 'x' }).reason, 'shock_invalid');
  assert.equal(projectEconomicImpactReading({ snapshot: twoFacilities(), asOf: '2026-10-29', captures: captures() }).reason, 'as_of_mismatch');
  assert.equal(projectEconomicImpactReading({ snapshot: twoFacilities(), asOf: AS_OF, captures: captures(), premisesByFacility: { '00000000-0000-4000-8000-0000000000ff': PREMISES } }).reason, 'premise_for_unknown_exposure');
  assert.equal(projectEconomicImpactReading({ snapshot: { methodology: 'outra' }, asOf: AS_OF }).reason, 'snapshot_invalid');
});

test('contrato compartilhado por duas facilities é conflito: fica excluído, não é escolhido', () => {
  const shared = snapshot({
    facilities: [facility(F1, C1), facility(F2, C1)],
    versions: [version(C1)],
    balances: [balance(F1, '2500000.00'), balance(F2, '500000.00')]
  });
  const reading = projectEconomicImpactReading({ snapshot: shared, asOf: AS_OF, captures: captures(), premisesByFacility: { [F1]: PREMISES, [F2]: PREMISES } });
  assert.equal(reading.exposures.counts.eligible, 0);
  assert.equal(reading.exposures.excluded.filter((row) => row.reason === 'evidence_conflict').length, 2);
  assert.equal(reading.totals, null);
});

test('exposição em moeda estrangeira fica fora do escopo e não entra no total BRL', () => {
  const mixed = snapshot({
    facilities: [facility(F1, C1), facility(F3, C2, { currency: 'USD' })],
    versions: [version(C1), version(C2)],
    balances: [balance(F1, '2500000.00'), balance(F3, '1000.00')]
  });
  const reading = projectEconomicImpactReading({ snapshot: mixed, asOf: AS_OF, captures: captures(), premisesByFacility: { [F1]: PREMISES, [F3]: PREMISES } });
  assert.equal(reading.exposures.excluded.find((row) => row.facility_id === F3)?.reason, 'currency_outside_scope');
  assert.equal(reading.totals.outstanding, '2500000.00');
});

test('premissa recusada pelo motor deixa a exposição incompleta com o motivo, sem cálculo parcial', () => {
  const reading = projectEconomicImpactReading({
    snapshot: twoFacilities(), asOf: AS_OF, captures: captures(), shockPp: '1.0000',
    premisesByFacility: { [F1]: { ...PREMISES, termMonths: 500 } }
  });
  const row = reading.exposures.incomplete.find((item) => item.facility_id === F1);
  assert.equal(row?.reason, 'premises_refused');
  assert.equal(row?.detail, 'term_invalid');
  assert.equal(reading.totals, null);
});

test('proveniência e limitações explicitam premissas, saldo e o que não é calculado', () => {
  const reading = projectEconomicImpactReading({ snapshot: twoFacilities(), asOf: AS_OF, captures: captures(), shockPp: '1.0000', premisesByFacility: { [F1]: PREMISES } });
  assert.equal(reading.provenance[0].balance_as_of, '2026-09-30');
  assert.equal(reading.provenance[0].premises_source, PREMISES.source);
  for (const limit of ['covenant_not_evaluated', 'selic_not_converted_to_cdi', 'shock_is_uniform_parallel_shift', 'baseline_assumes_constant_cdi_over_horizon']) {
    assert.ok(reading.limitations.includes(limit), limit);
  }
  assert.equal(reading.labels.direct_contractual_impact, false);
});

// ARA-58: a tela precisa dizer QUAL dia falta e que a operação calculável continua calculável. Sem mudar a leitura.
test('lacuna da linha de base: nomeia o dia útil sem CDI e some quando a pessoa declara o feriado', () => {
  const missing = captures({ skip: ['2026-10-20'], days: 30 });
  const reading = projectEconomicImpactReading({ snapshot: twoFacilities(), asOf: AS_OF, captures: missing, windowBusinessDays: 21, shockPp: '1.0000', premisesByFacility: { [F1]: PREMISES } });
  assert.equal(reading.calculation.status, 'baseline_unavailable');
  assert.equal(reading.calculation.reason, 'baseline_capture_incomplete');
  assert.equal(reading.exposures.counts.eligible, 0, 'sem linha de base não há elegível calculado');
  assert.equal(nothingInCdi(reading), null, 'operação esperando a linha de base não é falta de operação');
  const gap = baselineGap({ captures: missing, cutoff: CUTOFF, asOf: AS_OF, windowBusinessDays: 21 });
  assert.deepEqual(gap.missing_days, ['2026-10-20']);
  assert.equal(gap.missing_count, 1);
  assert.equal(gap.window_to, AS_OF);
  assert.equal(baselineGap({ captures: missing, cutoff: CUTOFF, asOf: AS_OF, windowBusinessDays: 21, holidays: '2026-10-20' }), null, 'feriado declarado fecha a lacuna');
  assert.equal(baselineGap({ captures: captures({ days: 30 }), cutoff: CUTOFF, asOf: AS_OF, windowBusinessDays: 21 }), null, 'janela completa não tem lacuna');
  const declared = projectEconomicImpactReading({ snapshot: twoFacilities(), asOf: AS_OF, captures: missing, windowBusinessDays: 21, holidays: '2026-10-20', shockPp: '1.0000', premisesByFacility: { [F1]: PREMISES } });
  assert.equal(declared.calculation.status, 'calculated', 'com o feriado declarado a mesma série calcula');
});

test('operações que esperam a linha de base seguem a triagem da leitura: premissa ausente não conta', () => {
  assert.deepEqual(exposuresAwaitingBaseline({ snapshot: twoFacilities(), premisesByFacility: { [F1]: PREMISES } }), [F1]);
  assert.deepEqual(exposuresAwaitingBaseline({ snapshot: twoFacilities() }), [], 'sem cronograma declarado nem contratual, nada é calculável');
  assert.deepEqual(exposuresAwaitingBaseline({ snapshot: null }), []);
});

test('sem operação, só fora do CDI e falta de dado são três respostas diferentes', () => {
  const read = (snap, extra = {}) => projectEconomicImpactReading({ snapshot: snap, asOf: AS_OF, captures: captures(), shockPp: '1.0000', ...extra });
  assert.equal(nothingInCdi(read(snapshot({ facilities: [], versions: [], balances: [] }))).kind, 'no_operation');
  assert.equal(nothingInCdi(read(snapshot({ facilities: [], versions: [], balances: [] }), { captures: [] })).kind, 'no_operation', 'sem CDI lido também');
  const outside = read(snapshot({ facilities: [facility(F1, C1, { indexer: 'ipca' }), facility(F2, C2, { indexer: 'pre' })], versions: [version(C1, { ...TERMS, indexer: 'ipca' }), version(C2, { ...TERMS, indexer: 'pre' })], balances: [balance(F1, '1000.00'), balance(F2, '2000.00')] }));
  assert.equal(outside.exposures.counts.excluded, 2);
  assert.equal(nothingInCdi(outside).kind, 'no_cdi');
  assert.match(nothingInCdi(outside).text, /^As 2 operações registradas não dependem/);
  const conflict = read(snapshot({ facilities: [facility(F1, C1)], versions: [version(C1, { ...TERMS, indexer: 'ipca' })], balances: [balance(F1, '1000.00')] }));
  assert.equal(nothingInCdi(conflict), null, 'registro e contrato em conflito não é falta de CDI: a tela mostra o conflito');
  assert.equal(nothingInCdi(read(twoFacilities())), null, 'cronograma não declarado continua sendo falta de dado');
  assert.equal(nothingInCdi(read(twoFacilities(), { premisesByFacility: { [F1]: PREMISES } })), null);
  assert.equal(nothingInCdi(null), null);
});

test('aviso antes do cálculo: só com zero em CDI lido, e com o cenário do índice registrado', () => {
  assert.equal(noCdiNotice(null), null);
  assert.equal(noCdiNotice({}), null, 'leitura que falhou não prova ausência');
  assert.equal(noCdiNotice({ cdi: null, ipca: 1, usd: 0 }), null);
  assert.equal(noCdiNotice({ cdi: 2, ipca: 1, usd: 0 }), null);
  assert.equal(noCdiNotice({ cdi: 0, unconfirmed: 1, ipca: 1, usd: 0 }), null, 'indexador por confirmar pode ser CDI');
  const both = noCdiNotice({ cdi: 0, unconfirmed: 0, ipca: 1, usd: 2 });
  assert.match(both.text, /não tem o que calcular\. Há 1 operação em IPCA e 2 operações em dólar\.$/);
  assert.deepEqual(both.options.map((o) => o.kind), ['ipca', 'fx']);
  const none = noCdiNotice({ cdi: 0, unconfirmed: 0, ipca: 0, usd: 0 });
  assert.deepEqual(none.options, [{ kind: null, label: 'Ver outros fatores' }]);
  assert.doesNotMatch(none.text, / Há /);
});

test('só dívida contratada que ainda não começou: a leitura diz a data, não pede cadastro nem cronograma', () => {
  const read = (snap) => projectEconomicImpactReading({ snapshot: snap, asOf: AS_OF, captures: captures(), shockPp: '1.0000' });
  const next = facility(F1, C1, { starts_on: '2099-01-10' });
  const alone = read(snapshot({ facilities: [next], versions: [], balances: [] }));
  assert.deepEqual([alone.exposures.counts, alone.coverage.di_exposures, alone.coverage.unknown_balance_count], [{ eligible: 0, incomplete: 0, excluded: 1 }, 0, 0]);
  assert.equal(alone.exposures.excluded[0].begins_on, '2099-01-10');
  assert.equal(nothingInCdi(alone).kind, 'not_started');
  assert.match(nothingInCdi(alone).text, /Uma operação contratada começa em 10\/01\/2099 e entra quando o saldo for registrado\.$/);
  const mixed = nothingInCdi(read(snapshot({ facilities: [next, facility(F2, C2, { indexer: 'pre' })], versions: [], balances: [] })));
  assert.equal(mixed.kind, 'no_cdi');
  assert.match(mixed.text, /^A operação registrada não depende do CDI em reais\..* Uma operação contratada começa em 10\/01\/2099/);
});

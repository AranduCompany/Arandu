import test from 'node:test';
import assert from 'node:assert/strict';
import { projectDiExposureSnapshot } from '../../../lib/finance/economic-twin.mjs';
import { projectEconomicImpactReading, expectedBusinessWindow } from '../../../lib/finance/economic-impact-read.mjs';
const org='org', entity='entity', asOf='2026-10-30', id='f', contract='c';
const terms={indexer:'cdi',spread_pct_year:2,di_percentage:100,di_convention:'di_252_effective_multiplicative',di_calendar:'nenhum',amortization:'price',payment_schedule:'mensal; carência: 0; pagamento: fim do período',fees:[{service:'Sem tarifa',unit:'one_off',amount:0}]};
const facility={id,organization_id:org,legal_entity_id:entity,contract_id:contract,currency:'BRL',indexer:'cdi',spread_pct_year:'2',status:'active',name:'F',created_at:'2026-01-01T00:00:00Z',starts_on:'2026-11-01',maturity_on:'2027-11-01'};
const version=(patch={})=>({organization_id:org,contract_id:contract,version:1,effective_from:'2026-01-01',recorded_at:'2026-01-02T00:00:00Z',terms,...patch});
const balance={organization_id:org,facility_id:id,as_of:'2026-10-01',recorded_at:'2026-10-02T00:00:00Z',outstanding_amount:'10000.00'};
const snap=(versions=[version()], facilities=[facility])=>projectDiExposureSnapshot({organizationId:org,entityId:entity,asOf,facilities,versions,balances:[balance]});
const rows=expectedBusinessWindow({asOf,windowBusinessDays:21,holidays:'nenhum'}).days.map(day=>({data:day.split('-').reverse().join('/'),valor:'0.050000'}));
const read=(snapshot,premisesByFacility={})=>projectEconomicImpactReading({snapshot,asOf,premisesByFacility,captures:[{rows,collectedAt:'2026-10-30T22:00:00.000Z'}]});
test('contrato completo fornece premissa com origem e fonte',()=>{
 const reading=read(snap()); const row=reading.exposures.eligible[0]; assert.ok(row, JSON.stringify({exposures:reading.exposures,calculation:reading.calculation}));
 assert.equal(row.premises_origin,'contract'); assert.match(row.premises_source,/fin_contract_versions:1/);
 assert.equal(snap().exposures[0].contract_schedule.termMonths,12);
});
test('contrato parcial mantém ausência explícita',()=>{
 const row=read(snap([version({terms:{...terms,amortization:null}})])).exposures.incomplete[0];
 assert.equal(row.reason,'schedule_premises_missing');
 assert.equal(snap([version({terms:{...terms,payment_schedule:undefined}})]).exposures[0].contract_schedule,null);
});
test('versão posterior ao corte é ignorada',()=>{
 const next=version({version:2,recorded_at:'2026-11-01T00:00:00Z',terms:{...terms,amortization:'sac'}});
 assert.equal(snap([version(),next]).exposures[0].contract_schedule.system,'price');
});
test('premissa declarada prevalece',()=>{
 const row=read(snap(),{[id]:{startDate:'2026-11-01',termMonths:6,system:'sac',holidays:'nenhum',source:'declaração'}}).exposures.eligible[0];
 assert.equal(row.premises_origin,'declared'); assert.equal(row.premises_source,'declaração');
});
test('versões conflitantes não são escolhidas',()=>{
 const row=read(snap([version(),version({terms:{...terms,amortization:'sac'}})])).exposures.excluded[0];
 assert.equal(row.reason,'evidence_conflict');
});

const ongoing = (patch = {}) => ({ ...facility, starts_on: '2025-01-01', maturity_on: '2027-01-01', ...patch });
test('saldo do período atual inicia projeção no corte e preserva os vencimentos originais', () => {
  for (const amortization of ['price', 'sac', 'bullet']) {
    const snapshot = snap([version({ terms: { ...terms, amortization, payment_schedule: 'Mensal; sem carência; pagamento: no fim do período' } })], [ongoing()]);
    const reading = read(snapshot);
    assert.equal(reading.calculation.status, 'calculated');
    assert.deepEqual(reading.maturities.map(row => row.period_end), ['2026-11-01', '2026-12-01', '2027-01-01']);
    assert.equal(reading.provenance[0].projection_start, asOf);
    assert.equal(reading.provenance[0].balance_as_of, balance.as_of);
    assert.equal(reading.provenance[0].remaining_schedule, true);
    assert.equal(reading.provenance[0].premises_origin, 'contract');
    assert.equal(reading.totals.outstanding, '10000.00');
    assert.equal(reading.totals.horizon_months, 3);
    assert.ok(Number(reading.maturities[0].baseline_interest) < 10, 'só um dia útil, sem juros passados');
    assert.equal(reading.coverage.ratio_bps, 10000);
  }
});

test('não reutiliza saldo anterior ao último vencimento nem projeta contratos vencidos', () => {
  for (const dates of [
    { amortization: 'sac' },
    { starts_on: '2025-01-15', maturity_on: '2027-01-15' },
    { maturity_on: '2026-10-01' },
    { maturity_on: '2027-01-02' },
    { starts_on: '2025-01-31', maturity_on: '2027-01-31' }
  ]) {
    assert.equal(snap([version()], [ongoing(dates)]).exposures[0].contract_schedule, null);
  }
});

test('tarifa não entra em parcela nem juros: não impede a conta, e o que não se sabe dela não vira zero', () => {
  const plain = read(snap([version()], [ongoing()]));
  for (const fees of [undefined, [], [{ unit: 'one_off', amount: 10 }], [{ unit: 'per_month', amount: 0 }], [{ unit: 'one_off', amount: -1 }], [{ unit: 'one_off', amount: 0.005 }]]) {
    const { contract_schedule: schedule, schedule_gaps: gaps } = snap([version({ terms: { ...terms, fees } })], [ongoing()]).exposures[0];
    assert.deepEqual([gaps, 'feesAmount' in schedule], [undefined, false], JSON.stringify(fees));
    const reading = read(snap([version({ terms: { ...terms, fees } })], [ongoing()]));
    assert.deepEqual([reading.totals, reading.maturities, reading.coverage.ratio_bps], [plain.totals, plain.maturities, 10000]);
    assert.ok(reading.limitations.includes('contract_fees_outside_installments'), 'a leitura diz que a tarifa está fora');
  }
  // Tarifa única de operação que ainda não começou é conhecida; em operação iniciada só o zero é.
  assert.equal(snap([version({ terms: { ...terms, fees: [1.05, 2.1].map((amount) => ({ unit: 'one_off', amount })) } })]).exposures[0].contract_schedule.feesAmount, 3.15);
  assert.equal(snap([version({ terms: { ...terms, fees: [{ unit: 'one_off', amount: 0 }] } })], [ongoing()]).exposures[0].contract_schedule.feesAmount, 0);
});

test('periodicidade, liquidação e moeda não são inventadas', () => {
  for (const patch of [
    { payment_schedule: 'mensal; carência: 1; pagamento: fim do período' },
    { payment_schedule: 'mensal; sem carência; pagamento: antecipado' },
    { currency: 'USD' }
  ]) {
    assert.equal(snap([version({terms:{...terms,...patch}})], [ongoing()]).exposures[0].contract_schedule, null);
  }
});

test('declaração inválida não herda campos do cronograma remanescente', () => {
  const reading = read(snap([version()], [ongoing()]), { [id]: { system: 'sac' } });
  assert.equal(reading.exposures.incomplete[0].reason, 'premises_refused');
  assert.equal(reading.totals, null);
});

test('o que impede montar as parcelas tem nome, e o saldo antigo não vira pedido de cronograma', () => {
  const gaps = (patch = {}, dates = {}) => snap([version({ terms: { ...terms, ...patch } })], [ongoing(dates)]).exposures[0].schedule_gaps;
  assert.equal(gaps(), undefined, 'com cronograma não há lacuna');
  assert.deepEqual(gaps({}, { starts_on: '2025-01-15', maturity_on: '2027-01-15' }), ['balance_older_than_last_due_date']);
  assert.deepEqual(gaps({ amortization: null, payment_schedule: undefined }), ['amortization_supported', 'payment_schedule_monthly_period_end']);
  assert.deepEqual(gaps({ payment_schedule: undefined }, { amortization: 'sac' }), ['amortization_differs', 'payment_schedule_monthly_period_end']);
  assert.deepEqual(gaps({ currency: 'USD' }), ['currency_differs']);
  assert.deepEqual(gaps({ payment_schedule: undefined }, { maturity_on: '2026-10-01' }), ['maturity_passed'], 'vencida: o resto não importa');
  assert.deepEqual(gaps({}, { maturity_on: '2027-01-02' }), ['term_dates']);
  assert.deepEqual(gaps({}, { starts_on: '2025-01-31', maturity_on: '2027-01-31' }), ['due_day_after_28']);
  assert.deepEqual(gaps({}, { maturity_on: '2040-01-01' }), ['term_over_120_months']);

  const old = snap([version()], [ongoing({ starts_on: '2025-01-15', maturity_on: '2027-01-15' })]);
  assert.equal(old.exposures[0].classification, 'calculable_di_252', 'a classificação do Twin não muda');
  const [row] = read(old).exposures.incomplete;
  assert.deepEqual([row.reason, row.balance_as_of], ['balance_behind_schedule', balance.as_of]);
  const [both] = read(snap([version({ terms: { ...terms, payment_schedule: undefined } })], [ongoing({ starts_on: '2025-01-15', maturity_on: '2027-01-15' })])).exposures.incomplete;
  assert.deepEqual([both.reason, [...both.schedule_gaps].sort()], ['schedule_premises_missing', ['payment_schedule_monthly_period_end', 'balance_older_than_last_due_date'].sort()], 'com outra lacuna, o saldo novo sozinho não resolve');
  // Declarar o cronograma continua possível.
  assert.equal(read(old, { [id]: { startDate: balance.as_of, termMonths: 3, system: 'sac', holidays: 'nenhum', source: 'declaração' } }).exposures.eligible[0].premises_origin, 'declared');
});

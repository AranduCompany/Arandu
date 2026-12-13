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
 assert.equal(snap([version({terms:{...terms,fees:undefined}})]).exposures[0].contract_schedule,null);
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

test('tarifas, periodicidade e liquidação não são inventadas', () => {
  for (const patch of [
    { fees: [] }, { fees: [{unit:'one_off',amount:10}] }, { fees: [{unit:'per_month',amount:0}] },
    { payment_schedule: 'mensal; carência: 1; pagamento: fim do período' },
    { payment_schedule: 'mensal; sem carência; pagamento: antecipado' },
    { currency: 'USD' }
  ]) {
    assert.equal(snap([version({terms:{...terms,...patch}})], [ongoing()]).exposures[0].contract_schedule, null);
  }
  const fees = [1.05, 2.1].map(amount => ({unit:'one_off', amount}));
  assert.equal(snap([version({terms:{...terms, fees}})]).exposures[0].contract_schedule.feesAmount, 3.15);
});

test('declaração inválida não herda campos do cronograma remanescente', () => {
  const reading = read(snap([version()], [ongoing()]), { [id]: { system: 'sac' } });
  assert.equal(reading.exposures.incomplete[0].reason, 'premises_refused');
  assert.equal(reading.totals, null);
});

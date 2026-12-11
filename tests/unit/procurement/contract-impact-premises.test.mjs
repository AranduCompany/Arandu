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

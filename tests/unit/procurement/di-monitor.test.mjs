import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareSgsCapture } from '../../../lib/finance/sgs-capture.mjs';
import { assessDi, monitorDi } from '../../../lib/finance/di-monitor.mjs';

function capture(day, rate, hour = '18') {
  const rows = [];
  for (let d = new Date('2026-09-01'); d.toISOString().slice(0,10) <= day; d.setUTCDate(d.getUTCDate()+1)) {
    if (![0,6].includes(d.getUTCDay())) rows.push({ data: d.toISOString().slice(0,10).split('-').reverse().join('/'), valor: rate });
  }
  return prepareSgsCapture({ seriesId: 12, from: '2026-09-01', through: day, rows,
    collectedAt: day+'T'+hour+':00:00.000Z', originUrl:'https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados?formato=json' });
}
function fixture() {
  const recorded_at = '2026-10-01T12:00:00Z';
  return {
    policy:'policy', org:'org', entity:'entity', calendar:'nenhum', cents:1,
    previous:capture('2026-10-14','0.040000'), current:capture('2026-10-15','0.050000'),
    facilities:[{ id:'f', name:'Giro', contract_id:'c', organization_id:'org', legal_entity_id:'entity',
      starts_on:'2026-01-01', maturity_on:'2026-11-01', currency:'BRL', indexer:'cdi', status:'active', created_at:'2026-01-01T12:00:00Z' }],
    versions:[{ organization_id:'org', contract_id:'c', version:1, effective_from:'2026-01-01', recorded_at,
      terms:{ indexer:'cdi', spread_pct_year:0, di_percentage:100, di_calendar:'nenhum', di_convention:'di_252_effective_multiplicative',
        amortization:'bullet', payment_schedule:'mensal; sem carência; pagamento: fim do período', fees:[{unit:'one_off',amount:0}] } }],
    balances:[{ organization_id:'org', facility_id:'f', as_of:'2026-10-01', recorded_at, outstanding_amount:'100000.00' }]
  };
}

test('30 casos rotulados: bullet, 12 dias úteis, juros compostos e limites em centavos', () => {
  for (let i=1; i<=15; i++) {
    const input=fixture();
    const principal=i*1000;
    input.balances[0].outstanding_amount=principal.toFixed(2);
    const interest=rate=>Math.round(principal*100*((1+rate)**12-1));
    const reference=interest(0.0005)-interest(0.0004);
    for (const sign of [1,-1]) {
      if (sign<0) {
        input.previous=capture('2026-10-14','0.050000');
        input.current=capture('2026-10-15','0.040000');
      }
      input.cents=reference+(i%2 ? -3 : 3);
      const event=assessDi(input);
      assert.equal(event.status,i%2 ? 'material' : 'below_threshold');
      assert.ok(Math.abs(Number(event.exposures[0].delta_cents)-reference*sign)<=2);
      assert.equal(event.exposures[0].horizon_months,1);
    }
  }
});

test('revisão intradia usa o saldo conhecido até o instante da coleta e separa ausência',()=>{
  const input=fixture();
  input.previous=capture('2026-10-15','0.040000','10');
  input.balances.push({...input.balances[0],as_of:'2026-10-15',recorded_at:'2026-10-15T19:00:00Z',outstanding_amount:'500.00'});
  const event=assessDi(input);
  assert.equal(event.status,'material');
  assert.equal(event.exposures[0].outstanding,'100000.00');
  assert.ok(event.revisions.length>0);
  assert.deepEqual(event.new_observations,[]);
  assert.equal(event.realized,null);
  input.cents=Number(event.exposures[0].delta_cents);
  assert.equal(assessDi(input).status,'material');
  input.balances.shift();
  assert.equal(assessDi(input).status,'no_eligible');
});

test('primeira coleta, repetição, conflito, atraso, adulteração e janela incompleta não disparam alerta',()=>{
  const x=fixture();
  assert.equal(assessDi({...x,previous:null}).status,'first_capture');
  assert.equal(assessDi({...x,previous:capture('2026-10-14','0.050000')}).status,'unchanged');
  assert.equal(assessDi({...x,ambiguous:true}).status,'conflict');
  assert.equal(assessDi({...x,previous:x.current}).status,'conflict');
  assert.equal(assessDi({...x,previous:capture('2026-10-01','0.040000')}).status,'stale');
  assert.equal(assessDi({...x,previous:capture('2026-09-02','0.040000')}).status,'incomplete_window');
  x.current.rows[0].valor='0.070000';
  assert.equal(assessDi(x).status,'invalid_capture');
});

test('monitor mantém o fence e falha se a escrita não for confirmada',async()=>{
  const input=fixture(), lease={run_id:'job',lease_token:'token'};
  let next=input;
  const call=async(name,args)=>{
    assert.equal(args.p_run,'job');
    assert.equal(args.p_lease,'token');
    if (name==='fin_di_monitor_next') return next;
    assert.equal(name,'fin_di_monitor_record');
    assert.equal(args.p_capture,input.current.content_hash);
    assert.equal(args.p_evidence.status,'material');
    next=null;
    return true;
  };
  assert.deepEqual(await monitorDi(call,lease),{evaluated:1,material:1,failed:0,pending:false});
  await assert.rejects(monitorDi(async name=>name==='fin_di_monitor_next'?input:false,lease),/write failed/);
});

test('falha de cálculo isolada registra recibo sem impacto e permite processar outra entidade',async()=>{
  const broken=fixture(), good=fixture(), lease={run_id:'job',lease_token:'token'};
  broken.cents=0;
  good.policy='other-policy';
  good.entity='other-entity';
  good.previous=null;
  const queue=[broken,good], writes=[];
  const call=async(name,args)=>{
    assert.equal(args.p_run,lease.run_id);
    assert.equal(args.p_lease,lease.lease_token);
    if(name==='fin_di_monitor_next') return queue[0]??null;
    assert.equal(name,'fin_di_monitor_record');
    assert.equal(args.p_policy,queue[0].policy);
    assert.equal(args.p_capture,queue[0].current.content_hash);
    writes.push(args.p_evidence);
    queue.shift();
    return true;
  };
  assert.deepEqual(await monitorDi(call,lease),{evaluated:1,material:0,failed:1,pending:false});
  assert.equal(writes[0].status,'assessment_failed');
  assert.equal(writes[0].error_code,'di_assessment_failed');
  assert.deepEqual(writes[0].exposures,[]);
  assert.equal(writes[0].realized,null);
  assert.equal(writes[1].status,'first_capture');
  // Não avança sem confirmação de que o recibo foi gravado sob o fence.
  await assert.rejects(monitorDi(async name=>name==='fin_di_monitor_next'?broken:false,lease),/monitor write failed/);
});

test('recibo SQL de falha já persistido não é gravado duas vezes e a fila continua',async()=>{
  const good=fixture(), lease={run_id:'job',lease_token:'token'};
  good.previous=null;
  const queue=[{assessment_failed:true},good], writes=[];
  const call=async(name,args)=>{
    assert.equal(args.p_run,lease.run_id);
    assert.equal(args.p_lease,lease.lease_token);
    if(name==='fin_di_monitor_next') return queue.shift()??null;
    assert.equal(name,'fin_di_monitor_record');
    writes.push(args.p_evidence);
    return true;
  };
  assert.deepEqual(await monitorDi(call,lease),{evaluated:1,material:0,failed:1,pending:false});
  assert.equal(writes.length,1);
  assert.equal(writes[0].status,'first_capture');
});

test('limita itens por execução mesmo com relógio parado e recupera o restante na próxima execução',async()=>{
  const lease={run_id:'job',lease_token:'token'};
  let remaining=101;
  const call=async name=>{
    assert.equal(name,'fin_di_monitor_next');
    if (!remaining) return null;
    remaining--;
    return {assessment_failed:true};
  };
  assert.deepEqual(await monitorDi(call,lease,()=>0),{evaluated:0,material:0,failed:100,pending:true});
  assert.equal(remaining,1);
  assert.deepEqual(await monitorDi(call,lease,()=>0),{evaluated:0,material:0,failed:1,pending:false});
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareSgsCapture } from '../../../lib/finance/sgs-capture.mjs';
import { replayDi } from '../../../lib/finance/di-replay.mjs';
import { replayIpca } from '../../../lib/finance/bcb-sgs-ipca.mjs';
const base={seriesId:12,from:'2026-10-01',through:'2026-10-02',rows:[{data:'01/10/2026',valor:'0.050000'}],collectedAt:'2026-10-02T09:00:00.000Z',originUrl:'https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados?formato=json'};
test('captura idempotente não elimina uma consulta posterior',()=>{
 const first=prepareSgsCapture(base);
 assert.equal(prepareSgsCapture(base).content_hash,first.content_hash);
 assert.notEqual(prepareSgsCapture({...base,collectedAt:'2026-10-03T09:00:00.000Z'}).content_hash,first.content_hash);
});
test('revisão posterior não muda o corte anterior',()=>{
 const first=prepareSgsCapture(base), revised=prepareSgsCapture({...base,rows:[{data:'01/10/2026',valor:'0.060000'}],collectedAt:'2026-10-03T09:00:00.000Z'});
 const captures=[first,revised].map(x=>({rows:x.rows,collectedAt:x.collected_at}));
 assert.equal(replayDi({captures,cutoff:'2026-10-02T23:59:59.999Z',expectedDates:['2026-10-01']}).observations[0].dailyRate,'0.00050000');
 assert.equal(replayDi({captures:[captures[1]],cutoff:'2026-10-02T23:59:59.999Z',expectedDates:['2026-10-01']}).missingDates.length,1);
});
test('resposta vazia ou origem fora do BCB não produz captura',()=>{
 assert.throws(()=>prepareSgsCapture({...base,rows:[]}));
 assert.throws(()=>prepareSgsCapture({...base,originUrl:'https://example.com/dados/serie/bcdata.sgs.12/dados'}));
});

test('IPCA preserva o conhecido no corte, revisões posteriores e integridade da captura',()=>{
 const input={seriesId:433,from:'2026-09-01',through:'2026-10-02',rows:[{data:'01/09/2026',valor:'0.25'}],collectedAt:'2026-10-02T09:00:00.000Z',originUrl:'https://api.bcb.gov.br/dados/serie/bcdata.sgs.433/dados?formato=json'};
 const first=prepareSgsCapture(input);
 const revised=prepareSgsCapture({...input,rows:[{data:'01/09/2026',valor:'0.35'}],collectedAt:'2026-10-03T09:00:00.000Z'});
 assert.equal(replayIpca({captures:[revised,first],cutoff:'2026-10-02T23:59:59.999Z'}).observations[0].value,'0.25');
 assert.equal(replayIpca({captures:[first,revised],cutoff:'2026-10-03T23:59:59.999Z'}).observations[0].value,'0.35');
 assert.deepEqual(replayIpca({captures:[revised],cutoff:'2026-10-02T23:59:59.999Z'}).observations,[]);
 assert.throws(()=>replayIpca({captures:[{...first,rows:[{data:'01/09/2026',valor:'0.99'}]}],cutoff:'2026-10-03T23:59:59.999Z'}));
 assert.throws(()=>prepareSgsCapture({...input,rows:[{data:'02/09/2026',valor:'0.25'}]}));
 const conflict=prepareSgsCapture({...input,rows:[{data:'01/09/2026',valor:'0.35'}]});
 assert.throws(()=>replayIpca({captures:[first,conflict],cutoff:'2026-10-03T23:59:59.999Z'}),/conflitantes/);
 const overlap=prepareSgsCapture({...input,from:'2026-08-01'});
 const opts={cutoff:'2026-10-03T23:59:59.999Z'};
 assert.deepEqual(replayIpca({...opts,captures:[first,overlap]}),replayIpca({...opts,captures:[overlap,first]}));
});

test('cron persiste IPCA mensal sob a lease da própria série', async()=>{
  const calls=[];
  const res={setHeader(){},end(data){this.payload=JSON.parse(data);}};
  await handleFinanceJobs({method:'GET',headers:{authorization:'Bearer '+'s'.repeat(32)}},res,'sgs',{
    env:{CRON_SECRET:'s'.repeat(32)},databaseReady:()=>true,now:()=>new Date(base.collectedAt),
    fetcher:async url=>Response.json([{data:'01/10/2026',valor:String(url).includes('sgs.433/')?'0.25':String(url).includes('sgs.432/')?'15.00':'0.050000'}]),
    rpc:async(name,args)=>{calls.push({name,args}); if(name==='fin_job_begin') return {run_id:args.p_job,lease_token:'lease'}; if(name==='fin_di_monitor_next'||name==='fin_economic_mission_intake_next') return null; return true;}
  });
  const stored=calls.find(c=>c.name==='fin_store_sgs_capture' && c.args.p_capture.series_id===433);
  assert.ok(stored);
  assert.equal(stored.args.p_run,'sgs_433');
  assert.equal(stored.args.p_capture.rows[0].valor,'0.25');
  assert.equal(res.payload.jobs[433].status,'succeeded');
});

import { handleFinanceJobs } from '../../../lib/api/domains/finance-jobs.mjs';

test('cron SGS autentica, respeita lease e registra falha parcial sem perder as outras séries', async () => {
  const secret = 's'.repeat(32);
  const calls = [];
  const deps = {
    env: { CRON_SECRET: secret }, databaseReady: () => true, now: () => new Date(base.collectedAt),
    fetcher: async url => String(url).includes('sgs.11/') ? new Response('', { status: 503 })
      : Response.json([{ data: '01/10/2026', valor: String(url).includes('sgs.432/') ? '15.00' : '0.050000' }]),
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === 'fin_di_monitor_next' || name === 'fin_economic_mission_intake_next') return null;
      if (name === 'fin_job_begin') return args.p_job === 'sgs_1' ? null : { run_id: args.p_job, lease_token: 'lease' };
      return true;
    }
  };
  const res = { setHeader() {}, end(data) { this.payload = JSON.parse(data); } };
  const req = { method: 'GET', headers: {} };
  await handleFinanceJobs(req, res, 'sgs', deps);
  assert.equal(res.statusCode, 401);
  assert.equal(calls.length, 0);
  req.headers.authorization = 'Bearer ' + secret;
  await handleFinanceJobs(req, res, 'sgs', deps);
  assert.equal(res.statusCode, 502);
  assert.equal(res.payload.jobs[1].status, 'busy');
  assert.equal(res.payload.jobs[11].status, 'failed');
  const writes = calls.filter(c => c.name === 'fin_store_sgs_capture');
  assert.equal(writes.length, 2);
  for (const { args } of writes) {
    assert.equal(args.p_run, 'sgs_' + args.p_capture.series_id);
    assert.equal(args.p_lease, 'lease');
    assert.match(args.p_capture.content_hash, /^[a-f0-9]{64}$/);
  }
  assert.equal(calls.find(c => c.name === 'fin_job_finish' && c.args.p_run === 'sgs_11').args.p_status, 'failed');
  assert.equal(res.payload.jobs.economic_missions.status, 'succeeded');
  assert.ok(calls.findIndex(c => c.name === 'fin_economic_mission_intake_next') > calls.findIndex(c => c.name === 'fin_store_sgs_capture' && c.args.p_capture.series_id === 12));
});

test('cron SGS registra falha parcial de avaliação e ainda processa o próximo item e a fila de missões', async () => {
  const secret='s'.repeat(32), writes=[], finishes=[];
  const queue=[
    {policy:'bad',cents:0,current:{content_hash:'bad',collected_at:base.collectedAt}},
    {policy:'good',cents:1,current:{content_hash:'good',collected_at:base.collectedAt},previous:null}
  ];
  const deps={
    env:{CRON_SECRET:secret}, databaseReady:()=>true, now:()=>new Date(base.collectedAt),
    fetcher:async url=>Response.json([{data:'01/10/2026',valor:String(url).includes('sgs.432/')?'15.00':'0.050000'}]),
    rpc:async(name,args)=>{
      if(name==='fin_job_begin') return {run_id:args.p_job,lease_token:'lease'};
      if(name==='fin_di_monitor_next') return queue[0]??null;
      if(name==='fin_di_monitor_record'){writes.push(args.p_evidence);queue.shift();return true;}
      if(name==='fin_economic_mission_intake_next') return null;
      if(name==='fin_job_finish') finishes.push(args);
      return true;
    }
  };
  const res={setHeader(){},end(data){this.payload=JSON.parse(data);}};
  await handleFinanceJobs({method:'GET',headers:{authorization:'Bearer '+secret}},res,'sgs',deps);
  assert.equal(res.statusCode,502);
  assert.deepEqual(writes.map(x=>x.status),['assessment_failed','first_capture']);
  assert.equal(res.payload.jobs[12].error_code,'monitor_partial_failure');
  assert.equal(res.payload.jobs[12].monitor.failed,1);
  assert.equal(finishes.find(x=>x.p_run==='sgs_12').p_failed,1);
  assert.equal(res.payload.jobs.economic_missions.status,'succeeded');
});

test('cron IPCA solicita competências mensais no primeiro dia sem antecipar publicação', async () => {
  for (const day of ['2024-02-29', '2026-01-16', '2026-02-01', '2026-02-16', '2026-03-31']) {
    const calls = [], ranges = [];
    const now = () => new Date(`${day}T12:00:00.000Z`);
    const res = { setHeader() {}, end(data) { this.payload = JSON.parse(data); } };
    await handleFinanceJobs({ method: 'GET', headers: { authorization: 'Bearer ' + 's'.repeat(32) } }, res, 'sgs', {
      env: { CRON_SECRET: 's'.repeat(32) }, databaseReady: () => true, now,
      fetcher: async (url) => {
        const u = new URL(url), id = Number(u.pathname.match(/sgs\.(\d+)/)[1]);
        const from = u.searchParams.get('dataInicial'), through = u.searchParams.get('dataFinal');
        if (id === 433) {
          ranges.push({ from, through });
          // Simula o contrato da API mensal, que exige datas no primeiro dia da competência.
          if (!from.startsWith('01/') || !through.startsWith('01/')) return new Response('intervalo mensal inválido', { status: 400 });
          const [y, m] = day.split('-').map(Number);
          const prev = new Date(Date.UTC(y, m - 2, 1));
          const date = `01/${String(prev.getUTCMonth() + 1).padStart(2, '0')}/${prev.getUTCFullYear()}`;
          return Response.json([{ data: date, valor: '0.25' }]);
        }
        const date = day.split('-').reverse().join('/');
        return Response.json([{ data: date, valor: id === 432 ? '15.00' : '0.050000' }]);
      },
      rpc: async (name, args) => {
        calls.push({ name, args });
        if (name === 'fin_job_begin') return { run_id: args.p_job, lease_token: 'lease' };
        if (name === 'fin_di_monitor_next' || name === 'fin_economic_mission_intake_next') return null;
        return true;
      }
    });
    assert.equal(res.payload.jobs[433].status, 'succeeded', JSON.stringify(res.payload.jobs[433]));
    assert.equal(ranges[0].through, `01/${day.slice(5, 7)}/${day.slice(0, 4)}`);
    const capture = calls.find(({ name, args }) => name === 'fin_store_sgs_capture' && args.p_capture.series_id === 433).args.p_capture;
    assert.equal(capture.requested_through, `${day.slice(0, 7)}-01`);
    assert.equal(capture.rows.length, 1);
    assert.notEqual(capture.rows[0].data, ranges[0].through, 'não inventa publicação da competência atual');
  }
});

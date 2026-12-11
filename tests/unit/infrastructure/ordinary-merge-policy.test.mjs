import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcile, ORDINARY_AUTO_MERGE } from '../../../scripts/branch-sync/run.mjs';

test('política ordinária é desativada por padrão e preserva as restrições', async () => {
  assert.equal(ORDINARY_AUTO_MERGE, false);
  async function run({ordinaryPolicy=false, file='finance/style.css', native=false}={}) {
    const sha='a'.repeat(40), base='b'.repeat(40), writes=[];
    const pr={number:12,state:'open',draft:false,auto_merge:null,labels:[],base:{ref:'main'},
      head:{ref:'feature',repo:{full_name:'owner/repo'},sha},changed_files:1,mergeable_state:'clean'};
    const change={filename:file,status:'modified',sha:'c'.repeat(40),patch:'@@ -1 +1 @@\n-old\n+new',additions:1,deletions:1};
    const api=async route=>{
      if(route==='') return {allow_auto_merge:native};
      if(route==='/rules/branches/main') return [{type:'pull_request'},{type:'required_status_checks',parameters:{strict_required_status_checks_policy:true,required_status_checks:['database','deploy-boundaries','validate','presentation'].map(context=>({context,integration_id:42}))}}];
      if(route==='/branches/main') return {commit:{sha:base,commit:{committer:{date:'2026-01-01T00:00:00Z'}}}};
      if(route.startsWith('/pulls?')) return [pr];
      if(route==='/pulls/12') return pr;
      if(route.includes('/files?')) return [change];
      if(route.includes('/runs?')) return {workflow_runs:[{id:9,run_attempt:1,head_sha:sha,pull_requests:[{number:12}],event:'pull_request',status:'completed',conclusion:'success'}]};
      if(route.includes('/jobs?')) return {jobs:['database','deploy-boundaries','validate','presentation'].map(name=>({name,head_sha:sha,status:'completed',conclusion:'success'}))};
      if(route.startsWith('/compare/')) return {status:'ahead',behind_by:0};
      throw Error(route);
    };
    await reconcile({repo:'owner/repo',mode:'apply',ordinaryPolicy,ciIntegrationId:42,api,report:()=>{},now:()=>Date.parse('2026-01-01T00:10:00Z'),write:async (...args)=>{writes.push(args);return 200;}});
    return writes;
  }
  assert.deepEqual(await run(), []);
  assert.equal((await run({ordinaryPolicy:true}))[0][0], '/pulls/12/merge');
  assert.deepEqual(await run({ordinaryPolicy:true,file:'tests/changed.js'}), []);
  await assert.rejects(run({ordinaryPolicy:true,native:true}));
});

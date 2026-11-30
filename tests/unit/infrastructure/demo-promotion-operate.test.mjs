import test from 'node:test';
import assert from 'node:assert/strict';
import { githubEvidence, promote } from '../../../scripts/demo/promotion/operate.mjs';
const sha = 'a'.repeat(40), repo = 'lucasweber1202/Arandu', names = ['database','deploy-boundaries','validate','presentation'];
function fixture() {
  const run = {id:10, run_number:1, run_attempt:2, path:'.github/workflows/ci.yml', event:'push', head_branch:'main', head_sha:sha, repository:{full_name:repo}, status:'completed', conclusion:'success'};
  const jobs = names.map((name,i)=>({id:i+1,name,run_id:10,run_attempt:i ? 2 : 1,head_sha:sha,status:'completed',conclusion:'success'}));
  const f = {run,jobs, async gh(path) {
    if(path === '/git/ref/heads/main') return {object:{sha}};
    if(path.startsWith('/actions/workflows/')) return {workflow_runs:[f.run]};
    if(path.startsWith('/actions/runs/')) return {jobs:f.jobs};
    if(path.startsWith('/check-runs/')) {const job = f.jobs.find(j => j.id === Number(path.split('/').at(-1))); return {...job,app:{id:15368},details_url:`https://github.com/${repo}/actions/runs/10/job/${job.id}`};}
    throw Error(path);
  }};
  return f;
}
test('jobs herdados do mesmo run e SHA são aceitos; execução ou evidência divergente falham', async () => {
  assert.equal((await githubEvidence(fixture(),sha)).checks.length,4);
  for (const mutate of [f=>f.run.path='.github/workflows/fake.yml', f=>f.run.event='pull_request', f=>f.jobs[0].head_sha='b'.repeat(40), f=>f.jobs[0].run_id=11, f=>f.jobs.push(f.jobs[0]), f=>f.jobs[1].conclusion='failure']) {
    const f=fixture(); mutate(f); await assert.rejects(githubEvidence(f,sha));
  }
});
test('promoção continua bloqueada antes de qualquer chamada de rede', async () => {
  let called=false;
  await assert.rejects(promote({client:{gh(){called=true;},vc(){called=true;}},expectedSha:sha,deploymentId:'dpl_123'}),/promotion_disabled/);
  assert.equal(called,false);
});

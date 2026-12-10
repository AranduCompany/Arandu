import { appendFileSync } from 'node:fs';
import { sign } from 'node:crypto';
import { decide } from './plan.mjs';
import { parsePilot } from './allowlist.mjs';
import { reconcile, parseApprovals, ORDINARY_AUTO_MERGE } from '../branch-sync/run.mjs';
import { collect } from '../trust/verify.mjs';
import { evaluate } from '../trust/policy.mjs';

const env=process.env, repo=env.GITHUB_REPOSITORY, mode=env.LIFECYCLE_MODE;
const report=message=>{console.log(message); if(env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY,'- '+message+'\n');};
const prefix='/repos/'+repo;
let appToken;
async function request(path,token,method='GET',payload) {
  if (!token) throw Error('Credencial necessária indisponível');
  return fetch('https://api.github.com'+path,{method,headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json','X-GitHub-Api-Version':'2022-11-28'},body:payload===undefined?undefined:JSON.stringify(payload),signal:AbortSignal.timeout(20000)});
}
async function read(route) {
  const response=await request(prefix+route,env.GITHUB_TOKEN);
  if(!response.ok) throw Error('GitHub leitura HTTP '+response.status);
  return response.json();
}
async function token() {
  if(appToken) return appToken;
  if(!/^\d+$/.test(env.SYNC_APP_ID||'')||!/^\d+$/.test(env.SYNC_APP_INSTALLATION_ID||'')||!env.SYNC_APP_PRIVATE_KEY) throw Error('GitHub App dedicada não configurada');
  const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
  const t=Math.floor(Date.now()/1000);
  const unsigned=enc({alg:'RS256',typ:'JWT'})+'.'+enc({iat:t-60,exp:t+300,iss:env.SYNC_APP_ID});
  const jwt=unsigned+'.'+sign('RSA-SHA256',Buffer.from(unsigned),env.SYNC_APP_PRIVATE_KEY).toString('base64url');
  const response=await request('/app/installations/'+env.SYNC_APP_INSTALLATION_ID+'/access_tokens',jwt,'POST',{repositories:[repo.split('/')[1]],permissions:{contents:'write',pull_requests:'write'}});
  if(!response.ok) throw Error('GitHub App HTTP '+response.status);
  appToken=(await response.json()).token;
  if(!appToken) throw Error('Token da App ausente');
  return appToken;
}
async function run() {
  if(!/^[\w.-]+\/[\w.-]+$/.test(repo||'')||env.GITHUB_REF!=='refs/heads/main'||!['report','apply'].includes(mode)) throw Error('Contexto inválido');
  const pilot=parsePilot(env.LIFECYCLE_PILOT);
  const main=await read('/branches/main');
  const mainSha=main.commit.sha;
  if(mainSha!==env.GITHUB_SHA) return report('main mudou; próxima janela usa a política nova');
  const mainDate=Date.parse(main.commit.commit.committer.date);
  if(!Number.isFinite(mainDate)||Date.now()-mainDate<180000) return report('aguardando agrupamento de 3 minutos');
  const repository=await read('');
  let attempted=false;
  // Reutiliza a autoridade ARA-46, sem habilitar auto-merge nativo nem relaxar fingerprint/ruleset.
  // Atualizações e retries são exclusivamente responsabilidade da manutenção abaixo.
  if(repository.allow_auto_merge===false) {
    try {
      await reconcile({api:read,repo,mode:mode==='apply'?'apply':'dry-run',report,approvals:parseApprovals(env.SYNC_APPROVALS),ordinaryPolicy:ORDINARY_AUTO_MERGE,allowedPrs:pilot.merge,ciIntegrationId:Number(env.SYNC_CI_INTEGRATION_ID),write:async(route,method,payload)=>{
        if(!/^\/pulls\/\d+\/merge$/.test(route)) return 409;
        // Recompute from protected main and API facts; an untrusted status name is not proof.
        const prNumber=Number(route.match(/^\/pulls\/(\d+)\/merge$/)[1]);
        const facts=await collect({prNumber});
        const trust=evaluate(facts);
        if(!trust.ok || trust.head_sha!==payload.sha || facts.policy_sha!==mainSha || facts.pr.base_sha!==mainSha) {report('merge retido: Trust independente do HEAD não confirmado');return 422;}
        if((await read('/branches/main')).commit.sha!==mainSha) return 409;
        attempted=true;
        const response=await request(prefix+route,await token(),method,payload);
        if(response.ok&&!(await response.json()).merged) throw Error('Merge não confirmado');
        return response.status;
      }});
    } catch(error) {
      report('merge não disponível: '+error.message);
      if(attempted) throw error;
    }
  } else report('merge ARA-46 retido: auto-merge nativo habilitado; manutenção continua');
  if(attempted) return;
  const prs=[];
  for(let page=1;page<=3;page++){
    const batch=await read('/pulls?state=open&base=main&per_page=50&sort=created&direction=asc&page='+page);
    if(!Array.isArray(batch)) throw Error('Inventário inválido');
    prs.push(...batch); if(batch.length<50) break;
    if(page===3) report('inventário limitado a 150 PRs');
  }
  async function snapshot(number){
    const pr=await read('/pulls/'+number);
    const sha=pr.head?.sha;
    if(!/^[a-f0-9]{40}$/.test(sha||'')) return {pr};
    const [comparison,ci,branchCi]=await Promise.all([
      read('/compare/'+mainSha+'...'+sha),
      read('/actions/workflows/ci.yml/runs?event=pull_request&head_sha='+sha+'&per_page=100'),
      read('/actions/workflows/ci.yml/runs?event=pull_request&branch='+encodeURIComponent(pr.head.ref)+'&per_page=100')
    ]);
    if(!Array.isArray(ci.workflow_runs)||!Number.isInteger(ci.total_count)||ci.total_count>100 ||
       !Array.isArray(branchCi.workflow_runs)||!Number.isInteger(branchCi.total_count)||branchCi.total_count>100) return {pr,comparison};
    // A branch-scoped inventory includes earlier heads; ambiguous active runs fail closed.
    return {pr,comparison,runs:[...ci.workflow_runs,...branchCi.workflow_runs.filter(r=>r.status!=='completed')]};
  }
  const candidates=[];
  for(const item of prs){
    if(item.draft||item.head?.repo?.full_name!==repo){report('#'+item.number+' — draft ou fork preservado');continue;}
    const facts=await snapshot(item.number);
    const plan=decide({...facts,repo,now:Date.now()});
    report('#'+item.number+' — '+(plan.reason||plan.kind)+' (HEAD '+(facts.pr.head?.sha||'desconhecido')+')');
    if(plan.kind!=='hold' && pilot[plan.kind]?.has(item.number)) candidates.push({number:item.number,plan});
  }
  // Uma mutação por janela. Retry de candidato já atualizado precede novo sync.
  candidates.sort((a,b)=>Number(b.plan.kind==='retry')-Number(a.plan.kind==='retry'));
  const selected=candidates[0];
  if(!selected||mode==='report') return;
  if((await read('/branches/main')).commit.sha!==mainSha) return report('main mudou antes da escrita');
  const fresh=decide({...await snapshot(selected.number),repo,now:Date.now()});
  if(fresh.kind!==selected.plan.kind||fresh.sha!==selected.plan.sha||fresh.run!==selected.plan.run) return report('candidato mudou antes da escrita');
  if((await read('/branches/main')).commit.sha!==mainSha) return report('main mudou antes da escrita');
  let response;
  if(fresh.kind==='update'){
    response=await request(prefix+'/pulls/'+selected.number+'/update-branch',await token(),'PUT',{expected_head_sha:fresh.sha});
  }else{
    response=await request(prefix+'/actions/runs/'+fresh.run+'/rerun',env.GITHUB_TOKEN,'POST');
  }
  report('#'+selected.number+' — '+fresh.kind+' HTTP '+response.status+'; próxima janela revalida');
  if(response.status!==(fresh.kind==='update'?202:201)&&![409,422].includes(response.status)) throw Error('Mutação não confirmada');
}
try {await run();} catch(error){console.error(error.message);process.exitCode=1;}
finally {if(appToken){try{if(!(await request('/installation/token',appToken,'DELETE')).ok) report('Revogação não confirmada');}catch{report('Revogação não confirmada');}}}

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { sanitizeReceipt } from './ci-browser-receipt.mjs';
import { BROWSER_GROUPS } from './ci-browser-groups.mjs';
export function assessBrowserCoverage(plan,receipts,sha,identity) {
  const failures=[];
  const sameRun = r => !identity || (r?.format_version===2 && r.run_id===identity.runId && r.run_attempt===identity.attempt);
  if(identity && (!/^[1-9][0-9]*$/.test(identity.runId||'') || !/^[1-9][0-9]*$/.test(identity.attempt||''))) failures.push('invalid_run_identity');
  if(!sameRun(plan)) failures.push('invalid_plan_identity');
  if(!/^[a-f0-9]{40}$/.test(sha||'')||plan?.sha!==sha||plan?.mode!=='plan'||plan?.result!=='passed'||!Array.isArray(plan.cases)||!plan.cases.length)failures.push('invalid_plan');
  if(!Array.isArray(receipts)||receipts.length!==Object.keys(BROWSER_GROUPS).length)failures.push('missing_groups');
  const expected=new Map((plan?.cases||[]).map(c=>[c.id,c]));
  if(expected.size!==plan?.cases?.length)failures.push('duplicate_plan_case');
  const seen=new Set(),groups=new Set();let passed=0,skipped=0,flaky=0;
  for(const r of receipts||[]) {
    if(!sameRun(r)||r.sha!==sha||r.mode!=='execution'||r.result!=='passed'||!Object.hasOwn(BROWSER_GROUPS,r.group)||groups.has(r.group)) {failures.push('invalid_receipt');continue;}
    groups.add(r.group);
    if(!Array.isArray(r.cases)||!Array.isArray(r.results)){failures.push('invalid_cases');continue;}
    for(const c of r.cases) {
      const e=expected.get(c.id);
      if(seen.has(c.id)||!e||e.project!==c.project||e.file!==c.file||e.line!==c.line||!BROWSER_GROUPS[r.group].includes(c.project)){failures.push('unexpected_or_duplicate_case');continue;}
      seen.add(c.id);
      const attempts=r.results.filter(x=>x.id===c.id).sort((a,b)=>a.retry-b.retry);
      const last=attempts.at(-1);
      if(!last||new Set(attempts.map(a=>a.retry)).size!==attempts.length||attempts.some((a,i)=>a.retry!==i)) {failures.push('missing_or_invalid_attempt');continue;}
      if(last.status==='skipped') {
        if(e.expected_status!=='skipped'&&!last.explicit_skip)failures.push('silent_skip');
        skipped++;
      } else if(last.expected_status!==e.expected_status||last.status!==last.expected_status||last.status==='interrupted'||last.status==='timedOut')failures.push('unexpected_result');
      else {passed++;if(last.retry)flaky++;}
    }
    if(r.results.some(a=>!r.cases.some(c=>c.id===a.id)))failures.push('unexpected_attempt');
  }
  if(seen.size!==expected.size)failures.push('missing_planned_cases');
  return {tool:'arandu-browser-coverage',sha,result:failures.length?'FAIL':'PASS',planned:expected.size,executed:seen.size,passed,skipped,flaky,failures:[...new Set(failures)]};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const directory=process.argv[2];const sha=process.env.GITHUB_SHA;
 const identity={runId:process.env.GITHUB_RUN_ID,attempt:process.env.GITHUB_RUN_ATTEMPT};
 const names=['browser-plan.json',...Object.keys(BROWSER_GROUPS).map(g=>`browser-${g}.json`)];
 const entries=fs.readdirSync(directory).sort();
 if(entries.join('\0')!==[...names].sort().join('\0'))throw Error('Missing or unexpected browser receipt artifacts');
 const read=(name,group,mode)=>{const file=path.join(directory,name),st=fs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||st.size>4*1024*1024)throw Error('Invalid browser artifact');const r=JSON.parse(fs.readFileSync(file,'utf8'));const clean=sanitizeReceipt({...r,format_version:1},{sha,runId:identity.runId,attempt:identity.attempt,group,mode});if(JSON.stringify(clean)!==JSON.stringify(r))throw Error('Browser artifact contains invalid or unexpected fields');return r;};
 const plan=read(names[0],'all','plan');const receipts=Object.keys(BROWSER_GROUPS).map(g=>read(`browser-${g}.json`,g,'execution'));
 const report=assessBrowserCoverage(plan,receipts,sha,identity);
 console.log(JSON.stringify(report));if(report.result!=='PASS')process.exitCode=1;
}

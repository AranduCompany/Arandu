import assert from 'node:assert/strict';
import { assessBrowserCoverage } from './ci-browser-coverage.mjs';
import { sanitizeReceipt } from './ci-browser-receipt.mjs';
import { BROWSER_GROUPS } from './ci-browser-groups.mjs';
const sha='a'.repeat(40);
const cases=Object.values(BROWSER_GROUPS).flat().map((project,i)=>({id:String(i),file:'tests/e2e/finance-contracts.spec.js',line:i+1,project,expected_status:'passed'}));
const plan={sha,mode:'plan',result:'passed',cases};
const receipts=Object.entries(BROWSER_GROUPS).map(([group,projects])=>({sha,group,mode:'execution',result:'passed',cases:cases.filter(c=>projects.includes(c.project)),results:cases.filter(c=>projects.includes(c.project)).map(c=>({...c,retry:0,status:'passed',duration_ms:10}))}));
assert.equal(assessBrowserCoverage(plan,receipts,sha).result,'PASS');
const fail=(mutate,code)=>{const copy=structuredClone(receipts);mutate(copy);const r=assessBrowserCoverage(plan,copy,sha);assert.equal(r.result,'FAIL');assert(r.failures.includes(code),JSON.stringify(r));};
fail(r=>r.pop(),'missing_groups');
fail(r=>r[0].cases.pop(),'missing_planned_cases');
fail(r=>r[0].results.pop(),'missing_or_invalid_attempt');
fail(r=>r[0].sha='b'.repeat(40),'invalid_receipt');
fail(r=>r[0].cases.push(r[0].cases[0]),'unexpected_or_duplicate_case');
fail(r=>r[0].results[0].status='timedOut','unexpected_result');
fail(r=>r[0].results[0].status='skipped','silent_skip');
fail(r=>{r[0].results[0].status='failed';r[0].results[0].expected_status='failed';},'unexpected_result');
const explicit=structuredClone(receipts);explicit[0].results[0].status='skipped';explicit[0].results[0].explicit_skip=true;
const skipped=assessBrowserCoverage(plan,explicit,sha);assert.equal(skipped.result,'PASS');assert.equal(skipped.skipped,1);assert.equal(skipped.passed,4,'SKIPPED must never count as PASS');
const flaky=structuredClone(receipts);flaky[0].results[0].status='failed';flaky[0].results.push({...flaky[0].results[0],retry:1,status:'passed'});assert.equal(assessBrowserCoverage(plan,flaky,sha).flaky,1);
assert.equal(assessBrowserCoverage({...plan,sha:'b'.repeat(40)},receipts,sha).result,'FAIL');
console.log('Browser receipts: exact SHA, every project/case once, retry attempts, explicit skips separate, dropped/duplicated/mismatched cases fail closed PASS.');

const identity={sha,runId:'123',attempt:'2',group:'all',mode:'plan'};
const safeCase={id:'a'.repeat(20)+'-'+'b'.repeat(20),file:'tests/e2e/finance-contracts.spec.js',line:1,project:'chromium-desktop',expected_status:'passed'};
const raw={format_version:1,sha,group:'all',mode:'plan',result:'passed',cases:[{...safeCase,secret:'never-export'}],results:[],secret:'never-export'};
const clean=sanitizeReceipt(raw,identity);
assert(!JSON.stringify(clean).includes('never-export'));
for(const mutated of [{...identity,sha:'b'.repeat(40)},{...identity,runId:''},{...identity,attempt:'0'},{...identity,group:'safari'}])assert.throws(()=>sanitizeReceipt(raw,mutated));
assert.throws(()=>sanitizeReceipt({...raw,cases:[{...safeCase,id:'api-key'}]},identity));
assert.equal(assessBrowserCoverage({...plan,format_version:2,run_id:'123',run_attempt:'1'},receipts,sha,{runId:'123',attempt:'2'}).result,'FAIL');

// Artifact transport must fail closed for missing, stale or altered files.
const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs');
const {tmpdir}=await import('node:os');
const {join}=await import('node:path');
const {spawnSync}=await import('node:child_process');
const dir=mkdtempSync(join(tmpdir(),'arandu-browser-receipts-'));
try {
 const meta={sha,runId:'123',attempt:'2'};
 const artifactCases=Object.values(BROWSER_GROUPS).flat().map((project,i)=>({...safeCase,id:i.toString(16).padStart(20,'0')+'-'+'b'.repeat(20),project,line:i+1}));
 const artifactPlan=sanitizeReceipt({format_version:1,sha,group:'all',mode:'plan',result:'passed',cases:artifactCases,results:[]},{...meta,group:'all',mode:'plan'});
 const save=(n,v)=>writeFileSync(join(dir,n),JSON.stringify(v));
 save('browser-plan.json',artifactPlan);
 for(const [group,projects] of Object.entries(BROWSER_GROUPS)) {
  const selected=artifactCases.filter(c=>projects.includes(c.project));
  const r={format_version:1,sha,group,mode:'execution',result:'passed',cases:selected,results:selected.map(c=>({...c,retry:0,status:'passed',duration_ms:1,explicit_skip:false}))};
  save(`browser-${group}.json`,sanitizeReceipt(r,{...meta,group,mode:'execution'}));
 }
 const run=()=>spawnSync(process.execPath,['scripts/ci-browser-coverage.mjs',dir],{encoding:'utf8',env:{...process.env,GITHUB_SHA:sha,GITHUB_RUN_ID:'123',GITHUB_RUN_ATTEMPT:'2'}}).status;
 assert.equal(run(),0);
 const safari=JSON.parse((await import('node:fs')).readFileSync(join(dir,'browser-safari.json')));
 save('browser-safari.json',{...safari,run_attempt:'1'});assert.notEqual(run(),0);
 save('browser-safari.json',{...safari,run_id:'124'});assert.notEqual(run(),0);
 save('browser-safari.json',{...safari,sha:'b'.repeat(40)});assert.notEqual(run(),0);
 save('browser-safari.json',{...safari,group:'webkit'});assert.notEqual(run(),0);
 save('browser-safari.json',{...safari,secret:'should-not-pass'});assert.notEqual(run(),0);
 save('browser-safari.json',{...safari,cases:[]});assert.notEqual(run(),0);
 (await import('node:fs')).unlinkSync(join(dir,'browser-safari.json'));assert.notEqual(run(),0);
} finally {rmSync(dir,{recursive:true,force:true});}
console.log('Browser artifact identity, missing, stale, altered and unexpected-field checks PASS.');

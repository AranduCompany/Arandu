// Publish only the reporter's bounded, allowlisted metadata; never serialize
// arbitrary properties, assertion text, credentials, traces or attachments.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const projects=new Set(['chromium-desktop','mobile-chrome','firefox-desktop','webkit-desktop','mobile-safari']);
const statuses=new Set(['passed','failed','timedOut','skipped','interrupted']);
const number = n => typeof n==='number' && Number.isFinite(n) && n>=0;
export function sanitizeReceipt(raw,{sha,runId,attempt,group,mode}) {
 if(!/^[a-f0-9]{40}$/.test(sha||'')||!/^[1-9][0-9]*$/.test(runId||'')||!/^[1-9][0-9]*$/.test(attempt||''))throw Error('Invalid receipt identity');
 if(!raw||raw.format_version!==1||raw.sha!==sha||raw.group!==group||raw.mode!==mode||!statuses.has(raw.result)||!Array.isArray(raw.cases)||!Array.isArray(raw.results)||raw.cases.length>10000||raw.results.length>30000)throw Error('Invalid receipt');
 const cleanCase=c=>{
  if(!c||!/^[a-f0-9]{20}-[a-f0-9]{20}$/.test(c.id||'')||!/^tests\/e2e\/[a-z0-9-]+\.spec\.js$/.test(c.file||'')||!Number.isSafeInteger(c.line)||c.line<1||!projects.has(c.project)||!statuses.has(c.expected_status))throw Error('Invalid receipt case');
  return {id:c.id,file:c.file,line:c.line,project:c.project,expected_status:c.expected_status};
 };
 const cases=raw.cases.map(cleanCase);
 const results=raw.results.map(r=>{
  const c=cleanCase(r);
  if(!Number.isSafeInteger(r.retry)||r.retry<0||r.retry>100||!statuses.has(r.status)||!number(r.duration_ms)||typeof r.explicit_skip!=='boolean'||(r.setup_ms!==undefined&&!number(r.setup_ms))||(r.teardown_ms!==undefined&&!number(r.teardown_ms)))throw Error('Invalid receipt attempt');
  return {...c,retry:r.retry,status:r.status,duration_ms:r.duration_ms,explicit_skip:r.explicit_skip,...(r.setup_ms===undefined?{}:{setup_ms:r.setup_ms}),...(r.teardown_ms===undefined?{}:{teardown_ms:r.teardown_ms})};
 });
 return {format_version:2,sha,run_id:runId,run_attempt:attempt,group,mode,result:raw.result,cases,results};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [file,out,group,mode]=process.argv.slice(2);
 const st=fs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||st.size>4*1024*1024)throw Error('Invalid receipt file');
 const clean=sanitizeReceipt(JSON.parse(fs.readFileSync(file,'utf8')),{sha:process.env.GITHUB_SHA,runId:process.env.GITHUB_RUN_ID,attempt:process.env.GITHUB_RUN_ATTEMPT,group,mode});
 fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,JSON.stringify(clean)+'\n',{flag:'wx'});
}

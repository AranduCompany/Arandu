import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { classifyChanges, isPassivePlan, isPureDependencyClosure, isPureTest } from './risk-policy.mjs';
const m = filename => ({filename,status:'modified'});
assert.equal(isPassivePlan(classifyChanges([m('README.md')])),true);
assert.ok(classifyChanges([m('README.md')]).required.includes('governance'));
assert.ok(!classifyChanges([m('CHANGELOG.md')]).required.includes('governance'));
assert.ok(classifyChanges([m('CHANGELOG.md')]).required.includes('secret-exposure'));
for (const f of ['finance/style.css','docs/perf/bundle-growth-log.json','package.json','.github/workflows/ci.yml']) assert.equal(isPassivePlan(classifyChanges([m(f)])),false);
assert.equal(isPassivePlan(classifyChanges([m('README.md'),m('finance/style.css')])),false);
assert.equal(isPassivePlan(classifyChanges([{filename:'README.md',status:'removed'}])),false);
assert.equal(isPureTest("import {x} from '../lib/finance/a.mjs'; await import('node:fs');"),false);
const src={'lib/finance/a.mjs':"export {x} from './b.mjs';",'lib/finance/b.mjs':"import {x} from './auth.mjs'; export {x};"};
assert.equal(isPureDependencyClosure('lib/finance/a.mjs',p=>src[p]),false);
src['lib/finance/b.mjs']="export const x=1;";
assert.equal(isPureDependencyClosure('lib/finance/a.mjs',p=>src[p]),true);
src['lib/finance/b.mjs']="export const x=import('./foo.mjs');";
assert.equal(isPureDependencyClosure('lib/finance/a.mjs',p=>src[p]),false);
src['lib/finance/b.mjs']="export {x} from'./auth.mjs';";
assert.equal(isPureDependencyClosure('lib/finance/a.mjs',p=>src[p]),false);
src['lib/finance/b.mjs']="export const x=global['fetch'];";
assert.equal(isPureDependencyClosure('lib/finance/a.mjs',p=>src[p]),false);
src['lib/finance/b.mjs']="export const x=import/* comment */('./auth.mjs');"
assert.equal(isPureDependencyClosure('lib/finance/a.mjs',p=>src[p]),false);
const repo=mkdtempSync(path.join(tmpdir(),'arandu-passive-'));
const run=(...args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const script=path.resolve('scripts/ci/validate-passive.mjs');
try {
  run('init','-q');run('config','user.email','test@example.invalid');run('config','user.name','test');
  writeFileSync(path.join(repo,'CHANGELOG.md'),'before\n');run('add','.');run('commit','-qm','before');const before=run('rev-parse','HEAD');
  writeFileSync(path.join(repo,'CHANGELOG.md'),'before\nafter\n');run('add','.');run('commit','-qm','passive');const sha=run('rev-parse','HEAD');
  const event=path.join(repo,'event.json');writeFileSync(event,JSON.stringify({before,after:sha}));
  mkdirSync(path.join(repo,'scripts'));
  const scanner=path.join(repo,'scripts','check-secret-exposure.mjs');writeFileSync(scanner,'process.exit(0);\n');
  const invoke=(extra={})=>spawnSync(process.execPath,[script],{cwd:repo,encoding:'utf8',env:{...process.env,GITHUB_EVENT_PATH:event,GITHUB_EVENT_NAME:'push',GITHUB_SHA:sha,...extra}});
  assert.equal(invoke().status,0,'passive change must execute the independent diff validation');
  writeFileSync(scanner,'process.exit(1);\n');assert.notEqual(invoke().status,0,'secret scan failure must propagate');writeFileSync(scanner,'process.exit(0);\n');
  assert.notEqual(invoke({GITHUB_SHA:before}).status,0,'wrong SHA must fail');
  writeFileSync(event,JSON.stringify({before,after:before}));
  assert.notEqual(invoke().status,0,'wrong push event candidate must fail');
  writeFileSync(event,JSON.stringify({before,after:sha}));
  writeFileSync(path.join(repo,'scripts','check-governance.mjs'),'process.exit(1);\n');
  writeFileSync(path.join(repo,'README.md'),'new readme\n');run('add','README.md');run('commit','-qm','readme');const readmeSha=run('rev-parse','HEAD');
  writeFileSync(event,JSON.stringify({before:sha,after:readmeSha}));
  assert.notEqual(invoke({GITHUB_SHA:readmeSha}).status,0,'README governance failure must propagate');
  mkdirSync(path.join(repo,'finance'));writeFileSync(path.join(repo,'finance','style.css'),'body{}\n');run('add','finance/style.css');run('commit','-qm','non passive');const bad=run('rev-parse','HEAD');
  writeFileSync(event,JSON.stringify({before:readmeSha,after:bad}));
  assert.notEqual(invoke({GITHUB_SHA:bad}).status,0,'CSS cannot use passive path');
} finally {rmSync(repo,{recursive:true,force:true});}
const workflow=readFileSync('.github/workflows/ci.yml','utf8');
const fast=workflow.slice(workflow.indexOf('  fast:\n'),workflow.indexOf('  # Classe C:'));
assert.match(fast,/Validate passive changes\n\s+if: needs\.classify\.outputs\.passive == 'true'\n\s+run: node scripts\/ci\/validate-passive\.mjs/);
for (const command of ['npm ci --include=optional','npm run check:all','npm run build','node scripts/ci/targeted-browser.mjs']) {
  const at=fast.indexOf(`run: ${command}`);assert.ok(at>0,command);assert.match(fast.slice(Math.max(0,at-250),at),/if: needs\.classify\.outputs\.passive != 'true'/,command);
}
console.log('Passive path: exact SHA, actual diff, independent classification and fast-path conditions PASS');
// Exercise an actual two-parent pull-request merge, not just a push fixture.
const prRepo=mkdtempSync(path.join(tmpdir(),'arandu-passive-pr-'));
const prGit=(...args)=>execFileSync('git',args,{cwd:prRepo,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
try {
  prGit('init','-q');prGit('config','user.email','test@example.invalid');prGit('config','user.name','test');
  writeFileSync(path.join(prRepo,'CHANGELOG.md'),'base\n');prGit('add','CHANGELOG.md');prGit('commit','-qm','base');
  const baseSha=prGit('rev-parse','HEAD');prGit('switch','-qc','feature');
  writeFileSync(path.join(prRepo,'CHANGELOG.md'),'base\nchange\n');prGit('add','CHANGELOG.md');prGit('commit','-qm','head');const headSha=prGit('rev-parse','HEAD');
  prGit('switch','-qc','integration',baseSha);prGit('merge','--no-ff','--no-edit','feature');const mergeSha=prGit('rev-parse','HEAD');
  const event=path.join(prRepo,'event.json');writeFileSync(event,JSON.stringify({pull_request:{base:{sha:baseSha},head:{sha:headSha}}}));
  mkdirSync(path.join(prRepo,'scripts'));writeFileSync(path.join(prRepo,'scripts','check-secret-exposure.mjs'),'process.exit(0);\n');
  const result=spawnSync(process.execPath,[script],{cwd:prRepo,encoding:'utf8',env:{...process.env,GITHUB_EVENT_PATH:event,GITHUB_EVENT_NAME:'pull_request',GITHUB_SHA:mergeSha}});
  assert.equal(result.status,0,`valid PR merge must pass: ${result.stderr}`);
  writeFileSync(event,JSON.stringify({pull_request:{base:{sha:baseSha},head:{sha:baseSha}}}));
  assert.notEqual(spawnSync(process.execPath,[script],{cwd:prRepo,env:{...process.env,GITHUB_EVENT_PATH:event,GITHUB_EVENT_NAME:'pull_request',GITHUB_SHA:mergeSha}}).status,0,'wrong PR head must fail');
} finally {rmSync(prRepo,{recursive:true,force:true});}
console.log('Passive path: real two-parent PR merge and incorrect parent PASS');

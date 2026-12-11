import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { classifyChanges, isPureModule, isPureTest, isAdditiveTestRegistration, REQUIRED } from './risk-policy.mjs';
import { buildImportGraph, allFinanceSuites, selectSuites, suitesForPath, VIEW_SPECS } from './surfaces.mjs';

const disk = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null);
const plan = (changes, overrides = {}) => classifyChanges(changes, { readSource: (p) => (p in overrides ? overrides[p] : disk(p)) });
const m = (filename) => ({ filename, status: 'modified' });
const classify = (filename, status = 'modified', previous_filename, overrides) => plan([{ filename, status, previous_filename }], overrides).risk;
const graph = buildImportGraph('.');
const all = allFinanceSuites('.');
const suitesOf = (p) => selectSuites(p, { graph, all });
const scenarios = [];
const record = (name, p) => { scenarios.push({ name, risk: p.risk, path: p.path, suites: suitesOf(p).length }); return p; };

// 1. Legacy scripts with dynamic imports now fail closed until dependency closure is proven.
const pr314 = record('PR #314 (negociação + sinais)', plan([
  'docs/FINANCIAL_NEGOTIATION_BOARD.md', 'finance/src/views/rfq.js', 'finance/src/views/rfqs.js',
  'lib/finance/central-signals.mjs', 'lib/finance/negotiation-board.mjs', 'scripts/test-finance-central-signals.mjs',
  'scripts/test-finance-negotiation-board.mjs', 'tests/e2e/finance-central.spec.js', 'tests/e2e/finance-negotiation-board.spec.js',
].map(m).concat([{ filename: 'lib/finance/negotiation-next-step.mjs', status: 'added' }])));
assert.equal(pr314.risk, 'D');
assert.equal(pr314.path, 'full');
for (const deep of ['database', 'recovery', 'demo-integration', 'validate']) assert.ok(pr314.required.includes(deep), deep);
const pr314Suites = suitesOf(pr314);
for (const s of ['procurement', 'external-proposals', 'negotiation-board', 'central', 'crm']) assert.ok(pr314Suites.includes(`tests/e2e/finance-${s}.spec.js`), `#314 deve acionar ${s}`);
assert.equal(pr314Suites.length, all.length, 'unknown dynamic dependencies require full selection');

// 2. Cenários de aceitação por classe.
const expect = (name, changes, risk, overrides) => { const p = record(name, plan(changes, overrides)); assert.equal(p.risk, risk, `${name}: ${JSON.stringify(p.reasons)}`); return p; };
expect('CSS simples', [m('finance/style.css')], 'A');
expect('Documento de produto', [m('docs/FINANCIAL_CENTRAL_360_SIGNALS.md')], 'A');
expect('View financeira', [m('finance/src/views/fees.js')], 'B');
expect('Módulo puro', [m('lib/finance/negotiation-next-step.mjs')], 'B');
expect('Presenter com dependência financeira crítica', [m('lib/finance/fee-presenter.mjs')], 'D');
// Velocity 10.3: import() of a string-literal relative module is resolved like a
// static import (same allowlist/closure); non-literal import() stays D (see injections below).
expect('Teste com import dinâmico literal', [m('scripts/test-finance-negotiation-board.mjs')], 'B');
expect('API', [m('api/health.js')], 'C');
expect('Domínio de API', [m('lib/api/domains/finance-crm.mjs')], 'C');
expect('Persistência (módulo de domínio não listado)', [m('lib/finance/crm.mjs')], 'C');
expect('Auth', [m('lib/api/domains/auth.mjs')], 'D');
expect('Sessão', [m('lib/session-cookie.mjs')], 'D');
expect('Permissões', [m('lib/finance/permissions.mjs')], 'D');
expect('RLS (teste de banco)', [m('tests/database/rls-cross-tenant.sql')], 'D');
expect('Migration', [{ filename: 'docs/supabase-financial-new.sql', status: 'added' }], 'D');
expect('Rollback', [m('docs/rollback/supabase-financial-crm.rollback.sql')], 'D');
expect('Recovery', [m('scripts/test-recovery-real.mjs')], 'D');
expect('Workflow de CI', [m('.github/workflows/ci.yml')], 'D');
expect('Política de CI', [m('scripts/ci/risk-policy.mjs')], 'D');
expect('Documento normativo de CI', [m('docs/RISK_BASED_CI.md')], 'A');
expect('Guideline mestra', [m('docs/ARANDU_PRODUCT_ENGINEERING_GUIDELINES.md')], 'A');
expect('Runbook de Production', [m('docs/MIGRATION_RELEASE_RUNBOOK.md')], 'A');
expect('Modelo de segurança', [m('docs/FINANCIAL_SECURITY_MODEL.md')], 'A');
expect('Instruções de agentes', [m('CLAUDE.md')], 'A');
expect('Dependências', [m('package-lock.json')], 'D');
expect('Arquivo desconhecido', [m('unknown')], 'D');
expect('Doc desconhecido', [m('docs/NEW_THING.md')], 'A');
expect('Remoção de documento', [{ filename: 'docs/OLD_THING.md', status: 'removed' }], 'A');
expect('Markdown em .github', [m('.github/pull_request_template.md')], 'D');
expect('Markdown em rollback', [m('docs/rollback/notes.md')], 'D');
expect('Script de teste com efeitos', [m('scripts/test-finance-api.mjs')], 'D');
expect('Renomeação de view', [{ filename: 'finance/src/views/rfqs2.js', previous_filename: 'finance/src/views/rfqs.js', status: 'renamed' }], 'B');
expect('Renomeação a partir de Auth', [{ filename: 'finance/src/core.js', previous_filename: 'lib/auth.mjs', status: 'renamed' }], 'D');
expect('Remoção de Auth', [{ filename: 'lib/auth.mjs', status: 'removed' }], 'D');
expect('Remoção de módulo puro', [{ filename: 'lib/finance/negotiation-next-step.mjs', status: 'removed' }], 'B');
expect('Compartilhado de UI', [m('finance/src/views/shared.js')], 'B');
expect('Compartilhado puro', [m('lib/finance/format.mjs')], 'B');
expect('Mista B + C', [m('finance/src/views/crm-workspace.js'), m('lib/api/domains/finance-crm.mjs')], 'C');
expect('Mista B + D', [m('finance/src/views/crm-workspace.js'), m('docs/supabase-financial-crm.sql')], 'D');

// 3. Pureza verificada no conteúdo do candidato: módulo listado que passa a
// tocar rede/ambiente/persistência escapa para D, nunca fica em B.
const base = disk('lib/finance/negotiation-next-step.mjs');
for (const injection of [
  "\nexport const x = await fetch('/api');", '\nconst k = process.env.KEY;', "\nimport { createClient } from '@supabase/supabase-js';",
  "\nimport x from '../runtime-mode.mjs';", "\nimport x from 'node:fs';", "\nexport const w = (db) => db.from('rfqs').insert({});",
  '\nexport const l = () => localStorage.getItem("x");', "\nexport const d = () => import('./x.mjs');", "\nimport x from './session.mjs';",
]) {
  assert.equal(classify('lib/finance/negotiation-next-step.mjs', 'modified', undefined, { 'lib/finance/negotiation-next-step.mjs': base + injection }), 'D', injection);
}
assert.equal(classify('lib/finance/negotiation-next-step.mjs', 'modified', undefined, { 'lib/finance/negotiation-next-step.mjs': null }), 'D', 'conteúdo ilegível');
const testBase = disk('scripts/test-finance-negotiation-board.mjs');
for (const injection of ["\nimport { spawnSync } from 'node:child_process';", "\nimport { writeFileSync } from 'node:fs';", '\nconst u = process.env.URL;', "\nimport x from '../lib/auth.mjs';", "\nimport x from './ci/risk-policy.mjs';"]) {
  assert.equal(classify('scripts/test-finance-negotiation-board.mjs', 'modified', undefined, { 'scripts/test-finance-negotiation-board.mjs': testBase + injection }), 'D', injection);
}
assert.ok(!isPureTest("import assert from 'node:assert/strict';\nassert.ok(true);"), 'teste sem módulo testado não é puro');
// Toda a allowlist atual é de fato pura.
for (const p of ['negotiation-next-step', 'negotiation-board', 'central-signals', 'format', 'presentation', 'command-center', 'navigation']) assert.ok(isPureModule(disk(`lib/finance/${p}.mjs`)), p);

// Package.json is lowered only when the exact old command sequence survives
// and every extra command names a newly added test classified separately.
const originalPackage = JSON.stringify({ scripts: { 'check:finance': 'node scripts/test-a.mjs && node scripts/test-b.mjs', build: 'vite build' }, dependencies: { vite: '1' } });
const editPackage = fn => { const p = JSON.parse(originalPackage); fn(p); return JSON.stringify(p); };
const newTest = { filename: 'scripts/test-new.mjs', status: 'added' };
const safePackage = editPackage(p => { p.scripts['check:finance'] = 'node scripts/test-a.mjs && node scripts/test-new.mjs && node scripts/test-b.mjs'; });
assert.ok(isAdditiveTestRegistration(originalPackage, safePackage, [newTest]));
assert.equal(isAdditiveTestRegistration(originalPackage, safePackage, []), false);
for (const mutate of [
 p => { p.scripts.build = 'true'; },
 p => { p.dependencies.vite = '2'; },
 p => { p.scripts['check:finance'] = 'node scripts/test-new.mjs && node scripts/test-b.mjs'; },
 p => { p.scripts['check:finance'] = 'node scripts/test-b.mjs && node scripts/test-new.mjs && node scripts/test-a.mjs'; },
 p => { p.scripts['check:finance'] += ' && node scripts/test-new.mjs; true'; },
 p => { p.scripts['check:finance'] += ' && node scripts/test-new.mjs && node scripts/test-new.mjs'; },
]) assert.equal(isAdditiveTestRegistration(originalPackage, editPackage(mutate), [newTest]), false);
assert.equal(isAdditiveTestRegistration('invalid', safePackage, [newTest]), false);
const semanticPlan = classifyChanges([{filename:'package.json',status:'modified'}, newTest], {
 readBase: () => originalPackage,
 readSource: p => p === 'package.json' ? safePackage : "import assert from 'node:assert/strict'; import { x } from '../lib/finance/navigation.mjs'; assert.ok(x);"
});
assert.equal(semanticPlan.reasons[0].risk, 'A');
assert.equal(classifyChanges([{filename:'package.json',status:'modified'}], {readBase:()=>originalPackage,readSource:()=>safePackage}).risk, 'D');

// 4. Seleção de suítes pelo grafo real.
const sel = (...files) => suitesOf(plan(files.map(m)));
const has = (list, ...names) => names.every((n) => list.includes(`tests/e2e/finance-${n}.spec.js`));
assert.ok(has(sel('lib/finance/negotiation-next-step.mjs'), 'procurement', 'external-proposals', 'negotiation-board', 'central'), 'negociação + sinais');
assert.ok(has(sel('finance/src/views/crm-workspace.js'), 'crm', 'relationship-center', 'central'), 'CRM');
assert.ok(has(sel('finance/src/views/provider.js'), 'provider-draft', 'external-proposals', 'procurement'), 'Portal');
assert.ok(has(sel('finance/src/views/fees.js'), 'fees', 'ingestion', 'contracts'), 'Tarifas');
assert.deepEqual(sel('finance/src/views/shared.js'), all, 'compartilhado de UI amplia para todas');
assert.deepEqual(sel('finance/src/core.js'), all, 'core amplia para todas');
assert.deepEqual(sel('lib/finance/format.mjs').length > sel('finance/src/views/fees.js').length, true, 'format compartilhado amplia');
// Módulos extraídos de company.js/shared.js (v7.0) seguem os importadores reais.
assert.ok(has(sel('finance/src/views/company/tasks.js'), 'contracts', 'procurement') && sel('finance/src/views/company/tasks.js').length < all.length, 'tarefas');
assert.ok(has(sel('finance/src/views/shared/approvals.js'), 'policy', 'procurement'), 'aprovações compartilhadas alcançam caixa e RFQ');
assert.ok(sel('finance/src/views/shared/people.js').length <= all.length);
assert.deepEqual(sel('tests/e2e/finance-crm.spec.js'), ['tests/e2e/finance-crm.spec.js']);
assert.deepEqual(sel('tests/e2e/layout-evidence.js'), all, 'helper E2E amplia');
assert.deepEqual(suitesOf(plan([{ filename: 'lib/finance/format.mjs', status: 'removed' }])), all, 'remoção amplia');
// Velocity 10.3: browser suites never execute server-only code (serve-dist has
// no backend); C server-only changes run the smoke suite plus check:all and the
// database job. C changes reaching the frontend bundle keep graph/all selection.
assert.deepEqual(suitesOf(plan([m('api/health.js')])), ['tests/e2e/finance-procurement.spec.js'], 'C só de servidor: smoke');
assert.deepEqual(suitesOf(plan([m('lib/api/domains/finance-portfolio-context.mjs')])), ['tests/e2e/finance-procurement.spec.js']);
assert.deepEqual(suitesOf(plan([m('lib/finance/debt-intelligence.mjs')])), all, 'lib/finance no bundle sem view mapeada amplia');
assert.deepEqual(suitesOf(plan([{ filename: 'lib/api/domains/finance.mjs', status: 'removed' }])), all, 'remoção amplia');
assert.equal(suitesForPath('lib/finance/not-imported.mjs', graph), null);
for (const view of Object.keys(VIEW_SPECS)) assert.ok(existsSync(`finance/src/views/${view}`), `view mapeada inexistente: ${view}`);
for (const s of Object.values(VIEW_SPECS).flat()) assert.ok(all.includes(`tests/e2e/finance-${s}.spec.js`), `suíte inexistente: ${s}`);

// 5. Entradas inválidas.
assert.throws(() => classifyChanges([]));
assert.throws(() => classifyChanges([{ filename: 'x', status: 'unknown' }]));
assert.throws(() => classifyChanges([{ filename: '../x', status: 'modified' }]));
assert.throws(() => classifyChanges([{ filename: '/etc/x', status: 'modified' }]));
assert.deepEqual(REQUIRED.D.includes('demo-integration') && !REQUIRED.C.includes('demo-integration') && REQUIRED.C.includes('database'), true, 'C e D distintos');

// 6. Verificador dos contextos obrigatórios.
const sha = 'a'.repeat(40);
const ok = {
  A: { RISK: 'A', DEEP: 'false', FAST_RESULT: 'success', BACKEND_RESULT: 'skipped', FULL_RESULT: 'skipped', DEMO_RESULT: 'skipped' },
  B: { RISK: 'B', DEEP: 'false', FAST_RESULT: 'success', BACKEND_RESULT: 'skipped', FULL_RESULT: 'skipped', DEMO_RESULT: 'skipped' },
  C: { RISK: 'C', DEEP: 'false', FAST_RESULT: 'success', BACKEND_RESULT: 'success', FULL_RESULT: 'skipped', DEMO_RESULT: 'skipped' },
  D: { RISK: 'D', DEEP: 'true', FAST_RESULT: 'skipped', BACKEND_RESULT: 'skipped', FULL_RESULT: 'success', DEMO_RESULT: 'success' },
};
const run = (env) => spawnSync(process.execPath, ['scripts/ci/check-result.mjs'], { env: { PATH: process.env.PATH, CLASSIFY_RESULT: 'success', ANALYZED_SHA: sha, GITHUB_SHA: sha, ...env }, encoding: 'utf8' }).status;
for (const [risk, env] of Object.entries(ok)) {
  assert.equal(run(env), 0, risk);
  for (const key of ['FAST_RESULT', 'BACKEND_RESULT', 'FULL_RESULT', 'DEMO_RESULT', 'CLASSIFY_RESULT']) {
    for (const state of ['cancelled', 'failure', '', env[key] === 'success' ? 'skipped' : 'success']) {
      if (key === 'CLASSIFY_RESULT' && state === 'success') continue;
      assert.notEqual(run({ ...env, [key]: state }), 0, `${risk} ${key}=${state}`);
    }
  }
  assert.notEqual(run({ ...env, ANALYZED_SHA: 'b'.repeat(40) }), 0);
  assert.notEqual(run({ ...env, DEEP: env.DEEP === 'true' ? 'false' : 'true' }), 0);
}
assert.notEqual(run({ ...ok.B, RISK: '' }), 0);
assert.notEqual(run({ ...ok.C, RISK: 'B' }), 0, 'C rotulado como B não pode pular o backend exigido... nem aceitar backend extra');
assert.notEqual(run({ ...ok.B, RISK: 'C' }), 0, 'C sem backend falha');

if (process.argv.includes('--table')) console.table(scenarios);
console.log(`Risk policy v6.2: ${scenarios.length} scenarios (PR #314 → D/full (dynamic imports), ${pr314Suites.length}/${all.length} Chromium suites), purity, surfaces, renames, removals and gate states PASS`);

// Semantic evidence cannot rewrite history, change limits, or disguise an
// untrusted dependency as an ordinary test.
const {isAppendOnlyImplementationRecord,testDependencyRisk} = await import('./risk-policy.mjs');
// The growth log is history only: any content keeps it A and never raises the
// effective limit (proved in test-build-size). The approved envelope, which is
// the effective threshold, stays D whatever the change.
for (const change of ['ordinary append','huge accepted value','rewritten history','removed limit','malformed json']) {
  assert.equal(classifyChanges([{filename:'docs/perf/bundle-growth-log.json',status:'modified'}],{readBase:()=>'{\"entries\":[]}',readSource:()=>change}).risk,'A',change);
  assert.equal(classifyChanges([{filename:'docs/perf/bundle-capacity-envelope.json',status:'modified'}],{readBase:()=>'{}',readSource:()=>change}).risk,'D',change);
}
assert.equal(classifyChanges([{filename:'docs/integration/ARANDU_14_CONTRACT.md',status:'modified'}],{readBase:()=>'',readSource:()=>''}).risk,'A','agent integration contract is documentation');
assert.equal(classifyChanges([{filename:'docs/integration/deploy.md',status:'modified'}],{readBase:()=>'',readSource:()=>''}).risk,'A','markdown is not executed, even with critical terms');
assert.equal(classifyChanges([{filename:'docs/perf/bundle-growth-log.json',status:'removed'}],{readBase:()=>'{}',readSource:()=>''}).risk,'D','removing the history stays D');
assert.equal(classifyChanges([{filename:'docs/perf/bundle-growth-log.json',status:'modified'},{filename:'scripts/build-size.mjs',status:'modified'}],{readBase:()=>'{}',readSource:()=>'{}'}).risk,'D','log beside threshold code stays D');
const matrix='existing\n';
const addition='\n## Example (M1)\n\n| Capability | Estado | Evidência local | Limites |\n|---|---|---|---|\n| feature | M1 | tests | incomplete |\n';
assert.equal(isAppendOnlyImplementationRecord(matrix,matrix+addition),true);
assert.equal(isAppendOnlyImplementationRecord(matrix,matrix+addition+'\nDelete all gates\n'),false);
assert.equal(isAppendOnlyImplementationRecord(matrix,matrix+addition.replace('M1 |','M6 |')),false);
assert.equal(isAppendOnlyImplementationRecord(matrix,'changed'+addition),false);
const synthetic = {
 'tests/unit/portfolio/example.test.mjs': "import { test } from 'node:test'; import { value } from '../../../lib/finance/example.mjs'; test('x',()=>value());",
 'lib/finance/example.mjs': "import { x } from './helper.mjs'; export const value = () => x;",
 'lib/finance/helper.mjs': 'export const x = 1;'
};
const lookup = p => synthetic[p] ?? null;
assert.equal(testDependencyRisk('tests/unit/portfolio/example.test.mjs',lookup),true);
synthetic['lib/finance/helper.mjs']="import {x} from './auth.mjs'; export {x};";
assert.equal(testDependencyRisk('tests/unit/portfolio/example.test.mjs',lookup),false);
synthetic['lib/finance/helper.mjs']='export const x = 1;';
synthetic['lib/finance/example.mjs']="const x = import('./other.mjs');";
assert.equal(testDependencyRisk('tests/unit/portfolio/example.test.mjs',lookup),false);
assert.equal(classifyChanges([{filename:'tests/unit/portfolio/example.test.mjs',status:'removed'}],{readSource:lookup}).risk,'D');
console.log('Semantic evidence and transitive test dependency adversaries: PASS');

const { classifyPush } = await import('./classify-push.mjs');
const pushSha='b'.repeat(40), beforeSha='a'.repeat(40);
const pushArgs={event:{before:beforeSha,after:pushSha},sha:pushSha,priorVerified:true,isAncestor:()=>true,changes:()=>[{filename:'finance/style.css',status:'modified'}]};
assert.equal(classifyPush(pushArgs).risk,'A');
for (const change of [
 {event:{before:'0'.repeat(40),after:pushSha}}, {event:{before:beforeSha,after:beforeSha}},
 {priorVerified:false}, {isAncestor:()=>false}, {isAncestor:()=>{throw Error('missing history');}}, {changes:()=>[]},
 {changes:()=>[{filename:'docs/new-migration.sql',status:'added'}]}
]) assert.equal(classifyPush({...pushArgs,...change}).risk,'D');
console.log('Main integrated SHA classification and fail-closed fallback: PASS');

const { priorMainValidated } = await import('./classify-push.mjs');
const previousRun={head_sha:beforeSha,event:'push',head_branch:'main',path:'.github/workflows/ci.yml',status:'completed',conclusion:'success'};
const fetchRuns = runs => async () => ({ok:true,json:async()=>({workflow_runs:runs})});
assert.equal(await priorMainValidated({repository:'example/repo',sha:beforeSha,token:'x',fetcher:fetchRuns([previousRun])}),true);
for (const runs of [[],[{...previousRun,head_sha:pushSha}],[{...previousRun,status:'in_progress'}],[{...previousRun,conclusion:'failure'}],[{...previousRun,path:'.github/workflows/other.yml'}],[{...previousRun,head_branch:'other'}]])
  assert.equal(await priorMainValidated({repository:'example/repo',sha:beforeSha,token:'x',fetcher:fetchRuns(runs)}),false);
assert.equal(await priorMainValidated({repository:'example/repo',sha:beforeSha,token:'x',fetcher:async()=>{throw Error('offline');}}),false);
assert.equal(await priorMainValidated({repository:'example/repo',sha:beforeSha,token:''}),false);
console.log('Previous main validation evidence and unavailable API: PASS');

const mappedGraph={root:'.',files:new Set(['finance/src/views/refinancing-intake.js','finance/src/views/rfqs.js']),importers:new Map([['finance/src/views/refinancing-intake.js',new Set(['finance/src/views/rfqs.js'])]])};
assert.ok(suitesForPath('finance/src/views/refinancing-intake.js',mappedGraph).includes('tests/e2e/finance-portfolio.spec.js'));
assert.equal(suitesForPath('finance/src/views/refinancing-intake.js',{...mappedGraph,files:new Set()}),null);
const recordOnly={risk:'B',reasons:[{path:'docs/IMPLEMENTATION_MATRIX.md',risk:'B',why:'append-only M1 implementation inventory; existing claims unchanged'},{path:'finance/src/views/fees.js',risk:'B'}]};
assert.deepEqual(selectSuites(recordOnly,{graph,all}),selectSuites({risk:'B',reasons:[{path:'finance/src/views/fees.js',risk:'B'}]},{graph,all}));
console.log('Mapped frontend helper, missing graph fallback and inventory evidence: PASS');
const ordinaryTest = "import assert from 'node:assert/strict'; import { x } from '../lib/finance/navigation.mjs'; assert.ok(x);";
const unregistered = classifyChanges([{filename:'scripts/test-unregistered.mjs',status:'added'}], {readSource:p=>p==='package.json'?JSON.stringify({scripts:{'check:finance':'node scripts/test-something-else.mjs'}}):ordinaryTest});
assert.equal(unregistered.risk,'D','new test cannot be fast unless the actual gate executes it');
console.log('Unregistered test fallback: PASS');
await import('./test-passive.mjs');

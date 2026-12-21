import test from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_BUILD_TARGET, evaluateBuildTarget } from '../../../lib/demo/build-target.mjs';

const project = (over = {}) => ({
  id: DEMO_BUILD_TARGET.projectId, name: 'arandu-demo', autoAssignCustomDomains: false,
  link: { type: 'github', org: 'AranduCompany', repo: 'Arandu', productionBranch: 'main', deployHooks: [], ...(over.link || {}) },
  ...Object.fromEntries(Object.entries(over).filter(([k]) => k !== 'link'))
});
const alias = (over = {}) => ({ alias: 'arandu-demo.vercel.app', projectId: DEMO_BUILD_TARGET.projectId, deploymentId: 'dpl_62BQ3w7YYBb51N6wAVh74HcNSYDX', ...over });
const hook = (ref) => ({ ref, name: 'x', id: 'secret-id', url: 'https://api.vercel.com/v1/integrations/deploy/prj_x/secret-id' });
const failing = (r) => r.checks.filter((c) => !c.ok).map((c) => c.name);

test('antes do hook: projeto da Demo, vínculo git e autoatribuição desligada passam', () => {
  const r = evaluateBuildTarget({ project: project(), alias: alias(), phase: 'before-hook' });
  assert.equal(r.verdict, 'PASS');
  assert.equal(r.alias_deployment, 'dpl_62BQ3w7YYBb51N6wAVh74HcNSYDX');
});

test('autoatribuição precisa ser false explícito: true, ausente ou nulo reprovam', () => {
  for (const value of [true, undefined, null, 'false', 0]) {
    const r = evaluateBuildTarget({ project: project({ autoAssignCustomDomains: value }), alias: alias(), phase: 'before-hook' });
    assert.equal(r.verdict, 'FAIL');
    assert.deepEqual(failing(r), ['auto_assign_off']);
  }
});

test('ativação exige exatamente um hook na main e nenhum em outra branch', () => {
  assert.deepEqual(failing(evaluateBuildTarget({ project: project(), alias: alias(), phase: 'activation' })), ['deploy_hook']);
  assert.equal(evaluateBuildTarget({ project: project({ link: { deployHooks: [hook('main')] } }), alias: alias(), phase: 'activation' }).verdict, 'PASS');
  for (const hooks of [[hook('main'), hook('main')], [hook('main'), hook('pilot')], [hook('pilot')]]) {
    assert.deepEqual(failing(evaluateBuildTarget({ project: project({ link: { deployHooks: hooks } }), alias: alias(), phase: 'activation' })), ['deploy_hook']);
  }
});

test('outro projeto, outro repositório ou alias de outro projeto reprovam', () => {
  assert.ok(failing(evaluateBuildTarget({ project: project({ id: 'prj_other', name: 'arandu' }), alias: alias(), phase: 'before-hook' })).includes('project_identity'));
  assert.ok(failing(evaluateBuildTarget({ project: project({ link: { org: 'someone' } }), alias: alias(), phase: 'before-hook' })).includes('git_link'));
  assert.ok(failing(evaluateBuildTarget({ project: project({ link: { productionBranch: 'pilot' } }), alias: alias(), phase: 'before-hook' })).includes('git_link'));
  assert.deepEqual(failing(evaluateBuildTarget({ project: project(), alias: alias({ projectId: 'prj_other' }), phase: 'before-hook' })), ['public_alias']);
  assert.deepEqual(failing(evaluateBuildTarget({ project: project(), alias: {}, phase: 'before-hook' })), ['public_alias']);
  assert.equal(evaluateBuildTarget({ project: null, alias: null, phase: 'before-hook' }).verdict, 'FAIL');
});

test('o resultado nunca carrega id ou URL de hook', () => {
  const r = evaluateBuildTarget({ project: project({ link: { deployHooks: [hook('main')] } }), alias: alias({ protectionBypass: { k: 'v' } }), phase: 'activation' });
  assert.doesNotMatch(JSON.stringify(r), /secret-id|integrations\/deploy|protectionBypass/);
  assert.throws(() => evaluateBuildTarget({ project: project(), alias: alias(), phase: 'promote' }), /fase desconhecida/);
});

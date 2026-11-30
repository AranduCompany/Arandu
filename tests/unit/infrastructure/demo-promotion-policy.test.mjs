import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePromotion } from '../../../scripts/demo/promotion/policy.mjs';
const sha = 'a'.repeat(40), projectId = 'prj_gNlaSRgQ7p6x6518q1fUmfzKNi6U';
const valid = () => ({ candidate: { id: 'dpl_new', projectId, target: 'production', state: 'READY', repo: 'lucasweber1202/Arandu', ref: 'main', sha }, mainSha: sha, checks: ['database','deploy-boundaries','validate','presentation'].map(name => ({name, sha, appId: 15368, status: 'completed', conclusion: 'success'})), schema: {sha, compatible: true}, smoke: {deploymentId: 'dpl_new', sha, passed: true}, current: {id: 'dpl_old', projectId, state: 'READY', rollbackEligible: true}, lockHeld: true });
test('somente candidato completo e atual é elegível', () => {
  assert.equal(evaluatePromotion(valid()).eligible, true);
  for (const mutate of [x => x.mainSha = 'b'.repeat(40), x => x.candidate.projectId = 'production', x => x.checks[0].conclusion = 'failure', x => x.checks[0].appId = 1, x => x.checks.push(x.checks[0]), x => x.schema.compatible = false, x => x.smoke.deploymentId = 'dpl_old', x => x.current.rollbackEligible = false, x => x.lockHeld = false]) {
    const input = valid(); mutate(input); assert.equal(evaluatePromotion(input).eligible, false);
  }
});

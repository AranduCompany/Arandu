import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

test('unverified merge group cannot produce a Trust approval', () => {
  const result = spawnSync(process.execPath, ['scripts/trust/verify.mjs'], {
    encoding: 'utf8', env: { ...process.env, TRUST_RUN_EVENT: 'merge_group', TRUST_RUN_ID: '1', TRUST_PR_NUMBER: '1' }
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /TRUST_GROUP_BLOCKED/);
  assert.doesNotMatch(result.stdout, /TRUST_RESULT|success/);
});

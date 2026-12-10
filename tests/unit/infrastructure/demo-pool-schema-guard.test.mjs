import test from 'node:test';
import assert from 'node:assert/strict';
import { assertPoolSchema } from '../../../lib/demo/pool-schema-guard.mjs';
import { EXPECTED_SCHEMA_VERSION } from '../../../lib/finance/pilot-doctor.mjs';

test('preflight exige marcador exato e relação acessível antes da manutenção', async () => {
  const calls = [];
  const read = async (path) => { calls.push(path); return path.startsWith('fin_settings') ? [{ value: EXPECTED_SCHEMA_VERSION }] : []; };
  assert.deepEqual(await assertPoolSchema(read), { schema_version: EXPECTED_SCHEMA_VERSION });
  assert.equal(calls.length, 2);
  assert.match(calls[1], /^fin_negotiation_proposal_links\?/);
  for (const markers of [[], [{ value: 'old' }], [{ value: EXPECTED_SCHEMA_VERSION }, { value: EXPECTED_SCHEMA_VERSION }]]) {
    let n = 0;
    await assert.rejects(assertPoolSchema(async () => { n++; return markers; }), /pool_schema_mismatch/);
    assert.equal(n, 1);
  }
  await assert.rejects(assertPoolSchema(async () => { throw Error('offline'); }), /pool_schema_unverifiable/);
  await assert.rejects(assertPoolSchema(async (path) => { if (path.startsWith('fin_settings')) return [{ value: EXPECTED_SCHEMA_VERSION }]; throw Error('404'); }), /fin_negotiation_proposal_links indisponível/);
});

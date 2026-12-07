// Linha de base do estado de visitante no apply: qualquer mudança entre a leitura
// anterior ao dump e a decisão é NO-GO. Contagens de tabela não são usadas como prova.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { visitorBaselineProblems, visitorFingerprint, decideDemoRelease } from '../../../lib/demo-recovery-policy.mjs';

const inv = (over = {}) => ({
  deployment_environment: 'demo', schema_version: 'financial-demo-pool-integrity-1', postgres_major: 17,
  visitor_state: { organizations: 0, events_after_claim: 0 },
  workspaces: { by_status: { ready: 3 }, claimed_valid: 0, claimed_valid_next_expiry: null, provisioning: 0 },
  ...over,
});
const codes = (list) => list.map(([code]) => code);

test('linha de base idêntica não gera NO-GO de visitante', () => {
  assert.deepEqual(visitorBaselineProblems(inv(), inv()), []);
});

test('ausência da linha de base é recusada', () => {
  assert.deepEqual(codes(visitorBaselineProblems(undefined, inv())), ['VISITOR_BASELINE_MISSING']);
});

test('estado de visitante não determinado é recusado', () => {
  assert.deepEqual(codes(visitorBaselineProblems(inv({ visitor_state: undefined }), inv())), ['VISITOR_STATE_UNKNOWN']);
});

test('evento de visitante após a linha de base é recusado mesmo com as mesmas contagens de tabela', () => {
  const after = inv({ visitor_state: { organizations: 1, events_after_claim: 2 } });
  assert.deepEqual(codes(visitorBaselineProblems(inv(), after)), ['VISITOR_STATE_CHANGED_SINCE_SNAPSHOT']);
});

test('claim que muda o status do workspace é recusado', () => {
  const after = inv({ workspaces: { by_status: { ready: 2, claimed: 1 }, claimed_valid: 1, claimed_valid_next_expiry: '2026-12-08T00:00:00Z', provisioning: 0 } });
  assert.deepEqual(codes(visitorBaselineProblems(inv(), after)), ['VISITOR_STATE_CHANGED_SINCE_SNAPSHOT']);
});

test('fingerprint ignora a ordem das chaves do agregado SQL', () => {
  const a = inv({ workspaces: { by_status: { ready: 3, claimed: 0 }, claimed_valid: 0, provisioning: 0 } });
  const b = inv({ workspaces: { by_status: { claimed: 0, ready: 3 }, claimed_valid: 0, provisioning: 0 } });
  assert.equal(visitorFingerprint(a), visitorFingerprint(b));
});

test('decideDemoRelease só inclui o código de visitante quando a linha de base diverge', () => {
  const base = { declaredEnvironment: 'demo', connectionRef: 'offgpyysgdhfemjlchod', inventory: inv(), evidence: undefined, preservation: undefined,
    lock: { held: true, holder_matches: true }, authorization: 'issue-366-window-0001' };
  const same = decideDemoRelease({ ...base, before: inv() }).nogo.map((n) => n.code);
  assert.equal(same.includes('VISITOR_STATE_CHANGED_SINCE_SNAPSHOT'), false);
  assert.equal(same.includes('VISITOR_BASELINE_MISSING'), false);
  const changed = decideDemoRelease({ ...base, before: inv({ visitor_state: { organizations: 0, events_after_claim: 1 } }) }).nogo.map((n) => n.code);
  assert.equal(changed.includes('VISITOR_STATE_CHANGED_SINCE_SNAPSHOT'), true);
  const missing = decideDemoRelease({ ...base }).nogo.map((n) => n.code);
  assert.equal(missing.includes('VISITOR_BASELINE_MISSING'), true);
});

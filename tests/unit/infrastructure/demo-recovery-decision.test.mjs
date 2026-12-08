// Decisão pura da recuperação in-place da Demo (lib/demo-recovery-policy.mjs):
// cada NO-GO é exercitado isoladamente; o caminho feliz é o único que passa.
import assert from 'node:assert/strict';
import test from 'node:test';
import { decideDemoRecovery, RECOVERY_CHECKS } from '../../../lib/demo-recovery-policy.mjs';
import { DEMO_REF, LEGACY_REF } from '../../../lib/release-migration-guard.mjs';

const AFTER = 'financial-negotiation-corporate-decision-1';
const TARGET = 'financial-demo-pool-integrity-1';
const H = (c) => c.repeat(64);
const now = Date.parse('2026-12-07T02:00:00Z');
const inv = (over = {}) => ({ deployment_environment: 'demo', schema_version: AFTER, postgres_major: 17,
  users: { total: 36, fictitious: 36, workspace_accounts: 20, unclassified: 0 }, auth: { non_email_identities: 0, mfa_factors: 0, sso_providers: 0 },
  organizations: { total: 24, fictitious: 24, unclassified: 0 }, workspaces: { by_status: { ready: 3 }, claimed_valid: 0, claimed_valid_next_expiry: null, provisioning: 0 },
  visitor_state: { organizations: 0, events_after_claim: 0 }, storage: { objects: 25, buckets: 1, public_buckets: 0, objects_outside_fictitious_orgs: 0 }, ...over });
const custody = (over = {}) => ({ schema_version: TARGET, expected_plaintext_sha256: H('a'), verified_plaintext_sha256: H('a'),
  expected_ciphertext_sha256: H('c'), verified_ciphertext_sha256: H('c'), expected_schema_sha256: H('s'), expected_counts_sha256: H('n'), ...over });
const rehearsal = (over = {}) => ({ result: 'passed', generated_at: '2026-12-07T01:30:00Z', snapshot_sha256: H('a'),
  checks: Object.fromEntries(RECOVERY_CHECKS.map((c) => [c, 'PASS'])), ...over });
const base = () => ({ inventory: inv(), afterSchema: AFTER, custody: custody(), rehearsal: rehearsal(), lock: { held: true, holder_matches: true },
  authorization: 'ARA-15-recovery-1111', releaseAuthorization: 'ARA-15-comment-1e0b1cdf', newData: { tables: ['fin_negotiation_rounds'], rows: 0, accepted_reference: '' }, now });
const codes = (over) => decideDemoRecovery({ ...base(), ...over }).nogo.map((n) => n.code);

test('caminho feliz: todas as condições comprovadas passam', () => {
  assert.deepEqual(decideDemoRecovery(base()).nogo, []);
  assert.equal(decideDemoRecovery(base()).go, true);
});

test('nunca recupera fora da Demo canônica', () => {
  assert.deepEqual(codes({ inventory: inv({ deployment_environment: 'production' }) }), ['FULL_RECOVERY_REQUIRED']);
  assert.equal(decideDemoRecovery({ ...base(), inventory: inv({ deployment_environment: 'production' }) }).go, false);
  assert.deepEqual(codes({ inventory: inv({ deployment_environment: 'demo' }), afterSchema: AFTER }), []);
  assert.notEqual(DEMO_REF, LEGACY_REF);
});

test('só parte do estado deixado pelo apply: marcador atual precisa ser o pós-apply', () => {
  assert(codes({ inventory: inv({ schema_version: TARGET }) }).includes('CURRENT_STATE_UNEXPECTED'));
  assert(codes({ afterSchema: undefined }).includes('CURRENT_STATE_UNEXPECTED'));
});

test('visitante válido bloqueia o retorno: o restore descartaria o dado', () => {
  const live = inv({ workspaces: { by_status: { ready: 2, claimed: 1 }, claimed_valid: 1, claimed_valid_next_expiry: '2026-12-07T05:00:00Z', provisioning: 0 }, visitor_state: { organizations: 1, events_after_claim: 3 } });
  assert(codes({ inventory: live }).includes('VISITOR_STATE_PRESENT'));
});

test('estado de visitante ilegível não é tratado como ausente', () => {
  assert(codes({ inventory: inv({ visitor_state: undefined }) }).includes('STATE_UNKNOWN'));
});

test('dados não fictícios ou não classificados impedem a recuperação', () => {
  assert(codes({ inventory: inv({ users: { total: 37, fictitious: 36, workspace_accounts: 20, unclassified: 1 } }) }).includes('DATA_UNCLASSIFIED_USERS'));
  assert(codes({ inventory: inv({ auth: { non_email_identities: 1, mfa_factors: 0, sso_providers: 0 } }) }).includes('AUTH_STATE_NOT_REGENERABLE'));
});

test('custódia: plaintext e ciphertext devem bater com o manifesto', () => {
  assert(codes({ custody: custody({ verified_plaintext_sha256: H('b') }) }).includes('CUSTODY_PLAINTEXT_MISMATCH'));
  assert(codes({ custody: custody({ verified_ciphertext_sha256: H('d') }) }).includes('CUSTODY_CIPHERTEXT_MISMATCH'));
  assert(codes({ custody: custody({ expected_plaintext_sha256: 'curto' }) }).includes('CUSTODY_PLAINTEXT_MISMATCH'));
});

test('snapshot de marcador igual ao pós-apply não é recuperação', () => {
  assert(codes({ custody: custody({ schema_version: AFTER }) }).includes('CUSTODY_SCHEMA_INVALID'));
  assert(codes({ custody: custody({ schema_version: 'arbitrario' }) }).includes('CUSTODY_SCHEMA_INVALID'));
});

test('ensaio da recuperação: ausente, reprovado, velho ou de outro snapshot', () => {
  assert(codes({ rehearsal: undefined }).includes('RECOVERY_REHEARSAL_MISSING'));
  assert(codes({ rehearsal: rehearsal({ result: 'failed' }) }).includes('RECOVERY_REHEARSAL_MISSING'));
  assert(codes({ rehearsal: rehearsal({ generated_at: '2026-12-06T10:00:00Z' }) }).includes('RECOVERY_REHEARSAL_STALE'));
  assert(codes({ rehearsal: rehearsal({ generated_at: '2026-12-07T03:00:00Z' }) }).includes('RECOVERY_REHEARSAL_STALE'), 'ensaio do futuro');
  assert(codes({ rehearsal: rehearsal({ snapshot_sha256: H('e') }) }).includes('RECOVERY_REHEARSAL_SNAPSHOT_MISMATCH'));
});

test('cada verificação da cópia é obrigatória (fingerprint, contagens, probes, marcador)', () => {
  for (const check of RECOVERY_CHECKS) {
    const checks = Object.fromEntries(RECOVERY_CHECKS.map((c) => [c, c === check ? 'FAIL' : 'PASS']));
    assert(codes({ rehearsal: rehearsal({ checks }) }).includes('RECOVERY_REHEARSAL_INCOMPLETE'), check);
  }
});

test('lease exclusivo e autorização própria da recuperação', () => {
  assert(codes({ lock: { held: true, holder_matches: false } }).includes('LOCK_NOT_HELD'));
  assert(codes({ lock: undefined }).includes('LOCK_NOT_HELD'));
  for (const authorization of [undefined, '', 'ok', 'sim', 'postgres://x', 'eyJabc.def.ghi']) {
    assert(codes({ authorization }).includes('RECOVERY_AUTHORIZATION_MISSING'), String(authorization));
  }
  assert(codes({ authorization: 'ARA-15-comment-1e0b1cdf', releaseAuthorization: 'ARA-15-comment-1e0b1cdf' }).includes('RECOVERY_AUTHORIZATION_NOT_DISTINCT'));
});

test('linhas nas tabelas criadas pelas migrations exigem aceite explícito do owner', () => {
  assert(codes({ newData: { tables: ['fin_negotiation_rounds'], rows: 3, accepted_reference: '' } }).includes('NEW_DATA_NOT_ACCEPTED'));
  assert(codes({ newData: { tables: ['fin_negotiation_rounds'], rows: 3, accepted_reference: 'postgres://x' } }).includes('NEW_DATA_NOT_ACCEPTED'));
  assert.deepEqual(codes({ newData: { tables: ['fin_negotiation_rounds'], rows: 3, accepted_reference: 'ARA-15-accept-2222' } }), []);
  assert(codes({ newData: undefined }).includes('NEW_DATA_UNKNOWN'));
});

// Release de migration sem janela de incompatibilidade: o código tolera exatamente o marcador anterior à última
// migration do manifesto, e só quando declarado. Readiness e pool aceitam; o resto continua exato.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { EXPECTED_SCHEMA_VERSION, TOLERATED_PREDECESSOR_SCHEMA, REQUIRED_RPCS, schemaCompatibility } from '../../../lib/finance/pilot-doctor.mjs';
import { finalMarker } from '../../../lib/release-migration-guard.mjs';
import { evaluateReadiness, resetReadinessCache, readinessSchemaStatus } from '../../../lib/readiness.mjs';
import { resolveRuntime, TRANSITIONAL_ENVIRONMENTS } from '../../../lib/runtime-mode.mjs';
import { assertPoolSchema } from '../../../lib/demo/pool-schema-guard.mjs';
import { DOCUMENT_BUCKET, DOCUMENT_MAX_BYTES, DOCUMENT_MIME_TYPES } from '../../../lib/finance/document-storage.mjs';

const manifest = JSON.parse(fs.readFileSync(new URL('../../../docs/supabase-migrations.json', import.meta.url), 'utf8')).existingDatabase;
const markerOf = (file) => finalMarker(fs.readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8'));

test('a tolerância é null ou o marcador anterior à última migration do manifesto', () => {
  assert.equal(markerOf(manifest.at(-1)), EXPECTED_SCHEMA_VERSION, 'a última migration grava o marcador esperado pelo código');
  if (TOLERATED_PREDECESSOR_SCHEMA !== null) {
    assert.equal(TOLERATED_PREDECESSOR_SCHEMA, markerOf(manifest.at(-2)),
      'migration nova: reveja a tolerância (null, ou o novo marcador anterior se o código continuar compatível com ele)');
    assert.notEqual(TOLERATED_PREDECESSOR_SCHEMA, EXPECTED_SCHEMA_VERSION);
  }
});

test('schemaCompatibility: tolerância só com opt-in explícito; sem ele, o anterior é incompatível', () => {
  assert.equal(schemaCompatibility(EXPECTED_SCHEMA_VERSION), 'expected');
  assert.equal(schemaCompatibility(TOLERATED_PREDECESSOR_SCHEMA), 'incompatible', 'padrão exato');
  for (const opt of [{}, { allowPredecessor: 'true' }, { allowPredecessor: 1 }]) assert.equal(schemaCompatibility(TOLERATED_PREDECESSOR_SCHEMA, opt), 'incompatible');
  assert.equal(schemaCompatibility(TOLERATED_PREDECESSOR_SCHEMA, { allowPredecessor: true }), TOLERATED_PREDECESSOR_SCHEMA ? 'predecessor' : 'incompatible');
  for (const value of [markerOf(manifest.at(-3)), null, undefined, '', 'financial-x-1']) assert.equal(schemaCompatibility(value, { allowPredecessor: true }), 'incompatible');
});

test('readiness: só a Demo tolera o anterior; Production, staging e ambiente não declarado exigem o esperado', () => {
  const rows = (value) => [{ value }];
  const demo = resolveRuntime({ ARANDU_ENV: 'demo' });
  assert.equal(demo.isDemo, true);
  assert.equal(readinessSchemaStatus(rows(EXPECTED_SCHEMA_VERSION), demo), 'ok');
  assert.equal(readinessSchemaStatus(rows(TOLERATED_PREDECESSOR_SCHEMA), demo), TOLERATED_PREDECESSOR_SCHEMA ? 'predecessor' : 'incompatible');
  for (const env of [{ ARANDU_ENV: 'production' }, ...TRANSITIONAL_ENVIRONMENTS.map((e) => ({ ARANDU_ENV: e })), {}]) {
    const runtime = resolveRuntime(env);
    assert.equal(runtime.isDemo, false, JSON.stringify(env));
    assert.equal(readinessSchemaStatus(rows(EXPECTED_SCHEMA_VERSION), runtime), 'ok');
    assert.equal(readinessSchemaStatus(rows(TOLERATED_PREDECESSOR_SCHEMA), runtime), 'incompatible', `${env.ARANDU_ENV ?? 'sem ambiente'} não tolera`);
  }
  for (const bad of [[], null, [{ value: EXPECTED_SCHEMA_VERSION }, { value: EXPECTED_SCHEMA_VERSION }]]) assert.equal(readinessSchemaStatus(bad, demo), 'incompatible');
  assert.equal(readinessSchemaStatus(rows(TOLERATED_PREDECESSOR_SCHEMA), null), 'incompatible');
});

const DEMO_REF = 'offgpyysgdhfemjlchod';
const secret = 'x'.repeat(40);
const env = { ARANDU_ENV: 'demo', SUPABASE_URL: `https://${DEMO_REF}.supabase.co`, SUPABASE_ANON_KEY: secret,
  SUPABASE_SERVICE_ROLE_KEY: secret + 'y', CRON_SECRET: secret + 'z', ARANDU_DEMO_PASSWORD: 'SyntheticOnlySecret9',
  VERCEL_GIT_COMMIT_REF: 'main', VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40) };
const fetchWith = (schemaValue) => async (url) => {
  const u = new URL(url);
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  if (u.pathname === '/auth/v1/health') return json({ name: 'GoTrue' });
  if (u.pathname === '/auth/v1/settings') return json({ external: { email: true }, mailer_autoconfirm: false });
  if (u.pathname === '/storage/v1/bucket/' + DOCUMENT_BUCKET) return json({ id: DOCUMENT_BUCKET, public: false, file_size_limit: DOCUMENT_MAX_BYTES, allowed_mime_types: Object.keys(DOCUMENT_MIME_TYPES) });
  if (u.pathname === '/rest/v1/' || u.pathname === '/rest/v1') return json({ paths: Object.fromEntries(REQUIRED_RPCS.map(rpc => [`/rpc/${rpc}`, {}])), definitions: {} });
  if (u.pathname === '/rest/v1/fin_settings' && u.search.includes('schema_version')) return json([{ value: schemaValue }]);
  if (u.pathname === '/rest/v1/fin_settings' && u.search.includes('deployment_environment')) return json([{ value: 'demo' }]);
  if (u.pathname.startsWith('/rest/v1/fin_demo_workspaces')) return new Response(JSON.stringify([{ status: 'ready' }, { status: 'ready' }]), { status: 200, headers: { 'content-type': 'application/json', 'content-range': '0-1/2' } });
  return json({ message: 'unexpected' }, 404);
};
const schemaCheck = (r) => r.checks.find(c => c.name === 'schema');

test('readiness passa no marcador anterior tolerado, com status próprio, e reprova um marcador mais antigo', async () => {
  const now = Date.parse('2026-12-21T12:00:00Z');
  resetReadinessCache();
  const expected = schemaCheck(await evaluateReadiness({ env, fetchImpl: fetchWith(EXPECTED_SCHEMA_VERSION), now }));
  assert.deepEqual([expected.status, expected.outcome], ['ok', 'PASS']);
  if (TOLERATED_PREDECESSOR_SCHEMA) {
    resetReadinessCache();
    const prev = schemaCheck(await evaluateReadiness({ env, fetchImpl: fetchWith(TOLERATED_PREDECESSOR_SCHEMA), now }));
    assert.deepEqual([prev.status, prev.outcome, prev.next_action], ['predecessor', 'PASS', null]);
  }
  resetReadinessCache();
  const old = await evaluateReadiness({ env, fetchImpl: fetchWith(markerOf(manifest.at(-3))), now });
  assert.deepEqual([schemaCheck(old).status, schemaCheck(old).outcome, old.ready], ['incompatible', 'FAIL', false]);
  resetReadinessCache();
});

test('pool: aceita o esperado e o anterior tolerado; recusa o resto', async () => {
  const read = (value) => async (path) => path.startsWith('fin_settings') ? [{ value }] : [];
  assert.deepEqual(await assertPoolSchema(read(EXPECTED_SCHEMA_VERSION)), { schema_version: EXPECTED_SCHEMA_VERSION });
  if (TOLERATED_PREDECESSOR_SCHEMA) assert.deepEqual(await assertPoolSchema(read(TOLERATED_PREDECESSOR_SCHEMA)), { schema_version: TOLERATED_PREDECESSOR_SCHEMA });
  await assert.rejects(assertPoolSchema(read(markerOf(manifest.at(-3)))), /pool_schema_mismatch/);
});

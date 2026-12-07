// Cache do catálogo do PostgREST em lib/readiness.mjs: só o sucesso (RPCs presentes)
// é reaproveitado, por marcador e por CATALOG_MS; falhas e marcador ausente nunca são.
// Usa o projeto atribuído à Demo (única atribuição ativa no mapa de topologia).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateReadiness, resetReadinessCache } from '../../../lib/readiness.mjs';
import { EXPECTED_SCHEMA_VERSION, REQUIRED_RPCS } from '../../../lib/finance/pilot-doctor.mjs';
import { DOCUMENT_BUCKET, DOCUMENT_MAX_BYTES, DOCUMENT_MIME_TYPES } from '../../../lib/finance/document-storage.mjs';

const DEMO_REF = 'offgpyysgdhfemjlchod';
const secret = 'x'.repeat(40);
const env = { ARANDU_ENV: 'demo', SUPABASE_URL: `https://${DEMO_REF}.supabase.co`, SUPABASE_ANON_KEY: secret,
  SUPABASE_SERVICE_ROLE_KEY: secret + 'y', CRON_SECRET: secret + 'z', ARANDU_DEMO_PASSWORD: 'SyntheticOnlySecret9',
  VERCEL_GIT_COMMIT_REF: 'main', VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40) };
const CATALOG_MS = 10 * 60000;
const T0 = Date.parse('2026-12-07T12:00:00Z');

// Fetch falso e contador das leituras do catálogo (GET /rest/v1/ exato).
function fakeFetch({ catalogStatus = 200, marker = [{ value: 'demo' }], schema = [{ value: EXPECTED_SCHEMA_VERSION }], catalog, omitRpcs = [] } = {}) {
  const state = { catalogReads: 0, schemaReads: 0 };
  const fetchImpl = async (url) => {
    const u = new URL(url);
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (u.pathname === '/auth/v1/health') return json({ name: 'GoTrue' });
    if (u.pathname === '/auth/v1/settings') return json({ external: { email: true }, mailer_autoconfirm: false });
    if (u.pathname === '/storage/v1/bucket/' + DOCUMENT_BUCKET) return json({ id: DOCUMENT_BUCKET, public: false, file_size_limit: DOCUMENT_MAX_BYTES, allowed_mime_types: Object.keys(DOCUMENT_MIME_TYPES) });
    if (u.pathname === '/rest/v1/' || u.pathname === '/rest/v1') {
      state.catalogReads += 1;
      if (typeof catalog === 'function') return catalog();
      if (catalogStatus !== 200) return json({ message: 'upstream' }, catalogStatus);
      return json({ paths: Object.fromEntries(REQUIRED_RPCS.filter(rpc => !omitRpcs.includes(rpc)).map(rpc => [`/rpc/${rpc}`, {}])), definitions: {} });
    }
    if (u.pathname === '/rest/v1/fin_settings' && u.search.includes('schema_version')) { state.schemaReads += 1; return json(schema); }
    if (u.pathname === '/rest/v1/fin_settings' && u.search.includes('deployment_environment')) return json(marker);
    return json({ message: 'unexpected' }, 404);
  };
  return { fetchImpl, state };
}

const check = (result, name) => result.checks.find(c => c.name === name)?.outcome;

test('catálogo com sucesso é reaproveitado dentro de CATALOG_MS e relido depois', async () => {
  resetReadinessCache();
  const first = fakeFetch();
  const a = await evaluateReadiness({ env, fetchImpl: first.fetchImpl, now: T0 });
  assert.equal(check(a, 'supabase_rest'), 'PASS');
  assert.equal(check(a, 'critical_rpcs'), 'PASS');
  assert.equal(first.state.catalogReads, 1);

  // Fetch novo (contorna o cache de GO) com catálogo já verificado: nenhuma nova leitura do catálogo.
  const second = fakeFetch({ catalogStatus: 500 });
  const b = await evaluateReadiness({ env, fetchImpl: second.fetchImpl, now: T0 + 1000 });
  assert.equal(second.state.catalogReads, 0, 'catálogo verificado não deve ser relido');
  assert.equal(check(b, 'supabase_rest'), 'PASS');
  assert.equal(check(b, 'critical_rpcs'), 'PASS');

  // Após a janela, o catálogo é relido e a falha aparece.
  const third = fakeFetch({ catalogStatus: 500 });
  const c = await evaluateReadiness({ env, fetchImpl: third.fetchImpl, now: T0 + CATALOG_MS + 1 });
  assert.equal(third.state.catalogReads, 1, 'expirada a janela, o catálogo deve ser relido');
  assert.notEqual(check(c, 'supabase_rest'), 'PASS');
  resetReadinessCache();
});

test('falha do catálogo nunca é reaproveitada', async () => {
  resetReadinessCache();
  const failing = fakeFetch({ catalogStatus: 503 });
  const a = await evaluateReadiness({ env, fetchImpl: failing.fetchImpl, now: T0 });
  assert.notEqual(check(a, 'supabase_rest'), 'PASS');
  assert.equal(failing.state.catalogReads, 1);

  const recovered = fakeFetch();
  const b = await evaluateReadiness({ env, fetchImpl: recovered.fetchImpl, now: T0 + 1000 });
  assert.equal(recovered.state.catalogReads, 1, 'falha anterior não pode servir de cache');
  assert.equal(check(b, 'supabase_rest'), 'PASS');
  resetReadinessCache();
});

test('resultado não pronto não é reaproveitado, mesmo com o mesmo fetch', async () => {
  resetReadinessCache();
  // Schema incompatível deixa o resultado não pronto; o catálogo em si continua válido e pode ser reaproveitado.
  const notReady = fakeFetch({ schema: [{ value: 'versao-antiga' }] });
  const a = await evaluateReadiness({ env, fetchImpl: notReady.fetchImpl, now: T0 });
  assert.equal(a.ready, false);
  const schemaAfterFirst = notReady.state.schemaReads;
  const b = await evaluateReadiness({ env, fetchImpl: notReady.fetchImpl, now: T0 + 1000 });
  assert.equal(b.ready, false);
  assert.equal(notReady.state.schemaReads, schemaAfterFirst + 1, 'não pronto é reavaliado (schema relido), sem cache do GO');
  assert.equal(check(b, 'supabase_rest'), 'PASS', 'catálogo verificado pode ser reaproveitado sem marcar GO');
  resetReadinessCache();
});

test('marcador ausente nunca gera chave de cache do catálogo', async () => {
  resetReadinessCache();
  const first = fakeFetch({ marker: [] });
  await evaluateReadiness({ env, fetchImpl: first.fetchImpl, now: T0 });
  const second = fakeFetch({ marker: [] });
  await evaluateReadiness({ env, fetchImpl: second.fetchImpl, now: T0 + 1000 });
  assert.equal(second.state.catalogReads, 1, 'sem marcador não há reaproveitamento: o catálogo é lido');
  resetReadinessCache();
});

test('migration que muda schema_version força nova leitura do catálogo (sem esperar CATALOG_MS)', async () => {
  resetReadinessCache();
  const before = fakeFetch({ schema: [{ value: 'financial-demo-pool-integrity-1' }] });
  await evaluateReadiness({ env, fetchImpl: before.fetchImpl, now: T0 });
  assert.equal(before.state.catalogReads, 1);
  const migrated = fakeFetch({ schema: [{ value: 'financial-negotiation-sod-1' }] });
  await evaluateReadiness({ env, fetchImpl: migrated.fetchImpl, now: T0 + 1000 });
  assert.equal(migrated.state.catalogReads, 1, 'schema novo não pode reaproveitar o catálogo do schema anterior');
  resetReadinessCache();
});

test('RPC obrigatória removida: critical_rpcs incompatível e resultado não cacheado', async () => {
  resetReadinessCache();
  const removed = fakeFetch({ omitRpcs: [REQUIRED_RPCS[0]] });
  const a = await evaluateReadiness({ env, fetchImpl: removed.fetchImpl, now: T0 });
  assert.equal(check(a, 'critical_rpcs'), 'FAIL', 'RPC ausente vira incompatível (outcome FAIL)');
  assert.equal(a.ready, false);
  const restored = fakeFetch();
  const b = await evaluateReadiness({ env, fetchImpl: restored.fetchImpl, now: T0 + 1000 });
  assert.equal(restored.state.catalogReads, 1, 'catálogo sem RPC não pode ficar em cache');
  assert.equal(check(b, 'critical_rpcs'), 'PASS');
  resetReadinessCache();
});

test('credencial incorreta (401) vira access_blocked e não é cacheada', async () => {
  resetReadinessCache();
  const denied = fakeFetch({ catalogStatus: 401 });
  const a = await evaluateReadiness({ env, fetchImpl: denied.fetchImpl, now: T0 });
  assert.equal(check(a, 'supabase_rest'), 'ACCESS_BLOCKED');
  const fixed = fakeFetch();
  const b = await evaluateReadiness({ env, fetchImpl: fixed.fetchImpl, now: T0 + 1000 });
  assert.equal(fixed.state.catalogReads, 1);
  assert.equal(check(b, 'supabase_rest'), 'PASS');
  resetReadinessCache();
});

test('resposta parcial do catálogo (sem paths) é inconclusiva e não é cacheada', async () => {
  resetReadinessCache();
  const partial = fakeFetch({ catalog: () => new Response('{"definitions":{}}', { status: 200, headers: { 'content-type': 'application/json' } }) });
  const a = await evaluateReadiness({ env, fetchImpl: partial.fetchImpl, now: T0 });
  assert.equal(check(a, 'supabase_rest'), 'INCONCLUSIVE');
  const full = fakeFetch();
  const b = await evaluateReadiness({ env, fetchImpl: full.fetchImpl, now: T0 + 1000 });
  assert.equal(full.state.catalogReads, 1);
  assert.equal(check(b, 'supabase_rest'), 'PASS');
  resetReadinessCache();
});

test('timeout do catálogo vira TIMEOUT (não PASS) e não é cacheado', async () => {
  resetReadinessCache();
  const slow = fakeFetch({ catalog: () => { const e = new Error('timed out'); e.name = 'TimeoutError'; throw e; } });
  const a = await evaluateReadiness({ env, fetchImpl: slow.fetchImpl, now: T0 });
  assert.notEqual(check(a, 'supabase_rest'), 'PASS');
  assert.equal(a.ready, false);
  const recovered = fakeFetch();
  const b = await evaluateReadiness({ env, fetchImpl: recovered.fetchImpl, now: T0 + 1000 });
  assert.equal(recovered.state.catalogReads, 1, 'timeout anterior não pode virar cache');
  assert.equal(check(b, 'supabase_rest'), 'PASS');
  resetReadinessCache();
});

test('erro intermitente: falha, depois sucesso, depois nova falha não reaproveita sucesso anterior fora da janela', async () => {
  resetReadinessCache();
  const ok = await evaluateReadiness({ env, fetchImpl: fakeFetch().fetchImpl, now: T0 });
  assert.equal(check(ok, 'supabase_rest'), 'PASS');
  const flaky = fakeFetch({ catalogStatus: 503 });
  const c = await evaluateReadiness({ env, fetchImpl: flaky.fetchImpl, now: T0 + CATALOG_MS + 1 });
  assert.equal(flaky.state.catalogReads, 1, 'expirada a janela, a falha é observada (sem reuso)');
  assert.notEqual(check(c, 'supabase_rest'), 'PASS');
  resetReadinessCache();
});

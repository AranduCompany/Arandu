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
function fakeFetch({ catalogStatus = 200, marker = [{ value: 'demo' }], schema = [{ value: EXPECTED_SCHEMA_VERSION }] } = {}) {
  const state = { catalogReads: 0, schemaReads: 0 };
  const fetchImpl = async (url) => {
    const u = new URL(url);
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (u.pathname === '/auth/v1/health') return json({ name: 'GoTrue' });
    if (u.pathname === '/auth/v1/settings') return json({ external: { email: true }, mailer_autoconfirm: false });
    if (u.pathname === '/storage/v1/bucket/' + DOCUMENT_BUCKET) return json({ id: DOCUMENT_BUCKET, public: false, file_size_limit: DOCUMENT_MAX_BYTES, allowed_mime_types: Object.keys(DOCUMENT_MIME_TYPES) });
    if (u.pathname === '/rest/v1/' || u.pathname === '/rest/v1') {
      state.catalogReads += 1;
      if (catalogStatus !== 200) return json({ message: 'upstream' }, catalogStatus);
      return json({ paths: Object.fromEntries(REQUIRED_RPCS.map(rpc => [`/rpc/${rpc}`, {}])), definitions: {} });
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

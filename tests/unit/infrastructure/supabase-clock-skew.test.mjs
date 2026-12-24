import test from 'node:test';
import assert from 'node:assert/strict';
import { CLOCK_SKEW_BUDGET_MS, CLOCK_SKEW_DELAYS_MS, fetchPastClockSkew } from '../../../lib/supabase-clock-skew.mjs';
import { evaluateReadiness, resetReadinessCache } from '../../../lib/readiness.mjs';
import { EXPECTED_SCHEMA_VERSION, REQUIRED_RPCS } from '../../../lib/finance/pilot-doctor.mjs';
import { DOCUMENT_MAX_BYTES, DOCUMENT_MIME_TYPES } from '../../../lib/finance/document-storage.mjs';
import { demoWorkspaceFixture } from '../../../scripts/fixtures/demo-workspace.mjs';

const refusal = (message = 'JWT issued at future', status = 401, code = 'PGRST303') => new Response(JSON.stringify({ code, details: null, hint: null, message }), { status });
const SECRET = `sb_secret_${'s'.repeat(32)}`;
/** Espera instantânea, que guarda quanto tempo seria esperado, e o log em memória. */
function clock(t) {
  const waits = [], logs = [];
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => { waits.push(ms); queueMicrotask(fn); return 0; });
  t.mock.method(console, 'error', (line) => logs.push(line));
  return { waits, logs };
}

test('token do serviço recusado por estar no futuro: repete o mesmo pedido até a hora alcançar', async (t) => {
  const { waits, logs } = clock(t);
  let calls = 0;
  const response = await fetchPastClockSkew(async () => (++calls < 3 ? refusal() : new Response('[1]')), { operation: 'readiness' });
  assert.deepEqual(await response.json(), [1]);
  assert.equal(calls, 3);
  assert.deepEqual(waits, CLOCK_SKEW_DELAYS_MS.slice(0, 2));
  assert.deepEqual(logs.map((line) => { const { event, operation, outcome } = JSON.parse(line); return [event, operation, outcome]; }), [['supabase.clock_skew', 'readiness', 'retry'], ['supabase.clock_skew', 'readiness', 'retry']]);
});

test('recusa que não passa continua sendo recusa, com corpo legível, e o limite não cresce', async (t) => {
  const { waits, logs } = clock(t);
  let calls = 0;
  const response = await fetchPastClockSkew(async () => { calls += 1; return refusal(); });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).code, 'PGRST303');
  assert.equal(calls, 1 + CLOCK_SKEW_DELAYS_MS.length);
  assert.deepEqual(waits, [...CLOCK_SKEW_DELAYS_MS]);
  assert.equal(JSON.parse(logs.at(-1)).outcome, 'gave_up');
});

test('recusas lentas não somam: passado o teto de tempo, a recusa volta sem outra tentativa', async (t) => {
  const { waits, logs } = clock(t);
  let now = 0, calls = 0;
  t.mock.method(performance, 'now', () => now);
  // Cada recusa leva 2,5 s: a primeira espera cabe no teto; a segunda, não.
  const response = await fetchPastClockSkew(async () => { calls += 1; now += 2500 + (waits.at(-1) ?? 0); return refusal(); });
  assert.equal(response.status, 401);
  assert.equal(calls, 2);
  assert.deepEqual(waits, [500]);
  assert.equal(JSON.parse(logs.at(-1)).outcome, 'gave_up');
  assert.ok(CLOCK_SKEW_BUDGET_MS > CLOCK_SKEW_DELAYS_MS.reduce((sum, ms) => sum + ms, 0), 'recusas rápidas usam as três tentativas');
});

test('nenhuma outra recusa é repetida: token expirado, credencial errada, permissão, erro e resposta sem JSON', async (t) => {
  const { waits, logs } = clock(t);
  const others = [refusal('JWT expired'), refusal('JWT issued at future', 403), refusal('JWT issued at future', 401, 'PGRST301'), refusal('permission denied', 403, '42501'), new Response('{"message":"Invalid API key"}', { status: 401 }),
    new Response('<html>', { status: 401 }), new Response(null, { status: 401 }), new Response('{}', { status: 503 }), new Response('[]')];
  for (const expected of others) {
    let calls = 0;
    assert.equal(await fetchPastClockSkew(async () => { calls += 1; return expected; }), expected);
    assert.equal(calls, 1);
  }
  await assert.rejects(fetchPastClockSkew(async () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }); }), { name: 'TimeoutError' });
  assert.deepEqual([waits, logs], [[], []]);
});

const env = { ARANDU_ENV: 'demo', SUPABASE_URL: 'https://offgpyysgdhfemjlchod.supabase.co', SUPABASE_ANON_KEY: `sb_publishable_${'p'.repeat(32)}`, SUPABASE_SERVICE_ROLE_KEY: SECRET, CRON_SECRET: 'synthetic', ARANDU_DEMO_PASSWORD: 'SyntheticOnlySecret9', VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40), VERCEL_GIT_COMMIT_REF: 'main' };
/** Só a leitura do marcador é recusada, como no log da Demo hospedada: a do schema, ao mesmo tempo e com a mesma chave, passa. */
const demo = (answer) => async (url) => {
  const u = new URL(url), key = u.searchParams.get('key');
  if (key === 'eq.deployment_environment') return answer();
  const data = u.pathname.endsWith('/health') ? { name: 'GoTrue' } : u.pathname.endsWith('/settings') ? { external: { email: true }, mailer_autoconfirm: false }
    : u.pathname.includes('/bucket/') ? { id: 'fin-documents', public: false, file_size_limit: DOCUMENT_MAX_BYTES, allowed_mime_types: Object.keys(DOCUMENT_MIME_TYPES) }
    : u.pathname.endsWith('/fin_demo_workspaces') ? [demoWorkspaceFixture()] : key === 'eq.schema_version' ? [{ value: EXPECTED_SCHEMA_VERSION }]
    : { definitions: {}, paths: Object.fromEntries(REQUIRED_RPCS.map((name) => [`/rpc/${name}`, {}])) };
  return new Response(JSON.stringify(data), { headers: { 'content-range': '*/1' } });
};

test('readiness: a recusa passageira na partida fria não derruba o ambiente; a que persiste e a credencial errada, sim', async (t) => {
  clock(t);
  const marker = (fetchImpl) => { resetReadinessCache(); return evaluateReadiness({ env, fetchImpl }); };
  let calls = 0;
  assert.equal((await marker(demo(() => (++calls === 1 ? refusal() : new Response('[{"value":"demo"}]'))))).ready, true);
  assert.equal(calls, 2);
  const stuck = await marker(demo(() => refusal()));
  assert.equal(stuck.ready, false);
  assert.equal(stuck.failing, 'environment_marker:access_blocked');
  assert.equal((await marker(demo(() => new Response('{"message":"Invalid API key"}', { status: 401 })))).failing, 'environment_marker:access_blocked');
  assert.equal((await marker(demo(() => new Response('[{"value":"production"}]')))).failing, 'environment_marker:incompatible');
  resetReadinessCache();
});

test('cliente do servidor: a gravação repetida é a mesma, com a mesma credencial, e a sessão expirada volta na hora', async (t) => {
  clock(t);
  Object.assign(process.env, { SUPABASE_URL: 'https://fixture.example.invalid', SUPABASE_ANON_KEY: env.SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY: SECRET });
  const { adminSupabaseRpc, userSupabaseRequest } = await import('../../../lib/supabase.mjs');
  const sent = [];
  let answers = [refusal(), new Response('true')];
  t.mock.method(globalThis, 'fetch', async (url, options) => { sent.push([url, options.method, options.headers, options.body, options.signal.aborted]); return answers.shift(); });
  assert.equal(await adminSupabaseRpc('consume_rate_limit', { p_scope: 'x' }), true);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1], sent[0]);
  answers = [refusal('JWT expired')];
  await assert.rejects(userSupabaseRequest('caller-jwt', 'fin_contracts?select=id'), (error) => error.status === 401 && error.message === 'JWT expired');
  assert.equal(sent.length, 3);
});

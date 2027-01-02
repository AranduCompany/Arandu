import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { HttpError } from '../../../lib/api-core.mjs';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import { BATCH_WRITES } from '../../../lib/api/domains/finance-batch-writes.mjs';
import { groupedSend, definite, notSent, stopsBatch } from '../../../finance/src/views/batch-common.js';

// Lote da carteira: várias gravações numa requisição, cada uma pela rota e pela autorização de sempre.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const USER = id(9), originalFetch = globalThis.fetch, originalError = console.error;
test.after(() => { globalThis.fetch = originalFetch; console.error = originalError; });

function server(answer = () => null) {
  const rpcs = [], auth = new Set(), limits = [];
  globalThis.fetch = async (url, options = {}) => {
    const name = new URL(url).pathname.split('/').at(-1), body = options.body ? JSON.parse(options.body) : null;
    auth.add(options.headers?.authorization ?? options.headers?.Authorization);
    const forced = answer(name, body); if (forced) return forced;
    rpcs.push([name, body]);
    return Response.json(id(rpcs.length));
  };
  const post = async (path, body, { limit = null } = {}) => {
    const req = Object.assign(Readable.from([JSON.stringify(body)]), { method: 'POST', url: `/api/finance/${path}`, headers: { cookie: 'x=1', 'content-length': '999' } });
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(value) { this.payload = JSON.parse(value); } };
    await handleFinance(req, res, path, { requireUser: async () => ({ user: { id: USER }, accessToken: 'jwt-da-pessoa', headers: { 'Set-Cookie': 'renovado' } }), enforceRateLimit: async (_req, bucket) => { limits.push(bucket); if (bucket === limit) throw new HttpError(429, 'Muitas tentativas.', 'rate_limited'); } });
    return res;
  };
  return { post, rpcs, auth, limits };
}
const schedule = (n) => ({ path: 'facility-schedule', body: { facility_id: id(n), expected_version: 0, items: [{ due_on: '2027-03-10', principal_amount: 1000 }] } });
const balance = (n, outstanding = 5000) => ({ path: 'facility-balances', body: { facility_id: id(n), as_of: '2026-12-31', outstanding_amount: outstanding, source: 'statement' } });

test('cada gravação do lote dá o mesmo resultado da rota própria, com o token da pessoa, e o lote conta uma vez', async () => {
  const { post, rpcs, auth, limits } = server();
  const { payload, headers } = await post('batch-writes', { writes: [schedule(1), balance(2), schedule(3)] });
  assert.deepEqual(limits, ['finance-account', 'finance-write']);
  assert.deepEqual([headers['Set-Cookie'], headers['Cache-Control']], ['renovado', 'no-store']);
  assert.ok(payload.results.every((row) => row.status < 300 && row.body.ok), JSON.stringify(payload));
  const batched = rpcs.splice(0);
  for (const write of [schedule(1), balance(2), schedule(3)]) await post(write.path, write.body);
  assert.deepEqual(batched, rpcs);
  assert.deepEqual([...auth], ['Bearer jwt-da-pessoa']);
});

test('recusa de uma não impede as outras; erro do banco não sai cru, e falha sem resposta clara vem como indisponível', async () => {
  const logs = []; console.error = (text) => logs.push(text);
  const { post } = server((name, body) => (body?.p_facility === id(2) ? Response.json({ code: 'P0001', message: 'facility not found' }, { status: 400 })
    : body?.p_facility === id(3) ? Response.json({ message: 'relation fin_segredo' }, { status: 500 }) : null));
  const { results } = (await post('batch-writes', { writes: [schedule(1), schedule(2), schedule(3), balance(4, 'x')] })).payload;
  console.error = originalError;
  assert.deepEqual(results.map((row) => row.status < 300), [true, false, false, false]);
  assert.ok(results[1].status >= 400 && results[1].status < 500 && results[1].body.error);
  assert.deepEqual([results[2].status, results[3].status], [503, 400]);
  assert.ok(!JSON.stringify([results, logs]).includes('fin_segredo'));
  assert.equal(logs.length, 1, 'a indisponibilidade é registrada');
});

test('só os caminhos do lote, de 1 a 25, e o limite da conta barra o lote inteiro antes de gravar', async () => {
  const { post, rpcs } = server();
  const refused = [{ writes: [] }, {}, { writes: Array.from({ length: BATCH_WRITES + 1 }, (_, n) => schedule(n)) }, { writes: [{ path: 'members/invite', body: {} }] }, { writes: [{ path: 'batch-writes', body: { writes: [] } }] },
    { writes: [{ ...schedule(1), method: 'GET' }] }, { writes: [schedule(1)], organization_id: id(1) }, { writes: [{ path: 'facilities', body: [] }] }];
  for (const body of refused) await assert.rejects(post('batch-writes', body), (error) => error.code === 'invalid_batch_writes', JSON.stringify(body).slice(0, 80));
  await assert.rejects(post('batch-writes', { writes: [schedule(1)] }, { limit: 'finance-write' }), (error) => error.status === 429);
  assert.equal(rpcs.length, 0);
});

test('a tela junta as gravações pedidas ao mesmo tempo e devolve a cada uma a própria resposta ou o próprio erro', async () => {
  const sent = [];
  const ctx = { send: async (path, body) => { sent.push([path, body.writes?.length ?? 1]); return path === 'batch-writes' ? { results: body.writes.map(({ body: one }) => (one.n === 2 ? { status: 409, body: { ok: false, error: 'Já existe.', code: 'conflict' } } : { status: 201, body: { id: one.n } })) } : { id: body.n }; } };
  const send = groupedSend(ctx), all = await Promise.allSettled(Array.from({ length: 30 }, (_, n) => send('facility-balances', { n })));
  assert.deepEqual(sent, [['batch-writes', 25], ['batch-writes', 5]]);
  assert.deepEqual(all.map((row) => row.value?.id ?? row.reason.status), Array.from({ length: 30 }, (_, n) => (n === 2 ? 409 : n)));
  assert.deepEqual([all[2].reason.message, all[2].reason.code], ['Já existe.', 'conflict']);
  assert.deepEqual(await send('facility-balances', { n: 7 }), { id: 7 });
  assert.deepEqual(sent.at(-1), ['facility-balances', 1], 'uma só vai pela rota dela');
  // Cronogramas longos passam do tamanho de uma requisição antes de chegar a 25.
  sent.length = 0;
  await Promise.all([1, 2, 3].map((n) => send('facility-schedule', { n: n + 10, items: 'x'.repeat(40000) })));
  assert.deepEqual(sent, [['batch-writes', 2], ['facility-schedule', 1]]);
});

test('requisição do lote que falha vale para todas, e o limite da conta é pausa, não recusa', async () => {
  const limit = Object.assign(new Error('Muitas requisições.'), { status: 429, code: 'rate_limited' });
  const send = groupedSend({ send: async () => { throw limit; } }), all = await Promise.allSettled([send('facility-balances', {}), send('facility-balances', {})]);
  assert.ok(all.every((row) => row.reason === limit));
  assert.deepEqual([notSent(limit), definite(limit), stopsBatch(limit) === limit], [true, false, true]);
  const unread = await Promise.allSettled([1, 2].map(groupedSend({ send: async () => ({ ok: true }) }).bind(null, 'facility-balances')));
  assert.ok(unread.every(({ reason }) => reason.status === 0 && reason.code && !notSent(reason) && !definite(reason)), 'resposta ilegível é resultado desconhecido');
});

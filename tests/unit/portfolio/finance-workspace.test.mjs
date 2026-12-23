import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const A = id(1), B = id(2), PROVIDER = id(3), USER = id(9);
const originalFetch = globalThis.fetch;
test.after(() => { globalThis.fetch = originalFetch; });

function server({ organizations = [{ id: A, kind: 'BUYER', legal_name: 'A' }, { id: B, kind: 'BUYER', legal_name: 'B' }, { id: PROVIDER, kind: 'PROVIDER' }], fail = {} } = {}) {
  const auth = new Set(), limits = [];
  globalThis.fetch = async (url, options = {}) => {
    const { pathname, searchParams } = new URL(url), table = pathname.split('/').at(-1);
    auth.add(options.headers?.authorization ?? options.headers?.Authorization);
    if (fail[table]) return Response.json({ message: 'x' }, { status: fail[table] });
    if (table === 'fin_organizations') { const one = searchParams.get('id')?.replace('eq.', ''); return Response.json(one ? organizations.filter((o) => o.id === one) : organizations); }
    if (table === 'fin_members') return Response.json([{ user_id: USER, role: 'admin', entity_scope: 'group', display_name: 'Ana', job_title: 'CFO' }]);
    if (table === 'fin_notifications') return Response.json([{ id: id(50), title: `Aviso ${searchParams.get('organization_id')}` }]);
    return Response.json([]);
  };
  const get = async (path) => {
    const req = Object.assign(Readable.from([]), { method: 'GET', url: `/api/finance/${path}`, headers: { cookie: 'x=1' } });
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(value) { this.payload = JSON.parse(value); } };
    await handleFinance(req, res, path.split('?')[0], { requireUser: async () => ({ user: { id: USER }, accessToken: 'jwt-da-pessoa', headers: { 'Set-Cookie': 'renovado' } }), enforceRateLimit: async (_req, bucket) => { limits.push(bucket); } });
    return res;
  };
  return { get, auth, limits };
}

test('abertura: cada parte é idêntica à da rota própria, com o token da pessoa, e conta como uma requisição', async () => {
  const { get, auth, limits } = server();
  const { payload, headers } = await get(`workspace?organization_id=${B}`);
  assert.deepEqual(limits, ['finance-account']);
  assert.equal(headers['Set-Cookie'], 'renovado');
  assert.equal(headers['Cache-Control'], 'no-store');
  assert.equal(payload.organization_id, B);
  assert.deepEqual(payload.organizations, (await get('organizations')).payload);
  for (const part of ['overview', 'members', 'notifications', 'entities']) assert.deepEqual(payload.parts[part], (await get(`${part}?organization_id=${B}`)).payload, part);
  assert.deepEqual([...auth], ['Bearer jwt-da-pessoa']);
});

test('abertura: organização que não é da pessoa é ignorada; sem empresa compradora não há partes', async () => {
  assert.equal((await server().get(`workspace?organization_id=${id(77)}`)).payload.organization_id, A);
  const none = (await server({ organizations: [{ id: PROVIDER, kind: 'PROVIDER' }] }).get('workspace')).payload;
  assert.deepEqual([none.organization_id, none.parts, none.organizations.rows.length], [null, {}, 1]);
});

test('abertura: parte que falha fica de fora, sem virar lista vazia; sessão vencida e recorte desconhecido são erro', async () => {
  const partial = (await server({ fail: { fin_notifications: 500 } }).get('workspace')).payload;
  assert.deepEqual(Object.keys(partial.parts).sort(), ['entities', 'members', 'overview']);
  await assert.rejects(server({ fail: { fin_notifications: 401 } }).get('workspace'), (e) => e.status === 401);
  await assert.rejects(server({ fail: { fin_organizations: 500 } }).get('workspace'));
  assert.ok(!('overview' in (await server().get('workspace?without=overview')).payload.parts));
  await assert.rejects(server().get('workspace?without=members'), (e) => e.status === 400);
});

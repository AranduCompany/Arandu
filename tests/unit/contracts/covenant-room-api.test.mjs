import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';

process.env.SUPABASE_URL = 'https://fixture.example.invalid';
process.env.SUPABASE_ANON_KEY = 'fixture-public';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
const { handleFinance } = await import('../../../lib/api/domains/finance.mjs');

const ID = '00000000-0000-4000-8000-000000000001';
const period = { id: ID, title: 'Alavancagem', facts: { metric: 'Dívida líquida / EBITDA', operator: 'le', threshold: 2.5, unit: 'ratio', currency: null } };

async function call(body, rows = [period]) {
  const sent = [];
  globalThis.fetch = async (url, options = {}) => {
    const u = new URL(url);
    sent.push({ path: u.pathname, search: u.search, method: options.method ?? 'GET', auth: options.headers?.Authorization });
    if (u.pathname.endsWith('/fin_organizations')) return new Response(JSON.stringify([{ id: ID, kind: 'BUYER' }]));
    return new Response(JSON.stringify(u.pathname.endsWith('/fin_obligation_monitor') ? rows : []));
  };
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method: 'POST', url: '/api/finance/covenants/room', headers: {} });
  const res = { setHeader() {}, end(raw) { this.payload = JSON.parse(raw); } };
  try { await handleFinance(req, res, 'covenants/room', { requireUser: async () => ({ user: { id: ID }, accessToken: 'caller-jwt', headers: {} }), enforceRateLimit: async () => {} }); } catch (error) { return { error, sent }; }
  return { payload: res.payload, sent };
}

test('a conta lê a cláusula com o acesso de quem pede e não grava nada', async () => {
  const { payload, sent } = await call({ organization_id: ID, period_id: ID, ebitda: '19700000.00', other: '53190000.00', threshold: '9' });
  // O limite é o da cláusula: um limite enviado pelo navegador não vale.
  assert.equal(payload.room.threshold, '2.5');
  assert.equal(payload.room.within, false);
  assert.equal(payload.room.other.change, '-3940000.00');
  assert.ok(sent.length > 0);
  for (const call of sent) assert.deepEqual([call.method, call.auth], ['GET', 'Bearer caller-jwt']);
});

test('período fora do acesso, cláusula sem forma conhecida e valor ausente são recusados sem número', async () => {
  const body = { organization_id: ID, period_id: ID, ebitda: '1.00', other: '1.00' };
  assert.equal((await call(body, [])).error.status, 404);
  assert.equal((await call({ ...body, period_id: 'x' })).error.status, 400);
  const other = await call(body, [{ ...period, title: 'Liquidez', facts: { ...period.facts, metric: 'Liquidez corrente' } }]);
  assert.deepEqual([other.error.status, other.error.code], [400, 'invalid_covenant_simulation']);
  assert.match((await call({ ...body, ebitda: '' })).error.message, /dois valores/);
});

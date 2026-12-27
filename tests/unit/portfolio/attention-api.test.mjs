import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// GET /api/finance/attention (ARA-58): a fila do Painel numa requisição, com cada parte falhando sozinha. Rede simulada.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const originalFetch = globalThis.fetch;
beforeEach(() => { h.reset(); h.installFetch(); });
test.after(() => { globalThis.fetch = originalFetch; });

async function call(method = 'GET', params = { organization_id: h.ORG }) {
  const req = Object.assign(Readable.from([]), { method, url: `/api/finance/attention?${new URLSearchParams(params)}`, headers: {} });
  const res = { headers: {}, setHeader(key, value) { this.headers[key] = value; }, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, 'attention', h.deps);
  return res.payload;
}
const shift = (days) => new Date(Date.parse(h.TODAY) + days * 86400000).toISOString().slice(0, 10);

test('dívida e missões do grupo numa leitura só, sem escrita e sem escolher empresa', async () => {
  const [first] = h.state.facilities;
  Object.assign(first, { maturity_on: shift(20), status: 'active' });
  const out = await call();
  assert.equal(out.as_of, h.TODAY);
  assert.deepEqual(out.debt.endings.map((row) => [row.facility_id, row.days]), [[first.id, 20]]);
  assert.deepEqual([Array.isArray(out.debt.leftovers), Array.isArray(out.debt.missing), Array.isArray(out.debt.review)], [true, true, true]);
  assert.deepEqual([Object.keys(out.missions.groups), out.missions.gaps], [['act_now', 'reevaluate', 'comparable', 'review_open'], []]);
  assert.equal(h.state.writes, 0);
  assert.ok(h.state.sent.filter((e) => /\/fin_(facilities|economic_missions)\?/.test(e.url)).every((e) => e.url.includes(`organization_id=eq.${h.ORG}`)));
});

test('cada parte que falha volta nula; as outras continuam', async () => {
  h.state.failTable = 'fin_economic_missions';
  const noMissions = await call();
  assert.deepEqual([noMissions.missions, Array.isArray(noMissions.debt.endings)], [null, true]);
  h.state.failTable = 'fin_facility_payments';
  const noPayments = await call();
  assert.deepEqual([noPayments.debt.missing, noPayments.debt.review, Array.isArray(noPayments.debt.leftovers), noPayments.missions !== null], [null, null, true, true]);
  h.state.failTable = 'fin_facilities';
  const noDebt = await call();
  assert.deepEqual([noDebt.debt, noDebt.missions !== null], [{ endings: null, leftovers: null, missing: null, review: null }, true]);
});

test('só leitura, com organização válida', async () => {
  await assert.rejects(call('POST'), (e) => e.status === 405);
  await assert.rejects(call('GET', { organization_id: 'x' }), (e) => e.status === 400);
});

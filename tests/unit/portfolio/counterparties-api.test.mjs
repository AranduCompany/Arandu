import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// GET /api/finance/counterparties (ARA-51): escopo, só leitura e fontes independentes. Rede simulada; RLS está testada no banco.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const originalFetch = globalThis.fetch;
beforeEach(() => { h.reset(); h.installFetch(); });
test.after(() => { globalThis.fetch = originalFetch; });

async function call(params = {}, method = 'GET') {
  const req = Object.assign(Readable.from([]), { method, url: `/api/finance/counterparties?${new URLSearchParams({ organization_id: h.ORG, ...params })}`, headers: {} });
  const res = { setHeader() {}, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, 'counterparties', h.deps);
  return res.payload;
}

test('grupo e entidade: escopo em toda leitura e nenhuma escrita', async () => {
  const out = await call();
  assert.deepEqual([out.scope, out.as_of], ['group', h.TODAY]);
  assert.ok(out.by_currency.length);
  h.state.sent.length = 0;
  assert.equal((await call({ legal_entity_id: h.ENT })).scope, 'entity');
  for (const table of ['fin_contracts', 'fin_guarantees', 'fin_obligation_monitor']) {
    const urls = h.state.sent.map((e) => decodeURIComponent(e.url)).filter((url) => url.includes(`/${table}?`));
    assert.ok(urls.length && urls.every((url) => url.includes(`organization_id=eq.${h.ORG}`)) && urls.some((url) => url.includes(table === 'fin_obligation_monitor' ? `or=(legal_entity_id.eq.${h.ENT},legal_entity_id.is.null)` : `legal_entity_id=eq.${h.ENT}`)), table);
  }
  assert.equal(h.state.writes, 0);
});

test('fonte que falha volta como não lida; a base que falha derruba a leitura', async () => {
  h.state.failTable = 'fin_guarantees';
  assert.deepEqual((await call()).read, { contracts: true, guarantees: false, covenants: true });
  h.state.failTable = 'fin_legal_entities';
  await assert.rejects(call());
});

test('corte passado, método e entidade alheia são recusados', async () => {
  await assert.rejects(call({ as_of: '2026-01-01' }), (e) => e.status === 400);
  await assert.rejects(call({}, 'POST'), (e) => e.status === 405);
  await assert.rejects(call({ legal_entity_id: '00000000-0000-4000-8000-0000000000aa' }), (e) => e.status === 404);
});

import test, { beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import { feeFilters } from '../../../lib/finance/fee-intelligence.mjs';
import { valueFilters } from '../../../lib/finance/value-realization.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// Tarifas, valor, gasto e o resumo do Painel sem datas escolhidas. Com o ano civil corrente, as telas abriam janeiro vazias.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const originalFetch = globalThis.fetch;
let asked;
beforeEach(() => {
  h.reset(); h.installFetch(); asked = {};
  const served = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const name = /\/rpc\/(\w+)/.exec(String(url))?.[1];
    if (!name) return served(url, init);
    const body = JSON.parse(init.body);
    if (body.p_start) asked[name] = [body.p_start, body.p_end];
    return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
  };
  mock.timers.setTime(Date.parse('2027-01-02T12:00:00Z'));
});
test.after(() => { globalThis.fetch = originalFetch; });

async function read(resource, params = {}) {
  const req = Object.assign(Readable.from([]), { method: 'GET', url: `/api/finance/${resource}?${new URLSearchParams({ organization_id: h.ORG, ...params })}`, headers: {} });
  await handleFinance(req, { setHeader() {}, end() {} }, resource, h.deps);
}
const USUAL = ['2026-01-01', '2028-12-31'];

test('sem datas escolhidas, a leitura de janeiro inclui o ano que acabou', async () => {
  for (const resource of ['fees', 'spend', 'executive']) await read(resource);
  assert.deepEqual(asked, { fin_list_fee_variances: USUAL, fin_fee_summary: USUAL, fin_spend_summary: USUAL, fin_value_totals: USUAL });
  for (const filters of [feeFilters(new URLSearchParams()), valueFilters(new URLSearchParams())]) assert.deepEqual([filters.start, filters.end], USUAL);
});

test('data escolhida vale como está', async () => {
  const chosen = { start: '2027-01-01', end: '2027-01-31' };
  for (const resource of ['fees', 'spend', 'executive']) { asked = {}; await read(resource, chosen); for (const range of Object.values(asked)) assert.deepEqual(range, Object.values(chosen), resource); }
});

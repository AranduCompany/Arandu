import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinanceEconomicAgent } from '../../../lib/api/domains/finance-economic-agent.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
h.installFetch();
const { ORG, ENT, TODAY, state } = h;
const FAC_USD = '00000000-0000-4000-8000-0000000000f9';
const addUsd = (over = {}) => {
  state.facilities.push({ id: FAC_USD, organization_id: ORG, legal_entity_id: ENT, contract_id: null, provider_id: h.PROVIDER_A, kind: 'term_loan', currency: 'USD', indexer: 'pre', approved_limit: '2000000.00', maturity_on: '2030-06-30', status: 'active', name: 'Trade finance USD', schedule_version: 1, created_at: '2026-01-01T00:00:00Z', ...over });
  state.balances.push({ facility_id: FAC_USD, organization_id: ORG, as_of: TODAY, recorded_at: `${TODAY}T08:00:00Z`, outstanding_amount: '1000000.00' });
  const y = Number(TODAY.slice(0, 4)) + 1;
  state.repayments.push({ facility_id: FAC_USD, schedule_version: 1, due_on: `${y}-01-15`, principal_amount: '250000.00' }, { facility_id: FAC_USD, schedule_version: 1, due_on: `${y}-03-15`, principal_amount: '250000.00' }, { facility_id: FAC_USD, schedule_version: 1, due_on: `${y + 2}-06-15`, principal_amount: '500000.00' });
};

async function ask(provider, content = 'E se o dólar for a R$ 6,00?') {
  const text = JSON.stringify({ organization_id: ORG, legal_entity_id: ENT, as_of: TODAY, messages: [{ role: 'user', content }] });
  const req = Object.assign(Readable.from([text]), { method: 'POST', url: '/api/finance/economic-agent/ask', headers: { 'content-length': String(Buffer.byteLength(text)) } });
  const res = { headers: {}, writableEnded: false, setHeader() {}, end(v) { this.payload = JSON.parse(v); this.writableEnded = true; } };
  await handleFinanceEconomicAgent(req, res, { resource: 'economic-agent', sub: 'ask', token: 'user-jwt', session: { user: { id: h.ACTOR } }, headers: {}, env: {}, provider });
  return res.payload;
}

test('get_fx_exposures: operação em USD com saldo e cronograma; taxa oficial no corte', async () => {
  h.reset(); addUsd();
  let result;
  await ask(h.scriptedProvider([h.toolCall('get_fx_exposures', {}), (o) => { result = h.lastToolResult(o); return h.answer('Exposição lida.'); }]));
  assert.equal(result.data.operations.length, 1);
  assert.equal(result.data.operations[0].outstanding_usd, '1000000.00');
  assert.equal(result.data.baseline.rate_brl_per_usd, '5.000000');
  assert.ok(result.data.operations.every((o) => !('facility_id' in o)));
  assert.equal(state.writes, 0);
});

test('compare_fx_scenarios: hipótese escrita pela pessoa; saldo e principal em naturezas separadas', async () => {
  h.reset(); addUsd();
  let result, r;
  r = await ask(h.scriptedProvider([h.toolCall('compare_fx_scenarios', { scenarios: [{ label: 'Dólar 6,00', rate: '6.00' }] }), (o) => { result = h.lastToolResult(o); return h.answer('Cenário calculado.'); }]));
  const s = result.data.scenarios[1];
  assert.equal(s.rate_brl_per_usd, '6.000000');
  assert.equal(s.balance_translation.brl, '6000000.00');
  assert.equal(s.balance_translation.delta_vs_base_brl, '1000000.00');
  assert.equal(result.data.scenarios[0].balance_translation.brl, '5000000.00');
  assert.equal(s.principal_cash_translation.brl, '3000000.00', 'só as duas parcelas dentro de 12 meses');
  assert.ok(!/combined|grand_total/.test(JSON.stringify(result.data)));
  assert.match(r.blocks.find((b) => b.type === 'callout').text, /não se somam/);
  assert.equal(state.writes, 0);
});

test('hipótese cambial inventada pelo modelo é recusada; sem taxa oficial não há tradução', async () => {
  h.reset(); addUsd();
  let result;
  await ask(h.scriptedProvider([h.toolCall('compare_fx_scenarios', { scenarios: [{ label: 'Dólar 7,50', rate: '7.50' }] }), (o) => { result = h.lastToolResult(o); return h.answer('Preciso da hipótese.'); }]), 'Qual o efeito do câmbio?');
  assert.equal(result.coverage, 'needs_user_input');
  h.reset(); addUsd(); state.bcb = 'unavailable';
  await ask(h.scriptedProvider([h.toolCall('get_fx_exposures', {}), (o) => { result = h.lastToolResult(o); return h.answer('Sem taxa.'); }]));
  assert.ok(['unavailable', 'fx_rate_unavailable'].includes(result.coverage) || result.error === 'fx_rate_unavailable', JSON.stringify(result).slice(0, 200));
});

test('sem operação em USD: lacuna declarada, nada convertido; argumentos abusivos recusados', async () => {
  h.reset();
  let result;
  await ask(h.scriptedProvider([h.toolCall('get_fx_exposures', {}), (o) => { result = h.lastToolResult(o); return h.answer('Nenhuma.'); }]));
  assert.equal(result.coverage, 'none_registered');
  assert.equal(result.data.operations.length, 0);
  for (const bad of [{ scenarios: [{ label: 'x', rate: '6', shock_pct: '10' }] }, { scenarios: [{ label: 'x', rate: '600' }] }, { scenarios: [] }, { scenarios: [{ label: 'x', rate: '6' }], legal_entity_id: ENT }]) {
    const r = await ask(h.scriptedProvider([h.toolCall('compare_fx_scenarios', bad), h.answer('Sem cálculo.')]), 'Dólar a 6 e a 600.');
    assert.ok(!r.trace.some((t) => t.status === 'ok'), JSON.stringify(bad));
  }
});

test('taxa oficial não lida: a taxa escrita pela pessoa converte sem base; variação percentual continua recusada', async () => {
  h.reset(); addUsd(); state.bcb = 'unavailable';
  let result;
  const r = await ask(h.scriptedProvider([h.toolCall('compare_fx_scenarios', { scenarios: [{ label: 'Dólar 6,00', rate: '6.00' }] }), (o) => { result = h.lastToolResult(o); return h.answer('Convertido à taxa informada.'); }]));
  assert.equal(result.coverage, 'partial');
  assert.equal(result.data.baseline, null);
  assert.equal(result.data.scenarios[1].balance_translation.brl, '6000000.00');
  assert.ok(!r.sources.some((s) => s.source_id === 'series:sgs-1'), 'a fonte que não respondeu não é citada');
  const table = r.blocks.find((b) => b.type === 'table');
  assert.deepEqual([table.rows[0].rate, table.rows[0].balance], ['Não lida', 'Não calculável']);
  assert.deepEqual([table.rows[1].balance_delta, table.rows[1].cash_delta], ['Sem base', 'Sem base']);
  const text = r.blocks.find((b) => b.type === 'callout').text;
  assert.match(text, /^A taxa oficial do dólar não foi lida para esta data de corte\. Os valores usam só a taxa que você informou/);
  assert.equal(text.match(/não (foi )?lida/g).length, 1, 'a falta é dita uma vez');
  await ask(h.scriptedProvider([h.toolCall('compare_fx_scenarios', { scenarios: [{ label: 'Alta 10%', shock_pct: '10' }] }), (o) => { result = h.lastToolResult(o); return h.answer('Sem base.'); }]), 'E se o dólar subir 10%?');
  assert.equal(result.error, 'fx_rate_unavailable');
  assert.equal(state.writes, 0);
});

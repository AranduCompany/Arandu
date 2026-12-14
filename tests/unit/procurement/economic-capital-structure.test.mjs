import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { rateStructure, temporalConcentration } from '../../../lib/finance/capital-structure.mjs';
import { handleFinanceEconomicAgent } from '../../../lib/api/domains/finance-economic-agent.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
h.installFetch();
const { ORG, ENT, TODAY, state } = h;

test('composição por tipo de taxa e moeda com referência manual; sem saldo fica fora, não zero', () => {
  const r = rateStructure({ facilities: [
    { id: '1', name: 'A', currency: 'BRL', indexer: 'cdi', outstanding: '600.00' }, { id: '2', name: 'B', currency: 'BRL', indexer: 'ipca', outstanding: '300.00' },
    { id: '3', name: 'C', currency: 'BRL', indexer: 'pre', outstanding: '100.00' }, { id: '4', name: 'D', currency: 'BRL', indexer: 'cdi', outstanding: null },
    { id: '5', name: 'E', currency: 'USD', indexer: 'usd', outstanding: '50.00' }, { id: '6', name: 'F', currency: 'BRL', indexer: 'xyz', outstanding: '0.00' } ] });
  const brl = r.by_currency.find((c) => c.currency === 'BRL');
  assert.equal(brl.outstanding, '1000.00');
  assert.deepEqual(brl.classes.map((c) => [c.rate_class, c.share_bps]), [['floating', 6000], ['inflation_linked', 3000], ['fixed', 1000], ['unclassified', 0]]);
  assert.deepEqual(r.unknown_balance, ['D']);
  assert.equal(r.by_currency.find((c) => c.currency === 'USD').classes[0].rate_class, 'fx_linked');
});

test('concentração temporal: faixas, maior mês, HHI e cobertura do cronograma', () => {
  const items = [{ facility_id: 'a', currency: 'BRL', status: 'available', outstanding: 1000, cashflows: [{ due_on: '2027-01-15', principal: 250 }, { due_on: '2027-04-15', principal: 250 }, { due_on: '2028-06-15', principal: 500 }] },
    { facility_id: 'b', currency: 'BRL', status: 'unavailable', outstanding: null, cashflows: [{ due_on: '2027-01-15', principal: 9999 }] }];
  const [t] = temporalConcentration({ asOf: '2026-12-14', items, knownOutstanding: new Map([['BRL', 200000]]) });
  assert.equal(t.scheduled_principal, '1000.00');
  assert.deepEqual(t.buckets.map((b) => b.share_bps), [2500, 2500, 0, 5000, 0]);
  assert.equal(t.peak_month.month, '2028-06');
  assert.equal(t.month_hhi_bps, 3750); // .25² + .25² + .5² = .375
  assert.equal(t.schedule_coverage_bps, 5000, 'cobre 1000 dos 2000 registrados');
});

async function ask(provider, extra = {}) {
  const text = JSON.stringify({ organization_id: ORG, legal_entity_id: ENT, as_of: TODAY, messages: [{ role: 'user', content: 'Como está a estrutura de capital?' }], ...extra });
  const req = Object.assign(Readable.from([text]), { method: 'POST', url: '/api/finance/economic-agent/ask', headers: { 'content-length': String(Buffer.byteLength(text)) } });
  const res = { headers: {}, writableEnded: false, setHeader() {}, end(v) { this.payload = JSON.parse(v); this.writableEnded = true; } };
  await handleFinanceEconomicAgent(req, res, { resource: 'economic-agent', sub: 'ask', token: 'user-jwt', session: { user: { id: h.ACTOR } }, headers: {}, env: {}, provider });
  return res.payload;
}

test('agente: estrutura por tipo de taxa, parcial sem cronograma, somente leitura', async () => {
  h.reset();
  let result;
  const r = await ask(h.scriptedProvider([h.toolCall('get_capital_structure', {}), (o) => { result = h.lastToolResult(o); return h.answer('Estrutura lida.'); }]));
  const brl = result.data.rate_structure.find((c) => c.currency === 'BRL');
  assert.ok(brl.classes.some((k) => k.rate_class === 'floating'));
  assert.equal(result.data.temporal.status, 'no_consistent_schedule');
  assert.equal(result.coverage, 'partial');
  assert.match(r.blocks.find((b) => b.type === 'callout').text, /Garantias e covenants/);
  assert.equal(state.writes, 0);
});

test('agente: corte histórico sem concentração temporal; argumentos abusivos recusados', async () => {
  h.reset();
  let result;
  await ask(h.scriptedProvider([h.toolCall('get_capital_structure', {}), (o) => { result = h.lastToolResult(o); return h.answer('x'); }]), { as_of: '2026-01-31' });
  assert.equal(result.data.temporal.status, 'historical_cutoff_not_provable');
  for (const bad of [{ legal_entity_id: ENT }, { currency: 'BRL' }]) {
    const r = await ask(h.scriptedProvider([h.toolCall('get_capital_structure', bad), h.answer('Sem cálculo.')]));
    assert.ok(!r.trace.some((t) => t.status === 'ok'), JSON.stringify(bad));
  }
});

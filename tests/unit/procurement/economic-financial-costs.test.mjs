import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { financialCostBreakdown } from '../../../lib/finance/financial-cost-intelligence.mjs';
import { handleFinanceEconomicAgent } from '../../../lib/api/domains/finance-economic-agent.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
h.installFetch();
const { ORG, ENT, TODAY, state } = h;
const o = (over) => ({ provider_id: 'p1', service: 'Tarifa de abertura', currency: 'BRL', period_start: '2026-02-01', period_end: '2026-02-28', observed_amount: '1000.10', verification_status: 'verified', ...over });
const W = { from: '2026-01-01', to: '2026-12-31' };

test('referência independente: totais por moeda, serviço e instituição em centavos', () => {
  const r = financialCostBreakdown({ ...W, providerNames: new Map([['p1', 'Banco A'], ['p2', 'Banco B']]), observations: [
    o({}), o({ observed_amount: '0.20', verification_status: 'unverified', period_start: '2026-03-01', period_end: '2026-03-31' }),
    o({ provider_id: 'p2', service: 'Seguro', observed_amount: '500.00', period_start: '2026-03-01', period_end: '2026-03-31' }),
    o({ currency: 'USD', observed_amount: '10.00' })
  ] });
  const brl = r.by_currency.find((c) => c.currency === 'BRL');
  assert.equal(brl.total, '1500.30');
  assert.equal(brl.verified_total, '1500.10');
  assert.equal(brl.unverified_total, '0.20');
  assert.equal(brl.by_service[0].service, 'Tarifa de abertura');
  assert.equal(brl.by_institution.find((i) => i.institution === 'Banco B').total, '500.00');
  assert.equal(r.by_currency.find((c) => c.currency === 'USD').total, '10.00');
  assert.equal(r.components.interest_paid.status, 'not_recorded');
});

test('rejeitados, parciais, fora da janela e inválidos não entram nem são rateados', () => {
  const r = financialCostBreakdown({ ...W, observations: [
    o({ verification_status: 'rejected' }), o({ period_start: '2025-12-15', period_end: '2026-01-15' }), o({ period_start: '2027-01-01', period_end: '2027-01-31' }), o({ observed_amount: '-5' }), o({})
  ] });
  assert.deepEqual(r.excluded, { rejected: 1, outside_window: 1, partially_in_window: 1, invalid: 1 });
  assert.equal(r.by_currency[0].total, '1000.10');
  assert.equal(financialCostBreakdown({ from: '2026-02-01', to: '2026-01-01' }).ok, false);
});

test('sem lançamento: não há custo zero, e juros continuam não registrados', () => {
  const r = financialCostBreakdown({ ...W, observations: [] });
  assert.equal(r.by_currency.length, 0);
  assert.equal(r.components.observed_fees.status, 'none_recorded');
});

async function ask(provider) {
  const text = JSON.stringify({ organization_id: ORG, legal_entity_id: ENT, as_of: TODAY, messages: [{ role: 'user', content: 'Quais são os maiores custos financeiros?' }] });
  const req = Object.assign(Readable.from([text]), { method: 'POST', url: '/api/finance/economic-agent/ask', headers: { 'content-length': String(Buffer.byteLength(text)) } });
  const res = { headers: {}, writableEnded: false, setHeader() {}, end(v) { this.payload = JSON.parse(v); this.writableEnded = true; } };
  await handleFinanceEconomicAgent(req, res, { resource: 'economic-agent', sub: 'ask', token: 'user-jwt', session: { user: { id: h.ACTOR } }, headers: {}, env: {}, provider });
  return res.payload;
}

test('agente: tarifas observadas com aviso de juros não registrados; somente leitura', async () => {
  h.reset();
  const m = TODAY.slice(0, 7);
  state.fees.push({ provider_id: h.PROVIDER_A, service: 'Tarifa de abertura', currency: 'BRL', period_start: `${m}-01`, period_end: `${m}-01`, observed_amount: '2500.00', verification_status: 'unverified' });
  let result;
  const r = await ask(h.scriptedProvider([h.toolCall('get_financial_costs', {}), (opt) => { result = h.lastToolResult(opt); return h.answer('Custos lidos.'); }]));
  assert.equal(result.data.by_currency[0].total, '2500.00');
  assert.equal(result.data.by_currency[0].unverified_total, '2500.00');
  assert.equal(result.coverage, 'observed_fees_only');
  assert.match(r.blocks.find((b) => b.type === 'callout').text, /Sem lançamento de juros pagos e correção monetária paga/);
  assert.ok(result.data.by_currency[0].by_institution.every((i) => !('provider_id' in i)));
  assert.equal(state.writes, 0);
});

test('agente: sem tarifas não vira custo zero; argumentos abusivos recusados', async () => {
  h.reset();
  let result;
  await ask(h.scriptedProvider([h.toolCall('get_financial_costs', { months: 6 }), (opt) => { result = h.lastToolResult(opt); return h.answer('Sem lançamentos.'); }]));
  assert.equal(result.data.by_currency.length, 0);
  assert.ok(result.coverage_gaps.some((g) => /nenhuma tarifa/.test(g)));
  for (const bad of [{ months: 99 }, { months: 0 }, { from: '2020-01-01' }, { legal_entity_id: ENT }]) {
    const r = await ask(h.scriptedProvider([h.toolCall('get_financial_costs', bad), h.answer('Sem cálculo.')]));
    assert.ok(!r.trace.some((t) => t.status === 'ok'), JSON.stringify(bad));
  }
});

test('plano de investigação: custos e serviço da dívida usam as ferramentas novas e declaram a lacuna de tarifas', async () => {
  h.reset();
  let plan;
  await ask(h.scriptedProvider([h.toolCall('plan_investigation', { goal: 'costs' }), (o) => { plan = h.lastToolResult(o); return h.answer('Plano lido.'); }]));
  const tools = plan.data.steps.map((s) => s.tool);
  assert.deepEqual(tools, ['get_financial_costs', 'get_realized_payments', 'get_payment_divergences', 'get_financial_performance', 'get_projected_debt_service', 'get_facilities']);
  assert.equal(plan.data.steps[1].ready, false, 'sem pagamento lançado a etapa de pagamentos realizados não está pronta');
  assert.equal(plan.data.steps[0].ready, false, 'sem tarifa lançada a etapa de custos não está pronta');
  assert.ok(plan.coverage_gaps.some((g) => /get_financial_costs/.test(g)));
  state.fees.push({ provider_id: h.PROVIDER_A, service: 'TAC', currency: 'BRL', period_start: '2026-01-01', period_end: '2026-01-31', observed_amount: '10.00', verification_status: 'verified' });
  await ask(h.scriptedProvider([h.toolCall('plan_investigation', { goal: 'debt_service' }), (o) => { plan = h.lastToolResult(o); return h.answer('Plano lido.'); }]));
  assert.ok(['get_debt_service_profile', 'get_projected_debt_service', 'get_realized_payments', 'get_capital_structure'].every((t) => plan.data.steps.some((s) => s.tool === t)));
});

test('briefing: fatos só com dados registrados, com natureza e investigação contextual; sem alerta artificial', async () => {
  const { buildBriefing } = await import('../../../lib/api/domains/finance-economic-agent.mjs');
  h.reset();
  const scope = { org: ORG, entity: ENT, asOf: TODAY, label: 'Sintética' };
  const empty = await buildBriefing('user-jwt', scope);
  assert.deepEqual(empty.facts, [], 'sem tarifa e sem cronograma não há fato nem alerta');
  const m = TODAY.slice(0, 7);
  state.fees.push({ provider_id: h.PROVIDER_A, service: 'TAC', currency: 'BRL', period_start: `${m}-01`, period_end: `${m}-01`, observed_amount: '750.00', verification_status: 'unverified' });
  const withFees = await buildBriefing('user-jwt', scope);
  const fact = withFees.facts.find((f) => f.kind === 'observed_cost');
  assert.equal(fact.basis, 'observed');
  assert.match(fact.value, /750,00/);
  assert.match(fact.detail, /só existem onde há pagamento realizado lançado/);
  assert.ok(fact.investigate.length > 10);
  assert.equal(state.writes, 0);
  state.failTable = 'fin_fee_observations';
  const failed = await buildBriefing('user-jwt', scope);
  assert.equal(failed.facts.length, 0, 'falha de leitura omite o fato, não inventa');
  assert.equal(failed.model_used, false);
});

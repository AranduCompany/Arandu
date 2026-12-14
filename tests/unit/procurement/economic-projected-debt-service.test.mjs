import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { composeProjectedDebtService } from '../../../lib/finance/projected-debt-service.mjs';
import { handleFinanceEconomicAgent } from '../../../lib/api/domains/finance-economic-agent.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
h.installFetch();
const { ORG, ENT, TODAY, state } = h;

const base = { asOf: '2026-12-14', horizonMonths: 12, active: [{ id: 'a', name: 'Op CDI', currency: 'BRL' }, { id: 'b', name: 'Op IPCA', currency: 'BRL' }, { id: 'c', name: 'Op prefixada', currency: 'BRL' }] };
const cdi = { status: 'calculated', facility_ids: ['a'], periods: [{ period_end: '2027-01-31', installment_cents: 120000, interest_cents: 20000 }, { period_end: '2027-02-28', installment_cents: 110000, interest_cents: 10000 }] };
const ipca = { status: 'calculated', facility_ids: ['b'], hypothesis: 'h', periods: [{ period_end: '2027-01-31', principal_cents: 50000, interest_cents: 5000, correction_cents: 3000 }] };
const declared = [{ facility_id: 'c', currency: 'BRL', status: 'available', cashflows: [{ due_on: '2027-01-15', principal: 700 }, { due_on: '2029-01-15', principal: 9999 }] }];

test('composição por componente com referência manual; correção fora do serviço', () => {
  const r = composeProjectedDebtService({ ...base, cdi, ipca, declared });
  const jan = r.months.find((m) => m.month === '2027-01');
  // principal: CDI (1200-200=1000) + IPCA 500 + declarado 700; juros: 200 + 50; correção 30 (não paga)
  assert.equal(jan.principal, '2200.00');
  assert.equal(jan.interest, '250.00');
  assert.equal(jan.correction, '30.00');
  assert.equal(jan.service_known, '2450.00');
  assert.equal(jan.principal_without_interest, '700.00');
  const feb = r.months.find((m) => m.month === '2027-02');
  assert.equal(feb.principal, '1000.00');
  assert.equal(feb.interest, '100.00');
  assert.equal(r.months.length, 2, 'parcela de 2029 fica fora do horizonte');
  assert.equal(r.totals.service_known, '3550.00');
  assert.equal(r.totals.correction, '30.00');
  assert.equal(r.peak.month, '2027-01');
});

test('operação só com principal declarado torna a cobertura de juros parcial; nunca completa', () => {
  const r = composeProjectedDebtService({ ...base, cdi, ipca, declared });
  assert.equal(r.coverage.complete, false);
  assert.deepEqual(r.components.interest.without_interest, ['Op prefixada']);
  assert.equal(r.components.fees.status, 'not_projected');
  const only = composeProjectedDebtService({ ...base, active: base.active.slice(0, 2), cdi, ipca, declared: [] });
  assert.equal(only.coverage.complete, true);
  assert.equal(only.components.fees.status, 'not_projected', 'tarifas nunca projetadas, mesmo com cobertura de motores');
});

test('operação sem motor nem cronograma consistente não vira zero; moeda estrangeira não soma', () => {
  const r = composeProjectedDebtService({ ...base, cdi, ipca, declared: [{ facility_id: 'c', currency: 'USD', status: 'available', cashflows: [{ due_on: '2027-01-15', principal: 5000 }] }] });
  assert.equal(r.months.find((m) => m.month === '2027-01').principal, '1500.00');
  assert.deepEqual(r.coverage.non_brl_excluded, [{ operation: 'Op prefixada', currency: 'USD' }]);
  const none = composeProjectedDebtService({ ...base, cdi, ipca, declared: [] });
  assert.equal(none.coverage.not_covered[0].operation, 'Op prefixada');
  assert.equal(none.coverage.complete, false);
});

test('mesma operação em dois motores é recusada, não somada em dobro', () => {
  const r = composeProjectedDebtService({ ...base, cdi, ipca: { ...ipca, facility_ids: ['a'] }, declared });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'channel_overlap');
});

test('sem motores e sem cronograma: nada a apresentar, não é cobertura completa', () => {
  const r = composeProjectedDebtService({ ...base, cdi: { status: 'unavailable', periods: [], facility_ids: [] }, ipca: { status: 'unavailable', periods: [], facility_ids: [] }, declared: [] });
  assert.equal(r.months.length, 0);
  assert.equal(r.coverage.complete, false);
});

async function ask(provider, extra = {}) {
  const text = JSON.stringify({ organization_id: ORG, legal_entity_id: ENT, as_of: TODAY, messages: [{ role: 'user', content: 'Qual o serviço da dívida nos próximos 12 meses?' }], ...extra });
  const req = Object.assign(Readable.from([text]), { method: 'POST', url: '/api/finance/economic-agent/ask', headers: { 'content-length': String(Buffer.byteLength(text)) } });
  const res = { headers: {}, writableEnded: false, setHeader() {}, end(v) { this.payload = JSON.parse(v); this.writableEnded = true; } };
  await handleFinanceEconomicAgent(req, res, { resource: 'economic-agent', sub: 'ask', token: 'user-jwt', session: { user: { id: h.ACTOR } }, headers: {}, env: {}, provider });
  return res.payload;
}

test('agente: serviço projetado com cobertura parcial rotulada, somente leitura', async () => {
  h.reset();
  let result;
  const r = await ask(h.scriptedProvider([h.toolCall('get_projected_debt_service', {}), (o) => { result = h.lastToolResult(o); return h.answer('Serviço lido.'); }]), { declared: { premises: { [h.FAC_CDI]: h.PREMISES, [h.FAC_CDI2]: h.PREMISES } } });
  assert.equal(result.data.currency, 'BRL');
  assert.equal(result.data.components.fees.status, 'not_projected');
  assert.equal(result.data.coverage.complete, false, 'prefixada sem cronograma não está coberta');
  assert.ok(result.data.coverage.not_covered.some((n) => n.operation === 'Financiamento prefixado'));
  assert.ok(result.coverage_gaps.some((g) => /Tarifas/.test(g)));
  assert.match(r.blocks.find((b) => b.type === 'callout').text, /não são pagamentos realizados/);
  assert.equal(state.writes, 0);
});

test('agente: argumentos abusivos e corte histórico', async () => {
  h.reset();
  for (const bad of [{ horizon_months: 99 }, { cdi_pct: 10 }, { ipca_annual_pct: '4' }]) {
    const r = await ask(h.scriptedProvider([h.toolCall('get_projected_debt_service', bad), h.answer('Sem cálculo.')]));
    assert.ok(!r.trace.some((t) => t.status === 'ok'), JSON.stringify(bad));
  }
  let result;
  await ask(h.scriptedProvider([h.toolCall('get_projected_debt_service', {}), (o) => { result = h.lastToolResult(o); return h.answer('x'); }]), { as_of: '2026-01-31' });
  assert.equal(result.data.status, 'historical_cutoff_not_provable');
});

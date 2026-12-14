import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinanceEconomicAgent } from '../../../lib/api/domains/finance-economic-agent.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// Perfil de serviço da dívida no Economic Agent: principal declarado, cobertura parcial, corte histórico. Sintético; sem rede.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
h.installFetch();
const { ORG, ENT, TODAY, state } = h;
const msg = (text) => [{ role: 'user', content: text }];

async function ask(body, provider) {
  const text = JSON.stringify(body);
  const req = Object.assign(Readable.from([text]), { method: 'POST', url: '/api/finance/economic-agent/ask', headers: { 'content-length': String(Buffer.byteLength(text)) } });
  const res = { headers: {}, writableEnded: false, setHeader() {}, end(v) { this.payload = JSON.parse(v); this.writableEnded = true; } };
  await handleFinanceEconomicAgent(req, res, { resource: 'economic-agent', sub: 'ask', token: 'user-jwt', session: { user: { id: h.ACTOR } }, headers: {}, env: {}, provider });
  return res.payload;
}
const iso = (d) => d.toISOString().slice(0, 10);
const monthsAhead = (n) => { const d = new Date(`${TODAY}T00:00:00Z`); return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1))); };
const back = iso(new Date(Date.UTC(new Date(`${TODAY}T00:00:00Z`).getUTCFullYear(), new Date(`${TODAY}T00:00:00Z`).getUTCMonth() - 2, 1)));

function seed() {
  h.reset();
  state.facilities.forEach((f) => { f.schedule_version = 1; });
  state.balances.length = 0;
  state.balances.push(
    { facility_id: h.FAC_CDI, organization_id: ORG, as_of: back, recorded_at: `${back}T12:00:00Z`, outstanding_amount: '1000000.00' },
    { facility_id: h.FAC_CDI2, organization_id: ORG, as_of: back, recorded_at: `${back}T12:00:00Z`, outstanding_amount: '600000.00' }
  );
  state.repayments.push(
    { facility_id: h.FAC_CDI, schedule_version: 1, due_on: monthsAhead(1), principal_amount: '250000.00' },
    { facility_id: h.FAC_CDI, schedule_version: 1, due_on: monthsAhead(3), principal_amount: '250000.00' },
    { facility_id: h.FAC_CDI, schedule_version: 1, due_on: monthsAhead(9), principal_amount: '500000.00' },
    { facility_id: h.FAC_CDI, schedule_version: 0, due_on: monthsAhead(2), principal_amount: '999999.00' },
    // CDI2: parcelas somam mais que o saldo → indisponível, nunca zero
    { facility_id: h.FAC_CDI2, schedule_version: 1, due_on: monthsAhead(2), principal_amount: '900000.00' }
  );
}
const run = async (input, text = 'Quanto vence nos próximos meses?', body = {}) => {
  let result;
  const p = h.scriptedProvider([h.toolCall('get_debt_service_profile', input), (o) => { result = h.lastToolResult(o); return h.answer('Perfil lido.'); }]);
  const r = await ask({ organization_id: ORG, legal_entity_id: ENT, as_of: TODAY, messages: msg(text), ...body }, p);
  return { r, result };
};

test('principal por mês só das operações consistentes; inconsistente fica fora e não vira zero', async () => {
  seed();
  const { r, result } = await run({});
  const brl = result.data.currencies.find((c) => c.currency === 'BRL');
  assert.equal(brl.operations, 1);
  assert.equal(brl.principal_next_6_months, '500000.00');
  assert.equal(brl.principal_next_12_months, '1000000.00');
  assert.equal(brl.months.length, 3);
  assert.equal(result.data.coverage.complete, false);
  assert.ok(result.data.unavailable.some((u) => u.reasons.includes('principal_exceeds_balance')));
  assert.ok(result.data.unavailable.every((u) => !JSON.stringify(u).includes('999999')));
  assert.equal(result.coverage, 'partial_declared_schedule');
  const callout = r.blocks.find((b) => b.type === 'callout');
  assert.match(callout.text, /Cobertura parcial/);
  assert.match(callout.text, /Juros e correção não estão incluídos/);
  assert.equal(state.writes, 0);
});

test('horizonte menor limita o principal e não informa 12 meses', async () => {
  seed();
  const { result } = await run({ horizon_months: 3 });
  const brl = result.data.currencies.find((c) => c.currency === 'BRL');
  assert.equal(brl.principal_horizon, '500000.00');
  assert.equal(brl.principal_next_12_months, null);
});

test('corte histórico não é provável e nada é calculado', async () => {
  seed();
  const { result } = await run({}, 'Quanto vencia?', { as_of: '2026-01-31' });
  assert.equal(result.data.status, 'historical_cutoff_not_provable');
  assert.equal(result.coverage, 'historical_cutoff_not_provable');
});

test('argumentos fora do schema são recusados', async () => {
  seed();
  for (const bad of [{ horizon_months: 99 }, { horizon_months: 0 }, { horizon_months: 1.5 }, { organization_id: ORG }]) {
    const p = h.scriptedProvider([h.toolCall('get_debt_service_profile', bad), h.answer('Sem cálculo.')]);
    const r = await ask({ organization_id: ORG, legal_entity_id: ENT, as_of: TODAY, messages: msg('perfil') }, p);
    assert.ok(!r.trace.some((t) => t.status === 'ok'), JSON.stringify(bad));
  }
});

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
const monthStart = (back) => new Date(Date.UTC(Number(TODAY.slice(0, 4)), Number(TODAY.slice(5, 7)) - 1 - back, 1)).toISOString().slice(0, 10);
const pay = (o) => ({ id: o.id ?? `${o.facility_id}-${o.competence}`, entry_kind: 'payment', verification_status: 'unverified', currency: 'BRL', principal_amount: null, interest_amount: null, monetary_correction_amount: null, fees_amount: null, charges_amount: null, ...o });

async function ask(provider) {
  const text = JSON.stringify({ organization_id: ORG, legal_entity_id: ENT, as_of: TODAY, messages: [{ role: 'user', content: 'O que foi efetivamente pago?' }] });
  const req = Object.assign(Readable.from([text]), { method: 'POST', url: '/api/finance/economic-agent/ask', headers: { 'content-length': String(Buffer.byteLength(text)) } });
  const res = { headers: {}, writableEnded: false, setHeader() {}, end(v) { this.payload = JSON.parse(v); this.writableEnded = true; } };
  await handleFinanceEconomicAgent(req, res, { resource: 'economic-agent', sub: 'ask', token: 'user-jwt', session: { user: { id: h.ACTOR } }, headers: {}, env: {}, provider });
  return res.payload;
}

test('custo pago: janela atual × anterior por componente; principal fora; ausente não é zero; sem causa', async () => {
  h.reset();
  state.payments.push(
    pay({ facility_id: h.FAC_CDI, competence: monthStart(4), paid_on: monthStart(4), principal_amount: '1000.00', interest_amount: '100.00' }),
    pay({ facility_id: h.FAC_CDI, competence: monthStart(1), paid_on: monthStart(1), principal_amount: '1000.00', interest_amount: '130.00' }));
  let result;
  const r = await ask(h.scriptedProvider([h.toolCall('get_financial_performance', { months: 3 }), (opt) => { result = h.lastToolResult(opt); return h.answer('Comparado.'); }]));
  const c = result.data.by_currency[0];
  const interest = c.cost_components.find((x) => x.component === 'interest');
  assert.equal(interest.current, '130.00');
  assert.equal(interest.previous, '100.00');
  assert.equal(interest.comparison.delta, '30.00');
  assert.equal(c.cost_components.find((x) => x.component === 'fees').comparison.status, 'not_comparable');
  assert.equal(c.principal_amortized.total, '1000.00');
  assert.equal(c.cost_informed_total, '130.00');
  assert.ok(interest.comparison.contribution_by_operation.every((o) => !('facility_id' in o)));
  assert.equal(result.data.drivers_not_inferred, true);
  const text = JSON.stringify(r);
  assert.match(text, /Sem comparação/);
  assert.match(text, /não identifica causa/);
  assert.equal(state.writes, 0);
});

test('um mês a menos na janela atual é dito no lugar do percentual', async () => {
  h.reset();
  for (const back of [5, 4, 3, 2, 1]) state.payments.push(pay({ facility_id: h.FAC_CDI, competence: monthStart(back), paid_on: monthStart(back), interest_amount: '100.00' }));
  let result;
  const r = await ask(h.scriptedProvider([h.toolCall('get_financial_performance', { months: 3 }), (opt) => { result = h.lastToolResult(opt); return h.answer('Comparado.'); }]));
  const { comparison } = result.data.by_currency[0].cost_components.find((x) => x.component === 'interest');
  assert.deepEqual([comparison.status, comparison.delta, comparison.months_note, comparison.contribution_by_operation[0].months_note], ['comparable', '-100.00', '2 meses lançados contra 3', '2 meses lançados contra 3']);
  assert.match(JSON.stringify(r), /, com 2 meses lançados contra 3/);
  assert.doesNotMatch(JSON.stringify(r), /-33,3%/);
});

test('sem pagamentos: lacuna declarada, nunca zero', async () => {
  h.reset();
  let result;
  await ask(h.scriptedProvider([h.toolCall('get_financial_performance', {}), (opt) => { result = h.lastToolResult(opt); return h.answer('Sem lançamentos.'); }]));
  assert.equal(result.data.by_currency.length, 0);
  assert.equal(result.coverage, 'none_recorded');
  assert.ok(result.coverage_gaps.some((g) => /nenhum pagamento/.test(g)));
});

test('janela fora do limite é recusada pelo esquema fechado', async () => {
  h.reset();
  let result;
  await ask(h.scriptedProvider([h.toolCall('get_financial_performance', { months: 99 }), (opt) => { result = h.lastToolResult(opt); return h.answer('ok'); }]));
  assert.ok(result?.error || result?.data?.error || JSON.stringify(result).includes('invalid'));
});

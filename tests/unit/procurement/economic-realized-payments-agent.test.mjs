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
const m0 = `${TODAY.slice(0, 7)}-01`;
const prev = new Date(Date.UTC(Number(TODAY.slice(0, 4)), Number(TODAY.slice(5, 7)) - 2, 1)).toISOString().slice(0, 10);
const pay = (o) => ({ id: o.id ?? `${o.facility_id}-${o.competence}`, entry_kind: 'payment', verification_status: 'unverified', currency: 'BRL', principal_amount: null, interest_amount: null, monetary_correction_amount: null, fees_amount: null, charges_amount: null, ...o });

async function ask(provider, asOf = TODAY) {
  const text = JSON.stringify({ organization_id: ORG, legal_entity_id: ENT, as_of: asOf, messages: [{ role: 'user', content: 'O que foi efetivamente pago?' }] });
  const req = Object.assign(Readable.from([text]), { method: 'POST', url: '/api/finance/economic-agent/ask', headers: { 'content-length': String(Buffer.byteLength(text)) } });
  const res = { headers: {}, writableEnded: false, setHeader() {}, end(v) { this.payload = JSON.parse(v); this.writableEnded = true; } };
  await handleFinanceEconomicAgent(req, res, { resource: 'economic-agent', sub: 'ask', token: 'user-jwt', session: { user: { id: h.ACTOR } }, headers: {}, env: {}, provider });
  return res.payload;
}

test('sem pagamentos lançados: lacuna declarada, nunca zero', async () => {
  h.reset();
  let result;
  const r = await ask(h.scriptedProvider([h.toolCall('get_realized_payments', {}), (opt) => { result = h.lastToolResult(opt); return h.answer('Sem lançamentos.'); }]));
  assert.equal(result.data.by_currency.length, 0);
  assert.equal(result.coverage, 'none_recorded');
  assert.ok(result.coverage_gaps.some((g) => /nenhum pagamento/.test(g)));
  assert.match(r.blocks.find((b) => b.type === 'callout').text, /Nenhum pagamento lançado/);
  assert.equal(state.writes, 0);
});

test('pagamentos realizados: componentes ausentes ficam "Não informado" e a conciliação descreve sem acusar', async () => {
  h.reset();
  state.payments.push(
    pay({ facility_id: h.FAC_CDI, competence: prev, paid_on: prev, principal_amount: '100000.00', interest_amount: '25000.50' }),
    pay({ facility_id: h.FAC_CDI, competence: m0, paid_on: m0, principal_amount: '50000.00' }));
  state.repayments.push({ facility_id: h.FAC_CDI, schedule_version: 1, due_on: prev, principal_amount: '100000.00' }, { facility_id: h.FAC_CDI, schedule_version: 1, due_on: m0, principal_amount: '80000.00' });
  let result;
  const r = await ask(h.scriptedProvider([h.toolCall('get_realized_payments', { months: 6 }), (opt) => { result = h.lastToolResult(opt); return h.answer('Pagamentos lidos.'); }]));
  const c = result.data.by_currency[0];
  assert.equal(c.components.principal.total, '150000.00');
  assert.equal(c.components.interest.total, '25000.50');
  assert.equal(c.components.interest.entries_without_component, 1);
  assert.equal(c.components.monetary_correction.total, null);
  assert.ok(c.by_operation.every((o) => !('facility_id' in o)));
  const statuses = Object.fromEntries(result.data.reconciliation.rows.map((x) => [x.month, x.status]));
  assert.equal(statuses[prev.slice(0, 7)], 'matched');
  assert.equal(statuses[m0.slice(0, 7)], 'below_schedule');
  const text = JSON.stringify(r);
  assert.ok(!/cobrança indevida/.test(text.replace(/não são, por si, cobrança indevida/g, '').replace(/nunca chamada de cobrança indevida/g, '')), 'nunca acusa cobrança indevida');
  assert.match(text, /Não informado/);
  assert.equal(state.writes, 0);
});

test('escopo vem do servidor: a consulta é por organização e entidade, e só até o corte', async () => {
  h.reset();
  state.payments.push(pay({ facility_id: h.FAC_CDI, competence: m0, paid_on: m0, interest_amount: '10.00' }));
  await ask(h.scriptedProvider([h.toolCall('get_realized_payments', { legal_entity_id: h.OTHER_ENT }), h.answer('Recusado.')]));
  const r = await ask(h.scriptedProvider([h.toolCall('get_realized_payments', {}), h.answer('ok')]));
  assert.ok(r.trace.some((t) => t.tool === 'get_realized_payments' && t.status === 'ok'));
  const url = state.sent.map((e) => e.url).find((u) => u.includes('fin_facility_payments?select='));
  assert.ok(url, 'a leitura de pagamentos foi feita');
  assert.ok(url.includes(`organization_id=eq.${ORG}`) && url.includes(`facility_id=in.(${state.facilities.map((f) => f.id).join(',')})`));
  assert.ok(state.sent.some((e) => e.url.includes('fin_facilities?select=id,legal_entity_id&') && e.url.includes(`organization_id=eq.${ORG}`) && e.url.includes(`legal_entity_id=eq.${ENT}`)), 'as operações são as da entidade');
  const nextDay = new Date(Date.parse(TODAY) + 86400000).toISOString();
  assert.ok(url.includes(`paid_on=lte.${TODAY}`) && url.includes(`recorded_at=lt.${nextDay}`), 'point-in-time: nada registrado ou pago depois do corte');
  const installmentRequest = state.sent.find(entry => entry.url.includes('fin_facility_repayments?select='));
  assert.ok(installmentRequest.url.includes(`recorded_at=lt.${nextDay}`));
  assert.ok(!state.sent.some((e) => e.url.includes(h.OTHER_ENT)), 'entidade escolhida pelo modelo nunca chega à consulta');
});

test('custos financeiros passam a usar o registro: juros pagos viram "recorded" só com lançamento', async () => {
  h.reset();
  state.payments.push(pay({ facility_id: h.FAC_CDI, competence: m0, paid_on: m0, interest_amount: '1200.00' }));
  state.fees.push({ provider_id: h.PROVIDER_A, service: 'TAC', currency: 'BRL', period_start: m0, period_end: m0, observed_amount: '300.00', verification_status: 'verified' });
  let result;
  await ask(h.scriptedProvider([h.toolCall('get_financial_costs', {}), (opt) => { result = h.lastToolResult(opt); return h.answer('Custos lidos.'); }]));
  assert.equal(result.data.components.interest_paid.status, 'recorded');
  assert.equal(result.data.components.interest_paid.by_currency[0].total, '1200.00');
  assert.equal(result.data.components.monetary_correction_paid.status, 'not_recorded', 'correção sem lançamento segue não registrada');
  assert.equal(result.data.by_currency[0].total, '300.00', 'tarifas observadas não somam com pagamentos');
  assert.equal(result.coverage, 'observed_fees_and_realized_payments');
  assert.ok(result.coverage_gaps.some((g) => /correção monetária paga/.test(g)));
});

test('corte histórico apresenta rejeição posterior como pagamento ainda sem verificação', async () => {
  h.reset();
  const historical = prev.slice(0, 7) + '-17';
  state.payments.push(pay({
    facility_id: h.FAC_CDI, competence: prev, paid_on: historical, principal_amount: '7.00',
    recorded_at: historical + 'T23:59:59.999999Z',
    verification_status: 'rejected', verified_at: prev.slice(0, 7) + '-18T00:00:00.000Z'
  }));
  let result;
  await ask(h.scriptedProvider([
    h.toolCall('get_realized_payments', {}),
    input => { result = h.lastToolResult(input); return h.answer('Valor registrado.'); }
  ]), historical);
  assert.equal(result.data.by_currency[0].components.principal.total, '7.00');
  assert.equal(result.data.by_currency[0].unverified_entries, 1);
  assert.equal(result.data.excluded.rejected, 0);
  assert.equal(state.writes, 0);
});

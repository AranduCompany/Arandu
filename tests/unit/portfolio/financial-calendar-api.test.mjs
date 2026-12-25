import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// GET /api/finance/economic-twin/calendar (ARA-51): escopo, fontes independentes e recorte. Rede simulada.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const originalFetch = globalThis.fetch;
beforeEach(() => { h.reset(); h.installFetch(); });
test.after(() => { globalThis.fetch = originalFetch; });

async function call(params = {}, method = 'GET') {
  const url = `/api/finance/economic-twin/calendar?${new URLSearchParams({ organization_id: h.ORG, ...params })}`;
  const req = Object.assign(Readable.from([]), { method, url, headers: {} });
  const res = { headers: {}, setHeader(key, value) { this.headers[key] = value; }, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, 'economic-twin/calendar', h.deps);
  return res.payload;
}
const soon = (days) => new Date(Date.parse(`${h.TODAY}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const period = (more) => ({ id: '00000000-0000-4000-8000-0000000000a1', obligation_id: '00000000-0000-4000-8000-0000000000a2', title: 'Alavancagem', kind: 'financial_covenant', legal_entity_id: h.ENT, due_on: soon(20), cancellation_reason: null, facts: { status: 'awaiting_data', has_data: false }, ...more });

test('entidade: junta as fontes sob organização e entidade, sem escrita', async () => {
  h.state.periods = [period()];
  h.state.contracts = [{ id: h.CONTRACT, title: 'CCB', status: 'active', ends_on: soon(80), renewal_notice_days: 30, legal_entity_id: h.ENT }];
  const out = await call({ legal_entity_id: h.ENT });
  assert.equal(out.scope, 'entity');
  assert.equal(out.as_of, h.TODAY);
  assert.deepEqual(out.unread, []);
  assert.deepEqual(out.items.filter((i) => !['principal', 'maturity'].includes(i.kind)).map((i) => [i.kind, i.on]), [['covenant', soon(20)], ['notice', soon(50)], ['contract_end', soon(80)]]);
  assert.equal(h.state.writes, 0);
  assert.ok(h.state.sent.every((e) => e.url.includes(`organization_id=eq.${h.ORG}`) || e.url.includes('fin_organizations')));
  // Operações vêm da composição do Twin, que lê a organização e projeta a entidade; o resto já é pedido com a entidade.
  for (const table of ['fin_obligation_monitor', 'fin_guarantees', 'fin_contracts?', 'fin_rfqs', 'fin_tasks']) assert.ok(h.state.sent.some((e) => e.url.includes(`/${table}`) && decodeURIComponent(e.url).includes(table === 'fin_obligation_monitor' ? `or=(legal_entity_id.eq.${h.ENT},legal_entity_id.is.null)` : `legal_entity_id=eq.${h.ENT}`)), table);
});

test('fonte que falhou é nomeada e não apaga as outras; waiver depende do período lido', async () => {
  h.state.failTable = 'fin_obligation_monitor';
  const out = await call({ legal_entity_id: h.ENT });
  assert.deepEqual(out.unread, ['covenants e obrigações', 'waivers']);
  h.reset(); h.installFetch(); h.state.failTable = 'fin_facility_repayments'; h.state.periods = [period()];
  const noDebt = await call({ legal_entity_id: h.ENT });
  assert.deepEqual(noDebt.unread, ['dívida']);
  assert.equal(noDebt.items.length, 1);
});

test('recorte: período fora da lista, corte passado, método e entidade alheia são recusados', async () => {
  await assert.rejects(call({ months: '7' }), (e) => e.status === 400 && e.code === 'invalid_months');
  await assert.rejects(call({ as_of: '2020-01-01' }), (e) => e.status === 400 && e.code === 'invalid_as_of');
  await assert.rejects(call({ legal_entity_id: '00000000-0000-4000-8000-00000000dead' }), (e) => e.status === 404);
  await assert.rejects(call({}, 'POST'), (e) => e.status === 405);
});

test('prazo de covenant do nível do grupo entra no calendário da empresa e a linha diz de onde ele é', async () => {
  h.state.periods = [period({ legal_entity_id: null, title: 'Alavancagem do grupo' })];
  const out = await call({ legal_entity_id: h.ENT });
  assert.deepEqual(out.items.filter((i) => i.kind === 'covenant').map((i) => [i.title, i.entity]), [['Alavancagem do grupo', 'Nível de grupo']]);
});

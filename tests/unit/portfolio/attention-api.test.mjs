import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// GET /api/finance/attention (ARA-58): a fila do Painel numa requisição, com cada parte falhando sozinha. Rede simulada.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const originalFetch = globalThis.fetch;
beforeEach(() => { h.reset(); h.installFetch(); });
test.after(() => { globalThis.fetch = originalFetch; });

async function call(method = 'GET', params = { organization_id: h.ORG }) {
  const req = Object.assign(Readable.from([]), { method, url: `/api/finance/attention?${new URLSearchParams(params)}`, headers: {} });
  const res = { headers: {}, setHeader(key, value) { this.headers[key] = value; }, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, 'attention', h.deps);
  return res.payload;
}
const shift = (days) => new Date(Date.parse(h.TODAY) + days * 86400000).toISOString().slice(0, 10);

test('dívida e missões do grupo numa leitura só, sem escrita e sem escolher empresa', async () => {
  const [first] = h.state.facilities;
  Object.assign(first, { maturity_on: shift(20), status: 'active' });
  const out = await call();
  assert.equal(out.as_of, h.TODAY);
  assert.deepEqual(out.debt.endings.map((row) => [row.facility_id, row.days]), [[first.id, 20]]);
  assert.deepEqual([Array.isArray(out.debt.leftovers), Array.isArray(out.debt.missing), Array.isArray(out.debt.review)], [true, true, true]);
  assert.deepEqual([Object.keys(out.missions.groups), out.missions.gaps], [['act_now', 'reevaluate', 'comparable', 'review_open'], []]);
  assert.equal(h.state.writes, 0);
  assert.ok(h.state.sent.filter((e) => /\/fin_(facilities|economic_missions)\?/.test(e.url)).every((e) => e.url.includes(`organization_id=eq.${h.ORG}`)));
});

test('cada parte que falha volta nula; as outras continuam', async () => {
  h.state.failTable = 'fin_economic_missions';
  const noMissions = await call();
  assert.deepEqual([noMissions.missions, Array.isArray(noMissions.debt.endings)], [null, true]);
  h.state.failTable = 'fin_facility_payments';
  const noPayments = await call();
  assert.deepEqual([noPayments.debt.missing, noPayments.debt.review, Array.isArray(noPayments.debt.leftovers), noPayments.missions !== null], [null, null, true, true]);
  h.state.failTable = 'fin_facilities';
  const noDebt = await call();
  assert.deepEqual([noDebt.debt, noDebt.missions !== null], [{ endings: null, leftovers: null, missing: null, review: null, due: [] }, true]);
  h.state.failTable = 'fin_facility_repayments';
  assert.equal((await call()).debt.due, null, 'cronograma não lido não é "nada a pagar"');
  h.state.failTable = 'fin_covenant_waivers';
  assert.equal((await call()).exceptions, null);
});

test('parcelas dos próximos 7 dias pelo cronograma vigente, sem a que já tem lançamento', async () => {
  const [first, second] = h.state.facilities;
  Object.assign(first, { schedule_version: 2, maturity_on: shift(3) });
  Object.assign(second, { schedule_version: 1, maturity_on: shift(400) });
  const due = (row, version, days, amount) => ({ facility_id: row.id, organization_id: h.ORG, schedule_version: version, due_on: shift(days), principal_amount: amount });
  h.state.repayments = [due(first, 1, 2, '9.00'), due(first, 2, 3, '100000.00'), due(second, 1, 0, '50000.00'), due(second, 1, 7, '50000.00'), due(second, 1, 8, '50000.00')];
  const out = await call();
  assert.deepEqual(out.debt.due.map((row) => [row.facility_id, row.due_on, row.principal, row.last]), [[second.id, shift(0), '50000.00', false], [first.id, shift(3), '100000.00', true], [second.id, shift(7), '50000.00', false]]);
  // Pago antes do vencimento sai da lista; se o lançamento foi estornado, a parcela volta.
  const paid = { id: 'p1', organization_id: h.ORG, facility_id: second.id, entry_kind: 'payment', schedule_due_on: shift(0) };
  h.state.payments = [paid];
  assert.deepEqual((await call()).debt.due.map((row) => row.due_on), [shift(3), shift(7)]);
  h.state.payments = [paid, { id: 'p2', organization_id: h.ORG, facility_id: second.id, entry_kind: 'reversal', reverses_payment_id: 'p1', schedule_due_on: null }];
  assert.equal((await call()).debt.due.length, 3);
});

test('exceção pedida: vai para quem pode decidir, não para quem pediu', async () => {
  const period = (n) => ({ id: `00000000-0000-4000-8000-00000000d00${n}`, organization_id: h.ORG, obligation_id: `o${n}`, title: `Cláusula ${n}`, legal_entity_id: h.ENT, contract_id: h.CONTRACT, task_id: `t${n}`, cancellation_reason: null });
  h.state.periods = [period(1), period(2)];
  h.state.waivers = [{ period_id: period(1).id, status: 'requested', requested_by: 'outra-pessoa' }, { period_id: period(2).id, status: 'requested', requested_by: h.ACTOR }, { period_id: period(2).id, status: 'approved', requested_by: 'outra-pessoa' }];
  const asked = () => h.state.sent.filter((e) => /fin_obligation_monitor\?select=id,title,legal_entity_id,contract_id,task_id/.test(e.url));
  await call();
  assert.equal(asked().length, 1);
  assert.ok(asked()[0].url.includes(period(1).id) && !asked()[0].url.includes(period(2).id));
});

test('só leitura, com organização válida', async () => {
  await assert.rejects(call('POST'), (e) => e.status === 405);
  await assert.rejects(call('GET', { organization_id: 'x' }), (e) => e.status === 400);
});

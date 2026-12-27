import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// GET /api/finance/spend/history (ARA-51): escopo, fontes independentes e recorte. Rede simulada.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const originalFetch = globalThis.fetch;
beforeEach(() => { h.reset(); h.installFetch(); });
test.after(() => { globalThis.fetch = originalFetch; });

async function call(params = {}, method = 'GET') {
  const url = `/api/finance/spend/history?${new URLSearchParams({ organization_id: h.ORG, ...params })}`;
  const req = Object.assign(Readable.from([]), { method, url, headers: {} });
  const res = { headers: {}, setHeader(key, value) { this.headers[key] = value; }, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, 'spend/history', h.deps);
  return res.payload;
}
const month = h.TODAY.slice(0, 7);
const payment = (more) => ({ id: '00000000-0000-4000-8000-0000000000f1', facility_id: h.state.facilities[0].id, legal_entity_id: h.ENT, entry_kind: 'payment', competence: `${month}-01`, paid_on: `${month}-01`, currency: 'BRL',
  principal_amount: '100.00', interest_amount: '10.00', monetary_correction_amount: null, fees_amount: null, charges_amount: null, verification_status: 'verified', recorded_at: `${month}-01T10:00:00Z`, ...more });

test('entidade: pagamentos e operações sob organização e entidade, sem escrita', async () => {
  h.state.payments = [payment()];
  h.state.repayments = [{ facility_id: h.state.facilities[0].id, legal_entity_id: h.ENT, schedule_version: 1, due_on: `${month}-01`, principal_amount: '100.00', recorded_at: '2026-01-01T00:00:00Z' }];
  const out = await call({ legal_entity_id: h.ENT, months: '6' });
  assert.deepEqual([out.scope, out.months, out.chart_months.length, out.as_of], ['entity', 6, 12, h.TODAY]);
  assert.deepEqual([out.currencies[0].cost_total, out.currencies[0].cost_complete, out.currencies[0].principal_paid], ['10.00', false, '100.00']);
  assert.equal(out.plan.operations[0].cells.at(-1).state, 'ok');
  assert.equal(h.state.writes, 0);
  assert.ok(h.state.sent.some((e) => e.url.includes('/fin_facility_payments') && e.url.includes(`organization_id=eq.${h.ORG}`) && e.url.includes(`facility_id=in.(${h.state.facilities.map((f) => f.id).join(',')})`)), 'pagamentos das operações da empresa');
  for (const table of ['fin_facilities', 'fin_fee_observations']) assert.ok(h.state.sent.some((e) => e.url.includes(`/${table}`) && e.url.includes(`organization_id=eq.${h.ORG}`) && e.url.includes(`legal_entity_id=eq.${h.ENT}`)), table);
});

test('cronograma e tarifas que falham voltam nulos; pagamento que falha derruba a leitura', async () => {
  h.state.payments = [payment()];
  h.state.failTable = 'fin_facility_repayments';
  const noPlan = await call({ legal_entity_id: h.ENT });
  assert.equal(noPlan.plan, null);
  assert.equal(noPlan.currencies.length, 1);
  h.state.failTable = 'fin_fee_observations';
  assert.equal((await call({ legal_entity_id: h.ENT })).fees, null);
  h.state.failTable = 'fin_facility_payments';
  await assert.rejects(call({ legal_entity_id: h.ENT }));
});

test('recorte: período fora da lista, corte passado, método e entidade alheia são recusados', async () => {
  await assert.rejects(call({ months: '7' }), (e) => e.status === 400 && e.code === 'invalid_months');
  await assert.rejects(call({ as_of: '2020-01-01' }), (e) => e.status === 400 && e.code === 'invalid_as_of');
  await assert.rejects(call({ legal_entity_id: '00000000-0000-4000-8000-00000000dead' }), (e) => e.status === 404);
  await assert.rejects(call({}, 'POST'), (e) => e.status === 405);
});

test('pagamentos de uma operação: lidos pela operação que a pessoa enxerga; cronograma que falha volta nulo', async () => {
  const get = async (id) => {
    const req = Object.assign(Readable.from([]), { method: 'GET', url: `/api/finance/facility-payments?facility_id=${id}`, headers: {} });
    const res = { setHeader() {}, end(value) { this.payload = JSON.parse(value); } };
    await handleFinance(req, res, 'facility-payments', h.deps);
    return res.payload;
  };
  const id = h.state.facilities[0].id;
  h.state.payments = [payment()];
  const out = await get(id);
  assert.deepEqual([out.facility.id, out.rows.length, out.rows[0].informed_total], [id, 1, '110.00']);
  assert.ok(h.state.sent.some((e) => e.url.includes('/fin_facility_payments') && e.url.includes(`facility_id=eq.${id}`) && e.url.includes('organization_id=eq.')));
  h.state.failTable = 'fin_facility_repayments';
  assert.equal((await get(id)).open, null);
  await assert.rejects(get('nada'), (e) => e.status === 400);
});

test('operação que saiu do nível do grupo leva os pagamentos já lançados; o que ficou no grupo é dito à parte', async () => {
  const [moved, group] = h.state.facilities;
  group.legal_entity_id = null;
  // O lançamento é imutável: foi feito quando a operação ainda não tinha empresa.
  h.state.payments = [payment({ facility_id: moved.id, legal_entity_id: null }),
    payment({ id: '00000000-0000-4000-8000-0000000000f2', facility_id: group.id, legal_entity_id: null, principal_amount: null, interest_amount: '700.00' })];
  const own = await call({ legal_entity_id: h.ENT });
  assert.deepEqual([own.currencies[0].entries, own.currencies[0].principal_paid, own.currencies[0].cost_total], [1, '100.00', '10.00']);
  assert.ok(!own.coverage.without_payments.some((row) => row.facility_id === moved.id));
  assert.deepEqual(own.group_level, { status: 'available', payments: [{ currency: 'BRL', entries: 1, cost_total: '700.00', principal_paid: null }], fees: [] });
  // Na visão do grupo tudo já está somado: não há o que dizer à parte.
  assert.equal((await call()).group_level, null);
});

test('pagamentos das unidades da empresa são ditos à parte, fora do total dela', async () => {
  const unit = '00000000-0000-4000-8000-0000000000e8', [own, filial] = h.state.facilities;
  h.state.payments = [payment({ facility_id: own.id }), payment({ id: '00000000-0000-4000-8000-0000000000f2', facility_id: filial.id, legal_entity_id: unit, principal_amount: null, interest_amount: '700.00' })];
  assert.equal((await call({ legal_entity_id: h.ENT })).unit_level, null, 'empresa sem unidade não faz leitura nem aviso');
  h.state.entities.push({ id: unit, legal_name: 'Filial Campinas', short_name: 'Campinas', kind: 'business_unit', parent_id: h.ENT });
  filial.legal_entity_id = unit;
  const out = await call({ legal_entity_id: h.ENT });
  assert.deepEqual([out.currencies[0].entries, out.currencies[0].cost_total], [1, '10.00']);
  assert.deepEqual(out.unit_level, { status: 'available', payments: [{ currency: 'BRL', entries: 1, cost_total: '700.00', principal_paid: null }], fees: [] });
  assert.equal(out.group_level, null);
  assert.equal((await call()).unit_level, null);
});

test('instituição: operações, pagamentos, tarifas e o que é dito à parte são só dela', async () => {
  const [own, other, group] = h.state.facilities;
  assert.deepEqual([own.provider_id, other.provider_id, group.provider_id], [h.PROVIDER_A, h.PROVIDER_B, h.PROVIDER_A], 'premissa do cenário');
  group.legal_entity_id = null;
  h.state.payments = [payment({ facility_id: own.id }), payment({ id: '00000000-0000-4000-8000-0000000000f2', facility_id: other.id, interest_amount: '700.00' }),
    payment({ id: '00000000-0000-4000-8000-0000000000f3', facility_id: group.id, principal_amount: null, interest_amount: '31.00' })];
  const fee = (provider_id, observed_amount) => ({ id: `fee-${observed_amount}`, provider_id, service: 'Conta', currency: 'BRL', period_start: `${month}-01`, period_end: `${month}-01`, observed_amount, verification_status: 'verified' });
  h.state.fees = [fee(h.PROVIDER_A, '5.00'), fee(h.PROVIDER_B, '90.00')];
  const all = await call({ legal_entity_id: h.ENT });
  assert.equal(all.currencies[0].cost_total, '710.00');
  const out = await call({ legal_entity_id: h.ENT, provider_id: h.PROVIDER_A.toUpperCase() });
  assert.deepEqual([out.currencies[0].entries, out.currencies[0].cost_total, out.currencies[0].by_institution.length], [1, '10.00', 1]);
  assert.equal(out.fees.by_currency[0].total, '5.00');
  assert.ok(!JSON.stringify([out.operations, out.coverage, out.plan]).includes(other.id));
  assert.equal(out.group_level.payments[0].cost_total, '31.00');
  assert.equal((await call({ legal_entity_id: h.ENT, provider_id: h.PROVIDER_B })).group_level, null);
  await assert.rejects(call({ provider_id: 'nada' }), (e) => e.status === 400);
});

test('parcelas vencidas de várias operações: lê a organização, devolve só lançamentos que valem e falha inteira quando falta uma fonte', async () => {
  const open = async () => {
    const req = Object.assign(Readable.from([]), { method: 'GET', url: `/api/finance/facility-payments/open?organization_id=${h.ORG}`, headers: {} });
    const res = { setHeader() {}, end(value) { this.payload = JSON.parse(value); } };
    await handleFinance(req, res, 'facility-payments/open', h.deps);
    return res.payload;
  };
  const F = h.state.facilities[0].id, before = `${new Date(Date.parse(`${month}-01T00:00:00Z`) - 86400000).toISOString().slice(0, 7)}`;
  const due = (on) => ({ facility_id: F, legal_entity_id: h.ENT, schedule_version: 1, due_on: on, principal_amount: '100.00', recorded_at: '2026-01-01T00:00:00Z' });
  h.state.repayments = [due(`${before}-10`), due(`${month}-01`)];
  h.state.payments = [payment(), payment({ id: '00000000-0000-4000-8000-0000000000f2', competence: `${before}-01`, paid_on: `${before}-10`, verification_status: 'rejected' })];
  const out = await open();
  assert.deepEqual(out.installments, [{ facility_id: F, month: before, principal: '100.00', due_on: `${before}-10` }]);
  assert.deepEqual(out.payments.map((row) => [row.facility_id, row.competence, row.interest_amount]), [[F, `${month}-01`, '10.00']]);
  assert.equal(h.state.writes, 0);
  for (const table of ['fin_facilities', 'fin_facility_payments', 'fin_facility_repayments']) { h.state.failTable = table; await assert.rejects(open(), undefined, table); }
});

test('o que espera a conferência de quem lê: só o que outra pessoa lançou, por fonte; cronograma que falha é dito', async () => {
  const waiting = async () => {
    const req = Object.assign(Readable.from([]), { method: 'GET', url: `/api/finance/facility-payments/unverified?organization_id=${h.ORG}`, headers: {} });
    const res = { setHeader() {}, end(value) { this.payload = JSON.parse(value); } };
    await handleFinance(req, res, 'facility-payments/unverified', h.deps);
    return res.payload;
  };
  h.state.payments = [];
  assert.deepEqual((await waiting()).groups, []);
  const F = h.state.facilities[0].id, viewer = (await h.deps.requireUser()).user.id;
  const open = { verification_status: 'unverified', source_type: 'bank_statement', source_reference: 'Extrato', evidence_reference: 'Pasta', recorded_by: '00000000-0000-4000-8000-0000000000aa' };
  h.state.payments = [payment(open), payment({ ...open, id: '00000000-0000-4000-8000-0000000000f2', recorded_by: viewer, principal_amount: '30.00' })];
  h.state.repayments = [{ facility_id: F, legal_entity_id: h.ENT, schedule_version: 1, due_on: `${month}-01`, principal_amount: '130.00', recorded_at: '2026-01-01T00:00:00Z' }];
  const out = await waiting();
  assert.deepEqual(out.groups.map((group) => [group.reference, group.rows.map((row) => [row.facility_id, row.total, row.notes.map((note) => note.text)])]), [['Extrato', [[F, '110.00', ['Principal do mês igual ao cronograma.']]]]]);
  assert.deepEqual([out.own, out.schedule_read, h.state.writes], [[{ facility_id: F }], true, 0]);
  h.state.failTable = 'fin_facility_repayments';
  const partial = await waiting();
  assert.deepEqual([partial.schedule_read, partial.groups[0].rows[0].notes], [false, []]);
  h.state.failTable = 'fin_facility_payments';
  await assert.rejects(waiting());
});

test('o que falta lançar e conferir, em contagem por operação; cada leitura falha sozinha', async () => {
  const pending = async () => {
    const req = Object.assign(Readable.from([]), { method: 'GET', url: `/api/finance/facility-payments/pending?organization_id=${h.ORG}`, headers: {} });
    const res = { setHeader() {}, end(value) { this.payload = JSON.parse(value); } };
    await handleFinance(req, res, 'facility-payments/pending', h.deps);
    return res.payload;
  };
  const [first] = h.state.facilities, F = first.id, before = new Date(Date.parse(`${month}-01T00:00:00Z`) - 86400000).toISOString().slice(0, 7);
  h.state.repayments = [before, month].map((at) => ({ facility_id: F, legal_entity_id: h.ENT, schedule_version: 1, due_on: `${at}-01`, principal_amount: '100.00', recorded_at: '2026-01-01T00:00:00Z' }));
  h.state.payments = [payment({ verification_status: 'unverified', source_type: 'bank_statement', source_reference: 'Extrato', evidence_reference: 'Pasta', recorded_by: '00000000-0000-4000-8000-0000000000aa' })];
  const own = { facility_id: F, operation: first.name, legal_entity_id: first.legal_entity_id ?? null, count: 1 };
  const { missing, review } = await pending();
  assert.deepEqual([missing, review], [[{ ...own, since: `${before}-01` }], [own]]);
  assert.equal(h.state.writes, 0);
  h.state.failTable = 'fin_facility_repayments';
  const partial = await pending();
  assert.deepEqual([partial.missing, partial.review], [null, [own]]);
});

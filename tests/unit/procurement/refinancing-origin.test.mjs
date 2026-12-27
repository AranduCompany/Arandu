import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { draftFill, negotiationInCourse, refinancingContract } from '../../../finance/src/views/refinancing-intake.js';

process.env.SUPABASE_URL = 'https://fixture.example.invalid';
process.env.SUPABASE_ANON_KEY = 'fixture-public';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
const { handleFinance } = await import('../../../lib/api/domains/finance.mjs');

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [ORG, FACILITY, CONTRACT, RFQ, ENTITY] = [1, 2, 3, 4, 5].map(id);
const DEMAND = { amount: 6200000, purpose: 'refinanciamento', term_months: 36 };

async function create(body = {}, { facility = {}, contract = {}, rfq = {} } = {}) {
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    const u = new URL(url), path = u.pathname.split('/').at(-1);
    const input = options.body ? JSON.parse(options.body) : null;
    calls.push({ path, input, auth: options.headers?.Authorization });
    if (path === 'fin_organizations') return Response.json([{ id: ORG, kind: 'BUYER' }]);
    if (path === 'fin_facilities') return Response.json(facility ? [{ id: FACILITY, contract_id: CONTRACT, status: 'active', ...facility }] : []);
    if (path === 'fin_contracts') return Response.json([{ id: CONTRACT, product: 'credit', status: 'active', legal_entity_id: ENTITY, ...contract }]);
    if (path === 'fin_start_contract_rfq') return Response.json(RFQ);
    if (path === 'fin_rfqs') return Response.json([{ id: RFQ, title: 'Renovação: Capital de giro', status: 'draft', revision: 1, demand: { amount: 9000000 }, ...rfq }]);
    if (path === 'fin_revise_rfq') return Response.json(2);
    return Response.json([]);
  };
  const req = Object.assign(Readable.from([JSON.stringify({ organization_id: ORG, product: 'credit', title: 'Refinanciamento: crédito', demand: DEMAND, origin_facility_id: FACILITY, ...body })]), { method: 'POST', url: '/api/finance/rfqs', headers: {} });
  const res = { setHeader() {}, end(raw) { this.payload = JSON.parse(raw); } };
  try { await handleFinance(req, res, 'rfqs', { requireUser: async () => ({ user: { id: id(9) }, accessToken: 'caller-jwt', headers: {} }), enforceRateLimit: async () => {} }); } catch (error) { return { error, calls }; }
  return { status: res.statusCode, payload: res.payload, calls };
}
const wrote = (calls) => calls.map((call) => call.path).filter((path) => ['fin_start_contract_rfq', 'fin_revise_rfq', 'fin_create_rfq', 'fin_create_rfq_in_entity', 'fin_create_rfq_from_passport'].includes(path));

test('operação com contrato: a solicitação nasce do contrato e recebe o que a pessoa escreveu', async () => {
  const { status, payload, calls } = await create({ legal_entity_id: ENTITY });
  assert.equal(status, 201);
  assert.deepEqual([payload.id, payload.in_progress, payload.replayed], [RFQ, false, false]);
  assert.deepEqual(wrote(calls), ['fin_start_contract_rfq', 'fin_revise_rfq']);
  const revise = calls.find((call) => call.path === 'fin_revise_rfq').input;
  assert.deepEqual([revise.p_rfq, revise.p_expected, revise.p_title, revise.p_demand.amount], [RFQ, 1, 'Refinanciamento: crédito', 6200000]);
  for (const call of calls.filter((row) => row.path.startsWith('fin_') && row.auth)) assert.equal(call.auth, 'Bearer caller-jwt');
});

test('renegociação já em curso não é sobrescrita; reenvio do mesmo conteúdo devolve a mesma', async () => {
  for (const rfq of [{ status: 'collecting' }, { revision: 3 }]) {
    const { payload, calls } = await create({}, { rfq });
    assert.deepEqual([payload.id, payload.in_progress], [RFQ, true]);
    assert.deepEqual(wrote(calls), ['fin_start_contract_rfq']);
  }
  const again = await create({}, { rfq: { revision: 2, title: 'Refinanciamento: crédito', demand: { term_months: 36, amount: 6200000, purpose: 'refinanciamento' } } });
  assert.deepEqual([again.status, again.payload.replayed, again.payload.in_progress], [200, true, false]);
  assert.deepEqual(wrote(again.calls), ['fin_start_contract_rfq']);
});

test('sem contrato vigente, operação de fora ou empresa diferente: nada é criado', async () => {
  const cases = [[{}, { facility: { contract_id: null } }, 409], [{}, { contract: { status: 'terminated' } }, 409], [{}, { contract: { product: 'acquiring' } }, 409], [{}, { facility: null }, 404], [{}, { facility: { status: 'settled' } }, 404],
    [{ legal_entity_id: id(8) }, {}, 400], [{ origin_facility_id: 'x' }, {}, 400]];
  for (const [body, state, status] of cases) {
    const { error, calls } = await create(body, state);
    assert.equal(error?.status, status, JSON.stringify([body, state]));
    assert.deepEqual(wrote(calls), []);
  }
});

test('a tela só promete a ligação quando ela existe', () => {
  const contracts = [{ id: CONTRACT, product: 'credit', status: 'active' }];
  assert.equal(refinancingContract({ contract_id: CONTRACT }, contracts)?.id, CONTRACT);
  assert.equal(refinancingContract({ contract_id: null }, contracts), null);
  assert.equal(refinancingContract({ contract_id: CONTRACT }, [{ ...contracts[0], status: 'expired' }]), null);
  assert.equal(negotiationInCourse([{ rfq: { id: 'a', status: 'draft', revision: 1 } }, { rfq: { id: 'b', status: 'cancelled', revision: 4 } }]), null);
  assert.equal(negotiationInCourse([{ rfq: { id: 'a', status: 'draft', revision: 2 } }]).id, 'a');
  assert.equal(negotiationInCourse([{ rfq: { id: 'c', status: 'contracted' } }, { rfq: { id: 'b', status: 'collecting' } }]).id, 'b');
});

// ------------------------------------------------------------ rascunho de renovação aberto pelo contrato (ARA-51)
const draft = { status: 'draft', product: 'credit', revision: 1, title: 'Renovação: CCB Banco Atual', demand: {} };
const operation = { facility: { id: FACILITY, name: 'Capital de giro', kind: 'term_loan', currency: 'BRL', status: 'active' }, outstanding: 6150000, last: { as_of: '2026-12-15' }, active: true };

test('rascunho sem demanda recebe a oferta do saldo registrado, sem prazo presumido nem nome da instituição', () => {
  const fill = draftFill(draft, [operation]);
  assert.deepEqual([fill.demand.amount, fill.demand.purpose, 'term_months' in fill.demand], [6150000, 'refinanciamento', false]);
  assert.doesNotMatch(`${fill.title} ${fill.description}`, /Banco Atual|Capital de giro/);
});

test('sem uma operação só com saldo em reais não há oferta, e título escrito pela pessoa não muda', () => {
  assert.equal(draftFill(draft, []), null);
  assert.equal(draftFill(draft, [operation, operation]), null, 'duas operações no contrato: a escolha é da pessoa');
  assert.equal(draftFill(draft, [{ ...operation, facility: { ...operation.facility, currency: 'USD' } }]), null);
  assert.equal(draftFill(draft, [{ ...operation, outstanding: null, last: null }]), null, 'saldo ausente não vira zero');
  for (const change of [{ status: 'open' }, { product: 'fx' }]) assert.equal(draftFill({ ...draft, ...change }, [operation]), null);
  for (const change of [{ title: 'Giro 2027' }, { revision: 2 }]) assert.equal(draftFill({ ...draft, ...change }, [operation]).title, null);
});

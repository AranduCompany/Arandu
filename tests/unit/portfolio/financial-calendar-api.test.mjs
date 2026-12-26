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
  for (const table of ['fin_obligation_monitor', 'fin_contracts?', 'fin_rfqs', 'fin_tasks']) assert.ok(h.state.sent.some((e) => e.url.includes(`/${table}`) && decodeURIComponent(e.url).includes(['fin_obligation_monitor', 'fin_contracts?'].includes(table) ? `or=(legal_entity_id.eq.${h.ENT},legal_entity_id.is.null)` : `legal_entity_id=eq.${h.ENT}`)), table);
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

test('garantia e contrato sem empresa entram no calendário da empresa; a dívida do grupo vira aviso e fica fora dos totais', async () => {
  const alone = await call({ legal_entity_id: h.ENT });
  assert.equal(alone.group_level, null);
  h.state.contracts = [{ id: h.CONTRACT, title: 'Contrato-quadro', status: 'active', ends_on: soon(80), renewal_notice_days: 30, legal_entity_id: null }];
  h.state.guarantees = [{ id: '00000000-0000-4000-8000-0000000000b9', description: 'Fiança do grupo', status: 'active', ends_on: soon(40), legal_entity_id: null }];
  const id = '00000000-0000-4000-8000-0000000000f8';
  h.state.facilities.push({ ...h.state.facilities[2], id, name: 'Debênture da controladora', legal_entity_id: null, maturity_on: soon(60) });
  h.state.balances.push({ facility_id: id, organization_id: h.ORG, as_of: h.TODAY, recorded_at: `${h.TODAY}T00:00:01Z`, outstanding_amount: '6000000.00' });
  const out = await call({ legal_entity_id: h.ENT });
  assert.deepEqual(out.items.filter((i) => i.entity === 'Nível de grupo').map((i) => [i.kind, i.title]), [['guarantee', 'Fiança do grupo'], ['notice', 'Contrato-quadro'], ['contract_end', 'Contrato-quadro']]);
  assert.deepEqual(out.group_level, { operations: 1, without_balance: 0, totals: [{ currency: 'BRL', outstanding: '6000000.00' }] });
  assert.ok(!out.items.some((i) => i.title === 'Debênture da controladora'));
  // No grupo a operação já está nas parcelas: não há aviso.
  assert.equal((await call()).group_level, null);
});

test('empresa com unidades: o prazo da unidade entra com o nome dela; a dívida da unidade vira aviso e fica fora das parcelas', async () => {
  const unit = '00000000-0000-4000-8000-0000000000e8', debt = h.state.facilities[2];
  h.state.entities.push({ id: unit, legal_name: 'Filial Campinas', short_name: 'Campinas', kind: 'business_unit', parent_id: h.ENT });
  Object.assign(debt, { legal_entity_id: unit, maturity_on: soon(60) });
  h.state.contracts = [{ id: h.CONTRACT, title: 'Convênio da filial', status: 'active', ends_on: soon(80), renewal_notice_days: 30, legal_entity_id: unit }];
  h.state.guarantees = [{ id: '00000000-0000-4000-8000-0000000000b9', description: 'Aval da filial', status: 'active', ends_on: soon(40), facility_id: debt.id, facility: { legal_entity_id: unit }, legal_entity_id: unit }];
  h.state.periods = [period({ legal_entity_id: unit, title: 'Balancete da filial' })];
  const out = await call({ legal_entity_id: h.ENT });
  assert.deepEqual(out.items.filter((i) => i.entity === 'Empresa Sintética › Campinas').map((i) => [i.kind, i.title]).sort(), [['contract_end', 'Convênio da filial'], ['covenant', 'Balancete da filial'], ['guarantee', 'Aval da filial'], ['notice', 'Convênio da filial']]);
  assert.deepEqual([out.unit_level.operations, out.unit_level.units.map((row) => row.name)], [1, ['Campinas']]);
  assert.ok(!out.items.some((i) => i.title === debt.name), 'a parcela da unidade não entra nos totais da empresa');
  // Lida sozinha, a unidade mostra a parcela e não repete o aviso.
  const own = await call({ legal_entity_id: unit });
  assert.ok(own.items.some((i) => i.title === debt.name));
  assert.equal(own.unit_level, null);
});

test('fim de garantia aparece na empresa da dívida coberta, e não em quem ficou só com o registro', async () => {
  const mine = h.state.facilities.find((row) => row.legal_entity_id === h.ENT), away = '00000000-0000-4000-8000-0000000000f9';
  h.state.facilities.push({ ...mine, id: away, legal_entity_id: '00000000-0000-4000-8000-0000000000e9' });
  const row = (n, more) => ({ id: `00000000-0000-4000-8000-0000000000b${n}`, status: 'active', ends_on: soon(40), contract_id: null, ...more });
  h.state.guarantees = [row(1, { description: 'Cessão de duplicatas', legal_entity_id: null, facility_id: mine.id }), row(2, { description: 'Aval da outra', legal_entity_id: h.ENT, facility_id: away }), row(3, { description: 'Fiança do grupo', legal_entity_id: null, facility_id: null })];
  const out = await call({ legal_entity_id: h.ENT });
  assert.deepEqual(out.items.filter((i) => i.kind === 'guarantee').map((i) => [i.title, i.entity === 'Nível de grupo']).sort(), [['Cessão de duplicatas', false], ['Fiança do grupo', true]]);
});

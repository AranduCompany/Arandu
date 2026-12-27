import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// GET /api/finance/data-quality (ARA-51): escopo, só leitura e fontes independentes. Rede simulada; RLS está testada no banco.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const originalFetch = globalThis.fetch;
beforeEach(() => { h.reset(); h.installFetch(); });
test.after(() => { globalThis.fetch = originalFetch; });

async function call(params = {}, method = 'GET') {
  const req = Object.assign(Readable.from([]), { method, url: `/api/finance/data-quality?${new URLSearchParams({ organization_id: h.ORG, ...params })}`, headers: {} });
  const res = { setHeader() {}, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, 'data-quality', h.deps);
  return res.payload;
}
const urls = (table) => h.state.sent.filter((e) => e.url.includes(`/${table}?`)).map((e) => decodeURIComponent(e.url));

test('grupo: conta as operações ativas, só lê e inclui os documentos', async () => {
  const out = await call();
  assert.deepEqual([out.scope, out.as_of, out.dimensions.length], ['group', h.TODAY, 7]);
  assert.equal(out.operations_total, h.state.facilities.filter((row) => row.status === 'active').length);
  assert.ok(out.outside.some((group) => group.key === 'documents'));
  assert.equal(h.state.writes, 0);
});

test('entidade: toda leitura leva organização e entidade; documentos ficam fora do recorte', async () => {
  const out = await call({ legal_entity_id: h.ENT });
  assert.equal(out.scope, 'entity');
  assert.equal(out.outside.some((group) => group.key === 'documents'), false);
  assert.equal(urls('fin_extraction_facts').length, 0);
  assert.ok(urls('fin_guarantees').length && urls('fin_guarantees').every((url) => url.includes(`organization_id=eq.${h.ORG}`)));
  for (const table of ['fin_obligation_monitor', 'fin_facility_payments']) assert.ok(urls(table).length && urls(table).every((url) => url.includes(`organization_id=eq.${h.ORG}`) && url.includes(table === 'fin_obligation_monitor' ? `or=(legal_entity_id.eq.${h.ENT},legal_entity_id.is.null)` : `facility_id=in.(${h.state.facilities.map((f) => f.id).join(',')})`)), table);
});

test('fonte que falha volta como não lida, sem derrubar as outras; a base que falha derruba', async () => {
  h.state.failTable = 'fin_guarantees';
  assert.deepEqual((await call()).outside.filter((group) => !group.read).map((group) => group.key), ['guarantees']);
  h.state.failTable = 'fin_facility_payments';
  const out = await call();
  assert.ok(out.operations.every((o) => o.cells.payments.state === 'unread' && !o.ready));
  h.state.failTable = 'fin_legal_entities';
  await assert.rejects(call());
});

test('corte passado, método e entidade alheia são recusados', async () => {
  await assert.rejects(call({ as_of: '2026-01-01' }), (e) => e.status === 400);
  await assert.rejects(call({}, 'POST'), (e) => e.status === 405);
  await assert.rejects(call({ legal_entity_id: '00000000-0000-4000-8000-0000000000aa' }), (e) => e.status === 404);
});

test('covenant do nível do grupo conta na empresa escolhida, com a origem no título; na visão do grupo o título fica como está', async () => {
  h.state.periods = [{ id: '00000000-0000-4000-8000-0000000000c1', obligation_id: '00000000-0000-4000-8000-0000000000c2', title: 'Alavancagem', kind: 'financial_covenant', legal_entity_id: null,
    due_on: h.TODAY, period_start: '2026-01-01', period_end: '2026-03-31', cancellation_reason: null, facts: { status: 'awaiting_data', has_data: false } }];
  const titles = (out) => out.outside.find((group) => group.key === 'covenants').items.map((item) => item.title);
  assert.deepEqual(titles(await call({ legal_entity_id: h.ENT })), ['Alavancagem (nível do grupo)']);
  assert.deepEqual(titles(await call()), ['Alavancagem']);
});

test('empresa: a leitura traz o aviso da dívida no nível do grupo; na visão do grupo a operação aparece sem empresa e o aviso não existe', async () => {
  h.state.facilities = h.state.facilities.map((row, index) => (index ? row : { ...row, legal_entity_id: null }));
  const own = await call({ legal_entity_id: h.ENT }), group = await call();
  assert.equal(own.group_level.operations, 1);
  assert.equal(own.operations.some((o) => !o.legal_entity_id), false);
  assert.equal(group.group_level, null);
  assert.equal(group.operations.filter((o) => !o.legal_entity_id).length, 1);
});

test('garantia é da empresa da dívida que ela cobre: a operação mudou de empresa, e o registro ficou para trás', async () => {
  const mine = h.state.facilities.find((row) => row.legal_entity_id === h.ENT);
  h.state.facilities.push({ ...mine, id: '00000000-0000-4000-8000-0000000000f9', legal_entity_id: null });
  const row = (id, more) => ({ id, description: id, status: 'active', committed_amount: '10.00', ends_on: '2099-01-01', legal_entity_id: h.ENT, contract_id: null, ...more });
  h.state.guarantees = [row('ficou no grupo', { legal_entity_id: null, facility_id: mine.id }), row('em dia', { facility_id: mine.id }), row('cobre dívida do grupo', { facility_id: '00000000-0000-4000-8000-0000000000f9' })];
  const items = async (params) => (await call(params)).outside.find((group) => group.key === 'guarantees');
  const entity = await items({ legal_entity_id: h.ENT });
  assert.equal(entity.total, 2, 'a garantia que cobre dívida de outro lugar não conta aqui');
  assert.deepEqual(entity.items.map((item) => [item.title, item.action]), [['ficou no grupo', 'Corrigir a empresa']]);
  assert.match(entity.items[0].text, /^Está no nível do grupo, e a dívida que ela cobre é de uma empresa\. Quem só acessa a empresa da dívida pode não ver esta garantia\.$/);
  assert.deepEqual((await items({})).items.map((item) => item.title), ['ficou no grupo', 'cobre dívida do grupo']);
});

import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// GET /api/finance/record-agreement (ARA-34): escopo, só leitura, documentos como fonte à parte e tarefa já aberta. Rede simulada; RLS está testada no banco.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const originalFetch = globalThis.fetch;
const DOC = '00000000-0000-4000-8000-0000000000d1', READING = '00000000-0000-4000-8000-0000000000d2';
beforeEach(() => {
  h.reset(); h.installFetch();
  h.state.contracts = [{ id: h.CONTRACT, title: 'Cédula Alfa', currency: 'BRL', starts_on: '2026-01-01', ends_on: '2027-06-30', renewal_notice_days: 60 }];
  h.state.documents = [{ id: DOC, title: 'Cédula assinada', entity_id: h.CONTRACT }];
  h.state.extractions = [{ id: READING, document_id: DOC, document_version: 1, schema_key: 'contract_terms', created_at: '2026-10-01T10:00:00Z' }];
  h.state.facts = [{ extraction_id: READING, document_id: DOC, field_key: 'spread_pct_year', status: 'confirmed', value_state: 'present', normalized_value: 1.5, unit: 'percent', currency: null, page: 2 }];
});
test.after(() => { globalThis.fetch = originalFetch; });

async function call(params = {}, method = 'GET') {
  const req = Object.assign(Readable.from([]), { method, url: `/api/finance/record-agreement?${new URLSearchParams({ organization_id: h.ORG, ...params })}`, headers: {} });
  const res = { setHeader() {}, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, 'record-agreement', h.deps);
  return res.payload;
}
const urls = (table) => h.state.sent.filter((e) => e.url.includes(`/${table}?`)).map((e) => decodeURIComponent(e.url));

test('documento confirmado diferente do contrato e do cadastro aparece com a origem, sem gravar nada', async () => {
  const out = await call();
  const spread = out.items.find((i) => i.field === 'spread');
  assert.deepEqual([spread.state, spread.contract, spread.difference.points, spread.difference.annual_effect], ['conflict', 'Cédula Alfa', '0.5000', '12500.00']);
  assert.deepEqual(spread.sources.map((s) => [s.source, s.value, s.page ?? s.version ?? null]), [['registry', '2.0000', null], ['contract', '2.0000', 1], ['document', '1.5000', 2]]);
  assert.equal(spread.task, null);
  assert.equal(h.state.writes, 0);
});

test('entidade: contrato do nível de grupo entra pela operação que o usa; a organização vai em toda leitura', async () => {
  await call({ legal_entity_id: h.ENT });
  const [contracts] = urls('fin_contracts').filter((url) => url.includes('renewal_notice_days'));
  assert.match(contracts, new RegExp(`or=\\(legal_entity_id\\.eq\\.${h.ENT},id\\.in\\.\\([^)]*${h.CONTRACT}`));
  for (const table of ['fin_contracts', 'fin_document_extractions', 'fin_extraction_facts', 'fin_tasks']) assert.ok(urls(table).every((url) => url.includes(`organization_id=eq.${h.ORG}`)), table);
  assert.ok(urls('fin_private_documents').every((url) => url.includes(`buyer_organization_id=eq.${h.ORG}`) && url.includes('entity_type=eq.contract') && url.includes('removed_at=is.null')));
});

test('contrato com outra instituição diverge pelo nome; nome que não foi lido não derruba a comparação', async () => {
  h.state.contracts[0].provider_id = h.PROVIDER_B;
  const found = (out) => out.items.find((i) => i.field === 'institution');
  assert.deepEqual(found(await call()).sources.map((s) => [s.source, s.name]), [['registry', 'Banco Sintético Alfa'], ['contract', 'Banco Sintético Beta']]);
  h.reset(); h.installFetch(); h.state.contracts = [{ id: h.CONTRACT, title: 'Cédula Alfa', provider_id: h.PROVIDER_A, currency: 'BRL', starts_on: '2026-01-01', ends_on: '2027-06-30' }]; h.state.failTable = 'fin_providers';
  const agreed = await call();
  assert.equal(found(agreed), undefined);
  assert.equal(agreed.links.find((l) => l.facility_id === h.FAC_CDI).agreed.includes('institution'), true);
});

test('um contrato só: contrato, operação e documento são pedidos por ele', async () => {
  await call({ contract_id: h.CONTRACT });
  assert.ok(urls('fin_contracts').some((url) => url.includes(`&id=eq.${h.CONTRACT}`)));
  assert.ok(urls('fin_private_documents').every((url) => url.includes(`entity_id=eq.${h.CONTRACT}`)));
  await assert.rejects(call({ contract_id: 'x' }));
});

test('documentos que falham não derrubam contrato × cadastro e não viram "sem documento"', async () => {
  h.state.facilities[0].spread_pct_year = '2.5000';
  h.state.failTable = 'fin_extraction_facts';
  const out = await call();
  assert.deepEqual([out.documents_read, out.without_document], [false, []]);
  assert.deepEqual(out.items.map((i) => [i.field, i.state, i.blocks_scenarios]), [['spread', 'conflict', true]]);
  h.state.failTable = 'fin_contract_versions';
  await assert.rejects(call());
});

test('conferência já pedida é reconhecida pelo contrato e pelo título; falha nas tarefas não esconde a divergência', async () => {
  h.state.tasks = [{ id: h.MISSION, title: 'Conferir spread no documento: Cédula Alfa', related_id: h.CONTRACT, due_on: '2026-12-30', assignee_id: null }];
  assert.equal((await call()).items[0].task.id, h.MISSION);
  h.state.tasks[0].related_id = h.CONTRACT2;
  assert.equal((await call()).items[0].task, null);
  assert.equal((await call()).tasks_read, true);
  h.state.failTable = 'fin_tasks';
  const unread = await call();
  assert.deepEqual([unread.items.length, unread.tasks_read], [1, false]);
});

test('corte passado, método e entidade alheia são recusados', async () => {
  await assert.rejects(call({ as_of: '2026-10-01' }), { code: 'invalid_as_of' });
  await assert.rejects(call({}, 'POST'), { code: 'method_not_allowed' });
  await assert.rejects(call({ legal_entity_id: '00000000-0000-4000-8000-00000000ffff' }), { code: 'entity_not_found' });
});

test('operação de nível de grupo sai sem entidade, nunca com um identificador que a tela leria como falta de acesso', async () => {
  h.state.facilities.find((f) => f.id === h.FAC_CDI).legal_entity_id = null;
  h.state.contracts[0].legal_entity_id = null;
  const own = (await call()).items.filter((i) => i.field === 'spread');
  assert.deepEqual(own.map((i) => i.legal_entity_id), [null]);
});

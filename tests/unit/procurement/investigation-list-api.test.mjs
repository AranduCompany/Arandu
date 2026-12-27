import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// Lista de investigações com o passo de cada uma. Rede simulada: confere o que é lido, não o banco.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
const originalFetch = globalThis.fetch;
test.after(() => { globalThis.fetch = originalFetch; });

const ID = (n) => `00000000-0000-4000-8000-0000000003a${n}`;
const row = (n, state = 'open') => ({ id: ID(n), title: `Leitura ${n}`, objective_kind: 'costs', state, as_of: '2026-12-24', version: 1, premises_version: 1, supersedes_id: null, updated_at: '2026-12-24T10:00:00Z' });
const plan = (n) => ({ investigation_id: ID(n), seq: 1, tool: 'plan_investigation', args: { goal: 'costs' }, as_of: '2026-12-24', premises_version: 1, status: 'ok', coverage: 'complete', coverage_gaps: [], executed_at: '2026-12-24T10:00:00Z',
  planned: [{ n: 1, tool: 'get_financial_costs', ready: true, status: 'available' }] });
let tables, read;
beforeEach(() => {
  h.reset(); h.installFetch();
  const base = globalThis.fetch;
  tables = { fin_economic_investigations: [row(1), row(2, 'consolidated')], fin_economic_investigation_steps: [plan(1)], fin_economic_missions: [] };
  read = [];
  globalThis.fetch = async (url, init) => {
    const name = /\/rest\/v1\/([a-z_]+)\?/.exec(String(url))?.[1];
    read.push(String(url));
    if (!Object.hasOwn(tables, name)) return base(url, init);
    return tables[name] === null ? new Response('erro', { status: 500 }) : new Response(JSON.stringify(tables[name]), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
});
async function list(params = {}) {
  const url = `/api/finance/economic-investigations?${new URLSearchParams({ organization_id: h.ORG, legal_entity_id: h.ENT, ...params })}`;
  const req = Object.assign(Readable.from([]), { method: 'GET', url, headers: {} });
  const res = { setHeader() {}, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, 'economic-investigations', h.deps);
  return res.payload.investigations;
}
const reads = (table) => read.filter((url) => url.includes(`/${table}?`));

test('quem só precisa da lista não paga a leitura do passo', async () => {
  const rows = await list();
  assert.equal(Object.hasOwn(rows[0], 'progress'), false);
  assert.equal(reads('fin_economic_investigation_steps').length, 0);
});

test('com o passo: uma leitura por tabela, na entidade pedida e sem trazer o resultado das etapas', async () => {
  const rows = await list({ include: 'progress' });
  assert.equal(rows[0].progress.title, '1 análise pronta para executar');
  assert.equal(rows[1].progress.group, 'closed');
  const [steps, ...more] = reads('fin_economic_investigation_steps');
  assert.equal(more.length, 0);
  assert.match(steps, new RegExp(`organization_id=eq.${h.ORG}&legal_entity_id=eq.${h.ENT}&investigation_id=in`));
  assert.doesNotMatch(decodeURIComponent(steps), /select=[^&]*\bresult(,|&)/);
  assert.equal(h.state.writes, 0);
});

test('etapas não lidas ou cortadas pelo teto: a lista continua, sem inventar o passo', async () => {
  tables.fin_economic_investigation_steps = null;
  assert.deepEqual((await list({ include: 'progress' })).map((r) => r.progress), [null, null]);
  tables.fin_economic_investigation_steps = Array.from({ length: 1001 }, (_, i) => ({ ...plan(1), seq: i + 1 }));
  assert.equal((await list({ include: 'progress' }))[0].progress, null);
});

test('missões não lidas não viram investigação sem missão nem travam a lista', async () => {
  tables.fin_economic_missions = null;
  const [first] = await list({ include: 'progress' });
  assert.equal(first.progress.mission, null);
  assert.equal(first.progress.group, 'act');
  tables.fin_economic_missions = [{ id: ID(9), legal_entity_id: h.ENT, state: 'proposed', proposed_at: '2026-12-24T11:00:00Z', investigation_id: ID(1) }];
  assert.equal((await list({ include: 'progress' }))[0].progress.group, 'mission');
});

test('duas iguais: a anterior aponta para a mais recente, as premissas conferem no servidor e não vão para a tela', async () => {
  const same = (n, more = {}) => ({ ...row(n), title: 'Custos · corte em 24/12/2026', premises: {}, ...more });
  const late = { executed_at: '2026-12-24T10:00:00Z', tool: 'get_financial_costs', seq: 2, planned: undefined };
  tables.fin_economic_investigations = [same(1), same(2, { title: 'Custos · corte em 25/12/2026', as_of: '2026-12-25' }), same(3, { premises: { cdi_pct: 14 } })];
  tables.fin_economic_investigation_steps = [1, 2, 3].flatMap((n) => [plan(n), { ...plan(n), ...late }]);
  tables.fin_contract_versions = [{ recorded_at: '2026-12-26T10:00:00Z' }];
  const rows = await list({ include: 'progress' });
  assert.match(reads('fin_economic_investigations')[0], /,premises&/);
  assert.ok(rows.every((r) => !Object.hasOwn(r, 'premises')));
  assert.deepEqual(rows.map((r) => [r.progress.group, r.progress.newer?.id ?? null]), [['older', ID(2)], ['act', null], ['act', null]]);
});

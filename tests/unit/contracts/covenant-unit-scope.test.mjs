import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import { declaredContext, economicAgentTools } from '../../../lib/api/domains/finance-economic-agent.mjs';
import { covenantPanel } from '../../../lib/finance/covenant-panel.mjs';
import { markGroupLevel } from '../../../lib/api/domains/finance-core.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// Cláusula registrada numa unidade (filial) da empresa: toda leitura da empresa a mostra, diz de qual unidade é e não traz a de outra
// empresa. Sem isso, Covenants, Twin, Qualidade, Instituições, relatório e agente contariam cláusulas diferentes para a mesma empresa.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
const originalFetch = globalThis.fetch;
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const UNIT = '00000000-0000-4000-8000-0000000000e8', OTHER = '00000000-0000-4000-8000-0000000000e9';
const clause = (n, title, legal_entity_id) => ({ id: uid(700 + n), obligation_id: uid(800 + n), title, kind: 'financial_covenant', legal_entity_id, provider_id: h.PROVIDER_A, contract_id: null, owner_id: null, source_clause: null, status: 'active',
  frequency: 'quarterly', due_on: h.TODAY, period_start: '2026-01-01', period_end: '2026-03-31', cancellation_reason: null, facts: { status: 'awaiting_data', has_data: false, metric: 'Dívida líquida / EBITDA', operator: 'le', threshold: '3.5', unit: 'ratio' } });

beforeEach(() => {
  h.reset(); h.installFetch();
  h.state.entities.push({ id: UNIT, legal_name: 'Filial Campinas', short_name: 'Campinas', kind: 'business_unit', parent_id: h.ENT }, { id: OTHER, legal_name: 'Outra empresa', short_name: 'Outra', kind: 'legal_entity', parent_id: null });
  h.state.periods = [clause(1, 'Da empresa', h.ENT), clause(2, 'Da unidade', UNIT), clause(3, 'Do grupo', null), clause(4, 'De outra', OTHER)];
  h.state.obligations = h.state.periods.map((row) => ({ ...row, id: row.obligation_id }));
  h.state.covenants = h.state.periods.map((row) => ({ obligation_id: row.obligation_id, metric: 'Dívida líquida / EBITDA', operator: 'le', threshold: '3.5', unit: 'ratio', currency: null }));
});
test.after(() => { globalThis.fetch = originalFetch; });

async function call(path, params = {}) {
  const [resource] = path.split('/');
  const req = Object.assign(Readable.from([]), { method: 'GET', url: `/api/finance/${path}?${new URLSearchParams({ organization_id: h.ORG, legal_entity_id: h.ENT, ...params })}`, headers: {} });
  const res = { setHeader() {}, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, path === resource ? resource : path, h.deps);
  return res.payload;
}
const tools = () => economicAgentTools({ token: 'user-jwt', organizationId: h.ORG, entityId: h.ENT, entityLabel: 'Empresa Sintética', asOf: h.TODAY, declared: declaredContext(), userTexts: [] });

test('Twin: a cláusula da unidade entra no painel da empresa com o nome da unidade', async () => {
  const { covenants } = await call('economic-twin/structure');
  const entity = (title) => covenants.items.find((item) => item.title === title)?.entity;
  assert.deepEqual(covenants.items.map((item) => item.title).sort(), ['Da empresa', 'Da unidade', 'Do grupo']);
  assert.match(entity('Da unidade'), /Campinas/);
  assert.doesNotMatch(entity('Da empresa'), /Campinas|Nível de grupo/);
  assert.equal(entity('Do grupo'), 'Nível de grupo');
  assert.equal(covenants.counts.total, 3);
});

test('Qualidade e relatório: a pendência da unidade aparece com a origem no título', async () => {
  const quality = await call('data-quality');
  assert.deepEqual(quality.outside.find((group) => group.key === 'covenants').items.map((item) => item.title).sort(), ['Da empresa', 'Da unidade (Campinas)', 'Do grupo (nível do grupo)']);
  const report = JSON.stringify(await call('economic-report', { months: '3' }));
  assert.match(report, /Da unidade \(Campinas\)/);
  assert.doesNotMatch(report, /De outra/);
});

test('Instituições: a contagem inclui a cláusula da unidade e diz quantas são', async () => {
  const { relations } = await call('counterparties');
  const { total, group_level, unit_level } = relations.find((row) => row.provider_id === h.PROVIDER_A).covenants;
  assert.deepEqual([total, group_level, unit_level], [3, 1, 1]);
});

test('agente: situação e registro dos covenants dizem em que unidade a cláusula está', async () => {
  const status = await tools().get_covenant_status.execute({});
  assert.deepEqual(status.data.covenants.map((row) => [row.covenant, row.registered_at]).sort(), [['Da empresa', 'empresa selecionada'], ['Da unidade', 'Campinas'], ['Do grupo', 'nível do grupo']]);
  assert.ok(status.blocks[0].rows.some((row) => row.covenant === 'Da unidade (Campinas)'));
  const registered = await tools().get_covenants.execute({});
  assert.deepEqual(registered.data.covenants.map((row) => [row.title, row.registered_at]).sort(), [['Da empresa', 'empresa selecionada'], ['Da unidade', 'Campinas'], ['Do grupo', 'nível do grupo']]);
});

test('plano do agente: unidade não lida não vira "nenhum covenant registrado"', async () => {
  h.state.obligations = h.state.obligations.filter((row) => row.legal_entity_id === UNIT);
  const plan = async () => {
    const { data } = await tools().plan_investigation.execute({ goal: 'covenants' });
    return data.steps.find((step) => step.tool === 'get_covenants');
  };
  assert.equal((await plan()).ready, true);
  const served = globalThis.fetch;
  globalThis.fetch = (url, init) => (/fin_legal_entities\?.*parent_id=eq/.test(String(url)) ? Promise.resolve(new Response('{"message":"indisponível"}', { status: 503 })) : served(url, init));
  const unread = await plan();
  assert.equal(unread.ready, false);
  assert.equal(unread.note, 'Covenants não lidos agora.');
  // Com as unidades lidas e nenhuma cláusula, aí sim é ausência.
  globalThis.fetch = served;
  h.state.obligations = [];
  assert.equal((await plan()).note, 'Nenhum covenant registrado para a entidade.');
});

test('unidade sem nome disponível não é chamada de nível do grupo', () => {
  const { items } = covenantPanel({ today: h.TODAY, rows: [clause(1, 'Da unidade', UNIT)], entityNames: new Map() });
  assert.equal(items[0].entity, 'Empresa não identificada');
  assert.deepEqual(markGroupLevel([{ title: 'A', legal_entity_id: UNIT }], h.ENT, []), [{ title: 'A', legal_entity_id: UNIT }]);
  assert.equal(markGroupLevel([{ title: 'A', legal_entity_id: UNIT }], null, [{ id: UNIT, name: 'Campinas' }])[0].title, 'A');
});

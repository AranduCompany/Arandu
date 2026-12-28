import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import { declaredContext, economicAgentTools } from '../../../lib/api/domains/finance-economic-agent.mjs';
import { covenantPanel } from '../../../lib/finance/covenant-panel.mjs';
import { clausesNamed, covenantClauses } from '../../../lib/api/domains/finance-agent-proposal-debt.mjs';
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
  const req = Object.assign(Readable.from([]), { method: 'GET', url: `/api/finance/${path}?${new URLSearchParams(Object.entries({ organization_id: h.ORG, legal_entity_id: h.ENT, ...params }).filter(([, value]) => value))}`, headers: {} });
  const res = { setHeader() {}, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, path === resource ? resource : path, h.deps);
  return res.payload;
}
const tools = (entityId = h.ENT, entityLabel = 'Empresa Sintética') => economicAgentTools({ token: 'user-jwt', organizationId: h.ORG, entityId, entityLabel, asOf: h.TODAY, declared: declaredContext(), userTexts: [] });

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

test('relatório executivo: cláusula do grupo fora do limite é dita na empresa e na unidade; no grupo, entra na tabela como as outras', async () => {
  const row = h.state.periods.find((item) => item.title === 'Do grupo');
  Object.assign(row.facts, { status: 'under_review', has_data: true, measured_value: '4.1', factual_result: false });
  const said = async (scope) => {
    const report = await call('economic-report', { ...scope, months: '3' });
    return [report.headline.find((item) => item.section === 'covenants').hint, report.attention.filter((item) => /Do grupo/.test(item.text)).map((item) => item.text)];
  };
  for (const scope of [{}, { legal_entity_id: UNIT }]) assert.deepEqual(await said(scope), ['2 nunca medidas · no nível do grupo: 1 fora do limite', ['Do grupo, no nível do grupo, está fora do limite: 4,1x, com limite ≤ 3,5x.']]);
  const whole = await call('economic-report', { legal_entity_id: null, months: '3' });
  assert.doesNotMatch(whole.headline.find((item) => item.section === 'covenants').hint, /nível do grupo/);
  assert.equal(whole.attention.filter((item) => /Do grupo está fora do limite/.test(item.text)).length, 1);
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
  globalThis.fetch = (url, init) => (/fin_legal_entities\?.*parent_id/.test(String(url)) ? Promise.resolve(new Response('{"message":"indisponível"}', { status: 503 })) : served(url, init));
  const unread = await plan();
  assert.equal(unread.ready, false);
  assert.equal(unread.note, 'Covenants não lidos agora.');
  // Com as unidades lidas e nenhuma cláusula, aí sim é ausência.
  globalThis.fetch = served;
  h.state.obligations = [];
  assert.equal((await plan()).note, 'Nenhum covenant registrado para a entidade.');
});

const simulate = (covenant_title, entityId = h.ENT) => economicAgentTools({ token: 'user-jwt', organizationId: h.ORG, entityId, entityLabel: 'Empresa Sintética', asOf: h.TODAY, declared: declaredContext(),
  userTexts: ['EBITDA de 1000000 e dívida de 2000000, com choque de -10'] }).compare_covenant_ebitda.execute({ covenant_title, form: 'denominator_over_ebitda', ebitda_brl: 1000000, denominator_brl: 2000000, shocks_pct: [-10] });

test('cenário de EBITDA: cláusula da unidade com o mesmo título não atrapalha a da empresa', async () => {
  for (const row of h.state.obligations) if (row.legal_entity_id === UNIT) row.title = 'Da empresa';
  const result = await simulate('Da empresa');
  assert.equal(result.error, undefined);
  assert.equal(result.data.base.status, 'within_threshold');
});

test('cenário de EBITDA: cláusula da unidade é simulada na unidade, e a resposta diz qual', async () => {
  const result = await simulate('Da unidade');
  assert.equal(result.error, 'covenant_not_found');
  assert.match(result.coverage_gaps[0], /registrado na unidade Campinas/);
  assert.deepEqual(result.data.registered_titles, ['Da empresa', 'Do grupo']);
  assert.match((await simulate('Inexistente')).coverage_gaps[0], /não está registrado e ativo/);
});

test('plano do agente: só com cláusula na unidade, a leitura está pronta e a simulação aponta a unidade', async () => {
  h.state.obligations = h.state.obligations.filter((row) => row.legal_entity_id === UNIT);
  const { data } = await tools().plan_investigation.execute({ goal: 'composite' });
  const step = (tool) => data.steps.find((row) => row.tool === tool);
  assert.equal(step('get_covenants').ready, true);
  assert.equal(step('compare_covenant_ebitda').ready, false);
  assert.match(step('compare_covenant_ebitda').note, /unidades desta empresa/);
  // A da empresa não foi lida: não dá para dizer que só as unidades têm.
  const served = globalThis.fetch;
  globalThis.fetch = (url, init) => (/fin_obligations\?.*or=/.test(String(url)) ? Promise.resolve(new Response('{"message":"indisponível"}', { status: 503 })) : served(url, init));
  const unread = (await tools().plan_investigation.execute({ goal: 'composite' })).data.steps;
  globalThis.fetch = served;
  assert.equal(unread.find((row) => row.tool === 'compare_covenant_ebitda').note, 'Covenants não lidos agora.');
  assert.equal(unread.find((row) => row.tool === 'get_covenants').ready, true);
});

test('unidade sem nome disponível não é chamada de nível do grupo', () => {
  const { items } = covenantPanel({ today: h.TODAY, rows: [clause(1, 'Da unidade', UNIT)], entityNames: new Map() });
  assert.equal(items[0].entity, 'Empresa não identificada');
  assert.deepEqual(markGroupLevel([{ title: 'A', legal_entity_id: UNIT }], h.ENT, []), [{ title: 'A', legal_entity_id: UNIT }]);
  assert.equal(markGroupLevel([{ title: 'A', legal_entity_id: UNIT }], null, [{ id: UNIT, name: 'Campinas' }])[0].title, 'A');
});

// O caminho de volta: a filial é a mesma pessoa jurídica. A cláusula da empresa vale para ela, e a dívida dela entra no índice da empresa.
const inUnit = { legal_entity_id: UNIT };
const NAME = 'Empresa Sintética';

test('na unidade, toda leitura mostra a cláusula da empresa com o nome dela, e nunca a de outra', async () => {
  h.state.entities.find((row) => row.id === h.ENT).short_name = NAME;
  const { covenants } = await call('economic-twin/structure', inUnit);
  assert.deepEqual(covenants.items.map((item) => [item.title, item.entity]).sort(), [['Da empresa', NAME], ['Da unidade', `${NAME} › Campinas`], ['Do grupo', 'Nível de grupo']]);
  const titles = ['Da unidade', `Da empresa (${NAME})`, 'Do grupo (nível do grupo)'].sort();
  assert.deepEqual((await call('data-quality', inUnit)).outside.find((group) => group.key === 'covenants').items.map((item) => item.title).sort(), titles);
  const report = JSON.stringify(await call('economic-report', { ...inUnit, months: '3' }));
  assert.ok(report.includes(titles[0]) && !report.includes('De outra'));
  const calendar = JSON.stringify(await call('economic-twin/calendar', inUnit));
  assert.ok(['Da empresa', 'Da unidade', 'Do grupo'].every((title) => calendar.includes(title)) && !calendar.includes('De outra'));
});

test('Instituições: na unidade, a contagem diz quantas cláusulas são da empresa; na empresa, o campo não aparece', async () => {
  h.state.facilities[0].legal_entity_id = UNIT;
  const counts = async (params) => (await call('counterparties', params)).relations.find((row) => row.provider_id === h.PROVIDER_A).covenants;
  const { total, group_level, unit_level, company_level } = await counts(inUnit);
  assert.deepEqual([total, group_level, unit_level, company_level], [3, 1, 0, 1]);
  assert.equal('company_level' in await counts(), false);
});

test('agente na unidade: lê a cláusula da empresa, e a conta dela é da empresa', async () => {
  h.state.entities.find((row) => row.id === h.ENT).short_name = NAME;
  const own = tools(UNIT, 'Campinas');
  assert.deepEqual((await own.get_covenants.execute({})).data.covenants.map((row) => [row.title, row.registered_at]).sort(), [['Da empresa', NAME], ['Da unidade', 'empresa selecionada'], ['Do grupo', 'nível do grupo']]);
  assert.ok((await own.get_covenant_status.execute({})).blocks[0].rows.some((row) => row.covenant === `Da empresa (${NAME})`));
  const result = await simulate('Da empresa', UNIT);
  assert.equal(result.error, 'covenant_not_found');
  assert.match(result.coverage_gaps[0], new RegExp(`é da empresa ${NAME}\\..*empresa toda`));
  assert.deepEqual(result.data.registered_titles, ['Da unidade', 'Do grupo']);
  // Só com a da empresa: a leitura está pronta e a simulação aponta a empresa, em vez de "nenhum covenant".
  h.state.obligations = h.state.obligations.filter((row) => row.legal_entity_id === h.ENT);
  const { data } = await own.plan_investigation.execute({ goal: 'composite' }), step = (tool) => data.steps.find((row) => row.tool === tool);
  assert.equal(step('get_covenants').ready, true);
  assert.deepEqual([step('compare_covenant_ebitda').ready, step('compare_covenant_ebitda').note], [false, `Os covenants registrados são da empresa ${NAME}: faça o cenário com ela selecionada.`]);
});

test('propostas na unidade: a cláusula da empresa se escolhe pelo nome completo quando a unidade tem uma de mesmo título', async () => {
  h.state.entities.find((row) => row.id === h.ENT).short_name = NAME;
  const read = (entityId) => covenantClauses('user-jwt', { organizationId: h.ORG, entityId });
  assert.deepEqual((await read(UNIT)).map((row) => [row.label, row.company]).sort(), [['Da unidade', null], [`Da empresa (${NAME})`, NAME], ['Do grupo', null]].sort());
  // Na empresa, a dívida que ela contrata não entra no índice da unidade: a cláusula da unidade não é oferecida.
  assert.deepEqual((await read(h.ENT)).map((row) => row.label).sort(), ['Da empresa', 'Do grupo']);
  h.state.obligations.find((row) => row.legal_entity_id === UNIT).title = 'Da empresa';
  const rows = await read(UNIT), company = (wanted) => clausesNamed(rows, wanted).map((row) => row.company);
  assert.deepEqual([company('Da empresa'), company(`da empresa (${NAME})`), company('Inexistente')], [[null], [NAME], []]);
  // Sem ler as entidades não se sabe se falta a da empresa: é falha, não lista curta.
  h.state.failTable = 'fin_legal_entities';
  await assert.rejects(read(UNIT));
  h.state.failTable = null;
});

test('Twin: cada cláusula diz que dívida mede, na empresa, na unidade e no grupo; sem fórmula reconhecida, não diz nada', async () => {
  const loose = h.state.periods.find((item) => item.title === 'Do grupo');
  const reach = async (params) => Object.fromEntries((await call('economic-twin/structure', params)).covenants.items.map((item) => [item.title, item.reach]));
  assert.deepEqual(await reach({}), { 'Da empresa': { counts: 'debt', currency: null, entities: [h.ENT, UNIT] }, 'Da unidade': { counts: 'debt', currency: null, entities: [UNIT] }, 'Do grupo': { counts: 'debt', currency: null, entities: null } });
  assert.deepEqual(await reach({ legal_entity_id: UNIT }), { 'Da empresa': { counts: 'debt', currency: null, entities: [h.ENT, UNIT] }, 'Da unidade': { counts: 'debt', currency: null, entities: [UNIT] }, 'Do grupo': { counts: 'debt', currency: null, entities: null } });
  assert.deepEqual((await reach({ legal_entity_id: null }))['Da empresa'], { counts: 'debt', currency: null, entities: [h.ENT, UNIT] });
  const group = async (facts) => { Object.assign(loose.facts, facts); return (await reach({}))['Do grupo']; };
  assert.deepEqual(await group({ metric: 'Dívida em dólar / EBITDA' }), { counts: 'debt', currency: 'USD', entities: null });
  assert.deepEqual(await group({ metric: 'Dívida em moeda estrangeira / EBITDA' }), { counts: 'debt', currency: 'foreign', entities: null });
  loose.title = 'Dívida em dólar / EBITDA';
  Object.assign(loose.facts, { metric: 'Dívida / EBITDA' });
  assert.equal((await reach({}))['Dívida em dólar / EBITDA'].currency, 'USD', 'o título restringe a medida genérica');
  loose.title = 'Do grupo';
  assert.deepEqual(await group({ metric: 'EBITDA / despesa financeira', operator: 'ge', threshold: '2' }), { counts: 'interest', currency: null, entities: null });
  // Parte da dívida que o cadastro não separa, prazo que o cenário não lê e índice que não mede dívida: nada é afirmado.
  assert.equal(await group({ metric: 'Dívida subordinada / EBITDA', operator: 'le', threshold: '3.5' }), null);
  assert.equal(await group({ metric: 'Dívida de curto prazo / EBITDA' }), null);
  assert.equal(await group({ metric: 'Liquidez corrente', operator: 'ge', threshold: '1.2' }), null);
});

test('rastreio do agente: a cláusula do grupo aparece à parte, com o que mede e o atraso; a da unidade não alcança a dívida da empresa', async () => {
  h.state.facilities.push({ ...h.state.facilities[2], id: uid(99), name: 'Financiamento em dólar', currency: 'USD', indexer: 'fx', contract_id: null });
  const { data, blocks } = await tools().trace_economic_impact.execute({ indicator: 'fx' });
  assert.deepEqual(data.covenants, []);
  assert.deepEqual(data.covenants_including_this_debt.map((row) => [row.covenant, row.basis]).sort(), [['Da empresa', 'Mede a dívida de Empresa Sintética'], ['Do grupo', 'Mede a dívida de todo o grupo']]);
  assert.ok(blocks.some((block) => block.title === 'Covenants que incluem esta dívida na conta' && block.rows.length === 2));
  h.state.periods = [];
  assert.equal(Object.hasOwn((await tools().trace_economic_impact.execute({ indicator: 'fx' })).data, 'covenants_including_this_debt'), false, 'sem o que dizer, a leitura é a mesma de antes');
});

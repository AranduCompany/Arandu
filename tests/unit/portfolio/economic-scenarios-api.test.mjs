import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import { SCENARIO_KINDS, scenarioApplicable, scenarioRefusalText } from '../../../lib/finance/economic-scenario-kinds.mjs';
import { INVESTIGATION_TOOLS, OBJECTIVE_KINDS } from '../../../lib/api/domains/finance-economic-investigations.mjs';
import { economicAgentTools, declaredContext } from '../../../lib/api/domains/finance-economic-agent.mjs';
import { hasParamForm } from '../../../lib/finance/economic-investigation-params.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// Cenários sem IA (ARA-51): a rota executa os motores existentes sob o escopo do usuário e não grava. Rede simulada.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const originalFetch = globalThis.fetch;
beforeEach(() => { h.reset(); h.installFetch(); });
test.after(() => { globalThis.fetch = originalFetch; });

async function call(method, route, body, params = {}) {
  const text = body === undefined ? '' : JSON.stringify(body);
  const url = `/api/finance/${route}?${new URLSearchParams({ organization_id: h.ORG, legal_entity_id: h.ENT, ...params })}`;
  const req = Object.assign(Readable.from(text ? [text] : []), { method, url, headers: { 'content-length': String(Buffer.byteLength(text)) } });
  const res = { headers: {}, setHeader(key, value) { this.headers[key] = value; }, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, route, h.deps);
  return res.payload;
}
const compare = (kind, args, declared) => call('POST', 'economic-scenarios/compare', { kind, args, ...(declared ? { declared } : {}) });

test('todo tipo usa uma ferramenta do catálogo, tem formulário e um objetivo de investigação válido', () => {
  for (const kind of Object.values(SCENARIO_KINDS)) {
    assert.ok(INVESTIGATION_TOOLS.scenarios.includes(kind.tool));
    assert.ok(hasParamForm(kind.tool));
    assert.ok(OBJECTIVE_KINDS.includes(kind.objective));
  }
  assert.equal(scenarioApplicable('ipca', { ipca: 0 }), false);
  assert.equal(scenarioApplicable('ipca', { ipca: null }), null, 'não consultado não é "não tem"');
  assert.equal(scenarioApplicable('covenant', { covenants: ['A'] }), true);
  assert.doesNotMatch(scenarioRefusalText('some_internal_code'), /_/);
});

test('fatores: conta só o que está registrado e distingue falha de leitura de zero', async () => {
  const ok = await call('GET', 'economic-scenarios');
  assert.ok(ok.factors.cdi >= 1);
  assert.equal(typeof ok.factors.ipca, 'number');
  assert.equal(typeof ok.factors.unconfirmed, 'number');
  h.state.failTable = 'fin_obligations';
  const partial = await call('GET', 'economic-scenarios');
  assert.equal(partial.factors.covenants, null);
  assert.ok(partial.factors.cdi >= 1);
});

test('refinanciamento: calcula com valores da pessoa, sem modelo e sem gravar', async () => {
  const out = await compare('refinancing', { current: { balance_brl: 1000000, monthly_rate_pct: 1.5, remaining_months: 24, system: 'price' }, alternative: { monthly_rate_pct: 1.2, term_months: 24, system: 'price' } });
  assert.equal(out.status, 'calculated');
  assert.equal(out.model_used, false);
  assert.equal(out.persistence, 'not_persisted');
  assert.ok(out.blocks.some((b) => b.type === 'table' || b.type === 'metrics'));
  assert.equal(h.state.writes, 0);
});

test('recusa do motor sai sem bloco e sem número inventado', async () => {
  const out = await compare('covenant', { covenant_title: 'Covenant inexistente', form: 'ebitda_over_denominator', ebitda_brl: 100, denominator_brl: 50, shocks_pct: [-10] });
  assert.deepEqual([out.status, out.reason, out.blocks], ['not_calculated', 'covenant_not_found', []]);
});

test('entrada fora do contrato é recusada antes do cálculo', async () => {
  await assert.rejects(compare('hedge', {}), (e) => e.status === 400 && e.code === 'invalid_scenario_kind');
  await assert.rejects(compare('ipca', { scenarios: [] }), (e) => e.status === 400);
  await assert.rejects(call('POST', 'economic-scenarios/compare', { kind: 'ipca', args: {}, value: 1 }), (e) => e.status === 400);
  await assert.rejects(call('GET', 'economic-scenarios', undefined, { legal_entity_id: '00000000-0000-4000-8000-00000000dead' }), (e) => e.status === 404);
  await assert.rejects(call('GET', 'economic-scenarios/compare'), (e) => e.status === 405);
});

// ---- Cenário combinado: um motor por fator, os mesmos números das ferramentas, sem gravar.
const FAC_USD = '00000000-0000-4000-8000-0000000000f9';
const OBLIGATION = '00000000-0000-4000-8000-0000000000aa';
function seedCombined() {
  const year = Number(h.TODAY.slice(0, 4)) + 1;
  h.state.facilities.push({ id: FAC_USD, organization_id: h.ORG, legal_entity_id: h.ENT, contract_id: null, provider_id: h.PROVIDER_A, kind: 'term_loan', currency: 'USD', indexer: 'pre', approved_limit: '2000000.00', maturity_on: '2030-06-30', status: 'active', name: 'Empréstimo em dólar', schedule_version: 1 });
  h.state.balances.push({ facility_id: FAC_USD, organization_id: h.ORG, as_of: h.TODAY, recorded_at: `${h.TODAY}T00:00:00Z`, outstanding_amount: '1000000.00' });
  h.state.repayments.push({ facility_id: FAC_USD, schedule_version: 1, due_on: `${year}-03-15`, principal_amount: '250000.00' }, { facility_id: FAC_USD, schedule_version: 1, due_on: `${year + 2}-03-15`, principal_amount: '750000.00' });
  h.state.obligations.push({ id: OBLIGATION, title: 'Dívida líquida / EBITDA', kind: 'financial_covenant', status: 'active' });
  h.state.covenants.push({ obligation_id: OBLIGATION, metric: 'net_debt_ebitda', operator: 'le', threshold: '3.0000', unit: 'ratio', currency: null });
}
const PREMISES = { premises: { [h.FAC_CDI]: h.PREMISES, [h.FAC_CDI2]: h.PREMISES } };
const COVENANT = { covenant_title: 'Dívida líquida / EBITDA', form: 'denominator_over_ebitda', ebitda_brl: '10.000.000,00', denominator_brl: '25.000.000,00' };
const combined = (scenario, declared) => call('POST', 'economic-scenarios/combined', { scenario, ...(declared ? { declared } : {}) });

test('combinado: juros, câmbio e EBITDA no mesmo quadro, com os mesmos números de cada motor', async () => {
  seedCombined();
  const out = await combined({ covenant: COVENANT, alternatives: [{ label: 'Estresse', shock_pp: '2', rate: '6,00', ebitda_pct: '-20' }] }, PREMISES);
  assert.equal(out.status, 'calculated');
  assert.deepEqual(out.steps.map((s) => [s.step, s.status]), [['rates', 'calculated'], ['fx', 'calculated'], ['ebitda', 'calculated']]);
  assert.deepEqual([out.persistence, out.model_used, h.state.writes], ['not_persisted', false, 0]);
  assert.deepEqual(out.summary.scenarios, ['Base', 'Estresse']);
  const row = (id) => out.summary.rows.find((r) => r.id === id);
  assert.equal(row('fx_balance').cells[1].value, '1000000.00');
  assert.equal(row('fx_principal').cells[1].value, '250000.00');
  assert.deepEqual([row('covenant').cells[0].value, row('covenant').cells[1].value, row('covenant').cells[1].status], ['2.5000', '3.1250', 'beyond']);
  // US$ 1 milhão a R$ 6,00 acrescenta R$ 1 milhão à dívida declarada: 26 ÷ 8.
  assert.deepEqual(row('covenant_all').cells.map((c) => [c.value, c.denominator, c.status]), [['2.5000', '25000000.00', 'within'], ['3.2500', '26000000.00', 'beyond']]);
  assert.deepEqual([row('covenant_all').left_out, row('covenant_all').partial, row('covenant_all').group], [['cdi'], 0, false]);
  assert.ok(Number(row('service_cdi').cells[1].value) > 0);
  assert.equal(row('service_ipca'), undefined, 'inflação não pedida não vira linha');
  // Cada etapa devolve os argumentos que a investigação grava: refazer pela rota de um fator dá os mesmos blocos.
  const alone = await compare('fx', out.steps[1].args);
  assert.deepEqual(alone.blocks, out.steps[1].blocks);
  // O quadro composto do agente usa as mesmas ferramentas: base + variação da tela = valor que o agente lê.
  const [rates, fx, ebitda] = out.steps.map((s) => s.args);
  const tools = economicAgentTools({ token: 'user-jwt', organizationId: h.ORG, entityId: h.ENT, entityLabel: 'x', asOf: out.as_of, declared: declaredContext(PREMISES), userTexts: [JSON.stringify(out.steps)] });
  const { data } = await tools.compare_composite_scenarios.execute({ rates, fx, covenant_ebitda: ebitda });
  const agent = (channel, nature, role) => data.board.groups.find((g) => g.nature === nature).rows.find((r) => r.channel === channel && r.role === role).value;
  const cents = (value) => BigInt(value.replace('.', ''));
  for (const [id, channel, nature] of [['service_cdi', 'cdi', 'debt_service'], ['fx_balance', 'fx', 'translated_balance'], ['fx_principal', 'fx', 'future_principal']]) {
    const [base, scenario] = row(id).cells;
    assert.equal(base.value, agent(channel, nature, 'base'), id);
    assert.equal(cents(base.value) + cents(scenario.value), cents(agent(channel, nature, 'scenario')), id);
  }
  assert.equal(row('covenant').cells[1].value, agent('ebitda', 'covenant', 'scenario'));
});

test('operação em CDI sem dado não some da conta: é nomeada, com motivo e passo, e o quadro continua o mesmo', async () => {
  seedCombined();
  const alternatives = [{ label: 'Estresse', shock_pp: '2', rate: '6,00' }], one = { premises: { [h.FAC_CDI]: h.PREMISES } };
  const [whole] = (await combined({ alternatives }, PREMISES)).steps;
  assert.deepEqual([whole.coverage, whole.coverage_gaps, whole.outside], ['calculated', [], []]);
  const out = await combined({ alternatives }, one), [rates, fx] = out.steps;
  assert.deepEqual([rates.status, rates.coverage, rates.outside.length], ['calculated', 'partial', 1]);
  const [left] = rates.outside;
  assert.equal(left.facility_id, h.FAC_CDI2);
  assert.ok(left.operation && left.steps.length, 'tem nome e passo');
  assert.deepEqual(rates.coverage_gaps, [left.gap]);
  assert.match(left.gap, new RegExp(`^CDI — ${left.operation}: `));
  assert.deepEqual(fx.outside, [], 'o fator completo não herda a lacuna do outro');
  // O que fica gravado na etapa (dados e blocos) não ganha campo: só a cobertura e as lacunas contam o que faltou.
  const tools = economicAgentTools({ token: 'user-jwt', organizationId: h.ORG, entityId: h.ENT, entityLabel: 'x', asOf: out.as_of, declared: declaredContext(one), userTexts: [JSON.stringify(out.steps)] });
  const read = await tools.compare_multifactor_scenarios.execute(rates.args);
  assert.equal(JSON.stringify([read.data, read.blocks]).includes(left.gap), false);
  const cdi = await tools.compare_cdi_scenarios.execute({ scenarios: [{ label: 'Alta', shock_pp: '1' }, { label: 'Queda', shock_pp: '-1' }] });
  assert.deepEqual([cdi.coverage, cdi.coverage_gaps], ['partial', [left.gap]]);
  // Um choque só diz o mesmo: a leitura que calcula parte da dívida não se apresenta como completa.
  const single = await tools.calculate_cdi_impact.execute({ shock_pp: '1' });
  assert.deepEqual([single.data.calculation.status, single.coverage, single.coverage_gaps.includes(left.gap)], ['calculated', 'partial', true]);
});

test('dólar sem cronograma: a etapa diz qual operação, e não "alguma operação"', async () => {
  seedCombined();
  h.state.repayments = h.state.repayments.filter((row) => row.facility_id !== FAC_USD);
  const out = await compare('fx', { scenarios: [{ label: 'Alta', rate: '6,00' }] });
  assert.equal(out.status, 'calculated');
  assert.deepEqual(out.outside.map((row) => [row.facility_id, row.partial, row.steps]), [[FAC_USD, true, ['schedule_missing']]]);
  assert.deepEqual(out.coverage_gaps, [out.outside[0].gap]);
  assert.doesNotMatch(out.coverage_gaps.join(' '), /alguma operação/);
});

test('combinado: CDI do cenário chega ao covenant de juros pela mesma janela da despesa, mesmo sem mudar o EBITDA', async () => {
  h.state.obligations.push({ id: OBLIGATION, title: 'Cobertura de juros', kind: 'financial_covenant', status: 'active' });
  h.state.covenants.push({ obligation_id: OBLIGATION, metric: 'EBITDA / Despesa financeira', operator: 'ge', threshold: '2.0000', unit: 'ratio', currency: null });
  const covenant = { covenant_title: 'Cobertura de juros', form: 'ebitda_over_denominator', ebitda_brl: '10.000.000,00', denominator_brl: '4.000.000,00' };
  const alternatives = [{ label: 'Alta', shock_pp: '2' }];
  const out = await combined({ covenant: { ...covenant, denominator_months: '12' }, alternatives }, PREMISES);
  const all = out.summary.rows.find((r) => r.id === 'covenant_all');
  assert.deepEqual([out.summary.notes, out.summary.rows.some((r) => r.id === 'covenant'), all.window.months], [undefined, false, 12]);
  const [base, high] = all.cells;
  assert.deepEqual([base.value, base.denominator], ['2.5000', '4000000.00']);
  // O acréscimo é o que o motor de CDI calculou para os juros dos contratos nos 12 meses, sem o principal.
  const added = Number(high.denominator) - 4000000;
  assert.ok(added > 0 && Number(high.value) < 2.5);
  assert.equal(high.added, added.toFixed(2));
  assert.equal(high.value, (10000000 / Number(high.denominator)).toFixed(4));
  const asked = await combined({ covenant, alternatives }, PREMISES);
  assert.deepEqual([asked.summary.notes, asked.summary.rows.map((r) => r.id)], [['period_missing'], ['service_cdi', 'covenant']]);
  assert.deepEqual(asked.summary.rows[1].cells.map((cell) => cell.status), ['within', 'partial'], 'juros do cenário fora da conta: não se afirma que está dentro');
});

test('fatores: cada cláusula diz a fórmula do texto dela; texto que não diz fica para a pessoa escolher', async () => {
  const add = (id, title, metric, operator, unit = 'ratio') => {
    h.state.obligations.push({ id, organization_id: h.ORG, legal_entity_id: h.ENT, contract_id: h.CONTRACT, title, kind: 'financial_covenant', status: 'active' });
    h.state.covenants.push({ obligation_id: id, metric, operator, threshold: '2.0000', unit, currency: null });
  };
  h.state.obligations = []; h.state.covenants = [];
  const clauses = async () => (await call('GET', 'economic-scenarios')).factors.clauses;
  assert.deepEqual(await clauses(), []);
  add('00000000-0000-4000-8000-0000000000c7', 'Cobertura de juros', 'EBITDA / Despesa financeira', 'ge');
  add('00000000-0000-4000-8000-0000000000c8', 'Alavancagem', 'Dívida líquida / EBITDA', 'le');
  add('00000000-0000-4000-8000-0000000000c9', 'Liquidez corrente', 'Ativo circulante / Passivo circulante', 'ge');
  assert.deepEqual(await clauses(), [{ title: 'Cobertura de juros', ids: ['00000000-0000-4000-8000-0000000000c7'], form: 'ebitda_over_denominator', factor: 'cdi', debt: null },
    { title: 'Alavancagem', ids: ['00000000-0000-4000-8000-0000000000c8'], form: 'denominator_over_ebitda', factor: 'fx', debt: { net: true, part: 'all', said: 'Dívida líquida', entity: h.ENT } }, { title: 'Liquidez corrente', ids: ['00000000-0000-4000-8000-0000000000c9'], form: null, factor: null, debt: null }]);
  // Mesmo nome e mesma fórmula, uma da empresa e outra do grupo: a fórmula vale para as duas, mas não se sabe de quem é a dívida.
  add('00000000-0000-4000-8000-0000000000cb', 'Endividamento', 'Dívida bruta / EBITDA', 'le');
  h.state.obligations.at(-1).legal_entity_id = null;
  assert.deepEqual((await clauses()).at(-1).debt, { net: false, part: 'all', said: 'Dívida bruta', entity: null });
  add('00000000-0000-4000-8000-0000000000cc', 'Endividamento', 'Dívida bruta / EBITDA', 'le');
  assert.deepEqual([(await clauses()).at(-1).form, (await clauses()).at(-1).debt], ['denominator_over_ebitda', null]);
  // O mesmo nome em duas cláusulas diferentes: não se escolhe uma.
  add('00000000-0000-4000-8000-0000000000ca', 'Alavancagem', 'EBITDA / Despesa financeira', 'ge');
  assert.deepEqual((await clauses())[1], { title: 'Alavancagem', ids: ['00000000-0000-4000-8000-0000000000c8', '00000000-0000-4000-8000-0000000000ca'], form: null, factor: null, debt: null });
});

const OTHER = '00000000-0000-4000-8000-0000000000e2', THIRD = '00000000-0000-4000-8000-0000000000e3';
const usd = (id, entity, balance) => {
  h.state.facilities.push({ id, organization_id: h.ORG, legal_entity_id: entity, contract_id: null, provider_id: h.PROVIDER_A, kind: 'term_loan', currency: 'USD', indexer: 'pre', approved_limit: '9000000.00', maturity_on: '2030-06-30', status: 'active', name: `Dólar ${id.slice(-2)}`, schedule_version: 1 });
  if (balance) h.state.balances.push({ facility_id: id, organization_id: h.ORG, as_of: h.TODAY, recorded_at: `${h.TODAY}T00:00:00Z`, outstanding_amount: balance });
};
const inGroup = () => {
  seedCombined();
  h.state.obligations.at(-1).legal_entity_id = null;
  h.state.entities.push({ id: OTHER, legal_name: 'Delta Logística S.A.', short_name: 'Delta', kind: 'legal_entity', organization_id: h.ORG }, { id: THIRD, legal_name: 'Gama S.A.', short_name: 'Gama', kind: 'legal_entity', organization_id: h.ORG });
};
const dollar = { covenant: COVENANT, alternatives: [{ label: 'Dólar', rate: '6,00' }] };

test('combinado: covenant do grupo soma o dólar de todas as empresas, e a situação deixa de ser parcial', async () => {
  inGroup(); usd('00000000-0000-4000-8000-0000000000b1', OTHER, '7000000.00');
  const out = await combined(dollar);
  const all = out.summary.rows.find((r) => r.id === 'covenant_all');
  // US$ 1 milhão aqui e US$ 7 milhões na Delta, R$ 1,00 a mais por dólar: 25 + 8 = 33 sobre 10.
  assert.deepEqual(all.cells.map((c) => [c.value, c.denominator, c.status]), [['2.5000', '25000000.00', 'within'], ['3.3000', '33000000.00', 'beyond']]);
  assert.deepEqual([all.group, all.partial, all.unassigned, all.companies.map((c) => [c.name, c.added[1], c.partial])], [false, 0, 0, [['Empresa Sintética', '1000000.00', 0], ['Delta', '7000000.00', 0]]]);
  assert.deepEqual([out.summary.notes, h.state.writes], [['group_not_saved'], 0]);
  // O que a investigação grava é só desta empresa: nem o nome nem o valor da outra aparecem nas etapas.
  assert.equal(/Delta|7000000|7\.000\.000/.test(JSON.stringify(out.steps)), false);
});

test('combinado: empresa sem dólar também enxerga o efeito no covenant do grupo', async () => {
  inGroup(); h.state.facilities.find((f) => f.id === FAC_USD).legal_entity_id = OTHER;
  const out = await combined(dollar);
  assert.equal(out.steps.find((s) => s.step === 'fx').status, 'not_calculated');
  assert.deepEqual(out.summary.rows.map((r) => [r.id, r.cells[1].value, r.cells[1].status]), [['covenant_all', '2.6000', 'within']]);
  // O formulário sabe que o dólar das outras empresas interessa a esta.
  const { factors } = await call('GET', 'economic-scenarios');
  assert.deepEqual([factors.usd, factors.group], [0, { cdi: 0, usd: 1 }]);
  h.state.obligations.at(-1).legal_entity_id = h.ENT;
  assert.equal((await call('GET', 'economic-scenarios')).factors.group, null, 'covenant só desta empresa não olha as outras');
});

test('combinado: covenant da empresa soma o dólar das unidades dela, e só delas; empresa sem unidade segue com a conta própria', async () => {
  inGroup(); h.state.obligations.at(-1).legal_entity_id = h.ENT;
  usd('00000000-0000-4000-8000-0000000000b1', OTHER, '7000000.00');
  const row = async () => (await combined(dollar)).summary.rows.find((r) => r.id === 'covenant_all');
  // A Delta é outra empresa: a dívida dela não é desta cláusula.
  assert.deepEqual([(await row()).companies, (await row()).cells[1].value], [undefined, '2.6000']);
  Object.assign(h.state.entities.find((e) => e.id === OTHER), { kind: 'business_unit', parent_id: h.ENT });
  const out = await combined(dollar), all = out.summary.rows.find((r) => r.id === 'covenant_all');
  assert.deepEqual(all.cells.map((c) => [c.value, c.denominator, c.status]), [['2.5000', '25000000.00', 'within'], ['3.3000', '33000000.00', 'beyond']]);
  assert.deepEqual([all.reach, all.partial, all.unassigned, all.companies.map((c) => [c.name, c.added[1]])], ['units', 0, 0, [['Empresa Sintética', '1000000.00'], ['Empresa Sintética › Delta', '7000000.00']]]);
  assert.deepEqual([out.summary.notes, h.state.writes], [['units_not_saved'], 0]);
  // Só a unidade tem dólar: o formulário precisa pedir o dólar, e o covenant da empresa se move.
  h.state.facilities = h.state.facilities.filter((f) => f.id !== FAC_USD);
  const { factors } = await call('GET', 'economic-scenarios');
  assert.deepEqual([factors.usd, factors.group, factors.units], [0, null, { cdi: 0, usd: 1 }]);
  assert.deepEqual((await row()).cells.map((c) => c.value), ['2.5000', '3.2000']);
});

test('fatores: covenant de unidade é apontado com o nome dela, fora da lista da empresa; leitura que falha não vira "nenhum"', async () => {
  const factors = async () => (await call('GET', 'economic-scenarios')).factors;
  assert.deepEqual((await factors()).unit_clauses, []);
  const UNIT = '00000000-0000-4000-8000-0000000000e8', CLAUSE = '00000000-0000-4000-8000-0000000000f8';
  h.state.entities.push({ id: UNIT, legal_name: 'Filial Campinas', short_name: 'Campinas', kind: 'business_unit', parent_id: h.ENT });
  assert.deepEqual((await factors()).unit_clauses, []);
  h.state.obligations.push({ id: CLAUSE, title: 'Dívida da filial', kind: 'financial_covenant', status: 'active', legal_entity_id: UNIT });
  const read = await factors();
  assert.deepEqual(read.unit_clauses, [{ id: CLAUSE, title: 'Dívida da filial', entity_id: UNIT, unit: 'Campinas' }]);
  assert.equal(read.covenants.includes('Dívida da filial'), false);
  assert.deepEqual(read.company_clauses, []);
  // Na unidade, a da empresa é apontada com o nome dela e com a fórmula, e fica fora da conta.
  const COMPANY = '00000000-0000-4000-8000-0000000000f9', own = h.state.entities.find((row) => row.id === h.ENT), name = own.short_name || own.legal_name;
  h.state.obligations.push({ id: COMPANY, title: 'Alavancagem', kind: 'financial_covenant', status: 'active', legal_entity_id: h.ENT });
  h.state.covenants.push({ obligation_id: COMPANY, metric: 'Dívida líquida / EBITDA', operator: 'le', threshold: '3.0000', unit: 'ratio', currency: null });
  const unit = (await call('GET', 'economic-scenarios', undefined, { legal_entity_id: UNIT })).factors;
  assert.deepEqual(unit.company_clauses.filter((row) => row.id === COMPANY), [{ id: COMPANY, title: 'Alavancagem', entity_id: h.ENT, company: name, label: `Alavancagem (${name})`, form: 'denominator_over_ebitda', debt: { net: true, part: 'all', said: 'Dívida líquida', entity: h.ENT } }]);
  assert.deepEqual([unit.unit_clauses, unit.covenants.includes('Alavancagem')], [[], false]);
  const listed = await call('GET', 'economic-scenarios/operations', undefined, { legal_entity_id: UNIT });
  assert.deepEqual(listed.covenants.find((row) => row.company), { title: `Alavancagem (${name})`, kind: 'debt', name: 'Dívida líquida', limit: '≤ 3x', debt: { net: true, part: 'all', said: 'Dívida líquida', entity: h.ENT }, company: name });
  assert.deepEqual([listed.unit_covenants, (await call('GET', 'economic-scenarios/operations')).unit_covenants], [0, 1]);
  h.state.failTable = 'fin_legal_entities?select=id,legal_name,short_name,parent_id&organization_id';
  const unread = await factors();
  assert.deepEqual([unread.unit_clauses, unread.company_clauses], [null, null]);
  h.state.failTable = null;
});

test('combinado: no grupo, operação sem saldo ou sem empresa fica fora e a conta continua parcial', async () => {
  inGroup(); usd('00000000-0000-4000-8000-0000000000b1', OTHER, null); usd('00000000-0000-4000-8000-0000000000b2', null, '500000.00');
  const out = await combined(dollar);
  const all = out.summary.rows.find((r) => r.id === 'covenant_all');
  assert.deepEqual([all.partial, all.unassigned, all.cells[1].value, all.cells[1].status], [2, 1, '2.6000', 'partial']);
  assert.deepEqual(all.companies.map((c) => [c.name, c.added === null, c.partial]), [['Empresa Sintética', false, 0], ['Delta', true, 1]]);
});

test('combinado: covenant de uma empresa só não lê as outras', async () => {
  inGroup(); h.state.obligations.at(-1).legal_entity_id = h.ENT; usd('00000000-0000-4000-8000-0000000000b1', OTHER, '6000000.00');
  const all = (await combined(dollar)).summary.rows.find((r) => r.id === 'covenant_all');
  assert.deepEqual([all.companies, all.cells[1].value], [undefined, '2.6000']);
});

test('combinado: juros em CDI de duas empresas dão o mesmo índice que as mesmas operações numa só', async () => {
  const cover = () => {
    h.state.entities.push({ id: OTHER, legal_name: 'Delta Logística S.A.', short_name: 'Delta', kind: 'legal_entity', organization_id: h.ORG });
    h.state.obligations.push({ id: OBLIGATION, title: 'Cobertura de juros', kind: 'financial_covenant', status: 'active', legal_entity_id: null });
    h.state.covenants.push({ obligation_id: OBLIGATION, metric: 'EBITDA / Despesa financeira', operator: 'ge', threshold: '2.0000', unit: 'ratio', currency: null });
    // Cronograma no contrato: a premissa declarada é da empresa da tela e não vale para operação de outra.
    for (const row of h.state.versions) row.terms = { ...row.terms, amortization: 'sac', payment_schedule: 'Mensal; Sem carência; Pagamento: fim do período', fees: [{ unit: 'one_off', amount: 0 }] };
    for (const row of h.state.facilities.filter((f) => f.indexer === 'cdi')) Object.assign(row, { starts_on: '2026-01-10', maturity_on: `${Number(h.TODAY.slice(0, 4)) + 2}-01-10` });
    for (const row of h.state.balances) row.as_of = h.TODAY;
  };
  // O IPCA do cenário não muda juros em CDI: a outra empresa roda só o fator que a cláusula lê.
  const scenario = { base: { ipca_annual_pct: '4,5' }, covenant: { covenant_title: 'Cobertura de juros', form: 'ebitda_over_denominator', ebitda_brl: '10.000.000,00', denominator_brl: '4.000.000,00', denominator_months: '12' }, alternatives: [{ label: 'Alta', shock_pp: '2', ipca_annual_pct: '6' }] };
  const all = async () => (await combined(scenario)).summary.rows.find((r) => r.id === 'covenant_all');
  cover();
  const together = await all();
  h.reset(); cover();
  h.state.facilities.find((f) => f.id === h.FAC_CDI2).legal_entity_id = OTHER;
  const split = await all();
  assert.deepEqual(split.cells, together.cells);
  assert.equal(split.cells[1].status, 'within');
  assert.deepEqual([split.companies.map((c) => c.name), split.left_out], [['Empresa Sintética', 'Delta'], ['ipca']]);
  assert.ok(split.companies.every((c) => Number(c.added[1]) > 0 && c.partial === 0));
  // Premissa declarada para a empresa da tela não derruba a leitura da outra.
  const declared = (await combined(scenario, { premises: { [h.FAC_CDI]: h.PREMISES } })).summary.rows.find((r) => r.id === 'covenant_all');
  assert.equal(declared.companies[1].added[1], split.companies[1].added[1]);
});

test('combinado: fator sem dado sai com motivo e não derruba os outros', async () => {
  const out = await combined({ alternatives: [{ label: 'Alta', shock_pp: '1', shock_pct: '10' }] }, PREMISES);
  assert.equal(out.status, 'calculated');
  assert.deepEqual(out.steps.map((s) => [s.step, s.status, s.reason]), [['rates', 'calculated', null], ['fx', 'not_calculated', 'no_fx_exposure']]);
  assert.ok(out.summary.rows.every((r) => !r.id.startsWith('fx')));
  assert.equal(scenarioRefusalText('no_fx_exposure'), 'Nenhuma operação em dólar registrada nesta entidade.');
});

test('sem CDI para calcular, o motivo chega por escrito ao cenário e ao Copilot', async () => {
  const tools = () => economicAgentTools({ token: 'user-jwt', organizationId: h.ORG, entityId: h.ENT, entityLabel: 'x', asOf: h.TODAY, declared: declaredContext({}), userTexts: ['choque de 2'] });
  const read = async () => {
    const [step] = (await combined({ alternatives: [{ label: 'Alta', shock_pp: '2' }] })).steps;
    const impact = await tools().calculate_cdi_impact.execute({ shock_pp: '2' });
    const side = await tools().compare_cdi_scenarios.execute({ scenarios: [{ label: 'A', shock_pp: '1' }, { label: 'B', shock_pp: '2' }] });
    return [step.reason, step.coverage_gaps, impact.blocks[0].text, [...new Set(side.data.scenarios.map((row) => row.status))]];
  };
  // Há CDI, mas falta premissa: não é zero.
  const missing = 'Sem total a apresentar. Nenhuma exposição elegível tem premissas completas. Isto não é zero: falta dado para calcular.';
  assert.deepEqual(await read(), ['no_calculable_channel', [`CDI: ${missing}`], missing, ['Sem total a apresentar']]);
  // Nenhuma operação em CDI: não falta premissa.
  h.state.facilities = h.state.facilities.filter((row) => row.indexer !== 'cdi');
  const none = 'Nenhuma operação em CDI nesta entidade. A operação registrada não depende do CDI em reais. Câmbio, inflação e caixa têm leitura própria.';
  assert.deepEqual(await read(), ['no_calculable_channel', [`CDI: ${none}`], none, ['Nenhuma operação em CDI nesta entidade']]);
});

test('combinado: pedido incompleto, aberto ou fora do escopo é recusado antes do cálculo', async () => {
  await assert.rejects(combined({ alternatives: [{ label: 'A', ipca_annual_pct: '7' }] }), (e) => e.status === 400 && e.code === 'invalid_combined_scenario' && /IPCA da base/.test(e.message));
  await assert.rejects(combined({ alternatives: [{ label: 'A', hedge: '1' }] }), (e) => e.status === 400 && e.code === 'invalid_scenario_request');
  await assert.rejects(combined(undefined), (e) => e.status === 400);
  await assert.rejects(call('POST', 'economic-scenarios/combined', { scenario: { alternatives: [{ label: 'A', shock_pp: '1' }] }, legal_entity_id: h.ENT }), (e) => e.status === 400);
  await assert.rejects(call('POST', 'economic-scenarios/combined', { scenario: { alternatives: [{ label: 'A', shock_pp: '1' }] } }, { legal_entity_id: '00000000-0000-4000-8000-00000000dead' }), (e) => e.status === 404);
});

// ---- Cenários guardados: leitura das investigações gravadas, sob o escopo do usuário e com o hash conferido.
const SAVED = ['00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000a3'];
function savedStore({ hash = 'h1' } = {}) {
  const inner = globalThis.fetch;
  const row = (id, extra = {}) => ({ id, organization_id: h.ORG, legal_entity_id: h.ENT, title: `Cenário ${id.at(-1)}`, objective_kind: 'scenario', as_of: '2026-12-01', state: 'open', version: 2, updated_at: '2026-12-01T10:00:00Z', ...extra });
  const investigations = [row(SAVED[0]), row(SAVED[1]), row(SAVED[2], { state: 'cancelled' })];
  const steps = SAVED.map((id, i) => ({ investigation_id: id, seq: 1, tool: 'compare_fx_scenarios', args: { scenarios: [{ label: 'Alta', rate: `${6 + i}` }] }, status: 'ok', executed_at: `2026-12-0${i + 1}T10:00:00Z`, result_hash: 'h1',
    result: { data: { scenarios: [{ label: 'Base', balance_translation: { brl: '500.00', delta_vs_base_brl: '0.00' } }, { label: 'Alta', balance_translation: { brl: '600.00', delta_vs_base_brl: '100.00' } }] } } }));
  const seen = [];
  globalThis.fetch = async (url, init) => {
    const text = String(url), params = new URL(text).searchParams;
    const reply = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (text.includes('/rpc/fin_economic_investigation_hash')) return reply(hash);
    if (!text.includes('fin_economic_investigation')) return inner(url, init);
    seen.push(text);
    assert.equal(params.get('organization_id'), `eq.${h.ORG}`, 'toda leitura no escopo da organização');
    assert.equal(params.get('legal_entity_id'), `eq.${h.ENT}`, 'e da entidade');
    if (text.includes('fin_economic_investigation_steps')) {
      const id = params.get('investigation_id')?.slice(3);
      return reply(steps.filter((step) => !id || step.investigation_id === id).map((step) => (params.get('select').includes('result') ? step : (({ result, ...rest }) => rest)(step))));
    }
    return reply(investigations.filter((item) => params.get('id').includes(item.id) && item.state !== 'cancelled'));
  };
  return seen;
}

test('guardados: a lista traz hipóteses sem ler o resultado, na ordem do registro e sem os cancelados', async () => {
  const seen = savedStore();
  const out = await call('GET', 'economic-scenarios/saved');
  assert.deepEqual(out.saved.map((item) => [item.title, item.kind, item.columns[0].assumptions]), [['Cenário 1', 'fx', ['Dólar a R$ 6']], ['Cenário 2', 'fx', ['Dólar a R$ 7']]]);
  assert.equal(out.truncated, false);
  assert.ok(seen.every((url) => !/select=[^&]*result/.test(url)));
  assert.equal(h.state.writes, 0);
});

test('guardados: diz o que mudou nos registros desde cada cálculo, com uma leitura só das fontes', async () => {
  savedStore();
  const quiet = await call('GET', 'economic-scenarios/saved-changes');
  assert.deepEqual(quiet.changes.map((row) => [row.id, row.since]), [[SAVED[0], '2026-12-01T10:00:00.000Z'], [SAVED[1], '2026-12-01T23:59:59.999Z']], 'gravado depois do corte: valem os registros até o corte');
  const facility = h.state.facilities.find((row) => row.legal_entity_id === h.ENT);
  h.state.history = [{ facility_id: facility.id, organization_id: h.ORG, changed_at: '2026-12-01T15:00:00Z', previous: { spread_pct_year: '9.9000' }, current: { spread_pct_year: facility.spread_pct_year } }];
  const inner = globalThis.fetch, reads = [];
  globalThis.fetch = async (url, init) => { reads.push(String(url)); return inner(url, init); };
  const { changes } = await call('GET', 'economic-scenarios/saved-changes');
  const of = (i) => changes[i].operations.find((row) => row.facility_id === facility.id)?.lines.join(' ') ?? '';
  assert.match(of(0), /Spread de 9,9%/, 'mudou depois do primeiro cálculo');
  assert.doesNotMatch(of(1), /Spread/, 'o segundo já usou o valor novo');
  assert.equal(reads.filter((url) => url.includes('/fin_facility_history?')).length, 1);
  assert.ok(reads.every((url) => !/select=[^&]*result/.test(url)), 'nenhum resultado é lido nem recalculado');
  assert.equal(h.state.writes, 0);
  await assert.rejects(call('POST', 'economic-scenarios/saved-changes', {}), (e) => e.status === 405);
  await assert.rejects(call('GET', 'economic-scenarios/saved-changes', undefined, { legal_entity_id: '00000000-0000-4000-8000-00000000dead' }), (e) => e.status === 404);
});

test('guardados: lado a lado relê o registro, confere o hash e recusa escolha inválida ou fora da entidade', async () => {
  savedStore();
  const { comparison } = await call('GET', 'economic-scenarios/saved', undefined, { ids: `${SAVED[1]},${SAVED[0]}` });
  assert.deepEqual(comparison.scenarios.map((item) => item.title), ['Cenário 2', 'Cenário 1'], 'na ordem escolhida');
  assert.equal(comparison.rows[0].base_status, 'same');
  const refused = (ids, status, code) => assert.rejects(call('GET', 'economic-scenarios/saved', undefined, { ids }), (e) => e.status === status && (!code || e.code === code));
  await refused(SAVED[0], 400, 'invalid_saved_scenarios');
  await refused(`${SAVED[0]},${SAVED[0]}`, 400, 'invalid_saved_scenarios');
  await refused('x,y', 400);
  await refused(`${SAVED[0]},${SAVED[2]}`, 404, 'saved_scenario_not_found');
  await assert.rejects(call('POST', 'economic-scenarios/saved', {}), (e) => e.status === 405);
  await assert.rejects(call('GET', 'economic-scenarios/saved', undefined, { legal_entity_id: '00000000-0000-4000-8000-00000000dead' }), (e) => e.status === 404);
});

test('guardados: registro que não confere com o hash não vira comparação', async () => {
  savedStore({ hash: 'outro' });
  await assert.rejects(call('GET', 'economic-scenarios/saved', undefined, { ids: `${SAVED[0]},${SAVED[1]}` }), (e) => e.status === 409 && e.code === 'step_evidence_tampered');
});

// ---- Alternativas de estrutura: a operação registrada contra as mudanças da pessoa, pelo mesmo motor.
const DECLARED = { premises: { [h.FAC_CDI]: { ...h.PREMISES, startDate: h.TODAY, termMonths: 24 } } };
const alternatives = (args, declared = DECLARED) => call('POST', 'economic-scenarios/alternatives', { args, declared });

test('operações: diz quais aceitam alternativas e o que falta nas outras, sem inventar estrutura', async () => {
  const out = await call('GET', 'economic-scenarios/operations');
  assert.deepEqual(out.operations.map((row) => [row.facility_id, row.status, row.structure]), [[h.FAC_CDI, 'schedule_missing', null], [h.FAC_CDI2, 'schedule_missing', null], [h.FAC_PRE, 'rate_missing', null]], 'sem cronograma no contrato, ordem pelo saldo; a prefixada está sem taxa');
  assert.equal(out.operations[0].outstanding, '2500000.00');
  assert.equal(out.other_indexers, 0);
  h.state.facilities.find((row) => row.id === h.FAC_PRE).currency = 'USD';
  assert.equal((await call('GET', 'economic-scenarios/operations')).other_indexers, 1, 'em outra moeda fica fora, mas é contada');
  h.state.versions[0].terms = { ...h.TERMS, spread_pct_year: null };
  assert.equal((await call('GET', 'economic-scenarios/operations')).operations.find((row) => row.facility_id === h.FAC_CDI).status, 'incomplete');
});

test('operações: contrato completo com saldo anterior à última parcela pede o saldo, não o cronograma', async () => {
  const facility = h.state.facilities.find((row) => row.id === h.FAC_CDI), balance = h.state.balances.find((row) => row.facility_id === h.FAC_CDI);
  const day = (months, date) => { const d = new Date(`${h.TODAY.slice(0, 7)}-${date}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + months); return d.toISOString().slice(0, 10); };
  Object.assign(facility, { starts_on: day(-12, '01'), maturity_on: day(12, '01') });
  h.state.versions[0].terms = { ...h.TERMS, amortization: 'sac', payment_schedule: 'mensal; sem carência; pagamento: no fim do período', fees: [{ service: 'Sem tarifa', unit: 'one_off', amount: 0 }] };
  const status = async () => (await call('GET', 'economic-scenarios/operations')).operations.find((row) => row.facility_id === h.FAC_CDI);
  balance.as_of = day(-2, '20');
  assert.deepEqual([(await status()).status, (await status()).structure], ['balance_behind', null]);
  balance.as_of = day(0, '01');
  assert.deepEqual([(await status()).status, (await status()).structure.system], ['available', 'sac'], 'com o saldo novo, a operação entra');
});

test('alternativas: saldo do registro, hipóteses da pessoa, nada gravado', async () => {
  const out = await alternatives({ facility_id: h.FAC_CDI, cdi_pct: '12', alternatives: [{ label: 'Amortizar', prepayment_brl: 500000, cost_brl: 1000 }, { label: 'Alongar', term_months: 36, cost_brl: 0 }] });
  assert.deepEqual([out.status, out.persistence, out.model_used, h.state.writes], ['calculated', 'not_persisted', false, 0]);
  const { data } = out;
  assert.equal(data.current.outstanding_brl, '2500000.00');
  assert.deepEqual([data.cdi.annual_pct, data.cdi.basis, data.schedule_basis], ['12', 'declared', 'declared']);
  assert.deepEqual([data.alternatives[0].balance_after_brl, data.alternatives[0].upfront_brl, data.alternatives[1].payments_count], ['2000000.00', '501000.00', 36]);
  assert.ok(Number(data.alternatives[1].delta.interest_and_cost_brl) > 0, 'prazo maior soma mais juros');
  assert.equal(data.monthly.length, 36);
  assert.doesNotMatch(JSON.stringify(data), /melhor|recomend|economia/i);
});

test('alternativas: sem CDI informado usa o observado; sem observado não calcula', async () => {
  const args = { facility_id: h.FAC_CDI, alternatives: [{ label: 'Alongar', term_months: 36, cost_brl: 0 }] };
  const out = await alternatives(args);
  assert.equal(out.data.cdi.basis, 'observed');
  assert.ok(Number(out.data.cdi.annual_pct) > 0);
  h.state.bcb = 'unavailable';
  const down = await alternatives(args);
  assert.deepEqual([down.status, down.reason, down.data], ['not_calculated', 'baseline_unavailable', null]);
  assert.match(down.reason_text, /Informe o CDI/);
});

test('alternativas: recusa em texto de tela, e entrada fora do contrato antes do cálculo', async () => {
  const one = (extra) => ({ facility_id: h.FAC_CDI, cdi_pct: '12', alternatives: [{ label: 'A', cost_brl: 0, ...extra }] });
  const same = await alternatives(one({ term_months: 24 }));
  assert.equal(same.reason, 'alternative_without_change');
  assert.match(same.reason_text, /“A”: não muda nada/);
  assert.equal((await alternatives(one({ term_months: 36 }), {})).reason, 'schedule_unavailable');
  assert.equal((await alternatives({ ...one({ term_months: 36 }), facility_id: h.FAC_PRE })).reason, 'index_mismatch', 'CDI não entra em prefixada');
  assert.equal((await alternatives({ ...one({ term_months: 36 }), facility_id: '00000000-0000-4000-8000-00000000dead' })).reason, 'operation_not_found');
  await assert.rejects(alternatives({ facility_id: h.FAC_CDI, alternatives: [{ label: 'A', term_months: 36 }] }), (e) => e.status === 400, 'o custo é obrigatório, inclusive zero');
  await assert.rejects(alternatives(one({ spread_pct_year: '-1' })), (e) => e.status === 400);
  await assert.rejects(call('POST', 'economic-scenarios/alternatives', { args: one({ term_months: 36 }), kind: 'x' }), (e) => e.status === 400);
});

test('alternativas no agente: valor que a pessoa não escreveu não entra na conta', async () => {
  const input = { facility_id: h.FAC_CDI, cdi_pct: '12', alternatives: [{ label: 'Alongar', term_months: 36, cost_brl: 0 }] };
  const tool = (texts) => economicAgentTools({ token: 'user-jwt', organizationId: h.ORG, entityId: h.ENT, entityLabel: 'x', asOf: h.TODAY, declared: declaredContext(DECLARED), userTexts: texts }).compare_debt_alternatives;
  assert.equal((await tool(['Alongue essa dívida.']).execute(input)).error, 'assumption_not_declared');
  const out = await tool(['E se eu alongar para 36 meses com CDI a 12%, sem custo?']).execute(input);
  assert.equal(out.coverage, 'calculated');
  assert.ok(out.blocks.some((block) => block.type === 'table') && out.blocks.some((block) => block.type === 'chart'));
});

// Operação em IPCA com contrato completo: o saldo e o cronograma vêm do registro, o índice publicado vem da leitura do BCB.
const FAC_IPCA = '00000000-0000-4000-8000-0000000000f9', CONTRACT_IPCA = '00000000-0000-4000-8000-0000000000c9';
function ipcaStore({ terms = {} } = {}) {
  const month = (offset) => { const d = new Date(`${h.TODAY.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + offset); return `${d.toISOString().slice(0, 7)}-10`; };
  h.state.facilities.push({ id: FAC_IPCA, organization_id: h.ORG, legal_entity_id: h.ENT, contract_id: CONTRACT_IPCA, provider_id: h.PROVIDER_A, kind: 'debenture', currency: 'BRL', indexer: 'ipca', spread_pct_year: '6.0000', approved_limit: '1500000.00',
    starts_on: month(-14), maturity_on: month(22), amortization: 'sac', status: 'active', name: 'Debênture IPCA', created_at: '2026-01-02T10:00:00Z', updated_at: '2026-01-02T10:00:00Z' });
  h.state.versions.push({ contract_id: CONTRACT_IPCA, organization_id: h.ORG, version: 1, effective_from: '2026-01-01', recorded_at: '2026-01-02T10:00:00Z',
    terms: { indexer: 'ipca', spread_pct_year: 6, ipca_convention: 'ipca_monthly_lag_real_12m_v1', ipca_lag_months: 1, ipca_negative_policy: 'floor_zero', amortization: 'sac', currency: 'BRL', payment_schedule: 'Mensal; sem carência; pagamento: no fim do período', ...terms } });
  h.state.balances.push({ facility_id: FAC_IPCA, organization_id: h.ORG, as_of: h.TODAY, recorded_at: `${h.TODAY}T00:00:01Z`, outstanding_amount: '1200000.00' });
}

test('operações em IPCA: entram na lista com a estrutura do contrato, ou dizem que está incompleta', async () => {
  ipcaStore();
  const listed = async () => { const out = await call('GET', 'economic-scenarios/operations'); return { row: out.operations.find((item) => item.facility_id === FAC_IPCA), other: out.other_indexers }; };
  const { row, other } = await listed();
  assert.deepEqual([row.indexer, row.status, row.outstanding, row.structure.system, row.structure.rate], ['ipca', 'available', '1200000.00', 'sac', { kind: 'ipca', spread_pct_year: '6' }]);
  assert.ok(row.structure.term_months >= 22 && row.structure.term_months <= 23);
  assert.equal(other, 0);
  h.state.versions.at(-1).terms.ipca_lag_months = null;
  assert.deepEqual([(await listed()).row.status, (await listed()).row.structure], ['incomplete', null]);
});

test('alternativas em IPCA: índice publicado e acumulado de 12 meses, ou o IPCA que a pessoa informar; nada gravado', async () => {
  ipcaStore();
  const args = { facility_id: FAC_IPCA, alternatives: [{ label: 'Amortizar', prepayment_brl: 200000, cost_brl: 0 }, { label: 'Prefixar', fixed_rate_pct_year: '11', cost_brl: 1500 }] };
  const out = await alternatives(args, {});
  assert.deepEqual([out.status, out.persistence, out.model_used, h.state.writes], ['calculated', 'not_persisted', false, 0], out.reason_text);
  const { data } = out;
  // 0,40% ao mês publicado: 1,004^12 − 1.
  assert.deepEqual([data.ipca.basis, data.ipca.annual_pct, data.ipca.index_read, data.cdi, data.schedule_basis], ['observed', '4.9070', true, undefined, 'contract']);
  assert.deepEqual([data.current.outstanding_brl, data.alternatives[0].balance_after_brl, data.alternatives[1].upfront_brl], ['1200000.00', '1000000.00', '1500.00']);
  assert.ok(Number(data.alternatives[0].delta.interest_and_cost_brl) < 0);
  const typed = await alternatives({ ...args, ipca_pct: '8' }, {});
  assert.deepEqual([typed.data.ipca.basis, typed.data.ipca.annual_pct, typed.data.ipca.from], ['declared', '8', null]);
  assert.ok(Number(typed.data.current.interest_brl) > Number(data.current.interest_brl));
  assert.equal(typed.data.alternatives[1].interest_brl, data.alternatives[1].interest_brl, 'a prefixada não muda com o IPCA');
});

test('alternativas em IPCA: sem índice lido só calcula com o IPCA informado, e índice de outra operação é recusado', async () => {
  ipcaStore();
  h.state.bcb = 'ipca_unavailable';
  const args = { facility_id: FAC_IPCA, alternatives: [{ label: 'Alongar', term_months: 36, cost_brl: 0 }] };
  const down = await alternatives(args, {});
  assert.deepEqual([down.status, down.reason, down.data], ['not_calculated', 'ipca_unavailable', null]);
  assert.match(down.reason_text, /Informe o IPCA/);
  const typed = await alternatives({ ...args, ipca_pct: '5' }, {});
  assert.deepEqual([typed.status, typed.data.ipca.index_read, typed.data.ipca.published_through], ['calculated', false, null]);
  assert.equal((await alternatives({ ...args, cdi_pct: '12' }, {})).reason, 'index_mismatch');
  assert.equal((await alternatives({ facility_id: h.FAC_CDI, ipca_pct: '5', alternatives: args.alternatives })).reason, 'index_mismatch');
  assert.equal((await alternatives({ ...args, ipca_pct: '5', alternatives: [{ label: 'Spread', spread_pct_year: '2', cost_brl: 0 }] }, {})).reason, 'rate_invalid');
});

test('alternativas em IPCA no agente: IPCA e juros que a pessoa não escreveu não entram na conta', async () => {
  ipcaStore();
  const input = { facility_id: FAC_IPCA, ipca_pct: '5', alternatives: [{ label: 'Juros', real_rate_pct_year: '5.5', cost_brl: 0 }] };
  const tool = (texts) => economicAgentTools({ token: 'user-jwt', organizationId: h.ORG, entityId: h.ENT, entityLabel: 'x', asOf: h.TODAY, declared: declaredContext({}), userTexts: texts }).compare_debt_alternatives;
  assert.equal((await tool(['E se o banco baixar os juros da debênture?']).execute(input)).error, 'assumption_not_declared');
  const out = await tool(['E se a debênture cair para IPCA + 5,5% com inflação de 5%, sem custo?']).execute(input);
  assert.equal(out.coverage, 'calculated');
  assert.ok(out.blocks.some((block) => block.type === 'table' && block.rows.some((row) => row.effect === 'Juros, correção e custo até o fim')));
  assert.doesNotMatch(JSON.stringify(out.blocks), /CDI|melhor|recomenda-se/);
});

// Prefixada: taxa e parcelas do cadastro, contagem de dias da pessoa.
function fixedStore({ months = 10, principal = '50000.00' } = {}) {
  Object.assign(h.state.facilities.find((row) => row.id === h.FAC_PRE), { rate_pct_year: '15.0000', amortization: 'sac', starts_on: '2025-01-15', schedule_version: 1 });
  const at = (offset) => { const d = new Date(`${h.TODAY.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + offset); return `${d.toISOString().slice(0, 7)}-15`; };
  h.state.repayments = Array.from({ length: months }, (_, i) => ({ facility_id: h.FAC_PRE, organization_id: h.ORG, schedule_version: 1, due_on: at(i + 1), principal_amount: principal, recorded_at: '2026-10-01T09:00:00Z' }));
  h.state.balances.push({ facility_id: h.FAC_PRE, organization_id: h.ORG, as_of: h.TODAY, recorded_at: `${h.TODAY}T00:00:01Z`, outstanding_amount: '500000.00' });
}

test('operação prefixada: entra com a taxa e as parcelas do registro; parcelas que não cobrem o saldo dizem isso', async () => {
  fixedStore();
  const listed = async () => (await call('GET', 'economic-scenarios/operations')).operations.find((row) => row.facility_id === h.FAC_PRE);
  const row = await listed();
  assert.deepEqual([row.indexer, row.status, row.outstanding, row.structure.system, row.structure.rate], ['pre', 'available', '500000.00', 'sac', { kind: 'fixed', annual_pct: '15' }]);
  assert.equal(row.structure.term_months, 10);
  h.state.repayments.pop();
  assert.deepEqual([(await listed()).status, (await listed()).structure], ['schedule_short', null]);
});

test('alternativas em prefixada: exige a contagem de dias, não aceita índice e nada é gravado', async () => {
  fixedStore();
  const args = { facility_id: h.FAC_PRE, fixed_rate_basis: 'business_252', alternatives: [{ label: 'Taxa menor', fixed_rate_pct_year: '13.5', cost_brl: 2000 }, { label: 'Alongar', term_months: 24, cost_brl: 0 }] };
  const out = await alternatives(args, {});
  assert.deepEqual([out.status, out.persistence, out.model_used, h.state.writes], ['calculated', 'not_persisted', false, 0], out.reason_text);
  const { data } = out;
  assert.deepEqual([data.fixed_basis, data.schedule_basis, data.cdi, data.ipca, data.current.payments_count, data.alternatives[1].payments_count], ['business_252', 'registered', undefined, undefined, 10, 24]);
  assert.ok(Number(data.alternatives[0].interest_brl) < Number(data.current.interest_brl) && Number(data.alternatives[1].interest_brl) > Number(data.current.interest_brl));
  const { fixed_rate_basis: _basis, ...without } = args;
  const asked = await alternatives(without, {});
  assert.deepEqual([asked.reason, asked.data], ['basis_required', null]);
  assert.match(asked.reason_text, /como o contrato conta os juros/);
  assert.equal((await alternatives({ ...args, ipca_pct: '5' }, {})).reason, 'index_mismatch');
  assert.equal((await alternatives({ facility_id: h.FAC_CDI, cdi_pct: '12', fixed_rate_basis: 'business_252', alternatives: [{ label: 'A', term_months: 36, cost_brl: 0 }] })).reason, 'basis_not_applicable');
  assert.equal((await alternatives({ ...args, alternatives: [{ label: 'CDI', spread_pct_year: '2', cost_brl: 0 }] }, {})).reason, 'rate_invalid', 'trocar prefixada por CDI não é calculado');
  h.state.repayments.pop();
  assert.match((await alternatives(args, {})).reason_text, /não cobrem o saldo/);
});

test('alternativas em prefixada no agente: a contagem de dias precisa ter sido dita pela pessoa', async () => {
  fixedStore();
  const input = { facility_id: h.FAC_PRE, fixed_rate_basis: 'business_252', alternatives: [{ label: 'Taxa menor', fixed_rate_pct_year: '13.5', cost_brl: 0 }] };
  const tool = (texts) => economicAgentTools({ token: 'user-jwt', organizationId: h.ORG, entityId: h.ENT, entityLabel: 'x', asOf: h.TODAY, declared: declaredContext({}), userTexts: texts }).compare_debt_alternatives;
  const guessed = await tool(['E se o financiamento cair para 13,5% ao ano, sem custo?']).execute(input);
  assert.equal(guessed.error, 'assumption_not_declared');
  assert.match(guessed.coverage_gaps[0], /contagem de dias/);
  const out = await tool(['E se o financiamento cair para 13,5% ao ano, sem custo? O contrato usa base 252.']).execute(input);
  assert.equal(out.coverage, 'calculated');
  assert.doesNotMatch(JSON.stringify(out.blocks), /CDI|IPCA|melhor/);
});

test('taxa com três ou quatro casas digitada na tela vale como decimal, não como milhar', async () => {
  ipcaStore();
  for (const rate of ['5.125', '6.0125']) {
    const out = await alternatives({ facility_id: FAC_IPCA, ipca_pct: rate, discount_rate_pct_year: '12.6825', alternatives: [{ label: 'Spread', real_rate_pct_year: '5.875', cost_brl: 0 }] }, {});
    assert.deepEqual([out.status, out.data?.ipca.annual_pct, out.data?.discount_pct_year], ['calculated', rate, '12.6825'], out.reason_text);
  }
  const cdi = await alternatives({ facility_id: h.FAC_CDI, cdi_pct: '14.125', alternatives: [{ label: 'Spread', spread_pct_year: '1.375', cost_brl: 0 }] });
  assert.deepEqual([cdi.status, cdi.data?.cdi.annual_pct], ['calculated', '14.125']);
  const compare = await call('POST', 'economic-scenarios/compare', { kind: 'ipca', args: { scenarios: [{ label: 'Base', ipca_annual_pct: '4.125' }, { label: 'Alta', ipca_annual_pct: '6.0125' }] } });
  assert.equal(compare.status, 'calculated', compare.reason ?? '');
});

test('propostas do plano de caixa: pedir o dado só cabe enquanto a instituição pode enviar nova versão', async () => {
  const [open, closed] = ['00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000d2'];
  const [short, whole, late] = ['e1', 'e2', 'e3'].map((end) => `00000000-0000-4000-8000-0000000000${end}`);
  const terms = { offered_amount: 900000, interest_rate_month: 1.25, term_months: 24, amortization: 'price' };
  h.state.rfqs = [{ id: open, title: 'Renovação', status: 'collecting' }, { id: closed, title: 'Giro', status: 'comparing' }];
  h.state.proposals = [[short, open], [whole, open], [late, closed]].map(([id, rfq_id]) => ({ id, rfq_id, provider_id: `p-${id.slice(-2)}`, status: 'submitted', current_version: 1 }));
  h.state.proposalVersions = [[short, terms], [whole, { ...terms, index: 'pre', grace_months: 0 }], [late, terms]].map(([proposal_id, row]) => ({ proposal_id, version: 1, terms: row, submitted_at: `${h.TODAY}T12:00:00Z`, rfq_revision: 1 }));
  const { proposals } = await call('GET', 'economic-scenarios/proposals', undefined, { as_of: h.TODAY });
  const of = (id) => { const row = proposals.find((item) => item.id === id); return [row.problem, row.can_ask]; };
  assert.deepEqual(of(short), ['Falta a instituição informar: indexador e carência.', true]);
  assert.deepEqual(of(whole), [null, false]);
  assert.deepEqual(of(late), ['Falta a instituição informar: indexador e carência.', false]);
});

test('operações que uma proposta pode quitar: as em reais de qualquer índice, sem linha de garantia nem outra moeda', async () => {
  const like = h.state.facilities.find((row) => row.id === h.FAC_CDI), id = (end) => `00000000-0000-4000-8000-0000000000${end}`;
  h.state.facilities.push({ ...like, id: id('a7'), name: 'Financiamento TJLP', indexer: 'tjlp', contract_id: null }, { ...like, id: id('a8'), name: 'Fianças', kind: 'guarantee_line', indexer: 'pre', contract_id: null }, { ...like, id: id('a9'), name: 'Loan', currency: 'USD', indexer: 'sofr', contract_id: null });
  const { operations } = await call('GET', 'economic-scenarios/proposals', undefined, { as_of: h.TODAY });
  assert.deepEqual(operations.map((row) => row.facility_id).sort(), [h.FAC_CDI, h.FAC_CDI2, h.FAC_PRE, id('a7')].sort());
});

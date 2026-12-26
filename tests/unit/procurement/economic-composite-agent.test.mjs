import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinanceEconomicAgent, economicAgentTools } from '../../../lib/api/domains/finance-economic-agent.mjs';
import { periodSaid } from '../../../lib/api/domains/finance-agent-proposal-coverage.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
h.installFetch();
const { ORG, ENT, TODAY, state } = h;
const FAC_USD = '00000000-0000-4000-8000-0000000000f9';
const addUsd = (over = {}) => {
  state.facilities.push({ id: FAC_USD, organization_id: ORG, legal_entity_id: ENT, contract_id: null, provider_id: h.PROVIDER_A, kind: 'term_loan', currency: 'USD', indexer: 'pre', approved_limit: '2000000.00', maturity_on: '2030-06-30', status: 'active', name: 'Trade finance USD', schedule_version: 1, created_at: '2026-01-01T00:00:00Z', ...over });
  state.balances.push({ facility_id: FAC_USD, organization_id: ORG, as_of: TODAY, recorded_at: `${TODAY}T08:00:00Z`, outstanding_amount: '1000000.00' });
  const y = Number(TODAY.slice(0, 4)) + 1;
  state.repayments.push({ facility_id: FAC_USD, schedule_version: 1, due_on: `${y}-01-15`, principal_amount: '250000.00' }, { facility_id: FAC_USD, schedule_version: 1, due_on: `${y}-03-15`, principal_amount: '250000.00' }, { facility_id: FAC_USD, schedule_version: 1, due_on: `${y + 2}-06-15`, principal_amount: '500000.00' });
};

async function ask(provider, content = 'E se o dólar for a R$ 6,00?') {
  const text = JSON.stringify({ organization_id: ORG, legal_entity_id: ENT, as_of: TODAY, messages: [{ role: 'user', content }] });
  const req = Object.assign(Readable.from([text]), { method: 'POST', url: '/api/finance/economic-agent/ask', headers: { 'content-length': String(Buffer.byteLength(text)) } });
  const res = { headers: {}, writableEnded: false, setHeader() {}, end(v) { this.payload = JSON.parse(v); this.writableEnded = true; } };
  await handleFinanceEconomicAgent(req, res, { resource: 'economic-agent', sub: 'ask', token: 'user-jwt', session: { user: { id: h.ACTOR } }, headers: {}, env: {}, provider });
  return res.payload;
}

const cov = () => { state.obligations.push({ id: 'ob1', title: 'Cobertura de juros', kind: 'financial_covenant', status: 'active' }); state.covenants.push({ obligation_id: 'ob1', metric: 'interest_coverage', operator: 'ge', threshold: '1.5', unit: 'ratio', currency: null }); };
const compose = async (input, text) => {
  let result;
  const r = await ask(h.scriptedProvider([h.toolCall('compare_composite_scenarios', input), (o) => { result = h.lastToolResult(o); return h.answer('Quadro lido.'); }]), text);
  return { r, result };
};
const TEXT = 'Compare dólar a 6,00 e queda de 10 e 25 por cento do EBITDA. Meu EBITDA é 3000000 e os juros são 1600000.';
const FX = { scenarios: [{ label: 'Dólar 6,00', rate: '6.00' }] };
const CV = { covenant_title: 'Cobertura de juros', form: 'ebitda_over_denominator', ebitda_brl: 3000000, denominator_brl: 1600000, shocks_pct: [-10, -25] };

test('quadro composto: câmbio e covenant × EBITDA por natureza, sem total entre canais', async () => {
  h.reset(); addUsd(); cov();
  const { r, result } = await compose({ fx: FX, covenant_ebitda: CV }, TEXT);
  const groups = Object.fromEntries(result.data.board.groups.map((g) => [g.nature, g]));
  assert.deepEqual(Object.keys(groups).sort(), ['covenant', 'future_principal', 'translated_balance']);
  const bal = groups.translated_balance.rows;
  assert.equal(bal.find((x) => x.scenario === 'Dólar 6,00').value, '6000000.00');
  assert.equal(groups.future_principal.rows.find((x) => x.scenario === 'Dólar 6,00').value, '3000000.00');
  assert.notEqual(groups.future_principal.rows[1].value, groups.translated_balance.rows[1].value);
  const ratios = Object.fromEntries(groups.covenant.rows.map((x) => [x.scenario, x.value]));
  assert.equal(ratios['Valores informados'], '1.8750');
  assert.equal(ratios['EBITDA -25%'], '1.4063');
  assert.ok(result.data.board.groups.every((g) => g.aggregation === 'not_valid_across_channels'));
  assert.equal(JSON.stringify(result.data).includes('"total"'), false);
  const text = JSON.stringify(r);
  assert.match(text, /Não há total entre canais/);
  assert.match(text, /Não modelado: .*hedge/);
  assert.equal(state.writes, 0);
});

test('canal sem hipótese escrita pela pessoa fica de fora e declarado; os demais seguem', async () => {
  h.reset(); addUsd(); cov();
  const { result } = await compose({ fx: { scenarios: [{ label: 'Dólar 7,50', rate: '7.50' }] }, covenant_ebitda: CV }, TEXT);
  assert.equal(result.data.channels.fx.status, 'assumption_not_declared');
  assert.ok(result.coverage_gaps.some((g) => /compare_fx_scenarios.*não informou/.test(g)));
  assert.deepEqual(result.data.board.groups.map((g) => g.nature), ['covenant']);
  assert.equal(result.coverage, 'partial');
});

test('nenhum canal calculável: erro explícito, sem quadro vazio', async () => {
  h.reset(); addUsd();
  const { result } = await compose({ fx: { scenarios: [{ label: 'Dólar 7,50', rate: '7.50' }] } }, 'Qual o efeito do câmbio?');
  assert.equal(result.error, 'no_calculable_channel');
});

test('entrada vazia, bloco desconhecido ou sub-entrada inválida é recusada pelo esquema fechado', () => {
  const tools = economicAgentTools({ token: 'user-jwt', organizationId: ORG, entityId: ENT, entityLabel: 'Vitta', asOf: TODAY, declared: {}, userTexts: [] });
  const { validate } = tools.compare_composite_scenarios.schema;
  assert.equal(validate({}).success, false);
  assert.equal(validate({ outro: {} }).success, false);
  assert.equal(validate({ fx: { scenarios: [] } }).success, false);
  assert.equal(validate({ fx: FX }).success, true);
  assert.equal(validate({ fx: FX, covenant_ebitda: { ...CV, extra: 1 } }).success, false);
});

// ---- Covenant com todos os fatores: a mesma conta do cenário combinado da tela.
const clause = (title, metric, operator, threshold, group = false) => { state.obligations.push({ id: 'ob2', title, kind: 'financial_covenant', status: 'active', legal_entity_id: group ? null : ENT }); state.covenants.push({ obligation_id: 'ob2', metric, operator, threshold, unit: 'ratio', currency: null }); };
const DEBT = 'Dívida líquida / EBITDA';
const debtInput = (over = {}) => ({ fx: { scenarios: [{ label: 'Dólar a R$ 6', rate: '6.00' }] }, covenant_ebitda: { covenant_title: DEBT, form: 'denominator_over_ebitda', ebitda_brl: 10000000, denominator_brl: 25000000, shocks_pct: [-20], scenarios: [{ label: 'Dólar a R$ 6', ebitda_pct: -20 }], ...over } });
const DEBT_TEXT = 'Com dólar a 6,00 e EBITDA 20% menor, como fica o covenant de dívida? EBITDA de 10.000.000 e dívida líquida de 25.000.000.';

test('covenant de dívida com dólar e EBITDA no mesmo cenário: índice, situação e premissa saem do motor', async () => {
  h.reset(); addUsd(); clause(DEBT, null, 'le', '3');
  const { r, result } = await compose(debtInput(), DEBT_TEXT);
  const all = result.data.covenant_all_factors;
  assert.deepEqual([all.scenarios, all.cells.map((c) => [c.value, c.denominator, c.status])], [['Valores informados', 'Dólar a R$ 6'], [['2.5000', '25000000.00', 'within'], ['3.2500', '26000000.00', 'beyond']]]);
  assert.equal(result.data.board.groups.find((g) => g.nature === 'covenant').rows.find((x) => x.role === 'scenario').value, '3.1250', 'só com o EBITDA');
  assert.equal(result.coverage_gaps.some((g) => /só considerou o EBITDA/.test(g)), false);
  const text = JSON.stringify(r).replace(/\u00a0/g, ' ');
  assert.match(text, /com todos os fatores: limite ≤ 3/);
  assert.match(text, /R\$ 26\.000\.000,00/);
  assert.match(text, /Supõe que a dívida declarada inclui essas operações\. Não confirma conformidade/);
  assert.match(text, /canal: Câmbio/);
});

test('covenant do grupo: a conta vem parcial, e a lacuna diz por quê', async () => {
  h.reset(); addUsd(); clause(DEBT, null, 'le', '4', true);
  const { result } = await compose(debtInput(), DEBT_TEXT);
  assert.deepEqual(result.data.covenant_all_factors.cells.map((c) => c.status), ['within', 'partial']);
  assert.ok(result.coverage_gaps.some((g) => /covenant do grupo: só entram as operações desta empresa\. O cenário combinado da página Cenários soma as outras empresas/.test(g)));
  assert.equal(result.coverage, 'partial');
});

test('covenant de uma empresa com dólar numa unidade: a conta vem parcial, e a lacuna diz onde está o que faltou', async () => {
  h.reset(); addUsd(); clause(DEBT, null, 'le', '4');
  assert.deepEqual((await compose(debtInput(), DEBT_TEXT)).result.data.covenant_all_factors.cells.map((c) => c.status), ['within', 'within']);
  const unit = '00000000-0000-4000-8000-0000000000e8', usd = h.state.facilities.find((row) => row.currency === 'USD');
  h.state.entities.push({ id: unit, legal_name: 'Filial Campinas', short_name: 'Campinas', parent_id: h.ENT });
  h.state.facilities.push({ ...usd, id: '00000000-0000-4000-8000-0000000000f8', name: 'Dólar da filial', legal_entity_id: unit });
  const { result } = await compose(debtInput(), DEBT_TEXT);
  assert.deepEqual(result.data.covenant_all_factors.cells.map((c) => c.status), ['within', 'partial']);
  assert.ok(result.coverage_gaps.some((g) => /parcial: 1 operação ficou fora \(em unidades desta empresa\)\. O cenário combinado da página Cenários soma as unidades\./.test(g)), JSON.stringify(result.coverage_gaps));
});

test('cenários com nomes diferentes ou sem nome não se juntam, e a resposta diz que só o EBITDA entrou', async () => {
  h.reset(); addUsd(); clause(DEBT, null, 'le', '3');
  const other = await compose(debtInput({ scenarios: [{ label: 'Outro', ebitda_pct: -20 }] }), DEBT_TEXT);
  assert.equal(other.result.data.covenant_all_factors, undefined);
  assert.ok(other.result.coverage_gaps.some((g) => /não são os mesmos/.test(g)));
  const { scenarios: _none, ...unnamed } = debtInput().covenant_ebitda;
  const plain = await compose({ ...debtInput(), covenant_ebitda: unnamed }, DEBT_TEXT);
  assert.ok(plain.result.coverage_gaps.some((g) => /sem CDI nem dólar/.test(g)));
});

test('sem mudança no EBITDA, zero não é hipótese; período do covenant precisa ter sido dito', async () => {
  h.reset(); addUsd(); clause(DEBT, null, 'le', '3');
  const still = { shocks_pct: [0], scenarios: [{ label: 'Dólar a R$ 6', ebitda_pct: 0 }] };
  const said = 'Com dólar a 6,00, como fica o covenant de dívida? EBITDA anual de 10.000.000 e dívida líquida de 25.000.000.';
  const { result } = await compose(debtInput(still), said);
  assert.deepEqual(result.data.covenant_all_factors.cells.map((c) => c.value), ['2.5000', '2.6000']);
  assert.deepEqual(result.data.board.groups.find((g) => g.nature === 'covenant').rows.map((x) => x.role), ['base'], 'choque zero não vira cenário');
  assert.equal((await compose(debtInput({ ...still, denominator_months: 12 }), said)).result.data.channels.covenant_ebitda.status, 'declared_premises', '"anual" declara 12 meses');
  assert.equal((await compose(debtInput({ ...still, denominator_months: 6 }), said)).result.data.channels.covenant_ebitda.status, 'assumption_not_declared');
});

test('período dito: por extenso, em meses ou no campo; outro número igual não conta', () => {
  for (const text of ['despesa dos últimos 12 meses', 'EBITDA anual', '{"denominator_months":12}', '{"period_months": 12}']) assert.equal(periodSaid([text], 12), true, text);
  for (const text of ['CDI a 12%', 'dólar a 6,12 meses', '112 meses', '{"denominator_months":120}']) assert.equal(periodSaid([text], 12), false, text);
  assert.equal(periodSaid(['dólar a 6,00'], 6), false);
  assert.equal(periodSaid(['no primeiro semestre'], 6), true);
});

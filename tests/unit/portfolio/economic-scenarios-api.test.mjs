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

test('combinado: fator sem dado sai com motivo e não derruba os outros', async () => {
  const out = await combined({ alternatives: [{ label: 'Alta', shock_pp: '1', shock_pct: '10' }] }, PREMISES);
  assert.equal(out.status, 'calculated');
  assert.deepEqual(out.steps.map((s) => [s.step, s.status, s.reason]), [['rates', 'calculated', null], ['fx', 'not_calculated', 'no_fx_exposure']]);
  assert.ok(out.summary.rows.every((r) => !r.id.startsWith('fx')));
  assert.equal(scenarioRefusalText('no_fx_exposure'), 'Nenhuma operação em dólar registrada nesta entidade.');
});

test('combinado: pedido incompleto, aberto ou fora do escopo é recusado antes do cálculo', async () => {
  await assert.rejects(combined({ alternatives: [{ label: 'A', ipca_annual_pct: '7' }] }), (e) => e.status === 400 && e.code === 'invalid_combined_scenario' && /IPCA da base/.test(e.message));
  await assert.rejects(combined({ alternatives: [{ label: 'A', hedge: '1' }] }), (e) => e.status === 400 && e.code === 'invalid_scenario_request');
  await assert.rejects(combined(undefined), (e) => e.status === 400);
  await assert.rejects(call('POST', 'economic-scenarios/combined', { scenario: { alternatives: [{ label: 'A', shock_pp: '1' }] }, legal_entity_id: h.ENT }), (e) => e.status === 400);
  await assert.rejects(call('POST', 'economic-scenarios/combined', { scenario: { alternatives: [{ label: 'A', shock_pp: '1' }] } }, { legal_entity_id: '00000000-0000-4000-8000-00000000dead' }), (e) => e.status === 404);
});

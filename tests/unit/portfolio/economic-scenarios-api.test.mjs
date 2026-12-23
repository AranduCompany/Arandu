import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import { SCENARIO_KINDS, scenarioApplicable, scenarioRefusalText } from '../../../lib/finance/economic-scenario-kinds.mjs';
import { INVESTIGATION_TOOLS, OBJECTIVE_KINDS } from '../../../lib/api/domains/finance-economic-investigations.mjs';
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

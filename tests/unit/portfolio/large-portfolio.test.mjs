// Carteira grande (ARA-44, ARA-34): cada leitura declara um limite de operações, e a fonte recusa endereços longos. Uma lista de 450
// operações num endereço só derrubava o retrato do Twin, a Central e as conciliações. Rede simulada, registros SINTÉTICOS.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import { economicAgentTools } from '../../../lib/api/domains/finance-economic-agent.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

// O PostgREST repete o endereço num cabeçalho, e o cliente recusa cabeçalhos acima de 16 KB.
const ADDRESS_LIMIT = 8000;
const uuid = (prefix, n) => `${prefix}-0000-4000-8000-${String(n).padStart(12, '0')}`;
const originalFetch = globalThis.fetch;
test.after(() => { globalThis.fetch = originalFetch; });
const portfolio = (count) => {
  const [facility] = h.state.facilities, [balance] = h.state.balances, [version] = h.state.versions;
  h.state.facilities = Array.from({ length: count }, (_, n) => ({ ...facility, id: uuid('10000000', n), contract_id: uuid('20000000', n), name: `Operação ${n}` }));
  h.state.balances = h.state.facilities.map((row) => ({ ...balance, facility_id: row.id }));
  h.state.versions = h.state.facilities.map((row) => ({ ...version, contract_id: row.contract_id }));
  h.state.payments = h.state.facilities.map((row, n) => ({ id: uuid('30000000', n), facility_id: row.id, entry_kind: 'payment', reverses_payment_id: null, competence: `${h.TODAY.slice(0, 7)}-01`, paid_on: `${h.TODAY.slice(0, 7)}-01`, currency: 'BRL',
    principal_amount: '0.00', interest_amount: '10.00', monetary_correction_amount: null, fees_amount: null, charges_amount: null, verification_status: 'verified', recorded_at: `${h.TODAY.slice(0, 7)}-01T00:00:00Z` }));
};
beforeEach(() => { h.reset(); h.installFetch(); });

async function call(resource, params = {}) {
  const req = Object.assign(Readable.from([]), { method: 'GET', url: `/api/finance/${resource}?${new URLSearchParams({ organization_id: h.ORG, ...params })}`, headers: {} });
  const res = { headers: {}, setHeader(key, value) { this.headers[key] = value; }, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, resource, h.deps);
  return res.payload;
}
const longest = () => h.state.sent.reduce((top, { url }) => (url.length > top.length ? url : top), '');

test('1.200 operações: as leituras da empresa e do grupo não montam endereço que a fonte recusa', async () => {
  portfolio(1200);
  for (const resource of ['economic-twin/di-exposures', 'economic-twin/structure', 'economic-twin/changes', 'economic-twin/calendar', 'economic-report', 'data-quality', 'balance-reconciliation', 'spend/history']) {
    for (const scope of [{ legal_entity_id: h.ENT }, {}]) {
      h.state.sent = [];
      const failure = await call(resource, scope).then(() => null, (error) => error);
      assert.ok(longest().length < ADDRESS_LIMIT, `${resource} ${JSON.stringify(scope)}: ${longest().length} em ${longest().slice(0, 140)}`);
      // A exposição ao CDI é sempre de uma empresa; as demais leituras têm de responder.
      assert.equal(failure?.status, resource.endsWith('di-exposures') && !scope.legal_entity_id ? 400 : undefined, `${resource} ${JSON.stringify(scope)}: ${failure?.message}`);
    }
  }
});

test('o que se lê com 1.200 operações é a carteira inteira', async () => {
  portfolio(1200);
  const history = await call('spend/history', { legal_entity_id: h.ENT });
  assert.equal(history.currencies[0].cost_total, '12000.00');
  const twin = await call('economic-twin/di-exposures', { legal_entity_id: h.ENT });
  assert.equal(twin.exposures.length, 1200);
});

test('ferramentas do agente com 490 operações: nenhuma lista de operações vai inteira no endereço', async () => {
  portfolio(490);
  const tools = economicAgentTools({ token: 'user-jwt', organizationId: h.ORG, entityId: h.ENT, asOf: h.TODAY });
  const past = economicAgentTools({ token: 'user-jwt', organizationId: h.ORG, entityId: h.ENT, asOf: '2026-09-30' });
  for (const set of [tools, past]) {
    for (const name of ['get_facilities', 'get_di_exposures', 'get_ipca_exposures', 'get_fx_exposures', 'get_realized_payments', 'get_payment_divergences', 'get_financial_performance', 'get_financial_costs', 'get_debt_service_profile', 'get_projected_debt_service', 'get_capital_structure', 'get_liquidity_commitments', 'get_twin_changes', 'get_data_quality', 'get_company_context']) {
      h.state.sent = [];
      await set[name].execute({}).catch(() => null);
      assert.ok(longest().length < ADDRESS_LIMIT, `${name}: ${longest().length} em ${longest().slice(0, 140)}`);
    }
  }
});

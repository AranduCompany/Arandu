import test from 'node:test';
import assert from 'node:assert/strict';
import { economicAgentTools, declaredContext } from '../../../lib/api/domains/finance-economic-agent.mjs';
import { prepareSgsCapture } from '../../../lib/finance/sgs-capture.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

const rows = (pairs) => pairs.map(([competence, valor]) => ({ data: `01/${competence.slice(5)}/${competence.slice(0, 4)}`, valor }));
const capture = (collectedAt, pairs) => {
  const prepared = prepareSgsCapture({ seriesId: 433, from: '2024-10-01', through: collectedAt.slice(0, 10), rows: rows(pairs), collectedAt,
    originUrl: 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.433/dados' });
  return { ...prepared, collected_at: collectedAt };
};
const tools = (asOf) => economicAgentTools({ token: 'user-jwt', organizationId: h.ORG, entityId: h.ENT, entityLabel: 'Sintética', asOf, declared: declaredContext(), userTexts: [] });
const exposures = async (asOf) => (await tools(asOf).get_ipca_exposures.execute({}));

function setup() {
  h.reset(); h.installFetch();
  process.env.SUPABASE_URL = 'https://supabase.example.invalid';
  process.env.SUPABASE_ANON_KEY = 'test-anon-key';
  const contract = '00000000-0000-4000-8000-0000000000c9';
  h.state.facilities.push({ id: '00000000-0000-4000-8000-0000000000f9', organization_id: h.ORG, legal_entity_id: h.ENT, contract_id: contract, provider_id: h.PROVIDER_A,
    kind: 'debenture', currency: 'BRL', indexer: 'ipca', spread_pct_year: '6.0000', approved_limit: '1000000.00', starts_on: '2026-01-15', maturity_on: '2027-03-15',
    amortization: 'bullet', status: 'active', name: 'Debênture sintética', created_at: '2026-01-01T00:00:00Z' });
  h.state.versions.push({ contract_id: contract, organization_id: h.ORG, version: 1, effective_from: '2026-01-01', recorded_at: '2026-01-02T10:00:00Z',
    terms: { indexer: 'ipca', spread_pct_year: 6, ipca_convention: 'ipca_monthly_lag_real_12m_v1', ipca_lag_months: 1, ipca_negative_policy: 'allowed', amortization: 'bullet', currency: 'BRL', payment_schedule: 'Mensal; sem carência; pagamento: no fim do período' } });
}

test('corte passado usa só capturas coletadas até o corte, sem consultar o BCB', async () => {
  setup();
  const early = capture('2026-03-10T12:00:00.000Z', [['2026-01', '0.30'], ['2026-02', '0.40']]);
  const late = capture('2026-06-10T12:00:00.000Z', [['2026-01', '0.99'], ['2026-02', '0.40'], ['2026-03', '0.50']]);
  h.state.stored = [late, early].map((c) => ({ ...c, series_id: 433, requested_from: c.from ?? '2024-10-01', requested_through: c.through ?? c.collected_at.slice(0, 10) }));
  const result = await exposures('2026-04-30');
  assert.equal(result.data.observation_status, 'replayed');
  const text = JSON.stringify(result.blocks);
  assert.match(text, /competência 2026-02/, 'a competência 2026-03 só foi capturada depois do corte');
  assert.doesNotMatch(text, /competência 2026-03/);
  assert.match(text, /não prova a data de divulgação/);
  const source = result.sources.find((x) => x.source_id === 'series:sgs-433');
  assert.equal(source.first_known_at, '2026-03-10T12:00:00.000Z');
  assert.equal(source.last_known_at, '2026-03-10T12:00:00.000Z', 'a revisão de junho não é conhecida em abril');
  assert.equal(source.publication_history, 'unknown');
  assert.ok(!h.state.sent.some((u) => String(u).includes('sgs.433')), 'nenhuma consulta ao vivo para data passada');
});

test('sem captura até o corte o histórico não é comprovável', async () => {
  setup();
  h.state.stored = [];
  const result = await exposures('2026-04-30');
  assert.equal(result.data.observation_status, 'historical_cutoff_not_provable');
});

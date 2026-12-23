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

const store = (...captures) => { h.state.stored = captures.map((c) => ({ ...c, series_id: 433, requested_from: c.from ?? '2024-10-01', requested_through: c.through ?? c.collected_at.slice(0, 10) })); };
const hint = (r) => JSON.stringify(r.blocks);

test('captura adulterada torna o replay indisponível, sem cair no BCB ao vivo', async () => {
  setup();
  const c = capture('2026-03-10T12:00:00.000Z', [['2026-01', '0.30'], ['2026-02', '0.40']]);
  store({ ...c, rows: rows([['2026-01', '0.30'], ['2026-02', '9.99']]) });
  const r = await exposures('2026-04-30');
  assert.equal(r.data.observation_status, 'replay_unavailable');
  assert.doesNotMatch(hint(r), /competência 2026-02/);
  assert.ok(!h.state.sent.some((u) => String(u).includes('sgs.433')));
});

test('capturas conflitantes no mesmo instante tornam o replay indisponível', async () => {
  setup();
  const a = capture('2026-03-10T12:00:00.000Z', [['2026-02', '0.40']]);
  const b = capture('2026-03-10T12:00:00.000Z', [['2026-02', '0.41']]);
  store(a, b);
  assert.equal((await exposures('2026-04-30')).data.observation_status, 'replay_unavailable');
});

test('revisões em instantes distintos: vale a última coletada até o corte', async () => {
  setup();
  const a = capture('2026-03-10T12:00:00.000Z', [['2026-02', '0.40']]);
  const b = capture('2026-04-10T12:00:00.000Z', [['2026-02', '0.45'], ['2026-03', '0.50']]);
  const c = capture('2026-06-10T12:00:00.000Z', [['2026-02', '0.99'], ['2026-03', '0.99']]);
  store(c, b, a);
  const r = await exposures('2026-04-30');
  assert.equal(r.data.observation_status, 'replayed');
  assert.match(hint(r), /0,50% \(competência 2026-03\)/);
  const src = r.sources.find((x) => x.source_id === 'series:sgs-433');
  assert.equal(src.last_known_at, '2026-04-10T12:00:00.000Z');
  const before = await exposures('2026-03-31');
  assert.match(hint(before), /0,40% \(competência 2026-02\)/, 'em março a revisão de abril não existe');
});

test('limite temporal: coleta no fim do dia do corte entra; no dia seguinte não', async () => {
  setup();
  store(capture('2026-04-30T23:59:59.999Z', [['2026-03', '0.50']]));
  assert.equal((await exposures('2026-04-30')).data.observation_status, 'replayed');
  setup();
  store(capture('2026-05-01T00:00:00.000Z', [['2026-03', '0.50']]));
  assert.equal((await exposures('2026-04-30')).data.observation_status, 'historical_cutoff_not_provable');
});

test('competências parciais não geram acumulado de 12 meses', async () => {
  setup();
  store(capture('2026-04-10T12:00:00.000Z', [['2026-01', '0.30'], ['2026-03', '0.50']]));
  const r = await exposures('2026-04-30');
  assert.equal(r.data.observation_status, 'replayed');
  assert.match(hint(r), /Indisponível/);
});

test('projeção histórica não é liberada sem versão de cronograma comprovável', async () => {
  setup();
  store(capture('2026-04-10T12:00:00.000Z', [['2026-03', '0.50']]));
  const t = tools('2026-04-30');
  for (const name of ['get_projected_debt_service', 'get_liquidity_commitments']) {
    if (!t[name]) continue;
    const r = await t[name].execute({});
    assert.equal(r.data.status, 'historical_cutoff_not_provable', name);
  }
});

test('relatório executivo declara o intervalo de coleta e a divulgação não comprovada', async () => {
  const { buildEconomicReport } = await import('../../../lib/finance/economic-report.mjs');
  const report = buildEconomicReport({ entity: 'Sintética', asOf: '2026-04-30', turns: [{ question: 'IPCA em abril?', result: { blocks: [], trace: [],
    sources: [{ source_id: 'series:sgs-433', label: 'IPCA', basis: 'observed', first_known_at: '2026-03-10T12:00:00.000Z', last_known_at: '2026-04-10T12:00:00.000Z', publication_history: 'unknown' }] } }] });
  assert.match(report.markdown, /coletadas entre 2026-03-10 e 2026-04-10; a data de divulgação pelo emissor não é comprovada/);
});

test('acumulado preciso é exposto com metodologia e exclui revisão posterior ao corte', async () => {
  setup();
  const monthly = Array.from({ length: 12 }, (_, index) => [
    `2025-${String(index + 1).padStart(2, '0')}`, index === 0 ? '0.05' : index === 1 ? '-0.10' : '0'
  ]);
  store(
    capture('2026-01-12T12:00:00.000Z', monthly),
    capture('2026-02-02T12:00:00.000Z', [['2025-02', '0.90']])
  );
  const reading = await exposures('2026-01-15');
  assert.deepEqual(reading.data.trailing_12m, {
    value: '-0.0501', from: '2025-01', through: '2025-12', methodology: 'ipca-trailing-12m-exact-v2'
  });
  assert.ok(!h.state.sent.some(url => String(url).includes('sgs.433')));
});

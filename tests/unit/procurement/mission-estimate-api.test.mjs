import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMissionEstimate } from '../../../lib/api/domains/finance-mission-estimate.mjs';
import { declaredContext, economicAgentTools } from '../../../lib/api/domains/finance-economic-agent.mjs';
import { INVESTIGATION_TOOLS } from '../../../lib/api/domains/finance-economic-investigations.mjs';
import { prepareSgsCapture } from '../../../lib/finance/sgs-capture.mjs';
import { TOOL_LABEL } from '../../../lib/finance/tool-labels.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// ARA-43: a hipótese de uma missão contra o que foi publicado. Motores e leituras reais sobre PostgREST simulado, dados sintéticos.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
h.installFetch();
const { ORG, ENT, TODAY, state } = h;
const USD = '00000000-0000-4000-8000-0000000000f7';
const shift = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const br = (day) => day.split('-').reverse().join('/');
const CUT = shift(TODAY, -40);
const premises = Object.fromEntries([h.FAC_CDI, h.FAC_CDI2].map((id) => [id, { ...h.PREMISES, startDate: CUT }]));
const capture = (seriesId, rows, collectedAt = new Date(Date.now() - 1000).toISOString()) => prepareSgsCapture({ seriesId, from: rows[0].data.split('/').reverse().join('-'), through: collectedAt.slice(0, 10), collectedAt, originUrl: `https://api.bcb.gov.br/dados/serie/bcdata.sgs.${seriesId}/dados`, rows });
/** Dias úteis de `from` a `through`, cada um com a taxa que `rate` devolver. */
function daily(from, through, rate) {
  const rows = [];
  for (let day = from; day <= through; day = shift(day, 1)) if (![0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay())) rows.push({ data: br(day), valor: rate(day) });
  return rows;
}
const mission = (over) => ({ id: h.MISSION, organization_id: ORG, legal_entity_id: ENT, kind: 'debt_service_review', state: 'completed', version: 4, objective: 'Revisar a dívida', as_of: CUT, proposed_at: `${CUT}T12:00:00Z`, decided_at: `${CUT}T13:00:00Z`, origin: {}, inputs: {}, ...over });
const dollarMission = (over = {}) => mission({ origin: { event: 'indicator_change', indicator: 'fx', event_id: 'fx:x' }, inputs: { indicator: 'fx' },
  plan: { facts: { as_of: CUT, indicator: 'fx', event_id: 'fx:x', before: { date: shift(CUT, -30), value: '5.0000' }, after: { date: shift(CUT, -1), value: '5.5000' } }, estimates: { measured_in: 'installments', delta_installments: '50000.00', delta_balance: '50000.00', horizon_months: 12 } }, ...over });

async function check(id = h.MISSION, org = ORG) {
  const res = { statusCode: 200, setHeader() {}, end(value) { this.payload = JSON.parse(value); } };
  await handleMissionEstimate({ method: 'GET', url: `/api/finance/economic-missions/estimate-check?organization_id=${org}&mission_id=${id}` }, res, { resource: 'economic-missions', sub: 'estimate-check', token: 'user-jwt', headers: {} });
  assert.equal(res.statusCode, 200);
  return res.payload.check;
}
/** US$ 100 mil, uma parcela já vencida e outra futura. */
function dollarDebt() {
  h.reset();
  state.facilities.push({ ...state.facilities[2], id: USD, name: 'Financiamento em dólar', currency: 'USD', indexer: 'fx', contract_id: null, schedule_version: 1 });
  state.balances.push({ facility_id: USD, organization_id: ORG, as_of: shift(CUT, -10), recorded_at: `${shift(CUT, -10)}T09:00:00Z`, outstanding_amount: '100000.00' });
  state.repayments = [[20, '30000.00'], [70, '70000.00']].map(([days, principal_amount]) => ({ facility_id: USD, organization_id: ORG, schedule_version: 1, due_on: shift(CUT, days), principal_amount, recorded_at: `${shift(CUT, -10)}T09:00:00Z` }));
  state.stored = [capture(1, [[shift(CUT, -30), '5.0000'], [shift(CUT, -1), '5.5000'], [shift(TODAY, -2), '5.3000'], [shift(TODAY, -1), '5.2500']].map(([day, valor]) => ({ data: br(day), valor })))];
  state.missions = [dollarMission()];
}

test('dólar: leitura publicada depois do corte refaz a mesma conta com a dívida do corte', async () => {
  dollarDebt();
  // Depois do corte a operação foi amortizada: a conta continua com o saldo da decisão, e a mudança aparece à parte.
  state.balances.push({ facility_id: USD, organization_id: ORG, as_of: shift(TODAY, -5), recorded_at: `${shift(TODAY, -5)}T09:00:00Z`, outstanding_amount: '70000.00' });
  const out = await check();
  assert.deepEqual([out.status, out.verdict, out.observed.value, out.observed.readings], ['compared', 'partial', '5.2500', 2], JSON.stringify(out));
  // US$ 100.000,00 × (5,25 − 5,00) = R$ 25.000,00; a aprovada era R$ 50.000,00.
  assert.deepEqual([out.estimate.approved, out.estimate.published, out.estimate.difference, out.estimate.reason], ['50000.00', '25000.00', '-25000.00', null]);
  assert.deepEqual([out.debt.changed, out.debt.items.length, out.debt.items[0].name], [1, 1, 'Financiamento em dólar']);
  assert.equal(out.never_a_saving, true);
  assert.equal(state.writes, 0);
  assert.ok(!state.sent.some((s) => s.url.includes('api.bcb.gov.br')), 'usa a captura guardada, não consulta a fonte');
});

test('dado com data anterior ao corte, registrado depois: a conta do plano não se repete e o valor não aparece', async () => {
  dollarDebt();
  state.missions = [dollarMission({ plan: { ...dollarMission().plan, estimates: { ...dollarMission().plan.estimates, delta_installments: '49000.00' } } })];
  const out = await check();
  assert.deepEqual([out.status, out.verdict, out.estimate.published, out.estimate.reason], ['compared', 'partial', null, 'not_reproduced']);
});

test('sem captura nova não há o que verificar; série não lida e dívida não lida não viram resultado', async () => {
  dollarDebt();
  state.stored = [capture(1, [[shift(CUT, -30), '5.0000'], [shift(CUT, -1), '5.5000']].map(([day, valor]) => ({ data: br(day), valor })), `${CUT}T10:00:00.000Z`)];
  assert.deepEqual([(await check()).status, (await check()).verdict], ['waiting', null]);
  state.stored = [];
  const none = await check();
  assert.deepEqual([none.status, none.reason, none.observed], ['unavailable', 'no_reading', null]);
  dollarDebt();
  state.failTable = 'fin_facility_balances';
  const unread = await check();
  assert.deepEqual([unread.status, unread.verdict, unread.estimate.published, unread.estimate.reason], ['compared', 'partial', null, 'records_unread']);
});

test('choque de CDI: conta refeita é a do mesmo motor com a taxa publicada; parcela vencida mostra o pagamento registrado', async () => {
  h.reset();
  const before = daily(shift(CUT, -60), shift(CUT, -1), () => '0.050000');
  state.stored = [capture(12, before, `${CUT}T10:00:00.000Z`)];
  const impact = async (shock_pp) => (await economicAgentTools({ token: 'user-jwt', organizationId: ORG, entityId: ENT, entityLabel: 'Empresa Sintética', asOf: CUT, declared: declaredContext({ premises }), userTexts: [shock_pp] }).calculate_cdi_impact.execute({ shock_pp })).data;
  const two = await impact('2.0000');
  assert.equal(two.calculation.status, 'calculated', JSON.stringify(two.calculation));
  const plain = (text) => text.replace(/[^\d,-]/g, '').replace(',', '.');
  const baseline = plain(two.baseline.annual_di);
  assert.equal(baseline, '13.4246', '(1 + 0,05%)^252 − 1');
  state.missions = [mission({ inputs: { shock_pp: '2.0000', premises }, plan: { facts: { as_of: CUT, baseline_annual_di_pct: baseline, baseline_window: { from: shift(CUT, -30), to: shift(CUT, -1) } }, estimates: { delta_installments: plain(two.totals.delta_installments_brl), horizon_months: 12 } } })];
  // O CDI subiu depois do corte, sem chegar aos 2 pontos da hipótese.
  state.stored = [capture(12, [...before, ...daily(CUT, shift(TODAY, -1), () => '0.053000')]), ...state.stored];
  const out = await check();
  assert.deepEqual([out.status, out.verdict], ['compared', 'partial'], JSON.stringify(out.observed));
  const same = await impact((Number(out.observed.value) - Number(baseline)).toFixed(4));
  assert.equal(out.estimate.published, plain(same.totals.delta_installments_brl), 'mesma conta do motor, com o choque que de fato houve');
  assert.ok(out.dues.items.length >= 1 && out.dues.items.every((d) => d.due_on > CUT && d.due_on <= TODAY && d.payment.status === 'no_payment'), JSON.stringify(out.dues));
  assert.ok(out.dues.items.every((d) => Number(d.published) < Number(d.approved)));
});

test('outra organização e missão inexistente são recusadas; divergência não tem hipótese', async () => {
  dollarDebt();
  await assert.rejects(check(h.MISSION, h.OTHER_ORG), (error) => error.status >= 400);
  await assert.rejects(check('00000000-0000-4000-8000-0000000000aa'), (error) => error.status === 404);
  state.missions = [mission({ kind: 'payment_divergence_review', plan: { facts: {}, estimates: {} } })];
  assert.equal((await check()).status, 'not_applicable');
});

test('consulta do agente: hipóteses das missões da entidade até o corte, sem nome técnico e sem chamar a diferença de economia', async () => {
  dollarDebt();
  assert.ok(INVESTIGATION_TOOLS.reads.includes('check_mission_estimate') && TOOL_LABEL.check_mission_estimate);
  const tools = (asOf = TODAY) => economicAgentTools({ token: 'user-jwt', organizationId: ORG, entityId: ENT, entityLabel: 'Empresa Sintética', asOf, declared: declaredContext(), userTexts: [] });
  const result = await tools().check_mission_estimate.execute({});
  const [row] = result.data.missions;
  assert.deepEqual([row.verdict, row.plan_brl, row.with_published_rate_brl, row.difference_brl, row.measured_in], ['Aconteceu em parte', '50000.00', '25000.00', '-25000.00', 'nas parcelas em 12 meses']);
  assert.equal(result.data.never_a_saving, true);
  const text = result.blocks.flatMap((b) => [...(b.rows ?? []).flatMap((r) => [r.assumed, r.published, r.verdict, r.plan, r.again]), b.text ?? '']).join(' | ');
  assert.match(text, /Dólar de R\$\s5,0000 para R\$\s5,5000/);
  assert.match(text, /não é resultado da missão nem economia/);
  assert.doesNotMatch(text, /[0-9a-f]{8}-[0-9a-f]{4}|undefined|null|_/);
  assert.equal(state.writes, 0);
  state.missions = [];
  const empty = await tools().check_mission_estimate.execute({});
  assert.deepEqual([empty.coverage, empty.data.missions, empty.blocks], ['none_registered', [], []]);
});

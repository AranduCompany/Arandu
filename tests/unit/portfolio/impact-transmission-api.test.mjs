import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import { eventRequestKeys } from '../../../lib/api/domains/finance-economic-events.mjs';
import { prepareSgsCapture } from '../../../lib/finance/sgs-capture.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// GET /api/finance/economic-twin/transmission (ARA-44): escopo, cadeia sobre os registros, leituras que falham e ausência de escrita.
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const originalFetch = globalThis.fetch;
const day = (offset) => new Date(Date.parse(`${h.TODAY}T00:00:00Z`) + offset * 86400000).toISOString().slice(0, 10);
const USD = '00000000-0000-4000-8000-0000000000f9';
const br = (date) => date.split('-').reverse().join('/');

/** Captura da PTAX como o job diário grava: um ano de cotações, 5,00 até a mudança e 5,50 depois. */
function ptax(changedOn, collected) {
  const rows = [];
  for (let i = -120; i <= -1; i += 1) { const date = day(i); if (![0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay())) rows.push({ data: br(date), valor: date < changedOn ? '5.0000' : '5.5000' }); }
  const origin_url = `https://api.bcb.gov.br/dados/serie/bcdata.sgs.1/dados?formato=json&dataInicial=${br(day(-120))}&dataFinal=${br(day(-1))}`;
  const ready = prepareSgsCapture({ seriesId: 1, from: day(-120), through: day(-1), rows, collectedAt: collected, originUrl: origin_url });
  return { series_id: 1, requested_from: day(-120), requested_through: day(-1), rows: ready.rows ?? rows, collected_at: collected, origin_url, content_hash: ready.content_hash };
}
beforeEach(() => {
  h.reset(); h.installFetch();
  h.state.facilities.push({ ...h.state.facilities[0], id: USD, currency: 'USD', indexer: 'pre', name: 'Empréstimo em dólar', schedule_version: 1, approved_limit: '500000.00' });
  h.state.versions[0].terms = { currency: 'USD' };
  h.state.balances.push({ facility_id: USD, organization_id: h.ORG, as_of: day(-20), recorded_at: `${day(-19)}T09:00:00Z`, outstanding_amount: '100000.00' });
  h.state.repayments = [[60, '40000.00'], [500, '60000.00']].map(([days, principal_amount]) => ({ facility_id: USD, organization_id: h.ORG, schedule_version: 1, due_on: day(days), principal_amount, recorded_at: `${day(-19)}T09:00:00Z` }));
  h.state.stored = [ptax(day(-10), `${day(0)}T00:00:01.000Z`)];
});
test.after(() => { globalThis.fetch = originalFetch; });

async function call(params = {}, method = 'GET') {
  const url = `/api/finance/economic-twin/transmission?${new URLSearchParams({ organization_id: h.ORG, legal_entity_id: h.ENT, event: 'fx', ...params })}`;
  const req = Object.assign(Readable.from([]), { method, url, headers: {} });
  const res = { headers: {}, setHeader(key, value) { this.headers[key] = value; }, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, 'economic-twin/transmission', h.deps);
  return res.payload;
}
const states = (out) => Object.fromEntries(out.stages.map((stage) => [stage.key, stage.state]));

test('dólar: do fato publicado ao saldo e à parcela da operação ligada, sem escrever nada', async () => {
  const out = await call();
  assert.equal(out.ok, true);
  assert.deepEqual([out.event.id, out.event.before.value, out.event.after.value], [`fx:${day(-1).slice(0, 7)}`, '5.0000', '5.5000']);
  assert.deepEqual(out.operations.map((row) => [row.facility_id, row.link, row.institution]), [[USD, 'direct', 'Banco Sintético Alfa']]);
  assert.equal(out.flow.stock, '50000.00', '100.000,00 × (5,50 − 5,00)');
  assert.equal(out.flow.total, '20000.00', '40.000,00 × (5,50 − 5,00)');
  assert.deepEqual(out.flow.months, [{ month: day(60).slice(0, 7), delta: '20000.00' }]);
  assert.equal(states(out).decision, 'todo');
  assert.equal(h.state.writes, 0);
  assert.ok(h.state.sent.every((entry) => entry.url.includes(`organization_id=eq.${h.ORG}`) || /fin_organizations|fin_di_captures/.test(entry.url)), 'toda leitura da empresa leva a organização');
});

test('missões da investigação desta mudança chegam ao elo da decisão, com o próximo passo', async () => {
  const kind = `fx:${day(-1).slice(0, 7)}`, investigation = '00000000-0000-4000-8000-0000000000a7';
  h.state.investigations = [{ id: investigation, title: 'Dólar', state: 'open', request_key: eventRequestKeys(h.ORG, h.ENT, kind)[0], created_at: `${day(0)}T00:00:02Z` }];
  h.state.missions = [{ id: h.MISSION, kind: 'debt_service_review', state: 'proposed', objective: 'Revisar o dólar', legal_entity_id: h.ENT, origin: { investigation: { id: investigation } }, proposed_by: h.ACTOR, created_at: `${day(0)}T00:00:03Z`, approval_expires_at: `${day(3)}T00:00:00Z` }];
  const out = await call();
  assert.deepEqual(out.decision.missions.map((row) => [row.id, row.relation]), [[h.MISSION, 'investigation']]);
  assert.deepEqual(out.next, { kind: 'mission', mission_id: h.MISSION });
  assert.equal('origin' in out.decision.missions[0], false, 'a origem crua da missão não sai na resposta');
});

test('estudo de alternativas responde ao indicador da operação estudada, não ao nome da ferramenta', async () => {
  const IPCA = '00000000-0000-4000-8000-0000000000f5', ids = ['b1', 'b2', 'b3'].map((n) => `00000000-0000-4000-8000-0000000000${n}`);
  h.state.facilities.push({ ...h.state.facilities[0], id: IPCA, indexer: 'ipca', name: 'Debênture', contract_id: null });
  h.state.investigations = ids.map((id, i) => ({ id, title: ['Giro em 36 meses', 'Debênture em 48 meses', 'Frota em 24 meses'][i], state: 'open', legal_entity_id: h.ENT, as_of: day(0) }));
  h.state.steps = [h.FAC_CDI, IPCA, h.FAC_PRE].map((facility_id, i) => ({ investigation_id: ids[i], seq: 1, tool: 'compare_debt_alternatives', status: 'ok', executed_at: `${day(0)}T00:00:05Z`, args: { facility_id, alternatives: [{ label: 'Outro prazo', term_months: 36, cost_brl: 0 }] } }));
  const titles = async (event) => (await call({ event })).alternatives.saved.map((row) => row.title);
  assert.deepEqual(await titles('cdi'), ['Giro em 36 meses']);
  assert.deepEqual(await titles('ipca'), ['Debênture em 48 meses']);
  assert.deepEqual(await titles('fx'), []);
});

test('uma leitura que falha vira "não lido" no elo dela e não derruba a cadeia', async () => {
  h.state.failTable = 'fin_economic_investigations';
  const out = await call();
  assert.equal(out.flow.total, '20000.00');
  assert.deepEqual([states(out).decision, out.next.kind], ['unread', 'unread']);
  assert.equal(out.decision.missions, undefined);
});

test('corte no passado: só o que já tinha sido lido naquele dia; captura posterior não vaza', async () => {
  const out = await call({ as_of: day(-2) });
  assert.equal(out.event.state, 'unavailable');
  assert.deepEqual([states(out).event, out.stops_at, out.flow.total], ['missing', 'event', null]);
});

test('link antigo do mesmo indicador abre o atual e diz que foi substituído', async () => {
  assert.equal((await call({ event: 'fx:2020-01' })).superseded, true);
  assert.equal((await call()).superseded, false);
});

test('recusas: indicador desconhecido, entidade ausente, outra organização e método de escrita', async () => {
  await assert.rejects(call({ event: 'focus' }), (error) => error.status === 400 && error.code === 'invalid_event');
  await assert.rejects(call({ legal_entity_id: '' }), (error) => error.status === 400);
  await assert.rejects(call({ organization_id: h.OTHER_ORG }), (error) => [403, 404].includes(error.status));
  await assert.rejects(call({}, 'POST'), (error) => error.status === 405);
  assert.equal(h.state.writes, 0);
});

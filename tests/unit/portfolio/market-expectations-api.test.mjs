import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import { publishedThrough } from '../../../lib/finance/bcb-focus.mjs';
import { prepareSgsCapture } from '../../../lib/finance/sgs-capture.mjs';
import * as h from '../../support/economic-agent-harness.mjs';

// GET /api/finance/economic-twin/expectations (ARA-50): pesquisa divulgada até o corte, efeito nas parcelas, fonte que falha e escopo.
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
  const url = `/api/finance/economic-twin/expectations?${new URLSearchParams({ organization_id: h.ORG, legal_entity_id: h.ENT, event: 'fx', ...params })}`;
  const req = Object.assign(Readable.from([]), { method, url, headers: {} });
  const res = { headers: {}, setHeader(key, value) { this.headers[key] = value; }, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, 'economic-twin/expectations', h.deps);
  return res.payload;
}
const olinda = () => h.state.sent.filter((entry) => entry.url.startsWith('https://olinda.bcb.gov.br/')).map((entry) => decodeURIComponent(entry.url));

test('dólar: a mediana de cada mês vira diferença na parcela, com a data da pesquisa e sem gravar nada', async () => {
  const out = await call();
  assert.deepEqual([out.survey_state, out.survey.surveyed_on, out.published_through], ['current', publishedThrough(h.TODAY), publishedThrough(h.TODAY)]);
  assert.deepEqual([out.if_confirmed.status, out.if_confirmed.flow.delta, out.if_confirmed.stock], ['calculated', '4000.00', null], '40.000,00 × (5,60 − 5,50); a parcela além de 12 meses fica fora');
  assert.deepEqual(out.if_confirmed.operations.map((row) => [row.facility_id, row.name, row.flow]), [[USD, 'Empréstimo em dólar', '4000.00']]);
  assert.equal(out.result, null, 'cotação não tem um resultado único a comparar');
  assert.match(out.boundary, /hipótese, não fato nem previsão/);
  assert.equal(h.state.writes, 0);
  assert.ok(olinda().every((url) => !url.includes(h.ORG) && !url.includes(h.ENT)), 'nada da empresa vai para a fonte');
});

test('corte passado só pede pesquisa que já tinha sido divulgada', async () => {
  const cut = day(-1);
  await call({ as_of: cut });
  for (const url of olinda()) assert.ok(url.includes(`Data le '${publishedThrough(cut)}'`), url);
});

test('Selic e CDI: a Selic esperada aparece, e nenhum valor é calculado para a dívida', async () => {
  const selic = await call({ event: 'selic' }), cdi = await call({ event: 'cdi' });
  assert.deepEqual([selic.surveyed_kind, selic.if_confirmed.status, selic.if_confirmed.flow ?? null], ['selic', 'not_calculated', null]);
  assert.deepEqual([cdi.kind, cdi.surveyed_kind, cdi.if_confirmed.reason, cdi.if_confirmed.flow], ['cdi', 'selic', 'cdi_not_surveyed', null]);
  assert.equal(cdi.survey.meetings.length, 16);
});

test('fonte fora do ar ou com resposta estranha: não lido, sem número e sem derrubar o restante', async () => {
  for (const focus of ['unavailable', () => [{ Indicador: 'Câmbio' }]]) {
    h.state.focus = focus;
    const out = await call();
    assert.deepEqual([out.ok, out.survey_state, out.survey, out.if_confirmed.reason, out.if_confirmed.flow], [true, 'unread', null, 'survey_unread', null]);
    assert.equal(out.observed.value, '5.5000', 'o publicado continua lido');
  }
  h.state.focus = () => [];
  const empty = await call();
  assert.deepEqual([empty.survey_state, empty.if_confirmed.reason], ['missing', 'no_survey']);
});

test('método, indicador e entidade fora do escopo são recusados', async () => {
  await assert.rejects(call({}, 'POST'), (error) => error.status === 405);
  await assert.rejects(call({ event: 'pib' }), (error) => error.status === 400 && error.code === 'invalid_event');
  await assert.rejects(call({ organization_id: h.OTHER_ORG }), (error) => [403, 404].includes(error.status));
  assert.equal(olinda().length, 0, 'recusa antes de consultar a fonte');
});

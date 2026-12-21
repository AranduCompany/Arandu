import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HISTORICAL_EPISODES, episodeOf, fetchRangeFor, historicalCdiAt, replayEvent, REPLAY_METHODOLOGY } from '../../../lib/finance/economic-replay.mjs';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';

// Replay histórico do CDI (historical-cdi-replay-v1). Dados oficiais reais do SGS 12 em fixture (consultados em
// 21/12/2026) e séries sintéticas rotuladas para as regras. Nenhuma rede real.
const REAL = JSON.parse(readFileSync(new URL('../../fixtures/economic-replay/sgs12-replay-2021-2022.json', import.meta.url)));
const dmy = (iso) => iso.split('-').reverse().join('/');
/** Série sintética: dias úteis (seg a sex) com taxa diária constante, no formato do SGS. */
function synthetic(from, through, valor) {
  const rows = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${through}T00:00:00Z`); t += 86400000) {
    const d = new Date(t); if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    rows.push({ data: dmy(d.toISOString().slice(0, 10)), valor });
  }
  return { rows, collectedAt: '2026-12-21T12:00:00.000Z', origin_url: 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados' };
}

test('dados oficiais: ciclo de alta de 2021–2022 sai do mesmo método da linha de base dos Cenários', () => {
  const event = replayEvent({ episode: episodeOf('alta-2021-2022'), start: REAL.start, end: REAL.end });
  assert.equal(event.ok, true);
  assert.equal(event.methodology, REPLAY_METHODOLOGY);
  assert.equal(event.layer, 'historical_observed');
  assert.equal(event.start.annual_di_pct, '1.8999');
  assert.equal(event.end.annual_di_pct, '13.6500');
  assert.equal(event.shock_pp, '11.7501');
  assert.equal(event.direction, 'up');
  assert.equal(event.start.method, 'observed_cdi_trailing_252_annualized_v1');
  assert.equal(event.source, 'Banco Central do Brasil, SGS 12');
  assert.equal(event.realized, null, 'replay nunca tem resultado realizado');
  assert.equal(event.boundaries.length, 3);
});

test('janela: 21 datas publicadas até a data do episódio, sem feriado presumido', () => {
  const series = synthetic('2024-05-01', '2024-06-28', '0.039270');
  const reading = historicalCdiAt({ ...series, date: '2024-06-28' });
  assert.equal(reading.ok, true);
  assert.equal(reading.window_to, '2024-06-28');
  assert.equal(reading.window_from, '2024-05-31');
  // Data num sábado: vale a última data publicada (sexta), dentro da defasagem aceita.
  assert.equal(historicalCdiAt({ ...series, date: '2024-06-29' }).date, '2024-06-28');
});

test('série curta, defasada ou inválida não vira taxa', () => {
  assert.equal(historicalCdiAt({ ...synthetic('2024-06-17', '2024-06-28', '0.039270'), date: '2024-06-28' }).reason, 'window_incomplete');
  assert.equal(historicalCdiAt({ ...synthetic('2024-04-01', '2024-06-10', '0.039270'), date: '2024-06-28' }).reason, 'window_stale');
  assert.equal(historicalCdiAt({ rows: [{ data: '28/06/2024', valor: 'x' }], collectedAt: '2026-12-21T12:00:00.000Z', date: '2024-06-28' }).reason, 'series_invalid');
  assert.equal(replayEvent({ episode: null, start: REAL.start, end: REAL.end }).reason, 'episode_unknown');
  const bad = replayEvent({ episode: episodeOf('alta-2021-2022'), start: { rows: [], collectedAt: REAL.start.collectedAt }, end: REAL.end });
  assert.deepEqual([bad.ok, bad.side], [false, 'start']);
});

test('catálogo: datas escolhidas, taxas nunca escritas; intervalo pedido cobre a janela e cabe no limite do SGS', () => {
  for (const episode of HISTORICAL_EPISODES) {
    assert.ok(episode.from < episode.to);
    assert.deepEqual(Object.keys(episode).sort(), ['from', 'key', 'title', 'to']);
    const range = fetchRangeFor(episode.to);
    assert.equal(range.through, episode.to);
    assert.ok(Date.parse(range.through) - Date.parse(range.from) <= 366 * 86400000);
  }
});

// ---- API: GET economic-twin/di-replay
process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
const ORG = '00000000-0000-4000-8000-0000000000b1';
let kind = 'BUYER'; let bcb = 'ok'; let sent = [];
globalThis.fetch = async (url, init) => {
  const entry = { url: String(url), method: init?.method || 'GET' }; sent.push(entry);
  if (entry.url.startsWith('https://api.bcb.gov.br/')) {
    if (bcb === 'down') return new Response('erro', { status: 503 });
    const u = new URL(entry.url); const iso = (v) => v.split('/').reverse().join('-');
    const through = iso(u.searchParams.get('dataFinal'));
    // Ponta inicial a 10,40% a.a. e final a 14,90% a.a. (sintético).
    return Response.json(synthetic(iso(u.searchParams.get('dataInicial')), through, through < '2025-01-01' ? '0.039270' : '0.055131').rows);
  }
  const body = entry.url.includes('fin_organizations?select=id') ? [{ id: ORG, legal_name: 'Grupo', kind }] : [];
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json', 'Content-Range': body.length ? `0-${body.length - 1}/${body.length}` : '*/0' } });
};
const deps = { requireUser: async () => ({ user: { id: 'u1' }, accessToken: 'user-jwt', headers: {} }), enforceRateLimit: async () => {} };
async function get(query) {
  const req = { method: 'GET', url: `/api/finance/economic-twin/di-replay?${query}`, headers: {} };
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(v) { this.payload = JSON.parse(v); } };
  await handleFinance(req, res, 'economic-twin/di-replay', deps);
  return res;
}

test('API: catálogo sem consulta à fonte; episódio consulta as duas pontas e não grava nada', async () => {
  kind = 'BUYER'; bcb = 'ok'; sent = [];
  const list = await get(`organization_id=${ORG}`);
  assert.deepEqual(list.payload.episodes.map((e) => e.key), HISTORICAL_EPISODES.map((e) => e.key));
  assert.equal(sent.filter((r) => r.url.startsWith('https://api.bcb.gov.br/')).length, 0);
  sent = [];
  const res = await get(`organization_id=${ORG}&episode=alta-2024-2025`);
  assert.equal(res.payload.ok, true);
  assert.equal(res.payload.event.start.date, '2024-09-17');
  assert.equal(res.payload.event.end.date, '2025-07-31');
  assert.equal(res.payload.event.direction, 'up');
  assert.match(res.payload.event.shock_pp, /^4\.\d{4}$/);
  assert.equal(sent.filter((r) => r.url.startsWith('https://api.bcb.gov.br/')).length, 2);
  assert.equal(sent.filter((r) => r.method !== 'GET').length, 0, 'replay não grava captura, evento nem missão');
  assert.equal(sent.filter((r) => /fin_di_captures|fin_economic|rpc\//.test(r.url)).length, 0);
});

test('API: episódio fora do catálogo, organização que não é BUYER e fonte fora do ar são recusados sem valor', async () => {
  kind = 'BUYER'; bcb = 'ok';
  await assert.rejects(() => get(`organization_id=${ORG}&episode=inventado`), (e) => e.status === 400 && e.code === 'invalid_episode');
  bcb = 'down';
  await assert.rejects(() => get(`organization_id=${ORG}&episode=alta-2021-2022`), (e) => e.status === 503 && e.code === 'replay_source_unavailable');
  kind = 'PROVIDER'; bcb = 'ok';
  await assert.rejects(() => get(`organization_id=${ORG}&episode=alta-2021-2022`), (e) => e.status >= 400);
});

import { replayLayers, replayBanner, replayShockField, shockFromForm } from '../../../lib/finance/economic-impact-copy.mjs';

test('texto do replay: quatro camadas separadas, realizado é nenhum, choque volta ao campo sem perder casas', () => {
  const event = { ok: true, episode: { key: 'alta-2021-2022', title: 'Ciclo de alta de 2021 e 2022' }, shock_pp: '11.7501',
    start: { date: '2021-03-01', annual_di_pct: '1.8999' }, end: { date: '2022-09-30', annual_di_pct: '13.6500' }, source: 'Banco Central do Brasil, SGS 12' };
  const layers = replayLayers(event);
  assert.deepEqual(layers.map(([label]) => label), ['Evento observado (histórico)', 'Cenário declarado', 'Resultado simulado', 'Resultado realizado']);
  assert.match(layers[3][1], /^Nenhum\./);
  assert.doesNotMatch(layers.map(([, text]) => text).join(' '), /\d{4}-\d{2}-\d{2}/);
  assert.match(replayBanner(event), /não foi realizado/);
  assert.equal(shockFromForm(replayShockField(event)).value, '11.7501');
  assert.equal(shockFromForm(replayShockField({ ...event, shock_pp: '-3.2499' })).value, '-3.2499');
  assert.deepEqual(replayLayers({ ok: false }), []);
  assert.equal(replayBanner(null), null);
});

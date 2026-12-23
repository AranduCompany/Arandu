import test from 'node:test';
import assert from 'node:assert/strict';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';
import { prepareSgsCapture } from '../../../lib/finance/sgs-capture.mjs';
import { readIpcaReplay } from '../../../lib/api/domains/finance-economic-twin.mjs';

// ARA-24: GET /api/finance/economic-twin/market-series. Membro BUYER, catálogo fechado,
// fonte indisponível vira estado e nada é gravado. Rede simulada.

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const ORG = '00000000-0000-4000-8000-0000000000b1';
const ACTOR = '00000000-0000-4000-8000-0000000000a1';
let captureRows = [];
let kind = 'BUYER';
let bcb = 'ok';
let sent = [];

const today = () => new Date().toISOString().slice(0, 10).split('-').reverse().join('/');

globalThis.fetch = async (url, init) => {
  const entry = { url: String(url), method: init?.method || 'GET' };
  sent.push(entry);
  if (entry.url.startsWith('https://api.bcb.gov.br/')) {
    if (bcb === 'down') return new Response('erro', { status: 503 });
    return Response.json([{ data: today(), valor: '15.00' }]);
  }
  const body = entry.url.includes('fin_organizations?select=id') ? [{ id: ORG, legal_name: 'Grupo', kind }] : entry.url.includes('fin_di_captures?') ? captureRows : [];
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json', 'Content-Range': body.length ? `0-${body.length - 1}/${body.length}` : '*/0' } });
};

const deps = { requireUser: async () => ({ user: { id: ACTOR }, accessToken: 'user-jwt', headers: {} }), enforceRateLimit: async () => {} };

async function get(query, route = 'market-series') {
  const req = { method: 'GET', url: `/api/finance/economic-twin/${route}?${query}`, headers: {} };
  const res = { headers: {}, setHeader(key, value) { this.headers[key] = value; }, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, 'economic-twin/' + route, deps);
  return res;
}

test('meta Selic oficial: última observação, fonte, unidade e licença', async () => {
  kind = 'BUYER'; bcb = 'ok'; sent = [];
  const res = await get(`organization_id=${ORG}&series_id=432`);
  assert.equal(res.payload.ok, true);
  assert.equal(res.payload.status, 'current');
  assert.equal(res.payload.source_status, 'consulted');
  assert.equal(res.payload.observation.value, '15.00');
  assert.equal(res.payload.series.source, 'Banco Central do Brasil, SGS 432');
  assert.match(res.payload.series.license, /ODbL/);
  assert.equal(sent.filter((row) => row.method !== 'GET').length, 0, 'leitura não grava');
  const bcbCall = sent.find((row) => row.url.startsWith('https://api.bcb.gov.br/'));
  assert.match(bcbCall.url, /bcdata\.sgs\.432\/dados/);
});

test('fonte indisponível vira estado, sem valor inventado', async () => {
  kind = 'BUYER'; bcb = 'down'; sent = [];
  const res = await get(`organization_id=${ORG}&series_id=1`);
  assert.equal(res.payload.source_status, 'unavailable');
  assert.equal(res.payload.status, 'unavailable');
  assert.equal(res.payload.observation, null);
});

test('série fora do catálogo e organização que não é BUYER são recusadas antes da fonte', async () => {
  kind = 'BUYER'; bcb = 'ok'; sent = [];
  await assert.rejects(() => get(`organization_id=${ORG}&series_id=434`), (error) => error.status === 400 && error.code === 'invalid_series');
  await assert.rejects(() => get(`organization_id=${ORG}&series_id=12`), (error) => error.status === 400);
  kind = 'PROVIDER'; sent = [];
  await assert.rejects(() => get(`organization_id=${ORG}&series_id=432`), (error) => error.status >= 400);
  assert.equal(sent.some((row) => row.url.startsWith('https://api.bcb.gov.br/')), false);
});

test('IPCA mensal usa captura íntegra conhecida no corte e expõe revisões', async () => {
  kind='BUYER'; sent=[];
  const base={seriesId:433,from:'2026-01-01',through:'2026-10-30',collectedAt:'2026-10-30T10:00:00.000Z',originUrl:'https://api.bcb.gov.br/dados/serie/bcdata.sgs.433/dados?formato=json'};
  captureRows=['0.20','0.30'].map((valor,i)=>prepareSgsCapture({...base,collectedAt:`2026-10-30T1${i}:00:00.000Z`,rows:[{data:'01/09/2026',valor}]}));
  const query=`organization_id=${ORG}&series_id=433&as_of=2026-10-30`;
  const {payload}=await get(query);
  assert.equal(payload.observation.value,'0.30');
  assert.equal(payload.revision.revised,true);
  assert.equal(payload.series.frequency,'monthly');
  assert.equal(sent.some(row=>row.url.includes('bcb.gov.br')),false);
  const replay=await readIpcaReplay('user-jwt',{cutoff:'2026-10-30T23:59:59.999Z'});
  assert.equal(replay.observations[0].value,'0.30');
  assert.match(replay.observations[0].capture_hash,/^[a-f0-9]{64}$/);
  await assert.rejects(()=>readIpcaReplay('user-jwt',{cutoff:'2026-10-30'}),/Corte UTC/);
  captureRows[0].rows[0].valor='0.99';
  await assert.rejects(()=>get(query),/adulterada/);
  captureRows=[];
});

test('captura DI usa o último registro anterior ao próximo dia UTC e não consulta o BCB', async () => {
  kind = 'BUYER';
  sent = [];
  captureRows = [{ series_id: 12, collected_at: '2026-10-30T23:00:00Z' }];
  const query = `organization_id=${ORG}&as_of=2026-10-30`;
  const res = await get(query, 'di-captures');
  assert.equal(res.payload.status, 'available');
  assert.deepEqual(res.payload.capture, captureRows[0]);
  const params = new URL(sent.find(row => row.url.includes('fin_di_captures?')).url).searchParams;
  assert.equal(params.get('collected_at'), 'lt.2026-10-31T00:00:00.000Z');
  assert.equal(params.get('order'), 'collected_at.desc,content_hash.asc');
  assert.equal(sent.some(row => row.url.includes('bcb.gov.br')), false);
  captureRows = [];
  assert.equal((await get(query, 'di-captures')).payload.reason, 'no_capture_known_at_cutoff');
});

test('corte Selic usa revisão conhecida, sem acesso à fonte atual', async () => {
  kind = 'BUYER';
  sent = [];
  captureRows = ['14.00', '15.00'].map((valor, i) => ({
    collected_at: `2026-10-30T1${i}:00:00+00:00`, rows: [{ data: '29/10/2026', valor }]
  }));
  const { payload } = await get(`organization_id=${ORG}&series_id=432&as_of=2026-10-30`);
  assert.equal(payload.source_status, 'stored');
  assert.equal(payload.observation.value, '15.00');
  assert.equal(payload.revision.revised, true);
  const query = new URL(sent.find(row => row.url.includes('fin_di_captures?')).url).searchParams;
  assert.equal(query.get('series_id'), 'eq.432');
  assert.equal(query.get('collected_at'), 'lte.2026-10-30T23:59:59.999Z');
  assert.equal(sent.some(row => row.url.includes('bcb.gov.br')), false);
  captureRows = [];
});

test('janela histórica conserva proveniência, revisão e lacunas sem consultar o BCB', async () => {
  kind = 'BUYER'; sent = [];
  const row = (collectedAt, entries) => prepareSgsCapture({
    seriesId: 1, from: '2026-10-01', through: '2026-10-30', collectedAt,
    originUrl: 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.1/dados?formato=json',
    rows: entries.map(([data, valor]) => ({ data, valor }))
  });
  const first = row('2026-10-30T10:00:00.000Z', [['26/10/2026', '4.99'], ['27/10/2026', '5.00']]);
  const revision = row('2026-10-30T11:00:00.000Z', [['27/10/2026', '5.10'], ['30/10/2026', '5.20']]);
  const late = row('2026-11-01T09:00:00.000Z', [['27/10/2026', '8.00'], ['29/10/2026', '9.00']]);
  captureRows = [late, revision, first, first];
  const { payload } = await get(`organization_id=${ORG}&series_id=1&history_from=2026-10-27&as_of=2026-10-30`);
  assert.equal(payload.source_status, 'stored');
  assert.equal(payload.observation.value, '5.20');
  assert.equal(payload.captures_after_cutoff_ignored, 1);
  assert.deepEqual(payload.history, {
    methodology: 'sgs-capture-window-v1',
    publication_history: 'unknown',
    window: { from: '2026-10-27', through: '2026-10-30' },
    observations: ['27', '30'].map((day, i) => ({
      date: `2026-10-${day}`, value: i ? '5.20' : '5.10', observed_at: revision.collected_at,
      origin_url: revision.origin_url, capture_hash: revision.content_hash, revised: i === 0
    })),
    unobserved_dates: ['2026-10-28', '2026-10-29'],
    unobserved_basis: 'weekday_without_holiday_adjustment'
  });
  const query = new URL(sent.find(row => row.url.includes('fin_di_captures?')).url).searchParams;
  assert.equal(query.get('requested_from'), 'lte.2026-10-30');
  assert.equal(query.get('requested_through'), 'gte.2026-10-27');
  assert.equal(sent.some(row => row.url.includes('bcb.gov.br')), false);
  captureRows = [{ ...revision, content_hash: first.content_hash }];
  await assert.rejects(
    () => get(`organization_id=${ORG}&series_id=1&history_from=2026-10-27&as_of=2026-10-30`),
    /Captura adulterada/
  );
  captureRows = [];
});

test('janela mensal sem capturas mostra competências sem cobertura e períodos inválidos são recusados', async () => {
  kind = 'BUYER'; sent = []; captureRows = [];
  const query = `organization_id=${ORG}&series_id=433`;
  const { payload } = await get(query + '&history_from=2026-08-02&as_of=2026-10-31');
  assert.equal(payload.status, 'unavailable');
  assert.equal(payload.observation, null);
  assert.deepEqual(payload.history.observations, []);
  assert.equal(payload.history.unobserved_basis, 'month_start');
  assert.deepEqual(payload.history.unobserved_dates, ['2026-09-01', '2026-10-01']);
  sent = [];
  for (const dates of [
    'history_from=2026-09-01',
    'history_from=2026-09-01&as_of=',
    'history_from=2026-02-30&as_of=2026-09-01',
    'history_from=2026-10-01&as_of=2026-09-30',
    'history_from=2025-01-01&as_of=2026-09-30'
  ]) {
    await assert.rejects(() => get(query + '&' + dates), { code: 'invalid_market_window' });
  }
  kind = 'PROVIDER';
  await assert.rejects(() => get(query + '&history_from=2026-09-01&as_of=2026-10-31'), (error) => error.status >= 400);
  kind = 'BUYER';
  assert.equal(sent.some(row => row.url.includes('fin_di_captures?') || row.url.includes('bcb.gov.br')), false);
});

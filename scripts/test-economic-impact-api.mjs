import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../lib/api/domains/finance.mjs';

// Leitura econômica integrada (ARA-44 + ARA-27 + ARA-24): POST /api/finance/economic-twin/di-impact.
// Cobre: caminho feliz com CDI observado, fonte indisponível, corte passado sem look-ahead,
// premissas ausentes e recusadas, moeda fora de escopo, choques e janelas inválidos,
// organização/entidade indevidas, truncamento do PostgREST e ausência de escrita.

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const ORG = '00000000-0000-4000-8000-0000000000b1';
const ENT = '00000000-0000-4000-8000-00000000e0a1';
const ACTOR = '00000000-0000-4000-8000-0000000000a1';
const FAC_CDI = '00000000-0000-4000-8000-0000000000f1';
const FAC_PRE = '00000000-0000-4000-8000-0000000000f2';
const FAC_USD = '00000000-0000-4000-8000-0000000000f3';
const CONTRACT = '00000000-0000-4000-8000-0000000000c1';
const CONTRACT_USD = '00000000-0000-4000-8000-0000000000c2';
const TODAY = new Date().toISOString().slice(0, 10);
const TERMS = {
  indexer: 'cdi', spread_pct_year: 2, di_percentage: 100,
  di_convention: 'di_252_effective_multiplicative', di_calendar: 'nenhum'
};
const PREMISES = { startDate: '2026-12-01', termMonths: 12, system: 'price', holidays: 'nenhum', source: 'premissa sintética de teste' };

let kind = 'BUYER';
let serverMaxRows = null;
let bcbMode = 'ok';
let facilities = [];
let versions = [];
let balances = [];
let history = [];
let stored = [];
let sent = [];
let writes = 0;

// Série SGS sintética: CDI diário de 0,050000% em todo dia útil do intervalo pedido.
function sgsRows(url) {
  const params = new URL(url).searchParams;
  const toIso = (value) => value.split('/').reverse().join('-');
  const rows = [];
  for (let d = new Date(`${toIso(params.get('dataInicial'))}T00:00:00Z`); d <= new Date(`${toIso(params.get('dataFinal'))}T00:00:00Z`); d = new Date(d.getTime() + 86400000)) {
    const weekday = d.getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    rows.push({ data: d.toISOString().slice(0, 10).split('-').reverse().join('/'), valor: '0.050000' });
  }
  return rows;
}

function respond(rows, init) {
  const prefer = String(init?.headers?.Prefer ?? init?.headers?.prefer ?? '');
  const served = serverMaxRows === null ? rows : rows.slice(0, serverMaxRows);
  const total = prefer.includes('count=exact') ? String(rows.length) : '*';
  const range = served.length ? `0-${served.length - 1}/${total}` : `*/${total}`;
  return new Response(JSON.stringify(served), { status: 200, headers: { 'Content-Type': 'application/json', 'Content-Range': range } });
}

globalThis.fetch = async (url, init) => {
  const entry = { url: String(url), method: init?.method || 'GET' };
  sent.push(entry);
  if (entry.method !== 'GET') writes += 1;
  if (entry.url.startsWith('https://api.bcb.gov.br/')) {
    if (bcbMode === 'unavailable') return new Response('erro', { status: 500 });
    return new Response(JSON.stringify(sgsRows(entry.url)), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (entry.url.endsWith('/rpc/fin_di_policy')) {
    assert.deepEqual(JSON.parse(init.body), { p_org: ORG, p_entity: ENT, p_enabled: true,
      p_cents: 500, p_calendar: 'nenhum', p_expected: null });
    return new Response(JSON.stringify(ACTOR));
  }
  let body = [];
  if (entry.url.includes('fin_organizations?select=id')) body = [{ id: ORG, legal_name: 'Grupo', kind }];
  else if (entry.url.includes('fin_legal_entities?select=id')) body = entry.url.includes(`id=eq.${ENT}`) ? [{ id: ENT }] : [];
  else if (entry.url.includes('fin_facilities?select=')) body = facilities;
  else if (entry.url.includes('fin_contract_versions?select=')) body = versions;
  else if (entry.url.includes('fin_facility_balances?select=')) body = balances;
  else if (entry.url.includes('fin_di_captures?')) body = stored;
  else if (entry.url.includes('fin_facility_history?select=')) body = history;
  return respond(body, init);
};

const okDeps = { requireUser: async () => ({ user: { id: ACTOR }, accessToken: 'user-jwt', headers: {} }), enforceRateLimit: async () => {} };

async function post(query, body, deps = okDeps, sub = 'di-impact', method = 'POST') {
  const text = typeof body === 'string' ? body : JSON.stringify(body ?? {});
  const req = Object.assign(Readable.from([text]), { method, url: `/api/finance/economic-twin/${sub}?${query}`, headers: { 'content-length': String(Buffer.byteLength(text)) } });
  const res = { headers: {}, setHeader(key, value) { this.headers[key] = value; }, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, 'economic-twin/' + sub, deps);
  return res;
}

async function rejects(query, body, status, code) {
  await assert.rejects(() => post(query, body), (error) => {
    assert.equal(error.status, status, `esperado ${status}, recebido ${error.status} (${error.message})`);
    if (code) assert.equal(error.code, code);
    assert.doesNotMatch(error.message, /fin_|postgres|relation|select /i);
    return true;
  });
}

function reset() {
  serverMaxRows = null;
  bcbMode = 'ok';
  kind = 'BUYER';
  facilities = [
    { id: FAC_CDI, organization_id: ORG, legal_entity_id: ENT, contract_id: CONTRACT, currency: 'BRL', indexer: 'cdi', spread_pct_year: '2.0000', status: 'active', name: 'CDI', created_at: '2026-01-01T00:00:00Z' },
    { id: FAC_PRE, organization_id: ORG, legal_entity_id: ENT, contract_id: null, currency: 'BRL', indexer: 'pre', spread_pct_year: null, status: 'active', name: 'Pré', created_at: '2026-01-01T00:00:00Z' }
  ];
  versions = [{ contract_id: CONTRACT, organization_id: ORG, version: 1, effective_from: '2026-01-01', recorded_at: '2026-01-02T10:00:00Z', terms: TERMS }];
  balances = [{ facility_id: FAC_CDI, organization_id: ORG, as_of: '2026-09-30', recorded_at: '2026-10-01T09:00:00Z', outstanding_amount: '2500000.00' }];
  history = [];
  sent = [];
  writes = 0;
}

const base = `organization_id=${ORG}&legal_entity_id=${ENT}&as_of=${TODAY}`;
const premisesCdi = { [FAC_CDI]: PREMISES };

// ------------------------------------------------------------ caminho feliz (CDI observado)
reset();
{
  const res = await post(base, { shock_pp: '1.0000', premises: premisesCdi });
  const p = res.payload;
  assert.equal(p.ok, true);
  assert.equal(p.methodology, 'economic-impact-read-v1');
  assert.equal(p.calculation.status, 'calculated');
  assert.equal(p.source_status, 'consulted');
  // O nome da operação acompanha a resposta pela identidade, fora da leitura (e do hash dela).
  assert.equal(p.operation_names[FAC_CDI], 'CDI');
  assert.equal(p.exposures.eligible[0].name, undefined);
  // CDI de 0,05% ao dia útil em 252 dias = 13,4246% a.a. (1,0005^252 - 1), independente da janela.
  assert.equal(p.baseline.annual_di_pct, '13.4246');
  assert.equal(p.baseline.series_id, 12);
  assert.equal(p.alternative.annual_di_pct, '14.4246');
  assert.equal(p.exposures.counts.eligible, 1);
  assert.equal(p.exposures.eligible[0].facility_id, FAC_CDI);
  assert.ok(p.totals.delta_installments.startsWith('1'), 'choque positivo aumenta o serviço');
  assert.equal(p.totals.delta_principal, '0.00', 'principal igual nos dois cenários');
  assert.equal(p.totals.outstanding, '2500000.00');
  assert.equal(p.totals.horizon_months, 12);
  assert.ok(p.maturities.length === 12);
  assert.equal(p.coverage.ratio_bps, 10000);
  assert.equal(p.labels.realized, null);
  assert.equal(p.labels.direct_contractual_impact, false);
  assert.equal(p.labels.premise_dependent_estimate, true);
  // Pré-fixada: excluída da leitura DI, sem valor presumido.
  assert.equal(p.exposures.excluded.find((row) => row.facility_id === FAC_PRE)?.reason, 'indexer_not_di');
  assert.equal(writes, 0, 'leitura não grava nada');
  assert.ok(sent.some((entry) => entry.url.startsWith('https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados')), 'série DI consultada na fonte');
  assert.ok(p.limitations.includes('selic_not_converted_to_cdi'));
  assert.equal(p.provenance[0].balance_as_of, '2026-09-30');
  assert.equal(p.provenance[0].premises_source, PREMISES.source);
}

// ------------------------------------------------------------ fonte indisponível vira motivo
reset();
bcbMode = 'unavailable';
{
  const res = await post(base, { shock_pp: '1.0000', premises: premisesCdi });
  assert.equal(res.payload.source_status, 'unavailable');
  assert.equal(res.payload.calculation.status, 'baseline_unavailable');
  assert.equal(res.payload.totals, null, 'sem baseline não há total');
  assert.equal(res.payload.exposures.counts.eligible, 0);
}

// ------------------------------------------------------------ corte passado: sem look-ahead
reset();
{
  const res = await post(`organization_id=${ORG}&legal_entity_id=${ENT}&as_of=2026-10-30`, { shock_pp: '1.0000', premises: premisesCdi });
  assert.equal(res.payload.calculation.status, 'baseline_unavailable', 'captura de hoje não é conhecimento de 30/10');
  assert.equal(res.payload.baseline, null);
  assert.equal(res.payload.totals, null);
}

reset();
{
  stored = [{
    collected_at: '2026-10-30T21:00:00+00:00', content_hash: 'a'.repeat(64),
    rows: sgsRows('https://api.bcb.gov.br/?dataInicial=01/09/2026&dataFinal=30/10/2026')
  }];
  const res = await post(`organization_id=${ORG}&legal_entity_id=${ENT}&as_of=2026-10-30`, { shock_pp: '1.0000', premises: premisesCdi });
  assert.equal(res.payload.source_status, 'stored');
  assert.equal(res.payload.calculation.status, 'calculated');
  assert.equal(res.payload.baseline.collected_at, '2026-10-30T21:00:00.000Z');
  assert.equal(res.payload.captures[0].content_hash, stored[0].content_hash);
  assert.equal(sent.some(row => row.url.includes('api.bcb.gov.br')), false);
  stored = [];
}

// ------------------------------------------------------------ premissas ausentes e recusadas
reset();
{
  const res = await post(base, { shock_pp: '1.0000' });
  assert.equal(res.payload.calculation.status, 'no_eligible_exposure');
  assert.equal(res.payload.totals, null, 'sem premissa não há total');
  assert.equal(res.payload.exposures.incomplete.find((row) => row.facility_id === FAC_CDI)?.reason, 'schedule_premises_missing');
}
reset();
{
  const res = await post(base, { shock_pp: '1.0000', premises: { [FAC_CDI]: { ...PREMISES, termMonths: 500 } } });
  const row = res.payload.exposures.incomplete.find((item) => item.facility_id === FAC_CDI);
  assert.equal(row?.reason, 'premises_refused');
  assert.equal(row?.detail, 'term_invalid');
  assert.equal(res.payload.totals, null);
}

// ------------------------------------------------------------ moeda fora de escopo é excluída
reset();
// Contrato próprio: sem compartilhamento, a exclusão é só por moeda.
facilities.push({ id: FAC_USD, organization_id: ORG, legal_entity_id: ENT, contract_id: CONTRACT_USD, currency: 'USD', indexer: 'cdi', spread_pct_year: '2.0000', status: 'active', name: 'USD', created_at: '2026-01-01T00:00:00Z' });
versions.push({ contract_id: CONTRACT_USD, organization_id: ORG, version: 1, effective_from: '2026-01-01', recorded_at: '2026-01-02T10:00:00Z', terms: TERMS });
balances.push({ facility_id: FAC_USD, organization_id: ORG, as_of: '2026-09-30', recorded_at: '2026-10-01T09:00:00Z', outstanding_amount: '1000.00' });
{
  const res = await post(base, { shock_pp: '1.0000', premises: { [FAC_CDI]: PREMISES, [FAC_USD]: PREMISES } });
  const usd = res.payload.exposures.excluded.find((row) => row.facility_id === FAC_USD);
  assert.equal(usd?.reason, 'currency_outside_scope');
  assert.equal(res.payload.exposures.counts.eligible, 1);
  assert.equal(res.payload.totals.outstanding, '2500000.00', 'USD fora do total BRL');
}

// ------------------------------------------------------------ entradas inválidas
reset();
await rejects(base, { shock_pp: 'abc', premises: premisesCdi }, 422, 'shock_invalid');
reset();
{
  const res = await post(base, { shock_pp: '100.0000', premises: premisesCdi });
  assert.equal(res.payload.calculation.status, 'alternative_out_of_range', 'alternativa acima de 100% a.a. é recusada');
}
reset();
await rejects(base, { window_business_days: 3, premises: premisesCdi }, 400, 'window_invalid');
reset();
await rejects(base, { window_business_days: 21.5, premises: premisesCdi }, 400, 'invalid_window');
reset();
await rejects(base, { premises: { 'nao-uuid': PREMISES } }, 400, 'invalid_premises');
reset();
await rejects(base, { premises: { [FAC_CDI]: 'texto' } }, 400, 'invalid_premises');
reset();
await rejects(base, { premises: { '00000000-0000-4000-8000-0000000000ff': PREMISES } }, 422, 'premise_for_unknown_exposure');
reset();
await rejects(base, { holidays: 2026 }, 400, 'invalid_calendar');
reset();
await rejects(base, '{not json', 400);

// ------------------------------------------------------------ escopo de acesso
reset();
kind = 'SUPPLIER';
await rejects(base, { premises: premisesCdi }, 400, 'organization_kind');
reset();
await rejects(`organization_id=${ORG}&legal_entity_id=00000000-0000-4000-8000-00000000dead&as_of=${TODAY}`, {}, 404, 'entity_not_found');
reset();
await rejects(`organization_id=${ORG}&legal_entity_id=${ENT}&as_of=2026-02-30`, {}, 400, 'invalid_as_of');

// ------------------------------------------------------------ truncamento do PostgREST no POST
reset();
serverMaxRows = 1;
await rejects(base, { premises: premisesCdi }, 502, 'operational_response_truncated');

reset();
const monitor = (body, method) => post(base, body, okDeps, 'di-monitor', method);
assert.deepEqual((await monitor({}, 'GET')).payload, { ok: true, policy: null, latest: null, material: [] });
const requests = sent.filter(entry => entry.url.includes('fin_events?'));
assert.equal(requests.length, 3);
for (const { url } of requests) {
  const params = new URL(url).searchParams;
  assert.equal(params.get('organization_id'), 'eq.' + ORG);
  assert.equal(params.get('legal_entity_id'), 'eq.' + ENT);
}
for (const threshold_cents of [0, 1.5, null]) {
  await assert.rejects(monitor({ enabled: true, calendar: 'nenhum', threshold_cents }), { code: 'invalid_monitor_policy' });
}
assert.equal((await monitor({ enabled: true, calendar: 'nenhum', threshold_cents: 500, p_org: ACTOR })).payload.version, ACTOR);
kind = 'PROVIDER';
await assert.rejects(monitor({}, 'GET'));
console.log('test-economic-impact-api: ok');

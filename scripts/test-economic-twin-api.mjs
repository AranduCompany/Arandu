import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../lib/api/domains/finance.mjs';

// Economic Digital Twin (ARA-44): rota GET /api/finance/economic-twin/di-exposures.
// Cobre: autenticação, organização e entidade, corte as-of nos filtros do Supabase,
// reconstrução de histórico de facilities, versões e saldos fora de escopo, precisão
// em texto, respostas incompletas, identidades duplicadas, limites de volume e vazamento.

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const ORG = '00000000-0000-4000-8000-0000000000b1';
const OTHER_ORG = '00000000-0000-4000-8000-0000000000b2';
const ENT = '00000000-0000-4000-8000-00000000e0a1';
const OTHER_ENT = '00000000-0000-4000-8000-00000000e0b2';
const ACTOR = '00000000-0000-4000-8000-0000000000a1';
const FAC_CDI = '00000000-0000-4000-8000-0000000000f1';
const FAC_PRE = '00000000-0000-4000-8000-0000000000f2';
const CONTRACT = '00000000-0000-4000-8000-0000000000c1';

const TERMS = {
  indexer: 'cdi', spread_pct_year: 2, di_percentage: 100,
  di_convention: 'di_252_effective_multiplicative', di_calendar: 'nenhum', currency: 'BRL'
};

let kind = 'BUYER';
let organizationRows = null;
let facilities = [];
let versions = [];
let balances = [];
let history = [];
let sent = [];
let entityRows = [{ id: ENT }];

// Simula o PostgREST: `db-max-rows` do servidor corta a resposta mesmo quando o cliente pede mais,
// e `Content-Range` informa o total real somente com `Prefer: count=exact`.
let serverMaxRows = null;
function respond(rows, init) {
  const prefer = String(init?.headers?.Prefer ?? init?.headers?.prefer ?? '');
  const served = serverMaxRows === null ? rows : rows.slice(0, serverMaxRows);
  const total = prefer.includes('count=exact') ? String(rows.length) : '*';
  const range = served.length ? `0-${served.length - 1}/${total}` : `*/${total}`;
  return new Response(JSON.stringify(served), { status: 200, headers: { 'Content-Type': 'application/json', 'Content-Range': range } });
}

globalThis.fetch = async (url, init) => {
  const entry = { url: String(url) };
  sent.push(entry);
  let body = [];
  if (entry.url.includes('fin_organizations?select=id')) body = organizationRows ?? [{ id: ORG, legal_name: 'Grupo', kind }];
  else if (entry.url.includes('fin_legal_entities?select=id')) body = entityRows;
  else if (entry.url.includes('fin_facilities?select=')) body = facilities;
  else if (entry.url.includes('fin_contract_versions?select=')) body = versions;
  else if (entry.url.includes('fin_facility_balances?select=')) body = balances;
  else if (entry.url.includes('fin_facility_history?select=')) body = history;
  return respond(body, init);
};

const okDeps = { requireUser: async () => ({ user: { id: ACTOR }, accessToken: 'user-jwt', headers: {} }), enforceRateLimit: async () => {} };
async function call(url, deps = okDeps) {
  const req = Object.assign(Readable.from([]), { method: 'GET', url, headers: {} });
  const res = { headers: {}, setHeader(key, value) { this.headers[key] = value; }, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, 'economic-twin/di-exposures', deps);
  return res;
}
async function rejects(url, status, code, deps) {
  await assert.rejects(() => call(url, deps), (error) => {
    assert.equal(error.status, status, `esperado ${status}, recebido ${error.status} (${error.message})`);
    if (code) assert.equal(error.code, code);
    assert.doesNotMatch(error.message, /fin_|postgres|relation|select /i);
    return true;
  });
}
function reset() {
  serverMaxRows = null;
  kind = 'BUYER';
  organizationRows = null;
  entityRows = [{ id: ENT }];
  facilities = [
    { id: FAC_CDI, organization_id: ORG, legal_entity_id: ENT, contract_id: CONTRACT, currency: 'BRL', indexer: 'cdi', spread_pct_year: '2.0000', status: 'active', name: 'CDI', created_at: '2026-01-01T00:00:00Z' },
    { id: FAC_PRE, organization_id: ORG, legal_entity_id: ENT, contract_id: null, currency: 'BRL', indexer: 'pre', spread_pct_year: null, status: 'active', name: 'Pré', created_at: '2026-01-01T00:00:00Z' }
  ];
  versions = [{ contract_id: CONTRACT, organization_id: ORG, version: 1, effective_from: '2026-01-01', recorded_at: '2026-01-02T10:00:00Z', terms: TERMS }];
  balances = [{ facility_id: FAC_CDI, organization_id: ORG, as_of: '2026-09-30', recorded_at: '2026-10-01T09:00:00Z', outstanding_amount: '2500000.00' }];
  history = [];
  sent = [];
}

const base = `/api/finance/economic-twin/di-exposures?organization_id=${ORG}&legal_entity_id=${ENT}`;
const urls = () => sent.map((entry) => entry.url).join('\n');

// ------------------------------------------------------------ caminho feliz
reset();
{
  const res = await call(`${base}&as_of=2026-10-31`);
  assert.equal(res.payload.ok, true);
  assert.equal(res.payload.methodology, 'economic-twin-di-exposure-v2');
  assert.equal(res.payload.cutoff, '2026-10-31T23:59:59.999Z');
  const cdi = res.payload.exposures.find((row) => row.facility_id === FAC_CDI);
  assert.equal(cdi.classification, 'calculable_di_252');
  assert.equal(cdi.balance.outstanding, '2500000.00');
  assert.equal(res.payload.exposures.find((row) => row.facility_id === FAC_PRE).classification, 'outside_di');
  assert.equal(res.payload.summary.calculable_outstanding_by_currency.BRL, '2500000.00');
  // A facility pré-fixada é outside_di e não bloqueia a consolidação do DI.
  assert.equal(res.payload.summary.consolidated_di_exposure.status, 'complete');
  assert.deepEqual(res.payload.summary.consolidated_di_exposure.by_currency, { BRL: '2500000.00' });
  assert.equal(res.payload.temporal_guarantees.replay_integral, false);
  const sql = urls();
  assert.match(sql, /fin_contract_versions\?[^ ]*effective_from=lte\.2026-10-31/);
  assert.match(sql, /fin_contract_versions\?[^ ]*recorded_at=lte\.2026-10-31T23%3A59%3A59\.999Z/);
  assert.match(sql, /fin_facility_balances\?[^ ]*as_of=lte\.2026-10-31/);
  assert.match(sql, /fin_facility_balances\?select=[^ ]*outstanding_amount::text/, 'saldo lido como texto');
  assert.match(sql, /fin_facilities\?select=[^ ]*spread_pct_year::text/, 'spread lido como texto');
  assert.match(sql, /fin_facility_history\?[^ ]*changed_at=gt\.2026-10-31T23%3A59%3A59\.999Z/, 'histórico após o corte');
  assert.match(sql, /fin_facilities\?[^ ]*organization_id=eq\./);
  assert.doesNotMatch(sql, /service_role|SERVICE_ROLE/i);
  assert.ok(sent.every((entry) => entry.url.includes('organization_id=eq.') || entry.url.includes('fin_organizations')), 'toda leitura filtrada por organização');
}

// -------------------------------------------- histórico de facility após o corte
reset();
{
  facilities[0] = { ...facilities[0], status: 'matured' };
  history = [{ facility_id: FAC_CDI, organization_id: ORG, changed_at: '2026-11-10T00:00:00Z', previous: { status: 'active' } }];
  const past = await call(`${base}&as_of=2026-10-31`);
  assert.equal(past.payload.exposures.find((row) => row.facility_id === FAC_CDI).classification, 'calculable_di_252');
  const later = await call(`${base}&as_of=2026-11-30`);
  assert.equal(later.payload.exposures.find((row) => row.facility_id === FAC_CDI).classification, 'out_of_scope');
}

// --------------------------------------------------- fora de escopo da fonte
reset();
{
  // Versão e saldo de outra organização devolvidos por engano não podem ser usados.
  versions.push({ contract_id: CONTRACT, organization_id: OTHER_ORG, version: 9, effective_from: '2026-01-01', recorded_at: '2026-01-02T10:00:00Z', terms: { ...TERMS, di_percentage: 999 } });
  balances.push({ facility_id: FAC_CDI, organization_id: OTHER_ORG, as_of: '2026-10-01', recorded_at: '2026-10-02T00:00:00Z', outstanding_amount: '1.00' });
  const res = await call(`${base}&as_of=2026-10-31`);
  const cdi = res.payload.exposures.find((row) => row.facility_id === FAC_CDI);
  assert.equal(cdi.contract_version, 1);
  assert.equal(cdi.declared_terms.di_percentage, 100);
  assert.equal(cdi.balance.outstanding, '2500000.00');
  assert.doesNotMatch(JSON.stringify(res.payload), new RegExp(OTHER_ORG));
}

// ------------------------------------------------------- corte e parâmetros
reset();
{
  await rejects(`${base}&as_of=2026-02-30`, 400, 'invalid_as_of');
  await rejects(`${base}&as_of=2999-01-01`, 400, 'invalid_as_of');
  await rejects(`/api/finance/economic-twin/di-exposures?organization_id=${ORG}&as_of=2026-10-31`, 400);
  await rejects(`${base.replace(ENT, 'nao-uuid')}&as_of=2026-10-31`, 400);
}

// ------------------------------------------------------ autenticação/autorização
reset();
{
  await rejects(`${base}&as_of=2026-10-31`, 401, undefined, {
    requireUser: async () => { const error = new Error('Sessão ausente'); error.status = 401; error.code = 'unauthenticated'; throw error; },
    enforceRateLimit: async () => {}
  });
  kind = 'PROVIDER';
  await rejects(`${base}&as_of=2026-10-31`, 400, 'organization_kind');
  kind = 'BUYER';
  organizationRows = [];
  await rejects(`${base}&as_of=2026-10-31`, 403, 'organization_forbidden');
  organizationRows = null;
  entityRows = [];
  await rejects(`${base.replace(ENT, OTHER_ENT)}&as_of=2026-10-31`, 404, 'entity_not_found');
  entityRows = [{ id: ENT }];
}

// ---------------------------------------------------- respostas incompletas
reset();
{
  const saved = facilities;
  facilities = { error: 'parcial' };
  await rejects(`${base}&as_of=2026-10-31`, 502, 'invalid_operational_response');
  facilities = saved;
  facilities.push({ ...facilities[0] });
  await rejects(`${base}&as_of=2026-10-31`, 502, 'invalid_operational_response');
  facilities = saved;
}

// ---------------------------------------------------------------- limites
const idOf = (index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
reset();
{
  const saved = facilities;
  facilities = Array.from({ length: 2000 }, (_, index) => ({
    id: idOf(index), organization_id: ORG, legal_entity_id: ENT, contract_id: null, currency: 'BRL', indexer: 'pre', status: 'active', name: 'lote', created_at: '2026-01-01T00:00:00Z'
  }));
  await rejects(`${base}&as_of=2026-10-31`, 422, 'di_snapshot_too_large');
  facilities = saved;
}
reset();
{
  balances = Array.from({ length: 10000 }, () => ({ facility_id: FAC_CDI, organization_id: ORG, as_of: '2026-09-30', recorded_at: '2026-10-01T09:00:00Z', outstanding_amount: '1.00' }));
  await rejects(`${base}&as_of=2026-10-31`, 422, 'di_snapshot_too_large');
}
reset();
{
  versions = Array.from({ length: 10000 }, (_, index) => ({ contract_id: CONTRACT, organization_id: ORG, version: index + 1, effective_from: '2026-01-01', recorded_at: '2026-01-02T10:00:00Z', terms: TERMS }));
  await rejects(`${base}&as_of=2026-10-31`, 422, 'di_snapshot_too_large');
}
reset();
{
  history = Array.from({ length: 10000 }, () => ({ facility_id: FAC_CDI, organization_id: ORG, changed_at: '2026-11-10T00:00:00Z', previous: { status: 'active' } }));
  await rejects(`${base}&as_of=2026-10-31`, 422, 'di_snapshot_too_large');
}

// ---------------------------------------------------------- regressões (endurecimento)
// Teto de linhas do servidor abaixo do limite declarado: resposta cortada não pode virar snapshot completo.
reset();
serverMaxRows = 1;
await rejects(`${base}&as_of=2026-10-31`, 502, 'operational_response_truncated');
serverMaxRows = null;

// UUID de entidade em maiúsculas é aceito pela rota e precisa encontrar as mesmas facilities.
reset();
{
  const res = await call(`${base.replace(ENT, ENT.toUpperCase())}&as_of=2026-10-31`);
  assert.equal(res.payload.scope.legal_entity_id, ENT, 'entidade normalizada');
  assert.equal(res.payload.exposures.find((row) => row.facility_id === FAC_CDI)?.classification, 'calculable_di_252');
  assert.equal(res.payload.summary.consolidated_di_exposure.by_currency.BRL, '2500000.00');
}

// Ausência de exposição DI não é exposição zero consolidada.
reset();
facilities = [];
{
  const res = await call(`${base}&as_of=2026-10-31`);
  assert.equal(res.payload.summary.consolidated_di_exposure.status, 'no_di_exposure_registered');
  assert.equal(res.payload.summary.consolidated_di_exposure.by_currency, null);
}

console.log('test-economic-twin-api: ok');

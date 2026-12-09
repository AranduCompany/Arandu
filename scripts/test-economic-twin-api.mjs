import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../lib/api/domains/finance.mjs';

// Economic Digital Twin (ARA-44): rota GET /api/finance/economic-twin/di-exposures.
// Verifica validação, autorização de organização, entidade, corte as-of nos
// filtros enviados ao Supabase, limite de volume e ausência de vazamento.

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const ORG = '00000000-0000-4000-8000-0000000000b1';
const ENT = '00000000-0000-4000-8000-00000000e0a1';
const OTHER_ENT = '00000000-0000-4000-8000-00000000e0b2';
const ACTOR = '00000000-0000-4000-8000-0000000000a1';
const FAC_CDI = '00000000-0000-4000-8000-0000000000f1';
const FAC_PRE = '00000000-0000-4000-8000-0000000000f2';
const CONTRACT = '00000000-0000-4000-8000-0000000000c1';

const TERMS = {
  indexer: 'cdi', spread_pct_year: 2, di_percentage: '100',
  di_convention: 'di_252_effective_multiplicative', di_calendar: 'nenhum', currency: 'BRL'
};

let kind = 'BUYER';
let facilities = [];
let versions = [];
let balances = [];
let sent = [];
let entityRows = [{ id: ENT }];

globalThis.fetch = async (url, options = {}) => {
  const entry = { url: String(url), method: options.method || 'GET', authorization: options.headers?.Authorization };
  sent.push(entry);
  let body = [];
  if (entry.url.includes('fin_organizations?select=id')) body = [{ id: ORG, legal_name: 'Grupo', kind }];
  else if (entry.url.includes('fin_legal_entities?select=id')) body = entityRows;
  else if (entry.url.includes('fin_facilities?select=')) body = facilities;
  else if (entry.url.includes('fin_contract_versions?select=')) body = versions;
  else if (entry.url.includes('fin_facility_balances?select=')) body = balances;
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
};

const deps = { requireUser: async () => ({ user: { id: ACTOR }, accessToken: 'user-jwt', headers: {} }), enforceRateLimit: async () => {} };
async function call(url) {
  const req = Object.assign(Readable.from([]), { method: 'GET', url, headers: {} });
  const res = { headers: {}, setHeader(key, value) { this.headers[key] = value; }, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, 'economic-twin/di-exposures', deps);
  return res;
}
async function rejects(url, status, code) {
  await assert.rejects(() => call(url), (error) => {
    assert.equal(error.status, status, `esperado ${status}, recebido ${error.status} (${error.message})`);
    if (code) assert.equal(error.code, code);
    assert.doesNotMatch(error.message, /fin_|postgres|relation|select /i);
    return true;
  });
}

const base = `/api/finance/economic-twin/di-exposures?organization_id=${ORG}&legal_entity_id=${ENT}`;
facilities = [
  { id: FAC_CDI, organization_id: ORG, legal_entity_id: ENT, contract_id: CONTRACT, currency: 'BRL', indexer: 'cdi', spread_pct_year: 2, status: 'active', name: 'CDI' },
  { id: FAC_PRE, organization_id: ORG, legal_entity_id: ENT, contract_id: null, currency: 'BRL', indexer: 'pre', spread_pct_year: null, status: 'active', name: 'Pré' }
];
versions = [{ contract_id: CONTRACT, organization_id: ORG, version: 1, effective_from: '2026-01-01', recorded_at: '2026-01-02T10:00:00Z', terms: TERMS }];
balances = [{ facility_id: FAC_CDI, organization_id: ORG, as_of: '2026-09-30', recorded_at: '2026-10-01T09:00:00Z', outstanding_amount: '2500000.00' }];

// ------------------------------------------------------------ caminho feliz
{
  const res = await call(`${base}&as_of=2026-10-31`);
  assert.equal(res.payload.ok, true);
  assert.equal(res.payload.methodology, 'economic-twin-di-exposure-v1');
  assert.equal(res.payload.cutoff, '2026-10-31T23:59:59.999Z');
  const cdi = res.payload.exposures.find((row) => row.facility_id === FAC_CDI);
  assert.equal(cdi.classification, 'confirmed_calculable');
  assert.equal(cdi.balance.outstanding, '2500000.00');
  assert.equal(res.payload.exposures.find((row) => row.facility_id === FAC_PRE).classification, 'outside_di');
  assert.equal(res.payload.summary.outstanding_by_currency.BRL.confirmed_calculable, '2500000.00');
  assert.ok(res.payload.limitations.includes('impact_not_calculated_by_snapshot'));
  const sql = sent.map((entry) => entry.url).join('\n');
  // Corte aplicado também no Supabase (defesa adicional ao cálculo puro).
  assert.match(sql, /fin_contract_versions\?[^ ]*effective_from=lte\.2026-10-31/);
  assert.match(sql, /fin_contract_versions\?[^ ]*recorded_at=lte\.2026-10-31T23%3A59%3A59\.999Z/);
  assert.match(sql, /fin_facility_balances\?[^ ]*as_of=lte\.2026-10-31/);
  assert.match(sql, /fin_facilities\?[^ ]*organization_id=eq\./);
  assert.doesNotMatch(sql, /service_role|SERVICE_ROLE/i);
  assert.ok(sent.every((entry) => entry.authorization === 'Bearer user-jwt'), 'todas as leituras usam o JWT do usuário');
}

// ------------------------------------------------------- corte e parâmetros
{
  await rejects(`${base}&as_of=2026-02-30`, 400, 'invalid_as_of');
  await rejects(`${base}&as_of=2999-01-01`, 400, 'invalid_as_of');
  await rejects(`/api/finance/economic-twin/di-exposures?organization_id=${ORG}&as_of=2026-10-31`, 400);
  await rejects(`${base}&as_of=2026-10-31`.replace(ENT, 'nao-uuid'), 400);
}

// ---------------------------------------------------------- autorização
{
  kind = 'PROVIDER';
  await rejects(`${base}&as_of=2026-10-31`, 400, 'organization_kind');
  kind = 'BUYER';
  entityRows = [];
  await rejects(`${base.replace(ENT, OTHER_ENT)}&as_of=2026-10-31`, 404, 'entity_not_found');
  entityRows = [{ id: ENT }];
}

// ---------------------------------------------------------------- limite
{
  const saved = facilities;
  facilities = Array.from({ length: 2000 }, (_, index) => ({
    id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, organization_id: ORG, legal_entity_id: ENT,
    contract_id: null, currency: 'BRL', indexer: 'pre', status: 'active', name: 'lote'
  }));
  await rejects(`${base}&as_of=2026-10-31`, 422, 'di_snapshot_too_large');
  facilities = saved;
}

console.log('test-economic-twin-api: ok');

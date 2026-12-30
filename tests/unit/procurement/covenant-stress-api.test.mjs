import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';

// "Hoje" é fixo: a premissa começa hoje, e sem data da primeira parcela o motor só aceita início do dia 1 ao 28.
mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-27T15:00:00Z') });

// ARA-27: POST /api/finance/economic-twin/di-impact com covenant_premises. Covenants lidos sob RLS
// na organização; entidade e data de registro delimitam o escopo; nada é gravado. Rede simulada.

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const ORG = '00000000-0000-4000-8000-0000000000b1';
const ENT = '00000000-0000-4000-8000-00000000e0a1';
const OTHER_ENT = '00000000-0000-4000-8000-00000000e0a2';
const ACTOR = '00000000-0000-4000-8000-0000000000a1';
const FAC = '00000000-0000-4000-8000-0000000000f1';
const CONTRACT = '00000000-0000-4000-8000-0000000000c1';
const OB = '00000000-0000-4000-8000-0000000000d1';
const OB_OTHER = '00000000-0000-4000-8000-0000000000d2';
const OB_LATE = '00000000-0000-4000-8000-0000000000d3';
const TODAY = new Date().toISOString().slice(0, 10);
const TERMS = { indexer: 'cdi', spread_pct_year: 2, di_percentage: 100, di_convention: 'di_252_effective_multiplicative', di_calendar: 'nenhum' };

let sent = [];
let obligationCount = null;

function sgsRows(url) {
  const params = new URL(url).searchParams;
  const toIso = (value) => value.split('/').reverse().join('-');
  const rows = [];
  for (let d = new Date(`${toIso(params.get('dataInicial'))}T00:00:00Z`); d <= new Date(`${toIso(params.get('dataFinal'))}T00:00:00Z`); d = new Date(d.getTime() + 86400000)) {
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    rows.push({ data: d.toISOString().slice(0, 10).split('-').reverse().join('/'), valor: '0.050000' });
  }
  return rows;
}

const obligations = [
  { id: OB, contract_id: CONTRACT, legal_entity_id: ENT, title: 'DSCR mínimo', kind: 'financial_covenant', status: 'active', created_at: '2026-01-05T10:00:00+00:00' },
  { id: OB_OTHER, contract_id: CONTRACT, legal_entity_id: OTHER_ENT, title: 'DSCR outra entidade', kind: 'financial_covenant', status: 'active', created_at: '2026-01-05T10:00:00+00:00' },
  { id: OB_LATE, contract_id: CONTRACT, legal_entity_id: ENT, title: 'DSCR futuro', kind: 'financial_covenant', status: 'active', created_at: '2999-01-01T00:00:00+00:00' }
];
const covenants = [OB, OB_OTHER, OB_LATE].map((id) => ({ obligation_id: id, metric: 'Cobertura do serviço da dívida', operator: 'ge', threshold: '1.2000', unit: 'ratio', currency: null }));

globalThis.fetch = async (url, init) => {
  const entry = { url: String(url), method: init?.method || 'GET' };
  sent.push(entry);
  if (entry.url.startsWith('https://api.bcb.gov.br/')) return Response.json(sgsRows(entry.url));
  let body = [];
  if (entry.url.includes('fin_organizations?select=id')) body = [{ id: ORG, legal_name: 'Grupo', kind: 'BUYER' }];
  else if (entry.url.includes('fin_legal_entities?select=id')) body = [{ id: ENT }];
  else if (entry.url.includes('fin_facilities?select=')) body = [{ id: FAC, organization_id: ORG, legal_entity_id: ENT, contract_id: CONTRACT, currency: 'BRL', indexer: 'cdi', spread_pct_year: '2.0000', status: 'active', name: 'CDI', created_at: '2026-01-01T00:00:00Z' }];
  else if (entry.url.includes('fin_contract_versions?select=')) body = [{ contract_id: CONTRACT, organization_id: ORG, version: 1, effective_from: '2026-01-01', recorded_at: '2026-01-02T10:00:00Z', terms: TERMS }];
  else if (entry.url.includes('fin_facility_balances?select=')) body = [{ facility_id: FAC, organization_id: ORG, as_of: '2026-09-30', recorded_at: '2026-10-01T09:00:00Z', outstanding_amount: '2500000.00' }];
  else if (entry.url.includes('fin_obligations?select=')) body = obligations.filter((row) => entry.url.includes(row.id));
  else if (entry.url.includes('fin_covenants?select=')) body = covenants.filter((row) => entry.url.includes(row.obligation_id));
  const total = entry.url.includes('fin_obligations?select=') && obligationCount !== null ? obligationCount : body.length;
  const range = body.length ? `0-${body.length - 1}/${total}` : `*/${total}`;
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json', 'Content-Range': range } });
};

const deps = { requireUser: async () => ({ user: { id: ACTOR }, accessToken: 'user-jwt', headers: {} }), enforceRateLimit: async () => {} };
const query = `organization_id=${ORG}&legal_entity_id=${ENT}&as_of=${TODAY}`;
const premises = { [FAC]: { startDate: TODAY, termMonths: 12, system: 'price', holidays: 'nenhum', source: 'premissa sintética de teste' } };
const covenantPremise = { formula: 'debt_service_coverage', numerator_amount: '1500000.00', numerator_source: 'EBITDA 12m informado pela tesouraria', other_amount: '0.00', other_source: 'Sem outra dívida na entidade', window_months: 12 };

async function post(body) {
  const text = JSON.stringify(body);
  const req = Object.assign(Readable.from([text]), { method: 'POST', url: `/api/finance/economic-twin/di-impact?${query}`, headers: { 'content-length': String(Buffer.byteLength(text)) } });
  const res = { headers: {}, setHeader(key, value) { this.headers[key] = value; }, end(value) { this.payload = JSON.parse(value); } };
  await handleFinance(req, res, 'economic-twin/di-impact', deps);
  return res.payload;
}

test('margem do covenant registrado sob choque, com escopo de entidade e de corte', async () => {
  sent = []; obligationCount = null;
  const payload = await post({ shock_pp: '1.0000', premises, covenant_premises: { [OB.toUpperCase()]: covenantPremise, [OB_OTHER]: covenantPremise, [OB_LATE]: covenantPremise } });
  assert.equal(payload.calculation.status, 'calculated');
  const stress = payload.covenant_stress;
  assert.equal(stress.ok, true);
  const byId = Object.fromEntries(stress.covenants.map((row) => [row.obligation_id, row]));
  assert.equal(byId[OB].status, 'evaluated');
  assert.equal(byId[OB].registered.threshold, '1.2000');
  assert.equal(byId[OB].formula.di_component_baseline, payload.totals.baseline_installments);
  assert.ok(Number(byId[OB].alternative.ratio) < Number(byId[OB].baseline.ratio));
  assert.equal(byId[OB_OTHER].reason, 'covenant_outside_entity');
  assert.equal(byId[OB_LATE].reason, 'covenant_registered_after_cutoff');
  assert.equal(stress.labels.compliance_determination, false);
  assert.equal(sent.filter((row) => row.method !== 'GET').length, 0, 'leitura não grava');
  assert.ok(sent.some((row) => row.url.includes('fin_covenants?select=') && row.url.includes(`organization_id=eq.${ORG}`)));
});

test('sem covenant_premises a leitura não consulta covenants', async () => {
  sent = [];
  const payload = await post({ shock_pp: '1.0000', premises });
  assert.equal(payload.covenant_stress, null);
  assert.equal(sent.some((row) => row.url.includes('fin_covenants')), false);
});

test('entradas inválidas e resposta truncada são recusadas', async () => {
  const fails = async (body, status, code) => assert.rejects(() => post(body), (error) => error.status === status && (!code || error.code === code));
  await fails({ premises, covenant_premises: [] }, 400, 'invalid_covenant_premises');
  await fails({ premises, covenant_premises: {} }, 400, 'invalid_covenant_premises');
  await fails({ premises, covenant_premises: { 'não-uuid': covenantPremise } }, 400, 'invalid_covenant_premises');
  await fails({ premises, covenant_premises: { [OB]: 'x' } }, 400, 'invalid_covenant_premises');
  await fails({ premises, covenant_premises: { [OB]: covenantPremise, [OB.toUpperCase()]: covenantPremise } }, 400, 'invalid_covenant_premises');
  obligationCount = 5;
  await fails({ premises, covenant_premises: { [OB]: covenantPremise } }, 502, 'operational_response_truncated');
  obligationCount = null;
});

import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { handleFinance } from '../../../lib/api/domains/finance.mjs';

// "Hoje" é fixo: a premissa começa hoje, e sem data da primeira parcela o motor só aceita início do dia 1 ao 28.
mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-27T15:00:00Z') });

// ARA-43: rotas de missão econômica com rede simulada. A prova contra PostgreSQL e PostgREST
// reais está em scripts/test-economic-missions-api.mjs; aqui fica o contrato da API no CI:
// a leitura e o plano vêm do servidor, e o executor para quando o banco recusa a reivindicação.

process.env.SUPABASE_URL = 'https://supabase.example.invalid';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
const ATTESTATION = '00000000-0000-4000-8000-0000000000aa';

const ORG = '00000000-0000-4000-8000-0000000000b1';
const ENT = '00000000-0000-4000-8000-00000000e0a1';
const ACTOR = '00000000-0000-4000-8000-0000000000a1';
const FAC = '00000000-0000-4000-8000-0000000000f1';
const CONTRACT = '00000000-0000-4000-8000-0000000000c1';
const MISSION = '00000000-0000-4000-8000-0000000000e1';
const TODAY = new Date().toISOString().slice(0, 10);
const TERMS = { indexer: 'cdi', spread_pct_year: 2, di_percentage: 100, di_convention: 'di_252_effective_multiplicative', di_calendar: 'nenhum' };

let sent = [];
let claimAnswer = { ok: false, reason: 'economic_context_changed', state: 'blocked' };
let missionRow = null;

function sgsRows(url) {
  const params = new URL(url).searchParams;
  const toIso = (value) => value.split('/').reverse().join('-');
  const rows = [];
  for (let d = new Date(`${toIso(params.get('dataInicial'))}T00:00:00Z`); d <= new Date(`${toIso(params.get('dataFinal'))}T00:00:00Z`); d = new Date(d.getTime() + 86400000)) {
    if (d.getUTCDay() % 6) rows.push({ data: d.toISOString().slice(0, 10).split('-').reverse().join('/'), valor: '0.050000' });
  }
  return rows;
}

globalThis.fetch = async (url, init) => {
  const entry = { url: String(url), method: init?.method || 'GET', body: init?.body ? JSON.parse(init.body) : null, auth: new Headers(init?.headers || {}).get('authorization') || '' };
  sent.push(entry);
  if (entry.url.startsWith('https://api.bcb.gov.br/')) return Response.json(sgsRows(entry.url));
  let body = [];
  if (entry.url.includes('fin_organizations?select=id')) body = [{ id: ORG, legal_name: 'Grupo', kind: 'BUYER' }];
  else if (entry.url.includes('fin_legal_entities?select=id')) body = [{ id: ENT }];
  else if (entry.url.includes('fin_facilities?select=')) body = [{ id: FAC, organization_id: ORG, legal_entity_id: ENT, contract_id: CONTRACT, currency: 'BRL', indexer: 'cdi', spread_pct_year: '2.0000', status: 'active', name: 'CDI', created_at: '2026-01-01T00:00:00Z' }];
  else if (entry.url.includes('fin_contract_versions?select=')) body = [{ contract_id: CONTRACT, organization_id: ORG, version: 1, effective_from: '2026-01-01', recorded_at: '2026-01-02T10:00:00Z', terms: TERMS }];
  else if (entry.url.includes('fin_facility_balances?select=')) body = [{ facility_id: FAC, organization_id: ORG, as_of: '2026-09-30', recorded_at: '2026-10-01T09:00:00Z', outstanding_amount: '2500000.00' }];
  else if (entry.url.includes('rpc/fin_economic_mission_attest_')) body = ATTESTATION;
  else if (entry.url.includes('rpc/fin_economic_mission_propose')) body = { id: MISSION, reused: false };
  else if (entry.url.includes('rpc/fin_economic_mission_claim')) body = claimAnswer;
  else if (entry.url.includes('fin_economic_missions?select=')) body = missionRow ? [missionRow] : [];
  const range = Array.isArray(body) ? (body.length ? `0-${body.length - 1}/${body.length}` : '*/0') : '0-0/1';
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json', 'Content-Range': range } });
};

const deps = { requireUser: async () => ({ user: { id: ACTOR }, accessToken: 'user-jwt', headers: {} }), enforceRateLimit: async () => {} };
const premises = { [FAC]: { startDate: TODAY, termMonths: 12, system: 'price', holidays: 'nenhum', source: 'premissa sintética de teste' } };

async function request(method, route, body) {
  const text = body === undefined ? '' : JSON.stringify(body);
  const req = Object.assign(Readable.from(text ? [text] : []), { method, url: `/api/finance/${route}`, headers: { 'content-length': String(Buffer.byteLength(text)) } });
  const res = { statusCode: 200, headers: {}, setHeader(key, value) { this.headers[key] = value; }, end(value) { this.payload = value ? JSON.parse(value) : null; } };
  await handleFinance(req, res, route.split('?')[0], deps);
  return { status: res.statusCode, body: res.payload };
}

test('propor: plano, impressão digital e materialidade vêm do servidor, não do corpo', async () => {
  sent = [];
  missionRow = { id: MISSION, state: 'proposed', version: 1 };
  const result = await request('POST', `economic-missions/propose?organization_id=${ORG}&legal_entity_id=${ENT}&as_of=${TODAY}`, {
    shock_pp: '1.0000', premises, threshold_amount: '1000.00', threshold_source: 'Política de tesouraria',
    plan: { action: { type: 'transfer_funds' } }, p_fingerprint: 'f'.repeat(64), materiality: { material: true }
  });
  assert.equal(result.status, 201);
  // A leitura calculada vai só na atestação do servidor; a proposta do usuário leva apenas a evidência.
  const call = sent.find((entry) => entry.url.includes('rpc/fin_economic_mission_attest_reading'));
  const propose = sent.find((entry) => entry.url.includes('rpc/fin_economic_mission_propose'));
  assert.ok(call && propose, 'atestação e proposta chamadas');
  assert.deepEqual(propose.body, { p_attestation: ATTESTATION });
  assert.equal(propose.auth, 'Bearer user-jwt', 'proposta com a identidade do usuário');
  assert.equal(call.auth, 'Bearer test-service-key', 'atestação só com a chave do servidor');
  assert.equal(call.body.p_actor, ACTOR, 'atestação em nome do usuário da sessão');
  assert.equal(call.body.p_origin.provenance.trigger.includes('manual'), true);
  assert.ok(sent.indexOf(call) < sent.indexOf(propose));
  assert.equal(call.body.p_plan.action.type, 'create_internal_review_task');
  assert.match(call.body.p_fingerprint, /^[a-f0-9]{64}$/);
  assert.notEqual(call.body.p_fingerprint, 'f'.repeat(64));
  assert.equal(call.body.p_inputs.shock_pp, '1.0000');
  assert.equal(call.body.p_org, ORG);
  assert.equal(call.body.p_entity, ENT);
  assert.ok(Number(call.body.p_plan.estimates.delta_installments) > 1000);
});

test('sem materialidade: nenhuma RPC de missão', async () => {
  sent = [];
  const result = await request('POST', `economic-missions/propose?organization_id=${ORG}&legal_entity_id=${ENT}&as_of=${TODAY}`, {
    shock_pp: '1.0000', premises, threshold_amount: '999999999.00', threshold_source: 'Política de tesouraria'
  });
  assert.equal(result.body.reason, 'below_materiality');
  assert.equal(sent.some((entry) => entry.url.includes('rpc/fin_economic_mission')), false);
});

test('executar: leitura recalculada; recusa do banco interrompe antes do efeito', async () => {
  sent = [];
  missionRow = { id: MISSION, legal_entity_id: ENT, state: 'approved', version: 2, as_of: TODAY, task_id: null, reading_fingerprint: 'a'.repeat(64),
    inputs: { shock_pp: '1.0000', window_business_days: 21, holidays: 'nenhum', premises }, materiality: { threshold_amount: '1000.00', threshold_source: 'Política de tesouraria' } };
  const result = await request('POST', 'economic-missions/execute', { organization_id: ORG, mission_id: MISSION });
  assert.equal(result.status, 409);
  assert.equal(result.body.reason, 'economic_context_changed');
  const attest = sent.find((entry) => entry.url.includes('rpc/fin_economic_mission_attest_execution'));
  const claim = sent.find((entry) => entry.url.includes('rpc/fin_economic_mission_claim'));
  assert.equal(claim.body.p_attestation, ATTESTATION);
  assert.equal(claim.body.p_fingerprint, undefined, 'o cliente não envia leitura ao banco');
  assert.equal(claim.auth, 'Bearer user-jwt');
  assert.equal(attest.auth, 'Bearer test-service-key');
  assert.deepEqual([attest.body.p_actor, attest.body.p_mission, attest.body.p_mission_version], [ACTOR, MISSION, 2]);
  assert.match(attest.body.p_fingerprint, /^[a-f0-9]{64}$/);
  assert.notEqual(attest.body.p_fingerprint, 'a'.repeat(64), 'fingerprint recalculado, não copiado da missão');
  assert.ok(sent.some((entry) => entry.url.startsWith('https://api.bcb.gov.br/')), 'série consultada de novo');
  assert.equal(sent.some((entry) => entry.url.includes('rpc/fin_economic_mission_perform')), false, 'nenhum efeito');
});

test('decidir exige versão e hash exibidos', async () => {
  const result = await request('POST', 'economic-missions/decide', { organization_id: ORG, mission_id: MISSION, decision: 'approve' }).catch((error) => ({ status: error.status, body: { code: error.code } }));
  assert.equal(result.status, 400);
});

test('sem chave do servidor não há revalidação: nada é proposto', async () => {
  sent = [];
  const saved = process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  try {
    const result = await request('POST', `economic-missions/propose?organization_id=${ORG}&legal_entity_id=${ENT}&as_of=${TODAY}`, {
      shock_pp: '1.0000', premises, threshold_amount: '1000.00', threshold_source: 'Política de tesouraria'
    }).catch((error) => ({ status: error.status, body: { code: error.code } }));
    assert.equal(result.status, 503);
    assert.equal(sent.some((entry) => entry.url.includes('rpc/fin_economic_mission_propose')), false);
  } finally { process.env.SUPABASE_SERVICE_ROLE_KEY = saved; }
});

test('motor: missão proposta pelo sistema executa sem atestação e sem recálculo do cliente', async () => {
  sent = [];
  claimAnswer = { ok: false, reason: 'policy_revoked', state: 'blocked' };
  missionRow = { id: MISSION, legal_entity_id: ENT, state: 'approved', version: 2, as_of: TODAY, task_id: null, origin_kind: 'policy',
    proposed_by: null, reading_fingerprint: 'a'.repeat(64), inputs: { source_event: MISSION }, materiality: { threshold_amount: '5.00' } };
  const result = await request('POST', 'economic-missions/execute', { organization_id: ORG, mission_id: MISSION, p_attestation: ATTESTATION });
  assert.equal(result.status, 409);
  assert.equal(result.body.reason, 'policy_revoked');
  assert.match(result.body.error, /política/i);
  const claim = sent.find((entry) => entry.url.includes('rpc/fin_economic_mission_claim'));
  assert.equal(claim.body.p_attestation, null, 'nenhuma evidência do cliente para origem automática');
  assert.equal(claim.auth, 'Bearer user-jwt', 'reivindicação com a identidade humana');
  assert.equal(sent.some((entry) => entry.url.includes('rpc/fin_economic_mission_attest_')), false, 'sem atestação privilegiada');
  assert.equal(sent.some((entry) => entry.url.includes('rpc/fin_economic_mission_perform')), false);
  claimAnswer = { ok: false, reason: 'economic_context_changed', state: 'blocked' };
});

test('central de decisões: só propostas da organização, sob a identidade do usuário', async () => {
  sent = [];
  missionRow = { id: MISSION, state: 'proposed', priority: { tier: 'alta', impact_cents: '50000' }, created_at: '2026-12-01T00:00:00Z' };
  const result = await request('GET', `economic-missions?organization_id=${ORG}&queue=decisions`);
  assert.equal(result.status, 200);
  const read = sent.find((entry) => entry.url.includes('fin_economic_missions?select='));
  assert.match(read.url, /state=eq\.proposed/);
  assert.match(read.url, new RegExp(`organization_id=eq\\.${ORG}`));
  assert.equal(read.auth, 'Bearer user-jwt');
});

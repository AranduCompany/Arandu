// Investigações econômicas persistentes (ARA-31) de ponta a ponta na API, contra PostgreSQL real e
// PostgREST real, com JWT de usuário e RLS — o mesmo caminho do produto. A única credencial
// privilegiada é a do servidor para gravar a atestação da leitura recalculada (service_role),
// e a suíte prova que um usuário autenticado chamando o PostgREST direto não a contorna. Só a série do BCB (SGS 12) é fixture sintética rotulada; contratos, saldos,
// missão, aprovação, lease, tarefa e verificação são gravados e lidos no banco.
//
// Uso: ARANDU_DATABASE_TEST_URL=postgresql://postgres:postgres@localhost:5432/postgres \
//      POSTGREST_BIN=/caminho/postgrest node scripts/test-economic-investigations-api.mjs
// Sem PostgREST ou banco, imprime NOT_RUN com o motivo e sai com código 2 (não é sucesso).
import assert from 'node:assert/strict';
import { followUpChanges } from '../lib/finance/economic-divergence-followup.mjs';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { freeLoopbackPort, LOOPBACK } from './free-port.mjs';

const base = process.env.ARANDU_DATABASE_TEST_URL || 'postgresql://postgres:postgres@localhost:5432/postgres';
const bin = process.env.POSTGREST_BIN;
const notRun = (reason) => { console.log(JSON.stringify({ suite: 'economic-investigations-api', status: 'NOT_RUN', reason })); process.exit(2); };
if (!bin) notRun('POSTGREST_BIN ausente');
try { execFileSync('psql', [base, '-XAtqc', 'select 1'], { stdio: 'pipe' }); } catch { notRun('PostgreSQL indisponível'); }

const dbName = `arandu_investigations_api_${crypto.randomBytes(3).toString('hex')}`;
const dbUrl = `${base.replace(/\/[^/]*$/, '')}/${dbName}`;
const psql = (sql, url = dbUrl) => execFileSync('psql', [url, '-XAtq', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' }).trim();
const psqlFile = (file) => execFileSync('psql', [dbUrl, '-Xq', '-v', 'ON_ERROR_STOP=1', '-f', file], { stdio: ['ignore', 'ignore', 'pipe'] });
const children = [];
const cleanup = () => { for (const child of children) child.kill('SIGTERM'); try { psql(`drop database if exists ${dbName} with (force)`, base); } catch {} };
process.on('exit', cleanup);

psql(`create database ${dbName}`, base);
psqlFile('tests/database/bootstrap.sql');
for (const file of JSON.parse(readFileSync('docs/supabase-migrations.json', 'utf8')).cleanInstall) psqlFile(file);

// Como no Supabase: PostgREST conecta como authenticator e assume o papel do JWT; auth.uid()
// lê o sub de request.jwt.claims (PostgREST ≥ 10) ou de request.jwt.claim.sub (legado).
const password = crypto.randomBytes(12).toString('hex');
const secret = crypto.randomBytes(32).toString('hex');
psql(`alter role authenticator login password '${password}'; grant anon, authenticated, service_role to authenticator;
create or replace function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
create table if not exists auth.sessions (id uuid primary key, user_id uuid, not_after timestamptz);`);

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORG = id(9101), OTHER_ORG = id(9102), ENT = id(9201), OTHER_ENT = id(9202), PROVIDER = id(9301), CONTRACT = id(9401), FACILITY = id(9501);
const ANALYST = id(9601), MANAGER = id(9602), ADMIN = id(9603), OUTSIDER = id(9604), VIEWER = id(9605);
const today = new Date().toISOString().slice(0, 10);
// Início declarado das parcelas: sem data da primeira parcela o motor só aceita do dia 1 ao 28, e esta suíte usa o relógio real do banco.
const startDate = Number(today.slice(8)) > 28 ? `${today.slice(0, 8)}28` : today;
const terms = { indexer: 'cdi', spread_pct_year: 2, di_percentage: 100, di_convention: 'di_252_effective_multiplicative', di_calendar: 'nenhum' };
psql(`insert into auth.users(id,email) values ('${ANALYST}','a@example.invalid'),('${MANAGER}','m@example.invalid'),('${ADMIN}','ad@example.invalid'),('${OUTSIDER}','o@example.invalid'),('${VIEWER}','v@example.invalid');
insert into public.fin_organizations(id,legal_name,kind,created_by) values ('${ORG}','Grupo Sintético','BUYER','${ADMIN}'),('${OTHER_ORG}','Outro Grupo','BUYER','${OUTSIDER}');
insert into public.fin_members(organization_id,user_id,role) values ('${ORG}','${ANALYST}','analyst'),('${ORG}','${MANAGER}','finance_manager'),('${ORG}','${ADMIN}','admin'),('${ORG}','${VIEWER}','viewer'),('${OTHER_ORG}','${OUTSIDER}','admin');
insert into public.fin_legal_entities(id,organization_id,legal_name,created_by) values ('${ENT}','${ORG}','Entidade Sintética','${ADMIN}'),('${OTHER_ENT}','${OTHER_ORG}','Outra Entidade','${OUTSIDER}');
insert into public.fin_providers(id,organization_id,name,kind,created_by) values ('${PROVIDER}','${ORG}','Banco sintético','bank','${ADMIN}');
insert into public.fin_contracts(id,organization_id,provider_id,product,starts_on,ends_on,owner_id,legal_entity_id,origin) values ('${CONTRACT}','${ORG}','${PROVIDER}','credit','2026-01-01','2028-01-01','${ADMIN}','${ENT}','imported');
insert into public.fin_contract_versions(contract_id,organization_id,version,effective_from,source,terms,recorded_by,recorded_at) values ('${CONTRACT}','${ORG}',1,'2026-01-01','registration','${JSON.stringify(terms)}','${ADMIN}','2026-01-02T10:00:00Z');
insert into public.fin_facilities(id,organization_id,provider_id,kind,name,created_by,legal_entity_id,contract_id,currency,indexer,spread_pct_year,status,created_at,principal_amount) values ('${FACILITY}','${ORG}','${PROVIDER}','term_loan','CCB CDI','${ADMIN}','${ENT}','${CONTRACT}','BRL','cdi',2,'active','2026-01-01T00:00:00Z',3000000.00);
insert into public.fin_facility_balances(organization_id,facility_id,as_of,source,recorded_by,outstanding_amount,recorded_at) values ('${ORG}','${FACILITY}','2026-09-30','statement','${ADMIN}',2500000.00,'2026-10-01T09:00:00Z');`);

// Porta escolhida pelo sistema operacional (scripts/free-port.mjs): sorteio na faixa efêmera colidia com portas em uso.
const port = await freeLoopbackPort();
const pgrst = spawn(bin, [], { env: { ...process.env, PGRST_DB_URI: dbUrl.replace('postgres:postgres@', `authenticator:${password}@`), PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon', PGRST_JWT_SECRET: secret, PGRST_SERVER_HOST: LOOPBACK, PGRST_SERVER_PORT: String(port), PGRST_DB_POOL: '4' }, stdio: ['ignore', 'ignore', 'pipe'] });
children.push(pgrst);
// O stderr do PostgREST precisa ser lido: ele diz se o processo caiu ou só demorou a carregar o schema. Guarda só o final.
let pgrstLog = ''; let pgrstExit = null;
pgrst.stderr.on('data', (chunk) => { pgrstLog = (pgrstLog + chunk).slice(-4000); });
pgrst.on('exit', (code, signal) => { pgrstExit = { code, signal }; });
// O cliente do produto fala com /rest/v1 (Supabase); o proxy só remove esse prefixo.
let capFeeRows = false;
let capScheduleRows = false;
let capPaymentRows = false;
// `db-max-rows` corta cada resposta, e as páginas seguintes trazem o resto. Sem elas (fonte que devolve sempre o começo), a leitura fica cortada.
let pagesServed = false;
const proxy = http.createServer((req, res) => {
  const path = req.url.replace(/^\/rest\/v1/, '');
  const limited = (capFeeRows && path.includes('fin_fee_observations?select=id,contract_id'))
    || (capScheduleRows && path.startsWith('/fin_facility_repayments?'))
    || (capPaymentRows && path.startsWith('/fin_facility_payments?'));
  const upstream = http.request({ host: '127.0.0.1', port, path: limited ? path.replace(/limit=\d+/, 'limit=1').replace(pagesServed ? /$^/ : /&offset=\d+/, '') : path, method: req.method, headers: req.headers }, (answer) => { res.writeHead(answer.statusCode, answer.headers); answer.pipe(res); });
  upstream.on('error', () => { res.writeHead(502); res.end(); });
  req.pipe(upstream);
});
await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));
const sessions = new Map();
const sessionOf = (user) => {
  if (!sessions.has(user)) { const sid = crypto.randomUUID(); psql(`insert into auth.sessions(id,user_id) values ('${sid}','${user}')`); sessions.set(user, sid); }
  return sessions.get(user);
};
const jwt = (sub, role = 'authenticated') => {
  const head = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  // Sessão viva em auth.sessions, como exige o hook de revogação de sessão do produto.
  const session = sub ? sessionOf(sub) : undefined;
  const body = Buffer.from(JSON.stringify({ sub, role, aud: 'authenticated', session_id: session, exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
  return `${head}.${body}.${crypto.createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url')}`;
};
process.env.SUPABASE_URL = `http://127.0.0.1:${proxy.address().port}`;
process.env.SUPABASE_ANON_KEY = jwt(null, 'anon');
process.env.SUPABASE_SERVICE_ROLE_KEY = jwt(null, 'service_role');
// PostgREST carrega o cache de schema antes de responder; em runner lento isso passa de 10 s. Sem resposta, falha aqui
// em vez de seguir e transformar a porta fechada num 502 no primeiro passo.
let pgrstReady = false; let lastAnswer = 'sem conexão';
for (let n = 0; n < 300 && !pgrstReady && !pgrstExit; n++) {
  try { const answer = await fetch(`http://127.0.0.1:${port}/`); pgrstReady = answer.ok; lastAnswer = `HTTP ${answer.status}`; } catch (error) { lastAnswer = `sem conexão (${error.cause?.code || error.message})`; }
  if (!pgrstReady) await new Promise((resolve) => setTimeout(resolve, 200));
}
if (!pgrstReady) {
  const state = pgrstExit ? `encerrou antes de responder (${pgrstExit.signal || `código ${pgrstExit.code}`})` : `não respondeu em 60 s (última resposta: ${lastAnswer})`;
  throw new Error(`PostgREST ${state}${pgrstLog.trim() ? `\n--- stderr do PostgREST (final) ---\n${pgrstLog.trim()}` : ' (stderr vazio)'}`);
}

// Fixture rotulada: CDI diário sintético constante (0,05% a.d.) para a janela pedida; o dólar (série 1), R$ 5,50.
const realFetch = globalThis.fetch;
let syntheticCdiRequests = 0;
let refuseAttest = false; // gancho de teste: o registro de etapa fica indisponível
let beforeRecordRpc = null; // gancho de teste: roda antes de a rota gravar a observação (simula concorrência determinística)
globalThis.fetch = async (url, init) => {
  if (refuseAttest && String(url).includes('rpc/fin_economic_investigation_attest_step')) return Response.json({ message: 'indisponível' }, { status: 503 });
  if (beforeRecordRpc && String(url).includes('rpc/fin_economic_mission_record_followup')) await beforeRecordRpc();
  if (String(url).startsWith('https://api.bcb.gov.br/')) {
    syntheticCdiRequests += 1;
    const params = new URL(String(url)).searchParams;
    const iso = (value) => value.split('/').reverse().join('-');
    const rows = [], valor = String(url).includes('bcdata.sgs.1/') ? '5.5000' : '0.050000';
    for (let d = new Date(`${iso(params.get('dataInicial'))}T00:00:00Z`); d <= new Date(`${iso(params.get('dataFinal'))}T00:00:00Z`); d = new Date(d.getTime() + 86400000)) {
      if (d.getUTCDay() % 6) rows.push({ data: d.toISOString().slice(0, 10).split('-').reverse().join('/'), valor });
    }
    return Response.json(rows);
  }
  return realFetch(url, init);
};
const { handleFinance } = await import('../lib/api/domains/finance.mjs');

async function call(user, method, route, body) {
  const text = body === undefined ? '' : JSON.stringify(body);
  const req = Object.assign(Readable.from(text ? [text] : []), { method, url: `/api/finance/${route}`, headers: { 'content-length': String(Buffer.byteLength(text)) } });
  const res = { statusCode: 200, headers: {}, setHeader(key, value) { this.headers[key] = value; }, end(value) { this.payload = value ? JSON.parse(value) : null; } };
  const deps = { requireUser: async () => ({ user: { id: user }, accessToken: jwt(user), headers: {} }), enforceRateLimit: async () => {} };
  try { await handleFinance(req, res, route.split('?')[0], deps); }
  catch (error) { return { status: error.status || 500, body: { code: error.code, message: error.message } }; }
  return { status: res.statusCode, body: res.payload };
}
// PostgREST direto, como um usuário autenticado (ou o servidor) faria sem passar pela API.
const direct = async (token, path, { method = 'POST', body } = {}) => {
  const r = await realFetch(`${process.env.SUPABASE_URL}/rest/v1/${path}`, { method, headers: { apikey: process.env.SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
};
const asUser = (user, name, body) => direct(jwt(user), `rpc/${name}`, { body });
const asServer = async (name, body) => { const r = await direct(process.env.SUPABASE_SERVICE_ROLE_KEY, `rpc/${name}`, { body }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
const refused = (r, pattern) => { assert.ok(r.status >= 400, JSON.stringify(r)); assert.match(String(r.body?.message || ''), pattern); };
// Exportações em texto (Markdown/CSV) passam por res.end com texto, não JSON.
async function fetchText(user, route) {
  const out = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(v) { this.text = v; } };
  await handleFinance(Object.assign(Readable.from([]), { method: 'GET', url: `/api/finance/${route}`, headers: {} }), out, route.split('?')[0], { requireUser: async () => ({ user: { id: user }, accessToken: jwt(user), headers: {} }), enforceRateLimit: async () => {} });
  assert.equal(out.statusCode, 200, String(out.text).slice(0, 300));
  return String(out.text);
}
const results = [];
const step = async (name, fn) => { await fn(); results.push(name); };


const reading = { premises: { [FACILITY]: { startDate, termMonths: 12, system: 'price', holidays: 'nenhum', source: 'premissa sintética de teste' } } };
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let inv;
const create = (user, extra = {}) => call(user, 'POST', 'economic-investigations/create', { organization_id: ORG, legal_entity_id: ENT, objective_kind: 'scenario', title: 'Cenários de CDI', as_of: today, premises: { premises: reading.premises }, request_key: ID(7001), ...extra });
const detail = async (user = ANALYST) => (await call(user, 'GET', `economic-investigations?organization_id=${ORG}&investigation_id=${inv.id}`));

await step('criar: viewer e outra organização recusados; analista cria; repetição idempotente', async () => {
  assert.equal((await create(VIEWER)).status, 403);
  assert.equal((await create(OUTSIDER)).status, 403);
  const r = await create(ANALYST);
  assert.equal(r.status, 201, JSON.stringify(r.body)); inv = r.body.investigation;
  assert.equal(inv.state, 'open'); assert.equal(inv.as_of, today);
  const again = await create(ANALYST);
  assert.equal(again.status, 200); assert.equal(again.body.investigation.id, inv.id);
  assert.equal((await create(ANALYST, { title: 'Outro título' })).body.code, 'investigation_conflict');
  assert.equal((await create(ANALYST, { objective_kind: 'marketing', request_key: ID(7002) })).status, 400);
  assert.equal((await create(ANALYST, { legal_entity_id: OTHER_ENT, request_key: ID(7003) })).status, 404);
});

await step('etapa: executada pelo servidor, atestada e registrada com o JWT da pessoa', async () => {
  const r = await call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: inv.id, version: inv.version, tool: 'get_di_exposures', args: {} });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.step.seq, 1); assert.match(r.body.step.result_hash, /^[a-f0-9]{64}$/);
  assert.equal(psql(`select result_hash = public.fin_economic_investigation_hash(result) from public.fin_economic_investigation_steps where investigation_id='${inv.id}'`), 't');
  assert.equal(psql(`select organization_id||'/'||legal_entity_id||'/'||as_of from public.fin_economic_investigation_steps where investigation_id='${inv.id}'`), `${ORG}/${ENT}/${today}`);
  inv = (await detail()).body.investigation;
});

await step('recusas: ferramenta fora do catálogo, parâmetros inválidos, versão velha, viewer', async () => {
  const send = (user, extra) => call(user, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: inv.id, version: inv.version, tool: 'get_facilities', args: {}, ...extra });
  assert.equal((await send(ANALYST, { tool: 'read_financial' })).body.code, 'invalid_investigation_tool');
  assert.equal((await send(ANALYST, { tool: 'list_authorized_entities' })).body.code, 'invalid_investigation_tool');
  assert.equal((await send(ANALYST, { args: { legal_entity_id: OTHER_ENT } })).body.code, 'invalid_investigation_args');
  assert.equal((await send(ANALYST, { version: inv.version - 1 })).body.code, 'investigation_version_conflict');
  assert.equal((await send(VIEWER, {})).status, 403);
  assert.equal((await send(OUTSIDER, {})).status, 403);
  assert.equal(psql(`select count(*) from public.fin_economic_investigation_steps where investigation_id='${inv.id}'`), '1');
});

await step('cenário: nível absoluto e choque usam uma única captura e a mesma carteira', async () => {
  const before = syntheticCdiRequests;
  const scenarios = [{ label: 'Nível', cdi_pct: '15.25' }, { label: 'Alta', shock_pp: '1' }];
  const r = await call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: inv.id, version: inv.version, tool: 'compare_cdi_scenarios', args: { scenarios } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(syntheticCdiRequests - before, 1);
  const evidence = r.body.step.result.data.evidence;
  assert.equal(evidence.basis, 'simulated');
  assert.match(evidence.reference.context.baseline.observation_digest, /^[0-9a-f]{64}$/);
  assert.equal(evidence.alternatives[0].comparable, true);
  assert.equal(Number(evidence.alternatives[0].annual_di_pct), 15.25);
  assert.equal(evidence.reference.context.operations[0].facility_id, FACILITY);
  inv = (await detail()).body.investigation;
});

await step('plano persistido de CDI exige a hipótese declarada e reconhece somente sua execução', async () => {
  const send = async (tool, args) => {
    const response = await call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: inv.id, version: inv.version, tool, args });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    inv = (await detail()).body.investigation;
    return response.body.step;
  };
  const current = async () => (await detail()).body.next.steps.find((item) => item.tool === 'compare_cdi_scenarios');
  await send('plan_investigation', { goal: 'scenario' });
  assert.equal((await current()).outcome, 'pending');
  const scenarios = [{ label: 'Base', shock_pp: '0' }, { label: 'Alta maior', shock_pp: '2' }];
  const planned = await send('plan_investigation', { goal: 'scenario', cdi_scenarios: scenarios });
  assert.deepEqual(planned.result.data.steps.find((item) => item.tool === 'compare_cdi_scenarios').args, { scenarios });
  assert.equal((await current()).latest_seq, null);
  const executed = await send('compare_cdi_scenarios', { scenarios });
  assert.equal((await current()).latest_seq, executed.seq);
  await send('plan_investigation', { goal: 'scenario', cdi_scenarios: scenarios });
  assert.equal((await current()).outcome, 'pending');
  const repeated = await send('compare_cdi_scenarios', { scenarios });
  assert.equal((await current()).latest_seq, repeated.seq);
});

await step('PostgREST direto não inventa resultado', async () => {
  const forged = await asUser(ANALYST, 'fin_economic_investigation_attest_step', { p_actor: ANALYST, p_investigation: inv.id, p_version: inv.version, p_tool: 'get_facilities', p_args: {}, p_payload: { status: 'ok', result: { data: { total: '1' } } } });
  assert.ok(forged.status >= 400, JSON.stringify(forged));
  const insert = await direct(jwt(ANALYST), 'fin_economic_investigation_steps', { body: { investigation_id: inv.id } });
  assert.ok(insert.status >= 400);
  // Atestação de outra pessoa não é consumível.
  const other = await asServer('fin_economic_investigation_attest_step', { p_actor: MANAGER, p_investigation: inv.id, p_version: inv.version, p_tool: 'get_facilities', p_args: {}, p_payload: { status: 'ok', result: { data: {}, blocks: [] } } });
  refused(await asUser(ANALYST, 'fin_economic_investigation_record_step', { p_attestation: other }), /attestation invalid/);
});

await step('reprodução: mesma etapa reproduz; premissas trocadas não são reprodução', async () => {
  const v = await call(VIEWER, 'POST', 'economic-investigations/verify', { organization_id: ORG, investigation_id: inv.id, seq: 1 });
  assert.equal(v.status, 200, JSON.stringify(v.body)); assert.equal(v.body.outcome, 'reproduced', JSON.stringify(v.body));
  const p = await call(MANAGER, 'POST', 'economic-investigations/premises', { organization_id: ORG, investigation_id: inv.id, version: inv.version, premises: { premises: reading.premises, window_business_days: 30 } });
  assert.equal(p.status, 200, JSON.stringify(p.body)); assert.equal(p.body.changed, true); inv = p.body.investigation;
  assert.equal(inv.premises_version, 2);
  assert.equal((await call(ANALYST, 'POST', 'economic-investigations/verify', { organization_id: ORG, investigation_id: inv.id, seq: 1 })).body.outcome, 'premises_changed');
  const d = await detail();
  assert.equal(d.body.freshness.steps[0].premises_changed, true); assert.equal(d.body.freshness.steps[0].possibly_stale, true);
});

await step('registro novo depois da etapa aparece como sinal de obsolescência', async () => {
  psql(`insert into public.fin_facility_balances(organization_id,facility_id,as_of,source,recorded_by,outstanding_amount,recorded_at) values ('${ORG}','${FACILITY}','${today}','statement','${ADMIN}',2400000.00,now())`);
  const d = await detail();
  assert.ok(d.body.freshness.steps[0].records_after_step.includes('balance_recorded'), JSON.stringify(d.body.freshness));
});

await step('interromper, retomar, consolidar, exportar; terminal', async () => {
  const move = async (action, extra = {}) => { const r = await call(ANALYST, 'POST', 'economic-investigations/transition', { organization_id: ORG, investigation_id: inv.id, version: inv.version, action, ...extra }); if (r.status === 200) inv = r.body.investigation; return r; };
  assert.equal((await move('pause')).status, 200);
  assert.equal((await call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: inv.id, version: inv.version, tool: 'get_facilities', args: {} })).body.code, 'investigation_state_conflict');
  assert.equal((await move('resume')).status, 200);
  const c = await move('consolidate');
  assert.equal(c.status, 200, JSON.stringify(c.body)); assert.equal(inv.state, 'consolidated'); assert.match(inv.consolidation.results_digest, /^[a-f0-9]{64}$/);
  assert.equal((await move('cancel', { reason: 'Não precisa mais' })).body.code, 'investigation_state_conflict');
  const req = { method: 'GET', url: `/api/finance/economic-investigations?organization_id=${ORG}&investigation_id=${inv.id}&format=markdown`, headers: {} };
  const { Readable: R } = await import('node:stream');
  const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(v) { this.text = v; } };
  await handleFinance(Object.assign(R.from([]), req), res, 'economic-investigations', { requireUser: async () => ({ user: { id: VIEWER }, accessToken: jwt(VIEWER), headers: {} }), enforceRateLimit: async () => {} });
  assert.match(res.text, /^# Cenários de CDI/); assert.match(res.text, /Não é recomendação/);
  for (const [format, pattern] of [['cfo-markdown', /^# Relatório para o CFO[\s\S]*Estado da investigação e da decisão[\s\S]*não aprova missão/], ['cfo-csv', /^"secao","tipo"/],
    ['briefing-markdown', /^# Briefing de decisão econômica[\s\S]*## Situação econômica da empresa[\s\S]*## Impactos[\s\S]*## Suficiência[\s\S]*## Decisões pendentes[\s\S]*## Fontes[\s\S]*## Limitações/], ['briefing-csv', /^"secao","tipo"[\s\S]*"Decisões pendentes"/]]) {
    const out = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(v) { this.text = v; } };
    await handleFinance(Object.assign(R.from([]), { ...req, url: req.url.replace('format=markdown', `format=${format}`) }), out, 'economic-investigations', { requireUser: async () => ({ user: { id: VIEWER }, accessToken: jwt(VIEWER), headers: {} }), enforceRateLimit: async () => {} });
    assert.match(out.text, pattern, `${format}: ${String(out.text).slice(0, 300)}`);
    assert.doesNotMatch(out.text, /undefined|NaN/);
  }
  assert.equal(psql(`select count(*) from public.fin_events where entity_type='economic_investigation' and entity_id='${inv.id}' and metadata::text ~ '2400000|2500000'`), '0');
});

await step('adversarial: concorrência, revogação, consolidada imutável, atestação vencida', async () => {
  const fresh = (await create(ANALYST, { request_key: ID(7010), title: 'Concorrência' })).body.investigation;
  const fire = () => call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: fresh.id, version: fresh.version, tool: 'get_facilities', args: {} });
  const both = await Promise.all([fire(), fire()]);
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409], JSON.stringify(both.map((r) => r.body)));
  assert.equal(psql(`select count(*) from public.fin_economic_investigation_steps where investigation_id='${fresh.id}'`), '1');
  // Atestação vencida não grava, mesmo do próprio dono.
  const v = Number(psql(`select version from public.fin_economic_investigations where id='${fresh.id}'`));
  const old = await asServer('fin_economic_investigation_attest_step', { p_actor: ANALYST, p_investigation: fresh.id, p_version: v, p_tool: 'get_facilities', p_args: {}, p_payload: { status: 'ok', result: { data: {}, blocks: [] } } });
  psql(`update public.fin_economic_investigation_attestations set created_at = now() - interval '3 minutes', expires_at = now() - interval '1 second' where id='${old}'`);
  refused(await asUser(ANALYST, 'fin_economic_investigation_record_step', { p_attestation: old }), /attestation invalid/);
  // Consolidada: nem premissas, nem etapa, nem cancelamento.
  assert.equal((await call(ANALYST, 'POST', 'economic-investigations/premises', { organization_id: ORG, investigation_id: inv.id, version: inv.version, premises: { window_business_days: 40 } })).body.code, 'investigation_state_conflict');
  refused(await asUser(ANALYST, 'fin_economic_investigation_set_premises', { p_investigation: inv.id, p_version: inv.version, p_premises: {} }), /state conflict/);
  // Revogação: quem perde o vínculo deixa de executar e de ler.
  psql(`delete from public.fin_members where organization_id='${ORG}' and user_id='${ANALYST}'`);
  const after = await call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: fresh.id, version: v, tool: 'get_facilities', args: {} });
  assert.ok([403, 404].includes(after.status), JSON.stringify(after));
  assert.ok([403, 404].includes((await call(ANALYST, 'GET', `economic-investigations?organization_id=${ORG}&investigation_id=${fresh.id}`)).status));
  psql(`insert into public.fin_members(organization_id,user_id,role) values ('${ORG}','${ANALYST}','analyst')`);
});

await step('isolamento: outra organização não lê a investigação nem a lista', async () => {
  assert.ok([403, 404].includes((await call(OUTSIDER, 'GET', `economic-investigations?organization_id=${ORG}&investigation_id=${inv.id}`)).status));
  assert.equal((await call(OUTSIDER, 'GET', `economic-investigations?organization_id=${OTHER_ORG}&investigation_id=${inv.id}`)).status, 404);
  const list = await call(ANALYST, 'GET', `economic-investigations?organization_id=${ORG}&legal_entity_id=${ENT}`);
  assert.equal(list.body.investigations.length, 2);
  // O passo da lista sai das mesmas etapas e missões do detalhe, sob a leitura de quem pede.
  const withProgress = await call(ANALYST, 'GET', `economic-investigations?organization_id=${ORG}&legal_entity_id=${ENT}&include=progress`);
  assert.deepEqual(withProgress.body.investigations.map((row) => row.id), list.body.investigations.map((row) => row.id));
  for (const row of withProgress.body.investigations) {
    assert.ok(row.progress?.title, JSON.stringify(row));
    const detail = (await call(ANALYST, 'GET', `economic-investigations?organization_id=${ORG}&investigation_id=${row.id}`)).body;
    const results = detail.next.planned && !detail.next.plan_stale ? detail.next.sufficiency : null;
    assert.deepEqual([row.progress.results, row.progress.planned], [results?.with_result ?? null, results?.executable ?? null]);
  }
  assert.ok((await call(OUTSIDER, 'GET', `economic-investigations?organization_id=${ORG}&legal_entity_id=${ENT}&include=progress`)).status >= 400);
});

await step('compromissos exigem o perfil de principal do horizonte do plano', async () => {
  const made = await create(ANALYST, { objective_kind: 'debt_service', title: 'Horizonte do principal', request_key: ID(8301) });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const row = made.body.investigation;
  const send = (version, tool, args) => call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: row.id, version, tool, args });
  const plan = await send(row.version, 'plan_investigation', { goal: 'debt_service' });
  assert.equal(plan.status, 201, JSON.stringify(plan.body));
  const commitments = plan.body.step.result.data.steps.find((item) => item.tool === 'get_liquidity_commitments');
  assert.deepEqual(commitments.depends_on, [{ tool: 'get_debt_service_profile', args: {} }]);
  const otherHorizon = await send(plan.body.version, 'get_debt_service_profile', { horizon_months: 6 });
  assert.equal(otherHorizon.status, 201, JSON.stringify(otherHorizon.body));
  const read = await call(VIEWER, 'GET', `economic-investigations?organization_id=${ORG}&investigation_id=${row.id}`);
  assert.deepEqual(read.body.next.steps.find((item) => item.tool === commitments.tool).waiting_on, ['get_debt_service_profile']);
});

await step('comparação: resultados atestados, versões e isolamento', async () => {
  const records = [];
  for (const n of [8101, 8102]) {
    const made = await create(ANALYST, { title: `Comparação ${n}`, request_key: ID(n) });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const i = made.body.investigation;
    const run = await call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: i.id, version: i.version, tool: 'get_debt_concentration', args: {} });
    assert.equal(run.status, 201, JSON.stringify(run.body));
    const read = await call(VIEWER, 'GET', `economic-investigations?organization_id=${ORG}&investigation_id=${i.id}`);
    records.push(read.body.investigation);
  }
  const payload = { organization_id: ORG, reference_id: records[0].id, reference_version: records[0].version, reference_seq: 1, compared_id: records[1].id, compared_version: records[1].version, compared_seq: 1 };
  const good = await call(VIEWER, 'POST', 'economic-investigations/compare', payload);
  assert.equal(good.status, 200, JSON.stringify(good.body));
  assert.equal(good.body.comparison.comparable, true, JSON.stringify(good.body));
  assert.equal(good.body.comparison.metrics[0].difference, '0.00');
  assert.equal((await call(VIEWER, 'POST', 'economic-investigations/compare', { ...payload, result: { total: '0' } })).body.code, 'invalid_investigation_request');
  assert.equal((await call(VIEWER, 'POST', 'economic-investigations/compare', { ...payload, reference_version: 1 })).body.code, 'investigation_version_conflict');
  assert.ok([403, 404].includes((await call(OUTSIDER, 'POST', 'economic-investigations/compare', payload)).status));
  assert.equal((await call(OUTSIDER, 'POST', 'economic-investigations/compare', { ...payload, organization_id: OTHER_ORG })).status, 404);
});

await step('briefing com comparação: recalculada no servidor; parâmetros parciais, versão velha e outra organização recusados', async () => {
  const records = [];
  for (const n of [8103, 8104]) {
    const made = await create(ANALYST, { title: `Briefing comparado ${n}`, request_key: ID(n) });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const i = made.body.investigation;
    const run = await call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: i.id, version: i.version, tool: 'get_debt_concentration', args: {} });
    assert.equal(run.status, 201, JSON.stringify(run.body));
    records.push((await call(VIEWER, 'GET', `economic-investigations?organization_id=${ORG}&investigation_id=${i.id}`)).body.investigation);
  }
  const done = await call(ANALYST, 'POST', 'economic-investigations/transition', { organization_id: ORG, investigation_id: records[0].id, version: records[0].version, action: 'consolidate' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const { Readable: R } = await import('node:stream');
  const briefing = async (user, query) => {
    const out = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(v) { this.text = v; } };
    try {
      await handleFinance(Object.assign(R.from([]), { method: 'GET', url: `/api/finance/economic-investigations?organization_id=${ORG}&investigation_id=${records[0].id}&format=briefing-markdown${query}`, headers: {} }), out, 'economic-investigations',
        { requireUser: async () => ({ user: { id: user }, accessToken: jwt(user), headers: {} }), enforceRateLimit: async () => {} });
    } catch (error) { out.statusCode = error.status ?? 500; out.code = error.code; }
    if (out.statusCode >= 400 && !out.code) { try { out.code = JSON.parse(out.text).code; } catch { /* corpo não JSON */ } }
    return out;
  };
  const full = `&reference_seq=1&compared_id=${records[1].id}&compared_version=${records[1].version}&compared_seq=1`;
  const ok = await briefing(VIEWER, full);
  assert.equal(ok.statusCode, 200, String(ok.text).slice(0, 300));
  assert.match(ok.text, /## Comparação entre investigações[\s\S]*Referência \(esta investigação\): "Briefing comparado 8103"[\s\S]*Comparada: "Briefing comparado 8104"[\s\S]*diferença registrada R\$\s0,00[\s\S]*sem atribuição de causa/);
  assert.doesNotMatch(ok.text, /undefined|NaN/);
  // Sem parâmetros: o briefing não ganha a seção.
  assert.doesNotMatch((await briefing(VIEWER, '')).text, /Comparação entre investigações/);
  // Parcial ou com valor do cliente: recusado, nunca completado.
  assert.equal((await briefing(VIEWER, `&reference_seq=1&compared_id=${records[1].id}`)).code, 'invalid_briefing_comparison');
  assert.equal((await briefing(VIEWER, full.replace('compared_seq=1', 'compared_seq=1.5'))).code, 'invalid_briefing_comparison');
  assert.equal((await briefing(VIEWER, full.replace(`compared_version=${records[1].version}`, 'compared_version=1'))).code, 'investigation_version_conflict');
  assert.ok([403, 404].includes((await briefing(OUTSIDER, full)).statusCode));
});

await step('cronograma truncado na origem não pode gerar total nem evidência', async () => {
  const due = (days) => new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10);
  psql(`update public.fin_facilities set schedule_version=1 where id='${FACILITY}';
    insert into public.fin_facility_repayments(organization_id, facility_id, schedule_version, due_on, principal_amount, recorded_by)
    values ('${ORG}', '${FACILITY}', 1, '${due(1)}', 1200000.00, '${ADMIN}'),
           ('${ORG}', '${FACILITY}', 1, '${due(2)}', 1200000.00, '${ADMIN}')`);
  const made = await create(ANALYST, { title: 'Cronograma completo', request_key: ID(8309) });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const row = made.body.investigation;
  const send = () => call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: row.id, version: row.version, tool: 'get_liquidity_commitments', args: {} });
  const reference = await send();
  assert.equal(reference.status, 201, JSON.stringify(reference.body));
  const evidence = reference.body.step.result.data.principal_evidence;
  assert.equal(evidence.status, 'available');
  assert.deepEqual(evidence.installments.map((item) => [item.facility_id, item.contract_version, item.schedule_version, item.due_on, item.principal, item.interest]),
    [[FACILITY, 1, 1, due(1), '1200000.00', null], [FACILITY, 1, 1, due(2), '1200000.00', null]]);
  const second = await create(ANALYST, { title: 'Mesmo cronograma', request_key: ID(8310) });
  assert.equal(second.status, 201);
  const compared = second.body.investigation;
  const run = (version) => call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: compared.id, version, tool: 'get_liquidity_commitments', args: {} });
  const exact = await run(compared.version);
  assert.equal(exact.status, 201, JSON.stringify(exact.body));
  const compare = (step) => call(VIEWER, 'POST', 'economic-investigations/compare', { organization_id: ORG, reference_id: row.id, reference_seq: reference.body.step.seq, reference_version: reference.body.version,
    compared_id: compared.id, compared_version: step.body.version, compared_seq: step.body.step.seq });
  const match = await compare(exact);
  assert.equal(match.body.comparison.classification, 'confirmed_same_declared_principal');
  assert.equal(match.body.comparison.metrics[0].difference, '0.00');
  psql(`insert into public.fin_facility_repayments(organization_id, facility_id, schedule_version, due_on, principal_amount, recorded_by)
    select organization_id, facility_id, 2, due_on, principal_amount, recorded_by from public.fin_facility_repayments where facility_id='${FACILITY}' and schedule_version=1;
    update public.fin_facilities set schedule_version=2 where id='${FACILITY}'`);
  const revised = await run(exact.body.version);
  assert.equal(revised.status, 201, JSON.stringify(revised.body));
  assert.equal((await compare(revised)).body.comparison.comparable, false);
  capScheduleRows = true;
  try {
    const partial = await run(revised.body.version);
    assert.equal(partial.status, 502, JSON.stringify(partial.body));
    assert.equal(partial.body.code, 'operational_response_truncated');
    pagesServed = true;
    const paged = await run(revised.body.version);
    assert.equal(paged.status, 201, JSON.stringify(paged.body));
    assert.deepEqual(paged.body.step.result, revised.body.step.result, 'página por página, o cronograma é o mesmo');
  } finally { capScheduleRows = false; pagesServed = false; }
});

await step('contagem exata do PostgREST detecta tarifas truncadas abaixo do limite', async () => {
  psql(`insert into public.fin_fee_observations(organization_id, contract_id, legal_entity_id, provider_id, service, charging_unit, currency, period_start, period_end, observed_amount, source_type, source_reference, evidence_reference, owner_id, dedupe_key)
    values ('${ORG}', '${CONTRACT}', '${ENT}', '${PROVIDER}', 'Tarifa A', 'one_off', 'BRL', '${today}', '${today}', 12, 'manual', 'teste A', 'teste A', '${ANALYST}', 'teste A'),
           ('${ORG}', '${CONTRACT}', '${ENT}', '${PROVIDER}', 'Tarifa B', 'one_off', 'BRL', '${today}', '${today}', 15, 'manual', 'teste B', 'teste B', '${ANALYST}', 'teste B')`);
  const made = await create(ANALYST, { title: 'Tarifas', request_key: ID(8201) });
  assert.equal(made.status, 201);
  const row = made.body.investigation;
  const send = (version) => call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: row.id, version, tool: 'get_financial_costs', args: {} });
  const complete = await send(row.version);
  assert.equal(complete.status, 201, JSON.stringify(complete.body));
  assert.match(complete.body.step.result.data.portfolio_hash, /^[a-f0-9]{64}$/);
  capFeeRows = true;
  try {
    const partial = await send(complete.body.version);
    assert.equal(partial.status, 201, JSON.stringify(partial.body));
    assert.equal(partial.body.step.coverage, 'truncated_source');
    assert.equal(partial.body.step.result.data.portfolio_hash, null);
    pagesServed = true;
    const paged = await send(partial.body.version);
    assert.equal(paged.status, 201, JSON.stringify(paged.body));
    assert.equal(paged.body.step.result.data.portfolio_hash, complete.body.step.result.data.portfolio_hash);
  } finally { capFeeRows = false; pagesServed = false; }
});


await step('divergência → missão: origem, aprovação segregada, efeito único e verificação', async () => {
  const facility = ID(11800), entity = ID(11802);
  const month = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
  psql(`insert into public.fin_legal_entities(id,organization_id,legal_name,created_by) values ('${entity}','${ORG}','Entidade divergência sintética','${ADMIN}');
    insert into public.fin_facilities(id,organization_id,legal_entity_id,provider_id,kind,name,currency,status,created_by,principal_amount,schedule_version)
    values ('${facility}','${ORG}','${entity}','${PROVIDER}','term_loan','Divergência sintética','BRL','active','${ADMIN}',10000,1);
    insert into public.fin_facility_repayments(organization_id,facility_id,schedule_version,due_on,principal_amount,recorded_by)
    values ('${ORG}','${facility}',1,'${month}',1000,'${ADMIN}');
    insert into public.fin_facility_payments(organization_id,legal_entity_id,facility_id,competence,paid_on,currency,principal_amount,source_type,source_reference,evidence_reference,recorded_by,verification_status,verified_by,verified_at,verification_reason,dedupe_key)
    values ('${ORG}','${entity}','${facility}','${month}','${month}','BRL',1500,'manual','teste sintético','extrato sintético','${ANALYST}','verified','${MANAGER}',now(),'revisão de teste','divergence-mission-fixture');`);
  const made = await create(ANALYST, { title: 'Revisão de divergência', legal_entity_id: entity, request_key: ID(11801) });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const inv = made.body.investigation;
  const reading = await call(ANALYST, 'POST', 'economic-investigations/steps', {
    organization_id: ORG, investigation_id: inv.id, version: inv.version, tool: 'get_payment_divergences', args: {}
  });
  assert.equal(reading.status, 201, JSON.stringify(reading.body));
  assert.ok(reading.body.step.result.data.counts.confirmed_difference >= 1);
  const origin = { organization_id: ORG, investigation_id: inv.id, investigation_version: reading.body.version,
    seq: reading.body.step.seq, threshold_amount: '100.00', threshold_source: 'Política sintética', confirm: true };
  assert.ok([403, 404].includes((await call(OUTSIDER, 'POST', 'economic-investigations/propose-mission', origin)).status));
  assert.equal((await call(OUTSIDER, 'POST', 'economic-investigations/propose-mission', { ...origin, organization_id: OTHER_ORG })).status, 404);
  const proposals = await Promise.all([1, 2].map(() => call(ANALYST, 'POST', 'economic-investigations/propose-mission', origin)));
  assert.deepEqual(proposals.map((p) => p.status).sort(), [200, 201], JSON.stringify(proposals.map((p) => p.body)));
  assert.equal(proposals[0].body.mission.id, proposals[1].body.mission.id);
  const mission = proposals[0].body.mission;
  assert.throws(() => psqlFile('docs/rollback/supabase-financial-divergence-missions.rollback.sql'));
  assert.equal(psql(`select count(*) from public.fin_economic_missions where id='${mission.id}'`), '1');
  assert.equal(mission.kind, 'payment_divergence_review');
  const foreignEntityAttestation = await asServer('fin_economic_mission_attest_reading', {
    p_actor: ANALYST, p_org: ORG, p_entity: ENT, p_as_of: inv.as_of, p_fingerprint: mission.reading_fingerprint,
    p_inputs: mission.inputs, p_origin: mission.origin, p_plan: mission.plan
  });
  const wrongEntity = await asUser(ANALYST, 'fin_economic_mission_propose', { p_attestation: foreignEntityAttestation });
  refused(wrongEntity, /invalid mission origin/);
  const approve = { organization_id: ORG, mission_id: mission.id, version: mission.version, plan_hash: mission.plan_hash, decision: 'approve' };
  assert.equal((await call(ANALYST, 'POST', 'economic-missions/decide', approve)).status, 403);
  const approved = await call(MANAGER, 'POST', 'economic-missions/decide', approve);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  psql(`update public.fin_members set role='viewer' where organization_id='${ORG}' and user_id='${MANAGER}'`);
  assert.equal((await call(MANAGER, 'POST', 'economic-missions/execute', { organization_id: ORG, mission_id: mission.id })).status, 403);
  assert.equal(psql(`select count(*) from public.fin_tasks where related_type='economic_mission' and related_id='${mission.id}'`), '0');
  psql(`update public.fin_members set role='finance_manager' where organization_id='${ORG}' and user_id='${MANAGER}'`);
  const executed = await call(MANAGER, 'POST', 'economic-missions/execute', { organization_id: ORG, mission_id: mission.id });
  assert.equal(executed.status, 200, JSON.stringify(executed.body));
  assert.equal(executed.body.mission.state, 'completed');
  assert.equal((await call(MANAGER, 'POST', 'economic-missions/execute', { organization_id: ORG, mission_id: mission.id })).status, 409);
  assert.equal(psql(`select count(*) from public.fin_tasks where related_type='economic_mission' and related_id='${mission.id}'`), '1');
  const detail = await call(VIEWER, 'GET', `economic-missions?organization_id=${ORG}&mission_id=${mission.id}`);
  assert.equal(detail.body.outcome.attribution.status, 'not_established');
  assert.equal(detail.body.outcome.observed.status, 'not_measured');
  // Uma nova decisão não autoriza criar efeito se surgirem pagamentos depois da leitura.
  const second = await create(ANALYST, { title: 'Revisão obsoleta', legal_entity_id: entity, request_key: ID(11803) });
  const secondReading = await call(ANALYST, 'POST', 'economic-investigations/steps', {
    organization_id: ORG, investigation_id: second.body.investigation.id, version: second.body.investigation.version, tool: 'get_payment_divergences', args: {}
  });
  assert.equal(secondReading.status, 201, JSON.stringify(secondReading.body));
  const secondProposal = await call(ANALYST, 'POST', 'economic-investigations/propose-mission', {
    ...origin, investigation_id: second.body.investigation.id, investigation_version: secondReading.body.version, seq: secondReading.body.step.seq
  });
  assert.equal(secondProposal.status, 201, JSON.stringify(secondProposal.body));
  const stale = secondProposal.body.mission;
  assert.equal((await call(MANAGER, 'POST', 'economic-missions/decide', { ...approve, mission_id: stale.id, version: stale.version, plan_hash: stale.plan_hash })).status, 200);
  psql(`insert into public.fin_facility_payments(organization_id,legal_entity_id,facility_id,competence,paid_on,currency,principal_amount,source_type,source_reference,evidence_reference,recorded_by,verification_status,verified_by,verified_at,verification_reason,dedupe_key)
    values ('${ORG}','${entity}','${facility}','${month}','${month}','BRL',50,'manual','novo pagamento','novo extrato','${ANALYST}','verified','${MANAGER}',now(),'revisão de teste','divergence-mission-stale');`);
  const staleExecution = await call(MANAGER, 'POST', 'economic-missions/execute', { organization_id: ORG, mission_id: stale.id });
  assert.equal(staleExecution.status, 409, JSON.stringify(staleExecution.body));
  assert.equal(psql(`select count(*) from public.fin_tasks where related_type='economic_mission' and related_id='${stale.id}'`), '0');
  // Aprovação expirada não autoriza efeito, mesmo com leitura reproduzível.
  const third = await create(ANALYST, { title: 'Revisão expirada', legal_entity_id: entity, request_key: ID(11804) });
  const thirdReading = await call(ANALYST, 'POST', 'economic-investigations/steps', {
    organization_id: ORG, investigation_id: third.body.investigation.id, version: third.body.investigation.version, tool: 'get_payment_divergences', args: {}
  });
  assert.equal(thirdReading.status, 201, JSON.stringify(thirdReading.body));
  const thirdProposal = await call(ANALYST, 'POST', 'economic-investigations/propose-mission', {
    ...origin, investigation_id: third.body.investigation.id, investigation_version: thirdReading.body.version, seq: thirdReading.body.step.seq
  });
  assert.equal(thirdProposal.status, 201, JSON.stringify(thirdProposal.body));
  const expired = thirdProposal.body.mission;
  assert.equal((await call(MANAGER, 'POST', 'economic-missions/decide', { ...approve, mission_id: expired.id, version: expired.version, plan_hash: expired.plan_hash })).status, 200);
  psql(`update public.fin_economic_missions set approval_expires_at=now()-interval '1 second' where id='${expired.id}'`);
  const expiredExecution = await call(MANAGER, 'POST', 'economic-missions/execute', { organization_id: ORG, mission_id: expired.id });
  assert.equal(expiredExecution.status, 409, JSON.stringify(expiredExecution.body));
  assert.equal(expiredExecution.body.reason, 'approval_expired');
  assert.equal(psql(`select count(*) from public.fin_tasks where related_type='economic_mission' and related_id='${expired.id}'`), '0');
});


await step('pagamento segue a operação: lançado no nível do grupo, aparece na empresa quando a operação ganha empresa', async () => {
  const facility = ID(11850), stays = ID(11851), entity = ID(11852);
  const month = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
  const pay = (id, amount, key) => `insert into public.fin_facility_payments(organization_id,legal_entity_id,facility_id,competence,paid_on,currency,principal_amount,source_type,source_reference,evidence_reference,recorded_by,dedupe_key)
    values ('${ORG}',null,'${id}','${month}','${month}','BRL',${amount},'manual','teste sintético','extrato sintético','${ANALYST}','${key}');`;
  psql(`insert into public.fin_legal_entities(id,organization_id,legal_name,created_by) values ('${entity}','${ORG}','Entidade pagamento sintética','${ADMIN}');
    insert into public.fin_facilities(id,organization_id,legal_entity_id,provider_id,kind,name,currency,status,created_by,principal_amount,schedule_version)
    values ('${facility}','${ORG}',null,'${PROVIDER}','term_loan','Linha que muda de empresa','BRL','active','${ADMIN}',10000,1),('${stays}','${ORG}',null,'${PROVIDER}','term_loan','Linha do grupo','BRL','active','${ADMIN}',10000,1);
    insert into public.fin_facility_repayments(organization_id,facility_id,schedule_version,due_on,principal_amount,recorded_by) values ('${ORG}','${facility}',1,'${month}',1000,'${ADMIN}');
    ${pay(facility, 1000, 'moves-1')} ${pay(stays, 250, 'stays-1')}`);
  const history = async () => { const out = await call(VIEWER, 'GET', `spend/history?organization_id=${ORG}&legal_entity_id=${entity}`); assert.equal(out.status, 200, JSON.stringify(out.body)); return out.body; };
  const before = await history();
  assert.deepEqual([before.currencies.length, before.group_level.status, before.group_level.payments[0].entries], [0, 'available', 2]);
  psql(`update public.fin_facilities set legal_entity_id='${entity}' where id='${facility}'`);
  assert.equal(psql(`select legal_entity_id is null from public.fin_facility_payments where dedupe_key='moves-1'`), 't', 'o lançamento é imutável');
  const after = await history();
  assert.deepEqual([after.currencies[0].entries, after.currencies[0].principal_paid, after.group_level.payments[0].entries, after.group_level.payments[0].principal_paid], [1, '1000.00', 1, '250.00']);
  assert.equal(after.plan.operations[0].cells.find((cell) => cell.month === month.slice(0, 7)).state, 'ok', 'o que foi pago não aparece como parcela sem lançamento');
  // A investigação lê do mesmo jeito: sem divergência para uma parcela que foi paga.
  const made = await create(ANALYST, { title: 'Pagamentos da operação que mudou', legal_entity_id: entity, request_key: ID(11853) });
  const reading = await call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: made.body.investigation.id, version: made.body.investigation.version, tool: 'get_payment_divergences', args: {} });
  assert.equal(reading.status, 201, JSON.stringify(reading.body));
  assert.equal(reading.body.step.result.data.counts.confirmed_difference, 0);
  assert.equal(reading.body.step.result.data.counts.missing_data ?? 0, 0, JSON.stringify(reading.body.step.result.data.counts));
});

await step('garantia segue a dívida que cobre: a operação ganha empresa, e o fim da garantia aparece nela', async () => {
  const facility = ID(11860), guarantee = ID(11861), entity = ID(11862);
  const ends = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
  psql(`insert into public.fin_legal_entities(id,organization_id,legal_name,created_by) values ('${entity}','${ORG}','Entidade garantia sintética','${ADMIN}');
    insert into public.fin_facilities(id,organization_id,legal_entity_id,provider_id,kind,name,currency,status,created_by,principal_amount)
    values ('${facility}','${ORG}',null,'${PROVIDER}','term_loan','Linha com garantia','BRL','active','${ADMIN}',10000);
    insert into public.fin_guarantees(id,organization_id,legal_entity_id,facility_id,kind,description,currency,committed_amount,ends_on,created_by)
    values ('${guarantee}','${ORG}',null,'${facility}','receivables','Recebíveis sintéticos','BRL',5000,'${ends}','${ADMIN}');`);
  const read = async (path) => { const out = await call(VIEWER, 'GET', `${path}?organization_id=${ORG}&legal_entity_id=${entity}`); assert.equal(out.status, 200, JSON.stringify(out.body)); return out.body; };
  const due = async () => (await read('economic-twin/calendar')).items.filter((item) => item.kind === 'guarantee' && item.title === 'Recebíveis sintéticos').map((item) => item.entity);
  const pending = async () => (await read('data-quality')).outside.find((group) => group.key === 'guarantees').items.map((item) => [item.id, item.action]);
  assert.deepEqual([await due(), await pending()], [['Nível de grupo'], []], 'antes, a dívida e a garantia são do grupo');
  psql(`update public.fin_facilities set legal_entity_id='${entity}' where id='${facility}'`);
  assert.deepEqual([await due(), await pending()], [['Entidade garantia sintética'], [[guarantee, 'Corrigir a empresa']]]);
  const listed = (await call(MANAGER, 'GET', `portfolio?organization_id=${ORG}&legal_entity_id=${entity}&horizon_months=12`)).body;
  const [row] = listed.guarantees.filter((item) => item.id === guarantee);
  assert.deepEqual([row.legal_entity_id, row.owner_entity_id, listed.views.guarantees[0].count, 'facility' in row], [null, entity, 1, false]);
  // Gravar com a empresa antiga e a operação da nova é recusado; com a mesma empresa, a pendência acaba.
  const body = { organization_id: ORG, guarantee_id: guarantee, kind: 'receivables', description: 'Recebíveis sintéticos', currency: 'BRL', committed_amount: 5000, facility_id: facility, ends_on: ends };
  assert.notEqual((await call(MANAGER, 'POST', 'guarantees', body)).status, 200);
  assert.equal((await call(MANAGER, 'POST', 'guarantees', { ...body, legal_entity_id: entity })).status, 200);
  assert.deepEqual([await due(), await pending()], [['Entidade garantia sintética'], []]);
});

await step('empresa com unidade: a dívida e o pagamento da unidade são ditos à parte, e o prazo dela entra no calendário', async () => {
  const entity = ID(11870), unit = ID(11871), facility = ID(11872), day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10), today = day(0), month = `${today.slice(0, 7)}-01`;
  psql(`insert into public.fin_legal_entities(id,organization_id,legal_name,created_by) values ('${entity}','${ORG}','Matriz sintética','${ADMIN}');
    insert into public.fin_legal_entities(id,organization_id,kind,parent_id,legal_name,created_by) values ('${unit}','${ORG}','business_unit','${entity}','Filial sintética','${ADMIN}');
    insert into public.fin_facilities(id,organization_id,legal_entity_id,provider_id,kind,name,currency,status,created_by,principal_amount)
    values ('${facility}','${ORG}','${unit}','${PROVIDER}','term_loan','Linha da filial','BRL','active','${ADMIN}',10000);
    insert into public.fin_facility_balances(organization_id,facility_id,as_of,source,recorded_by,outstanding_amount,recorded_at) values ('${ORG}','${facility}','${today}','statement','${ADMIN}',10000,now());
    insert into public.fin_guarantees(id,organization_id,legal_entity_id,facility_id,kind,description,currency,committed_amount,ends_on,created_by)
    values ('${ID(11873)}','${ORG}','${unit}','${facility}','receivables','Aval da filial','BRL',5000,'${day(40)}','${ADMIN}');
    insert into public.fin_facility_payments(organization_id,legal_entity_id,facility_id,competence,paid_on,currency,interest_amount,source_type,source_reference,evidence_reference,recorded_by,dedupe_key)
    values ('${ORG}','${unit}','${facility}','${month}','${today}','BRL',700,'bank_statement','extrato','extrato sintético','${ADMIN}','unit-level-1');`);
  const read = async (path, of = entity) => { const out = await call(VIEWER, 'GET', `${path}${path.includes('?') ? '&' : '?'}organization_id=${ORG}${of ? `&legal_entity_id=${of}` : ''}`); assert.equal(out.status, 200, JSON.stringify(out.body)); return out.body; };
  const debt = { operations: 1, without_balance: 0, totals: [{ currency: 'BRL', outstanding: '10000.00' }], entity, units: [{ id: unit, name: 'Filial sintética' }] };
  const { structure } = await read('economic-twin/structure');
  assert.deepEqual([structure.operations_total, structure.unit_level], [0, debt]);
  const calendar = await read('economic-twin/calendar');
  assert.deepEqual(calendar.items.map((item) => [item.kind, item.title, item.entity]), [['guarantee', 'Aval da filial', 'Matriz sintética › Filial sintética']]);
  assert.deepEqual(calendar.unit_level, debt);
  const spend = await read('spend/history?months=3');
  assert.deepEqual([spend.currencies, spend.unit_level.payments], [[], [{ currency: 'BRL', entries: 1, cost_total: '700.00', principal_paid: null }]]);
  assert.equal((await read('economic-twin/structure', unit)).structure.unit_level, null);
  assert.equal((await read('economic-twin/structure', null)).structure.unit_level, null);
  psql(`update public.fin_facilities set status='matured' where id='${facility}'; update public.fin_guarantees set status='released' where id='${ID(11873)}'`);
});

await step('divergência concluída: acompanhamento com a evidência atestada, registros alterados, correção, adulteração e isolamento', async () => {
  const facility = ID(11810), entity = ID(11811);
  const monthStart = (back) => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - back, 1)).toISOString().slice(0, 10);
  const [late, early] = [monthStart(1), monthStart(2)];
  const payment = (competence, amount, key, status = 'verified') => `insert into public.fin_facility_payments(organization_id,legal_entity_id,facility_id,competence,paid_on,currency,principal_amount,source_type,source_reference,evidence_reference,recorded_by,verification_status,verified_by,verified_at,verification_reason,dedupe_key)
    values ('${ORG}','${entity}','${facility}','${competence}','${competence}','BRL',${amount},'manual','teste sintético','extrato sintético','${ANALYST}','${status}','${MANAGER}',now(),'revisão de teste','${key}');`;
  psql(`insert into public.fin_legal_entities(id,organization_id,legal_name,created_by) values ('${entity}','${ORG}','Entidade acompanhamento sintética','${ADMIN}');
    insert into public.fin_facilities(id,organization_id,legal_entity_id,provider_id,kind,name,currency,status,created_by,principal_amount,schedule_version)
    values ('${facility}','${ORG}','${entity}','${PROVIDER}','term_loan','Acompanhamento sintético','BRL','active','${ADMIN}',10000,1);
    insert into public.fin_facility_repayments(organization_id,facility_id,schedule_version,due_on,principal_amount,recorded_by)
    values ('${ORG}','${facility}',1,'${early}',1000,'${ADMIN}'),('${ORG}','${facility}',1,'${late}',1000,'${ADMIN}');
    ${payment(early, 1000, 'followup-early')} ${payment(late, 1500, 'followup-late')}`);
  const made = await create(ANALYST, { title: 'Acompanhamento de divergência', legal_entity_id: entity, request_key: ID(11812) });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const inv = made.body.investigation;
  const reading = await call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: inv.id, version: inv.version, tool: 'get_payment_divergences', args: {} });
  assert.equal(reading.status, 201, JSON.stringify(reading.body));
  assert.equal(reading.body.step.result.data.counts.confirmed_difference, 1);
  const proposed = await call(ANALYST, 'POST', 'economic-investigations/propose-mission', { organization_id: ORG, investigation_id: inv.id,
    investigation_version: reading.body.version, seq: reading.body.step.seq, threshold_amount: '100.00', threshold_source: 'Política sintética', confirm: true });
  assert.equal(proposed.status, 201, JSON.stringify(proposed.body));
  const mission = proposed.body.mission;
  // Antes do efeito não há acompanhamento: a missão ainda não executou nada.
  const before = await call(VIEWER, 'GET', `economic-missions?organization_id=${ORG}&mission_id=${mission.id}`);
  assert.equal(before.body.outcome.followup, undefined);
  const decided = await call(MANAGER, 'POST', 'economic-missions/decide', { organization_id: ORG, mission_id: mission.id, version: mission.version, plan_hash: mission.plan_hash, decision: 'approve' });
  assert.equal(decided.status, 200, JSON.stringify(decided.body));
  assert.equal((await call(MANAGER, 'POST', 'economic-missions/execute', { organization_id: ORG, mission_id: mission.id })).status, 200);
  const read = async (user = VIEWER) => (await call(user, 'GET', `economic-missions?organization_id=${ORG}&mission_id=${mission.id}`));
  const sig = (body) => body.outcome.followup;

  // 1. Registros iguais: divergência persistente, nenhuma mudança observada, sem benefício nem resolução.
  const first = await read();
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(sig(first.body).ok, true, JSON.stringify(sig(first.body)));
  assert.equal(sig(first.body).records, 'unchanged');
  assert.deepEqual(sig(first.body).items.map((item) => item.status), ['persistent']);
  assert.equal(first.body.outcome.review.status, 'no_observed_change');
  assert.equal(first.body.outcome.attribution.status, 'not_established');
  assert.equal(first.body.outcome.observed.status, 'not_measured');
  assert.ok(sig(first.body).not_established.includes('financial_benefit'));
  assert.deepEqual((await read()).body.outcome.followup, sig(first.body), 'a releitura sobre os mesmos registros é determinística');

  // Memória longitudinal: abrir a missão (consulta) nunca grava; só o pedido explícito de uma pessoa com papel registra.
  const record = (user = ANALYST) => call(user, 'POST', 'economic-missions/record-followup', { organization_id: ORG, mission_id: mission.id });
  const stored = () => Number(psql(`select count(*) from public.fin_economic_mission_followups where mission_id='${mission.id}'`));
  assert.equal(stored(), 0, 'consultas e renderizações não gravam observação');
  assert.deepEqual(first.body.followups, []);
  assert.equal((await record(VIEWER)).status, 403, 'quem só lê não registra');
  assert.ok([403, 404].includes((await record(OUTSIDER)).status), 'fora da organização não registra');
  assert.equal(stored(), 0);
  const rec1 = await record();
  assert.equal(rec1.status, 200, JSON.stringify(rec1.body));
  assert.deepEqual([rec1.body.deduped, rec1.body.seq], [false, 1]);
  const again = await record(MANAGER);
  assert.deepEqual([again.body.deduped, again.body.seq], [true, 1], 'mesma leitura = deduplicada');
  assert.equal(stored(), 1);
  assert.equal(rec1.body.followups[0].review_status, 'no_observed_change');
  assert.deepEqual(rec1.body.followups[0].changes, [], 'primeira observação não tem mudança anterior');

  // 2. Novo lançamento verificado no mesmo mês: divergência ampliada e nova investigação sugerida.
  psql(payment(late, 100, 'followup-extra'));
  const enlarged = sig((await read()).body);
  assert.equal(enlarged.records, 'changed');
  assert.deepEqual(enlarged.items.map((item) => item.status), ['enlarged']);
  assert.deepEqual(enlarged.new_investigation, { suggested: true, reasons: ['enlarged'] });
  assert.equal((await read()).body.outcome.review.status, 'new_investigation_suggested');
  const rec2 = await record();
  assert.deepEqual([rec2.status, rec2.body.deduped, rec2.body.seq], [200, false, 2], JSON.stringify(rec2.body));
  const [latestObs] = rec2.body.followups;
  assert.equal(latestObs.review_status, 'new_investigation_suggested');
  assert.equal(latestObs.new_investigation_suggested, true);
  assert.deepEqual(latestObs.changes.filter((c) => c.kind === 'item').map((c) => [c.from, c.to]), [['persistent', 'enlarged']]);
  assert.ok(latestObs.changes.some((c) => c.kind === 'state' && c.field === 'records' && c.to === 'changed'));

  // 3. Correção pelo caminho legítimo (estorno + novo lançamento verificado com o valor do cronograma): a diferença deixa de
  // ser observada em leitura comparável, mas isso não prova resolução da causa nem atribui benefício.
  const ids = psql(`select string_agg(id::text, ',') from public.fin_facility_payments where dedupe_key in ('followup-late','followup-extra')`).split(',');
  for (const id of ids) {
    const reversed = await asUser(MANAGER, 'fin_reverse_facility_payment', { p_payment: id, p_reason: 'Correção sintética do lançamento' });
    assert.equal(reversed.status, 200, JSON.stringify(reversed.body));
  }
  psql(`update public.fin_facility_payments set verification_status='verified', verified_by='${MANAGER}', verified_at=now(), verification_reason='revisão de teste' where entry_kind='reversal' and facility_id='${facility}' and verification_status<>'verified'; ${payment(late, 1000, 'followup-fixed')}`);
  const corrected = (await read()).body;
  assert.equal(sig(corrected).records, 'changed');
  assert.equal(sig(corrected).rows_comparable, true, JSON.stringify(sig(corrected)));
  assert.deepEqual(sig(corrected).items.map((item) => item.status), ['no_longer_observed'], JSON.stringify(sig(corrected).items));
  assert.equal(corrected.outcome.review.status, 'review_candidate');
  assert.match(corrected.outcome.review.text, /não prova que a causa foi resolvida/);
  assert.equal(corrected.outcome.attribution.status, 'not_established');
  assert.doesNotMatch(JSON.stringify(corrected.outcome), /benefício comprovado|economia de/i);
  const rec3 = await record();
  assert.deepEqual([rec3.status, rec3.body.seq], [200, 3], JSON.stringify(rec3.body));
  assert.deepEqual(rec3.body.followups[0].changes.filter((x) => x.kind === 'item').map((x) => [x.from, x.to]), [['enlarged', 'no_longer_observed']]);
  assert.equal(rec3.body.followups[0].review_status, 'review_candidate');
  assert.deepEqual(rec3.body.followups.map((row) => row.seq), [3, 2, 1], 'histórico em ordem, sem apagar o anterior');
  assert.equal((await read()).body.followups.length, 3);
  assert.equal(Number(psql(`select count(*) from public.fin_economic_mission_followups where seq > 1 and previous_id is null`)), 0, 'encadeamento');

  // 4. Linha de conciliação nova (pagamento de principal sem parcela declarada): as linhas deixam de ser as mesmas e o
  // item que sumiu vira ausência de evidência, não resolução.
  psql(payment(monthStart(3), 70, 'followup-unscheduled'));
  const widened = sig((await read()).body);
  assert.equal(widened.rows_comparable, false);
  assert.deepEqual(widened.items.map((item) => item.status), ['insufficient_evidence'], JSON.stringify(widened.items));
  assert.equal((await read()).body.outcome.review.status, 'insufficient_evidence');

  // 4b. Concorrência: seis pedidos simultâneos para registrar a MESMA leitura nova geram exatamente uma observação
  // (a missão é travada; os demais deduplicam contra a mais recente), com sequência contígua e encadeada.
  const burst = await Promise.all(Array.from({ length: 6 }, () => record()));
  assert.ok(burst.every((r) => r.status === 200), JSON.stringify(burst.map((r) => [r.status, r.body.code])));
  assert.equal(burst.filter((r) => r.body.deduped === false).length, 1, 'uma única gravação');
  assert.equal(new Set(burst.map((r) => r.body.seq)).size, 1, 'todos apontam a mesma observação');
  assert.equal(stored(), 4, 'a rajada não multiplicou linhas');
  assert.equal(psql(`select string_agg(seq::text, ',' order by seq) from public.fin_economic_mission_followups where mission_id='${mission.id}'`), '1,2,3,4');
  assert.equal(Number(psql(`select count(*) from public.fin_economic_mission_followups f join public.fin_economic_mission_followups p on p.id = f.previous_id where f.mission_id='${mission.id}' and p.seq = f.seq - 1`)), 3, 'encadeamento contíguo');

  let followupRows = stored();
  // 4c. Concorrência entre observações DIFERENTES. O servidor calcula `changes` contra o predecessor que leu; o banco
  // confere esse predecessor sob o lock da missão. Reproduzido antes da correção: as duas observações eram gravadas e
  // encadeadas, a segunda com mudanças calculadas contra um predecessor que não era o seu previous_id.
  {
    const lastRow = () => JSON.parse(psql(`select row_to_json(t) from (select id, seq, comparison from public.fin_economic_mission_followups where mission_id='${mission.id}' order by seq desc limit 1) t`));
    const variant = (base, status, diff) => ({ ...base, items: base.items.map((item, index) => (index === 0 ? { ...item, status, current_difference: diff } : item)) });
    const rpcRecord = (cmp, prior) => direct(process.env.SUPABASE_SERVICE_ROLE_KEY, 'rpc/fin_economic_mission_record_followup', { body: {
      p_actor: ANALYST, p_mission: mission.id, p_comparison: cmp, p_review_status: 'review_candidate',
      p_changes: followUpChanges(prior.comparison, cmp), p_expected_previous: prior.id } });
    const rowsBefore = stored();

    // (a) Duas observações diferentes disputam o mesmo predecessor: só uma grava; a outra é recusada sem gravar nada.
    const base = lastRow();
    const raced = await Promise.all([rpcRecord(variant(base.comparison, 'reduced', '10.00'), base), rpcRecord(variant(base.comparison, 'enlarged', '90.00'), base)]);
    assert.deepEqual(raced.map((r) => r.status).sort(), [200, 400], JSON.stringify(raced.map((r) => [r.status, r.body?.message])));
    assert.match(String(raced.find((r) => r.status !== 200).body?.message), /followup predecessor changed/);
    assert.equal(stored(), rowsBefore + 1, 'só uma das observações concorrentes foi gravada');
    const winner = lastRow();
    assert.equal(winner.seq, base.seq + 1);

    // (b) Pela rota: outra observação entra entre a leitura do predecessor e a gravação. A rota relê, recalcula `changes`
    // contra o NOVO predecessor e grava uma vez.
    psql(payment(monthStart(4), 55, 'followup-race-1'));
    const injectedOnce = lastRow();
    let injected = 0;
    beforeRecordRpc = async () => { beforeRecordRpc = null; injected += 1; const r = await rpcRecord(variant(injectedOnce.comparison, 'persistent', '1.00'), injectedOnce); assert.equal(r.status, 200, JSON.stringify(r.body)); };
    const retried = await record();
    beforeRecordRpc = null;
    assert.equal(retried.status, 200, JSON.stringify(retried.body));
    assert.equal(injected, 1);
    assert.equal(retried.body.deduped, false);
    const [mine, injectedRow] = retried.body.followups;
    assert.equal(mine.seq, injectedOnce.seq + 2, 'a observação da rota vem depois da concorrente');
    assert.equal(injectedRow.seq, injectedOnce.seq + 1);

    // (c) Disputa persistente: a rota desiste depois do limite de tentativas, sem gravar nada sob predecessor desatualizado.
    psql(payment(monthStart(4), 45, 'followup-race-2'));
    const rowsMid = stored();
    let tip = lastRow(); let injections = 0;
    beforeRecordRpc = async () => { injections += 1; const r = await rpcRecord(variant(tip.comparison, 'persistent', `${injections}.50`), tip); assert.equal(r.status, 200, JSON.stringify(r.body)); tip = lastRow(); };
    const exhausted = await record();
    beforeRecordRpc = null;
    assert.equal(exhausted.status, 409, JSON.stringify(exhausted.body));
    assert.equal(exhausted.body.code, 'followup_concurrent');
    assert.equal(injections, 3, 'tentativas limitadas');
    assert.equal(stored(), rowsMid + 3, 'só as três concorrentes foram gravadas; nada da rota sob predecessor desatualizado');

    // Invariante: em todas as linhas, `changes` é a comparação com o predecessor efetivamente persistido (previous_id).
    const all = JSON.parse(psql(`select json_agg(t order by t.seq) from (select f.seq, f.changes, f.comparison, p.comparison as prev_comparison, (f.previous_id = p.id) as chained from public.fin_economic_mission_followups f left join public.fin_economic_mission_followups p on p.id = f.previous_id where f.mission_id='${mission.id}') t`));
    for (const row of all) {
      if (row.seq === 1) { assert.deepEqual(row.changes, []); continue; }
      assert.equal(row.chained, true, `linha ${row.seq} encadeada`);
      assert.deepEqual(row.changes, followUpChanges(row.prev_comparison, row.comparison), `linha ${row.seq}: changes corresponde ao previous_id persistido`);
    }
    // Identidade opaca: a observação guarda a referência da operação, nunca o id interno.
    const stored_ = psql(`select string_agg(comparison::text || changes::text, ' ') from public.fin_economic_mission_followups where mission_id='${mission.id}'`);
    assert.ok(!/facility/i.test(stored_), 'nenhum id interno de operação nas observações');
    assert.match(stored_, /"operation_ref": ?"op_[0-9a-f]{20}"/, 'a referência opaca acompanha os itens');
    followupRows = stored();
  }

  // 5. Evidência original adulterada depois da gravação: comparação impossível, nunca "resolvida".
  try {
    psql(`alter table public.fin_economic_investigation_steps disable trigger user; update public.fin_economic_investigation_steps set result = jsonb_set(result,'{data,counts,confirmed_difference}','0') where investigation_id='${inv.id}' and tool='get_payment_divergences'; alter table public.fin_economic_investigation_steps enable trigger user`);
  } finally { psql('alter table public.fin_economic_investigation_steps enable trigger user'); }
  const tampered = sig((await read()).body);
  assert.deepEqual([tampered.ok, tampered.reason], [false, 'evidence_tampered']);
  const refused = await record();
  assert.equal(refused.status, 409, 'evidência adulterada não vira observação');
  assert.equal(refused.body.code, 'followup_origin_invalid');
  assert.equal(stored(), followupRows);
  assert.equal((await read()).body.outcome.review.status, 'insufficient_evidence');

  // 6. Isolamento: quem não pertence à organização não lê a missão nem o acompanhamento.
  assert.ok([403, 404].includes((await read(OUTSIDER)).status));
  assert.equal((await call(OUTSIDER, 'GET', `economic-missions?organization_id=${OTHER_ORG}&mission_id=${mission.id}`)).status, 404);
});

await step('divergência corrigida em dia posterior ao corte: a releitura vê a correção, a fila avisa e a evidência original não muda', async () => {
  const facility = ID(11840), entity = ID(11841);
  const day = (back) => new Date(Date.now() - back * 86400000).toISOString().slice(0, 10);
  const asOf = day(1), late = new Date(Date.UTC(new Date(`${asOf}T00:00:00Z`).getUTCFullYear(), new Date(`${asOf}T00:00:00Z`).getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
  // `at`: instante do lançamento e da conferência; o da correção é o de agora.
  const payment = (amount, key, at) => `insert into public.fin_facility_payments(organization_id,legal_entity_id,facility_id,competence,paid_on,currency,principal_amount,source_type,source_reference,evidence_reference,recorded_by,verification_status,verified_by,verified_at,verification_reason,dedupe_key,recorded_at)
    values ('${ORG}','${entity}','${facility}','${late}','${late}','BRL',${amount},'manual','teste sintético','extrato sintético','${ANALYST}','verified','${MANAGER}',${at},'revisão de teste','${key}',${at});`;
  psql(`insert into public.fin_legal_entities(id,organization_id,legal_name,created_by) values ('${entity}','${ORG}','Entidade correção posterior','${ADMIN}');
    insert into public.fin_facilities(id,organization_id,legal_entity_id,provider_id,kind,name,currency,status,created_by,principal_amount,schedule_version,created_at)
    values ('${facility}','${ORG}','${entity}','${PROVIDER}','term_loan','Correção posterior sintética','BRL','active','${ADMIN}',10000,1,now() - interval '40 days');
    insert into public.fin_facility_repayments(organization_id,facility_id,schedule_version,due_on,principal_amount,recorded_by,recorded_at) values ('${ORG}','${facility}',1,'${late}',1000,'${ADMIN}',now() - interval '40 days');
    ${payment(1500, 'late-fix-wrong', "now() - interval '3 days'")}`);
  const made = await create(ANALYST, { title: 'Correção posterior', legal_entity_id: entity, as_of: asOf, request_key: ID(11842) });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const origin = made.body.investigation;
  const reading = await call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: origin.id, version: origin.version, tool: 'get_payment_divergences', args: { months: 6 } });
  assert.equal(reading.body.step.result.data.counts.confirmed_difference, 1, JSON.stringify(reading.body));
  const proposed = await call(ANALYST, 'POST', 'economic-investigations/propose-mission', { organization_id: ORG, investigation_id: origin.id, investigation_version: reading.body.version, seq: reading.body.step.seq,
    threshold_amount: '100.00', threshold_source: 'Política sintética', confirm: true });
  assert.equal(proposed.status, 201, JSON.stringify(proposed.body));
  const mission = proposed.body.mission;
  assert.equal((await call(MANAGER, 'POST', 'economic-missions/decide', { organization_id: ORG, mission_id: mission.id, version: mission.version, plan_hash: mission.plan_hash, decision: 'approve' })).status, 200);
  assert.equal((await call(MANAGER, 'POST', 'economic-missions/execute', { organization_id: ORG, mission_id: mission.id })).status, 200);
  const read = async (user = VIEWER) => (await call(user, 'GET', `economic-missions?organization_id=${ORG}&mission_id=${mission.id}`)).body;
  const queued = async (user = VIEWER) => (await call(user, 'GET', `economic-missions?organization_id=${ORG}&queue=operations&legal_entity_id=${entity}`)).body;
  const due = (body) => body.groups.reevaluate.filter((item) => item.mission_id === mission.id);

  const before = await read();
  assert.deepEqual([before.outcome.followup.records, before.outcome.followup.knowledge, before.outcome.followup.paid_after_cutoff], ['unchanged', 'observation_date', 0], JSON.stringify(before.outcome.followup));
  assert.equal(before.reevaluation.due, null);
  const idle = await queued();
  assert.deepEqual([due(idle).length, idle.gaps], [0, []], JSON.stringify(idle));

  // Hoje, depois do corte: estorno pelo caminho do produto (datado de hoje) e o lançamento certo.
  const wrong = psql(`select id from public.fin_facility_payments where dedupe_key='late-fix-wrong'`);
  assert.equal((await asUser(MANAGER, 'fin_reverse_facility_payment', { p_payment: wrong, p_reason: 'Valor lançado errado' })).status, 200);
  psql(payment(1000, 'late-fix-right', 'now()'));
  const after = await read();
  const followup = after.outcome.followup;
  assert.deepEqual([followup.records, followup.rows_comparable, followup.items.map((item) => item.status)], ['changed', true, ['no_longer_observed']], JSON.stringify(followup));
  assert.equal(after.outcome.review.status, 'review_candidate');
  assert.equal(after.outcome.attribution.status, 'not_established');
  assert.deepEqual([after.reevaluation.due.trigger, after.reevaluation.due.first], ['records_changed', true]);
  assert.deepEqual(due(await queued()).map((item) => [item.trigger, item.reason]), [['records_changed', 'reevaluation_due']]);
  assert.equal(due((await call(VIEWER, 'GET', `economic-missions?organization_id=${ORG}&queue=operations`)).body).length, 1, 'a visão do grupo também avisa');

  // Registrar a observação encerra o aviso até chegar outro registro.
  const recorded = await call(ANALYST, 'POST', 'economic-missions/record-followup', { organization_id: ORG, mission_id: mission.id });
  assert.deepEqual([recorded.status, recorded.body.seq, recorded.body.followups[0].knowledge], [200, 1, 'observation_date'], JSON.stringify(recorded.body));
  assert.equal(due(await queued()).length, 0);
  psql(`insert into public.fin_facility_repayments(organization_id,facility_id,schedule_version,due_on,principal_amount,recorded_by) values ('${ORG}','${facility}',2,'${late}',1000,'${ADMIN}')`);
  assert.equal(due(await queued()).length, 1, 'cronograma novo da mesma competência volta a pedir');

  // O agente lê a mesma fila: diz qual missão pode ser reavaliada e por quê, sem gravar nada nela.
  const opened = await create(ANALYST, { title: 'O que reavaliar', legal_entity_id: entity, as_of: new Date().toISOString().slice(0, 10), request_key: ID(11843) });
  assert.equal(opened.status, 201, JSON.stringify(opened.body));
  const asked = await call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: opened.body.investigation.id, version: opened.body.investigation.version, tool: 'list_economic_missions', args: { view: 'follow_up' } });
  const listed = asked.body.step?.result?.data?.missions?.find((item) => item.mission_id === mission.id);
  assert.deepEqual([listed?.situation, listed?.why_now], ['Reavaliação devida', 'registros novos depois da última leitura'], JSON.stringify(asked.body));
  // O nome da missão na resposta abre a missão, não a página em que a pessoa já está.
  const opens = `/finance/missions.html?entidade=${entity}&missao=${mission.id}`;
  assert.ok(asked.body.step.result.blocks[0].rows.some((row) => row.href === opens), JSON.stringify(asked.body.step.result.blocks[0].rows));
  assert.ok(asked.body.step.sources.some((source) => source.href === opens), JSON.stringify(asked.body.step.sources));
  assert.deepEqual([(await read()).mission.version, due(await queued()).length], [before.mission.version, 1], 'perguntar não muda a missão nem encerra o aviso');

  // A leitura de corte continua sendo a do corte: refeita na investigação, a etapa devolve o que se sabia então.
  const again = await call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: origin.id, version: (await call(ANALYST, 'GET', `economic-investigations?organization_id=${ORG}&investigation_id=${origin.id}`)).body.investigation.version, tool: 'get_payment_divergences', args: { months: 6 } });
  assert.equal(again.body.step.result.data.evidence_hash, reading.body.step.result.data.evidence_hash, JSON.stringify(again.body));
  // Pagamento feito depois do corte é contado, não comparado.
  psql(`insert into public.fin_facility_payments(organization_id,legal_entity_id,facility_id,competence,paid_on,currency,principal_amount,source_type,source_reference,evidence_reference,recorded_by,dedupe_key)
    values ('${ORG}','${entity}','${facility}','${late}',current_date,'BRL',70,'manual','teste sintético','extrato sintético','${ANALYST}','late-fix-after')`);
  assert.equal((await read()).outcome.followup.paid_after_cutoff, 1);
  assert.ok(((await call(OUTSIDER, 'GET', `economic-missions?organization_id=${OTHER_ORG}&queue=operations`)).body.groups?.reevaluate ?? []).every((item) => item.mission_id !== mission.id));
});

await step('mês corrigido por estorno: a leitura nova confirma e origina missão; etapa e missão gravadas com a regra anterior continuam na regra delas', async () => {
  const facility = ID(11970), entity = ID(11971), asOf = new Date().toISOString().slice(0, 10);
  const due = new Date(Date.UTC(Number(asOf.slice(0, 4)), Number(asOf.slice(5, 7)) - 2, 1)).toISOString().slice(0, 10);
  const payment = (amount, key) => `insert into public.fin_facility_payments(organization_id,legal_entity_id,facility_id,competence,paid_on,currency,principal_amount,source_type,source_reference,evidence_reference,recorded_by,verification_status,verified_by,verified_at,verification_reason,dedupe_key)
    values ('${ORG}','${entity}','${facility}','${due}','${due}','BRL',${amount},'manual','teste sintético','extrato sintético','${ANALYST}','verified','${MANAGER}',now(),'revisão de teste','${key}');`;
  psql(`insert into public.fin_legal_entities(id,organization_id,legal_name,created_by) values ('${entity}','${ORG}','Entidade estorno sintética','${ADMIN}');
    insert into public.fin_facilities(id,organization_id,legal_entity_id,provider_id,kind,name,currency,status,created_by,principal_amount,schedule_version)
    values ('${facility}','${ORG}','${entity}','${PROVIDER}','term_loan','Estorno sintético','BRL','active','${ADMIN}',10000,1);
    insert into public.fin_facility_repayments(organization_id,facility_id,schedule_version,due_on,principal_amount,recorded_by) values ('${ORG}','${facility}',1,'${due}',1000,'${ADMIN}');
    ${payment(1500, 'undo-wrong')}`);
  const open = async (title, key) => {
    const made = await create(ANALYST, { title, legal_entity_id: entity, request_key: ID(key) });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return made.body.investigation;
  };
  const tool = 'get_payment_divergences', args = { months: 6 };
  const verify = async (inv, seq) => (await call(ANALYST, 'POST', 'economic-investigations/verify', { organization_id: ORG, investigation_id: inv.id, seq })).body;
  const propose = (inv, version, seq) => call(ANALYST, 'POST', 'economic-investigations/propose-mission', { organization_id: ORG, investigation_id: inv.id, investigation_version: version, seq, threshold_amount: '50.00', threshold_source: 'Política sintética', confirm: true });
  const finish = async (mission) => {
    assert.equal((await call(MANAGER, 'POST', 'economic-missions/decide', { organization_id: ORG, mission_id: mission.id, version: mission.version, plan_hash: mission.plan_hash, decision: 'approve' })).status, 200);
    const done = await call(MANAGER, 'POST', 'economic-missions/execute', { organization_id: ORG, mission_id: mission.id });
    assert.equal(done.status, 200, JSON.stringify(done.body));
  };
  const outcome = async (mission) => (await call(VIEWER, 'GET', `economic-missions?organization_id=${ORG}&mission_id=${mission.id}`)).body.outcome;

  // Etapa como o servidor gravava antes: mesma ferramenta, na versão anterior, atestada e registrada pelo caminho do produto.
  const { runInvestigationTool, stepPayload } = await import('../lib/api/domains/finance-economic-investigations.mjs');
  const recordBefore = async (inv) => {
    const raw = await runInvestigationTool({ token: jwt(ANALYST), investigation: inv, label: 'Entidade estorno sintética', tool, args, recorded: { methodologies: ['payment-divergence-v1'] } });
    const attested = await asServer('fin_economic_investigation_attest_step', { p_actor: ANALYST, p_investigation: inv.id, p_version: inv.version, p_tool: tool, p_args: args, p_payload: stepPayload(raw, { tool }) });
    const recorded = await asUser(ANALYST, 'fin_economic_investigation_record_step', { p_attestation: attested });
    assert.equal(recorded.status, 200, JSON.stringify(recorded.body));
    const detail = (await call(ANALYST, 'GET', `economic-investigations?organization_id=${ORG}&investigation_id=${inv.id}`)).body;
    return { version: detail.investigation.version, step: detail.steps.at(-1) };
  };
  const old = await open('Regra anterior', 11972), oldStep = await recordBefore(old);
  assert.deepEqual([oldStep.step.result.data.methodology, oldStep.step.result.data.counts.confirmed_difference], ['payment-divergence-v1', 1]);
  assert.equal((await verify(old, oldStep.step.seq)).outcome, 'reproduced', 'mudar a regra não pode parecer mudança nos registros');
  const first = await propose(old, oldStep.version, oldStep.step.seq);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  await finish(first.body.mission);
  assert.deepEqual((await outcome(first.body.mission)).followup.items.map((item) => item.status), ['persistent']);

  // Correção pelo caminho do produto: o estorno fica sem conferência, porque o banco não aceita conferir estorno.
  const wrong = psql(`select id from public.fin_facility_payments where dedupe_key='undo-wrong'`);
  assert.equal((await asUser(MANAGER, 'fin_reverse_facility_payment', { p_payment: wrong, p_reason: 'Valor lançado errado' })).status, 200);
  const now = await open('Regra vigente', 11973);
  const read = async (inv, version) => (await call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: inv.id, version, tool, args })).body;
  const undone = await read(now, now.version);
  assert.deepEqual(undone.step.result.data.items.map((item) => [item.category, item.status, item.difference]), [['insufficient_data', 'no_payment_record', undefined]], JSON.stringify(undone));
  psql(payment(900, 'undo-right'));
  const fixed = await read(now, undone.version);
  assert.deepEqual([fixed.step.result.data.methodology, fixed.step.result.data.items.map((item) => [item.category, item.difference])], ['payment-divergence-v2', [['confirmed_difference', '-100.00']]], JSON.stringify(fixed));
  const second = await propose(now, fixed.version, fixed.step.seq);
  assert.equal(second.status, 201, JSON.stringify(second.body));
  await finish(second.body.mission);
  assert.deepEqual((await outcome(second.body.mission)).followup.items.map((item) => [item.status, item.current_difference]), [['persistent', '-100.00']]);

  // A missão antiga é relida pela regra com que foi gravada: não passa a afirmar o que a regra nova concluiria.
  assert.deepEqual((await outcome(first.body.mission)).followup.items.map((item) => [item.status, item.current_category]), [['reclassified', 'insufficient_data']]);
  assert.equal((await verify(old, oldStep.step.seq)).outcome, 'diverged', 'agora os registros mudaram de verdade');
});

await step('divergência em corte passado: operações de hoje são declaradas, não tratadas como a carteira da época', async () => {
  const entity = ID(11811);
  const yesterday = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
  // Uma operação que já existia antes do corte, depois vencida e com cronograma revisado: categorias próprias, de registros próprios.
  const old = ID(11830);
  psql(`insert into public.fin_facilities(id,organization_id,legal_entity_id,provider_id,kind,name,currency,status,created_by,principal_amount,schedule_version,created_at)
    values ('${old}','${ORG}','${entity}','${PROVIDER}','term_loan','Operação anterior ao corte','BRL','active','${ADMIN}',5000,1,now() - interval '30 days');
    update public.fin_facilities set status='matured' where id='${old}';
    insert into public.fin_facility_repayments(organization_id,facility_id,schedule_version,due_on,principal_amount,recorded_by)
    values ('${ORG}','${old}',2,current_date + 30,5000,'${ADMIN}');`);
  const made = await create(ANALYST, { title: 'Divergência em corte passado', legal_entity_id: entity, as_of: yesterday, request_key: ID(11820) });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const inv2 = made.body.investigation;
  const step = await call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: inv2.id, version: inv2.version, tool: 'get_payment_divergences', args: {} });
  assert.equal(step.status, 201, JSON.stringify(step.body));
  const gaps = step.body.step.coverage_gaps.join(' | ');
  assert.match(gaps, /nome, moeda, indexador e situação das operações são os de hoje/);
  assert.match(gaps, /operação\(ões\) criada\(s\) depois do corte/, gaps);
  assert.match(gaps, /1 operação\(ões\) vencida\(s\) ou cancelada\(s\) depois do corte/, gaps);
  assert.match(gaps, /1 operação\(ões\) com cronograma revisado depois do corte/, gaps);
  assert.match(gaps, /refinanciamento e amortização extraordinária não são identificáveis/, gaps);
  assert.match(gaps, /1 operação\(ões\) com estorno registrado depois do corte/, 'o estorno do passo anterior foi registrado depois do corte');
  // Corte de hoje: sem a ressalva (a carteira lida é a vigente).
  const current = await create(ANALYST, { title: 'Divergência hoje', legal_entity_id: entity, request_key: ID(11821) });
  const now = await call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: current.body.investigation.id, version: current.body.investigation.version, tool: 'get_payment_divergences', args: {} });
  assert.doesNotMatch(now.body.step.coverage_gaps.join(' | '), /corte passado/);
});

await step('pagamentos volumosos: agregados persistidos, reprodução e detalhe escopado com PostgREST real', async () => {
  const tool = 'get_realized_payments';
  const name = 'Operação sintética 90 & CDI';
  const facility = ID(10090);
  const foreign = ID(10999), foreignProvider = ID(10998);
  psql(`insert into public.fin_providers(id,organization_id,name,kind,created_by) values ('${foreignProvider}','${OTHER_ORG}','Banco externo sintético','bank','${OUTSIDER}');
    insert into public.fin_facilities(id,organization_id,legal_entity_id,provider_id,kind,name,currency,indexer,status,created_by,principal_amount,spread_pct_year)
    select ('00000000-0000-4000-8000-' || lpad((10000+n)::text,12,'0'))::uuid, '${ORG}', '${ENT}', '${PROVIDER}',
      'term_loan', 'Operação sintética ' || n || ' & CDI', 'BRL', 'cdi', 'active', '${ADMIN}', 10000.00, 2 from generate_series(1,90) n;
    insert into public.fin_facilities(id,organization_id,legal_entity_id,provider_id,kind,name,currency,status,created_by,principal_amount)
    values ('${foreign}','${OTHER_ORG}','${OTHER_ENT}','${foreignProvider}','term_loan','${name}','BRL','active','${OUTSIDER}',10000.00);
    insert into public.fin_facility_payments(organization_id,legal_entity_id,facility_id,competence,paid_on,currency,principal_amount,interest_amount,
      source_type,source_reference,evidence_reference,recorded_by,dedupe_key)
    select '${ORG}','${ENT}',f.id,d::date,d::date,'BRL',100,10,'manual','fixture pagamentos','fixture extrato','${ANALYST}',f.id::text || d::text
      from public.fin_facilities f cross join generate_series(date_trunc('month', current_date) - interval '5 months', date_trunc('month', current_date), interval '1 month') d
      where f.organization_id='${ORG}' and f.name like 'Operação sintética %';`);
  const made = await create(ANALYST, { title: 'Pagamentos em escala', request_key: ID(8320) });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const row = made.body.investigation;
  const { runInvestigationTool, stepPayload } = await import('../lib/api/domains/finance-economic-investigations.mjs');
  const raw = await runInvestigationTool({ token: jwt(ANALYST), investigation: row, label: 'Entidade Sintética', tool, args: {} });
  const rawSize = JSON.stringify({ data: raw.data, blocks: raw.blocks }).length;
  assert.ok(rawSize > 100000, String(rawSize));
  const legacy = stepPayload(raw, { tool, legacyOmission: true });
  assert.deepEqual(legacy.result.data, { omitted: 'size' });
  const verifiedLegacy = await asServer('fin_economic_investigation_attest_step', { p_actor: ANALYST, p_investigation: row.id, p_version: row.version, p_tool: tool, p_args: {}, p_payload: legacy });
  const recordedLegacy = await asUser(ANALYST, 'fin_economic_investigation_record_step', { p_attestation: verifiedLegacy });
  assert.equal(recordedLegacy.status, 200, JSON.stringify(recordedLegacy.body));
  const send = (version, args) => call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: row.id, version, tool, args });
  const verify = (seq) => call(ANALYST, 'POST', 'economic-investigations/verify', { organization_id: ORG, investigation_id: row.id, seq });
  assert.equal((await verify(recordedLegacy.body.seq)).body.outcome, 'reproduced');
  const portfolio = await send(recordedLegacy.body.version, {});
  assert.equal(portfolio.status, 201, JSON.stringify(portfolio.body));
  const stored = portfolio.body.step.result;
  assert.equal(stored.data.storage_view.version, 1);
  assert.match(stored.data.storage_view.structured_hash, /^[a-f0-9]{64}$/);
  assert.equal(stored.data.by_currency[0].entries, 540);
  assert.equal(stored.data.by_currency[0].components.principal.total, '54000.00');
  assert.equal(stored.data.by_currency[0].components.interest.total, '5400.00');
  assert.equal(stored.data.by_currency[0].components.fees.total, null);
  assert.deepEqual(stored.data.reconciliation.counts, raw.data.reconciliation.counts);
  assert.deepEqual(stored.blocks, raw.blocks);
  assert.equal((await verify(portfolio.body.step.seq)).body.outcome, 'reproduced');

  const targeted = await send(portfolio.body.version, { operation: name });
  assert.equal(targeted.status, 201, JSON.stringify(targeted.body));
  const detail = targeted.body.step.result.data;
  assert.deepEqual(detail.operation_scope, { facility_id: facility, operation: name });
  assert.equal(detail.by_currency[0].entries, 6);
  assert.equal(detail.by_currency[0].components.interest.total, '60.00');
  assert.equal(detail.reconciliation.rows.length, 6);
  const hidden = await send(targeted.body.version, { facility_id: foreign });
  assert.equal(hidden.status, 201, JSON.stringify(hidden.body));
  assert.equal(hidden.body.step.status, 'no_coverage');
  assert.deepEqual(hidden.body.step.result.data, {});
  capPaymentRows = true;
  try {
    const truncated = await send(hidden.body.version, { facility_id: facility });
    assert.equal(truncated.status, 502, JSON.stringify(truncated.body));
    assert.equal(truncated.body.code, 'operational_response_truncated');
  } finally { capPaymentRows = false; }
  if (process.env.ARANDU_MEASURE_CONTEXT === '1') {
    console.log(JSON.stringify({ rawSize, legacySize: JSON.stringify(legacy.result).length, storedSize: JSON.stringify(stored).length, persistedPayments: 540, targetedPayments: 6 }));
  }
});

await step('evento material → investigação: identidade no servidor, vínculo persistido, idempotência, isolamento, briefing e relatório', async () => {
  // Eventos do monitor gravados como o servidor grava (o cliente não escreve em fin_events): dois na entidade, um em outra organização.
  const day = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const meta = (after, before, collected) => JSON.stringify({ method: 'di-monitor-v1', series_id: 12, currency: 'BRL', status: 'material', collected_at: collected,
    before: { hash: before }, after: { hash: after }, capture: after, policy: ID(8801), threshold_cents: 100000, run: ID(8802),
    exposures: [{ facility_id: FACILITY, delta_cents: 250000 }] });
  const EV1 = ID(8701), EV2 = ID(8702), EVX = ID(8703);
  psql(`insert into public.fin_events(id,organization_id,entity_type,entity_id,event_type,legal_entity_id,metadata,happened_at) values
    ('${EV1}','${ORG}','legal_entity','${ENT}','di_material','${ENT}','${meta('1'.repeat(64), '2'.repeat(64), `${day(3)}T15:00:00Z`)}','${day(3)}T16:00:00Z'),
    ('${EV2}','${ORG}','legal_entity','${ENT}','di_material','${ENT}','${meta('3'.repeat(64), '1'.repeat(64), `${day(1)}T15:00:00Z`)}','${day(1)}T16:00:00Z'),
    ('${EVX}','${OTHER_ORG}','legal_entity','${OTHER_ENT}','di_material','${OTHER_ENT}','${meta('1'.repeat(64), '2'.repeat(64), `${day(3)}T15:00:00Z`)}','${day(3)}T16:00:00Z')`);
  const briefingOf = async (user) => {
    const r = await call(user, 'GET', `economic-agent/briefing?organization_id=${ORG}&legal_entity_id=${ENT}&as_of=${today}`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return new Map(r.body.material_events.map((e) => [e.id, e.investigation]));
  };
  // Antes: nenhuma investigação, dito como "sem investigação" (não "sem risco").
  assert.equal((await briefingOf(VIEWER)).get(EV1).status, 'none');
  const fromEvent = (user, extra = {}) => call(user, 'POST', 'economic-investigations/from-event', { organization_id: ORG, legal_entity_id: ENT, event_id: EV1, request_key: ID(8901), ...extra });
  // Papéis e identidade: viewer e outra organização recusados; evento de outra organização é "não encontrado"; campo extra recusado.
  assert.equal((await fromEvent(VIEWER)).status, 403);
  assert.ok((await fromEvent(OUTSIDER)).status >= 400);
  const foreign = await fromEvent(ANALYST, { event_id: EVX });
  assert.equal(foreign.status, 404, JSON.stringify(foreign.body)); assert.equal(foreign.body.code, 'investigation_event_not_found');
  assert.equal((await fromEvent(ANALYST, { title: 'outro' })).status, 400);
  // Criação: objetivo, corte na data do evento, premissas vazias e origem persistida.
  const created = await fromEvent(ANALYST);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const first = created.body.investigation;
  assert.equal(created.body.linked, 'created'); assert.equal(first.objective_kind, 'event'); assert.equal(first.as_of, day(3));
  assert.deepEqual(first.premises, {}); assert.equal(first.origin_event_id, EV1); assert.equal(first.origin.capture, '1'.repeat(64));
  assert.equal(first.legal_entity_id, ENT);
  // Idempotência: mesma chave, outra pessoa e pedidos simultâneos recuperam a mesma investigação.
  const again = await fromEvent(ANALYST);
  assert.equal(again.status, 200); assert.equal(again.body.investigation.id, first.id); assert.equal(again.body.linked, 'existing');
  const parallel = await Promise.all([fromEvent(MANAGER, { request_key: ID(8902) }), fromEvent(ADMIN, { request_key: ID(8903) }), fromEvent(MANAGER, { request_key: ID(8904) })]);
  for (const r of parallel) { assert.ok([200, 201].includes(r.status), JSON.stringify(r.body)); assert.equal(r.body.investigation.id, first.id); }
  assert.equal(psql(`select count(*) from public.fin_economic_investigations where origin_event_id='${EV1}'`), '1');
  // Mesma chave apontando para outro evento: conflito, nada criado.
  assert.equal((await fromEvent(ANALYST, { event_id: EV2 })).body.code, 'investigation_conflict');
  // Outro evento (outra publicação) é outra investigação.
  const second = await fromEvent(MANAGER, { event_id: EV2, request_key: ID(8905) });
  assert.equal(second.status, 201); assert.notEqual(second.body.investigation.id, first.id);
  // A pessoa não altera a origem pelo PostgREST.
  refused(await direct(jwt(ADMIN), `fin_economic_investigations?id=eq.${first.id}`, { method: 'PATCH', body: { origin_event_id: EV2 } }), /permission denied/i);
  // Briefing: cada evento mostra a SUA investigação; outra organização não lê nada.
  const linked = await briefingOf(VIEWER);
  assert.equal(linked.get(EV1).status, 'linked'); assert.equal(linked.get(EV1).investigation.id, first.id);
  assert.equal(linked.get(EV2).investigation.id, second.body.investigation.id);
  assert.ok((await call(OUTSIDER, 'GET', `economic-agent/briefing?organization_id=${ORG}&legal_entity_id=${ENT}&as_of=${today}`)).status >= 400);
  // Plano do objetivo "evento" e eventos listados sem look-ahead: o corte do primeiro evento não enxerga o segundo.
  const plan = await call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: first.id, version: first.version, tool: 'plan_investigation', args: { goal: 'event' } });
  assert.equal(plan.status, 201, JSON.stringify(plan.body));
  const listed = await call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: first.id, version: plan.body.version, tool: 'list_material_events', args: {} });
  assert.equal(listed.status, 201, JSON.stringify(listed.body));
  assert.equal(listed.body.step.result.data.events.length, 1, 'evento posterior ao corte não aparece');
  assert.equal(listed.body.step.result.data.events[0].summary.capture, '1'.repeat(64));
  // Nada operacional nasce da origem por evento.
  assert.equal(psql(`select count(*) from public.fin_economic_missions where legal_entity_id='${ENT}' and origin->'investigation'->>'id' in ('${first.id}','${second.body.investigation.id}')`), '0');
  // Relatório executivo e exportação carregam a origem e a ressalva de que o evento não estabelece impacto.
  const consolidated = await call(ANALYST, 'POST', 'economic-investigations/transition', { organization_id: ORG, investigation_id: first.id, version: listed.body.version, action: 'consolidate' });
  assert.equal(consolidated.status, 200, JSON.stringify(consolidated.body));
  const report = await fetchText(ANALYST, `economic-investigations?organization_id=${ORG}&investigation_id=${first.id}&format=briefing-markdown`);
  assert.match(report, /Origem: evento material do CDI/); assert.match(report, /impacto sobre a carteira só fica estabelecido/);
  // Consolidada é recuperada como registro, não reaberta.
  const recovered = await fromEvent(ADMIN, { request_key: ID(8906) });
  assert.equal(recovered.body.investigation.id, first.id); assert.equal(recovered.body.investigation.state, 'consolidated');
});

await step('acontecimentos econômicos: leitura das capturas, exposição registrada, uma investigação por mudança e papéis', async () => {
  const { prepareSgsCapture } = await import('../lib/finance/sgs-capture.mjs');
  const day = (back) => new Date(Date.parse(`${today}T00:00:00Z`) - back * 86400000).toISOString().slice(0, 10);
  const store = (seriesId, span, valueOf) => {
    const rows = Array.from({ length: span }, (_, i) => day(span - 1 - i)).filter((d) => seriesId === 432 || new Date(`${d}T00:00:00Z`).getUTCDay() % 6).map((d) => ({ data: d.split('-').reverse().join('/'), valor: valueOf(d) }));
    const c = prepareSgsCapture({ seriesId, from: day(span - 1), through: today, rows, collectedAt: new Date(Date.now() - 60000).toISOString(), originUrl: `https://api.bcb.gov.br/dados/serie/bcdata.sgs.${seriesId}/dados?formato=json` });
    psql(`insert into public.fin_di_captures(series_id,requested_from,requested_through,collected_at,origin_url,rows,content_hash) values (${c.series_id},'${c.requested_from}','${c.requested_through}','${c.collected_at}','${c.origin_url}','${JSON.stringify(c.rows)}','${c.content_hash}')`);
  };
  store(432, 60, (d) => (d < day(10) ? '14.00' : '13.75'));
  store(1, 60, (d) => (d < day(10) ? '5.0000' : '5.5000'));
  const events = async (user) => call(user, 'GET', `economic-twin/events?organization_id=${ORG}&legal_entity_id=${ENT}`);
  const read = await events(VIEWER);
  assert.equal(read.status, 200, JSON.stringify(read.body));
  const by = new Map(read.body.events.map((e) => [e.kind, e]));
  const selic = by.get('selic');
  assert.equal(selic.id, `selic:${day(10)}`); assert.equal(selic.state, 'changed');
  // A operação é em CDI: relação indireta, sem número. O dólar mudou, mas não toca operação desta entidade.
  assert.equal(selic.exposure.direct.length, 0); assert.ok(selic.exposure.related.length >= 1);
  assert.deepEqual([selic.impact.reason, selic.impact.stock, selic.impact.flow], ['selic_not_cdi', null, null]);
  assert.equal(by.get('fx').state, 'changed'); assert.equal(by.get('fx').impact.reason, 'no_exposure');
  assert.equal(by.get('ipca').state, 'unavailable', 'série nunca lida é dita como não lida');
  assert.ok((await events(OUTSIDER)).status >= 400);
  // Corte antes da coleta: nada do que foi lido depois aparece.
  const past = await call(ANALYST, 'GET', `economic-twin/events?organization_id=${ORG}&legal_entity_id=${ENT}&as_of=${day(1)}`);
  assert.equal(past.body.events.find((e) => e.kind === 'selic').state, 'unavailable');

  const open = (user, extra = {}) => call(user, 'POST', 'economic-investigations/from-indicator', { organization_id: ORG, legal_entity_id: ENT, event_id: selic.id, ...extra });
  const count = () => Number(psql(`select count(*) from public.fin_economic_investigations where title like 'Meta Selic%'`));
  assert.equal((await open(VIEWER)).status, 403); assert.ok((await open(OUTSIDER)).status >= 400);
  assert.equal((await open(ANALYST, { title: 'outro' })).status, 400);
  assert.equal((await open(ANALYST, { event_id: 'selic:2020-01-01' })).body.code, 'economic_event_changed');
  assert.equal((await open(ANALYST, { event_id: by.get('fx').id })).body.code, 'economic_event_without_exposure');
  assert.equal(count(), 0, 'recusa não deixa investigação para trás');
  // Duas abas da mesma pessoa ao mesmo tempo, depois outras pessoas: uma investigação só.
  const parallel = [...await Promise.all([open(ANALYST), open(ANALYST), open(ANALYST)]), await open(MANAGER), await open(ADMIN)];
  for (const r of parallel) assert.ok([200, 201].includes(r.status), JSON.stringify(r.body));
  assert.equal(new Set(parallel.map((r) => r.body.investigation.id)).size, 1); assert.equal(count(), 1);
  const opened = parallel[0].body.investigation;
  assert.equal(opened.as_of, today); assert.equal(opened.objective_kind, 'scenario'); assert.match(opened.title, /^Meta Selic de 14,00% para 13,75% ao ano/);
  // A cadeia do acontecimento já nasce como primeira evidência, uma vez só, atestada e reproduzível. Selic não ganha valor de CDI.
  const evidence = () => psql(`select seq||'|'||tool||'|'||status||'|'||coalesce(coverage,'') from public.fin_economic_investigation_steps where investigation_id='${opened.id}'`);
  assert.equal(evidence(), '1|trace_economic_impact|ok|partial');
  const detail = await call(ANALYST, 'GET', `economic-investigations?organization_id=${ORG}&investigation_id=${opened.id}`);
  const trace = detail.body.steps[0].result.data;
  assert.equal(trace.event_id, selic.id); assert.equal(trace.effect.status, 'not_calculated');
  assert.ok(trace.operations.length > 0 && trace.operations.every((o) => o.link.startsWith('indireto') && o.installments_delta_brl === null && o.balance_delta_brl === null), JSON.stringify(trace.operations));
  const verified = await call(ANALYST, 'POST', 'economic-investigations/verify', { organization_id: ORG, investigation_id: opened.id, seq: 1 });
  assert.equal(verified.body.outcome, 'reproduced', JSON.stringify(verified.body));
  opened.version = detail.body.investigation.version;
  const linked = (await events(VIEWER)).body.events.find((e) => e.kind === 'selic').investigation;
  assert.deepEqual([linked.id, linked.active], [opened.id, true]);
  // Encerrada, a mudança pode voltar a ser investigada: nasce outra, e a anterior continua registrada.
  const closed = await call(ANALYST, 'POST', 'economic-investigations/transition', { organization_id: ORG, investigation_id: opened.id, version: opened.version, action: 'cancel', reason: 'Aberta por engano no teste' });
  assert.equal(closed.status, 200, JSON.stringify(closed.body));
  // Se o registro da evidência falhar, a investigação abre assim mesmo e diz que veio sem ela; a etapa pode ser executada depois.
  refuseAttest = true;
  const next = await open(MANAGER).finally(() => { refuseAttest = false; });
  assert.equal(next.status, 201, JSON.stringify(next.body)); assert.notEqual(next.body.investigation.id, opened.id); assert.equal(count(), 2);
  assert.equal(next.body.evidence, null);
  const steps = () => Number(psql(`select count(*) from public.fin_economic_investigation_steps where investigation_id='${next.body.investigation.id}'`));
  assert.equal(steps(), 0);
  const later = await call(MANAGER, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: next.body.investigation.id, version: next.body.investigation.version, tool: 'trace_economic_impact', args: { indicator: 'selic' } });
  assert.equal(later.body.step?.status, 'ok', JSON.stringify(later.body)); assert.equal(steps(), 1);
  assert.equal((await open(ANALYST)).body.investigation.id, next.body.investigation.id);
});


await step('covenant de uma empresa com unidade: o cenário combinado soma o dólar da unidade, sob o acesso de quem lê e sem gravar', async () => {
  const entity = ID(11880), unit = ID(11881), facility = ID(11882), contract = ID(11883), clause = ID(11884);
  psql(`insert into public.fin_legal_entities(id,organization_id,legal_name,created_by) values ('${entity}','${ORG}','Matriz com covenant','${ADMIN}');
    insert into public.fin_legal_entities(id,organization_id,kind,parent_id,legal_name,created_by) values ('${unit}','${ORG}','business_unit','${entity}','Filial em dólar','${ADMIN}');
    insert into public.fin_facilities(id,organization_id,legal_entity_id,provider_id,kind,name,currency,status,created_by,principal_amount)
    values ('${facility}','${ORG}','${unit}','${PROVIDER}','term_loan','Dólar da filial','USD','active','${ADMIN}',1000000);
    insert into public.fin_facility_balances(organization_id,facility_id,as_of,source,recorded_by,outstanding_amount,recorded_at) values ('${ORG}','${facility}','${today}','statement','${ADMIN}',1000000,now());
    insert into public.fin_contracts(id,organization_id,provider_id,product,starts_on,ends_on,owner_id,legal_entity_id,origin) values ('${contract}','${ORG}','${PROVIDER}','credit','2026-01-01','2028-01-01','${ADMIN}','${entity}','imported');
    insert into public.fin_contract_versions(contract_id,organization_id,version,effective_from,source,terms,recorded_by,recorded_at) values ('${contract}','${ORG}',1,'2026-01-01','registration','{}','${ADMIN}','2026-01-02T10:00:00Z');
    insert into public.fin_obligations(id,organization_id,contract_id,source_contract_version,legal_entity_id,provider_id,title,kind,source_clause,source_reference,owner_id,frequency,first_period_start,first_period_end,first_due_on,grace_days,due_soon_days,status,version,created_by)
    values ('${clause}','${ORG}','${contract}',1,'${entity}','${PROVIDER}','Dívida líquida / EBITDA','financial_covenant','Cláusula 8','Contrato sintético','${ADMIN}','quarterly','2026-07-01','2026-09-30','2026-11-15',0,30,'active',1,'${ADMIN}');
    insert into public.fin_covenants(obligation_id,organization_id,metric,operator,threshold,unit) values ('${clause}','${ORG}','Dívida líquida / EBITDA','le',2.5,'ratio')`);
  const before = psql('select count(*) from public.fin_economic_investigation_steps');
  const { factors } = (await call(VIEWER, 'GET', `economic-scenarios?organization_id=${ORG}&legal_entity_id=${entity}`)).body;
  assert.deepEqual([factors.usd, factors.group, factors.units], [0, null, { cdi: 0, usd: 1 }]);
  // `debt` diz de quem e de que tipo é a dívida do índice, para oferecer a que está na carteira.
  assert.deepEqual(factors.clauses, [{ title: 'Dívida líquida / EBITDA', ids: [clause], form: 'denominator_over_ebitda', factor: 'fx', debt: { entity, part: 'all', net: true, said: 'Dívida líquida' } }]);
  const run = (user) => call(user, 'POST', `economic-scenarios/combined?organization_id=${ORG}&legal_entity_id=${entity}`, { scenario: { alternatives: [{ label: 'Dólar', rate: '7,50' }],
    covenant: { covenant_title: 'Dívida líquida / EBITDA', form: 'denominator_over_ebitda', ebitda_brl: '4.000.000,00', denominator_brl: '9.000.000,00' } } });
  const out = await run(ANALYST);
  assert.equal(out.status, 200, JSON.stringify(out.body));
  const row = out.body.summary.rows.find((item) => item.id === 'covenant_all');
  assert.ok(row, JSON.stringify([out.body.summary, out.body.steps.map((item) => [item.step, item.reason, item.coverage_gaps])]));
  // US$ 1 milhão da filial, de R$ 5,50 a R$ 7,50: a dívida declarada sobe R$ 2 milhões e o índice passa de 2,25 a 2,75.
  assert.deepEqual([row.reach, row.partial, row.companies.map((item) => [item.name, item.added[1]])], ['units', 0, [['Matriz com covenant › Filial em dólar', '2000000.00']]]);
  assert.deepEqual(row.cells.map((cell) => [cell.value, cell.status]), [['2.2500', 'within'], ['2.7500', 'beyond']]);
  assert.ok((await run(OUTSIDER)).status >= 400);
  assert.equal(psql('select count(*) from public.fin_economic_investigation_steps'), before);
  psql(`update public.fin_obligations set status='cancelled' where id='${clause}'; update public.fin_facilities set status='matured' where id='${facility}'`);
});

await step('o que mudou: compara com a última análise, com a investigação e com a missão, sob o acesso de quem pede', async () => {
  const changes = (user, extra = '') => call(user, 'GET', `economic-twin/changes?organization_id=${ORG}&legal_entity_id=${ENT}${extra}`);
  const active = [FACILITY, 'CCB CDI', 'BRL'];
  const last = psql(`select investigation_id||'|'||to_char(executed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') from public.fin_economic_investigation_steps where organization_id='${ORG}' and legal_entity_id='${ENT}' and status='ok' order by executed_at desc limit 1`).split('|');
  const quiet = await changes(VIEWER);
  assert.equal(quiet.status, 200, JSON.stringify(quiet.body));
  assert.deepEqual([quiet.body.reference.kind, quiet.body.reference.investigation.id, quiet.body.reference.at], ['last_analysis', last[0], last[1]]);
  assert.deepEqual(quiet.body.comparison.operations, [], 'nada foi registrado depois da última etapa');
  const held = quiet.body.comparison.debt.find((d) => d.currency === active[2]);
  assert.equal(held.before, held.after); assert.equal(held.delta, '0.00');

  // Um saldo novo depois da análise: a diferença aparece inteira, em centavos, e só nesta operação.
  psql(`insert into public.fin_facility_balances(organization_id,facility_id,as_of,source,recorded_by,outstanding_amount,recorded_at) select '${ORG}','${active[0]}','${today}','statement','${ADMIN}',b.outstanding_amount-1234.56,now() from public.fin_facility_balances b where b.facility_id='${active[0]}' order by b.recorded_at desc limit 1`);
  const moved = (await changes(VIEWER)).body.comparison;
  assert.deepEqual(moved.operations.map((o) => o.operation), [active[1]]);
  const debt = moved.debt.find((d) => d.currency === active[2]);
  assert.equal(debt.delta, '-1234.56'); assert.equal(debt.changed, '-1234.56'); assert.equal(debt.entered, '0.00');
  // A composição soma o mesmo total dos dois lados e traz o nome da instituição lido sob o acesso de quem pede.
  const parts = moved.composition.currencies.find((c) => c.currency === active[2]);
  assert.deepEqual([parts.before, parts.after], [debt.before, debt.after]);
  for (const d of parts.dimensions) for (const side of ['before', 'after']) assert.equal(d.rows.reduce((sum, r) => sum + Math.round(Number(r[side]?.outstanding ?? 0) * 100), 0), Math.round(Number(parts[side]) * 100), `${d.id} ${side}`);
  assert.ok(parts.dimensions.find((d) => d.id === 'institution').rows.every((r) => r.label !== 'Instituição não consultada'));
  assert.ok(moved.composition.coverage.every((c) => !c.resolved.length && !c.opened.length), 'saldo novo numa operação completa não muda a cobertura');

  // A partir de uma investigação e de uma missão da entidade; registro inexistente ou de outra pessoa não revela nada.
  const one = await changes(VIEWER, `&since=investigacao:${last[0]}`);
  assert.equal(one.body.reference.kind, 'investigation'); assert.equal(one.body.comparison.debt.find((d) => d.currency === active[2]).delta, '-1234.56');
  const [mission, home] = psql(`select id||'|'||legal_entity_id from public.fin_economic_missions where organization_id='${ORG}' and decided_at is not null order by created_at desc limit 1`).split('|');
  const fromMission = await call(VIEWER, 'GET', `economic-twin/changes?organization_id=${ORG}&legal_entity_id=${home}&since=missao:${mission}`);
  assert.equal(fromMission.status, 200, JSON.stringify(fromMission.body));
  assert.deepEqual([fromMission.body.reference.kind, fromMission.body.reference.decided, fromMission.body.reference.mission.id], ['mission', true, mission]);
  assert.equal((await changes(VIEWER, `&since=missao:${mission}`)).body.code, 'mission_not_found', 'missão de outra entidade não serve de ponto de partida');
  assert.equal((await changes(VIEWER, `&since=missao:${ID(9999)}`)).body.code, 'mission_not_found');
  assert.equal((await changes(VIEWER, `&since=${today}`)).body.code, 'invalid_since');
  assert.equal((await changes(VIEWER, '&since=ontem')).body.code, 'invalid_since');
  assert.ok((await changes(OUTSIDER)).status >= 400);

  // O agente lê o mesmo registro pela etapa da investigação.
  const inv = await call(ANALYST, 'POST', 'economic-investigations/create', { organization_id: ORG, legal_entity_id: ENT, objective_kind: 'full_review', title: 'Mudanças do período', as_of: today, premises: {}, request_key: ID(9901) });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  const ran = await call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: inv.body.investigation.id, version: inv.body.investigation.version, tool: 'get_twin_changes', args: {} });
  assert.equal(ran.body.step?.status, 'ok', JSON.stringify(ran.body));
  assert.match(JSON.stringify(ran.body.step.result), /1\.234,56/);
  // Depois dessa etapa, ela passa a ser a última análise: nada mudou desde então.
  assert.deepEqual((await changes(VIEWER)).body.comparison.operations, []);
});

await step('dólar → missão: da etapa reproduzida à tarefa verificada, sem encerrar missão de outro indicador nem agir sobre leitura mudada', async () => {
  const usd = ID(12800), due = new Date(Date.parse(`${today}T00:00:00Z`) + 90 * 86400000).toISOString().slice(0, 10);
  psql(`insert into public.fin_facilities(id,organization_id,legal_entity_id,provider_id,kind,name,currency,status,created_by,principal_amount,schedule_version)
    values ('${usd}','${ORG}','${ENT}','${PROVIDER}','term_loan','Empréstimo sintético em dólar','USD','active','${ADMIN}',100000,1);
    insert into public.fin_facility_balances(organization_id,facility_id,as_of,source,recorded_by,outstanding_amount,recorded_at) values ('${ORG}','${usd}','${today}','statement','${ADMIN}',100000,now());
    insert into public.fin_facility_repayments(organization_id,facility_id,schedule_version,due_on,principal_amount,recorded_by) values ('${ORG}','${usd}',1,'${due}',100000,'${ADMIN}');`);
  const found = (await call(ANALYST, 'GET', `economic-twin/events?organization_id=${ORG}&legal_entity_id=${ENT}`)).body.events.find((e) => e.kind === 'fx');
  const opened = await call(ANALYST, 'POST', 'economic-investigations/from-indicator', { organization_id: ORG, legal_entity_id: ENT, event_id: found.id });
  assert.equal(opened.status, 201, JSON.stringify(opened.body));
  const read = async () => (await call(ANALYST, 'GET', `economic-investigations?organization_id=${ORG}&investigation_id=${opened.body.investigation.id}`)).body;
  let detail = await read();
  // US$ 100.000,00 de 5,00 para 5,50: R$ 50.000,00, nas parcelas e no saldo, sem somar.
  const effect = detail.steps[0].result.data.effect;
  assert.deepEqual([effect.status, effect.installments_brl, effect.balance_brl], ['calculated', '50000.00', '50000.00'], JSON.stringify(effect));
  const body = (over = {}) => ({ organization_id: ORG, investigation_id: detail.investigation.id, investigation_version: detail.investigation.version, seq: detail.steps.at(-1).seq, threshold_amount: '10000.00', threshold_source: 'Política sintética', confirm: true, ...over });
  const proposeFrom = (user, over) => call(user, 'POST', 'economic-investigations/propose-mission', body(over));
  const openMissions = () => psql(`select count(*) from public.fin_economic_missions where legal_entity_id='${ENT}' and kind='debt_service_review' and state in ('proposed','approved','executing','verifying')`);
  const tasks = (id) => psql(`select count(*) from public.fin_tasks where related_type='economic_mission' and related_id='${id}'`);
  assert.equal(openMissions(), '0');
  assert.equal((await proposeFrom(VIEWER)).status, 403); assert.ok((await proposeFrom(OUTSIDER)).status >= 400);
  const small = await proposeFrom(ANALYST, { threshold_amount: '50000.01' });
  assert.deepEqual([small.status, small.body.ok, small.body.reason, small.body.detail.measured_in], [200, false, 'below_materiality', 'installments']);
  assert.equal(openMissions(), '0', 'recusa não deixa missão');

  // Missão de CDI em andamento: a de dólar não a encerra. Encerrada pela pessoa, a de dólar pode ser proposta.
  const cdi = () => call(ANALYST, 'POST', `economic-missions/propose?organization_id=${ORG}&legal_entity_id=${ENT}&as_of=${today}`, { shock_pp: '1.0000', threshold_amount: '1.00', threshold_source: 'Política sintética',
    premises: { [FACILITY]: { startDate, termMonths: 12, system: 'price', holidays: 'nenhum', source: 'premissa sintética de teste' } } });
  const rate = await cdi();
  assert.equal(rate.status, 201, JSON.stringify(rate.body));
  const blocked = await proposeFrom(ANALYST);
  assert.deepEqual([blocked.status, blocked.body.code], [409, 'mission_other_indicator_open']); assert.match(blocked.body.message, /missão do CDI em andamento/);
  assert.equal(psql(`select state from public.fin_economic_missions where id='${rate.body.mission.id}'`), 'proposed');
  assert.equal((await call(ANALYST, 'POST', 'economic-missions/cancel', { organization_id: ORG, mission_id: rate.body.mission.id, version: rate.body.mission.version })).status, 200);

  const pair = await Promise.all([proposeFrom(ANALYST), proposeFrom(ANALYST)]);
  assert.deepEqual(pair.map((r) => r.status).sort(), [200, 201], JSON.stringify(pair.map((r) => r.body)));
  const first = pair[0].body.mission;
  assert.equal(pair[1].body.mission.id, first.id); assert.equal(openMissions(), '1');
  assert.deepEqual([first.origin.event, first.origin.indicator, first.origin.event_id, first.origin.investigation.id, first.origin.investigation.step_seq], ['indicator_change', 'fx', found.id, detail.investigation.id, 1]);
  assert.deepEqual([first.plan.estimates.delta_installments, first.plan.estimates.delta_balance, first.plan.estimates.measured_in, first.plan.action.type], ['50000.00', '50000.00', 'installments', 'create_internal_review_task']);
  assert.equal(first.plan.confidence, 'low', 'operação sem contrato vinculado não ganha confiança');
  const other = await cdi();
  assert.deepEqual([other.status, other.body.code], [409, 'mission_other_indicator_open']); assert.match(other.body.message, /missão do dólar em andamento/);
  // Na cadeia do acontecimento, a decisão agora é a missão.
  const chain = (await call(MANAGER, 'GET', `economic-twin/transmission?organization_id=${ORG}&legal_entity_id=${ENT}&event=fx`)).body;
  assert.deepEqual([chain.next.kind, chain.next.mission_id], ['mission', first.id]);

  // Aprovar é de outra pessoa; depois da aprovação, um saldo novo muda a leitura e nada é executado.
  const decide = (user, m, decision = 'approve') => call(user, 'POST', 'economic-missions/decide', { organization_id: ORG, mission_id: m.id, version: m.version, plan_hash: m.plan_hash, decision });
  const execute = (user, m) => call(user, 'POST', 'economic-missions/execute', { organization_id: ORG, mission_id: m.id });
  assert.equal((await decide(ANALYST, first)).status, 403);
  assert.equal((await decide(MANAGER, first)).status, 200);
  psql(`insert into public.fin_facility_balances(organization_id,facility_id,as_of,source,recorded_by,outstanding_amount,recorded_at) values ('${ORG}','${usd}','${today}','statement','${ADMIN}',90000,now());`);
  const moved = await execute(MANAGER, first);
  assert.deepEqual([moved.status, moved.body.reason, moved.body.mission.state], [409, 'economic_context_changed', 'blocked'], JSON.stringify(moved.body)); assert.equal(tasks(first.id), '0');
  // A etapa antiga não se reproduz mais: é preciso ler de novo antes de propor.
  assert.equal((await proposeFrom(ANALYST)).body.code, 'step_not_reproduced');
  const again = await call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: detail.investigation.id, version: detail.investigation.version, tool: 'trace_economic_impact', args: { indicator: 'fx' } });
  assert.equal(again.body.step?.status, 'ok', JSON.stringify(again.body));
  detail = await read();
  const next = await proposeFrom(ANALYST);
  assert.equal(next.status, 201, JSON.stringify(next.body));
  const mission = next.body.mission;
  assert.equal(mission.plan.estimates.delta_balance, '45000.00');
  assert.equal((await decide(MANAGER, mission)).status, 200);
  const runs = await Promise.all([execute(MANAGER, mission), execute(ADMIN, mission)]);
  assert.ok(runs.some((r) => r.status === 200 && r.body.mission.state === 'completed'), JSON.stringify(runs.map((r) => r.body)));
  assert.equal(tasks(mission.id), '1', 'duas execuções ao mesmo tempo criam uma tarefa só');
  const done = (await call(VIEWER, 'GET', `economic-missions?organization_id=${ORG}&mission_id=${mission.id}`)).body;
  assert.equal(done.outcome.observed.status, 'not_measured'); assert.equal(done.outcome.attribution.status, 'not_established');
  // Selic não chega a valor: a etapa não origina missão.
  assert.equal((await proposeFrom(ANALYST, { investigation_id: ID(9999) })).status, 404);
});

await step('estimado e observado: hipótese da missão contra a leitura publicada depois, com a dívida do corte e sem gravar nada', async () => {
  const mission = psql(`select id from public.fin_economic_missions where legal_entity_id='${ENT}' and state='completed' and origin->>'indicator'='fx' order by created_at desc limit 1`);
  const estimate = (user, id = mission) => call(user, 'GET', `economic-missions/estimate-check?organization_id=${ORG}&mission_id=${id}`);
  const waiting = (await estimate(VIEWER)).body.check;
  assert.deepEqual([waiting.status, waiting.observed.readings], ['waiting', 0], JSON.stringify(waiting));
  assert.ok((await estimate(OUTSIDER)).status >= 400); assert.equal((await estimate(VIEWER, ID(9999))).status, 404);

  // A mesma missão, decidida doze dias atrás com a hipótese de 5,25: desde então a cotação publicada foi a 5,50.
  const day = (back) => new Date(Date.parse(`${today}T00:00:00Z`) - back * 86400000).toISOString().slice(0, 10), usd = ID(12801), past = ID(12802);
  psql(`insert into public.fin_facilities(id,organization_id,legal_entity_id,provider_id,kind,name,currency,status,created_by,principal_amount,schedule_version,created_at)
    values ('${usd}','${ORG}','${ENT}','${PROVIDER}','term_loan','Empréstimo antigo em dólar','USD','active','${ADMIN}',100000,1,'${day(40)}T09:00:00Z');
    insert into public.fin_facility_balances(organization_id,facility_id,as_of,source,recorded_by,outstanding_amount,recorded_at) values ('${ORG}','${usd}','${day(40)}','statement','${ADMIN}',100000,'${day(40)}T09:00:00Z'),('${ORG}','${usd}','${day(5)}','statement','${ADMIN}',80000,'${day(5)}T09:00:00Z');
    insert into public.fin_economic_missions select (jsonb_populate_record(m, jsonb_build_object('id','${past}','effect_key', gen_random_uuid(),'as_of','${day(12)}','proposed_at','${day(12)}T12:00:00Z','plan', m.plan || jsonb_build_object(
      'facts', (m.plan->'facts') || jsonb_build_object('as_of','${day(12)}','before',jsonb_build_object('date','${day(43)}','value','5.0000'),'after',jsonb_build_object('date','${day(13)}','value','5.2500')),
      'estimates', (m.plan->'estimates') || jsonb_build_object('measured_in','balance','delta_balance','25000.00','delta_installments',null))))).* from public.fin_economic_missions m where m.id='${mission}';`);
  const counts = () => psql(`select (select count(*) from public.fin_events)||'/'||(select count(*) from public.fin_economic_missions)||'/'||(select count(*) from public.fin_tasks)`);
  const held = counts(), out = (await estimate(VIEWER, past)).body.check;
  assert.deepEqual([out.status, out.verdict, out.observed.value], ['compared', 'beyond', '5.5000'], JSON.stringify(out)); assert.ok(out.observed.readings >= 5);
  // US$ 100.000,00 no corte: R$ 25.000,00 supostos, R$ 50.000,00 com a cotação publicada. O saldo de hoje aparece à parte.
  assert.deepEqual([out.estimate.approved, out.estimate.published, out.estimate.difference], ['25000.00', '50000.00', '25000.00'], JSON.stringify(out));
  const row = out.debt.items.find((r) => r.facility_id === usd); assert.deepEqual([row.before, row.after, row.state], ['100000.00', '80000.00', 'changed']);
  assert.equal(out.never_a_saving, true); assert.equal(counts(), held, 'verificar não grava');
});

await step('plano de investigação: todas as leituras existem no banco, e o covenant do nível do grupo conta para a empresa', async () => {
  const inv = await call(ANALYST, 'POST', 'economic-investigations/create', { organization_id: ORG, legal_entity_id: ENT, objective_kind: 'covenants', title: 'Covenants do grupo', as_of: today, premises: {}, request_key: ID(9931) });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  let version = inv.body.investigation.version;
  const send = async (tool, args) => {
    const out = await call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: inv.body.investigation.id, version, tool, args });
    assert.equal(out.status, 201, JSON.stringify(out.body)); version = out.body.version; return out.body.step;
  };
  const planned = async (goal) => (await send('plan_investigation', { goal })).result.data.steps;
  // Consulta recusada pelo banco (coluna que não existe, por exemplo) aparece como "não lidos", nunca como "não há".
  const read = (steps) => assert.deepEqual(steps.filter((s) => /não lid[oa]s agora/.test(s.note ?? '')), []);
  const before = await planned('covenants'); read(before);
  assert.equal(before.find((s) => s.tool === 'get_covenants').note, 'Nenhum covenant registrado para a entidade.');
  const clause = ID(12901);
  psql(`insert into public.fin_obligations(id,organization_id,contract_id,source_contract_version,legal_entity_id,provider_id,title,kind,source_clause,source_reference,owner_id,frequency,first_period_start,first_period_end,first_due_on,grace_days,due_soon_days,status,version,created_by)
    values ('${clause}','${ORG}','${CONTRACT}',1,null,'${PROVIDER}','Dívida líquida / EBITDA do grupo','financial_covenant','Cláusula 8','Contrato sintético','${ADMIN}','quarterly','2026-07-01','2026-09-30','2026-11-15',0,30,'active',1,'${ADMIN}');
    insert into public.fin_covenants(obligation_id,organization_id,metric,operator,threshold,unit) values ('${clause}','${ORG}','Dívida líquida / EBITDA','le',2.5,'ratio')`);
  const after = await planned('covenants'); read(after); read(await planned('full_review')); read(await planned('costs'));
  assert.equal(after.find((s) => s.tool === 'get_covenants').status, 'available');
  const registered = await send('get_covenants', {});
  assert.deepEqual(registered.result.data.covenants.map((c) => [c.title, c.registered_at]), [['Dívida líquida / EBITDA do grupo', 'nível do grupo']]);
  // A leitura das propostas e do quadro de contrapartes também passa pelo banco; sem proposta, não há conta.
  assert.equal((await send('compare_proposal_debt_effect', {})).status, 'no_coverage');
  // A cláusula de dívida não serve à cobertura de juros: a conta recusa e diz por quê, sem gravar resultado.
  const coverage = await send('compare_proposal_interest_coverage', { covenant_title: 'Dívida líquida / EBITDA do grupo', ebitda_brl: 500000, interest_expense_brl: 200000, period_months: 3 });
  assert.deepEqual([coverage.status, coverage.error_code, coverage.coverage_gaps], ['error', 'covenant_not_found', ['Não há covenant de cobertura de juros ativo com esse título.']]);
  assert.deepEqual((await call(VIEWER, 'GET', `economic-scenarios?organization_id=${ORG}&legal_entity_id=${ENT}&as_of=${today}`)).body.factors.covenants, ['Dívida líquida / EBITDA do grupo']);
});

proxy.close();
console.log(JSON.stringify({ suite: 'economic-investigations-api', status: 'PASS', steps: results }, null, 2));
process.exit(0);

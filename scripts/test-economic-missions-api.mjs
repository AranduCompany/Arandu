// Missão econômica supervisionada (ARA-43) de ponta a ponta na API, contra PostgreSQL real e
// PostgREST real, com JWT de usuário e RLS — o mesmo caminho do produto, sem credencial
// privilegiada. Só a série do BCB (SGS 12) é fixture sintética rotulada; contratos, saldos,
// missão, aprovação, lease, tarefa e verificação são gravados e lidos no banco.
//
// Uso: ARANDU_DATABASE_TEST_URL=postgresql://postgres:postgres@localhost:5432/postgres \
//      POSTGREST_BIN=/caminho/postgrest node scripts/test-economic-missions-api.mjs
// Sem PostgREST ou banco, imprime NOT_RUN com o motivo e sai com código 2 (não é sucesso).
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';

const base = process.env.ARANDU_DATABASE_TEST_URL || 'postgresql://postgres:postgres@localhost:5432/postgres';
const bin = process.env.POSTGREST_BIN;
const notRun = (reason) => { console.log(JSON.stringify({ suite: 'economic-missions-api', status: 'NOT_RUN', reason })); process.exit(2); };
if (!bin) notRun('POSTGREST_BIN ausente');
try { execFileSync('psql', [base, '-XAtqc', 'select 1'], { stdio: 'pipe' }); } catch { notRun('PostgreSQL indisponível'); }

const dbName = `arandu_missions_api_${crypto.randomBytes(3).toString('hex')}`;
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

const port = 30000 + crypto.randomInt(20000);
const pgrst = spawn(bin, [], { env: { ...process.env, PGRST_DB_URI: dbUrl.replace('postgres:postgres@', `authenticator:${password}@`), PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon', PGRST_JWT_SECRET: secret, PGRST_SERVER_PORT: String(port), PGRST_DB_POOL: '4' }, stdio: ['ignore', 'ignore', 'pipe'] });
children.push(pgrst);
// O cliente do produto fala com /rest/v1 (Supabase); o proxy só remove esse prefixo.
const proxy = http.createServer((req, res) => {
  const upstream = http.request({ host: '127.0.0.1', port, path: req.url.replace(/^\/rest\/v1/, ''), method: req.method, headers: req.headers }, (answer) => { res.writeHead(answer.statusCode, answer.headers); answer.pipe(res); });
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
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
for (let n = 0; n < 50; n++) {
  try { if ((await fetch(`http://127.0.0.1:${port}/`)).ok) break; } catch {}
  await new Promise((resolve) => setTimeout(resolve, 200));
}

// Fixture rotulada: CDI diário sintético constante (0,05% a.d.) para a janela pedida.
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith('https://api.bcb.gov.br/')) {
    const params = new URL(String(url)).searchParams;
    const iso = (value) => value.split('/').reverse().join('-');
    const rows = [];
    for (let d = new Date(`${iso(params.get('dataInicial'))}T00:00:00Z`); d <= new Date(`${iso(params.get('dataFinal'))}T00:00:00Z`); d = new Date(d.getTime() + 86400000)) {
      if (d.getUTCDay() % 6) rows.push({ data: d.toISOString().slice(0, 10).split('-').reverse().join('/'), valor: '0.050000' });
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
const scope = `organization_id=${ORG}&legal_entity_id=${ENT}&as_of=${today}`;
const reading = { shock_pp: '1.0000', premises: { [FACILITY]: { startDate: today, termMonths: 12, system: 'price', holidays: 'nenhum', source: 'premissa sintética de teste' } } };
const propose = (user, extra = {}) => call(user, 'POST', `economic-missions/propose?${scope}`, { ...reading, threshold_amount: '1000.00', threshold_source: 'Política de tesouraria (sintética)', ...extra });
const taskCount = () => Number(psql(`select count(*) from public.fin_tasks where related_type='economic_mission'`));
const results = [];
const step = async (name, fn) => { await fn(); results.push(name); };

let mission;
await step('sem exposição material: nenhuma missão', async () => {
  const r = await propose(ANALYST, { threshold_amount: '999999999.00' });
  assert.equal(r.body.reason, 'below_materiality', JSON.stringify(r.body)); assert.equal(r.body.created, false);
  assert.equal(psql('select count(*) from public.fin_economic_missions'), '0');
});
await step('dados insuficientes (sem premissa de cronograma): nenhuma missão', async () => {
  const r = await propose(ANALYST, { premises: {} });
  assert.equal(r.body.reason, 'insufficient_data');
});
await step('viewer não propõe; outra organização não propõe', async () => {
  assert.equal((await propose(VIEWER)).status, 403);
  assert.equal((await propose(OUTSIDER)).status, 403);
});
await step('missão criada a partir da leitura recalculada no servidor', async () => {
  const r = await propose(ANALYST, { plan: { action: { type: 'transfer_funds' } }, reading_fingerprint: 'f'.repeat(64), materiality: { material: true } });
  assert.equal(r.status, 201, JSON.stringify(r.body)); mission = r.body.mission;
  assert.equal(mission.state, 'proposed'); assert.equal(mission.plan.action.type, 'create_internal_review_task');
  assert.notEqual(mission.reading_fingerprint, 'f'.repeat(64), 'fingerprint do cliente ignorado');
  assert.equal(mission.origin.series, 'BCB SGS 12'); assert.equal(mission.as_of, today);
  assert.ok(Number(mission.plan.estimates.delta_installments) > 1000);
  const again = await propose(ANALYST);
  assert.equal(again.body.reused, true); assert.equal(again.body.mission.id, mission.id);
});
await step('isolamento: outra organização não lê nem decide', async () => {
  assert.equal((await call(OUTSIDER, 'GET', `economic-missions?organization_id=${ORG}&mission_id=${mission.id}`)).status, 403);
  assert.equal((await call(OUTSIDER, 'GET', `economic-missions?organization_id=${OTHER_ORG}&mission_id=${mission.id}`)).status, 404);
  assert.equal((await call(OUTSIDER, 'POST', 'economic-missions/decide', { organization_id: OTHER_ORG, mission_id: mission.id, version: 1, plan_hash: mission.plan_hash, decision: 'approve' })).status, 404);
});
await step('sem autorização: analista não aprova; proponente não aprova', async () => {
  const decide = (user) => call(user, 'POST', 'economic-missions/decide', { organization_id: ORG, mission_id: mission.id, version: mission.version, plan_hash: mission.plan_hash, decision: 'approve' });
  assert.equal((await decide(ANALYST)).status, 403);
  assert.equal((await call(MANAGER, 'POST', 'economic-missions/decide', { organization_id: ORG, mission_id: mission.id, version: mission.version, plan_hash: 'a'.repeat(64), decision: 'approve' })).body.code, 'mission_version_conflict');
});
await step('execução sem aprovação é recusada', async () => {
  assert.equal((await call(MANAGER, 'POST', 'economic-missions/execute', { organization_id: ORG, mission_id: mission.id })).body.code, 'mission_not_executable');
});
await step('aprovação válida da versão exata', async () => {
  const r = await call(MANAGER, 'POST', 'economic-missions/decide', { organization_id: ORG, mission_id: mission.id, version: mission.version, plan_hash: mission.plan_hash, decision: 'approve', note: 'Revisar esta semana' });
  assert.equal(r.status, 200); assert.equal(r.body.mission.state, 'approved'); assert.equal(r.body.mission.decided_by, MANAGER);
  const replay = await call(ADMIN, 'POST', 'economic-missions/decide', { organization_id: ORG, mission_id: mission.id, version: mission.version, plan_hash: mission.plan_hash, decision: 'approve' });
  assert.equal(replay.status, 409, 'replay da aprovação');
  mission = r.body.mission;
});
await step('analista não executa', async () => {
  assert.equal((await call(ANALYST, 'POST', 'economic-missions/execute', { organization_id: ORG, mission_id: mission.id })).status, 403);
});
await step('execução autorizada cria e verifica a tarefa; encerramento auditável', async () => {
  const r = await call(MANAGER, 'POST', 'economic-missions/execute', { organization_id: ORG, mission_id: mission.id });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.mission.state, 'completed');
  assert.equal(r.body.task.related_id, mission.id); assert.equal(r.body.mission.evidence.task_id, r.body.task.id);
  assert.equal(taskCount(), 1);
  const listed = await call(ANALYST, 'GET', `tasks?organization_id=${ORG}&task_id=${r.body.task.id}`);
  assert.equal(listed.body.rows[0].id, r.body.task.id, 'tarefa visível no fluxo de tarefas existente');
  const detail = await call(VIEWER, 'GET', `economic-missions?organization_id=${ORG}&mission_id=${mission.id}`);
  assert.deepEqual(detail.body.events.map((e) => e.event_type), ['mission_proposed', 'mission_approved', 'mission_execution_claimed', 'mission_effect_recorded', 'mission_completed']);
  assert.equal(detail.body.task.id, r.body.task.id);
});
await step('execução duplicada não duplica o efeito', async () => {
  assert.equal((await call(MANAGER, 'POST', 'economic-missions/execute', { organization_id: ORG, mission_id: mission.id })).body.code, 'mission_not_executable');
  assert.equal(taskCount(), 1);
});

const approveNew = async (extra = {}) => {
  const p = await propose(ANALYST, extra);
  assert.equal(p.status, 201, JSON.stringify(p.body));
  const d = await call(MANAGER, 'POST', 'economic-missions/decide', { organization_id: ORG, mission_id: p.body.mission.id, version: p.body.mission.version, plan_hash: p.body.mission.plan_hash, decision: 'approve' });
  return d.body.mission;
};
await step('alteração econômica material após a aprovação bloqueia sem efeito', async () => {
  const m = await approveNew({ shock_pp: '2.0000' });
  psql(`insert into public.fin_facility_balances(organization_id,facility_id,as_of,source,recorded_by,outstanding_amount,recorded_at) values ('${ORG}','${FACILITY}','2026-10-31','statement','${ADMIN}',4000000.00,now())`);
  const r = await call(MANAGER, 'POST', 'economic-missions/execute', { organization_id: ORG, mission_id: m.id });
  assert.equal(r.status, 409); assert.equal(r.body.reason, 'economic_context_changed'); assert.equal(r.body.mission.state, 'blocked');
  assert.equal(taskCount(), 1);
});
await step('revogação antes da execução', async () => {
  const m = await approveNew({ shock_pp: '2.5000' });
  assert.equal((await call(ANALYST, 'POST', 'economic-missions/cancel', { organization_id: ORG, mission_id: m.id, version: m.version })).status, 403);
  const r = await call(ADMIN, 'POST', 'economic-missions/cancel', { organization_id: ORG, mission_id: m.id, version: m.version, reason: 'Prioridade mudou' });
  assert.equal(r.body.mission.state, 'cancelled'); assert.equal(r.body.mission.closed_reason, 'approval_revoked');
  assert.equal((await call(MANAGER, 'POST', 'economic-missions/execute', { organization_id: ORG, mission_id: m.id })).body.code, 'mission_not_executable');
});
await step('aprovação expirada não executa', async () => {
  const m = await approveNew({ shock_pp: '3.0000' });
  psql(`update public.fin_economic_missions set approval_expires_at = now() - interval '1 second' where id='${m.id}'`);
  const r = await call(MANAGER, 'POST', 'economic-missions/execute', { organization_id: ORG, mission_id: m.id });
  assert.equal(r.body.reason, 'approval_expired'); assert.equal(r.body.mission.state, 'expired'); assert.equal(taskCount(), 1);
});
await step('falha após o efeito e antes da confirmação: reconciliação sem duplicar', async () => {
  const m = await approveNew({ shock_pp: '3.5000' });
  // Executor A reivindica e cria a tarefa pelo PostgREST, e "morre" antes de verificar.
  const rpc = async (name, body) => (await realFetch(`${process.env.SUPABASE_URL}/rest/v1/rpc/${name}`, { method: 'POST', headers: { apikey: process.env.SUPABASE_ANON_KEY, Authorization: `Bearer ${jwt(MANAGER)}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  const fingerprint = m.reading_fingerprint;
  const claim = await rpc('fin_economic_mission_claim', { p_mission: m.id, p_fingerprint: fingerprint, p_lease_seconds: 60 });
  assert.equal(claim.ok, true, JSON.stringify(claim));
  const effect = await rpc('fin_economic_mission_perform', { p_mission: m.id, p_fence: claim.fence, p_token: claim.lease_token });
  assert.equal(taskCount(), 2);
  // Executor B enquanto a lease vale: recusado.
  assert.equal((await call(ADMIN, 'POST', 'economic-missions/execute', { organization_id: ORG, mission_id: m.id })).body.reason, 'lease_held');
  psql(`update public.fin_economic_missions set lease_expires_at = now() - interval '1 second' where id='${m.id}'`);
  const r = await call(ADMIN, 'POST', 'economic-missions/execute', { organization_id: ORG, mission_id: m.id });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.reconciled, true); assert.equal(r.body.mission.state, 'completed');
  assert.equal(r.body.task.id, effect.task_id); assert.equal(r.body.mission.evidence.fence, claim.fence + 1);
  assert.equal(taskCount(), 2, 'nenhuma tarefa duplicada');
  // O executor antigo, com fence antigo, não consegue mais agir.
  const stale = await rpc('fin_economic_mission_verify', { p_mission: m.id, p_fence: claim.fence, p_token: claim.lease_token });
  assert.match(stale.message, /mission lease invalid/);
});
await step('rejeição encerra sem execução', async () => {
  const p = await propose(ANALYST, { shock_pp: '4.0000' });
  const r = await call(MANAGER, 'POST', 'economic-missions/decide', { organization_id: ORG, mission_id: p.body.mission.id, version: p.body.mission.version, plan_hash: p.body.mission.plan_hash, decision: 'reject', note: 'Sem prioridade' });
  assert.equal(r.body.mission.state, 'rejected');
});
await step('segregação: quem propôs não aprova, mesmo com papel de aprovador', async () => {
  const p = await propose(MANAGER, { shock_pp: '4.5000' });
  const own = await call(MANAGER, 'POST', 'economic-missions/decide', { organization_id: ORG, mission_id: p.body.mission.id, version: p.body.mission.version, plan_hash: p.body.mission.plan_hash, decision: 'approve' });
  assert.equal(own.status, 403); assert.equal(own.body.code, 'mission_segregation');
  const cancel = await call(MANAGER, 'POST', 'economic-missions/cancel', { organization_id: ORG, mission_id: p.body.mission.id, version: p.body.mission.version });
  assert.equal(cancel.body.mission.closed_reason, 'cancelled_by_user');
});
await step('lista por entidade sob RLS', async () => {
  const r = await call(VIEWER, 'GET', `economic-missions?organization_id=${ORG}&legal_entity_id=${ENT}`);
  assert.equal(r.body.rows.length, Number(psql('select count(*) from public.fin_economic_missions')));
  const outsider = await call(OUTSIDER, 'GET', `economic-missions?organization_id=${OTHER_ORG}&legal_entity_id=${ENT}`);
  assert.equal(outsider.body.rows.length, 0);
});

proxy.close();
console.log(JSON.stringify({ suite: 'economic-missions-api', status: 'PASS', steps: results }, null, 2));
process.exit(0);

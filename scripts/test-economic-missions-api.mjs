// Missão econômica supervisionada (ARA-43) de ponta a ponta na API, contra PostgreSQL real e
// PostgREST real, com JWT de usuário e RLS — o mesmo caminho do produto. A única credencial
// privilegiada é a do servidor para gravar a atestação da leitura recalculada (service_role),
// e a suíte prova que um usuário autenticado chamando o PostgREST direto não a contorna. Só a série do BCB (SGS 12) é fixture sintética rotulada; contratos, saldos,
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
import { freeLoopbackPort, LOOPBACK } from './free-port.mjs';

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
// capPayments simula o corte que as páginas não resolvem: o PostgREST real devolve só a primeira linha, informa o total em
// Content-Range e recusa as páginas seguintes.
let capPayments = false;
const proxy = http.createServer((req, res) => {
  const capped = capPayments && req.method === 'GET' && req.url.includes('/fin_facility_payments?');
  const upstream = http.request({ host: '127.0.0.1', port, path: req.url.replace(/^\/rest\/v1/, ''), method: req.method, headers: capped ? { ...req.headers, 'range-unit': 'items', range: '0-0' } : req.headers }, (answer) => { res.writeHead(answer.statusCode, answer.headers); answer.pipe(res); });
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

// Fixture rotulada: CDI diário sintético constante (0,05% a.d.) para a janela pedida. No formato real do SGS (ARA-54), o DI
// do dia corrente ainda não foi publicado quando a leitura acontece: a série termina no último dia útil anterior.
const realFetch = globalThis.fetch;
// Gancho de teste: permite simular mudança da fonte ou da investigação entre duas leituras do mesmo pedido.
let bcbHook = null; let bcbCalls = 0;
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith('https://api.bcb.gov.br/')) {
    bcbCalls += 1;
    const forced = bcbHook ? await bcbHook(bcbCalls) : null;
    const params = new URL(String(url)).searchParams;
    const iso = (value) => value.split('/').reverse().join('-');
    const rows = [];
    for (let d = new Date(`${iso(params.get('dataInicial'))}T00:00:00Z`); d <= new Date(`${iso(params.get('dataFinal'))}T00:00:00Z`); d = new Date(d.getTime() + 86400000)) {
      if (d.getUTCDay() % 6 && d.toISOString().slice(0, 10) < new Date().toISOString().slice(0, 10)) rows.push({ data: d.toISOString().slice(0, 10).split('-').reverse().join('/'), valor: forced ?? '0.050000' });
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
const reading = { shock_pp: '1.0000', premises: { [FACILITY]: { startDate, termMonths: 12, system: 'price', holidays: 'nenhum', source: 'premissa sintética de teste' } } };
const propose = (user, extra = {}) => call(user, 'POST', `economic-missions/propose?${scope}`, { ...reading, threshold_amount: '1000.00', threshold_source: 'Política de tesouraria (sintética)', ...extra });
const taskCount = () => Number(psql(`select count(*) from public.fin_tasks where related_type='economic_mission'`));
const results = [];
// PostgREST direto, como um usuário autenticado (ou o servidor) faria sem passar pela API.
const direct = async (token, path, { method = 'POST', body } = {}) => {
  const r = await realFetch(`${process.env.SUPABASE_URL}/rest/v1/${path}`, { method, headers: { apikey: process.env.SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
};
const asUser = (user, name, body) => direct(jwt(user), `rpc/${name}`, { body });
const asServer = async (name, body) => { const r = await direct(process.env.SUPABASE_SERVICE_ROLE_KEY, `rpc/${name}`, { body }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
const attestExec = (actor, m, fingerprint = m.reading_fingerprint) => asServer('fin_economic_mission_attest_execution', { p_actor: actor, p_mission: m.id, p_mission_version: m.version, p_plan_hash: m.approved_plan_hash, p_fingerprint: fingerprint });
const refused = (r, pattern) => { assert.ok(r.status >= 400, JSON.stringify(r)); assert.match(String(r.body?.message || ''), pattern); };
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
  assert.equal(mission.origin.attestation.by, 'server'); assert.equal(mission.origin.attestation.reading_fingerprint, mission.reading_fingerprint);
  assert.match(mission.origin.provenance.trigger, /manual/);
  assert.ok(Number(mission.plan.estimates.delta_installments) > 1000);
  // ARA-54: com o DI do dia ainda não publicado, a janela termina no último dia útil conhecido e a missão declara a defasagem.
  const todayWeekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const lagWindow = mission.plan.facts.baseline_window;
  assert.equal(lagWindow.lag_business_days, todayWeekday % 6 ? 1 : 0, JSON.stringify(lagWindow));
  assert.ok(lagWindow.to < today, 'a janela do CDI termina antes do dia da leitura: o DI de hoje não existia no corte');
  assert.equal(lagWindow.business_days, 21);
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
  assert.equal(detail.body.task.status, 'open');
  psql(`update public.fin_tasks set status='done' where id='${r.body.task.id}'`);
  const afterWork = await call(VIEWER, 'GET', `economic-missions?organization_id=${ORG}&mission_id=${mission.id}`);
  assert.equal(afterWork.body.task.status, 'done', 'detalhe acompanha o estado atual da tarefa');
  assert.equal(afterWork.body.mission.state, 'completed', 'o encerramento da missão continua distinto da tarefa');
  const note = { organization_id: ORG, object_type: 'task', object_id: r.body.task.id, visibility: 'internal',
    body: 'Revisão registrada; evidência: ata interna sintética 42.', mention_ids: [], client_id: crypto.randomUUID() };
  const saved = await call(ANALYST, 'POST', 'comments', note);
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  const retry = await call(ANALYST, 'POST', 'comments', note);
  assert.equal(retry.body.id, saved.body.id, 'retentativa mantém um único registro');
  const notes = await call(VIEWER, 'GET', `comments?organization_id=${ORG}&object_type=task&object_id=${r.body.task.id}`);
  assert.equal(notes.body.rows.filter(row => row.id === saved.body.id).length, 1);
  assert.equal(notes.body.rows[0].body, note.body);
  const outsider = await call(OUTSIDER, 'POST', 'comments', { ...note, client_id: crypto.randomUUID(), organization_id: OTHER_ORG });
  assert.ok(outsider.status >= 400, 'outra organização não registra na tarefa');
  const reader = await call(VIEWER, 'POST', 'comments', { ...note, client_id: crypto.randomUUID() });
  assert.ok(reader.status >= 400, 'leitor não registra na tarefa');
});
await step('resultado da missão: cinco conceitos distintos; observado só com pagamentos comparáveis', async () => {
  const first = await call(VIEWER, 'GET', `economic-missions?organization_id=${ORG}&mission_id=${mission.id}`);
  const o1 = first.body.outcome;
  assert.equal(o1.operational.done, true); assert.equal(o1.task.done, true, 'tarefa concluída no passo anterior');
  assert.equal(o1.declared.count, 1);
  assert.equal(o1.observed.status, 'not_measured', 'aprovação recente: período posterior curto');
  assert.equal(o1.attribution.status, 'not_established');
  // Aprovação recuada 60 dias (triggers desligados só nesta sessão do psql) e pagamentos realizados registrados.
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const payment = (paidOn, interest, extra = '') => `('${ORG}','${ENT}','${FACILITY}','${paidOn.slice(0, 8)}01','${paidOn}','BRL',${interest},'bank_statement','extrato sintético','comprovante sintético','${ADMIN}','dk-${crypto.randomUUID()}'${extra})`;
  psql(`set session_replication_role = replica; update public.fin_economic_missions set decided_at = now() - interval '60 days', closed_at = now() - interval '60 days' + interval '1 hour' where id='${mission.id}';`);
  psql(`insert into public.fin_facility_payments(organization_id,legal_entity_id,facility_id,competence,paid_on,currency,interest_amount,source_type,source_reference,evidence_reference,recorded_by,dedupe_key) values ${[payment(day(-100), '21000.00'), payment(day(-30), '19500.00')].join(',')}`);
  const partial = (await call(VIEWER, 'GET', `economic-missions?organization_id=${ORG}&mission_id=${mission.id}`)).body.outcome;
  assert.equal(partial.observed.status, 'measured', JSON.stringify(partial.observed));
  assert.equal(partial.observed.before.interest, '21000.00'); assert.equal(partial.observed.after.interest, '19500.00'); assert.equal(partial.observed.delta, '-1500.00');
  assert.equal(partial.observed.unverified, 2, 'pagamentos sem verificação são declarados, não escondidos');
  assert.equal(partial.attribution.status, 'not_established', 'redução observada não é atribuída à missão');
  // Com o prazo completo, a missão volta à fila como comparação possível: nada fica devido e nada é gravado nela.
  const queue = (await call(VIEWER, 'GET', `economic-missions?organization_id=${ORG}&queue=operations`)).body;
  const ready = queue.groups.comparable.filter((item) => item.mission_id === mission.id);
  assert.deepEqual([ready.length, ready[0]?.reason, ready[0]?.since], [1, 'comparison_ready', day(0)], JSON.stringify(queue.groups.comparable));
  assert.ok(queue.groups.reevaluate.every((item) => item.mission_id !== mission.id));
  assert.ok(((await call(OUTSIDER, 'GET', `economic-missions?organization_id=${OTHER_ORG}&queue=operations`)).body.groups?.comparable ?? []).every((item) => item.mission_id !== mission.id));
  // Servidor corta a resposta abaixo do limite pedido: a linha extra nunca chega, mas o total do Content-Range denuncia o corte.
  capPayments = true;
  const capped = (await call(VIEWER, 'GET', `economic-missions?organization_id=${ORG}&mission_id=${mission.id}`)).body.outcome;
  capPayments = false;
  assert.equal(capped.observed.status, 'not_measured', JSON.stringify(capped.observed)); assert.match(capped.observed.reasons.join(' '), /incompleta/);
  assert.equal(capped.observed.delta, undefined);
  // Pagamento só de principal, sem juros informado: lacuna, não zero.
  psql(`insert into public.fin_facility_payments(organization_id,legal_entity_id,facility_id,competence,paid_on,currency,interest_amount,principal_amount,source_type,source_reference,evidence_reference,recorded_by,dedupe_key) values ('${ORG}','${ENT}','${FACILITY}','${day(-20).slice(0, 8)}01','${day(-20)}','BRL',null,1000.00,'bank_statement','extrato sintético','comprovante sintético','${ADMIN}','dk-${crypto.randomUUID()}')`);
  const gap = (await call(VIEWER, 'GET', `economic-missions?organization_id=${ORG}&mission_id=${mission.id}`)).body.outcome;
  assert.equal(gap.observed.status, 'not_measured', 'juros ausente é lacuna, não zero'); assert.match(gap.observed.reasons.join(' '), /sem valor de juros/);
  assert.equal((await call(OUTSIDER, 'GET', `economic-missions?organization_id=${OTHER_ORG}&mission_id=${mission.id}`)).status, 404, 'resultado não vaza para outra organização');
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
  const claim = await rpc('fin_economic_mission_claim', { p_mission: m.id, p_attestation: await attestExec(MANAGER, m), p_lease_seconds: 60 });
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
await step('P0: usuário autenticado não atesta, não lê nem grava atestação pelo PostgREST', async () => {
  const forged = { p_actor: ANALYST, p_org: ORG, p_entity: ENT, p_as_of: today, p_fingerprint: 'f'.repeat(64), p_inputs: {}, p_origin: { forged: true },
    p_plan: { ...mission.plan, estimates: { delta_installments: '99999999.00' }, action: { ...mission.plan.action, task_title: 'Plano fabricado' } } };
  for (const user of [ANALYST, MANAGER, ADMIN]) {
    refused(await asUser(user, 'fin_economic_mission_attest_reading', forged), /permission denied/);
    refused(await asUser(user, 'fin_economic_mission_attest_execution', { p_actor: user, p_mission: mission.id, p_mission_version: 1, p_plan_hash: 'a'.repeat(64), p_fingerprint: 'a'.repeat(64) }), /permission denied/);
  }
  refused(await direct(jwt(ADMIN), 'fin_economic_mission_attestations?select=id', { method: 'GET' }), /permission denied/);
  refused(await direct(jwt(ANALYST), 'fin_economic_mission_attestations', { body: { organization_id: ORG, legal_entity_id: ENT, purpose: 'propose', actor_id: ANALYST, as_of: today, reading_fingerprint: 'f'.repeat(64), plan: forged.p_plan, plan_hash: 'f'.repeat(64), expires_at: new Date(Date.now() + 60000).toISOString() } }), /permission denied/);
  refused(await direct(jwt(ADMIN), 'fin_economic_missions', { body: { organization_id: ORG } }), /permission denied/);
  refused(await asUser(ANALYST, 'fin_economic_mission_propose', { p_attestation: crypto.randomUUID() }), /mission attestation invalid/);
  // A assinatura antiga, com plano e leitura do cliente, não existe mais.
  const legacy = await asUser(ANALYST, 'fin_economic_mission_propose', { p_org: ORG, p_entity: ENT, p_as_of: today, p_fingerprint: 'f'.repeat(64), p_inputs: {}, p_origin: {}, p_plan: forged.p_plan });
  assert.ok(legacy.status >= 400);
  assert.equal(psql(`select count(*) from public.fin_economic_missions where plan#>>'{action,task_title}'='Plano fabricado'`), '0');
});
await step('P0: evidência alheia, antiga ou reutilizada é recusada; a legítima vale uma vez', async () => {
  // Atestação feita para o analista, mas consumida por outro usuário.
  const forAnalyst = await asServer('fin_economic_mission_attest_reading', { p_actor: ANALYST, p_org: ORG, p_entity: ENT, p_as_of: today, p_fingerprint: 'e'.repeat(64), p_inputs: {}, p_origin: {}, p_plan: mission.plan });
  refused(await asUser(MANAGER, 'fin_economic_mission_propose', { p_attestation: forAnalyst }), /mission attestation invalid/);
  // Atestação de outra organização/entidade: o analista não tem papel lá.
  const otherOrg = await asServer('fin_economic_mission_attest_reading', { p_actor: ANALYST, p_org: OTHER_ORG, p_entity: OTHER_ENT, p_as_of: today, p_fingerprint: 'e'.repeat(64), p_inputs: {}, p_origin: {}, p_plan: mission.plan });
  refused(await asUser(ANALYST, 'fin_economic_mission_propose', { p_attestation: otherOrg }), /forbidden/);
  // Entidade de outra organização dentro de uma atestação da organização: recusada já na gravação.
  const crossed = await direct(process.env.SUPABASE_SERVICE_ROLE_KEY, 'rpc/fin_economic_mission_attest_reading', { body: { p_actor: ANALYST, p_org: ORG, p_entity: OTHER_ENT, p_as_of: today, p_fingerprint: 'e'.repeat(64), p_inputs: {}, p_origin: {}, p_plan: mission.plan } });
  refused(crossed, /invalid legal entity/);
  // A evidência que originou a missão concluída não serve para nada de novo.
  refused(await asUser(ANALYST, 'fin_economic_mission_propose', { p_attestation: mission.origin.attestation.id }), /mission attestation invalid/);
  // Vencida.
  const expired = await asServer('fin_economic_mission_attest_reading', { p_actor: ANALYST, p_org: ORG, p_entity: ENT, p_as_of: today, p_fingerprint: 'e'.repeat(64), p_inputs: {}, p_origin: {}, p_plan: mission.plan });
  psql(`update public.fin_economic_mission_attestations set created_at = now() - interval '3 minutes', expires_at = now() - interval '1 minute' where id='${expired}'`);
  refused(await asUser(ANALYST, 'fin_economic_mission_propose', { p_attestation: expired }), /mission attestation invalid/);
});
await step('P0: chamada direta ao claim não contorna a revalidação econômica', async () => {
  const m = await approveNew({ shock_pp: '5.0000' });
  const other = (await call(MANAGER, 'GET', `economic-missions?organization_id=${ORG}&mission_id=${mission.id}`)).body.mission;
  refused(await asUser(MANAGER, 'fin_economic_mission_claim', { p_mission: m.id, p_attestation: null }), /mission attestation invalid/);
  refused(await asUser(MANAGER, 'fin_economic_mission_claim', { p_mission: m.id, p_attestation: crypto.randomUUID() }), /mission attestation invalid/);
  // A assinatura antiga, com fingerprint copiado da missão, não existe mais.
  assert.ok((await asUser(MANAGER, 'fin_economic_mission_claim', { p_mission: m.id, p_fingerprint: m.reading_fingerprint })).status >= 400);
  // Evidência de outra missão, de versão anterior, de outro usuário e de proposta.
  refused(await asUser(MANAGER, 'fin_economic_mission_claim', { p_mission: m.id, p_attestation: await attestExec(MANAGER, { ...other, approved_plan_hash: m.approved_plan_hash, version: m.version }) }), /mission attestation invalid/);
  refused(await asUser(MANAGER, 'fin_economic_mission_claim', { p_mission: m.id, p_attestation: await attestExec(MANAGER, { ...m, version: m.version - 1 }) }), /mission attestation invalid/);
  refused(await asUser(ADMIN, 'fin_economic_mission_claim', { p_mission: m.id, p_attestation: await attestExec(MANAGER, m) }), /mission attestation invalid/);
  refused(await asUser(MANAGER, 'fin_economic_mission_claim', { p_mission: m.id, p_attestation: m.origin.attestation.id }), /mission attestation invalid/);
  assert.equal(psql(`select state from public.fin_economic_missions where id='${m.id}'`), 'approved', 'evidência recusada não muda nada');
  // A legítima vale uma vez; replay da mesma evidência é recusado.
  const ok = await attestExec(MANAGER, m);
  const claim = await asUser(MANAGER, 'fin_economic_mission_claim', { p_mission: m.id, p_attestation: ok, p_lease_seconds: 60 });
  assert.equal(claim.body.ok, true, JSON.stringify(claim.body));
  psql(`update public.fin_economic_missions set lease_expires_at = now() - interval '1 second' where id='${m.id}'`);
  refused(await asUser(MANAGER, 'fin_economic_mission_claim', { p_mission: m.id, p_attestation: ok }), /mission attestation invalid/);
  // Revogação concorrente com a execução reivindicada: recusada, sem efeito; a API conclui depois.
  const revoke = await call(ADMIN, 'POST', 'economic-missions/cancel', { organization_id: ORG, mission_id: m.id, version: Number(psql(`select version from public.fin_economic_missions where id='${m.id}'`)) });
  assert.equal(revoke.status, 409); assert.equal(revoke.body.code, 'mission_in_execution');
  const done = await call(MANAGER, 'POST', 'economic-missions/execute', { organization_id: ORG, mission_id: m.id });
  assert.equal(done.status, 200, JSON.stringify(done.body)); assert.equal(done.body.mission.state, 'completed');
  assert.ok(done.body.mission.evidence.execution_attestation);
  assert.equal(psql(`select count(*) from public.fin_tasks where related_id='${m.id}'`), '1');
});
await step('P1: aprovação vencida entre claim e perform não cria efeito', async () => {
  const m = await approveNew({ shock_pp: '5.5000' });
  const before = taskCount();
  const claim = await asUser(MANAGER, 'fin_economic_mission_claim', { p_mission: m.id, p_attestation: await attestExec(MANAGER, m), p_lease_seconds: 600 });
  assert.equal(claim.body.ok, true);
  psql(`update public.fin_economic_missions set approval_expires_at = now() - interval '1 second' where id='${m.id}'`);
  const effect = await asUser(MANAGER, 'fin_economic_mission_perform', { p_mission: m.id, p_fence: claim.body.fence, p_token: claim.body.lease_token });
  assert.equal(effect.body.ok, false); assert.equal(effect.body.reason, 'approval_expired');
  assert.equal(psql(`select state||':'||closed_reason from public.fin_economic_missions where id='${m.id}'`), 'expired:approval_expired_before_effect');
  assert.equal(taskCount(), before, 'nenhuma tarefa');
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

// ------------------------------------------------------------------ motor (Frente A)
// Evento material do monitor DI → proposta do sistema → central de decisões → aprovação humana →
// execução sem atestação → tarefa verificada. Entidade própria, para não substituir missões acima.
const ENT2 = id(9203), CONTRACT2 = id(9402), FACILITY2 = id(9502);
const { drainMissionIntake } = await import('../lib/finance/economic-mission-intake.mjs');
const { runJob } = await import('../lib/api/domains/finance-jobs.mjs');
const { adminSupabaseRpc } = await import('../lib/supabase.mjs');
const drain = () => runJob('economic_missions', (c, l) => drainMissionIntake(c, l), { rpc: adminSupabaseRpc, requestId: `engine-${crypto.randomUUID()}`, now: () => new Date(), timeoutMs: 8000 });
let engineMission, enginePolicy, engineAuthz;
// O que a Central mostra do evento material (ARA-55): leitura real do resumo, sob o JWT de quem consulta.
const briefingEvents = async (user, entity = ENT2) => {
  const r = await call(user, 'GET', `economic-agent/briefing?organization_id=${ORG}&legal_entity_id=${entity}&as_of=${today}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.material_events;
};
const eventIdOf = (capture) => psql(`select id from public.fin_events where event_type='di_material' and metadata->>'capture'='${capture}'`);
const engineCapture = (day) => { const h = crypto.randomBytes(32).toString('hex'); psql(`insert into public.fin_di_captures(requested_from,requested_through,collected_at,origin_url,rows,content_hash) values ('${day}','${day}',clock_timestamp(),'synthetic','[{"data":"01/10/2026","valor":"0.05"}]','${h}')`); return h; };
let engineDay = 1;
// Grava um evento material como o monitor grava (lease do sgs_12, encerrada em seguida).
async function recordMaterial(overrides = {}) {
  const before = engineCapture(`2026-10-${String(engineDay++).padStart(2, '0')}`);
  const after = engineCapture(`2026-10-${String(engineDay++).padStart(2, '0')}`);
  const lease = await asServer('fin_job_begin', { p_job: 'sgs_12', p_request_id: `api-engine-${engineDay}`, p_started_at: new Date().toISOString(), p_lease_seconds: 60 });
  assert.ok(lease?.run_id, `lease sgs_12: ${JSON.stringify(lease)}`);
  const collected = psql(`select to_json(collected_at)#>>'{}' from public.fin_di_captures where content_hash='${after}'`);
  const evidence = { status: 'material', method: 'di-monitor-v1', collected_at: collected, before: { hash: before, annual_pct: '10.40' }, after: { hash: after, annual_pct: '11.15' }, gaps: [],
    exposures: [{ facility_id: FACILITY2, contract_id: CONTRACT2, contract_version: '1', name: 'CCB CDI monitorada', outstanding: '2500000.00', horizon_months: 12, delta_cents: '1250000', ...overrides }] };
  assert.equal(await asServer('fin_di_monitor_record', { p_run: lease.run_id, p_lease: lease.lease_token, p_policy: enginePolicy, p_capture: after, p_evidence: evidence }), true);
  await asServer('fin_job_finish', { p_run: lease.run_id, p_lease: lease.lease_token, p_status: 'succeeded', p_processed: 1, p_failed: 0, p_error_code: null });
  return after;
}
await step('motor: usuário autenticado não processa a fila nem grava admissão', async () => {
  refused(await asUser(ADMIN, 'fin_economic_mission_intake_next', { p_run: id(1), p_lease: id(2) }), /permission denied/i);
  const write = await direct(jwt(ADMIN), 'fin_economic_mission_intake', { body: { event_id: id(3), organization_id: ORG, legal_entity_id: ENT, outcome: 'proposed' } });
  assert.ok(write.status >= 400, JSON.stringify(write));
});
await step('motor: evento material vira exatamente uma proposta do sistema', async () => {
  psql(`insert into public.fin_legal_entities(id,organization_id,legal_name,created_by) values ('${ENT2}','${ORG}','Entidade Monitorada','${ADMIN}');
insert into public.fin_contracts(id,organization_id,provider_id,product,starts_on,ends_on,owner_id,legal_entity_id,origin) values ('${CONTRACT2}','${ORG}','${PROVIDER}','credit','2026-01-01','2028-01-01','${ADMIN}','${ENT2}','imported');
insert into public.fin_contract_versions(contract_id,organization_id,version,effective_from,source,terms,recorded_by,recorded_at) values ('${CONTRACT2}','${ORG}',1,'2026-01-01','registration','${JSON.stringify(terms)}','${ADMIN}','2026-01-02T10:00:00Z');
insert into public.fin_facilities(id,organization_id,provider_id,kind,name,created_by,legal_entity_id,contract_id,currency,indexer,spread_pct_year,status,created_at,principal_amount) values ('${FACILITY2}','${ORG}','${PROVIDER}','term_loan','CCB CDI monitorada','${ADMIN}','${ENT2}','${CONTRACT2}','BRL','cdi',2,'active','2026-01-01T00:00:00Z',3000000.00);
insert into public.fin_facility_balances(organization_id,facility_id,as_of,source,recorded_by,outstanding_amount,recorded_at) values ('${ORG}','${FACILITY2}','2026-09-30','statement','${ADMIN}',2500000.00,'2026-10-01T09:00:00Z');`);
  const policy = await asUser(ADMIN, 'fin_di_policy', { p_org: ORG, p_entity: ENT2, p_enabled: true, p_cents: 100000, p_calendar: 'nenhum', p_expected: null });
  assert.equal(policy.status, 200, JSON.stringify(policy));
  enginePolicy = policy.body;
  // Monitoramento autorizado, propostas não: o evento material é registrado e nenhuma missão nasce.
  const first = await recordMaterial();
  let run = await drain();
  assert.equal(run.status, 'succeeded', JSON.stringify(run));
  assert.equal(run.outcomes.skipped_not_authorized, 1, JSON.stringify(run));
  assert.equal(psql(`select count(*) from public.fin_economic_missions where legal_entity_id='${ENT2}'`), '0', 'monitorar não autoriza propor');
  const status = await call(ADMIN, 'GET', `economic-missions?organization_id=${ORG}&legal_entity_id=${ENT2}&authorization=proposals`);
  assert.equal(status.status, 200);
  assert.equal(status.body.authorization.enabled, false, 'desligada por padrão');
  // Só administrador do grupo autoriza, com o próprio JWT; versão obsoleta é recusada.
  for (const user of [MANAGER, ANALYST, VIEWER]) {
    const denied = await call(user, 'POST', 'economic-missions/autopropose', { organization_id: ORG, legal_entity_id: ENT2, enabled: true, expected: null });
    assert.ok(denied.status >= 400, `${user} não autoriza propostas`);
  }
  const outsider = await call(OUTSIDER, 'POST', 'economic-missions/autopropose', { organization_id: ORG, legal_entity_id: ENT2, enabled: true, expected: null });
  assert.ok(outsider.status >= 400, 'outra organização não autoriza');
  const granted = await call(ADMIN, 'POST', 'economic-missions/autopropose', { organization_id: ORG, legal_entity_id: ENT2, enabled: true, expected: null });
  assert.equal(granted.status, 200, JSON.stringify(granted.body));
  assert.equal(granted.body.authorization.enabled, true);
  assert.equal(granted.body.authorization.authorized_by, ADMIN);
  engineAuthz = granted.body.authorization.id;
  const stale = await call(ADMIN, 'POST', 'economic-missions/autopropose', { organization_id: ORG, legal_entity_id: ENT2, enabled: true, expected: null });
  assert.equal(stale.status, 409, 'versão obsoleta');
  // Sem retroatividade: o evento anterior à autorização não é reprocessado.
  assert.equal((await drain()).processed, 0);
  assert.equal(psql(`select outcome from public.fin_economic_mission_intake where event_id=(select id from public.fin_events where metadata->>'capture'='${first}' and event_type='di_material')`), 'skipped_not_authorized');
  // A Central diz o que o motor fez: sem autorização o evento fica sem proposta, e isso nunca é apresentado como "sem risco".
  const firstEvent = eventIdOf(first);
  const skipped = (await briefingEvents(VIEWER)).find((e) => e.id === firstEvent);
  assert.equal(skipped.disposition.status, 'recorded');
  assert.equal(skipped.disposition.outcome, 'skipped_not_authorized');
  assert.equal(skipped.disposition.mission, null, 'sem proposta, nenhuma missão ligada');
  assert.match(skipped.disposition.text, /não significa sem risco/i);
  assert.equal((await call(OUTSIDER, 'GET', `economic-agent/briefing?organization_id=${ORG}&legal_entity_id=${ENT2}&as_of=${today}`)).status >= 400, true, 'outra organização não lê o que o motor fez');
  const second = await recordMaterial();
  run = await drain();
  assert.equal(run.status, 'succeeded', JSON.stringify(run));
  assert.equal(run.outcomes.proposed, 1);
  const rows = JSON.parse(psql(`select json_agg(m) from public.fin_economic_missions m where legal_entity_id='${ENT2}'`));
  assert.equal(rows.length, 1);
  engineMission = rows[0];
  // O evento que gerou a proposta mostra a missão ligada (relação gravada) e o estado dela; o anterior segue sem proposta.
  const shown = await briefingEvents(VIEWER);
  const proposedEvent = shown.find((e) => e.id === eventIdOf(second));
  assert.equal(proposedEvent.disposition.outcome, 'proposed');
  assert.equal(proposedEvent.disposition.mission.mission_id, engineMission.id);
  assert.equal(proposedEvent.disposition.mission.legal_entity_id, ENT2);
  assert.equal(proposedEvent.disposition.mission.objective, engineMission.objective);
  assert.equal(proposedEvent.disposition.mission.state, 'proposed');
  assert.equal(proposedEvent.disposition.mission.state_label, 'Aguardando aprovação');
  assert.equal(shown.find((e) => e.id === firstEvent).disposition.outcome, 'skipped_not_authorized');
  assert.equal(engineMission.origin_kind, 'policy');
  assert.equal(engineMission.proposed_by, null);
  assert.equal(engineMission.policy_authorized_by, ADMIN);
  assert.equal(engineMission.proposal_authorization_id, engineAuthz);
  assert.equal(engineMission.proposal_authorized_by, ADMIN);
  assert.equal(engineMission.origin.proposal_authorization.grants, 'propose_only');
  assert.equal(engineMission.plan.estimates.delta_installments, '12500.00');
  assert.equal((await drain()).processed, 0, 'segunda drenagem não reprocessa');
});
await step('motor: central de decisões mostra a proposta só à própria organização', async () => {
  const mine = await call(VIEWER, 'GET', `economic-missions?organization_id=${ORG}&queue=decisions`);
  assert.equal(mine.status, 200);
  assert.ok(mine.body.rows.some((row) => row.id === engineMission.id && row.origin_kind === 'policy' && row.priority?.tier));
  assert.ok(mine.body.rows.every((row) => row.state === 'proposed'));
  const other = await call(OUTSIDER, 'GET', `economic-missions?organization_id=${OTHER_ORG}&queue=decisions`);
  assert.ok(!other.body.rows.some((row) => row.id === engineMission.id));
});
await step('motor: aprovação humana, execução sem atestação, tarefa verificada', async () => {
  const blocked = await call(ANALYST, 'POST', 'economic-missions/decide', { organization_id: ORG, mission_id: engineMission.id, version: engineMission.version, plan_hash: engineMission.plan_hash, decision: 'approve' });
  assert.ok(blocked.status >= 400, 'analista não aprova');
  const ok = await call(MANAGER, 'POST', 'economic-missions/decide', { organization_id: ORG, mission_id: engineMission.id, version: engineMission.version, plan_hash: engineMission.plan_hash, decision: 'approve' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const bypass = await asUser(MANAGER, 'fin_economic_mission_claim', { p_mission: engineMission.id, p_attestation: id(77), p_lease_seconds: 60 });
  refused(bypass, /mission attestation invalid/);
  const before = taskCount();
  const run = await call(MANAGER, 'POST', 'economic-missions/execute', { organization_id: ORG, mission_id: engineMission.id });
  assert.equal(run.status, 200, JSON.stringify(run.body));
  assert.equal(run.body.mission.state, 'completed');
  assert.equal(run.body.task.related_id, engineMission.id);
  assert.equal(taskCount(), before + 1);
});
await step('motor: evento duplicado e evidência inconsistente não criam missão', async () => {
  const ev = psql(`select id from public.fin_events where event_type='di_material' and legal_entity_id='${ENT2}' order by happened_at desc limit 1`);
  refused(await direct(jwt(ADMIN), 'fin_events', { body: { organization_id: ORG, entity_type: 'legal_entity', entity_id: ENT2, event_type: 'di_material', metadata: {} } }), /permission denied|row-level|violates/i);
  assert.equal((await drain()).processed, 0, 'evento já admitido não é reprocessado');
  assert.equal(psql(`select count(*) from public.fin_economic_mission_intake where event_id='${ev}'`), '1');
  const missions = Number(psql(`select count(*) from public.fin_economic_missions where legal_entity_id='${ENT2}'`));
  await recordMaterial({ contract_version: '9' });
  const run = await drain();
  assert.equal(run.outcomes.rejected_evidence, 1, JSON.stringify(run));
  assert.equal(Number(psql(`select count(*) from public.fin_economic_missions where legal_entity_id='${ENT2}'`)), missions);
});
await step('motor: contexto econômico obsoleto bloqueia proposta automática aprovada', async () => {
  await recordMaterial();
  assert.equal((await drain()).outcomes.proposed, 1);
  const m = JSON.parse(psql(`select row_to_json(m) from public.fin_economic_missions m where legal_entity_id='${ENT2}' and state='proposed' order by created_at desc limit 1`));
  const ok = await call(MANAGER, 'POST', 'economic-missions/decide', { organization_id: ORG, mission_id: m.id, version: m.version, plan_hash: m.plan_hash, decision: 'approve' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  psql(`insert into public.fin_facility_balances(organization_id,facility_id,as_of,source,recorded_by,outstanding_amount,recorded_at) values ('${ORG}','${FACILITY2}','2026-10-15','statement','${ADMIN}',900000.00,clock_timestamp())`);
  const before = taskCount();
  const run = await call(MANAGER, 'POST', 'economic-missions/execute', { organization_id: ORG, mission_id: m.id });
  assert.equal(run.body.ok, false, JSON.stringify(run.body));
  assert.equal(taskCount(), before, 'nada executado com contexto obsoleto');
  assert.equal(psql(`select state from public.fin_economic_missions where id='${m.id}'`), 'blocked');
});
await step('motor: revogação bloqueia propostas abertas e impede novas; trilha com o administrador', async () => {
  await recordMaterial();
  assert.equal((await drain()).outcomes.proposed, 1);
  const open = psql(`select id from public.fin_economic_missions where legal_entity_id='${ENT2}' and state='proposed'`);
  const revoked = await call(ADMIN, 'POST', 'economic-missions/autopropose', { organization_id: ORG, legal_entity_id: ENT2, enabled: false, expected: engineAuthz });
  assert.equal(revoked.status, 200, JSON.stringify(revoked.body));
  assert.equal(revoked.body.closed_missions, 1);
  assert.equal(revoked.body.authorization.enabled, false);
  assert.equal(psql(`select state||':'||closed_reason from public.fin_economic_missions where id='${open}'`), 'blocked:proposal_authorization_revoked');
  assert.equal(psql(`select actor_id from public.fin_events where id='${revoked.body.authorization.id}'`), ADMIN);
  await recordMaterial();
  const run = await drain();
  assert.equal(run.outcomes.skipped_not_authorized, 1, JSON.stringify(run));
  assert.equal(psql(`select count(*) from public.fin_economic_missions where legal_entity_id='${ENT2}' and state='proposed'`), '0');
});
await step('motor: evento problemático registra falha delimitada e não trava a fila', async () => {
  // Cópia de um evento real (captura nova, para não colidir com a avaliação única) com a data de coleta corrompida: passa a forma, falha no processamento.
  const poison = engineCapture('2026-10-28');
  psql(`insert into public.fin_events(organization_id,entity_type,entity_id,event_type,happened_at,metadata)
select organization_id,entity_type,entity_id,event_type,clock_timestamp(), jsonb_set(metadata, '{after,hash}', to_jsonb('${poison}'::text)) || jsonb_build_object('collected_at','não é data','capture','${poison}')
from public.fin_events where event_type='di_material' and legal_entity_id='${ENT2}' order by happened_at desc limit 1`);
  // Antes da drenagem o evento ainda não tem registro: a Central diz "ainda não processado", não "sem proposta".
  const poisonEvent = eventIdOf(poison);
  const waiting = (await briefingEvents(VIEWER)).find((e) => e.id === poisonEvent);
  assert.equal(waiting.disposition.status, 'pending');
  assert.equal(waiting.disposition.outcome, null);
  const run = await drain();
  assert.equal(run.status, 'failed', JSON.stringify(run));
  assert.equal(run.error_code, 'intake_partial_failure');
  assert.equal(run.outcomes.failed, 1);
  assert.equal(psql(`select outcome||':'||(next_attempt_at > now()) from public.fin_economic_mission_intake where outcome='failed' and legal_entity_id='${ENT2}'`), 'failed:true');
  assert.equal((await drain()).status, 'succeeded', 'retentativa só depois do intervalo');
  // A falha isolada é visível a quem acompanha a entidade, com tentativas e próxima tentativa; o código do banco não sai.
  const failedShown = (await briefingEvents(VIEWER)).find((e) => e.id === poisonEvent);
  assert.equal(failedShown.disposition.outcome, 'failed');
  assert.equal(failedShown.disposition.attempts, 1);
  assert.ok(new Date(failedShown.disposition.next_attempt_at) > new Date(), 'próxima tentativa no futuro');
  assert.equal(failedShown.disposition.mission, null);
  assert.ok(!JSON.stringify(failedShown.disposition).includes('last_error'), 'detalhe técnico não sai pelo resumo');
  // Falhas repetidas encerram o processamento (5ª tentativa) e a Central deixa de prometer nova tentativa.
  let last;
  for (let attempt = 2; attempt <= 5; attempt++) {
    psql(`update public.fin_economic_mission_intake set next_attempt_at = now() - interval '1 second' where event_id='${poisonEvent}'`);
    last = await drain();
  }
  assert.equal(last.outcomes.dead, 1, JSON.stringify(last));
  const deadShown = (await briefingEvents(VIEWER)).find((e) => e.id === poisonEvent);
  assert.equal(deadShown.disposition.outcome, 'dead');
  assert.equal(deadShown.disposition.attempts, 5);
  assert.equal(deadShown.disposition.next_attempt_at, null);
  assert.match(deadShown.disposition.text, /não vai tentar de novo/i);
  assert.equal((await drain()).processed, 0, 'evento encerrado não volta à fila');
});

// Os valores abaixo são inteiramente sintéticos. A URL usa a forma exigida pelo contrato de captura;
// não há chamada ao BCB neste ensaio.
await step('monitor real: captura sintética, impacto e política produzem missão e tarefa verificada', async () => {
  const { prepareSgsCapture } = await import('../lib/finance/sgs-capture.mjs');
  const { monitorDi } = await import('../lib/finance/di-monitor.mjs');
  const entity = id(9204), contract = id(9404), facility = id(9504);
  const day = new Date().toISOString().slice(0, 10);
  const start = new Date(Date.now() - 70 * 86400000).toISOString().slice(0, 10);
  const end = new Date(Date.now() + 300 * 86400000).toISOString().slice(0, 10);
  const contractStart = start.slice(0, 7) + '-01', contractEnd = end.slice(0, 7) + '-01';
  const recorded = new Date(Date.now() - 60000).toISOString();
  const monitorTerms = { ...terms, amortization: 'bullet', payment_schedule: 'mensal; sem carência; pagamento: fim do período', fees: [{ unit: 'one_off', amount: 0 }] };
  psql(`insert into public.fin_legal_entities(id,organization_id,legal_name,created_by) values ('${entity}','${ORG}','Monitor sintético','${ADMIN}');
insert into public.fin_contracts(id,organization_id,provider_id,product,starts_on,ends_on,owner_id,legal_entity_id,origin) values ('${contract}','${ORG}','${PROVIDER}','credit','${start}','${end}','${ADMIN}','${entity}','imported');
insert into public.fin_contract_versions(contract_id,organization_id,version,effective_from,source,terms,recorded_by,recorded_at) values ('${contract}','${ORG}',1,'${start}','registration','${JSON.stringify(monitorTerms)}','${ADMIN}','${recorded}');
insert into public.fin_facilities(id,organization_id,provider_id,kind,name,created_by,legal_entity_id,contract_id,currency,indexer,spread_pct_year,status,created_at,principal_amount,starts_on,maturity_on,amortization) values ('${facility}','${ORG}','${PROVIDER}','term_loan','CCB sintética','${ADMIN}','${entity}','${contract}','BRL','cdi',2,'active','${recorded}',3000000,'${contractStart}','${contractEnd}','bullet');
insert into public.fin_facility_balances(organization_id,facility_id,as_of,source,recorded_by,outstanding_amount,recorded_at) values ('${ORG}','${facility}','${day}','statement','${ADMIN}',2500000,'${recorded}');`);
  const rows = rate => {
    const list = [];
    for (let d = new Date(start + 'T00:00:00Z'); d.toISOString().slice(0, 10) <= day; d.setUTCDate(d.getUTCDate() + 1)) {
      if (![0, 6].includes(d.getUTCDay())) list.push({ data: d.toISOString().slice(0, 10).split('-').reverse().join('/'), valor: rate });
    }
    return list;
  };
  const capture = rate => prepareSgsCapture({ seriesId: 12, from: start, through: day, rows: rows(rate),
    collectedAt: new Date().toISOString(), originUrl: 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados?formato=json' });
  const job = action => runJob('sgs_12', action, { rpc: adminSupabaseRpc, requestId: `vertical-${crypto.randomUUID()}`, now: () => new Date(), timeoutMs: 8000 });
  const baseline = capture('0.040000');
  assert.equal((await job(async (rpc, lease) => {
    assert.equal(await rpc('fin_store_sgs_capture', { p_run: lease.run_id, p_lease: lease.lease_token, p_capture: baseline }), true);
    return { status: 'succeeded', processed: 1, failed: 0 };
  })).status, 'succeeded');
  const policy = await asUser(ADMIN, 'fin_di_policy', { p_org: ORG, p_entity: entity, p_enabled: true, p_cents: 100, p_calendar: 'nenhum', p_expected: null });
  assert.equal(policy.status, 200, JSON.stringify(policy));
  const grant = await call(ADMIN, 'POST', 'economic-missions/autopropose', { organization_id: ORG, legal_entity_id: entity, enabled: true, expected: null });
  assert.equal(grant.status, 200, JSON.stringify(grant.body));
  // Captura posterior à política, inclusive quando os relógios têm precisão diferente.
  await new Promise(resolve => setTimeout(resolve, 20));
  const current = capture('0.050000');
  const result = await job(async (rpc, lease) => {
    assert.equal(await rpc('fin_store_sgs_capture', { p_run: lease.run_id, p_lease: lease.lease_token, p_capture: current }), true);
    const monitored = await monitorDi(rpc, lease);
    return { status: monitored.failed || monitored.pending ? 'failed' : 'succeeded', processed: monitored.evaluated, failed: monitored.failed, monitored };
  });
  assert.equal(result.status, 'succeeded', JSON.stringify(result));
  const eventRow = psql(`select row_to_json(e) from public.fin_events e where event_type='di_material' and legal_entity_id='${entity}' and metadata->>'capture'='${current.content_hash}'`);
  assert.ok(eventRow, JSON.stringify({ result, events: psql(`select coalesce(json_agg(metadata),'[]') from public.fin_events where legal_entity_id='${entity}' and event_type='di_monitor_assessed'`) }));
  const event = JSON.parse(eventRow);
  assert.equal(event.metadata.before.hash, baseline.content_hash);
  assert.equal(event.metadata.after.hash, current.content_hash);
  assert.equal(event.metadata.policy, policy.body);
  assert.equal(event.metadata.exposures[0].facility_id, facility);
  assert.ok(BigInt(event.metadata.exposures[0].delta_cents) >= 100n);
  const intake = await drain();
  assert.equal(intake.outcomes.proposed, 1, JSON.stringify(intake));
  const mission = JSON.parse(psql(`select row_to_json(m) from public.fin_economic_missions m where source_event_id='${event.id}'`));
  assert.equal((await drain()).outcomes.proposed, 0, 'evento não gera uma segunda proposta');
  const decision = await call(MANAGER, 'POST', 'economic-missions/decide', { organization_id: ORG, mission_id: mission.id, version: mission.version, plan_hash: mission.plan_hash, decision: 'approve' });
  assert.equal(decision.status, 200, JSON.stringify(decision.body));
  const execution = await call(MANAGER, 'POST', 'economic-missions/execute', { organization_id: ORG, mission_id: mission.id });
  assert.equal(execution.status, 200, JSON.stringify(execution.body));
  assert.equal(execution.body.task.related_id, mission.id);
  assert.equal(execution.body.mission.evidence.task_id, execution.body.task.id);
  const detail = await call(VIEWER, 'GET', `economic-missions?organization_id=${ORG}&mission_id=${mission.id}`);
  assert.equal(detail.body.task.status, 'open');
  assert.equal(detail.body.mission.state, 'completed');
});

// ---------------------------------------------------------------- investigação → missão (ARA-43)
// Vínculo autorizado: o servidor carrega investigação e etapa pelo JWT, exige estado, versão, premissas
// vigentes, ferramenta elegível, resultado íntegro e reprodução idêntica; a missão é uma missão comum.
const ENT3 = id(9211), CONTRACT3 = id(9411), FACILITY3 = id(9511);
psql(`insert into public.fin_legal_entities(id,organization_id,legal_name,created_by) values ('${ENT3}','${ORG}','Entidade da investigação','${ADMIN}');
insert into public.fin_contracts(id,organization_id,provider_id,product,starts_on,ends_on,owner_id,legal_entity_id,origin) values ('${CONTRACT3}','${ORG}','${PROVIDER}','credit','2026-01-01','2028-01-01','${ADMIN}','${ENT3}','imported');
insert into public.fin_contract_versions(contract_id,organization_id,version,effective_from,source,terms,recorded_by,recorded_at) values ('${CONTRACT3}','${ORG}',1,'2026-01-01','registration','${JSON.stringify(terms)}','${ADMIN}','2026-01-02T10:00:00Z');
insert into public.fin_facilities(id,organization_id,provider_id,kind,name,created_by,legal_entity_id,contract_id,currency,indexer,spread_pct_year,status,created_at,principal_amount) values ('${FACILITY3}','${ORG}','${PROVIDER}','term_loan','CCB CDI investigada','${ADMIN}','${ENT3}','${CONTRACT3}','BRL','cdi',2,'active','2026-01-01T00:00:00Z',3000000.00);
insert into public.fin_facility_balances(organization_id,facility_id,as_of,source,recorded_by,outstanding_amount,recorded_at) values ('${ORG}','${FACILITY3}','2026-09-30','statement','${ADMIN}',2500000.00,'2026-10-01T09:00:00Z');`);
const invPremises = { premises: { [FACILITY3]: { startDate, termMonths: 12, system: 'price', holidays: 'nenhum', source: 'premissa sintética de teste' } } };
const invDetail = async (invId, user = ANALYST) => (await call(user, 'GET', `economic-investigations?organization_id=${ORG}&investigation_id=${invId}`)).body;
const invStep = async (invId, tool, args) => {
  const { investigation } = await invDetail(invId);
  const r = await call(ANALYST, 'POST', 'economic-investigations/steps', { organization_id: ORG, investigation_id: invId, version: investigation.version, tool, args });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.step?.seq ?? (await invDetail(invId)).steps.at(-1).seq;
};
const fromInv = async (user, invId, seq, extra = {}) => {
  const { investigation } = await invDetail(invId);
  return call(user, 'POST', 'economic-investigations/propose-mission', { organization_id: ORG, investigation_id: invId, investigation_version: investigation.version, seq,
    threshold_amount: '1000.00', threshold_source: 'Política de tesouraria (sintética)', confirm: true, ...extra });
};
let inv, cdiSeq, cdiSeq2, factsSeq, invMission;
await step('investigação: etapas registradas para originar a proposta', async () => {
  const r = await call(ANALYST, 'POST', 'economic-investigations/create', { organization_id: ORG, legal_entity_id: ENT3, objective_kind: 'debt_service', title: 'Serviço da dívida sob alta do CDI', as_of: today, premises: invPremises, request_key: crypto.randomUUID() });
  assert.equal(r.status, 201, JSON.stringify(r.body)); inv = r.body.investigation;
  cdiSeq = await invStep(inv.id, 'calculate_cdi_impact', { shock_pp: '1' });
  cdiSeq2 = await invStep(inv.id, 'calculate_cdi_impact', { shock_pp: '1' });
  factsSeq = await invStep(inv.id, 'get_facilities', {});
  assert.equal(Number(psql(`select count(*) from public.fin_economic_missions where legal_entity_id='${ENT3}'`)), 0, 'consolidar ou registrar etapas não cria missão');
});
await step('investigação → missão: confirmação, campos e escopo são exigidos', async () => {
  assert.equal((await fromInv(ANALYST, inv.id, cdiSeq, { confirm: false })).body.code, 'mission_origin_unconfirmed');
  assert.equal((await fromInv(ANALYST, inv.id, cdiSeq, { result_hash: 'a'.repeat(64) })).body.code, 'invalid_mission_origin', 'hash do cliente não é aceito');
  assert.equal((await fromInv(VIEWER, inv.id, cdiSeq)).status, 403, 'leitor não propõe');
  assert.equal((await call(OUTSIDER, 'POST', 'economic-investigations/propose-mission', { organization_id: ORG, investigation_id: inv.id, investigation_version: 1, seq: cdiSeq, confirm: true })).status, 403);
  assert.equal((await call(OUTSIDER, 'POST', 'economic-investigations/propose-mission', { organization_id: OTHER_ORG, investigation_id: inv.id, investigation_version: 1, seq: cdiSeq, confirm: true })).body.code, 'investigation_not_found', 'investigação de outra organização');
  assert.equal((await fromInv(ANALYST, inv.id, 99)).body.code, 'investigation_step_not_found');
  assert.equal((await fromInv(ANALYST, inv.id, factsSeq)).body.code, 'step_not_eligible');
  assert.equal((await fromInv(ANALYST, inv.id, cdiSeq, { investigation_version: 1 })).body.code, 'investigation_version_conflict', 'versão exibida desatualizada');
});
// Etapas são imutáveis (trigger). Para simular adulteração direta no banco, o teste desliga os triggers só na sessão do psql.
await step('investigação → missão: etapa sem resultado ou adulterada é recusada sem efeito', async () => {
  const before = psql(`select row_to_json(s) from public.fin_economic_investigation_steps s where investigation_id='${inv.id}' and seq=${cdiSeq2}`);
  psql(`set session_replication_role = replica; update public.fin_economic_investigation_steps set status='no_coverage' where investigation_id='${inv.id}' and seq=${cdiSeq2}`);
  assert.equal((await fromInv(ANALYST, inv.id, cdiSeq2)).body.code, 'step_without_result');
  psql(`set session_replication_role = replica; update public.fin_economic_investigation_steps set status='ok', result = jsonb_set(result, '{tampered}', 'true') where investigation_id='${inv.id}' and seq=${cdiSeq2}`);
  assert.equal((await fromInv(ANALYST, inv.id, cdiSeq2)).body.code, 'step_evidence_tampered');
  psql(`set session_replication_role = replica; update public.fin_economic_investigation_steps set result = ${`'${JSON.stringify(JSON.parse(before).result).replace(/'/g, "''")}'::jsonb`}, result_hash = repeat('b', 64) where investigation_id='${inv.id}' and seq=${cdiSeq2}`);
  assert.equal((await fromInv(ANALYST, inv.id, cdiSeq2)).body.code, 'step_evidence_tampered', 'hash trocado junto não reproduz');
  psql(`set session_replication_role = replica; update public.fin_economic_investigation_steps set result_hash = '${JSON.parse(before).result_hash}' where investigation_id='${inv.id}' and seq=${cdiSeq2}`);
  assert.equal(Number(psql(`select count(*) from public.fin_economic_missions where legal_entity_id='${ENT3}'`)), 0);
});
await step('investigação → missão: fonte ou investigação alteradas entre a reprodução e a proposta são recusadas', async () => {
  // Fonte: a segunda leitura (cálculo da missão) vê outro CDI que a reprodução.
  let first = null;
  bcbHook = async (n) => { first ??= n; return n > first ? '0.060000' : null; };
  try { assert.equal((await fromInv(ANALYST, inv.id, cdiSeq)).body.code, 'mission_reading_diverged'); } finally { bcbHook = null; }
  // Investigação: premissas trocadas por outra pessoa durante a leitura da missão.
  first = null; let changed = false;
  bcbHook = async (n) => {
    first ??= n;
    if (n > first && !changed) {
      changed = true;
      const { investigation } = await invDetail(inv.id);
      const r = await call(MANAGER, 'POST', 'economic-investigations/premises', { organization_id: ORG, investigation_id: inv.id, version: investigation.version,
        premises: { premises: { [FACILITY3]: { ...invPremises.premises[FACILITY3], source: 'alterada em paralelo' } } } });
      assert.equal(r.status, 200, JSON.stringify(r.body));
    }
    return null;
  };
  try { assert.equal((await fromInv(ANALYST, inv.id, cdiSeq)).body.code, 'investigation_version_conflict'); } finally { bcbHook = null; }
  assert.equal(Number(psql(`select count(*) from public.fin_economic_missions where legal_entity_id='${ENT3}'`)), 0, 'nenhuma proposta com proveniência incompatível');
  // Volta às premissas da etapa para o restante da suíte: registra de novo a etapa de choque.
  const { investigation } = await invDetail(inv.id);
  assert.equal((await call(ANALYST, 'POST', 'economic-investigations/premises', { organization_id: ORG, investigation_id: inv.id, version: investigation.version, premises: invPremises })).status, 200);
  cdiSeq = await invStep(inv.id, 'calculate_cdi_impact', { shock_pp: '1' });
  cdiSeq2 = await invStep(inv.id, 'calculate_cdi_impact', { shock_pp: '1' });
});
await step('investigação → missão: proposta com proveniência atestada pelo servidor', async () => {
  const r = await fromInv(ANALYST, inv.id, cdiSeq);
  assert.equal(r.status, 201, JSON.stringify(r.body)); invMission = r.body.mission;
  assert.equal(r.body.investigation_linked, true);
  assert.equal(invMission.state, 'proposed'); assert.equal(invMission.legal_entity_id, ENT3); assert.equal(invMission.as_of, inv.as_of);
  const link = invMission.origin.investigation;
  const recorded = JSON.parse(psql(`select row_to_json(s) from public.fin_economic_investigation_steps s where investigation_id='${inv.id}' and seq=${cdiSeq}`));
  assert.equal(link.id, inv.id); assert.equal(link.step_seq, cdiSeq); assert.equal(link.step_id, recorded.id); assert.equal(link.tool, 'calculate_cdi_impact');
  assert.equal(link.result_hash, recorded.result_hash); assert.equal(link.reproduced, true); assert.match(link.reproduction_hash, /^[a-f0-9]{64}$/); assert.equal(link.premises_hash, recorded.premises_hash);
  assert.deepEqual(link.args, { shock_pp: '1' }); assert.equal(link.objective_kind, 'debt_service'); assert.equal(link.confirmed_by, ANALYST);
  assert.equal(invMission.origin.attestation.by, 'server'); assert.match(invMission.origin.provenance.trigger, /investigação/);
  assert.equal(Number(invMission.inputs.shock_pp), 1, 'parâmetro vem da etapa, não do pedido');
  assert.ok(Number(invMission.plan.estimates.delta_installments) > 1000);
  const again = await fromInv(ANALYST, inv.id, cdiSeq);
  assert.equal(again.body.reused, true); assert.equal(again.body.mission.id, invMission.id); assert.equal(again.body.investigation_linked, true, 'proposta duplicada reaproveita');
  const other = await fromInv(ANALYST, inv.id, cdiSeq2);
  assert.equal(other.body.reused, true); assert.equal(other.body.investigation_linked, false, 'outra etapa com a mesma leitura não reescreve a origem');
  assert.match(other.body.link_note, /reaproveitada/);
  const read = await call(VIEWER, 'GET', `economic-missions?organization_id=${ORG}&mission_id=${invMission.id}`);
  assert.equal(read.body.mission.origin.investigation.id, inv.id, 'proveniência legível pela leitura da missão');
});
await step('investigação ↔ missão: só a proveniência persistida liga missão e investigação (detalhe e briefing)', async () => {
  // Detalhe da investigação: missões originadas dela, sob o JWT do usuário.
  const d = await invDetail(inv.id, VIEWER);
  assert.ok(Array.isArray(d.missions), JSON.stringify(d.missions));
  assert.deepEqual(d.missions.map((m) => m.id), [invMission.id], 'só a missão cuja origem atestada é esta investigação');
  assert.equal(d.missions[0].state, 'proposed'); assert.equal(Number(d.missions[0].step_seq), cdiSeq);
  // Outra investigação da MESMA entidade e mesmo título: a missão não passa a ser dela.
  const twin = await call(ANALYST, 'POST', 'economic-investigations/create', { organization_id: ORG, legal_entity_id: ENT3, objective_kind: 'debt_service', title: inv.title, as_of: today, premises: invPremises, request_key: crypto.randomUUID() });
  assert.equal(twin.status, 201, JSON.stringify(twin.body));
  await invStep(twin.body.investigation.id, 'get_facilities', {});
  assert.deepEqual((await invDetail(twin.body.investigation.id)).missions, [], 'mesmo título e entidade não criam vínculo');
  const { investigation: t } = await invDetail(twin.body.investigation.id);
  const c = await call(ANALYST, 'POST', 'economic-investigations/transition', { organization_id: ORG, investigation_id: t.id, version: t.version, action: 'consolidate' });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  // Briefing exportado: texto, não JSON.
  const text = '';
  const req = Object.assign(Readable.from([]), { method: 'GET', url: `/api/finance/economic-investigations?organization_id=${ORG}&investigation_id=${t.id}&format=briefing-markdown`, headers: { 'content-length': '0' } });
  const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(v) { this.payload = String(v ?? text); } };
  await handleFinance(req, res, 'economic-investigations', { requireUser: async () => ({ user: { id: VIEWER }, accessToken: jwt(VIEWER), headers: {} }), enforceRateLimit: async () => {} });
  assert.equal(res.statusCode, 200, res.payload);
  assert.match(res.payload, /## Decisões pendentes[\s\S]*Da entidade, outra origem — /, 'proposta de outra investigação aparece como da entidade');
  assert.doesNotMatch(res.payload, /Desta investigação — /, 'nenhuma proposta pertence à investigação gêmea');
});
await step('investigação → missão: aprovação humana separada; execução cria só a tarefa interna', async () => {
  assert.equal((await call(MANAGER, 'POST', 'economic-missions/execute', { organization_id: ORG, mission_id: invMission.id })).body.code, 'mission_not_executable', 'sem aprovação não executa');
  assert.equal((await call(ANALYST, 'POST', 'economic-missions/decide', { organization_id: ORG, mission_id: invMission.id, version: invMission.version, plan_hash: invMission.plan_hash, decision: 'approve' })).status, 403, 'proponente/analista não aprova');
  const ok = await call(MANAGER, 'POST', 'economic-missions/decide', { organization_id: ORG, mission_id: invMission.id, version: invMission.version, plan_hash: invMission.plan_hash, decision: 'approve' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const before = taskCount();
  const ex = await call(MANAGER, 'POST', 'economic-missions/execute', { organization_id: ORG, mission_id: invMission.id });
  assert.equal(ex.status, 200, JSON.stringify(ex.body)); assert.equal(ex.body.mission.state, 'completed');
  assert.equal(taskCount(), before + 1); assert.equal(ex.body.task.related_id, invMission.id);
  assert.equal(ex.body.mission.origin.investigation.id, inv.id, 'a origem segue com a missão executada');
});
await step('prova vertical: investigação → reprodução → proposta → aprovação → tarefa verificada → revisão → resultado econômico', async () => {
  // Continua a missão originada da investigação acima: nenhum dado é escrito fora das APIs, exceto o tempo decorrido
  // (datas da decisão e da execução recuadas) e os pagamentos realizados, que são registros operacionais da empresa.
  const detail = await call(VIEWER, 'GET', `economic-missions?organization_id=${ORG}&mission_id=${invMission.id}`);
  assert.equal(detail.body.mission.state, 'completed');
  assert.equal(detail.body.mission.origin.investigation.reproduced, true, 'etapa reproduzida antes da proposta');
  assert.deepEqual(detail.body.events.map((e) => e.event_type), ['mission_proposed', 'mission_approved', 'mission_execution_claimed', 'mission_effect_recorded', 'mission_completed']);
  const taskId = detail.body.mission.evidence.task_id;
  assert.equal(detail.body.task.id, taskId, 'tarefa verificada pela missão');
  const review = await call(ANALYST, 'POST', 'comments', { organization_id: ORG, object_type: 'task', object_id: taskId, visibility: 'internal',
    body: 'Revisão do serviço da dívida registrada; evidência: ata interna sintética.', mention_ids: [], client_id: crypto.randomUUID() });
  assert.equal(review.status, 201, JSON.stringify(review.body));
  psql(`set session_replication_role = replica; update public.fin_economic_missions set decided_at = now() - interval '60 days', closed_at = now() - interval '60 days' + interval '1 hour' where id='${invMission.id}';`);
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const pay = (paidOn, interest) => `('${ORG}','${ENT3}','${FACILITY3}','${paidOn.slice(0, 8)}01','${paidOn}','BRL',${interest},'bank_statement','extrato sintético','comprovante sintético','${ADMIN}','dk-${crypto.randomUUID()}')`;
  psql(`insert into public.fin_facility_payments(organization_id,legal_entity_id,facility_id,competence,paid_on,currency,interest_amount,source_type,source_reference,evidence_reference,recorded_by,dedupe_key) values ${[pay(day(-90), '30000.00'), pay(day(-20), '31000.00')].join(',')}`);
  const outcome = (await call(VIEWER, 'GET', `economic-missions?organization_id=${ORG}&mission_id=${invMission.id}`)).body.outcome;
  assert.equal(outcome.operational.done, true);
  assert.equal(outcome.declared.count, 1, 'registro de revisão é declaração da equipe, não resultado');
  assert.equal(outcome.observed.status, 'measured', JSON.stringify(outcome.observed));
  assert.equal(outcome.observed.before.interest, '30000.00'); assert.equal(outcome.observed.after.interest, '31000.00'); assert.equal(outcome.observed.delta, '1000.00');
  assert.equal(outcome.attribution.status, 'not_established', 'resultado observado não é benefício atribuível');
});
await step('briefing do CFO: missão concluída liga origem, tarefa, revisão e resultado sem atribuir benefício', async () => {
  // Leitura real (PostgREST + RLS) do resumo da Central para a entidade da investigação: cada campo vem de relação
  // persistida (origin.investigation, task_id, comentários da tarefa, pagamentos), nunca de coincidência de título ou valor.
  const r = await call(VIEWER, 'GET', `economic-agent/briefing?organization_id=${ORG}&legal_entity_id=${ENT3}&as_of=${today}`);
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.model_used, false);
  const done = r.body.recent_results.find((m) => m.mission_id === invMission.id);
  assert.ok(done, 'missão concluída aparece no resumo');
  assert.equal(done.legal_entity_id, ENT3); assert.equal(done.investigation_title, inv.title); assert.equal(done.origin_label, 'Proposta de investigação');
  const task = JSON.parse(psql(`select row_to_json(t) from (select t.id, t.status from public.fin_tasks t join public.fin_economic_missions m on m.task_id = t.id where m.id='${invMission.id}') t`));
  assert.equal(done.task_id, task.id); assert.equal(done.task_status, task.status, 'estado da tarefa lido da tarefa vinculada');
  assert.equal(done.review_notes, 1); assert.equal(done.observed_status, 'measured'); assert.equal(done.attribution_status, 'not_established');
  // Reavaliação (ARA-56): o resumo da Central mostra o mesmo sinal do detalhe da missão (calculado uma vez, no servidor), sem reclassificar o resultado.
  const reviewed = (await call(VIEWER, 'GET', `economic-missions?organization_id=${ORG}&mission_id=${invMission.id}`)).body.outcome;
  assert.ok(['review_candidate', 'verify_records', 'no_observed_change', 'insufficient_evidence'].includes(reviewed.review?.status), JSON.stringify(reviewed.review));
  assert.equal(done.review_status, reviewed.review.status, 'a Central e a missão mostram o mesmo sinal de reavaliação');
  assert.equal(done.review_text, reviewed.review.text);
  assert.equal(done.observed_status, reviewed.observed.status, 'o sinal de reavaliação não reclassifica o resultado observado');
  assert.equal(done.attribution_status, 'not_established', 'reavaliar não atribui benefício');
  for (const m of r.body.pending_decisions) assert.equal(m.entity_scope, m.legal_entity_id === ENT3 ? 'entity' : 'other_entity');
  assert.equal(r.body.pending_decisions_entity, r.body.pending_decisions.filter((m) => m.legal_entity_id === ENT3).length);
});
await step('investigação → missão: premissas trocadas e investigação cancelada não originam', async () => {
  const { investigation } = await invDetail(inv.id);
  const changed = await call(ANALYST, 'POST', 'economic-investigations/premises', { organization_id: ORG, investigation_id: inv.id, version: investigation.version,
    premises: { premises: { [FACILITY3]: { ...invPremises.premises[FACILITY3], termMonths: 24 } } } });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal((await fromInv(ANALYST, inv.id, cdiSeq)).body.code, 'step_premises_outdated');
  const now = (await invDetail(inv.id)).investigation;
  assert.equal((await call(ANALYST, 'POST', 'economic-investigations/transition', { organization_id: ORG, investigation_id: inv.id, version: now.version, action: 'cancel', reason: 'teste de elegibilidade' })).status, 200);
  assert.equal((await fromInv(ANALYST, inv.id, cdiSeq)).body.code, 'investigation_not_eligible');
});

proxy.close();
console.log(JSON.stringify({ suite: 'economic-missions-api', status: 'PASS', steps: results }, null, 2));
process.exit(0);

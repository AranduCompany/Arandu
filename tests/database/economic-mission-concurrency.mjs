// Missão econômica (ARA-43): executores concorrentes em sessões PostgreSQL independentes.
// Dois gerentes reivindicam a mesma missão aprovada ao mesmo tempo: exatamente um recebe a
// lease; o efeito (tarefa) existe uma única vez mesmo com perform repetido em paralelo.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';

const db = process.argv[2];
if (!db) throw new Error('Disposable database URL required');
const run = promisify(execFile);
const p = randomUUID().slice(0, 8);
const id = (suffix) => `${p}-0000-4000-8000-${suffix}`;
const sql = (query) => execFileSync('psql', [db, '-XAtq', '-v', 'ON_ERROR_STOP=1', '-c', query], { encoding: 'utf8', timeout: 15000 }).trim();
const as = (user, body) => `begin; set local role authenticated; select set_config('request.jwt.claim.sub','${user}',true); ${body}; commit;`;
const lastLine = (text) => text.trim().split('\n').filter((line) => line.startsWith('{')).at(-1);

const ADMIN = id('00000000ad01'), ANALYST = id('00000000ad02'), M1 = id('00000000ad03'), M2 = id('00000000ad04');
const ORG = id('00000000ad10'), ENT = id('00000000ad20');
sql(`insert into auth.users(id,email) values ('${ADMIN}','${p}-a@example.invalid'),('${ANALYST}','${p}-b@example.invalid'),('${M1}','${p}-c@example.invalid'),('${M2}','${p}-d@example.invalid');
insert into public.fin_organizations(id,legal_name,kind,created_by) values ('${ORG}','Race ${p}','BUYER','${ADMIN}');
insert into public.fin_members(organization_id,user_id,role) values ('${ORG}','${ADMIN}','admin'),('${ORG}','${ANALYST}','analyst'),('${ORG}','${M1}','finance_manager'),('${ORG}','${M2}','finance_manager');
insert into public.fin_legal_entities(id,organization_id,legal_name,created_by) values ('${ENT}','${ORG}','Race entity','${ADMIN}');`);

const plan = JSON.stringify({ methodology: 'economic-mission-plan-v1', kind: 'debt_service_review', objective: 'Revisar a dívida DI (teste de concorrência).',
  facts: { as_of: new Date().toISOString().slice(0, 10) }, materiality: { material: true }, action: { type: 'create_internal_review_task', task_title: `Revisão concorrente ${p}` } });
const fingerprint = 'ab'.repeat(32);
// O servidor atesta a leitura (papel privilegiado); o usuário consome com o próprio JWT.
const attestReading = (user, fp, p) => (sql(`select public.fin_economic_mission_attest_reading('${user}','${ORG}','${ENT}',current_date,'${fp}','{}','{}','${p}'::jsonb)`));
const attestExec = (user, id, fp) => (sql(`select public.fin_economic_mission_attest_execution('${user}',m.id,m.version,m.approved_plan_hash,'${fp}') from public.fin_economic_missions m where m.id='${id}'`));
const mission = JSON.parse(lastLine(sql(as(ANALYST, `select public.fin_economic_mission_propose('${attestReading(ANALYST, fingerprint, plan)}')::text`)))).id;
sql(as(ADMIN, `select public.fin_economic_mission_decide('${mission}',1,public.fin_economic_mission_plan_hash('${plan}'::jsonb),'approve')`));

async function claim(user, attestation) {
  const { stdout } = await run('psql', [db, '-XAtq', '-v', 'ON_ERROR_STOP=1', '-c', as(user, `select public.fin_economic_mission_claim('${mission}','${attestation}')::text`)], { timeout: 15000 });
  return JSON.parse(lastLine(stdout));
}
const evidence = [M1, M2, M1, M2].map((user) => [user, attestExec(user, mission, fingerprint)]);
const results = await Promise.all(evidence.map(([user, attestation]) => claim(user, attestation)));
const winners = results.filter((row) => row.ok === true);
assert.equal(winners.length, 1, `exactly one executor holds the lease: ${JSON.stringify(results)}`);
assert.ok(results.filter((row) => row.ok === false).every((row) => row.reason === 'lease_held'));
const winner = winners[0];
const owner = sql(`select claimed_by from public.fin_economic_missions where id='${mission}'`);

async function perform() {
  const { stdout } = await run('psql', [db, '-XAtq', '-v', 'ON_ERROR_STOP=1', '-c', as(owner, `select public.fin_economic_mission_perform('${mission}',${winner.fence},'${winner.lease_token}')::text`)], { timeout: 15000 });
  return JSON.parse(lastLine(stdout));
}
const effects = await Promise.all([perform(), perform(), perform()]);
assert.equal(new Set(effects.map((row) => row.task_id)).size, 1, 'one task id across concurrent performs');
assert.equal(sql(`select count(*) from public.fin_tasks where title='Revisão concorrente ${p}'`), '1', 'effect created once');
const verified = JSON.parse(lastLine(sql(as(owner, `select public.fin_economic_mission_verify('${mission}',${winner.fence},'${winner.lease_token}')::text`))));
assert.equal(verified.ok, true);
assert.equal(sql(`select state from public.fin_economic_missions where id='${mission}'`), 'completed');

// Revogação concorrente com execução: as duas transações disputam a trava da missão; exatamente
// uma vence. Se a revogação vence, não há lease nem tarefa; se a execução vence, a revogação é recusada.
const plan2 = plan.replace(`Revisão concorrente ${p}`, `Revisão revogável ${p}`);
const second = JSON.parse(lastLine(sql(as(ANALYST, `select public.fin_economic_mission_propose('${attestReading(ANALYST, 'cd'.repeat(32), plan2)}')::text`)))).id;
sql(as(ADMIN, `select public.fin_economic_mission_decide('${second}',1,public.fin_economic_mission_plan_hash('${plan2}'::jsonb),'approve')`));
const raceEvidence = attestExec(M1, second, 'cd'.repeat(32));
const attempt = (user, body) => run('psql', [db, '-XAtq', '-v', 'ON_ERROR_STOP=1', '-c', as(user, body)], { timeout: 15000 }).then(({ stdout }) => ({ ok: true, stdout }), (error) => ({ ok: false, stderr: String(error.stderr) }));
const [revoke, race] = await Promise.all([
  attempt(ADMIN, `select public.fin_economic_mission_cancel('${second}',2,'revogação concorrente')::text`),
  attempt(M1, `select public.fin_economic_mission_claim('${second}','${raceEvidence}')::text`)
]);
const state = sql(`select state from public.fin_economic_missions where id='${second}'`);
const claimed = race.ok && JSON.parse(lastLine(race.stdout)).ok === true;
if (revoke.ok) {
  assert.equal(state, 'cancelled'); assert.equal(claimed, false, 'revogada não recebe lease');
} else {
  assert.match(revoke.stderr, /mission (version conflict|in execution)/); assert.equal(claimed, true); assert.equal(state, 'executing');
}
assert.equal(sql(`select count(*) from public.fin_tasks where title='Revisão revogável ${p}'`), '0', 'nenhum efeito durante a disputa');
console.log(`economic mission concurrency: one lease, one effect, verified completion; revoke race won by ${revoke.ok ? 'revocation' : 'execution'}`);

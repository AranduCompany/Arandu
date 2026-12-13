// Motor de missões (Frente A): processadores concorrentes em sessões PostgreSQL independentes.
// 1) Dois processos disputam a lease do job: exatamente um a recebe.
// 2) Várias sessões com a mesma lease processam a fila: cada evento material vira exatamente
//    uma missão (skip locked + chave determinística), sem duplicar.
// 3) Interrupção no meio do processamento (transação abortada) não deixa missão nem registro;
//    o evento volta à fila e é proposto uma única vez.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID, createHash } from 'node:crypto';

const db = process.argv[2];
if (!db) throw new Error('Disposable database URL required');
const run = promisify(execFile);
const p = randomUUID().slice(0, 8);
const id = (suffix) => `${p}-0000-4000-8000-${suffix}`;
const sql = (query) => execFileSync('psql', [db, '-XAtq', '-v', 'ON_ERROR_STOP=1', '-c', query], { encoding: 'utf8', timeout: 15000 }).trim();
const asyncSql = async (query) => (await run('psql', [db, '-XAtq', '-v', 'ON_ERROR_STOP=1', '-c', query], { timeout: 15000 })).stdout.trim();

const ADMIN = id('00000000ee01'), FM = id('00000000ee02'), ORG = id('00000000ee10'), PROVIDER = id('00000000ee11');
const ENTITIES = ['21', '22', '23', '24'].map((n) => ({ entity: id(`0000000000${n}`), contract: id(`0000000001${n}`), facility: id(`0000000002${n}`) }));

sql(`insert into auth.users(id,email) values ('${ADMIN}','${p}-a@example.invalid'),('${FM}','${p}-f@example.invalid');
insert into public.fin_organizations(id,legal_name,kind,created_by) values ('${ORG}','Motor ${p}','BUYER','${ADMIN}');
insert into public.fin_members(organization_id,user_id,role) values ('${ORG}','${ADMIN}','admin'),('${ORG}','${FM}','finance_manager');
insert into public.fin_providers(id,organization_id,name,kind,created_by) values ('${PROVIDER}','${ORG}','Banco ${p}','bank','${ADMIN}');`);
for (const e of ENTITIES) {
  sql(`insert into public.fin_legal_entities(id,organization_id,legal_name,created_by) values ('${e.entity}','${ORG}','Unidade ${e.entity.slice(-2)}','${ADMIN}');
insert into public.fin_contracts(id,organization_id,provider_id,product,starts_on,ends_on,owner_id,origin,legal_entity_id) values ('${e.contract}','${ORG}','${PROVIDER}','credit','2026-01-01','2027-01-01','${ADMIN}','imported','${e.entity}');
insert into public.fin_facilities(id,organization_id,provider_id,kind,name,created_by,legal_entity_id,contract_id,indexer,starts_on,maturity_on,principal_amount) values ('${e.facility}','${ORG}','${PROVIDER}','term_loan','Giro','${ADMIN}','${e.entity}','${e.contract}','cdi','2026-01-01','2027-01-01',100000);
insert into public.fin_contract_versions(contract_id,organization_id,version,effective_from,source,terms,recorded_by) values ('${e.contract}','${ORG}',1,'2026-01-01','registration','{"indexer":"cdi"}','${ADMIN}');
insert into public.fin_facility_balances(organization_id,facility_id,as_of,source,outstanding_amount,recorded_by) values ('${ORG}','${e.facility}',current_date,'declared',100000,'${ADMIN}');`);
  e.policy = sql(`begin; select set_config('request.jwt.claim.sub','${ADMIN}',true); select public.fin_di_policy('${ORG}','${e.entity}',true,500,'nenhum',null); commit;`).split('\n').at(-1);
  // Monitorar não autoriza propor: a autorização de proposta é explícita, por entidade.
  e.authz = JSON.parse(sql(`begin; select set_config('request.jwt.claim.sub','${ADMIN}',true); select public.fin_economic_mission_authorize_proposals('${ORG}','${e.entity}',true,null); commit;`).split('\n').filter((l) => l.startsWith('{')).at(-1)).id;
}

const hash = () => createHash('sha256').update(randomUUID()).digest('hex');
const capture = (day) => {
  const h = hash();
  sql(`insert into public.fin_di_captures(requested_from,requested_through,collected_at,origin_url,rows,content_hash) values ('${day}','${day}',clock_timestamp(),'synthetic','[{"data":"01/01/2026","valor":"0.05"}]','${h}')`);
  return h;
};
capture('2026-02-01');
const C = capture('2026-02-02');
// 1) Lease exclusiva do job.
sql(`delete from public.fin_job_leases where job='economic_missions'`);
const begins = await Promise.all([1, 2, 3].map((n) => asyncSql(`select coalesce(public.fin_job_begin('economic_missions','race-${p}-${n}',clock_timestamp(),60)::text,'null')`)));
const leases = begins.filter((row) => row !== 'null').map((row) => JSON.parse(row));
assert.equal(leases.length, 1, `exactly one lease: ${begins}`);
const { run_id: RUN, lease_token: TOKEN } = leases[0];
const intake = `select coalesce(public.fin_economic_mission_intake_next('${RUN}','${TOKEN}')::text,'null')`;
// Fila pré-existente de outros testes no mesmo banco: processada antes, para o teste medir só os seus eventos.
while (sql(intake).split('\n').at(-1) !== 'null');
// Evento material gravado como o monitor grava (inserção direta: o teste do monitor cobre o produtor).
for (const e of ENTITIES) {
  sql(`insert into public.fin_events(organization_id,entity_type,entity_id,event_type,metadata)
select '${ORG}','legal_entity','${e.entity}','di_material', jsonb_build_object('status','material','method','di-monitor-v1','collected_at',c.collected_at,
  'before', jsonb_build_object('hash', (select p.content_hash from public.fin_di_captures p where p.series_id=12 and p.collected_at<c.collected_at order by p.collected_at desc, p.content_hash limit 1),'annual_pct','10.40'),
  'after', jsonb_build_object('hash', c.content_hash,'annual_pct','11.15'), 'gaps','[]'::jsonb,
  'exposures', jsonb_build_array(jsonb_build_object('facility_id','${e.facility}','contract_id','${e.contract}','contract_version','1','name','Giro','outstanding','100000.00','horizon_months',12,'delta_cents','-50000')),
  'capture', c.content_hash, 'policy', '${e.policy}'::uuid, 'threshold_cents', 500)
from public.fin_di_captures c where c.content_hash='${C}'`);
}


// 3) Interrupção: processa e aborta; nada persiste.
const aborted = sql(`begin; ${intake}; rollback;`).split('\n').filter((l) => l.startsWith('{')).at(-1);
assert.equal(JSON.parse(aborted).outcome, 'proposed');
assert.equal(sql(`select count(*) from public.fin_economic_missions where organization_id='${ORG}'`), '0', 'aborted intake left a mission');
assert.equal(sql(`select count(*) from public.fin_economic_mission_intake where organization_id='${ORG}'`), '0', 'aborted intake left a record');

// 2) Seis sessões concorrentes com a mesma lease, repetidas até esvaziar a fila.
const outcomes = [];
for (let round = 0; round < 4; round += 1) {
  const rows = await Promise.all(Array.from({ length: 6 }, () => asyncSql(intake)));
  for (const row of rows) if (row !== 'null') outcomes.push(JSON.parse(row));
}
const mine = outcomes;
assert.equal(sql(`select count(*) from public.fin_economic_missions where organization_id='${ORG}'`), String(ENTITIES.length), `one mission per event: ${JSON.stringify(mine)}`);
assert.equal(sql(`select count(distinct legal_entity_id) from public.fin_economic_missions where organization_id='${ORG}' and origin_kind='policy' and proposed_by is null`), String(ENTITIES.length));
assert.equal(sql(`select count(*) from public.fin_economic_mission_intake where organization_id='${ORG}' and outcome='proposed'`), String(ENTITIES.length));
assert.equal(sql(`select count(*) from public.fin_events where organization_id='${ORG}' and event_type='mission_proposed'`), String(ENTITIES.length), 'one audit event per mission');
assert.equal(await asyncSql(intake), 'null', 'queue drained');

// Lease encerrada não processa mais nada.
sql(`select public.fin_job_finish('${RUN}','${TOKEN}','succeeded',${ENTITIES.length},0)`);
assert.throws(() => sql(intake), /stale lease/);

// Nenhum efeito sem aprovação humana: zero tarefas.
assert.equal(sql(`select count(*) from public.fin_tasks where organization_id='${ORG}'`), '0');
// Dados confirmados ficam inertes para os demais testes: políticas desativadas.
for (const e of ENTITIES) sql(`begin; select set_config('request.jwt.claim.sub','${ADMIN}',true); select public.fin_di_policy('${ORG}','${e.entity}',false,null,null,'${e.policy}'); commit;`);
for (const e of ENTITIES) sql(`begin; select set_config('request.jwt.claim.sub','${ADMIN}',true); select public.fin_economic_mission_authorize_proposals('${ORG}','${e.entity}',false,'${e.authz}'); commit;`);
console.log(`Motor de missões: lease exclusiva, ${ENTITIES.length} eventos → ${ENTITIES.length} missões com 6 processadores concorrentes, interrupção sem resíduo.`);

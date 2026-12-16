\set ON_ERROR_STOP on
-- Investigações econômicas persistentes (ARA-31). Fixtures sintéticas; tudo dentro de uma transação
-- desfeita no fim. Cobre: superfície (cliente só lê; atestação só do servidor), papéis autorizados e
-- não autorizados, isolamento entre organizações e entre entidades, escopo fixado pela linha,
-- idempotência da criação, atestação (dono, prazo, uso único, versão, premissas), concorrência
-- otimista, estados (interromper, retomar, consolidar, cancelar, terminal), premissas versionadas,
-- imutabilidade das etapas, revogação de acesso, leitura de evidência antiga e exportação.
begin;
insert into auth.users(id,email) values
('00000000-0000-4000-8000-0000000f5101','ei-admin@example.invalid'),
('00000000-0000-4000-8000-0000000f5102','ei-analyst@example.invalid'),
('00000000-0000-4000-8000-0000000f5103','ei-viewer@example.invalid'),
('00000000-0000-4000-8000-0000000f5104','ei-manager@example.invalid'),
('00000000-0000-4000-8000-0000000f5105','ei-other@example.invalid'),
('00000000-0000-4000-8000-0000000f5106','ei-scoped@example.invalid');
insert into public.fin_organizations(id,legal_name,kind,created_by) values
('00000000-0000-4000-8000-0000000f5201','EI Buyer','BUYER','00000000-0000-4000-8000-0000000f5101'),
('00000000-0000-4000-8000-0000000f5202','EI Other Buyer','BUYER','00000000-0000-4000-8000-0000000f5105');
insert into public.fin_members(organization_id,user_id,role) values
('00000000-0000-4000-8000-0000000f5201','00000000-0000-4000-8000-0000000f5101','admin'),
('00000000-0000-4000-8000-0000000f5201','00000000-0000-4000-8000-0000000f5102','analyst'),
('00000000-0000-4000-8000-0000000f5201','00000000-0000-4000-8000-0000000f5103','viewer'),
('00000000-0000-4000-8000-0000000f5201','00000000-0000-4000-8000-0000000f5104','finance_manager'),
('00000000-0000-4000-8000-0000000f5201','00000000-0000-4000-8000-0000000f5106','finance_manager'),
('00000000-0000-4000-8000-0000000f5202','00000000-0000-4000-8000-0000000f5105','admin');
insert into public.fin_legal_entities(id,organization_id,legal_name,created_by) values
('00000000-0000-4000-8000-0000000f5401','00000000-0000-4000-8000-0000000f5201','EI Entity A','00000000-0000-4000-8000-0000000f5101'),
('00000000-0000-4000-8000-0000000f5402','00000000-0000-4000-8000-0000000f5201','EI Entity B','00000000-0000-4000-8000-0000000f5101'),
('00000000-0000-4000-8000-0000000f5403','00000000-0000-4000-8000-0000000f5202','EI Other Entity','00000000-0000-4000-8000-0000000f5105');
-- Gerente com escopo só na entidade B.
update public.fin_members set entity_scope='entities' where user_id='00000000-0000-4000-8000-0000000f5106';
insert into public.fin_member_entity_grants(organization_id,user_id,entity_id,granted_by) values
('00000000-0000-4000-8000-0000000f5201','00000000-0000-4000-8000-0000000f5106','00000000-0000-4000-8000-0000000f5402','00000000-0000-4000-8000-0000000f5101');

create temporary table ei_fixture(key text primary key, value text);
grant all on ei_fixture to authenticated;
create or replace function pg_temp.fx(p_key text) returns text language sql as $$ select value from ei_fixture where key=p_key $$;
create or replace function pg_temp.put(p_key text, p_value text) returns void language sql as $$
  insert into ei_fixture values (p_key, p_value) on conflict (key) do update set value = excluded.value $$;
create or replace function pg_temp.as_user(p_user text) returns void language sql as $$ select set_config('request.jwt.claim.sub',p_user,true) $$;
create or replace function pg_temp.ei_expect_error(p_sql text,p_expected text) returns void language plpgsql as $$
begin
 begin execute p_sql;
 exception when others then
   if sqlerrm not like p_expected||'%' then raise exception 'unexpected failure: % (expected %)',sqlerrm,p_expected; end if;
   return;
 end;
 raise exception 'expected failure did not occur: %',p_sql;
end $$;
-- O servidor atesta (papel privilegiado, como service_role) e a pessoa consome com o próprio JWT.
create or replace function pg_temp.ei_attest(p_inv uuid, p_version integer, p_tool text, p_status text default 'ok', p_actor uuid default null)
returns uuid language sql security definer set search_path = '' as $$
 select public.fin_economic_investigation_attest_step(coalesce(p_actor, auth.uid()), p_inv, p_version, p_tool, '{"months":6}'::jsonb,
   jsonb_build_object('status', p_status, 'coverage', 'calculated', 'coverage_gaps', '[]'::jsonb, 'methodologies', '["realized-payments-v1"]'::jsonb,
     'sources', jsonb_build_array(jsonb_build_object('id','realized-payments:x','label','Pagamentos','basis','observed')),
     'error_code', case when p_status = 'error' then 'source_unavailable' else null end,
     'result', jsonb_build_object('blocks', jsonb_build_array(jsonb_build_object('type','metrics','title','Juros pagos','items','[]'::jsonb))))) $$;
create or replace function pg_temp.ei_record(p_inv uuid, p_version integer, p_tool text default 'get_realized_payments', p_status text default 'ok')
returns jsonb language sql as $$ select public.fin_economic_investigation_record_step(pg_temp.ei_attest(p_inv, p_version, p_tool, p_status)) $$;
create or replace function pg_temp.ei_version(p_inv uuid) returns integer language sql security definer set search_path = '' as $$
 select version from public.fin_economic_investigations where id = p_inv $$;
grant execute on function pg_temp.fx(text), pg_temp.put(text,text), pg_temp.as_user(text), pg_temp.ei_expect_error(text,text),
  pg_temp.ei_attest(uuid,integer,text,text,uuid), pg_temp.ei_record(uuid,integer,text,text), pg_temp.ei_version(uuid) to authenticated;

-- 0. Superfície: o cliente só lê; escreve por RPC; atestação é só do servidor.
do $$
begin
  if has_table_privilege('authenticated','public.fin_economic_investigations','INSERT') or has_table_privilege('authenticated','public.fin_economic_investigations','UPDATE')
     or has_table_privilege('authenticated','public.fin_economic_investigations','DELETE') or has_table_privilege('anon','public.fin_economic_investigations','SELECT')
     or has_table_privilege('authenticated','public.fin_economic_investigation_steps','INSERT') or has_table_privilege('authenticated','public.fin_economic_investigation_steps','UPDATE')
     or has_table_privilege('authenticated','public.fin_economic_investigation_steps','DELETE') or has_table_privilege('anon','public.fin_economic_investigation_steps','SELECT')
     or has_table_privilege('authenticated','public.fin_economic_investigation_attestations','SELECT') or has_table_privilege('authenticated','public.fin_economic_investigation_attestations','INSERT')
     or not has_table_privilege('authenticated','public.fin_economic_investigations','SELECT') or not has_table_privilege('authenticated','public.fin_economic_investigation_steps','SELECT')
     or has_function_privilege('authenticated','public.fin_economic_investigation_attest_step(uuid,uuid,integer,text,jsonb,jsonb)','EXECUTE')
     or has_function_privilege('anon','public.fin_economic_investigation_create(uuid,uuid,jsonb)','EXECUTE')
     or has_function_privilege('authenticated','public.fin_economic_investigation_lock(uuid,integer)','EXECUTE')
     or not has_function_privilege('authenticated','public.fin_economic_investigation_create(uuid,uuid,jsonb)','EXECUTE')
     or not has_function_privilege('authenticated','public.fin_economic_investigation_record_step(uuid)','EXECUTE')
     or not (select relrowsecurity and relforcerowsecurity from pg_class where oid='public.fin_economic_investigations'::regclass)
     or not (select relrowsecurity and relforcerowsecurity from pg_class where oid='public.fin_economic_investigation_steps'::regclass)
     or not (select relrowsecurity and relforcerowsecurity from pg_class where oid='public.fin_economic_investigation_attestations'::regclass)
  then raise exception 'investigation surface exposed'; end if;
end $$;

set role authenticated;

-- 1. Criar: viewer, outra organização e gerente fora do escopo não criam; analista cria.
select pg_temp.as_user('00000000-0000-4000-8000-0000000f5103');
select pg_temp.ei_expect_error($q$select public.fin_economic_investigation_create('00000000-0000-4000-8000-0000000f5201','00000000-0000-4000-8000-0000000f5401',
  '{"objective_kind":"costs","title":"Custos pagos","as_of":"2026-11-30","request_key":"8a1f1f3e-0000-4000-8000-000000000001"}')$q$,'forbidden');
select pg_temp.as_user('00000000-0000-4000-8000-0000000f5105');
select pg_temp.ei_expect_error($q$select public.fin_economic_investigation_create('00000000-0000-4000-8000-0000000f5201','00000000-0000-4000-8000-0000000f5401',
  '{"objective_kind":"costs","title":"Custos pagos","as_of":"2026-11-30","request_key":"8a1f1f3e-0000-4000-8000-000000000001"}')$q$,'forbidden');
select pg_temp.as_user('00000000-0000-4000-8000-0000000f5106');
select pg_temp.ei_expect_error($q$select public.fin_economic_investigation_create('00000000-0000-4000-8000-0000000f5201','00000000-0000-4000-8000-0000000f5401',
  '{"objective_kind":"costs","title":"Custos pagos","as_of":"2026-11-30","request_key":"8a1f1f3e-0000-4000-8000-000000000001"}')$q$,'forbidden');
-- Entidade de outra organização com a organização do chamador: recusada.
select pg_temp.as_user('00000000-0000-4000-8000-0000000f5102');
select pg_temp.ei_expect_error($q$select public.fin_economic_investigation_create('00000000-0000-4000-8000-0000000f5201','00000000-0000-4000-8000-0000000f5403',
  '{"objective_kind":"costs","title":"Custos pagos","as_of":"2026-11-30","request_key":"8a1f1f3e-0000-4000-8000-000000000001"}')$q$,'invalid legal entity');
-- Campos fora do contrato, corte futuro e objetivo desconhecido: recusados.
select pg_temp.ei_expect_error($q$select public.fin_economic_investigation_create('00000000-0000-4000-8000-0000000f5201','00000000-0000-4000-8000-0000000f5401',
  '{"objective_kind":"costs","title":"Custos pagos","as_of":"2026-11-30","request_key":"8a1f1f3e-0000-4000-8000-000000000001","organization_id":"00000000-0000-4000-8000-0000000f5202"}')$q$,'invalid investigation');
select pg_temp.ei_expect_error(format($q$select public.fin_economic_investigation_create('00000000-0000-4000-8000-0000000f5201','00000000-0000-4000-8000-0000000f5401',
  '{"objective_kind":"costs","title":"Custos pagos","as_of":"%s","request_key":"8a1f1f3e-0000-4000-8000-000000000001"}')$q$, current_date + 1),'invalid investigation');
select pg_temp.ei_expect_error($q$select public.fin_economic_investigation_create('00000000-0000-4000-8000-0000000f5201','00000000-0000-4000-8000-0000000f5401',
  '{"objective_kind":"marketing","title":"Custos pagos","as_of":"2026-11-30","request_key":"8a1f1f3e-0000-4000-8000-000000000001"}')$q$,'invalid investigation');
select pg_temp.put('inv', (public.fin_economic_investigation_create('00000000-0000-4000-8000-0000000f5201','00000000-0000-4000-8000-0000000f5401',
  '{"objective_kind":"costs","title":"Custos pagos no semestre","as_of":"2026-11-30","request_key":"8a1f1f3e-0000-4000-8000-000000000001","premises":{"window_business_days":21}}'))->>'id');
-- Repetição idempotente; mesma chave com conteúdo diferente é conflito.
do $$ begin
  if (public.fin_economic_investigation_create('00000000-0000-4000-8000-0000000f5201','00000000-0000-4000-8000-0000000f5401',
      '{"objective_kind":"costs","title":"Custos pagos no semestre","as_of":"2026-11-30","request_key":"8a1f1f3e-0000-4000-8000-000000000001","premises":{"window_business_days":21}}'))->>'id'
     is distinct from pg_temp.fx('inv') then raise exception 'create not idempotent'; end if;
end $$;
select pg_temp.ei_expect_error($q$select public.fin_economic_investigation_create('00000000-0000-4000-8000-0000000f5201','00000000-0000-4000-8000-0000000f5401',
  '{"objective_kind":"costs","title":"Outro título","as_of":"2026-11-30","request_key":"8a1f1f3e-0000-4000-8000-000000000001"}')$q$,'investigation conflict');

-- 2. Leitura: viewer lê; outra organização e gerente fora do escopo não veem.
select pg_temp.as_user('00000000-0000-4000-8000-0000000f5103');
do $$ begin if (select count(*) from public.fin_economic_investigations where id = pg_temp.fx('inv')::uuid) <> 1 then raise exception 'viewer cannot read'; end if; end $$;
select pg_temp.as_user('00000000-0000-4000-8000-0000000f5105');
do $$ begin if exists (select 1 from public.fin_economic_investigations where id = pg_temp.fx('inv')::uuid) then raise exception 'cross-tenant read'; end if; end $$;
select pg_temp.as_user('00000000-0000-4000-8000-0000000f5106');
do $$ begin if exists (select 1 from public.fin_economic_investigations where id = pg_temp.fx('inv')::uuid) then raise exception 'cross-entity read'; end if; end $$;

-- 3. Etapas: só por atestação; dono, prazo, uso único, versão.
select pg_temp.as_user('00000000-0000-4000-8000-0000000f5102');
do $$ declare r jsonb; begin
  r := pg_temp.ei_record(pg_temp.fx('inv')::uuid, 1);
  if (r->>'seq')::int <> 1 or (r->>'version')::int <> 2 or (r->>'result_hash') !~ '^[a-f0-9]{64}$' then raise exception 'first step %', r; end if;
end $$;
-- Versão lida antiga: conflito (concorrência otimista); nada gravado.
select pg_temp.ei_expect_error(format('select pg_temp.ei_record(%L, 1)', pg_temp.fx('inv')),'investigation version conflict');
do $$ begin if (select count(*) from public.fin_economic_investigation_steps where investigation_id = pg_temp.fx('inv')::uuid) <> 1 then raise exception 'stale write recorded'; end if; end $$;
-- Atestação de outra pessoa não é consumida por quem não é o dono.
select pg_temp.put('foreign', pg_temp.ei_attest(pg_temp.fx('inv')::uuid, 2, 'get_facilities', 'ok', '00000000-0000-4000-8000-0000000f5104')::text);
select pg_temp.ei_expect_error(format('select public.fin_economic_investigation_record_step(%L)', pg_temp.fx('foreign')),'investigation attestation invalid');
-- Uso único: a mesma atestação não grava duas vezes.
select pg_temp.put('once', pg_temp.ei_attest(pg_temp.fx('inv')::uuid, 2, 'get_facilities')::text);
select public.fin_economic_investigation_record_step(pg_temp.fx('once')::uuid);
select pg_temp.ei_expect_error(format('select public.fin_economic_investigation_record_step(%L)', pg_temp.fx('once')),'investigation attestation invalid');
-- Atestação vencida: recusada.
reset role;
update public.fin_economic_investigation_attestations set created_at = now() - interval '3 minutes', expires_at = now() - interval '1 minute' where id = pg_temp.fx('foreign')::uuid;
insert into ei_fixture values ('expired', pg_temp.fx('foreign'));
update public.fin_economic_investigation_attestations set actor_id = '00000000-0000-4000-8000-0000000f5102' where id = pg_temp.fx('expired')::uuid;
set role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-0000000f5102');
select pg_temp.ei_expect_error(format('select public.fin_economic_investigation_record_step(%L)', pg_temp.fx('expired')),'investigation attestation invalid');
-- Etapa com erro registra o código; etapa sem cobertura também entra.
select pg_temp.ei_record(pg_temp.fx('inv')::uuid, pg_temp.ei_version(pg_temp.fx('inv')::uuid), 'get_fx_exposures', 'error');
select pg_temp.ei_record(pg_temp.fx('inv')::uuid, pg_temp.ei_version(pg_temp.fx('inv')::uuid), 'get_covenants', 'no_coverage');
do $$ begin
  if (select string_agg(seq || ':' || tool || ':' || status, ',' order by seq) from public.fin_economic_investigation_steps where investigation_id = pg_temp.fx('inv')::uuid)
     <> '1:get_realized_payments:ok,2:get_facilities:ok,3:get_fx_exposures:error,4:get_covenants:no_coverage' then raise exception 'step order'; end if;
  if (select error_code from public.fin_economic_investigation_steps where investigation_id = pg_temp.fx('inv')::uuid and seq = 3) <> 'source_unavailable' then raise exception 'error code lost'; end if;
  if exists (select 1 from public.fin_economic_investigation_steps where investigation_id = pg_temp.fx('inv')::uuid
     and (organization_id <> '00000000-0000-4000-8000-0000000f5201' or legal_entity_id <> '00000000-0000-4000-8000-0000000f5401' or as_of <> '2026-11-30' or premises_version <> 1))
  then raise exception 'step scope not fixed by the investigation'; end if;
  if exists (select 1 from public.fin_economic_investigation_steps where investigation_id = pg_temp.fx('inv')::uuid
     and result_hash <> public.fin_economic_investigation_hash(result)) then raise exception 'result hash not server-computed'; end if;
  if exists (select 1 from public.fin_economic_investigation_steps s join public.fin_economic_investigations i on i.id = s.investigation_id
     where s.investigation_id = pg_temp.fx('inv')::uuid and s.premises_hash <> public.fin_economic_investigation_hash(i.premises))
  then raise exception 'premises hash not taken from the investigation'; end if;
end $$;
-- Viewer não grava etapa (mesmo com atestação própria).
select pg_temp.as_user('00000000-0000-4000-8000-0000000f5103');
select pg_temp.ei_expect_error(format('select pg_temp.ei_record(%L, %s)', pg_temp.fx('inv'), pg_temp.ei_version(pg_temp.fx('inv')::uuid)),'forbidden');
-- Outra organização: nem encontra.
select pg_temp.as_user('00000000-0000-4000-8000-0000000f5105');
select pg_temp.ei_expect_error(format('select pg_temp.ei_record(%L, %s)', pg_temp.fx('inv'), pg_temp.ei_version(pg_temp.fx('inv')::uuid)),'investigation not found');
select pg_temp.ei_expect_error(format('select public.fin_economic_investigation_transition(%L, %s, %L)', pg_temp.fx('inv'), pg_temp.ei_version(pg_temp.fx('inv')::uuid), 'pause'),'investigation not found');
-- Gerente fora do escopo da entidade A: nem encontra.
select pg_temp.as_user('00000000-0000-4000-8000-0000000f5106');
select pg_temp.ei_expect_error(format('select public.fin_economic_investigation_transition(%L, %s, %L)', pg_temp.fx('inv'), pg_temp.ei_version(pg_temp.fx('inv')::uuid), 'pause'),'investigation not found');

-- Limite de etapas por investigação: a 201ª é recusada (protege contra repetição sem fim).
select pg_temp.as_user('00000000-0000-4000-8000-0000000f5102');
select pg_temp.put('inv_limit', (public.fin_economic_investigation_create('00000000-0000-4000-8000-0000000f5201','00000000-0000-4000-8000-0000000f5401',
  '{"objective_kind":"risk","title":"Limite de etapas","as_of":"2026-11-30","request_key":"8a1f1f3e-0000-4000-8000-0000000000aa"}'))->>'id');
do $$ begin
  for i in 1..200 loop perform pg_temp.ei_record(pg_temp.fx('inv_limit')::uuid, pg_temp.ei_version(pg_temp.fx('inv_limit')::uuid)); end loop;
end $$;
select pg_temp.ei_expect_error(format('select pg_temp.ei_record(%L, %s)', pg_temp.fx('inv_limit'), pg_temp.ei_version(pg_temp.fx('inv_limit')::uuid)),'investigation step limit');

-- 4. Imutabilidade: nem o dono altera ou apaga etapa (sem privilégio e com gatilho).
select pg_temp.as_user('00000000-0000-4000-8000-0000000f5102');
select pg_temp.ei_expect_error(format('update public.fin_economic_investigation_steps set status = %L where investigation_id = %L', 'ok', pg_temp.fx('inv')),'permission denied');
select pg_temp.ei_expect_error(format('delete from public.fin_economic_investigation_steps where investigation_id = %L', pg_temp.fx('inv')),'permission denied');
reset role;
select pg_temp.ei_expect_error(format('update public.fin_economic_investigation_steps set status = %L where investigation_id = %L and seq = 3', 'ok', pg_temp.fx('inv')),'immutable');
set role authenticated;

-- 5. Interromper e retomar: etapa não entra com a investigação interrompida.
select pg_temp.as_user('00000000-0000-4000-8000-0000000f5102');
select public.fin_economic_investigation_transition(pg_temp.fx('inv')::uuid, pg_temp.ei_version(pg_temp.fx('inv')::uuid), 'pause');
select pg_temp.ei_expect_error(format('select pg_temp.ei_record(%L, %s)', pg_temp.fx('inv'), pg_temp.ei_version(pg_temp.fx('inv')::uuid)),'investigation state conflict');
select pg_temp.ei_expect_error(format('select public.fin_economic_investigation_transition(%L, %s, %L)', pg_temp.fx('inv'), pg_temp.ei_version(pg_temp.fx('inv')::uuid), 'pause'),'investigation state conflict');
select public.fin_economic_investigation_transition(pg_temp.fx('inv')::uuid, pg_temp.ei_version(pg_temp.fx('inv')::uuid), 'resume');

-- 6. Premissas: nova versão; atestação emitida antes da mudança não grava; etapas antigas ficam na versão antiga.
select pg_temp.put('before_premises', pg_temp.ei_attest(pg_temp.fx('inv')::uuid, pg_temp.ei_version(pg_temp.fx('inv')::uuid), 'get_facilities')::text);
do $$ declare r jsonb; begin
  r := public.fin_economic_investigation_set_premises(pg_temp.fx('inv')::uuid, pg_temp.ei_version(pg_temp.fx('inv')::uuid), '{"window_business_days":22}');
  if (r->>'premises_version')::int <> 2 or (r->>'changed')::boolean is not true then raise exception 'premises not versioned %', r; end if;
  r := public.fin_economic_investigation_set_premises(pg_temp.fx('inv')::uuid, pg_temp.ei_version(pg_temp.fx('inv')::uuid), '{"window_business_days":22}');
  if (r->>'changed')::boolean then raise exception 'same premises bumped version'; end if;
end $$;
select pg_temp.ei_expect_error(format('select public.fin_economic_investigation_record_step(%L)', pg_temp.fx('before_premises')),'investigation version conflict');
select pg_temp.ei_record(pg_temp.fx('inv')::uuid, pg_temp.ei_version(pg_temp.fx('inv')::uuid), 'get_realized_payments');
do $$ begin
  if (select premises_version from public.fin_economic_investigation_steps where investigation_id = pg_temp.fx('inv')::uuid and seq = 1) <> 1
     or (select premises_version from public.fin_economic_investigation_steps where investigation_id = pg_temp.fx('inv')::uuid and seq = 5) <> 2 then raise exception 'premises version per step'; end if;
  if (select premises_hash from public.fin_economic_investigation_steps where investigation_id = pg_temp.fx('inv')::uuid and seq = 1)
     = (select premises_hash from public.fin_economic_investigation_steps where investigation_id = pg_temp.fx('inv')::uuid and seq = 5)
     or (select premises_hash from public.fin_economic_investigation_steps where investigation_id = pg_temp.fx('inv')::uuid and seq = 5)
     <> public.fin_economic_investigation_hash('{"window_business_days":22}'::jsonb) then raise exception 'premises hash per step'; end if;
end $$;
select pg_temp.ei_expect_error(format('select public.fin_economic_investigation_set_premises(%L, %s, %L)', pg_temp.fx('inv'), pg_temp.ei_version(pg_temp.fx('inv')::uuid), '[1,2]'),'invalid investigation');

-- 7. Consolidar: resumo calculado no banco; terminal; atualização exige nova investigação que a substitui.
select pg_temp.as_user('00000000-0000-4000-8000-0000000f5104');
do $$ declare r jsonb; begin
  r := public.fin_economic_investigation_transition(pg_temp.fx('inv')::uuid, pg_temp.ei_version(pg_temp.fx('inv')::uuid), 'consolidate');
  if r->>'state' <> 'consolidated' or (r#>>'{consolidation,steps}')::int <> 5 or (r#>>'{consolidation,ok}')::int <> 3 or (r#>>'{consolidation,error}')::int <> 1
     or (r#>>'{consolidation,stale_premises}')::int <> 4 or (r#>>'{consolidation,results_digest}') !~ '^[a-f0-9]{64}$' then raise exception 'consolidation %', r; end if;
end $$;
select pg_temp.ei_expect_error(format('select pg_temp.ei_record(%L, %s)', pg_temp.fx('inv'), pg_temp.ei_version(pg_temp.fx('inv')::uuid)),'investigation state conflict');
select pg_temp.ei_expect_error(format('select public.fin_economic_investigation_transition(%L, %s, %L, %L)', pg_temp.fx('inv'), pg_temp.ei_version(pg_temp.fx('inv')::uuid), 'cancel', 'Encerrar'),'investigation state conflict');
select pg_temp.ei_expect_error(format('select public.fin_economic_investigation_set_premises(%L, %s, %L)', pg_temp.fx('inv'), pg_temp.ei_version(pg_temp.fx('inv')::uuid), '{}'),'investigation state conflict');
select pg_temp.put('inv2', (public.fin_economic_investigation_create('00000000-0000-4000-8000-0000000f5201','00000000-0000-4000-8000-0000000f5401',
  jsonb_build_object('objective_kind','costs','title','Custos pagos — atualização','as_of','2026-12-10','request_key','8a1f1f3e-0000-4000-8000-000000000002','supersedes_id',pg_temp.fx('inv'))))->>'id');
-- Substituir uma investigação de outra entidade ou ainda aberta: recusado.
select pg_temp.ei_expect_error(format($q$select public.fin_economic_investigation_create('00000000-0000-4000-8000-0000000f5201','00000000-0000-4000-8000-0000000f5402',
  '{"objective_kind":"costs","title":"Outra entidade","as_of":"2026-12-10","request_key":"8a1f1f3e-0000-4000-8000-000000000003","supersedes_id":"%s"}')$q$, pg_temp.fx('inv')),'invalid investigation');
select pg_temp.ei_expect_error(format($q$select public.fin_economic_investigation_create('00000000-0000-4000-8000-0000000f5201','00000000-0000-4000-8000-0000000f5401',
  '{"objective_kind":"costs","title":"Substitui aberta","as_of":"2026-12-10","request_key":"8a1f1f3e-0000-4000-8000-000000000004","supersedes_id":"%s"}')$q$, pg_temp.fx('inv2')),'invalid investigation');
-- Consolidar sem resultado: recusado. Cancelar exige motivo; cancelada é terminal.
select pg_temp.ei_expect_error(format('select public.fin_economic_investigation_transition(%L, %s, %L)', pg_temp.fx('inv2'), pg_temp.ei_version(pg_temp.fx('inv2')::uuid), 'consolidate'),'investigation without results');
select pg_temp.ei_expect_error(format('select public.fin_economic_investigation_transition(%L, %s, %L)', pg_temp.fx('inv2'), pg_temp.ei_version(pg_temp.fx('inv2')::uuid), 'cancel'),'invalid investigation');
select pg_temp.ei_expect_error(format('select public.fin_economic_investigation_transition(%L, %s, %L)', pg_temp.fx('inv2'), pg_temp.ei_version(pg_temp.fx('inv2')::uuid), 'approve'),'invalid investigation');
select public.fin_economic_investigation_transition(pg_temp.fx('inv2')::uuid, pg_temp.ei_version(pg_temp.fx('inv2')::uuid), 'cancel', 'Escopo trocado pela tesouraria');
select pg_temp.ei_expect_error(format('select public.fin_economic_investigation_transition(%L, %s, %L)', pg_temp.fx('inv2'), pg_temp.ei_version(pg_temp.fx('inv2')::uuid), 'resume'),'investigation state conflict');

-- 8. Revogação: quem perde o vínculo deixa de ler e de escrever; evidência antiga segue legível para quem tem acesso.
reset role;
delete from public.fin_members where user_id = '00000000-0000-4000-8000-0000000f5102';
set role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-0000000f5102');
do $$ begin
  if exists (select 1 from public.fin_economic_investigations where id = pg_temp.fx('inv')::uuid)
     or exists (select 1 from public.fin_economic_investigation_steps where investigation_id = pg_temp.fx('inv')::uuid) then raise exception 'revoked member still reads'; end if;
end $$;
select pg_temp.ei_expect_error($q$select public.fin_economic_investigation_create('00000000-0000-4000-8000-0000000f5201','00000000-0000-4000-8000-0000000f5401',
  '{"objective_kind":"risk","title":"Depois da revogação","as_of":"2026-11-30","request_key":"8a1f1f3e-0000-4000-8000-000000000005"}')$q$,'forbidden');
select pg_temp.as_user('00000000-0000-4000-8000-0000000f5103');
do $$ begin
  if (select count(*) from public.fin_economic_investigation_steps where investigation_id = pg_temp.fx('inv')::uuid) <> 5 then raise exception 'old evidence lost for authorized reader'; end if;
end $$;

-- 9. Trilha e exportação: eventos sem valores; investigação e etapas no export, atestações fora.
reset role;
do $$ begin
  if (select count(*) from public.fin_events where entity_type = 'economic_investigation' and entity_id = pg_temp.fx('inv')::uuid) < 9 then raise exception 'audit trail missing'; end if;
  if exists (select 1 from public.fin_events where entity_type = 'economic_investigation' and metadata::text ~ 'Juros pagos') then raise exception 'values leaked into events'; end if;
  if not exists (select 1 from public.fin_governance_export_datasets() where dataset = 'economic_investigations')
     or not exists (select 1 from public.fin_governance_export_datasets() where dataset = 'economic_investigation_steps')
     or exists (select 1 from public.fin_governance_export_datasets() where query ~ 'attestations') then raise exception 'governance export'; end if;
  if not exists (select 1 from public.fin_governance_export_datasets() where dataset = 'facility_payments') then raise exception 'export regressed'; end if;
  if (select value from public.fin_settings where key = 'schema_version') not in ('financial-economic-investigations-1', 'financial-economic-investigation-origins-1') then raise exception 'schema marker'; end if;
end $$;
rollback;

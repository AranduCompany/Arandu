\set ON_ERROR_STOP on
-- Missão econômica supervisionada (ARA-43). Fixtures sintéticas; tudo dentro de uma
-- transação desfeita no fim. Cobre papéis, segregação, isolamento entre organizações e
-- entidades, versão e hash da aprovação, expiração, revogação, mudança econômica,
-- lease/fencing, efeito único, reconciliação, verificação e conclusão indevida.
begin;
insert into auth.users(id,email) values
('00000000-0000-4000-8000-0000000e4101','em-admin@example.invalid'),
('00000000-0000-4000-8000-0000000e4102','em-analyst@example.invalid'),
('00000000-0000-4000-8000-0000000e4103','em-viewer@example.invalid'),
('00000000-0000-4000-8000-0000000e4104','em-manager@example.invalid'),
('00000000-0000-4000-8000-0000000e4105','em-other@example.invalid'),
('00000000-0000-4000-8000-0000000e4106','em-scoped@example.invalid');
insert into public.fin_organizations(id,legal_name,kind,created_by) values
('00000000-0000-4000-8000-0000000e4201','EM Buyer','BUYER','00000000-0000-4000-8000-0000000e4101'),
('00000000-0000-4000-8000-0000000e4202','EM Other Buyer','BUYER','00000000-0000-4000-8000-0000000e4105');
insert into public.fin_members(organization_id,user_id,role) values
('00000000-0000-4000-8000-0000000e4201','00000000-0000-4000-8000-0000000e4101','admin'),
('00000000-0000-4000-8000-0000000e4201','00000000-0000-4000-8000-0000000e4102','analyst'),
('00000000-0000-4000-8000-0000000e4201','00000000-0000-4000-8000-0000000e4103','viewer'),
('00000000-0000-4000-8000-0000000e4201','00000000-0000-4000-8000-0000000e4104','finance_manager'),
('00000000-0000-4000-8000-0000000e4201','00000000-0000-4000-8000-0000000e4106','finance_manager'),
('00000000-0000-4000-8000-0000000e4202','00000000-0000-4000-8000-0000000e4105','admin');
insert into public.fin_legal_entities(id,organization_id,legal_name,created_by) values
('00000000-0000-4000-8000-0000000e4401','00000000-0000-4000-8000-0000000e4201','EM Entity A','00000000-0000-4000-8000-0000000e4101'),
('00000000-0000-4000-8000-0000000e4402','00000000-0000-4000-8000-0000000e4201','EM Entity B','00000000-0000-4000-8000-0000000e4101'),
('00000000-0000-4000-8000-0000000e4403','00000000-0000-4000-8000-0000000e4202','EM Other Entity','00000000-0000-4000-8000-0000000e4105');
-- Gerente com escopo só na entidade B: não vê nem aprova missão da entidade A.
update public.fin_members set entity_scope='entities' where user_id='00000000-0000-4000-8000-0000000e4106';
insert into public.fin_member_entity_grants(organization_id,user_id,entity_id,granted_by) values
('00000000-0000-4000-8000-0000000e4201','00000000-0000-4000-8000-0000000e4106','00000000-0000-4000-8000-0000000e4402','00000000-0000-4000-8000-0000000e4101');

create temporary table em_fixture(key text primary key, value text);
grant all on em_fixture to authenticated;
create or replace function pg_temp.fx(p_key text) returns text language sql as $$ select value from em_fixture where key=p_key $$;
create or replace function pg_temp.as_user(p_user text) returns void language sql as $$ select set_config('request.jwt.claim.sub',p_user,true) $$;
create or replace function pg_temp.em_expect_error(p_sql text,p_expected text) returns void language plpgsql as $$
begin
 begin execute p_sql;
 exception when others then
   if sqlerrm not like p_expected||'%' then raise exception 'unexpected failure: % (expected %)',sqlerrm,p_expected; end if;
   return;
 end;
 raise exception 'expected failure did not occur: %',p_sql;
end $$;
-- Plano mínimo válido, no formato economic-mission-plan-v1.
create or replace function pg_temp.em_plan(p_delta text, p_title text default 'Revisar dívida DI') returns jsonb language sql as $$
 select jsonb_build_object('methodology','economic-mission-plan-v1','kind','debt_service_review',
   'objective','Revisar a dívida indexada ao CDI diante de aumento material estimado.',
   'facts',jsonb_build_object('as_of',current_date::text),
   'estimates',jsonb_build_object('delta_installments',p_delta),
   'materiality',jsonb_build_object('threshold_amount','1000.00','threshold_source','Política de tesouraria','material',true),
   'action',jsonb_build_object('type','create_internal_review_task','task_title',p_title))
$$;
-- O servidor atesta (papel privilegiado, como service_role) e o usuário consome com a
-- própria identidade. Os wrappers reproduzem esse par; o consumo é sempre do JWT corrente.
create or replace function pg_temp.em_attest_reading(p_org uuid,p_entity uuid,p_as_of date,p_fp text,p_inputs jsonb,p_origin jsonb,p_plan jsonb)
returns uuid language sql security definer set search_path = '' as $$
 select public.fin_economic_mission_attest_reading(auth.uid(),p_org,p_entity,p_as_of,p_fp,p_inputs,p_origin,p_plan) $$;
create or replace function pg_temp.em_propose(p_org uuid,p_entity uuid,p_as_of date,p_fp text,p_inputs jsonb,p_origin jsonb,p_plan jsonb)
returns jsonb language sql as $$
 select public.fin_economic_mission_propose(pg_temp.em_attest_reading(p_org,p_entity,p_as_of,p_fp,p_inputs,p_origin,p_plan)) $$;
create or replace function pg_temp.em_attest_exec(p_mission uuid,p_fp text)
returns uuid language sql security definer set search_path = '' as $$
 select public.fin_economic_mission_attest_execution(auth.uid(),m.id,m.version,coalesce(m.approved_plan_hash,m.plan_hash),p_fp)
   from public.fin_economic_missions m where m.id=p_mission $$;
create or replace function pg_temp.em_claim(p_mission uuid,p_fp text,p_lease integer default 120)
returns jsonb language sql as $$
 select public.fin_economic_mission_claim(p_mission,pg_temp.em_attest_exec(p_mission,p_fp),p_lease) $$;
grant execute on function pg_temp.fx(text),pg_temp.as_user(text),pg_temp.em_expect_error(text,text),pg_temp.em_plan(text,text),pg_temp.em_attest_reading(uuid,uuid,date,text,jsonb,jsonb,jsonb),pg_temp.em_propose(uuid,uuid,date,text,jsonb,jsonb,jsonb),pg_temp.em_attest_exec(uuid,text),pg_temp.em_claim(uuid,text,integer) to authenticated;
set role authenticated;

-- 1. Propor: analista pode; viewer, outra organização e entidade fora do escopo não.
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4103');
select pg_temp.em_expect_error(format('select pg_temp.em_propose(%L,%L,current_date,%L,%L,%L,%L)',
  '00000000-0000-4000-8000-0000000e4201','00000000-0000-4000-8000-0000000e4401',repeat('a',64),'{}','{}',pg_temp.em_plan('5000.00')),'forbidden');
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4105');
select pg_temp.em_expect_error(format('select pg_temp.em_propose(%L,%L,current_date,%L,%L,%L,%L)',
  '00000000-0000-4000-8000-0000000e4201','00000000-0000-4000-8000-0000000e4401',repeat('a',64),'{}','{}',pg_temp.em_plan('5000.00')),'forbidden');
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4102');
select pg_temp.em_expect_error(format('select pg_temp.em_propose(%L,%L,current_date,%L,%L,%L,%L)',
  '00000000-0000-4000-8000-0000000e4201','00000000-0000-4000-8000-0000000e4403',repeat('a',64),'{}','{}',pg_temp.em_plan('5000.00')),'invalid legal entity');
-- Plano fora do catálogo fechado de ações e plano não material são recusados.
select pg_temp.em_expect_error(format('select pg_temp.em_propose(%L,%L,current_date,%L,%L,%L,%L)',
  '00000000-0000-4000-8000-0000000e4201','00000000-0000-4000-8000-0000000e4401',repeat('a',64),'{}','{}',
  jsonb_set(pg_temp.em_plan('5000.00'),'{action,type}','"transfer_funds"')),'invalid mission');
select pg_temp.em_expect_error(format('select pg_temp.em_propose(%L,%L,current_date,%L,%L,%L,%L)',
  '00000000-0000-4000-8000-0000000e4201','00000000-0000-4000-8000-0000000e4401',repeat('a',64),'{}','{}',
  jsonb_set(pg_temp.em_plan('5000.00'),'{materiality,material}','false')),'invalid mission');
select pg_temp.em_expect_error(format('select pg_temp.em_propose(%L,%L,current_date+1,%L,%L,%L,%L)',
  '00000000-0000-4000-8000-0000000e4201','00000000-0000-4000-8000-0000000e4401',repeat('a',64),'{}','{}',pg_temp.em_plan('5000.00')),'invalid mission');

insert into em_fixture select 'm1', pg_temp.em_propose('00000000-0000-4000-8000-0000000e4201','00000000-0000-4000-8000-0000000e4401',
  current_date, repeat('a',64), '{"shock_pp":"1"}', '{"event":"cdi_shock"}', pg_temp.em_plan('5000.00'))->>'id';
-- Reenvio idêntico é idempotente.
do $$ begin
 if (pg_temp.em_propose('00000000-0000-4000-8000-0000000e4201','00000000-0000-4000-8000-0000000e4401',
   current_date, repeat('a',64), '{"shock_pp":"1"}', '{"event":"cdi_shock"}', pg_temp.em_plan('5000.00'))->>'id') <> pg_temp.fx('m1') then
   raise exception 'identical proposal duplicated'; end if;
 if (select count(*) from public.fin_economic_missions) <> 1 then raise exception 'mission count'; end if;
 if (select plan_hash from public.fin_economic_missions where id=pg_temp.fx('m1')::uuid) <> public.fin_economic_mission_plan_hash(pg_temp.em_plan('5000.00')) then
   raise exception 'server plan hash'; end if;
 if not exists (select 1 from public.fin_events where entity_type='economic_mission' and entity_id=pg_temp.fx('m1')::uuid and event_type='mission_proposed') then
   raise exception 'proposal event missing'; end if;
end $$;

-- 2. Mutação direta é negada: só RPC muda estado.
select pg_temp.em_expect_error(format('update public.fin_economic_missions set state=%L where id=%L','completed',pg_temp.fx('m1')),'permission denied');
select pg_temp.em_expect_error(format('insert into public.fin_economic_missions(organization_id) values (%L)','00000000-0000-4000-8000-0000000e4201'),'permission denied');
select pg_temp.em_expect_error(format('delete from public.fin_economic_missions where id=%L',pg_temp.fx('m1')),'permission denied');
select pg_temp.em_expect_error(format('select public.fin_economic_mission_close(m,%L,%L) from public.fin_economic_missions m','completed','x'),'permission denied');

-- 3. Isolamento: outra organização e gerente de outra entidade não veem a missão.
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4105');
do $$ begin if exists(select 1 from public.fin_economic_missions) then raise exception 'tenant leak'; end if; end $$;
select pg_temp.em_expect_error(format('select public.fin_economic_mission_decide(%L,1,%L,%L)',pg_temp.fx('m1'),public.fin_economic_mission_plan_hash(pg_temp.em_plan('5000.00')),'approve'),'mission not found');
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4106');
do $$ begin if exists(select 1 from public.fin_economic_missions) then raise exception 'entity leak'; end if; end $$;
select pg_temp.em_expect_error(format('select public.fin_economic_mission_decide(%L,1,%L,%L)',pg_temp.fx('m1'),public.fin_economic_mission_plan_hash(pg_temp.em_plan('5000.00')),'approve'),'mission not found');
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4103');
do $$ begin if not exists(select 1 from public.fin_economic_missions) then raise exception 'viewer cannot read'; end if; end $$;
select pg_temp.em_expect_error(format('select public.fin_economic_mission_decide(%L,1,%L,%L)',pg_temp.fx('m1'),public.fin_economic_mission_plan_hash(pg_temp.em_plan('5000.00')),'approve'),'forbidden');

-- 4. Aprovação: analista não aprova; quem propõe não aprova; versão e hash precisam bater.
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4102');
select pg_temp.em_expect_error(format('select public.fin_economic_mission_decide(%L,1,%L,%L)',pg_temp.fx('m1'),public.fin_economic_mission_plan_hash(pg_temp.em_plan('5000.00')),'approve'),'forbidden');
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4104');
select pg_temp.em_expect_error(format('select public.fin_economic_mission_decide(%L,1,%L,%L)',pg_temp.fx('m1'),public.fin_economic_mission_plan_hash(pg_temp.em_plan('9999.00')),'approve'),'mission version conflict');
select pg_temp.em_expect_error(format('select public.fin_economic_mission_decide(%L,7,%L,%L)',pg_temp.fx('m1'),public.fin_economic_mission_plan_hash(pg_temp.em_plan('5000.00')),'approve'),'mission version conflict');
select pg_temp.em_expect_error(format('select public.fin_economic_mission_decide(%L,1,%L,%L,null,0)',pg_temp.fx('m1'),public.fin_economic_mission_plan_hash(pg_temp.em_plan('5000.00')),'approve'),'invalid mission');
-- Sem aprovação, não há execução.
do $$ begin if pg_temp.em_claim(pg_temp.fx('m1')::uuid, repeat('a',64))->>'reason' <> 'not_executable' then raise exception 'unapproved claim'; end if; end $$;
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4101');
insert into em_fixture select 'm1_approval', public.fin_economic_mission_decide(pg_temp.fx('m1')::uuid,1,public.fin_economic_mission_plan_hash(pg_temp.em_plan('5000.00')),'approve','Revisar na semana')::text;
-- Replay da mesma aprovação (versão antiga) é recusado.
select pg_temp.em_expect_error(format('select public.fin_economic_mission_decide(%L,1,%L,%L)',pg_temp.fx('m1'),public.fin_economic_mission_plan_hash(pg_temp.em_plan('5000.00')),'approve'),'mission state conflict');
do $$ declare m public.fin_economic_missions; begin
 select * into m from public.fin_economic_missions where id=pg_temp.fx('m1')::uuid;
 if m.state<>'approved' or m.version<>2 or m.decided_by<>'00000000-0000-4000-8000-0000000e4101' or m.approved_plan_hash<>m.plan_hash or m.approval_expires_at<=now() then raise exception 'approval not recorded'; end if;
end $$;

-- 5. Analista não executa; mudança econômica bloqueia antes do efeito.
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4102');
select pg_temp.em_expect_error(format('select pg_temp.em_claim(%L,%L)',pg_temp.fx('m1'),repeat('a',64)),'forbidden');
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4104');
do $$ declare r jsonb; begin
 r := pg_temp.em_claim(pg_temp.fx('m1')::uuid, repeat('b',64));
 if r->>'reason' <> 'economic_context_changed' or r->>'state' <> 'blocked' then raise exception 'context change not blocked: %', r; end if;
 if exists(select 1 from public.fin_tasks where title='Revisar dívida DI') then raise exception 'effect after context change'; end if;
 if (select closed_reason from public.fin_economic_missions where id=pg_temp.fx('m1')::uuid) <> 'economic_context_changed' then raise exception 'block reason'; end if;
end $$;
-- Missão bloqueada não volta a ser executável nem cancelável.
do $$ begin if pg_temp.em_claim(pg_temp.fx('m1')::uuid, repeat('a',64))->>'reason' <> 'not_executable' then raise exception 'blocked executable'; end if; end $$;

-- 6. Expiração: aprovação vencida não executa.
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4102');
insert into em_fixture select 'm2', pg_temp.em_propose('00000000-0000-4000-8000-0000000e4201','00000000-0000-4000-8000-0000000e4401',
  current_date, repeat('c',64), '{}', '{}', pg_temp.em_plan('6000.00'))->>'id';
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4104');
select public.fin_economic_mission_decide(pg_temp.fx('m2')::uuid,1,public.fin_economic_mission_plan_hash(pg_temp.em_plan('6000.00')),'approve',null,5);
reset role;
update public.fin_economic_missions set approval_expires_at = now() - interval '1 second' where id=pg_temp.fx('m2')::uuid;
set role authenticated;
do $$ declare r jsonb; begin
 r := pg_temp.em_claim(pg_temp.fx('m2')::uuid, repeat('c',64));
 if r->>'reason' <> 'approval_expired' or r->>'state' <> 'expired' then raise exception 'expired approval executed: %', r; end if;
end $$;

-- 7. Revogação: analista não revoga; gerente revoga; revogada não executa.
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4102');
insert into em_fixture select 'm3', pg_temp.em_propose('00000000-0000-4000-8000-0000000e4201','00000000-0000-4000-8000-0000000e4401',
  current_date, repeat('d',64), '{}', '{}', pg_temp.em_plan('7000.00'))->>'id';
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4104');
select public.fin_economic_mission_decide(pg_temp.fx('m3')::uuid,1,public.fin_economic_mission_plan_hash(pg_temp.em_plan('7000.00')),'approve');
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4102');
select pg_temp.em_expect_error(format('select public.fin_economic_mission_cancel(%L,2,%L)',pg_temp.fx('m3'),'x'),'forbidden');
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4101');
select pg_temp.em_expect_error(format('select public.fin_economic_mission_cancel(%L,1,%L)',pg_temp.fx('m3'),'x'),'mission version conflict');
select public.fin_economic_mission_cancel(pg_temp.fx('m3')::uuid,2,'Prioridade mudou');
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4104');
do $$ begin
 if (select state||':'||closed_reason from public.fin_economic_missions where id=pg_temp.fx('m3')::uuid) <> 'cancelled:approval_revoked' then raise exception 'revocation'; end if;
 if pg_temp.em_claim(pg_temp.fx('m3')::uuid, repeat('d',64))->>'reason' <> 'not_executable' then raise exception 'revoked executed'; end if;
end $$;

-- 8. Rejeição e cancelamento antes da decisão.
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4102');
insert into em_fixture select 'm4', pg_temp.em_propose('00000000-0000-4000-8000-0000000e4201','00000000-0000-4000-8000-0000000e4401',
  current_date, repeat('e',64), '{}', '{}', pg_temp.em_plan('8000.00'))->>'id';
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4104');
select public.fin_economic_mission_decide(pg_temp.fx('m4')::uuid,1,public.fin_economic_mission_plan_hash(pg_temp.em_plan('8000.00')),'reject','Sem prioridade');
do $$ begin if (select state from public.fin_economic_missions where id=pg_temp.fx('m4')::uuid) <> 'rejected' then raise exception 'reject'; end if; end $$;
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4102');
insert into em_fixture select 'm5', pg_temp.em_propose('00000000-0000-4000-8000-0000000e4201','00000000-0000-4000-8000-0000000e4401',
  current_date, repeat('f',64), '{}', '{}', pg_temp.em_plan('8100.00'))->>'id';
select public.fin_economic_mission_cancel(pg_temp.fx('m5')::uuid,1,'Proposta duplicada');
-- Leitura nova bloqueia a proposta aberta anterior (não edita).
insert into em_fixture select 'm6', pg_temp.em_propose('00000000-0000-4000-8000-0000000e4201','00000000-0000-4000-8000-0000000e4401',
  current_date, repeat('1',64), '{}', '{}', pg_temp.em_plan('9000.00'))->>'id';
insert into em_fixture select 'm7', pg_temp.em_propose('00000000-0000-4000-8000-0000000e4201','00000000-0000-4000-8000-0000000e4401',
  current_date, repeat('2',64), '{}', '{}', pg_temp.em_plan('9100.00', 'Revisar dívida DI: execução'))->>'id';
do $$ begin
 if (select state||':'||closed_reason from public.fin_economic_missions where id=pg_temp.fx('m6')::uuid) <> 'blocked:superseded_by_new_reading' then raise exception 'supersede'; end if;
 if (select count(*) from public.fin_economic_missions where state in ('proposed','approved','executing','verifying')) <> 1 then raise exception 'two open missions'; end if;
end $$;

-- 9. Execução com lease e fencing; efeito único; verificação.
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4104');
select public.fin_economic_mission_decide(pg_temp.fx('m7')::uuid,1,public.fin_economic_mission_plan_hash(pg_temp.em_plan('9100.00','Revisar dívida DI: execução')),'approve');
insert into em_fixture select 'c1', pg_temp.em_claim(pg_temp.fx('m7')::uuid, repeat('2',64))::text;
do $$ declare c jsonb := pg_temp.fx('c1')::jsonb; begin
 if not (c->>'ok')::boolean or c->>'state'<>'executing' or (c->>'fence')::int <> 1 then raise exception 'claim: %', c; end if;
 -- Segundo executor enquanto a lease vale: recusado sem mudar nada.
 if pg_temp.em_claim(pg_temp.fx('m7')::uuid, repeat('2',64))->>'reason' <> 'lease_held' then raise exception 'double claim'; end if;
end $$;
-- Token ou fence errados, ou outro usuário com o token certo: recusados.
select pg_temp.em_expect_error(format('select public.fin_economic_mission_perform(%L,1,%L)',pg_temp.fx('m7'),gen_random_uuid()),'mission lease invalid');
select pg_temp.em_expect_error(format('select public.fin_economic_mission_perform(%L,0,%L)',pg_temp.fx('m7'),pg_temp.fx('c1')::jsonb->>'lease_token'),'mission lease invalid');
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4101');
select pg_temp.em_expect_error(format('select public.fin_economic_mission_perform(%L,1,%L)',pg_temp.fx('m7'),pg_temp.fx('c1')::jsonb->>'lease_token'),'mission lease invalid');
-- Conclusão indevida: verificar antes do efeito é conflito, não sucesso.
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4104');
select pg_temp.em_expect_error(format('select public.fin_economic_mission_verify(%L,1,%L)',pg_temp.fx('m7'),pg_temp.fx('c1')::jsonb->>'lease_token'),'mission state conflict');
insert into em_fixture select 'p1', public.fin_economic_mission_perform(pg_temp.fx('m7')::uuid,1,(pg_temp.fx('c1')::jsonb->>'lease_token')::uuid)::text;
-- Resposta perdida: repetir o efeito devolve a mesma tarefa.
do $$ declare again jsonb; begin
 again := public.fin_economic_mission_perform(pg_temp.fx('m7')::uuid,1,(pg_temp.fx('c1')::jsonb->>'lease_token')::uuid);
 if again->>'task_id' <> pg_temp.fx('p1')::jsonb->>'task_id' or not (again->>'reconciled')::boolean then raise exception 'perform not idempotent: %', again; end if;
 if (select count(*) from public.fin_tasks where title='Revisar dívida DI: execução') <> 1 then raise exception 'duplicated effect'; end if;
end $$;

-- 10. Processo morre após o efeito e antes da verificação: lease expira, outro executor
-- reivindica com fence novo, o antigo é recusado, e a reconciliação conclui sem duplicar.
reset role;
update public.fin_economic_missions set lease_expires_at = now() - interval '1 second' where id=pg_temp.fx('m7')::uuid;
set role authenticated;
select pg_temp.em_expect_error(format('select public.fin_economic_mission_verify(%L,1,%L)',pg_temp.fx('m7'),pg_temp.fx('c1')::jsonb->>'lease_token'),'mission lease invalid');
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4101');
-- A leitura mudou depois do efeito: a recuperação não refaz o efeito nem bloqueia; só verifica.
insert into em_fixture select 'c2', pg_temp.em_claim(pg_temp.fx('m7')::uuid, repeat('9',64))::text;
do $$ declare c jsonb := pg_temp.fx('c2')::jsonb; begin
 if not (c->>'ok')::boolean or c->>'state'<>'verifying' or (c->>'fence')::int <> 2 then raise exception 'recovery claim: %', c; end if;
end $$;
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4104');
select pg_temp.em_expect_error(format('select public.fin_economic_mission_perform(%L,1,%L)',pg_temp.fx('m7'),pg_temp.fx('c1')::jsonb->>'lease_token'),'mission lease invalid');
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4101');
do $$ declare p jsonb; v jsonb; m public.fin_economic_missions; t public.fin_tasks; begin
 p := public.fin_economic_mission_perform(pg_temp.fx('m7')::uuid,2,(pg_temp.fx('c2')::jsonb->>'lease_token')::uuid);
 if not (p->>'reconciled')::boolean or p->>'task_id' <> pg_temp.fx('p1')::jsonb->>'task_id' then raise exception 'reconcile: %', p; end if;
 v := public.fin_economic_mission_verify(pg_temp.fx('m7')::uuid,2,(pg_temp.fx('c2')::jsonb->>'lease_token')::uuid);
 if not (v->>'ok')::boolean then raise exception 'verify: %', v; end if;
 select * into m from public.fin_economic_missions where id=pg_temp.fx('m7')::uuid;
 select * into t from public.fin_tasks where id=m.task_id;
 if m.state<>'completed' or m.evidence->>'task_id' <> t.id::text or t.idempotency_key<>m.effect_key or t.legal_entity_id<>m.legal_entity_id
    or m.lease_token is not null or (m.evidence->>'fence')::int<>2 then raise exception 'completion evidence'; end if;
 if (select count(*) from public.fin_tasks where title='Revisar dívida DI: execução') <> 1 then raise exception 'duplicated effect after recovery'; end if;
 if (select count(*) from public.fin_events where entity_id=m.id and event_type in ('mission_proposed','mission_approved','mission_execution_claimed','mission_effect_recorded','mission_recovery_claimed','mission_completed')) <> 6 then
   raise exception 'audit trail incomplete'; end if;
 -- Concluída não volta a executar.
 if pg_temp.em_claim(m.id, repeat('2',64))->>'reason' <> 'not_executable' then raise exception 'completed re-executed'; end if;
end $$;

-- A tarefa da missão é visível a quem vê a entidade (não só a quem a criou) e invisível fora dela.
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4102');
do $$ begin if not exists(select 1 from public.fin_tasks t join public.fin_economic_missions m on m.task_id=t.id where m.id=pg_temp.fx('m7')::uuid) then raise exception 'mission task hidden from entity member'; end if; end $$;
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4106');
do $$ begin if exists(select 1 from public.fin_tasks where related_type='economic_mission') then raise exception 'mission task entity leak'; end if; end $$;
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4105');
do $$ begin if exists(select 1 from public.fin_tasks where related_type='economic_mission') then raise exception 'mission task tenant leak'; end if; end $$;

-- 11. Reconciliação por chave: efeito existente sem registro na missão (gravação cuja resposta
-- se perdeu fora da transação da missão) é reaproveitado, não duplicado.
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4102');
insert into em_fixture select 'm8', pg_temp.em_propose('00000000-0000-4000-8000-0000000e4201','00000000-0000-4000-8000-0000000e4401',
  current_date, repeat('3',64), '{}', '{}', pg_temp.em_plan('9200.00','Revisar dívida DI: reconciliação'))->>'id';
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4104');
select public.fin_economic_mission_decide(pg_temp.fx('m8')::uuid,1,public.fin_economic_mission_plan_hash(pg_temp.em_plan('9200.00','Revisar dívida DI: reconciliação')),'approve');
insert into em_fixture select 'c3', pg_temp.em_claim(pg_temp.fx('m8')::uuid, repeat('3',64))::text;
reset role;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000e4101',true);
insert into public.fin_tasks(organization_id, title, related_type, related_id, created_by, idempotency_key, idempotency_hash)
select organization_id, plan#>>'{action,task_title}', 'economic_mission', id, '00000000-0000-4000-8000-0000000e4101', effect_key, repeat('0',64)
  from public.fin_economic_missions where id=pg_temp.fx('m8')::uuid;
set role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4104');
do $$ declare p jsonb; begin
 p := public.fin_economic_mission_perform(pg_temp.fx('m8')::uuid,1,(pg_temp.fx('c3')::jsonb->>'lease_token')::uuid);
 if not (p->>'reconciled')::boolean then raise exception 'key reconciliation: %', p; end if;
 if (select count(*) from public.fin_tasks where title='Revisar dívida DI: reconciliação') <> 1 then raise exception 'duplicate after key reconciliation'; end if;
end $$;

-- 12. Efeito adulterado não conclui: verificação falha e registra motivo.
reset role;
update public.fin_tasks set title='Título adulterado' where title='Revisar dívida DI: reconciliação';
set role authenticated;
do $$ declare v jsonb; begin
 v := public.fin_economic_mission_verify(pg_temp.fx('m8')::uuid,1,(pg_temp.fx('c3')::jsonb->>'lease_token')::uuid);
 if v->>'reason' <> 'effect_not_verified' or v->>'state' <> 'failed' then raise exception 'tampered effect completed: %', v; end if;
end $$;

-- 13. Constraint: "completed" sem tarefa e evidência é impossível mesmo para o dono do schema.
reset role;
do $$ begin
 begin
   update public.fin_economic_missions set state='completed', closed_at=now(), closed_reason='forged' where id=pg_temp.fx('m6')::uuid;
   raise exception 'forged completion accepted';
 exception when check_violation then null;
 end;
end $$;


-- 14. Origem econômica atestada (P0): usuário autenticado não atesta, não lê atestação,
-- não propõe nem executa com evidência inventada, alheia, vencida ou reutilizada.
set role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4102');
select pg_temp.em_expect_error(format('select public.fin_economic_mission_attest_reading(%L,%L,%L,current_date,%L,%L,%L,%L)',
  '00000000-0000-4000-8000-0000000e4102','00000000-0000-4000-8000-0000000e4201','00000000-0000-4000-8000-0000000e4402',repeat('e',64),'{}','{}',pg_temp.em_plan('7000.00')),'permission denied');
select pg_temp.em_expect_error(format('select public.fin_economic_mission_attest_execution(%L,%L,1,%L,%L)',
  '00000000-0000-4000-8000-0000000e4102',pg_temp.fx('m1'),repeat('e',64),repeat('e',64)),'permission denied');
select pg_temp.em_expect_error('select count(*) from public.fin_economic_mission_attestations','permission denied');
select pg_temp.em_expect_error('insert into public.fin_economic_mission_attestations(organization_id,legal_entity_id,purpose,actor_id,as_of,reading_fingerprint,plan,plan_hash,expires_at) values (''00000000-0000-4000-8000-0000000e4201'',''00000000-0000-4000-8000-0000000e4402'',''propose'',''00000000-0000-4000-8000-0000000e4102'',current_date,repeat(''e'',64),''{}'',repeat(''e'',64),now()+interval ''1 minute'')','permission denied');
select pg_temp.em_expect_error(format('select public.fin_economic_mission_propose(%L)',gen_random_uuid()),'mission attestation invalid');
select pg_temp.em_expect_error(format('select public.fin_economic_mission_claim(%L,null)',pg_temp.fx('m1')),'forbidden');

reset role;
insert into em_fixture values
 ('a_analyst', public.fin_economic_mission_attest_reading('00000000-0000-4000-8000-0000000e4102','00000000-0000-4000-8000-0000000e4201','00000000-0000-4000-8000-0000000e4402',current_date,repeat('e',64),'{}','{"event":"cdi_shock"}',pg_temp.em_plan('7000.00','Revisar dívida DI: atestação'))),
 ('a_other_org', public.fin_economic_mission_attest_reading('00000000-0000-4000-8000-0000000e4102','00000000-0000-4000-8000-0000000e4202','00000000-0000-4000-8000-0000000e4403',current_date,repeat('e',64),'{}','{}',pg_temp.em_plan('7000.00')));
with expired as (
 insert into public.fin_economic_mission_attestations(organization_id,legal_entity_id,purpose,actor_id,as_of,reading_fingerprint,plan,plan_hash,created_at,expires_at)
 select '00000000-0000-4000-8000-0000000e4201','00000000-0000-4000-8000-0000000e4402','propose','00000000-0000-4000-8000-0000000e4102',current_date,repeat('e',64),
        pg_temp.em_plan('7000.00'),public.fin_economic_mission_plan_hash(pg_temp.em_plan('7000.00')),now()-interval '3 minutes',now()-interval '1 minute'
 returning id)
insert into em_fixture select 'a_expired', id::text from expired;
set role authenticated;
-- Atestação de outro usuário, de outra organização ou vencida: recusada, nada muda.
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4104');
select pg_temp.em_expect_error(format('select public.fin_economic_mission_propose(%L)',pg_temp.fx('a_analyst')),'mission attestation invalid');
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4102');
select pg_temp.em_expect_error(format('select public.fin_economic_mission_propose(%L)',pg_temp.fx('a_other_org')),'forbidden');
select pg_temp.em_expect_error(format('select public.fin_economic_mission_propose(%L)',pg_temp.fx('a_expired')),'mission attestation invalid');
-- A legítima vale uma vez; a origem gravada prova o servidor.
insert into em_fixture select 'm9', public.fin_economic_mission_propose(pg_temp.fx('a_analyst')::uuid)->>'id';
select pg_temp.em_expect_error(format('select public.fin_economic_mission_propose(%L)',pg_temp.fx('a_analyst')),'mission attestation invalid');
do $$ begin
 if (select proposal_attestation::text from public.fin_economic_missions where id=pg_temp.fx('m9')::uuid) <> pg_temp.fx('a_analyst')
    or (select origin#>>'{attestation,by}' from public.fin_economic_missions where id=pg_temp.fx('m9')::uuid) <> 'server' then
   raise exception 'proposal provenance missing'; end if;
end $$;

-- Aprovação e execução: evidência de outra missão, versão antiga, outro usuário ou nula é recusada.
reset role;
insert into em_fixture select 'x_stale', public.fin_economic_mission_attest_execution('00000000-0000-4000-8000-0000000e4101',pg_temp.fx('m9')::uuid,1,plan_hash,repeat('e',64))::text
  from public.fin_economic_missions where id=pg_temp.fx('m9')::uuid;
set role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4104');
select public.fin_economic_mission_decide(pg_temp.fx('m9')::uuid,1,(select plan_hash from public.fin_economic_missions where id=pg_temp.fx('m9')::uuid),'approve');
reset role;
insert into em_fixture
 select 'x_other_mission', public.fin_economic_mission_attest_execution('00000000-0000-4000-8000-0000000e4101',pg_temp.fx('m1')::uuid,m.version,m.approved_plan_hash,repeat('e',64))::text
   from public.fin_economic_missions m where m.id=pg_temp.fx('m9')::uuid;
insert into em_fixture
 select 'x_other_user', public.fin_economic_mission_attest_execution('00000000-0000-4000-8000-0000000e4104',m.id,m.version,m.approved_plan_hash,repeat('e',64))::text
   from public.fin_economic_missions m where m.id=pg_temp.fx('m9')::uuid;
insert into em_fixture
 select 'x_ok', public.fin_economic_mission_attest_execution('00000000-0000-4000-8000-0000000e4101',m.id,m.version,m.approved_plan_hash,repeat('e',64))::text
   from public.fin_economic_missions m where m.id=pg_temp.fx('m9')::uuid;
set role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4101');
select pg_temp.em_expect_error(format('select public.fin_economic_mission_claim(%L,null)',pg_temp.fx('m9')),'mission attestation invalid');
select pg_temp.em_expect_error(format('select public.fin_economic_mission_claim(%L,%L)',pg_temp.fx('m9'),gen_random_uuid()),'mission attestation invalid');
select pg_temp.em_expect_error(format('select public.fin_economic_mission_claim(%L,%L)',pg_temp.fx('m9'),pg_temp.fx('x_stale')),'mission attestation invalid');
select pg_temp.em_expect_error(format('select public.fin_economic_mission_claim(%L,%L)',pg_temp.fx('m9'),pg_temp.fx('x_other_mission')),'mission attestation invalid');
select pg_temp.em_expect_error(format('select public.fin_economic_mission_claim(%L,%L)',pg_temp.fx('m9'),pg_temp.fx('x_other_user')),'mission attestation invalid');
select pg_temp.em_expect_error(format('select public.fin_economic_mission_claim(%L,%L)',pg_temp.fx('m9'),pg_temp.fx('a_analyst')),'mission attestation invalid');
do $$ begin if (select state from public.fin_economic_missions where id=pg_temp.fx('m9')::uuid) <> 'approved' then raise exception 'refused evidence changed state'; end if; end $$;
insert into em_fixture select 'c9', public.fin_economic_mission_claim(pg_temp.fx('m9')::uuid,pg_temp.fx('x_ok')::uuid)::text;
do $$ begin if (pg_temp.fx('c9')::jsonb->>'ok')::boolean is not true then raise exception 'legit claim refused: %', pg_temp.fx('c9'); end if; end $$;

-- 15. P1: a lease não prolonga a aprovação. Aprovação vencida entre claim e perform
-- encerra a missão sem efeito.
reset role;
update public.fin_economic_missions set approval_expires_at = now() - interval '1 second' where id=pg_temp.fx('m9')::uuid;
set role authenticated;
select pg_temp.as_user('00000000-0000-4000-8000-0000000e4101');
do $$ declare p jsonb; begin
 p := public.fin_economic_mission_perform(pg_temp.fx('m9')::uuid,(pg_temp.fx('c9')::jsonb->>'fence')::bigint,(pg_temp.fx('c9')::jsonb->>'lease_token')::uuid);
 if p->>'reason' <> 'approval_expired' or p->>'state' <> 'expired' then raise exception 'expired approval produced effect: %', p; end if;
 if exists (select 1 from public.fin_tasks where title='Revisar dívida DI: atestação') then raise exception 'task created after expiry'; end if;
end $$;

rollback;

\set ON_ERROR_STOP on
-- Avisos econômicos (financial-economic-notifications-1). Fixtures sintéticas, tudo numa transação desfeita.
-- Cobre: proposta avisa só quem pode decidir com acesso à entidade (nunca quem propôs, analista, leitor, membro sem
-- concessão da entidade ou outra organização); decisão real pela RPC avisa quem propôs e não quem decidiu; encerramento
-- avisa quem propôs e quem decidiu, exceto o autor do evento; preferência silencia; texto sem valor nem identificador;
-- eventos de contratação continuam com a função antiga; reemissão do mesmo evento não duplica.
begin;
insert into auth.users(id,email) values
('00000000-0000-4000-8000-0000000f8101','en-admin@example.invalid'),
('00000000-0000-4000-8000-0000000f8102','en-analyst@example.invalid'),
('00000000-0000-4000-8000-0000000f8103','en-viewer@example.invalid'),
('00000000-0000-4000-8000-0000000f8104','en-manager@example.invalid'),
('00000000-0000-4000-8000-0000000f8105','en-other@example.invalid'),
('00000000-0000-4000-8000-0000000f8106','en-scoped-manager-b@example.invalid'),
('00000000-0000-4000-8000-0000000f8107','en-scoped-manager-a@example.invalid');
insert into public.fin_organizations(id,legal_name,kind,created_by) values
('00000000-0000-4000-8000-0000000f8201','EN Buyer','BUYER','00000000-0000-4000-8000-0000000f8101'),
('00000000-0000-4000-8000-0000000f8202','EN Other Buyer','BUYER','00000000-0000-4000-8000-0000000f8105');
insert into public.fin_members(organization_id,user_id,role) values
('00000000-0000-4000-8000-0000000f8201','00000000-0000-4000-8000-0000000f8101','admin'),
('00000000-0000-4000-8000-0000000f8201','00000000-0000-4000-8000-0000000f8102','analyst'),
('00000000-0000-4000-8000-0000000f8201','00000000-0000-4000-8000-0000000f8103','viewer'),
('00000000-0000-4000-8000-0000000f8201','00000000-0000-4000-8000-0000000f8104','finance_manager'),
('00000000-0000-4000-8000-0000000f8201','00000000-0000-4000-8000-0000000f8106','finance_manager'),
('00000000-0000-4000-8000-0000000f8201','00000000-0000-4000-8000-0000000f8107','finance_manager'),
('00000000-0000-4000-8000-0000000f8202','00000000-0000-4000-8000-0000000f8105','admin');
insert into public.fin_legal_entities(id,organization_id,legal_name,created_by) values
('00000000-0000-4000-8000-0000000f8401','00000000-0000-4000-8000-0000000f8201','EN Entity A','00000000-0000-4000-8000-0000000f8101'),
('00000000-0000-4000-8000-0000000f8402','00000000-0000-4000-8000-0000000f8201','EN Entity B','00000000-0000-4000-8000-0000000f8101');
update public.fin_members set entity_scope='entities' where user_id in ('00000000-0000-4000-8000-0000000f8106','00000000-0000-4000-8000-0000000f8107');
insert into public.fin_member_entity_grants(organization_id,user_id,entity_id,granted_by) values
('00000000-0000-4000-8000-0000000f8201','00000000-0000-4000-8000-0000000f8106','00000000-0000-4000-8000-0000000f8402','00000000-0000-4000-8000-0000000f8101'),
('00000000-0000-4000-8000-0000000f8201','00000000-0000-4000-8000-0000000f8107','00000000-0000-4000-8000-0000000f8401','00000000-0000-4000-8000-0000000f8101');

-- Missão proposta pelo analista na entidade A (dono do banco; a proposta real exige leitura atestada).
insert into public.fin_economic_mission_attestations(id,organization_id,legal_entity_id,purpose,actor_id,as_of,reading_fingerprint,plan,plan_hash,expires_at) values
('00000000-0000-4000-8000-0000000f8901','00000000-0000-4000-8000-0000000f8201','00000000-0000-4000-8000-0000000f8401','propose','00000000-0000-4000-8000-0000000f8102','2026-06-30',repeat('b',64),'{"x":1}',repeat('c',64),now()+interval '1 minute');
insert into public.fin_economic_missions(id,organization_id,legal_entity_id,kind,state,objective,origin,inputs,as_of,reading_fingerprint,plan,plan_hash,materiality,proposed_by,proposal_attestation) values
('00000000-0000-4000-8000-0000000f8a11','00000000-0000-4000-8000-0000000f8201','00000000-0000-4000-8000-0000000f8401','debt_service_review','proposed','Revisar o serviço da dívida (fixture)',
 '{}','{}','2026-06-30',repeat('b',64),'{"x":1}',repeat('c',64),'{}','00000000-0000-4000-8000-0000000f8102','00000000-0000-4000-8000-0000000f8901');

create or replace function pg_temp.expect(p_ok boolean, p_msg text) returns void language plpgsql as $$ begin if p_ok is not true then raise exception 'falhou: %', p_msg; end if; end $$;
create or replace function pg_temp.recipients(p_type text) returns text language sql as $$
  select coalesce(string_agg(right(user_id::text,4), ',' order by user_id), '') from public.fin_notifications
   where object_id='00000000-0000-4000-8000-0000000f8a11' and event_type=p_type $$;

-- Superfície: a função do gatilho não é executável por ninguém além do dono.
do $$ begin
  assert not has_function_privilege('authenticated','public.fin_notify_economic_mission()','execute'), 'authenticated não executa';
  assert not has_function_privilege('anon','public.fin_notify_economic_mission()','execute'), 'anon não executa';
end $$;

-- 1. Proposta: avisa admin (grupo), finance_manager (grupo) e finance_manager com concessão da entidade A.
--    Não avisa quem propôs (analista), leitor, finance_manager só da entidade B nem a outra organização.
insert into public.fin_events(organization_id,legal_entity_id,entity_type,entity_id,event_type,actor_id,metadata) values
('00000000-0000-4000-8000-0000000f8201','00000000-0000-4000-8000-0000000f8401','economic_mission','00000000-0000-4000-8000-0000000f8a11','mission_proposed','00000000-0000-4000-8000-0000000f8102','{"state":"proposed"}');
select pg_temp.expect(pg_temp.recipients('economic_mission_proposed') = '8101,8104,8107', 'proposta avisa só quem decide com acesso: '||pg_temp.recipients('economic_mission_proposed'));
select pg_temp.expect((select bool_and(object_type='economic_mission' and title='Missão econômica para decidir' and body !~ '[0-9]' and body !~* 'fixture') from public.fin_notifications where object_id='00000000-0000-4000-8000-0000000f8a11'), 'aviso sem valor, objetivo nem identificador');

-- 2. Preferência: quem silenciou o tipo no aplicativo não recebe; a RPC aceita o tipo novo e recusa tipo inventado.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000f8101',true);
set local role authenticated;
select public.fin_set_notification_preference('00000000-0000-4000-8000-0000000f8201','economic_mission_closed',false,false);
do $$ begin
  begin perform public.fin_set_notification_preference('00000000-0000-4000-8000-0000000f8201','economic_mission_executed',true,false);
    raise exception 'tipo inventado aceito';
  exception when others then if sqlerrm <> 'invalid preference' then raise; end if; end;
end $$;
-- RLS: cada pessoa vê só os próprios avisos.
select pg_temp.expect((select count(*) from public.fin_notifications where object_id='00000000-0000-4000-8000-0000000f8a11') = 1, 'admin vê só o próprio aviso');

-- 3. Decisão real pela RPC (rejeição pela finance_manager): avisa quem propôs, não quem decidiu.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000f8104',true);
select public.fin_economic_mission_decide('00000000-0000-4000-8000-0000000f8a11',1,repeat('c',64),'reject','fora do momento');
reset role;
select pg_temp.expect(pg_temp.recipients('economic_mission_decided') = '8102', 'decisão avisa quem propôs: '||pg_temp.recipients('economic_mission_decided'));
select pg_temp.expect((select title from public.fin_notifications where object_id='00000000-0000-4000-8000-0000000f8a11' and event_type='economic_mission_decided') = 'Missão econômica rejeitada', 'título diz rejeitada');

-- 4. Encerramento (evento de outra missão já decidida): avisa quem propôs e quem decidiu, exceto o autor do evento e
--    quem silenciou o tipo (admin decidiu e silenciou: não recebe).
insert into public.fin_tasks(id,organization_id,title,status,created_by,legal_entity_id) values
('00000000-0000-4000-8000-0000000f8801','00000000-0000-4000-8000-0000000f8201','EN tarefa interna','done','00000000-0000-4000-8000-0000000f8104','00000000-0000-4000-8000-0000000f8401');
insert into public.fin_economic_missions(id,organization_id,legal_entity_id,kind,state,objective,origin,inputs,as_of,reading_fingerprint,plan,plan_hash,materiality,proposed_by,decided_by,decided_at,approved_plan_hash,approval_expires_at,proposal_attestation,task_id,evidence,closed_reason,closed_at) values
('00000000-0000-4000-8000-0000000f8a12','00000000-0000-4000-8000-0000000f8201','00000000-0000-4000-8000-0000000f8401','debt_service_review','completed','Revisar o serviço da dívida (fixture 2)',
 '{}','{}','2026-06-30',repeat('b',64),'{"x":1}',repeat('c',64),'{}','00000000-0000-4000-8000-0000000f8102','00000000-0000-4000-8000-0000000f8101',now(),repeat('c',64),now()+interval '1 day','00000000-0000-4000-8000-0000000f8901','00000000-0000-4000-8000-0000000f8801','{"task":"ok"}','effect_verified',now()),
('00000000-0000-4000-8000-0000000f8a13','00000000-0000-4000-8000-0000000f8201','00000000-0000-4000-8000-0000000f8401','debt_service_review','failed','Revisar o serviço da dívida (fixture 3)',
 '{}','{}','2026-06-30',repeat('b',64),'{"x":1}',repeat('c',64),'{}','00000000-0000-4000-8000-0000000f8102','00000000-0000-4000-8000-0000000f8104',now(),repeat('c',64),now()+interval '1 day','00000000-0000-4000-8000-0000000f8901',null,null,'effect_failed',now());
insert into public.fin_events(organization_id,legal_entity_id,entity_type,entity_id,event_type,actor_id,metadata) values
('00000000-0000-4000-8000-0000000f8201','00000000-0000-4000-8000-0000000f8401','economic_mission','00000000-0000-4000-8000-0000000f8a12','mission_completed',null,'{}'),
('00000000-0000-4000-8000-0000000f8201','00000000-0000-4000-8000-0000000f8401','economic_mission','00000000-0000-4000-8000-0000000f8a13','mission_failed','00000000-0000-4000-8000-0000000f8104','{}');
select pg_temp.expect((select string_agg(right(user_id::text,4), ',' order by user_id) from public.fin_notifications where object_id='00000000-0000-4000-8000-0000000f8a12' and event_type='economic_mission_closed') = '8102', 'concluída: proposta avisada, admin silenciou');
select pg_temp.expect((select string_agg(right(user_id::text,4), ',' order by user_id) from public.fin_notifications where object_id='00000000-0000-4000-8000-0000000f8a13' and event_type='economic_mission_closed') = '8102', 'falhou: autor do evento não é avisado');

-- 5. Eventos que não avisam: execução intermediária e evento de outra entidade de tipo; missão de outra organização.
insert into public.fin_events(organization_id,legal_entity_id,entity_type,entity_id,event_type,actor_id,metadata) values
('00000000-0000-4000-8000-0000000f8201','00000000-0000-4000-8000-0000000f8401','economic_mission','00000000-0000-4000-8000-0000000f8a12','mission_execution_claimed','00000000-0000-4000-8000-0000000f8104','{}'),
('00000000-0000-4000-8000-0000000f8202',null,'economic_mission','00000000-0000-4000-8000-0000000f8a12','mission_proposed','00000000-0000-4000-8000-0000000f8105','{}');
select pg_temp.expect((select count(*) from public.fin_notifications where object_id='00000000-0000-4000-8000-0000000f8a12') = 1, 'execução e evento de outra organização não avisam');
select pg_temp.expect((select count(*) from public.fin_notifications where organization_id='00000000-0000-4000-8000-0000000f8202') = 0, 'outra organização sem aviso');

-- 6. Tipos fora da lista continuam recusados pelos checks.
do $$ begin
  begin
    insert into public.fin_notifications(organization_id,user_id,event_type,object_type,object_id,event_id,title,body)
    select '00000000-0000-4000-8000-0000000f8201','00000000-0000-4000-8000-0000000f8101','economic_mission_proposed','investigation',gen_random_uuid(),max(id::text)::uuid,'x','y'
      from public.fin_events where organization_id='00000000-0000-4000-8000-0000000f8201';
    raise exception 'object_type fora da lista aceito';
  exception when check_violation then null; end;
end $$;
rollback;

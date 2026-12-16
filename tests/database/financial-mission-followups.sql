\set ON_ERROR_STOP on
-- Memória longitudinal das missões de divergência (observações persistidas). Fixtures sintéticas, tudo numa transação desfeita.
-- Cobre: superfície (somente service_role grava), papel e escopo de entidade de quem pede, origem lida da própria missão
-- (etapa adulterada recusada), missão que não é de divergência ou não está concluída, deduplicação contra a observação mais
-- recente, encadeamento (previous_id/seq), imutabilidade, isolamento por organização/entidade (RLS) e recusa do rollback com histórico.
begin;
insert into auth.users(id,email) values
('00000000-0000-4000-8000-0000000f7101','fu-admin@example.invalid'),
('00000000-0000-4000-8000-0000000f7102','fu-analyst@example.invalid'),
('00000000-0000-4000-8000-0000000f7103','fu-viewer@example.invalid'),
('00000000-0000-4000-8000-0000000f7104','fu-manager@example.invalid'),
('00000000-0000-4000-8000-0000000f7105','fu-other@example.invalid'),
('00000000-0000-4000-8000-0000000f7106','fu-scoped@example.invalid');
insert into public.fin_organizations(id,legal_name,kind,created_by) values
('00000000-0000-4000-8000-0000000f7201','FU Buyer','BUYER','00000000-0000-4000-8000-0000000f7101'),
('00000000-0000-4000-8000-0000000f7202','FU Other Buyer','BUYER','00000000-0000-4000-8000-0000000f7105');
insert into public.fin_members(organization_id,user_id,role) values
('00000000-0000-4000-8000-0000000f7201','00000000-0000-4000-8000-0000000f7101','admin'),
('00000000-0000-4000-8000-0000000f7201','00000000-0000-4000-8000-0000000f7102','analyst'),
('00000000-0000-4000-8000-0000000f7201','00000000-0000-4000-8000-0000000f7103','viewer'),
('00000000-0000-4000-8000-0000000f7201','00000000-0000-4000-8000-0000000f7104','finance_manager'),
('00000000-0000-4000-8000-0000000f7201','00000000-0000-4000-8000-0000000f7106','analyst'),
('00000000-0000-4000-8000-0000000f7202','00000000-0000-4000-8000-0000000f7105','admin');
insert into public.fin_legal_entities(id,organization_id,legal_name,created_by) values
('00000000-0000-4000-8000-0000000f7401','00000000-0000-4000-8000-0000000f7201','FU Entity A','00000000-0000-4000-8000-0000000f7101'),
('00000000-0000-4000-8000-0000000f7402','00000000-0000-4000-8000-0000000f7201','FU Entity B','00000000-0000-4000-8000-0000000f7101');
update public.fin_members set entity_scope='entities' where user_id='00000000-0000-4000-8000-0000000f7106';
insert into public.fin_member_entity_grants(organization_id,user_id,entity_id,granted_by) values
('00000000-0000-4000-8000-0000000f7201','00000000-0000-4000-8000-0000000f7106','00000000-0000-4000-8000-0000000f7402','00000000-0000-4000-8000-0000000f7101');

-- Investigação, etapa atestada de divergência (hash conferido pelo banco), tarefa e missão concluída (dono do banco).
insert into public.fin_economic_investigations(id,organization_id,legal_entity_id,objective_kind,title,as_of,request_key,created_by,updated_by) values
('00000000-0000-4000-8000-0000000f7501','00000000-0000-4000-8000-0000000f7201','00000000-0000-4000-8000-0000000f7401','risk','FU investigação','2026-06-30','00000000-0000-4000-8000-0000000f7a01','00000000-0000-4000-8000-0000000f7102','00000000-0000-4000-8000-0000000f7102');
insert into public.fin_economic_investigation_attestations(id,organization_id,legal_entity_id,investigation_id,investigation_version,premises_version,as_of,actor_id,tool,args,payload,expires_at,consumed_at) values
('00000000-0000-4000-8000-0000000f7601','00000000-0000-4000-8000-0000000f7201','00000000-0000-4000-8000-0000000f7401','00000000-0000-4000-8000-0000000f7501',1,1,'2026-06-30','00000000-0000-4000-8000-0000000f7102','get_payment_divergences','{}','{}',now()+interval '1 minute',now());
create temp table fu_ctx as select jsonb_build_object('methodology','payment-divergence-v1','as_of','2026-06-30','months',12,'truncated',false,
  'evidence_hash',repeat('e',64),'portfolio_hash',repeat('9',64),'counts',jsonb_build_object('confirmed_difference',1,'explainable_difference',0,'insufficient_data',0),
  'items',jsonb_build_array(jsonb_build_object('operation','Equipamentos','currency','BRL','month','2026-03','category','confirmed_difference','difference','1500.00'))) as result;
insert into public.fin_economic_investigation_steps(id,organization_id,legal_entity_id,investigation_id,seq,tool,args,as_of,premises_version,premises_hash,status,coverage,result,result_hash,computed_at,attestation_id,executed_by)
select '00000000-0000-4000-8000-0000000f7701','00000000-0000-4000-8000-0000000f7201','00000000-0000-4000-8000-0000000f7401','00000000-0000-4000-8000-0000000f7501',1,'get_payment_divergences','{}','2026-06-30',1,repeat('a',64),'ok','recorded_payments_vs_declared_schedule',
  result, public.fin_economic_investigation_hash(result), now(), '00000000-0000-4000-8000-0000000f7601','00000000-0000-4000-8000-0000000f7102' from fu_ctx;
insert into public.fin_tasks(id,organization_id,title,status,created_by,legal_entity_id) values
('00000000-0000-4000-8000-0000000f7801','00000000-0000-4000-8000-0000000f7201','FU tarefa interna','done','00000000-0000-4000-8000-0000000f7104','00000000-0000-4000-8000-0000000f7401');
insert into public.fin_economic_mission_attestations(id,organization_id,legal_entity_id,purpose,actor_id,as_of,reading_fingerprint,plan,plan_hash,expires_at) values
('00000000-0000-4000-8000-0000000f7901','00000000-0000-4000-8000-0000000f7201','00000000-0000-4000-8000-0000000f7401','propose','00000000-0000-4000-8000-0000000f7102','2026-06-30',repeat('b',64),'{"x":1}',repeat('c',64),now()+interval '1 minute');
insert into public.fin_economic_missions(id,organization_id,legal_entity_id,kind,state,objective,origin,inputs,as_of,reading_fingerprint,plan,plan_hash,materiality,proposed_by,decided_by,decided_at,approved_plan_hash,approval_expires_at,proposal_attestation,task_id,evidence,closed_reason,closed_at)
select '00000000-0000-4000-8000-0000000f7a11','00000000-0000-4000-8000-0000000f7201','00000000-0000-4000-8000-0000000f7401','payment_divergence_review','completed','Revisar divergências de pagamento (fixture)',
  jsonb_build_object('investigation',jsonb_build_object('id','00000000-0000-4000-8000-0000000f7501','step_seq',1,'tool','get_payment_divergences','result_hash',public.fin_economic_investigation_hash(result),'reproduced',true)),
  '{}',date '2026-06-30',repeat('b',64),'{"x":1}',repeat('c',64),'{}','00000000-0000-4000-8000-0000000f7102','00000000-0000-4000-8000-0000000f7104',now(),repeat('c',64),now()+interval '1 day',
  '00000000-0000-4000-8000-0000000f7901','00000000-0000-4000-8000-0000000f7801','{"task":"ok"}','effect_verified',now() from fu_ctx;
-- Uma missão de outro tipo, concluída, na mesma entidade (não aceita acompanhamento de divergência).
insert into public.fin_economic_missions(id,organization_id,legal_entity_id,kind,state,objective,origin,inputs,as_of,reading_fingerprint,plan,plan_hash,materiality,proposed_by,decided_by,decided_at,approved_plan_hash,approval_expires_at,proposal_attestation,task_id,evidence,closed_reason,closed_at)
select '00000000-0000-4000-8000-0000000f7a12','00000000-0000-4000-8000-0000000f7201','00000000-0000-4000-8000-0000000f7401','debt_service_review','completed','Revisar o serviço da dívida (fixture)',
  '{}','{}',date '2026-06-30',repeat('b',64),'{"x":1}',repeat('c',64),'{}','00000000-0000-4000-8000-0000000f7102','00000000-0000-4000-8000-0000000f7104',now(),repeat('c',64),now()+interval '1 day',
  '00000000-0000-4000-8000-0000000f7901','00000000-0000-4000-8000-0000000f7801','{"task":"ok"}','effect_verified',now() from fu_ctx
  where false;

create or replace function pg_temp.cmp(p_diff text, p_hash text, p_records text default 'changed') returns jsonb language sql as $$
  select jsonb_build_object('ok',true,'methodology','payment-divergence-followup-v1','as_of','2026-06-30','months',12,'records',p_records,'portfolio','unchanged','rows_comparable',true,
    'original',jsonb_build_object('evidence_hash',repeat('e',64),'portfolio_hash',repeat('9',64),'confirmed',1),
    'current',jsonb_build_object('evidence_hash',repeat(p_hash,64),'portfolio_hash',repeat('9',64),'confirmed',1),
    'counts',jsonb_build_object('persistent',1),'items',jsonb_build_array(jsonb_build_object('operation','Equipamentos','currency','BRL','month','2026-03','original_difference','1500.00','current_difference',p_diff,'status','persistent')),
    'new_investigation',jsonb_build_object('suggested',false,'reasons','[]'::jsonb))
$$;

-- Superfície: authenticated não escreve, não executa a função e não lê o que não vê.
do $$ begin
  assert (select count(*) from information_schema.table_privileges where table_name='fin_economic_mission_followups' and grantee='authenticated' and privilege_type in ('INSERT','UPDATE','DELETE')) = 0, 'authenticated não escreve';
  assert not has_function_privilege('authenticated','public.fin_economic_mission_record_followup(uuid,uuid,jsonb,text,jsonb,uuid)','execute'), 'authenticated não executa';
  assert not has_function_privilege('anon','public.fin_economic_mission_record_followup(uuid,uuid,jsonb,text,jsonb,uuid)','execute'), 'anon não executa';
  assert has_function_privilege('service_role','public.fin_economic_mission_record_followup(uuid,uuid,jsonb,text,jsonb,uuid)','execute'), 'service_role executa';
end $$;

create or replace function pg_temp.expect(p_ok boolean, p_msg text) returns void language plpgsql as $$ begin if p_ok is not true then raise exception 'falhou: %', p_msg; end if; end $$;
create or replace function pg_temp.latest() returns uuid language sql as $$ select id from public.fin_economic_mission_followups where mission_id='00000000-0000-4000-8000-0000000f7a11' order by seq desc limit 1 $$;
set local role service_role;
-- Primeira observação; mesma leitura de novo = deduplicada, sem nova linha.
select pg_temp.expect((public.fin_economic_mission_record_followup('00000000-0000-4000-8000-0000000f7102','00000000-0000-4000-8000-0000000f7a11', pg_temp.cmp('1500.00','b'), 'no_observed_change', '[]', pg_temp.latest())) ->> 'seq' = '1', 'primeira observação é seq 1');
select pg_temp.expect((public.fin_economic_mission_record_followup('00000000-0000-4000-8000-0000000f7102','00000000-0000-4000-8000-0000000f7a11', pg_temp.cmp('1500.00','b'), 'no_observed_change', '[]', pg_temp.latest())) ->> 'deduped' = 'true', 'leitura idêntica à mais recente é deduplicada');
-- Outra leitura (hash diferente) encadeia na anterior.
select pg_temp.expect((public.fin_economic_mission_record_followup('00000000-0000-4000-8000-0000000f7104','00000000-0000-4000-8000-0000000f7a11', pg_temp.cmp('1800.00','c'), 'new_investigation_suggested', '[{"kind":"item","from":"persistent","to":"enlarged"}]', pg_temp.latest())) ->> 'seq' = '2', 'segunda observação é seq 2');
-- Voltar ao estado da primeira não é duplicata da mais recente: nova linha (seq 3).
select pg_temp.expect((public.fin_economic_mission_record_followup('00000000-0000-4000-8000-0000000f7102','00000000-0000-4000-8000-0000000f7a11', pg_temp.cmp('1500.00','b'), 'no_observed_change', '[]', pg_temp.latest())) ->> 'seq' = '3', 'retorno ao estado anterior é nova observação');
reset role;

do $$ declare n integer; r record; begin
  select count(*) into n from public.fin_economic_mission_followups where mission_id='00000000-0000-4000-8000-0000000f7a11';
  assert n = 3, 'três observações, sem duplicata';
  assert (select count(*) from public.fin_economic_mission_followups where previous_id is null) = 1, 'só a primeira não tem anterior';
  assert (select previous_id from public.fin_economic_mission_followups where seq=2) = (select id from public.fin_economic_mission_followups where seq=1), 'encadeamento';
  select * into r from public.fin_economic_mission_followups where seq=2;
  assert r.origin_result_hash = public.fin_economic_investigation_hash((select result from fu_ctx)), 'origem lida da missão';
  assert r.original_evidence_hash = repeat('e',64) and r.current_evidence_hash = repeat('c',64) and r.current_portfolio_hash = repeat('9',64), 'hashes preservados';
  assert r.new_investigation_suggested is false, 'sinal vem da comparação';
  assert r.recorded_by = '00000000-0000-4000-8000-0000000f7104'::uuid, 'quem registrou';
end $$;

-- Predecessor esperado (controle otimista): o servidor calculou `changes` contra o que leu. Se outra observação entrou no
-- intervalo, nada é gravado; a mesma leitura já registrada como a mais recente continua deduplicando.
create or replace function pg_temp.stale(p_cmp jsonb, p_prev uuid) returns text language plpgsql as $$
begin
  perform public.fin_economic_mission_record_followup('00000000-0000-4000-8000-0000000f7102','00000000-0000-4000-8000-0000000f7a11', p_cmp, 'review_candidate', '[]', p_prev);
  return 'gravou';
exception when others then return sqlerrm;
end $$;
-- Recusas: papel, escopo, missão de outro tipo/estado, origem adulterada, entrada inválida, limite.
create or replace function pg_temp.refuses(p_actor uuid, p_mission uuid, p_cmp jsonb, p_status text, p_expect text) returns void language plpgsql as $$
begin
  begin
    perform public.fin_economic_mission_record_followup(p_actor, p_mission, p_cmp, p_status, '[]', pg_temp.latest());
    raise exception 'esperava recusa: %', p_expect;
  exception when others then
    if sqlerrm not like '%' || p_expect || '%' then raise; end if;
  end;
end $$;
set local role service_role;
select pg_temp.refuses('00000000-0000-4000-8000-0000000f7103','00000000-0000-4000-8000-0000000f7a11', pg_temp.cmp('1500.00','d'), 'no_observed_change', 'forbidden');
select pg_temp.refuses('00000000-0000-4000-8000-0000000f7105','00000000-0000-4000-8000-0000000f7a11', pg_temp.cmp('1500.00','d'), 'no_observed_change', 'forbidden');
select pg_temp.refuses('00000000-0000-4000-8000-0000000f7106','00000000-0000-4000-8000-0000000f7a11', pg_temp.cmp('1500.00','d'), 'no_observed_change', 'forbidden');
select pg_temp.refuses(null,'00000000-0000-4000-8000-0000000f7a11', pg_temp.cmp('1500.00','d'), 'no_observed_change', 'invalid followup');
select pg_temp.refuses('00000000-0000-4000-8000-0000000f7102','00000000-0000-4000-8000-0000000f7a11', pg_temp.cmp('1500.00','d'), 'resolvido', 'invalid followup');
select pg_temp.refuses('00000000-0000-4000-8000-0000000f7102','00000000-0000-4000-8000-0000000f7a99', pg_temp.cmp('1500.00','d'), 'no_observed_change', 'mission not found');
select pg_temp.refuses('00000000-0000-4000-8000-0000000f7102','00000000-0000-4000-8000-0000000f7a11', jsonb_set(pg_temp.cmp('1500.00','d'),'{as_of}','"2026-05-31"'), 'no_observed_change', 'invalid followup');
select pg_temp.refuses('00000000-0000-4000-8000-0000000f7102','00000000-0000-4000-8000-0000000f7a11', jsonb_set(pg_temp.cmp('1500.00','d'),'{methodology}','"outra"'), 'no_observed_change', 'invalid followup');
select pg_temp.expect(pg_temp.stale(pg_temp.cmp('2000.00','e'), (select id from public.fin_economic_mission_followups where seq = 1)) = 'followup predecessor changed', 'predecessor desatualizado é recusado');
select pg_temp.expect(pg_temp.stale(pg_temp.cmp('2000.00','e'), null) = 'followup predecessor changed', 'declarar sem anterior com histórico é recusado');
select pg_temp.expect(pg_temp.stale(pg_temp.cmp('2000.00','e'), gen_random_uuid()) = 'followup predecessor changed', 'predecessor inexistente é recusado');
select pg_temp.expect((public.fin_economic_mission_record_followup('00000000-0000-4000-8000-0000000f7102','00000000-0000-4000-8000-0000000f7a11', pg_temp.cmp('1500.00','b'), 'no_observed_change', '[]', (select id from public.fin_economic_mission_followups where seq = 1))) ->> 'deduped' = 'true', 'a mesma leitura já registrada como a mais recente deduplica');
reset role;

-- Missão ainda não concluída e missão de outro tipo não aceitam observação.
update public.fin_economic_missions set kind='debt_service_review' where id='00000000-0000-4000-8000-0000000f7a11';
set local role service_role;
select pg_temp.refuses('00000000-0000-4000-8000-0000000f7102','00000000-0000-4000-8000-0000000f7a11', pg_temp.cmp('1500.00','d'), 'no_observed_change', 'followup not allowed');
reset role;
update public.fin_economic_missions set kind='payment_divergence_review' where id='00000000-0000-4000-8000-0000000f7a11';

-- Etapa adulterada depois de gravada: recusa (trigger imutável desligado só para simular a adulteração).
alter table public.fin_economic_investigation_steps disable trigger user;
update public.fin_economic_investigation_steps set result = jsonb_set(result,'{counts,confirmed_difference}','9') where id='00000000-0000-4000-8000-0000000f7701';
alter table public.fin_economic_investigation_steps enable trigger user;
set local role service_role;
select pg_temp.refuses('00000000-0000-4000-8000-0000000f7102','00000000-0000-4000-8000-0000000f7a11', pg_temp.cmp('1500.00','d'), 'no_observed_change', 'followup origin invalid');
reset role;

-- Imutável: nem o dono do banco altera ou apaga; authenticated só lê o que vê (RLS por organização e entidade).
do $$ begin
  begin update public.fin_economic_mission_followups set review_status='review_candidate'; raise exception 'esperava imutável'; exception when others then assert sqlerrm like '%immutable%', sqlerrm; end;
  begin delete from public.fin_economic_mission_followups; raise exception 'esperava imutável'; exception when others then assert sqlerrm like '%immutable%', sqlerrm; end;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000f7103',true);
do $$ begin assert (select count(*) from public.fin_economic_mission_followups) = 3, 'membro da organização com acesso ao grupo vê as observações'; end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000f7105',true);
do $$ begin assert (select count(*) from public.fin_economic_mission_followups) = 0, 'outra organização não vê'; end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000f7106',true);
do $$ begin assert (select count(*) from public.fin_economic_mission_followups) = 0, 'escopo restrito a outra entidade não vê'; end $$;
do $$ begin
  begin insert into public.fin_economic_mission_followups(organization_id) values ('00000000-0000-4000-8000-0000000f7201'); raise exception 'esperava recusa'; exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;

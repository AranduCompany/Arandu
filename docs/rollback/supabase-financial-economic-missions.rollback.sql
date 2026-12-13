-- Rollback de docs/supabase-financial-economic-missions.sql (ARA-43).
-- Remove as RPCs e a tabela de missões econômicas e devolve o contrato de tarefas
-- ao estado anterior (related_type rfq/proposal/contract; fin_object_legal_entity sem
-- economic_mission). Destrutivo: missões, planos, aprovações e evidências são apagados;
-- os eventos em fin_events permanecem (trilha imutável). Tarefas criadas por missão
-- continuam existindo como tarefas avulsas de quem as criou (sem vínculo e sem entidade).
-- Só execute após exportação e revisão do proprietário.
begin;

update public.fin_tasks set related_type = null, related_id = null where related_type = 'economic_mission';

drop function if exists public.fin_economic_mission_verify(uuid, bigint, uuid);
drop function if exists public.fin_economic_mission_perform(uuid, bigint, uuid);
drop function if exists public.fin_economic_mission_fenced(uuid, bigint, uuid);
drop function if exists public.fin_economic_mission_claim(uuid, uuid, integer);
drop function if exists public.fin_economic_mission_cancel(uuid, integer, text);
drop function if exists public.fin_economic_mission_decide(uuid, integer, text, text, text, integer);
drop function if exists public.fin_economic_mission_propose(uuid);
drop function if exists public.fin_economic_mission_consume(uuid, text, uuid, uuid);
drop function if exists public.fin_economic_mission_attest_execution(uuid, uuid, integer, text, text);
drop function if exists public.fin_economic_mission_attest_reading(uuid, uuid, uuid, date, text, jsonb, jsonb, jsonb);
drop function if exists public.fin_economic_mission_close(public.fin_economic_missions, text, text, jsonb);
drop function if exists public.fin_economic_mission_lock(uuid, text[]);
drop function if exists public.fin_economic_mission_event(public.fin_economic_missions, text, jsonb);
drop function if exists public.fin_economic_mission_plan_hash(jsonb);

alter table public.fin_tasks drop constraint if exists fin_tasks_related_type_check;
alter table public.fin_tasks add constraint fin_tasks_related_type_check
  check (related_type is null or related_type in ('rfq','proposal','contract'));

create or replace function public.fin_object_legal_entity(p_type text, p_id uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select case p_type
    when 'rfq' then (select r.legal_entity_id from public.fin_rfqs r where r.id = p_id)
    when 'proposal' then (select r.legal_entity_id from public.fin_proposals p join public.fin_rfqs r on r.id = p.rfq_id where p.id = p_id)
    when 'decision' then (select r.legal_entity_id from public.fin_decisions d join public.fin_rfqs r on r.id = d.rfq_id where d.id = p_id)
    when 'approval' then (select r.legal_entity_id from public.fin_approval_requests a join public.fin_rfqs r on r.id = a.rfq_id where a.id = p_id)
    when 'contract' then (select c.legal_entity_id from public.fin_contracts c where c.id = p_id)
    when 'task' then (select t.legal_entity_id from public.fin_tasks t where t.id = p_id)
    when 'legal_entity' then p_id
    when 'facility' then (select f.legal_entity_id from public.fin_facilities f where f.id = p_id)
    when 'guarantee' then (select g.legal_entity_id from public.fin_guarantees g where g.id = p_id)
    else null end;
$$;
revoke all on function public.fin_object_legal_entity(text, uuid) from public, anon, authenticated;

drop table if exists public.fin_economic_missions;
drop table if exists public.fin_economic_mission_attestations;

update public.fin_settings set value = 'financial-award-group-contracts-1' where key = 'schema_version';

commit;

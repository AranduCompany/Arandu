\set ON_ERROR_STOP on
-- Depois do rollback de economic-missions: nada da missão resta e o contrato de tarefas
-- volta ao anterior (economic_mission recusado; tipos antigos aceitos).
do $$ begin
  if to_regclass('public.fin_economic_missions') is not null then raise exception 'mission table survived rollback'; end if;
  if to_regclass('public.fin_economic_mission_attestations') is not null then raise exception 'attestation table survived rollback'; end if;
  if exists (select 1 from pg_proc where proname like 'fin_economic_mission%') then raise exception 'mission functions survived rollback'; end if;
  if exists (select 1 from public.fin_tasks where related_type = 'economic_mission') then raise exception 'mission task link survived'; end if;
  if pg_get_constraintdef((select oid from pg_constraint where conname = 'fin_tasks_related_type_check' and conrelid = 'public.fin_tasks'::regclass)) like '%economic_mission%' then
    raise exception 'task related type not restored'; end if;
  if public.fin_object_legal_entity('economic_mission', gen_random_uuid()) is not null then raise exception 'entity resolver not restored'; end if;
  if (select value from public.fin_settings where key = 'schema_version') <> 'financial-award-group-contracts-1' then raise exception 'schema version not restored'; end if;
end $$;

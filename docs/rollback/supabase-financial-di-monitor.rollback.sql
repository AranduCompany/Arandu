begin;
drop function if exists public.fin_di_monitor_record(uuid,uuid,uuid,text,jsonb);
drop function if exists public.fin_di_monitor_next(uuid,uuid);
drop function if exists public.fin_di_policy(uuid,uuid,boolean,bigint,text,uuid);
drop index if exists public.fin_di_evaluation_once;
drop index if exists public.fin_di_monitor_history;
update public.fin_settings set value = 'financial-economic-missions-1' where key = 'schema_version';
commit;

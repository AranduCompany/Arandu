-- Rollback de financial-economic-notifications-1. Os avisos econômicos são derivados (retenção operacional) e as
-- preferências desses três tipos só existem com eles; saem para que os checks anteriores voltem a valer. Missões,
-- eventos e avisos de contratação não são tocados.
begin;
drop trigger if exists fin_notify_economic_mission on public.fin_events;
drop function if exists public.fin_notify_economic_mission();
delete from public.fin_notifications where event_type in ('economic_mission_proposed','economic_mission_decided','economic_mission_closed') or object_type = 'economic_mission';
delete from public.fin_notification_preferences where event_type in ('economic_mission_proposed','economic_mission_decided','economic_mission_closed');
alter table public.fin_notifications drop constraint if exists fin_notifications_event_type_check;
alter table public.fin_notifications add constraint fin_notifications_event_type_check check (event_type in ('mention','comment','proposal_received','proposal_revised','approval_requested','approval_approved','approval_rejected','approval_changes_requested','renewal_due','task_assigned','policy_exception_requested','policy_exception_decided'));
alter table public.fin_notification_preferences drop constraint if exists fin_notification_preferences_event_type_check;
alter table public.fin_notification_preferences add constraint fin_notification_preferences_event_type_check check (event_type in ('mention','comment','proposal_received','proposal_revised','approval_requested','approval_approved','approval_rejected','approval_changes_requested','renewal_due','task_assigned','policy_exception_requested','policy_exception_decided'));
alter table public.fin_notifications drop constraint if exists fin_notifications_object_type_check;
alter table public.fin_notifications add constraint fin_notifications_object_type_check check (object_type in ('rfq','proposal','approval','contract','task'));
create or replace function public.fin_set_notification_preference(p_org uuid,p_event text,p_in_app boolean,p_email boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
 if not public.fin_has_role(p_org) then raise exception 'forbidden'; end if;
 if p_event not in ('mention','comment','proposal_received','proposal_revised','approval_requested','approval_approved','approval_rejected','approval_changes_requested','renewal_due','task_assigned','policy_exception_requested','policy_exception_decided')
 or p_in_app is null or p_email is null then raise exception 'invalid preference'; end if;
 insert into public.fin_notification_preferences(organization_id,user_id,event_type,in_app,email)
 values(p_org,auth.uid(),p_event,p_in_app,p_email)
 on conflict(organization_id,user_id,event_type) do update set in_app=excluded.in_app,email=excluded.email;
end $$;
update public.fin_settings set value = 'financial-mission-followups-1', updated_at = now() where key = 'schema_version';
commit;

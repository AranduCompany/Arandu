-- Avisos econômicos (ARA-58): a central de notificações passa a avisar sobre missões econômicas, não só sobre
-- contratação. Marker: financial-economic-notifications-1. Aditivo e reaplicável.
-- Rollback: docs/rollback/supabase-financial-economic-notifications.rollback.sql
--
-- Três avisos, só no aplicativo (o envio por e-mail continua restrito aos tipos já revisados):
--   economic_mission_proposed  missão proposta → quem pode decidir (admin ou finance_manager com acesso à entidade),
--                              nunca quem propôs nem quem registrou o evento;
--   economic_mission_decided   aprovada ou rejeitada → quem propôs, se não foi quem decidiu;
--   economic_mission_closed    concluída, falhou, cancelada, expirada ou bloqueada → quem propôs e quem decidiu,
--                              exceto quem registrou o evento.
-- O aviso não carrega valor, objetivo, entidade nem plano: só diz que há algo e leva à missão, onde o acesso é
-- conferido de novo. Nenhuma ação é tomada a partir do aviso. A função de avisos de contratação (fin_notify_event)
-- não muda: o gatilho novo só olha eventos com entity_type = 'economic_mission'.
begin;

do $$ begin
  if to_regclass('public.fin_economic_missions') is null
     or coalesce((select value from public.fin_settings where key = 'schema_version'), '')
        not in ('financial-mission-followups-1', 'financial-economic-notifications-1') then
    raise exception 'economic notifications requires schema financial-mission-followups-1';
  end if;
end $$;

alter table public.fin_notifications drop constraint if exists fin_notifications_event_type_check;
alter table public.fin_notifications add constraint fin_notifications_event_type_check check (event_type in ('mention','comment','proposal_received','proposal_revised','approval_requested','approval_approved','approval_rejected','approval_changes_requested','renewal_due','task_assigned','policy_exception_requested','policy_exception_decided','economic_mission_proposed','economic_mission_decided','economic_mission_closed'));
alter table public.fin_notification_preferences drop constraint if exists fin_notification_preferences_event_type_check;
alter table public.fin_notification_preferences add constraint fin_notification_preferences_event_type_check check (event_type in ('mention','comment','proposal_received','proposal_revised','approval_requested','approval_approved','approval_rejected','approval_changes_requested','renewal_due','task_assigned','policy_exception_requested','policy_exception_decided','economic_mission_proposed','economic_mission_decided','economic_mission_closed'));
alter table public.fin_notifications drop constraint if exists fin_notifications_object_type_check;
alter table public.fin_notifications add constraint fin_notifications_object_type_check check (object_type in ('rfq','proposal','approval','contract','task','economic_mission'));

create or replace function public.fin_notify_economic_mission()
returns trigger language plpgsql security definer set search_path = '' as $$
declare m public.fin_economic_missions; v_user uuid;
begin
  select * into m from public.fin_economic_missions where id = new.entity_id and organization_id = new.organization_id;
  if not found then return new; end if;
  if new.event_type = 'mission_proposed' then
    for v_user in select mb.user_id from public.fin_members mb
                   where mb.organization_id = m.organization_id
                     and mb.user_id is distinct from m.proposed_by and mb.user_id is distinct from new.actor_id
                     and public.fin_approval_member_eligible(m.organization_id, m.legal_entity_id, mb.user_id, array['admin','finance_manager'], 'any')
                   order by mb.user_id limit 50 loop
      insert into public.fin_notifications(organization_id, user_id, event_type, object_type, object_id, event_id, title, body)
      values (m.organization_id, v_user, 'economic_mission_proposed', 'economic_mission', m.id, new.id, 'Missão econômica para decidir',
        'Uma missão econômica aguarda decisão. Abra a missão para ver a leitura e o plano. Aprovar autoriza só a tarefa interna do plano.')
      on conflict (user_id, event_type, event_id) do nothing;
    end loop;
  elsif new.event_type in ('mission_approved', 'mission_rejected') then
    if m.proposed_by is not null and m.proposed_by is distinct from new.actor_id then
      insert into public.fin_notifications(organization_id, user_id, event_type, object_type, object_id, event_id, title, body)
      values (m.organization_id, m.proposed_by, 'economic_mission_decided', 'economic_mission', m.id, new.id,
        case new.event_type when 'mission_approved' then 'Missão econômica aprovada' else 'Missão econômica rejeitada' end,
        'A missão que você propôs foi decidida. Abra a missão para ver a decisão e a nota.')
      on conflict (user_id, event_type, event_id) do nothing;
    end if;
  elsif new.event_type in ('mission_completed', 'mission_failed', 'mission_cancelled', 'mission_expired', 'mission_blocked') then
    for v_user in select distinct u from unnest(array[m.proposed_by, m.decided_by]) u
                   where u is not null and u is distinct from new.actor_id
                     and exists (select 1 from public.fin_members mb where mb.organization_id = m.organization_id and mb.user_id = u) loop
      insert into public.fin_notifications(organization_id, user_id, event_type, object_type, object_id, event_id, title, body)
      values (m.organization_id, v_user, 'economic_mission_closed', 'economic_mission', m.id, new.id, 'Missão econômica encerrada',
        'Uma missão em que você atuou foi encerrada. Abra a missão para ver o estado e o resultado.')
      on conflict (user_id, event_type, event_id) do nothing;
    end loop;
  end if;
  return new;
end $$;
revoke all on function public.fin_notify_economic_mission() from public, anon, authenticated;

drop trigger if exists fin_notify_economic_mission on public.fin_events;
create trigger fin_notify_economic_mission after insert on public.fin_events
for each row when (new.entity_type = 'economic_mission') execute function public.fin_notify_economic_mission();

-- Preferência por tipo aceita os avisos econômicos (silenciar no aplicativo continua possível).
create or replace function public.fin_set_notification_preference(p_org uuid,p_event text,p_in_app boolean,p_email boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
 if not public.fin_has_role(p_org) then raise exception 'forbidden'; end if;
 if p_event not in ('mention','comment','proposal_received','proposal_revised','approval_requested','approval_approved','approval_rejected','approval_changes_requested','renewal_due','task_assigned','policy_exception_requested','policy_exception_decided','economic_mission_proposed','economic_mission_decided','economic_mission_closed')
 or p_in_app is null or p_email is null then raise exception 'invalid preference'; end if;
 insert into public.fin_notification_preferences(organization_id,user_id,event_type,in_app,email)
 values(p_org,auth.uid(),p_event,p_in_app,p_email)
 on conflict(organization_id,user_id,event_type) do update set in_app=excluded.in_app,email=excluded.email;
end $$;

insert into public.fin_settings(key, value) values ('schema_version', 'financial-economic-notifications-1')
on conflict (key) do update set value = excluded.value, updated_at = now();
commit;

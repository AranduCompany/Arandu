begin;

create unique index if not exists fin_di_evaluation_once
  on public.fin_events(organization_id, legal_entity_id, (metadata->>'capture'))
  where event_type in ('di_monitor_assessed','di_material');
create index if not exists fin_di_monitor_history
  on public.fin_events(organization_id, legal_entity_id, event_type, happened_at desc, id desc)
  where event_type in ('di_monitor_policy','di_monitor_assessed','di_material');

create or replace function public.fin_di_policy(p_org uuid, p_entity uuid, p_enabled boolean,
  p_cents bigint, p_calendar text, p_expected uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare last_id uuid; new_id uuid;
begin
  perform 1 from public.fin_legal_entities e join public.fin_organizations o on o.id=e.organization_id
    where e.id=p_entity and e.organization_id=p_org and e.status='active' and o.kind='BUYER'
    and public.fin_entity_allows(p_org,p_entity,array['admin']) for update of e;
  if not found then raise exception 'forbidden'; end if;
  if p_enabled is null or (p_enabled and (p_cents is null or p_cents not between 1 and 99999999999999
    or p_calendar is null or length(p_calendar)>2000 or p_calendar !~ '^(nenhum|[0-9]{4}-[0-9]{2}-[0-9]{2}(,[0-9]{4}-[0-9]{2}-[0-9]{2})*)$'))
    then raise exception 'invalid capture'; end if;
  -- The Demo integration runs PostgreSQL 15. Validate actual calendar dates there too.
  if p_enabled and p_calendar <> 'nenhum' then
    begin
      if exists(select 1 from unnest(string_to_array(p_calendar,',')) d
        group by d::date having count(*)>1) then raise exception 'invalid capture'; end if;
    exception when invalid_datetime_format or datetime_field_overflow then
      raise exception 'invalid capture';
    end;
  end if;
  select id into last_id from public.fin_events where organization_id=p_org and legal_entity_id=p_entity
    and event_type='di_monitor_policy' order by happened_at desc,id desc limit 1;
  if last_id is distinct from p_expected then raise exception 'version conflict'; end if;
  insert into public.fin_events(organization_id,entity_type,entity_id,event_type,actor_id,happened_at,metadata)
    values(p_org,'legal_entity',p_entity,'di_monitor_policy',auth.uid(),clock_timestamp(),
      jsonb_build_object('enabled',p_enabled,'cents',case when p_enabled then p_cents end,
        'calendar',case when p_enabled then p_calendar end)) returning id into new_id;
  return new_id;
end $$;
revoke all on function public.fin_di_policy(uuid,uuid,boolean,bigint,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.fin_di_policy(uuid,uuid,boolean,bigint,text,uuid) to authenticated;

-- Server-only projection. Never accept a tenant, a balance or a rate from a cron request.
create or replace function public.fin_di_monitor_next(p_run uuid,p_lease uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  policy public.fin_events%rowtype;
  cap public.fin_di_captures%rowtype;
  prev public.fin_di_captures%rowtype;
  payload jsonb;
  pending_hash text; selected_policy uuid;
begin
  if auth.uid() is not null or not exists(select 1 from public.fin_job_leases
    where job='sgs_12' and run_id=p_run and lease_token=p_lease and expires_at>clock_timestamp())
    then raise exception 'stale lease'; end if;
  with latest as (
    select distinct on (organization_id,legal_entity_id) * from public.fin_events where event_type='di_monitor_policy'
    order by organization_id,legal_entity_id,happened_at desc,id desc
  )
  select p.id,pending.content_hash into selected_policy,pending_hash from latest p
    join public.fin_organizations o on o.id=p.organization_id and o.kind='BUYER'
    join public.fin_legal_entities e on e.organization_id=o.id and e.id=p.legal_entity_id and e.status='active'
    join public.fin_members m on m.organization_id=o.id and m.user_id=p.actor_id and m.role='admin' and m.entity_scope='group'
    join lateral (select c.collected_at,c.content_hash from public.fin_di_captures c where c.series_id=12
      and c.collected_at>p.happened_at and c.collected_at<=clock_timestamp()
      and not exists(select 1 from public.fin_events a where a.organization_id=o.id and a.legal_entity_id=e.id
        and a.event_type in ('di_monitor_assessed','di_material') and a.metadata->>'capture'=c.content_hash)
      order by c.collected_at,c.content_hash limit 1) pending on true
    where p.metadata->>'enabled'='true' order by pending.collected_at,p.id limit 1;
  if not found then return null; end if;
  select * into strict policy from public.fin_events where id=selected_policy;
  select * into strict cap from public.fin_di_captures where content_hash=pending_hash;
  select c.* into prev from public.fin_di_captures c where c.series_id=12 and c.collected_at<cap.collected_at
    order by c.collected_at desc,c.content_hash limit 1;
  payload := jsonb_build_object('policy',policy.id,'org',policy.organization_id,'entity',policy.legal_entity_id,
    'cents',policy.metadata->'cents','calendar',policy.metadata->'calendar','current',to_jsonb(cap),'previous',case when prev.content_hash is not null then to_jsonb(prev) end,
    'ambiguous',exists(select 1 from public.fin_di_captures c where c.series_id=12 and
      c.collected_at in (cap.collected_at,prev.collected_at) and c.content_hash<>cap.content_hash and c.content_hash is distinct from prev.content_hash));

  -- Restore each changed field at the exact capture instant before selecting the entity.
  with restored as (
    select f.id, to_jsonb(f) || coalesce((select jsonb_object_agg(k.key,k.value order by h.changed_at desc)
      from public.fin_facility_history h cross join lateral jsonb_each(h.previous) k
      where h.organization_id=f.organization_id and h.facility_id=f.id and h.changed_at>cap.collected_at),'{}') as r
    from public.fin_facilities f where f.organization_id=policy.organization_id and f.created_at<=cap.collected_at
  ), scoped as (
    select id,r from restored where r->>'legal_entity_id'=policy.legal_entity_id::text order by id limit 501
  ), versions as (
    select distinct on(v.contract_id) v.organization_id,v.contract_id,v.version,v.effective_from,v.recorded_at,
      (select jsonb_object_agg(key,value) from jsonb_each(v.terms)
       where key in ('indexer','spread_pct_year','di_percentage','di_convention','di_calendar',
         'amortization','payment_schedule','fees','currency')) as terms
    from public.fin_contract_versions v where v.organization_id=policy.organization_id
      and v.contract_id in (select (r->>'contract_id')::uuid from scoped)
      and v.recorded_at<=cap.collected_at and v.effective_from<=(cap.collected_at at time zone 'UTC')::date
    order by v.contract_id,v.version desc
  ), balances as (
    select b.organization_id,b.facility_id,b.as_of,b.recorded_at,b.outstanding_amount::text,
      dense_rank() over(partition by b.facility_id order by b.as_of desc,b.recorded_at desc) as n
    from public.fin_facility_balances b where b.organization_id=policy.organization_id and b.facility_id in(select id from scoped)
      and b.recorded_at<=cap.collected_at and b.as_of<=(cap.collected_at at time zone 'UTC')::date
  )
  select payload || jsonb_build_object(
    'ambiguous',(payload->>'ambiguous')::boolean or exists(
      select 1 from public.fin_facility_history h cross join lateral jsonb_each(h.previous) k
      where h.organization_id=policy.organization_id and h.changed_at>cap.collected_at
        and h.facility_id in (select id from scoped)
      group by h.facility_id,h.changed_at,k.key having count(distinct k.value)>1),
    'facilities',coalesce((select jsonb_agg((select jsonb_object_agg(key,value) from jsonb_each(r)
      where key in ('id','organization_id','legal_entity_id','created_at','name','contract_id','status',
        'starts_on','maturity_on','amortization','currency','indexer','spread_pct_year')) order by id) from scoped),'[]'),
    'versions',coalesce((select jsonb_agg(v order by contract_id) from versions v),'[]'),
    'balances',coalesce((select jsonb_agg(b order by facility_id) from balances b where n=1),'[]'))
    into payload;
  return payload;
end $$;

create or replace function public.fin_di_monitor_record(p_run uuid,p_lease uuid,p_policy uuid,p_capture text,p_evidence jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare p public.fin_events%rowtype; material boolean;
begin
  select * into p from public.fin_events where id=p_policy and event_type='di_monitor_policy' and metadata->>'enabled'='true';
  if not found or auth.uid() is not null then raise exception 'forbidden'; end if;
  perform 1 from public.fin_legal_entities e join public.fin_members m on m.organization_id=e.organization_id
    where e.id=p.legal_entity_id and e.organization_id=p.organization_id and e.status='active'
      and m.user_id=p.actor_id and m.role='admin' and m.entity_scope='group' for update of e,m;
  if not found or p.id is distinct from (select id from public.fin_events where organization_id=p.organization_id
    and legal_entity_id=p.legal_entity_id and event_type='di_monitor_policy' order by happened_at desc,id desc limit 1)
    then raise exception 'forbidden'; end if;
  perform 1 from public.fin_job_leases where job='sgs_12' and run_id=p_run and lease_token=p_lease
    and expires_at>clock_timestamp() for update;
  if not found then raise exception 'stale lease'; end if;
  if not exists(select 1 from public.fin_di_captures c where c.content_hash=p_capture and series_id=12
    and c.collected_at>p.happened_at and c.collected_at<=clock_timestamp())
    or jsonb_typeof(p_evidence) is distinct from 'object' then raise exception 'invalid capture'; end if;
  select exists(select 1 from jsonb_array_elements(p_evidence->'exposures') x
    where abs((x->>'delta_cents')::numeric)>=(p.metadata->>'cents')::bigint) into material;
  if material and (p_evidence->>'status' is distinct from 'material'
    or p_evidence#>>'{after,hash}' is distinct from p_capture
    or not exists(select 1 from public.fin_di_captures c where c.content_hash=p_capture
      and c.collected_at=(p_evidence->>'collected_at')::timestamptz
      and p_evidence#>>'{before,hash}'=(select prev.content_hash from public.fin_di_captures prev
        where prev.series_id=12 and prev.collected_at<c.collected_at order by prev.collected_at desc,prev.content_hash limit 1)))
    then raise exception 'invalid capture'; end if;
  insert into public.fin_events(organization_id,entity_type,entity_id,event_type,metadata)
    values(p.organization_id,'legal_entity',p.legal_entity_id,case when material then 'di_material' else 'di_monitor_assessed' end,
      p_evidence || jsonb_build_object('capture',p_capture,'policy',p.id,'threshold_cents',p.metadata->'cents','run',p_run))
    on conflict do nothing;
  return found;
end $$;
revoke all on function public.fin_di_monitor_next(uuid,uuid), public.fin_di_monitor_record(uuid,uuid,uuid,text,jsonb)
  from public,anon,authenticated;
grant execute on function public.fin_di_monitor_next(uuid,uuid), public.fin_di_monitor_record(uuid,uuid,uuid,text,jsonb) to service_role;

insert into public.fin_settings(key,value) values ('schema_version', 'financial-di-monitor-1')
on conflict(key) do update set value=excluded.value,updated_at=now();
commit;

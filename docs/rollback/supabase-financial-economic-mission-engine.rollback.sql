-- Rollback de docs/supabase-financial-economic-mission-engine.sql.
-- Destrutivo para o que o motor criou: missões de origem por política e o registro de
-- processamento são apagados (eventos em fin_events permanecem: trilha imutável). Tarefas
-- criadas por essas missões continuam como tarefas avulsas, sem vínculo. Restaura a RPC de
-- reivindicação e fin_job_begin anteriores. Só execute após exportação e revisão do proprietário.
begin;

drop function if exists public.fin_economic_mission_intake_next(uuid, uuid);
drop function if exists public.fin_economic_mission_intake_process(uuid, uuid);
drop function if exists public.fin_economic_mission_authorize_proposals(uuid, uuid, boolean, uuid);
drop function if exists public.fin_economic_mission_proposal_authorization(uuid, uuid, timestamptz);
drop table if exists public.fin_economic_mission_intake;
update public.fin_tasks t set related_type = null, related_id = null
  from public.fin_economic_missions m where t.related_type = 'economic_mission' and t.related_id = m.id and m.origin_kind = 'policy';
delete from public.fin_economic_missions where origin_kind = 'policy';
create or replace function public.fin_economic_mission_claim(p_mission uuid, p_attestation uuid, p_lease_seconds integer default 120)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare m public.fin_economic_missions; r public.fin_economic_missions; a public.fin_economic_mission_attestations; p_fingerprint text;
begin
  m := public.fin_economic_mission_lock(p_mission, array['admin','finance_manager']);
  if p_lease_seconds is null or p_lease_seconds not between 10 and 600 then raise exception 'invalid mission'; end if;
  if m.state in ('executing','verifying') and m.lease_expires_at > now() then
    return jsonb_build_object('ok', false, 'reason', 'lease_held', 'state', m.state);
  end if;
  if m.state not in ('approved','executing','verifying') then
    return jsonb_build_object('ok', false, 'reason', 'not_executable', 'state', m.state);
  end if;
  -- Antes de existir efeito, aprovação vencida e leitura mudada impedem a execução.
  if m.task_id is null then
    -- Sem efeito ainda: a revalidação econômica é obrigatória e só vale atestada pelo
    -- servidor para esta missão, nesta versão, neste plano aprovado, por quem executa.
    a := public.fin_economic_mission_consume(p_attestation, 'execute', m.organization_id, m.legal_entity_id);
    if a.mission_id <> m.id or a.mission_version <> m.version or a.plan_hash <> m.approved_plan_hash or a.as_of <> m.as_of then
      raise exception 'mission attestation invalid';
    end if;
    p_fingerprint := a.reading_fingerprint;
    if m.approval_expires_at <= now() then
      r := public.fin_economic_mission_close(m, 'expired', 'approval_expired');
      return jsonb_build_object('ok', false, 'reason', 'approval_expired', 'state', r.state);
    end if;
    if m.approved_plan_hash is distinct from public.fin_economic_mission_plan_hash(m.plan) then
      r := public.fin_economic_mission_close(m, 'blocked', 'plan_changed_after_approval');
      return jsonb_build_object('ok', false, 'reason', 'plan_changed_after_approval', 'state', r.state);
    end if;
    if p_fingerprint is distinct from m.reading_fingerprint then
      r := public.fin_economic_mission_close(m, 'blocked', 'economic_context_changed',
        jsonb_build_object('approved_fingerprint', m.reading_fingerprint, 'current_fingerprint', left(coalesce(p_fingerprint, ''), 64)));
      return jsonb_build_object('ok', false, 'reason', 'economic_context_changed', 'state', r.state);
    end if;
  end if;
  update public.fin_economic_missions
     set state = case when m.state = 'approved' then 'executing' else m.state end,
         fence = fence + 1, lease_token = gen_random_uuid(),
         lease_expires_at = now() + make_interval(secs => p_lease_seconds),
         claimed_by = auth.uid(), version = version + 1, updated_at = now(),
         execution_attestation = coalesce(a.id, execution_attestation)
   where id = m.id returning * into r;
  perform public.fin_economic_mission_event(r, case when m.state = 'approved' then 'mission_execution_claimed' else 'mission_recovery_claimed' end,
    jsonb_build_object('from', m.state, 'previous_fence', m.fence));
  return jsonb_build_object('ok', true, 'state', r.state, 'fence', r.fence, 'lease_token', r.lease_token, 'lease_expires_at', r.lease_expires_at);
end $$;
drop function if exists public.fin_economic_mission_policy_context(public.fin_economic_missions);
drop function if exists public.fin_economic_mission_policy_problem(uuid, uuid, uuid);
drop function if exists public.fin_economic_mission_job_lease(uuid, uuid);
drop function if exists public.fin_economic_mission_brl(numeric);
drop index if exists public.fin_economic_missions_dedup_idx;
drop index if exists public.fin_economic_missions_source_event_idx;
alter table public.fin_economic_missions drop constraint if exists fin_economic_missions_origin_kind_check;
alter table public.fin_economic_missions alter column proposed_by set not null;
alter table public.fin_economic_missions alter column proposal_attestation set not null;
alter table public.fin_economic_missions drop column if exists priority, drop column if exists dedup_key,
  drop column if exists intake_run, drop column if exists proposed_by_job, drop column if exists policy_authorized_by,
  drop column if exists policy_event_id, drop column if exists source_event_id, drop column if exists origin_kind,
  drop column if exists proposal_authorization_id, drop column if exists proposal_authorized_by;

delete from public.fin_job_leases where job = 'economic_missions';
update public.fin_job_runs set status = 'failed', error_code = 'rolled_back', finished_at = coalesce(finished_at, clock_timestamp())
 where job = 'economic_missions' and status = 'running';
delete from public.fin_job_runs where job = 'economic_missions';
alter table public.fin_job_runs drop constraint if exists fin_job_runs_job_check;
alter table public.fin_job_runs add constraint fin_job_runs_job_check check(job in
  ('renewals','contract_milestones','approval_deadlines','webhooks','email_outbox','retention','data_exports','offboarding','opportunities','sgs_1','sgs_11','sgs_12','sgs_432'));
alter table public.fin_job_leases drop constraint if exists fin_job_leases_job_check;
alter table public.fin_job_leases add constraint fin_job_leases_job_check check(job in
  ('renewals','contract_milestones','approval_deadlines','webhooks','email_outbox','retention','data_exports','offboarding','opportunities','sgs_1','sgs_11','sgs_12','sgs_432'));
create or replace function public.fin_job_begin(p_job text, p_request_id text, p_started_at timestamptz, p_lease_seconds integer default 90)
returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '1s' as $$
declare v_id uuid; v_token uuid := gen_random_uuid(); v_expires timestamptz;
begin
  if auth.uid() is not null then raise exception 'forbidden'; end if;
  if p_job is null or p_job not in ('renewals','contract_milestones','approval_deadlines','webhooks','email_outbox','retention','data_exports','offboarding','opportunities','sgs_1','sgs_11','sgs_12','sgs_432')
    or p_request_id is null or p_request_id !~ '^[A-Za-z0-9-]{1,80}$'
    or p_started_at is null or abs(extract(epoch from clock_timestamp()-p_started_at)) > 60 then raise exception 'invalid job'; end if;
  if not pg_try_advisory_xact_lock(hashtext('fin_job_begin:'||p_job)) then return null; end if;
  if exists (select 1 from public.fin_job_leases where job=p_job and expires_at > clock_timestamp()) then return null; end if;
  update public.fin_job_runs set status='failed',failed=greatest(failed,1),error_code='lease_expired',finished_at=clock_timestamp()
    where job=p_job and status='running' and lease_expires_at <= clock_timestamp();
  v_expires := clock_timestamp() + make_interval(secs => least(greatest(coalesce(p_lease_seconds,90),30),120));
  insert into public.fin_job_runs(job,status,request_id,started_at,finished_at,lease_token,lease_expires_at)
    values(p_job,'running',p_request_id,p_started_at,null,v_token,v_expires) returning id into v_id;
  insert into public.fin_job_leases(job,run_id,lease_token,expires_at) values(p_job,v_id,v_token,v_expires)
    on conflict(job) do update set run_id=excluded.run_id,lease_token=excluded.lease_token,expires_at=excluded.expires_at;
  return jsonb_build_object('run_id',v_id,'lease_token',v_token);
end $$;

revoke all on function public.fin_job_begin(text, text, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.fin_job_begin(text, text, timestamptz, integer) to service_role;
-- Restaura o comportamento da migration anterior; mantém recibos históricos.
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
drop index if exists public.fin_di_monitor_retry_history;
update public.fin_settings set value = 'financial-di-monitor-1' where key = 'schema_version';
commit;

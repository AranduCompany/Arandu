begin;

create table if not exists public.fin_di_captures (
  series_id integer not null default 12 check (series_id in (1,11,12,432)),
  requested_from date not null,
  requested_through date not null,
  collected_at timestamptz not null,
  origin_url text not null check (length(origin_url) between 1 and 2048),
  rows jsonb not null check (jsonb_typeof(rows) = 'array' and jsonb_array_length(rows) between 1 and 15000),
  content_hash text primary key check (content_hash ~ '^[0-9a-f]{64}$'),
  check (requested_from <= requested_through and requested_through <= (collected_at at time zone 'UTC')::date)
);
create index if not exists fin_di_captures_cutoff on public.fin_di_captures (series_id, collected_at desc, content_hash);
alter table public.fin_di_captures enable row level security;
alter table public.fin_di_captures force row level security;
revoke all on public.fin_di_captures from public, anon, authenticated, service_role;
grant select on public.fin_di_captures to authenticated;
grant select, insert on public.fin_di_captures to service_role;

drop policy if exists fin_di_captures_read on public.fin_di_captures;
create policy fin_di_captures_read on public.fin_di_captures for select to authenticated using (
  exists (select 1 from public.fin_organizations o where o.kind = 'BUYER' and public.fin_has_role(o.id))
);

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
revoke all on function public.fin_job_begin(text,text,timestamptz,integer) from public,anon,authenticated;
grant execute on function public.fin_job_begin(text,text,timestamptz,integer) to service_role;
create or replace function public.fin_store_sgs_capture(p_run uuid, p_lease uuid, p_capture jsonb)
returns boolean language plpgsql security definer set search_path = '' set lock_timeout = '1s' as $$
declare c public.fin_di_captures%rowtype;
begin
  if auth.uid() is not null then raise exception 'forbidden'; end if;
  c := jsonb_populate_record(null::public.fin_di_captures, p_capture);
  perform 1 from public.fin_job_runs r join public.fin_job_leases l on l.run_id=r.id and l.job=r.job
    where r.job='sgs_'||c.series_id and r.id=p_run and r.status='running'
      and r.lease_token=p_lease and l.lease_token=p_lease
      and r.lease_expires_at>clock_timestamp() and l.expires_at>clock_timestamp()
    for update of r,l;
  if not found then raise exception 'stale lease'; end if;
  if c.collected_at>clock_timestamp()+interval '1 minute'
    or c.origin_url not like 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.'||c.series_id||'/dados?%'
    then raise exception 'invalid capture'; end if;
  insert into public.fin_di_captures select c.* on conflict(content_hash) do nothing;
  if not found and not exists(select 1 from public.fin_di_captures t where t=c) then
    raise exception 'invalid capture';
  end if;
  return true;
end $$;
revoke all on function public.fin_store_sgs_capture(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.fin_store_sgs_capture(uuid,uuid,jsonb) to service_role;

insert into public.fin_settings (key, value) values ('schema_version', 'financial-di-captures-1')
on conflict (key) do update set value = excluded.value, updated_at = now();

commit;

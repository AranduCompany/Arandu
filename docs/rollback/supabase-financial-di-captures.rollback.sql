begin;
drop function if exists public.fin_store_sgs_capture(uuid,uuid,jsonb);
delete from public.fin_job_leases where job in ('sgs_1','sgs_11','sgs_12','sgs_432');
-- Preserve historical job records while rejecting new SGS jobs after rollback.
alter table public.fin_job_runs drop constraint if exists fin_job_runs_job_check;
alter table public.fin_job_runs add constraint fin_job_runs_job_check check(job in
  ('renewals','contract_milestones','approval_deadlines','webhooks','email_outbox','retention','data_exports','offboarding','opportunities')) not valid;
alter table public.fin_job_leases drop constraint if exists fin_job_leases_job_check;
alter table public.fin_job_leases add constraint fin_job_leases_job_check check(job in
  ('renewals','contract_milestones','approval_deadlines','webhooks','email_outbox','retention','data_exports','offboarding','opportunities')) not valid;
alter table public.fin_job_leases validate constraint fin_job_leases_job_check;
do $$ begin
  if not exists (select 1 from public.fin_job_runs where job in ('sgs_1','sgs_11','sgs_12','sgs_432')) then
    alter table public.fin_job_runs validate constraint fin_job_runs_job_check;
  end if;
end $$;
create or replace function public.fin_job_begin(p_job text, p_request_id text, p_started_at timestamptz, p_lease_seconds integer default 90)
returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '1s' as $$
declare v_id uuid; v_token uuid := gen_random_uuid(); v_expires timestamptz;
begin
  if auth.uid() is not null then raise exception 'forbidden'; end if;
  if p_job is null or p_job not in ('renewals','contract_milestones','approval_deadlines','webhooks','email_outbox','retention','data_exports','offboarding','opportunities')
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
drop table if exists public.fin_di_captures;
update public.fin_settings set value = 'financial-award-group-contracts-1' where key = 'schema_version';

commit;

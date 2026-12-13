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
update public.fin_settings set value = 'financial-di-monitor-1' where key = 'schema_version';
commit;

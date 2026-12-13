-- Arandu — motor de missões econômicas (ARA-43, frente A).
--
-- Evento material do monitoramento DI (di_material, gravado só pelo servidor sob lease do
-- job sgs_12) vira proposta de missão persistente, sem pedido manual. A proposta não autoriza
-- nada: aprovação, execução e verificação seguem o fluxo supervisionado de economic-missions.
--
-- Regras:
--   * Identidade operacional = job economic_missions (lease e fencing de fin_job_runs). A
--     missão grava origem automatizada, versão da política e o administrador que a assinou;
--     proposed_by fica nulo (sem usuário humano fictício) e o sistema não tem rota de decisão.
--   * O chamador informa só a lease. Evento, captura, política, exposições e plano vêm do banco
--     e são conferidos entre si e com os contratos do tenant antes de qualquer gravação.
--   * Uma missão por alteração econômica (chave determinística) e um registro de processamento
--     por evento, na mesma transação da missão: repetição, concorrência e queda não duplicam.
--   * Missão aberta proposta ou aprovada é encerrada como substituída e nunca reaproveitada;
--     em execução, o evento é adiado.
--   * Antes do primeiro efeito, a execução revalida no banco política, capturas posteriores e
--     mudanças de contrato, saldo e exposição da entidade.
--   * Monitorar não é autorizar propor: a proposição automática exige autorização própria
--     (mission_proposal_authorization), explícita, versionada, revogável, por organização e
--     entidade, desligada por padrão e válida só para capturas posteriores à concessão.
--   * Um evento com falha não bloqueia a fila: cada evento roda em subtransação; falha grava
--     tentativa e próxima janela (backoff); após 5 tentativas o evento é encerrado como dead.
begin;

-- ------------------------------------------------------------------ identidade operacional
-- O motor roda como job do mecanismo existente (fin_job_runs/fin_job_leases), com lease e
-- fencing próprios. Não existe usuário humano fictício: a missão registra a origem
-- automatizada (job e execução), a versão da política e o administrador que a autorizou.
alter table public.fin_job_runs drop constraint if exists fin_job_runs_job_check;
alter table public.fin_job_runs add constraint fin_job_runs_job_check check(job in
  ('renewals','contract_milestones','approval_deadlines','webhooks','email_outbox','retention','data_exports','offboarding','opportunities','sgs_1','sgs_11','sgs_12','sgs_432','economic_missions'));
alter table public.fin_job_leases drop constraint if exists fin_job_leases_job_check;
alter table public.fin_job_leases add constraint fin_job_leases_job_check check(job in
  ('renewals','contract_milestones','approval_deadlines','webhooks','email_outbox','retention','data_exports','offboarding','opportunities','sgs_1','sgs_11','sgs_12','sgs_432','economic_missions'));
create or replace function public.fin_job_begin(p_job text, p_request_id text, p_started_at timestamptz, p_lease_seconds integer default 90)
returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '1s' as $$
declare v_id uuid; v_token uuid := gen_random_uuid(); v_expires timestamptz;
begin
  if auth.uid() is not null then raise exception 'forbidden'; end if;
  if p_job is null or p_job not in ('renewals','contract_milestones','approval_deadlines','webhooks','email_outbox','retention','data_exports','offboarding','opportunities','sgs_1','sgs_11','sgs_12','sgs_432','economic_missions')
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

-- ------------------------------------------------------------------ missão: origem por política
alter table public.fin_economic_missions add column if not exists origin_kind text not null default 'user';
alter table public.fin_economic_missions add column if not exists source_event_id uuid;
alter table public.fin_economic_missions add column if not exists policy_event_id uuid;
alter table public.fin_economic_missions add column if not exists policy_authorized_by uuid references auth.users(id);
alter table public.fin_economic_missions add column if not exists proposed_by_job text;
alter table public.fin_economic_missions add column if not exists intake_run uuid;
alter table public.fin_economic_missions add column if not exists dedup_key text;
alter table public.fin_economic_missions add column if not exists priority jsonb;
alter table public.fin_economic_missions add column if not exists proposal_authorization_id uuid;
alter table public.fin_economic_missions add column if not exists proposal_authorized_by uuid references auth.users(id);
alter table public.fin_economic_missions alter column proposed_by drop not null;
alter table public.fin_economic_missions alter column proposal_attestation drop not null;
alter table public.fin_economic_missions drop constraint if exists fin_economic_missions_origin_kind_check;
alter table public.fin_economic_missions add constraint fin_economic_missions_origin_kind_check check (
  (origin_kind = 'user' and proposed_by is not null and proposal_attestation is not null
     and source_event_id is null and policy_event_id is null and proposed_by_job is null and dedup_key is null
     and proposal_authorization_id is null and proposal_authorized_by is null)
  or (origin_kind = 'policy' and proposed_by is null and proposal_attestation is null
     and source_event_id is not null and policy_event_id is not null and policy_authorized_by is not null
     and proposed_by_job = 'economic_missions' and intake_run is not null
     and dedup_key ~ '^[a-f0-9]{64}$' and jsonb_typeof(priority) = 'object'
     and proposal_authorization_id is not null and proposal_authorized_by is not null));
-- A mesma alteração econômica nunca vira duas missões, em qualquer estado.
create unique index if not exists fin_economic_missions_dedup_idx on public.fin_economic_missions(dedup_key) where dedup_key is not null;
create unique index if not exists fin_economic_missions_source_event_idx on public.fin_economic_missions(source_event_id) where source_event_id is not null;

-- Registro de processamento por evento: gravado na mesma transação da missão.
create table if not exists public.fin_economic_mission_intake (
  event_id uuid primary key,
  organization_id uuid not null references public.fin_organizations(id),
  legal_entity_id uuid not null,
  outcome text not null check (outcome in ('proposed','duplicate','deferred','skipped_policy_inactive','skipped_policy_changed',
    'skipped_policy_revoked','skipped_not_authorized','rejected_evidence','failed','dead')),
  reason text not null check (length(reason) between 2 and 80),
  mission_id uuid,
  superseded_mission_id uuid,
  dedup_key text check (dedup_key is null or dedup_key ~ '^[a-f0-9]{64}$'),
  run_id uuid not null,
  attempts integer not null default 1 check (attempts >= 1),
  processed_at timestamptz not null default now(),
  -- Retentativa delimitada: só deferred e failed voltam à fila, depois desta janela.
  next_attempt_at timestamptz,
  last_error text check (last_error is null or last_error ~ '^[A-Z0-9]{5}$'),
  check ((outcome in ('deferred','failed')) = (next_attempt_at is not null)),
  foreign key (organization_id, legal_entity_id) references public.fin_legal_entities(organization_id, id),
  foreign key (organization_id, mission_id) references public.fin_economic_missions(organization_id, id),
  check ((outcome in ('proposed','duplicate')) = (mission_id is not null))
);
create index if not exists fin_economic_mission_intake_retry_idx
  on public.fin_economic_mission_intake(next_attempt_at) where next_attempt_at is not null;
create index if not exists fin_economic_mission_intake_entity_idx
  on public.fin_economic_mission_intake(organization_id, legal_entity_id, processed_at desc);
alter table public.fin_economic_mission_intake enable row level security;
alter table public.fin_economic_mission_intake force row level security;
revoke all on public.fin_economic_mission_intake from public, anon, authenticated, service_role;
grant select on public.fin_economic_mission_intake to authenticated;
grant select, delete on public.fin_economic_mission_intake to service_role;
drop policy if exists fin_economic_mission_intake_read on public.fin_economic_mission_intake;
create policy fin_economic_mission_intake_read on public.fin_economic_mission_intake for select to authenticated
  using (public.fin_has_role(organization_id) and public.fin_entity_visible(organization_id, legal_entity_id));

-- ------------------------------------------------------------------ apoio
create or replace function public.fin_economic_mission_brl(p_cents numeric)
returns text language sql immutable set search_path = '' as $$
  select case when p_cents < 0 then '-' else '' end || 'R$ '
    || translate(to_char(abs(p_cents) / 100.0, 'FM999,999,999,999,999,990.00'), ',.', '.,');
$$;

create or replace function public.fin_economic_mission_job_lease(p_run uuid, p_lease uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then raise exception 'forbidden'; end if;
  perform 1 from public.fin_job_runs r join public.fin_job_leases l on l.run_id = r.id and l.job = r.job
   where r.job = 'economic_missions' and r.id = p_run and r.status = 'running'
     and r.lease_token = p_lease and l.lease_token = p_lease
     and r.lease_expires_at > clock_timestamp() and l.expires_at > clock_timestamp()
   for update of r, l;
  if not found then raise exception 'stale lease'; end if;
end $$;

-- Política vigente da entidade e se ainda é válida: última versão, habilitada e assinada por
-- administrador de grupo ainda ativo. Retorna o motivo da invalidade (ou null).
create or replace function public.fin_economic_mission_policy_problem(p_policy uuid, p_org uuid, p_entity uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare latest public.fin_events%rowtype;
begin
  select * into latest from public.fin_events where organization_id = p_org and legal_entity_id = p_entity
     and event_type = 'di_monitor_policy' order by happened_at desc, id desc limit 1;
  if not found or latest.id <> p_policy then return 'skipped_policy_changed'; end if;
  if latest.metadata->>'enabled' is distinct from 'true' then return 'skipped_policy_inactive'; end if;
  if not exists (select 1 from public.fin_members m where m.organization_id = p_org and m.user_id = latest.actor_id
                   and m.role = 'admin' and m.entity_scope = 'group') then return 'skipped_policy_revoked'; end if;
  return null;
end $$;

-- ------------------------------------------------------------------ autorização de proposição
-- Monitorar não autoriza propor. Esta autorização é própria: explícita, versionada (p_expected),
-- revogável, por organização e entidade, assinada por administrador de grupo e desligada por
-- padrão (sem evento = sem autorização). Vale só para capturas coletadas depois da concessão.
-- Revogar encerra as propostas automáticas abertas (proposed/approved) da entidade como
-- bloqueadas, com o revogador como autor. Execução já reivindicada por uma pessoa não é
-- interrompida: a aprovação humana dela é anterior à revogação.
create or replace function public.fin_economic_mission_authorize_proposals(p_org uuid, p_entity uuid, p_enabled boolean, p_expected uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare last_id uuid; new_id uuid; m public.fin_economic_missions; closed int := 0;
begin
  if auth.uid() is null or p_enabled is null then raise exception 'forbidden'; end if;
  perform 1 from public.fin_legal_entities e join public.fin_organizations o on o.id = e.organization_id
   where e.id = p_entity and e.organization_id = p_org and e.status = 'active' and o.kind = 'BUYER'
     and public.fin_entity_allows(p_org, p_entity, array['admin'])
     and exists (select 1 from public.fin_members x where x.organization_id = p_org and x.user_id = auth.uid()
                   and x.role = 'admin' and x.entity_scope = 'group')
   for update of e;
  if not found then raise exception 'forbidden'; end if;
  select id into last_id from public.fin_events where organization_id = p_org and legal_entity_id = p_entity
     and event_type = 'mission_proposal_authorization' order by happened_at desc, id desc limit 1;
  if last_id is distinct from p_expected then raise exception 'version conflict'; end if;
  insert into public.fin_events(organization_id, entity_type, entity_id, event_type, actor_id, happened_at, metadata)
  values (p_org, 'legal_entity', p_entity, 'mission_proposal_authorization', auth.uid(), clock_timestamp(),
          jsonb_build_object('enabled', p_enabled, 'scope', 'debt_service_review:di', 'grants', 'propose_only', 'previous', p_expected))
  returning id into new_id;
  if not p_enabled then
    for m in select * from public.fin_economic_missions where organization_id = p_org and legal_entity_id = p_entity
               and origin_kind = 'policy' and state in ('proposed','approved') for update loop
      perform public.fin_economic_mission_close(m, 'blocked', 'proposal_authorization_revoked', jsonb_build_object('authorization', new_id));
      closed := closed + 1;
    end loop;
  end if;
  return jsonb_build_object('id', new_id, 'enabled', p_enabled, 'closed_missions', closed);
end $$;

-- Autorização vigente para propor nesta entidade (e, com p_collected_at, concedida antes da captura).
create or replace function public.fin_economic_mission_proposal_authorization(p_org uuid, p_entity uuid, p_collected_at timestamptz)
returns public.fin_events language plpgsql stable security definer set search_path = '' as $$
declare a public.fin_events;
begin
  select * into a from public.fin_events where organization_id = p_org and legal_entity_id = p_entity
     and event_type = 'mission_proposal_authorization' order by happened_at desc, id desc limit 1;
  if a.id is null or a.metadata->>'enabled' is distinct from 'true'
     or (p_collected_at is not null and a.happened_at >= p_collected_at)
     or not exists (select 1 from public.fin_members x where x.organization_id = p_org and x.user_id = a.actor_id
                      and x.role = 'admin' and x.entity_scope = 'group') then
    return null;
  end if;
  return a;
end $$;

-- ------------------------------------------------------------------ intake
-- Processa um evento já travado pela fila. Erro aqui desfaz só a subtransação do evento.
create or replace function public.fin_economic_mission_intake_process(p_event uuid, p_run uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  ev public.fin_events%rowtype;
  pol public.fin_events%rowtype;
  authz public.fin_events;
  cap public.fin_di_captures%rowtype;
  m public.fin_economic_missions;
  open_m public.fin_economic_missions;
  dup uuid;
  v_problem text;
  v_cents bigint; v_total numeric := 0; v_abs numeric; v_outstanding numeric := 0; v_material int := 0;
  v_gaps int; v_ids text; v_key text; v_plan jsonb; v_hash text; v_asof date; v_priority jsonb; v_tier text;
  v_multiple numeric; v_relative numeric; v_horizon int; v_title text; v_direction text; v_superseded uuid; x jsonb;
begin
  select * into ev from public.fin_events where id = p_event and event_type = 'di_material';
  if not found then raise exception 'invalid mission'; end if;

  -- Integridade da origem: evento do monitor, captura oficial, política coerente e exposições do tenant.
  select * into pol from public.fin_events where id = (ev.metadata->>'policy')::uuid and event_type = 'di_monitor_policy'
     and organization_id = ev.organization_id and legal_entity_id = ev.legal_entity_id;
  select * into cap from public.fin_di_captures c where c.series_id = 12 and c.content_hash = ev.metadata->>'capture';
  v_problem := null;
  if pol.id is null or cap.content_hash is null or ev.metadata->>'status' is distinct from 'material'
     or ev.metadata#>>'{after,hash}' is distinct from cap.content_hash
     or (ev.metadata->>'collected_at')::timestamptz is distinct from cap.collected_at
     or ev.metadata#>>'{before,hash}' is distinct from (select p.content_hash from public.fin_di_captures p where p.series_id = 12
          and p.collected_at < cap.collected_at order by p.collected_at desc, p.content_hash limit 1)
     or (ev.metadata->>'threshold_cents') is distinct from (pol.metadata->>'cents')
     or jsonb_typeof(ev.metadata->'exposures') is distinct from 'array' or jsonb_array_length(ev.metadata->'exposures') = 0
     or jsonb_array_length(ev.metadata->'exposures') > 500 then
    v_problem := 'rejected_evidence';
  end if;
  if v_problem is null then
    v_cents := (pol.metadata->>'cents')::bigint;
    for x in select * from jsonb_array_elements(ev.metadata->'exposures') loop
      if coalesce(x->>'delta_cents', '') !~ '^-?[0-9]{1,18}$' or coalesce(x->>'outstanding', '') !~ '^[0-9]{1,16}(\.[0-9]{1,2})?$'
         or coalesce(x->>'horizon_months', '') !~ '^[0-9]{1,4}$'
         or not exists (select 1 from public.fin_facilities f where f.organization_id = ev.organization_id
              and f.id::text = x->>'facility_id' and f.legal_entity_id = ev.legal_entity_id
              and f.contract_id::text is not distinct from x->>'contract_id')
         or not exists (select 1 from public.fin_contract_versions v where v.organization_id = ev.organization_id
              and v.contract_id::text = x->>'contract_id' and v.version::text = x->>'contract_version'
              and v.recorded_at <= cap.collected_at) then
        v_problem := 'rejected_evidence'; exit;
      end if;
      v_total := v_total + (x->>'delta_cents')::numeric;
      v_outstanding := v_outstanding + round((x->>'outstanding')::numeric * 100);
      if abs((x->>'delta_cents')::numeric) >= v_cents then v_material := v_material + 1; end if;
      v_horizon := greatest(coalesce(v_horizon, 0), (x->>'horizon_months')::int);
    end loop;
    if v_problem is null and v_material = 0 then v_problem := 'rejected_evidence'; end if;
  end if;
  if v_problem is null then
    perform 1 from public.fin_legal_entities e join public.fin_organizations o on o.id = e.organization_id
     where e.organization_id = ev.organization_id and e.id = ev.legal_entity_id and e.status = 'active' and o.kind = 'BUYER'
     for update of e;
    if not found then v_problem := 'rejected_evidence'; end if;
  end if;
  if v_problem is null then
    v_problem := public.fin_economic_mission_policy_problem(pol.id, ev.organization_id, ev.legal_entity_id);
  end if;
  -- Monitoramento ativo não basta: sem autorização de proposição vigente e anterior à captura, nada é proposto.
  if v_problem is null then
    authz := public.fin_economic_mission_proposal_authorization(ev.organization_id, ev.legal_entity_id, cap.collected_at);
    if authz.id is null then v_problem := 'skipped_not_authorized'; end if;
  end if;
  if v_problem is not null then
    insert into public.fin_economic_mission_intake(event_id, organization_id, legal_entity_id, outcome, reason, run_id)
    values (ev.id, ev.organization_id, ev.legal_entity_id, v_problem, v_problem, p_run)
    on conflict (event_id) do update set outcome = excluded.outcome, reason = excluded.reason, run_id = excluded.run_id,
      attempts = public.fin_economic_mission_intake.attempts + 1, processed_at = now(), next_attempt_at = null, last_error = null;
    return jsonb_build_object('event', ev.id, 'outcome', v_problem);
  end if;

  -- Identidade determinística: organização, entidade, tipo, captura, política e exposições.
  select string_agg(z->>'facility_id', ',' order by z->>'facility_id') into v_ids from jsonb_array_elements(ev.metadata->'exposures') z;
  v_key := encode(sha256(convert_to(concat_ws('|', ev.organization_id, ev.legal_entity_id, 'debt_service_review',
    cap.content_hash, pol.id, v_ids, 'debt_service_review:di'), 'UTF8')), 'hex');
  select id into dup from public.fin_economic_missions where dedup_key = v_key;
  if dup is not null then
    insert into public.fin_economic_mission_intake(event_id, organization_id, legal_entity_id, outcome, reason, mission_id, dedup_key, run_id)
    values (ev.id, ev.organization_id, ev.legal_entity_id, 'duplicate', 'equivalent_mission_exists', dup, v_key, p_run)
    on conflict (event_id) do update set outcome = excluded.outcome, reason = excluded.reason, mission_id = excluded.mission_id,
      dedup_key = excluded.dedup_key, run_id = excluded.run_id, attempts = public.fin_economic_mission_intake.attempts + 1, processed_at = now(), next_attempt_at = null, last_error = null;
    return jsonb_build_object('event', ev.id, 'outcome', 'duplicate', 'mission', dup);
  end if;

  -- Missão aberta na entidade: em execução, adia; proposta ou aprovada, encerra como substituída
  -- (plano e aprovação anteriores preservados, nunca reutilizados) e propõe de novo.
  select * into open_m from public.fin_economic_missions
   where organization_id = ev.organization_id and legal_entity_id = ev.legal_entity_id and kind = 'debt_service_review'
     and state in ('proposed','approved','executing','verifying') for update;
  if found and open_m.state in ('executing','verifying') then
    insert into public.fin_economic_mission_intake(event_id, organization_id, legal_entity_id, outcome, reason, run_id, next_attempt_at)
    values (ev.id, ev.organization_id, ev.legal_entity_id, 'deferred', 'mission_in_execution', p_run, now() + interval '5 minutes')
    on conflict (event_id) do update set outcome = 'deferred', reason = 'mission_in_execution', run_id = excluded.run_id,
      attempts = public.fin_economic_mission_intake.attempts + 1, processed_at = now(), next_attempt_at = excluded.next_attempt_at, last_error = null;
    return jsonb_build_object('event', ev.id, 'outcome', 'deferred', 'mission', open_m.id);
  end if;
  if found then
    perform public.fin_economic_mission_close(open_m, 'blocked', 'superseded_by_new_event',
      jsonb_build_object('event', ev.id, 'previous_state', open_m.state));
    v_superseded := open_m.id;
  end if;

  -- Plano montado aqui, deterministicamente, a partir do evento verificado.
  v_asof := (cap.collected_at at time zone 'UTC')::date;
  v_abs := abs(v_total);
  v_direction := case when v_total >= 0 then 'increase' else 'decrease' end;
  v_gaps := coalesce(jsonb_array_length(case when jsonb_typeof(ev.metadata->'gaps') = 'array' then ev.metadata->'gaps' end), 0);
  v_multiple := round(v_abs / v_cents, 2);
  v_relative := case when v_outstanding > 0 then round(v_abs * 100 / v_outstanding, 4) end;
  v_tier := case when v_multiple >= 10 then 'alta' when v_multiple >= 3 then 'media' else 'base' end;
  v_priority := jsonb_build_object('method', 'mission-priority-v1', 'tier', v_tier,
    'impact_cents', v_abs::text, 'threshold_cents', v_cents::text, 'materiality_multiple', v_multiple::text,
    'relative_to_exposure_pct', v_relative::text, 'horizon_months', v_horizon,
    'material_exposures', v_material, 'exposures', jsonb_array_length(ev.metadata->'exposures'), 'coverage_gaps', v_gaps,
    'confidence', case when v_gaps = 0 then 'moderate' else 'low' end);
  v_title := left(format('Revisar dívida DI: impacto estimado de %s (captura de %s)',
    public.fin_economic_mission_brl(v_total), to_char(v_asof, 'DD/MM/YYYY')), 200);
  v_plan := jsonb_build_object(
    'methodology', 'economic-mission-plan-v1', 'kind', 'debt_service_review',
    'objective', case when v_direction = 'increase'
      then 'Revisar a dívida indexada ao CDI diante de aumento material estimado do serviço da dívida.'
      else 'Revisar a dívida indexada ao CDI diante de redução material estimada do serviço da dívida.' end,
    'problem', jsonb_build_object('direction', v_direction, 'statement', format(
      'O CDI observado passou de %s%% para %s%% a.a. (captura oficial SGS 12). As parcelas estimadas mudam em %s no horizonte.',
      replace(ev.metadata#>>'{before,annual_pct}', '.', ','), replace(ev.metadata#>>'{after,annual_pct}', '.', ','),
      public.fin_economic_mission_brl(v_total))),
    'facts', jsonb_build_object('as_of', v_asof::text, 'cutoff', cap.collected_at,
      'source', 'BCB SGS 12 (CDI), capturas oficiais persistidas',
      'capture', cap.content_hash, 'previous_capture', ev.metadata#>>'{before,hash}',
      'baseline_annual_di_pct', ev.metadata#>>'{before,annual_pct}', 'observed_annual_di_pct', ev.metadata#>>'{after,annual_pct}',
      'revisions', coalesce(jsonb_array_length(case when jsonb_typeof(ev.metadata->'revisions') = 'array' then ev.metadata->'revisions' end), 0),
      'new_observations', coalesce(jsonb_array_length(case when jsonb_typeof(ev.metadata->'new_observations') = 'array' then ev.metadata->'new_observations' end), 0),
      'eligible_outstanding_brl', (v_outstanding / 100)::numeric(20,2)::text,
      'exposures', jsonb_build_object('eligible', jsonb_array_length(ev.metadata->'exposures'), 'incomplete', v_gaps, 'excluded', 0),
      'source_event', ev.id),
    'assumptions', jsonb_build_array('CDI constante no horizonte, na taxa observada na captura',
      'cronograma e premissas derivados do contrato vigente no instante da captura',
      'calendário declarado na política de monitoramento', 'saldo registrado até a captura usado como principal'),
    'estimates', jsonb_build_object('delta_installments', (v_total / 100)::numeric(20,2)::text, 'horizon_months', v_horizon,
      'labels', jsonb_build_object('realized', null, 'premise_dependent_estimate', true),
      'per_exposure', (select jsonb_agg(jsonb_build_object('facility_id', y->>'facility_id', 'name', y->>'name',
          'delta_cents', y->>'delta_cents', 'material', abs((y->>'delta_cents')::numeric) >= v_cents) order by y->>'facility_id')
        from jsonb_array_elements(ev.metadata->'exposures') y)),
    'inference', format('A diferença estimada, em valor absoluto (%s), alcança %s vezes o limite de %s por exposição da política autorizada.',
      public.fin_economic_mission_brl(v_abs), replace(v_multiple::text, '.', ','), public.fin_economic_mission_brl(v_cents)),
    'materiality', jsonb_build_object('threshold_amount', (v_cents / 100.0)::numeric(20,2)::text,
      'threshold_source', 'Política de monitoramento DI autorizada por administrador (limite por exposição)',
      'estimated_magnitude', (v_abs / 100)::numeric(20,2)::text, 'material', true),
    'confidence', case when v_gaps = 0 then 'moderate' else 'low' end,
    'missing_information', (case when v_gaps > 0 then jsonb_build_array(format('%s exposição(ões) fora do cálculo', v_gaps)) else '[]'::jsonb end)
      || jsonb_build_array('impacto de caixa não calculado', 'covenant não avaliado nesta missão'),
    'alternatives', jsonb_build_array(
      jsonb_build_object('key', 'no_action', 'description', 'Não agir agora e manter o monitoramento.',
        'benefits', jsonb_build_array('sem custo operacional imediato'), 'costs', jsonb_build_array('exposição estimada permanece sem revisão'),
        'risks', jsonb_build_array('efeito no serviço da dívida segue sem dono'), 'executable', false),
      jsonb_build_object('key', 'internal_review_task', 'description', 'Criar tarefa interna de revisão da dívida DI na entidade, com vínculo a esta missão.',
        'benefits', jsonb_build_array('revisão com responsável e trilha', 'nenhuma movimentação financeira'), 'costs', jsonb_build_array('tempo da equipe de tesouraria'),
        'risks', jsonb_build_array('a revisão em si continua humana e pode concluir por não agir'), 'executable', true),
      jsonb_build_object('key', 'refinancing_analysis', 'description', 'Preparar análise de refinanciamento ou hedge (fora desta entrega; decisão humana).',
        'benefits', jsonb_build_array('pode reduzir a sensibilidade ao CDI'), 'costs', jsonb_build_array('custos de transação não estimados'),
        'risks', jsonb_build_array('sem metodologia de economia; não há proposta de instituição'), 'executable', false)),
    'proposal', jsonb_build_object('alternative', 'internal_review_task', 'decision', 'pending_human_approval',
      'rationale', 'Proposta criada automaticamente por política; a proposta não autoriza nada. Só uma aprovação humana permite a tarefa.'),
    'action', jsonb_build_object('type', 'create_internal_review_task', 'task_title', v_title,
      'limits', jsonb_build_object('max_effects', 1, 'external_effects', false, 'financial_movement', false)),
    'invalidated_if', jsonb_build_array('nova captura avaliada para a entidade depois desta',
      'mudança de contrato, saldo ou exposição da entidade depois da captura',
      'política de monitoramento alterada, pausada ou sem administrador ativo',
      'a aprovação expira ou é revogada'),
    'required_permissions', jsonb_build_object('approve', jsonb_build_array('admin','finance_manager'),
      'execute', jsonb_build_array('admin','finance_manager'), 'segregation', 'o sistema propõe; só um humano aprova'));
  v_hash := public.fin_economic_mission_plan_hash(v_plan);

  insert into public.fin_economic_missions(organization_id, legal_entity_id, objective, origin, inputs, as_of,
    reading_fingerprint, plan, plan_hash, materiality, proposed_by, origin_kind, source_event_id, policy_event_id,
    policy_authorized_by, proposed_by_job, intake_run, dedup_key, priority, proposal_authorization_id, proposal_authorized_by)
  values (ev.organization_id, ev.legal_entity_id, v_plan->>'objective',
    jsonb_build_object('kind', 'policy', 'job', 'economic_missions', 'run', p_run,
      'source_event', ev.id, 'event_type', ev.event_type, 'event_recorded_at', ev.happened_at,
      'capture', cap.content_hash, 'collected_at', cap.collected_at, 'origin_url', cap.origin_url,
      'policy', jsonb_build_object('id', pol.id, 'authorized_by', pol.actor_id, 'authorized_at', pol.happened_at,
        'threshold_cents', pol.metadata->'cents', 'calendar', pol.metadata->'calendar'),
      'proposal_authorization', jsonb_build_object('id', authz.id, 'authorized_by', authz.actor_id, 'authorized_at', authz.happened_at,
        'grants', 'propose_only'),
      'methodologies', coalesce(ev.metadata->'methodologies', '[]'::jsonb) || jsonb_build_array('mission-priority-v1','economic-mission-plan-v1'),
      'limitations', coalesce(ev.metadata->'limitations', '[]'::jsonb),
      'provenance', jsonb_build_object(
        'observed', 'Série oficial BCB SGS 12 (CDI): captura e captura anterior persistidas',
        'human_premises', jsonb_build_array('limite por exposição e calendário da política assinada',
          'autorização explícita de proposição automática (só propor; não aprova nem executa)'),
        'server_computed', 'di-monitor-v1 no instante da captura; plano montado no banco a partir do evento',
        'inference', 'Plano economic-mission-plan-v1 (determinístico)',
        'decision', 'Pendente de aprovação humana',
        'trigger', 'Automático: evento material do monitoramento DI; a proposta não autoriza execução')),
    jsonb_build_object('source_event', ev.id, 'capture', cap.content_hash, 'policy', pol.id, 'threshold_cents', v_cents::text),
    v_asof, encode(sha256(convert_to(ev.metadata::text, 'UTF8')), 'hex'), v_plan, v_hash, v_plan->'materiality',
    null, 'policy', ev.id, pol.id, pol.actor_id, 'economic_missions', p_run, v_key, v_priority, authz.id, authz.actor_id)
  returning * into m;
  perform public.fin_economic_mission_event(m, 'mission_proposed', jsonb_build_object('plan_hash', v_hash,
    'origin', 'policy', 'job', 'economic_missions', 'run', p_run, 'source_event', ev.id, 'policy', pol.id,
    'proposal_authorization', authz.id, 'superseded', v_superseded));
  insert into public.fin_economic_mission_intake(event_id, organization_id, legal_entity_id, outcome, reason, mission_id,
    superseded_mission_id, dedup_key, run_id)
  values (ev.id, ev.organization_id, ev.legal_entity_id, 'proposed', case when v_superseded is null then 'material_event' else 'supersedes_open_mission' end,
    m.id, v_superseded, v_key, p_run)
  on conflict (event_id) do update set outcome = 'proposed', reason = excluded.reason, mission_id = excluded.mission_id,
    superseded_mission_id = excluded.superseded_mission_id, dedup_key = excluded.dedup_key, run_id = excluded.run_id,
    attempts = public.fin_economic_mission_intake.attempts + 1, processed_at = now(), next_attempt_at = null, last_error = null;
  return jsonb_build_object('event', ev.id, 'outcome', 'proposed', 'mission', m.id, 'superseded', v_superseded);
end $$;

-- Fila: um evento por chamada. Só o servidor, com lease do job economic_missions; o chamador
-- informa só a lease. Elegíveis: sem registro, ou deferred/failed com a janela vencida. Cada
-- evento roda em subtransação: erro grava failed (backoff exponencial, até 60 min) e, na 5ª
-- tentativa, dead (final). Um evento problemático nunca trava os demais.
create or replace function public.fin_economic_mission_intake_next(p_run uuid, p_lease uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare ev public.fin_events%rowtype; r jsonb; v_attempts int; v_state text;
begin
  perform public.fin_economic_mission_job_lease(p_run, p_lease);
  select e.* into ev from public.fin_events e
    left join public.fin_economic_mission_intake i on i.event_id = e.id
   where e.event_type = 'di_material' and e.entity_type = 'legal_entity'
     and (i.event_id is null or (i.outcome in ('deferred','failed') and i.next_attempt_at <= clock_timestamp()))
   order by coalesce(i.next_attempt_at, e.happened_at), e.id
   for update of e skip locked limit 1;
  if not found then return null; end if;
  begin
    r := public.fin_economic_mission_intake_process(ev.id, p_run);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    select attempts into v_attempts from public.fin_economic_mission_intake where event_id = ev.id;
    v_attempts := coalesce(v_attempts, 0) + 1;
    insert into public.fin_economic_mission_intake(event_id, organization_id, legal_entity_id, outcome, reason, run_id, attempts, next_attempt_at, last_error)
    values (ev.id, ev.organization_id, ev.legal_entity_id, case when v_attempts >= 5 then 'dead' else 'failed' end,
            'processing_error', p_run, v_attempts,
            case when v_attempts >= 5 then null else clock_timestamp() + make_interval(mins => least(60, (2 ^ v_attempts)::int)) end,
            case when v_state ~ '^[A-Z0-9]{5}$' then v_state end)
    on conflict (event_id) do update set outcome = excluded.outcome, reason = excluded.reason, run_id = excluded.run_id,
      attempts = excluded.attempts, processed_at = now(), next_attempt_at = excluded.next_attempt_at, last_error = excluded.last_error,
      mission_id = null, dedup_key = null, superseded_mission_id = null;
    r := jsonb_build_object('event', ev.id, 'outcome', case when v_attempts >= 5 then 'dead' else 'failed' end, 'attempts', v_attempts);
  end;
  return r;
end $$;

-- Revalidação no banco de uma missão originada por política, imediatamente antes do primeiro
-- efeito. Nada vem do cliente: política vigente, nenhuma captura avaliada depois da origem e
-- nenhuma mudança de contrato, saldo ou exposição da entidade depois da captura.
create or replace function public.fin_economic_mission_policy_context(m public.fin_economic_missions)
returns text language plpgsql stable security definer set search_path = '' as $$
declare v_at timestamptz := (m.origin->>'collected_at')::timestamptz; v_problem text;
begin
  v_problem := public.fin_economic_mission_policy_problem(m.policy_event_id, m.organization_id, m.legal_entity_id);
  if v_problem is not null then return case v_problem when 'skipped_policy_revoked' then 'policy_revoked' else 'policy_changed_after_proposal' end; end if;
  -- Autorização de proposição trocada, revogada ou sem administrador ativo.
  if (public.fin_economic_mission_proposal_authorization(m.organization_id, m.legal_entity_id, null)).id is distinct from m.proposal_authorization_id then
    return 'proposal_authorization_revoked';
  end if;
  if exists (select 1 from public.fin_events e join public.fin_di_captures c on c.content_hash = e.metadata->>'capture'
              where e.organization_id = m.organization_id and e.legal_entity_id = m.legal_entity_id
                and e.event_type = 'di_material' and c.collected_at > v_at)
     or exists (select 1 from public.fin_facilities f where f.organization_id = m.organization_id
                  and f.legal_entity_id = m.legal_entity_id and f.created_at > v_at)
     or exists (select 1 from public.fin_facility_history h join public.fin_facilities f on f.id = h.facility_id
                  where h.organization_id = m.organization_id and (f.legal_entity_id = m.legal_entity_id
                    or h.previous->>'legal_entity_id' = m.legal_entity_id::text) and h.changed_at > v_at)
     or exists (select 1 from public.fin_facility_balances b join public.fin_facilities f on f.id = b.facility_id
                  where b.organization_id = m.organization_id and f.legal_entity_id = m.legal_entity_id and b.recorded_at > v_at)
     or exists (select 1 from public.fin_contract_versions v join public.fin_facilities f on f.contract_id = v.contract_id
                  where v.organization_id = m.organization_id and f.legal_entity_id = m.legal_entity_id and v.recorded_at > v_at) then
    return 'economic_context_changed';
  end if;
  return null;
end $$;

create or replace function public.fin_economic_mission_claim(p_mission uuid, p_attestation uuid, p_lease_seconds integer default 120)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare m public.fin_economic_missions; r public.fin_economic_missions; a public.fin_economic_mission_attestations; p_fingerprint text; v_ctx text;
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
    if m.origin_kind = 'policy' then
      -- Origem automatizada: o banco revalida o contexto; nenhuma evidência do chamador é aceita.
      if p_attestation is not null then raise exception 'mission attestation invalid'; end if;
      p_fingerprint := m.reading_fingerprint;
      v_ctx := public.fin_economic_mission_policy_context(m);
    else
      a := public.fin_economic_mission_consume(p_attestation, 'execute', m.organization_id, m.legal_entity_id);
      if a.mission_id <> m.id or a.mission_version <> m.version or a.plan_hash <> m.approved_plan_hash or a.as_of <> m.as_of then
        raise exception 'mission attestation invalid';
      end if;
      p_fingerprint := a.reading_fingerprint;
    end if;
    if m.approval_expires_at <= now() then
      r := public.fin_economic_mission_close(m, 'expired', 'approval_expired');
      return jsonb_build_object('ok', false, 'reason', 'approval_expired', 'state', r.state);
    end if;
    if m.approved_plan_hash is distinct from public.fin_economic_mission_plan_hash(m.plan) then
      r := public.fin_economic_mission_close(m, 'blocked', 'plan_changed_after_approval');
      return jsonb_build_object('ok', false, 'reason', 'plan_changed_after_approval', 'state', r.state);
    end if;
    if v_ctx is not null then
      r := public.fin_economic_mission_close(m, 'blocked', v_ctx);
      return jsonb_build_object('ok', false, 'reason', v_ctx, 'state', r.state);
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

revoke all on function public.fin_economic_mission_brl(numeric) from public, anon;
grant execute on function public.fin_economic_mission_brl(numeric) to authenticated, service_role;
revoke all on function public.fin_economic_mission_job_lease(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.fin_economic_mission_policy_problem(uuid, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.fin_economic_mission_policy_context(public.fin_economic_missions) from public, anon, authenticated, service_role;
revoke all on function public.fin_economic_mission_intake_process(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.fin_economic_mission_proposal_authorization(uuid, uuid, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.fin_economic_mission_authorize_proposals(uuid, uuid, boolean, uuid) from public, anon, service_role;
grant execute on function public.fin_economic_mission_authorize_proposals(uuid, uuid, boolean, uuid) to authenticated;
revoke all on function public.fin_economic_mission_intake_next(uuid, uuid) from public, anon, authenticated;
grant execute on function public.fin_economic_mission_intake_next(uuid, uuid) to service_role;

revoke all on function public.fin_job_begin(text, text, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.fin_job_begin(text, text, timestamptz, integer) to service_role;
-- ARA-24: retentativas do monitor no histórico existente. A migration anterior
-- permanece intacta; o rollback restaura as RPCs originais do monitor.
create index if not exists fin_di_monitor_retry_history
  on public.fin_events(organization_id,legal_entity_id,(metadata->>'policy'),(metadata->>'capture'),happened_at desc,id desc)
  where event_type='di_monitor_retry';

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
    where p.metadata->>'enabled'='true'
      -- Mantém a ordem de capturas de cada entidade; uma retentativa futura
      -- não impede escolher a primeira captura pendente de outra entidade.
      and coalesce((select (r.metadata->>'retry_after')::timestamptz
        from public.fin_events r where r.organization_id=o.id and r.legal_entity_id=e.id
          and r.event_type='di_monitor_retry' and r.metadata->>'policy'=p.id::text
          and r.metadata->>'capture'=pending.content_hash
        order by r.happened_at desc,r.id desc limit 1), '-infinity'::timestamptz) <= clock_timestamp()
    order by pending.collected_at,p.id limit 1;
  if not found then return null; end if;
  select * into strict policy from public.fin_events where id=selected_policy;
  select * into strict cap from public.fin_di_captures where content_hash=pending_hash;
  -- Somente a projeção do item identificado fica na subtransação. Erros
  -- globais de seleção/lease continuam falhando fechado.
  begin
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
  exception when others then
    -- O registro revalida a política, o escopo e a lease. Se ele falhar,
    -- não fingimos progresso. Nenhum detalhe SQL do tenant sai da função.
    if not public.fin_di_monitor_record(p_run,p_lease,policy.id,cap.content_hash,
      jsonb_build_object('status','assessment_failed','exposures','[]'::jsonb))
      then raise exception 'invalid job result'; end if;
    return jsonb_build_object('assessment_failed',true);
  end;
end $$;

create or replace function public.fin_di_monitor_record(p_run uuid,p_lease uuid,p_policy uuid,p_capture text,p_evidence jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare p public.fin_events%rowtype; material boolean;
  v_retry public.fin_events%rowtype; v_attempt integer; v_collected_at timestamptz;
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
  if p_evidence->>'status'='assessment_failed' then
    -- Um recibo terminal nunca pode ser reaberto. A chave lógica inclui
    -- a versão da política; o mesmo run não pode avançar tentativas.
    if exists(select 1 from public.fin_events a where a.organization_id=p.organization_id
      and a.legal_entity_id=p.legal_entity_id and a.event_type in ('di_monitor_assessed','di_material')
      and a.metadata->>'capture'=p_capture) then return false; end if;
    select * into v_retry from public.fin_events a where a.organization_id=p.organization_id
      and a.legal_entity_id=p.legal_entity_id and a.event_type='di_monitor_retry'
      and a.metadata->>'capture'=p_capture and a.metadata->>'policy'=p.id::text
      order by a.happened_at desc,a.id desc limit 1;
    if found and (v_retry.metadata->>'run'=p_run::text
      or (v_retry.metadata->>'retry_after')::timestamptz>clock_timestamp()) then return false; end if;
    v_attempt:=coalesce((v_retry.metadata->>'attempts')::integer,0)+1;
    select c.collected_at into strict v_collected_at from public.fin_di_captures c
      where c.content_hash=p_capture and c.series_id=12;
    -- Recibo sanitizado: a falha nunca carrega exposição, impacto ou materialidade.
    p_evidence:=jsonb_build_object('method','di-monitor-v1','series_id',12,'currency','BRL',
      'realized',null,'status',case when v_attempt>=5 then 'assessment_failed' else 'assessment_retry' end,
      'error_code','di_assessment_failed','collected_at',v_collected_at,'exposures','[]'::jsonb,
      'attempts',v_attempt);
    if v_attempt<5 then
      insert into public.fin_events(organization_id,entity_type,entity_id,event_type,happened_at,metadata)
        values(p.organization_id,'legal_entity',p.legal_entity_id,'di_monitor_retry',clock_timestamp(),
          p_evidence || jsonb_build_object('capture',p_capture,'policy',p.id,'run',p_run,
            'retry_after',clock_timestamp()+make_interval(mins=>least(60,(2^v_attempt)::integer))));
      return true;
    end if;
  end if;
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

insert into public.fin_settings(key, value)
values ('schema_version', 'financial-economic-mission-engine-1')
on conflict (key) do update set value = excluded.value, updated_at = now();

commit;

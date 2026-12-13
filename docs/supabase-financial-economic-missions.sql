-- Arandu — missão econômica supervisionada (ARA-43).
--
-- Uma missão nasce de uma leitura integrada de impacto recalculada no servidor
-- (economic-impact-read-v1), propõe um plano fechado e só produz um efeito: uma
-- tarefa interna em fin_tasks, reaproveitando a chave de idempotência das tarefas.
--
-- Regras:
--   * Nenhum INSERT/UPDATE/DELETE direto: toda transição passa por RPC security definer.
--   * O hash do plano é calculado aqui (sha256 do jsonb), nunca aceito do cliente.
--   * Aprovação vincula versão e hash exatos; quem propõe não aprova (segregação).
--   * Aprovação expira; revogação encerra; replay de versão antiga é recusado.
--   * Execução exige lease com fencing; um executor com fence antigo é recusado.
--   * Leitura recalculada diferente da aprovada bloqueia a missão (contexto mudou).
--   * O efeito é criado no máximo uma vez (missão travada + chave de efeito); a
--     reconciliação procura a tarefa pela chave antes de criar.
--   * "completed" exige tarefa verificada e evidência (constraint), não retorno de função.
--   * Eventos de transição ficam em fin_events (entity_type economic_mission).
--   * Origem econômica atestada: proposta e primeira execução só aceitam uma
--     atestação de uso único e curta, gravada pelo servidor (service_role) depois
--     de recalcular a leitura. O usuário não lê nem escreve atestações; ele só as
--     consome com o próprio JWT, que mantém identidade, papel e escopo de entidade.
begin;

-- Evidência de que o servidor recalculou a leitura agora. Só service_role grava;
-- authenticated não lê, não escreve e não executa as funções de atestação.
create table if not exists public.fin_economic_mission_attestations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.fin_organizations(id),
  legal_entity_id uuid not null,
  purpose text not null check (purpose in ('propose','execute')),
  actor_id uuid not null references auth.users(id),
  mission_id uuid,
  mission_version integer,
  as_of date not null,
  reading_fingerprint text not null check (reading_fingerprint ~ '^[a-f0-9]{64}$'),
  plan jsonb check (plan is null or jsonb_typeof(plan) = 'object'),
  plan_hash text not null check (plan_hash ~ '^[a-f0-9]{64}$'),
  inputs jsonb not null default '{}'::jsonb check (jsonb_typeof(inputs) = 'object'),
  origin jsonb not null default '{}'::jsonb check (jsonb_typeof(origin) = 'object'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  foreign key (organization_id, legal_entity_id) references public.fin_legal_entities(organization_id, id),
  check (expires_at > created_at and expires_at <= created_at + interval '5 minutes'),
  check ((purpose = 'propose') = (mission_id is null and mission_version is null and plan is not null))
);
create index if not exists fin_economic_mission_attestations_org_idx
  on public.fin_economic_mission_attestations(organization_id, created_at desc);
alter table public.fin_economic_mission_attestations enable row level security;
alter table public.fin_economic_mission_attestations force row level security;
revoke all on public.fin_economic_mission_attestations from public, anon, authenticated;
grant select, insert, delete on public.fin_economic_mission_attestations to service_role;
drop policy if exists fin_economic_mission_attestation_service on public.fin_economic_mission_attestations;
create policy fin_economic_mission_attestation_service on public.fin_economic_mission_attestations
  for all to service_role using (true) with check (true);

create table if not exists public.fin_economic_missions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.fin_organizations(id),
  legal_entity_id uuid not null,
  kind text not null default 'debt_service_review' check (kind in ('debt_service_review')),
  state text not null default 'proposed' check (state in (
    'proposed','approved','rejected','executing','verifying','completed','failed','cancelled','expired','blocked')),
  version integer not null default 1 check (version >= 1),
  objective text not null check (length(objective) between 5 and 300),
  origin jsonb not null check (jsonb_typeof(origin) = 'object'),
  inputs jsonb not null check (jsonb_typeof(inputs) = 'object'),
  as_of date not null,
  reading_fingerprint text not null check (reading_fingerprint ~ '^[a-f0-9]{64}$'),
  plan jsonb not null check (jsonb_typeof(plan) = 'object'),
  plan_hash text not null check (plan_hash ~ '^[a-f0-9]{64}$'),
  materiality jsonb not null check (jsonb_typeof(materiality) = 'object'),
  proposed_by uuid not null references auth.users(id),
  proposed_at timestamptz not null default now(),
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  decision_note text check (decision_note is null or length(decision_note) <= 500),
  approved_plan_hash text check (approved_plan_hash is null or approved_plan_hash ~ '^[a-f0-9]{64}$'),
  approval_expires_at timestamptz,
  lease_token uuid,
  lease_expires_at timestamptz,
  fence bigint not null default 0 check (fence >= 0),
  claimed_by uuid references auth.users(id),
  effect_key uuid not null default gen_random_uuid(),
  proposal_attestation uuid not null references public.fin_economic_mission_attestations(id),
  execution_attestation uuid references public.fin_economic_mission_attestations(id),
  task_id uuid,
  evidence jsonb,
  closed_reason text check (closed_reason is null or length(closed_reason) <= 80),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (effect_key),
  foreign key (organization_id, legal_entity_id) references public.fin_legal_entities(organization_id, id),
  foreign key (organization_id, task_id) references public.fin_tasks(organization_id, id),
  check (plan_hash = approved_plan_hash or approved_plan_hash is null),
  check (state not in ('approved','executing','verifying','completed') or (decided_by is not null and approved_plan_hash is not null and approval_expires_at is not null)),
  check (decided_by is null or decided_by <> proposed_by),
  check (state <> 'completed' or (task_id is not null and evidence is not null)),
  check (state not in ('executing','verifying') or (lease_token is not null and lease_expires_at is not null and fence > 0)),
  check ((state in ('rejected','completed','failed','cancelled','expired','blocked')) = (closed_at is not null and closed_reason is not null))
);

-- Uma missão aberta por entidade e tipo: duas missões vivas para o mesmo risco
-- duplicariam tarefa e aprovação.
create unique index if not exists fin_economic_missions_open_idx
  on public.fin_economic_missions(organization_id, legal_entity_id, kind)
  where state in ('proposed','approved','executing','verifying');
create index if not exists fin_economic_missions_entity_idx
  on public.fin_economic_missions(organization_id, legal_entity_id, created_at desc);
create index if not exists fin_economic_missions_task_idx
  on public.fin_economic_missions(organization_id, task_id) where task_id is not null;

alter table public.fin_economic_missions enable row level security;
alter table public.fin_economic_missions force row level security;
drop policy if exists fin_economic_mission_read on public.fin_economic_missions;
create policy fin_economic_mission_read on public.fin_economic_missions for select to authenticated
  using (public.fin_has_role(organization_id) and public.fin_entity_visible(organization_id, legal_entity_id));
revoke all on public.fin_economic_missions from public, anon, authenticated;
grant select on public.fin_economic_missions to authenticated;
grant all on public.fin_economic_missions to service_role;

-- A tarefa criada pela missão aponta para a missão (related_type economic_mission): herda a
-- entidade da missão pelo gatilho existente de tarefas e fica visível a quem vê a entidade,
-- não só a quem a criou. Contrato de tarefas preservado: os tipos anteriores continuam.
alter table public.fin_tasks drop constraint if exists fin_tasks_related_type_check;
alter table public.fin_tasks add constraint fin_tasks_related_type_check
  check (related_type is null or related_type in ('rfq','proposal','contract','economic_mission'));

create or replace function public.fin_object_legal_entity(p_type text, p_id uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select case p_type
    when 'rfq' then (select r.legal_entity_id from public.fin_rfqs r where r.id = p_id)
    when 'proposal' then (select r.legal_entity_id from public.fin_proposals p join public.fin_rfqs r on r.id = p.rfq_id where p.id = p_id)
    when 'decision' then (select r.legal_entity_id from public.fin_decisions d join public.fin_rfqs r on r.id = d.rfq_id where d.id = p_id)
    when 'approval' then (select r.legal_entity_id from public.fin_approval_requests a join public.fin_rfqs r on r.id = a.rfq_id where a.id = p_id)
    when 'contract' then (select c.legal_entity_id from public.fin_contracts c where c.id = p_id)
    when 'task' then (select t.legal_entity_id from public.fin_tasks t where t.id = p_id)
    when 'legal_entity' then p_id
    when 'facility' then (select f.legal_entity_id from public.fin_facilities f where f.id = p_id)
    when 'guarantee' then (select g.legal_entity_id from public.fin_guarantees g where g.id = p_id)
    when 'economic_mission' then (select m.legal_entity_id from public.fin_economic_missions m where m.id = p_id)
    else null end;
$$;
revoke all on function public.fin_object_legal_entity(text, uuid) from public, anon, authenticated;

-- ------------------------------------------------------------------ apoio
create or replace function public.fin_economic_mission_plan_hash(p_plan jsonb)
returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(p_plan::text, 'UTF8')), 'hex');
$$;

create or replace function public.fin_economic_mission_event(m public.fin_economic_missions, p_event text, p_meta jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.fin_events(organization_id, legal_entity_id, entity_type, entity_id, event_type, actor_id, metadata)
  values (m.organization_id, m.legal_entity_id, 'economic_mission', m.id, p_event, auth.uid(),
          jsonb_build_object('state', m.state, 'version', m.version, 'fence', m.fence) || coalesce(p_meta, '{}'::jsonb));
end $$;

-- Carrega e trava a missão no escopo de quem chama; fora do escopo é "não encontrada".
create or replace function public.fin_economic_mission_lock(p_mission uuid, p_roles text[])
returns public.fin_economic_missions language plpgsql security definer set search_path = '' as $$
declare m public.fin_economic_missions;
begin
  if auth.uid() is null then raise exception 'forbidden'; end if;
  select * into m from public.fin_economic_missions where id = p_mission for update;
  if not found or not public.fin_has_role(m.organization_id) or not public.fin_entity_visible(m.organization_id, m.legal_entity_id) then
    raise exception 'mission not found';
  end if;
  if not public.fin_has_role(m.organization_id, p_roles) then raise exception 'forbidden'; end if;
  return m;
end $$;

create or replace function public.fin_economic_mission_close(m public.fin_economic_missions, p_state text, p_reason text, p_meta jsonb default '{}'::jsonb)
returns public.fin_economic_missions language plpgsql security definer set search_path = '' as $$
declare r public.fin_economic_missions;
begin
  update public.fin_economic_missions
     set state = p_state, closed_reason = p_reason, closed_at = now(), version = version + 1,
         lease_token = null, lease_expires_at = null, updated_at = now()
   where id = m.id returning * into r;
  perform public.fin_economic_mission_event(r, 'mission_' || p_state, jsonb_build_object('reason', p_reason, 'from', m.state) || p_meta);
  return r;
end $$;

-- ------------------------------------------------------------------ atestar (só servidor)
-- O servidor grava aqui o que acabou de recalcular, em nome do usuário autenticado
-- (p_actor vem da sessão verificada no servidor). Nada é decidido aqui: papel, escopo,
-- segregação e estado são conferidos na RPC que consome a atestação, com o JWT do usuário.
create or replace function public.fin_economic_mission_attest_reading(
  p_actor uuid, p_org uuid, p_entity uuid, p_as_of date, p_fingerprint text, p_inputs jsonb, p_origin jsonb, p_plan jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if p_actor is null or p_plan is null or jsonb_typeof(p_plan) <> 'object' then raise exception 'invalid mission'; end if;
  if not exists (select 1 from public.fin_legal_entities e where e.organization_id = p_org and e.id = p_entity) then
    raise exception 'invalid legal entity';
  end if;
  insert into public.fin_economic_mission_attestations(organization_id, legal_entity_id, purpose, actor_id, as_of,
    reading_fingerprint, plan, plan_hash, inputs, origin, expires_at)
  values (p_org, p_entity, 'propose', p_actor, p_as_of, p_fingerprint, p_plan, public.fin_economic_mission_plan_hash(p_plan),
    coalesce(p_inputs, '{}'::jsonb), coalesce(p_origin, '{}'::jsonb), now() + interval '2 minutes')
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.fin_economic_mission_attest_execution(
  p_actor uuid, p_mission uuid, p_mission_version integer, p_plan_hash text, p_fingerprint text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare m public.fin_economic_missions; v_id uuid;
begin
  select * into m from public.fin_economic_missions where id = p_mission;
  if not found or p_actor is null or p_mission_version is null then raise exception 'mission not found'; end if;
  insert into public.fin_economic_mission_attestations(organization_id, legal_entity_id, purpose, actor_id, mission_id,
    mission_version, as_of, reading_fingerprint, plan_hash, expires_at)
  values (m.organization_id, m.legal_entity_id, 'execute', p_actor, m.id, p_mission_version, m.as_of, p_fingerprint,
    p_plan_hash, now() + interval '2 minutes')
  returning id into v_id;
  return v_id;
end $$;

-- Consome uma atestação: precisa ser do mesmo usuário, propósito, organização e entidade,
-- estar dentro do prazo e ainda não usada. Recusa não altera nada.
create or replace function public.fin_economic_mission_consume(p_attestation uuid, p_purpose text, p_org uuid, p_entity uuid)
returns public.fin_economic_mission_attestations language plpgsql security definer set search_path = '' as $$
declare a public.fin_economic_mission_attestations;
begin
  select * into a from public.fin_economic_mission_attestations where id = p_attestation for update;
  if not found or a.purpose <> p_purpose or a.actor_id is distinct from auth.uid()
     or a.organization_id <> p_org or a.legal_entity_id <> p_entity
     or a.consumed_at is not null or a.expires_at <= now() then
    raise exception 'mission attestation invalid';
  end if;
  update public.fin_economic_mission_attestations set consumed_at = now() where id = a.id returning * into a;
  return a;
end $$;

-- ------------------------------------------------------------------ propor
-- A proposta não recebe plano, leitura nem origem do cliente: tudo vem da atestação
-- que o servidor gravou depois de recalcular a leitura.
create or replace function public.fin_economic_mission_propose(p_attestation uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m public.fin_economic_missions;
  a public.fin_economic_mission_attestations;
  p_org uuid; p_entity uuid; p_plan jsonb; v_hash text; v_origin jsonb;
begin
  if auth.uid() is null then raise exception 'forbidden'; end if;
  select organization_id, legal_entity_id into p_org, p_entity from public.fin_economic_mission_attestations where id = p_attestation;
  if not found then raise exception 'mission attestation invalid'; end if;
  if not public.fin_has_role(p_org, array['admin','finance_manager','analyst']) then raise exception 'forbidden'; end if;
  if not exists (select 1 from public.fin_organizations o where o.id = p_org and o.kind = 'BUYER') then raise exception 'forbidden'; end if;
  if not exists (select 1 from public.fin_legal_entities e where e.organization_id = p_org and e.id = p_entity and e.status = 'active')
     or not public.fin_entity_visible(p_org, p_entity) then raise exception 'invalid legal entity'; end if;
  a := public.fin_economic_mission_consume(p_attestation, 'propose', p_org, p_entity);
  p_plan := a.plan;
  if a.as_of > current_date then raise exception 'invalid mission'; end if;
  if jsonb_typeof(p_plan) <> 'object' or p_plan->>'methodology' <> 'economic-mission-plan-v1'
     or p_plan->>'kind' <> 'debt_service_review'
     or p_plan#>>'{action,type}' <> 'create_internal_review_task'
     or coalesce(length(p_plan#>>'{action,task_title}'), 0) not between 2 and 200
     or (p_plan#>>'{materiality,material}') is distinct from 'true'
     or (p_plan#>>'{facts,as_of}') is distinct from a.as_of::text
     or octet_length(p_plan::text) > 32768 or octet_length(a.inputs::text) > 65536 then
    raise exception 'invalid mission';
  end if;
  v_hash := a.plan_hash;
  v_origin := a.origin || jsonb_build_object('attestation', jsonb_build_object(
    'id', a.id, 'attested_at', a.created_at, 'by', 'server', 'reading_fingerprint', a.reading_fingerprint));

  select * into m from public.fin_economic_missions
   where organization_id = p_org and legal_entity_id = p_entity and kind = 'debt_service_review'
     and state in ('proposed','approved','executing','verifying')
   for update;
  if found then
    -- Mesma leitura e mesmo plano: a proposta já existe (reenvio idempotente).
    if m.reading_fingerprint = a.reading_fingerprint and m.plan_hash = v_hash then
      return jsonb_build_object('id', m.id, 'reused', true);
    end if;
    if m.state in ('executing','verifying') then raise exception 'mission in execution'; end if;
    -- Leitura nova invalida a decisão sobre a antiga: a anterior é bloqueada, não editada.
    perform public.fin_economic_mission_close(m, 'blocked', 'superseded_by_new_reading');
  end if;

  insert into public.fin_economic_missions(organization_id, legal_entity_id, objective, origin, inputs, as_of,
    reading_fingerprint, plan, plan_hash, materiality, proposed_by, proposal_attestation)
  values (p_org, p_entity, p_plan->>'objective', v_origin, a.inputs, a.as_of,
    a.reading_fingerprint, p_plan, v_hash, p_plan->'materiality', auth.uid(), a.id)
  returning * into m;
  perform public.fin_economic_mission_event(m, 'mission_proposed', jsonb_build_object('plan_hash', v_hash, 'reading_fingerprint', a.reading_fingerprint, 'attestation_id', a.id));
  return jsonb_build_object('id', m.id, 'reused', false);
end $$;

-- ------------------------------------------------------------------ decidir
create or replace function public.fin_economic_mission_decide(
  p_mission uuid, p_version integer, p_plan_hash text, p_decision text, p_note text default null, p_ttl_minutes integer default 240)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare m public.fin_economic_missions; r public.fin_economic_missions;
begin
  m := public.fin_economic_mission_lock(p_mission, array['admin','finance_manager']);
  if p_decision not in ('approve','reject') or p_ttl_minutes is null or p_ttl_minutes not between 5 and 1440
     or (p_note is not null and length(p_note) > 500) then raise exception 'invalid mission'; end if;
  if m.state <> 'proposed' then raise exception 'mission state conflict'; end if;
  if m.version <> p_version or m.plan_hash <> coalesce(p_plan_hash, '') then raise exception 'mission version conflict'; end if;
  if m.proposed_by = auth.uid() then raise exception 'mission segregation'; end if;
  if p_decision = 'reject' then
    update public.fin_economic_missions set decided_by = auth.uid(), decided_at = now(), decision_note = nullif(btrim(p_note), '')
     where id = m.id returning * into m;
    r := public.fin_economic_mission_close(m, 'rejected', 'rejected_by_approver');
  else
    update public.fin_economic_missions
       set state = 'approved', decided_by = auth.uid(), decided_at = now(), decision_note = nullif(btrim(p_note), ''),
           approved_plan_hash = m.plan_hash, approval_expires_at = now() + make_interval(mins => p_ttl_minutes),
           version = version + 1, updated_at = now()
     where id = m.id returning * into r;
    perform public.fin_economic_mission_event(r, 'mission_approved', jsonb_build_object('plan_hash', r.approved_plan_hash, 'expires_at', r.approval_expires_at));
  end if;
  return jsonb_build_object('id', r.id, 'state', r.state, 'version', r.version);
end $$;

-- ------------------------------------------------------------------ revogar / cancelar
create or replace function public.fin_economic_mission_cancel(p_mission uuid, p_version integer, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare m public.fin_economic_missions; r public.fin_economic_missions; v_reason text;
begin
  m := public.fin_economic_mission_lock(p_mission, array['admin','finance_manager','analyst']);
  if m.version <> p_version then raise exception 'mission version conflict'; end if;
  if m.state = 'approved' then
    -- Revogar uma autorização é papel de quem pode aprová-la.
    if not public.fin_has_role(m.organization_id, array['admin','finance_manager']) then raise exception 'forbidden'; end if;
    v_reason := 'approval_revoked';
  elsif m.state = 'proposed' then
    if m.proposed_by <> auth.uid() and not public.fin_has_role(m.organization_id, array['admin','finance_manager']) then raise exception 'forbidden'; end if;
    v_reason := 'cancelled_by_user';
  elsif m.state in ('executing','verifying') then
    raise exception 'mission in execution';
  else
    raise exception 'mission state conflict';
  end if;
  r := public.fin_economic_mission_close(m, 'cancelled', v_reason, jsonb_build_object('note', left(nullif(btrim(p_reason), ''), 200)));
  return jsonb_build_object('id', r.id, 'state', r.state, 'version', r.version);
end $$;

-- ------------------------------------------------------------------ executar
-- Passo 1: reivindica a execução. Revalida papel, escopo, prazo da aprovação, hash do
-- plano e a leitura recalculada no servidor. Retorna lease e fence; resultados de
-- recusa que mudam o estado (expirada, bloqueada) são gravados e devolvidos sem exceção.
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

create or replace function public.fin_economic_mission_fenced(p_mission uuid, p_fence bigint, p_token uuid)
returns public.fin_economic_missions language plpgsql security definer set search_path = '' as $$
declare m public.fin_economic_missions;
begin
  m := public.fin_economic_mission_lock(p_mission, array['admin','finance_manager']);
  if m.state not in ('executing','verifying') or m.fence <> p_fence or m.lease_token is distinct from p_token
     or m.lease_expires_at <= now() or m.claimed_by <> auth.uid() then
    raise exception 'mission lease invalid';
  end if;
  return m;
end $$;

-- Passo 2: o único efeito permitido. Reconciliação primeiro: tarefa com a chave de efeito
-- da missão (de qualquer executor anterior) é reaproveitada; só sem ela a tarefa é criada.
create or replace function public.fin_economic_mission_perform(p_mission uuid, p_fence bigint, p_token uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare m public.fin_economic_missions; r public.fin_economic_missions; v_task uuid; v_reconciled boolean := false; v_title text;
begin
  m := public.fin_economic_mission_fenced(p_mission, p_fence, p_token);
  if m.task_id is not null then
    return jsonb_build_object('task_id', m.task_id, 'reconciled', true, 'state', m.state);
  end if;
  v_title := m.plan#>>'{action,task_title}';
  select t.id into v_task from public.fin_tasks t
   where t.organization_id = m.organization_id and t.idempotency_key = m.effect_key
   order by t.created_at limit 1;
  if v_task is not null then
    v_reconciled := true;
  elsif m.approval_expires_at <= now() then
    -- A lease não prolonga a autorização: sem efeito anterior, aprovação vencida
    -- entre a reivindicação e o efeito encerra a missão sem criar nada.
    r := public.fin_economic_mission_close(m, 'expired', 'approval_expired_before_effect');
    return jsonb_build_object('ok', false, 'reason', 'approval_expired', 'state', r.state);
  else
    insert into public.fin_tasks(organization_id, title, related_type, related_id, created_by, idempotency_key, idempotency_hash)
    values (m.organization_id, v_title, 'economic_mission', m.id, auth.uid(), m.effect_key,
            encode(sha256(convert_to(m.id::text || ':' || m.approved_plan_hash, 'UTF8')), 'hex'))
    returning id into v_task;
  end if;
  update public.fin_economic_missions set task_id = v_task, state = 'verifying', version = version + 1, updated_at = now()
   where id = m.id returning * into r;
  perform public.fin_economic_mission_event(r, 'mission_effect_recorded', jsonb_build_object('task_id', v_task, 'reconciled', v_reconciled));
  return jsonb_build_object('ok', true, 'task_id', v_task, 'reconciled', v_reconciled, 'state', r.state);
end $$;

-- Passo 3: conclusão só com o efeito observado: a tarefa existe, está no escopo da
-- missão, carrega a chave de efeito e o título aprovado.
create or replace function public.fin_economic_mission_verify(p_mission uuid, p_fence bigint, p_token uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare m public.fin_economic_missions; r public.fin_economic_missions; t public.fin_tasks;
begin
  m := public.fin_economic_mission_fenced(p_mission, p_fence, p_token);
  if m.state <> 'verifying' or m.task_id is null then raise exception 'mission state conflict'; end if;
  select * into t from public.fin_tasks where organization_id = m.organization_id and id = m.task_id;
  if not found or t.legal_entity_id is distinct from m.legal_entity_id
     or t.related_type is distinct from 'economic_mission' or t.related_id is distinct from m.id or t.idempotency_key is distinct from m.effect_key
     or t.title is distinct from m.plan#>>'{action,task_title}' then
    r := public.fin_economic_mission_close(m, 'failed', 'effect_not_verified', jsonb_build_object('task_id', m.task_id));
    return jsonb_build_object('ok', false, 'reason', 'effect_not_verified', 'state', r.state);
  end if;
  update public.fin_economic_missions
     set evidence = jsonb_build_object('task_id', t.id, 'task_created_at', t.created_at, 'task_created_by', t.created_by,
           'task_status_at_verification', t.status, 'effect_key', m.effect_key, 'verified_at', now(), 'verified_by', auth.uid(),
           'fence', m.fence, 'approved_plan_hash', m.approved_plan_hash, 'reading_fingerprint', m.reading_fingerprint,
           'proposal_attestation', m.proposal_attestation, 'execution_attestation', m.execution_attestation),
         state = 'completed', closed_reason = 'effect_verified', closed_at = now(),
         lease_token = null, lease_expires_at = null, version = version + 1, updated_at = now()
   where id = m.id returning * into r;
  perform public.fin_economic_mission_event(r, 'mission_completed', jsonb_build_object('task_id', t.id, 'reason', 'effect_verified'));
  return jsonb_build_object('ok', true, 'state', r.state, 'task_id', t.id);
end $$;

-- ------------------------------------------------------------------ permissões
revoke all on function public.fin_economic_mission_plan_hash(jsonb) from public, anon;
grant execute on function public.fin_economic_mission_plan_hash(jsonb) to authenticated, service_role;
revoke all on function public.fin_economic_mission_event(public.fin_economic_missions, text, jsonb) from public, anon, authenticated;
revoke all on function public.fin_economic_mission_lock(uuid, text[]) from public, anon, authenticated;
revoke all on function public.fin_economic_mission_close(public.fin_economic_missions, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.fin_economic_mission_fenced(uuid, bigint, uuid) from public, anon, authenticated;
revoke all on function public.fin_economic_mission_propose(uuid) from public, anon;
revoke all on function public.fin_economic_mission_consume(uuid, text, uuid, uuid) from public, anon, authenticated;
revoke all on function public.fin_economic_mission_attest_reading(uuid, uuid, uuid, date, text, jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.fin_economic_mission_attest_execution(uuid, uuid, integer, text, text) from public, anon, authenticated;
grant execute on function public.fin_economic_mission_attest_reading(uuid, uuid, uuid, date, text, jsonb, jsonb, jsonb) to service_role;
grant execute on function public.fin_economic_mission_attest_execution(uuid, uuid, integer, text, text) to service_role;
revoke all on function public.fin_economic_mission_decide(uuid, integer, text, text, text, integer) from public, anon;
revoke all on function public.fin_economic_mission_cancel(uuid, integer, text) from public, anon;
revoke all on function public.fin_economic_mission_claim(uuid, uuid, integer) from public, anon;
revoke all on function public.fin_economic_mission_perform(uuid, bigint, uuid) from public, anon;
revoke all on function public.fin_economic_mission_verify(uuid, bigint, uuid) from public, anon;
grant execute on function public.fin_economic_mission_propose(uuid) to authenticated;
grant execute on function public.fin_economic_mission_decide(uuid, integer, text, text, text, integer) to authenticated;
grant execute on function public.fin_economic_mission_cancel(uuid, integer, text) to authenticated;
grant execute on function public.fin_economic_mission_claim(uuid, uuid, integer) to authenticated;
grant execute on function public.fin_economic_mission_perform(uuid, bigint, uuid) to authenticated;
grant execute on function public.fin_economic_mission_verify(uuid, bigint, uuid) to authenticated;

insert into public.fin_settings(key, value)
values ('schema_version', 'financial-economic-missions-1')
on conflict (key) do update set value = excluded.value, updated_at = now();

commit;

-- Arandu — investigações econômicas persistentes (ARA-31).
--
-- Uma investigação é um trabalho ANALÍTICO durável sobre uma entidade e uma data de corte: objetivo,
-- premissas declaradas, etapas executadas pelos motores determinísticos, resultados estruturados,
-- cobertura, lacunas e consolidação. Não é autorização operacional: nada aqui cria tarefa, missão,
-- pagamento ou comunicação. Missões continuam no runtime próprio (fin_economic_missions).
--
-- Regras:
--   * Nenhum INSERT/UPDATE/DELETE direto: toda transição passa por RPC security definer.
--   * Escopo (organização, entidade) vem da linha da investigação, nunca do chamador nem do modelo.
--   * Etapas são append-only. O resultado de uma etapa só entra por atestação do servidor:
--     a API executa o motor sob o JWT da pessoa, grava com service_role uma atestação curta e de
--     uso único e a pessoa a consome com o próprio JWT (mesmo padrão das missões). Uma chamada
--     direta ao PostgREST não grava resultado fabricado.
--   * Concorrência otimista: toda mutação informa a versão lida; versão diferente é conflito.
--   * Premissas têm versão própria; etapa registra a versão sob a qual foi calculada.
--   * Consolidada ou cancelada é terminal. Atualizar uma consolidada = nova investigação que a substitui.
--   * Hash do resultado e o resumo de consolidação são calculados aqui (sha256 do jsonb), nunca aceitos do cliente.
--   * Hash não substitui autorização: leitura sempre por RLS (papel + entidade).
--   * Não guarda conversa nem prompt: só argumentos fechados da ferramenta e resultado estruturado.
begin;

create table if not exists public.fin_economic_investigations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.fin_organizations(id),
  legal_entity_id uuid not null,
  objective_kind text not null check (objective_kind in (
    'full_review','risk','scenario','concentration','refinancing','covenants','event','mission','inflation','costs','debt_service')),
  title text not null check (length(trim(title)) between 3 and 160 and title !~ '[<>]'),
  as_of date not null,
  state text not null default 'open' check (state in ('open','paused','consolidated','cancelled')),
  version integer not null default 1 check (version >= 1),
  premises jsonb not null default '{}'::jsonb check (jsonb_typeof(premises) = 'object' and octet_length(premises::text) <= 8192),
  premises_version integer not null default 1 check (premises_version >= 1),
  supersedes_id uuid,
  request_key uuid not null,
  consolidation jsonb check (consolidation is null or jsonb_typeof(consolidation) = 'object'),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_by uuid not null references auth.users(id),
  updated_at timestamptz not null default now(),
  paused_at timestamptz,
  closed_by uuid references auth.users(id),
  closed_at timestamptz,
  cancel_reason text check (cancel_reason is null or (length(trim(cancel_reason)) between 3 and 500 and cancel_reason !~ '[<>]')),
  unique (organization_id, id),
  unique (organization_id, created_by, request_key),
  foreign key (organization_id, legal_entity_id) references public.fin_legal_entities(organization_id, id),
  foreign key (organization_id, supersedes_id) references public.fin_economic_investigations(organization_id, id),
  check ((state = 'paused') = (paused_at is not null)),
  check ((state in ('consolidated','cancelled')) = (closed_at is not null and closed_by is not null)),
  check ((state = 'consolidated') = (consolidation is not null)),
  check ((state = 'cancelled') = (cancel_reason is not null)),
  check (supersedes_id is null or supersedes_id <> id)
);
create index if not exists fin_economic_investigations_entity_idx
  on public.fin_economic_investigations(organization_id, legal_entity_id, updated_at desc);

create table if not exists public.fin_economic_investigation_steps (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  legal_entity_id uuid not null,
  investigation_id uuid not null,
  seq integer not null check (seq >= 1),
  tool text not null check (tool ~ '^[a-z][a-z_]{2,59}$'),
  args jsonb not null default '{}'::jsonb check (jsonb_typeof(args) = 'object' and octet_length(args::text) <= 2048),
  as_of date not null,
  premises_version integer not null check (premises_version >= 1),
  premises_hash text not null check (premises_hash ~ '^[a-f0-9]{64}$'),
  status text not null check (status in ('ok','no_coverage','error')),
  error_code text check (error_code is null or error_code ~ '^[a-z][a-z0-9_]{2,59}$'),
  coverage text check (coverage is null or coverage ~ '^[a-z][a-z0-9_]{1,59}$'),
  coverage_gaps jsonb not null default '[]'::jsonb check (jsonb_typeof(coverage_gaps) = 'array' and octet_length(coverage_gaps::text) <= 8192),
  methodologies text[] not null default '{}' check (cardinality(methodologies) <= 12),
  sources jsonb not null default '[]'::jsonb check (jsonb_typeof(sources) = 'array' and octet_length(sources::text) <= 16384),
  result jsonb not null check (jsonb_typeof(result) = 'object' and octet_length(result::text) <= 131072),
  result_hash text not null check (result_hash ~ '^[a-f0-9]{64}$'),
  computed_at timestamptz not null,
  attestation_id uuid not null,
  executed_by uuid not null references auth.users(id),
  executed_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (investigation_id, seq),
  unique (attestation_id),
  foreign key (organization_id, investigation_id) references public.fin_economic_investigations(organization_id, id),
  foreign key (organization_id, legal_entity_id) references public.fin_legal_entities(organization_id, id),
  check ((status = 'error') = (error_code is not null))
);
create index if not exists fin_economic_investigation_steps_idx
  on public.fin_economic_investigation_steps(organization_id, investigation_id, seq);
drop trigger if exists fin_economic_investigation_step_update on public.fin_economic_investigation_steps;
create trigger fin_economic_investigation_step_update before update on public.fin_economic_investigation_steps for each row execute function public.fin_immutable_row();
drop trigger if exists fin_economic_investigation_step_delete on public.fin_economic_investigation_steps;
create trigger fin_economic_investigation_step_delete before delete on public.fin_economic_investigation_steps for each row execute function public.fin_immutable_row();

-- Evidência de que o servidor executou o motor agora. Só service_role grava; authenticated não lê,
-- não escreve e não executa as funções de atestação.
create table if not exists public.fin_economic_investigation_attestations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  legal_entity_id uuid not null,
  investigation_id uuid not null,
  investigation_version integer not null,
  premises_version integer not null,
  as_of date not null,
  actor_id uuid not null references auth.users(id),
  tool text not null check (tool ~ '^[a-z][a-z_]{2,59}$'),
  args jsonb not null check (jsonb_typeof(args) = 'object' and octet_length(args::text) <= 2048),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 180000),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  foreign key (organization_id, investigation_id) references public.fin_economic_investigations(organization_id, id),
  check (expires_at > created_at and expires_at <= created_at + interval '5 minutes')
);
create index if not exists fin_economic_investigation_attestations_idx
  on public.fin_economic_investigation_attestations(organization_id, created_at desc);
alter table public.fin_economic_investigation_attestations enable row level security;
alter table public.fin_economic_investigation_attestations force row level security;
revoke all on public.fin_economic_investigation_attestations from public, anon, authenticated;
grant select, insert, update, delete on public.fin_economic_investigation_attestations to service_role;
drop policy if exists fin_economic_investigation_attestation_service on public.fin_economic_investigation_attestations;
create policy fin_economic_investigation_attestation_service on public.fin_economic_investigation_attestations
  for all to service_role using (true) with check (true);

alter table public.fin_economic_investigations enable row level security;
alter table public.fin_economic_investigations force row level security;
revoke all on public.fin_economic_investigations from public, anon, authenticated;
grant select on public.fin_economic_investigations to authenticated;
grant all on public.fin_economic_investigations to service_role;
drop policy if exists fin_economic_investigation_read on public.fin_economic_investigations;
create policy fin_economic_investigation_read on public.fin_economic_investigations for select to authenticated
  using (public.fin_has_role(organization_id) and public.fin_entity_visible(organization_id, legal_entity_id)
         and exists (select 1 from public.fin_organizations o where o.id = organization_id and o.kind = 'BUYER'));

alter table public.fin_economic_investigation_steps enable row level security;
alter table public.fin_economic_investigation_steps force row level security;
revoke all on public.fin_economic_investigation_steps from public, anon, authenticated;
grant select on public.fin_economic_investigation_steps to authenticated;
grant all on public.fin_economic_investigation_steps to service_role;
drop policy if exists fin_economic_investigation_step_read on public.fin_economic_investigation_steps;
create policy fin_economic_investigation_step_read on public.fin_economic_investigation_steps for select to authenticated
  using (public.fin_has_role(organization_id) and public.fin_entity_visible(organization_id, legal_entity_id)
         and exists (select 1 from public.fin_organizations o where o.id = organization_id and o.kind = 'BUYER'));

create or replace function public.fin_economic_investigation_hash(p_value jsonb)
returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(p_value::text, 'UTF8')), 'hex');
$$;

-- Trava a investigação para uma mutação: papel de escrita, entidade no escopo, tenant ativo e versão lida.
create or replace function public.fin_economic_investigation_lock(p_investigation uuid, p_version integer)
returns public.fin_economic_investigations language plpgsql security definer set search_path = '' as $$
declare v public.fin_economic_investigations;
begin
  if auth.uid() is null then raise exception 'forbidden'; end if;
  select * into v from public.fin_economic_investigations where id = p_investigation for update;
  if not found or not public.fin_has_role(v.organization_id) or not public.fin_entity_visible(v.organization_id, v.legal_entity_id) then
    raise exception 'investigation not found';
  end if;
  if not public.fin_entity_allows(v.organization_id, v.legal_entity_id, array['admin','finance_manager','analyst']) then raise exception 'forbidden'; end if;
  if public.fin_governance_org_locked(v.organization_id) then raise exception 'organization offboarding'; end if;
  if p_version is null or v.version <> p_version then raise exception 'investigation version conflict'; end if;
  return v;
end $$;

create or replace function public.fin_economic_investigation_event(v public.fin_economic_investigations, p_event text, p_meta jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.fin_events(organization_id, entity_type, entity_id, event_type, actor_id, metadata, legal_entity_id)
  values (v.organization_id, 'economic_investigation', v.id, p_event, auth.uid(),
          coalesce(p_meta, '{}'::jsonb) || jsonb_build_object('version', v.version), v.legal_entity_id);
end $$;

-- Criar: papel de escrita na entidade; data de corte não futura; premissas como objeto limitado.
-- Repetição com a mesma request_key devolve a mesma investigação; conteúdo diferente é conflito.
create or replace function public.fin_economic_investigation_create(p_org uuid, p_entity uuid, p_input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.fin_economic_investigations; prev public.fin_economic_investigations; v_key uuid; v_as_of date; v_super uuid; v_premises jsonb;
begin
  if auth.uid() is null or not public.fin_entity_allows(p_org, p_entity, array['admin','finance_manager','analyst'])
     or not exists (select 1 from public.fin_organizations o where o.id = p_org and o.kind = 'BUYER') then raise exception 'forbidden'; end if;
  if not exists (select 1 from public.fin_legal_entities e where e.organization_id = p_org and e.id = p_entity and e.status = 'active') then
    raise exception 'invalid legal entity';
  end if;
  if public.fin_governance_org_locked(p_org) then raise exception 'organization offboarding'; end if;
  if p_input is null or jsonb_typeof(p_input) <> 'object' or octet_length(p_input::text) > 10240
     or exists (select 1 from jsonb_object_keys(p_input) k where k not in ('objective_kind','title','as_of','premises','request_key','supersedes_id')) then
    raise exception 'invalid investigation';
  end if;
  begin
    v_key := (p_input->>'request_key')::uuid; v_as_of := (p_input->>'as_of')::date; v_super := nullif(p_input->>'supersedes_id', '')::uuid;
  exception when others then raise exception 'invalid investigation';
  end;
  v_premises := coalesce(p_input->'premises', '{}'::jsonb);
  if v_key is null or v_as_of is null or v_as_of > current_date or jsonb_typeof(v_premises) <> 'object' then raise exception 'invalid investigation'; end if;
  select * into v from public.fin_economic_investigations where organization_id = p_org and created_by = auth.uid() and request_key = v_key;
  if found then
    if v.legal_entity_id = p_entity and v.objective_kind = p_input->>'objective_kind' and v.title = trim(p_input->>'title')
       and v.as_of = v_as_of and v.premises = v_premises and v.supersedes_id is not distinct from v_super then
      return jsonb_build_object('id', v.id, 'version', v.version, 'reused', true);
    end if;
    raise exception 'investigation conflict';
  end if;
  if v_super is not null then
    select * into prev from public.fin_economic_investigations where organization_id = p_org and id = v_super;
    if not found or prev.legal_entity_id <> p_entity or prev.state <> 'consolidated' then raise exception 'invalid investigation'; end if;
  end if;
  begin
    insert into public.fin_economic_investigations(organization_id, legal_entity_id, objective_kind, title, as_of, premises, supersedes_id,
      request_key, created_by, updated_by)
    values (p_org, p_entity, p_input->>'objective_kind', trim(p_input->>'title'), v_as_of, v_premises, v_super, v_key, auth.uid(), auth.uid())
    returning * into v;
  exception when check_violation or not_null_violation or foreign_key_violation then raise exception 'invalid investigation';
  end;
  perform public.fin_economic_investigation_event(v, 'economic_investigation_created',
    jsonb_build_object('objective_kind', v.objective_kind, 'as_of', v.as_of, 'supersedes', v.supersedes_id));
  return jsonb_build_object('id', v.id, 'version', v.version, 'reused', false);
end $$;

-- Atestação do servidor (service_role): o motor já foi executado pela API sob o JWT de p_actor.
-- Copia da investigação a data de corte e a versão das premissas vigentes: o resultado fica preso a elas.
create or replace function public.fin_economic_investigation_attest_step(
  p_actor uuid, p_investigation uuid, p_version integer, p_tool text, p_args jsonb, p_payload jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v public.fin_economic_investigations; v_id uuid;
begin
  select * into v from public.fin_economic_investigations where id = p_investigation;
  if not found or p_actor is null or p_version is null then raise exception 'investigation not found'; end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or jsonb_typeof(p_payload->'result') is distinct from 'object'
     or (p_payload->>'status') is null or (p_payload->>'status') not in ('ok','no_coverage','error') then
    raise exception 'invalid investigation step';
  end if;
  begin
    insert into public.fin_economic_investigation_attestations(organization_id, legal_entity_id, investigation_id, investigation_version,
      premises_version, as_of, actor_id, tool, args, payload, expires_at)
    values (v.organization_id, v.legal_entity_id, v.id, p_version, v.premises_version, v.as_of, p_actor, p_tool, coalesce(p_args, '{}'::jsonb),
      p_payload, now() + interval '2 minutes')
    returning id into v_id;
  exception when check_violation or not_null_violation then raise exception 'invalid investigation step';
  end;
  return v_id;
end $$;

-- Registrar etapa: consome a atestação com o JWT da pessoa (mesmo usuário, prazo, uso único) e só
-- aceita investigação aberta, na versão e nas premissas em que o motor rodou.
create or replace function public.fin_economic_investigation_record_step(p_attestation uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a public.fin_economic_investigation_attestations; v public.fin_economic_investigations; s public.fin_economic_investigation_steps;
  v_seq integer; v_methods text[];
begin
  if auth.uid() is null then raise exception 'forbidden'; end if;
  select * into a from public.fin_economic_investigation_attestations where id = p_attestation for update;
  if not found or a.actor_id is distinct from auth.uid() or a.consumed_at is not null or a.expires_at <= now() then
    raise exception 'investigation attestation invalid';
  end if;
  v := public.fin_economic_investigation_lock(a.investigation_id, a.investigation_version);
  if v.state <> 'open' then raise exception 'investigation state conflict'; end if;
  if v.premises_version <> a.premises_version or v.as_of <> a.as_of then raise exception 'investigation version conflict'; end if;
  update public.fin_economic_investigation_attestations set consumed_at = now() where id = a.id;
  select coalesce(max(seq), 0) + 1 into v_seq from public.fin_economic_investigation_steps where investigation_id = v.id;
  if v_seq > 200 then raise exception 'investigation step limit'; end if;
  begin
    select coalesce(array_agg(x order by x), '{}') into v_methods
      from (select distinct jsonb_array_elements_text(coalesce(a.payload->'methodologies', '[]'::jsonb)) x) m;
    insert into public.fin_economic_investigation_steps(organization_id, legal_entity_id, investigation_id, seq, tool, args, as_of,
      premises_version, premises_hash, status, error_code, coverage, coverage_gaps, methodologies, sources, result, result_hash, computed_at, attestation_id, executed_by)
    values (v.organization_id, v.legal_entity_id, v.id, v_seq, a.tool, a.args, a.as_of, a.premises_version,
      public.fin_economic_investigation_hash(v.premises), a.payload->>'status',
      nullif(a.payload->>'error_code', ''), nullif(a.payload->>'coverage', ''), coalesce(a.payload->'coverage_gaps', '[]'::jsonb), v_methods,
      coalesce(a.payload->'sources', '[]'::jsonb), a.payload->'result', public.fin_economic_investigation_hash(a.payload->'result'),
      a.created_at, a.id, auth.uid())
    returning * into s;
  exception when check_violation or not_null_violation or invalid_text_representation or array_subscript_error then raise exception 'invalid investigation step';
  end;
  update public.fin_economic_investigations set version = version + 1, updated_by = auth.uid(), updated_at = now() where id = v.id returning * into v;
  perform public.fin_economic_investigation_event(v, 'economic_investigation_step_recorded',
    jsonb_build_object('seq', s.seq, 'tool', s.tool, 'status', s.status, 'result_hash', s.result_hash));
  return jsonb_build_object('step_id', s.id, 'seq', s.seq, 'version', v.version, 'result_hash', s.result_hash);
end $$;

-- Premissas: só com a investigação aberta ou interrompida. Mudança real cria nova versão das
-- premissas; etapas anteriores continuam registradas sob a versão antiga (não são reescritas).
create or replace function public.fin_economic_investigation_set_premises(p_investigation uuid, p_version integer, p_premises jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.fin_economic_investigations;
begin
  v := public.fin_economic_investigation_lock(p_investigation, p_version);
  if v.state not in ('open','paused') then raise exception 'investigation state conflict'; end if;
  if p_premises is null or jsonb_typeof(p_premises) <> 'object' or octet_length(p_premises::text) > 8192 then raise exception 'invalid investigation'; end if;
  if v.premises = p_premises then return jsonb_build_object('id', v.id, 'version', v.version, 'premises_version', v.premises_version, 'changed', false); end if;
  update public.fin_economic_investigations
     set premises = p_premises, premises_version = premises_version + 1, version = version + 1, updated_by = auth.uid(), updated_at = now()
   where id = v.id returning * into v;
  perform public.fin_economic_investigation_event(v, 'economic_investigation_premises_changed', jsonb_build_object('premises_version', v.premises_version));
  return jsonb_build_object('id', v.id, 'version', v.version, 'premises_version', v.premises_version, 'changed', true);
end $$;

-- Transições: interromper, retomar, consolidar (exige ao menos uma etapa com resultado) e cancelar.
-- O resumo de consolidação é calculado aqui a partir dos hashes das etapas, em ordem.
create or replace function public.fin_economic_investigation_transition(p_investigation uuid, p_version integer, p_action text, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.fin_economic_investigations; v_summary jsonb;
begin
  v := public.fin_economic_investigation_lock(p_investigation, p_version);
  if p_action = 'pause' then
    if v.state <> 'open' then raise exception 'investigation state conflict'; end if;
    update public.fin_economic_investigations set state = 'paused', paused_at = now(), version = version + 1, updated_by = auth.uid(), updated_at = now()
     where id = v.id returning * into v;
  elsif p_action = 'resume' then
    if v.state <> 'paused' then raise exception 'investigation state conflict'; end if;
    update public.fin_economic_investigations set state = 'open', paused_at = null, version = version + 1, updated_by = auth.uid(), updated_at = now()
     where id = v.id returning * into v;
  elsif p_action = 'consolidate' then
    if v.state not in ('open','paused') then raise exception 'investigation state conflict'; end if;
    select jsonb_build_object(
        'steps', count(*), 'ok', count(*) filter (where status = 'ok'), 'no_coverage', count(*) filter (where status = 'no_coverage'),
        'error', count(*) filter (where status = 'error'),
        'stale_premises', count(*) filter (where premises_version <> v.premises_version),
        'premises_version', v.premises_version, 'premises_hash', public.fin_economic_investigation_hash(v.premises),
        'results_digest', public.fin_economic_investigation_hash(coalesce(jsonb_agg(jsonb_build_array(seq, tool, result_hash) order by seq), '[]'::jsonb)),
        'last_seq', coalesce(max(seq), 0))
      into v_summary from public.fin_economic_investigation_steps where investigation_id = v.id;
    if (v_summary->>'ok')::integer < 1 then raise exception 'investigation without results'; end if;
    update public.fin_economic_investigations set state = 'consolidated', paused_at = null, consolidation = v_summary, closed_by = auth.uid(), closed_at = now(),
      version = version + 1, updated_by = auth.uid(), updated_at = now()
     where id = v.id returning * into v;
  elsif p_action = 'cancel' then
    if v.state not in ('open','paused') then raise exception 'investigation state conflict'; end if;
    if p_reason is null or length(trim(p_reason)) not between 3 and 500 or p_reason ~ '[<>]' then raise exception 'invalid investigation'; end if;
    update public.fin_economic_investigations set state = 'cancelled', paused_at = null, cancel_reason = trim(p_reason), closed_by = auth.uid(), closed_at = now(),
      version = version + 1, updated_by = auth.uid(), updated_at = now()
     where id = v.id returning * into v;
  else
    raise exception 'invalid investigation';
  end if;
  perform public.fin_economic_investigation_event(v, 'economic_investigation_' || case p_action when 'pause' then 'paused' when 'resume' then 'resumed'
    when 'consolidate' then 'consolidated' else 'cancelled' end, case when p_action = 'consolidate' then jsonb_build_object('results_digest', v.consolidation->>'results_digest') else '{}'::jsonb end);
  return jsonb_build_object('id', v.id, 'version', v.version, 'state', v.state, 'consolidation', v.consolidation);
end $$;

revoke all on function public.fin_economic_investigation_hash(jsonb) from public, anon;
grant execute on function public.fin_economic_investigation_hash(jsonb) to authenticated, service_role;
revoke all on function public.fin_economic_investigation_lock(uuid, integer) from public, anon, authenticated;
revoke all on function public.fin_economic_investigation_event(public.fin_economic_investigations, text, jsonb) from public, anon, authenticated;
revoke all on function public.fin_economic_investigation_attest_step(uuid, uuid, integer, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.fin_economic_investigation_attest_step(uuid, uuid, integer, text, jsonb, jsonb) to service_role;
revoke all on function public.fin_economic_investigation_create(uuid, uuid, jsonb) from public, anon;
revoke all on function public.fin_economic_investigation_record_step(uuid) from public, anon;
revoke all on function public.fin_economic_investigation_set_premises(uuid, integer, jsonb) from public, anon;
revoke all on function public.fin_economic_investigation_transition(uuid, integer, text, text) from public, anon;
grant execute on function public.fin_economic_investigation_create(uuid, uuid, jsonb) to authenticated;
grant execute on function public.fin_economic_investigation_record_step(uuid) to authenticated;
grant execute on function public.fin_economic_investigation_set_premises(uuid, integer, jsonb) to authenticated;
grant execute on function public.fin_economic_investigation_transition(uuid, integer, text, text) to authenticated;

-- Exportação de dados por organização (governança): inclui investigações e etapas (sem atestações).
create or replace function public.fin_governance_export_datasets()
returns table(dataset text, query text) language sql immutable set search_path = '' as $$
  values
    ('lab_scenarios', 'select * from public.fin_lab_scenarios where organization_id = $1'),
    ('lab_scenario_versions', 'select * from public.fin_lab_scenario_versions where organization_id = $1'),
    ('decision_scenarios', 'select * from public.fin_decision_scenarios where organization_id = $1'),
    ('external_proposals', 'select * from public.fin_external_proposals where organization_id = $1'),
    ('external_proposal_versions', 'select * from public.fin_external_proposal_versions where organization_id = $1'),
    ('external_proposal_reviews', 'select * from public.fin_external_proposal_reviews where organization_id = $1'),
    ('organization', 'select * from public.fin_organizations where id = $1'),
    ('legal_entities', 'select * from public.fin_legal_entities where organization_id = $1'),
    ('members', 'select organization_id, user_id, role, entity_scope, display_name, job_title, created_at from public.fin_members where organization_id = $1'),
    ('member_entity_grants', 'select * from public.fin_member_entity_grants where organization_id = $1'),
    ('company_profiles', 'select * from public.fin_company_profiles where organization_id = $1'),
    ('company_profile_history', 'select * from public.fin_company_profile_history where organization_id = $1'),
    ('rfqs', 'select * from public.fin_rfqs where organization_id = $1'),
    ('rfq_revisions', 'select * from public.fin_rfq_revisions where organization_id = $1'),
    ('rfq_profile_snapshots', 'select * from public.fin_rfq_profile_snapshots where organization_id = $1'),
    ('rfq_invites', 'select * from public.fin_rfq_invites where buyer_organization_id = $1'),
    ('proposals', 'select * from public.fin_proposals where buyer_organization_id = $1'),
    ('proposal_versions', 'select v.* from public.fin_proposal_versions v join public.fin_proposals p on p.id = v.proposal_id where p.buyer_organization_id = $1 and p.current_version > 0'),
    ('decisions', 'select * from public.fin_decisions where organization_id = $1'),
    ('award_groups', 'select * from public.fin_award_groups where organization_id = $1'),
    ('award_lines', 'select * from public.fin_award_lines where organization_id = $1'),
    ('award_approval_requests', 'select * from public.fin_award_approval_requests where organization_id = $1'),
    ('award_approval_steps', 'select s.* from public.fin_award_approval_steps s join public.fin_award_approval_requests a on a.id = s.request_id where a.organization_id = $1'),
    ('contracts', 'select * from public.fin_contracts where organization_id = $1'),
    ('contract_versions', 'select * from public.fin_contract_versions where organization_id = $1'),
    ('contract_amendments', 'select * from public.fin_contract_amendments where organization_id = $1'),
    ('contract_milestones', 'select * from public.fin_contract_milestones where organization_id = $1'),
    ('renewal_milestones', 'select * from public.fin_renewal_milestones where organization_id = $1'),
    ('providers', 'select * from public.fin_providers where organization_id = $1'),
    ('provider_contacts', 'select * from public.fin_provider_contacts where organization_id = $1'),
    ('crm_activities', 'select * from public.fin_crm_activities where organization_id = $1'),
    ('crm_processes', 'select * from public.fin_crm_processes where organization_id = $1'),
    ('provider_relationships', 'select * from public.fin_provider_relationships where organization_id = $1'),
    ('provider_issues', 'select * from public.fin_provider_issues where organization_id = $1'),
    ('provider_reviews', 'select * from public.fin_provider_reviews where organization_id = $1'),
    ('scorecard_templates', 'select * from public.fin_scorecard_templates where organization_id = $1'),
    ('facilities', 'select * from public.fin_facilities where organization_id = $1'),
    ('facility_balances', 'select * from public.fin_facility_balances where organization_id = $1'),
    ('facility_repayments', 'select * from public.fin_facility_repayments where organization_id = $1'),
    ('facility_history', 'select * from public.fin_facility_history where organization_id = $1'),
    ('guarantees', 'select * from public.fin_guarantees where organization_id = $1'),
    ('policies', 'select * from public.fin_policies where organization_id = $1'),
    ('policy_versions', 'select * from public.fin_policy_versions where organization_id = $1'),
    ('policy_flags', 'select * from public.fin_policy_flags where organization_id = $1'),
    ('approval_policies', 'select * from public.fin_approval_policies where organization_id = $1'),
    ('approval_requests', 'select * from public.fin_approval_requests where organization_id = $1'),
    ('approval_stages', 'select * from public.fin_approval_stages where organization_id = $1'),
    ('approval_steps', 'select s.* from public.fin_approval_steps s join public.fin_approval_requests a on a.id = s.request_id where a.organization_id = $1'),
    ('policy_exceptions', 'select * from public.fin_policy_exceptions where organization_id = $1'),
    ('approval_delegations', 'select * from public.fin_approval_delegations where organization_id = $1'),
    ('tasks', 'select * from public.fin_tasks where organization_id = $1'),
    ('comments', 'select * from public.fin_comments where organization_id = $1'),
    ('events', 'select * from public.fin_events where organization_id = $1'),
    ('documents', 'select * from public.fin_documents where organization_id = $1'),
    ('private_documents', 'select * from public.fin_private_documents where buyer_organization_id = $1'),
    ('document_versions', 'select v.document_id, v.version, v.mime_type, v.size_bytes, v.sha256, v.status, v.uploaded_by, v.created_at, v.completed_at from public.fin_document_versions v join public.fin_private_documents d on d.id = v.document_id where d.buyer_organization_id = $1'),
    ('service_accounts', 'select * from public.fin_service_accounts where organization_id = $1'),
    ('webhook_endpoints', 'select * from public.fin_webhook_endpoints where organization_id = $1'),
    ('sso_connections', 'select * from public.fin_sso_connections where organization_id = $1'),
    ('sso_domains', 'select * from public.fin_sso_domains where organization_id = $1'),
    ('retention_policies', 'select * from public.fin_retention_policies where organization_id = $1'),
    ('legal_holds', 'select * from public.fin_legal_holds where organization_id = $1'),
    ('value_methodologies', 'select * from public.fin_value_methodologies where organization_id = $1'),
    ('value_records', 'select * from public.fin_value_records where organization_id = $1'),
    ('value_observations', 'select * from public.fin_value_observations where organization_id = $1'),
    ('fee_schedules', 'select * from public.fin_fee_schedules where organization_id = $1'),
    ('fee_schedule_versions', 'select * from public.fin_fee_schedule_versions where organization_id = $1'),
    ('fee_observations', 'select * from public.fin_fee_observations where organization_id = $1'),
    ('fee_variances', 'select * from public.fin_fee_variances where organization_id = $1'),
    ('fee_reviews', 'select * from public.fin_fee_reviews where organization_id = $1'),
    ('opportunity_rules', 'select * from public.fin_opportunity_rules where organization_id = $1'),
    ('opportunities', 'select * from public.fin_opportunities where organization_id = $1'),
    ('opportunity_events', 'select * from public.fin_opportunity_events where organization_id = $1'),
    ('document_extractions', 'select * from public.fin_document_extractions where organization_id = $1'),
    ('extraction_facts', 'select * from public.fin_extraction_facts where organization_id = $1'),
    ('extraction_reviews', 'select * from public.fin_extraction_reviews where organization_id = $1'),
    ('qualification_requirements', 'select * from public.fin_qualification_requirements where organization_id = $1'),
    ('provider_qualifications', 'select * from public.fin_provider_qualifications where organization_id = $1'),
    ('qualification_evidence', 'select * from public.fin_qualification_evidence where organization_id = $1'),
    ('qualification_exceptions', 'select * from public.fin_qualification_exceptions where organization_id = $1'),
    ('qualification_events', 'select * from public.fin_qualification_events where organization_id = $1'),
    ('implementation_plans', 'select * from public.fin_implementation_plans where organization_id = $1'),
    ('implementation_milestones', 'select * from public.fin_implementation_milestones where organization_id = $1'),
    ('implementation_dependencies', 'select * from public.fin_implementation_dependencies where organization_id = $1'),
    ('implementation_issues', 'select * from public.fin_implementation_issues where organization_id = $1'),
    ('implementation_acceptances', 'select * from public.fin_implementation_acceptances where organization_id = $1'),
    ('obligations', 'select * from public.fin_obligations where organization_id = $1'),
    ('covenants', 'select * from public.fin_covenants where organization_id = $1'),
    ('obligation_periods', 'select * from public.fin_obligation_periods where organization_id = $1'),
    ('covenant_measurements', 'select * from public.fin_covenant_measurements where organization_id = $1'),
    ('obligation_evidence', 'select * from public.fin_obligation_evidence where organization_id = $1'),
    ('obligation_reviews', 'select * from public.fin_obligation_reviews where organization_id = $1'),
    ('covenant_waivers', 'select * from public.fin_covenant_waivers where organization_id = $1'),
    ('performance_dimensions', 'select * from public.fin_provider_performance_dimensions where organization_id = $1'),
    ('performance_periods', 'select * from public.fin_provider_performance_periods where organization_id = $1'),
    ('performance_targets', 'select * from public.fin_provider_performance_targets where organization_id = $1'),
    ('performance_observations', 'select * from public.fin_provider_performance_observations where organization_id = $1'),
    ('performance_reviews', 'select * from public.fin_provider_performance_reviews where organization_id = $1'),
    ('spend_records', 'select * from public.fin_spend_records where organization_id = $1'),
    ('spend_reconciliations', 'select * from public.fin_spend_reconciliations where organization_id = $1'),
    ('facility_payments', 'select * from public.fin_facility_payments where organization_id = $1'),
    ('economic_investigations', 'select * from public.fin_economic_investigations where organization_id = $1'),
    ('economic_investigation_steps', 'select * from public.fin_economic_investigation_steps where organization_id = $1');
$$;
revoke all on function public.fin_governance_export_datasets() from public, anon, authenticated;

insert into public.fin_settings(key, value)
values ('schema_version', 'financial-economic-investigations-1')
on conflict (key) do update set value = excluded.value, updated_at = now();

commit;

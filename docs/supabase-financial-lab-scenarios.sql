-- ARA-21: organization workspace and immutable financial assumptions.
begin;

create table public.fin_lab_scenarios (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.fin_organizations(id),
  name text not null check (length(btrim(name)) between 1 and 80),
  owner_id uuid not null references auth.users(id),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  archived_by uuid references auth.users(id),
  archived_at timestamptz,
  check ((archived_at is null) = (archived_by is null)),
  unique (organization_id, id)
);

create table public.fin_lab_scenario_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  scenario_id uuid not null,
  version integer not null check (version > 0),
  methodology text not null check (methodology = 'structured-credit-v1'),
  assumptions text not null check (length(assumptions) <= 2000),
  inputs jsonb not null check (jsonb_typeof(inputs) = 'object' and octet_length(inputs::text) <= 131072),
  source_version_id uuid,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (organization_id, scenario_id) references public.fin_lab_scenarios(organization_id, id),
  unique (organization_id, id),
  foreign key (organization_id, source_version_id) references public.fin_lab_scenario_versions(organization_id, id),
  unique (organization_id, scenario_id, version)
);

alter table public.fin_lab_scenarios enable row level security;
alter table public.fin_lab_scenario_versions enable row level security;
revoke all on public.fin_lab_scenarios, public.fin_lab_scenario_versions from public, anon, authenticated, service_role;
grant select on public.fin_lab_scenarios, public.fin_lab_scenario_versions to authenticated;

create policy fin_lab_scenario_read on public.fin_lab_scenarios for select to authenticated
  using (public.fin_entity_visible(organization_id, null) and exists (
    select 1 from public.fin_organizations o where o.id = fin_lab_scenarios.organization_id and o.kind = 'BUYER'
  ));
create policy fin_lab_scenario_version_read on public.fin_lab_scenario_versions for select to authenticated
  using (exists (
    select 1 from public.fin_lab_scenarios s
    where s.id = fin_lab_scenario_versions.scenario_id and s.organization_id = fin_lab_scenario_versions.organization_id
  ));

-- The service performs semantic validation with the existing credit engine.
-- Only the trusted API may call this RPC, and it passes the verified session actor.
create function public.fin_lab_scenario_command(
  p_actor uuid, p_org uuid, p_id uuid, p_expected integer, p_operation text,
  p_name text, p_assumptions text, p_inputs jsonb, p_source_version uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  scenario public.fin_lab_scenarios%rowtype;
  previous public.fin_lab_scenario_versions%rowtype;
  saved public.fin_lab_scenario_versions%rowtype;
  next_version integer := 1;
begin
  perform 1 from public.fin_members m join public.fin_organizations o on o.id = m.organization_id
    where m.organization_id = p_org and m.user_id = p_actor
      and m.role in ('admin', 'finance_manager', 'analyst') and m.entity_scope = 'group'
      and o.kind = 'BUYER' for share of m;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_operation is null or p_operation not in ('create', 'revise', 'duplicate', 'archive') then
    raise exception 'invalid operation' using errcode = '22023';
  end if;

  if p_operation in ('revise', 'archive') then
    select * into scenario from public.fin_lab_scenarios
      where id = p_id and organization_id = p_org for update;
    if not found then raise exception 'scenario unavailable' using errcode = 'P0002'; end if;
    select * into previous from public.fin_lab_scenario_versions
      where scenario_id = p_id and organization_id = p_org order by version desc limit 1;
    if scenario.archived_at is not null or previous.version is distinct from p_expected then
      raise exception 'scenario changed' using errcode = '40001';
    end if;
    next_version := previous.version + 1;
  end if;

  if p_operation = 'archive' then
    update public.fin_lab_scenarios set archived_at = now(), archived_by = p_actor
      where id = scenario.id returning * into scenario;
    return jsonb_build_object('scenario', to_jsonb(scenario), 'version', to_jsonb(previous));
  end if;

  if p_operation = 'duplicate' then
    select * into previous from public.fin_lab_scenario_versions
      where id = p_source_version and organization_id = p_org;
    if not found then raise exception 'version unavailable' using errcode = 'P0002'; end if;
    p_assumptions := previous.assumptions;
    p_inputs := previous.inputs;
  end if;

  if p_operation in ('create', 'duplicate') then
    insert into public.fin_lab_scenarios (organization_id, name, owner_id, created_by)
      values (p_org, btrim(p_name), p_actor, p_actor) returning * into scenario;
  else
    update public.fin_lab_scenarios set name = btrim(p_name)
      where id = scenario.id returning * into scenario;
  end if;

  insert into public.fin_lab_scenario_versions (
    organization_id, scenario_id, version, methodology, assumptions, inputs, source_version_id, created_by
  ) values (
    p_org, scenario.id, next_version, 'structured-credit-v1', p_assumptions, p_inputs, previous.id, p_actor
  ) returning * into saved;

  return jsonb_build_object('scenario', to_jsonb(scenario), 'version', to_jsonb(saved));
end;
$$;

revoke all on function public.fin_lab_scenario_command(uuid, uuid, uuid, integer, text, text, text, jsonb, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.fin_lab_scenario_command(uuid, uuid, uuid, integer, text, text, text, jsonb, uuid)
  to service_role;

commit;

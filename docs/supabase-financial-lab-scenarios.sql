-- ARA-21: organization workspace and immutable financial assumptions.
begin;

create table if not exists public.fin_lab_scenarios (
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

create table if not exists public.fin_lab_scenario_versions (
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
-- Trusted Demo reset and tenant offboarding may remove records. No direct updates.
grant select, delete on public.fin_lab_scenarios, public.fin_lab_scenario_versions to service_role;

drop policy if exists fin_lab_scenario_read on public.fin_lab_scenarios;
create policy fin_lab_scenario_read on public.fin_lab_scenarios for select to authenticated
  using (public.fin_entity_visible(organization_id, null) and exists (
    select 1 from public.fin_organizations o where o.id = fin_lab_scenarios.organization_id and o.kind = 'BUYER'
  ));
drop policy if exists fin_lab_scenario_version_read on public.fin_lab_scenario_versions;
create policy fin_lab_scenario_version_read on public.fin_lab_scenario_versions for select to authenticated
  using (exists (
    select 1 from public.fin_lab_scenarios s
    where s.id = fin_lab_scenario_versions.scenario_id and s.organization_id = fin_lab_scenario_versions.organization_id
  ));

-- The service performs semantic validation with the existing credit engine.
-- Only the trusted API may call this RPC, and it passes the verified session actor.
create or replace function public.fin_lab_scenario_command(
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

  if next_version > 20 then
    raise exception 'version limit' using errcode = '22023';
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
    ('spend_reconciliations', 'select * from public.fin_spend_reconciliations where organization_id = $1');
$$;

insert into public.fin_settings(key, value) values ('schema_version', 'financial-lab-scenarios-1')
on conflict (key) do update set value = excluded.value, updated_at = now();
commit;

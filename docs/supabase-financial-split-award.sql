-- Contratação fracionada (split award): persistência e invariantes (ARA-20).
--
-- Aditiva e retrocompatível. NÃO altera fin_decisions, fin_record_decision,
-- fin_record_decision_v2 nem o índice fin_decisions_one_per_rfq. Contratação com
-- vencedor único segue igual. A exclusividade entre decisão tradicional e grupo
-- é imposta por triggers, não por alteração de funções existentes.
--
-- Invariantes:
-- - Aceite de contratação parcial é declarado pela própria instituição na versão
--   da proposta (terms.accepts_partial_award = true). O valor ofertado não basta.
-- - Mínimo e máximo vêm da versão da instituição. A empresa não pode reduzi-los.
-- - Cada linha referencia UMA versão exata; alterações posteriores não a afetam.
-- - Alocação total = demanda. Grupo fica atômico (uma função grava tudo).
-- - Idempotência por (organização, chave); replay idêntico devolve o mesmo grupo.
-- - Grupo e decisão tradicional não coexistem para a mesma RFQ.
-- - Registros são append-only; autorização = admin/finance_manager, como decisão.

create table if not exists public.fin_award_groups (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  rfq_id uuid not null,
  demanded_amount numeric(18,2) not null check (demanded_amount >= 0.01 and demanded_amount <= 1000000000000),
  currency text not null default 'BRL' check (currency = 'BRL'),
  idempotency_key text not null check (length(idempotency_key) between 8 and 120),
  request_hash text not null check (length(request_hash) = 64),
  criteria jsonb not null default '{}'::jsonb check (jsonb_typeof(criteria) = 'object'),
  rationale text check (rationale is null or length(rationale) <= 4000),
  decided_by uuid not null references auth.users(id),
  decided_at timestamptz not null default now(),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'array'),
  unique (organization_id, id),
  unique (organization_id, idempotency_key),
  -- um grupo por RFQ; decisão tradicional é barrada por trigger abaixo
  unique (rfq_id),
  foreign key (organization_id, rfq_id) references public.fin_rfqs(organization_id, id)
);

create table if not exists public.fin_award_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  group_id uuid not null,
  rfq_id uuid not null,
  proposal_id uuid not null,
  proposal_version integer not null check (proposal_version > 0),
  provider_id uuid not null,
  allocated_amount numeric(18,2) not null check (allocated_amount >= 0.01 and allocated_amount <= 1000000000000),
  offered_amount numeric(18,2) not null check (offered_amount >= 0.01),
  min_award_amount numeric(18,2) not null check (min_award_amount >= 0.01),
  max_award_amount numeric(18,2) check (max_award_amount is null or max_award_amount >= min_award_amount),
  accepted_partial boolean not null check (accepted_partial = true),
  terms_snapshot jsonb not null check (jsonb_typeof(terms_snapshot) = 'object'),
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (group_id, proposal_id),
  foreign key (organization_id, group_id) references public.fin_award_groups(organization_id, id),
  foreign key (organization_id, rfq_id) references public.fin_rfqs(organization_id, id),
  foreign key (organization_id, proposal_id) references public.fin_proposals(buyer_organization_id, id),
  foreign key (rfq_id, proposal_id) references public.fin_proposals(rfq_id, id),
  foreign key (proposal_id, proposal_version) references public.fin_proposal_versions(proposal_id, version)
);

-- ---------------------------------------------------------------- append-only
create or replace function public.fin_award_append_only_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'award records are append-only';
end $$;

drop trigger if exists fin_award_groups_append_only on public.fin_award_groups;
create trigger fin_award_groups_append_only before update or delete on public.fin_award_groups
  for each row execute function public.fin_award_append_only_guard();
drop trigger if exists fin_award_lines_append_only on public.fin_award_lines;
create trigger fin_award_lines_append_only before update or delete on public.fin_award_lines
  for each row execute function public.fin_award_append_only_guard();

-- ------------------------------------------------------------ exclusividade
-- Grupo não entra se já há decisão tradicional na RFQ.
create or replace function public.fin_award_group_exclusive_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.fin_decisions d where d.rfq_id = new.rfq_id) then
    raise exception 'decision already recorded for rfq';
  end if;
  return new;
end $$;

drop trigger if exists fin_award_groups_exclusive on public.fin_award_groups;
create trigger fin_award_groups_exclusive before insert on public.fin_award_groups
  for each row execute function public.fin_award_group_exclusive_guard();

-- Decisão tradicional não entra se já há grupo na RFQ (inclusive via fin_record_decision).
create or replace function public.fin_decision_award_exclusive_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.fin_award_groups g where g.rfq_id = new.rfq_id) then
    raise exception 'award group already recorded for rfq';
  end if;
  return new;
end $$;

drop trigger if exists fin_decisions_award_exclusive on public.fin_decisions;
create trigger fin_decisions_award_exclusive before insert on public.fin_decisions
  for each row execute function public.fin_decision_award_exclusive_guard();

-- ------------------------------------------------------ gravação atômica
-- Recebe linhas {proposal_id, version, amount}. Recusa tudo ou nada.
-- Limites, aceite e versão são lidos do banco, nunca confiados ao cliente.
create or replace function public.fin_record_split_award(
  p_rfq uuid, p_idempotency_key text, p_lines jsonb,
  p_criteria jsonb default '{}'::jsonb, p_rationale text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid; v_status text; v_demand_text text; v_demand numeric; v_hash text;
  v_existing public.fin_award_groups%rowtype; v_group uuid; v_line jsonb; v_proposal public.fin_proposals%rowtype;
  v_terms jsonb; v_submitted timestamptz; v_version integer; v_amount numeric; v_offered numeric; v_min numeric; v_max numeric;
  v_currency text; v_eval jsonb; v_sum numeric := 0; v_rows jsonb := '[]'::jsonb; v_ids uuid[];
begin
  select organization_id, status, demand->>'amount' into v_org, v_status, v_demand_text
    from public.fin_rfqs where id = p_rfq for update;
  if v_org is null then raise exception 'rfq not found'; end if;
  if not public.fin_has_role(v_org, array['admin','finance_manager']) then raise exception 'forbidden'; end if;

  if p_idempotency_key is null or length(p_idempotency_key) not between 8 and 120 then raise exception 'invalid idempotency key'; end if;
  if jsonb_typeof(coalesce(p_lines, 'null'::jsonb)) is distinct from 'array' then raise exception 'invalid lines'; end if;
  if jsonb_array_length(p_lines) not between 1 and 10 then raise exception 'invalid line count'; end if;
  if jsonb_typeof(coalesce(p_criteria, 'null'::jsonb)) is distinct from 'object' then raise exception 'invalid criteria'; end if;

  -- Replay vem antes do estado: depois da gravação a RFQ já está decidida.
  v_hash := encode(sha256(convert_to(jsonb_build_object('lines', p_lines, 'criteria', coalesce(p_criteria, '{}'::jsonb),
    'rationale', p_rationale)::text, 'UTF8')), 'hex');
  select * into v_existing from public.fin_award_groups where organization_id = v_org and idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    if v_existing.request_hash <> v_hash or v_existing.rfq_id <> p_rfq then
      raise exception 'idempotency key reused with different request';
    end if;
    return v_existing.id;
  end if;

  if v_status not in ('collecting', 'comparing') then raise exception 'invalid state'; end if;
  if exists (select 1 from public.fin_decisions where rfq_id = p_rfq) then raise exception 'decision already recorded for rfq'; end if;
  if exists (select 1 from public.fin_award_groups where rfq_id = p_rfq) then raise exception 'award group already recorded for rfq'; end if;

  if v_demand_text is null then raise exception 'demand amount missing'; end if;
  v_demand := v_demand_text::numeric;
  if v_demand < 0.01 or v_demand > 1000000000000 or round(v_demand, 2) <> v_demand then raise exception 'invalid demand amount'; end if;

  if (select count(distinct e->>'proposal_id') from jsonb_array_elements(p_lines) e) <> jsonb_array_length(p_lines) then
    raise exception 'duplicate proposal';
  end if;
  select array_agg(x order by x) into v_ids from (select (e->>'proposal_id')::uuid as x from jsonb_array_elements(p_lines) e) s;
  -- Trava as propostas em ordem fixa: envio de nova versão concorrente espera ou é recusado.
  perform 1 from (select id from public.fin_proposals where id = any(v_ids) order by id for update) locked;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    select * into v_proposal from public.fin_proposals
      where id = (v_line->>'proposal_id')::uuid and rfq_id = p_rfq and buyer_organization_id = v_org
        and status in ('submitted', 'revised');
    if v_proposal.id is null then raise exception 'proposal not eligible'; end if;

    v_version := (v_line->>'version')::integer;
    if v_proposal.current_version <> v_version then raise exception 'proposal version changed'; end if;

    select terms, submitted_at into v_terms, v_submitted from public.fin_proposal_versions
      where proposal_id = v_proposal.id and version = v_version;
    if v_terms is null then raise exception 'proposal version not found'; end if;

    -- Aceite explícito da instituição nessa versão. Oferta não é autorização.
    if v_terms->>'accepts_partial_award' is distinct from 'true' then
      raise exception 'partial award not accepted by institution';
    end if;
    v_currency := coalesce(v_terms->>'currency', 'BRL');
    if v_currency <> 'BRL' then raise exception 'award currency mismatch'; end if;

    v_offered := (v_terms->>'offered_amount')::numeric;
    v_min := (v_terms->>'min_award_amount')::numeric;
    v_max := nullif(v_terms->>'max_award_amount', '')::numeric;
    if v_offered is null or v_min is null then raise exception 'institution limits not declared'; end if;
    -- Limites com mais de 2 casas seriam arredondados pela coluna: recusa, não arredonda.
    if round(v_min, 2) <> v_min or round(v_offered, 2) <> v_offered or (v_max is not null and round(v_max, 2) <> v_max) then
      raise exception 'institution limits invalid';
    end if;
    if v_min < 0.01 or v_offered < v_min or (v_max is not null and v_max < v_min) then
      raise exception 'institution limits invalid';
    end if;

    v_amount := (v_line->>'amount')::numeric;
    if v_amount is null or v_amount < 0.01 or v_amount > 1000000000000 or round(v_amount, 2) <> v_amount then
      raise exception 'invalid line amount';
    end if;
    if v_amount < v_min then raise exception 'below institution minimum'; end if;
    if v_amount > v_offered then raise exception 'exceeds offered amount'; end if;
    if v_max is not null and v_amount > v_max then raise exception 'above institution maximum'; end if;

    -- Política que exige aprovação não tem aprovação por grupo nesta etapa: recusa.
    v_eval := public.fin_policy_evaluate(p_rfq, v_proposal.id, '{}'::jsonb);
    if coalesce((v_eval->>'approval_required')::boolean, false) then
      raise exception 'approval required: split award not yet supported by policy';
    end if;

    v_sum := v_sum + v_amount;
    v_rows := v_rows || jsonb_build_array(jsonb_build_object(
      'proposal_id', v_proposal.id, 'version', v_version, 'provider_id', v_proposal.provider_id,
      'amount', v_amount, 'offered', v_offered, 'min', v_min, 'max', v_max,
      'terms', v_terms, 'submitted_at', v_submitted));
  end loop;

  if v_sum <> v_demand then raise exception 'allocation must equal demand'; end if;

  insert into public.fin_award_groups (organization_id, rfq_id, demanded_amount, idempotency_key, request_hash,
      criteria, rationale, decided_by, snapshot)
    values (v_org, p_rfq, v_demand, p_idempotency_key, v_hash, coalesce(p_criteria, '{}'::jsonb), p_rationale,
      auth.uid(), v_rows)
    returning id into v_group;

  insert into public.fin_award_lines (organization_id, group_id, rfq_id, proposal_id, proposal_version, provider_id,
      allocated_amount, offered_amount, min_award_amount, max_award_amount, accepted_partial, terms_snapshot)
    select v_org, v_group, p_rfq, (r->>'proposal_id')::uuid, (r->>'version')::integer, (r->>'provider_id')::uuid,
      (r->>'amount')::numeric, (r->>'offered')::numeric, (r->>'min')::numeric, nullif(r->>'max', '')::numeric,
      true, r->'terms'
    from jsonb_array_elements(v_rows) r;

  update public.fin_rfqs set status = 'decided', updated_at = now() where id = p_rfq;
  insert into public.fin_events (organization_id, entity_type, entity_id, event_type, actor_id, metadata)
    values (v_org, 'rfq', p_rfq, 'award_group_recorded', auth.uid(),
      jsonb_build_object('award_group_id', v_group, 'lines', jsonb_array_length(v_rows), 'total', v_sum));
  return v_group;
end $$;

-- ---------------------------------------------------------- RLS e privilégios
alter table public.fin_award_groups enable row level security;
alter table public.fin_award_lines enable row level security;

drop policy if exists fin_award_group_read on public.fin_award_groups;
create policy fin_award_group_read on public.fin_award_groups for select to authenticated
  using (public.fin_has_role(organization_id));
drop policy if exists fin_award_line_read on public.fin_award_lines;
create policy fin_award_line_read on public.fin_award_lines for select to authenticated
  using (public.fin_has_role(organization_id));

revoke all on public.fin_award_groups, public.fin_award_lines from public, anon, authenticated;
grant select on public.fin_award_groups, public.fin_award_lines to authenticated;

revoke all on function public.fin_award_append_only_guard() from public, anon, authenticated, service_role;
revoke all on function public.fin_award_group_exclusive_guard() from public, anon, authenticated, service_role;
revoke all on function public.fin_decision_award_exclusive_guard() from public, anon, authenticated, service_role;
revoke all on function public.fin_record_split_award(uuid, text, jsonb, jsonb, text) from public, anon;
grant execute on function public.fin_record_split_award(uuid, text, jsonb, jsonb, text) to authenticated, service_role;

-- Catálogo de exportação: inclui os datasets de contratação fracionada.
create or replace function public.fin_governance_export_datasets()
returns table(dataset text, query text) language sql immutable set search_path = '' as $$
  values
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
revoke all on function public.fin_governance_export_datasets() from public,anon,authenticated;

insert into public.fin_settings(key,value) values ('schema_version', 'financial-split-award-1') on conflict(key) do update set value=excluded.value,updated_at=now();

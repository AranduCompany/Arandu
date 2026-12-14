-- Arandu — registro de pagamentos realizados de operações financeiras (ARA-52).
--
-- Até aqui o Arandu só tinha o cronograma declarado (principal), saldos e tarifas observadas. Não havia
-- evidência de juros nem de correção monetária efetivamente pagos. Esta migration registra, por
-- pagamento, os COMPONENTES realizados: principal amortizado, juros, correção monetária, tarifas e encargos.
--
-- Regras:
--   * Append-only. Só a verificação muda (uma vez, de unverified para verified/rejected). Correção de um
--     lançamento é uma reversão (entry_kind = 'reversal'), nunca UPDATE/DELETE.
--   * Componente nulo = "não informado". Nunca vira zero. Pelo menos um componente é obrigatório.
--   * Idempotência: chave determinística por operação, fonte, competência e data; repetição do mesmo fato
--     devolve o mesmo registro e um fato diferente sob a mesma chave é conflito.
--   * Sem dupla contagem com fin_fee_observations: se o pagamento aponta para uma observação de tarifa
--     (fee_observation_id), a tarifa vem da observação e fees_amount precisa ficar nulo.
--   * Pagamento realizado não é obrigação nem projeção: quem concilia com cronograma e projeção é o motor
--     determinístico (lib/finance/realized-payments.mjs), não esta tabela.
--   * Mesmo gate de papel das tarifas: gravar = admin/finance_manager/analyst; verificar = admin/finance_manager
--     e nunca quem gravou (segregação).
begin;

create table if not exists public.fin_facility_payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  legal_entity_id uuid,
  facility_id uuid not null,
  entry_kind text not null default 'payment' check (entry_kind in ('payment','reversal')),
  reverses_payment_id uuid,
  competence date not null check (extract(day from competence) = 1),
  paid_on date not null,
  currency text not null check (currency in ('BRL','USD','EUR','GBP','CHF','JPY','CAD','AUD','CNY','MXN','ARS','CLP','COP','PEN')),
  principal_amount numeric(18,2) check (principal_amount is null or principal_amount >= 0),
  interest_amount numeric(18,2) check (interest_amount is null or interest_amount >= 0),
  monetary_correction_amount numeric(18,2) check (monetary_correction_amount is null or monetary_correction_amount >= 0),
  fees_amount numeric(18,2) check (fees_amount is null or fees_amount >= 0),
  charges_amount numeric(18,2) check (charges_amount is null or charges_amount >= 0),
  schedule_due_on date,
  fee_observation_id uuid,
  source_type text not null check (source_type in ('manual','bank_statement','erp','bank_file','confirmed_document_extraction','other_import')),
  source_reference text not null check (length(trim(source_reference)) between 3 and 200 and source_reference !~ '[<>]'),
  evidence_reference text not null check (length(trim(evidence_reference)) between 3 and 200 and evidence_reference !~ '[<>]'),
  verification_status text not null default 'unverified' check (verification_status in ('unverified','verified','rejected')),
  verified_by uuid references auth.users(id),
  verified_at timestamptz,
  verification_reason text check (verification_reason is null or (length(trim(verification_reason)) between 3 and 1000 and verification_reason !~ '[<>]')),
  recorded_by uuid not null references auth.users(id),
  recorded_at timestamptz not null default now(),
  dedupe_key text not null,
  unique (organization_id, id),
  unique (organization_id, dedupe_key),
  foreign key (organization_id, facility_id) references public.fin_facilities(organization_id, id),
  foreign key (organization_id, reverses_payment_id) references public.fin_facility_payments(organization_id, id),
  foreign key (organization_id, fee_observation_id) references public.fin_fee_observations(organization_id, id),
  foreign key (organization_id, legal_entity_id) references public.fin_legal_entities(organization_id, id),
  check (principal_amount is not null or interest_amount is not null or monetary_correction_amount is not null or fees_amount is not null or charges_amount is not null),
  check ((entry_kind = 'reversal') = (reverses_payment_id is not null)),
  check (fee_observation_id is null or fees_amount is null),
  check ((verification_status = 'unverified') = (verified_by is null and verified_at is null and verification_reason is null)),
  check (competence <= paid_on + 31)
);
create unique index if not exists fin_facility_payments_one_reversal on public.fin_facility_payments(organization_id, reverses_payment_id) where reverses_payment_id is not null;
create index if not exists fin_facility_payments_scope on public.fin_facility_payments(organization_id, legal_entity_id, competence, facility_id);
create index if not exists fin_facility_payments_facility on public.fin_facility_payments(organization_id, facility_id, paid_on desc);

create or replace function public.fin_facility_payment_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (to_jsonb(new) - array['verification_status','verified_by','verified_at','verification_reason'])
      is distinct from (to_jsonb(old) - array['verification_status','verified_by','verified_at','verification_reason'])
     or old.verification_status <> 'unverified' or new.verification_status = 'unverified' then
    raise exception 'immutable record';
  end if;
  return new;
end $$;
revoke all on function public.fin_facility_payment_guard() from public, anon, authenticated;
drop trigger if exists fin_facility_payment_immutable on public.fin_facility_payments;
create trigger fin_facility_payment_immutable before update on public.fin_facility_payments for each row execute function public.fin_facility_payment_guard();
drop trigger if exists fin_facility_payment_delete on public.fin_facility_payments;
create trigger fin_facility_payment_delete before delete on public.fin_facility_payments for each row execute function public.fin_immutable_row();

alter table public.fin_facility_payments enable row level security;
alter table public.fin_facility_payments force row level security;
revoke all on public.fin_facility_payments from public, anon, authenticated;
grant select on public.fin_facility_payments to authenticated;
grant all on public.fin_facility_payments to service_role;
drop policy if exists fin_facility_payment_read on public.fin_facility_payments;
create policy fin_facility_payment_read on public.fin_facility_payments for select to authenticated
  using (public.fin_has_role(organization_id) and public.fin_facility_visible(facility_id)
         and exists (select 1 from public.fin_organizations o where o.id = organization_id and o.kind = 'BUYER'));

-- Gravação: a RPC valida papel, tenant, moeda da operação, datas e componentes; o chamador não escolhe
-- organização nem entidade (vêm da operação).
create or replace function public.fin_record_facility_payment(p_facility uuid, p_input jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare f public.fin_facilities%rowtype; e public.fin_facility_payments%rowtype; x public.fin_facility_payments%rowtype; v_key text; k text;
  v_comp date; v_paid date; v_obs uuid;
begin
  select * into f from public.fin_facilities where id = p_facility for share;
  if f.id is null or auth.uid() is null or not public.fin_entity_allows(f.organization_id, f.legal_entity_id, array['admin','finance_manager','analyst'])
     or not exists (select 1 from public.fin_organizations o where o.id = f.organization_id and o.kind = 'BUYER') then raise exception 'forbidden'; end if;
  if public.fin_governance_org_locked(f.organization_id) then raise exception 'organization offboarding'; end if;
  if p_input is null or jsonb_typeof(p_input) <> 'object' or length(p_input::text) > 4000
     or exists (select 1 from jsonb_object_keys(p_input) kk where kk not in ('competence','paid_on','currency','principal_amount','interest_amount','monetary_correction_amount','fees_amount','charges_amount','schedule_due_on','fee_observation_id','source_type','source_reference','evidence_reference')) then
    raise exception 'invalid payment';
  end if;
  foreach k in array array['principal_amount','interest_amount','monetary_correction_amount','fees_amount','charges_amount'] loop
    if p_input ? k and jsonb_typeof(p_input->k) not in ('number','null') then raise exception 'invalid payment'; end if;
    if jsonb_typeof(p_input->k) = 'number' and ((p_input->>k)::numeric <> round((p_input->>k)::numeric, 2) or (p_input->>k)::numeric < 0) then raise exception 'invalid payment'; end if;
  end loop;
  begin
    v_comp := (p_input->>'competence')::date; v_paid := (p_input->>'paid_on')::date;
    v_obs := nullif(p_input->>'fee_observation_id', '')::uuid;
  exception when others then raise exception 'invalid payment';
  end;
  if v_comp is null or v_paid is null or v_paid > current_date or v_comp > current_date or p_input->>'currency' is distinct from f.currency then raise exception 'invalid payment'; end if;
  if v_obs is not null and not exists (select 1 from public.fin_fee_observations o where o.organization_id = f.organization_id and o.id = v_obs) then raise exception 'invalid payment'; end if;
  if p_input->>'source_type' is null or p_input->>'source_type' not in ('manual','bank_statement','erp','bank_file','confirmed_document_extraction','other_import') then raise exception 'invalid payment'; end if;
  v_key := md5(concat_ws('|', 'payment', f.id::text, p_input->>'source_type', lower(btrim(coalesce(p_input->>'source_reference', ''))), v_comp::text, v_paid::text));
  select * into e from public.fin_facility_payments where organization_id = f.organization_id and dedupe_key = v_key;
  if e.id is not null then
    if e.principal_amount is not distinct from (p_input->>'principal_amount')::numeric and e.interest_amount is not distinct from (p_input->>'interest_amount')::numeric
       and e.monetary_correction_amount is not distinct from (p_input->>'monetary_correction_amount')::numeric and e.fees_amount is not distinct from (p_input->>'fees_amount')::numeric
       and e.charges_amount is not distinct from (p_input->>'charges_amount')::numeric then return e.id; end if;
    raise exception 'payment conflict';
  end if;
  begin
    insert into public.fin_facility_payments(organization_id, legal_entity_id, facility_id, competence, paid_on, currency, principal_amount, interest_amount, monetary_correction_amount,
      fees_amount, charges_amount, schedule_due_on, fee_observation_id, source_type, source_reference, evidence_reference, recorded_by, dedupe_key)
    values (f.organization_id, f.legal_entity_id, f.id, v_comp, v_paid, f.currency, (p_input->>'principal_amount')::numeric, (p_input->>'interest_amount')::numeric,
      (p_input->>'monetary_correction_amount')::numeric, (p_input->>'fees_amount')::numeric, (p_input->>'charges_amount')::numeric, nullif(p_input->>'schedule_due_on', '')::date, v_obs,
      p_input->>'source_type', trim(p_input->>'source_reference'), trim(p_input->>'evidence_reference'), auth.uid(), v_key)
    returning * into x;
  exception when check_violation or not_null_violation or invalid_datetime_format or datetime_field_overflow or invalid_text_representation or foreign_key_violation then raise exception 'invalid payment';
  end;
  insert into public.fin_events(organization_id, entity_type, entity_id, event_type, actor_id, metadata, legal_entity_id)
    values (f.organization_id, 'facility', f.id, 'facility_payment_recorded', auth.uid(), jsonb_build_object('payment_id', x.id, 'competence', v_comp, 'source_type', x.source_type), f.legal_entity_id);
  return x.id;
end $$;
revoke all on function public.fin_record_facility_payment(uuid, jsonb) from public, anon;
grant execute on function public.fin_record_facility_payment(uuid, jsonb) to authenticated;

-- Reversão: um novo lançamento com os mesmos componentes, ligado ao original. Uma por pagamento.
create or replace function public.fin_reverse_facility_payment(p_payment uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare o public.fin_facility_payments%rowtype; r public.fin_facility_payments%rowtype;
begin
  select * into o from public.fin_facility_payments where id = p_payment for update;
  if o.id is null or auth.uid() is null or not public.fin_entity_allows(o.organization_id, o.legal_entity_id, array['admin','finance_manager'])
     or not public.fin_facility_visible(o.facility_id) then raise exception 'forbidden'; end if;
  if public.fin_governance_org_locked(o.organization_id) then raise exception 'organization offboarding'; end if;
  if o.entry_kind <> 'payment' or o.verification_status = 'rejected' then raise exception 'invalid payment'; end if;
  if length(trim(coalesce(p_reason, ''))) not between 3 and 200 or p_reason ~ '[<>]' then raise exception 'invalid payment'; end if;
  select * into r from public.fin_facility_payments where organization_id = o.organization_id and reverses_payment_id = o.id;
  if r.id is not null then return r.id; end if;
  insert into public.fin_facility_payments(organization_id, legal_entity_id, facility_id, entry_kind, reverses_payment_id, competence, paid_on, currency, principal_amount, interest_amount,
    monetary_correction_amount, fees_amount, charges_amount, schedule_due_on, fee_observation_id, source_type, source_reference, evidence_reference, recorded_by, dedupe_key)
  values (o.organization_id, o.legal_entity_id, o.facility_id, 'reversal', o.id, o.competence, least(current_date, greatest(o.paid_on, current_date)), o.currency, o.principal_amount, o.interest_amount,
    o.monetary_correction_amount, o.fees_amount, o.charges_amount, o.schedule_due_on, o.fee_observation_id, 'manual', 'reversal:' || o.id::text, trim(p_reason), auth.uid(), md5('reversal|' || o.id::text))
  returning * into r;
  insert into public.fin_events(organization_id, entity_type, entity_id, event_type, actor_id, metadata, legal_entity_id)
    values (o.organization_id, 'facility', o.facility_id, 'facility_payment_reversed', auth.uid(), jsonb_build_object('payment_id', o.id, 'reversal_id', r.id), o.legal_entity_id);
  return r.id;
end $$;
revoke all on function public.fin_reverse_facility_payment(uuid, text) from public, anon;
grant execute on function public.fin_reverse_facility_payment(uuid, text) to authenticated;

create or replace function public.fin_verify_facility_payment(p_payment uuid, p_input jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare x public.fin_facility_payments%rowtype;
begin
  select * into x from public.fin_facility_payments where id = p_payment for update;
  if x.id is null or auth.uid() is null or not public.fin_entity_allows(x.organization_id, x.legal_entity_id, array['admin','finance_manager'])
     or not public.fin_facility_visible(x.facility_id) then raise exception 'forbidden'; end if;
  if public.fin_governance_org_locked(x.organization_id) then raise exception 'organization offboarding'; end if;
  if x.entry_kind <> 'payment' then raise exception 'invalid payment verification'; end if;
  if x.recorded_by = auth.uid() then raise exception 'segregation of duties'; end if;
  if x.verification_status <> 'unverified' then raise exception 'payment already verified'; end if;
  if p_input->>'status' is null or p_input->>'status' not in ('verified','rejected') or length(trim(coalesce(p_input->>'reason', ''))) not between 3 and 1000 or p_input->>'reason' ~ '[<>]' then raise exception 'invalid payment verification'; end if;
  update public.fin_facility_payments set verification_status = p_input->>'status', verified_by = auth.uid(), verified_at = now(), verification_reason = trim(p_input->>'reason') where id = x.id;
  insert into public.fin_events(organization_id, entity_type, entity_id, event_type, actor_id, metadata, legal_entity_id)
    values (x.organization_id, 'facility', x.facility_id, 'facility_payment_verified', auth.uid(), jsonb_build_object('payment_id', x.id, 'status', p_input->>'status'), x.legal_entity_id);
  return x.id;
end $$;
revoke all on function public.fin_verify_facility_payment(uuid, jsonb) from public, anon;
grant execute on function public.fin_verify_facility_payment(uuid, jsonb) to authenticated;

-- Exportação de dados por organização (governança): inclui os pagamentos.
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
    ('facility_payments', 'select * from public.fin_facility_payments where organization_id = $1');
$$;
revoke all on function public.fin_governance_export_datasets() from public, anon, authenticated;

insert into public.fin_settings(key, value)
values ('schema_version', 'financial-facility-payments-1')
on conflict (key) do update set value = excluded.value, updated_at = now();

commit;

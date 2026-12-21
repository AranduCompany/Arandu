-- Canário de isolamento entre tenants, somente leitura, para o banco do piloto
-- (ou um restore dele). Para CADA membro real de fin_members, e para uma conta
-- externa sintética, assume o papel `authenticated` com o `sub` da pessoa e
-- confere que o RLS só devolve linhas das organizações dela (ou de RFQs para as
-- quais a organização provedora dela aceitou convite). Qualquer linha fora
-- disso é vazamento e aborta com erro. Tudo roda numa transação desfeita no
-- fim: nada é gravado. A saída tem só contagens — nenhum e-mail, nome ou termo.
--
--   psql "$PILOT_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f ops/sql/pilot-isolation-canary.sql
begin;
do $$ begin
 if (select value from public.fin_settings where key='schema_version') in ('financial-operating-context-1','financial-contract-email-links-1','financial-arandu-10-1','financial-invite-integrity-1','financial-demo-pool-integrity-1')
 and (to_regclass('public.fin_portfolio_facility_context') is null or to_regclass('public.fin_portfolio_guarantee_context') is null or to_regclass('public.fin_contract_document_evidence') is null) then
  raise exception 'CANÁRIO: schema e projeções operacionais divergentes';
 end if;
end $$;
create temporary table canary_expected on commit drop as
  select m.user_id,
         array_agg(distinct m.organization_id) as orgs,
         coalesce((select array_agg(distinct i.rfq_id) from public.fin_rfq_invites i
                    where i.status = 'accepted' and i.provider_organization_id in
                      (select organization_id from public.fin_members x where x.user_id = m.user_id)), '{}') as invited_rfqs
    from public.fin_members m group by m.user_id
  union all
  select '00000000-0000-4000-8000-00000000c0de'::uuid, '{}'::uuid[], '{}'::uuid[];
grant select on canary_expected to authenticated;

-- Fatiamento opcional por pessoa (paralelismo entre processos, mesma verificação).
-- Sem GUC definido: shard_count = 1 e shard_index = 0, ou seja, todas as pessoas.
-- Fail-closed: índice fora do intervalo nunca passa em silêncio.
do $$ begin
 if coalesce(nullif(current_setting('canary.shard_count', true), ''), '1')::int < 1
    or coalesce(nullif(current_setting('canary.shard_index', true), ''), '0')::int
       not between 0 and coalesce(nullif(current_setting('canary.shard_count', true), ''), '1')::int - 1 then
  raise exception 'CANÁRIO: fatia inválida (índice fora de shard_count)';
 end if;
end $$;

do $$
declare
  p record; v_leaks text := ''; v_count bigint; v_people integer := 0; v_checks integer := 0;
  v_tbl text; v_rule text; v_schema text; v_passport boolean; v_multi boolean; v_contracts boolean; v_lab_order integer; v_award_order integer; v_schemas text[]; v_order integer; r record;
begin
  select value into v_schema from public.fin_settings where key='schema_version';
  -- Marcadores suportados, em ordem de aplicação: cada tabela nova é exigida a
  -- partir do marcador que a cria.
  v_schemas := array['financial-surface-hardening-1','financial-approval-handoff-1','financial-passport-1',
                                   'financial-multi-entity-1','financial-contracts-v2-1',
                                   'financial-relationships-portfolio-1','financial-passport-entities-1','financial-graph-1','financial-policy-engine-1','financial-public-api-1',
                                   'financial-sso-1','financial-operational-resilience-1','financial-data-governance-1','financial-legacy-art-decommission-1','financial-p0-closure-1','financial-value-realization-1','financial-fee-intelligence-1','financial-opportunity-engine-1','financial-document-intelligence-1','financial-provider-qualification-1','financial-implementation-1','financial-covenants-1','financial-provider-performance-1','financial-spend-intelligence-1','financial-opportunity-discriminator-1','financial-demo-workspaces-1','financial-demo-pool-1', 'financial-security-closure-1', 'financial-request-receipts-1', 'financial-followup-hardening-1', 'financial-contract-onboarding-1', 'financial-renewal-cycles-1', 'financial-decision-integrity-1', 'financial-session-revocation-1', 'financial-document-upload-authorization-1', 'financial-implementation-task-labels-1', 'financial-task-accountability-1', 'financial-enterprise-integrity-1', 'financial-decision-authorization-1', 'financial-external-proposals-1', 'financial-relationship-continuity-1', 'financial-external-decision-1', 'financial-contract-import-integrity-1', 'financial-provider-intent-integrity-1','financial-negotiation-continuity-1','financial-institutional-decline-1','financial-crm-1','financial-platform-intelligence-1','financial-fee-ingestion-1','financial-crm-view-roundtrip-1','financial-operating-context-1','financial-contract-email-links-1','financial-arandu-10-1','financial-invite-integrity-1','financial-demo-pool-integrity-1', 'financial-split-award-1','financial-negotiation-rounds-1','financial-negotiation-rounds-list-1','financial-negotiation-sod-1','financial-negotiation-corporate-decision-1','financial-lab-scenarios-1','financial-split-award-approval-1','financial-award-group-contracts-1','financial-di-captures-1','financial-economic-missions-1','financial-di-monitor-1','financial-economic-mission-engine-1','financial-facility-payments-1','financial-sgs-ipca-1','financial-economic-investigations-1','financial-economic-investigation-origins-1','financial-mission-followups-1', 'financial-divergence-missions-1', 'financial-economic-notifications-1'];
  v_order := array_position(v_schemas, v_schema);
  v_lab_order := array_position(v_schemas, 'financial-lab-scenarios-1');
  v_award_order := array_position(v_schemas, 'financial-split-award-approval-1');
  if v_order is null then
    raise exception 'CANÁRIO: schema não suportado';
  end if;
  if (to_regclass('public.fin_job_leases') is not null) <> (v_order >= 12) then raise exception 'CANÁRIO: schema e job leases divergentes'; end if;
  if (to_regclass('public.fin_legal_holds') is not null) <> (v_order >= 13) then raise exception 'CANÁRIO: schema_version e tabelas de Data Governance divergentes'; end if;
  if (to_regprocedure('public.fin_governance_export_part_range(uuid,text,integer,integer)') is not null) <> (v_order >= 15) then raise exception 'CANÁRIO: schema_version e P0 closure divergentes'; end if;
  if v_order >= 14 and (to_regclass('public.artworks') is not null or to_regclass('public.profiles') is not null) then raise exception 'CANÁRIO: objetos da vertical de arte presentes depois da aposentadoria'; end if;
  if (to_regclass('public.fin_value_records') is not null) <> (v_order >= 16) or (to_regclass('public.fin_value_methodologies') is not null) <> (v_order >= 16) or (to_regclass('public.fin_value_observations') is not null) <> (v_order >= 16) then raise exception 'CANÁRIO: schema e value realization divergentes'; end if;
  if (to_regclass('public.fin_fee_schedules') is not null) <> (v_order >= 17) or (to_regclass('public.fin_fee_observations') is not null) <> (v_order >= 17) or (to_regclass('public.fin_fee_variances') is not null) <> (v_order >= 17) then raise exception 'CANÁRIO: schema e fee intelligence divergentes'; end if;
  if (to_regclass('public.fin_opportunities') is not null) <> (v_order >= 18) or (to_regclass('public.fin_opportunity_rules') is not null) <> (v_order >= 18) then raise exception 'CANÁRIO: schema e opportunity engine divergentes'; end if;
  if (to_regclass('public.fin_extraction_facts') is not null) <> (v_order >= 19) or (to_regclass('public.fin_document_extractions') is not null) <> (v_order >= 19) then raise exception 'CANÁRIO: schema e document intelligence divergentes'; end if;
  if (to_regclass('public.fin_spend_records') is not null) <> (v_order >= 24) then raise exception 'CANÁRIO: schema e spend divergentes';end if;
  if v_order >= 25 and not exists(select 1 from pg_constraint where conname = 'fin_opportunities_discriminator_check' and pg_get_constraintdef(oid) like '%0-9a-f%') then raise exception 'CANÁRIO: schema e discriminador de oportunidades divergentes'; end if;
  if (to_regclass('public.fin_provider_performance_periods') is not null) <> (v_order >= 23) then raise exception 'CANÁRIO: schema e performance divergentes'; end if;
  if (to_regclass('public.fin_obligations') is not null) <> (v_order >= 22) then raise exception 'CANÁRIO: schema e covenants divergentes'; end if;
  if (to_regclass('public.fin_implementation_plans') is not null) <> (v_order >= 21) then raise exception 'CANÁRIO: schema e implementation divergentes'; end if;
  if (to_regclass('public.fin_qualification_requirements') is not null) <> (v_order >= 20) then raise exception 'CANÁRIO: schema e provider qualification divergentes'; end if;
  if v_schema in ('financial-crm-1','financial-platform-intelligence-1','financial-fee-ingestion-1','financial-crm-view-roundtrip-1','financial-operating-context-1','financial-contract-email-links-1','financial-arandu-10-1','financial-invite-integrity-1','financial-demo-pool-integrity-1') and (to_regclass('public.fin_crm_activities') is null or to_regclass('public.fin_crm_processes') is null) then raise exception 'CANÁRIO: schema e CRM divergentes'; end if;
  -- Exige ambas as tabelas após a migration e sua ausência após rollback.
  foreach v_tbl in array array['fin_lab_scenarios', 'fin_lab_scenario_versions'] loop
    if (to_regclass('public.' || v_tbl) is not null) <> (v_order >= v_lab_order) then
      raise exception 'CANÁRIO: schema_version e tabela % divergentes', v_tbl;
    end if;
    if v_order >= v_lab_order and not exists (
      select 1 from pg_class
      where oid = to_regclass('public.' || v_tbl) and relkind = 'r' and relrowsecurity
    ) then
      raise exception 'CANÁRIO: RLS obrigatório em %', v_tbl;
    end if;
  end loop;
  foreach v_tbl in array array['fin_award_approval_requests', 'fin_award_approval_steps'] loop
    if (to_regclass('public.' || v_tbl) is not null) <> (v_order >= v_award_order) then
      raise exception 'CANÁRIO: schema_version e tabela % divergentes', v_tbl;
    end if;
    if v_order >= v_award_order and not exists (
      select 1 from pg_class
      where oid = to_regclass('public.' || v_tbl) and relkind = 'r' and relrowsecurity
    ) then
      raise exception 'CANÁRIO: RLS obrigatório em %', v_tbl;
    end if;
  end loop;
  v_passport := v_order >= 3;
  v_multi := v_order >= 4;
  v_contracts := v_order >= 5;
  if (to_regclass('public.fin_facilities') is not null) <> (v_order >= 6) then
    raise exception 'CANÁRIO: schema_version e tabelas de financial-relationships-portfolio-1 divergentes';
  end if;
  if (to_regclass('public.fin_policy_versions') is not null) <> (v_order >= 9) then
    raise exception 'CANÁRIO: schema_version e tabelas do Policy Engine v2 divergentes';
  end if;
  if (to_regclass('public.fin_service_accounts') is not null) <> (v_order >= 10) then
    raise exception 'CANÁRIO: schema_version e tabelas da Public API divergentes';
  end if;
  if (to_regclass('public.fin_sso_connections') is not null) <> (v_order >= 11) then
    raise exception 'CANÁRIO: schema_version e tabelas do Enterprise SSO divergentes';
  end if;
  if (to_regclass('public.fin_contract_versions') is not null) <> v_contracts then
    raise exception 'CANÁRIO: schema_version e tabelas do Contract Center divergentes';
  end if;
  if (to_regclass('public.fin_legal_entities') is not null) <> v_multi then
    raise exception 'CANÁRIO: schema_version e tabelas multi-entity divergentes';
  end if;
  if (to_regclass('public.fin_company_profile_history') is not null) <> v_passport
     or (to_regclass('public.fin_rfq_profile_snapshots') is not null) <> v_passport then
    raise exception 'CANÁRIO: schema_version e tabelas Passport divergentes';
  end if;
  for p in select ce.* from canary_expected ce
            where (hashtext(ce.user_id::text) & 2147483647) % coalesce(nullif(current_setting('canary.shard_count', true), ''), '1')::int
                  = coalesce(nullif(current_setting('canary.shard_index', true), ''), '0')::int loop
    v_people := v_people + 1;
    perform set_config('request.jwt.claim.sub', p.user_id::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', p.user_id, 'role', 'authenticated', 'aal', 'aal1')::text, true);
    execute 'set local role authenticated';
    for v_tbl, v_rule in select * from (values
      ('fin_organizations',      'not (id = any($1))'),
      ('fin_members',            'not (organization_id = any($1))'),
      ('fin_events',             'not (organization_id = any($1))'),
      ('fin_decisions',          'not (organization_id = any($1))'),
      ('fin_contracts',          'not (organization_id = any($1))'),
      ('fin_tasks',              'not (organization_id = any($1))'),
      ('fin_approval_requests',  'not (organization_id = any($1))'),
      ('fin_providers',          'not (organization_id = any($1))'),
      ('fin_company_profiles',   'not (organization_id = any($1))'),
      ('fin_company_profile_history', 'not (organization_id = any($1))'),
      ('fin_rfq_profile_snapshots', 'not (organization_id = any($1))'),
      ('fin_renewal_milestones', 'not (organization_id = any($1))'),
      ('fin_rfq_revisions',      'not (organization_id = any($1) or rfq_id = any($2))'),
      ('fin_rfqs',               'not (organization_id = any($1) or id = any($2))'),
      ('fin_proposals',          'not (buyer_organization_id = any($1) or provider_organization_id = any($1))'),
      ('fin_rfq_invites',        'not (buyer_organization_id = any($1) or provider_organization_id = any($1))'),
      ('fin_proposal_drafts',    'not (provider_organization_id = any($1))'),
      ('fin_notifications',      'user_id <> $3'),
      ('fin_legal_entities',     'not (organization_id = any($1))'),
      ('fin_contract_versions',  'not (organization_id = any($1))'),
      ('fin_contract_amendments', 'not (organization_id = any($1))'),
      ('fin_contract_milestones', 'not (organization_id = any($1))'),
      ('fin_member_entity_grants', 'not (organization_id = any($1))'),
      ('fin_facilities', 'not (organization_id = any($1))'),
      ('fin_facility_balances', 'not (organization_id = any($1))'),
      ('fin_guarantees', 'not (organization_id = any($1))'),
      ('fin_provider_issues', 'not (organization_id = any($1))'),
      ('fin_provider_relationships', 'not (organization_id = any($1))'),
      ('fin_provider_reviews', 'not (organization_id = any($1))'),
      ('fin_provider_contacts', 'not (organization_id = any($1))'),
      ('fin_policies', 'not (organization_id = any($1))'),
      ('fin_policy_versions', 'not (organization_id = any($1))'),
      ('fin_policy_flags', 'not (organization_id = any($1))'),
      ('fin_approval_stages', 'not (organization_id = any($1))'),
      ('fin_policy_exceptions', 'not (organization_id = any($1))'),
      ('fin_approval_delegations', 'not (organization_id = any($1))'),
      ('fin_service_accounts', 'not (organization_id = any($1))'),
      ('fin_service_account_entities', 'not (organization_id = any($1))'),
      ('fin_api_credentials', 'not (organization_id = any($1))'),
      ('fin_webhook_endpoints', 'not (organization_id = any($1))'),
      ('fin_webhook_deliveries', 'not (organization_id = any($1))'),
      ('fin_sso_connections', 'not (organization_id = any($1))'),
      ('fin_sso_domains', 'not (organization_id = any($1))'),
      ('fin_sso_events', 'not (organization_id = any($1))'),
      ('fin_retention_policies', 'not (organization_id = any($1))'),
      ('fin_legal_holds', 'not (organization_id = any($1))'),
      ('fin_data_exports', 'not (organization_id = any($1))'),
      ('fin_offboarding_requests', 'not (organization_id = any($1))'),
      ('fin_value_records', 'not (organization_id = any($1))'),
      ('fin_value_methodologies', 'not (organization_id = any($1))'),
      ('fin_value_observations', 'not (organization_id = any($1))'),
      ('fin_fee_schedules', 'not (organization_id = any($1))'),
      ('fin_fee_schedule_versions', 'not (organization_id = any($1))'),
      ('fin_fee_observations', 'not (organization_id = any($1))'),
      ('fin_fee_variances', 'not (organization_id = any($1))'),
      ('fin_fee_reviews', 'not (organization_id = any($1))'),
      ('fin_opportunity_rules', 'not (organization_id = any($1))'),
      ('fin_opportunities', 'not (organization_id = any($1))'),
      ('fin_opportunity_events', 'not (organization_id = any($1))'),
      ('fin_document_extractions', 'not (organization_id = any($1))'),
      ('fin_extraction_facts', 'not (organization_id = any($1))'),
      ('fin_extraction_reviews', 'not (organization_id = any($1))'),
      ('fin_qualification_requirements', 'not (organization_id = any($1))'),
      ('fin_provider_qualifications', 'not (organization_id = any($1))'),
      ('fin_qualification_evidence', 'not (organization_id = any($1))'),
      ('fin_qualification_exceptions', 'not (organization_id = any($1))'),
      ('fin_qualification_events', 'not (organization_id = any($1))'),
      ('fin_spend_records','not (organization_id = any($1))'),
      ('fin_spend_reconciliations','not (organization_id = any($1))'),
      ('fin_provider_performance_dimensions', 'not (organization_id = any($1))'),
      ('fin_provider_performance_periods', 'not (organization_id = any($1))'),
      ('fin_provider_performance_targets', 'not (organization_id = any($1))'),
      ('fin_provider_performance_observations', 'not (organization_id = any($1))'),
      ('fin_provider_performance_reviews', 'not (organization_id = any($1))'),
      ('fin_obligations', 'not (organization_id = any($1))'),
      ('fin_covenants', 'not (organization_id = any($1))'),
      ('fin_obligation_periods', 'not (organization_id = any($1))'),
      ('fin_covenant_measurements', 'not (organization_id = any($1))'),
      ('fin_obligation_evidence', 'not (organization_id = any($1))'),
      ('fin_obligation_reviews', 'not (organization_id = any($1))'),
      ('fin_covenant_waivers', 'not (organization_id = any($1))'),
      ('fin_implementation_plans', 'not (organization_id = any($1))'),
      ('fin_implementation_milestones', 'not (organization_id = any($1))'),
      ('fin_implementation_dependencies', 'not (organization_id = any($1))'),
      ('fin_implementation_issues', 'not (organization_id = any($1))'),
      ('fin_implementation_acceptances', 'not (organization_id = any($1))'),

      ('fin_lab_scenarios', 'not (organization_id = any($1))'),
      ('fin_lab_scenario_versions', 'not (organization_id = any($1))'),
      ('fin_decision_scenarios', 'not (organization_id = any($1))'),
      ('fin_renewal_operations', 'not (organization_id = any($1))'),
      ('fin_crm_activities', 'not (organization_id = any($1))'),
      ('fin_crm_processes', 'not (organization_id = any($1))'),
      ('fin_governance_log', 'not (organization_id = any($1))'),
      ('fin_private_documents',  'not (organization_id = any($1) or buyer_organization_id = any($1) or (visibility = ''shared'' and rfq_id = any($2)))'),
      ('fin_award_approval_requests', 'not (organization_id = any($1))'),
      ('fin_award_approval_steps', 'not exists (select 1 from public.fin_award_approval_requests r where r.id = request_id and r.organization_id = any($1))')
    ) t(tbl, rule) loop
      if v_tbl in ('fin_decision_scenarios','fin_renewal_operations','fin_crm_activities','fin_crm_processes') and to_regclass('public.'||v_tbl) is null then continue; end if;
      -- Before Passport, these two tables must be absent (checked above).
      -- From financial-passport-1 on every check is mandatory, including both.
      if v_order < v_lab_order and v_tbl in ('fin_lab_scenarios','fin_lab_scenario_versions') then continue; end if;
      if not v_passport and v_tbl in ('fin_company_profile_history','fin_rfq_profile_snapshots') then continue; end if;
      if not v_multi and v_tbl in ('fin_legal_entities','fin_member_entity_grants') then continue; end if;
      if v_order < 6 and v_tbl in ('fin_facilities','fin_facility_balances','fin_guarantees','fin_provider_issues','fin_provider_relationships','fin_provider_reviews','fin_provider_contacts') then continue; end if;
      if not v_contracts and v_tbl in ('fin_contract_versions','fin_contract_amendments','fin_contract_milestones') then continue; end if;
      if v_order < 9 and v_tbl in ('fin_policies','fin_policy_versions','fin_policy_flags','fin_approval_stages','fin_policy_exceptions','fin_approval_delegations') then continue; end if;
      if v_order < 10 and v_tbl in ('fin_service_accounts','fin_service_account_entities','fin_api_credentials','fin_webhook_endpoints','fin_webhook_deliveries') then continue; end if;
      if v_order < 11 and v_tbl in ('fin_sso_connections','fin_sso_domains','fin_sso_events') then continue; end if;
      if v_order < 13 and v_tbl in ('fin_retention_policies','fin_legal_holds','fin_data_exports','fin_offboarding_requests','fin_governance_log') then continue; end if;
      if v_order < 16 and v_tbl in ('fin_value_records','fin_value_methodologies','fin_value_observations') then continue; end if;
      if v_order < 17 and v_tbl in ('fin_fee_schedules','fin_fee_schedule_versions','fin_fee_observations','fin_fee_variances','fin_fee_reviews') then continue; end if;
      if v_order < 18 and v_tbl in ('fin_opportunity_rules','fin_opportunities','fin_opportunity_events') then continue; end if;
      if v_order < 19 and v_tbl in ('fin_document_extractions','fin_extraction_facts','fin_extraction_reviews') then continue; end if;
      if v_order < 24 and v_tbl in ('fin_spend_records','fin_spend_reconciliations') then continue;end if;
      if v_order < 23 and v_tbl like 'fin_provider_performance_%' then continue; end if;
      if v_order < 22 and v_tbl in ('fin_obligations','fin_covenants','fin_obligation_periods','fin_covenant_measurements','fin_obligation_evidence','fin_obligation_reviews','fin_covenant_waivers') then continue; end if;
      if v_order < 21 and v_tbl like 'fin_implementation_%' then continue; end if;
      if v_order < 20 and v_tbl in ('fin_qualification_requirements','fin_provider_qualifications','fin_qualification_evidence','fin_qualification_exceptions','fin_qualification_events') then continue; end if;
      if v_order < v_award_order and v_tbl in ('fin_award_approval_requests', 'fin_award_approval_steps') then continue; end if;
      execute format('select count(*) from public.%I where %s', v_tbl, v_rule) into v_count using p.orgs, p.invited_rfqs, p.user_id;
      v_checks := v_checks + 1;
      if v_count > 0 then v_leaks := v_leaks || format('pessoa#%s:%s=%s; ', v_people, v_tbl, v_count); end if;
    end loop;
    -- Tabelas que nenhuma conta cliente pode ler.
    foreach v_tbl in array array['fin_pilot_allowlist','fin_settings','fin_platform_operators','fin_invite_acceptance_denials',
                                 'fin_job_runs','fin_ops_access_log','fin_member_invitations']
                           || case when v_order >= 10 then array['fin_api_idempotency','fin_webhook_events'] else '{}'::text[] end
                           || case when v_order >= 13 then array['fin_data_export_parts','fin_offboarding_member_archive'] else '{}'::text[] end loop
      begin
        execute format('select count(*) from public.%I', v_tbl) into v_count;
        v_checks := v_checks + 1;
        if v_count > 0 then v_leaks := v_leaks || format('pessoa#%s:%s=%s; ', v_people, v_tbl, v_count); end if;
      exception when insufficient_privilege then v_checks := v_checks + 1;
      end;
    end loop;
    execute 'reset role';
  end loop;
  -- Multi-entity: membro com escopo restrito só lê, na organização em que é
  -- restrito, RFQs/contratos/eventos/tarefas das entidades concedidas (ou das
  -- unidades abaixo delas). Linhas sem entidade são de nível de grupo.
  if v_multi then
    for r in select m.user_id, m.organization_id,
                    coalesce((select array_agg(e.id) from public.fin_member_entity_grants g
                               join public.fin_legal_entities e on e.organization_id = g.organization_id and (e.id = g.entity_id or e.parent_id = g.entity_id)
                              where g.organization_id = m.organization_id and g.user_id = m.user_id), '{}') as entities
               from public.fin_members m
              where m.entity_scope = 'entities'
                and (hashtext(m.user_id::text) & 2147483647) % coalesce(nullif(current_setting('canary.shard_count', true), ''), '1')::int
                    = coalesce(nullif(current_setting('canary.shard_index', true), ''), '0')::int loop
      v_people := v_people + 1;
      perform set_config('request.jwt.claim.sub', r.user_id::text, true);
      perform set_config('request.jwt.claims', json_build_object('sub', r.user_id, 'role', 'authenticated', 'aal', 'aal1')::text, true);
      execute 'set local role authenticated';
      foreach v_tbl in array array['fin_rfqs','fin_contracts','fin_events','fin_legal_entities']
          || case when v_order >= 6 then array['fin_facilities','fin_guarantees','fin_provider_relationships'] else '{}'::text[] end
          || case when v_order >= 16 then array['fin_value_records'] else '{}'::text[] end
          || case when v_order >= 17 then array['fin_fee_schedules','fin_fee_observations','fin_fee_variances'] else '{}'::text[] end
          || case when v_order >= 18 then array['fin_opportunities'] else '{}'::text[] end
          || case when to_regclass('public.fin_renewal_operations') is not null then array['fin_renewal_operations'] else '{}'::text[] end
          || case when to_regclass('public.fin_crm_activities') is not null then array['fin_crm_activities','fin_crm_processes'] else '{}'::text[] end loop
        execute format('select count(*) from public.%I where organization_id = $1 and not (coalesce(%s, ''00000000-0000-0000-0000-000000000000''::uuid) = any($2))',
                       v_tbl, case when v_tbl = 'fin_legal_entities' then 'id' else 'legal_entity_id' end)
          into v_count using r.organization_id, r.entities;
        v_checks := v_checks + 1;
        if v_count > 0 then v_leaks := v_leaks || format('restrito#%s:%s=%s; ', v_people, v_tbl, v_count); end if;
      end loop;
      select count(*) into v_count from public.fin_tasks t where t.organization_id = r.organization_id
        and not (coalesce(t.legal_entity_id, '00000000-0000-0000-0000-000000000000'::uuid) = any(r.entities))
        and not (t.related_type is null and t.created_by = r.user_id);
      v_checks := v_checks + 1;
      if v_count > 0 then v_leaks := v_leaks || format('restrito#%s:fin_tasks=%s; ', v_people, v_count); end if;
      if v_order >= v_lab_order then
        foreach v_tbl in array array['fin_lab_scenarios', 'fin_lab_scenario_versions'] loop
          execute format('select count(*) from public.%I where organization_id = $1', v_tbl)
            into v_count using r.organization_id;
          v_checks := v_checks + 1;
          if v_count > 0 then v_leaks := v_leaks || format('restrito#%s:%s=%s; ', v_people, v_tbl, v_count); end if;
        end loop;
      end if;
      -- Policy de entidade só para quem alcança a entidade; a do grupo é de todos.
      if v_order >= 9 then
        select count(*) into v_count from public.fin_policies q where q.organization_id = r.organization_id
          and q.legal_entity_id is not null and not (q.legal_entity_id = any(r.entities));
        v_checks := v_checks + 1;
        if v_count > 0 then v_leaks := v_leaks || format('restrito#%s:fin_policies=%s; ', v_people, v_count); end if;
      end if;
      execute 'reset role';
    end loop;
  end if;
  if v_leaks <> '' then raise exception 'CANÁRIO: vazamento entre tenants: %', v_leaks; end if;
  raise notice 'CANÁRIO OK: schema %, % pessoas (inclui 1 externa sintética), % verificações, 0 vazamentos', v_schema, v_people, v_checks;
end $$;
rollback;

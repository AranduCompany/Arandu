-- Motor de missões econômicas (Frente A): evento material do monitor DI → proposta persistente
-- para decisão humana. Tudo dentro de uma transação revertida. Cobre: material → exatamente uma
-- missão; abaixo da materialidade → nenhuma; duplicidade e recuperação; revisão posterior não altera
-- plano aprovado; adiamento durante execução; política alterada, desativada ou revogada; evidência
-- incompatível; identidade operacional; nenhuma autoaprovação; isolamento; aprovação humana real →
-- tarefa interna → verificação → reconciliação.
begin;

create function pg_temp.capture(p_day text) returns text language plpgsql as $$
declare h text := encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex');
begin
  insert into public.fin_di_captures(requested_from, requested_through, collected_at, origin_url, rows, content_hash)
  values (p_day::date, p_day::date, clock_timestamp(), 'synthetic',
          jsonb_build_array(jsonb_build_object('data', to_char(p_day::date, 'DD/MM/YYYY'), 'valor', '0.05')), h);
  return h;
end $$;

create function pg_temp.prev(p_hash text) returns text language sql as $$
  select p.content_hash from public.fin_di_captures p, public.fin_di_captures c
   where c.content_hash = p_hash and p.series_id = 12 and p.collected_at < c.collected_at
   order by p.collected_at desc, p.content_hash limit 1;
$$;

create function pg_temp.evidence(p_hash text, p_facility uuid, p_contract uuid, p_delta bigint) returns jsonb language sql as $$
  select jsonb_build_object('status', case when abs(p_delta) >= 500 then 'material' else 'assessed' end,
    'method', 'di-monitor-v1', 'collected_at', c.collected_at,
    'before', jsonb_build_object('hash', pg_temp.prev(p_hash), 'annual_pct', '10.40'),
    'after', jsonb_build_object('hash', p_hash, 'annual_pct', '11.15'),
    'revisions', '[]'::jsonb, 'new_observations', '[{"date":"2026-01-02"}]'::jsonb, 'gaps', '[]'::jsonb,
    'methodologies', '["di-monitor-v1"]'::jsonb, 'limitations', '["CDI constante no horizonte"]'::jsonb,
    'exposures', jsonb_build_array(jsonb_build_object('facility_id', p_facility, 'contract_id', p_contract, 'contract_version', '1',
      'name', 'Giro', 'outstanding', '100000.00', 'horizon_months', 12, 'delta_cents', p_delta::text, 'material', abs(p_delta) >= 500)))
  from public.fin_di_captures c where c.content_hash = p_hash;
$$;

-- Intake como o servidor: sem usuário, com lease do job economic_missions.
create function pg_temp.intake() returns jsonb language plpgsql as $$
declare l jsonb; r jsonb;
begin
  perform set_config('request.jwt.claim.sub', '', true);
  l := public.fin_job_begin('economic_missions', 'engine-test', clock_timestamp(), 90);
  if l is null then
    select jsonb_build_object('run_id', run_id, 'lease_token', lease_token) into l from public.fin_job_leases where job = 'economic_missions';
  end if;
  r := public.fin_economic_mission_intake_next((l->>'run_id')::uuid, (l->>'lease_token')::uuid);
  return r;
end $$;

create function pg_temp.record(p_policy uuid, p_hash text, p_evidence jsonb) returns boolean language plpgsql as $$
declare l jsonb;
begin
  perform set_config('request.jwt.claim.sub', '', true);
  l := public.fin_job_begin('sgs_12', 'engine-test', clock_timestamp(), 90);
  if l is null then
    select jsonb_build_object('run_id', run_id, 'lease_token', lease_token) into l from public.fin_job_leases where job = 'sgs_12';
  end if;
  return public.fin_di_monitor_record((l->>'run_id')::uuid, (l->>'lease_token')::uuid, p_policy, p_hash, p_evidence);
end $$;

create function pg_temp.as_user(p uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub', p::text, true) $$;

do $$
declare
  admin uuid := gen_random_uuid(); fm uuid := gen_random_uuid(); viewer uuid := gen_random_uuid(); other uuid := gen_random_uuid();
  org uuid := gen_random_uuid(); entity uuid := gen_random_uuid(); provider uuid := gen_random_uuid();
  contract uuid := gen_random_uuid(); facility uuid := gen_random_uuid();
  org_b uuid := gen_random_uuid(); entity_b uuid := gen_random_uuid(); provider_b uuid := gen_random_uuid();
  contract_b uuid := gen_random_uuid(); facility_b uuid := gen_random_uuid(); admin_b uuid := gen_random_uuid();
  policy uuid; policy_b uuid; policy2 uuid; authz uuid; authz2 uuid; c_old text; c_irr text; c6 text; c0 text; c1 text; c2 text; c3 text; c4 text; c5 text; cb text;
  r jsonb; m public.fin_economic_missions; m1 public.fin_economic_missions; m2 public.fin_economic_missions;
  approved_hash text; claim jsonb; n int; ev uuid;
begin
  -- 0. Superfície: só o servidor processa; o cliente lê, nunca escreve.
  if has_function_privilege('authenticated', 'public.fin_economic_mission_intake_next(uuid,uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.fin_economic_mission_intake_next(uuid,uuid)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.fin_economic_mission_intake_next(uuid,uuid)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.fin_economic_mission_policy_context(public.fin_economic_missions)', 'EXECUTE')
     or has_function_privilege('service_role', 'public.fin_economic_mission_job_lease(uuid,uuid)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.fin_job_begin(text,text,timestamptz,integer)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.fin_job_begin(text,text,timestamptz,integer)', 'EXECUTE')
     or has_table_privilege('authenticated', 'public.fin_economic_mission_intake', 'INSERT')
     or has_table_privilege('authenticated', 'public.fin_economic_mission_intake', 'UPDATE')
     or has_table_privilege('service_role', 'public.fin_economic_mission_intake', 'INSERT')
  then raise exception 'engine surface exposed'; end if;

  insert into auth.users(id, email) values (admin, admin || '@example.invalid'), (fm, fm || '@example.invalid'),
    (viewer, viewer || '@example.invalid'), (other, other || '@example.invalid'), (admin_b, admin_b || '@example.invalid');
  insert into public.fin_organizations(id, legal_name, kind, created_by) values (org, 'Motor teste', 'BUYER', admin), (org_b, 'Outro grupo', 'BUYER', admin_b);
  insert into public.fin_legal_entities(id, organization_id, legal_name, created_by) values (entity, org, 'Unidade', admin), (entity_b, org_b, 'Unidade B', admin_b);
  insert into public.fin_members(organization_id, user_id, role) values (org, admin, 'admin'), (org, fm, 'finance_manager'),
    (org, viewer, 'viewer'), (org_b, other, 'admin'), (org_b, admin_b, 'admin');
  insert into public.fin_providers(id, organization_id, name, kind, created_by) values (provider, org, 'Banco', 'bank', admin), (provider_b, org_b, 'Banco B', 'bank', admin_b);
  insert into public.fin_contracts(id, organization_id, provider_id, product, starts_on, ends_on, owner_id, origin, legal_entity_id)
    values (contract, org, provider, 'credit', '2026-01-01', '2027-01-01', admin, 'imported', entity),
           (contract_b, org_b, provider_b, 'credit', '2026-01-01', '2027-01-01', admin_b, 'imported', entity_b);
  insert into public.fin_facilities(id, organization_id, provider_id, kind, name, created_by, legal_entity_id, contract_id, indexer, starts_on, maturity_on, principal_amount)
    values (facility, org, provider, 'term_loan', 'Giro', admin, entity, contract, 'cdi', '2026-01-01', '2027-01-01', 100000),
           (facility_b, org_b, provider_b, 'term_loan', 'Giro B', admin_b, entity_b, contract_b, 'cdi', '2026-01-01', '2027-01-01', 100000);
  insert into public.fin_contract_versions(contract_id, organization_id, version, effective_from, source, terms, recorded_by)
    values (contract, org, 1, '2026-01-01', 'registration', '{"indexer":"cdi","di_percentage":100}', admin),
           (contract_b, org_b, 1, '2026-01-01', 'registration', '{"indexer":"cdi","di_percentage":100}', admin_b);
  insert into public.fin_facility_balances(organization_id, facility_id, as_of, source, outstanding_amount, recorded_by)
    values (org, facility, current_date, 'declared', 100000, admin), (org_b, facility_b, current_date, 'declared', 100000, admin_b);

  perform pg_temp.as_user(admin);  policy := public.fin_di_policy(org, entity, true, 500, 'nenhum', null);
  perform pg_temp.as_user(admin_b); policy_b := public.fin_di_policy(org_b, entity_b, true, 500, 'nenhum', null);
  c0 := pg_temp.capture('2026-01-01');
  c1 := pg_temp.capture('2026-01-02');

  -- 1. Identidade operacional: usuário autenticado e lease inválida não processam.
  perform pg_temp.as_user(admin);
  begin
    perform public.fin_economic_mission_intake_next(gen_random_uuid(), gen_random_uuid());
    raise exception 'user ran intake';
  exception when raise_exception then if sqlerrm <> 'forbidden' then raise; end if; end;
  perform set_config('request.jwt.claim.sub', '', true);
  begin
    perform public.fin_economic_mission_intake_next(gen_random_uuid(), gen_random_uuid());
    raise exception 'stale lease accepted';
  exception when raise_exception then if sqlerrm <> 'stale lease' then raise; end if; end;

  -- 2. Abaixo da materialidade: avaliação registrada, nenhuma missão.
  if not pg_temp.record(policy_b, c1, pg_temp.evidence(c1, facility_b, contract_b, -100)) then raise exception 'assessment not recorded'; end if;
  if pg_temp.intake() is not null then raise exception 'non-material event processed'; end if;
  if exists (select 1 from public.fin_economic_missions where organization_id = org_b) then raise exception 'mission below materiality'; end if;

  -- 2b. Monitoramento ativo sem autorização de proposição: o evento material não vira missão.
  if not pg_temp.record(policy, c1, pg_temp.evidence(c1, facility, contract, -50000)) then raise exception 'material not recorded'; end if;
  r := pg_temp.intake();
  if r->>'outcome' <> 'skipped_not_authorized' then raise exception 'proposed without authorization: %', r; end if;
  if exists (select 1 from public.fin_economic_missions where organization_id = org) then raise exception 'mission without authorization'; end if;
  -- Autorização própria: só administrador de grupo, versionada, por entidade, desligada por padrão.
  foreach ev in array array[fm, viewer, other] loop
    perform pg_temp.as_user(ev);
    begin
      perform public.fin_economic_mission_authorize_proposals(org, entity, true, null);
      raise exception 'non-admin authorized proposals';
    exception when raise_exception then if sqlerrm <> 'forbidden' then raise; end if; end;
  end loop;
  perform set_config('request.jwt.claim.sub', '', true);
  begin
    perform public.fin_economic_mission_authorize_proposals(org, entity, true, null);
    raise exception 'system authorized itself';
  exception when raise_exception then if sqlerrm <> 'forbidden' then raise; end if; end;
  perform pg_temp.as_user(admin);
  authz := (public.fin_economic_mission_authorize_proposals(org, entity, true, null))->>'id';
  begin
    perform public.fin_economic_mission_authorize_proposals(org, entity, false, null);
    raise exception 'stale authorization version accepted';
  exception when raise_exception then if sqlerrm <> 'version conflict' then raise; end if; end;
  -- Sem retroatividade: o evento anterior à autorização continua sem missão.
  if pg_temp.intake() is not null then raise exception 'skipped event reprocessed'; end if;
  c_old := c1;
  c1 := pg_temp.capture('2026-01-02');

  -- 3. Evento material → exatamente uma missão, proposta pelo sistema, sem autor humano.
  if not pg_temp.record(policy, c1, pg_temp.evidence(c1, facility, contract, -50000)) then raise exception 'material not recorded'; end if;
  if pg_temp.record(policy, c1, pg_temp.evidence(c1, facility, contract, -50000)) then raise exception 'duplicate event recorded'; end if;
  r := pg_temp.intake();
  if r->>'outcome' <> 'proposed' then raise exception 'not proposed: %', r; end if;
  if pg_temp.intake() is not null then raise exception 'event processed twice'; end if;
  select * into m1 from public.fin_economic_missions where id = (r->>'mission')::uuid;
  if (select count(*) from public.fin_economic_missions where organization_id = org) <> 1 then raise exception 'not exactly one mission'; end if;
  if m1.plan#>>'{facts,eligible_outstanding_brl}' <> '100000.00' or m1.state <> 'proposed' or m1.origin_kind <> 'policy' or m1.proposed_by is not null or m1.proposal_attestation is not null
     or m1.policy_authorized_by <> admin or m1.policy_event_id <> policy or m1.proposed_by_job <> 'economic_missions'
     or m1.legal_entity_id <> entity or m1.plan_hash <> public.fin_economic_mission_plan_hash(m1.plan)
     or m1.plan#>>'{facts,capture}' <> c1 or m1.plan#>>'{facts,previous_capture}' <> c_old or m1.proposal_authorization_id <> authz or m1.proposal_authorized_by <> admin
     or m1.origin#>>'{proposal_authorization,grants}' <> 'propose_only'
     or m1.plan#>>'{estimates,delta_installments}' <> '-500.00' or m1.priority->>'tier' <> 'alta'
     or m1.priority->>'materiality_multiple' <> '100.00' or m1.plan#>>'{proposal,decision}' <> 'pending_human_approval'
     or m1.origin#>>'{policy,authorized_by}' <> admin::text or m1.origin->>'source_event' <> m1.source_event_id::text
     or m1.plan->>'kind' <> 'debt_service_review'
     or not (m1.plan->'alternatives' @> '[{"key":"no_action","executable":false}]')
  then raise exception 'mission shape: %', row_to_json(m1); end if;
  if (select count(*) from public.fin_events where entity_id = m1.id and event_type = 'mission_proposed' and actor_id is null) <> 1
    then raise exception 'proposal not audited as system'; end if;

  -- 4. Recuperação: registro de admissão perdido → reprocessa sem duplicar.
  delete from public.fin_economic_mission_intake where event_id = m1.source_event_id;
  r := pg_temp.intake();
  if r->>'outcome' <> 'duplicate' or (r->>'mission')::uuid <> m1.id then raise exception 'recovery duplicated: %', r; end if;
  if (select count(*) from public.fin_economic_missions where organization_id = org) <> 1 then raise exception 'recovery created mission'; end if;

  -- 5. Ninguém aprova sem ser humano com papel: o sistema e o visualizador não aprovam.
  begin
    perform public.fin_economic_mission_decide(m1.id, m1.version, m1.plan_hash, 'approve');
    raise exception 'system approved';
  exception when raise_exception then if sqlerrm not in ('forbidden', 'mission not found') then raise; end if; end;
  perform pg_temp.as_user(viewer);
  begin
    perform public.fin_economic_mission_decide(m1.id, m1.version, m1.plan_hash, 'approve');
    raise exception 'viewer approved';
  exception when raise_exception then if sqlerrm not in ('forbidden', 'mission not found') then raise; end if; end;
  perform pg_temp.as_user(other);
  begin
    perform public.fin_economic_mission_decide(m1.id, m1.version, m1.plan_hash, 'approve');
    raise exception 'other tenant approved';
  exception when raise_exception then if sqlerrm not in ('forbidden', 'mission not found') then raise; end if; end;
  perform pg_temp.as_user(fm);
  perform public.fin_economic_mission_decide(m1.id, m1.version, m1.plan_hash, 'approve', 'Revisar');
  select * into m1 from public.fin_economic_missions where id = m1.id;
  approved_hash := m1.approved_plan_hash;
  -- Proposta automática não aceita atestação do chamador.
  begin
    perform public.fin_economic_mission_claim(m1.id, gen_random_uuid(), 60);
    raise exception 'policy mission accepted client attestation';
  exception when raise_exception then if sqlerrm <> 'mission attestation invalid' then raise; end if; end;

  -- 6. Revisão posterior da fonte: plano aprovado nunca é alterado; a missão é substituída.
  c2 := pg_temp.capture('2026-01-03');
  perform pg_temp.record(policy, c2, pg_temp.evidence(c2, facility, contract, -80000));
  r := pg_temp.intake();
  if r->>'outcome' <> 'proposed' or (r->>'superseded')::uuid <> m1.id then raise exception 'not superseded: %', r; end if;
  select * into m from public.fin_economic_missions where id = m1.id;
  if m.state <> 'blocked' or m.closed_reason <> 'superseded_by_new_event' or m.approved_plan_hash <> approved_hash
     or m.plan_hash <> approved_hash or m.task_id is not null then raise exception 'approved plan touched: %', row_to_json(m); end if;
  perform pg_temp.as_user(fm);
  claim := public.fin_economic_mission_claim(m1.id, null, 60);
  if (claim->>'ok')::boolean then raise exception 'superseded mission claimed'; end if;

  -- 7. Aprovação humana real → efeito interno → verificação → reconciliação.
  select * into m2 from public.fin_economic_missions where id = (r->>'mission')::uuid;
  if m2.plan_hash = approved_hash then raise exception 'new reading reused approved plan'; end if;
  perform public.fin_economic_mission_decide(m2.id, m2.version, m2.plan_hash, 'approve');
  -- Observação irrelevante (avaliação abaixo do limite) depois da captura não invalida o plano.
  c_irr := pg_temp.capture('2026-01-03');
  if not pg_temp.record(policy, c_irr, pg_temp.evidence(c_irr, facility, contract, -100)) then raise exception 'assessment not recorded'; end if;
  if pg_temp.intake() is not null then raise exception 'assessment entered the queue'; end if;
  perform pg_temp.as_user(fm);
  claim := public.fin_economic_mission_claim(m2.id, null, 60);
  if not (claim->>'ok')::boolean then raise exception 'claim failed: %', claim; end if;
  -- Durante a execução, novo evento é adiado, sem tocar a missão em curso.
  c3 := pg_temp.capture('2026-01-04');
  perform pg_temp.record(policy, c3, pg_temp.evidence(c3, facility, contract, -90000));
  r := pg_temp.intake();
  if r->>'outcome' <> 'deferred' then raise exception 'not deferred: %', r; end if;
  perform pg_temp.as_user(fm);
  r := public.fin_economic_mission_perform(m2.id, (claim->>'fence')::bigint, (claim->>'lease_token')::uuid);
  if not (r->>'ok')::boolean or (r->>'reconciled')::boolean then raise exception 'perform: %', r; end if;
  r := public.fin_economic_mission_perform(m2.id, (claim->>'fence')::bigint, (claim->>'lease_token')::uuid);
  if not (r->>'reconciled')::boolean then raise exception 'not reconciled: %', r; end if;
  r := public.fin_economic_mission_verify(m2.id, (claim->>'fence')::bigint, (claim->>'lease_token')::uuid);
  if r->>'state' <> 'completed' then raise exception 'verify: %', r; end if;
  select count(*) into n from public.fin_tasks where related_type = 'economic_mission' and related_id = m2.id;
  if n <> 1 then raise exception 'effects: %', n; end if;
  if (select count(*) from public.fin_tasks where organization_id = org) <> 1 then raise exception 'extra effect'; end if;
  if pg_temp.intake() is not null then raise exception 'deferred retried too early'; end if;
  update public.fin_economic_mission_intake set next_attempt_at = now() - interval '1 minute' where outcome = 'deferred' and organization_id = org;
  r := pg_temp.intake();
  if r is null or r->>'outcome' <> 'proposed' or r->>'superseded' is not null then raise exception 'deferred not resumed: %', r; end if;

  -- 8. Mudança de contexto econômico depois da captura bloqueia antes do efeito.
  select * into m from public.fin_economic_missions where id = (r->>'mission')::uuid;
  perform pg_temp.as_user(fm);
  perform public.fin_economic_mission_decide(m.id, m.version, m.plan_hash, 'approve');
  insert into public.fin_facility_balances(organization_id, facility_id, as_of, source, outstanding_amount, recorded_by, recorded_at)
    values (org, facility, current_date + 1, 'declared', 90000, admin, clock_timestamp());
  claim := public.fin_economic_mission_claim(m.id, null, 60);
  if claim->>'reason' <> 'economic_context_changed' then raise exception 'context change ignored: %', claim; end if;

  -- 9. Política revogada (autor sem papel de administrador) bloqueia a execução.
  c4 := pg_temp.capture('2026-01-05');
  perform pg_temp.record(policy, c4, pg_temp.evidence(c4, facility, contract, -60000));
  r := pg_temp.intake();
  select * into m from public.fin_economic_missions where id = (r->>'mission')::uuid;
  perform pg_temp.as_user(fm);
  perform public.fin_economic_mission_decide(m.id, m.version, m.plan_hash, 'approve');
  update public.fin_members set role = 'finance_manager' where organization_id = org and user_id = admin;
  claim := public.fin_economic_mission_claim(m.id, null, 60);
  if claim->>'reason' <> 'policy_revoked' then raise exception 'revoked policy executed: %', claim; end if;
  update public.fin_members set role = 'admin' where organization_id = org and user_id = admin;

  -- 9b. Autorização de proposição: troca bloqueia a execução; revogação encerra as abertas e barra novas.
  c6 := pg_temp.capture('2026-01-05');
  perform pg_temp.record(policy, c6, pg_temp.evidence(c6, facility, contract, -60000));
  r := pg_temp.intake();
  select * into m from public.fin_economic_missions where id = (r->>'mission')::uuid;
  perform pg_temp.as_user(fm);
  perform public.fin_economic_mission_decide(m.id, m.version, m.plan_hash, 'approve');
  perform pg_temp.as_user(admin);
  authz2 := (public.fin_economic_mission_authorize_proposals(org, entity, true, authz))->>'id';
  perform pg_temp.as_user(fm);
  claim := public.fin_economic_mission_claim(m.id, null, 60);
  if claim->>'reason' <> 'proposal_authorization_revoked' then raise exception 'changed authorization executed: %', claim; end if;
  c6 := pg_temp.capture('2026-01-05');
  perform pg_temp.record(policy, c6, pg_temp.evidence(c6, facility, contract, -60000));
  r := pg_temp.intake();
  select * into m from public.fin_economic_missions where id = (r->>'mission')::uuid;
  if m.state <> 'proposed' or m.proposal_authorization_id <> authz2 then raise exception 'not proposed under new authorization: %', r; end if;
  perform pg_temp.as_user(admin);
  r := public.fin_economic_mission_authorize_proposals(org, entity, false, authz2);
  if (r->>'closed_missions')::int <> 1 then raise exception 'revocation did not close open proposal: %', r; end if;
  authz := r->>'id';
  select * into m from public.fin_economic_missions where id = m.id;
  if m.state <> 'blocked' or m.closed_reason <> 'proposal_authorization_revoked' then raise exception 'open proposal survived revocation'; end if;
  if not exists (select 1 from public.fin_events where entity_id = m.id and event_type = 'mission_blocked' and actor_id = admin) then
    raise exception 'revocation not audited with the human revoker'; end if;
  c6 := pg_temp.capture('2026-01-05');
  perform pg_temp.record(policy, c6, pg_temp.evidence(c6, facility, contract, -60000));
  r := pg_temp.intake();
  if r->>'outcome' <> 'skipped_not_authorized' then raise exception 'revoked authorization still proposes: %', r; end if;
  perform pg_temp.as_user(admin);
  authz := (public.fin_economic_mission_authorize_proposals(org, entity, true, authz))->>'id';

  -- 10. Política alterada/desativada: missão pendente bloqueia e evento antigo é descartado.
  c5 := pg_temp.capture('2026-01-06');
  perform pg_temp.record(policy, c5, pg_temp.evidence(c5, facility, contract, -60000));
  r := pg_temp.intake();
  select * into m from public.fin_economic_missions where id = (r->>'mission')::uuid;
  perform pg_temp.as_user(fm);
  perform public.fin_economic_mission_decide(m.id, m.version, m.plan_hash, 'approve');
  perform pg_temp.as_user(admin);
  policy2 := public.fin_di_policy(org, entity, false, null, null, policy);
  perform pg_temp.as_user(fm);
  claim := public.fin_economic_mission_claim(m.id, null, 60);
  if claim->>'reason' <> 'policy_changed_after_proposal' then raise exception 'disabled policy executed: %', claim; end if;
  -- Evento gravado sob a política anterior (inserção direta: o monitor já recusa) não vira missão.
  cb := pg_temp.capture('2026-01-07');
  insert into public.fin_events(organization_id, entity_type, entity_id, event_type, metadata)
  values (org, 'legal_entity', entity, 'di_material', pg_temp.evidence(cb, facility, contract, -60000)
          || jsonb_build_object('capture', cb, 'policy', policy, 'threshold_cents', 500)) returning id into ev;
  r := pg_temp.intake();
  if r->>'outcome' <> 'skipped_policy_changed' or (r->>'event')::uuid <> ev then raise exception 'stale policy proposed: %', r; end if;

  -- 11. Evidência incompatível é recusada (org B, política vigente).
  -- a) exposição de outro tenant
  insert into public.fin_events(organization_id, entity_type, entity_id, event_type, metadata)
  values (org_b, 'legal_entity', entity_b, 'di_material', pg_temp.evidence(cb, facility, contract, -60000)
          || jsonb_build_object('capture', cb, 'policy', policy_b, 'threshold_cents', 500));
  r := pg_temp.intake();
  if r->>'outcome' <> 'rejected_evidence' then raise exception 'foreign exposure accepted: %', r; end if;
  -- b) hash da captura divergente
  cb := pg_temp.capture('2026-01-08');
  insert into public.fin_events(organization_id, entity_type, entity_id, event_type, metadata)
  values (org_b, 'legal_entity', entity_b, 'di_material', jsonb_set(pg_temp.evidence(cb, facility_b, contract_b, -60000), '{after,hash}', to_jsonb(c0))
          || jsonb_build_object('capture', cb, 'policy', policy_b, 'threshold_cents', 500));
  r := pg_temp.intake();
  if r->>'outcome' <> 'rejected_evidence' then raise exception 'tampered capture accepted: %', r; end if;
  -- c) limite divergente da política
  cb := pg_temp.capture('2026-01-09');
  insert into public.fin_events(organization_id, entity_type, entity_id, event_type, metadata)
  values (org_b, 'legal_entity', entity_b, 'di_material', pg_temp.evidence(cb, facility_b, contract_b, -60000)
          || jsonb_build_object('capture', cb, 'policy', policy_b, 'threshold_cents', 1));
  r := pg_temp.intake();
  if r->>'outcome' <> 'rejected_evidence' then raise exception 'threshold mismatch accepted: %', r; end if;
  -- d) nenhuma exposição material
  cb := pg_temp.capture('2026-01-10');
  insert into public.fin_events(organization_id, entity_type, entity_id, event_type, metadata)
  values (org_b, 'legal_entity', entity_b, 'di_material', pg_temp.evidence(cb, facility_b, contract_b, -10)
          || jsonb_build_object('status', 'material', 'capture', cb, 'policy', policy_b, 'threshold_cents', 500));
  r := pg_temp.intake();
  if r->>'outcome' <> 'rejected_evidence' then raise exception 'non-material accepted: %', r; end if;
  -- e) versão contratual inexistente
  cb := pg_temp.capture('2026-01-11');
  insert into public.fin_events(organization_id, entity_type, entity_id, event_type, metadata)
  values (org_b, 'legal_entity', entity_b, 'di_material', jsonb_set(pg_temp.evidence(cb, facility_b, contract_b, -60000), '{exposures,0,contract_version}', '"9"')
          || jsonb_build_object('capture', cb, 'policy', policy_b, 'threshold_cents', 500));
  r := pg_temp.intake();
  if r->>'outcome' <> 'rejected_evidence' then raise exception 'unknown contract version accepted: %', r; end if;
  if exists (select 1 from public.fin_economic_missions where organization_id = org_b) then raise exception 'mission from rejected evidence'; end if;
  if pg_temp.intake() is not null then raise exception 'queue not drained'; end if;

  -- 11b. Evento problemático não trava a fila: falha registrada, retentativa delimitada, dead na 5ª.
  cb := pg_temp.capture('2026-01-12');
  -- happened_at explícito e anterior: o evento problemático fica à frente do saudável na fila.
  insert into public.fin_events(organization_id, entity_type, entity_id, event_type, happened_at, metadata)
  values (org_b, 'legal_entity', entity_b, 'di_material', now() - interval '1 minute', pg_temp.evidence(cb, facility_b, contract_b, -60000)
          || jsonb_build_object('collected_at', 'não é data', 'capture', cb, 'policy', policy_b, 'threshold_cents', 500)) returning id into ev;
  perform pg_temp.as_user(admin);
  policy := public.fin_di_policy(org, entity, true, 500, 'nenhum', policy2);
  c6 := pg_temp.capture('2026-01-13');
  perform pg_temp.record(policy, c6, pg_temp.evidence(c6, facility, contract, -60000));
  r := pg_temp.intake();
  if r->>'outcome' <> 'failed' or (r->>'event')::uuid <> ev then raise exception 'poison event not isolated: %', r; end if;
  if (select last_error from public.fin_economic_mission_intake where event_id = ev) is null
     or (select next_attempt_at from public.fin_economic_mission_intake where event_id = ev) <= clock_timestamp() then raise exception 'no bounded retry window'; end if;
  r := pg_temp.intake();
  if r->>'outcome' <> 'proposed' then raise exception 'healthy event blocked behind failure: %', r; end if;
  for n in 2..5 loop
    update public.fin_economic_mission_intake set next_attempt_at = clock_timestamp() - interval '1 second' where event_id = ev;
    r := pg_temp.intake();
    if (r->>'event')::uuid <> ev or r->>'outcome' <> (case when n = 5 then 'dead' else 'failed' end) then raise exception 'retry % wrong: %', n, r; end if;
  end loop;
  if pg_temp.intake() is not null then raise exception 'dead event retried'; end if;
  if (select attempts from public.fin_economic_mission_intake where event_id = ev) <> 5 then raise exception 'attempts not counted'; end if;

  perform set_config('test.engine_org', org::text, true);
  perform set_config('test.engine_other', other::text, true);
  perform set_config('test.engine_viewer', viewer::text, true);
end $$;

-- 12. Isolamento: outro grupo não vê missões nem admissões; o visualizador do grupo vê e não escreve.
set local role authenticated;
select set_config('request.jwt.claim.sub', current_setting('test.engine_other'), true) is not null as as_other;
do $$ begin
  if exists (select 1 from public.fin_economic_missions where organization_id = current_setting('test.engine_org')::uuid)
     or exists (select 1 from public.fin_economic_mission_intake where organization_id = current_setting('test.engine_org')::uuid)
  then raise exception 'tenant leak'; end if;
end $$;
select set_config('request.jwt.claim.sub', current_setting('test.engine_viewer'), true) is not null as as_viewer;
do $$ begin
  if not exists (select 1 from public.fin_economic_mission_intake where organization_id = current_setting('test.engine_org')::uuid)
  then raise exception 'member cannot read intake'; end if;
  begin
    delete from public.fin_economic_mission_intake where organization_id = current_setting('test.engine_org')::uuid;
    raise exception 'client deleted intake';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;

-- Monitor com retentativa persistente: erro de projeção na primeira entidade
-- não impede outra entidade; o histórico é append-only, sem alterar a captura.
begin;
do $$
declare
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid();
  o1 uuid:=gen_random_uuid(); o2 uuid:=gen_random_uuid();
  e1 uuid:=gen_random_uuid(); e2 uuid:=gen_random_uuid();
  bank uuid:=gen_random_uuid(); f uuid:=gen_random_uuid();
  p1 uuid; p2 uuid; h1 text:=replace(gen_random_uuid()::text,'-','')||repeat('a',32);
  h2 text:=replace(gen_random_uuid()::text,'-','')||repeat('b',32);
  l jsonb; r jsonb; worker uuid; token uuid;
begin
  insert into auth.users(id,email) values(a,a||'@example.invalid'),(b,b||'@example.invalid');
  insert into public.fin_organizations(id,legal_name,kind,created_by)
    values(o1,'Monitor A','BUYER',a),(o2,'Monitor B','BUYER',b);
  insert into public.fin_legal_entities(id,organization_id,legal_name,created_by)
    values(e1,o1,'Unidade A',a),(e2,o2,'Unidade B',b);
  insert into public.fin_members(organization_id,user_id,role) values(o1,a,'admin'),(o2,b,'admin');
  insert into public.fin_providers(id,organization_id,name,kind,created_by) values(bank,o1,'Banco teste','bank',a);
  insert into public.fin_facilities(id,organization_id,provider_id,kind,name,created_by,legal_entity_id,indexer,starts_on,maturity_on,principal_amount)
    values(f,o1,bank,'term_loan','Giro',a,e1,'cdi','2026-01-01','2027-01-01',100000);
  perform set_config('request.jwt.claim.sub',a::text,true);
  p1:=public.fin_di_policy(o1,e1,true,500,'nenhum',null);
  perform set_config('request.jwt.claim.sub','',true);
  insert into public.fin_di_captures(requested_from,requested_through,collected_at,origin_url,rows,content_hash)
    values('2026-01-01','2026-01-01',clock_timestamp(),'synthetic','[{"data":"01/01/2026","valor":"0.05"}]',h1);
  -- Histórico legado incompatível com jsonb_each: erro real na reconstrução
  -- do snapshot h1. Em h2 o histórico já é anterior ao corte.
  insert into public.fin_facility_history(organization_id,facility_id,changed_by,changed_at,previous,current)
    values(o1,f,a,clock_timestamp(),'[]','{}');
  perform set_config('request.jwt.claim.sub',b::text,true);
  p2:=public.fin_di_policy(o2,e2,true,500,'nenhum',null);
  perform set_config('request.jwt.claim.sub','',true);
  insert into public.fin_di_captures(requested_from,requested_through,collected_at,origin_url,rows,content_hash)
    values('2026-01-02','2026-01-02',clock_timestamp(),'synthetic','[{"data":"02/01/2026","valor":"0.05"}]',h2);
  l:=public.fin_job_begin('sgs_12','monitor-retry-test',clock_timestamp(),90);
  worker:=(l->>'run_id')::uuid; token:=(l->>'lease_token')::uuid;
  r:=public.fin_di_monitor_next(worker,token);
  if r->>'assessment_failed' is distinct from 'true' then raise exception 'projection error not isolated: %',r; end if;
  if not exists(select 1 from public.fin_events where organization_id=o1 and legal_entity_id=e1
    and event_type='di_monitor_retry' and metadata->>'capture'=h1 and metadata->>'attempts'='1'
    and (metadata->>'retry_after')::timestamptz>clock_timestamp()) then raise exception 'missing retry'; end if;
  if public.fin_di_monitor_record(worker,token,p1,h1,'{"status":"assessment_failed","exposures":[]}') then raise exception 'same run retried'; end if;
  r:=public.fin_di_monitor_next(worker,token);
  if r->>'policy' is distinct from p2::text or r#>>'{current,content_hash}' is distinct from h2 then raise exception 'healthy entity blocked: %',r; end if;
  if not public.fin_di_monitor_record(worker,token,p2,h2,'{"status":"first_capture","exposures":[]}') then raise exception 'healthy record failed'; end if;
  if public.fin_di_monitor_next(worker,token) is not null then raise exception 'retry before due or out of order'; end if;
  -- Simula a passagem do tempo e tentativas prévias, sem atualizar/remover
  -- recibos. Evento sintético somente na transação de teste.
  insert into public.fin_events(organization_id,entity_type,entity_id,event_type,happened_at,metadata)
    values(o1,'legal_entity',e1,'di_monitor_retry',clock_timestamp(),
      jsonb_build_object('policy',p1,'capture',h1,'run',gen_random_uuid(),'attempts',4,
        'retry_after',clock_timestamp()-interval '1 second','status','assessment_retry'));
  r:=public.fin_di_monitor_next(worker,token);
  if r->>'assessment_failed' is distinct from 'true' then raise exception 'final attempt not isolated'; end if;
  if not exists(select 1 from public.fin_events where organization_id=o1 and legal_entity_id=e1
    and event_type='di_monitor_assessed' and metadata->>'capture'=h1
    and metadata->>'status'='assessment_failed' and metadata->>'attempts'='5') then raise exception 'missing terminal receipt'; end if;
  r:=public.fin_di_monitor_next(worker,token);
  if r->>'policy' is distinct from p1::text or r#>>'{current,content_hash}' is distinct from h2 then raise exception 'later capture not resumed: %',r; end if;
  if not public.fin_di_monitor_record(worker,token,p1,h2,'{"status":"unchanged","exposures":[]}') then raise exception 'later record failed'; end if;
  if public.fin_di_monitor_next(worker,token) is not null then raise exception 'terminal item repeated'; end if;
  if exists(select 1 from public.fin_events where organization_id in(o1,o2) and event_type='di_material') then raise exception 'failure emitted material event'; end if;
end $$;
rollback;

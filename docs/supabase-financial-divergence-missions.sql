-- Segunda categoria de missão supervisionada; mantém as transições e a atestação existentes.
begin;
alter table public.fin_economic_missions drop constraint fin_economic_missions_kind_check;
alter table public.fin_economic_missions add constraint fin_economic_missions_kind_check
  check (kind in ('debt_service_review', 'payment_divergence_review'));

-- Valida e bloqueia a origem durante a proposta e a reivindicação da execução.
create or replace function public.fin_economic_mission_divergence_origin(p_org uuid, p_entity uuid, p_as_of date, p_inputs jsonb, p_origin jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare i public.fin_economic_investigations; st public.fin_economic_investigation_steps;
begin
  select * into i from public.fin_economic_investigations
   where organization_id = p_org and legal_entity_id = p_entity
     and id::text = p_inputs->>'investigation_id' for share;
  if not found or i.state not in ('open', 'consolidated') or i.as_of <> p_as_of
     or i.version::text is distinct from p_inputs->>'investigation_version'
     or i.premises_version::text is distinct from p_inputs->>'premises_version' then return false; end if;
  select * into st from public.fin_economic_investigation_steps
   where organization_id = p_org and investigation_id = i.id and seq::text = p_inputs->>'step_seq' for share;
  if not found or st.tool <> 'get_payment_divergences' or st.status <> 'ok'
     or st.premises_version <> i.premises_version
     or st.premises_hash is distinct from public.fin_economic_investigation_hash(i.premises)
     or st.result_hash is distinct from p_origin#>>'{investigation,result_hash}'
     or st.result_hash is distinct from public.fin_economic_investigation_hash(st.result)
     or st.args is distinct from p_inputs->'args' then return false; end if;
  return true;
end $$;
revoke all on function public.fin_economic_mission_divergence_origin(uuid, uuid, date, jsonb, jsonb) from public, anon, authenticated;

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
  if jsonb_typeof(p_plan) <> 'object' or not coalesce((
       (p_plan->>'methodology' = 'economic-mission-plan-v1' and p_plan->>'kind' = 'debt_service_review')
       or (p_plan->>'methodology' = 'payment-divergence-mission-v1' and p_plan->>'kind' = 'payment_divergence_review'
           and a.origin#>>'{investigation,tool}' = 'get_payment_divergences'
           and a.origin#>>'{investigation,reproduced}' = 'true')), false)
     or (p_plan#>>'{action,type}') is distinct from 'create_internal_review_task'
     or coalesce(length(p_plan#>>'{action,task_title}'), 0) not between 2 and 200
     or (p_plan#>>'{materiality,material}') is distinct from 'true'
     or (p_plan#>>'{facts,as_of}') is distinct from a.as_of::text
     or octet_length(p_plan::text) > 32768 or octet_length(a.inputs::text) > 65536 then
    raise exception 'invalid mission';
  end if;
  if p_plan->>'kind' = 'payment_divergence_review'
     and not public.fin_economic_mission_divergence_origin(p_org, p_entity, a.as_of, a.inputs, a.origin) then
    raise exception 'invalid mission origin';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_org::text || ':' || p_entity::text || ':' || (p_plan->>'kind'), 0));
  v_hash := a.plan_hash;
  v_origin := a.origin || jsonb_build_object('attestation', jsonb_build_object(
    'id', a.id, 'attested_at', a.created_at, 'by', 'server', 'reading_fingerprint', a.reading_fingerprint));

  select * into m from public.fin_economic_missions
   where organization_id = p_org and legal_entity_id = p_entity and kind = p_plan->>'kind'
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

  insert into public.fin_economic_missions(organization_id, legal_entity_id, kind, objective, origin, inputs, as_of,
    reading_fingerprint, plan, plan_hash, materiality, proposed_by, proposal_attestation)
  values (p_org, p_entity, p_plan->>'kind', p_plan->>'objective', v_origin, a.inputs, a.as_of,
    a.reading_fingerprint, p_plan, v_hash, p_plan->'materiality', auth.uid(), a.id)
  returning * into m;
  perform public.fin_economic_mission_event(m, 'mission_proposed', jsonb_build_object('plan_hash', v_hash, 'reading_fingerprint', a.reading_fingerprint, 'attestation_id', a.id));
  return jsonb_build_object('id', m.id, 'reused', false);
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
  if m.kind = 'payment_divergence_review' and m.task_id is null
     and not public.fin_economic_mission_divergence_origin(m.organization_id, m.legal_entity_id, m.as_of, m.inputs, m.origin) then
    r := public.fin_economic_mission_close(m, 'blocked', 'investigation_changed');
    return jsonb_build_object('ok', false, 'reason', 'economic_context_changed', 'state', r.state);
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

insert into public.fin_settings(key, value) values ('schema_version', 'financial-divergence-missions-1')
on conflict (key) do update set value = excluded.value, updated_at = now();
commit;

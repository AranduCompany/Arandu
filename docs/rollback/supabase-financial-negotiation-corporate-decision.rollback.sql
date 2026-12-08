-- ARA-40 · Rollback da ponte entre a mesa de negociação e a decisão corporativa.
-- Remove as funções corporativas e a tabela de vínculos e restaura as definições anteriores
-- (docs/supabase-financial-negotiation-sod.sql) de fin_negotiation_record_approval e fin_negotiation_decide.
-- Atenção: descarta os vínculos rodada → oferta → versão; as versões de proposta, as decisões
-- (fin_decisions) e os eventos já gravados permanecem, pois pertencem ao registro corporativo.

begin;

drop trigger if exists fin_negotiation_award_guard on public.fin_award_groups;
drop function if exists public.fin_negotiation_award_guard();
drop trigger if exists fin_negotiation_decision_guard on public.fin_decisions;
drop trigger if exists fin_negotiation_decision_settle on public.fin_decisions;
drop function if exists public.fin_negotiation_decision_guard();
drop function if exists public.fin_negotiation_decision_settle();
drop function if exists public.fin_negotiation_decision_state(uuid);
drop function if exists public.fin_negotiation_decide_corporate(uuid, uuid, jsonb, text, integer, text);
drop function if exists public.fin_negotiation_link_proposals(uuid, integer, text);

create or replace function public.fin_negotiation_record_approval(p_round uuid, p_provider uuid, p_approval uuid, p_status text, p_expected integer, p_command text)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.fin_negotiation_rounds%rowtype; v_prev text; v_offer integer; v_marker text;
  v_payload jsonb := jsonb_build_object('actor', 'company', 'providerId', p_provider, 'approvalId', p_approval, 'status', p_status);
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  v_prev := public.fin_negotiation_replay(p_round::text, p_command, 'approval', v_payload);
  if v_prev is not null then return v_prev; end if;
  select * into r from public.fin_negotiation_rounds where id = p_round for update;
  if not found then raise exception 'round not found'; end if;
  if not public.fin_has_role(r.organization_id, array['admin','finance_manager']) then raise exception 'forbidden'; end if;
  if auth.uid() = r.created_by then raise exception 'segregation of duties: the requester cannot approve their own round'; end if;
  r := public.fin_negotiation_load(p_round, p_expected);
  if r.state <> 'closed' then raise exception 'approval only for a closed round (state %)', r.state; end if;
  if p_approval is null then raise exception 'approval id required'; end if;
  if p_status not in ('approved','rejected') then raise exception 'invalid approval status'; end if;
  if not (p_provider = any(r.institutions)) then raise exception 'institution not invited to this round'; end if;
  select max(o.version) into v_offer from public.fin_negotiation_offers o where o.round_id = p_round and o.provider_id = p_provider;
  if v_offer is null then raise exception 'approval requires an offer from the institution'; end if;
  if exists (select 1 from public.fin_negotiation_approvals a where a.id = p_approval) then raise exception 'approval already recorded'; end if;
  perform public.fin_negotiation_check_rfq(r, false);
  v_marker := public.fin_negotiation_policy_marker(r.organization_id);
  insert into public.fin_negotiation_approvals(id, round_id, provider_id, offer_version, rfq_revision, policy_marker, status, created_by)
    values (p_approval, p_round, p_provider, v_offer, r.rfq_revision, v_marker, p_status, auth.uid());
  perform public.fin_negotiation_emit(p_round, 'approval_recorded', 'company', null, jsonb_build_object('approval_id', p_approval, 'status', p_status, 'offer_version', v_offer), 'closed', p_command);
  perform public.fin_negotiation_remember(p_round::text, p_command, 'approval', v_payload, 'ok');
  return 'ok';
end $$;

create or replace function public.fin_negotiation_decide(p_round uuid, p_provider uuid, p_approval uuid, p_expected integer, p_command text)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.fin_negotiation_rounds%rowtype; v_prev text; v_offer integer; v_required boolean; v_a record; v_marker text; v_decision jsonb;
  v_payload jsonb := jsonb_build_object('actor', 'company', 'providerId', p_provider, 'approvalId', p_approval);
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  v_prev := public.fin_negotiation_replay(p_round::text, p_command, 'decide', v_payload);
  if v_prev is not null then return v_prev; end if;
  select * into r from public.fin_negotiation_rounds where id = p_round for update;
  if not found then raise exception 'round not found'; end if;
  if not public.fin_has_role(r.organization_id, array['admin','finance_manager']) then raise exception 'forbidden'; end if;
  r := public.fin_negotiation_load(p_round, p_expected);
  if r.state <> 'closed' then raise exception 'only a closed round can be decided (state %)', r.state; end if;
  if not (p_provider = any(r.institutions)) then raise exception 'decision must point to an institution with an offer'; end if;
  select max(o.version) into v_offer from public.fin_negotiation_offers o where o.round_id = p_round and o.provider_id = p_provider;
  if v_offer is null then raise exception 'decision must point to an institution with an offer'; end if;
  perform public.fin_negotiation_check_rfq(r, false);
  v_required := r.approval_required or public.fin_negotiation_policy_required(r.organization_id);
  if v_required then
    if auth.uid() = r.created_by then raise exception 'segregation of duties: the requester cannot decide a round that requires approval'; end if;
    select * into v_a from public.fin_negotiation_approvals a where a.id = p_approval and a.round_id = p_round;
    if not found then raise exception 'approval required'; end if;
    if v_a.created_by = auth.uid() then raise exception 'segregation of duties: the approver cannot decide'; end if;
    if v_a.status <> 'approved' then raise exception 'approval is not approved'; end if;
    if v_a.provider_id <> p_provider or v_a.offer_version <> v_offer or v_a.rfq_revision <> r.rfq_revision then
      raise exception 'approval does not match the current offer';
    end if;
    v_marker := public.fin_negotiation_policy_marker(r.organization_id);
    if v_a.policy_marker <> v_marker then raise exception 'approval was given under another policy: request a new approval'; end if;
  end if;
  v_decision := jsonb_build_object('provider_id', p_provider, 'offer_version', v_offer, 'approval_id', case when v_required then p_approval else null end, 'at', now());
  perform public.fin_negotiation_emit(p_round, 'decided', 'company', p_provider, jsonb_build_object('offer_version', v_offer, 'approval_id', case when v_required then p_approval else null end), 'decided', p_command,
    jsonb_build_object('decision', v_decision));
  perform public.fin_negotiation_remember(p_round::text, p_command, 'decide', v_payload, 'ok');
  return 'ok';
end $$;

drop table if exists public.fin_negotiation_proposal_links;

update public.fin_settings set value = 'financial-negotiation-sod-1', updated_at = now() where key = 'schema_version';

commit;

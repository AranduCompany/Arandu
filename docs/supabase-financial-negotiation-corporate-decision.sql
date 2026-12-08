-- ARA-40 · Ponte entre a mesa de negociação e a decisão corporativa.
-- Problema: a decisão da mesa só gravava um evento; não passava por fin_approval_requests, não gravava
-- fin_decisions e não movia a RFQ. Agora a oferta final de cada instituição vira UMA versão da proposta
-- da instituição, no fechamento da rodada, e a decisão usa o motor corporativo existente.
--
-- Fluxo:
--   1. fin_negotiation_link_proposals (empresa, rodada fechada): para cada instituição com oferta, grava
--      uma nova versão em fin_proposal_versions (termos negociados sobre os termos anteriores; autoria =
--      quem enviou a oferta) e um vínculo imutável rodada → oferta → versão. Atômico para todas.
--   2. Pedido e votação de aprovação seguem o fluxo corporativo existente (fin_request_approval /
--      fin_request_policy_approval / fin_act_on_approval_v2), pela proposta vinculada. Qualquer nova versão
--      da proposta ou mudança da RFQ invalida a aprovação (approval stale) e o vínculo.
--   3. fin_negotiation_decide_corporate (empresa): confere vínculo vigente e aprovação (quando exigida),
--      aplica segregação de funções (solicitante da rodada, solicitante do pedido e votantes não decidem),
--      chama fin_record_decision_v2 e fecha a rodada como decidida.
--   4. fin_negotiation_decision_state: leitura só para a empresa (vínculos, aprovação, decisão).
-- Depois do vínculo, os comandos legados (fin_negotiation_record_approval / fin_negotiation_decide) recusam:
-- a rodada vinculada só decide pelo caminho corporativo.
-- Aditiva: uma tabela (vínculos, append-only) e funções. Não aplicada em hospedagem por esta entrega.
-- Rollback: docs/rollback/supabase-financial-negotiation-corporate-decision.rollback.sql

begin;

create table if not exists public.fin_negotiation_proposal_links (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references public.fin_negotiation_rounds(id) on delete cascade,
  organization_id uuid not null references public.fin_organizations(id),
  rfq_id uuid not null,
  provider_id uuid not null,
  offer_version integer not null check (offer_version >= 1),
  proposal_id uuid not null,
  proposal_version integer not null check (proposal_version >= 1),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (round_id, provider_id),
  foreign key (round_id, provider_id) references public.fin_negotiation_round_institutions(round_id, provider_id) on delete cascade,
  foreign key (proposal_id, proposal_version) references public.fin_proposal_versions(proposal_id, version)
);
create index if not exists fin_negotiation_proposal_links_proposal_idx on public.fin_negotiation_proposal_links (proposal_id, proposal_version);

drop trigger if exists fin_negotiation_proposal_links_append_only on public.fin_negotiation_proposal_links;
create trigger fin_negotiation_proposal_links_append_only before update or delete on public.fin_negotiation_proposal_links
  for each row execute function public.fin_negotiation_append_only();

alter table public.fin_negotiation_proposal_links enable row level security;
alter table public.fin_negotiation_proposal_links force row level security;
revoke all on public.fin_negotiation_proposal_links from anon, authenticated;
grant select on public.fin_negotiation_proposal_links to authenticated;
drop policy if exists fin_negotiation_proposal_links_read on public.fin_negotiation_proposal_links;
create policy fin_negotiation_proposal_links_read on public.fin_negotiation_proposal_links for select to authenticated
  using (public.fin_has_role(organization_id, array['admin','finance_manager','analyst','viewer']));

-- 1) Vínculo: a oferta final de cada instituição vira versão da proposta (atômico, uma vez por rodada).
create or replace function public.fin_negotiation_link_proposals(p_round uuid, p_expected integer, p_command text)
returns integer language plpgsql security definer set search_path = '' as $$
declare r public.fin_negotiation_rounds%rowtype; v_prev text; v_provider uuid; v_off record; v_prop public.fin_proposals%rowtype;
  v_inv record; v_cur jsonb; v_terms jsonb; v_version integer; v_n integer := 0;
  v_payload jsonb := jsonb_build_object('actor', 'company');
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  v_prev := public.fin_negotiation_replay(p_round::text, p_command, 'link', v_payload);
  if v_prev is not null then return v_prev::integer; end if;
  select * into r from public.fin_negotiation_rounds where id = p_round for update;
  if not found then raise exception 'round not found'; end if;
  if not public.fin_has_role(r.organization_id, array['admin','finance_manager']) then raise exception 'forbidden'; end if;
  r := public.fin_negotiation_load(p_round, p_expected);
  if r.state <> 'closed' then raise exception 'proposals can only be linked for a closed round (state %)', r.state; end if;
  if exists (select 1 from public.fin_negotiation_proposal_links l where l.round_id = p_round) then raise exception 'proposals already linked'; end if;
  perform public.fin_negotiation_check_rfq(r, true);
  -- Ordem de locks: rodada, RFQ, propostas (a mesma do envio de proposta e da decisão).
  perform 1 from public.fin_rfqs where id = r.rfq_id for update;
  foreach v_provider in array r.institutions loop
    select o.version, o.terms, o.created_by into v_off
      from public.fin_negotiation_offers o where o.round_id = p_round and o.provider_id = v_provider order by o.version desc limit 1;
    if not found then continue; end if;
    select p.* into v_prop from public.fin_proposals p join public.fin_rfq_invites i on i.id = p.invite_id
      where p.rfq_id = r.rfq_id and p.provider_id = v_provider and p.buyer_organization_id = r.organization_id and i.status = 'accepted'
      order by p.created_at limit 1 for update of p;
    if not found then
      select i.id, i.provider_organization_id, f.product into v_inv from public.fin_rfq_invites i join public.fin_rfqs f on f.id = i.rfq_id
        where i.rfq_id = r.rfq_id and i.provider_id = v_provider and i.status = 'accepted' and i.provider_organization_id is not null limit 1;
      if v_inv.id is null then raise exception 'institution has no proposal record'; end if;
      insert into public.fin_proposals(invite_id, rfq_id, buyer_organization_id, provider_id, provider_organization_id, product)
        values (v_inv.id, r.rfq_id, r.organization_id, v_provider, v_inv.provider_organization_id, v_inv.product) on conflict (invite_id) do nothing;
      select * into v_prop from public.fin_proposals where invite_id = v_inv.id for update;
    end if;
    if v_prop.status = 'withdrawn' then continue; end if;
    v_cur := '{}'::jsonb;
    if v_prop.current_version > 0 then
      select terms into v_cur from public.fin_proposal_versions where proposal_id = v_prop.id and version = v_prop.current_version;
    end if;
    -- Termos negociados sobre os anteriores: condições que a mesa não negocia (garantias, aceite parcial) permanecem.
    v_terms := v_cur || v_off.terms;
    if v_prop.current_version > 0 and v_terms = v_cur then
      v_version := v_prop.current_version;
    else
      v_version := v_prop.current_version + 1;
      insert into public.fin_proposal_versions(proposal_id, version, terms, note, submitted_by)
        values (v_prop.id, v_version, v_terms, 'Oferta final da mesa de negociação (rodada ' || r.number || ', oferta ' || v_off.version || ')', coalesce(v_off.created_by, auth.uid()));
      update public.fin_proposals set current_version = v_version, status = case when v_version = 1 then 'submitted' else 'revised' end, updated_at = now() where id = v_prop.id;
      insert into public.fin_events(organization_id, entity_type, entity_id, event_type, actor_id, metadata)
        values (r.organization_id, 'proposal', v_prop.id, case when v_version = 1 then 'proposal_submitted' else 'proposal_revised' end,
                coalesce(v_off.created_by, auth.uid()), jsonb_build_object('version', v_version, 'negotiation_round', p_round, 'offer_version', v_off.version));
    end if;
    insert into public.fin_negotiation_proposal_links(round_id, organization_id, rfq_id, provider_id, offer_version, proposal_id, proposal_version, created_by)
      values (p_round, r.organization_id, r.rfq_id, v_provider, v_off.version, v_prop.id, v_version, auth.uid());
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'no offers to link'; end if;
  update public.fin_rfqs set status = 'collecting', updated_at = now() where id = r.rfq_id and status = 'open';
  perform public.fin_negotiation_emit(p_round, 'proposals_linked', 'company', null, jsonb_build_object('count', v_n), 'closed', p_command);
  perform public.fin_negotiation_remember(p_round::text, p_command, 'link', v_payload, v_n::text);
  return v_n;
end $$;

-- 2) Decisão corporativa: aprovação (quando exigida) e decisão passam pelo motor existente.
create or replace function public.fin_negotiation_decide_corporate(p_round uuid, p_provider uuid, p_criteria jsonb, p_rationale text, p_expected integer, p_command text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare r public.fin_negotiation_rounds%rowtype; v_prev text; v_link public.fin_negotiation_proposal_links%rowtype; v_current integer; v_required boolean;
  v_req public.fin_approval_requests%rowtype; v_id uuid;
  v_payload jsonb := jsonb_build_object('actor', 'company', 'providerId', p_provider, 'criteria', coalesce(p_criteria, '{}'::jsonb), 'rationale', p_rationale);
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  v_prev := public.fin_negotiation_replay(p_round::text, p_command, 'decide_corporate', v_payload);
  if v_prev is not null then return v_prev::uuid; end if;
  select * into r from public.fin_negotiation_rounds where id = p_round for update;
  if not found then raise exception 'round not found'; end if;
  if not public.fin_has_role(r.organization_id, array['admin','finance_manager']) then raise exception 'forbidden'; end if;
  r := public.fin_negotiation_load(p_round, p_expected);
  if r.state <> 'closed' then raise exception 'only a closed round can be decided (state %)', r.state; end if;
  if jsonb_typeof(coalesce(p_criteria, '{}'::jsonb)) is distinct from 'object' then raise exception 'invalid criteria'; end if;
  if not (p_provider = any(r.institutions)) then raise exception 'decision must point to an institution with an offer'; end if;
  select * into v_link from public.fin_negotiation_proposal_links l where l.round_id = p_round and l.provider_id = p_provider;
  if not found then raise exception 'proposals are not linked to this round'; end if;
  perform public.fin_negotiation_check_rfq(r, true);
  perform 1 from public.fin_rfqs where id = r.rfq_id for update;
  select p.current_version into v_current from public.fin_proposals p where p.id = v_link.proposal_id;
  if v_current is distinct from v_link.proposal_version then raise exception 'negotiated offer is no longer the current proposal'; end if;
  v_required := r.approval_required or public.fin_negotiation_policy_required(r.organization_id);
  if v_required then
    if auth.uid() = r.created_by then raise exception 'segregation of duties: the requester cannot decide a round that requires approval'; end if;
    select * into v_req from public.fin_approval_requests q where q.rfq_id = r.rfq_id order by q.requested_at desc, q.id desc limit 1;
    if v_req.id is null or v_req.status <> 'approved' or v_req.proposal_id is distinct from v_link.proposal_id or v_req.proposal_version <> v_link.proposal_version then
      raise exception 'approval required or stale';
    end if;
    if v_req.requested_by = auth.uid() then raise exception 'segregation of duties: the approval requester cannot decide'; end if;
    if exists (select 1 from public.fin_approval_steps s where s.request_id = v_req.id and s.acted_by = auth.uid()) then
      raise exception 'segregation of duties: the approver cannot decide';
    end if;
  end if;
  -- fin_record_decision_v2 repete a conferência de aprovação (versão, RFQ, política) e grava fin_decisions.
  v_id := public.fin_record_decision_v2(r.rfq_id, v_link.proposal_id, v_link.proposal_version,
    coalesce(p_criteria, '{}'::jsonb) || jsonb_build_object('negotiation', jsonb_build_object('round_id', p_round, 'offer_version', v_link.offer_version)), p_rationale);
  -- A rodada vira 'decided' (evento e decisão) no gatilho de fin_decisions: vale para qualquer caminho que grave a decisão.
  perform public.fin_negotiation_remember(p_round::text, p_command, 'decide_corporate', v_payload, v_id::text);
  return v_id;
end $$;

-- 3) Leitura para a empresa: vínculos, situação da aprovação por instituição e decisão.
create or replace function public.fin_negotiation_decision_state(p_round uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r public.fin_negotiation_rounds%rowtype; v_rfq_updated timestamptz; v_rows jsonb; v_decision jsonb;
begin
  if auth.uid() is null then return jsonb_build_object('visible', false); end if;
  select * into r from public.fin_negotiation_rounds where id = p_round;
  if not found or not public.fin_has_role(r.organization_id, array['admin','finance_manager','analyst','viewer']) then return jsonb_build_object('visible', false); end if;
  select updated_at into v_rfq_updated from public.fin_rfqs where id = r.rfq_id;
  select coalesce(jsonb_agg(jsonb_build_object(
      'provider_id', l.provider_id, 'offer_version', l.offer_version, 'proposal_id', l.proposal_id, 'proposal_version', l.proposal_version,
      'proposal_current', p.current_version = l.proposal_version,
      'approval', (select case when q.id is null then null else jsonb_build_object('request_id', q.id, 'status', q.status,
          'stale', q.status = 'approved' and (q.proposal_version <> p.current_version or q.rfq_updated_at is distinct from v_rfq_updated)) end
        from (select 1) x left join lateral (select * from public.fin_approval_requests a where a.rfq_id = r.rfq_id and a.proposal_id = l.proposal_id
          order by a.requested_at desc, a.id desc limit 1) q on true)
    ) order by l.provider_id), '[]'::jsonb)
    into v_rows from public.fin_negotiation_proposal_links l join public.fin_proposals p on p.id = l.proposal_id where l.round_id = p_round;
  select jsonb_build_object('decision_id', d.id, 'proposal_id', d.proposal_id, 'decided_at', d.decided_at) into v_decision
    from public.fin_decisions d where d.rfq_id = r.rfq_id;
  return jsonb_build_object('visible', true, 'round_id', r.id, 'rfq_id', r.rfq_id, 'state', r.state,
    'approval_required', r.approval_required or public.fin_negotiation_policy_required(r.organization_id),
    'linked', jsonb_array_length(v_rows) > 0, 'providers', v_rows, 'decision', v_decision);
end $$;

-- 4) Comandos legados recusam depois do vínculo (somente o caminho corporativo decide a rodada vinculada).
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
  if exists (select 1 from public.fin_negotiation_proposal_links l where l.round_id = p_round) then raise exception 'round is under corporate approval'; end if;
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
  if exists (select 1 from public.fin_negotiation_proposal_links l where l.round_id = p_round) then raise exception 'round is under corporate approval'; end if;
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

-- 5) Guarda autoritativa no banco: toda decisão de uma RFQ com mesa de negociação segue as regras da mesa,
--    seja qual for o caminho (fin_record_decision_v2 chamada direto, API, RPC). Não depende de interface,
--    de campos do cliente nem de bloqueio na API. RFQ sem mesa (ou só com mesa cancelada) não é afetada.
create or replace function public.fin_negotiation_decision_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r public.fin_negotiation_rounds%rowtype; v_link public.fin_negotiation_proposal_links%rowtype; v_current integer;
  v_required boolean; v_req public.fin_approval_requests%rowtype;
begin
  begin
    -- Trava as rodadas da RFQ sem esperar: quem está decidindo pela mesa já as segura; as demais tentam de novo.
    perform 1 from public.fin_negotiation_rounds x where x.rfq_id = new.rfq_id and x.state in ('draft','open','bafo','closed') for update nowait;
  exception when lock_not_available then
    raise exception 'negotiation decision in progress: try again';
  end;
  if exists (select 1 from public.fin_negotiation_rounds x where x.rfq_id = new.rfq_id and x.state in ('draft','open','bafo')) then
    raise exception 'rfq has a negotiation in progress: close or cancel the round before deciding';
  end if;
  select * into r from public.fin_negotiation_rounds x where x.rfq_id = new.rfq_id and x.state = 'closed' order by x.number desc limit 1;
  if not found then return new; end if;
  select * into v_link from public.fin_negotiation_proposal_links l where l.round_id = r.id and l.proposal_id = new.proposal_id;
  if not found then
    if not exists (select 1 from public.fin_negotiation_proposal_links l where l.round_id = r.id) then
      raise exception 'negotiation proposals must be linked before the decision';
    end if;
    raise exception 'proposal is not part of the negotiation';
  end if;
  select p.current_version into v_current from public.fin_proposals p where p.id = v_link.proposal_id;
  if v_current is distinct from v_link.proposal_version then raise exception 'negotiated offer is no longer the current proposal'; end if;
  v_required := r.approval_required or public.fin_negotiation_policy_required(r.organization_id);
  if v_required then
    if new.decided_by = r.created_by then raise exception 'segregation of duties: the requester cannot decide a round that requires approval'; end if;
    select * into v_req from public.fin_approval_requests q where q.rfq_id = r.rfq_id order by q.requested_at desc, q.id desc limit 1;
    if v_req.id is null or v_req.status <> 'approved' or v_req.proposal_id is distinct from v_link.proposal_id or v_req.proposal_version <> v_link.proposal_version then
      raise exception 'approval required or stale';
    end if;
    if v_req.requested_by = new.decided_by then raise exception 'segregation of duties: the approval requester cannot decide'; end if;
    if exists (select 1 from public.fin_approval_steps s where s.request_id = v_req.id and s.acted_by = new.decided_by) then
      raise exception 'segregation of duties: the approver cannot decide';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.fin_negotiation_decision_guard() from public, anon, authenticated, service_role;
drop trigger if exists fin_negotiation_decision_guard on public.fin_decisions;
create trigger fin_negotiation_decision_guard before insert on public.fin_decisions
  for each row execute function public.fin_negotiation_decision_guard();

-- Depois da decisão, a rodada fechada e vinculada acompanha a RFQ: 'decided', com evento e sem divergência.
create or replace function public.fin_negotiation_decision_settle()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r public.fin_negotiation_rounds%rowtype; v_link public.fin_negotiation_proposal_links%rowtype;
begin
  select * into r from public.fin_negotiation_rounds x where x.rfq_id = new.rfq_id and x.state = 'closed' order by x.number desc limit 1;
  if not found then return new; end if;
  select * into v_link from public.fin_negotiation_proposal_links l where l.round_id = r.id and l.proposal_id = new.proposal_id;
  if not found then return new; end if;
  perform public.fin_negotiation_emit(r.id, 'decided', 'company', v_link.provider_id, jsonb_build_object('offer_version', v_link.offer_version), 'decided', null,
    jsonb_build_object('decision', jsonb_build_object('provider_id', v_link.provider_id, 'offer_version', v_link.offer_version, 'via', 'corporate', 'at', now())));
  return new;
end $$;
revoke all on function public.fin_negotiation_decision_settle() from public, anon, authenticated, service_role;
drop trigger if exists fin_negotiation_decision_settle on public.fin_decisions;
create trigger fin_negotiation_decision_settle after insert on public.fin_decisions
  for each row execute function public.fin_negotiation_decision_settle();

-- A contratação fracionada (fin_record_split_award) não passa pela aprovação da mesa nem assenta a rodada:
-- enquanto a RFQ tem rodada rascunho, aberta, em BAFO ou encerrada, ela é recusada. A decisão fracionada com
-- aprovação por grupo (ARA-20) é uma etapa própria; até lá a mesa decide por proposta, pelo caminho corporativo.
create or replace function public.fin_negotiation_award_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform 1 from public.fin_negotiation_rounds x where x.rfq_id = new.rfq_id and x.state in ('draft','open','bafo','closed') for update nowait;
  exception when lock_not_available then
    raise exception 'negotiation decision in progress: try again';
  end;
  if exists (select 1 from public.fin_negotiation_rounds x where x.rfq_id = new.rfq_id and x.state in ('draft','open','bafo','closed')) then
    raise exception 'split award is not available while the rfq has a negotiation: decide through the negotiation or cancel the round';
  end if;
  return new;
end $$;
revoke all on function public.fin_negotiation_award_guard() from public, anon, authenticated, service_role;
drop trigger if exists fin_negotiation_award_guard on public.fin_award_groups;
create trigger fin_negotiation_award_guard before insert on public.fin_award_groups
  for each row execute function public.fin_negotiation_award_guard();

do $$
declare f text;
begin
  foreach f in array array[
    'fin_negotiation_link_proposals(uuid,integer,text)',
    'fin_negotiation_decide_corporate(uuid,uuid,jsonb,text,integer,text)',
    'fin_negotiation_decision_state(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;

insert into public.fin_settings (key, value) values ('schema_version', 'financial-negotiation-corporate-decision-1')
  on conflict (key) do update set value = excluded.value, updated_at = now();

commit;

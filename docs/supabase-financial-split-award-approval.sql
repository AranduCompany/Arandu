-- ARA-20 · Aprovação de grupo para a contratação fracionada (split award).
--
-- Problema: fin_record_split_award recusava integralmente ("approval required:
-- split award not yet supported by policy") quando a política de aprovação da
-- empresa exigia aprovação para qualquer proposta do grupo. A contratação
-- fracionada ficava bloqueada nessas organizações, sem um caminho de aprovação
-- equivalente ao da decisão tradicional (fin_request_approval / fin_record_decision).
--
-- Solução: um pedido de aprovação dedicado ao grupo, com as MESMAS linhas,
-- critérios e justificativa que seriam gravados (mesmo hash de pedido que
-- fin_record_split_award calcula), e a mesma cadeia sequencial de aprovadores
-- do fluxo manual tradicional. fin_record_split_award passa a aceitar quando a
-- política exige aprovação, SE existir um pedido aprovado com o MESMO hash para
-- a mesma RFQ, com a mesma versão da RFQ (sem mudanças entre pedido e gravação)
-- e com segregação de funções (quem pediu a aprovação e quem aprovou não podem
-- ser quem grava o grupo), no mesmo padrão usado pela mesa de negociação (ARA-40,
-- docs/supabase-financial-negotiation-corporate-decision.sql). Sem isso, continua
-- recusando como antes — comportamento inalterado para quem não precisa de
-- aprovação, e para toda a cobertura de tests/database/financial-split-award.sql.
--
-- Aditiva: duas tabelas novas (pedidos e etapas, espelhando fin_approval_requests
-- / fin_approval_steps) e fin_record_split_award é substituída pela mesma
-- assinatura, só com o bloqueio de política aliviado pelo novo caminho.
-- Rollback: docs/rollback/supabase-financial-split-award-approval.rollback.sql

begin;

create table if not exists public.fin_award_approval_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  rfq_id uuid not null,
  rfq_updated_at timestamptz not null,
  request_hash text not null check (length(request_hash) = 64),
  lines jsonb not null check (jsonb_typeof(lines) = 'array'),
  demanded_amount numeric(18,2) not null check (demanded_amount >= 0.01 and demanded_amount <= 1000000000000),
  requested_by uuid not null references auth.users(id),
  requested_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending','approved','rejected','changes_requested','cancelled')),
  rationale text not null check (length(rationale) between 1 and 4000),
  resolved_at timestamptz,
  unique (organization_id, id),
  foreign key (organization_id, rfq_id) references public.fin_rfqs(organization_id, id)
);
create unique index if not exists fin_award_approval_one_pending on public.fin_award_approval_requests(rfq_id) where status = 'pending';
create index if not exists fin_award_approval_org_inbox on public.fin_award_approval_requests(organization_id, status, requested_at desc);
create index if not exists fin_award_approval_hash_idx on public.fin_award_approval_requests(rfq_id, request_hash);

create table if not exists public.fin_award_approval_steps (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.fin_award_approval_requests(id),
  position integer not null check (position between 1 and 5),
  approver_id uuid not null references auth.users(id),
  status text not null default 'pending' check (status in ('pending','approved','rejected','changes_requested')),
  comment text check (comment is null or length(comment) <= 2000),
  acted_at timestamptz,
  unique(request_id, position),
  unique(request_id, approver_id)
);
create index if not exists fin_award_approval_step_inbox on public.fin_award_approval_steps(approver_id, status, request_id);

alter table public.fin_award_approval_requests enable row level security;
alter table public.fin_award_approval_requests force row level security;
alter table public.fin_award_approval_steps enable row level security;
alter table public.fin_award_approval_steps force row level security;
revoke all on public.fin_award_approval_requests, public.fin_award_approval_steps from anon, authenticated;
grant select on public.fin_award_approval_requests, public.fin_award_approval_steps to authenticated;
drop policy if exists fin_award_approval_request_read on public.fin_award_approval_requests;
create policy fin_award_approval_request_read on public.fin_award_approval_requests for select to authenticated
  using (public.fin_has_role(organization_id));
drop policy if exists fin_award_approval_step_read on public.fin_award_approval_steps;
create policy fin_award_approval_step_read on public.fin_award_approval_steps for select to authenticated
  using (exists (select 1 from public.fin_award_approval_requests r where r.id = request_id and public.fin_has_role(r.organization_id)));

-- Hash idêntico ao que fin_record_split_award calcula sobre o mesmo pedido: liga
-- aprovação e gravação sem repetição do cliente nem campo extra confiado ao banco.
create or replace function public.fin_award_request_hash(p_lines jsonb, p_criteria jsonb, p_rationale text)
returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(jsonb_build_object('lines', p_lines, 'criteria', coalesce(p_criteria, '{}'::jsonb),
    'rationale', p_rationale)::text, 'UTF8')), 'hex');
$$;

-- 1) Pedido: valida as linhas como fin_record_split_award validaria (aceite,
-- limites, versão, soma = demanda), sem gravar nada em fin_award_groups/_lines.
create or replace function public.fin_request_award_approval(
  p_rfq uuid, p_lines jsonb, p_approvers uuid[], p_rationale text, p_criteria jsonb default '{}'::jsonb
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid; v_status text; v_demand_text text; v_demand numeric; v_updated timestamptz;
  v_line jsonb; v_proposal public.fin_proposals%rowtype; v_terms jsonb; v_version integer;
  v_offered numeric; v_min numeric; v_max numeric; v_currency text; v_amount numeric; v_sum numeric := 0;
  v_actor uuid; v_position integer := 0; v_id uuid;
begin
  select organization_id, status, updated_at, demand->>'amount' into v_org, v_status, v_updated, v_demand_text
    from public.fin_rfqs where id = p_rfq for update;
  if v_org is null then raise exception 'rfq not found'; end if;
  if not public.fin_has_role(v_org, array['admin','finance_manager']) then raise exception 'forbidden'; end if;
  if v_status not in ('collecting', 'comparing') then raise exception 'invalid state'; end if;
  if exists (select 1 from public.fin_decisions where rfq_id = p_rfq) then raise exception 'decision already recorded for rfq'; end if;
  if exists (select 1 from public.fin_award_groups where rfq_id = p_rfq) then raise exception 'award group already recorded for rfq'; end if;
  if exists (select 1 from public.fin_award_approval_requests where rfq_id = p_rfq and status = 'pending') then raise exception 'award approval pending'; end if;

  if jsonb_typeof(coalesce(p_lines, 'null'::jsonb)) is distinct from 'array' then raise exception 'invalid lines'; end if;
  if jsonb_array_length(p_lines) not between 1 and 10 then raise exception 'invalid line count'; end if;
  if jsonb_typeof(coalesce(p_criteria, 'null'::jsonb)) is distinct from 'object' then raise exception 'invalid criteria'; end if;
  if length(trim(coalesce(p_rationale,''))) not between 1 and 4000 then raise exception 'invalid approval request'; end if;
  if coalesce(array_length(p_approvers,1),0) not between 1 and 5 then raise exception 'invalid approval request'; end if;

  if v_demand_text is null then raise exception 'demand amount missing'; end if;
  v_demand := v_demand_text::numeric;
  if v_demand < 0.01 or v_demand > 1000000000000 or round(v_demand, 2) <> v_demand then raise exception 'invalid demand amount'; end if;

  if (select count(distinct e->>'proposal_id') from jsonb_array_elements(p_lines) e) <> jsonb_array_length(p_lines) then
    raise exception 'duplicate proposal';
  end if;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    select * into v_proposal from public.fin_proposals
      where id = (v_line->>'proposal_id')::uuid and rfq_id = p_rfq and buyer_organization_id = v_org
        and status in ('submitted', 'revised');
    if v_proposal.id is null then raise exception 'proposal not eligible'; end if;
    v_version := (v_line->>'version')::integer;
    if v_proposal.current_version <> v_version then raise exception 'proposal version changed'; end if;
    select terms into v_terms from public.fin_proposal_versions where proposal_id = v_proposal.id and version = v_version;
    if v_terms is null then raise exception 'proposal version not found'; end if;
    if v_terms->>'accepts_partial_award' is distinct from 'true' then raise exception 'partial award not accepted by institution'; end if;
    v_currency := coalesce(v_terms->>'currency', 'BRL');
    if v_currency <> 'BRL' then raise exception 'award currency mismatch'; end if;
    v_offered := (v_terms->>'offered_amount')::numeric;
    v_min := (v_terms->>'min_award_amount')::numeric;
    v_max := nullif(v_terms->>'max_award_amount', '')::numeric;
    if v_offered is null or v_min is null then raise exception 'institution limits not declared'; end if;
    if round(v_min, 2) <> v_min or round(v_offered, 2) <> v_offered or (v_max is not null and round(v_max, 2) <> v_max) then
      raise exception 'institution limits invalid';
    end if;
    if v_min < 0.01 or v_offered < v_min or (v_max is not null and v_max < v_min) then raise exception 'institution limits invalid'; end if;
    v_amount := (v_line->>'amount')::numeric;
    if v_amount is null or v_amount < 0.01 or v_amount > 1000000000000 or round(v_amount, 2) <> v_amount then
      raise exception 'invalid line amount';
    end if;
    if v_amount < v_min then raise exception 'below institution minimum'; end if;
    if v_amount > v_offered then raise exception 'exceeds offered amount'; end if;
    if v_max is not null and v_amount > v_max then raise exception 'above institution maximum'; end if;
    v_sum := v_sum + v_amount;
  end loop;
  if v_sum <> v_demand then raise exception 'allocation must equal demand'; end if;

  foreach v_actor in array p_approvers loop
    if v_actor = auth.uid() or not exists (select 1 from public.fin_members m where m.organization_id = v_org and m.user_id = v_actor
        and m.role in ('admin','finance_manager','analyst','viewer')) then
      raise exception 'invalid approver';
    end if;
    if p_approvers[1:v_position] @> array[v_actor] then raise exception 'duplicate approver'; end if;
    v_position := v_position + 1;
  end loop;

  insert into public.fin_award_approval_requests (organization_id, rfq_id, rfq_updated_at, request_hash, lines,
      demanded_amount, requested_by, rationale)
    values (v_org, p_rfq, v_updated, public.fin_award_request_hash(p_lines, p_criteria, p_rationale), p_lines,
      v_demand, auth.uid(), trim(p_rationale))
    returning id into v_id;
  for v_position in 1..array_length(p_approvers,1) loop
    insert into public.fin_award_approval_steps(request_id, position, approver_id) values (v_id, v_position, p_approvers[v_position]);
  end loop;
  insert into public.fin_events (organization_id, entity_type, entity_id, event_type, actor_id, metadata)
    values (v_org, 'rfq', p_rfq, 'award_approval_requested', auth.uid(), jsonb_build_object('request_id', v_id, 'steps', array_length(p_approvers,1)));
  return v_id;
end $$;

-- 2) Votação sequencial, igual ao fluxo manual tradicional (fin_act_on_approval).
create or replace function public.fin_act_on_award_approval(
  p_request uuid, p_action text, p_comment text default null
) returns text language plpgsql security definer set search_path = '' as $$
declare v_request public.fin_award_approval_requests%rowtype; v_step public.fin_award_approval_steps%rowtype; v_updated timestamptz; v_status text;
begin
  select * into v_request from public.fin_award_approval_requests where id = p_request;
  if not found then raise exception 'approval not found'; end if;
  perform 1 from public.fin_rfqs where id = v_request.rfq_id for update;
  select * into v_request from public.fin_award_approval_requests where id = p_request for update;
  if not public.fin_has_role(v_request.organization_id) then raise exception 'forbidden'; end if;
  if v_request.status <> 'pending' then raise exception 'approval not pending'; end if;
  if p_action not in ('approved','rejected','changes_requested') then raise exception 'invalid approval action'; end if;
  if p_action <> 'approved' and length(trim(coalesce(p_comment,''))) < 3 then raise exception 'approval comment required'; end if;
  select updated_at into v_updated from public.fin_rfqs where id = v_request.rfq_id;
  if v_updated is distinct from v_request.rfq_updated_at then raise exception 'approval stale'; end if;
  if exists (select 1 from public.fin_award_groups where rfq_id = v_request.rfq_id) or exists (select 1 from public.fin_decisions where rfq_id = v_request.rfq_id) then
    raise exception 'approval stale';
  end if;
  select * into v_step from public.fin_award_approval_steps where request_id = p_request and status = 'pending' order by position limit 1 for update;
  if not found or v_step.approver_id <> auth.uid() or v_request.requested_by = auth.uid() then raise exception 'forbidden'; end if;
  update public.fin_award_approval_steps set status = p_action, comment = nullif(trim(coalesce(p_comment,'')),''), acted_at = now() where id = v_step.id;
  v_status := case when p_action = 'approved' and exists (select 1 from public.fin_award_approval_steps where request_id = p_request and status = 'pending') then 'pending' else p_action end;
  if v_status <> 'pending' then update public.fin_award_approval_requests set status = v_status, resolved_at = now() where id = p_request; end if;
  insert into public.fin_events (organization_id, entity_type, entity_id, event_type, actor_id, metadata)
    values (v_request.organization_id, 'rfq', v_request.rfq_id, 'award_approval_' || p_action, auth.uid(), jsonb_build_object('request_id', p_request, 'step', v_step.position));
  return v_status;
end $$;

create or replace function public.fin_cancel_award_approval(p_request uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_request public.fin_award_approval_requests%rowtype;
begin
  select * into v_request from public.fin_award_approval_requests where id = p_request;
  if not found then raise exception 'approval not found'; end if;
  perform 1 from public.fin_rfqs where id = v_request.rfq_id for update;
  select * into v_request from public.fin_award_approval_requests where id = p_request for update;
  if not public.fin_has_role(v_request.organization_id, array['admin','finance_manager']) then raise exception 'forbidden'; end if;
  if v_request.status <> 'pending' then raise exception 'approval not pending'; end if;
  update public.fin_award_approval_requests set status = 'cancelled', resolved_at = now() where id = p_request;
  insert into public.fin_events (organization_id, entity_type, entity_id, event_type, actor_id, metadata)
    values (v_request.organization_id, 'rfq', v_request.rfq_id, 'award_approval_cancelled', auth.uid(), jsonb_build_object('request_id', p_request));
end $$;

-- 3) fin_record_split_award: mesma assinatura e mesmo comportamento quando
-- nenhuma linha exige aprovação. Quando alguma exige, aceita se houver um
-- pedido aprovado com o MESMO hash de pedido, a MESMA RFQ (sem mudança desde o
-- pedido) e segregação de funções (quem pediu ou aprovou não pode gravar).
create or replace function public.fin_record_split_award(
  p_rfq uuid, p_idempotency_key text, p_lines jsonb,
  p_criteria jsonb default '{}'::jsonb, p_rationale text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid; v_status text; v_demand_text text; v_demand numeric; v_hash text; v_updated timestamptz;
  v_existing public.fin_award_groups%rowtype; v_group uuid; v_line jsonb; v_proposal public.fin_proposals%rowtype;
  v_terms jsonb; v_submitted timestamptz; v_version integer; v_amount numeric; v_offered numeric; v_min numeric; v_max numeric;
  v_currency text; v_eval jsonb; v_sum numeric := 0; v_rows jsonb := '[]'::jsonb; v_ids uuid[];
  v_needs_approval boolean := false; v_approval public.fin_award_approval_requests%rowtype;
begin
  select organization_id, status, demand->>'amount', updated_at into v_org, v_status, v_demand_text, v_updated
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

    -- Política que exige aprovação passa a precisar de um pedido aprovado por grupo (abaixo); não bloqueia mais sempre.
    v_eval := public.fin_policy_evaluate(p_rfq, v_proposal.id, '{}'::jsonb);
    if coalesce((v_eval->>'approval_required')::boolean, false) then
      v_needs_approval := true;
    end if;

    v_sum := v_sum + v_amount;
    v_rows := v_rows || jsonb_build_array(jsonb_build_object(
      'proposal_id', v_proposal.id, 'version', v_version, 'provider_id', v_proposal.provider_id,
      'amount', v_amount, 'offered', v_offered, 'min', v_min, 'max', v_max,
      'terms', v_terms, 'submitted_at', v_submitted));
  end loop;

  if v_sum <> v_demand then raise exception 'allocation must equal demand'; end if;

  if v_needs_approval then
    select * into v_approval from public.fin_award_approval_requests
      where organization_id = v_org and rfq_id = p_rfq and request_hash = v_hash
      order by requested_at desc limit 1;
    if v_approval.id is null or v_approval.status <> 'approved' or v_approval.rfq_updated_at is distinct from v_updated then
      raise exception 'approval required: request award approval first';
    end if;
    if v_approval.requested_by = auth.uid() then raise exception 'segregation of duties: the approval requester cannot record the award'; end if;
    if exists (select 1 from public.fin_award_approval_steps s where s.request_id = v_approval.id and s.approver_id = auth.uid()) then
      raise exception 'segregation of duties: the approver cannot record the award';
    end if;
  end if;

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
      jsonb_build_object('award_group_id', v_group, 'lines', jsonb_array_length(v_rows), 'total', v_sum, 'approval_request_id', v_approval.id));
  return v_group;
end $$;

revoke all on function public.fin_award_request_hash(jsonb,jsonb,text) from public, anon;
grant execute on function public.fin_award_request_hash(jsonb,jsonb,text) to authenticated, service_role;
revoke all on function public.fin_request_award_approval(uuid,jsonb,uuid[],text,jsonb) from public, anon;
grant execute on function public.fin_request_award_approval(uuid,jsonb,uuid[],text,jsonb) to authenticated, service_role;
revoke all on function public.fin_act_on_award_approval(uuid,text,text) from public, anon;
grant execute on function public.fin_act_on_award_approval(uuid,text,text) to authenticated, service_role;
revoke all on function public.fin_cancel_award_approval(uuid) from public, anon;
grant execute on function public.fin_cancel_award_approval(uuid) to authenticated, service_role;
revoke all on function public.fin_record_split_award(uuid, text, jsonb, jsonb, text) from public, anon;
grant execute on function public.fin_record_split_award(uuid, text, jsonb, jsonb, text) to authenticated, service_role;

-- Catálogo de exportação: inclui os pedidos e etapas de aprovação de grupo.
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
    ('spend_reconciliations', 'select * from public.fin_spend_reconciliations where organization_id = $1');
$$;
revoke all on function public.fin_governance_export_datasets() from public,anon,authenticated;

insert into public.fin_settings(key,value) values ('schema_version', 'financial-split-award-approval-1') on conflict(key) do update set value=excluded.value,updated_at=now();

commit;

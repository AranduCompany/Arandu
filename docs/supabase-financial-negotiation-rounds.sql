-- ARA-36 · Persistência segura das rodadas de negociação (mesa de crédito).
-- Espelha as regras de lib/finance/negotiation-rounds.mjs (a especificação executável).
-- Aditiva: cria tabelas, funções e triggers novas; não altera tabelas existentes.
-- Nenhuma migration é aplicada em hospedagem por esta entrega.
--
-- Garantias:
-- - Só a empresa (admin/finance_manager) publica, contrapõe, abre BAFO, encerra, aprova,
--   decide e cancela. Instituição só age pelo próprio provedor (admin/provider_user).
-- - Concorrência por versão: comando com versão esperada diferente é recusado.
-- - Idempotência ligada ao ator, à operação e ao conteúdo: reuso com outro conteúdo ou de
--   outro ator é recusado; repetição idêntica devolve o resultado sem novo evento.
-- - Só solicitações de crédito; condições suportadas (valor, taxa, tarifa, prazo,
--   amortização); carência e indexador recusados.
-- - Toda oferta declara todas as condições; BAFO não omite nem piora custo/valor/fixas.
-- - Prazo autoritativo: após o vencimento, rodada aberta/BAFO é fechada por evento de sistema.
-- - Aprovação confere com a oferta exata, a revisão da RFQ e o marcador da política vigente.
-- - Histórico, ofertas, contrapropostas e aprovações são append-only; rodada tem transições
--   validadas no banco e campos imutáveis.
-- - Visão por papel: instituição vê só o próprio e eventos de rodada; não convidada ou rodada
--   em rascunho recebe {"visible": false}.

begin;

-- ---------------------------------------------------------------------------
-- Tabelas
-- ---------------------------------------------------------------------------

create table if not exists public.fin_negotiation_rounds (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.fin_organizations(id),
  rfq_id uuid not null,
  number integer not null check (number >= 1),
  rfq_revision integer not null check (rfq_revision >= 1),
  state text not null check (state in ('draft','open','bafo','closed','decided','cancelled')),
  version integer not null default 0 check (version >= 0),
  deadline timestamptz not null,
  institutions uuid[] not null check (cardinality(institutions) >= 1),
  eligible uuid[] not null default '{}',
  approval_required boolean not null default true,
  decision jsonb check (decision is null or jsonb_typeof(decision) = 'object'),
  cancel_reason text check (cancel_reason is null or length(cancel_reason) between 1 and 500),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (rfq_id, number),
  foreign key (organization_id, rfq_id) references public.fin_rfqs(organization_id, id)
);

create table if not exists public.fin_negotiation_round_institutions (
  round_id uuid not null references public.fin_negotiation_rounds(id) on delete cascade,
  organization_id uuid not null references public.fin_organizations(id),
  provider_id uuid not null,
  provider_organization_id uuid not null references public.fin_organizations(id),
  primary key (round_id, provider_id),
  unique (round_id, provider_organization_id)
);

create table if not exists public.fin_negotiation_commands (
  scope text not null,
  command_id text not null check (length(command_id) between 1 and 120),
  actor_id uuid not null references auth.users(id),
  op text not null check (length(op) between 1 and 40),
  fingerprint text not null,
  result text not null,
  created_at timestamptz not null default now(),
  primary key (scope, command_id)
);

create table if not exists public.fin_negotiation_events (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references public.fin_negotiation_rounds(id) on delete cascade,
  seq integer not null check (seq >= 1),
  type text not null,
  provider_id uuid,
  entry jsonb not null check (jsonb_typeof(entry) = 'object'),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (round_id, seq)
);

create table if not exists public.fin_negotiation_offers (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references public.fin_negotiation_rounds(id) on delete cascade,
  provider_id uuid not null,
  version integer not null check (version >= 1),
  kind text not null check (kind in ('offer','counter_response','bafo')),
  terms jsonb not null check (jsonb_typeof(terms) = 'object'),
  rfq_revision integer not null check (rfq_revision >= 1),
  counter_id text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (round_id, provider_id, version)
);

create table if not exists public.fin_negotiation_counters (
  round_id uuid not null references public.fin_negotiation_rounds(id) on delete cascade,
  id text not null,
  provider_id uuid not null,
  number integer not null check (number >= 1),
  terms jsonb not null check (jsonb_typeof(terms) = 'object'),
  based_on_version integer not null check (based_on_version >= 1),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  primary key (round_id, id),
  unique (round_id, provider_id, number)
);

create table if not exists public.fin_negotiation_approvals (
  id uuid primary key,
  round_id uuid not null references public.fin_negotiation_rounds(id) on delete cascade,
  provider_id uuid not null,
  offer_version integer not null check (offer_version >= 1),
  rfq_revision integer not null check (rfq_revision >= 1),
  policy_marker text not null check (length(policy_marker) between 1 and 80),
  status text not null check (status in ('approved','rejected')),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create index if not exists fin_negotiation_rounds_rfq_idx on public.fin_negotiation_rounds (organization_id, rfq_id, number);
create index if not exists fin_negotiation_events_round_idx on public.fin_negotiation_events (round_id, seq);
create index if not exists fin_negotiation_offers_round_idx on public.fin_negotiation_offers (round_id, provider_id, version);
create index if not exists fin_negotiation_approvals_round_idx on public.fin_negotiation_approvals (round_id, provider_id);

-- ---------------------------------------------------------------------------
-- Imutabilidade e transições
-- ---------------------------------------------------------------------------

create or replace function public.fin_negotiation_demo_reset()
returns boolean language sql stable set search_path = '' as $$
  select current_user = 'service_role'
    and exists (select 1 from public.fin_settings where key = 'deployment_environment' and value = 'demo');
$$;
revoke all on function public.fin_negotiation_demo_reset() from public, anon, authenticated;

create or replace function public.fin_negotiation_append_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' and public.fin_negotiation_demo_reset() then return old; end if;
  raise exception 'negotiation history is append-only';
end $$;

drop trigger if exists fin_negotiation_events_append_only on public.fin_negotiation_events;
create trigger fin_negotiation_events_append_only before update or delete on public.fin_negotiation_events
  for each row execute function public.fin_negotiation_append_only();
drop trigger if exists fin_negotiation_offers_append_only on public.fin_negotiation_offers;
create trigger fin_negotiation_offers_append_only before update or delete on public.fin_negotiation_offers
  for each row execute function public.fin_negotiation_append_only();
drop trigger if exists fin_negotiation_counters_append_only on public.fin_negotiation_counters;
create trigger fin_negotiation_counters_append_only before update or delete on public.fin_negotiation_counters
  for each row execute function public.fin_negotiation_append_only();
drop trigger if exists fin_negotiation_approvals_append_only on public.fin_negotiation_approvals;
create trigger fin_negotiation_approvals_append_only before update or delete on public.fin_negotiation_approvals
  for each row execute function public.fin_negotiation_append_only();
drop trigger if exists fin_negotiation_commands_append_only on public.fin_negotiation_commands;
create trigger fin_negotiation_commands_append_only before update or delete on public.fin_negotiation_commands
  for each row execute function public.fin_negotiation_append_only();
drop trigger if exists fin_negotiation_round_institutions_append_only on public.fin_negotiation_round_institutions;
create trigger fin_negotiation_round_institutions_append_only before update or delete on public.fin_negotiation_round_institutions
  for each row execute function public.fin_negotiation_append_only();

create or replace function public.fin_negotiation_round_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if public.fin_negotiation_demo_reset() then return old; end if;
    raise exception 'negotiation rounds are not deletable';
  end if;
  if new.id is distinct from old.id or new.organization_id is distinct from old.organization_id
    or new.rfq_id is distinct from old.rfq_id or new.number is distinct from old.number
    or new.rfq_revision is distinct from old.rfq_revision or new.deadline is distinct from old.deadline
    or new.institutions is distinct from old.institutions or new.approval_required is distinct from old.approval_required
    or new.created_by is distinct from old.created_by or new.created_at is distinct from old.created_at then
    raise exception 'round identity is immutable';
  end if;
  if new.version <= old.version then raise exception 'round version must advance'; end if;
  if old.state in ('decided','cancelled') then raise exception 'round is final'; end if;
  if old.decision is not null and new.decision is distinct from old.decision then raise exception 'decision is immutable'; end if;
  if new.state is distinct from old.state and not (
       (old.state = 'draft' and new.state = 'open')
    or (old.state = 'open' and new.state in ('bafo','closed','cancelled'))
    or (old.state = 'bafo' and new.state in ('closed','cancelled'))
    or (old.state = 'closed' and new.state in ('decided','cancelled'))) then
    raise exception 'invalid round transition';
  end if;
  return new;
end $$;

drop trigger if exists fin_negotiation_rounds_guard on public.fin_negotiation_rounds;
create trigger fin_negotiation_rounds_guard before update or delete on public.fin_negotiation_rounds
  for each row execute function public.fin_negotiation_round_guard();

-- ---------------------------------------------------------------------------
-- Regras puras (espelho de negotiation-rounds.mjs)
-- ---------------------------------------------------------------------------

-- Condições suportadas: mesmas regras de validateScheduleInput (crédito).
create or replace function public.fin_negotiation_validate_terms(p jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare k text; v_amount numeric; v_rate numeric; v_fees numeric; v_term numeric; v_amort text;
begin
  if jsonb_typeof(coalesce(p, 'null'::jsonb)) is distinct from 'object' then raise exception 'invalid terms'; end if;
  if p ?| array['grace_months','index'] then raise exception 'term outside scope: carência e indexador não são suportados'; end if;
  for k in select jsonb_object_keys(p) loop
    if k not in ('offered_amount','interest_rate_month','fees_amount','term_months','amortization') then
      raise exception 'unknown term: %', k;
    end if;
  end loop;
  foreach k in array array['offered_amount','interest_rate_month','fees_amount','term_months','amortization'] loop
    if p->k is null or jsonb_typeof(p->k) = 'null' then raise exception 'missing term: %', k; end if;
  end loop;
  if jsonb_typeof(p->'offered_amount') <> 'number' or jsonb_typeof(p->'interest_rate_month') <> 'number'
    or jsonb_typeof(p->'fees_amount') <> 'number' or jsonb_typeof(p->'term_months') <> 'number'
    or jsonb_typeof(p->'amortization') <> 'string' then
    raise exception 'invalid term type';
  end if;
  v_amount := (p->>'offered_amount')::numeric;
  v_rate := (p->>'interest_rate_month')::numeric;
  v_fees := (p->>'fees_amount')::numeric;
  v_term := (p->>'term_months')::numeric;
  v_amort := lower(btrim(p->>'amortization'));
  if v_amount <= 0 or v_amount > 1000000000000 or scale(trim_scale(v_amount)) > 2 then raise exception 'invalid offered_amount'; end if;
  if v_rate < 0 or v_rate > 1000 or scale(trim_scale(v_rate)) > 28 then raise exception 'invalid interest_rate_month'; end if;
  if v_fees < 0 or v_fees > 1000000000000 or scale(trim_scale(v_fees)) > 2 then raise exception 'invalid fees_amount'; end if;
  if v_term <> trunc(v_term) or v_term < 1 or v_term > 600 then raise exception 'invalid term_months'; end if;
  if v_amort not in ('price','sac','bullet') then raise exception 'unsupported amortization'; end if;
  return jsonb_build_object(
    'offered_amount', trim_scale(v_amount),
    'interest_rate_month', trim_scale(v_rate),
    'fees_amount', trim_scale(v_fees),
    'term_months', v_term::integer,
    'amortization', v_amort
  );
end $$;

-- Lista o que a oferta final piora em relação à última oferta (vazio = não piora).
create or replace function public.fin_negotiation_worse_on_bafo(p_last jsonb, p_next jsonb)
returns text[] language plpgsql immutable set search_path = '' as $$
declare v text[] := '{}';
begin
  if (p_next->>'interest_rate_month')::numeric > (p_last->>'interest_rate_month')::numeric then v := array_append(v, 'interest_rate_month'); end if;
  if (p_next->>'fees_amount')::numeric > (p_last->>'fees_amount')::numeric then v := array_append(v, 'fees_amount'); end if;
  if (p_next->>'offered_amount')::numeric < (p_last->>'offered_amount')::numeric then v := array_append(v, 'offered_amount'); end if;
  if (p_next->>'term_months')::numeric <> (p_last->>'term_months')::numeric then v := array_append(v, 'term_months (condição fixa)'); end if;
  if (p_next->>'amortization') <> (p_last->>'amortization') then v := array_append(v, 'amortization (condição fixa)'); end if;
  return v;
end $$;

-- Marcador da política de aprovação vigente da organização.
create or replace function public.fin_negotiation_policy_marker(p_org uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select max(updated_at)::text from public.fin_approval_policies where organization_id = p_org), 'none');
$$;

create or replace function public.fin_negotiation_policy_required(p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select required_for_decision from public.fin_approval_policies where organization_id = p_org), false);
$$;

-- Contraproposta aberta: sem resposta e sem contraproposta posterior da mesma instituição.
create or replace function public.fin_negotiation_counter_status(p_round uuid, p_counter text, p_provider uuid, p_number integer)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when exists (select 1 from public.fin_negotiation_offers o where o.round_id = p_round and o.counter_id = p_counter) then 'answered'
    when exists (select 1 from public.fin_negotiation_counters c where c.round_id = p_round and c.provider_id = p_provider and c.number > p_number) then 'superseded'
    else 'open'
  end;
$$;

-- ---------------------------------------------------------------------------
-- Núcleo de execução: idempotência, carregamento, settle e emissão de eventos
-- ---------------------------------------------------------------------------

-- Retorna o resultado de um comando já aplicado (replay), ou null se é novo.
create or replace function public.fin_negotiation_replay(p_scope text, p_command text, p_op text, p_payload jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare v record;
begin
  if p_command is null or length(btrim(p_command)) = 0 or length(p_command) > 120 then raise exception 'command id required'; end if;
  select c.fingerprint, c.actor_id, c.result into v from public.fin_negotiation_commands c where c.scope = p_scope and c.command_id = p_command;
  if not found then return null; end if;
  if v.actor_id is distinct from auth.uid() or v.fingerprint <> md5(p_op || ':' || p_payload::text) then
    raise exception 'command id reused with different content or actor';
  end if;
  return v.result;
end $$;

create or replace function public.fin_negotiation_remember(p_scope text, p_command text, p_op text, p_payload jsonb, p_result text)
returns void language sql security definer set search_path = '' as $$
  insert into public.fin_negotiation_commands(scope, command_id, actor_id, op, fingerprint, result)
    values (p_scope, p_command, auth.uid(), p_op, md5(p_op || ':' || p_payload::text), p_result);
$$;

-- Grava um evento e avança a versão. A rodada deve estar travada pelo chamador.
create or replace function public.fin_negotiation_emit(p_round uuid, p_type text, p_actor text, p_provider uuid, p_fields jsonb, p_to text, p_command text, p_patch jsonb default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_state text; v_version integer; v_seq integer; v_at timestamptz := now(); v_entry jsonb;
begin
  select state, version into v_state, v_version from public.fin_negotiation_rounds where id = p_round;
  v_seq := v_version + 1;
  v_entry := jsonb_build_object('seq', v_seq, 'type', p_type, 'actor', p_actor, 'at', v_at, 'from', v_state, 'to', p_to, 'command_id', p_command)
    || coalesce(p_fields, '{}'::jsonb);
  if p_provider is not null then v_entry := v_entry || jsonb_build_object('provider_id', p_provider); end if;
  insert into public.fin_negotiation_events(round_id, seq, type, provider_id, entry, created_by)
    values (p_round, v_seq, p_type, p_provider, v_entry, auth.uid());
  -- Uma única atualização: estado, versão e campos do comando mudam juntos (o trigger exige versão crescente).
  update public.fin_negotiation_rounds set
      state = p_to,
      version = v_seq,
      updated_at = v_at,
      eligible = case when p_patch ? 'eligible' then array(select jsonb_array_elements_text(p_patch->'eligible'))::uuid[] else eligible end,
      decision = case when p_patch ? 'decision' then p_patch->'decision' else decision end,
      cancel_reason = case when p_patch ? 'cancel_reason' then p_patch->>'cancel_reason' else cancel_reason end
    where id = p_round;
  return v_seq;
end $$;

-- Carrega e trava a rodada, aplica o controle de versão e fecha por prazo vencido (evento de sistema).
create or replace function public.fin_negotiation_load(p_round uuid, p_expected integer)
returns public.fin_negotiation_rounds language plpgsql security definer set search_path = '' as $$
declare r public.fin_negotiation_rounds%rowtype; v_rev integer;
begin
  select * into r from public.fin_negotiation_rounds where id = p_round for update;
  if not found then raise exception 'round not found'; end if;
  if p_expected is not null and p_expected <> r.version then
    raise exception 'round version changed: expected %, current %', p_expected, r.version;
  end if;
  if r.state in ('open','bafo') and now() >= r.deadline then
    perform public.fin_negotiation_emit(p_round, 'closed', 'system', null, jsonb_build_object('reason', 'prazo vencido'), 'closed', null);
    select * into r from public.fin_negotiation_rounds where id = p_round;
  end if;
  return r;
end $$;

-- Revisão e status da RFQ precisam conferir com a rodada.
create or replace function public.fin_negotiation_check_rfq(p_round public.fin_negotiation_rounds, p_mutating boolean)
returns void language plpgsql stable security definer set search_path = '' as $$
declare v_rev integer; v_status text;
begin
  select revision, status into v_rev, v_status from public.fin_rfqs where id = p_round.rfq_id;
  if v_rev is distinct from p_round.rfq_revision then raise exception 'rfq revision changed: reopen the round'; end if;
  if p_mutating and v_status not in ('open','collecting','comparing') then raise exception 'rfq does not accept negotiation'; end if;
end $$;

-- Institução: convidada com oferta do provedor e papel de provedor na organização convidada.
create or replace function public.fin_negotiation_provider_org(p_round uuid, p_provider uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select ri.provider_organization_id from public.fin_negotiation_round_institutions ri
   where ri.round_id = p_round and ri.provider_id = p_provider;
$$;

-- ---------------------------------------------------------------------------
-- Comandos (RPC). Todos exigem usuário autenticado e checam papel antes de agir.
-- ---------------------------------------------------------------------------

create or replace function public.fin_negotiation_create(p_rfq uuid, p_number integer, p_deadline timestamptz, p_institutions uuid[], p_approval_required boolean, p_command text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_org uuid; v_product text; v_status text; v_rev integer; v_id uuid := gen_random_uuid(); v_prev text; v_orgs uuid[] := '{}'; v_provider uuid; v_porg uuid; i integer;
  v_payload jsonb; v_now timestamptz := now();
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  select organization_id, product, status, revision into v_org, v_product, v_status, v_rev from public.fin_rfqs where id = p_rfq for update;
  if v_org is null then raise exception 'rfq not found'; end if;
  v_payload := jsonb_build_object('actor', 'company', 'rfq', p_rfq, 'revision', v_rev, 'number', p_number, 'deadline', p_deadline, 'institutions', to_jsonb(coalesce(p_institutions, '{}'::uuid[])) , 'approval_required', coalesce(p_approval_required, true));
  v_prev := public.fin_negotiation_replay('rfq:' || p_rfq::text, p_command, 'create', v_payload);
  if v_prev is not null then return v_prev::uuid; end if;
  if not public.fin_has_role(v_org, array['admin','finance_manager']) then raise exception 'forbidden'; end if;
  if v_product <> 'credit' then raise exception 'negotiation rounds support credit requests only'; end if;
  if v_status not in ('open','collecting','comparing') then raise exception 'rfq state does not allow rounds'; end if;
  if p_number is null or p_number < 1 then raise exception 'invalid round number'; end if;
  if p_deadline is null or p_deadline <= v_now then raise exception 'deadline must be in the future'; end if;
  if p_institutions is null or cardinality(p_institutions) < 1 then raise exception 'institutions required'; end if;
  foreach v_provider in array p_institutions loop
    select i.provider_organization_id into v_porg from public.fin_rfq_invites i
      where i.rfq_id = p_rfq and i.provider_id = v_provider and i.status = 'accepted' and i.provider_organization_id is not null;
    if v_porg is null then raise exception 'institution not invited and accepted'; end if;
    v_orgs := v_orgs || v_porg;
  end loop;
  insert into public.fin_negotiation_rounds(id, organization_id, rfq_id, number, rfq_revision, state, version, deadline, institutions, approval_required, created_by, created_at, updated_at)
    values (v_id, v_org, p_rfq, p_number, v_rev, 'draft', 0, p_deadline, p_institutions, coalesce(p_approval_required, true), auth.uid(), v_now, v_now);
  for i in 1..cardinality(p_institutions) loop
    insert into public.fin_negotiation_round_institutions(round_id, organization_id, provider_id, provider_organization_id)
      values (v_id, v_org, p_institutions[i], v_orgs[i]);
  end loop;
  perform public.fin_negotiation_emit(v_id, 'created', 'company', null, jsonb_build_object('rfq_revision', v_rev), 'draft', null);
  perform public.fin_negotiation_remember('rfq:' || p_rfq::text, p_command, 'create', v_payload, v_id::text);
  return v_id;
end $$;

create or replace function public.fin_negotiation_publish(p_round uuid, p_expected integer, p_command text)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.fin_negotiation_rounds%rowtype; v_prev text; v_payload jsonb := jsonb_build_object('actor', 'company');
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  v_prev := public.fin_negotiation_replay(p_round::text, p_command, 'publish', v_payload);
  if v_prev is not null then return v_prev; end if;
  select * into r from public.fin_negotiation_rounds where id = p_round for update;
  if not found then raise exception 'round not found'; end if;
  if not public.fin_has_role(r.organization_id, array['admin','finance_manager']) then raise exception 'forbidden'; end if;
  r := public.fin_negotiation_load(p_round, p_expected);
  if r.state <> 'draft' then raise exception 'invalid state: cannot publish a % round', r.state; end if;
  if now() >= r.deadline then raise exception 'deadline already passed'; end if;
  perform public.fin_negotiation_check_rfq(r, true);
  perform public.fin_negotiation_emit(p_round, 'opened', 'company', null, jsonb_build_object('rfq_revision', r.rfq_revision), 'open', p_command);
  perform public.fin_negotiation_remember(p_round::text, p_command, 'publish', v_payload, 'ok');
  return 'ok';
end $$;

create or replace function public.fin_negotiation_submit_offer(p_round uuid, p_provider uuid, p_terms jsonb, p_rfq_revision integer, p_expected integer, p_command text)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.fin_negotiation_rounds%rowtype; v_prev text; v_porg uuid; v_terms jsonb; v_version integer;
  v_payload jsonb := jsonb_build_object('actor', 'institution', 'providerId', p_provider, 'terms', p_terms, 'rfqRevision', p_rfq_revision);
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  v_prev := public.fin_negotiation_replay(p_round::text, p_command, 'offer', v_payload);
  if v_prev is not null then return v_prev; end if;
  v_porg := public.fin_negotiation_provider_org(p_round, p_provider);
  if v_porg is null then raise exception 'institution not invited'; end if;
  if not public.fin_has_role(v_porg, array['admin','provider_user']) then raise exception 'forbidden'; end if;
  r := public.fin_negotiation_load(p_round, p_expected);
  if r.state = 'bafo' then raise exception 'bafo phase: send final offer'; end if;
  if r.state <> 'open' then raise exception 'round is not accepting offers (state %)', r.state; end if;
  if p_rfq_revision is distinct from r.rfq_revision then raise exception 'revision mismatch: reopen the round'; end if;
  perform public.fin_negotiation_check_rfq(r, true);
  v_terms := public.fin_negotiation_validate_terms(p_terms);
  select count(*) + 1 into v_version from public.fin_negotiation_offers where round_id = p_round and provider_id = p_provider;
  insert into public.fin_negotiation_offers(round_id, provider_id, version, kind, terms, rfq_revision, created_by)
    values (p_round, p_provider, v_version, 'offer', v_terms, r.rfq_revision, auth.uid());
  perform public.fin_negotiation_emit(p_round, 'offer_submitted', 'institution', p_provider, jsonb_build_object('version', v_version, 'terms', v_terms), 'open', p_command);
  perform public.fin_negotiation_remember(p_round::text, p_command, 'offer', v_payload, 'ok');
  return 'ok';
end $$;

create or replace function public.fin_negotiation_counter(p_round uuid, p_provider uuid, p_terms jsonb, p_expected integer, p_command text)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.fin_negotiation_rounds%rowtype; v_prev text; v_terms jsonb; v_last record; v_number integer; v_id text;
  v_payload jsonb := jsonb_build_object('actor', 'company', 'providerId', p_provider, 'terms', p_terms);
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  v_prev := public.fin_negotiation_replay(p_round::text, p_command, 'counter', v_payload);
  if v_prev is not null then return v_prev; end if;
  select * into r from public.fin_negotiation_rounds where id = p_round for update;
  if not found then raise exception 'round not found'; end if;
  if not public.fin_has_role(r.organization_id, array['admin','finance_manager']) then raise exception 'forbidden'; end if;
  r := public.fin_negotiation_load(p_round, p_expected);
  if r.state <> 'open' then raise exception 'counter proposals only while open (state %)', r.state; end if;
  if not (p_provider = any(r.institutions)) then raise exception 'institution not invited to this round'; end if;
  perform public.fin_negotiation_check_rfq(r, true);
  select o.version, o.terms into v_last from public.fin_negotiation_offers o
    where o.round_id = p_round and o.provider_id = p_provider order by o.version desc limit 1;
  if not found then raise exception 'institution has not submitted an offer to counter'; end if;
  v_terms := public.fin_negotiation_validate_terms(p_terms);
  if v_terms = v_last.terms then raise exception 'counter proposal equals the latest offer'; end if;
  select count(*) + 1 into v_number from public.fin_negotiation_counters where round_id = p_round and provider_id = p_provider;
  v_id := p_provider::text || '#' || v_number::text;
  insert into public.fin_negotiation_counters(round_id, id, provider_id, number, terms, based_on_version, created_by)
    values (p_round, v_id, p_provider, v_number, v_terms, v_last.version, auth.uid());
  perform public.fin_negotiation_emit(p_round, 'counter_sent', 'company', p_provider, jsonb_build_object('counter_id', v_id, 'terms', v_terms), 'open', p_command);
  perform public.fin_negotiation_remember(p_round::text, p_command, 'counter', v_payload, v_id);
  return v_id;
end $$;

create or replace function public.fin_negotiation_respond_counter(p_round uuid, p_provider uuid, p_counter text, p_terms jsonb, p_rfq_revision integer, p_expected integer, p_command text)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.fin_negotiation_rounds%rowtype; v_prev text; v_porg uuid; v_terms jsonb; v_version integer; v_c record;
  v_payload jsonb := jsonb_build_object('actor', 'institution', 'providerId', p_provider, 'counterId', p_counter, 'terms', p_terms, 'rfqRevision', p_rfq_revision);
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  v_prev := public.fin_negotiation_replay(p_round::text, p_command, 'counter_response', v_payload);
  if v_prev is not null then return v_prev; end if;
  v_porg := public.fin_negotiation_provider_org(p_round, p_provider);
  if v_porg is null then raise exception 'institution not invited'; end if;
  if not public.fin_has_role(v_porg, array['admin','provider_user']) then raise exception 'forbidden'; end if;
  r := public.fin_negotiation_load(p_round, p_expected);
  if r.state <> 'open' then raise exception 'round is not accepting responses (state %)', r.state; end if;
  if p_rfq_revision is distinct from r.rfq_revision then raise exception 'revision mismatch: reopen the round'; end if;
  perform public.fin_negotiation_check_rfq(r, true);
  select * into v_c from public.fin_negotiation_counters c where c.round_id = p_round and c.id = p_counter and c.provider_id = p_provider;
  if not found or public.fin_negotiation_counter_status(p_round, v_c.id, v_c.provider_id, v_c.number) <> 'open' then
    raise exception 'counter not found, already answered or superseded';
  end if;
  v_terms := public.fin_negotiation_validate_terms(p_terms);
  select count(*) + 1 into v_version from public.fin_negotiation_offers where round_id = p_round and provider_id = p_provider;
  insert into public.fin_negotiation_offers(round_id, provider_id, version, kind, terms, rfq_revision, counter_id, created_by)
    values (p_round, p_provider, v_version, 'counter_response', v_terms, r.rfq_revision, p_counter, auth.uid());
  perform public.fin_negotiation_emit(p_round, 'counter_answered', 'institution', p_provider, jsonb_build_object('counter_id', p_counter, 'version', v_version, 'terms', v_terms), 'open', p_command);
  perform public.fin_negotiation_remember(p_round::text, p_command, 'counter_response', v_payload, 'ok');
  return 'ok';
end $$;

create or replace function public.fin_negotiation_open_bafo(p_round uuid, p_expected integer, p_command text)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.fin_negotiation_rounds%rowtype; v_prev text; v_eligible uuid[];
  v_payload jsonb := jsonb_build_object('actor', 'company');
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  v_prev := public.fin_negotiation_replay(p_round::text, p_command, 'bafo_open', v_payload);
  if v_prev is not null then return v_prev; end if;
  select * into r from public.fin_negotiation_rounds where id = p_round for update;
  if not found then raise exception 'round not found'; end if;
  if not public.fin_has_role(r.organization_id, array['admin','finance_manager']) then raise exception 'forbidden'; end if;
  r := public.fin_negotiation_load(p_round, p_expected);
  if r.state <> 'open' then raise exception 'cannot open bafo from state %', r.state; end if;
  perform public.fin_negotiation_check_rfq(r, true);
  select coalesce(array_agg(i order by array_position(r.institutions, i)), '{}') into v_eligible
    from unnest(r.institutions) as i
    where exists (select 1 from public.fin_negotiation_offers o where o.round_id = p_round and o.provider_id = i);
  if cardinality(v_eligible) < 2 then raise exception 'bafo requires at least two institutions with offers'; end if;
  perform public.fin_negotiation_emit(p_round, 'bafo_opened', 'company', null, jsonb_build_object('eligible_count', cardinality(v_eligible)), 'bafo', p_command,
    jsonb_build_object('eligible', to_jsonb(v_eligible)));
  perform public.fin_negotiation_remember(p_round::text, p_command, 'bafo_open', v_payload, 'ok');
  return 'ok';
end $$;

create or replace function public.fin_negotiation_submit_bafo(p_round uuid, p_provider uuid, p_terms jsonb, p_rfq_revision integer, p_expected integer, p_command text)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.fin_negotiation_rounds%rowtype; v_prev text; v_porg uuid; v_terms jsonb; v_last jsonb; v_worse text[]; v_version integer;
  v_payload jsonb := jsonb_build_object('actor', 'institution', 'providerId', p_provider, 'terms', p_terms, 'rfqRevision', p_rfq_revision);
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  v_prev := public.fin_negotiation_replay(p_round::text, p_command, 'bafo_offer', v_payload);
  if v_prev is not null then return v_prev; end if;
  v_porg := public.fin_negotiation_provider_org(p_round, p_provider);
  if v_porg is null then raise exception 'institution not invited'; end if;
  if not public.fin_has_role(v_porg, array['admin','provider_user']) then raise exception 'forbidden'; end if;
  r := public.fin_negotiation_load(p_round, p_expected);
  if r.state <> 'bafo' then raise exception 'final offer only during bafo (state %)', r.state; end if;
  if not (p_provider = any(r.eligible)) then raise exception 'institution not eligible for bafo'; end if;
  if p_rfq_revision is distinct from r.rfq_revision then raise exception 'revision mismatch: reopen the round'; end if;
  perform public.fin_negotiation_check_rfq(r, true);
  if exists (select 1 from public.fin_negotiation_offers o where o.round_id = p_round and o.provider_id = p_provider and o.kind = 'bafo') then
    raise exception 'final offer already sent';
  end if;
  v_terms := public.fin_negotiation_validate_terms(p_terms);
  select o.terms into v_last from public.fin_negotiation_offers o where o.round_id = p_round and o.provider_id = p_provider order by o.version desc limit 1;
  v_worse := public.fin_negotiation_worse_on_bafo(v_last, v_terms);
  if cardinality(v_worse) > 0 then raise exception 'final offer worsens: %', array_to_string(v_worse, ', '); end if;
  select count(*) + 1 into v_version from public.fin_negotiation_offers where round_id = p_round and provider_id = p_provider;
  insert into public.fin_negotiation_offers(round_id, provider_id, version, kind, terms, rfq_revision, created_by)
    values (p_round, p_provider, v_version, 'bafo', v_terms, r.rfq_revision, auth.uid());
  perform public.fin_negotiation_emit(p_round, 'bafo_submitted', 'institution', p_provider, jsonb_build_object('version', v_version, 'terms', v_terms), 'bafo', p_command);
  perform public.fin_negotiation_remember(p_round::text, p_command, 'bafo_offer', v_payload, 'ok');
  return 'ok';
end $$;

create or replace function public.fin_negotiation_close(p_round uuid, p_expected integer, p_command text)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.fin_negotiation_rounds%rowtype; v_prev text; v_payload jsonb := jsonb_build_object('actor', 'company');
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  v_prev := public.fin_negotiation_replay(p_round::text, p_command, 'close', v_payload);
  if v_prev is not null then return v_prev; end if;
  select * into r from public.fin_negotiation_rounds where id = p_round for update;
  if not found then raise exception 'round not found'; end if;
  if not public.fin_has_role(r.organization_id, array['admin','finance_manager']) then raise exception 'forbidden'; end if;
  r := public.fin_negotiation_load(p_round, p_expected);
  if r.state not in ('open','bafo') then raise exception 'round already %', r.state; end if;
  perform public.fin_negotiation_emit(p_round, 'closed', 'company', null, jsonb_build_object('reason', 'encerrada pela empresa'), 'closed', p_command);
  perform public.fin_negotiation_remember(p_round::text, p_command, 'close', v_payload, 'ok');
  return 'ok';
end $$;

-- Aprovação da empresa contra a oferta vigente e a política vigente (rodada encerrada).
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

-- Decisão da empresa: aponta uma instituição com oferta; aprovação obrigatória quando exigida.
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
    select * into v_a from public.fin_negotiation_approvals a where a.id = p_approval and a.round_id = p_round;
    if not found then raise exception 'approval required'; end if;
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

create or replace function public.fin_negotiation_cancel(p_round uuid, p_reason text, p_expected integer, p_command text)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.fin_negotiation_rounds%rowtype; v_prev text; v_reason text;
  v_payload jsonb := jsonb_build_object('actor', 'company', 'reason', p_reason);
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  v_prev := public.fin_negotiation_replay(p_round::text, p_command, 'cancel', v_payload);
  if v_prev is not null then return v_prev; end if;
  select * into r from public.fin_negotiation_rounds where id = p_round for update;
  if not found then raise exception 'round not found'; end if;
  if not public.fin_has_role(r.organization_id, array['admin','finance_manager']) then raise exception 'forbidden'; end if;
  r := public.fin_negotiation_load(p_round, p_expected);
  if p_reason is null or length(btrim(p_reason)) = 0 then raise exception 'cancellation reason required'; end if;
  if r.state not in ('open','bafo','closed') then raise exception 'round % cannot be cancelled', r.state; end if;
  v_reason := left(btrim(p_reason), 500);
  perform public.fin_negotiation_emit(p_round, 'cancelled', 'company', null, jsonb_build_object('reason', v_reason), 'cancelled', p_command,
    jsonb_build_object('cancel_reason', v_reason));
  perform public.fin_negotiation_remember(p_round::text, p_command, 'cancel', v_payload, 'ok');
  return 'ok';
end $$;

-- ---------------------------------------------------------------------------
-- Leitura por papel. Nunca escreve; o fechamento por prazo aparece como estado efetivo.
-- ---------------------------------------------------------------------------

create or replace function public.fin_negotiation_read(p_round uuid, p_provider uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r public.fin_negotiation_rounds%rowtype; v_state text; v_base jsonb; v_hist jsonb; v_counters jsonb; v_offers jsonb; v_porg uuid;
begin
  if auth.uid() is null then return jsonb_build_object('visible', false); end if;
  select * into r from public.fin_negotiation_rounds where id = p_round;
  if not found then return jsonb_build_object('visible', false); end if;
  v_state := case when r.state in ('open','bafo') and now() >= r.deadline then 'closed' else r.state end;
  v_base := jsonb_build_object('id', r.id, 'rfq_id', r.rfq_id, 'number', r.number, 'rfq_revision', r.rfq_revision,
    'state', v_state, 'deadline', r.deadline, 'version', r.version);

  if public.fin_has_role(r.organization_id, array['admin','finance_manager','analyst','viewer']) then
    select coalesce(jsonb_agg(jsonb_build_object('provider_id', o.provider_id, 'version', o.version, 'kind', o.kind, 'terms', o.terms, 'rfq_revision', o.rfq_revision, 'counter_id', o.counter_id) order by o.provider_id, o.version), '[]'::jsonb)
      into v_offers from public.fin_negotiation_offers o where o.round_id = p_round;
    select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'provider_id', c.provider_id, 'number', c.number, 'terms', c.terms,
      'based_on_version', c.based_on_version, 'status', public.fin_negotiation_counter_status(p_round, c.id, c.provider_id, c.number)) order by c.provider_id, c.number), '[]'::jsonb)
      into v_counters from public.fin_negotiation_counters c where c.round_id = p_round;
    select coalesce(jsonb_agg(e.entry order by e.seq), '[]'::jsonb) into v_hist from public.fin_negotiation_events e where e.round_id = p_round;
    return v_base || jsonb_build_object('visible', true,
      'institutions', to_jsonb(r.institutions), 'eligible', to_jsonb(r.eligible), 'approval_required', r.approval_required,
      'offers', v_offers, 'counters', v_counters,
      'approvals', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'provider_id', a.provider_id, 'offer_version', a.offer_version, 'status', a.status, 'policy_marker', a.policy_marker, 'created_at', a.created_at) order by a.created_at)
        from public.fin_negotiation_approvals a where a.round_id = p_round), '[]'::jsonb),
      'decision', r.decision, 'cancel_reason', r.cancel_reason, 'history', v_hist);
  end if;

  if p_provider is null then return jsonb_build_object('visible', false); end if;
  v_porg := public.fin_negotiation_provider_org(p_round, p_provider);
  if v_porg is null or r.state = 'draft' or not public.fin_has_role(v_porg, array['admin','provider_user']) then
    return jsonb_build_object('visible', false);
  end if;
  select coalesce(jsonb_agg(
      case when e.provider_id = p_provider then (e.entry - 'command_id')
           else jsonb_build_object('seq', e.entry->'seq', 'type', e.entry->'type', 'at', e.entry->'at', 'from', e.entry->'from', 'to', e.entry->'to') end
      order by e.seq), '[]'::jsonb)
    into v_hist from public.fin_negotiation_events e
    where e.round_id = p_round and (e.provider_id = p_provider or e.type in ('created','opened','bafo_opened','closed','decided','cancelled'));
  return v_base || jsonb_build_object('visible', true,
    'you_are_eligible_for_bafo', p_provider = any(r.eligible),
    'your_offers', coalesce((select jsonb_agg(jsonb_build_object('provider_id', o.provider_id, 'version', o.version, 'kind', o.kind, 'terms', o.terms, 'rfq_revision', o.rfq_revision, 'counter_id', o.counter_id) order by o.version)
      from public.fin_negotiation_offers o where o.round_id = p_round and o.provider_id = p_provider), '[]'::jsonb),
    'your_counters', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'number', c.number, 'terms', c.terms, 'based_on_version', c.based_on_version,
      'status', public.fin_negotiation_counter_status(p_round, c.id, c.provider_id, c.number)) order by c.number)
      from public.fin_negotiation_counters c where c.round_id = p_round and c.provider_id = p_provider), '[]'::jsonb),
    'your_decision', case when r.decision->>'provider_id' = p_provider::text then r.decision else null end,
    'history', v_hist);
end $$;

-- ---------------------------------------------------------------------------
-- RLS: deny by default; leitura direta só para a empresa; escrita só por RPC.
-- ---------------------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['fin_negotiation_rounds','fin_negotiation_round_institutions','fin_negotiation_commands','fin_negotiation_events','fin_negotiation_offers','fin_negotiation_counters','fin_negotiation_approvals'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

grant select on public.fin_negotiation_rounds to authenticated;
grant select on public.fin_negotiation_round_institutions to authenticated;
grant select on public.fin_negotiation_events to authenticated;
grant select on public.fin_negotiation_offers to authenticated;
grant select on public.fin_negotiation_counters to authenticated;
grant select on public.fin_negotiation_approvals to authenticated;

drop policy if exists fin_negotiation_rounds_read on public.fin_negotiation_rounds;
create policy fin_negotiation_rounds_read on public.fin_negotiation_rounds for select to authenticated
  using (public.fin_has_role(organization_id, array['admin','finance_manager','analyst','viewer']));
drop policy if exists fin_negotiation_round_institutions_read on public.fin_negotiation_round_institutions;
create policy fin_negotiation_round_institutions_read on public.fin_negotiation_round_institutions for select to authenticated
  using (public.fin_has_role(organization_id, array['admin','finance_manager','analyst','viewer']));
drop policy if exists fin_negotiation_events_read on public.fin_negotiation_events;
create policy fin_negotiation_events_read on public.fin_negotiation_events for select to authenticated
  using (exists (select 1 from public.fin_negotiation_rounds r where r.id = round_id and public.fin_has_role(r.organization_id, array['admin','finance_manager','analyst','viewer'])));
drop policy if exists fin_negotiation_offers_read on public.fin_negotiation_offers;
create policy fin_negotiation_offers_read on public.fin_negotiation_offers for select to authenticated
  using (exists (select 1 from public.fin_negotiation_rounds r where r.id = round_id and public.fin_has_role(r.organization_id, array['admin','finance_manager','analyst','viewer'])));
drop policy if exists fin_negotiation_counters_read on public.fin_negotiation_counters;
create policy fin_negotiation_counters_read on public.fin_negotiation_counters for select to authenticated
  using (exists (select 1 from public.fin_negotiation_rounds r where r.id = round_id and public.fin_has_role(r.organization_id, array['admin','finance_manager','analyst','viewer'])));
drop policy if exists fin_negotiation_approvals_read on public.fin_negotiation_approvals;
create policy fin_negotiation_approvals_read on public.fin_negotiation_approvals for select to authenticated
  using (exists (select 1 from public.fin_negotiation_rounds r where r.id = round_id and public.fin_has_role(r.organization_id, array['admin','finance_manager','analyst','viewer'])));

do $$
declare f text;
begin
  foreach f in array array[
    'fin_negotiation_create(uuid,integer,timestamptz,uuid[],boolean,text)',
    'fin_negotiation_publish(uuid,integer,text)',
    'fin_negotiation_submit_offer(uuid,uuid,jsonb,integer,integer,text)',
    'fin_negotiation_counter(uuid,uuid,jsonb,integer,text)',
    'fin_negotiation_respond_counter(uuid,uuid,text,jsonb,integer,integer,text)',
    'fin_negotiation_open_bafo(uuid,integer,text)',
    'fin_negotiation_submit_bafo(uuid,uuid,jsonb,integer,integer,text)',
    'fin_negotiation_close(uuid,integer,text)',
    'fin_negotiation_record_approval(uuid,uuid,uuid,text,integer,text)',
    'fin_negotiation_decide(uuid,uuid,uuid,integer,text)',
    'fin_negotiation_cancel(uuid,text,integer,text)',
    'fin_negotiation_read(uuid,uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;

-- Funções internas: sem acesso direto de usuário final.
do $$
declare f text;
begin
  foreach f in array array[
    'fin_negotiation_replay(text,text,text,jsonb)',
    'fin_negotiation_remember(text,text,text,jsonb,text)',
    'fin_negotiation_emit(uuid,text,text,uuid,jsonb,text,text,jsonb)',
    'fin_negotiation_load(uuid,integer)',
    'fin_negotiation_check_rfq(public.fin_negotiation_rounds,boolean)',
    'fin_negotiation_provider_org(uuid,uuid)',
    'fin_negotiation_validate_terms(jsonb)',
    'fin_negotiation_worse_on_bafo(jsonb,jsonb)',
    'fin_negotiation_policy_marker(uuid)',
    'fin_negotiation_policy_required(uuid)',
    'fin_negotiation_counter_status(uuid,text,uuid,integer)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
end $$;

insert into public.fin_settings (key, value) values ('schema_version', 'financial-negotiation-rounds-1')
  on conflict (key) do update set value = excluded.value, updated_at = now();

commit;

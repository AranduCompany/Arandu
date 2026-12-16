-- Memória longitudinal das missões (ARA-52): observações PERSISTIDAS do acompanhamento de uma missão de divergência.
-- Diferença de uma consulta temporária: aqui só entra o que uma pessoa pediu para registrar, comparado pelo servidor
-- com a evidência atestada da própria missão. Nada é copiado de pagamentos, cronogramas ou contratos: a observação guarda
-- referências à investigação/etapa de origem, os hashes das leituras e o resultado derivado da comparação.
--   - append-only (imutável); a primeira linha de cada missão tem previous_id nulo;
--   - deduplicação: uma observação idêntica (mesmo hash de comparação) à mais recente da missão não gera nova linha;
--   - retenção: preservada enquanto a missão existir; no máximo 200 observações por missão.
-- Só service_role grava (o servidor recalcula a comparação); o papel e o escopo da pessoa são conferidos aqui.
begin;

create table if not exists public.fin_economic_mission_followups (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  legal_entity_id uuid not null,
  mission_id uuid not null,
  mission_version integer not null check (mission_version >= 1),
  plan_hash text not null check (plan_hash ~ '^[a-f0-9]{64}$'),
  seq integer not null check (seq between 1 and 200),
  previous_id uuid,
  as_of date not null,
  observed_at timestamptz not null default now(),
  origin_investigation_id uuid not null,
  origin_step_seq integer not null check (origin_step_seq >= 1),
  origin_result_hash text not null check (origin_result_hash ~ '^[a-f0-9]{64}$'),
  original_evidence_hash text check (original_evidence_hash is null or original_evidence_hash ~ '^[a-f0-9]{64}$'),
  current_evidence_hash text check (current_evidence_hash is null or current_evidence_hash ~ '^[a-f0-9]{64}$'),
  current_portfolio_hash text check (current_portfolio_hash is null or current_portfolio_hash ~ '^[a-f0-9]{64}$'),
  methodology text not null check (methodology = 'payment-divergence-followup-v1'),
  coverage text not null check (length(coverage) between 1 and 80),
  outcome text not null check (outcome in ('compared', 'impossible')),
  impossible_reason text check (impossible_reason is null or length(impossible_reason) <= 60),
  review_status text not null check (review_status in ('new_investigation_suggested', 'insufficient_evidence', 'no_observed_change', 'review_candidate')),
  new_investigation_suggested boolean not null,
  comparison jsonb not null check (jsonb_typeof(comparison) = 'object' and pg_column_size(comparison) <= 65536),
  comparison_hash text not null check (comparison_hash ~ '^[a-f0-9]{64}$'),
  changes jsonb not null default '[]'::jsonb check (jsonb_typeof(changes) = 'array' and pg_column_size(changes) <= 32768),
  recorded_by uuid not null references auth.users(id),
  unique (organization_id, id),
  unique (mission_id, seq),
  check ((outcome = 'impossible') = (impossible_reason is not null)),
  check ((previous_id is null) = (seq = 1)),
  foreign key (organization_id, mission_id) references public.fin_economic_missions(organization_id, id),
  foreign key (organization_id, legal_entity_id) references public.fin_legal_entities(organization_id, id),
  foreign key (organization_id, previous_id) references public.fin_economic_mission_followups(organization_id, id)
);
create index if not exists fin_economic_mission_followups_mission_idx
  on public.fin_economic_mission_followups(organization_id, mission_id, seq desc);

drop trigger if exists fin_economic_mission_followup_update on public.fin_economic_mission_followups;
create trigger fin_economic_mission_followup_update before update on public.fin_economic_mission_followups for each row execute function public.fin_immutable_row();
drop trigger if exists fin_economic_mission_followup_delete on public.fin_economic_mission_followups;
create trigger fin_economic_mission_followup_delete before delete on public.fin_economic_mission_followups for each row execute function public.fin_immutable_row();

alter table public.fin_economic_mission_followups enable row level security;
alter table public.fin_economic_mission_followups force row level security;
drop policy if exists fin_economic_mission_followup_read on public.fin_economic_mission_followups;
create policy fin_economic_mission_followup_read on public.fin_economic_mission_followups for select to authenticated
  using (public.fin_has_role(organization_id) and public.fin_entity_visible(organization_id, legal_entity_id));
revoke all on public.fin_economic_mission_followups from public, anon, authenticated;
grant select on public.fin_economic_mission_followups to authenticated;
grant select, insert on public.fin_economic_mission_followups to service_role;

-- Registra (ou deduplica) uma observação. O servidor recalculou a comparação; aqui se confere quem pede, a missão, a
-- origem atestada (lida da própria missão, nunca do chamador) e se a observação mudou em relação à última.
-- p_changes foi calculado pelo servidor contra o predecessor que ele LEU (p_expected_previous; nulo = nenhuma observação
-- anterior). Sob o lock da missão o predecessor efetivo é conferido: se outra observação foi gravada no intervalo, nada é
-- gravado e quem chama relê e recalcula (nunca grava mudanças contra um predecessor que não é o previous_id persistido).
create or replace function public.fin_economic_mission_record_followup(
  p_actor uuid, p_mission uuid, p_comparison jsonb, p_review_status text, p_changes jsonb, p_expected_previous uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m public.fin_economic_missions; st public.fin_economic_investigation_steps; prev public.fin_economic_mission_followups;
  v_hash text; v_id uuid; v_seq integer; v_ok boolean;
begin
  if p_actor is null or p_comparison is null or jsonb_typeof(p_comparison) <> 'object'
     or jsonb_typeof(coalesce(p_changes, '[]'::jsonb)) <> 'array'
     or p_review_status not in ('new_investigation_suggested', 'insufficient_evidence', 'no_observed_change', 'review_candidate') then
    raise exception 'invalid followup';
  end if;
  select * into m from public.fin_economic_missions where id = p_mission for update;
  if not found then raise exception 'mission not found'; end if;
  if m.kind <> 'payment_divergence_review' or m.state <> 'completed' or m.task_id is null then raise exception 'followup not allowed'; end if;
  if not exists (
    select 1 from public.fin_members mb
     where mb.organization_id = m.organization_id and mb.user_id = p_actor and mb.role in ('admin', 'finance_manager', 'analyst')
       and (mb.entity_scope = 'group' or exists (
         select 1 from public.fin_legal_entities e
           join public.fin_member_entity_grants g on g.organization_id = e.organization_id and g.user_id = mb.user_id
            and (g.entity_id = e.id or g.entity_id = e.parent_id)
          where e.organization_id = m.organization_id and e.id = m.legal_entity_id))) then
    raise exception 'forbidden';
  end if;
  select * into st from public.fin_economic_investigation_steps s
   where s.organization_id = m.organization_id and s.legal_entity_id = m.legal_entity_id
     and s.investigation_id = (m.origin #>> '{investigation,id}')::uuid and s.seq = (m.origin #>> '{investigation,step_seq}')::integer;
  if not found or st.tool <> 'get_payment_divergences' or st.status <> 'ok'
     or st.result_hash is distinct from m.origin #>> '{investigation,result_hash}'
     or public.fin_economic_investigation_hash(st.result) is distinct from st.result_hash then
    raise exception 'followup origin invalid';
  end if;
  v_ok := coalesce((p_comparison ->> 'ok')::boolean, false);
  if p_comparison ->> 'methodology' is distinct from 'payment-divergence-followup-v1' and v_ok then raise exception 'invalid followup'; end if;
  if v_ok and (p_comparison ->> 'as_of')::date is distinct from m.as_of then raise exception 'invalid followup'; end if;
  v_hash := public.fin_economic_investigation_hash(p_comparison);
  select * into prev from public.fin_economic_mission_followups f where f.mission_id = m.id order by f.seq desc limit 1;
  if found and prev.comparison_hash = v_hash then
    return jsonb_build_object('ok', true, 'deduped', true, 'id', prev.id, 'seq', prev.seq);
  end if;
  if prev.id is distinct from p_expected_previous then raise exception 'followup predecessor changed'; end if;
  v_seq := coalesce(prev.seq, 0) + 1;
  if v_seq > 200 then raise exception 'followup limit'; end if;
  insert into public.fin_economic_mission_followups(organization_id, legal_entity_id, mission_id, mission_version, plan_hash, seq, previous_id, as_of,
    origin_investigation_id, origin_step_seq, origin_result_hash, original_evidence_hash, current_evidence_hash, current_portfolio_hash,
    methodology, coverage, outcome, impossible_reason, review_status, new_investigation_suggested, comparison, comparison_hash, changes, recorded_by)
  values (m.organization_id, m.legal_entity_id, m.id, m.version, m.plan_hash, v_seq, prev.id, m.as_of,
    st.investigation_id, st.seq, st.result_hash, st.result ->> 'evidence_hash',
    nullif(p_comparison #>> '{current,evidence_hash}', ''), nullif(p_comparison #>> '{current,portfolio_hash}', ''),
    'payment-divergence-followup-v1', 'recorded_payments_vs_declared_schedule',
    case when v_ok then 'compared' else 'impossible' end, case when v_ok then null else coalesce(nullif(p_comparison ->> 'reason', ''), 'not_comparable') end,
    p_review_status, coalesce((p_comparison #>> '{new_investigation,suggested}')::boolean, false), p_comparison, v_hash, coalesce(p_changes, '[]'::jsonb), p_actor)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'deduped', false, 'id', v_id, 'seq', v_seq);
end $$;
revoke all on function public.fin_economic_mission_record_followup(uuid, uuid, jsonb, text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.fin_economic_mission_record_followup(uuid, uuid, jsonb, text, jsonb, uuid) to service_role;

insert into public.fin_settings(key, value) values ('schema_version', 'financial-mission-followups-1')
on conflict (key) do update set value = excluded.value, updated_at = now();
commit;

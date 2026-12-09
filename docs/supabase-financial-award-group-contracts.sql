-- Contratos por instituição para grupos de contratação fracionada (ARA-20,
-- item 5 dos critérios de aceite: "um contrato por instituição, vinculado ao
-- grupo, e obrigações e calendário").
--
-- Problema: fin_register_contract só grava um contrato vinculado a uma linha
-- de fin_decisions (decisão tradicional, vencedor único). O grupo de
-- contratação fracionada (fin_award_groups/fin_award_lines, ARA-19/ARA-20) não
-- tinha caminho nenhum para gerar contrato: a jornada de split award terminava
-- na decisão, sem contratação, obrigações ou calendário por instituição, e sem
-- aparecer na Central de Relacionamentos Financeiros (fin_graph_objects) nem
-- nas visões de carteira e vencimentos que dependem dela — a RFQ ficava
-- "decided" para sempre.
--
-- Solução: fin_contracts já é nullable em decision_id/proposal_id desde
-- docs/supabase-financial-contracts-v2.sql (para contrato importado). Esta
-- migration abre um SEGUNDO caminho de origem "sourcing": contrato vinculado a
-- uma linha específica de fin_award_lines (que já referencia uma versão exata
-- de proposta), em vez de a uma decisão. decision_id e award_group_id/
-- award_line_id são mutuamente exclusivos; o grupo não coexiste com decisão
-- tradicional (já garantido por fin_decision_award_exclusive_guard). Uma
-- função nova, fin_register_group_contract, espelha fin_register_contract
-- (mesma autorização, mesmo evento, mesma tarefa de revisão de renovação) mas
-- lê da linha do grupo. fin_create_contract_milestone, fin_obligation_* e toda
-- a máquina de obrigações/calendário/aditivos já existente em
-- docs/supabase-financial-contracts-v2.sql e docs/supabase-financial-covenants.sql
-- funcionam SEM alteração (são genéricas por contract_id) — nenhum motor
-- financeiro é duplicado.
--
-- fin_graph_objects (Central de Relacionamentos Financeiros) é redefinida na
-- íntegra (mesmo padrão de redefinição completa das migrations anteriores que
-- a tocaram) só para resolver rfq_id também via award_group quando não houver
-- decisão — sem isso, todo contrato de grupo (e tudo que pende dele: marcos,
-- obrigações, valor realizado, tarifas, oportunidades) apareceria sem RFQ nas
-- visões de carteira. Nenhuma outra coluna ou ramo da view muda.
--
-- award_line_id/award_group_id não levam foreign key: fin_award_lines/
-- fin_award_groups são append-only (fin_award_append_only_guard recusa update
-- e delete), então a linha referenciada nunca desaparece sob um contrato já
-- gravado; a existência é validada em fin_register_group_contract (select ...
-- for update) no momento do registro. Uma FK rígida aqui quebraria o
-- rollback histórico de docs/rollback/supabase-financial-split-award.rollback.sql
-- (que dropa fin_award_lines/fin_award_groups incondicionalmente, independente
-- do schema_version, para o ciclo de rollback+reaplicação do próprio passo),
-- sempre que exercido num banco que já tenha esta migration aplicada.
--
-- Aditiva e retrocompatível: contrato de decisão tradicional e de importação
-- continuam exatamente como antes. Rollback em
-- docs/rollback/supabase-financial-award-group-contracts.rollback.sql.

begin;

alter table public.fin_contracts add column if not exists award_group_id uuid;
alter table public.fin_contracts add column if not exists award_line_id uuid;
alter table public.fin_contracts add column if not exists award_rfq_id uuid;

create unique index if not exists fin_award_lines_org_group_id on public.fin_award_lines(organization_id, group_id, id);

alter table public.fin_contracts drop constraint if exists fin_contracts_award_group_pair;
alter table public.fin_contracts add constraint fin_contracts_award_group_pair
  check ((award_group_id is null) = (award_line_id is null));

alter table public.fin_contracts drop constraint if exists fin_contracts_award_group_exclusive;
alter table public.fin_contracts add constraint fin_contracts_award_group_exclusive
  check (not (decision_id is not null and award_group_id is not null));

-- Mesma regra de origem de antes (importado dispensa decisão/proposta), com um
-- segundo caminho válido para "sourcing": linha de grupo + proposta.
alter table public.fin_contracts drop constraint if exists fin_contracts_sourcing_origin;
alter table public.fin_contracts add constraint fin_contracts_sourcing_origin
  check (origin = 'imported' or (proposal_id is not null and (decision_id is not null or award_line_id is not null)));

-- Um contrato por linha de grupo (instituição); nulos continuam distintos, não
-- afeta contrato de decisão/importação.
alter table public.fin_contracts drop constraint if exists fin_contracts_award_line_unique;
alter table public.fin_contracts add constraint fin_contracts_award_line_unique unique (organization_id, award_line_id);

create index if not exists fin_contracts_award_group_idx on public.fin_contracts(organization_id, award_group_id) where award_group_id is not null;

-- --------------------------------------------------- registro por instituição
create or replace function public.fin_register_group_contract(
  p_line uuid, p_starts date, p_ends date, p_notice integer default 60,
  p_cost text default null, p_conditions text default null, p_reference text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_line public.fin_award_lines%rowtype; v_group public.fin_award_groups%rowtype; v_rfq public.fin_rfqs%rowtype;
  v_product text; v_id uuid; v_review date; v_lines integer; v_contracts integer;
begin
  select * into v_line from public.fin_award_lines where id = p_line for update;
  if not found then raise exception 'award line not found'; end if;
  select * into v_group from public.fin_award_groups where id = v_line.group_id for update;
  if not found then raise exception 'award group not found'; end if;
  if not public.fin_has_role(v_line.organization_id, array['admin','finance_manager']) then raise exception 'forbidden'; end if;
  if exists (select 1 from public.fin_contracts c where c.award_line_id = p_line) then raise exception 'contract already registered'; end if;
  if p_ends < p_starts then raise exception 'invalid period'; end if;
  select * into v_rfq from public.fin_rfqs where id = v_line.rfq_id;
  select p.product into v_product from public.fin_proposals p where p.id = v_line.proposal_id;
  insert into public.fin_contracts (organization_id, award_group_id, award_line_id, award_rfq_id, proposal_id, provider_id, product,
      starts_on, ends_on, renewal_notice_days, cost_summary, main_conditions, document_reference, owner_id)
    values (v_line.organization_id, v_group.id, p_line, v_line.rfq_id, v_line.proposal_id, v_line.provider_id, v_product,
      p_starts, p_ends, coalesce(p_notice,60), p_cost, p_conditions, p_reference, auth.uid())
    returning id into v_id;
  select count(*) into v_lines from public.fin_award_lines where group_id = v_group.id;
  select count(*) into v_contracts from public.fin_contracts where award_group_id = v_group.id;
  if v_contracts >= v_lines then
    update public.fin_rfqs set status = 'contracted', updated_at = now()
      where id = v_group.rfq_id and status = 'decided';
  end if;
  v_review := p_ends - coalesce(p_notice,60);
  insert into public.fin_tasks (organization_id, title, due_on, related_type, related_id, created_by)
    values (v_line.organization_id,
            'Revisar renovação do contrato antes do aviso prévio', v_review, 'contract', v_id, auth.uid());
  insert into public.fin_events (organization_id, entity_type, entity_id, event_type, actor_id, metadata)
    values (v_line.organization_id, 'contract', v_id, 'contract_registered', auth.uid(),
            jsonb_build_object('award_group_id', v_group.id, 'award_line_id', p_line, 'review_from', v_review,
              'group_complete', v_contracts >= v_lines));
  return v_id;
exception when check_violation then raise exception 'invalid contract';
end $$;

revoke all on function public.fin_register_group_contract(uuid, date, date, integer, text, text, text) from public, anon;
grant execute on function public.fin_register_group_contract(uuid, date, date, integer, text, text, text) to authenticated, service_role;

-- -------------------------- Central de Relacionamentos Financeiros (reflexo)
-- Redefinição completa (mesmo padrão das migrations anteriores que tocaram
-- esta view): resolve rfq_id de um contrato via decisão OU via grupo, para que
-- contrato, marco, obrigação, valor realizado, tarifa e oportunidade de um
-- grupo apareçam com a RFQ correta nas visões de carteira e vencimentos.
create or replace view public.fin_graph_objects with (security_invoker=true) as
select n.* from (
select o.id as organization_id, 'organization'::text as object_type, (o.id)::text as object_id, (o.legal_name)::text as title, null::text as status, null::uuid as legal_entity_id, null::uuid as provider_id, null::uuid as rfq_id, null::uuid as contract_id, null::uuid as facility_id, null::uuid as owner_id, null::date as due_on, '{}'::jsonb as facts from public.fin_organizations o
union all
select e.organization_id as organization_id, 'entity'::text as object_type, (e.id)::text as object_id, (e.legal_name)::text as title, e.status as status, e.id as legal_entity_id, null::uuid as provider_id, null::uuid as rfq_id, null::uuid as contract_id, null::uuid as facility_id, null::uuid as owner_id, null::date as due_on, jsonb_build_object('kind',e.kind,'currency',e.currency) as facts from public.fin_legal_entities e
union all
select p.organization_id as organization_id, 'provider'::text as object_type, (p.id)::text as object_id, (p.name)::text as title, p.status as status, null::uuid as legal_entity_id, p.id as provider_id, null::uuid as rfq_id, null::uuid as contract_id, null::uuid as facility_id, null::uuid as owner_id, null::date as due_on, jsonb_build_object('kind',p.kind,'verification_state',p.verification_state) as facts from public.fin_providers p
union all
select x.organization_id as organization_id, 'relationship'::text as object_type, (x.id)::text as object_id, (coalesce(p.name,'Relacionamento'))::text as title, x.status as status, e.id as legal_entity_id, p.id as provider_id, null::uuid as rfq_id, null::uuid as contract_id, null::uuid as facility_id, x.owner_id as owner_id, null::date as due_on, jsonb_build_object('entity',e.legal_name,'categories',x.categories,'since_on',x.since_on) as facts from public.fin_provider_relationships x join public.fin_legal_entities e on e.organization_id=x.organization_id and e.id=x.legal_entity_id join public.fin_providers p on p.organization_id=x.organization_id and p.id=x.provider_id
union all
select r.organization_id as organization_id, 'rfq'::text as object_type, (r.id)::text as object_id, (r.title)::text as title, r.status as status, r.legal_entity_id as legal_entity_id, null::uuid as provider_id, r.id as rfq_id, null::uuid as contract_id, null::uuid as facility_id, r.owner_id as owner_id, r.response_deadline as due_on, jsonb_build_object('product',r.product) as facts from public.fin_rfqs r
union all
select r.organization_id as organization_id, 'proposal'::text as object_type, (x.id)::text as object_id, (coalesce(p.name,'Proposta'))::text as title, x.status as status, r.legal_entity_id as legal_entity_id, p.id as provider_id, r.id as rfq_id, null::uuid as contract_id, null::uuid as facility_id, null::uuid as owner_id, null::date as due_on, jsonb_build_object('version',x.current_version,'product',x.product) as facts from public.fin_proposals x join public.fin_rfqs r on r.organization_id=x.buyer_organization_id and r.id=x.rfq_id left join public.fin_providers p on p.organization_id=r.organization_id and p.id=x.provider_id
union all
select d.organization_id as organization_id, 'decision'::text as object_type, (d.id)::text as object_id, ('Decisão — '||r.title)::text as title, null::text as status, r.legal_entity_id as legal_entity_id, p.id as provider_id, r.id as rfq_id, null::uuid as contract_id, null::uuid as facility_id, d.decided_by as owner_id, null::date as due_on, jsonb_build_object('decided_at',d.decided_at,'proposal_id',x.id) as facts from public.fin_decisions d join public.fin_rfqs r on r.organization_id=d.organization_id and r.id=d.rfq_id left join public.fin_proposals x on x.buyer_organization_id=d.organization_id and x.id=d.proposal_id left join public.fin_providers p on p.organization_id=d.organization_id and p.id=x.provider_id
union all
select c.organization_id as organization_id, 'contract'::text as object_type, (c.id)::text as object_id, (coalesce(c.title,p.name,'Contrato'))::text as title, c.status as status, c.legal_entity_id as legal_entity_id, p.id as provider_id, r.id as rfq_id, c.id as contract_id, null::uuid as facility_id, c.owner_id as owner_id, c.ends_on as due_on, jsonb_build_object('origin',c.origin,'decision_id',d.id,'award_group_id',c.award_group_id,'rfq',r.title,'currency',c.currency) as facts from public.fin_contracts c left join public.fin_providers p on p.organization_id=c.organization_id and p.id=c.provider_id left join public.fin_decisions d on d.organization_id=c.organization_id and d.id=c.decision_id left join public.fin_rfqs r on r.organization_id=c.organization_id and r.id=coalesce(d.rfq_id, c.award_rfq_id)
union all
select f.organization_id as organization_id, 'facility'::text as object_type, (f.id)::text as object_id, (f.name)::text as title, f.status as status, f.legal_entity_id as legal_entity_id, p.id as provider_id, r.id as rfq_id, c.id as contract_id, f.id as facility_id, f.owner_id as owner_id, f.maturity_on as due_on, jsonb_build_object('kind',f.kind,'currency',f.currency,'approved_limit',f.approved_limit,'source',f.source,'verified_at',f.verified_at) as facts from public.fin_facilities f left join public.fin_providers p on p.organization_id=f.organization_id and p.id=f.provider_id left join public.fin_contracts c on c.organization_id=f.organization_id and c.id=f.contract_id left join public.fin_decisions d on d.organization_id=c.organization_id and d.id=c.decision_id left join public.fin_rfqs r on r.organization_id=c.organization_id and r.id=coalesce(d.rfq_id, c.award_rfq_id)
union all
select f.organization_id as organization_id, 'limit'::text as object_type, (f.id)::text as object_id, (f.name)::text as title, f.status as status, f.legal_entity_id as legal_entity_id, p.id as provider_id, r.id as rfq_id, c.id as contract_id, f.id as facility_id, f.owner_id as owner_id, f.maturity_on as due_on, jsonb_build_object('kind',f.kind,'currency',f.currency,'approved_limit',f.approved_limit,'source',f.source,'verified_at',f.verified_at) as facts from public.fin_facilities f left join public.fin_providers p on p.organization_id=f.organization_id and p.id=f.provider_id left join public.fin_contracts c on c.organization_id=f.organization_id and c.id=f.contract_id left join public.fin_decisions d on d.organization_id=c.organization_id and d.id=c.decision_id left join public.fin_rfqs r on r.organization_id=c.organization_id and r.id=coalesce(d.rfq_id, c.award_rfq_id) where f.approved_limit is not null
union all
select g.organization_id as organization_id, 'guarantee'::text as object_type, (g.id)::text as object_id, (g.description)::text as title, g.status as status, g.legal_entity_id as legal_entity_id, p.id as provider_id, r.id as rfq_id, c.id as contract_id, f.id as facility_id, null::uuid as owner_id, g.ends_on as due_on, jsonb_build_object('kind',g.kind,'currency',g.currency,'committed_amount',g.committed_amount,'source',g.source) as facts from public.fin_guarantees g left join public.fin_facilities f on f.organization_id=g.organization_id and f.id=g.facility_id left join public.fin_contracts c on c.organization_id=g.organization_id and c.id=coalesce(g.contract_id,f.contract_id) left join public.fin_providers p on p.organization_id=g.organization_id and p.id=coalesce(g.provider_id,f.provider_id,c.provider_id) left join public.fin_decisions d on d.organization_id=c.organization_id and d.id=c.decision_id left join public.fin_rfqs r on r.organization_id=c.organization_id and r.id=coalesce(d.rfq_id, c.award_rfq_id)
union all
select s.organization_id as organization_id, 'passport_snapshot'::text as object_type, (s.id)::text as object_id, (s.field_key||' — '||r.title)::text as title, null::text as status, r.legal_entity_id as legal_entity_id, null::uuid as provider_id, r.id as rfq_id, null::uuid as contract_id, null::uuid as facility_id, s.profile_updated_by as owner_id, null::date as due_on, jsonb_build_object('value',s.field_value,'source',s.source,'original_scope',s.original_scope,'source_legal_entity_id',s.source_legal_entity_id,'vintage',s.vintage,'verified_at',s.verified_at,'captured_at',s.captured_at) as facts from public.fin_rfq_profile_snapshots s join public.fin_rfqs r on r.organization_id=s.organization_id and r.id=s.rfq_id
union all
select m.organization_id as organization_id, 'milestone'::text as object_type, (m.id)::text as object_id, (m.title)::text as title, m.status as status, c.legal_entity_id as legal_entity_id, p.id as provider_id, r.id as rfq_id, c.id as contract_id, null::uuid as facility_id, m.owner_id as owner_id, m.due_on as due_on, jsonb_build_object('kind',m.kind,'recurrence',m.recurrence) as facts from public.fin_contract_milestones m join public.fin_contracts c on c.organization_id=m.organization_id and c.id=m.contract_id left join public.fin_providers p on p.organization_id=c.organization_id and p.id=c.provider_id left join public.fin_decisions d on d.organization_id=c.organization_id and d.id=c.decision_id left join public.fin_rfqs r on r.organization_id=c.organization_id and r.id=coalesce(d.rfq_id, c.award_rfq_id) where m.kind<>'obligation'
union all
select m.organization_id as organization_id, 'obligation'::text as object_type, (m.id)::text as object_id, (m.title)::text as title, m.status as status, c.legal_entity_id as legal_entity_id, p.id as provider_id, r.id as rfq_id, c.id as contract_id, null::uuid as facility_id, m.owner_id as owner_id, m.due_on as due_on, jsonb_build_object('kind',m.kind,'recurrence',m.recurrence) as facts from public.fin_contract_milestones m join public.fin_contracts c on c.organization_id=m.organization_id and c.id=m.contract_id left join public.fin_providers p on p.organization_id=c.organization_id and p.id=c.provider_id left join public.fin_decisions d on d.organization_id=c.organization_id and d.id=c.decision_id left join public.fin_rfqs r on r.organization_id=c.organization_id and r.id=coalesce(d.rfq_id, c.award_rfq_id) where m.kind='obligation'
union all
select s.organization_id as organization_id, 'obligation'::text as object_type, (s.facility_id::text||':'||s.schedule_version::text||':'||s.due_on::text)::text as object_id, ('Amortização — '||f.name)::text as title, null::text as status, f.legal_entity_id as legal_entity_id, p.id as provider_id, r.id as rfq_id, c.id as contract_id, f.id as facility_id, s.recorded_by as owner_id, s.due_on as due_on, jsonb_build_object('source','fin_facility_repayments','schedule_version',s.schedule_version,'principal_amount',s.principal_amount,'currency',f.currency) as facts from public.fin_facility_repayments s join public.fin_facilities f on f.organization_id=s.organization_id and f.id=s.facility_id left join public.fin_providers p on p.organization_id=f.organization_id and p.id=f.provider_id left join public.fin_contracts c on c.organization_id=f.organization_id and c.id=f.contract_id left join public.fin_decisions d on d.organization_id=c.organization_id and d.id=c.decision_id left join public.fin_rfqs r on r.organization_id=c.organization_id and r.id=coalesce(d.rfq_id, c.award_rfq_id) where s.schedule_version=f.schedule_version
union all
select x.organization_id as organization_id, 'document'::text as object_type, (x.id)::text as object_id, (x.title)::text as title, null::text as status, case when x.entity_type='profile' then case when x.entity_id=x.organization_id then null else x.entity_id end else coalesce(c.legal_entity_id,r.legal_entity_id) end as legal_entity_id, p.id as provider_id, r.id as rfq_id, c.id as contract_id, null::uuid as facility_id, x.created_by as owner_id, null::date as due_on, jsonb_build_object('entity_type',x.entity_type,'version',x.current_version,'visibility',x.visibility) as facts from public.fin_private_documents x left join public.fin_contracts c on x.entity_type='contract' and c.organization_id=x.organization_id and c.id=x.entity_id left join public.fin_rfqs r on r.organization_id=x.buyer_organization_id and r.id=x.rfq_id left join public.fin_providers p on p.organization_id=c.organization_id and p.id=c.provider_id where x.removed_at is null
union all
select v.organization_id,'value_realization'::text,v.id::text,v.title::text,v.status,v.legal_entity_id,p.id,r.id,c.id,null::uuid,v.owner_id,v.period_end,
 jsonb_build_object('kind',v.kind,'currency',v.currency,'comparability',v.comparability,'value_amount',v.value_amount,'baseline_source',v.baseline->>'source','methodology',v.methodology_snapshot,'contract_version',v.contract_version)
 from public.fin_value_records v join public.fin_contracts c on c.organization_id=v.organization_id and c.id=v.contract_id
 left join public.fin_providers p on p.organization_id=c.organization_id and p.id=c.provider_id
 left join public.fin_decisions d on d.organization_id=c.organization_id and d.id=c.decision_id
 left join public.fin_rfqs r on r.organization_id=c.organization_id and r.id=coalesce(d.rfq_id, c.award_rfq_id)
union all
select s.organization_id,'fee_schedule'::text,s.id::text,(s.service)::text,null::text,c.legal_entity_id,p.id,r.id,c.id,null::uuid,s.owner_id,null::date,
 jsonb_build_object('category',s.category,'charging_unit',s.charging_unit,'current_version',s.current_version)
 from public.fin_fee_schedules s join public.fin_contracts c on c.organization_id=s.organization_id and c.id=s.contract_id
 left join public.fin_providers p on p.organization_id=c.organization_id and p.id=c.provider_id
 left join public.fin_decisions d on d.organization_id=c.organization_id and d.id=c.decision_id
 left join public.fin_rfqs r on r.organization_id=c.organization_id and r.id=coalesce(d.rfq_id, c.award_rfq_id)
union all
select x.organization_id,'fee_observation'::text,x.id::text,(x.service||' · '||x.period_start||' – '||x.period_end)::text,x.verification_status,c.legal_entity_id,p.id,r.id,c.id,null::uuid,x.owner_id,null::date,
 jsonb_build_object('source_type',x.source_type,'source_reference',x.source_reference,'currency',x.currency,'observed_amount',x.observed_amount,'period_start',x.period_start,'period_end',x.period_end)
 from public.fin_fee_observations x join public.fin_contracts c on c.organization_id=x.organization_id and c.id=x.contract_id
 left join public.fin_providers p on p.organization_id=c.organization_id and p.id=c.provider_id
 left join public.fin_decisions d on d.organization_id=c.organization_id and d.id=c.decision_id
 left join public.fin_rfqs r on r.organization_id=c.organization_id and r.id=coalesce(d.rfq_id, c.award_rfq_id)
union all
select v.organization_id,'fee_variance'::text,v.id::text,('Diferença de tarifa — '||v.service)::text,v.review_status,c.legal_entity_id,p.id,r.id,c.id,null::uuid,v.reviewer_id,null::date,
 jsonb_build_object('comparison_status',v.comparison_status,'direction',v.direction,'currency',v.currency,'contracted_amount',v.contracted_amount,'observed_amount',v.observed_amount,'variance_amount',v.variance_amount,'reasons',v.reasons,'observation_id',v.observation_id,'schedule_id',v.schedule_id,'schedule_version',v.schedule_version)
 from public.fin_fee_variances v join public.fin_contracts c on c.organization_id=v.organization_id and c.id=v.contract_id
 left join public.fin_providers p on p.organization_id=c.organization_id and p.id=c.provider_id
 left join public.fin_decisions d on d.organization_id=c.organization_id and d.id=c.decision_id
 left join public.fin_rfqs r on r.organization_id=c.organization_id and r.id=coalesce(d.rfq_id, c.award_rfq_id)
union all
select w.organization_id,'fee_review'::text,w.id::text,('Revisão de tarifa — '||v.service)::text,w.to_status,c.legal_entity_id,p.id,r.id,c.id,null::uuid,w.reviewer_id,null::date,
 jsonb_build_object('variance_id',w.variance_id,'from_status',w.from_status,'to_status',w.to_status,'reason_code',w.reason_code,'reviewed_at',w.reviewed_at)
 from public.fin_fee_reviews w join public.fin_fee_variances v on v.organization_id=w.organization_id and v.id=w.variance_id
 join public.fin_contracts c on c.organization_id=v.organization_id and c.id=v.contract_id
 left join public.fin_providers p on p.organization_id=c.organization_id and p.id=c.provider_id
 left join public.fin_decisions d on d.organization_id=c.organization_id and d.id=c.decision_id
 left join public.fin_rfqs r on r.organization_id=c.organization_id and r.id=coalesce(d.rfq_id, c.award_rfq_id)
union all
select x.organization_id,'opportunity'::text,x.id::text,('Oportunidade — '||x.opportunity_type)::text,x.status,x.legal_entity_id,x.provider_id,coalesce(q.id,r.id),c.id,f.id,x.reviewer_id,x.deadline,
 jsonb_build_object('type',x.opportunity_type,'possible_action',x.possible_action,'rule_version',x.rule_version,'source_object_type',x.source_object_type,'source_object_id',x.source_object_id)
 from public.fin_opportunities x
 left join public.fin_contracts c on c.organization_id=x.organization_id and c.id=case x.source_object_type when 'contract' then x.source_object_id
   when 'contract_milestone' then (select m.contract_id from public.fin_contract_milestones m where m.organization_id=x.organization_id and m.id=x.source_object_id)
   when 'fee_variance' then (select v.contract_id from public.fin_fee_variances v where v.organization_id=x.organization_id and v.id=x.source_object_id)
   when 'value_record' then (select w.contract_id from public.fin_value_records w where w.organization_id=x.organization_id and w.id=x.source_object_id) end
 left join public.fin_facilities f on x.source_object_type='facility' and f.organization_id=x.organization_id and f.id=x.source_object_id
 left join public.fin_rfqs q on x.source_object_type='rfq' and q.organization_id=x.organization_id and q.id=x.source_object_id
 left join public.fin_decisions d on d.organization_id=c.organization_id and d.id=c.decision_id
 left join public.fin_rfqs r on r.organization_id=c.organization_id and r.id=coalesce(d.rfq_id, c.award_rfq_id)
union all
select p.organization_id,'implementation'::text,p.id::text,p.title,p.status,p.legal_entity_id,p.provider_id,null::uuid,p.contract_id,null::uuid,p.owner_id,p.target_go_live,jsonb_build_object('source','fin_implementation_plans','template',p.template_version,'actual_go_live',p.actual_go_live,'updated_at',p.updated_at) from public.fin_implementation_plans p
union all
select x.organization_id,case when x.kind='financial_covenant' then 'covenant' else 'obligation' end,x.id::text,x.title,x.facts->>'status',x.legal_entity_id,x.provider_id,null::uuid,x.contract_id,null::uuid,x.owner_id,x.due_on,x.facts from public.fin_obligation_monitor x
union all
select p.organization_id,'performance'::text,p.id::text,p.title,p.status,p.legal_entity_id,p.provider_id,null::uuid,p.contract_id,null::uuid,p.owner_id,p.review_due_on,jsonb_build_object('source','fin_provider_performance_periods','period_start',p.period_start,'period_end',p.period_end,'version',p.version) from public.fin_provider_performance_periods p
union all
select r.organization_id,'spend'::text,r.id::text,('Spend '||r.source_reference)::text,r.reconciliation_status,r.legal_entity_id,r.provider_id,null::uuid,r.contract_id,null::uuid,r.recorded_by,r.period_end,jsonb_build_object('source',r.source_table,'source_id',r.source_id,'kind',r.value_kind,'currency',r.currency,'amount',r.amount,'included',r.included,'period_start',r.period_start,'period_end',r.period_end) from public.fin_spend_monitor r
) n where exists(select 1 from public.fin_organizations o where o.id=n.organization_id and o.kind='BUYER')
 and public.fin_has_role(n.organization_id,array['admin','finance_manager','analyst','viewer']);
revoke all on public.fin_graph_objects from public,anon,authenticated;
grant select on public.fin_graph_objects to authenticated;

insert into public.fin_settings(key,value) values ('schema_version', 'financial-award-group-contracts-1') on conflict(key) do update set value=excluded.value,updated_at=now();

commit;

\set ON_ERROR_STOP on
-- Regressão do rollback de docs/supabase-financial-split-award-approval.sql (ARA-20).
-- Executa DEPOIS do rollback: só a camada de aprovação de grupo deve desaparecer;
-- a contratação fracionada base (fin_award_groups/_lines) permanece intacta, e o
-- catálogo de exportação não pode listar dataset nem apontar para tabela ausente.
do $$
declare r record; m text; missing text[] := '{}';
begin
  if (select count(*) from public.fin_governance_export_datasets()
      where dataset in ('lab_scenarios', 'lab_scenario_versions')) <> 2 then
    raise exception 'rollback da aprovação de grupo removeu datasets do Financial Lab';
  end if;
  if exists (select 1 from public.fin_governance_export_datasets() where dataset like 'award_approval%') then
    raise exception 'catálogo de exportação ainda lista datasets de aprovação de grupo após rollback';
  end if;
  if not exists (select 1 from public.fin_governance_export_datasets() where dataset in ('award_groups','award_lines')) then
    raise exception 'rollback da aprovação de grupo removeu os datasets base da contratação fracionada';
  end if;
  if to_regclass('public.fin_award_groups') is null or to_regclass('public.fin_award_lines') is null then
    raise exception 'tabelas base da contratação fracionada não podem desaparecer com este rollback';
  end if;
  if to_regclass('public.fin_award_approval_requests') is not null or to_regclass('public.fin_award_approval_steps') is not null then
    raise exception 'tabelas de aprovação de grupo permanecem após rollback';
  end if;
  if to_regprocedure('public.fin_request_award_approval(uuid,jsonb,uuid[],text,jsonb)') is not null
     or to_regprocedure('public.fin_act_on_award_approval(uuid,text,text)') is not null
     or to_regprocedure('public.fin_cancel_award_approval(uuid)') is not null
     or to_regprocedure('public.fin_award_request_hash(jsonb,jsonb,text)') is not null then
    raise exception 'funções de aprovação de grupo permanecem após rollback';
  end if;
  if to_regprocedure('public.fin_record_split_award(uuid,text,jsonb,jsonb,text)') is null then
    raise exception 'fin_record_split_award não pode desaparecer com este rollback';
  end if;
  for r in select dataset, query from public.fin_governance_export_datasets() loop
    for m in select x[1] from regexp_matches(r.query, 'public\.([a-z_]+)', 'g') as x loop
      if to_regclass('public.' || m) is null then
        missing := missing || (r.dataset || ':' || m);
      end if;
    end loop;
  end loop;
  if cardinality(missing) > 0 then
    raise exception 'datasets de exportação apontam para tabelas ausentes: %', missing;
  end if;
end $$;
select 'rollback da aprovação de grupo: catálogo de exportação consistente' as result;

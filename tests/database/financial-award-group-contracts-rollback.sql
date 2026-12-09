\set ON_ERROR_STOP on
-- Regressão do rollback de docs/supabase-financial-award-group-contracts.sql
-- (ARA-20). Executa DEPOIS do rollback: só o caminho de contrato por
-- instituição do grupo deve desaparecer; fin_register_contract (decisão
-- tradicional), fin_award_groups/_lines e a Central de Relacionamentos
-- Financeiros continuam funcionando.
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'fin_contracts'
      and column_name in ('award_group_id', 'award_line_id', 'award_rfq_id')) then
    raise exception 'colunas de contrato de grupo permanecem em fin_contracts após rollback';
  end if;
  if to_regprocedure('public.fin_register_group_contract(uuid,date,date,integer,text,text,text)') is not null then
    raise exception 'fin_register_group_contract permanece após rollback';
  end if;
  if to_regprocedure('public.fin_register_contract(uuid,date,date,integer,text,text,text)') is null then
    raise exception 'fin_register_contract não pode desaparecer com este rollback';
  end if;
  if to_regclass('public.fin_award_groups') is null or to_regclass('public.fin_award_lines') is null then
    raise exception 'tabelas base da contratação fracionada não podem desaparecer com este rollback';
  end if;
  if to_regclass('public.fin_contracts') is null or to_regclass('public.fin_graph_objects') is null then
    raise exception 'fin_contracts/fin_graph_objects não podem desaparecer com este rollback';
  end if;
  if (select pg_get_constraintdef(oid) from pg_constraint where conname = 'fin_contracts_sourcing_origin')
      not ilike '%decision_id is not null%proposal_id is not null%' then
    raise exception 'rollback não restaurou a regra de origem anterior de fin_contracts';
  end if;
end $$;
-- A view precisa seguir consultável (sem referência a coluna removida).
select count(*) >= 0 as graph_objects_queryable from public.fin_graph_objects where false;
select 'rollback de contratos por instituição do grupo: estrutura anterior restaurada' as result;

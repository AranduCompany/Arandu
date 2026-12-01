\set ON_ERROR_STOP on
-- Regressão do rollback de docs/supabase-financial-split-award.sql (ARA-20).
-- Executa DEPOIS do rollback: o catálogo de exportação não pode listar datasets
-- de contratação, e nenhum dataset pode apontar para tabela ausente.
do $$
declare r record; m text; missing text[] := '{}';
begin
  if exists (select 1 from public.fin_governance_export_datasets() where dataset like 'award%') then
    raise exception 'catálogo de exportação ainda lista datasets de contratação após rollback';
  end if;
  if to_regclass('public.fin_award_groups') is not null or to_regclass('public.fin_award_lines') is not null then
    raise exception 'tabelas de contratação permanecem após rollback';
  end if;
  if to_regprocedure('public.fin_record_split_award(uuid,text,jsonb,jsonb,text)') is not null then
    raise exception 'função de contratação permanece após rollback';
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
select 'rollback de contratação fracionada: catálogo de exportação consistente' as result;

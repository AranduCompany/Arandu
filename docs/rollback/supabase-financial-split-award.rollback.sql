-- Rollback de docs/supabase-financial-split-award.sql.
-- Remove a persistência de contratação fracionada e as triggers de exclusividade.
-- Destrutivo para grupos e linhas já gravados: só execute em banco sem contratação
-- fracionada registrada, ou após exportação e revisão do proprietário. Decisões
-- tradicionais não são alteradas por esta migração e permanecem íntegras.

drop trigger if exists fin_decisions_award_exclusive on public.fin_decisions;
drop function if exists public.fin_decision_award_exclusive_guard();

drop function if exists public.fin_record_split_award(uuid, text, jsonb, jsonb, text);

drop trigger if exists fin_award_lines_append_only on public.fin_award_lines;
drop trigger if exists fin_award_groups_append_only on public.fin_award_groups;
drop trigger if exists fin_award_groups_exclusive on public.fin_award_groups;
drop function if exists public.fin_award_group_exclusive_guard();
drop function if exists public.fin_award_append_only_guard();

drop table if exists public.fin_award_lines;
drop table if exists public.fin_award_groups;

-- Marcador de schema volta ao anterior, somente se ainda for o desta migração.
update public.fin_settings set value = 'financial-demo-pool-integrity-1', updated_at = now()
  where key = 'schema_version' and value = 'financial-split-award-1';

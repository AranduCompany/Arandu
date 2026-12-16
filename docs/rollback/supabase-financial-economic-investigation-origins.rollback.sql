-- Rollback de docs/supabase-financial-economic-investigation-origins.sql.
-- Remove o vínculo evento → investigação (colunas, índices, gatilho e RPC). As investigações continuam;
-- perdem só a origem registrada (a trilha em fin_events, com origin_event e evidence_hash, permanece).
-- Destrutivo para o vínculo: só execute após exportação e revisão do proprietário.
begin;

drop function if exists public.fin_economic_investigation_from_event(uuid, uuid, uuid, uuid);
drop trigger if exists fin_economic_investigation_origin_guard on public.fin_economic_investigations;
drop function if exists public.fin_economic_investigation_origin_guard();
drop index if exists public.fin_economic_investigations_origin_idx;
drop index if exists public.fin_economic_investigations_active_origin_idx;
alter table if exists public.fin_economic_investigations drop constraint if exists fin_economic_investigations_origin_check;
alter table if exists public.fin_economic_investigations drop column if exists origin;
alter table if exists public.fin_economic_investigations drop column if exists origin_event_id;

update public.fin_settings set value = 'financial-economic-investigations-1', updated_at = now() where key = 'schema_version';

commit;

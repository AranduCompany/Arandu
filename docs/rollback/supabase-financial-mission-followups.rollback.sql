-- Recusa rollback enquanto houver observações registradas; a memória longitudinal não é descartada em silêncio.
begin;
do $$
begin
  if exists (select 1 from public.fin_economic_mission_followups) then
    raise exception 'mission followups exist; preserve history before rollback';
  end if;
end $$;
drop function if exists public.fin_economic_mission_record_followup(uuid, uuid, jsonb, text, jsonb, uuid);
drop table if exists public.fin_economic_mission_followups;
update public.fin_settings set value = 'financial-divergence-missions-1', updated_at = now() where key = 'schema_version';
commit;

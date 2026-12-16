-- Rollback da origem por evento: remove colunas, índices, gatilho e RPC; restaura o marcador anterior;
-- preserva as investigações e o restante do esquema.
do $$
begin
  if to_regprocedure('public.fin_economic_investigation_from_event(uuid,uuid,uuid,uuid)') is not null
     or to_regprocedure('public.fin_economic_investigation_origin_guard()') is not null
     or exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'fin_economic_investigations'
                and column_name in ('origin_event_id','origin'))
     or to_regclass('public.fin_economic_investigations_active_origin_idx') is not null then
    raise exception 'economic investigation origins rollback incomplete';
  end if;
  if to_regclass('public.fin_economic_investigations') is null or to_regclass('public.fin_economic_investigation_steps') is null
     or to_regprocedure('public.fin_economic_investigation_create(uuid,uuid,jsonb)') is null then
    raise exception 'previous investigation schema lost';
  end if;
  if (select value from public.fin_settings where key = 'schema_version') <> 'financial-economic-investigations-1' then raise exception 'schema marker not restored'; end if;
end $$;

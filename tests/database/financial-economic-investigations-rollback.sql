-- Rollback das investigações econômicas: remove tabelas, RPCs e hash; restaura a exportação anterior
-- e o marcador de esquema; preserva as tabelas das migrations anteriores.
do $$
begin
  if to_regclass('public.fin_economic_investigations') is not null
     or to_regclass('public.fin_economic_investigation_steps') is not null
     or to_regclass('public.fin_economic_investigation_attestations') is not null
     or to_regprocedure('public.fin_economic_investigation_create(uuid,uuid,jsonb)') is not null
     or to_regprocedure('public.fin_economic_investigation_record_step(uuid)') is not null
     or to_regprocedure('public.fin_economic_investigation_attest_step(uuid,uuid,integer,text,jsonb,jsonb)') is not null
     or to_regprocedure('public.fin_economic_investigation_set_premises(uuid,integer,jsonb)') is not null
     or to_regprocedure('public.fin_economic_investigation_transition(uuid,integer,text,text)') is not null
     or to_regprocedure('public.fin_economic_investigation_lock(uuid,integer)') is not null
     or to_regprocedure('public.fin_economic_investigation_hash(jsonb)') is not null then
    raise exception 'economic investigations rollback incomplete';
  end if;
  if exists (select 1 from public.fin_governance_export_datasets() where dataset like 'economic_investigation%') then raise exception 'export not restored'; end if;
  if not exists (select 1 from public.fin_governance_export_datasets() where dataset = 'facility_payments') then raise exception 'export regressed'; end if;
  if (select value from public.fin_settings where key = 'schema_version') <> 'financial-sgs-ipca-1' then raise exception 'schema marker not restored'; end if;
  if to_regclass('public.fin_economic_missions') is null or to_regclass('public.fin_facility_payments') is null or to_regclass('public.fin_di_captures') is null then
    raise exception 'previous tables lost';
  end if;
end $$;

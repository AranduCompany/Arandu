-- Rollback dos pagamentos realizados: remove tabela, RPCs e guarda; restaura a exportação anterior
-- e o marcador de esquema; preserva as tabelas das migrations anteriores.
do $$
begin
  if to_regclass('public.fin_facility_payments') is not null
     or to_regprocedure('public.fin_record_facility_payment(uuid,jsonb)') is not null
     or to_regprocedure('public.fin_reverse_facility_payment(uuid,text)') is not null
     or to_regprocedure('public.fin_verify_facility_payment(uuid,jsonb)') is not null
     or to_regprocedure('public.fin_facility_payment_guard()') is not null then
    raise exception 'facility payments rollback incomplete';
  end if;
  if exists (select 1 from public.fin_governance_export_datasets() where dataset = 'facility_payments') then raise exception 'export not restored'; end if;
  if not exists (select 1 from public.fin_governance_export_datasets() where dataset = 'facility_balances') then raise exception 'export regressed'; end if;
  if (select value from public.fin_settings where key = 'schema_version') <> 'financial-economic-mission-engine-1' then raise exception 'schema marker not restored'; end if;
  if to_regclass('public.fin_fee_observations') is null or to_regclass('public.fin_facility_repayments') is null then raise exception 'previous tables lost'; end if;
end $$;

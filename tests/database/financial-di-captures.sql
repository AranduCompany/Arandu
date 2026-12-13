begin;
do $$
begin
  if not has_table_privilege('authenticated', 'public.fin_di_captures', 'SELECT')
     or has_table_privilege('authenticated', 'public.fin_di_captures', 'INSERT')
     or has_table_privilege('anon', 'public.fin_di_captures', 'SELECT')
     or not has_table_privilege('service_role', 'public.fin_di_captures', 'INSERT')
     or has_table_privilege('service_role', 'public.fin_di_captures', 'UPDATE') then
    raise exception 'invalid DI capture grants';
  end if;
end $$;
do $$
declare
  lease jsonb;
  run_id uuid;
  token uuid;
  capture jsonb;
begin
  if has_function_privilege('authenticated','public.fin_store_sgs_capture(uuid,uuid,jsonb)','EXECUTE')
     or has_function_privilege('anon','public.fin_store_sgs_capture(uuid,uuid,jsonb)','EXECUTE')
     then raise exception 'SGS writer exposed'; end if;
  lease := public.fin_job_begin('sgs_12','test-sgs',clock_timestamp(),90);
  run_id := (lease->>'run_id')::uuid;
  token := (lease->>'lease_token')::uuid;
  if public.fin_job_begin('sgs_12','competing',clock_timestamp(),90) is not null then
    raise exception 'double lease';
  end if;
  capture := jsonb_build_object('series_id',12,'requested_from','2020-01-02','requested_through','2020-01-02',
    'collected_at',clock_timestamp(),'origin_url','https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados?formato=json',
    'rows','[{"data":"02/01/2020","valor":"0.050000"}]'::jsonb,'content_hash',repeat('a',64));
  perform public.fin_store_sgs_capture(run_id,token,capture);
  perform public.fin_store_sgs_capture(run_id,token,capture);
  if (select count(*) from public.fin_di_captures where content_hash=repeat('a',64)) <> 1 then
    raise exception 'duplicate capture';
  end if;
  perform public.fin_job_finish(run_id,token,'succeeded',1,0,null);
  begin
    perform public.fin_store_sgs_capture(run_id,token,capture);
    raise exception 'stale worker accepted';
  exception when raise_exception then
    if sqlerrm <> 'stale lease' then raise; end if;
  end;
end $$;
set local role authenticated;
do $$ begin
  if exists(select 1 from public.fin_di_captures) then raise exception 'non-member read'; end if;
end $$;
rollback;

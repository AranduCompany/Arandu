begin;
do $$
declare lease jsonb; payload jsonb; stored boolean; h text := repeat('a',64); now_at timestamptz := date_trunc('milliseconds',clock_timestamp());
begin
  lease := public.fin_job_begin('sgs_433','ipca-test',clock_timestamp(),90);
  if lease is null then raise exception 'missing lease'; end if;
  payload := jsonb_build_object('series_id',433,'requested_from',date_trunc('month',now_at at time zone 'UTC')::date,
    'requested_through',(now_at at time zone 'UTC')::date,'collected_at',now_at,
    'origin_url','https://api.bcb.gov.br/dados/serie/bcdata.sgs.433/dados?formato=json',
    'rows',jsonb_build_array(jsonb_build_object('data',to_char(now_at at time zone 'UTC','01/MM/YYYY'),'valor','0.20')),'content_hash',h);
  begin
    perform public.fin_store_sgs_capture((lease->>'run_id')::uuid,gen_random_uuid(),payload);
    raise exception 'stale lease accepted';
  exception when raise_exception then
    if sqlerrm='stale lease accepted' then raise; end if;
  end;
  stored:=public.fin_store_sgs_capture((lease->>'run_id')::uuid,(lease->>'lease_token')::uuid,payload);
  if not stored or not public.fin_store_sgs_capture((lease->>'run_id')::uuid,(lease->>'lease_token')::uuid,payload) then raise exception 'capture not idempotent'; end if;
  begin
    perform public.fin_store_sgs_capture((lease->>'run_id')::uuid,(lease->>'lease_token')::uuid,
      jsonb_set(payload,'{rows}',jsonb_build_array(jsonb_build_object('data',to_char(now_at at time zone 'UTC','01/MM/YYYY'),'valor','0.99'))));
    raise exception 'hash collision accepted';
  exception when raise_exception then
    if sqlerrm='hash collision accepted' then raise; end if;
  end;
  payload:=jsonb_set(jsonb_set(payload,'{content_hash}',to_jsonb(repeat('b',64))),'{rows}',jsonb_build_array(jsonb_build_object('data',to_char(now_at at time zone 'UTC','01/MM/YYYY'),'valor','0.30')));
  if not public.fin_store_sgs_capture((lease->>'run_id')::uuid,(lease->>'lease_token')::uuid,payload) then raise exception 'revision not saved'; end if;
  if (select count(*) from public.fin_di_captures where content_hash in (h,repeat('b',64)))<>2 then raise exception 'revision lost'; end if;
end $$;
rollback;

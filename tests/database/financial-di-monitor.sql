begin;
do $$
declare
  provider uuid:=gen_random_uuid(); contract uuid:=gen_random_uuid(); facility uuid:=gen_random_uuid();
  actor uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid();
  org uuid:=gen_random_uuid(); entity uuid:=gen_random_uuid(); policy uuid;
  lease jsonb; worker uuid; token uuid; sample jsonb; evidence jsonb;
  hash text:=replace(gen_random_uuid()::text,'-','')||repeat('0',32);
  failed_hash text:=replace(gen_random_uuid()::text,'-','')||repeat('1',32);
begin
  if has_function_privilege('authenticated','public.fin_di_monitor_next(uuid,uuid)','EXECUTE')
    or has_function_privilege('anon','public.fin_di_policy(uuid,uuid,boolean,bigint,text,uuid)','EXECUTE')
    or has_function_privilege('authenticated','public.fin_di_monitor_record(uuid,uuid,uuid,text,jsonb)','EXECUTE')
    then raise exception 'monitor exposed'; end if;
  insert into auth.users(id,email) values(actor,actor||'@example.invalid'),(outsider,outsider||'@example.invalid');
  insert into public.fin_organizations(id,legal_name,kind,created_by) values(org,'Monitor teste','BUYER',actor);
  insert into public.fin_legal_entities(id,organization_id,legal_name,created_by) values(entity,org,'Unidade teste',actor);
  insert into public.fin_members(organization_id,user_id,role) values(org,actor,'admin'),(org,outsider,'viewer');
  insert into public.fin_providers(id,organization_id,name,kind,created_by) values(provider,org,'Banco teste','bank',actor);
  insert into public.fin_contracts(id,organization_id,provider_id,product,starts_on,ends_on,owner_id,origin,legal_entity_id)
    values(contract,org,provider,'credit','2026-01-01','2027-01-01',actor,'imported',entity);
  insert into public.fin_facilities(id,organization_id,provider_id,kind,name,created_by,legal_entity_id,contract_id,indexer,starts_on,maturity_on,principal_amount)
    values(facility,org,provider,'term_loan','Giro',actor,entity,contract,'cdi','2026-01-01','2027-01-01',100000);
  insert into public.fin_contract_versions(contract_id,organization_id,version,effective_from,source,terms,recorded_by)
    values(contract,org,1,'2026-01-01','registration',
      '{"indexer":"cdi","spread_pct_year":0,"di_percentage":100,"di_calendar":"nenhum","di_convention":"di_252_effective_multiplicative",
        "amortization":"bullet","payment_schedule":"mensal; sem carência; pagamento: fim do período","fees":[{"unit":"one_off","amount":0}]}',actor);
  insert into public.fin_facility_balances(organization_id,facility_id,as_of,source,outstanding_amount,recorded_by)
    values(org,facility,current_date,'declared',100000,actor);
  perform set_config('request.jwt.claim.sub',outsider::text,true);
  begin
    perform public.fin_di_policy(org,entity,true,500,'nenhum',null);
    raise exception 'viewer authorized';
  exception when raise_exception then if sqlerrm<>'forbidden' then raise; end if; end;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  begin
    perform public.fin_di_policy(org,entity,true,500,'2026-02-30',null);
    raise exception 'invalid calendar accepted';
  exception when raise_exception then if sqlerrm<>'invalid capture' then raise; end if; end;
  insert into public.fin_di_captures(requested_from,requested_through,collected_at,origin_url,rows,content_hash)
    values('2020-01-01','2020-01-01',clock_timestamp(),'synthetic','[{"data":"01/01/2020","valor":"0.04"}]',md5(hash)||md5(hash));
  policy:=public.fin_di_policy(org,entity,true,500,'nenhum',null);
  begin
    perform public.fin_di_policy(org,entity,false,null,null,null);
    raise exception 'stale policy accepted';
  exception when raise_exception then if sqlerrm<>'version conflict' then raise; end if; end;
  perform set_config('request.jwt.claim.sub','',true);
  insert into public.fin_di_captures(requested_from,requested_through,collected_at,origin_url,rows,content_hash)
    values('2020-01-02','2020-01-02',clock_timestamp(),'synthetic','[{"data":"02/01/2020","valor":"0.05"}]',hash);
  lease:=public.fin_job_begin('sgs_12','monitor-test',clock_timestamp(),90);
  worker:=(lease->>'run_id')::uuid; token:=(lease->>'lease_token')::uuid;
  sample:=public.fin_di_monitor_next(worker,token);
  if sample#>>'{facilities,0,id}' is distinct from facility::text or sample#>>'{versions,0,terms,indexer}' is distinct from 'cdi'
    or (sample#>>'{balances,0,outstanding_amount}')::numeric is distinct from 100000 then raise exception 'missing portfolio'; end if;
  if sample->>'policy' is distinct from policy::text or sample#>>'{current,content_hash}' is distinct from hash then raise exception 'missing work'; end if;
  begin
    perform public.fin_di_monitor_record(worker,gen_random_uuid(),policy,hash,'{}');
    raise exception 'stale worker accepted';
  exception when raise_exception then if sqlerrm<>'stale lease' then raise; end if; end;
  evidence:=jsonb_build_object('status','material','collected_at',sample#>'{current,collected_at}',
    'before',jsonb_build_object('hash',sample#>'{previous,content_hash}'),
    'after',jsonb_build_object('hash',hash),'exposures','[{"delta_cents":"-500"}]'::jsonb);
  begin
    perform public.fin_di_monitor_record(worker,token,policy,hash,evidence-'before');
    raise exception 'missing provenance accepted';
  exception when raise_exception then if sqlerrm<>'invalid capture' then raise; end if; end;
  if not public.fin_di_monitor_record(worker,token,policy,hash,evidence)
    or public.fin_di_monitor_next(worker,token) is not null then raise exception 'monitor did not progress'; end if;
  if public.fin_di_monitor_record(worker,token,policy,hash,'{}') then raise exception 'duplicate'; end if;
  if (select count(*) from public.fin_events where legal_entity_id=entity and event_type='di_material')<>1 then raise exception 'missing material event'; end if;
  insert into public.fin_di_captures(requested_from,requested_through,collected_at,origin_url,rows,content_hash)
    values('2020-01-03','2020-01-03',clock_timestamp(),'synthetic','[{"data":"03/01/2020","valor":"0.05"}]',failed_hash);
  sample:=public.fin_di_monitor_next(worker,token);
  if sample#>>'{current,content_hash}' is distinct from failed_hash then raise exception 'missing failed work'; end if;
  evidence:=jsonb_build_object('status','assessment_failed','error_code','di_assessment_failed',
    'collected_at',sample#>'{current,collected_at}','exposures','[]'::jsonb);
  if not public.fin_di_monitor_record(worker,token,policy,failed_hash,evidence) then raise exception 'missing failure receipt'; end if;
  if public.fin_di_monitor_record(worker,token,policy,failed_hash,evidence) then raise exception 'duplicate failure receipt'; end if;
  if public.fin_di_monitor_next(worker,token) is not null then raise exception 'failed work blocked queue'; end if;
  if not exists(select 1 from public.fin_events where legal_entity_id=entity and event_type='di_monitor_assessed'
    and metadata->>'capture'=failed_hash and metadata->>'status'='assessment_failed') then raise exception 'failure receipt not visible'; end if;
  if (select count(*) from public.fin_events where legal_entity_id=entity and event_type='di_material')<>1 then raise exception 'failure generated material event'; end if;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform public.fin_di_policy(org,entity,false,null,null,policy);
  perform set_config('request.jwt.claim.sub','',true);
  begin
    perform public.fin_di_monitor_record(worker,token,policy,hash,'{}');
    raise exception 'revoked policy accepted';
  exception when raise_exception then if sqlerrm<>'forbidden' then raise; end if; end;
  perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  perform set_config('test.di_entity',entity::text,true);
end $$;
set local role authenticated;
do $$ begin
  if exists(select 1 from public.fin_events where legal_entity_id=current_setting('test.di_entity')::uuid)
    then raise exception 'tenant leak'; end if;
end $$;
rollback;

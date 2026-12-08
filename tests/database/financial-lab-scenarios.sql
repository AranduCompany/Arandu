\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('21000000-0000-4000-8000-000000000001','lab-editor@example.invalid',now()),
 ('21000000-0000-4000-8000-000000000002','lab-reader@example.invalid',now()),
 ('21000000-0000-4000-8000-000000000003','lab-outsider@example.invalid',now());
insert into public.fin_organizations(id,legal_name,kind,created_by) values
 ('21000000-0000-4000-8000-000000000011','Lab buyer','BUYER','21000000-0000-4000-8000-000000000001'),
 ('21000000-0000-4000-8000-000000000012','Other buyer','BUYER','21000000-0000-4000-8000-000000000003');
insert into public.fin_members(organization_id,user_id,role) values
 ('21000000-0000-4000-8000-000000000011','21000000-0000-4000-8000-000000000001','analyst'),
 ('21000000-0000-4000-8000-000000000011','21000000-0000-4000-8000-000000000002','viewer'),
 ('21000000-0000-4000-8000-000000000012','21000000-0000-4000-8000-000000000003','admin');
set local role service_role;
do $$
declare
  org uuid := '21000000-0000-4000-8000-000000000011';
  other_org uuid := '21000000-0000-4000-8000-000000000012';
  editor uuid := '21000000-0000-4000-8000-000000000001';
  original jsonb;
  revised jsonb;
  copied jsonb;
  scenario uuid;
  source uuid;
  input jsonb := '{"principal":100.01,"monthlyRatePct":1.234567,"termMonths":2,"system":"sac"}';
begin
  original := public.fin_lab_scenario_command(editor,org,null,null,'create','Base','Premissa original',input,null);
  scenario := (original #>> '{scenario,id}')::uuid;
  source := (original #>> '{version,id}')::uuid;
  revised := public.fin_lab_scenario_command(editor,org,scenario,1,'revise','Base','Revisão',input || '{"principal":200.02}',null);
  if revised #>> '{version,version}' <> '2' then raise exception 'revision lost'; end if;
  begin
    perform public.fin_lab_scenario_command(editor,org,scenario,1,'revise','Base','Obsoleta',input,null);
    raise exception 'stale revision accepted';
  exception when serialization_failure then null;
  end;
  begin
    perform public.fin_lab_scenario_command('21000000-0000-4000-8000-000000000002',org,null,null,'create','Invasão','',input,null);
    raise exception 'viewer wrote';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.fin_lab_scenario_command('21000000-0000-4000-8000-000000000003',other_org,null,null,'duplicate','Invasão',null,null,source);
    raise exception 'cross organization duplicate accepted';
  exception when no_data_found then null;
  end;
  copied := public.fin_lab_scenario_command(editor,org,null,null,'duplicate','Cópia',null,null,source);
  if copied #> '{version,inputs}' is distinct from input then raise exception 'premises lost'; end if;
  perform public.fin_lab_scenario_command(editor,org,scenario,2,'archive',null,null,null,null);
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','21000000-0000-4000-8000-000000000003',true);
do $$ begin
  if exists(select 1 from public.fin_lab_scenarios)
     or exists(select 1 from public.fin_lab_scenario_versions) then
    raise exception 'cross organization read';
  end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-00000000c0de',true);
do $$ begin
  if exists(select 1 from public.fin_lab_scenarios)
     or exists(select 1 from public.fin_lab_scenario_versions) then
    raise exception 'external user read';
  end if;
end $$;
select set_config('request.jwt.claim.sub','21000000-0000-4000-8000-000000000002',true);
do $$ begin
  if (select count(*) from public.fin_lab_scenarios) <> 2
     or (select count(*) from public.fin_lab_scenario_versions) <> 3 then
    raise exception 'scenarios or history unavailable';
  end if;
  begin
    delete from public.fin_lab_scenario_versions;
    raise exception 'direct delete accepted';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;

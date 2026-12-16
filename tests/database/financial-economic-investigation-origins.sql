\set ON_ERROR_STOP on
-- Investigação originada de evento econômico (evento material do CDI → investigação). Fixtures sintéticas;
-- tudo numa transação desfeita no fim. Cobre: superfície, papéis, isolamento entre organizações e entidades,
-- identidade do evento resolvida no banco (tipo, entidade, organização), evidência estrutural, corte na data
-- de referência do evento, premissas vazias, idempotência (mesma chave, outra pessoa, recuperação de
-- consolidada, nova após cancelamento), eventos distintos não se fundem, origem imutável, índice único
-- de investigação ativa por evento e trilha de criação.
begin;
insert into auth.users(id,email) values
('00000000-0000-4000-8000-0000000f6101','eo-admin@example.invalid'),
('00000000-0000-4000-8000-0000000f6102','eo-analyst@example.invalid'),
('00000000-0000-4000-8000-0000000f6103','eo-viewer@example.invalid'),
('00000000-0000-4000-8000-0000000f6104','eo-manager@example.invalid'),
('00000000-0000-4000-8000-0000000f6105','eo-other@example.invalid'),
('00000000-0000-4000-8000-0000000f6106','eo-scoped@example.invalid');
insert into public.fin_organizations(id,legal_name,kind,created_by) values
('00000000-0000-4000-8000-0000000f6201','EO Buyer','BUYER','00000000-0000-4000-8000-0000000f6101'),
('00000000-0000-4000-8000-0000000f6202','EO Other Buyer','BUYER','00000000-0000-4000-8000-0000000f6105');
insert into public.fin_members(organization_id,user_id,role) values
('00000000-0000-4000-8000-0000000f6201','00000000-0000-4000-8000-0000000f6101','admin'),
('00000000-0000-4000-8000-0000000f6201','00000000-0000-4000-8000-0000000f6102','analyst'),
('00000000-0000-4000-8000-0000000f6201','00000000-0000-4000-8000-0000000f6103','viewer'),
('00000000-0000-4000-8000-0000000f6201','00000000-0000-4000-8000-0000000f6104','finance_manager'),
('00000000-0000-4000-8000-0000000f6201','00000000-0000-4000-8000-0000000f6106','finance_manager'),
('00000000-0000-4000-8000-0000000f6202','00000000-0000-4000-8000-0000000f6105','admin');
insert into public.fin_legal_entities(id,organization_id,legal_name,created_by) values
('00000000-0000-4000-8000-0000000f6401','00000000-0000-4000-8000-0000000f6201','EO Entity A','00000000-0000-4000-8000-0000000f6101'),
('00000000-0000-4000-8000-0000000f6402','00000000-0000-4000-8000-0000000f6201','EO Entity B','00000000-0000-4000-8000-0000000f6101'),
('00000000-0000-4000-8000-0000000f6403','00000000-0000-4000-8000-0000000f6202','EO Other Entity','00000000-0000-4000-8000-0000000f6105');
update public.fin_members set entity_scope='entities' where user_id='00000000-0000-4000-8000-0000000f6106';
insert into public.fin_member_entity_grants(organization_id,user_id,entity_id,granted_by) values
('00000000-0000-4000-8000-0000000f6201','00000000-0000-4000-8000-0000000f6106','00000000-0000-4000-8000-0000000f6402','00000000-0000-4000-8000-0000000f6101');

-- Eventos do monitor (gravados pelo servidor; aqui pelo dono do banco). Dois eventos materiais distintos na
-- entidade A (capturas diferentes), um na entidade B, um em outra organização, uma avaliação não material e
-- um evento material sem evidência estrutural.
create or replace function pg_temp.eo_meta(p_after text, p_before text, p_collected text) returns jsonb language sql as $$
  select jsonb_build_object('method','di-monitor-v1','series_id',12,'currency','BRL','status','material','collected_at',p_collected,
    'before',jsonb_build_object('hash',p_before),'after',jsonb_build_object('hash',p_after),'capture',p_after,
    'policy','00000000-0000-4000-8000-0000000f6999','threshold_cents',100000,'run','00000000-0000-4000-8000-0000000f6998',
    'exposures',jsonb_build_array(jsonb_build_object('facility_id','00000000-0000-4000-8000-0000000f6997','delta_cents',250000))) $$;
insert into public.fin_events(id,organization_id,entity_type,entity_id,event_type,legal_entity_id,metadata,happened_at) values
('00000000-0000-4000-8000-0000000f6501','00000000-0000-4000-8000-0000000f6201','legal_entity','00000000-0000-4000-8000-0000000f6401','di_material','00000000-0000-4000-8000-0000000f6401',
  pg_temp.eo_meta(repeat('a',64), repeat('b',64), '2026-11-03T02:30:00Z'), '2026-11-03T09:00:00Z'),
('00000000-0000-4000-8000-0000000f6502','00000000-0000-4000-8000-0000000f6201','legal_entity','00000000-0000-4000-8000-0000000f6401','di_material','00000000-0000-4000-8000-0000000f6401',
  pg_temp.eo_meta(repeat('c',64), repeat('a',64), '2026-11-10T13:00:00Z'), '2026-11-10T14:00:00Z'),
('00000000-0000-4000-8000-0000000f6503','00000000-0000-4000-8000-0000000f6201','legal_entity','00000000-0000-4000-8000-0000000f6402','di_material','00000000-0000-4000-8000-0000000f6402',
  pg_temp.eo_meta(repeat('a',64), repeat('b',64), '2026-11-03T02:30:00Z'), '2026-11-03T09:00:00Z'),
('00000000-0000-4000-8000-0000000f6504','00000000-0000-4000-8000-0000000f6202','legal_entity','00000000-0000-4000-8000-0000000f6403','di_material','00000000-0000-4000-8000-0000000f6403',
  pg_temp.eo_meta(repeat('a',64), repeat('b',64), '2026-11-03T02:30:00Z'), '2026-11-03T09:00:00Z'),
('00000000-0000-4000-8000-0000000f6505','00000000-0000-4000-8000-0000000f6201','legal_entity','00000000-0000-4000-8000-0000000f6401','di_monitor_assessed','00000000-0000-4000-8000-0000000f6401',
  pg_temp.eo_meta(repeat('d',64), repeat('c',64), '2026-11-12T13:00:00Z') || '{"status":"assessed"}', '2026-11-12T14:00:00Z'),
('00000000-0000-4000-8000-0000000f6506','00000000-0000-4000-8000-0000000f6201','legal_entity','00000000-0000-4000-8000-0000000f6401','di_material','00000000-0000-4000-8000-0000000f6401',
  pg_temp.eo_meta(repeat('e',64), repeat('d',64), 'não é data'), '2026-11-13T14:00:00Z');

create temporary table eo_fixture(key text primary key, value text);
grant all on eo_fixture to authenticated;
create or replace function pg_temp.fx(p_key text) returns text language sql as $$ select value from eo_fixture where key=p_key $$;
create or replace function pg_temp.put(p_key text, p_value text) returns void language sql as $$
  insert into eo_fixture values (p_key, p_value) on conflict (key) do update set value = excluded.value $$;
create or replace function pg_temp.as_user(p_user text) returns void language sql as $$ select set_config('request.jwt.claim.sub',p_user,true) $$;
create or replace function pg_temp.eo_expect_error(p_sql text,p_expected text) returns void language plpgsql as $$
begin
 begin execute p_sql;
 exception when others then
   if sqlerrm not like p_expected||'%' then raise exception 'unexpected failure: % (expected %)',sqlerrm,p_expected; end if;
   return;
 end;
 raise exception 'expected failure did not occur: %',p_sql;
end $$;
create or replace function pg_temp.eo_from(p_entity text, p_event text, p_key text) returns jsonb language sql as $$
  select public.fin_economic_investigation_from_event('00000000-0000-4000-8000-0000000f6201', p_entity::uuid, p_event::uuid, p_key::uuid) $$;
-- Etapa atestada pelo servidor (como service_role) e consumida pela pessoa, para poder consolidar.
create or replace function pg_temp.eo_attest(p_inv uuid, p_version integer) returns uuid language sql security definer set search_path = '' as $$
 select public.fin_economic_investigation_attest_step(auth.uid(), p_inv, p_version, 'list_material_events', '{}'::jsonb,
   jsonb_build_object('status','ok','coverage','calculated','coverage_gaps','[]'::jsonb,'methodologies','["di-monitor-v1"]'::jsonb,'sources','[]'::jsonb,
     'result', jsonb_build_object('blocks','[]'::jsonb))) $$;
create or replace function pg_temp.eo_version(p_inv uuid) returns integer language sql security definer set search_path = '' as $$
 select version from public.fin_economic_investigations where id = p_inv $$;
grant execute on function pg_temp.fx(text), pg_temp.put(text,text), pg_temp.as_user(text), pg_temp.eo_expect_error(text,text),
  pg_temp.eo_from(text,text,text), pg_temp.eo_attest(uuid,integer), pg_temp.eo_version(uuid) to authenticated;

-- 0. Superfície: só authenticated executa; o gatilho de guarda não é chamável; a tabela continua só leitura.
do $$
begin
  if has_function_privilege('anon','public.fin_economic_investigation_from_event(uuid,uuid,uuid,uuid)','EXECUTE')
     or not has_function_privilege('authenticated','public.fin_economic_investigation_from_event(uuid,uuid,uuid,uuid)','EXECUTE')
     or has_function_privilege('authenticated','public.fin_economic_investigation_origin_guard()','EXECUTE')
     or has_table_privilege('authenticated','public.fin_economic_investigations','UPDATE')
     or has_table_privilege('authenticated','public.fin_economic_investigations','INSERT') then
    raise exception 'origin surface exposed';
  end if;
end $$;

set role authenticated;

-- 1. Papéis e escopo: viewer, outra organização e gerente sem a entidade A não originam investigação.
select pg_temp.as_user('00000000-0000-4000-8000-0000000f6103');
select pg_temp.eo_expect_error($q$select pg_temp.eo_from('00000000-0000-4000-8000-0000000f6401','00000000-0000-4000-8000-0000000f6501','9b000000-0000-4000-8000-000000000001')$q$,'forbidden');
select pg_temp.as_user('00000000-0000-4000-8000-0000000f6105');
select pg_temp.eo_expect_error($q$select pg_temp.eo_from('00000000-0000-4000-8000-0000000f6401','00000000-0000-4000-8000-0000000f6501','9b000000-0000-4000-8000-000000000001')$q$,'forbidden');
select pg_temp.as_user('00000000-0000-4000-8000-0000000f6106');
select pg_temp.eo_expect_error($q$select pg_temp.eo_from('00000000-0000-4000-8000-0000000f6401','00000000-0000-4000-8000-0000000f6501','9b000000-0000-4000-8000-000000000001')$q$,'forbidden');

-- 2. Identidade do evento resolvida no banco: evento de outra entidade, de outra organização, de outro tipo
--    ou inexistente é "indisponível", sem distinguir os casos.
select pg_temp.as_user('00000000-0000-4000-8000-0000000f6102');
select pg_temp.eo_expect_error($q$select pg_temp.eo_from('00000000-0000-4000-8000-0000000f6401','00000000-0000-4000-8000-0000000f6503','9b000000-0000-4000-8000-000000000001')$q$,'investigation event unavailable');
select pg_temp.eo_expect_error($q$select pg_temp.eo_from('00000000-0000-4000-8000-0000000f6401','00000000-0000-4000-8000-0000000f6504','9b000000-0000-4000-8000-000000000001')$q$,'investigation event unavailable');
select pg_temp.eo_expect_error($q$select pg_temp.eo_from('00000000-0000-4000-8000-0000000f6401','00000000-0000-4000-8000-0000000f6505','9b000000-0000-4000-8000-000000000001')$q$,'investigation event unavailable');
select pg_temp.eo_expect_error($q$select pg_temp.eo_from('00000000-0000-4000-8000-0000000f6401','00000000-0000-4000-8000-0000000f6599','9b000000-0000-4000-8000-000000000001')$q$,'investigation event unavailable');
-- Evento de outra organização pedido com a organização dona: o chamador não é membro dela.
select pg_temp.eo_expect_error($q$select public.fin_economic_investigation_from_event('00000000-0000-4000-8000-0000000f6202','00000000-0000-4000-8000-0000000f6403','00000000-0000-4000-8000-0000000f6504','9b000000-0000-4000-8000-000000000001')$q$,'forbidden');
-- Evidência estrutural ausente: recusado, nada criado.
select pg_temp.eo_expect_error($q$select pg_temp.eo_from('00000000-0000-4000-8000-0000000f6401','00000000-0000-4000-8000-0000000f6506','9b000000-0000-4000-8000-000000000001')$q$,'investigation event evidence invalid');
select pg_temp.eo_expect_error($q$select pg_temp.eo_from('00000000-0000-4000-8000-0000000f6401','00000000-0000-4000-8000-0000000f6501',null)$q$,'invalid investigation');

-- 3. Criação pelo analista: objetivo 'event', corte na data de referência do evento (coleta em São Paulo:
--    02h30 UTC de 03/11 é 02/11 no horário de Brasília), premissas vazias, origem copiada do evento.
select pg_temp.put('inv', pg_temp.eo_from('00000000-0000-4000-8000-0000000f6401','00000000-0000-4000-8000-0000000f6501','9b000000-0000-4000-8000-000000000001')->>'id');
do $$
declare v public.fin_economic_investigations;
begin
  select * into v from public.fin_economic_investigations where id = pg_temp.fx('inv')::uuid;
  if v.objective_kind <> 'event' or v.as_of <> date '2026-11-02' or v.premises <> '{}'::jsonb or v.state <> 'open'
     or v.title <> 'Evento material do CDI de 02/11/2026' or v.origin_event_id <> '00000000-0000-4000-8000-0000000f6501'
     or v.legal_entity_id <> '00000000-0000-4000-8000-0000000f6401' or v.created_by <> '00000000-0000-4000-8000-0000000f6102' then
    raise exception 'origin investigation shape: %', row_to_json(v);
  end if;
  if v.origin->>'kind' <> 'economic_event' or v.origin->>'capture' <> repeat('a',64) or v.origin->>'baseline_capture' <> repeat('b',64)
     or v.origin->>'reference_date' <> '2026-11-02' or (v.origin->>'exposures')::int <> 1 or (v.origin->>'threshold_cents')::bigint <> 100000
     or v.origin->>'method' <> 'di-monitor-v1' or v.origin->>'evidence_hash' !~ '^[a-f0-9]{64}$'
     or v.origin->>'evidence_hash' <> public.fin_economic_investigation_hash((select metadata from public.fin_events where id = '00000000-0000-4000-8000-0000000f6501')) then
    raise exception 'origin snapshot: %', v.origin;
  end if;
  if not exists (select 1 from public.fin_events where entity_type = 'economic_investigation' and entity_id = v.id and event_type = 'economic_investigation_created'
                  and metadata->>'origin_event' = '00000000-0000-4000-8000-0000000f6501' and metadata->>'evidence_hash' = v.origin->>'evidence_hash') then
    raise exception 'creation trail missing origin';
  end if;
end $$;

-- 4. Idempotência: mesma chave devolve a mesma; outra pessoa (gerente) e outra chave recuperam a mesma;
--    a mesma chave apontando para outro evento é conflito.
do $$
begin
  if pg_temp.eo_from('00000000-0000-4000-8000-0000000f6401','00000000-0000-4000-8000-0000000f6501','9b000000-0000-4000-8000-000000000001')
     <> jsonb_build_object('id', pg_temp.fx('inv'), 'version', 1, 'state', 'open', 'linked', 'existing') then raise exception 'same key not idempotent'; end if;
  if pg_temp.eo_from('00000000-0000-4000-8000-0000000f6401','00000000-0000-4000-8000-0000000f6501','9b000000-0000-4000-8000-000000000002')->>'id' <> pg_temp.fx('inv') then
    raise exception 'second request created duplicate';
  end if;
end $$;
select pg_temp.eo_expect_error($q$select pg_temp.eo_from('00000000-0000-4000-8000-0000000f6401','00000000-0000-4000-8000-0000000f6502','9b000000-0000-4000-8000-000000000001')$q$,'investigation conflict');
select pg_temp.as_user('00000000-0000-4000-8000-0000000f6104');
do $$
begin
  if pg_temp.eo_from('00000000-0000-4000-8000-0000000f6401','00000000-0000-4000-8000-0000000f6501','9b000000-0000-4000-8000-000000000003')->>'linked' <> 'existing' then
    raise exception 'another member duplicated the event investigation';
  end if;
  -- Outro evento (outra captura) é outra investigação, mesmo com descrição igual.
  perform pg_temp.put('inv2', pg_temp.eo_from('00000000-0000-4000-8000-0000000f6401','00000000-0000-4000-8000-0000000f6502','9b000000-0000-4000-8000-000000000004')->>'id');
  if pg_temp.fx('inv2') = pg_temp.fx('inv') then raise exception 'distinct events merged'; end if;
  if (select count(*) from public.fin_economic_investigations where origin_event_id = '00000000-0000-4000-8000-0000000f6501') <> 1 then raise exception 'duplicate investigations'; end if;
end $$;

-- 5. Leitura por RLS: outra organização e gerente sem a entidade A não veem a investigação nem a origem.
select pg_temp.as_user('00000000-0000-4000-8000-0000000f6105');
do $$ begin if exists (select 1 from public.fin_economic_investigations where origin_event_id is not null) then raise exception 'cross-tenant origin read'; end if; end $$;
select pg_temp.as_user('00000000-0000-4000-8000-0000000f6106');
do $$ begin if exists (select 1 from public.fin_economic_investigations where id = pg_temp.fx('inv')::uuid) then raise exception 'cross-entity origin read'; end if; end $$;

-- 6. Consolidada é recuperada como registro; cancelada libera uma nova investigação do mesmo evento.
select pg_temp.as_user('00000000-0000-4000-8000-0000000f6102');
select public.fin_economic_investigation_record_step(pg_temp.eo_attest(pg_temp.fx('inv')::uuid, pg_temp.eo_version(pg_temp.fx('inv')::uuid)));
select public.fin_economic_investigation_transition(pg_temp.fx('inv')::uuid, pg_temp.eo_version(pg_temp.fx('inv')::uuid), 'consolidate');
do $$
declare r jsonb;
begin
  r := pg_temp.eo_from('00000000-0000-4000-8000-0000000f6401','00000000-0000-4000-8000-0000000f6501','9b000000-0000-4000-8000-000000000005');
  if r->>'id' <> pg_temp.fx('inv') or r->>'state' <> 'consolidated' or r->>'linked' <> 'existing' then raise exception 'consolidated not recovered: %', r; end if;
end $$;
select public.fin_economic_investigation_transition(pg_temp.fx('inv2')::uuid, pg_temp.eo_version(pg_temp.fx('inv2')::uuid), 'cancel', 'Aberta por engano');
do $$
declare r jsonb;
begin
  r := pg_temp.eo_from('00000000-0000-4000-8000-0000000f6401','00000000-0000-4000-8000-0000000f6502','9b000000-0000-4000-8000-000000000006');
  if r->>'id' = pg_temp.fx('inv2') or r->>'linked' <> 'created' or r->>'state' <> 'open' then raise exception 'cancelled not replaced: %', r; end if;
  perform pg_temp.put('inv3', r->>'id');
end $$;

-- 7. A pessoa não altera a tabela diretamente.
select pg_temp.eo_expect_error($q$update public.fin_economic_investigations set origin = null, origin_event_id = null where id = '$q$ || pg_temp.fx('inv') || $q$'$q$,'permission denied');

reset role;
-- 8. Origem imutável mesmo para o dono do banco; uma só ativa por evento; origem coerente com o objetivo.
select pg_temp.eo_expect_error($q$update public.fin_economic_investigations set origin_event_id = '00000000-0000-4000-8000-0000000f6502' where id = '$q$ || pg_temp.fx('inv') || $q$'$q$,'investigation origin immutable');
select pg_temp.eo_expect_error($q$update public.fin_economic_investigations set origin = origin || '{"capture":"x"}' where id = '$q$ || pg_temp.fx('inv') || $q$'$q$,'investigation origin immutable');
select pg_temp.eo_expect_error($q$insert into public.fin_economic_investigations(organization_id,legal_entity_id,objective_kind,title,as_of,request_key,created_by,updated_by,origin_event_id,origin)
  select organization_id,legal_entity_id,objective_kind,title,as_of,'9b000000-0000-4000-8000-000000000099',created_by,updated_by,origin_event_id,origin
  from public.fin_economic_investigations where id = '$q$ || pg_temp.fx('inv3') || $q$'$q$,'duplicate key value');
select pg_temp.eo_expect_error($q$insert into public.fin_economic_investigations(organization_id,legal_entity_id,objective_kind,title,as_of,request_key,created_by,updated_by,origin_event_id,origin)
  select organization_id,legal_entity_id,'costs',title,as_of,'9b000000-0000-4000-8000-000000000098',created_by,updated_by,'00000000-0000-4000-8000-0000000f6503',
    origin || '{"event_id":"00000000-0000-4000-8000-0000000f6503"}' from public.fin_economic_investigations where id = '$q$ || pg_temp.fx('inv3') || $q$'$q$,'new row for relation');
-- Nenhuma missão nem tarefa nasce da origem por evento.
do $$
begin
  if exists (select 1 from public.fin_economic_missions where organization_id = '00000000-0000-4000-8000-0000000f6201')
     or exists (select 1 from public.fin_tasks where organization_id = '00000000-0000-4000-8000-0000000f6201') then
    raise exception 'event origin created operational work';
  end if;
end $$;

rollback;

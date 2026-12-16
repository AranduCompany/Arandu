-- Arandu — investigação originada de um evento econômico (ARA-31, P-ARA-1: evento → investigação).
--
-- Um evento material do monitor do CDI (fin_events, event_type = 'di_material', gravado só pelo servidor)
-- pode originar ou recuperar uma investigação econômica. O vínculo é persistido na investigação:
--   * origin_event_id: o id do evento, resolvido e validado aqui, sob o papel e o escopo de entidade de
--     quem pede. A referência enviada pelo cliente não é prova de autorização: evento de outra organização,
--     de outra entidade, de outro tipo ou sem evidência estrutural é recusado com a mesma mensagem.
--   * origin: retrato imutável da evidência de origem (captura, linha de base, coleta, política, limiar,
--     método, contagem de exposições e hash do registro do evento). Só copia o que o evento contém;
--     nada é inferido ou completado.
--
-- Regras:
--   * O corte (as_of) é a data de referência do evento (dia da coleta da captura, em America/Sao_Paulo):
--     a investigação analisa a carteira como estava naquele dia, sem informação posterior.
--   * Premissas começam vazias: nenhuma hipótese é inventada. Detectar o evento não conclui nada; o
--     impacto é investigado pelas etapas do plano (objetivo 'event').
--   * Idempotência por evento (lock transacional + índice único parcial): no máximo uma investigação
--     aberta ou interrompida por evento. Pedido repetido, clique duplo, execução simultânea ou outra
--     pessoa da mesma entidade recuperam a existente. Consolidada também é recuperada (é o registro da
--     conclusão). Só cancelada libera uma nova. Eventos diferentes (outra captura) nunca se fundem.
--   * origin_event_id e origin não mudam depois de gravados.
--   * Nada aqui cria missão, tarefa, pagamento ou comunicação.
begin;

alter table public.fin_economic_investigations add column if not exists origin_event_id uuid;
alter table public.fin_economic_investigations add column if not exists origin jsonb;
alter table public.fin_economic_investigations drop constraint if exists fin_economic_investigations_origin_check;
alter table public.fin_economic_investigations add constraint fin_economic_investigations_origin_check check (
  (origin_event_id is null and origin is null)
  or (origin_event_id is not null and jsonb_typeof(origin) = 'object' and octet_length(origin::text) <= 4096
      and origin->>'kind' = 'economic_event' and origin->>'event_id' = origin_event_id::text and objective_kind = 'event'));
-- No máximo uma investigação ativa por evento.
create unique index if not exists fin_economic_investigations_active_origin_idx
  on public.fin_economic_investigations(organization_id, origin_event_id) where origin_event_id is not null and state in ('open','paused');
create index if not exists fin_economic_investigations_origin_idx
  on public.fin_economic_investigations(organization_id, legal_entity_id, origin_event_id, created_at desc) where origin_event_id is not null;

create or replace function public.fin_economic_investigation_origin_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.origin_event_id is distinct from old.origin_event_id or new.origin is distinct from old.origin then
    raise exception 'investigation origin immutable';
  end if;
  return new;
end $$;
drop trigger if exists fin_economic_investigation_origin_guard on public.fin_economic_investigations;
create trigger fin_economic_investigation_origin_guard before update on public.fin_economic_investigations
  for each row execute function public.fin_economic_investigation_origin_guard();

-- Criar ou recuperar a investigação de um evento material do CDI.
-- Devolve { id, version, state, linked: 'created' | 'existing' }.
create or replace function public.fin_economic_investigation_from_event(p_org uuid, p_entity uuid, p_event uuid, p_request_key uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare ev public.fin_events; v public.fin_economic_investigations; v_ref date; v_collected timestamptz; v_origin jsonb;
begin
  if auth.uid() is null or p_org is null or p_entity is null or p_event is null
     or not public.fin_entity_allows(p_org, p_entity, array['admin','finance_manager','analyst'])
     or not exists (select 1 from public.fin_organizations o where o.id = p_org and o.kind = 'BUYER') then raise exception 'forbidden'; end if;
  if not exists (select 1 from public.fin_legal_entities e where e.organization_id = p_org and e.id = p_entity and e.status = 'active') then
    raise exception 'invalid legal entity';
  end if;
  if public.fin_governance_org_locked(p_org) then raise exception 'organization offboarding'; end if;
  if p_request_key is null then raise exception 'invalid investigation'; end if;

  -- O evento é lido pela chave completa: id, organização, entidade e tipo. Qualquer divergência é "indisponível".
  select * into ev from public.fin_events
   where id = p_event and organization_id = p_org and legal_entity_id = p_entity
     and event_type = 'di_material' and entity_type = 'legal_entity' and entity_id = p_entity;
  if not found then raise exception 'investigation event unavailable'; end if;

  -- Evidência estrutural mínima: o que a investigação vai citar precisa existir no próprio evento.
  begin
    v_collected := (ev.metadata->>'collected_at')::timestamptz;
  exception when others then raise exception 'investigation event evidence invalid';
  end;
  if v_collected is null or ev.metadata->>'status' is distinct from 'material'
     or coalesce(ev.metadata->>'capture', '') !~ '^[0-9a-f]{64}$'
     or ev.metadata#>>'{after,hash}' is distinct from ev.metadata->>'capture'
     or coalesce(ev.metadata#>>'{before,hash}', '') !~ '^[0-9a-f]{64}$'
     or jsonb_typeof(ev.metadata->'exposures') is distinct from 'array' or jsonb_array_length(ev.metadata->'exposures') = 0 then
    raise exception 'investigation event evidence invalid';
  end if;
  v_ref := (v_collected at time zone 'America/Sao_Paulo')::date;
  if v_ref > current_date then raise exception 'investigation event evidence invalid'; end if;

  -- Serializa pedidos para o mesmo evento (cliques, abas, pessoas e retentativas simultâneos).
  perform pg_advisory_xact_lock(hashtextextended('fin_economic_investigation_origin:' || p_event::text, 0));

  -- Mesma chave já usada por esta pessoa: devolve a mesma investigação se for deste evento; senão, conflito.
  select * into v from public.fin_economic_investigations where organization_id = p_org and created_by = auth.uid() and request_key = p_request_key;
  if found then
    if v.origin_event_id is distinct from p_event then raise exception 'investigation conflict'; end if;
    return jsonb_build_object('id', v.id, 'version', v.version, 'state', v.state, 'linked', 'existing');
  end if;

  -- Investigação existente do evento: a ativa primeiro; sem ativa, a consolidada mais recente.
  select * into v from public.fin_economic_investigations
   where organization_id = p_org and origin_event_id = p_event and state <> 'cancelled'
   order by (state in ('open','paused')) desc, created_at desc, id desc limit 1;
  if found then return jsonb_build_object('id', v.id, 'version', v.version, 'state', v.state, 'linked', 'existing'); end if;

  v_origin := jsonb_strip_nulls(jsonb_build_object(
    'kind', 'economic_event', 'event_id', ev.id::text, 'event_type', ev.event_type, 'recorded_at', ev.happened_at,
    'reference_date', v_ref, 'collected_at', v_collected, 'method', ev.metadata->>'method', 'series_id', ev.metadata->'series_id',
    'currency', ev.metadata->>'currency', 'capture', ev.metadata->>'capture', 'baseline_capture', ev.metadata#>>'{before,hash}',
    'policy_event_id', ev.metadata->>'policy', 'threshold_cents', ev.metadata->'threshold_cents',
    'exposures', jsonb_array_length(ev.metadata->'exposures'),
    'evidence_hash', public.fin_economic_investigation_hash(ev.metadata)));
  begin
    insert into public.fin_economic_investigations(organization_id, legal_entity_id, objective_kind, title, as_of, premises,
      request_key, created_by, updated_by, origin_event_id, origin)
    values (p_org, p_entity, 'event', 'Evento material do CDI de ' || to_char(v_ref, 'DD/MM/YYYY'), v_ref, '{}'::jsonb,
      p_request_key, auth.uid(), auth.uid(), ev.id, v_origin)
    returning * into v;
  exception when check_violation or not_null_violation or foreign_key_violation then raise exception 'invalid investigation';
  end;
  perform public.fin_economic_investigation_event(v, 'economic_investigation_created',
    jsonb_build_object('objective_kind', v.objective_kind, 'as_of', v.as_of, 'origin_event', ev.id, 'evidence_hash', v_origin->>'evidence_hash'));
  return jsonb_build_object('id', v.id, 'version', v.version, 'state', v.state, 'linked', 'created');
end $$;

revoke all on function public.fin_economic_investigation_origin_guard() from public, anon, authenticated;
revoke all on function public.fin_economic_investigation_from_event(uuid, uuid, uuid, uuid) from public, anon;
grant execute on function public.fin_economic_investigation_from_event(uuid, uuid, uuid, uuid) to authenticated;

insert into public.fin_settings(key, value)
values ('schema_version', 'financial-economic-investigation-origins-1')
on conflict (key) do update set value = excluded.value, updated_at = now();

commit;

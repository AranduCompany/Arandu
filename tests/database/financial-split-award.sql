\set ON_ERROR_STOP on
-- Contratação fracionada (docs/supabase-financial-split-award.sql, ARA-20).
-- Cobre: aceite explícito, limites da instituição, precisão monetária, versão
-- exata, demanda = alocação, idempotência, exclusividade com decisão tradicional,
-- append-only, isolamento entre organizações e privilégios.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-00000000f301', 'sa-buyer@example.invalid'),
  ('00000000-0000-4000-8000-00000000f302', 'sa-prov1@example.invalid'),
  ('00000000-0000-4000-8000-00000000f303', 'sa-analyst@example.invalid'),
  ('00000000-0000-4000-8000-00000000f304', 'sa-other@example.invalid'),
  ('00000000-0000-4000-8000-00000000f305', 'sa-prov2@example.invalid'),
  ('00000000-0000-4000-8000-00000000f306', 'sa-prov3@example.invalid'),
  ('00000000-0000-4000-8000-00000000f307', 'sa-prov4@example.invalid')
on conflict (id) do nothing;
insert into public.fin_pilot_allowlist (pattern, created_by, note)
  select email, '00000000-0000-4000-8000-00000000f301', 'split award test' from auth.users
   where id in ('00000000-0000-4000-8000-00000000f301','00000000-0000-4000-8000-00000000f302','00000000-0000-4000-8000-00000000f304',
                '00000000-0000-4000-8000-00000000f305','00000000-0000-4000-8000-00000000f306','00000000-0000-4000-8000-00000000f307')
on conflict (pattern) do nothing;
create temporary table sa_ids (key text primary key, value text);
grant all on sa_ids to authenticated;
create or replace function pg_temp.expect_error(p_sql text, p_message text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'esperava falha "%" em: %', p_message, p_sql;
exception when others then
  if sqlerrm not like p_message || '%' then raise exception 'falha inesperada em %: % (esperava %)', p_sql, sqlerrm, p_message; end if;
end $$;
grant execute on function pg_temp.expect_error(text, text) to authenticated;

do $$ begin
  if has_function_privilege('anon', 'public.fin_record_split_award(uuid,text,jsonb,jsonb,text)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.fin_record_split_award(uuid,text,jsonb,jsonb,text)', 'EXECUTE') then
    raise exception 'concessões de fin_record_split_award';
  end if;
  if (select prosecdef from pg_proc where oid = 'public.fin_record_split_award(uuid,text,jsonb,jsonb,text)'::regprocedure) is not true
     or not exists (select 1 from pg_proc where oid = 'public.fin_record_split_award(uuid,text,jsonb,jsonb,text)'::regprocedure
                    and proconfig @> array['search_path=""']) then
    raise exception 'fin_record_split_award precisa ser definer com search_path vazio';
  end if;
end $$;

-- Organizações e papéis (setup pelas RPCs reais, como nos testes de decisão).
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000f301', false);
insert into sa_ids select 'buyer', public.fin_create_organization('Compradora split DEMO', 'BUYER');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000f302', false);
insert into sa_ids select 'prov1', public.fin_create_organization('Provedora 1 split DEMO', 'PROVIDER');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000f305', false);
insert into sa_ids select 'prov2', public.fin_create_organization('Provedora 2 split DEMO', 'PROVIDER');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000f306', false);
insert into sa_ids select 'prov3', public.fin_create_organization('Provedora 3 split DEMO', 'PROVIDER');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000f307', false);
insert into sa_ids select 'prov4', public.fin_create_organization('Provedora 4 split DEMO', 'PROVIDER');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000f304', false);
insert into sa_ids select 'other', public.fin_create_organization('Outra compradora split DEMO', 'BUYER');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000f301', false);
reset role;
insert into public.fin_members (organization_id, user_id, role)
  select value::uuid, '00000000-0000-4000-8000-00000000f303', 'analyst' from sa_ids where key = 'buyer';
set role authenticated;

with ins as (insert into public.fin_providers (organization_id, name, kind, created_by)
  select value::uuid, 'Instituição split DEMO', 'bank', '00000000-0000-4000-8000-00000000f301' from sa_ids where key = 'buyer' returning id)
insert into sa_ids select 'provider_row', id from ins;
with ins as (insert into public.fin_providers (organization_id, name, kind, created_by)
  select value::uuid, 'Instituição split 2', 'bank', '00000000-0000-4000-8000-00000000f301' from sa_ids where key = 'buyer' returning id)
insert into sa_ids select 'provider_row2', id from ins;
with ins as (insert into public.fin_providers (organization_id, name, kind, created_by)
  select value::uuid, 'Instituição split 3', 'bank', '00000000-0000-4000-8000-00000000f301' from sa_ids where key = 'buyer' returning id)
insert into sa_ids select 'provider_row3', id from ins;
insert into sa_ids select 'rfq', public.fin_create_rfq((select value::uuid from sa_ids where key = 'buyer'), 'credit', 'RFQ split DEMO', null,
  '{"amount":300000.00,"purpose":"capital_de_giro","term_months":12}'::jsonb, null);
select public.fin_transition('rfq', (select value::uuid from sa_ids where key = 'rfq'), 'open');
insert into sa_ids select 'token1', public.fin_invite_provider((select value::uuid from sa_ids where key = 'rfq'), (select value::uuid from sa_ids where key = 'provider_row'));
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000f302', false);
select public.fin_accept_provider_invite((select value from sa_ids where key = 'token1'), (select value::uuid from sa_ids where key = 'prov1'));
insert into sa_ids select 'p1', id from public.fin_proposals where provider_organization_id = (select value::uuid from sa_ids where key = 'prov1');

-- Proposta 1: v1 (aceite e limites) e v2 (revisada). O comprador vê a v2 como corrente.
select public.fin_submit_proposal((select value::uuid from sa_ids where key = 'p1'),
  '{"institution":"Banco split 1","interest_rate_month":1.8,"term_months":24,"offered_amount":250000,"min_award_amount":50000,"max_award_amount":200000,"accepts_partial_award":true}'::jsonb);
select public.fin_submit_proposal((select value::uuid from sa_ids where key = 'p1'),
  '{"institution":"Banco split 1","interest_rate_month":1.9,"term_months":24,"offered_amount":250000,"min_award_amount":50000,"max_award_amount":200000,"accepts_partial_award":true}'::jsonb);

-- Demais instituições convidadas e propostas (uma sem aceite parcial).
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000f301', false);
insert into sa_ids select 'token2', public.fin_invite_provider((select value::uuid from sa_ids where key = 'rfq'), (select value::uuid from sa_ids where key = 'provider_row2'));
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000f305', false);
select public.fin_accept_provider_invite((select value from sa_ids where key = 'token2'), (select value::uuid from sa_ids where key = 'prov2'));
select public.fin_submit_proposal((select id from public.fin_proposals where provider_organization_id = (select value::uuid from sa_ids where key = 'prov2')),
  '{"institution":"Banco split 2","interest_rate_month":2.2,"term_months":36,"offered_amount":150000,"min_award_amount":50000,"accepts_partial_award":true}'::jsonb);
insert into sa_ids select 'p2', id from public.fin_proposals where provider_organization_id = (select value::uuid from sa_ids where key = 'prov2');
insert into sa_ids select 'p2v', current_version from public.fin_proposals where id = (select value::uuid from sa_ids where key = 'p2');
set role authenticated;

-- ---- Recusas (nada gravado em nenhuma delas) ----
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000f303', false);
select pg_temp.expect_error(format($q$select public.fin_record_split_award(%L, 'split-key-analyst', '[{"proposal_id":"%s","version":2,"amount":200000}]'::jsonb)$q$,
  (select value from sa_ids where key = 'rfq'), (select value from sa_ids where key = 'p1')), 'forbidden');

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000f301', false);
select pg_temp.expect_error(format($q$select public.fin_record_split_award(%L, 'split-key-0001', '[{"proposal_id":"%s","version":2,"amount":200000}]'::jsonb)$q$,
  (select value from sa_ids where key = 'rfq'), (select value from sa_ids where key = 'p1')), 'allocation must equal demand');
select pg_temp.expect_error(format($q$select public.fin_record_split_award(%L, 'short', '[{"proposal_id":"%s","version":2,"amount":200000}]'::jsonb)$q$,
  (select value from sa_ids where key = 'rfq'), (select value from sa_ids where key = 'p1')), 'invalid idempotency key');
select pg_temp.expect_error(format($q$select public.fin_record_split_award(%L, 'split-key-0002', '[{"proposal_id":"%s","version":1,"amount":200000}]'::jsonb)$q$,
  (select value from sa_ids where key = 'rfq'), (select value from sa_ids where key = 'p1')), 'proposal version changed');
select pg_temp.expect_error(format($q$select public.fin_record_split_award(%L, 'split-key-0003', '[{"proposal_id":"%s","version":2,"amount":0.001}]'::jsonb)$q$,
  (select value from sa_ids where key = 'rfq'), (select value from sa_ids where key = 'p1')), 'invalid line amount');
select pg_temp.expect_error(format($q$select public.fin_record_split_award(%L, 'split-key-0004', '[{"proposal_id":"%s","version":2,"amount":100000.005}]'::jsonb)$q$,
  (select value from sa_ids where key = 'rfq'), (select value from sa_ids where key = 'p1')), 'invalid line amount');
select pg_temp.expect_error(format($q$select public.fin_record_split_award(%L, 'split-key-0005', '[{"proposal_id":"%s","version":2,"amount":10000}]'::jsonb)$q$,
  (select value from sa_ids where key = 'rfq'), (select value from sa_ids where key = 'p1')), 'below institution minimum');
select pg_temp.expect_error(format($q$select public.fin_record_split_award(%L, 'split-key-0006', '[{"proposal_id":"%s","version":2,"amount":210000}]'::jsonb)$q$,
  (select value from sa_ids where key = 'rfq'), (select value from sa_ids where key = 'p1')), 'above institution maximum');
select pg_temp.expect_error(format($q$select public.fin_record_split_award(%L, 'split-key-0007', '[{"proposal_id":"%s","version":2,"amount":100000}]'::jsonb)$q$,
  (select value from sa_ids where key = 'rfq'), (select value from sa_ids where key = 'p2')), 'proposal version changed');
select pg_temp.expect_error(format($q$select public.fin_record_split_award(%L, 'split-key-0008', '[{"proposal_id":"%s","version":1,"amount":100000},{"proposal_id":"%s","version":1,"amount":100000}]'::jsonb)$q$,
  (select value from sa_ids where key = 'rfq'), (select value from sa_ids where key = 'p1'), (select value from sa_ids where key = 'p1')), 'duplicate proposal');
select pg_temp.expect_error(format($q$select public.fin_record_split_award(%L, 'split-key-0009', '[]'::jsonb)$q$, (select value from sa_ids where key = 'rfq')), 'invalid line count');

-- Aceite explícito: a instituição 3 não aceitou aceite parcial.
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000f301', false);
insert into sa_ids select 'token3', public.fin_invite_provider((select value::uuid from sa_ids where key = 'rfq'), (select value::uuid from sa_ids where key = 'provider_row3'));
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000f306', false);
select public.fin_accept_provider_invite((select value from sa_ids where key = 'token3'), (select value::uuid from sa_ids where key = 'prov3'));
select public.fin_submit_proposal((select id from public.fin_proposals where provider_organization_id = (select value::uuid from sa_ids where key = 'prov3')),
  '{"institution":"Banco split 3","interest_rate_month":2.5,"term_months":12,"offered_amount":100000,"min_award_amount":10000,"accepts_partial_award":false}'::jsonb);
insert into sa_ids select 'p3', id from public.fin_proposals where provider_organization_id = (select value::uuid from sa_ids where key = 'prov3');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000f301', false);
select pg_temp.expect_error(format($q$select public.fin_record_split_award(%L, 'split-key-0010', '[{"proposal_id":"%s","version":1,"amount":100000}]'::jsonb)$q$,
  (select value from sa_ids where key = 'rfq'), (select value from sa_ids where key = 'p3')), 'partial award not accepted by institution');

-- ---- Sucesso: 200.000 (P1 v2) + 100.000 (P2 v1) = 300.000 ----
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000f301', false);
insert into sa_ids select 'group', public.fin_record_split_award((select value::uuid from sa_ids where key = 'rfq'), 'split-key-OK-0001',
  jsonb_build_array(jsonb_build_object('proposal_id', (select value from sa_ids where key = 'p1'), 'version', 2, 'amount', 200000),
                    jsonb_build_object('proposal_id', (select value from sa_ids where key = 'p2'), 'version', (select value::integer from sa_ids where key = 'p2v'), 'amount', 100000)),
  '{"price": "preço"}'::jsonb, 'Alocação aprovada pelo comprador para o capital de giro.');

-- Idempotência: mesma chave e mesmo pedido devolvem o mesmo grupo; chave com pedido diferente é recusada.
select pg_temp.expect_error(format($q$select public.fin_record_split_award(%L, 'split-key-OK-0001', '[{"proposal_id":"%s","version":2,"amount":300000}]'::jsonb)$q$,
  (select value from sa_ids where key = 'rfq'), (select value from sa_ids where key = 'p1')), 'idempotency key reused with different request');
do $$ begin
  if (select count(*) from public.fin_award_groups where idempotency_key = 'split-key-OK-0001') <> 1 then raise exception 'grupo duplicado'; end if;
  if (select count(*) from public.fin_award_lines where group_id = (select value::uuid from sa_ids where key = 'group')) <> 2 then raise exception 'linhas faltando'; end if;
  if (select status from public.fin_rfqs where id = (select value::uuid from sa_ids where key = 'rfq')) <> 'decided' then raise exception 'status da RFQ'; end if;
  if (select sum(allocated_amount) from public.fin_award_lines where group_id = (select value::uuid from sa_ids where key = 'group')) <> 300000 then raise exception 'soma da alocação'; end if;
  if (select count(*) from public.fin_award_lines where group_id = (select value::uuid from sa_ids where key = 'group') and accepted_partial is not true) <> 0 then raise exception 'aceite'; end if;
  if (select proposal_version from public.fin_award_lines where proposal_id = (select value::uuid from sa_ids where key = 'p1')) <> 2 then raise exception 'versão exata da linha'; end if;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000f301', false);
do $$ declare v_replay uuid; begin
  v_replay := public.fin_record_split_award((select value::uuid from sa_ids where key = 'rfq'), 'split-key-OK-0001',
    jsonb_build_array(jsonb_build_object('proposal_id', (select value from sa_ids where key = 'p1'), 'version', 2, 'amount', 200000),
                      jsonb_build_object('proposal_id', (select value from sa_ids where key = 'p2'), 'version', (select value::integer from sa_ids where key = 'p2v'), 'amount', 100000)),
    '{"price": "preço"}'::jsonb, 'Alocação aprovada pelo comprador para o capital de giro.');
  if v_replay::text <> (select value from sa_ids where key = 'group') then raise exception 'replay devolveu outro grupo'; end if;
end $$;

-- Exclusividade e append-only: como dono do banco de teste, para que o erro
-- esperado seja o da trigger, e não uma negação de privilégio.
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000f301', false);
reset role;
do $$ begin
  begin
    insert into public.fin_decisions (organization_id, rfq_id, proposal_id, decided_by, snapshot)
      values ((select value::uuid from sa_ids where key = 'buyer'), (select value::uuid from sa_ids where key = 'rfq'),
              (select value::uuid from sa_ids where key = 'p1'), '00000000-0000-4000-8000-00000000f301', '{}'::jsonb);
    raise exception 'decisão tradicional entrou na RFQ com grupo';
  exception when others then
    if sqlerrm not like 'award group already recorded for rfq%' then raise exception 'exclusividade: %', sqlerrm; end if;
  end;
  begin
    update public.fin_award_lines set allocated_amount = 1;
    raise exception 'linha alterada';
  exception when others then
    if sqlerrm not like 'award records are append-only%' then raise exception 'append-only (update): %', sqlerrm; end if;
  end;
  begin
    delete from public.fin_award_groups;
    raise exception 'grupo removido';
  exception when others then
    if sqlerrm not like 'award records are append-only%' then raise exception 'append-only (delete): %', sqlerrm; end if;
  end;
  if (select count(*) from public.fin_award_groups) <> 1 or (select count(*) from public.fin_award_lines) <> 2 then
    raise exception 'registros mudaram após recusas';
  end if;
end $$;
set role authenticated;
-- Decisão tradicional pela RPC de uso (v2) é recusada: a RFQ já tem grupo.
do $$ declare v_refused boolean := false; begin
  begin
    perform public.fin_record_decision_v2((select value::uuid from sa_ids where key = 'rfq'), (select value::uuid from sa_ids where key = 'p1'), 2, '{}'::jsonb, 'Tentativa de decisão tradicional.');
  exception when others then
    v_refused := sqlerrm like 'invalid state%' or sqlerrm like 'decision already recorded%' or sqlerrm like 'award group already recorded%';
    if not v_refused then raise exception 'decisão tradicional: falha inesperada: %', sqlerrm; end if;
  end;
  if not v_refused then raise exception 'decisão tradicional foi aceita sobre a RFQ com grupo'; end if;
  if (select count(*) from public.fin_decisions where rfq_id = (select value::uuid from sa_ids where key = 'rfq')) <> 0 then
    raise exception 'decisão gravada indevidamente';
  end if;
end $$;

-- Isolamento: outra organização não grava nem lê o grupo.
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000f304', false);
select pg_temp.expect_error(format($q$select public.fin_record_split_award(%L, 'split-key-OTHER-1', '[{"proposal_id":"%s","version":2,"amount":200000}]'::jsonb)$q$,
  (select value from sa_ids where key = 'rfq'), (select value from sa_ids where key = 'p1')), 'forbidden');
do $$ begin
  if (select count(*) from public.fin_award_groups) <> 0 or (select count(*) from public.fin_award_lines) <> 0 then
    raise exception 'outra organização enxerga contratação fracionada';
  end if;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000f301', false);
do $$ begin
  if (select count(*) from public.fin_award_groups) <> 1 then raise exception 'comprador deveria enxergar o grupo'; end if;
end $$;
reset role;

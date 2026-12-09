\set ON_ERROR_STOP on
-- Contratos por instituição para grupos de contratação fracionada
-- (docs/supabase-financial-award-group-contracts.sql, ARA-20).
-- Cobre: registro por linha do grupo, bloqueio de papel, duplicidade, RFQ só
-- "contracted" quando todas as instituições do grupo têm contrato, isolamento
-- entre organizações, reflexo correto na Central de Relacionamentos
-- Financeiros (fin_graph_objects: rfq_id resolvido via grupo, não só decisão)
-- e reuso da máquina de marcos/obrigações já existente (sem motor duplicado).
-- Roda numa transação só e termina em rollback.
begin;
\o /dev/null

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-00000000fb01', 'agc-buyer@example.invalid'),
  ('00000000-0000-4000-8000-00000000fb02', 'agc-prov1@example.invalid'),
  ('00000000-0000-4000-8000-00000000fb03', 'agc-analyst@example.invalid'),
  ('00000000-0000-4000-8000-00000000fb04', 'agc-prov2@example.invalid'),
  ('00000000-0000-4000-8000-00000000fb05', 'agc-other@example.invalid')
on conflict (id) do nothing;
insert into public.fin_pilot_allowlist (pattern, created_by, note)
  select email, '00000000-0000-4000-8000-00000000fb01', 'award group contracts test' from auth.users
   where id in ('00000000-0000-4000-8000-00000000fb01','00000000-0000-4000-8000-00000000fb02',
                '00000000-0000-4000-8000-00000000fb04','00000000-0000-4000-8000-00000000fb05')
on conflict (pattern) do nothing;
create temporary table agc_ids (key text primary key, value text);
grant all on agc_ids to authenticated;
create or replace function pg_temp.expect_error(p_sql text, p_message text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'esperava falha "%" em: %', p_message, p_sql;
exception when others then
  if sqlerrm not like p_message || '%' then raise exception 'falha inesperada em %: % (esperava %)', p_sql, sqlerrm, p_message; end if;
end $$;
grant execute on function pg_temp.expect_error(text, text) to authenticated;

do $$ begin
  if has_function_privilege('anon', 'public.fin_register_group_contract(uuid,date,date,integer,text,text,text)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.fin_register_group_contract(uuid,date,date,integer,text,text,text)', 'EXECUTE') then
    raise exception 'concessões de fin_register_group_contract';
  end if;
  if (select prosecdef from pg_proc where oid = 'public.fin_register_group_contract(uuid,date,date,integer,text,text,text)'::regprocedure) is not true
     or not exists (select 1 from pg_proc where oid = 'public.fin_register_group_contract(uuid,date,date,integer,text,text,text)'::regprocedure
                    and proconfig @> array['search_path=""']) then
    raise exception 'fin_register_group_contract precisa ser definer com search_path vazio';
  end if;
end $$;

set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000fb01', false);
insert into agc_ids select 'buyer', public.fin_create_organization('Compradora contratos de grupo DEMO', 'BUYER');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000fb02', false);
insert into agc_ids select 'prov1', public.fin_create_organization('Instituição A contratos DEMO', 'PROVIDER');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000fb04', false);
insert into agc_ids select 'prov2', public.fin_create_organization('Instituição B contratos DEMO', 'PROVIDER');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000fb05', false);
insert into agc_ids select 'other', public.fin_create_organization('Outra compradora contratos DEMO', 'BUYER');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000fb01', false);
reset role;
insert into public.fin_members (organization_id, user_id, role)
  select value::uuid, '00000000-0000-4000-8000-00000000fb03', 'analyst' from agc_ids where key = 'buyer';
set role authenticated;

with ins as (insert into public.fin_providers (organization_id, name, kind, created_by)
  select value::uuid, 'Instituição A', 'bank', '00000000-0000-4000-8000-00000000fb01' from agc_ids where key = 'buyer' returning id)
insert into agc_ids select 'provider_row1', id from ins;
with ins as (insert into public.fin_providers (organization_id, name, kind, created_by)
  select value::uuid, 'Instituição B', 'bank', '00000000-0000-4000-8000-00000000fb01' from agc_ids where key = 'buyer' returning id)
insert into agc_ids select 'provider_row2', id from ins;
insert into agc_ids select 'rfq', public.fin_create_rfq((select value::uuid from agc_ids where key = 'buyer'), 'credit', 'RFQ contratos de grupo DEMO', null,
  '{"amount":300000.00,"purpose":"capital_de_giro","term_months":12}'::jsonb, null);
select public.fin_transition('rfq', (select value::uuid from agc_ids where key = 'rfq'), 'open');
insert into agc_ids select 'token1', public.fin_invite_provider((select value::uuid from agc_ids where key = 'rfq'), (select value::uuid from agc_ids where key = 'provider_row1'));
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000fb02', false);
select public.fin_accept_provider_invite((select value from agc_ids where key = 'token1'), (select value::uuid from agc_ids where key = 'prov1'));
insert into agc_ids select 'p1', id from public.fin_proposals where provider_organization_id = (select value::uuid from agc_ids where key = 'prov1');
select public.fin_submit_proposal((select value::uuid from agc_ids where key = 'p1'),
  '{"institution":"Instituição A","interest_rate_month":1.8,"term_months":24,"offered_amount":220000,"min_award_amount":50000,"max_award_amount":220000,"accepts_partial_award":true}'::jsonb);
insert into agc_ids select 'p1v', current_version from public.fin_proposals where id = (select value::uuid from agc_ids where key = 'p1');

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000fb01', false);
insert into agc_ids select 'token2', public.fin_invite_provider((select value::uuid from agc_ids where key = 'rfq'), (select value::uuid from agc_ids where key = 'provider_row2'));
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000fb04', false);
select public.fin_accept_provider_invite((select value from agc_ids where key = 'token2'), (select value::uuid from agc_ids where key = 'prov2'));
insert into agc_ids select 'p2', id from public.fin_proposals where provider_organization_id = (select value::uuid from agc_ids where key = 'prov2');
select public.fin_submit_proposal((select value::uuid from agc_ids where key = 'p2'),
  '{"institution":"Instituição B","interest_rate_month":2.1,"term_months":12,"offered_amount":150000,"min_award_amount":50000,"accepts_partial_award":true}'::jsonb);
insert into agc_ids select 'p2v', current_version from public.fin_proposals where id = (select value::uuid from agc_ids where key = 'p2');
set role authenticated;

-- Grupo: 200.000 (A) + 100.000 (B) = 300.000.
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000fb01', false);
insert into agc_ids select 'group', public.fin_record_split_award((select value::uuid from agc_ids where key = 'rfq'), 'agc-key-0001',
  jsonb_build_array(jsonb_build_object('proposal_id', (select value from agc_ids where key = 'p1'), 'version', (select value::integer from agc_ids where key = 'p1v'), 'amount', 200000),
                    jsonb_build_object('proposal_id', (select value from agc_ids where key = 'p2'), 'version', (select value::integer from agc_ids where key = 'p2v'), 'amount', 100000)),
  '{}'::jsonb, 'Alocação aprovada para capital de giro.');
insert into agc_ids select 'line1', id from public.fin_award_lines where group_id = (select value::uuid from agc_ids where key = 'group') and proposal_id = (select value::uuid from agc_ids where key = 'p1');
insert into agc_ids select 'line2', id from public.fin_award_lines where group_id = (select value::uuid from agc_ids where key = 'group') and proposal_id = (select value::uuid from agc_ids where key = 'p2');

do $$ begin
  if (select status from public.fin_rfqs where id = (select value::uuid from agc_ids where key = 'rfq')) <> 'decided' then
    raise exception 'RFQ deveria estar decided antes de qualquer contrato de grupo';
  end if;
end $$;

-- ---- Recusas ----
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000fb03', false);
select pg_temp.expect_error(format($q$select public.fin_register_group_contract(%L, '2027-01-01', '2028-01-01')$q$,
  (select value from agc_ids where key = 'line1')), 'forbidden');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000fb01', false);
select pg_temp.expect_error($q$select public.fin_register_group_contract('00000000-0000-4000-8000-00000000fbff', '2027-01-01', '2028-01-01')$q$,
  'award line not found');
select pg_temp.expect_error(format($q$select public.fin_register_group_contract(%L, '2028-01-01', '2027-01-01')$q$,
  (select value from agc_ids where key = 'line1')), 'invalid period');
-- Isolamento: outra organização não vê a linha (fin_has_role recusa antes do forbidden).
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000fb05', false);
select pg_temp.expect_error(format($q$select public.fin_register_group_contract(%L, '2027-01-01', '2028-01-01')$q$,
  (select value from agc_ids where key = 'line1')), 'forbidden');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000fb01', false);

-- ---- Sucesso: instituição A primeiro. RFQ segue "decided" (falta B). ----
insert into agc_ids select 'contract1', public.fin_register_group_contract((select value::uuid from agc_ids where key = 'line1'),
  '2027-01-01', '2028-01-01', 60, 'Resumo de custo A', 'Condições A', 'https://example.invalid/contrato-a');
do $$ declare c public.fin_contracts%rowtype; begin
  select * into c from public.fin_contracts where id = (select value::uuid from agc_ids where key = 'contract1');
  if c.award_group_id is distinct from (select value::uuid from agc_ids where key = 'group') then raise exception 'contrato sem award_group_id correto'; end if;
  if c.award_line_id is distinct from (select value::uuid from agc_ids where key = 'line1') then raise exception 'contrato sem award_line_id correto'; end if;
  if c.decision_id is not null then raise exception 'contrato de grupo não deveria ter decision_id'; end if;
  if c.provider_id is distinct from (select value::uuid from agc_ids where key = 'provider_row1') then raise exception 'contrato com provider_id errado'; end if;
  if c.product <> 'credit' then raise exception 'contrato com product errado'; end if;
  if (select status from public.fin_rfqs where id = (select value::uuid from agc_ids where key = 'rfq')) <> 'decided' then
    raise exception 'RFQ não deveria virar contracted com só uma instituição contratada';
  end if;
  if not exists (select 1 from public.fin_tasks where related_type = 'contract' and related_id = c.id) then
    raise exception 'tarefa de revisão de renovação não foi criada';
  end if;
end $$;
select pg_temp.expect_error(format($q$select public.fin_register_group_contract(%L, '2027-01-01', '2028-01-01')$q$,
  (select value from agc_ids where key = 'line1')), 'contract already registered');

-- ---- Sucesso: instituição B. Agora o grupo está completo: RFQ "contracted". ----
insert into agc_ids select 'contract2', public.fin_register_group_contract((select value::uuid from agc_ids where key = 'line2'),
  '2027-02-01', '2028-02-01');
do $$ begin
  if (select status from public.fin_rfqs where id = (select value::uuid from agc_ids where key = 'rfq')) <> 'contracted' then
    raise exception 'RFQ deveria virar contracted com as duas instituições contratadas';
  end if;
end $$;

-- ---- Central de Relacionamentos Financeiros: rfq_id do contrato de grupo é o
-- da RFQ original (via award_group, não via decisão) — mesmo para o que pende
-- dele (marco/obrigação), sem motor novo. ----
do $$ begin
  if (select rfq_id from public.fin_graph_objects where object_type = 'contract' and contract_id = (select value::uuid from agc_ids where key = 'contract1'))
     is distinct from (select value::uuid from agc_ids where key = 'rfq') then
    raise exception 'fin_graph_objects não resolveu rfq_id do contrato de grupo';
  end if;
  if (select rfq_id from public.fin_graph_objects where object_type = 'contract' and contract_id = (select value::uuid from agc_ids where key = 'contract2'))
     is distinct from (select value::uuid from agc_ids where key = 'rfq') then
    raise exception 'fin_graph_objects não resolveu rfq_id do segundo contrato de grupo';
  end if;
end $$;

insert into agc_ids select 'milestone1', public.fin_create_contract_milestone((select value::uuid from agc_ids where key = 'contract1'),
  'custom', 'Revisão anual', '2027-12-01', 30, 'none', null, null);
do $$ begin
  if (select rfq_id from public.fin_graph_objects where object_type = 'milestone' and object_id = (select value from agc_ids where key = 'milestone1'))
     is distinct from (select value::uuid from agc_ids where key = 'rfq') then
    raise exception 'fin_graph_objects não resolveu rfq_id do marco de um contrato de grupo (máquina de obrigações reusada)';
  end if;
end $$;

reset role;
select set_config('request.jwt.claim.sub', '', false);

\o
rollback;

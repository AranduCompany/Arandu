-- ARA-36 · Teste adversarial da persistência da mesa de negociação.
-- Roda numa transação só: now() é fixo. O vencimento do prazo é simulado ajustando o
-- deadline como superusuário, com o trigger de imutabilidade desligado apenas nesse passo.
\set ON_ERROR_STOP on
begin;
\o /dev/null

insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-4000-8000-000000ab0001','nr-admin@example.invalid',now()),
 ('00000000-0000-4000-8000-000000ab0002','nr-finance@example.invalid',now()),
 ('00000000-0000-4000-8000-000000ab0003','nr-analyst@example.invalid',now()),
 ('00000000-0000-4000-8000-000000ab0004','nr-provider-a@example.invalid',now()),
 ('00000000-0000-4000-8000-000000ab0005','nr-provider-b@example.invalid',now()),
 ('00000000-0000-4000-8000-000000ab0006','nr-outsider@example.invalid',now()),
 ('00000000-0000-4000-8000-000000ab0007','nr-provider-c@example.invalid',now()),
 ('00000000-0000-4000-8000-000000ab0008','nr-finance-decider@example.invalid',now());

insert into public.fin_organizations(id,legal_name,kind,created_by) values
 ('00000000-0000-4000-8000-000000ab0101','Negotiation buyer','BUYER','00000000-0000-4000-8000-000000ab0001'),
 ('00000000-0000-4000-8000-000000ab0102','Negotiation bank A','PROVIDER','00000000-0000-4000-8000-000000ab0004'),
 ('00000000-0000-4000-8000-000000ab0103','Negotiation bank B','PROVIDER','00000000-0000-4000-8000-000000ab0005'),
 ('00000000-0000-4000-8000-000000ab0104','Negotiation bank C (not invited)','PROVIDER','00000000-0000-4000-8000-000000ab0007');

insert into public.fin_members(organization_id,user_id,role) values
 ('00000000-0000-4000-8000-000000ab0101','00000000-0000-4000-8000-000000ab0001','admin'),
 ('00000000-0000-4000-8000-000000ab0101','00000000-0000-4000-8000-000000ab0002','finance_manager'),
 ('00000000-0000-4000-8000-000000ab0101','00000000-0000-4000-8000-000000ab0003','analyst'),
 ('00000000-0000-4000-8000-000000ab0101','00000000-0000-4000-8000-000000ab0008','finance_manager'),
 ('00000000-0000-4000-8000-000000ab0102','00000000-0000-4000-8000-000000ab0004','provider_user'),
 ('00000000-0000-4000-8000-000000ab0103','00000000-0000-4000-8000-000000ab0005','provider_user'),
 ('00000000-0000-4000-8000-000000ab0104','00000000-0000-4000-8000-000000ab0007','provider_user');

insert into public.fin_providers(id,organization_id,name,kind,created_by) values
 ('00000000-0000-4000-8000-000000ab0201','00000000-0000-4000-8000-000000ab0101','Bank A','acquirer','00000000-0000-4000-8000-000000ab0001'),
 ('00000000-0000-4000-8000-000000ab0202','00000000-0000-4000-8000-000000ab0101','Bank B','acquirer','00000000-0000-4000-8000-000000ab0001'),
 ('00000000-0000-4000-8000-000000ab0203','00000000-0000-4000-8000-000000ab0101','Bank C','acquirer','00000000-0000-4000-8000-000000ab0001');

insert into public.fin_rfqs(id,organization_id,product,title,status,owner_id,demand) values
 ('00000000-0000-4000-8000-000000ab0301','00000000-0000-4000-8000-000000ab0101','credit','Negotiation credit RFQ','open','00000000-0000-4000-8000-000000ab0001','{"amount":500000}'),
 ('00000000-0000-4000-8000-000000ab0302','00000000-0000-4000-8000-000000ab0101','acquiring','Acquiring RFQ (out of scope)','open','00000000-0000-4000-8000-000000ab0001','{}');

insert into public.fin_rfq_invites(buyer_organization_id,rfq_id,provider_id,provider_organization_id,token_hash,status,created_by,recipient_mode) values
 ('00000000-0000-4000-8000-000000ab0101','00000000-0000-4000-8000-000000ab0301','00000000-0000-4000-8000-000000ab0201','00000000-0000-4000-8000-000000ab0102','nr-hash-a','accepted','00000000-0000-4000-8000-000000ab0001','organization_open'),
 ('00000000-0000-4000-8000-000000ab0101','00000000-0000-4000-8000-000000ab0301','00000000-0000-4000-8000-000000ab0202','00000000-0000-4000-8000-000000ab0103','nr-hash-b','accepted','00000000-0000-4000-8000-000000ab0001','organization_open'),
 ('00000000-0000-4000-8000-000000ab0101','00000000-0000-4000-8000-000000ab0301','00000000-0000-4000-8000-000000ab0203',null,'nr-hash-c','invited','00000000-0000-4000-8000-000000ab0001','organization_open');

create temporary table nr_ids(k text primary key, v text);
grant all on nr_ids to authenticated;
create function pg_temp.nr(k text) returns uuid language sql as $$select v::uuid from nr_ids where nr_ids.k = $1$$;
create function pg_temp.nr_error(q text, expected text) returns void language plpgsql as $$begin
  begin execute q; exception when others then
    if sqlerrm not like '%' || expected || '%' then raise exception 'unexpected error: % (expected %)', sqlerrm, expected; end if;
    return;
  end;
  raise exception 'expected failure: %', q;
end $$;

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0002',true);

-- ---- criação ---------------------------------------------------------------
insert into nr_ids values ('round', public.fin_negotiation_create('00000000-0000-4000-8000-000000ab0301', 1, now() + interval '30 days',
  array['00000000-0000-4000-8000-000000ab0201','00000000-0000-4000-8000-000000ab0202']::uuid[], true, 'cmd-create-1')::text);

do $$ begin
  if (select count(*) from public.fin_negotiation_events where round_id = pg_temp.nr('round')) <> 1 then raise exception 'create must write one event'; end if;
  if (select state from public.fin_negotiation_rounds where id = pg_temp.nr('round')) <> 'draft' then raise exception 'new round must be draft'; end if;
end $$;

-- Repetição idêntica devolve o mesmo id, sem novo evento.
do $$ declare again uuid; begin
  again := public.fin_negotiation_create('00000000-0000-4000-8000-000000ab0301', 1, now() + interval '30 days',
    array['00000000-0000-4000-8000-000000ab0201','00000000-0000-4000-8000-000000ab0202']::uuid[], true, 'cmd-create-1');
  if again is not null and again::text <> pg_temp.nr('round')::text then raise exception 'replay must return the same round'; end if;
end $$;

select pg_temp.nr_error($q$select public.fin_negotiation_create('00000000-0000-4000-8000-000000ab0301', 2, now() + interval '30 days',
  array['00000000-0000-4000-8000-000000ab0201']::uuid[], true, 'cmd-create-1')$q$, 'reused with different content');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0001',true);
select pg_temp.nr_error($q$select public.fin_negotiation_create('00000000-0000-4000-8000-000000ab0301', 1, now() + interval '30 days',
  array['00000000-0000-4000-8000-000000ab0201','00000000-0000-4000-8000-000000ab0202']::uuid[], true, 'cmd-create-1')$q$, 'reused with different content or actor');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0002',true);

select pg_temp.nr_error($q$select public.fin_negotiation_create('00000000-0000-4000-8000-000000ab0302', 1, now() + interval '30 days',
  array['00000000-0000-4000-8000-000000ab0201']::uuid[], true, 'cmd-acq')$q$, 'credit requests only');
select pg_temp.nr_error($q$select public.fin_negotiation_create('00000000-0000-4000-8000-000000ab0301', 3, now() + interval '30 days',
  array['00000000-0000-4000-8000-000000ab0203']::uuid[], true, 'cmd-not-invited')$q$, 'not invited and accepted');
select pg_temp.nr_error($q$select public.fin_negotiation_create('00000000-0000-4000-8000-000000ab0301', 3, now() - interval '1 day',
  array['00000000-0000-4000-8000-000000ab0201']::uuid[], true, 'cmd-past')$q$, 'deadline must be in the future');

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0003',true);
select pg_temp.nr_error($q$select public.fin_negotiation_create('00000000-0000-4000-8000-000000ab0301', 3, now() + interval '30 days',
  array['00000000-0000-4000-8000-000000ab0201']::uuid[], true, 'cmd-analyst')$q$, 'forbidden');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0006',true);
select pg_temp.nr_error($q$select public.fin_negotiation_create('00000000-0000-4000-8000-000000ab0301', 3, now() + interval '30 days',
  array['00000000-0000-4000-8000-000000ab0201']::uuid[], true, 'cmd-outsider')$q$, 'forbidden');

-- ---- publicação e versão ----------------------------------------------------
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0002',true);
select pg_temp.nr_error(format($q$select public.fin_negotiation_publish(%L, 99, 'cmd-pub-stale')$q$, pg_temp.nr('round')), 'round version changed');
select public.fin_negotiation_publish(pg_temp.nr('round'), 1, 'cmd-pub-1');
select pg_temp.nr_error(format($q$select public.fin_negotiation_publish(%L, null, 'cmd-pub-2')$q$, pg_temp.nr('round')), 'cannot publish a open round');

-- Oferta de instituição com condição fora do escopo ou faltando é recusada (regras de crédito).
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0004',true);
select pg_temp.nr_error(format($q$select public.fin_negotiation_submit_offer(%L, '00000000-0000-4000-8000-000000ab0201',
  '{"offered_amount":500000,"interest_rate_month":1.4,"fees_amount":0,"term_months":24,"amortization":"price","grace_months":3}', 1, null, 'o-a-grace')$q$, pg_temp.nr('round')), 'outside scope');
select pg_temp.nr_error(format($q$select public.fin_negotiation_submit_offer(%L, '00000000-0000-4000-8000-000000ab0201',
  '{"offered_amount":500000,"interest_rate_month":1.4,"term_months":24,"amortization":"price"}', 1, null, 'o-a-missing')$q$, pg_temp.nr('round')), 'missing term');
select pg_temp.nr_error(format($q$select public.fin_negotiation_submit_offer(%L, '00000000-0000-4000-8000-000000ab0201',
  '{"offered_amount":500000.555,"interest_rate_month":1.4,"fees_amount":0,"term_months":24,"amortization":"price"}', 1, null, 'o-a-decimals')$q$, pg_temp.nr('round')), 'invalid offered_amount');
select pg_temp.nr_error(format($q$select public.fin_negotiation_submit_offer(%L, '00000000-0000-4000-8000-000000ab0201',
  '{"offered_amount":500000,"interest_rate_month":1.4,"fees_amount":0,"term_months":24,"amortization":"price"}', 2, null, 'o-a-rev')$q$, pg_temp.nr('round')), 'revision mismatch');
-- Instituição de outro provedor não age pela conta do provedor A.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0005',true);
select pg_temp.nr_error(format($q$select public.fin_negotiation_submit_offer(%L, '00000000-0000-4000-8000-000000ab0201',
  '{"offered_amount":500000,"interest_rate_month":1.4,"fees_amount":0,"term_months":24,"amortization":"price"}', 1, null, 'o-a-cross')$q$, pg_temp.nr('round')), 'forbidden');

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0004',true);
select public.fin_negotiation_submit_offer(pg_temp.nr('round'), '00000000-0000-4000-8000-000000ab0201',
  '{"offered_amount":500000,"interest_rate_month":1.4,"fees_amount":0,"term_months":24,"amortization":"price"}', 1, null, 'o-a-1');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0005',true);
select public.fin_negotiation_submit_offer(pg_temp.nr('round'), '00000000-0000-4000-8000-000000ab0202',
  '{"offered_amount":500000,"interest_rate_month":1.5,"fees_amount":0,"term_months":24,"amortization":"price"}', 1, null, 'o-b-1');
-- Instituição não convidada (C) não envia nada, mesmo com conta de provedor.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0007',true);
select pg_temp.nr_error(format($q$select public.fin_negotiation_submit_offer(%L, '00000000-0000-4000-8000-000000ab0203',
  '{"offered_amount":500000,"interest_rate_month":1.4,"fees_amount":0,"term_months":24,"amortization":"price"}', 1, null, 'o-c')$q$, pg_temp.nr('round')), 'institution not invited');

-- ---- contrapropostas --------------------------------------------------------
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0002',true);
select pg_temp.nr_error(format($q$select public.fin_negotiation_counter(%L, '00000000-0000-4000-8000-000000ab0201',
  '{"offered_amount":500000,"interest_rate_month":1.4,"fees_amount":0,"term_months":24,"amortization":"price"}', null, 'cnt-same')$q$, pg_temp.nr('round')), 'equals the latest offer');
insert into nr_ids values ('counter-a-1', public.fin_negotiation_counter(pg_temp.nr('round'), '00000000-0000-4000-8000-000000ab0201',
  '{"offered_amount":500000,"interest_rate_month":1.2,"fees_amount":0,"term_months":24,"amortization":"price"}', null, 'cnt-a-1'));
insert into nr_ids values ('counter-b-1', public.fin_negotiation_counter(pg_temp.nr('round'), '00000000-0000-4000-8000-000000ab0202',
  '{"offered_amount":500000,"interest_rate_month":1.3,"fees_amount":0,"term_months":24,"amortization":"price"}', null, 'cnt-b-1'));
insert into nr_ids values ('counter-b-2', public.fin_negotiation_counter(pg_temp.nr('round'), '00000000-0000-4000-8000-000000ab0202',
  '{"offered_amount":500000,"interest_rate_month":1.25,"fees_amount":0,"term_months":24,"amortization":"price"}', null, 'cnt-b-2'));

do $$ begin
  if (select v from nr_ids where k = 'counter-a-1') <> '00000000-0000-4000-8000-000000ab0201#1' then raise exception 'counter id must be provider#number'; end if;
end $$;

-- A contraproposta B#1 foi substituída pela B#2 (status derivado).
do $$ declare st text; begin
  select (public.fin_negotiation_read(pg_temp.nr('round'), null) ->> 'visible') into st;
  if st <> 'true' then raise exception 'company must see the round'; end if;
  if not exists (select 1 from jsonb_array_elements(public.fin_negotiation_read(pg_temp.nr('round'), null)->'counters') c
      where c->>'id' = '00000000-0000-4000-8000-000000ab0202#1' and c->>'status' = 'superseded') then
    raise exception 'superseded counter must read as superseded';
  end if;
end $$;

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0004',true);
select pg_temp.nr_error(format($q$select public.fin_negotiation_respond_counter(%L, '00000000-0000-4000-8000-000000ab0201', 'x#9',
  '{"offered_amount":500000,"interest_rate_month":1.2,"fees_amount":0,"term_months":24,"amortization":"price"}', 1, null, 'r-a-bad')$q$, pg_temp.nr('round')), 'not found');
select public.fin_negotiation_respond_counter(pg_temp.nr('round'), '00000000-0000-4000-8000-000000ab0201', '00000000-0000-4000-8000-000000ab0201#1',
  '{"offered_amount":500000,"interest_rate_month":1.2,"fees_amount":0,"term_months":24,"amortization":"price"}', 1, null, 'r-a-1');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0005',true);
select pg_temp.nr_error(format($q$select public.fin_negotiation_respond_counter(%L, '00000000-0000-4000-8000-000000ab0202', '00000000-0000-4000-8000-000000ab0202#1',
  '{"offered_amount":500000,"interest_rate_month":1.3,"fees_amount":0,"term_months":24,"amortization":"price"}', 1, null, 'r-b-superseded')$q$, pg_temp.nr('round')), 'already answered or superseded');
select public.fin_negotiation_respond_counter(pg_temp.nr('round'), '00000000-0000-4000-8000-000000ab0202', '00000000-0000-4000-8000-000000ab0202#2',
  '{"offered_amount":500000,"interest_rate_month":1.25,"fees_amount":0,"term_months":24,"amortization":"price"}', 1, null, 'r-b-2');

-- ---- BAFO ------------------------------------------------------------------
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0002',true);
select public.fin_negotiation_open_bafo(pg_temp.nr('round'), null, 'bafo-open');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0004',true);
select pg_temp.nr_error(format($q$select public.fin_negotiation_submit_offer(%L, '00000000-0000-4000-8000-000000ab0201',
  '{"offered_amount":500000,"interest_rate_month":1.1,"fees_amount":0,"term_months":24,"amortization":"price"}', 1, null, 'o-during-bafo')$q$, pg_temp.nr('round')), 'bafo phase');

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0004',true);
-- Oferta final sem uma das condições declaradas não pode aparentar melhora.
select pg_temp.nr_error(format($q$select public.fin_negotiation_submit_bafo(%L, '00000000-0000-4000-8000-000000ab0201',
  '{"offered_amount":500000,"interest_rate_month":1.0,"term_months":24,"amortization":"price"}', 1, null, 'bafo-a-omit')$q$, pg_temp.nr('round')), 'missing term: fees_amount');
select pg_temp.nr_error(format($q$select public.fin_negotiation_submit_bafo(%L, '00000000-0000-4000-8000-000000ab0201',
  '{"offered_amount":500000,"interest_rate_month":1.5,"fees_amount":0,"term_months":24,"amortization":"price"}', 1, null, 'bafo-a-worse')$q$, pg_temp.nr('round')), 'worsens: interest_rate_month');
select pg_temp.nr_error(format($q$select public.fin_negotiation_submit_bafo(%L, '00000000-0000-4000-8000-000000ab0201',
  '{"offered_amount":500000,"interest_rate_month":1.0,"fees_amount":0,"term_months":36,"amortization":"price"}', 1, null, 'bafo-a-fixed')$q$, pg_temp.nr('round')), 'term_months (condição fixa)');
select public.fin_negotiation_submit_bafo(pg_temp.nr('round'), '00000000-0000-4000-8000-000000ab0201',
  '{"offered_amount":500000,"interest_rate_month":1.1,"fees_amount":0,"term_months":24,"amortization":"price"}', 1, null, 'bafo-a-1');
select pg_temp.nr_error(format($q$select public.fin_negotiation_submit_bafo(%L, '00000000-0000-4000-8000-000000ab0201',
  '{"offered_amount":500000,"interest_rate_month":1.0,"fees_amount":0,"term_months":24,"amortization":"price"}', 1, null, 'bafo-a-2')$q$, pg_temp.nr('round')), 'already sent');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0005',true);
select public.fin_negotiation_submit_bafo(pg_temp.nr('round'), '00000000-0000-4000-8000-000000ab0202',
  '{"offered_amount":500000,"interest_rate_month":1.2,"fees_amount":0,"term_months":24,"amortization":"price"}', 1, null, 'bafo-b-1');

-- Leitura: instituição vê só o próprio; o BAFO do outro provedor não aparece.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0004',true);
do $$ declare v jsonb; begin
  v := public.fin_negotiation_read(pg_temp.nr('round'), '00000000-0000-4000-8000-000000ab0201');
  if v->>'visible' <> 'true' then raise exception 'invited institution must see the round'; end if;
  if v::text ~ '(^|[^0-9.])1\.(25|5|3)([^0-9]|$)' then raise exception 'provider A view must not show provider B terms'; end if;
  if v::text like '%00000000-0000-4000-8000-000000ab0202%' then raise exception 'provider A view must not show provider B id'; end if;
  if v::text like '%approval%' then raise exception 'approval must not appear to institutions'; end if;
  if (v->>'you_are_eligible_for_bafo') <> 'true' then raise exception 'provider A must be eligible for bafo'; end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0007',true);
do $$ begin
  if public.fin_negotiation_read(pg_temp.nr('round'), '00000000-0000-4000-8000-000000ab0203') <> '{"visible": false}'::jsonb then
    raise exception 'uninvited institution must receive nothing';
  end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0006',true);
do $$ begin
  if public.fin_negotiation_read(pg_temp.nr('round'), '00000000-0000-4000-8000-000000ab0201') <> '{"visible": false}'::jsonb then
    raise exception 'outsider must receive nothing';
  end if;
end $$;

-- ---- fechamento, aprovação e decisão ----------------------------------------
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0002',true);
select public.fin_negotiation_close(pg_temp.nr('round'), null, 'close-1');
select pg_temp.nr_error(format($q$select public.fin_negotiation_close(%L, null, 'close-2')$q$, pg_temp.nr('round')), 'round already closed');

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0003',true);
select pg_temp.nr_error(format($q$select public.fin_negotiation_record_approval(%L, '00000000-0000-4000-8000-000000ab0201', '00000000-0000-4000-8000-000000ab0a01', 'approved', null, 'ap-analyst')$q$, pg_temp.nr('round')), 'forbidden');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0002',true);
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0001',true);
select pg_temp.nr_error(format($q$select public.fin_negotiation_record_approval(%L, '00000000-0000-4000-8000-000000ab0203', '00000000-0000-4000-8000-000000ab0a09', 'approved', null, 'ap-c')$q$, pg_temp.nr('round')), 'not invited');
select public.fin_negotiation_record_approval(pg_temp.nr('round'), '00000000-0000-4000-8000-000000ab0201', '00000000-0000-4000-8000-000000ab0a01', 'approved', null, 'ap-a');
select pg_temp.nr_error(format($q$select public.fin_negotiation_record_approval(%L, '00000000-0000-4000-8000-000000ab0201', '00000000-0000-4000-8000-000000ab0a01', 'approved', null, 'ap-dup')$q$, pg_temp.nr('round')), 'already recorded');

-- Aprovação da instituição A não serve para decidir B. Decisor (0008) é distinto do
-- solicitante (0002) e do aprovador (0001), como exige a segregação de funções.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0008',true);
select pg_temp.nr_error(format($q$select public.fin_negotiation_decide(%L, '00000000-0000-4000-8000-000000ab0202', '00000000-0000-4000-8000-000000ab0a01', null, 'dec-cross')$q$, pg_temp.nr('round')), 'does not match');
select public.fin_negotiation_decide(pg_temp.nr('round'), '00000000-0000-4000-8000-000000ab0201', '00000000-0000-4000-8000-000000ab0a01', null, 'dec-a');
select pg_temp.nr_error(format($q$select public.fin_negotiation_decide(%L, '00000000-0000-4000-8000-000000ab0201', '00000000-0000-4000-8000-000000ab0a01', null, 'dec-again')$q$, pg_temp.nr('round')), 'only a closed round can be decided');
select pg_temp.nr_error(format($q$select public.fin_negotiation_cancel(%L, 'tarde demais', null, 'cancel-decided')$q$, pg_temp.nr('round')), 'cannot be cancelled');

do $$ begin
  if (select state from public.fin_negotiation_rounds where id = pg_temp.nr('round')) <> 'decided' then raise exception 'round must end decided'; end if;
  if (select decision->>'provider_id' from public.fin_negotiation_rounds where id = pg_temp.nr('round')) <> '00000000-0000-4000-8000-000000ab0201' then raise exception 'decision must point to the chosen institution'; end if;
end $$;

-- ---- histórico imutável e acesso direto ------------------------------------
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0002',true);
do $$ begin
  if (select count(*) from public.fin_negotiation_events where round_id = pg_temp.nr('round')) < 10 then raise exception 'history must keep every command event'; end if;
  if (select count(distinct seq) from public.fin_negotiation_events where round_id = pg_temp.nr('round'))
     <> (select count(*) from public.fin_negotiation_events where round_id = pg_temp.nr('round')) then raise exception 'history sequence must be unique'; end if;
end $$;

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0004',true);
do $$ begin
  if (select count(*) from public.fin_negotiation_rounds) <> 0 then raise exception 'institution must not read rounds directly'; end if;
  if (select count(*) from public.fin_negotiation_events) <> 0 then raise exception 'institution must not read events directly'; end if;
end $$;
select pg_temp.nr_error($q$insert into public.fin_negotiation_rounds(organization_id,rfq_id,number,rfq_revision,state,deadline,institutions,created_by)
  values ('00000000-0000-4000-8000-000000ab0101','00000000-0000-4000-8000-000000ab0301',9,1,'draft',now()+interval '1 day',
  array['00000000-0000-4000-8000-000000ab0201']::uuid[],'00000000-0000-4000-8000-000000ab0004')$q$, 'permission denied');

select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0002',true);
-- Mesmo o dono da linha não consegue reescrever histórico (triggers, como superusuário).
reset role;
do $$ begin
  begin
    update public.fin_negotiation_events set entry = '{}'::jsonb where round_id = pg_temp.nr('round');
    raise exception 'history update must fail';
  exception when others then
    if sqlerrm not like '%append-only%' then raise exception 'unexpected: %', sqlerrm; end if;
  end;
  begin
    delete from public.fin_negotiation_offers where round_id = pg_temp.nr('round');
    raise exception 'offer delete must fail';
  exception when others then
    if sqlerrm not like '%append-only%' then raise exception 'unexpected: %', sqlerrm; end if;
  end;
  begin
    update public.fin_negotiation_rounds set number = 99 where id = pg_temp.nr('round');
    raise exception 'identity update must fail';
  exception when others then
    if sqlerrm not like '%identity is immutable%' then raise exception 'unexpected: %', sqlerrm; end if;
  end;
  begin
    update public.fin_negotiation_rounds set state = 'open', version = version + 1 where id = pg_temp.nr('round');
    raise exception 'final round transition must fail';
  exception when others then
    if sqlerrm not like '%round is final%' then raise exception 'unexpected: %', sqlerrm; end if;
  end;
end $$;
set role authenticated;

-- ---- política vigente e revisão da RFQ -------------------------------------
-- Rodada 2: criada sem exigência de aprovação; a política da organização passa a exigir.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0002',true);
insert into nr_ids values ('round2', public.fin_negotiation_create('00000000-0000-4000-8000-000000ab0301', 2, now() + interval '30 days',
  array['00000000-0000-4000-8000-000000ab0201','00000000-0000-4000-8000-000000ab0202']::uuid[], false, 'cmd-create-2')::text);
select public.fin_negotiation_publish(pg_temp.nr('round2'), 1, 'cmd-pub-r2');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0004',true);
select public.fin_negotiation_submit_offer(pg_temp.nr('round2'), '00000000-0000-4000-8000-000000ab0201',
  '{"offered_amount":300000,"interest_rate_month":1.6,"fees_amount":0,"term_months":12,"amortization":"sac"}', 1, null, 'r2-o-a');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0005',true);
select public.fin_negotiation_submit_offer(pg_temp.nr('round2'), '00000000-0000-4000-8000-000000ab0202',
  '{"offered_amount":300000,"interest_rate_month":1.7,"fees_amount":0,"term_months":12,"amortization":"sac"}', 1, null, 'r2-o-b');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0002',true);
select public.fin_negotiation_close(pg_temp.nr('round2'), null, 'r2-close');

reset role;
insert into public.fin_approval_policies(organization_id, required_for_decision, updated_by, updated_at)
  values ('00000000-0000-4000-8000-000000ab0101', false, '00000000-0000-4000-8000-000000ab0001', clock_timestamp() - interval '1 hour');
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0001',true);
-- Aprovador (0001) distinto do solicitante (0002). Sem exigência de política, a rodada 2 decide sem aprovação (o caminho legítimo).
select public.fin_negotiation_record_approval(pg_temp.nr('round2'), '00000000-0000-4000-8000-000000ab0202', '00000000-0000-4000-8000-000000ab0a02', 'approved', null, 'r2-ap-b');

reset role;
update public.fin_approval_policies set required_for_decision = true, updated_at = clock_timestamp()
  where organization_id = '00000000-0000-4000-8000-000000ab0101';
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0008',true);
-- A política mudou depois da aprovação: a aprovação antiga não vale mais.
select pg_temp.nr_error(format($q$select public.fin_negotiation_decide(%L, '00000000-0000-4000-8000-000000ab0202', '00000000-0000-4000-8000-000000ab0a02', null, 'r2-dec-policy')$q$, pg_temp.nr('round2')), 'another policy');

-- A revisão da RFQ mudou: a rodada não decide sobre revisão antiga.
reset role;
update public.fin_rfqs set revision = 2 where id = '00000000-0000-4000-8000-000000ab0301';
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0008',true);
select pg_temp.nr_error(format($q$select public.fin_negotiation_decide(%L, '00000000-0000-4000-8000-000000ab0202', '00000000-0000-4000-8000-000000ab0a02', null, 'r2-dec-rev')$q$, pg_temp.nr('round2')), 'rfq revision changed');

-- ---- prazo autoritativo ------------------------------------------------------
-- Rodada 3 vence: simulado como superusuário, sem alterar nenhuma outra regra.
insert into nr_ids values ('round3', public.fin_negotiation_create('00000000-0000-4000-8000-000000ab0301', 3, now() + interval '30 days',
  array['00000000-0000-4000-8000-000000ab0201']::uuid[], true, 'cmd-create-3')::text);
select public.fin_negotiation_publish(pg_temp.nr('round3'), 1, 'cmd-pub-r3');
reset role;
alter table public.fin_negotiation_rounds disable trigger fin_negotiation_rounds_guard;
update public.fin_negotiation_rounds set deadline = now() - interval '1 minute' where id = pg_temp.nr('round3');
alter table public.fin_negotiation_rounds enable trigger fin_negotiation_rounds_guard;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0004',true);
select pg_temp.nr_error(format($q$select public.fin_negotiation_submit_offer(%L, '00000000-0000-4000-8000-000000ab0201',
  '{"offered_amount":500000,"interest_rate_month":1.1,"fees_amount":0,"term_months":24,"amortization":"price"}', 1, null, 'late-offer')$q$, pg_temp.nr('round3')), 'not accepting offers');
do $$ begin
  if (public.fin_negotiation_read(pg_temp.nr('round3'), '00000000-0000-4000-8000-000000ab0201')->>'state') <> 'closed' then
    raise exception 'expired open round must read as closed';
  end if;
end $$;

-- ---- cancelamento --------------------------------------------------------------
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0002',true);
select pg_temp.nr_error(format($q$select public.fin_negotiation_cancel(%L, '   ', null, 'cancel-r3-blank')$q$, pg_temp.nr('round3')), 'cancellation reason required');
select public.fin_negotiation_cancel(pg_temp.nr('round3'), 'Prazo venceu sem propostas suficientes', null, 'cancel-r3');

\o
rollback;

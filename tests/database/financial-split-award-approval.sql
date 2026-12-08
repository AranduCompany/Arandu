-- ARA-20 · Aprovação de grupo para a contratação fracionada (split award).
-- docs/supabase-financial-split-award-approval.sql.
-- Cobre: bloqueio sem pedido aprovado, validação do pedido (mesmas regras do
-- grupo), segregação de funções (solicitante e aprovador não gravam), mudança
-- da RFQ invalida o pedido aprovado, sucesso com o mesmo hash de pedido, e
-- isolamento entre organizações. Roda numa transação só e termina em rollback.
\set ON_ERROR_STOP on
begin;
\o /dev/null

do $$ begin
  if (select count(*) from public.fin_governance_export_datasets()
      where dataset in ('lab_scenarios', 'lab_scenario_versions', 'award_approval_requests', 'award_approval_steps')) <> 4 then
    raise exception 'catálogo de exportação incompleto após aplicar aprovação de grupo';
  end if;
end $$;

insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-4000-8000-000000aa0c01','saa-requester@example.invalid',now()),
 ('00000000-0000-4000-8000-000000aa0c02','saa-approver@example.invalid',now()),
 ('00000000-0000-4000-8000-000000aa0c03','saa-decider@example.invalid',now()),
 ('00000000-0000-4000-8000-000000aa0c04','saa-bank-a@example.invalid',now()),
 ('00000000-0000-4000-8000-000000aa0c05','saa-bank-b@example.invalid',now()),
 ('00000000-0000-4000-8000-000000aa0c06','saa-other@example.invalid',now());

insert into public.fin_organizations(id,legal_name,kind,created_by) values
 ('00000000-0000-4000-8000-000000aa0c11','SAA buyer','BUYER','00000000-0000-4000-8000-000000aa0c01'),
 ('00000000-0000-4000-8000-000000aa0c12','SAA bank A','PROVIDER','00000000-0000-4000-8000-000000aa0c04'),
 ('00000000-0000-4000-8000-000000aa0c13','SAA bank B','PROVIDER','00000000-0000-4000-8000-000000aa0c05'),
 ('00000000-0000-4000-8000-000000aa0c14','SAA other buyer','BUYER','00000000-0000-4000-8000-000000aa0c06');

insert into public.fin_members(organization_id,user_id,role) values
 ('00000000-0000-4000-8000-000000aa0c11','00000000-0000-4000-8000-000000aa0c01','admin'),
 ('00000000-0000-4000-8000-000000aa0c11','00000000-0000-4000-8000-000000aa0c02','finance_manager'),
 ('00000000-0000-4000-8000-000000aa0c11','00000000-0000-4000-8000-000000aa0c03','finance_manager'),
 ('00000000-0000-4000-8000-000000aa0c12','00000000-0000-4000-8000-000000aa0c04','provider_user'),
 ('00000000-0000-4000-8000-000000aa0c13','00000000-0000-4000-8000-000000aa0c05','provider_user'),
 ('00000000-0000-4000-8000-000000aa0c14','00000000-0000-4000-8000-000000aa0c06','admin');

insert into public.fin_providers(id,organization_id,name,kind,created_by) values
 ('00000000-0000-4000-8000-000000aa0c21','00000000-0000-4000-8000-000000aa0c11','SAA bank A','bank','00000000-0000-4000-8000-000000aa0c01'),
 ('00000000-0000-4000-8000-000000aa0c22','00000000-0000-4000-8000-000000aa0c11','SAA bank B','bank','00000000-0000-4000-8000-000000aa0c01');

insert into public.fin_rfqs(id,organization_id,product,title,status,owner_id,demand) values
 ('00000000-0000-4000-8000-000000aa0c31','00000000-0000-4000-8000-000000aa0c11','credit','SAA credit RFQ','collecting','00000000-0000-4000-8000-000000aa0c01','{"amount":300000.00}');

insert into public.fin_rfq_invites(buyer_organization_id,rfq_id,provider_id,provider_organization_id,token_hash,status,created_by,recipient_mode) values
 ('00000000-0000-4000-8000-000000aa0c11','00000000-0000-4000-8000-000000aa0c31','00000000-0000-4000-8000-000000aa0c21','00000000-0000-4000-8000-000000aa0c12','saa-hash-a','accepted','00000000-0000-4000-8000-000000aa0c01','organization_open'),
 ('00000000-0000-4000-8000-000000aa0c11','00000000-0000-4000-8000-000000aa0c31','00000000-0000-4000-8000-000000aa0c22','00000000-0000-4000-8000-000000aa0c13','saa-hash-b','accepted','00000000-0000-4000-8000-000000aa0c01','organization_open');

insert into public.fin_proposals(invite_id, rfq_id, buyer_organization_id, provider_id, provider_organization_id, product)
  select i.id, i.rfq_id, i.buyer_organization_id, i.provider_id, i.provider_organization_id, 'credit' from public.fin_rfq_invites i
   where i.rfq_id = '00000000-0000-4000-8000-000000aa0c31';

create temporary table saa_ids(k text primary key, v text);
grant all on saa_ids to authenticated;
insert into saa_ids select 'pa', p.id::text from public.fin_proposals p where p.provider_id = '00000000-0000-4000-8000-000000aa0c21';
insert into saa_ids select 'pb', p.id::text from public.fin_proposals p where p.provider_id = '00000000-0000-4000-8000-000000aa0c22';
create function pg_temp.saa(k text) returns uuid language sql as $$select v::uuid from saa_ids where saa_ids.k = $1$$;
create function pg_temp.saa_error(q text, expected text) returns void language plpgsql as $$begin
  begin execute q; exception when others then
    if sqlerrm not like '%' || expected || '%' then raise exception 'unexpected error: % (expected %)', sqlerrm, expected; end if;
    return;
  end;
  raise exception 'expected failure: %', q;
end $$;
create function pg_temp.saa_as(u text) returns void language sql as $$select set_config('request.jwt.claim.sub', $1, true)$$;
create function pg_temp.saa_rationale() returns text language sql as $$select 'Alocação aprovada para o capital de giro'$$;
create function pg_temp.saa_lines() returns jsonb language sql as $$
  select jsonb_build_array(
    jsonb_build_object('proposal_id', pg_temp.saa('pa'), 'version', 1, 'amount', 200000),
    jsonb_build_object('proposal_id', pg_temp.saa('pb'), 'version', 1, 'amount', 100000))
$$;

set role authenticated;
select pg_temp.saa_as('00000000-0000-4000-8000-000000aa0c04');
select public.fin_submit_proposal(pg_temp.saa('pa'),
  '{"institution":"SAA bank A","interest_rate_month":1.8,"term_months":24,"offered_amount":250000,"min_award_amount":50000,"max_award_amount":200000,"accepts_partial_award":true}');
select pg_temp.saa_as('00000000-0000-4000-8000-000000aa0c05');
select public.fin_submit_proposal(pg_temp.saa('pb'),
  '{"institution":"SAA bank B","interest_rate_month":2.1,"term_months":36,"offered_amount":150000,"min_award_amount":50000,"accepts_partial_award":true}');

-- Política exige aprovação para decisões desta organização.
select pg_temp.saa_as('00000000-0000-4000-8000-000000aa0c01');
select public.fin_set_approval_policy('00000000-0000-4000-8000-000000aa0c11', true);

-- 1) Sem pedido de aprovação, a gravação do grupo é recusada (comportamento novo: mensagem dedicada).
select pg_temp.saa_as('00000000-0000-4000-8000-000000aa0c01');
select pg_temp.saa_error(format($q$select public.fin_record_split_award('00000000-0000-4000-8000-000000aa0c31', 'saa-key-0001', %L::jsonb)$q$, pg_temp.saa_lines()),
  'approval required: request award approval first');
do $$ begin
  if (select count(*) from public.fin_award_groups where rfq_id = '00000000-0000-4000-8000-000000aa0c31') <> 0 then raise exception 'group must not exist yet'; end if;
end $$;

-- 2) Validação do pedido: mesmas regras de linhas do grupo (aceite, limites, versão, soma).
select pg_temp.saa_error(format($q$select public.fin_request_award_approval('00000000-0000-4000-8000-000000aa0c31',
    '[{"proposal_id":"%s","version":1,"amount":200000}]'::jsonb, array['00000000-0000-4000-8000-000000aa0c02']::uuid[], 'pedido incompleto')$q$,
  pg_temp.saa('pa')), 'allocation must equal demand');
select pg_temp.saa_error(format($q$select public.fin_request_award_approval('00000000-0000-4000-8000-000000aa0c31', %L::jsonb,
    array['00000000-0000-4000-8000-000000aa0c01']::uuid[], 'aprovador é o solicitante')$q$, pg_temp.saa_lines()), 'invalid approver');

-- 3) Pedido válido: aceito e gravado, com uma etapa por aprovador.
insert into saa_ids select 'request', public.fin_request_award_approval('00000000-0000-4000-8000-000000aa0c31', pg_temp.saa_lines(),
  array['00000000-0000-4000-8000-000000aa0c02']::uuid[], pg_temp.saa_rationale())::text;
do $$ begin
  if (select status from public.fin_award_approval_requests where id = pg_temp.saa('request')) <> 'pending' then raise exception 'request must be pending'; end if;
  if (select count(*) from public.fin_award_approval_steps where request_id = pg_temp.saa('request')) <> 1 then raise exception 'one step expected'; end if;
end $$;
-- Só um pedido pendente por RFQ.
select pg_temp.saa_error(format($q$select public.fin_request_award_approval('00000000-0000-4000-8000-000000aa0c31', %L::jsonb,
    array['00000000-0000-4000-8000-000000aa0c02']::uuid[], 'segundo pedido')$q$, pg_temp.saa_lines()), 'award approval pending');

-- 4) Só o aprovador designado decide a etapa; quem pediu não pode agir na própria.
select pg_temp.saa_as('00000000-0000-4000-8000-000000aa0c06');
select pg_temp.saa_error(format($q$select public.fin_act_on_award_approval(%L, 'approved', null)$q$, pg_temp.saa('request')), 'forbidden');
select pg_temp.saa_as('00000000-0000-4000-8000-000000aa0c01');
select pg_temp.saa_error(format($q$select public.fin_act_on_award_approval(%L, 'approved', null)$q$, pg_temp.saa('request')), 'forbidden');

-- 5) Aprovador aprova.
select pg_temp.saa_as('00000000-0000-4000-8000-000000aa0c02');
do $$ begin
  if public.fin_act_on_award_approval(pg_temp.saa('request'), 'approved', null) <> 'approved' then raise exception 'request must be approved'; end if;
end $$;

-- 6) Mudança na RFQ depois do pedido aprovado invalida (staleness), sob savepoint.
savepoint before_rfq_touch;
reset role;
update public.fin_rfqs set updated_at = now() + interval '1 second' where id = '00000000-0000-4000-8000-000000aa0c31';
set role authenticated;
select pg_temp.saa_as('00000000-0000-4000-8000-000000aa0c03');
select pg_temp.saa_error(format($q$select public.fin_record_split_award('00000000-0000-4000-8000-000000aa0c31', 'saa-key-stale', %L::jsonb, '{}'::jsonb, %L)$q$,
  pg_temp.saa_lines(), pg_temp.saa_rationale()), 'approval required: request award approval first');
rollback to savepoint before_rfq_touch;

-- 7) Segregação de funções: quem pediu ou aprovou não pode gravar o grupo.
select pg_temp.saa_as('00000000-0000-4000-8000-000000aa0c01');
select pg_temp.saa_error(format($q$select public.fin_record_split_award('00000000-0000-4000-8000-000000aa0c31', 'saa-key-req', %L::jsonb, '{}'::jsonb, %L)$q$,
  pg_temp.saa_lines(), pg_temp.saa_rationale()), 'segregation of duties: the approval requester cannot record the award');
select pg_temp.saa_as('00000000-0000-4000-8000-000000aa0c02');
select pg_temp.saa_error(format($q$select public.fin_record_split_award('00000000-0000-4000-8000-000000aa0c31', 'saa-key-apr', %L::jsonb, '{}'::jsonb, %L)$q$,
  pg_temp.saa_lines(), pg_temp.saa_rationale()),
  'segregation of duties: the approver cannot record the award');

-- 8) Terceira pessoa (nem solicitante, nem aprovadora) grava o grupo.
select pg_temp.saa_as('00000000-0000-4000-8000-000000aa0c03');
insert into saa_ids select 'group', public.fin_record_split_award('00000000-0000-4000-8000-000000aa0c31', 'saa-key-OK',
  pg_temp.saa_lines(), '{}'::jsonb, 'Alocação aprovada para o capital de giro')::text;
do $$ declare evt jsonb; begin
  if (select count(*) from public.fin_award_groups where id = pg_temp.saa('group')) <> 1 then raise exception 'group must be recorded'; end if;
  if (select status from public.fin_rfqs where id = '00000000-0000-4000-8000-000000aa0c31') <> 'decided' then raise exception 'rfq must be decided'; end if;
  select metadata into evt from public.fin_events where entity_id = '00000000-0000-4000-8000-000000aa0c31' and event_type = 'award_group_recorded' order by happened_at desc limit 1;
  if evt->>'approval_request_id' <> pg_temp.saa('request')::text then raise exception 'event must carry the approval request id: %', evt; end if;
end $$;

-- 9) Isolamento: outra organização não lê nem decide o pedido de aprovação.
select pg_temp.saa_as('00000000-0000-4000-8000-000000aa0c06');
do $$ begin
  if (select count(*) from public.fin_award_approval_requests where id = pg_temp.saa('request')) <> 0 then raise exception 'other org must not read the approval request'; end if;
end $$;

\o
rollback;

-- ARA-40 · Teste adversarial da segregação de funções na decisão da mesa de negociação.
-- Solicitante (criou a rodada), aprovador (registrou a aprovação) e decisor são pessoas distintas.
-- Roda numa transação só e termina em rollback.
\set ON_ERROR_STOP on
begin;
\o /dev/null

insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-4000-8000-000000ab0a01','sod-requester@example.invalid',now()),
 ('00000000-0000-4000-8000-000000ab0a02','sod-approver@example.invalid',now()),
 ('00000000-0000-4000-8000-000000ab0a03','sod-decider@example.invalid',now()),
 ('00000000-0000-4000-8000-000000ab0a04','sod-bank-a@example.invalid',now());

insert into public.fin_organizations(id,legal_name,kind,created_by) values
 ('00000000-0000-4000-8000-000000ab0a11','SoD buyer','BUYER','00000000-0000-4000-8000-000000ab0a01'),
 ('00000000-0000-4000-8000-000000ab0a12','SoD bank A','PROVIDER','00000000-0000-4000-8000-000000ab0a04');

insert into public.fin_members(organization_id,user_id,role) values
 ('00000000-0000-4000-8000-000000ab0a11','00000000-0000-4000-8000-000000ab0a01','finance_manager'),
 ('00000000-0000-4000-8000-000000ab0a11','00000000-0000-4000-8000-000000ab0a02','finance_manager'),
 ('00000000-0000-4000-8000-000000ab0a11','00000000-0000-4000-8000-000000ab0a03','admin'),
 ('00000000-0000-4000-8000-000000ab0a12','00000000-0000-4000-8000-000000ab0a04','provider_user');

insert into public.fin_providers(id,organization_id,name,kind,created_by) values
 ('00000000-0000-4000-8000-000000ab0a21','00000000-0000-4000-8000-000000ab0a11','SoD bank A','acquirer','00000000-0000-4000-8000-000000ab0a03');

insert into public.fin_rfqs(id,organization_id,product,title,status,owner_id,demand) values
 ('00000000-0000-4000-8000-000000ab0a31','00000000-0000-4000-8000-000000ab0a11','credit','SoD credit RFQ','open','00000000-0000-4000-8000-000000ab0a01','{"amount":500000}');

insert into public.fin_rfq_invites(buyer_organization_id,rfq_id,provider_id,provider_organization_id,token_hash,status,created_by,recipient_mode) values
 ('00000000-0000-4000-8000-000000ab0a11','00000000-0000-4000-8000-000000ab0a31','00000000-0000-4000-8000-000000ab0a21','00000000-0000-4000-8000-000000ab0a12','sod-hash-a','accepted','00000000-0000-4000-8000-000000ab0a01','organization_open');

create temporary table sod_ids(k text primary key, v text);
grant all on sod_ids to authenticated;
create function pg_temp.sod(k text) returns uuid language sql as $$select v::uuid from sod_ids where sod_ids.k = $1$$;
create function pg_temp.sod_error(q text, expected text) returns void language plpgsql as $$begin
  begin execute q; exception when others then
    if sqlerrm not like '%' || expected || '%' then raise exception 'unexpected error: % (expected %)', sqlerrm, expected; end if;
    return;
  end;
  raise exception 'expected failure: %', q;
end $$;

set role authenticated;

-- Solicitante cria, publica, recebe a oferta da instituição e encerra a coleta.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0a01',true);
insert into sod_ids values ('round', public.fin_negotiation_create('00000000-0000-4000-8000-000000ab0a31', 1, now() + interval '30 days',
  array['00000000-0000-4000-8000-000000ab0a21']::uuid[], true, 'sod-create')::text);
select public.fin_negotiation_publish(pg_temp.sod('round'), 1, 'sod-publish');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0a04',true);
select public.fin_negotiation_submit_offer(pg_temp.sod('round'), '00000000-0000-4000-8000-000000ab0a21',
  '{"offered_amount":500000,"interest_rate_month":1.4,"fees_amount":0,"term_months":24,"amortization":"price"}', 1, null, 'sod-offer-a');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0a01',true);
select public.fin_negotiation_close(pg_temp.sod('round'), null, 'sod-close');

-- 1) O solicitante não aprova a própria rodada, mesmo sendo gestor financeiro.
select pg_temp.sod_error(format($q$select public.fin_negotiation_record_approval(%L, '00000000-0000-4000-8000-000000ab0a21',
  '00000000-0000-4000-8000-000000ab0a91', 'approved', null, 'sod-self-approve')$q$, pg_temp.sod('round')),
  'the requester cannot approve their own round');

-- 2) Um aprovador distinto registra a aprovação da oferta atual.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0a02',true);
select public.fin_negotiation_record_approval(pg_temp.sod('round'), '00000000-0000-4000-8000-000000ab0a21',
  '00000000-0000-4000-8000-000000ab0a91', 'approved', null, 'sod-approve');

-- 3) O aprovador não decide a rodada que aprovou.
select pg_temp.sod_error(format($q$select public.fin_negotiation_decide(%L, '00000000-0000-4000-8000-000000ab0a21',
  '00000000-0000-4000-8000-000000ab0a91', null, 'sod-approver-decides')$q$, pg_temp.sod('round')),
  'the approver cannot decide');

-- 4) O solicitante não decide uma rodada que exige aprovação, mesmo com aprovação de outra pessoa.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0a01',true);
select pg_temp.sod_error(format($q$select public.fin_negotiation_decide(%L, '00000000-0000-4000-8000-000000ab0a21',
  '00000000-0000-4000-8000-000000ab0a91', null, 'sod-requester-decides')$q$, pg_temp.sod('round')),
  'the requester cannot decide a round that requires approval');

-- 5) Um decisor distinto, com a aprovação que confere, decide; a decisão fica registrada uma vez.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0a03',true);
select public.fin_negotiation_decide(pg_temp.sod('round'), '00000000-0000-4000-8000-000000ab0a21',
  '00000000-0000-4000-8000-000000ab0a91', null, 'sod-decide');

do $$ begin
  if (select state from public.fin_negotiation_rounds where id = pg_temp.sod('round')) <> 'decided' then raise exception 'round must be decided by the distinct decider'; end if;
  if (select count(*) from public.fin_negotiation_events where round_id = pg_temp.sod('round') and type = 'decided') <> 1 then raise exception 'decision must be recorded once'; end if;
end $$;

-- 6) Repetição idêntica do comando de decisão devolve o mesmo resultado, sem novo evento.
select public.fin_negotiation_decide(pg_temp.sod('round'), '00000000-0000-4000-8000-000000ab0a21',
  '00000000-0000-4000-8000-000000ab0a91', null, 'sod-decide');
do $$ begin
  if (select count(*) from public.fin_negotiation_events where round_id = pg_temp.sod('round') and type = 'decided') <> 1 then raise exception 'replayed decision must not write a new event'; end if;
end $$;

\o
rollback;

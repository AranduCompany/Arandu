-- ARA-40 · Regressão adversarial do caminho de decisão da mesa de negociação.
-- Cobre o que a decisão já garante hoje e que a integração com aprovação/contrato precisa preservar:
-- aprovação ligada à instituição e à versão da oferta, aprovação rejeitada, aprovação reutilizada,
-- instituição fora da mesa, concorrência por versão, reuso de comando com conteúdo diferente e
-- decisão única. Roda numa transação só e termina em rollback.
\set ON_ERROR_STOP on
begin;
\o /dev/null

insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-4000-8000-000000ab0b01','dec-requester@example.invalid',now()),
 ('00000000-0000-4000-8000-000000ab0b02','dec-approver@example.invalid',now()),
 ('00000000-0000-4000-8000-000000ab0b03','dec-decider@example.invalid',now()),
 ('00000000-0000-4000-8000-000000ab0b04','dec-bank-a@example.invalid',now()),
 ('00000000-0000-4000-8000-000000ab0b05','dec-bank-b@example.invalid',now());

insert into public.fin_organizations(id,legal_name,kind,created_by) values
 ('00000000-0000-4000-8000-000000ab0b11','Decision buyer','BUYER','00000000-0000-4000-8000-000000ab0b01'),
 ('00000000-0000-4000-8000-000000ab0b12','Decision bank A','PROVIDER','00000000-0000-4000-8000-000000ab0b04'),
 ('00000000-0000-4000-8000-000000ab0b13','Decision bank B','PROVIDER','00000000-0000-4000-8000-000000ab0b05');

insert into public.fin_members(organization_id,user_id,role) values
 ('00000000-0000-4000-8000-000000ab0b11','00000000-0000-4000-8000-000000ab0b01','finance_manager'),
 ('00000000-0000-4000-8000-000000ab0b11','00000000-0000-4000-8000-000000ab0b02','finance_manager'),
 ('00000000-0000-4000-8000-000000ab0b11','00000000-0000-4000-8000-000000ab0b03','admin'),
 ('00000000-0000-4000-8000-000000ab0b12','00000000-0000-4000-8000-000000ab0b04','provider_user'),
 ('00000000-0000-4000-8000-000000ab0b13','00000000-0000-4000-8000-000000ab0b05','provider_user');

insert into public.fin_providers(id,organization_id,name,kind,created_by) values
 ('00000000-0000-4000-8000-000000ab0b21','00000000-0000-4000-8000-000000ab0b11','Decision bank A','acquirer','00000000-0000-4000-8000-000000ab0b03'),
 ('00000000-0000-4000-8000-000000ab0b22','00000000-0000-4000-8000-000000ab0b11','Decision bank B','acquirer','00000000-0000-4000-8000-000000ab0b03');

insert into public.fin_rfqs(id,organization_id,product,title,status,owner_id,demand) values
 ('00000000-0000-4000-8000-000000ab0b31','00000000-0000-4000-8000-000000ab0b11','credit','Decision credit RFQ','open','00000000-0000-4000-8000-000000ab0b01','{"amount":500000}');

insert into public.fin_rfq_invites(buyer_organization_id,rfq_id,provider_id,provider_organization_id,token_hash,status,created_by,recipient_mode) values
 ('00000000-0000-4000-8000-000000ab0b11','00000000-0000-4000-8000-000000ab0b31','00000000-0000-4000-8000-000000ab0b21','00000000-0000-4000-8000-000000ab0b12','dec-hash-a','accepted','00000000-0000-4000-8000-000000ab0b01','organization_open'),
 ('00000000-0000-4000-8000-000000ab0b11','00000000-0000-4000-8000-000000ab0b31','00000000-0000-4000-8000-000000ab0b22','00000000-0000-4000-8000-000000ab0b13','dec-hash-b','accepted','00000000-0000-4000-8000-000000ab0b01','organization_open');

create temporary table dec_ids(k text primary key, v text);
grant all on dec_ids to authenticated;
create function pg_temp.dec(k text) returns uuid language sql as $$select v::uuid from dec_ids where dec_ids.k = $1$$;
create function pg_temp.dec_error(q text, expected text) returns void language plpgsql as $$begin
  begin execute q; exception when others then
    if sqlerrm not like '%' || expected || '%' then raise exception 'unexpected error: % (expected %)', sqlerrm, expected; end if;
    return;
  end;
  raise exception 'expected failure: %', q;
end $$;

set role authenticated;

-- Solicitante cria a rodada com duas instituições, ambas enviam oferta, e a coleta é encerrada.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0b01',true);
insert into dec_ids values ('round', public.fin_negotiation_create('00000000-0000-4000-8000-000000ab0b31', 1, now() + interval '30 days',
  array['00000000-0000-4000-8000-000000ab0b21','00000000-0000-4000-8000-000000ab0b22']::uuid[], true, 'dec-create')::text);
select public.fin_negotiation_publish(pg_temp.dec('round'), 1, 'dec-publish');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0b04',true);
select public.fin_negotiation_submit_offer(pg_temp.dec('round'), '00000000-0000-4000-8000-000000ab0b21',
  '{"offered_amount":500000,"interest_rate_month":1.4,"fees_amount":0,"term_months":24,"amortization":"price"}', 1, null, 'dec-offer-a');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0b05',true);
select public.fin_negotiation_submit_offer(pg_temp.dec('round'), '00000000-0000-4000-8000-000000ab0b22',
  '{"offered_amount":500000,"interest_rate_month":1.6,"fees_amount":0,"term_months":24,"amortization":"price"}', 1, null, 'dec-offer-b');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0b01',true);
select public.fin_negotiation_close(pg_temp.dec('round'), null, 'dec-close');

-- O aprovador (distinto do solicitante) aprova a oferta de A e rejeita a de B.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0b02',true);
select public.fin_negotiation_record_approval(pg_temp.dec('round'), '00000000-0000-4000-8000-000000ab0b21',
  '00000000-0000-4000-8000-000000ab0b91', 'approved', null, 'dec-approve-a');
select public.fin_negotiation_record_approval(pg_temp.dec('round'), '00000000-0000-4000-8000-000000ab0b22',
  '00000000-0000-4000-8000-000000ab0b92', 'rejected', null, 'dec-reject-b');

-- 1) Aprovação de A não serve para decidir B: a aprovação não confere com a instituição apontada.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0b03',true);
select pg_temp.dec_error(format($q$select public.fin_negotiation_decide(%L, '00000000-0000-4000-8000-000000ab0b22',
  '00000000-0000-4000-8000-000000ab0b91', null, 'dec-wrong-provider')$q$, pg_temp.dec('round')),
  'approval does not match the current offer');

-- 2) Aprovação rejeitada não autoriza decisão.
select pg_temp.dec_error(format($q$select public.fin_negotiation_decide(%L, '00000000-0000-4000-8000-000000ab0b22',
  '00000000-0000-4000-8000-000000ab0b92', null, 'dec-rejected')$q$, pg_temp.dec('round')),
  'approval is not approved');

-- 3) Instituição fora da mesa não pode ser apontada como decisão.
select pg_temp.dec_error(format($q$select public.fin_negotiation_decide(%L, '00000000-0000-4000-8000-000000ab0b23',
  '00000000-0000-4000-8000-000000ab0b91', null, 'dec-not-invited')$q$, pg_temp.dec('round')),
  'must point to an institution with an offer');

-- 4) Versão de rodada desatualizada (concorrência otimista) é recusada.
select pg_temp.dec_error(format($q$select public.fin_negotiation_decide(%L, '00000000-0000-4000-8000-000000ab0b21',
  '00000000-0000-4000-8000-000000ab0b91', 0, 'dec-stale')$q$, pg_temp.dec('round')),
  'round version changed');

-- 5) A mesma aprovação não pode ser registrada de novo.
select pg_temp.dec_error(format($q$select public.fin_negotiation_record_approval(%L, '00000000-0000-4000-8000-000000ab0b21',
  '00000000-0000-4000-8000-000000ab0b91', 'approved', null, 'dec-approve-again')$q$, pg_temp.dec('round')),
  'approval already recorded');

-- 6) Decisão válida: A, com a aprovação que confere, decidida uma vez e com a versão exata da oferta.
select public.fin_negotiation_decide(pg_temp.dec('round'), '00000000-0000-4000-8000-000000ab0b21',
  '00000000-0000-4000-8000-000000ab0b91', null, 'dec-ok');

do $$ begin
  if (select state from public.fin_negotiation_rounds where id = pg_temp.dec('round')) <> 'decided' then raise exception 'round must be decided'; end if;
  if (select count(*) from public.fin_negotiation_events where round_id = pg_temp.dec('round') and type = 'decided') <> 1 then raise exception 'decision must be recorded once'; end if;
  if (select decision->>'provider_id' from public.fin_negotiation_rounds where id = pg_temp.dec('round')) <> '00000000-0000-4000-8000-000000ab0b21' then raise exception 'decision must point to A'; end if;
  if (select (decision->>'offer_version')::int from public.fin_negotiation_rounds where id = pg_temp.dec('round')) <> 1 then raise exception 'decision must carry the exact offer version'; end if;
  if (select decision->>'approval_id' from public.fin_negotiation_rounds where id = pg_temp.dec('round')) <> '00000000-0000-4000-8000-000000ab0b91' then raise exception 'decision must carry the approval id'; end if;
end $$;

-- 7) Repetição idêntica devolve o mesmo resultado, sem novo evento.
select public.fin_negotiation_decide(pg_temp.dec('round'), '00000000-0000-4000-8000-000000ab0b21',
  '00000000-0000-4000-8000-000000ab0b91', null, 'dec-ok');
do $$ begin
  if (select count(*) from public.fin_negotiation_events where round_id = pg_temp.dec('round') and type = 'decided') <> 1 then raise exception 'replayed decision must not write a new event'; end if;
end $$;

-- 8) Reusar o identificador de comando com outra instituição é recusado (conteúdo diferente).
select pg_temp.dec_error(format($q$select public.fin_negotiation_decide(%L, '00000000-0000-4000-8000-000000ab0b22',
  '00000000-0000-4000-8000-000000ab0b91', null, 'dec-ok')$q$, pg_temp.dec('round')),
  'command id reused with different content');

-- 9) Depois de decidida, a rodada não aceita nova decisão com outro comando.
select pg_temp.dec_error(format($q$select public.fin_negotiation_decide(%L, '00000000-0000-4000-8000-000000ab0b22',
  '00000000-0000-4000-8000-000000ab0b91', null, 'dec-late')$q$, pg_temp.dec('round')),
  'only a closed round can be decided');

\o
rollback;

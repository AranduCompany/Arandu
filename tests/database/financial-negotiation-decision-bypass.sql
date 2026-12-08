-- ARA-40 · Brecha da decisão convencional: RFQ com mesa de negociação só decide pelas mesmas regras da mesa.
-- Chamadas diretas a fin_record_decision / fin_record_decision_v2 (RPCs legados) não podem contornar aprovação da
-- rodada, segregação de funções, vínculo com a proposta negociada nem deixar a rodada inconsistente.
-- Preserva RFQ sem mesa e RFQ com mesa cancelada. Roda numa transação só e termina em rollback.
\set ON_ERROR_STOP on
begin;
\o /dev/null

insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-4000-8000-000000ab0c01','cd-requester@example.invalid',now()),
 ('00000000-0000-4000-8000-000000ab0c02','cd-approver@example.invalid',now()),
 ('00000000-0000-4000-8000-000000ab0c03','cd-decider@example.invalid',now()),
 ('00000000-0000-4000-8000-000000ab0c04','cd-bank-a@example.invalid',now()),
 ('00000000-0000-4000-8000-000000ab0c05','cd-bank-b@example.invalid',now());

insert into public.fin_organizations(id,legal_name,kind,created_by) values
 ('00000000-0000-4000-8000-000000ab0c11','CD buyer','BUYER','00000000-0000-4000-8000-000000ab0c01'),
 ('00000000-0000-4000-8000-000000ab0c12','CD bank A','PROVIDER','00000000-0000-4000-8000-000000ab0c04'),
 ('00000000-0000-4000-8000-000000ab0c13','CD bank B','PROVIDER','00000000-0000-4000-8000-000000ab0c05');

insert into public.fin_members(organization_id,user_id,role) values
 ('00000000-0000-4000-8000-000000ab0c11','00000000-0000-4000-8000-000000ab0c01','finance_manager'),
 ('00000000-0000-4000-8000-000000ab0c11','00000000-0000-4000-8000-000000ab0c02','finance_manager'),
 ('00000000-0000-4000-8000-000000ab0c11','00000000-0000-4000-8000-000000ab0c03','admin'),
 ('00000000-0000-4000-8000-000000ab0c12','00000000-0000-4000-8000-000000ab0c04','provider_user'),
 ('00000000-0000-4000-8000-000000ab0c13','00000000-0000-4000-8000-000000ab0c05','provider_user');

insert into public.fin_providers(id,organization_id,name,kind,created_by) values
 ('00000000-0000-4000-8000-000000ab0c21','00000000-0000-4000-8000-000000ab0c11','CD bank A','acquirer','00000000-0000-4000-8000-000000ab0c03'),
 ('00000000-0000-4000-8000-000000ab0c22','00000000-0000-4000-8000-000000ab0c11','CD bank B','acquirer','00000000-0000-4000-8000-000000ab0c03');

insert into public.fin_rfqs(id,organization_id,product,title,status,owner_id,demand) values
 ('00000000-0000-4000-8000-000000ab0c31','00000000-0000-4000-8000-000000ab0c11','credit','CD credit RFQ','open','00000000-0000-4000-8000-000000ab0c01','{"amount":500000}');

insert into public.fin_rfq_invites(buyer_organization_id,rfq_id,provider_id,provider_organization_id,token_hash,status,created_by,recipient_mode) values
 ('00000000-0000-4000-8000-000000ab0c11','00000000-0000-4000-8000-000000ab0c31','00000000-0000-4000-8000-000000ab0c21','00000000-0000-4000-8000-000000ab0c12','cd-hash-a','accepted','00000000-0000-4000-8000-000000ab0c01','organization_open'),
 ('00000000-0000-4000-8000-000000ab0c11','00000000-0000-4000-8000-000000ab0c31','00000000-0000-4000-8000-000000ab0c22','00000000-0000-4000-8000-000000ab0c13','cd-hash-b','accepted','00000000-0000-4000-8000-000000ab0c01','organization_open');


insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-4000-8000-000000ab0c06','cd-bank-c@example.invalid',now());
insert into public.fin_organizations(id,legal_name,kind,created_by) values
 ('00000000-0000-4000-8000-000000ab0c14','CD bank C','PROVIDER','00000000-0000-4000-8000-000000ab0c06');
insert into public.fin_members(organization_id,user_id,role) values
 ('00000000-0000-4000-8000-000000ab0c14','00000000-0000-4000-8000-000000ab0c06','provider_user');
insert into public.fin_providers(id,organization_id,name,kind,created_by) values
 ('00000000-0000-4000-8000-000000ab0c23','00000000-0000-4000-8000-000000ab0c11','CD bank C','acquirer','00000000-0000-4000-8000-000000ab0c03');
insert into public.fin_rfqs(id,organization_id,product,title,status,owner_id,demand) values
 ('00000000-0000-4000-8000-000000ab0c32','00000000-0000-4000-8000-000000ab0c11','credit','CD plain RFQ (no round)','open','00000000-0000-4000-8000-000000ab0c01','{"amount":300000}'),
 ('00000000-0000-4000-8000-000000ab0c33','00000000-0000-4000-8000-000000ab0c11','credit','CD active round RFQ','open','00000000-0000-4000-8000-000000ab0c01','{"amount":300000}'),
 ('00000000-0000-4000-8000-000000ab0c34','00000000-0000-4000-8000-000000ab0c11','credit','CD cancelled round RFQ','open','00000000-0000-4000-8000-000000ab0c01','{"amount":300000}');
insert into public.fin_rfq_invites(buyer_organization_id,rfq_id,provider_id,provider_organization_id,token_hash,status,created_by,recipient_mode) values
 ('00000000-0000-4000-8000-000000ab0c11','00000000-0000-4000-8000-000000ab0c31','00000000-0000-4000-8000-000000ab0c23','00000000-0000-4000-8000-000000ab0c14','cd-hash-c','accepted','00000000-0000-4000-8000-000000ab0c01','organization_open'),
 ('00000000-0000-4000-8000-000000ab0c11','00000000-0000-4000-8000-000000ab0c32','00000000-0000-4000-8000-000000ab0c21','00000000-0000-4000-8000-000000ab0c12','cd-hash-p1','accepted','00000000-0000-4000-8000-000000ab0c01','organization_open'),
 ('00000000-0000-4000-8000-000000ab0c11','00000000-0000-4000-8000-000000ab0c33','00000000-0000-4000-8000-000000ab0c21','00000000-0000-4000-8000-000000ab0c12','cd-hash-p2','accepted','00000000-0000-4000-8000-000000ab0c01','organization_open'),
 ('00000000-0000-4000-8000-000000ab0c11','00000000-0000-4000-8000-000000ab0c34','00000000-0000-4000-8000-000000ab0c21','00000000-0000-4000-8000-000000ab0c12','cd-hash-p3','accepted','00000000-0000-4000-8000-000000ab0c01','organization_open');

-- As propostas nascem na aceitação do convite (rascunho, versão 0).
insert into public.fin_proposals(invite_id, rfq_id, buyer_organization_id, provider_id, provider_organization_id, product)
  select i.id, i.rfq_id, i.buyer_organization_id, i.provider_id, i.provider_organization_id, 'credit' from public.fin_rfq_invites i
   where i.rfq_id in ('00000000-0000-4000-8000-000000ab0c31','00000000-0000-4000-8000-000000ab0c32','00000000-0000-4000-8000-000000ab0c33','00000000-0000-4000-8000-000000ab0c34');

create temporary table cd_ids(k text primary key, v text);
grant all on cd_ids to authenticated;
insert into cd_ids select 'prop_a', p.id::text from public.fin_proposals p where p.provider_id = '00000000-0000-4000-8000-000000ab0c21' and p.rfq_id = '00000000-0000-4000-8000-000000ab0c31';
insert into cd_ids select 'prop_b', p.id::text from public.fin_proposals p where p.provider_id = '00000000-0000-4000-8000-000000ab0c22';
insert into cd_ids select 'prop_c', p.id::text from public.fin_proposals p where p.provider_id = '00000000-0000-4000-8000-000000ab0c23';
insert into cd_ids select 'prop_plain', p.id::text from public.fin_proposals p where p.rfq_id = '00000000-0000-4000-8000-000000ab0c32';
insert into cd_ids select 'prop_active', p.id::text from public.fin_proposals p where p.rfq_id = '00000000-0000-4000-8000-000000ab0c33';
insert into cd_ids select 'prop_cancelled', p.id::text from public.fin_proposals p where p.rfq_id = '00000000-0000-4000-8000-000000ab0c34';
create function pg_temp.cd(k text) returns uuid language sql as $$select v::uuid from cd_ids where cd_ids.k = $1$$;
create function pg_temp.cd_error(q text, expected text) returns void language plpgsql as $$begin
  begin execute q; exception when others then
    if sqlerrm not like '%' || expected || '%' then raise exception 'unexpected error: % (expected %)', sqlerrm, expected; end if;
    return;
  end;
  raise exception 'expected failure: %', q;
end $$;
create function pg_temp.cd_as(u text) returns void language sql as $$select set_config('request.jwt.claim.sub', $1, true)$$;

set role authenticated;

-- A instituição A já tinha proposta própria, com condição que a mesa não negocia (aceite parcial).
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c04');
select public.fin_submit_proposal(pg_temp.cd('prop_a'),
  '{"offered_amount":450000,"interest_rate_month":1.9,"term_months":12,"fees_amount":10,"amortization":"price","min_award_amount":100000}', 'proposta inicial');

-- Rodada: solicitante cria, publica; ambas enviam oferta; coleta encerrada.
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c01');
insert into cd_ids values ('round', public.fin_negotiation_create('00000000-0000-4000-8000-000000ab0c31', 1, now() + interval '30 days',
  array['00000000-0000-4000-8000-000000ab0c21','00000000-0000-4000-8000-000000ab0c22']::uuid[], true, 'cd-create')::text);
select public.fin_negotiation_publish(pg_temp.cd('round'), 1, 'cd-publish');
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c04');
select public.fin_negotiation_submit_offer(pg_temp.cd('round'), '00000000-0000-4000-8000-000000ab0c21',
  '{"offered_amount":500000,"interest_rate_month":1.4,"fees_amount":0,"term_months":24,"amortization":"price"}', 1, null, 'cd-offer-a');
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c05');
select public.fin_negotiation_submit_offer(pg_temp.cd('round'), '00000000-0000-4000-8000-000000ab0c22',
  '{"offered_amount":500000,"interest_rate_month":1.6,"fees_amount":0,"term_months":24,"amortization":"price"}', 1, null, 'cd-offer-b');
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c01');
select public.fin_negotiation_close(pg_temp.cd('round'), null, 'cd-close');

-- ---------------------------------------------------------------------------
-- Preparação: proposta própria da instituição C (fora da mesa) e propostas das RFQs de controle.
-- ---------------------------------------------------------------------------
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c06');
select public.fin_submit_proposal(pg_temp.cd('prop_c'),
  '{"offered_amount":500000,"interest_rate_month":0.9,"term_months":24,"fees_amount":0,"amortization":"price"}', 'fora da mesa');
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c04');
select public.fin_submit_proposal(pg_temp.cd('prop_plain'), '{"offered_amount":300000,"interest_rate_month":1.5,"term_months":12,"fees_amount":0,"amortization":"price","accepts_partial_award":true,"min_award_amount":100000}', 'sem mesa');
select public.fin_submit_proposal(pg_temp.cd('prop_active'), '{"offered_amount":300000,"interest_rate_month":1.5,"term_months":12,"fees_amount":0,"amortization":"price","accepts_partial_award":true,"min_award_amount":100000}', 'mesa ativa');
select public.fin_submit_proposal(pg_temp.cd('prop_cancelled'), '{"offered_amount":300000,"interest_rate_month":1.5,"term_months":12,"fees_amount":0,"amortization":"price","accepts_partial_award":true,"min_award_amount":100000}', 'mesa cancelada');
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c01');
-- RFQ 33: rodada ativa (aberta, sem fechar). RFQ 34: rodada aberta e depois cancelada.
select public.fin_negotiation_create('00000000-0000-4000-8000-000000ab0c33', 1, now() + interval '30 days', array['00000000-0000-4000-8000-000000ab0c21']::uuid[], false, 'cd-create-33');
insert into cd_ids values ('round34', public.fin_negotiation_create('00000000-0000-4000-8000-000000ab0c34', 1, now() + interval '30 days', array['00000000-0000-4000-8000-000000ab0c21']::uuid[], false, 'cd-create-34')::text);
select public.fin_negotiation_publish(pg_temp.cd('round34'), 1, 'cd-publish-34');
select public.fin_negotiation_cancel(pg_temp.cd('round34'), 'desistência da mesa', null, 'cd-cancel-34');
select public.fin_negotiation_publish(r.id, 1, 'cd-publish-33') from public.fin_negotiation_rounds r where r.rfq_id = '00000000-0000-4000-8000-000000ab0c33';

-- ---------------------------------------------------------------------------
-- 1) Rodada fechada e AINDA SEM vínculo: a decisão convencional também é recusada.
-- ---------------------------------------------------------------------------
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c03');
select pg_temp.cd_error(format($q$select public.fin_record_decision_v2('00000000-0000-4000-8000-000000ab0c31', %L, 1, '{}', 'direta sem vínculo')$q$, pg_temp.cd('prop_a')), 'negotiation');
select pg_temp.cd_error(format($q$select public.fin_record_decision('00000000-0000-4000-8000-000000ab0c31', %L, '{}', 'direta v1 sem vínculo')$q$, pg_temp.cd('prop_a')), 'permission denied');

-- Vínculo da mesa.
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c01');
select public.fin_negotiation_link_proposals(pg_temp.cd('round'), null, 'cd-link');

-- ---------------------------------------------------------------------------
-- 2) Rodada vinculada que exige aprovação (política geral NÃO exige): decisão direta sem aprovação.
-- ---------------------------------------------------------------------------
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c03');
do $$ begin
  if exists (select 1 from public.fin_approval_policies where organization_id = '00000000-0000-4000-8000-000000ab0c11' and required_for_decision) then raise exception 'precondition: corporate policy must not require approval'; end if;
  if not (select approval_required from public.fin_negotiation_rounds where id = pg_temp.cd('round')) then raise exception 'precondition: round requires approval'; end if;
end $$;
select pg_temp.cd_error(format($q$select public.fin_record_decision_v2('00000000-0000-4000-8000-000000ab0c31', %L, 2, '{}', 'direta sem aprovação')$q$, pg_temp.cd('prop_a')), 'approval required');
select pg_temp.cd_error(format($q$select public.fin_record_decision('00000000-0000-4000-8000-000000ab0c31', %L, '{}', 'direta v1 sem aprovação')$q$, pg_temp.cd('prop_a')), 'permission denied');

-- ---------------------------------------------------------------------------
-- 3) Proposta incompatível com o vínculo: proposta da instituição C (fora da mesa), mesmo com aprovação própria.
-- ---------------------------------------------------------------------------
do $$ declare v_req uuid; begin
  begin
    perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000ab0c01', true);
    v_req := public.fin_request_approval('00000000-0000-4000-8000-000000ab0c31', pg_temp.cd('prop_c'), array['00000000-0000-4000-8000-000000ab0c02']::uuid[], 'proposta fora da mesa');
    perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000ab0c02', true);
    perform public.fin_act_on_approval_v2(v_req, 'approved', 'ok');
    perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000ab0c03', true);
    perform pg_temp.cd_error(format($q$select public.fin_record_decision_v2('00000000-0000-4000-8000-000000ab0c31', %L, 1, '{}', 'fora da mesa')$q$, pg_temp.cd('prop_c')), 'not part of the negotiation');
    raise exception 'sentinel-rollback';
  exception when others then
    if sqlerrm <> 'sentinel-rollback' then raise; end if;
  end;
end $$;
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c03');
select pg_temp.cd_error(format($q$select public.fin_record_decision('00000000-0000-4000-8000-000000ab0c31', %L, '{}', 'v1 fechado')$q$, pg_temp.cd('prop_a')), 'permission denied');

-- ---------------------------------------------------------------------------
-- 4) Aprovação sobre a proposta negociada; segregação específica da rodada nas chamadas diretas.
-- ---------------------------------------------------------------------------
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c01');
insert into cd_ids values ('request', public.fin_request_approval('00000000-0000-4000-8000-000000ab0c31', pg_temp.cd('prop_a'),
  array['00000000-0000-4000-8000-000000ab0c02']::uuid[], 'Oferta final da rodada')::text);
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c02');
select public.fin_act_on_approval_v2(pg_temp.cd('request'), 'approved', 'dentro da política');
-- Solicitante da rodada e do pedido não decide; quem aprovou não decide.
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c01');
select pg_temp.cd_error(format($q$select public.fin_record_decision_v2('00000000-0000-4000-8000-000000ab0c31', %L, 2, '{}', 'solicitante')$q$, pg_temp.cd('prop_a')), 'segregation of duties');
select pg_temp.cd_error(format($q$select public.fin_record_decision('00000000-0000-4000-8000-000000ab0c31', %L, '{}', 'solicitante v1')$q$, pg_temp.cd('prop_a')), 'permission denied');
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c02');
select pg_temp.cd_error(format($q$select public.fin_record_decision_v2('00000000-0000-4000-8000-000000ab0c31', %L, 2, '{}', 'aprovador')$q$, pg_temp.cd('prop_a')), 'segregation of duties');
select pg_temp.cd_error(format($q$select public.fin_record_decision('00000000-0000-4000-8000-000000ab0c31', %L, '{}', 'aprovador v1')$q$, pg_temp.cd('prop_a')), 'permission denied');
-- Instituição e usuário sem papel não decidem.
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c04');
select pg_temp.cd_error(format($q$select public.fin_record_decision_v2('00000000-0000-4000-8000-000000ab0c31', %L, 2, '{}', 'instituição')$q$, pg_temp.cd('prop_a')), 'forbidden');

-- ---------------------------------------------------------------------------
-- 5) Versão incompatível: nova versão da proposta depois do vínculo derruba a decisão direta e a da mesa.
--    (bloco desfeito por exceção sentinela)
-- ---------------------------------------------------------------------------
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c04');
do $$ begin
  begin
    perform public.fin_submit_proposal(pg_temp.cd('prop_a'),
      '{"offered_amount":500000,"interest_rate_month":1.0,"term_months":24,"fees_amount":0,"amortization":"price"}', 'nova versão fora da mesa');
    perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000ab0c03', true);
    perform pg_temp.cd_error(format($q$select public.fin_record_decision_v2('00000000-0000-4000-8000-000000ab0c31', %L, 3, '{}', 'versão nova')$q$, pg_temp.cd('prop_a')), 'approval required');
    perform pg_temp.cd_error(format($q$select public.fin_negotiation_decide_corporate(%L, '00000000-0000-4000-8000-000000ab0c21', '{}', 'versão nova', null, 'cd-newver')$q$, pg_temp.cd('round')), 'no longer the current proposal');
    raise exception 'sentinel-rollback';
  exception when others then
    if sqlerrm <> 'sentinel-rollback' then raise; end if;
  end;
end $$;

-- ---------------------------------------------------------------------------
-- 6) Decisão direta LEGÍTIMA (mesmas condições da mesa) deixa a rodada coerente, nunca divergente.
--    (bloco desfeito por exceção sentinela)
-- ---------------------------------------------------------------------------
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c03');
do $$ declare v_dec uuid; begin
  begin
    v_dec := public.fin_record_decision_v2('00000000-0000-4000-8000-000000ab0c31', pg_temp.cd('prop_a'), 2, '{}', 'direta legítima');
    if (select state from public.fin_negotiation_rounds where id = pg_temp.cd('round')) <> 'decided' then raise exception 'round must become decided with the rfq (state %)', (select state from public.fin_negotiation_rounds where id = pg_temp.cd('round')); end if;
    if (select status from public.fin_rfqs where id = '00000000-0000-4000-8000-000000ab0c31') <> 'decided' then raise exception 'rfq must be decided'; end if;
    if not exists (select 1 from public.fin_negotiation_events where round_id = pg_temp.cd('round') and type = 'decided') then raise exception 'decided event expected'; end if;
    raise exception 'sentinel-rollback';
  exception when others then
    if sqlerrm <> 'sentinel-rollback' then raise; end if;
  end;
end $$;

-- ---------------------------------------------------------------------------
-- 7) Mesa: decisão corporativa pelo caminho oficial continua funcionando, e depois nada decide de novo.
-- ---------------------------------------------------------------------------
select public.fin_negotiation_decide_corporate(pg_temp.cd('round'), '00000000-0000-4000-8000-000000ab0c21', '{}', 'decisão da mesa', null, 'cd-decide');
do $$ begin
  if (select state from public.fin_negotiation_rounds where id = pg_temp.cd('round')) <> 'decided' then raise exception 'round decided'; end if;
  if (select count(*) from public.fin_negotiation_events where round_id = pg_temp.cd('round') and type = 'decided') <> 1 then raise exception 'exactly one decided event'; end if;
  if (select count(*) from public.fin_decisions where rfq_id = '00000000-0000-4000-8000-000000ab0c31') <> 1 then raise exception 'exactly one decision'; end if;
end $$;
select pg_temp.cd_error(format($q$select public.fin_record_decision_v2('00000000-0000-4000-8000-000000ab0c31', %L, 2, '{}', 'segunda')$q$, pg_temp.cd('prop_a')), 'invalid state');

-- ---------------------------------------------------------------------------
-- 8) Rodada ativa (aberta) na RFQ: a decisão convencional é recusada; RFQ sem mesa e com mesa cancelada seguem.
-- ---------------------------------------------------------------------------
select pg_temp.cd_error(format($q$select public.fin_record_decision_v2('00000000-0000-4000-8000-000000ab0c33', %L, 1, '{}', 'mesa ativa')$q$, pg_temp.cd('prop_active')), 'negotiation');
select pg_temp.cd_error(format($q$select public.fin_record_decision('00000000-0000-4000-8000-000000ab0c33', %L, '{}', 'mesa ativa v1')$q$, pg_temp.cd('prop_active')), 'permission denied');
-- Contratação fracionada (fin_record_split_award) também não contorna a mesa: rodada ativa recusa; mesa cancelada segue.
do $$ begin
  begin
    perform pg_temp.cd_error(format($q$select public.fin_record_split_award('00000000-0000-4000-8000-000000ab0c33', 'cd-split-active-1', %L::jsonb, '{}', 'fracionada com mesa ativa')$q$,
      jsonb_build_array(jsonb_build_object('proposal_id', pg_temp.cd('prop_active'), 'version', 1, 'amount', 300000))::text), 'negotiation');
    perform public.fin_record_split_award('00000000-0000-4000-8000-000000ab0c34', 'cd-split-cancelled-1',
      jsonb_build_array(jsonb_build_object('proposal_id', pg_temp.cd('prop_cancelled'), 'version', 1, 'amount', 300000)), '{}', 'fracionada com mesa cancelada');
    if (select status from public.fin_rfqs where id = '00000000-0000-4000-8000-000000ab0c34') <> 'decided' then raise exception 'split award with cancelled round must still work'; end if;
    raise exception 'sentinel-rollback';
  exception when others then
    if sqlerrm <> 'sentinel-rollback' then raise; end if;
  end;
end $$;
select public.fin_record_decision_v2('00000000-0000-4000-8000-000000ab0c32', pg_temp.cd('prop_plain'), 1, '{}', 'RFQ sem negociação');
select public.fin_record_decision_v2('00000000-0000-4000-8000-000000ab0c34', pg_temp.cd('prop_cancelled'), 1, '{}', 'mesa cancelada');
do $$ begin
  if (select count(*) from public.fin_decisions where rfq_id in ('00000000-0000-4000-8000-000000ab0c32','00000000-0000-4000-8000-000000ab0c34')) <> 2 then raise exception 'plain and cancelled-round RFQs must still decide'; end if;
end $$;

\o
reset role;
rollback;
\echo 'financial-negotiation-decision-bypass: OK'

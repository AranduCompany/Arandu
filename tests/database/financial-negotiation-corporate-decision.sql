-- ARA-40 · Teste adversarial da ponte entre a mesa de negociação e a decisão corporativa.
-- Oferta final → versão da proposta → aprovação corporativa → fin_decisions → RFQ decidida → contrato.
-- Cobre vínculo atômico e imutável, invalidação de aprovação (nova versão da proposta e mudança da RFQ),
-- segregação de funções, idempotência, bloqueio dos comandos legados e isolamento bilateral.
-- Roda numa transação só e termina em rollback.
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

-- As propostas nascem na aceitação do convite (rascunho, versão 0).
insert into public.fin_proposals(invite_id, rfq_id, buyer_organization_id, provider_id, provider_organization_id, product)
  select i.id, i.rfq_id, i.buyer_organization_id, i.provider_id, i.provider_organization_id, 'credit' from public.fin_rfq_invites i
   where i.rfq_id = '00000000-0000-4000-8000-000000ab0c31';

create temporary table cd_ids(k text primary key, v text);
grant all on cd_ids to authenticated;
insert into cd_ids select 'prop_a', p.id::text from public.fin_proposals p where p.provider_id = '00000000-0000-4000-8000-000000ab0c21';
insert into cd_ids select 'prop_b', p.id::text from public.fin_proposals p where p.provider_id = '00000000-0000-4000-8000-000000ab0c22';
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

-- 1) Antes do vínculo, a decisão corporativa não existe.
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c03');
select pg_temp.cd_error(format($q$select public.fin_negotiation_decide_corporate(%L, '00000000-0000-4000-8000-000000ab0c21', '{}', 'sem vínculo', null, 'cd-unlinked')$q$, pg_temp.cd('round')),
  'proposals are not linked');
-- Sem papel de gestor financeiro, o vínculo é recusado (instituição e analista não vinculam).
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c04');
select pg_temp.cd_error(format($q$select public.fin_negotiation_link_proposals(%L, null, 'cd-link-provider')$q$, pg_temp.cd('round')), 'forbidden');

-- 2) Vínculo atômico: uma versão por instituição, termos negociados sobre os anteriores, autoria da instituição.
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c01');
select public.fin_negotiation_link_proposals(pg_temp.cd('round'), null, 'cd-link');
do $$ declare t jsonb; begin
  if (select count(*) from public.fin_negotiation_proposal_links where round_id = pg_temp.cd('round')) <> 2 then raise exception 'two links expected'; end if;
  select terms into t from public.fin_proposal_versions where proposal_id = pg_temp.cd('prop_a') and version = 2;
  if t is null then raise exception 'A must get a new proposal version'; end if;
  if (t->>'interest_rate_month')::numeric <> 1.4 or (t->>'term_months')::int <> 24 or (t->>'offered_amount')::numeric <> 500000 then raise exception 'negotiated terms must be applied: %', t; end if;
  if (t->>'min_award_amount')::numeric <> 100000 then raise exception 'terms outside the negotiation must be kept: %', t; end if;
  if (select submitted_by from public.fin_proposal_versions where proposal_id = pg_temp.cd('prop_a') and version = 2) <> '00000000-0000-4000-8000-000000ab0c04' then raise exception 'authorship must be the institution user'; end if;
  if (select status from public.fin_proposals where id = pg_temp.cd('prop_a')) <> 'revised' then raise exception 'A proposal must be revised'; end if;
  if (select current_version from public.fin_proposals where id = pg_temp.cd('prop_b')) <> 1 or (select status from public.fin_proposals where id = pg_temp.cd('prop_b')) <> 'submitted' then raise exception 'B proposal must start at version 1'; end if;
  if (select status from public.fin_rfqs where id = '00000000-0000-4000-8000-000000ab0c31') <> 'collecting' then raise exception 'rfq must be collecting'; end if;
  if (select state from public.fin_negotiation_rounds where id = pg_temp.cd('round')) <> 'closed' then raise exception 'round stays closed after linking'; end if;
end $$;

-- 3) Repetição do mesmo comando não duplica; outro comando recusa; o vínculo é imutável.
select public.fin_negotiation_link_proposals(pg_temp.cd('round'), null, 'cd-link');
select pg_temp.cd_error(format($q$select public.fin_negotiation_link_proposals(%L, null, 'cd-link-2')$q$, pg_temp.cd('round')), 'proposals already linked');
do $$ begin
  if (select count(*) from public.fin_negotiation_proposal_links where round_id = pg_temp.cd('round')) <> 2 then raise exception 'replay must not add links'; end if;
  if (select count(*) from public.fin_proposal_versions where proposal_id = pg_temp.cd('prop_a')) <> 2 then raise exception 'replay must not add proposal versions'; end if;
end $$;
select pg_temp.cd_error($q$update public.fin_negotiation_proposal_links set offer_version = 9$q$, 'permission denied');

-- 4) Os comandos legados recusam depois do vínculo.
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c02');
select pg_temp.cd_error(format($q$select public.fin_negotiation_record_approval(%L, '00000000-0000-4000-8000-000000ab0c21', '00000000-0000-4000-8000-000000ab0c91', 'approved', null, 'cd-legacy-approve')$q$, pg_temp.cd('round')),
  'round is under corporate approval');
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c03');
select pg_temp.cd_error(format($q$select public.fin_negotiation_decide(%L, '00000000-0000-4000-8000-000000ab0c21', null, null, 'cd-legacy-decide')$q$, pg_temp.cd('round')),
  'round is under corporate approval');

-- 5) Sem aprovação corporativa, a rodada que exige aprovação não decide.
select pg_temp.cd_error(format($q$select public.fin_negotiation_decide_corporate(%L, '00000000-0000-4000-8000-000000ab0c21', '{}', 'sem aprovação', null, 'cd-no-approval')$q$, pg_temp.cd('round')),
  'approval required or stale');

-- 6) Aprovação corporativa pelo fluxo existente, sobre a versão negociada da proposta.
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c01');
insert into cd_ids values ('request', public.fin_request_approval('00000000-0000-4000-8000-000000ab0c31', pg_temp.cd('prop_a'),
  array['00000000-0000-4000-8000-000000ab0c02']::uuid[], 'Oferta final da rodada 1')::text);
do $$ begin
  if (select proposal_version from public.fin_approval_requests where id = pg_temp.cd('request')) <> 2 then raise exception 'approval must bind the negotiated proposal version'; end if;
end $$;
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c03');
select pg_temp.cd_error(format($q$select public.fin_negotiation_decide_corporate(%L, '00000000-0000-4000-8000-000000ab0c21', '{}', 'ainda pendente', null, 'cd-pending')$q$, pg_temp.cd('round')),
  'approval required or stale');
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c02');
select public.fin_act_on_approval_v2(pg_temp.cd('request'), 'approved', 'dentro da política');

-- 7) Segregação de funções: solicitante da rodada e do pedido, e quem votou, não decidem.
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c01');
select pg_temp.cd_error(format($q$select public.fin_negotiation_decide_corporate(%L, '00000000-0000-4000-8000-000000ab0c21', '{}', 'solicitante', null, 'cd-requester')$q$, pg_temp.cd('round')),
  'the requester cannot decide');
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c02');
select pg_temp.cd_error(format($q$select public.fin_negotiation_decide_corporate(%L, '00000000-0000-4000-8000-000000ab0c21', '{}', 'aprovador', null, 'cd-approver')$q$, pg_temp.cd('round')),
  'the approver cannot decide');

-- 8) Aprovação ligada à instituição: a aprovação da proposta de A não serve para decidir B.
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c03');
select pg_temp.cd_error(format($q$select public.fin_negotiation_decide_corporate(%L, '00000000-0000-4000-8000-000000ab0c22', '{}', 'outra instituição', null, 'cd-wrong-provider')$q$, pg_temp.cd('round')),
  'approval required or stale');
select pg_temp.cd_error(format($q$select public.fin_negotiation_decide_corporate(%L, '00000000-0000-4000-8000-000000ab0c23', '{}', 'fora da mesa', null, 'cd-not-invited')$q$, pg_temp.cd('round')),
  'must point to an institution with an offer');
select pg_temp.cd_error(format($q$select public.fin_negotiation_decide_corporate(%L, '00000000-0000-4000-8000-000000ab0c21', '{}', 'versão antiga da rodada', 0, 'cd-stale-round')$q$, pg_temp.cd('round')),
  'round version changed');

-- 9) Invalidação: nova versão da proposta e mudança da RFQ cancelam a aprovação (cada uma sob savepoint).
savepoint before_revision;
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c04');
select public.fin_submit_proposal(pg_temp.cd('prop_a'),
  '{"offered_amount":500000,"interest_rate_month":1.3,"term_months":24,"fees_amount":0,"amortization":"price","min_award_amount":100000}', 'revisão fora da mesa');
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c03');
select pg_temp.cd_error(format($q$select public.fin_negotiation_decide_corporate(%L, '00000000-0000-4000-8000-000000ab0c21', '{}', 'versão mudou', null, 'cd-revised')$q$, pg_temp.cd('round')),
  'negotiated offer is no longer the current proposal');
do $$ declare s jsonb; begin
  s := public.fin_negotiation_decision_state(pg_temp.cd('round'));
  if (s->'providers'->0->>'proposal_current')::boolean is not false then raise exception 'state must flag the link as no longer current: %', s; end if;
end $$;
rollback to savepoint before_revision;

savepoint before_rfq_change;
reset role;
update public.fin_rfqs set updated_at = now() + interval '1 second' where id = '00000000-0000-4000-8000-000000ab0c31';
set role authenticated;
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c03');
select pg_temp.cd_error(format($q$select public.fin_negotiation_decide_corporate(%L, '00000000-0000-4000-8000-000000ab0c21', '{}', 'rfq mudou', null, 'cd-rfq-changed')$q$, pg_temp.cd('round')),
  'approval required or stale');
rollback to savepoint before_rfq_change;

-- 10) Decisão válida: aprovação conferida, fin_decisions gravada, RFQ decidida, rodada decidida.
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c03');
insert into cd_ids values ('decision', public.fin_negotiation_decide_corporate(pg_temp.cd('round'), '00000000-0000-4000-8000-000000ab0c21',
  '{"weights":{"cost":1}}', 'Menor custo total entre as ofertas finais', null, 'cd-decide')::text);
do $$ declare d public.fin_decisions%rowtype; begin
  select * into d from public.fin_decisions where id = pg_temp.cd('decision');
  if d.rfq_id <> '00000000-0000-4000-8000-000000ab0c31' or d.proposal_id <> pg_temp.cd('prop_a') then raise exception 'decision must point to the negotiated proposal of A'; end if;
  if d.criteria->'negotiation'->>'round_id' <> pg_temp.cd('round')::text or (d.criteria->'negotiation'->>'offer_version')::int <> 1 then raise exception 'decision must carry the negotiation origin: %', d.criteria; end if;
  if (d.snapshot->>'decided_version')::int <> 2 then raise exception 'decision snapshot must hold the negotiated version: %', d.snapshot; end if;
  if (select status from public.fin_rfqs where id = d.rfq_id) <> 'decided' then raise exception 'rfq must be decided'; end if;
  if (select state from public.fin_negotiation_rounds where id = pg_temp.cd('round')) <> 'decided' then raise exception 'round must be decided'; end if;
  if (select decision->>'via' from public.fin_negotiation_rounds where id = pg_temp.cd('round')) <> 'corporate' then raise exception 'round decision must be corporate'; end if;
  if (select count(*) from public.fin_negotiation_events where round_id = pg_temp.cd('round') and type = 'decided') <> 1 then raise exception 'decision must be recorded once'; end if;
  if (select count(*) from public.fin_decisions where rfq_id = d.rfq_id) <> 1 then raise exception 'one decision per rfq'; end if;
end $$;

-- 11) Repetição devolve a mesma decisão; reuso do comando com outra instituição é recusado.
do $$ begin
  if public.fin_negotiation_decide_corporate(pg_temp.cd('round'), '00000000-0000-4000-8000-000000ab0c21', '{"weights":{"cost":1}}', 'Menor custo total entre as ofertas finais', null, 'cd-decide') <> pg_temp.cd('decision') then
    raise exception 'replay must return the same decision';
  end if;
  if (select count(*) from public.fin_decisions where rfq_id = '00000000-0000-4000-8000-000000ab0c31') <> 1 then raise exception 'replay must not add decisions'; end if;
end $$;
select pg_temp.cd_error(format($q$select public.fin_negotiation_decide_corporate(%L, '00000000-0000-4000-8000-000000ab0c22', '{"weights":{"cost":1}}', 'Menor custo total entre as ofertas finais', null, 'cd-decide')$q$, pg_temp.cd('round')),
  'command id reused with different content');
select pg_temp.cd_error(format($q$select public.fin_negotiation_decide_corporate(%L, '00000000-0000-4000-8000-000000ab0c22', '{}', 'tarde', null, 'cd-late')$q$, pg_temp.cd('round')),
  'only a closed round can be decided');

-- 12) Leitura da empresa: vínculo, aprovação e decisão.
do $$ declare s jsonb; begin
  s := public.fin_negotiation_decision_state(pg_temp.cd('round'));
  if (s->>'visible')::boolean is not true or (s->>'linked')::boolean is not true then raise exception 'state must be linked: %', s; end if;
  if s->'decision'->>'decision_id' <> pg_temp.cd('decision')::text then raise exception 'state must expose the decision: %', s; end if;
  if (s->'providers'->0->'approval'->>'status') <> 'approved' then raise exception 'state must expose the approval status: %', s; end if;
end $$;

-- 13) Contrato a partir da decisão negociada (origem verificável: decisão → proposta → vínculo da rodada).
select public.fin_register_contract(pg_temp.cd('decision'), current_date, (current_date + interval '24 months')::date);
do $$ begin
  if (select count(*) from public.fin_contracts where decision_id = pg_temp.cd('decision')) <> 1 then raise exception 'one contract per decision'; end if;
end $$;

-- 14) Isolamento bilateral: a instituição não decidida e a decidida não leem dados internos da empresa.
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c05');
do $$ declare v jsonb; begin
  v := public.fin_negotiation_decision_state(pg_temp.cd('round'));
  if (v->>'visible')::boolean is not false then raise exception 'institution must not read the corporate state: %', v; end if;
  v := public.fin_negotiation_read(pg_temp.cd('round'), '00000000-0000-4000-8000-000000ab0c22');
  if jsonb_typeof(v->'your_decision') = 'object' then raise exception 'loser must not see the decision: %', v; end if;
  if v::text like '%' || pg_temp.cd('decision')::text || '%' or v::text like '%' || pg_temp.cd('request')::text || '%' then raise exception 'internal ids leaked to the institution: %', v; end if;
  if exists (select 1 from jsonb_array_elements(v->'history') h where h->>'type' = 'proposals_linked') then raise exception 'linking must be hidden from institutions'; end if;
end $$;
select pg_temp.cd_as('00000000-0000-4000-8000-000000ab0c04');
do $$ declare v jsonb; begin
  v := public.fin_negotiation_read(pg_temp.cd('round'), '00000000-0000-4000-8000-000000ab0c21');
  if v->'your_decision'->>'via' <> 'corporate' or (v->'your_decision'->>'offer_version')::int <> 1 then raise exception 'winner must see its own decision: %', v; end if;
  if v::text like '%' || pg_temp.cd('decision')::text || '%' or v::text like '%' || pg_temp.cd('request')::text || '%' then raise exception 'internal ids leaked to the winner: %', v; end if;
end $$;

\o
rollback;

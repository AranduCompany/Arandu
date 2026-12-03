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
 ('00000000-0000-4000-8000-000000ab0007','nr-provider-c@example.invalid',now());

insert into public.fin_organizations(id,legal_name,kind,created_by) values
 ('00000000-0000-4000-8000-000000ab0101','Negotiation buyer','BUYER','00000000-0000-4000-8000-000000ab0001'),
 ('00000000-0000-4000-8000-000000ab0102','Negotiation bank A','PROVIDER','00000000-0000-4000-8000-000000ab0004'),
 ('00000000-0000-4000-8000-000000ab0103','Negotiation bank B','PROVIDER','00000000-0000-4000-8000-000000ab0005'),
 ('00000000-0000-4000-8000-000000ab0104','Negotiation bank C (not invited)','PROVIDER','00000000-0000-4000-8000-000000ab0007');

insert into public.fin_members(organization_id,user_id,role) values
 ('00000000-0000-4000-8000-000000ab0101','00000000-0000-4000-8000-000000ab0001','admin'),
 ('00000000-0000-4000-8000-000000ab0101','00000000-0000-4000-8000-000000ab0002','finance_manager'),
 ('00000000-0000-4000-8000-000000ab0101','00000000-0000-4000-8000-000000ab0003','analyst'),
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

-- ARA-39 · Listagem de rodadas: empresa, instituição convidada, não convidada e IDOR.
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0002',true);
insert into nr_ids values ('round', public.fin_negotiation_create('00000000-0000-4000-8000-000000ab0301', 1, now() + interval '30 days',
  array['00000000-0000-4000-8000-000000ab0201','00000000-0000-4000-8000-000000ab0202']::uuid[], true, 'list-cmd-create-1')::text);

-- Rascunho: a empresa lista; instituição convidada não vê nada antes da publicação.
do $$ begin
  if jsonb_array_length(public.fin_negotiation_list('00000000-0000-4000-8000-000000ab0301', null)) <> 1 then raise exception 'company must list the draft round'; end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0004',true);
do $$ begin
  if jsonb_array_length(public.fin_negotiation_list('00000000-0000-4000-8000-000000ab0301', '00000000-0000-4000-8000-000000ab0201')) <> 0 then raise exception 'draft round must not be listed to an institution'; end if;
end $$;

-- Publicada: convidada A lista a própria visão, sem dados da empresa nem de terceiros.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0002',true);
select public.fin_negotiation_publish(pg_temp.nr('round'), null, 'list-cmd-publish-1');
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0004',true);
do $$ declare v jsonb; begin
  if jsonb_array_length(public.fin_negotiation_list('00000000-0000-4000-8000-000000ab0301', '00000000-0000-4000-8000-000000ab0201')) <> 1 then raise exception 'invited institution must list the published round'; end if;
  v := public.fin_negotiation_list('00000000-0000-4000-8000-000000ab0301', '00000000-0000-4000-8000-000000ab0201')->0;
  if v ? 'offers' or v ? 'approvals' or v ? 'institutions' or v ? 'counters' then raise exception 'institution view leaks company data: %', v; end if;
  if v->>'visible' <> 'true' then raise exception 'listed row must be visible'; end if;
end $$;

-- Sem provider_id informado, a instituição convidada A recebe a própria visão (resolvida no servidor).
do $$ begin
  if jsonb_array_length(public.fin_negotiation_list('00000000-0000-4000-8000-000000ab0301', null)) <> 1 then raise exception 'invited institution must list its round without passing provider id'; end if;
  if (public.fin_negotiation_list('00000000-0000-4000-8000-000000ab0301', null)->0) ? 'offers' then raise exception 'provider-resolved list leaks offers'; end if;
  if (public.fin_negotiation_list('00000000-0000-4000-8000-000000ab0301', null)->0->>'provider_id') <> '00000000-0000-4000-8000-000000ab0201' then raise exception 'provider row must carry its own provider id only'; end if;
end $$;

-- IDOR: convidada A não obtém a rodada passando o id da instituição B; sem papel, nada.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0004',true);
do $$ begin
  if jsonb_array_length(public.fin_negotiation_list('00000000-0000-4000-8000-000000ab0301', '00000000-0000-4000-8000-000000ab0202')) <> 0 then raise exception 'institution A must not list through institution B id'; end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0007',true);
do $$ begin
  if jsonb_array_length(public.fin_negotiation_list('00000000-0000-4000-8000-000000ab0301', '00000000-0000-4000-8000-000000ab0203')) <> 0 then raise exception 'uninvited institution must not list the round'; end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000ab0006',true);
do $$ begin
  if jsonb_array_length(public.fin_negotiation_list('00000000-0000-4000-8000-000000ab0301', null)) <> 0 then raise exception 'outsider must not list the round'; end if;
end $$;

\o
rollback;

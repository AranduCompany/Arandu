-- Pagamentos realizados por operação (ARA-52): registro append-only de principal, juros, correção,
-- tarifas e encargos efetivamente pagos. Tudo dentro de uma transação revertida. Cobre: superfície
-- (cliente só lê), papéis, isolamento entre grupos, moeda da operação, componente ausente ≠ zero,
-- idempotência e conflito, tarifa sem dupla contagem, reversão única, verificação com segregação de
-- funções, imutabilidade e exportação de governança.
begin;

create function pg_temp.as_user(p uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub', p::text, true) $$;

do $$
declare
  admin uuid := gen_random_uuid(); fm uuid := gen_random_uuid(); analyst uuid := gen_random_uuid(); viewer uuid := gen_random_uuid();
  other uuid := gen_random_uuid(); org uuid := gen_random_uuid(); entity uuid := gen_random_uuid(); provider uuid := gen_random_uuid();
  contract uuid := gen_random_uuid(); facility uuid := gen_random_uuid();
  org_b uuid := gen_random_uuid(); entity_b uuid := gen_random_uuid(); provider_b uuid := gen_random_uuid();
  contract_b uuid := gen_random_uuid(); facility_b uuid := gen_random_uuid();
  p1 uuid; p2 uuid; p3 uuid; rv uuid; rv2 uuid; obs uuid; n int; cnt int;
  base jsonb := '{"competence":"2026-01-01","paid_on":"2026-01-10","currency":"BRL","principal_amount":1000.00,"interest_amount":250.50,"source_type":"bank_statement","source_reference":"extrato-0126","evidence_reference":"doc-001"}';
begin
  -- 0. Superfície: o cliente lê; escreve só por RPC.
  if has_table_privilege('authenticated', 'public.fin_facility_payments', 'INSERT')
     or has_table_privilege('authenticated', 'public.fin_facility_payments', 'UPDATE')
     or has_table_privilege('authenticated', 'public.fin_facility_payments', 'DELETE')
     or has_table_privilege('anon', 'public.fin_facility_payments', 'SELECT')
     or not has_table_privilege('authenticated', 'public.fin_facility_payments', 'SELECT')
     or has_function_privilege('anon', 'public.fin_record_facility_payment(uuid,jsonb)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.fin_record_facility_payment(uuid,jsonb)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.fin_facility_payment_guard()', 'EXECUTE')
     or not (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.fin_facility_payments'::regclass)
  then raise exception 'payments surface exposed'; end if;

  insert into auth.users(id, email) values (admin, admin || '@example.invalid'), (fm, fm || '@example.invalid'), (analyst, analyst || '@example.invalid'),
    (viewer, viewer || '@example.invalid'), (other, other || '@example.invalid');
  insert into public.fin_organizations(id, legal_name, kind, created_by) values (org, 'Pagamentos teste', 'BUYER', admin), (org_b, 'Outro grupo', 'BUYER', other);
  insert into public.fin_legal_entities(id, organization_id, legal_name, created_by) values (entity, org, 'Unidade', admin), (entity_b, org_b, 'Unidade B', other);
  insert into public.fin_members(organization_id, user_id, role) values (org, admin, 'admin'), (org, fm, 'finance_manager'), (org, analyst, 'analyst'),
    (org, viewer, 'viewer'), (org_b, other, 'admin');
  insert into public.fin_providers(id, organization_id, name, kind, created_by) values (provider, org, 'Banco', 'bank', admin), (provider_b, org_b, 'Banco B', 'bank', other);
  insert into public.fin_contracts(id, organization_id, provider_id, product, starts_on, ends_on, owner_id, origin, legal_entity_id)
    values (contract, org, provider, 'credit', '2026-01-01', '2027-01-01', admin, 'imported', entity),
           (contract_b, org_b, provider_b, 'credit', '2026-01-01', '2027-01-01', other, 'imported', entity_b);
  insert into public.fin_facilities(id, organization_id, provider_id, kind, name, created_by, legal_entity_id, contract_id, indexer, starts_on, maturity_on, principal_amount)
    values (facility, org, provider, 'term_loan', 'Giro', admin, entity, contract, 'cdi', '2026-01-01', '2027-01-01', 100000),
           (facility_b, org_b, provider_b, 'term_loan', 'Giro B', other, entity_b, contract_b, 'cdi', '2026-01-01', '2027-01-01', 100000);

  -- 1. Papéis: leitor e outro grupo não gravam; analista grava.
  perform pg_temp.as_user(viewer);
  begin perform public.fin_record_facility_payment(facility, base); raise exception 'viewer recorded';
  exception when raise_exception then if sqlerrm <> 'forbidden' then raise; end if; end;
  perform pg_temp.as_user(other);
  begin perform public.fin_record_facility_payment(facility, base); raise exception 'cross-tenant recorded';
  exception when raise_exception then if sqlerrm <> 'forbidden' then raise; end if; end;
  perform set_config('request.jwt.claim.sub', '', true);
  begin perform public.fin_record_facility_payment(facility, base); raise exception 'anonymous recorded';
  exception when raise_exception then if sqlerrm <> 'forbidden' then raise; end if; end;

  perform pg_temp.as_user(analyst);
  p1 := public.fin_record_facility_payment(facility, base);
  if p1 is null then raise exception 'payment not recorded'; end if;

  -- 2. Idempotência e conflito.
  if public.fin_record_facility_payment(facility, base) <> p1 then raise exception 'not idempotent'; end if;
  select count(*) into n from public.fin_facility_payments where facility_id = facility;
  if n <> 1 then raise exception 'duplicate payment row'; end if;
  begin perform public.fin_record_facility_payment(facility, base || '{"interest_amount":999.00}'); raise exception 'conflict accepted';
  exception when raise_exception then if sqlerrm <> 'payment conflict' then raise; end if; end;

  -- 3. Validação: moeda, futuro, componente ausente (≠ zero), negativo, chave desconhecida, fonte.
  begin perform public.fin_record_facility_payment(facility, base || '{"currency":"USD","source_reference":"x-usd"}'); raise exception 'wrong currency';
  exception when raise_exception then if sqlerrm <> 'invalid payment' then raise; end if; end;
  begin perform public.fin_record_facility_payment(facility, base || '{"paid_on":"2999-01-10","source_reference":"x-fut"}'); raise exception 'future payment';
  exception when raise_exception then if sqlerrm <> 'invalid payment' then raise; end if; end;
  begin perform public.fin_record_facility_payment(facility, '{"competence":"2026-02-01","paid_on":"2026-02-10","currency":"BRL","source_type":"manual","source_reference":"sem-valor","evidence_reference":"doc-002"}'); raise exception 'no component';
  exception when raise_exception then if sqlerrm <> 'invalid payment' then raise; end if; end;
  begin perform public.fin_record_facility_payment(facility, base || '{"principal_amount":-1,"source_reference":"x-neg"}'); raise exception 'negative';
  exception when raise_exception then if sqlerrm <> 'invalid payment' then raise; end if; end;
  begin perform public.fin_record_facility_payment(facility, base || '{"organization_id":"00000000-0000-0000-0000-000000000000","source_reference":"x-key"}'); raise exception 'unknown key';
  exception when raise_exception then if sqlerrm <> 'invalid payment' then raise; end if; end;
  begin perform public.fin_record_facility_payment(facility, base || '{"source_type":"guess","source_reference":"x-src"}'); raise exception 'bad source';
  exception when raise_exception then if sqlerrm <> 'invalid payment' then raise; end if; end;
  begin perform public.fin_record_facility_payment(facility, base || '{"competence":"2026-01-15","source_reference":"x-day"}'); raise exception 'competence not first of month';
  exception when raise_exception then if sqlerrm <> 'invalid payment' then raise; end if; end;

  -- 4. Componente não informado fica nulo (nunca zero); zero informado é zero.
  p2 := public.fin_record_facility_payment(facility, '{"competence":"2026-02-01","paid_on":"2026-02-10","currency":"BRL","principal_amount":1000,"monetary_correction_amount":0,"source_type":"manual","source_reference":"lanc-0226","evidence_reference":"doc-003"}');
  if (select interest_amount from public.fin_facility_payments where id = p2) is not null then raise exception 'absent interest became value'; end if;
  if (select monetary_correction_amount from public.fin_facility_payments where id = p2) is distinct from 0 then raise exception 'informed zero lost'; end if;

  -- 5. Tarifa: ou vem como observação de tarifa ou como valor pago, nunca os dois.
  insert into public.fin_fee_observations(organization_id, contract_id, legal_entity_id, provider_id, service, charging_unit, currency, period_start, period_end, observed_amount,
      source_type, source_reference, evidence_reference, owner_id, dedupe_key)
    values (org, contract, entity, provider, 'Estruturação', 'one_off', 'BRL', '2026-01-01', '2026-01-31', 500, 'manual', 'tarifa-0126', 'doc-004', admin, 'pay-test-fee');
  select id into obs from public.fin_fee_observations where organization_id = org limit 1;
  if obs is not null then
    begin perform public.fin_record_facility_payment(facility, base || jsonb_build_object('source_reference','x-fee','fees_amount',500,'fee_observation_id',obs)); raise exception 'fee counted twice';
    exception when raise_exception then if sqlerrm <> 'invalid payment' then raise; end if; end;
    p3 := public.fin_record_facility_payment(facility, '{"competence":"2026-03-01","paid_on":"2026-03-10","currency":"BRL","source_type":"manual","source_reference":"tarifa-0326","evidence_reference":"doc-005"}'::jsonb
      || jsonb_build_object('fee_observation_id', obs, 'principal_amount', 10));
  end if;

  -- 6. Isolamento de leitura.
  set local role authenticated;
  perform pg_temp.as_user(other);
  select count(*) into cnt from public.fin_facility_payments;
  if cnt <> 0 then raise exception 'cross-tenant read: %', cnt; end if;
  perform pg_temp.as_user(viewer);
  select count(*) into cnt from public.fin_facility_payments;
  if cnt < 2 then raise exception 'member cannot read'; end if;
  reset role;

  -- 7. Cliente não escreve direto.
  set local role authenticated;
  begin insert into public.fin_facility_payments(organization_id, facility_id, competence, paid_on, currency, principal_amount, source_type, source_reference, evidence_reference, recorded_by, dedupe_key)
      values (org, facility, '2026-04-01', '2026-04-10', 'BRL', 1, 'manual', 'direto', 'direto', viewer, 'x'); raise exception 'direct insert';
  exception when insufficient_privilege then null; end;
  reset role;

  -- 8. Imutabilidade (mesmo para o dono do banco): valores e exclusão.
  begin update public.fin_facility_payments set principal_amount = 1 where id = p1; raise exception 'amount edited';
  exception when raise_exception then if sqlerrm <> 'immutable record' then raise; end if; end;
  begin delete from public.fin_facility_payments where id = p1; raise exception 'payment deleted';
  exception when raise_exception then if sqlerrm <> 'immutable record' then raise; end if; end;

  -- 9. Verificação: segregação de funções, uma vez, motivo obrigatório.
  perform pg_temp.as_user(analyst);
  begin perform public.fin_verify_facility_payment(p1, '{"status":"verified","reason":"conferido no extrato"}'); raise exception 'analyst verified';
  exception when raise_exception then if sqlerrm <> 'forbidden' then raise; end if; end;
  perform pg_temp.as_user(fm);
  begin perform public.fin_verify_facility_payment(p1, '{"status":"verified","reason":""}'); raise exception 'no reason';
  exception when raise_exception then if sqlerrm <> 'invalid payment verification' then raise; end if; end;
  perform public.fin_verify_facility_payment(p1, '{"status":"verified","reason":"conferido no extrato"}');
  if (select verification_status from public.fin_facility_payments where id = p1) <> 'verified' then raise exception 'not verified'; end if;
  begin perform public.fin_verify_facility_payment(p1, '{"status":"rejected","reason":"mudei de ideia"}'); raise exception 'verified twice';
  exception when raise_exception then if sqlerrm <> 'payment already verified' then raise; end if; end;
  -- quem registrou não verifica o próprio lançamento
  p3 := public.fin_record_facility_payment(facility, '{"competence":"2026-05-01","paid_on":"2026-05-10","currency":"BRL","principal_amount":5,"source_type":"manual","source_reference":"fm-0526","evidence_reference":"doc-006"}');
  begin perform public.fin_verify_facility_payment(p3, '{"status":"verified","reason":"auto verificação"}'); raise exception 'self verified';
  exception when raise_exception then if sqlerrm <> 'segregation of duties' then raise; end if; end;

  -- 10. Reversão: uma por pagamento, idempotente, só gestor; o original permanece.
  perform pg_temp.as_user(analyst);
  begin perform public.fin_reverse_facility_payment(p1, 'lançamento duplicado'); raise exception 'analyst reversed';
  exception when raise_exception then if sqlerrm <> 'forbidden' then raise; end if; end;
  perform pg_temp.as_user(fm);
  begin perform public.fin_reverse_facility_payment(p1, 'x'); raise exception 'short reason';
  exception when raise_exception then if sqlerrm <> 'invalid payment' then raise; end if; end;
  rv := public.fin_reverse_facility_payment(p1, 'lançamento duplicado');
  rv2 := public.fin_reverse_facility_payment(p1, 'lançamento duplicado');
  if rv is distinct from rv2 then raise exception 'reversal not idempotent'; end if;
  if (select entry_kind from public.fin_facility_payments where id = rv) <> 'reversal'
     or (select principal_amount from public.fin_facility_payments where id = rv) <> 1000 then raise exception 'reversal wrong'; end if;
  begin perform public.fin_reverse_facility_payment(rv, 'reverter reversão'); raise exception 'reversal of reversal';
  exception when raise_exception then if sqlerrm <> 'invalid payment' then raise; end if; end;
  if not exists (select 1 from public.fin_facility_payments where id = p1) then raise exception 'original removed'; end if;

  -- 11. Eventos de auditoria e exportação de governança.
  if (select count(*) from public.fin_events where organization_id = org and event_type in ('facility_payment_recorded','facility_payment_verified','facility_payment_reversed')) < 5 then raise exception 'events missing'; end if;
  if not exists (select 1 from public.fin_governance_export_datasets() where dataset = 'facility_payments' and query like '%fin_facility_payments%') then raise exception 'export missing'; end if;
  if exists (select 1 from public.fin_governance_export_datasets() where dataset = 'facility_payments' and query not like '%organization_id = $1%') then raise exception 'export not scoped'; end if;

  -- 12. Marcador de esquema.
  if (select value from public.fin_settings where key = 'schema_version') <> 'financial-facility-payments-1' then raise exception 'schema marker'; end if;
end $$;

rollback;

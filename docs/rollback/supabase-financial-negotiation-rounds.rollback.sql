-- Rollback de docs/supabase-financial-negotiation-rounds.sql (ARA-36).
-- Remove a persistência da mesa de negociação: rodadas, ofertas, contrapropostas,
-- aprovações, eventos e idempotência. DESTRUTIVO para qualquer rodada já gravada:
-- só execute em banco sem rodada registrada, ou após exportação e revisão do
-- proprietário. Não altera RFQs, propostas, decisões nem aprovações existentes.

begin;

drop function if exists public.fin_negotiation_read(uuid, uuid);
drop function if exists public.fin_negotiation_cancel(uuid, text, integer, text);
drop function if exists public.fin_negotiation_decide(uuid, uuid, uuid, integer, text);
drop function if exists public.fin_negotiation_record_approval(uuid, uuid, uuid, text, integer, text);
drop function if exists public.fin_negotiation_close(uuid, integer, text);
drop function if exists public.fin_negotiation_submit_bafo(uuid, uuid, jsonb, integer, integer, text);
drop function if exists public.fin_negotiation_open_bafo(uuid, integer, text);
drop function if exists public.fin_negotiation_respond_counter(uuid, uuid, text, jsonb, integer, integer, text);
drop function if exists public.fin_negotiation_counter(uuid, uuid, jsonb, integer, text);
drop function if exists public.fin_negotiation_submit_offer(uuid, uuid, jsonb, integer, integer, text);
drop function if exists public.fin_negotiation_publish(uuid, integer, text);
drop function if exists public.fin_negotiation_create(uuid, integer, timestamptz, uuid[], boolean, text);

drop function if exists public.fin_negotiation_load(uuid, integer);
drop function if exists public.fin_negotiation_emit(uuid, text, text, uuid, jsonb, text, text, jsonb);
drop function if exists public.fin_negotiation_remember(text, text, text, jsonb, text);
drop function if exists public.fin_negotiation_replay(text, text, text, jsonb);
drop function if exists public.fin_negotiation_check_rfq(public.fin_negotiation_rounds, boolean);
drop function if exists public.fin_negotiation_provider_org(uuid, uuid);
drop function if exists public.fin_negotiation_counter_status(uuid, text, uuid, integer);
drop function if exists public.fin_negotiation_policy_required(uuid);
drop function if exists public.fin_negotiation_policy_marker(uuid);
drop function if exists public.fin_negotiation_worse_on_bafo(jsonb, jsonb);
drop function if exists public.fin_negotiation_validate_terms(jsonb);

-- Dependente de migration posterior (ponte corporativa, ARA-40): sai antes das tabelas de rodada.
drop table if exists public.fin_negotiation_proposal_links;
drop table if exists public.fin_negotiation_approvals;
drop table if exists public.fin_negotiation_counters;
drop table if exists public.fin_negotiation_offers;
drop table if exists public.fin_negotiation_events;
drop table if exists public.fin_negotiation_commands;
drop table if exists public.fin_negotiation_round_institutions;
drop table if exists public.fin_negotiation_rounds;

drop function if exists public.fin_negotiation_demo_reset();
drop function if exists public.fin_negotiation_round_guard();
drop function if exists public.fin_negotiation_append_only();

update public.fin_settings set value = 'financial-split-award-1', updated_at = now() where key = 'schema_version';

commit;

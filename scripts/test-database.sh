#!/usr/bin/env bash
set -euo pipefail

base_url="${ARANDU_DATABASE_TEST_URL:-postgresql://postgres:postgres@localhost:5432/postgres}"
root_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
clean_db="arandu_clean_test"
upgrade_db="arandu_upgrade_test"
fresh_db="arandu_fresh_test"

psql "$base_url" -v ON_ERROR_STOP=1 -c "drop database if exists ${clean_db};"
psql "$base_url" -v ON_ERROR_STOP=1 -c "drop database if exists ${upgrade_db};"
psql "$base_url" -v ON_ERROR_STOP=1 -c "drop database if exists ${fresh_db};"
psql "$base_url" -v ON_ERROR_STOP=1 -c "create database ${clean_db};"
psql "$base_url" -v ON_ERROR_STOP=1 -c "create database ${upgrade_db};"
psql "$base_url" -v ON_ERROR_STOP=1 -c "create database ${fresh_db};"

database_url() {
  local name="$1"
  printf '%s/%s' "${base_url%/*}" "$name"
}

# Os bancos clean/upgrade/fresh são independentes: cada passo "para todo banco"
# roda um processo por banco, em paralelo, preservando a ordem das migrations
# dentro de cada banco e com barreira entre passos. A saída de cada banco é
# impressa inteira, em ordem; qualquer falha reprova o passo (fail-closed).
for_each_db() {
  local step="$1"; shift
  local pids=() logs=() db log status=0 index
  for db in "$@"; do
    log="$(mktemp)"
    ( set -euo pipefail; current_db="$db"; "$step" ) >"$log" 2>&1 &
    pids+=("$!"); logs+=("$log")
  done
  for index in "${!pids[@]}"; do
    if ! wait "${pids[$index]}"; then status=1; echo "falha em ${step} (banco ${index})" >&2; fi
    cat "${logs[$index]}"; rm -f "${logs[$index]}"
  done
  return "$status"
}

# Canário RLS: a mesma verificação por pessoa, dividida em fatias executadas em
# paralelo (um processo por fatia; cada fatia cobre um subconjunto disjunto de
# pessoas e roda todos os seus checkpoints). Fail-closed: qualquer fatia com falha
# reprova o passo. ARANDU_CANARY_SHARDS=1 desliga o fatiamento (referência).
canary_shards="${ARANDU_CANARY_SHARDS:-4}"

apply_canary_sharded() {
  local database="$1"
  local file="$2"
  local index status=0 started finished
  local pids=() logs=()
  started="$(date +%s%3N)"
  for ((index = 0; index < canary_shards; index++)); do
    logs+=("$(mktemp)")
    ( psql "$(database_url "$database")" -X -v ON_ERROR_STOP=1 \
        -c "select set_config('canary.shard_count','${canary_shards}',false), set_config('canary.shard_index','${index}',false)" \
        -f "$root_dir/$file" ) >"${logs[$index]}" 2>&1 &
    pids+=("$!")
  done
  for index in "${!pids[@]}"; do
    if ! wait "${pids[$index]}"; then status=1; echo "falha no canário RLS (banco ${database}, fatia ${index}/${canary_shards})" >&2; fi
    cat "${logs[$index]}"; rm -f "${logs[$index]}"
  done
  finished="$(date +%s%3N)"
  echo "CANARY_TIMING banco=${database} fatias=${canary_shards} parede_ms=$((finished - started)) status=${status}"
  return "$status"
}

apply_file() {
  local database="$1"
  local file="$2"
  if [[ "$file" == "ops/sql/pilot-isolation-canary.sql" && "$canary_shards" -gt 1 ]]; then
    apply_canary_sharded "$database" "$file"
    return
  fi
  psql "$(database_url "$database")" -v ON_ERROR_STOP=1 -f "$root_dir/$file"
}

# Migrations posteriores à aposentadoria da arte (o guarda de marker dela é
# imutável e só aceita o estado anterior): aplicadas depois dela, duas vezes.
after_decommission() {
  # Apply operational projections and the Financial Lab in their own steps
  # so the historical rollback checks see the objects for their schema marker.
  node -e "const m=require('./docs/supabase-migrations.json'); const i=m.cleanInstall.indexOf('docs/supabase-financial-legacy-art-decommission.sql'); for (const f of m.cleanInstall.slice(i+1).filter(f=>!['docs/supabase-financial-operating-context.sql','docs/supabase-financial-lab-scenarios.sql','docs/supabase-financial-split-award-approval.sql','docs/supabase-financial-facility-payments.sql','docs/supabase-financial-sgs-ipca.sql','docs/supabase-financial-economic-investigations.sql','docs/supabase-financial-economic-investigation-origins.sql','docs/supabase-financial-divergence-missions.sql','docs/supabase-financial-mission-followups.sql','docs/supabase-financial-economic-notifications.sql'].includes(f))) console.log(f)"
}

apply_file "$clean_db" "tests/database/bootstrap.sql"
# Os testes históricos abaixo exercitam o schema antes da aposentadoria da
# vertical de arte; a aposentadoria é aplicada e verificada no fim deste banco.
while IFS= read -r file; do
  apply_file "$clean_db" "$file"
done < <(node -e "const m=require('./docs/supabase-migrations.json'); const i=m.cleanInstall.indexOf('docs/supabase-financial-legacy-art-decommission.sql'); for (const f of m.cleanInstall.slice(0,i)) console.log(f)")
# Dado fictício de arte: a aposentadoria no fim deste banco passa pelo caminho
# "há dado a aposentar" (com reconhecimento de export).
apply_file "$clean_db" "tests/database/legacy-art-fixture.sql"
apply_file "$clean_db" "tests/database/financial-procurement.sql"
apply_file "$clean_db" "tests/database/financial-procurement-hardening.sql"
apply_file "$clean_db" "tests/database/financial-pilot.sql"
apply_file "$clean_db" "tests/database/financial-enterprise-approvals.sql"
apply_file "$clean_db" "tests/database/financial-enterprise-drafts.sql"
apply_file "$clean_db" "tests/database/financial-collaboration.sql"
apply_file "$clean_db" "tests/database/financial-operational-search.sql"
apply_file "$clean_db" "tests/database/financial-renewals.sql"
apply_file "$clean_db" "tests/database/financial-rfq-editor.sql"
apply_file "$clean_db" "tests/database/financial-rfq-revisions.sql"
apply_file "$clean_db" "tests/database/financial-delivery.sql"
apply_file "$clean_db" "tests/database/financial-pilot-grade.sql"
apply_file "$clean_db" "tests/database/financial-pilot-operations.sql"
apply_file "$clean_db" "tests/database/financial-final-hardening.sql"
apply_file "$clean_db" "tests/database/financial-surface-hardening.sql"
apply_file "$clean_db" "tests/database/financial-approval-handoff.sql"
apply_file "$clean_db" "tests/database/financial-passport.sql"
apply_file "$clean_db" "tests/database/financial-multi-entity.sql"
apply_file "$clean_db" "tests/database/financial-contracts-v2.sql"
apply_file "$clean_db" "tests/database/financial-relationships-portfolio.sql"
# Reaplicação da migration financeira sobre a base já povoada: a rodada precisa
# ser idempotente antes de o rollback ser exercitado.
apply_file "$clean_db" "docs/supabase-financial-procurement.sql"
apply_file "$clean_db" "docs/supabase-financial-procurement-hardening.sql"
apply_file "$clean_db" "docs/supabase-financial-pilot.sql"
apply_file "$clean_db" "docs/supabase-financial-enterprise-approvals.sql"
apply_file "$clean_db" "docs/supabase-financial-enterprise-drafts.sql"
apply_file "$clean_db" "docs/supabase-financial-collaboration.sql"
apply_file "$clean_db" "docs/supabase-financial-operational-search.sql"
apply_file "$clean_db" "docs/supabase-financial-renewals.sql"
apply_file "$clean_db" "docs/supabase-financial-rfq-editor.sql"
apply_file "$clean_db" "docs/supabase-financial-rfq-revisions.sql"
apply_file "$clean_db" "docs/supabase-financial-delivery.sql"
apply_file "$clean_db" "docs/supabase-financial-pilot-grade.sql"
apply_file "$clean_db" "docs/supabase-financial-pilot-operations.sql"
apply_file "$clean_db" "docs/supabase-financial-final-hardening.sql"
apply_file "$clean_db" "docs/supabase-financial-pilot-surface-hardening.sql"
apply_file "$clean_db" "docs/supabase-financial-approval-handoff.sql"
apply_file "$clean_db" "docs/supabase-financial-passport.sql"
apply_file "$clean_db" "docs/supabase-financial-multi-entity.sql"
apply_file "$clean_db" "docs/supabase-financial-contracts-v2.sql"
apply_file "$clean_db" "docs/supabase-financial-relationships-portfolio.sql"
apply_file "$clean_db" "docs/supabase-financial-passport-entities.sql"
apply_file "$clean_db" "tests/database/financial-passport-entities.sql"
apply_file "$clean_db" "docs/supabase-financial-graph.sql"
apply_file "$clean_db" "docs/supabase-financial-graph.sql"
apply_file "$clean_db" "tests/database/financial-graph.sql"
apply_file "$clean_db" "docs/supabase-financial-policy-engine.sql"
apply_file "$clean_db" "docs/supabase-financial-policy-engine.sql"
apply_file "$clean_db" "tests/database/financial-policy-engine.sql"
apply_file "$clean_db" "docs/supabase-financial-public-api.sql"
apply_file "$clean_db" "docs/supabase-financial-public-api.sql"
apply_file "$clean_db" "tests/database/financial-public-api.sql"
apply_file "$clean_db" "docs/supabase-financial-sso.sql"
apply_file "$clean_db" "docs/supabase-financial-sso.sql"
apply_file "$clean_db" "tests/database/financial-sso.sql"
apply_file "$clean_db" "docs/supabase-financial-operational-resilience.sql"
apply_file "$clean_db" "docs/supabase-financial-operational-resilience.sql"
apply_file "$clean_db" "tests/database/financial-operational-resilience.sql"
apply_file "$clean_db" "docs/supabase-financial-data-governance.sql"
apply_file "$clean_db" "docs/supabase-financial-data-governance.sql"
apply_file "$clean_db" "tests/database/financial-data-governance.sql"
apply_file "$clean_db" "ops/sql/pilot-isolation-canary.sql"
bash "$root_dir/tests/database/governance-concurrency.sh" "$(database_url "$clean_db")"
bash "$root_dir/tests/database/job-lease-concurrency.sh" "$(database_url "$clean_db")"
psql "$(database_url "$clean_db")" -v ON_ERROR_STOP=1 -c "do \$\$ begin if (select count(*) from public.fin_legal_entities) < 3 or (select count(*) from public.fin_member_entity_grants) < 2 or not exists(select 1 from public.fin_rfqs where legal_entity_id is not null) or not exists(select 1 from public.fin_members where entity_scope='entities') then raise exception 'reaplicação do multi-entity perdeu escopo ou entidades'; end if; end \$\$;"
# Aposentadoria da vertical de arte sobre a base povoada pelos testes históricos.
apply_file "$clean_db" "tests/database/legacy-art-decommission-before.sql"
PGOPTIONS="-c arandu.legacy_art_decommission_ack=export-verified:CI-CLEAN" apply_file "$clean_db" "docs/supabase-financial-legacy-art-decommission.sql"
apply_file "$clean_db" "tests/database/legacy-art-decommission.sql"
apply_file "$clean_db" "docs/supabase-financial-legacy-art-decommission.sql"
apply_file "$clean_db" "tests/database/email-outbox.sql"
while IFS= read -r file; do
  apply_file "$clean_db" "$file"
  apply_file "$clean_db" "$file"
done < <(after_decommission)
# Rehearse older migrations only after removing the unused latest receipt layer.
apply_file "$clean_db" "docs/rollback/supabase-financial-crm.rollback.sql"
apply_file "$clean_db" "docs/rollback/supabase-financial-institutional-decline.rollback.sql"
apply_file "$clean_db" "docs/rollback/supabase-financial-negotiation-continuity.rollback.sql"
apply_file "$clean_db" "docs/rollback/supabase-financial-provider-intent-integrity.rollback.sql"
apply_file "$clean_db" "tests/database/financial-p0-closure.sql"
apply_file "$clean_db" "tests/database/financial-value-realization.sql"
apply_file "$clean_db" "tests/database/financial-fee-intelligence.sql"
apply_file "$clean_db" "tests/database/financial-opportunity-engine.sql"
apply_file "$clean_db" "tests/database/financial-document-intelligence.sql"
apply_file "$clean_db" "tests/database/financial-provider-qualification.sql"
apply_file "$clean_db" "tests/database/financial-implementation.sql"
apply_file "$clean_db" "tests/database/financial-covenants.sql"
apply_file "$clean_db" "tests/database/financial-provider-performance.sql"
apply_file "$clean_db" "tests/database/financial-spend-intelligence.sql"
apply_file "$clean_db" "tests/database/financial-opportunity-discriminator.sql"
apply_file "$clean_db" "tests/database/financial-demo-workspaces.sql"
bash "$root_dir/tests/database/demo-quota-concurrency.sh" "$(database_url "$clean_db")"
apply_file "$clean_db" "ops/sql/pilot-isolation-canary.sql"
apply_file "$clean_db" "ops/sql/post-migration-probes.sql"
# O probe de catálogo precisa recusar cada regressão (numa transação desfeita).
probe_rejects() {
  local setup="$1" expected="$2" rejection
  if rejection="$(psql "$(database_url "$clean_db")" -X -v ON_ERROR_STOP=1 -c "begin; ${setup}" -f "$root_dir/ops/sql/post-migration-probes.sql" 2>&1)"; then
    echo "post-migration-probes aceitou: ${expected}" >&2; exit 1
  fi
  [[ "$rejection" == *"$expected"* ]] || { echo "post-migration-probes falhou por motivo inesperado (${expected})" >&2; exit 1; }
}
probe_rejects "create function public.fin_probe_unpinned() returns int language sql security definer as 'select 1'; revoke all on function public.fin_probe_unpinned() from public, anon;" 'security definer sem search_path fixo'
probe_rejects "create function public.fin_probe_open() returns int language sql security definer set search_path = '' as 'select 1'; grant execute on function public.fin_probe_open() to anon;" 'security definer executável por anon'
probe_rejects "create table public.probe_open_surface(id int); revoke all on public.probe_open_surface from anon; grant insert on public.probe_open_surface to anon;" 'privilégio para anon'

apply_file "$upgrade_db" "tests/database/bootstrap.sql"
while IFS= read -r file; do
  apply_file "$upgrade_db" "$file"
done < <(node -e "const m=require('./docs/supabase-migrations.json'); const i=m.cleanInstall.indexOf('docs/supabase-orders.sql'); for (const f of m.cleanInstall.slice(0,i)) console.log(f)")

apply_file "$upgrade_db" "docs/supabase-orders.sql"
apply_file "$upgrade_db" "docs/supabase-order-state-machine.sql"
apply_file "$upgrade_db" "docs/supabase-orders-hardening.sql"
apply_file "$upgrade_db" "docs/supabase-transactional-email-outbox.sql"
apply_file "$upgrade_db" "docs/supabase-retention-controls.sql"
apply_file "$upgrade_db" "docs/supabase-email-outbox-fencing.sql"

apply_file "$upgrade_db" "docs/supabase-orders-hardening.sql"
apply_file "$upgrade_db" "docs/supabase-transactional-email-outbox.sql"
apply_file "$upgrade_db" "docs/supabase-retention-controls.sql"
apply_file "$upgrade_db" "docs/supabase-email-outbox-fencing.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-email-outbox-fencing.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-retention-controls.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-transactional-email-outbox.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-orders-hardening.rollback.sql"

psql "$(database_url "$upgrade_db")" -v ON_ERROR_STOP=1 -c "do \$\$ begin if not has_function_privilege('service_role','public.transition_order_atomic(uuid,text,text,text,text,text,text,text)','EXECUTE') then raise exception 'rollback não restaurou state machine da PR #38'; end if; end \$\$;"

apply_file "$upgrade_db" "docs/supabase-orders-hardening.sql"
apply_file "$upgrade_db" "docs/supabase-transactional-email-outbox.sql"
apply_file "$upgrade_db" "docs/supabase-retention-controls.sql"
apply_file "$upgrade_db" "docs/supabase-email-outbox-fencing.sql"

apply_file "$upgrade_db" "tests/database/legacy-art-fixture.sql"
# Rollback do procurement financeiro e reaplicação, no banco de upgrade.
apply_file "$upgrade_db" "docs/supabase-financial-procurement.sql"
apply_file "$upgrade_db" "docs/supabase-financial-procurement-hardening.sql"
apply_file "$upgrade_db" "docs/supabase-financial-pilot.sql"
apply_file "$upgrade_db" "docs/supabase-financial-enterprise-approvals.sql"
apply_file "$upgrade_db" "docs/supabase-financial-enterprise-drafts.sql"
apply_file "$upgrade_db" "docs/supabase-financial-collaboration.sql"
apply_file "$upgrade_db" "docs/supabase-financial-operational-search.sql"
apply_file "$upgrade_db" "docs/supabase-financial-renewals.sql"
apply_file "$upgrade_db" "docs/supabase-financial-rfq-editor.sql"
apply_file "$upgrade_db" "docs/supabase-financial-rfq-revisions.sql"
apply_file "$upgrade_db" "docs/supabase-financial-delivery.sql"
apply_file "$upgrade_db" "docs/supabase-financial-pilot-grade.sql"
apply_file "$upgrade_db" "docs/supabase-financial-pilot-operations.sql"
apply_file "$upgrade_db" "docs/supabase-financial-final-hardening.sql"
apply_file "$upgrade_db" "docs/supabase-financial-pilot-surface-hardening.sql"
apply_file "$upgrade_db" "ops/sql/pilot-isolation-canary.sql"
# A wrong marker cannot skip Passport checks or turn a partial schema green.
for marker in unknown financial-passport-1 financial-multi-entity-1 financial-contracts-v2-1 financial-relationships-portfolio-1; do
  if rejection="$(psql "$(database_url "$upgrade_db")" -X -v ON_ERROR_STOP=1 -c "begin; update public.fin_settings set value='${marker}' where key='schema_version';" -f "$root_dir/ops/sql/pilot-isolation-canary.sql" 2>&1)"; then
    echo "Canary accepted an inconsistent schema marker" >&2; exit 1
  fi
  case "$marker" in
    unknown) expected='CANÁRIO: schema não suportado' ;;
    financial-multi-entity-1|financial-contracts-v2-1|financial-relationships-portfolio-1) expected='CANÁRIO: schema_version e tabelas' ;;
    *) expected='CANÁRIO: schema_version e tabelas Passport divergentes' ;;
  esac
  [[ "$rejection" == *"$expected"* ]] || { echo "Canary failed for an unexpected reason" >&2; exit 1; }
done
apply_file "$upgrade_db" "docs/supabase-financial-approval-handoff.sql"
apply_file "$upgrade_db" "docs/supabase-financial-passport.sql"
apply_file "$upgrade_db" "ops/sql/pilot-isolation-canary.sql"
apply_file "$upgrade_db" "tests/database/financial-passport.sql"
# Multi-entity sobre base povoada pelo Passport: upgrade, canário, rollback e reaplicação.
apply_file "$upgrade_db" "docs/supabase-financial-multi-entity.sql"
apply_file "$upgrade_db" "ops/sql/pilot-isolation-canary.sql"
# Contract Center v2 sobre a mesma base: upgrade, canário, rollback e reaplicação.
apply_file "$upgrade_db" "docs/supabase-financial-contracts-v2.sql"
apply_file "$upgrade_db" "ops/sql/pilot-isolation-canary.sql"
apply_file "$upgrade_db" "docs/supabase-financial-relationships-portfolio.sql"
apply_file "$upgrade_db" "ops/sql/pilot-isolation-canary.sql"
apply_file "$upgrade_db" "docs/supabase-financial-passport-entities.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-graph.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-graph.sql"
# Policy Engine v2 sobre a base com aprovações v1: upgrade, rollback, reaplicação.
apply_file "$upgrade_db" "docs/supabase-financial-policy-engine.sql"
apply_file "$upgrade_db" "ops/sql/pilot-isolation-canary.sql"
# Public API/Webhooks sobre o Policy Engine: upgrade, canário, rollback, reaplicação.
apply_file "$upgrade_db" "docs/supabase-financial-public-api.sql"
apply_file "$upgrade_db" "ops/sql/pilot-isolation-canary.sql"
# Enterprise SSO sobre a Public API: upgrade, canário, rollback, reaplicação.
apply_file "$upgrade_db" "docs/supabase-financial-sso.sql"
apply_file "$upgrade_db" "ops/sql/pilot-isolation-canary.sql"
apply_file "$upgrade_db" "docs/supabase-financial-operational-resilience.sql"
apply_file "$upgrade_db" "ops/sql/pilot-isolation-canary.sql"
# Data Governance sobre a resiliência: upgrade, canário, rollback (só sem uso), reaplicação.
apply_file "$upgrade_db" "docs/supabase-financial-data-governance.sql"
apply_file "$upgrade_db" "ops/sql/pilot-isolation-canary.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-data-governance.rollback.sql"
apply_file "$upgrade_db" "tests/database/financial-data-governance-rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-data-governance.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-data-governance.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-operational-resilience.rollback.sql"
apply_file "$upgrade_db" "tests/database/financial-operational-resilience-rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-operational-resilience.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-operational-resilience.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-sso.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-sso.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-sso.rollback.sql"
apply_file "$upgrade_db" "tests/database/financial-sso-rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-public-api.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-public-api.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-public-api.rollback.sql"
apply_file "$upgrade_db" "tests/database/financial-public-api-rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-policy-engine.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-policy-engine.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-policy-engine.rollback.sql"
apply_file "$upgrade_db" "tests/database/financial-policy-engine-rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-graph.rollback.sql"
apply_file "$upgrade_db" "tests/database/financial-graph-rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-passport-entities.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-relationships-portfolio.rollback.sql"
psql "$(database_url "$upgrade_db")" -v ON_ERROR_STOP=1 -c "do \$\$ begin if to_regclass('public.fin_facilities') is not null or to_regclass('public.fin_provider_contacts') is not null or to_regprocedure('public.fin_group_or_entity_visible(uuid,uuid)') is not null or (select value from public.fin_settings where key='schema_version') <> 'financial-contracts-v2-1' then raise exception 'rollback de docs/supabase-financial-relationships-portfolio.sql incompleto'; end if; end \$\$;"
apply_file "$upgrade_db" "docs/supabase-financial-relationships-portfolio.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-relationships-portfolio.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-contracts-v2.rollback.sql"
psql "$(database_url "$upgrade_db")" -v ON_ERROR_STOP=1 -c "do \$\$ begin if to_regclass('public.fin_contract_versions') is not null or to_regclass('public.fin_contract_milestones') is not null or exists(select 1 from information_schema.columns where table_name='fin_contracts' and column_name in ('origin','current_version')) or (select is_nullable from information_schema.columns where table_name='fin_contracts' and column_name='decision_id') <> 'NO' or (select value from public.fin_settings where key='schema_version') <> 'financial-multi-entity-1' then raise exception 'rollback do Contract Center v2 incompleto'; end if; end \$\$;"
apply_file "$upgrade_db" "docs/supabase-financial-contracts-v2.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-contracts-v2.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-multi-entity.rollback.sql"
psql "$(database_url "$upgrade_db")" -v ON_ERROR_STOP=1 -c "do \$\$ begin if to_regclass('public.fin_legal_entities') is not null or exists(select 1 from information_schema.columns where table_name in ('fin_rfqs','fin_contracts','fin_tasks','fin_events') and column_name='legal_entity_id') or to_regprocedure('public.fin_entity_visible(uuid,uuid)') is not null or (select value from public.fin_settings where key='schema_version') <> 'financial-passport-1' or (select pg_get_expr(polqual, polrelid) from pg_policy where polname='fin_rfq_read') like '%entity%' then raise exception 'rollback multi-entity incompleto'; end if; end \$\$;"
apply_file "$upgrade_db" "docs/supabase-financial-multi-entity.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-multi-entity.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-passport.rollback.sql"
psql "$(database_url "$upgrade_db")" -v ON_ERROR_STOP=1 -c "do \$\$ begin if to_regclass('public.fin_rfq_profile_snapshots') is not null or to_regclass('public.fin_company_profile_history') is not null or exists(select 1 from information_schema.columns where table_name='fin_company_profiles' and column_name='verified_at') or not has_table_privilege('authenticated','public.fin_company_profiles','INSERT') or (select value from public.fin_settings where key='schema_version') <> 'financial-approval-handoff-1' then raise exception 'rollback do Financial Passport incompleto'; end if; end \$\$;"
apply_file "$upgrade_db" "docs/supabase-financial-passport.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-passport.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-approval-handoff.rollback.sql"
psql "$(database_url "$upgrade_db")" -v ON_ERROR_STOP=1 -c "do \$\$ begin if (select prosrc from pg_proc where oid = to_regprocedure('public.fin_notify_event()')) like '%v_next%' or (select value from public.fin_settings where key='schema_version') <> 'financial-surface-hardening-1' or has_function_privilege('authenticated','public.fin_notify_event()','EXECUTE') then raise exception 'rollback do aviso ao próximo aprovador incompleto'; end if; end \$\$;"
apply_file "$upgrade_db" "docs/supabase-financial-approval-handoff.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-approval-handoff.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-pilot-surface-hardening.rollback.sql"
psql "$(database_url "$upgrade_db")" -v ON_ERROR_STOP=1 -c "do \$\$ begin if not has_function_privilege('authenticated','public.fin_pilot_access_allowed(text)','EXECUTE') or (select relrowsecurity from pg_class where oid='public.artwork_events'::regclass) or (select value from public.fin_settings where key='schema_version') <> 'financial-final-hardening-1' then raise exception 'rollback do hardening da superfície incompleto'; end if; end \$\$;"
apply_file "$upgrade_db" "docs/supabase-financial-pilot-surface-hardening.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-pilot-surface-hardening.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-final-hardening.rollback.sql"
psql "$(database_url "$upgrade_db")" -v ON_ERROR_STOP=1 -c "do \$\$ begin if to_regclass('public.fin_invite_acceptance_denials') is not null or to_regprocedure('public.fin_platform_role()') is not null or exists(select 1 from information_schema.columns where table_name='fin_rfq_invites' and column_name='recipient_mode') then raise exception 'rollback do hardening final incompleto'; end if; end \$\$;"
apply_file "$upgrade_db" "docs/supabase-financial-final-hardening.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-final-hardening.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-pilot-operations.rollback.sql"
psql "$(database_url "$upgrade_db")" -v ON_ERROR_STOP=1 -c "do \$\$ begin if (select prosrc from pg_proc where oid = to_regprocedure('public.fin_accept_provider_invite(text,uuid)')) like '%i.provider_organization_id = p_provider_org%' then raise exception 'rollback do vínculo do convite incompleto'; end if; end \$\$;"
apply_file "$upgrade_db" "docs/supabase-financial-pilot-operations.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-pilot-operations.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-pilot-grade.rollback.sql"
psql "$(database_url "$upgrade_db")" -v ON_ERROR_STOP=1 -c "do \$\$ begin if to_regclass('public.fin_private_documents') is not null or to_regprocedure('public.fin_ops_overview()') is not null or exists(select 1 from information_schema.columns where table_name='fin_members' and column_name='display_name') then raise exception 'rollback da rodada de piloto incompleto'; end if; end \$\$;"
apply_file "$upgrade_db" "docs/supabase-financial-pilot-grade.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-pilot-grade.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-delivery.rollback.sql"
psql "$(database_url "$upgrade_db")" -v ON_ERROR_STOP=1 -c "do \$\$ begin if exists(select 1 from information_schema.columns where table_name='fin_comments' and column_name='parent_id') or to_regprocedure('public.fin_run_renewal_schedule(date)') is not null then raise exception 'rollback da entrega operacional incompleto'; end if; end \$\$;"
apply_file "$upgrade_db" "docs/supabase-financial-delivery.sql"
apply_file "$upgrade_db" "docs/supabase-financial-pilot-grade.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-pilot-grade.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-delivery.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-rfq-revisions.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-rfq-editor.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-renewals.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-operational-search.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-collaboration.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-enterprise-drafts.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-enterprise-approvals.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-procurement.rollback.sql"
psql "$(database_url "$upgrade_db")" -v ON_ERROR_STOP=1 -c "do \$\$ begin if to_regclass('public.fin_rfqs') is not null then raise exception 'rollback financeiro não removeu as tabelas'; end if; end \$\$;"
apply_file "$upgrade_db" "docs/supabase-financial-procurement.sql"
apply_file "$upgrade_db" "docs/supabase-financial-procurement-hardening.sql"
apply_file "$upgrade_db" "docs/supabase-financial-pilot.sql"
apply_file "$upgrade_db" "docs/supabase-financial-enterprise-approvals.sql"
apply_file "$upgrade_db" "docs/supabase-financial-enterprise-drafts.sql"
apply_file "$upgrade_db" "docs/supabase-financial-collaboration.sql"
apply_file "$upgrade_db" "docs/supabase-financial-operational-search.sql"
apply_file "$upgrade_db" "docs/supabase-financial-renewals.sql"
apply_file "$upgrade_db" "docs/supabase-financial-rfq-editor.sql"
apply_file "$upgrade_db" "docs/supabase-financial-rfq-revisions.sql"
apply_file "$upgrade_db" "docs/supabase-financial-delivery.sql"
apply_file "$upgrade_db" "docs/supabase-financial-pilot-grade.sql"
apply_file "$upgrade_db" "docs/supabase-financial-pilot-operations.sql"
apply_file "$upgrade_db" "docs/supabase-financial-final-hardening.sql"
apply_file "$upgrade_db" "docs/supabase-financial-pilot-surface-hardening.sql"
apply_file "$upgrade_db" "docs/supabase-financial-approval-handoff.sql"
apply_file "$upgrade_db" "docs/supabase-financial-passport.sql"
apply_file "$upgrade_db" "docs/supabase-financial-multi-entity.sql"
apply_file "$upgrade_db" "docs/supabase-financial-contracts-v2.sql"
apply_file "$upgrade_db" "docs/supabase-financial-relationships-portfolio.sql"
apply_file "$upgrade_db" "docs/supabase-financial-passport-entities.sql"
apply_file "$upgrade_db" "docs/supabase-financial-graph.sql"
apply_file "$upgrade_db" "docs/supabase-financial-policy-engine.sql"
apply_file "$upgrade_db" "docs/supabase-financial-public-api.sql"
apply_file "$upgrade_db" "docs/supabase-financial-sso.sql"
apply_file "$upgrade_db" "tests/database/financial-procurement.sql"
apply_file "$upgrade_db" "tests/database/financial-procurement-hardening.sql"
apply_file "$upgrade_db" "tests/database/financial-pilot.sql"
apply_file "$upgrade_db" "tests/database/financial-enterprise-approvals.sql"
apply_file "$upgrade_db" "tests/database/financial-enterprise-drafts.sql"
apply_file "$upgrade_db" "tests/database/financial-collaboration.sql"
apply_file "$upgrade_db" "tests/database/financial-operational-search.sql"
apply_file "$upgrade_db" "tests/database/financial-renewals.sql"
apply_file "$upgrade_db" "tests/database/financial-rfq-editor.sql"
apply_file "$upgrade_db" "tests/database/financial-rfq-revisions.sql"
apply_file "$upgrade_db" "tests/database/financial-delivery.sql"
apply_file "$upgrade_db" "tests/database/financial-pilot-grade.sql"
apply_file "$upgrade_db" "tests/database/financial-pilot-operations.sql"
apply_file "$upgrade_db" "tests/database/financial-final-hardening.sql"
apply_file "$upgrade_db" "tests/database/financial-surface-hardening.sql"
apply_file "$upgrade_db" "tests/database/financial-approval-handoff.sql"
apply_file "$upgrade_db" "tests/database/financial-passport.sql"
apply_file "$upgrade_db" "tests/database/financial-multi-entity.sql"
apply_file "$upgrade_db" "tests/database/financial-contracts-v2.sql"
apply_file "$upgrade_db" "tests/database/financial-relationships-portfolio.sql"
apply_file "$upgrade_db" "docs/supabase-financial-passport-entities.sql"
apply_file "$upgrade_db" "docs/supabase-financial-passport-entities.sql"
apply_file "$upgrade_db" "tests/database/financial-passport-entities.sql"
apply_file "$upgrade_db" "docs/supabase-financial-graph.sql"
apply_file "$upgrade_db" "docs/supabase-financial-graph.sql"
apply_file "$upgrade_db" "tests/database/financial-graph.sql"
apply_file "$upgrade_db" "docs/supabase-financial-policy-engine.sql"
apply_file "$upgrade_db" "docs/supabase-financial-policy-engine.sql"
apply_file "$upgrade_db" "tests/database/financial-policy-engine.sql"
apply_file "$upgrade_db" "docs/supabase-financial-public-api.sql"
apply_file "$upgrade_db" "docs/supabase-financial-public-api.sql"
apply_file "$upgrade_db" "tests/database/financial-public-api.sql"
apply_file "$upgrade_db" "docs/supabase-financial-sso.sql"
apply_file "$upgrade_db" "docs/supabase-financial-sso.sql"
apply_file "$upgrade_db" "tests/database/financial-sso.sql"
apply_file "$upgrade_db" "ops/sql/pilot-isolation-canary.sql"
# Upgrade completo sobre base povoada: resiliência + governança e o teste P0.11.
apply_file "$upgrade_db" "docs/supabase-financial-operational-resilience.sql"
apply_file "$upgrade_db" "docs/supabase-financial-data-governance.sql"
apply_file "$upgrade_db" "tests/database/financial-data-governance.sql"
apply_file "$upgrade_db" "ops/sql/pilot-isolation-canary.sql"
# Rollback com estado de governança recusa (forward-fix), sem apagar evidência.
if psql "$(database_url "$upgrade_db")" -X -q -v ON_ERROR_STOP=1 -f "$root_dir/docs/rollback/supabase-financial-data-governance.rollback.sql" >/dev/null 2>&1; then
  echo "Rollback de governança aceitou apagar estado existente" >&2; exit 1
fi
# Upgrade com dados fictícios de arte: sem reconhecimento de export/backup a
# aposentadoria recusa; com ele, remove só a vertical e preserva o financeiro.
if rejection="$(psql "$(database_url "$upgrade_db")" -X -q -v ON_ERROR_STOP=1 -f "$root_dir/docs/supabase-financial-legacy-art-decommission.sql" 2>&1)"; then
  echo "Aposentadoria apagou dados de arte sem reconhecimento de export" >&2; exit 1
fi
[[ "$rejection" == *"legacy art data present"* ]] || { echo "Aposentadoria falhou por motivo inesperado: $rejection" >&2; exit 1; }
if PGOPTIONS="-c arandu.legacy_art_decommission_ack=sim" psql "$(database_url "$upgrade_db")" -X -q -v ON_ERROR_STOP=1 -f "$root_dir/docs/supabase-financial-legacy-art-decommission.sql" >/dev/null 2>&1; then
  echo "Aposentadoria aceitou reconhecimento sem referência" >&2; exit 1
fi
apply_file "$upgrade_db" "tests/database/legacy-art-decommission-before.sql"
PGOPTIONS="-c arandu.legacy_art_decommission_ack=export-verified:CI-UPGRADE" apply_file "$upgrade_db" "docs/supabase-financial-legacy-art-decommission.sql"
apply_file "$upgrade_db" "tests/database/legacy-art-decommission.sql"
apply_file "$upgrade_db" "docs/supabase-financial-legacy-art-decommission.sql"
apply_file "$upgrade_db" "ops/sql/pilot-isolation-canary.sql"
apply_file "$upgrade_db" "ops/sql/post-migration-probes.sql"
apply_file "$upgrade_db" "ops/sql/post-restore-probes.sql"
if psql "$(database_url "$upgrade_db")" -X -q -v ON_ERROR_STOP=1 -f "$root_dir/docs/rollback/supabase-financial-legacy-art-decommission.rollback.sql" >/dev/null 2>&1; then
  echo "Rollback da aposentadoria fingiu restaurar dados" >&2; exit 1
fi
# Depois da aposentadoria: P0 closure com rollback sem uso e reaplicação.
apply_file "$upgrade_db" "docs/supabase-financial-p0-closure.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-p0-closure.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-p0-closure.sql"
while IFS= read -r file; do
  apply_file "$upgrade_db" "$file"
done < <(after_decommission)
# Remove the later projection before rehearsing rollbacks of its source columns.
# Contract import intents sit above external decisions: they roll back first.
apply_file "$upgrade_db" "docs/rollback/supabase-financial-crm.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-institutional-decline.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-negotiation-continuity.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-provider-intent-integrity.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-contract-import-integrity.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-external-decision.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-relationship-continuity.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-demo-pool.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-demo-workspaces.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-opportunity-discriminator.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-spend-intelligence.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-provider-performance.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-covenants.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-implementation.rollback.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-value-realization.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-value-realization.sql"
apply_file "$upgrade_db" "tests/database/financial-value-realization.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-fee-intelligence.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-fee-intelligence.sql"
apply_file "$upgrade_db" "docs/supabase-financial-fee-intelligence.sql"
apply_file "$upgrade_db" "tests/database/financial-fee-intelligence.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-opportunity-engine.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-opportunity-engine.sql"
apply_file "$upgrade_db" "docs/supabase-financial-opportunity-engine.sql"
apply_file "$upgrade_db" "tests/database/financial-opportunity-engine.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-document-intelligence.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-document-intelligence.sql"
apply_file "$upgrade_db" "docs/supabase-financial-document-intelligence.sql"
apply_file "$upgrade_db" "tests/database/financial-document-intelligence.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-provider-qualification.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-provider-qualification.sql"
apply_file "$upgrade_db" "docs/supabase-financial-provider-qualification.sql"
apply_file "$upgrade_db" "tests/database/financial-provider-qualification.sql"
apply_file "$upgrade_db" "docs/supabase-financial-implementation.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-implementation.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-implementation.sql"
apply_file "$upgrade_db" "docs/supabase-financial-implementation.sql"
apply_file "$upgrade_db" "tests/database/financial-implementation.sql"
apply_file "$upgrade_db" "docs/supabase-financial-covenants.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-covenants.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-covenants.sql"
apply_file "$upgrade_db" "docs/supabase-financial-covenants.sql"
apply_file "$upgrade_db" "tests/database/financial-covenants.sql"
apply_file "$upgrade_db" "docs/supabase-financial-provider-performance.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-provider-performance.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-provider-performance.sql"
apply_file "$upgrade_db" "docs/supabase-financial-provider-performance.sql"
apply_file "$upgrade_db" "tests/database/financial-provider-performance.sql"
apply_file "$upgrade_db" "docs/supabase-financial-spend-intelligence.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-spend-intelligence.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-spend-intelligence.sql"
apply_file "$upgrade_db" "docs/supabase-financial-spend-intelligence.sql"
apply_file "$upgrade_db" "tests/database/financial-spend-intelligence.sql"
apply_file "$upgrade_db" "docs/supabase-financial-opportunity-discriminator.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-opportunity-discriminator.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-opportunity-discriminator.sql"
apply_file "$upgrade_db" "docs/supabase-financial-opportunity-discriminator.sql"
apply_file "$upgrade_db" "tests/database/financial-opportunity-discriminator.sql"
apply_file "$upgrade_db" "docs/supabase-financial-demo-workspaces.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-demo-workspaces.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-demo-workspaces.sql"
apply_file "$upgrade_db" "docs/supabase-financial-demo-workspaces.sql"
apply_file "$upgrade_db" "tests/database/financial-demo-workspaces.sql"
apply_file "$upgrade_db" "docs/supabase-financial-demo-pool.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-demo-pool.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-demo-pool.sql"
apply_file "$upgrade_db" "docs/supabase-financial-demo-pool.sql"
apply_file "$upgrade_db" "tests/database/financial-demo-workspaces.sql"
apply_file "$upgrade_db" "docs/supabase-financial-security-closure.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-security-closure.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-security-closure.sql"
apply_file "$upgrade_db" "docs/supabase-financial-security-closure.sql"
apply_file "$upgrade_db" "tests/database/financial-security-closure.sql"
apply_file "$upgrade_db" "docs/supabase-financial-request-receipts.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-request-receipts.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-request-receipts.sql"
apply_file "$upgrade_db" "docs/supabase-financial-request-receipts.sql"
apply_file "$upgrade_db" "tests/database/financial-request-receipts.sql"
bash "$root_dir/tests/database/request-receipt-concurrency.sh" "$(database_url "$upgrade_db")"
apply_file "$upgrade_db" "docs/supabase-financial-followup-hardening.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-followup-hardening.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-followup-hardening.sql"
apply_file "$upgrade_db" "docs/supabase-financial-followup-hardening.sql"
apply_file "$upgrade_db" "tests/database/financial-followup-hardening.sql"
apply_file "$upgrade_db" "docs/supabase-financial-contract-onboarding.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-contract-onboarding.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-contract-onboarding.sql"
apply_file "$upgrade_db" "docs/supabase-financial-contract-onboarding.sql"
apply_file "$upgrade_db" "tests/database/financial-contract-onboarding.sql"
apply_file "$upgrade_db" "docs/supabase-financial-renewal-cycles.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-renewal-cycles.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-renewal-cycles.sql"
apply_file "$upgrade_db" "docs/supabase-financial-renewal-cycles.sql"
apply_file "$upgrade_db" "tests/database/financial-renewal-cycles.sql"
# Com marcos em dois ciclos, voltar à unicidade antiga apagaria histórico: recusado.
if apply_file "$upgrade_db" "docs/rollback/supabase-financial-renewal-cycles.rollback.sql" >/dev/null 2>&1; then
  echo "rollback de ciclos de renovação deveria ser recusado com histórico em dois ciclos"; exit 1
fi
apply_file "$upgrade_db" "docs/supabase-financial-decision-integrity.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-decision-integrity.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-decision-integrity.sql"
apply_file "$upgrade_db" "docs/supabase-financial-decision-integrity.sql"
apply_file "$upgrade_db" "tests/database/financial-decision-integrity.sql"
bash "$root_dir/tests/database/financial-decision-race.sh" "$(database_url "$upgrade_db")"
apply_file "$upgrade_db" "docs/supabase-financial-session-revocation.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-session-revocation.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-session-revocation.sql"
apply_file "$upgrade_db" "docs/supabase-financial-session-revocation.sql"
apply_file "$upgrade_db" "tests/database/financial-session-revocation.sql"
apply_file "$upgrade_db" "docs/supabase-financial-document-upload-authorization.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-document-upload-authorization.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-document-upload-authorization.sql"
apply_file "$upgrade_db" "docs/supabase-financial-document-upload-authorization.sql"
apply_file "$upgrade_db" "tests/database/financial-document-upload-authorization.sql"
node "$root_dir/tests/database/document-upload-authorization-race.mjs" "$(database_url "$upgrade_db")"
apply_file "$upgrade_db" "docs/supabase-financial-implementation-task-labels.sql"
apply_file "$upgrade_db" "tests/database/financial-implementation-task-labels-prepare.sql"
if rejection="$(psql "$(database_url "$upgrade_db")" -X -v ON_ERROR_STOP=1 -f "$root_dir/docs/rollback/supabase-financial-implementation-task-labels.rollback.sql" 2>&1)"; then
  echo "Rollback de rótulos deveria recusar planos de implantação existentes" >&2; exit 1
fi
[[ "$rejection" == *"implementation data exists: use forward fix"* ]] || { echo "Rollback de rótulos falhou por motivo inesperado" >&2; exit 1; }
apply_file "$upgrade_db" "docs/supabase-financial-implementation-task-labels.sql"
apply_file "$upgrade_db" "tests/database/financial-implementation-task-labels.sql"
apply_file "$upgrade_db" "docs/supabase-financial-implementation-task-labels.sql"
apply_file "$upgrade_db" "tests/database/financial-implementation-task-labels.sql"
# Rehearse the add-on migration from its preceding schema marker, including a
# successful no-data rollback, a refusal after assignment data, and reapply.
apply_file "$upgrade_db" "docs/supabase-financial-task-accountability.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-task-accountability.rollback.sql"
apply_file "$upgrade_db" "tests/database/financial-task-accountability-prepare.sql"
apply_file "$upgrade_db" "docs/supabase-financial-task-accountability.sql"
apply_file "$upgrade_db" "tests/database/financial-task-accountability.sql"
if rejection="$(psql "$(database_url "$upgrade_db")" -X -v ON_ERROR_STOP=1 -f "$root_dir/docs/rollback/supabase-financial-task-accountability.rollback.sql" 2>&1)"; then
  echo "Rollback de responsabilidade deveria recusar dados de atribuição" >&2; exit 1
fi
[[ "$rejection" == *"task accountability data exists: use forward fix"* ]] || { echo "Rollback de responsabilidade falhou por motivo inesperado" >&2; exit 1; }
apply_file "$upgrade_db" "docs/supabase-financial-task-accountability.sql"
apply_file "$upgrade_db" "tests/database/financial-task-accountability-reapply.sql"
apply_file "$upgrade_db" "docs/supabase-financial-enterprise-integrity.sql"
apply_file "$upgrade_db" "docs/rollback/supabase-financial-enterprise-integrity.rollback.sql"
apply_file "$upgrade_db" "docs/supabase-financial-enterprise-integrity.sql"
apply_file "$upgrade_db" "docs/supabase-financial-enterprise-integrity.sql"
apply_file "$upgrade_db" "tests/database/financial-enterprise-integrity.sql"
node "$root_dir/tests/database/approval-membership-race.mjs" "$(database_url "$upgrade_db")"
bash "$root_dir/tests/database/task-assignee-membership-race.sh" "$(database_url "$upgrade_db")"
bash "$root_dir/tests/database/email-fairness-concurrency.sh" "$(database_url "$upgrade_db")"
apply_file "$upgrade_db" "tests/database/email-outbox.sql"
bash "$root_dir/tests/database/email-outbox-concurrency.sh" "$(database_url "$upgrade_db")"

# Instalação limpa em uma passada (o que um ambiente novo recebe): a cadeia
# canônica inteira, inclusive a aposentadoria da arte, e as suítes financeiras
# sobre o schema final.
apply_file "$fresh_db" "tests/database/bootstrap.sql"
while IFS= read -r file; do
  apply_file "$fresh_db" "$file"
done < <(node -e "const m=require('./docs/supabase-migrations.json'); const i=m.cleanInstall.indexOf('docs/supabase-financial-legacy-art-decommission.sql'); for (const f of m.cleanInstall.slice(0,i+1)) console.log(f)")
apply_file "$fresh_db" "tests/database/legacy-art-decommission-before.sql"
apply_file "$fresh_db" "docs/supabase-financial-legacy-art-decommission.sql"
apply_file "$fresh_db" "tests/database/legacy-art-decommission.sql"
while IFS= read -r file; do
  apply_file "$fresh_db" "$file"
done < <(after_decommission)
# Rehearse older migrations only after removing the unused latest receipt layer.
apply_file "$fresh_db" "docs/rollback/supabase-financial-crm.rollback.sql"
apply_file "$fresh_db" "docs/rollback/supabase-financial-institutional-decline.rollback.sql"
apply_file "$fresh_db" "docs/rollback/supabase-financial-negotiation-continuity.rollback.sql"
apply_file "$fresh_db" "docs/rollback/supabase-financial-provider-intent-integrity.rollback.sql"
for suite in financial-procurement financial-procurement-hardening financial-pilot financial-enterprise-approvals financial-enterprise-drafts \
  financial-collaboration financial-operational-search financial-renewals financial-rfq-editor financial-rfq-revisions financial-delivery \
  financial-pilot-grade financial-pilot-operations financial-final-hardening financial-approval-handoff financial-passport \
  financial-multi-entity financial-contracts-v2 financial-relationships-portfolio financial-passport-entities financial-graph \
  financial-policy-engine financial-public-api financial-sso financial-data-governance financial-p0-closure financial-value-realization financial-fee-intelligence financial-opportunity-engine financial-document-intelligence financial-provider-qualification financial-implementation financial-covenants; do
  apply_file "$fresh_db" "tests/database/${suite}.sql"
done
apply_file "$fresh_db" "tests/database/financial-provider-performance.sql"
apply_file "$fresh_db" "tests/database/financial-spend-intelligence.sql"
apply_file "$fresh_db" "tests/database/financial-opportunity-discriminator.sql"
apply_file "$fresh_db" "tests/database/financial-demo-workspaces.sql"
node "$root_dir/tests/database/demo-claim-concurrency.mjs" "$(database_url "$fresh_db")"
apply_file "$fresh_db" "tests/database/financial-security-closure.sql"
apply_file "$fresh_db" "tests/database/financial-request-receipts.sql"
apply_file "$fresh_db" "tests/database/financial-followup-hardening.sql"
apply_file "$fresh_db" "tests/database/financial-contract-onboarding.sql"
apply_file "$fresh_db" "tests/database/financial-renewal-cycles.sql"
apply_file "$fresh_db" "tests/database/financial-decision-integrity.sql"
apply_file "$fresh_db" "tests/database/financial-enterprise-integrity.sql"
node "$root_dir/tests/database/approval-membership-race.mjs" "$(database_url "$fresh_db")"
bash "$root_dir/tests/database/financial-decision-race.sh" "$(database_url "$fresh_db")"
apply_file "$fresh_db" "tests/database/financial-session-revocation.sql"
apply_file "$fresh_db" "tests/database/financial-document-upload-authorization.sql"
node "$root_dir/tests/database/document-upload-authorization-race.mjs" "$(database_url "$fresh_db")"
apply_file "$fresh_db" "tests/database/financial-implementation-task-labels-prepare.sql"
apply_file "$fresh_db" "docs/supabase-financial-implementation-task-labels.sql"
apply_file "$fresh_db" "tests/database/financial-implementation-task-labels.sql"
apply_file "$fresh_db" "docs/supabase-financial-task-accountability.sql"
apply_file "$fresh_db" "tests/database/financial-task-accountability-prepare.sql"
apply_file "$fresh_db" "tests/database/financial-task-accountability.sql"
apply_file "$fresh_db" "docs/supabase-financial-task-accountability.sql"
apply_file "$fresh_db" "tests/database/financial-task-accountability-reapply.sql"
bash "$root_dir/tests/database/task-assignee-membership-race.sh" "$(database_url "$fresh_db")"
apply_file "$fresh_db" "docs/supabase-financial-enterprise-integrity.sql"
apply_file "$fresh_db" "ops/sql/pilot-isolation-canary.sql"
apply_file "$fresh_db" "ops/sql/post-migration-probes.sql"

# Current security patch and compatible rollback/forward-fix on both paths.
loop_step_1() {
  apply_file "$current_db" "docs/supabase-financial-decision-authorization.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-decision-authorization.rollback.sql"
  apply_file "$current_db" "docs/supabase-financial-decision-authorization.sql"
  apply_file "$current_db" "docs/supabase-financial-decision-authorization.sql"
  node "$root_dir/tests/database/decision-membership-race.mjs" "$(database_url "$current_db")"
  apply_file "$current_db" "ops/sql/post-migration-probes.sql"
}
for_each_db loop_step_1 "$upgrade_db" "$fresh_db"
node "$root_dir/tests/database/pilot-schema-upgrade.mjs" "$base_url"

# External ingestion: additive upgrade, pre-data rollback and reapply on both paths.
loop_step_2() {
  # Newer source adapters must be rolled back before their underlying ingestion view.
  if [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select exists(select 1 from information_schema.columns where table_schema='public' and table_name='fin_contracts' and column_name='import_request_key')")" == t ]]; then
    apply_file "$current_db" "docs/rollback/supabase-financial-contract-import-integrity.rollback.sql"
  fi
  if [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select exists(select 1 from information_schema.columns where table_schema='public' and table_name='fin_decisions' and column_name='external_proposal_id')")" == t ]]; then
    apply_file "$current_db" "docs/rollback/supabase-financial-external-decision.rollback.sql"
  fi
  apply_file "$current_db" "docs/supabase-financial-external-proposals.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-external-proposals.rollback.sql"
  apply_file "$current_db" "docs/supabase-financial-external-proposals.sql"
  apply_file "$current_db" "docs/supabase-financial-external-proposals.sql"
  apply_file "$current_db" "tests/database/financial-external-proposals.sql"
  node "$root_dir/tests/database/external-proposal-concurrency.mjs" "$(database_url "$current_db")"
  apply_file "$current_db" "ops/sql/post-migration-probes.sql"
  apply_file "$current_db" "ops/sql/pilot-isolation-canary.sql"
}
for_each_db loop_step_2 "$upgrade_db" "$fresh_db"


# Derived projection: clean/upgrade, idempotence and compatible rollback.
loop_step_3() {
  apply_file "$current_db" "docs/supabase-financial-relationship-continuity.sql"
  apply_file "$current_db" "docs/supabase-financial-relationship-continuity.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-relationship-continuity.rollback.sql"
  apply_file "$current_db" "docs/supabase-financial-relationship-continuity.sql"
  apply_file "$current_db" "tests/database/financial-relationship-continuity.sql"
  apply_file "$current_db" "ops/sql/post-migration-probes.sql"
  apply_file "$current_db" "ops/sql/pilot-isolation-canary.sql"
}
for_each_db loop_step_3 "$clean_db" "$upgrade_db" "$fresh_db"

# Typed external decisions: additive upgrade, guarded rollback, reapply and full flow.
loop_step_4() {
  apply_file "$current_db" "docs/supabase-financial-external-decision.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-external-decision.rollback.sql"
  apply_file "$current_db" "docs/supabase-financial-external-decision.sql"
  apply_file "$current_db" "docs/supabase-financial-external-decision.sql"
  apply_file "$current_db" "tests/database/financial-external-decision.sql"
  node "$root_dir/tests/database/external-decision-concurrency.mjs" "$(database_url "$current_db")"
}
for_each_db loop_step_4 "$clean_db" "$upgrade_db" "$fresh_db"

# Contract import intents (#276) on top of external decisions: clean, upgrade and
# fresh paths, pre-use rollback restoring the decision marker, reapply twice,
# SQL contract and real concurrency (eight retries, revocation, used rollback refused).
loop_step_5() {
  apply_file "$current_db" "docs/supabase-financial-contract-import-integrity.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-contract-import-integrity.rollback.sql"
  [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select value from public.fin_settings where key='schema_version'")" == financial-external-decision-1 ]] || { echo "Rollback da intenção contratual não restaurou o marker da decisão externa" >&2; exit 1; }
  apply_file "$current_db" "docs/supabase-financial-contract-import-integrity.sql"
  apply_file "$current_db" "docs/supabase-financial-contract-import-integrity.sql"
  apply_file "$current_db" "tests/database/financial-contract-import-integrity.sql"
  node "$root_dir/tests/database/contract-import-integrity-concurrency.mjs" "$(database_url "$current_db")"
  apply_file "$current_db" "ops/sql/post-migration-probes.sql"
  apply_file "$current_db" "ops/sql/pilot-isolation-canary.sql"
  [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select value from public.fin_settings where key='schema_version'")" == financial-contract-import-integrity-1 ]] || { echo "Marker final diferente de financial-contract-import-integrity-1" >&2; exit 1; }
}
for_each_db loop_step_5 "$clean_db" "$upgrade_db" "$fresh_db"

# Provider receipts: every canonical installation path, rollback before use,
# reapply, adversarial SQL and independent concurrent sessions.
loop_step_6() {
  apply_file "$current_db" "docs/supabase-financial-provider-intent-integrity.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-provider-intent-integrity.rollback.sql"
  [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select value from public.fin_settings where key='schema_version'")" == financial-contract-import-integrity-1 ]] || exit 1
  apply_file "$current_db" "docs/supabase-financial-provider-intent-integrity.sql"
  apply_file "$current_db" "docs/supabase-financial-provider-intent-integrity.sql"
  apply_file "$current_db" "tests/database/financial-provider-intent-integrity.sql"
  node "$root_dir/tests/database/provider-intent-concurrency.mjs" "$(database_url "$current_db")"
  apply_file "$current_db" "ops/sql/post-migration-probes.sql"
  apply_file "$current_db" "ops/sql/pilot-isolation-canary.sql"
  [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select value from public.fin_settings where key='schema_version'")" == financial-provider-intent-integrity-1 ]] || exit 1
}
for_each_db loop_step_6 "$clean_db" "$upgrade_db" "$fresh_db"

echo "Arandu Database Integration Tests"
echo "Instalação limpa, upgrade, reaplicação, rollback, RLS, transações, pedidos, invariantes PR38, outbox, fencing de workers, retenção, procurement financeiro e operação real do piloto (convite, janela de envio, aviso de renovação), finance_ops, destinatário do convite superfície exposta ao PostgREST (fidelidade aos default privileges do Supabase, matriz adversarial entre tenants) aviso ao próximo aprovador da cadeia Financial Passport (proveniência, histórico, snapshot imutável na RFQ, negação a provedor e a outro tenant) multi-entity (escopo por entidade, RLS, guarda de escrita, consolidação, trilha, rollback) Contract Center v2 (importado com próxima ação, duplicado e principal incoerente recusados, prorrogação reabre o ciclo de renovação, decisão presa à versão vista e envio × decisão sem deadlock em duas sessões reais, sessão revogada recusada no PostgREST, termos versionados, aditivo imutável, marcos idempotentes) Policy & Approval Engine v2 (precedência grupo/entidade, versão imutável, snapshot, SoD, exceção, delegação, prazos, rollback) e Public API v1/Webhooks (credencial por hash, escopo+entidade, keyset, idempotência, outbox mínimo, lease/backoff/dead-letter/replay, rollback) e Enterprise SSO (domínio verificado, autorização fail-closed, revogação de sessões, enforcement, rollback) e Data Governance (retenção versionada com hold, lote e rerun, export isolado sem segredo, offboarding com revogação idempotente, rollback só sem uso) e aposentadoria da vertical de arte (recusa sem export reconhecido, estado final sem arte, financeiro intacto, reaplicação, instalação limpa em uma passada) e intenção persistente de registro contratual (recibo por chave, replay, conflito material, responsável elegível, oito retries concorrentes, rollback só antes do uso) aprovados."

# Versioned origin and confirmed opportunity outcome, after the older suites.
loop_step_7() {
  apply_file "$current_db" "docs/supabase-financial-negotiation-continuity.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-negotiation-continuity.rollback.sql"
  apply_file "$current_db" "docs/supabase-financial-negotiation-continuity.sql"
  apply_file "$current_db" "docs/supabase-financial-negotiation-continuity.sql"
  apply_file "$current_db" "tests/database/financial-negotiation-continuity.sql"
}
for_each_db loop_step_7 "$clean_db" "$upgrade_db" "$fresh_db"

loop_step_8() {
  apply_file "$current_db" "docs/supabase-financial-institutional-decline.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-institutional-decline.rollback.sql"
  apply_file "$current_db" "docs/supabase-financial-institutional-decline.sql"
  apply_file "$current_db" "docs/supabase-financial-institutional-decline.sql"
  apply_file "$current_db" "tests/database/financial-institutional-decline.sql"
  apply_file "$current_db" "ops/sql/post-migration-probes.sql"
  apply_file "$current_db" "ops/sql/pilot-isolation-canary.sql"
}
for_each_db loop_step_8 "$clean_db" "$upgrade_db" "$fresh_db"

# Three independent-session interleavings after the final schema (synthetic fixtures).
node "$root_dir/tests/database/financial-intelligence-concurrency.mjs" "$(database_url "$fresh_db")"

# CRM command surface: additive/reapply and non-destructive rollback in all flows.
loop_step_9() {
  apply_file "$current_db" "docs/supabase-financial-crm.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-crm.rollback.sql"
  apply_file "$current_db" "docs/supabase-financial-crm.sql"
  apply_file "$current_db" "docs/supabase-financial-crm.sql"
  apply_file "$current_db" "tests/database/financial-crm.sql"
  apply_file "$current_db" "ops/sql/post-migration-probes.sql"
  apply_file "$current_db" "ops/sql/pilot-isolation-canary.sql"
}
for_each_db loop_step_9 "$clean_db" "$upgrade_db" "$fresh_db"
node "$root_dir/tests/database/financial-crm-concurrency.mjs" "$(database_url "$fresh_db")"

# Specialized product terms use the canonical contract versions. Rollback keeps
# history but withdraws specialized writes; every install path is revalidated.
loop_step_10() {
  apply_file "$current_db" "docs/supabase-financial-platform-intelligence.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-platform-intelligence.rollback.sql"
  apply_file "$current_db" "docs/supabase-financial-platform-intelligence.sql"
  apply_file "$current_db" "docs/supabase-financial-platform-intelligence.sql"
  apply_file "$current_db" "tests/database/financial-product-terms.sql"
  apply_file "$current_db" "tests/database/financial-crm-institution.sql"
  node "$root_dir/scripts/test-product-intelligence.mjs" "$(database_url "$current_db")"
  apply_file "$current_db" "ops/sql/post-migration-probes.sql"
  apply_file "$current_db" "ops/sql/pilot-isolation-canary.sql"
}
for_each_db loop_step_10 "$clean_db" "$upgrade_db" "$fresh_db"
node "$root_dir/tests/database/copilot-tool-columns.mjs" "$(database_url "$fresh_db")"
node "$root_dir/tests/database/product-terms-rollback.mjs" "$(database_url "$fresh_db")"

# File/ERP fee observations use canonical reconciliation and immutable receipts.
loop_step_11() {
  apply_file "$current_db" "docs/supabase-financial-fee-ingestion.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-fee-ingestion.rollback.sql"
  apply_file "$current_db" "docs/supabase-financial-fee-ingestion.sql"
  apply_file "$current_db" "docs/supabase-financial-fee-ingestion.sql"
  apply_file "$current_db" "tests/database/financial-fee-ingestion.sql"
  apply_file "$current_db" "ops/sql/post-migration-probes.sql"
  apply_file "$current_db" "ops/sql/pilot-isolation-canary.sql"
}
for_each_db loop_step_11 "$clean_db" "$upgrade_db" "$fresh_db"
node "$root_dir/tests/database/fee-import-concurrency.mjs" "$(database_url "$fresh_db")"

# Stable view representation, upgrade/reapply and rollback in every path.
loop_step_12() {
  apply_file "$current_db" "docs/supabase-financial-crm-view-roundtrip.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-crm-view-roundtrip.rollback.sql"
  apply_file "$current_db" "docs/supabase-financial-crm-view-roundtrip.sql"
  apply_file "$current_db" "docs/supabase-financial-crm-view-roundtrip.sql"
  apply_file "$current_db" "tests/database/financial-crm-institution.sql"
}
for_each_db loop_step_12 "$clean_db" "$upgrade_db" "$fresh_db"
# Authorized operating projections: forward, rollback, reapply and four real
# SQL/RPC journeys on all historical installation paths, without deleting data.
loop_step_13() {
  apply_file "$current_db" "docs/supabase-financial-operating-context.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-operating-context.rollback.sql"
  apply_file "$current_db" "docs/supabase-financial-operating-context.sql"
  apply_file "$current_db" "docs/supabase-financial-operating-context.sql"
  apply_file "$current_db" "tests/database/financial-operating-context.sql"
  apply_file "$current_db" "docs/supabase-financial-contract-email-links.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-contract-email-links.rollback.sql"
  apply_file "$current_db" "docs/supabase-financial-contract-email-links.sql"
  apply_file "$current_db" "docs/supabase-financial-contract-email-links.sql"
  apply_file "$current_db" "tests/database/financial-contract-email-links.sql"
  apply_file "$current_db" "ops/sql/post-migration-probes.sql"
  apply_file "$current_db" "ops/sql/pilot-isolation-canary.sql"
}
for_each_db loop_step_13 "$clean_db" "$upgrade_db" "$fresh_db"
node "$root_dir/tests/database/recovery-schema-roundtrip.mjs" "$base_url"
# Additional direct financial install: full catalog/ACL equivalence to history,
# fresh secret, negative guards, post-migration probes and isolation canary.
ARANDU_DATABASE_TEST_URL="$base_url" node "$root_dir/scripts/financial-baseline.mjs"
node "$root_dir/scripts/test-financial-baseline.mjs"
ARANDU_DATABASE_TEST_URL="$base_url" node "$root_dir/tests/database/legacy-seed-review.mjs"

# Current-schema catalog + same-session membership/entity revocation attacks.
loop_step_14() {
  apply_file "$current_db" "tests/database/financial-privilege-revalidation.sql"
}
for_each_db loop_step_14 "$clean_db" "$upgrade_db" "$fresh_db"
# Historical Pilot marker: interrupted atomic migration, exact resume marker,
# guarded retirement, old/new Auth trigger and pre-existing financial data.
ARANDU_DATABASE_TEST_URL="$base_url" node "$root_dir/scripts/pilot-upgrade-rehearse.mjs"

# Arandu 10 additive commands, retained-history rollback and reapply on all paths.
loop_step_15() {
  apply_file "$current_db" "docs/supabase-financial-arandu-10.sql"
  apply_file "$current_db" "tests/database/financial-arandu-10.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-arandu-10.rollback.sql"
  apply_file "$current_db" "docs/supabase-financial-arandu-10.sql"
  apply_file "$current_db" "docs/supabase-financial-arandu-10.sql"
  apply_file "$current_db" "tests/database/financial-arandu-10.sql"
}
for_each_db loop_step_15 "$clean_db" "$upgrade_db" "$fresh_db"
node "$root_dir/tests/database/arandu-10-concurrency.mjs" "$(database_url "$fresh_db")"

# Arandu 12 idempotent invites + preview: forward, rollback, double reapply.
loop_step_16() {
  apply_file "$current_db" "docs/supabase-financial-invite-integrity.sql"
  apply_file "$current_db" "tests/database/financial-invite-integrity.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-invite-integrity.rollback.sql"
  apply_file "$current_db" "docs/supabase-financial-invite-integrity.sql"
  apply_file "$current_db" "docs/supabase-financial-invite-integrity.sql"
  apply_file "$current_db" "tests/database/financial-invite-integrity.sql"
}
for_each_db loop_step_16 "$clean_db" "$upgrade_db" "$fresh_db"

# OPS-POOL-01: workspace-scoped maintenance jobs; baseline/other visitors hashed.
loop_step_17() {
  apply_file "$current_db" "docs/supabase-financial-demo-pool-integrity.sql"
  apply_file "$current_db" "tests/database/financial-demo-pool-integrity.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-demo-pool-integrity.rollback.sql"
  apply_file "$current_db" "docs/supabase-financial-demo-pool-integrity.sql"
  apply_file "$current_db" "docs/supabase-financial-demo-pool-integrity.sql"
  apply_file "$current_db" "tests/database/financial-demo-pool-integrity.sql"
}
for_each_db loop_step_17 "$clean_db" "$upgrade_db" "$fresh_db"

# Contratação fracionada (ARA-20): aplicação, teste, rollback integral, reaplicação e teste.
loop_step_18() {
  apply_file "$current_db" "docs/supabase-financial-split-award.sql"
  apply_file "$current_db" "tests/database/financial-split-award.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-split-award.rollback.sql"
  apply_file "$current_db" "tests/database/financial-split-award-rollback.sql"
  apply_file "$current_db" "docs/supabase-financial-split-award.sql"
  apply_file "$current_db" "tests/database/financial-split-award.sql"
}
for_each_db loop_step_18 "$clean_db" "$upgrade_db" "$fresh_db"

# Mesa de negociação de crédito (ARA-36): aplicação, teste adversarial, rollback integral,
# reaplicação e teste de novo, nos três bancos.
loop_step_19() {
  apply_file "$current_db" "docs/supabase-financial-negotiation-rounds.sql"
  apply_file "$current_db" "tests/database/financial-negotiation-rounds.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-negotiation-rounds.rollback.sql"
  apply_file "$current_db" "docs/supabase-financial-negotiation-rounds.sql"
  apply_file "$current_db" "tests/database/financial-negotiation-rounds.sql"
  [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select value from public.fin_settings where key='schema_version'")" == financial-negotiation-rounds-1 ]] || exit 1
}
for_each_db loop_step_19 "$clean_db" "$upgrade_db" "$fresh_db"

# Listagem da mesa de negociação (ARA-39): migration aditiva, isolamento por papel,
# rollback e reaplicação. Só roda depois da mesa (step 19), que mantém o marcador -1.
loop_step_20() {
  apply_file "$current_db" "docs/supabase-financial-negotiation-rounds-list.sql"
  apply_file "$current_db" "tests/database/financial-negotiation-rounds-list.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-negotiation-rounds-list.rollback.sql"
  apply_file "$current_db" "docs/supabase-financial-negotiation-rounds-list.sql"
  apply_file "$current_db" "tests/database/financial-negotiation-rounds-list.sql"
  [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select value from public.fin_settings where key='schema_version'")" == financial-negotiation-rounds-list-1 ]] || exit 1
}
for_each_db loop_step_20 "$clean_db" "$upgrade_db" "$fresh_db"

# Segregação de funções da mesa (ARA-40): aplicação, teste adversarial, rollback integral,
# reaplicação e reteste da mesa (rounds) com a regra nova, nos três bancos. Só roda depois
# da listagem (step 20).
loop_step_21() {
  apply_file "$current_db" "docs/supabase-financial-negotiation-sod.sql"
  apply_file "$current_db" "tests/database/financial-negotiation-sod.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-negotiation-sod.rollback.sql"
  apply_file "$current_db" "docs/supabase-financial-negotiation-sod.sql"
  apply_file "$current_db" "tests/database/financial-negotiation-sod.sql"
  apply_file "$current_db" "tests/database/financial-negotiation-decision.sql"
  apply_file "$current_db" "tests/database/financial-negotiation-rounds.sql"
  [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select value from public.fin_settings where key='schema_version'")" == financial-negotiation-sod-1 ]] || exit 1
}
for_each_db loop_step_21 "$clean_db" "$upgrade_db" "$fresh_db"

# Ponte entre a mesa e a decisão corporativa (ARA-40): aplicação, teste adversarial, rollback integral
# (os testes legados da mesa voltam a passar), reaplicação dupla e reteste, nos três bancos.
loop_step_22() {
  apply_file "$current_db" "docs/supabase-financial-negotiation-corporate-decision.sql"
  apply_file "$current_db" "tests/database/financial-negotiation-corporate-decision.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-negotiation-corporate-decision.rollback.sql"
  apply_file "$current_db" "tests/database/financial-negotiation-sod.sql"
  apply_file "$current_db" "tests/database/financial-negotiation-decision.sql"
  apply_file "$current_db" "docs/supabase-financial-negotiation-corporate-decision.sql"
  apply_file "$current_db" "docs/supabase-financial-negotiation-corporate-decision.sql"
  apply_file "$current_db" "tests/database/financial-negotiation-corporate-decision.sql"
  apply_file "$current_db" "tests/database/financial-negotiation-decision.sql"
  apply_file "$current_db" "tests/database/financial-negotiation-rounds.sql"
  # Brecha da decisão convencional: a guarda do banco vale para qualquer caminho; corrida nos dois sentidos.
  apply_file "$current_db" "tests/database/financial-negotiation-decision-bypass.sql"
  node "$root_dir/tests/database/financial-negotiation-decision-race.mjs" "$(database_url "$current_db")"
  [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select value from public.fin_settings where key='schema_version'")" == financial-negotiation-corporate-decision-1 ]] || exit 1
}
for_each_db loop_step_22 "$clean_db" "$upgrade_db" "$fresh_db"

# Financial Lab: exercise the same migration on clean, upgraded and fresh databases.
loop_step_23() {
  apply_file "$current_db" "docs/supabase-financial-lab-scenarios.sql"
  apply_file "$current_db" "tests/database/financial-lab-scenarios.sql"
  apply_file "$current_db" "ops/sql/pilot-isolation-canary.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-lab-scenarios.rollback.sql"
  apply_file "$current_db" "ops/sql/pilot-isolation-canary.sql"
  apply_file "$current_db" "docs/supabase-financial-lab-scenarios.sql"
  apply_file "$current_db" "docs/supabase-financial-lab-scenarios.sql"
  apply_file "$current_db" "tests/database/financial-lab-scenarios.sql"
  apply_file "$current_db" "ops/sql/pilot-isolation-canary.sql"
}
for_each_db loop_step_23 "$clean_db" "$upgrade_db" "$fresh_db"
node "$root_dir/tests/database/financial-lab-scenario-race.mjs" "$(database_url "$clean_db")"
# Aprovação de grupo para a contratação fracionada (ARA-20): aplicação, teste
# adversarial, rollback integral e reaplicação dupla com reteste, nos três
# bancos. financial-split-award.sql não é reaplicado aqui: sua checagem de
# idempotência conta linhas pela chave em toda a tabela (não por organização),
# então rodar o arquivo mais de uma vez sem o rollback de
# supabase-financial-split-award.rollback.sql (que limpa fin_award_groups/
# fin_award_lines; não faz parte deste passo) quebra essa conta, não a regra
# nova. O teste base já roda sem política de aprovação no step 18.
loop_step_24() {
  apply_file "$current_db" "docs/supabase-financial-split-award-approval.sql"
  apply_file "$current_db" "tests/database/financial-split-award-approval.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-split-award-approval.rollback.sql"
  apply_file "$current_db" "tests/database/financial-split-award-approval-rollback.sql"
  apply_file "$current_db" "ops/sql/pilot-isolation-canary.sql"
  apply_file "$current_db" "docs/supabase-financial-split-award-approval.sql"
  apply_file "$current_db" "docs/supabase-financial-split-award-approval.sql"
  apply_file "$current_db" "tests/database/financial-split-award-approval.sql"
  apply_file "$current_db" "ops/sql/pilot-isolation-canary.sql"
  [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select value from public.fin_settings where key='schema_version'")" == financial-split-award-approval-1 ]] || exit 1
}
for_each_db loop_step_24 "$clean_db" "$upgrade_db" "$fresh_db"

# Contratos por instituição para grupos de contratação fracionada (ARA-20,
# item 5): aplicação, teste adversarial, rollback integral com regressão e
# reaplicação dupla com reteste, nos três bancos.
loop_step_25() {
  apply_file "$current_db" "docs/supabase-financial-award-group-contracts.sql"
  apply_file "$current_db" "tests/database/financial-award-group-contracts.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-award-group-contracts.rollback.sql"
  apply_file "$current_db" "tests/database/financial-award-group-contracts-rollback.sql"
  apply_file "$current_db" "docs/supabase-financial-award-group-contracts.sql"
  apply_file "$current_db" "docs/supabase-financial-award-group-contracts.sql"
  apply_file "$current_db" "tests/database/financial-award-group-contracts.sql"
  [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select value from public.fin_settings where key='schema_version'")" == financial-award-group-contracts-1 ]] || exit 1
  apply_file "$current_db" "docs/supabase-financial-di-captures.sql"
  apply_file "$current_db" "tests/database/financial-di-captures.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-di-captures.rollback.sql"
  apply_file "$current_db" "docs/supabase-financial-di-captures.sql"
  apply_file "$current_db" "docs/supabase-financial-di-captures.sql"
  apply_file "$current_db" "tests/database/financial-di-captures.sql"

}
for_each_db loop_step_25 "$clean_db" "$upgrade_db" "$fresh_db"

# Missão econômica supervisionada (ARA-43): aplicação, teste adversarial,
# rollback integral com regressão, reaplicação dupla com reteste e executores
# concorrentes em sessões independentes, nos três bancos.
loop_step_26() {
  # O manifesto completo já instala o motor (passo 27) sobre as missões: a cadeia exige
  # desfazer o motor antes de exercitar o rollback das missões.
  if [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select to_regclass('public.fin_facility_payments') is not null")" == t ]]; then
    apply_file "$current_db" "docs/rollback/supabase-financial-facility-payments.rollback.sql"
  fi
  if [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select to_regclass('public.fin_economic_mission_intake') is not null")" == t ]]; then
    apply_file "$current_db" "docs/rollback/supabase-financial-economic-mission-engine.rollback.sql"
  fi
  apply_file "$current_db" "docs/supabase-financial-economic-missions.sql"
  apply_file "$current_db" "tests/database/financial-economic-missions.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-economic-missions.rollback.sql"
  apply_file "$current_db" "tests/database/financial-economic-missions-rollback.sql"
  apply_file "$current_db" "docs/supabase-financial-economic-missions.sql"
  apply_file "$current_db" "docs/supabase-financial-economic-missions.sql"
  apply_file "$current_db" "tests/database/financial-economic-missions.sql"
  (cd "$root_dir" && node tests/database/economic-mission-concurrency.mjs "$(database_url "$current_db")")
  [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select value from public.fin_settings where key='schema_version'")" == financial-economic-missions-1 ]] || exit 1
  apply_file "$current_db" "docs/supabase-financial-di-monitor.sql"
  apply_file "$current_db" "tests/database/financial-di-monitor.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-di-monitor.rollback.sql"
  apply_file "$current_db" "docs/supabase-financial-di-monitor.sql"
  apply_file "$current_db" "docs/supabase-financial-di-monitor.sql"
  apply_file "$current_db" "tests/database/financial-di-monitor.sql"
  [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select value from public.fin_settings where key='schema_version'")" == financial-di-monitor-1 ]] || exit 1
}
for_each_db loop_step_26 "$clean_db" "$upgrade_db" "$fresh_db"

# Motor de missões (Frente A): evento material do monitor DI vira proposta para decisão humana.
# Aplicação, teste adversarial, rollback com regressão das missões, reaplicação dupla e
# processadores concorrentes, nos três bancos.
loop_step_27() {
  # O manifesto completo já instala os pagamentos (passo 28) sobre o motor: a cadeia exige
  # desfazê-los antes de exercitar o rollback do motor.
  if [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select to_regclass('public.fin_facility_payments') is not null")" == t ]]; then
    apply_file "$current_db" "docs/rollback/supabase-financial-facility-payments.rollback.sql"
  fi
  apply_file "$current_db" "docs/supabase-financial-economic-mission-engine.sql"
  apply_file "$current_db" "tests/database/financial-economic-mission-engine.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-economic-mission-engine.rollback.sql"
  [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select value from public.fin_settings where key='schema_version'")" == financial-di-monitor-1 ]] || exit 1
  apply_file "$current_db" "tests/database/financial-economic-missions.sql"
  apply_file "$current_db" "tests/database/financial-di-monitor.sql"
  apply_file "$current_db" "docs/supabase-financial-economic-mission-engine.sql"
  apply_file "$current_db" "docs/supabase-financial-economic-mission-engine.sql"
  apply_file "$current_db" "tests/database/financial-economic-mission-engine.sql"
  apply_file "$current_db" "tests/database/financial-economic-missions.sql"
  (cd "$root_dir" && node tests/database/economic-mission-engine-concurrency.mjs "$(database_url "$current_db")")
  [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select value from public.fin_settings where key='schema_version'")" == financial-economic-mission-engine-1 ]] || exit 1
}
for_each_db loop_step_27 "$clean_db" "$upgrade_db" "$fresh_db"

# Pagamentos realizados por operação (ARA-52): aplicação, teste adversarial (papéis, isolamento,
# idempotência, reversão, verificação), rollback com regressão do motor, reaplicação dupla e
# reteste, nos três bancos.
loop_step_28() {
  apply_file "$current_db" "docs/supabase-financial-facility-payments.sql"
  apply_file "$current_db" "tests/database/financial-facility-payments.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-facility-payments.rollback.sql"
  apply_file "$current_db" "tests/database/financial-facility-payments-rollback.sql"
  apply_file "$current_db" "tests/database/financial-economic-mission-engine.sql"
  apply_file "$current_db" "docs/supabase-financial-facility-payments.sql"
  apply_file "$current_db" "docs/supabase-financial-facility-payments.sql"
  apply_file "$current_db" "tests/database/financial-facility-payments.sql"
  [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select value from public.fin_settings where key='schema_version'")" == financial-facility-payments-1 ]] || exit 1
  apply_file "$current_db" "docs/supabase-financial-sgs-ipca.sql"
  apply_file "$current_db" "tests/database/financial-sgs-ipca.sql"
  # Rollback must not erase collected evidence. Remove only this synthetic fixture after the check.
  psql "$(database_url "$current_db")" -X -v ON_ERROR_STOP=1 -c "insert into public.fin_di_captures(series_id,requested_from,requested_through,collected_at,origin_url,rows,content_hash) values (433,current_date,current_date,clock_timestamp(),'https://api.bcb.gov.br/dados/serie/bcdata.sgs.433/dados?formato=json','[{\"data\":\"01/01/2026\",\"valor\":\"0.20\"}]'::jsonb,repeat('f',64))"
  if apply_file "$current_db" "docs/rollback/supabase-financial-sgs-ipca.rollback.sql" >/dev/null 2>&1; then
    echo "IPCA rollback erased evidence" >&2; exit 1
  fi
  [[ "$(psql "$(database_url "$current_db")" -X -qAt -c "select count(*) from public.fin_di_captures where content_hash=repeat('f',64)")" == 1 ]] || exit 1
  psql "$(database_url "$current_db")" -X -v ON_ERROR_STOP=1 -c "delete from public.fin_di_captures where content_hash=repeat('f',64)"
  apply_file "$current_db" "docs/rollback/supabase-financial-sgs-ipca.rollback.sql"
  apply_file "$current_db" "docs/supabase-financial-sgs-ipca.sql"
  apply_file "$current_db" "docs/supabase-financial-sgs-ipca.sql"
  apply_file "$current_db" "tests/database/financial-sgs-ipca.sql"
}
for_each_db loop_step_28 "$clean_db" "$upgrade_db" "$fresh_db"

# Investigações econômicas persistentes (ARA-31): aplicação, teste adversarial (superfície, papéis,
# isolamento, atestação, concorrência, estados, premissas, imutabilidade, revogação, exportação),
# rollback com regressão da captura IPCA, reaplicação dupla e reteste, nos três bancos.
loop_step_29() {
  apply_file "$current_db" "docs/supabase-financial-economic-investigations.sql"
  apply_file "$current_db" "tests/database/financial-economic-investigations.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-economic-investigations.rollback.sql"
  apply_file "$current_db" "tests/database/financial-economic-investigations-rollback.sql"
  apply_file "$current_db" "tests/database/financial-sgs-ipca.sql"
  apply_file "$current_db" "docs/supabase-financial-economic-investigations.sql"
  apply_file "$current_db" "docs/supabase-financial-economic-investigations.sql"
  apply_file "$current_db" "tests/database/financial-economic-investigations.sql"
  [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select value from public.fin_settings where key='schema_version'")" == financial-economic-investigations-1 ]] || exit 1
}
for_each_db loop_step_29 "$clean_db" "$upgrade_db" "$fresh_db"

# Investigação originada de evento econômico: identidade do evento validada no banco, isolamento,
# idempotência por evento, origem imutável, rollback preservando investigações, reaplicação dupla.
loop_step_30() {
  apply_file "$current_db" "docs/supabase-financial-economic-investigation-origins.sql"
  apply_file "$current_db" "tests/database/financial-economic-investigation-origins.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-economic-investigation-origins.rollback.sql"
  apply_file "$current_db" "tests/database/financial-economic-investigation-origins-rollback.sql"
  apply_file "$current_db" "tests/database/financial-economic-investigations.sql"
  apply_file "$current_db" "docs/supabase-financial-economic-investigation-origins.sql"
  apply_file "$current_db" "docs/supabase-financial-economic-investigation-origins.sql"
  apply_file "$current_db" "tests/database/financial-economic-investigation-origins.sql"
  [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select value from public.fin_settings where key='schema_version'")" == financial-economic-investigation-origins-1 ]] || exit 1
}
for_each_db loop_step_30 "$clean_db" "$upgrade_db" "$fresh_db"

# Missões de divergência: upgrade, reversão segura e reaplicação idempotente.
loop_step_31() {
  apply_file "$current_db" "docs/supabase-financial-divergence-missions.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-divergence-missions.rollback.sql"
  [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select value from public.fin_settings where key='schema_version'")" == financial-economic-investigation-origins-1 ]] || exit 1
  apply_file "$current_db" "docs/supabase-financial-divergence-missions.sql"
  apply_file "$current_db" "docs/supabase-financial-divergence-missions.sql"
  [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select value from public.fin_settings where key='schema_version'")" == financial-divergence-missions-1 ]] || exit 1
}
for_each_db loop_step_31 "$clean_db" "$upgrade_db" "$fresh_db"

# Memória longitudinal das missões: upgrade, testes de papel/dedup/imutabilidade, reversão segura e reaplicação idempotente.
loop_step_32() {
  apply_file "$current_db" "docs/supabase-financial-mission-followups.sql"
  apply_file "$current_db" "tests/database/financial-mission-followups.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-mission-followups.rollback.sql"
  [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select value from public.fin_settings where key='schema_version'")" == financial-divergence-missions-1 ]] || exit 1
  apply_file "$current_db" "docs/supabase-financial-mission-followups.sql"
  apply_file "$current_db" "docs/supabase-financial-mission-followups.sql"
  [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select value from public.fin_settings where key='schema_version'")" == financial-mission-followups-1 ]] || exit 1
}
for_each_db loop_step_32 "$clean_db" "$upgrade_db" "$fresh_db"

# Avisos econômicos: upgrade, destinatários/preferência/decisão real pela RPC, reversão e reaplicação idempotente.
loop_step_33() {
  apply_file "$current_db" "docs/supabase-financial-economic-notifications.sql"
  apply_file "$current_db" "tests/database/financial-economic-notifications.sql"
  apply_file "$current_db" "docs/rollback/supabase-financial-economic-notifications.rollback.sql"
  [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select value from public.fin_settings where key='schema_version'")" == financial-mission-followups-1 ]] || exit 1
  apply_file "$current_db" "docs/supabase-financial-economic-notifications.sql"
  apply_file "$current_db" "docs/supabase-financial-economic-notifications.sql"
  [[ "$(psql "$(database_url "$current_db")" -X -qAt -v ON_ERROR_STOP=1 -c "select value from public.fin_settings where key='schema_version'")" == financial-economic-notifications-1 ]] || exit 1
}
for_each_db loop_step_33 "$clean_db" "$upgrade_db" "$fresh_db"

# Executor de migrations hospedadas: lock, marcador real e rollback integral.
(cd "$root_dir" && node tests/database/release-migration-guard.mjs "$base_url")
(cd "$root_dir" && node tests/database/release-rollback-chain.mjs "$base_url")
(cd "$root_dir" && node tests/database/demo-recovery-rollback.mjs "$base_url")

# Arandu 10.2: reconciliação de schema (compatible/incremental/partial/divergent)
# contra PostgreSQL real, num banco próprio e descartável.
ARANDU_DATABASE_TEST_URL="$base_url" bash "$root_dir/scripts/test-demo-schema-reconcile.sh"

#!/usr/bin/env bash
# Reconciliação de schema contra PostgreSQL REAL e descartável (Arandu 10.2).
# Usa o mesmo servidor do test:database (ARANDU_DATABASE_TEST_URL) e um banco
# próprio, criado e removido aqui. Nunca aponta para Supabase hospedado.
set -euo pipefail
base_url="${ARANDU_DATABASE_TEST_URL:-postgresql://postgres:postgres@localhost:5432/postgres}"
case "$base_url" in *@localhost:*|*@127.0.0.1:*) ;; *) echo "Recusado: banco de teste precisa ser local."; exit 2 ;; esac
root_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
db="arandu_reconcile_test"
url="${base_url%/*}/$db"
psql "$base_url" -qv ON_ERROR_STOP=1 -c "drop database if exists $db;" -c "create database $db;"
trap 'psql "$base_url" -qc "drop database if exists $db;" >/dev/null 2>&1 || true' EXIT
apply() { psql "$url" -qv ON_ERROR_STOP=1 -f "$root_dir/$1" >/dev/null 2>&1 || { echo "falha ao aplicar $1"; exit 1; }; }
classify() { node "$root_dir/scripts/demo/schema-state.mjs" "$url"; }
expect() {
  local want="$1" got
  got="$(classify || true)"
  case "$got" in "$want"*) echo "ok - $2 → $got" ;; *) echo "FALHA - $2: esperado $want, obtido $got"; exit 1 ;; esac
}
apply tests/database/bootstrap.sql
expect "incremental" "banco vazio (só bootstrap)"
mapfile -t files < <(node -e "for (const f of require('$root_dir/docs/supabase-migrations.json').cleanInstall) console.log(f)")
notifications="${files[-1]}"
followups="${files[-2]}"
divergence="${files[-3]}"
origins="${files[-4]}"
investigations="${files[-5]}"
ipca="${files[-6]}"
payments="${files[-7]}"
engine="${files[-8]}"
monitor="${files[-9]}"
missions="${files[-10]}"
sgs="${files[-11]}"
last="${files[-12]}"
approval="${files[-13]}"
lab="${files[-14]}"
bridge="${files[-15]}"
sod="${files[-16]}"
list="${files[-17]}"
rounds="${files[-18]}"
sa="${files[-19]}"
dpool="${files[-20]}"; inv="${files[-21]}"; a10="${files[-22]}"
[ "$notifications" = "docs/supabase-financial-economic-notifications.sql" ] && [ "$origins" = "docs/supabase-financial-economic-investigation-origins.sql" ] && [ "$investigations" = "docs/supabase-financial-economic-investigations.sql" ] && [ "$ipca" = "docs/supabase-financial-sgs-ipca.sql" ] && [ "$payments" = "docs/supabase-financial-facility-payments.sql" ] && [ "$missions" = "docs/supabase-financial-economic-missions.sql" ] && [ "$engine" = "docs/supabase-financial-economic-mission-engine.sql" ] && [ "$monitor" = "docs/supabase-financial-di-monitor.sql" ] && [ "$sgs" = "docs/supabase-financial-di-captures.sql" ] && [ "$last" = "docs/supabase-financial-award-group-contracts.sql" ] && [ "$approval" = "docs/supabase-financial-split-award-approval.sql" ] && [ "$lab" = "docs/supabase-financial-lab-scenarios.sql" ] && [ "$bridge" = "docs/supabase-financial-negotiation-corporate-decision.sql" ] && [ "$sod" = "docs/supabase-financial-negotiation-sod.sql" ] && [ "$list" = "docs/supabase-financial-negotiation-rounds-list.sql" ] && [ "$rounds" = "docs/supabase-financial-negotiation-rounds.sql" ] && [ "$sa" = "docs/supabase-financial-split-award.sql" ] && [ "$dpool" = "docs/supabase-financial-demo-pool-integrity.sql" ] && [ "$inv" = "docs/supabase-financial-invite-integrity.sql" ] && [ "$a10" = "docs/supabase-financial-arandu-10.sql" ] || { echo "A última migration mudou ($last): revise este teste."; exit 1; }
for file in "${files[@]:0:${#files[@]}-22}"; do apply "$file"; done
expect "incremental pending=docs/supabase-financial-arandu-10.sql,docs/supabase-financial-invite-integrity.sql,docs/supabase-financial-demo-pool-integrity.sql,docs/supabase-financial-split-award.sql,docs/supabase-financial-negotiation-rounds.sql,docs/supabase-financial-negotiation-rounds-list.sql,docs/supabase-financial-negotiation-sod.sql,docs/supabase-financial-negotiation-corporate-decision.sql,docs/supabase-financial-lab-scenarios.sql,docs/supabase-financial-split-award-approval.sql,docs/supabase-financial-award-group-contracts.sql,docs/supabase-financial-di-captures.sql,docs/supabase-financial-economic-missions.sql,docs/supabase-financial-di-monitor.sql,docs/supabase-financial-economic-mission-engine.sql,docs/supabase-financial-facility-payments.sql,docs/supabase-financial-sgs-ipca.sql,docs/supabase-financial-economic-investigations.sql,docs/supabase-financial-economic-investigation-origins.sql,docs/supabase-financial-divergence-missions.sql,docs/supabase-financial-mission-followups.sql,docs/supabase-financial-economic-notifications.sql" "banco no estado anterior ao Arandu 10 (upgrade; schema_version prova a migration sem relação própria)"
psql "$url" -qc "update public.fin_settings set value='financial-operating-context-1' where key='schema_version'" >/dev/null
expect "incremental pending=docs/supabase-financial-contract-email-links.sql,docs/supabase-financial-arandu-10.sql,docs/supabase-financial-invite-integrity.sql,docs/supabase-financial-demo-pool-integrity.sql,docs/supabase-financial-split-award.sql,docs/supabase-financial-negotiation-rounds.sql,docs/supabase-financial-negotiation-rounds-list.sql,docs/supabase-financial-negotiation-sod.sql,docs/supabase-financial-negotiation-corporate-decision.sql,docs/supabase-financial-lab-scenarios.sql,docs/supabase-financial-split-award-approval.sql,docs/supabase-financial-award-group-contracts.sql,docs/supabase-financial-di-captures.sql,docs/supabase-financial-economic-missions.sql,docs/supabase-financial-di-monitor.sql,docs/supabase-financial-economic-mission-engine.sql,docs/supabase-financial-facility-payments.sql,docs/supabase-financial-sgs-ipca.sql,docs/supabase-financial-economic-investigations.sql,docs/supabase-financial-economic-investigation-origins.sql,docs/supabase-financial-divergence-missions.sql,docs/supabase-financial-mission-followups.sql,docs/supabase-financial-economic-notifications.sql" "marcador anterior: a migration sem relação volta ao plano (conservador)"
apply docs/supabase-financial-contract-email-links.sql
apply "$a10"
apply "$inv"
apply "$dpool"
apply "$sa"
apply "$rounds"
apply "$list"
expect "incremental" "após aplicar a listagem: a migration SoD segue pendente"
apply "$sod"
expect "incremental" "após aplicar a SoD: a ponte corporativa segue pendente"
apply "$bridge"
expect "incremental" "após aplicar a ponte corporativa: o Financial Lab segue pendente"
apply "$lab"
expect "incremental" "após aplicar o Financial Lab: a aprovação de grupo segue pendente"
apply "$lab"
expect "incremental pending=docs/supabase-financial-split-award-approval.sql,docs/supabase-financial-award-group-contracts.sql,docs/supabase-financial-di-captures.sql,docs/supabase-financial-economic-missions.sql,docs/supabase-financial-di-monitor.sql,docs/supabase-financial-economic-mission-engine.sql,docs/supabase-financial-facility-payments.sql,docs/supabase-financial-sgs-ipca.sql,docs/supabase-financial-economic-investigations.sql,docs/supabase-financial-economic-investigation-origins.sql,docs/supabase-financial-divergence-missions.sql,docs/supabase-financial-mission-followups.sql,docs/supabase-financial-economic-notifications.sql" "reaplicação idempotente do Financial Lab"
apply "$approval"
expect "incremental" "após aplicar a aprovação de grupo: os contratos por instituição seguem pendentes"
apply "$approval"
expect "incremental pending=docs/supabase-financial-award-group-contracts.sql,docs/supabase-financial-di-captures.sql,docs/supabase-financial-economic-missions.sql,docs/supabase-financial-di-monitor.sql,docs/supabase-financial-economic-mission-engine.sql,docs/supabase-financial-facility-payments.sql,docs/supabase-financial-sgs-ipca.sql,docs/supabase-financial-economic-investigations.sql,docs/supabase-financial-economic-investigation-origins.sql,docs/supabase-financial-divergence-missions.sql,docs/supabase-financial-mission-followups.sql,docs/supabase-financial-economic-notifications.sql" "reaplicação idempotente da aprovação de grupo"
apply "$last"
apply "$sgs"
apply "$missions"
apply "$monitor"
expect "incremental pending=docs/supabase-financial-economic-mission-engine.sql,docs/supabase-financial-facility-payments.sql,docs/supabase-financial-sgs-ipca.sql,docs/supabase-financial-economic-investigations.sql,docs/supabase-financial-economic-investigation-origins.sql,docs/supabase-financial-divergence-missions.sql,docs/supabase-financial-mission-followups.sql,docs/supabase-financial-economic-notifications.sql" "após o monitor de DI: o motor e os pagamentos seguem pendentes"
apply "$engine"
expect "incremental pending=docs/supabase-financial-facility-payments.sql,docs/supabase-financial-sgs-ipca.sql,docs/supabase-financial-economic-investigations.sql,docs/supabase-financial-economic-investigation-origins.sql,docs/supabase-financial-divergence-missions.sql,docs/supabase-financial-mission-followups.sql,docs/supabase-financial-economic-notifications.sql" "após o motor: os pagamentos realizados seguem pendentes"
apply "$payments"
expect "incremental pending=docs/supabase-financial-sgs-ipca.sql,docs/supabase-financial-economic-investigations.sql,docs/supabase-financial-economic-investigation-origins.sql,docs/supabase-financial-divergence-missions.sql,docs/supabase-financial-mission-followups.sql,docs/supabase-financial-economic-notifications.sql" "IPCA segue pendente"
apply "$ipca"
expect "incremental pending=docs/supabase-financial-economic-investigations.sql,docs/supabase-financial-economic-investigation-origins.sql,docs/supabase-financial-divergence-missions.sql,docs/supabase-financial-mission-followups.sql,docs/supabase-financial-economic-notifications.sql" "investigações econômicas seguem pendentes"
apply "$investigations"
expect "incremental pending=docs/supabase-financial-economic-investigation-origins.sql,docs/supabase-financial-divergence-missions.sql,docs/supabase-financial-mission-followups.sql,docs/supabase-financial-economic-notifications.sql" "origem por evento segue pendente"
apply "$origins"
expect "incremental pending=docs/supabase-financial-divergence-missions.sql,docs/supabase-financial-mission-followups.sql,docs/supabase-financial-economic-notifications.sql" "missões de divergência pendentes"
apply "$divergence"
expect "incremental pending=docs/supabase-financial-mission-followups.sql,docs/supabase-financial-economic-notifications.sql" "memória de acompanhamento pendente"
apply "$followups"
expect "incremental pending=docs/supabase-financial-economic-notifications.sql" "avisos econômicos pendentes"
apply "$notifications"
expect "compatible" "após aplicar a pendente (upgrade incremental)"
apply "$last"
apply "$sgs"
apply "$missions"
apply "$monitor"
apply "$engine"
apply "$payments"
apply "$ipca"
apply "$investigations"
apply "$origins"
apply "$divergence"
apply "$followups"
apply "$notifications"
expect "compatible" "reaplicação idempotente dos contratos por instituição"
psql "$url" -qc "alter view public.fin_renewal_operations rename to fin_renewal_operations_hold" >/dev/null
expect "partial" "migration pela metade (view do Arandu 10 ausente)"
psql "$url" -qc "alter view public.fin_renewal_operations_hold rename to fin_renewal_operations" >/dev/null
psql "$url" -qc "create table public.fin_rogue(id int)" >/dev/null
expect "divergent reason=unexpected_relations" "relação fora do manifesto"
psql "$url" -qc "drop table public.fin_rogue" >/dev/null
psql "$url" -qc "update public.fin_settings set value='financial-unknown-9' where key='schema_version'" >/dev/null
expect "divergent reason=unknown_schema_version" "marcador de versão desconhecido"
psql "$url" -qc "update public.fin_settings set value='financial-economic-notifications-1' where key='schema_version'" >/dev/null
psql "$url" -qc "create table public.fin_rogue(id int)" >/dev/null
psql "$url" -qc "drop table public.fin_rogue" >/dev/null
expect "compatible" "estado restaurado"
echo "Reconciliação de schema em PostgreSQL real: OK"

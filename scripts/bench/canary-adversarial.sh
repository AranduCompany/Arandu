#!/usr/bin/env bash
# Testes adversariais do canário: injeta uma falha por clone descartável e exige que
# referência e candidato (sem fatia e em fatias) reajam de forma idêntica.
# Nunca roda contra ambiente hospedado: só contra o PostgreSQL local informado.
#
# Uso: scripts/bench/canary-adversarial.sh <url-base> <banco-modelo>
set -euo pipefail

base_url="${1:?url base do PostgreSQL local}"; template="${2:?banco-modelo descartável}"
root_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
host_url="$(dirname "$base_url")"
admin_url="$host_url/postgres"
fail=0

# name | mutação (executada no clone) | sinal esperado na referência
cases=(
  "leak-tasks-cross-tenant|create policy adv_leak on public.fin_tasks for select to authenticated using (true);|vazamento entre tenants"
  "leak-rfqs-cross-tenant|create policy adv_leak on public.fin_rfqs for select to authenticated using (true);|vazamento"
  "leak-notifications-other-user|create policy adv_leak on public.fin_notifications for select to authenticated using (true);|vazamento"
  "leak-private-documents|create policy adv_leak on public.fin_private_documents for select to authenticated using (true);|vazamento"
  "leak-invite-not-accepted|create policy adv_leak on public.fin_rfq_invites for select to authenticated using (true);|vazamento"
  "leak-entity-scope|create policy adv_leak on public.fin_rfqs for select to authenticated using (public.fin_has_role(organization_id, null::text[]));|vazamento"
  "leak-protected-table-granted|grant select on public.fin_settings to authenticated;|vazamento"
  "leak-rls-disabled|alter table public.fin_notifications disable row level security;|vazamento"
  "multi-leaks|create policy adv_leak on public.fin_tasks for select to authenticated using (true); create policy adv_leak2 on public.fin_notifications for select to authenticated using (true);|vazamento"
  "invalid-marker|update public.fin_settings set value = 'unknown' where key = 'schema_version';|schema não suportado"
  "missing-required-table|drop table public.fin_facilities cascade;|divergentes"
)

for entry in "${cases[@]}"; do
  IFS='|' read -r name mutation expected <<<"$entry"
  clone="adv_$(echo "$name" | tr -c 'a-z0-9' '_' | cut -c1-40)"
  psql "$admin_url" -X -q -v ON_ERROR_STOP=1 -c "drop database if exists $clone;" >/dev/null
  psql "$admin_url" -X -q -v ON_ERROR_STOP=1 -c "create database $clone template $template;" >/dev/null
  psql "$host_url/$clone" -X -q -v ON_ERROR_STOP=1 -c "$mutation" >/dev/null
  echo "### $name"
  out="$(cd "$root_dir" && scripts/bench/canary-equivalence.sh "$base_url" "$clone" 2>&1)" || true
  echo "$out" | sed 's/^/    /'
  ref_signal="$(echo "$out" | grep -c "$expected" || true)"
  verdict="$(echo "$out" | grep -oE 'VEREDITO: .*' | head -1)"
  if [[ "$verdict" == "VEREDITO: equivalente" && "$ref_signal" -ge 1 ]]; then
    echo "    -> OK: equivalente e sinal '$expected' presente na referência"
  else
    echo "    -> FALHA: veredito='$verdict' sinal_presente=$ref_signal"; fail=1
  fi
  psql "$admin_url" -X -q -c "drop database if exists $clone;" >/dev/null
done
exit "$fail"

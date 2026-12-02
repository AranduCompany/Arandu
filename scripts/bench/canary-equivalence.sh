#!/usr/bin/env bash
# Comparador diferencial do canário RLS: referência original x candidato.
#
# Para cada banco informado, roda sobre o MESMO estado:
#   1. referência original (tests/database/reference/...), sem fatia;
#   2. candidato sem fatia (deve ser idêntico à referência);
#   3. candidato em N fatias paralelas (a união deve ser idêntica à referência).
# Compara, por verificação, o trace (identidade, tabela, contagem), o resultado,
# o marcador e a ausência de alteração persistente. Não compara só o exit code.
#
# Uso: scripts/bench/canary-equivalence.sh <url-base> <db> [<db> ...]
# Requer bancos descartáveis: o canário é somente leitura e termina com rollback.
set -euo pipefail

base_url="${1:?url base do PostgreSQL}"; shift
shards="${CANARY_SHARDS:-4}"
root_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ref="$root_dir/tests/database/reference/pilot-isolation-canary.reference.sql"
cand="$root_dir/ops/sql/pilot-isolation-canary.sql"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

node "$root_dir/scripts/bench/canary-trace.mjs" "$ref" "$work/ref.sql" >/dev/null
node "$root_dir/scripts/bench/canary-trace.mjs" "$cand" "$work/cand.sql" >/dev/null

# Impressão de estado para provar ausência de alteração persistente.
fingerprint() {
  psql "$1" -X -tAq -c "select md5(coalesce(string_agg(c.relname || ':' || (xpath('/row/c/text()',
          query_to_xml(format('select count(*) as c from public.%I', c.relname), false, true, '')))[1]::text,
          ',' order by c.relname), '')) from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind = 'r'
        union all select md5(coalesce(string_agg(key || '=' || value, ',' order by key), '')) from public.fin_settings" \
    | paste -sd'|' -
}

run_one() { # <db> <sql> <out> [shard_count shard_index]
  local db="$1" sql="$2" out="$3" set_sql=""
  if [[ -n "${4:-}" ]]; then
    set_sql="select set_config('canary.shard_count','$4',false), set_config('canary.shard_index','$5',false)"
    psql "$(dirname "$base_url")/$db" -X -v ON_ERROR_STOP=1 -c "$set_sql" -f "$sql" >"$out" 2>&1 || echo "rc=$?" >>"$out"
  else
    psql "$(dirname "$base_url")/$db" -X -v ON_ERROR_STOP=1 -f "$sql" >"$out" 2>&1 || echo "rc=$?" >>"$out"
  fi
}

# Zero traces é resultado válido (falha antes dos loops): grep sem casamento não pode abortar.
traces() { { grep -oE 'TRACE\|.*' "$1" || true; } | sed -E 's/^TRACE\|//' | sort; }

status=0
for db in "$@"; do
  echo "== $db"
  before="$(fingerprint "$(dirname "$base_url")/$db")"

  run_one "$db" "$work/ref.sql" "$work/$db.ref.out"
  run_one "$db" "$work/cand.sql" "$work/$db.cand.out"
  pids=()
  for ((i = 0; i < shards; i++)); do
    run_one "$db" "$work/cand.sql" "$work/$db.shard$i.out" "$shards" "$i" &
    pids+=("$!")
  done
  for pid in "${pids[@]}"; do wait "$pid" || true; done

  after="$(fingerprint "$(dirname "$base_url")/$db")"
  traces "$work/$db.ref.out" >"$work/$db.ref.trace"
  traces "$work/$db.cand.out" >"$work/$db.cand.trace"
  : >"$work/$db.shards.trace"
  for ((i = 0; i < shards; i++)); do traces "$work/$db.shard$i.out" >>"$work/$db.shards.trace"; done
  sort -o "$work/$db.shards.trace" "$work/$db.shards.trace"

  n_ref=$(wc -l <"$work/$db.ref.trace"); n_cand=$(wc -l <"$work/$db.cand.trace"); n_sh=$(wc -l <"$work/$db.shards.trace")
  echo "   verificações: ref=$n_ref cand=$n_cand shards_soma=$n_sh"
  echo "   trace idêntico (ref x cand sem fatia):   $(cmp -s "$work/$db.ref.trace" "$work/$db.cand.trace" && echo SIM || echo NÃO)"
  echo "   trace idêntico (ref x união de fatias):  $(cmp -s "$work/$db.ref.trace" "$work/$db.shards.trace" && echo SIM || echo NÃO)"
  echo "   vazamentos (trace contagem>0): ref=$(awk -F'|' '$3+0>0' "$work/$db.ref.trace" | wc -l) cand=$(awk -F'|' '$3+0>0' "$work/$db.cand.trace" | wc -l)"
  echo "   resultado ref : $(grep -oE 'CANÁRIO (OK|.*)' "$work/$db.ref.out" | head -1 | cut -c1-140 || true) $(grep -oE 'rc=[0-9]+' "$work/$db.ref.out" || echo rc=0)"
  echo "   resultado cand: $(grep -oE 'CANÁRIO (OK|.*)' "$work/$db.cand.out" | head -1 | cut -c1-140 || true) $(grep -oE 'rc=[0-9]+' "$work/$db.cand.out" || echo rc=0)"
  echo "   estado persistente inalterado: $([[ "$before" == "$after" ]] && echo SIM || echo NÃO)"

  # Erro esperado (marcador inválido, tabela ausente, vazamento): a referência precisa
  # falhar, o candidato precisa falhar com a MESMA mensagem normalizada, e cada fatia
  # que contém a falha precisa falhar. O trace é comparado sempre, inclusive em erro.
  err_of() { grep -m1 -oE 'ERROR: .*' "$1" 2>/dev/null | sed -E 's/pessoa#[0-9]+/pessoa#N/g; s/restrito#[0-9]+/restrito#N/g' || true; }
  ref_err="$(err_of "$work/$db.ref.out")"; cand_err="$(err_of "$work/$db.cand.out")"
  shard_fail=0; for ((i = 0; i < shards; i++)); do grep -q 'ERROR:' "$work/$db.shard$i.out" && shard_fail=$((shard_fail + 1)) || true; done
  ok=1
  if [[ -n "$ref_err" ]]; then
    [[ "$ref_err" == "$cand_err" && "$shard_fail" -ge 1 ]] || ok=0
    echo "   erro esperado (ref): $ref_err"
    echo "   erro (cand)        : ${cand_err:-<nenhum>} · fatias com erro: $shard_fail/$shards"
  else
    [[ -z "$cand_err" && "$shard_fail" -eq 0 ]] || ok=0
  fi
  cmp -s "$work/$db.ref.trace" "$work/$db.cand.trace" || ok=0
  cmp -s "$work/$db.ref.trace" "$work/$db.shards.trace" || ok=0
  [[ "$before" == "$after" ]] || ok=0
  if [[ "$ok" -eq 1 ]]; then echo "   VEREDITO: equivalente"; else echo "   VEREDITO: DIVERGENTE"; status=1; fi
done
exit "$status"

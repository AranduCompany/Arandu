#!/usr/bin/env bash
# Integração efêmera da Demo canônica: Supabase real (Postgres, GoTrue,
# PostgREST, Storage) em Docker + app do Arandu em ARANDU_ENV=demo + Vitta Foods,
# tudo no runner. Reaproveita os scripts oficiais (scripts/pilot-local,
# scripts/demo); este arquivo só ordena as fases, impõe limites e coleta
# evidência. Usado por .github/workflows/demo-integration.yml e localmente:
#
#   bash scripts/ci-demo/run.sh preflight|images|up|smoke|seed|check|e2e <projeto>|journey|adversarial|recovery|evidence|down
#
# Nada aqui lê secret do GitHub nem aponta para Supabase hospedado: chaves,
# senhas e certificados são gerados por execução em scripts/pilot-local/.state.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/../.." && pwd)"
state="$root/scripts/pilot-local/.state"
out="${CI_DEMO_REPORTS:-$root/reports/ci-demo}"
phase="${1:-}"
mkdir -p "$out"

# Identidade fixa das imagens: tag + digest do índice multi-arquitetura. O mesmo
# digest está no ECR público e no Docker Hub; o fallback não troca de imagem.
images=(
  "DB|supabase/postgres:15.14.1.064|sha256:0958922e6d801e4264ada02e6d6c454127a0721bb475f901e79b7eab74fb7493"
  "AUTH|supabase/gotrue:v2.181.0|sha256:1e13a79f256dacfa44129d90efd1f69fa4905711198c49d74d4f3227a011f5d2"
  "REST|supabase/postgrest:v12.2.9|sha256:3909ac0fe3d705a498c7ffbe96c1d8a02637aee214a24f0d1f57e93187c548cf|postgrest/postgrest:v12.2.9"
  "STORAGE|supabase/storage-api:v1.25.3|sha256:5d12f8a449c09c0a0a1dae97c9d1dcc907aeeb06a6d74e432243eabc8c61c47c"
)
images_env="$state/images.env"

local_env() {
  [ -f "$state/.env" ] || { echo "stack local ausente (rode a fase up)"; exit 1; }
  set -a; . "$state/.env"; [ -f "$state/demo.env" ] && . "$state/demo.env"; set +a
  export ARANDU_ENV=demo ARANDU_DEMO_CONFIRM=local SUPABASE_URL=https://localhost:8443 \
    SUPABASE_ANON_KEY="$ANON_KEY" SUPABASE_SERVICE_ROLE_KEY="$SERVICE_KEY" \
    ARANDU_DEMO_APP_URL=https://localhost:4443 ARANDU_DEMO_REST_URL=http://127.0.0.1:3000 PILOT_APP_URL=https://localhost:4443 \
    PILOT_DB_URL="postgresql://postgres:${PGPW}@localhost:54322/postgres" \
    NODE_EXTRA_CA_CERTS="$state/cert.pem"
  unset VERCEL_ENV VERCEL_URL
  node "$here/assert-local.mjs" "$phase"
}

# O limitador de tentativas de login do app é por processo fora da Vercel
# (api/[...path].js). As fases se autenticam muitas vezes a partir do mesmo IP;
# cada fase começa com o app reiniciado pelo caminho oficial, como um deploy
# novo, em vez de afrouxar o limite.
fresh_app() { bash "$root/scripts/demo/local.sh" app; }

mem_mb() { awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo; }
disk_gb() { df -Pk "${1:-$root}" | awk 'NR==2 {print int($4/1048576)}'; }
resources() {
  echo "memória disponível: $(mem_mb) MB · disco livre: $(disk_gb) GB · CPUs: $(nproc)"
  docker stats --no-stream --format '  {{.Name}} cpu={{.CPUPerc}} mem={{.MemUsage}}' 2>/dev/null || echo '  docker stats indisponível'
}

case "$phase" in
  preflight)
    node "$here/resources.mjs" | tee "$out/preflight.txt"
    docker version --format 'Docker {{.Server.Version}}'; docker compose version; psql --version
    command -v age >/dev/null 2>&1 || { echo "age indisponível; recovery faz parte do ensaio" >&2; exit 1; }
    command -v age-keygen >/dev/null 2>&1 || { echo "age-keygen indisponível; recovery faz parte do ensaio" >&2; exit 1; }
    node_version="$(node -p 'process.versions.node')"
    echo "Node.js $node_version"
    [ "${node_version%%.*}" = 24 ] || { echo "Node.js 24 é obrigatório para o ensaio" >&2; exit 1; }
    ;;
  images)
    # Recheck immediately before pull, even when this phase is invoked alone.
    node "$here/resources.mjs" | tee "$out/pre-pull-resources.txt"
    mkdir -p "$state"; : > "$images_env"
    for entry in "${images[@]}"; do
      IFS='|' read -r key name digest hub <<< "$entry"
      chosen=""
      # ECR público primeiro (o mesmo da stack self-hosted); se recusar por cota,
      # Docker Hub com o MESMO digest. Falha de registry não é falha do Arandu,
      # mas também não é escondida: sem imagem, a fase falha.
      for ref in "public.ecr.aws/${name}@${digest}" "docker.io/${hub:-$name}@${digest}"; do
        if timeout 600 docker pull -q "$ref" >/dev/null; then chosen="$ref"; break; fi
        echo "pull recusado: $ref"
        # Capacity failure must stop before trying the same layers in another registry.
        node "$here/resources.mjs" | tee -a "$out/pre-pull-resources.txt"
      done
      [ -n "$chosen" ] || { echo "imagem indisponível: $name@$digest"; exit 1; }
      echo "PILOT_LOCAL_${key}_IMAGE=$chosen" >> "$images_env"
      echo "$key $chosen $(docker image inspect "$chosen" --format '{{.Size}}' | awk '{printf "%.0f MB", $1/1048576}')"
    done
    ;;
  up)
    set -a; . "$images_env"; set +a
    [ -d "$root/dist" ] || { echo "dist/ ausente: rode npm run build antes"; exit 1; }
    timeout 600 env PILOT_LOCAL_ARANDU_ENV=demo bash "$root/scripts/pilot-local/up.sh" | grep -v '^migration aplicada' || exit 1
    echo "installation flow: ${PILOT_LOCAL_INSTALL_FLOW:-cleanInstall}"
    echo "migrations aplicadas: $(node "$root/scripts/local-migration-plan.mjs" | wc -l)"
    bash "$root/scripts/demo/local.sh" password
    local_env; fresh_app
    for service in db auth rest storage; do
      echo "$service: $(docker compose -p arandu-pilot-local ps "$service" --format '{{.Image}} {{.State}} {{.Health}}')"
    done
    resources
    ;;
  smoke) local_env; timeout 300 node "$here/smoke.mjs" ;;
  materialize-identities) local_env; export ARANDU_DEMO_IMPORT_TARGET=disposable-local; timeout 180 node "$here/materialize-identities.mjs" ;;
  # ARA-58: ingestão do SGS REAL pela rota existente do cron (a mesma do Vercel), antes dos seeds. Indisponibilidade do BCB é
  # declarada no relatório (a categoria CDI deixa de ser dada como coberta); falha da rota em si reprova a fase.
  sgs)
    local_env; fresh_app
    http="$(curl -sk --max-time 120 -o "$out/sgs-ingestion.raw.json" -w '%{http_code}' -H "Authorization: Bearer $CRON_SECRET" https://localhost:4443/api/jobs/sgs || true)"
    [ -f "$out/sgs-ingestion.raw.json" ] || : > "$out/sgs-ingestion.raw.json"
    node "$here/economic-coverage.mjs" sgs "${http:-000}" "$out/sgs-ingestion.raw.json" "$out/sgs-ingestion.json"
    ;;
  coverage) CI_DEMO_SGS_INGESTION="$out/sgs-ingestion.json" node "$here/economic-coverage.mjs" report "$out/seed-check.txt" "$out/economic-coverage.json" ;;
  seed) local_env; fresh_app; timeout 1500 node "$root/scripts/demo/seed.mjs" --reset ;;
  seed-pool)
    local_env; fresh_app
    export ARANDU_SEED_PROFILE_DIR="${ARANDU_SEED_PROFILE_DIR:-$out/seed-profile}"
    timeout 1500 node "$here/seed-pool.mjs"
    ;;
  check) local_env; fresh_app; timeout 300 node "$root/scripts/demo/seed.mjs" --check ;;
  # Protótipo preservado para pesquisa manual; restore v2 recusa SQL não autenticado.
  # O workflow não captura nem restaura a fixture.
  fixture-capture) local_env; timeout 300 node "$here/fixture.mjs" capture "${CI_DEMO_FIXTURE_DIR:?}" ;;
  fixture-restore) local_env; timeout 300 node "$here/fixture.mjs" restore "${CI_DEMO_FIXTURE_DIR:?}"; fresh_app ;;
  pool)
    local_env; fresh_app
    # Two existing desktop suites consume two workspaces each. Keep the real
    # seed, quotas and admission RPC; never substitute metadata-only fixtures.
    timeout 2100 node "$root/scripts/demo/workspaces.mjs" provision --count=4 --concurrency=4
    node "$here/verify-pool.mjs"
    ;;
  verify-pool) local_env; node "$here/verify-pool.mjs" ;;
  e2e)
    project="${2:?projeto do Playwright (demo-desktop|demo-mobile)}"
    local_env; fresh_app
    export ARANDU_DEMO_ENTRY_E2E=1 ARANDU_DEMO_WORKSPACE_E2E=1
    export PLAYWRIGHT_JSON_OUTPUT_FILE="$state/playwright-${project}.json"
    export PLAYWRIGHT_HTML_OUTPUT_DIR="$root/reports/playwright-demo" PLAYWRIGHT_HTML_OPEN=never
    # Só Chromium, um worker, sem trace (o trace guardaria cookies de sessão).
    timeout 900 npx playwright test --config playwright.demo.config.js --project "$project" --workers 1 --trace off --reporter=list,json,html
    if [ "$project" = demo-desktop ]; then node "$here/assert-visitor-e2e.mjs" "$PLAYWRIGHT_JSON_OUTPUT_FILE"; fi
    resources
    ;;
  journey)
    local_env; fresh_app
    PILOT_REPORT="$out/journey.md" timeout 900 node "$root/scripts/pilot-local/journey.mjs"
    timeout 300 node "$here/operating-journey.mjs"
    ;;
  platform)
    local_env; fresh_app
    status=0
    PILOT_REPORT="$state/platform-journey.json" timeout 900 node "$root/scripts/pilot-local/platform-journey.mjs" > "$state/platform-journey.txt" 2>&1 || status=$?
    node "$here/sanitize.mjs" "$out/platform" "$state/platform-journey.json" "$state/platform-journey.txt"
    cat "$out/platform/platform-journey.txt"
    exit "$status"
    ;;
  adversarial)
    # Escreve na Demo efêmera (contratos, votos e aditivos sintéticos): roda por último.
    local_env; fresh_app
    ADVERSARIAL_REPORT="$out/adversarial.md" timeout 600 node "$here/adversarial.mjs"
    ;;
  evidence)
    # Logs dos serviços (só as últimas linhas) e do app, sanitizados.
    for service in db auth rest storage; do
      docker compose -p arandu-pilot-local logs --no-color --tail 300 "$service" > "$state/$service.log" 2>&1 || echo "logs de $service indisponíveis"
    done
    node "$here/sanitize.mjs" "$out/logs" "$state/app.log" "$state/gateway.log" "$state/db.log" "$state/auth.log" "$state/rest.log" "$state/storage.log"
    if [ -d "$out/seed-profile" ]; then
      node "$root/scripts/demo/profile-report.mjs" "$out/seed-profile"
    fi
    [ -f "$images_env" ] && cp "$images_env" "$out/images.env"
    resources | tee "$out/resources-final.txt"
    ;;
  recovery)
    # Ensaio de recovery completo sobre a Demo semeada (só dados sintéticos):
    # banco + binários do Storage num Supabase descartável separado, com os
    # negativos e a prova de que restaurar só o banco falha. Somente leitura na
    # origem; destino e backup são apagados ao final (scripts/pilot-restore-drill.sh).
    local_env
    set -a; . "$images_env"; set +a
    command -v age >/dev/null && command -v age-keygen >/dev/null || { echo "age ausente (necessário para o ciphertext)"; exit 1; }
    rm -f "$root/reports/pilot-restore-drill.json"
    status=0
    PILOT_DRILL_STORAGE_BINARIES=1 PILOT_DRILL_PG_FROM_IMAGE=1 PILOT_DRILL_DB_IMAGE="$PILOT_LOCAL_DB_IMAGE" \
      timeout 900 bash "$root/scripts/pilot-restore-drill.sh" || status=$?
    [ -f "$root/reports/pilot-restore-drill.json" ] && cp "$root/reports/pilot-restore-drill.json" "$out/recovery-drill.json"
    exit "$status"
    ;;
  down)
    bash "$root/scripts/pilot-local/down.sh"
    left="$(docker ps -aq --filter label=com.docker.compose.project=arandu-pilot-local | wc -l)"
    echo "containers restantes do projeto: $left"; [ "$left" = 0 ]
    ;;
  *) echo "uso: bash scripts/ci-demo/run.sh preflight|images|up|smoke|seed|check|fixture-capture|fixture-restore|e2e <projeto>|journey|platform|adversarial|sgs|coverage|evidence|down"; exit 2 ;;
esac

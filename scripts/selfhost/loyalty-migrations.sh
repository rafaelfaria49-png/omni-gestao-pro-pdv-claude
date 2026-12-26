#!/usr/bin/env bash
# OMNI LOYALTY (#474) — migrations do Clube/estoque em banco real, a partir da ESTAÇÃO de operação.
#
#   OMNI_MIGRATION_DIRECT_URL=<url owner, porta 5432> scripts/selfhost/loyalty-migrations.sh check
#   ... backup <arquivo.dump>
#   ... OMNI_CONFIRM_LOYALTY_MIGRATIONS=apply-5 scripts/selfhost/loyalty-migrations.sh apply
#   ... verify
#
# Por que não `prisma migrate deploy`: em produção a P03 (20261116090000_identificadores_etiquetas_p03)
# continua pendente de propósito (feature desligada) e o deploy a aplicaria junto. Aqui cada uma das 5
# migrations roda em transação própria via psql (owner, lock_timeout curto) e depois é registrada com
# `prisma migrate resolve --applied` (checksum do arquivo no checkout; CRLF no Windows — nenhuma ferramenta
# de deploy compara checksum de migration aplicada, ver FIDELIZACAO_JANELA_UNICA_SP.md).
#
# Requisitos: checkout no SHA da release, Docker (imagem postgres:17 para psql/pg_dump) e node/npx.
# OMNI_MIGRATION_DOCKER_URL (opcional): mesma base vista de dentro do container (ensaio local).
# Nunca imprime a URL. Ensaiado sobre cópia restaurada de produção (FIDELIZACAO_RELEASE_RUNBOOK §0.1).
set -euo pipefail

MIGRATIONS=(
  20261213100000_stock_variant_scope_key
  20261213103000_omni_stock_position_foundation
  20261213113000_omni_stock_atomic_holds
  20261214090000_omni_loyalty_foundation
  20261216090000_omni_loyalty_portal_and_offers
)
ALLOWED_REMAINING=(20261116090000_identificadores_etiquetas_p03)

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
cd "$ROOT"
: "${OMNI_MIGRATION_DIRECT_URL:?defina OMNI_MIGRATION_DIRECT_URL (owner, conexão direta)}"
export PGURL="$OMNI_MIGRATION_DIRECT_URL"
HOST_ROOT=$(pwd -W 2>/dev/null || pwd)
log() { printf '[loyalty-migrations] %s\n' "$*"; }
die() { printf '[loyalty-migrations] ERRO: %s\n' "$*" >&2; exit 1; }

pg() { # pg <comando...> — roda psql/pg_dump da imagem postgres:17 com o repo montado só-leitura
  # OMNI_PG_NATIVE_BIN=<pasta com psql/pg_dump 17>: mesmos comandos com os binários locais (sem Docker);
  # /migrations e /out viram as pastas reais do checkout e do backup.
  if [ -n "${OMNI_PG_NATIVE_BIN:-}" ]; then
    local args=() a
    for a in "$@"; do
      a=${a//\/migrations\//$ROOT/prisma/migrations/}
      a=${a//\/out\//${OUT_DIR:-$ROOT}/}
      args+=("$a")
    done
    PGURL="$PGURL" PGOPTIONS='-c lock_timeout=5s -c statement_timeout=180s' \
      PATH="$OMNI_PG_NATIVE_BIN:$PATH" "${args[@]}"
    return
  fi
  MSYS_NO_PATHCONV=1 docker run --rm -i -e PGURL="${OMNI_MIGRATION_DOCKER_URL:-$PGURL}" \
    -e PGOPTIONS='-c lock_timeout=5s -c statement_timeout=180s' \
    -v "$HOST_ROOT/prisma/migrations:/migrations:ro" -v "${OUT_DIR:-$HOST_ROOT}:/out" postgres:17 "$@"
}
prisma_env() { DATABASE_URL="$PGURL" DIRECT_URL="$PGURL" npx --no-install prisma "$@"; }

pending() { # lista as migrations pendentes segundo o Prisma (só leitura)
  { prisma_env migrate status 2>&1 || true; } | awk '/have not yet been applied/{f=1;next} f&&/^[0-9]{14}_/{print $1} f&&/^$/{if(n++)f=0}'
}

expect_pending() { # expect_pending <lista esperada...>
  local got want
  got=$(pending | sort | tr '\n' ' ')
  want=$(printf '%s\n' "$@" | sort | tr '\n' ' ')
  [ "$got" = "$want" ] || die "pendentes inesperadas. esperado: [$want] obtido: [$got]"
  log "pendentes conferidas: ${got:-nenhuma}"
}

case "${1:-}" in
  check)
    expect_pending "${MIGRATIONS[@]}" "${ALLOWED_REMAINING[@]}"
    pg sh -c 'psql "$PGURL" -At -v ON_ERROR_STOP=1 -c "begin read only" \
      -c "select '\''server '\'' || current_setting('\''server_version'\'')" \
      -c "select '\''user '\'' || current_user" \
      -c "select '\''loyalty/stock tables '\'' || count(*) from pg_tables where schemaname='\''public'\'' and (tablename like '\''loyalty\_%'\'' or tablename like '\''stock\_%'\'')" \
      -c "select '\''active sessions '\'' || count(*) from pg_stat_activity where datname=current_database() and state <> '\''idle'\'' and pid <> pg_backend_pid()" \
      -c "rollback"'
    log "check OK (nenhuma escrita)"
    ;;
  backup)
    out=${2:?informe o arquivo de saída .dump}
    OUT_DIR=$(cd "$(dirname "$out")" && (pwd -W 2>/dev/null || pwd)); name=$(basename "$out")
    OUT_DIR="$OUT_DIR" pg sh -c "pg_dump \"\$PGURL\" -Fc --no-owner --no-privileges -f /out/$name && pg_restore -l /out/$name | grep -c 'TABLE DATA'" \
      | { read -r n; log "backup $out: $n tabelas com dados"; }
    [ -s "$out" ] || die "backup vazio"
    ;;
  apply)
    [ "${OMNI_CONFIRM_LOYALTY_MIGRATIONS:-}" = "apply-5" ] || die "confirme com OMNI_CONFIRM_LOYALTY_MIGRATIONS=apply-5"
    expect_pending "${MIGRATIONS[@]}" "${ALLOWED_REMAINING[@]}"
    for m in "${MIGRATIONS[@]}"; do
      start=$(date +%s)
      pg sh -c 'psql "$PGURL" -q -v ON_ERROR_STOP=1 -1 -f "/migrations/$1/migration.sql"' _ "$m" >/dev/null \
        || die "$m falhou (transação revertida; as anteriores continuam aplicadas — ver runbook §0.1)"
      prisma_env migrate resolve --applied "$m" >/dev/null || die "resolve de $m falhou (SQL já aplicado)"
      log "$m aplicada e registrada em $(( $(date +%s) - start )) s"
    done
    expect_pending "${ALLOWED_REMAINING[@]}"
    ;;
  verify)
    expect_pending "${ALLOWED_REMAINING[@]}"
    pg sh -c 'psql "$PGURL" -At -v ON_ERROR_STOP=1 -c "begin read only" \
      -c "select '\''tables '\'' || count(*) from pg_tables where schemaname='\''public'\'' and (tablename like '\''loyalty\_%'\'' or tablename like '\''stock\_%'\'')" \
      -c "select '\''rls on '\'' || count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='\''public'\'' and c.relkind='\''r'\'' and c.relrowsecurity and (c.relname like '\''loyalty\_%'\'' or c.relname like '\''stock\_%'\'')" \
      -c "select '\''policies '\'' || count(*) from pg_policies where policyname='\''omni_runtime_access'\''" \
      -c "select '\''legacy fences '\'' || count(*) from pg_trigger where tgname in ('\''stock_atomic_product_fence'\'','\''stock_atomic_depot_balance_fence'\'','\''stock_atomic_legacy_ledger_fence'\'')" \
      -c "select '\''cohorts '\'' || count(*) from stock_atomic_cohorts" \
      -c "select '\''loyalty programs '\'' || count(*) from loyalty_programs" \
      -c "select '\''variant scope index '\'' || count(*) from pg_indexes where indexname='\''vestuario_variantes_id_storeId_produtoId_key'\''" \
      -c "rollback"'
    ;;
  *) die "uso: $0 check | backup <arquivo.dump> | apply | verify" ;;
esac

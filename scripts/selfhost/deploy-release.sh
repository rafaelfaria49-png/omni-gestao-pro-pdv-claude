#!/usr/bin/env bash
# OmniGestão Pro — publicação self-host com rollback automático (GOAL INFRA-OMNI-AWS-STAGING-005).
#
# Uso (no servidor, como root):
#   deploy-release.sh publish <pacote.tar.gz> <pacote.tar.gz.sha256>
#   deploy-release.sh rollback            # volta para a release anterior a `current`
#   deploy-release.sh status
#   deploy-release.sh applied                    # lista migrations aplicadas (leitura, READ ONLY)
#   deploy-release.sh check <dir-alvo> [<dir-origem>]   # só a trava de schema, sem trocar nada
#
# O pacote é o artefato do workflow `selfhost-linux-release.yml` (nunca compilado no servidor).
# Não executa migration nem escreve no banco: troca o symlink, ajusta OMNI_GIT_COMMIT_SHA no
# runtime.env (o preflight exige igualdade com RELEASE.json), reinicia e confere /api/version.
# Se o health check falhar, volta sozinho para a release anterior.
set -euo pipefail

ROOT=/srv/omni-gestao
RELEASES=$ROOT/releases
ENV_FILE=/etc/omni-gestao/runtime.env
SERVICE=omni-gestao
KEEP=5
HEALTH_URL=http://127.0.0.1:3000/api/version

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*"; }
die() { log "ERRO: $*"; exit 1; }
[ "$(id -u)" = 0 ] || die "rode como root"

current_release() { readlink -e "$ROOT/current" 2>/dev/null || true; }
release_sha() { jq -r '.commit // .gitCommitSha // empty' "$1/RELEASE.json"; }

set_env_sha() {
  local sha=$1 tmp
  [[ $sha =~ ^[0-9a-f]{40}$ ]] || die "SHA inválido no RELEASE.json"
  tmp=$(mktemp)
  grep -v '^OMNI_GIT_COMMIT_SHA=' "$ENV_FILE" > "$tmp" || true
  echo "OMNI_GIT_COMMIT_SHA=$sha" >> "$tmp"
  install -o root -g omni -m 0640 "$tmp" "$ENV_FILE"; rm -f "$tmp"
}

# --- Trava de consistência código × schema (GOAL INFRA-OMNI-PRODUCTION-READINESS-006) -------------
# Nunca escreve no banco: lê _prisma_migrations numa transação READ ONLY com a DIRECT_URL do runtime.
# `set local role none`: o login restrito da loja entra como omni_runtime_v2, que não lê esse histórico; quem lê é o
# próprio login (docs/deploy/selfhost/LOJA_LOGIN_RESTRITO.md). Para o login dono não muda nada.
# Recusa (1) colocar no ar código que conhece migration ainda não aplicada (código à frente do schema
# quebra telas), salvo as listadas em OMNI_MIGRATIONS_ALLOWED_PENDING (feature desligada, decisão
# registrada); (2) voltar para código que não conhece uma migration CONTRACT já aplicada (rollback
# atravessando drop/rename). Migrations aditivas aplicadas e desconhecidas do alvo são permitidas.
env_value() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1 | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"; }

applied_migrations() {
  local url; url=$(env_value DIRECT_URL); [ -n "$url" ] || url=$(env_value DATABASE_URL)
  [ -n "$url" ] || return 1
  # psql não aceita parâmetros do Prisma (pgbouncer, connection_limit...): mantém só os de libpq.
  local base=${url%%\?*} q=${url#*\?} keep=() kv
  [ "$q" != "$url" ] || q=
  IFS='&' read -ra parts <<<"$q"
  for kv in "${parts[@]}"; do case ${kv%%=*} in sslmode|channel_binding|connect_timeout|options) keep+=("$kv");; esac; done
  url=$base; [ ${#keep[@]} -eq 0 ] || url="$base?$(IFS='&'; echo "${keep[*]}")"
  PGCONNECT_TIMEOUT=10 psql "$url" -qAtX -v ON_ERROR_STOP=1 \
    -c "begin transaction read only" \
    -c "set local role none" \
    -c "select migration_name from _prisma_migrations where finished_at is not null and rolled_back_at is null order by 1" \
    -c "commit" 2>/dev/null
}

schema_guard() {
  local target=$1 cur=${2:-} applied allowed missing=() crossing=() m
  [ "${OMNI_SKIP_SCHEMA_GUARD:-}" != 1 ] || { log "AVISO: trava de schema ignorada (OMNI_SKIP_SCHEMA_GUARD=1)"; return 0; }
  jq -e '.migrationSet | type == "array"' "$target/RELEASE.json" >/dev/null 2>&1 \
    || die "release $(basename "$target") sem inventário de migrations (pacote anterior ao GOAL 006); use OMNI_SKIP_SCHEMA_GUARD=1 só com verificação manual"
  applied=$(applied_migrations) || die "não foi possível ler _prisma_migrations (somente leitura); nada foi alterado"
  allowed=$(env_value OMNI_MIGRATIONS_ALLOWED_PENDING | tr ', ' '\n\n')
  while read -r m; do
    [ -n "$m" ] || continue
    grep -qxF "$m" <<<"$applied" && continue
    grep -qxF "$m" <<<"$allowed" && { log "pendente permitida: $m"; continue; }
    missing+=("$m")
  done < <(jq -r '.migrationSet[]' "$target/RELEASE.json")
  [ ${#missing[@]} -eq 0 ] || die "código à frente do schema: $(basename "$target") precisa de ${missing[*]} (aplicar a migration antes, pelo fluxo de MIGRATIONS.md)"
  if [ -n "$cur" ] && [ -f "$cur/RELEASE.json" ]; then
    while read -r m; do
      [ -n "$m" ] || continue
      grep -qxF "$m" <<<"$applied" || continue
      jq -e --arg m "$m" '.migrationSet | index($m)' "$target/RELEASE.json" >/dev/null || crossing+=("$m")
    done < <(jq -r '.contractMigrations[]? // empty' "$cur/RELEASE.json")
    [ ${#crossing[@]} -eq 0 ] || die "rollback atravessaria migration CONTRACT já aplicada: ${crossing[*]} (o código de $(basename "$target") não a tolera)"
  fi
  log "schema OK para $(basename "$target"): $(jq '.migrationSet | length' "$target/RELEASE.json") migrations conhecidas, todas aplicadas ou permitidas"
}

switch_to() {
  local dir=$1
  set_env_sha "$(release_sha "$dir")"
  ln -sfn "$dir" "$ROOT/current.new" && mv -T "$ROOT/current.new" "$ROOT/current"
  # Falha de start (ex.: preflight recusando o datasource) não pode abortar o script sob `set -e`:
  # quem decide é o health check, que dispara a volta automática.
  systemctl restart "$SERVICE" || log "systemctl restart falhou para $(basename "$dir")"
}

healthy() {
  local dir=$1 want i body
  want=$(jq -r '.buildId // empty' "$dir/RELEASE.json")
  for i in $(seq 1 30); do
    body=$(curl -fsS --max-time 3 "$HEALTH_URL" 2>/dev/null || true)
    if [ -n "$body" ] && { [ -z "$want" ] || grep -q "\"$want\"" <<<"$body"; }; then return 0; fi
    sleep 2
  done
  return 1
}

prune() {
  local cur; cur=$(current_release)
  ls -1dt "$RELEASES"/*/ 2>/dev/null | sed 's#/$##' | tail -n +$((KEEP + 1)) | while read -r d; do
    [ "$d" = "$cur" ] || { log "removendo release antiga $(basename "$d")"; rm -rf "$d"; }
  done
}

previous_release() {
  local cur; cur=$(current_release)
  ls -1dt "$RELEASES"/*/ 2>/dev/null | sed 's#/$##' | { grep -vx "$cur" || true; } | awk "NR==1"
}

case "${1:-}" in
  publish)
    pkg=${2:?pacote .tar.gz}; sum=${3:?arquivo .sha256}
    (cd "$(dirname "$pkg")" && sha256sum -c "$(basename "$sum")") || die "SHA-256 não confere"
    list=$(tar -tzf "$pkg")   # lista inteira: head/grep -q em pipe dão SIGPIPE com pipefail
    top=$(awk -F/ "NR==1{print \$1}" <<<"$list")
    [[ $top =~ ^[0-9a-f]{12}$ ]] || die "estrutura inesperada no pacote ($top)"
    [ ! -e "$RELEASES/$top" ] || die "release $top já existe (use rollback/status)"
    if grep -E '(^|/)\.env' <<<"$list" >/dev/null; then die "pacote contém .env"; fi
    tar -C "$RELEASES" -xzf "$pkg"; chown -R omni:omni "$RELEASES/$top"
    prev=$(current_release)
    # Trava antes de qualquer troca; se recusar, remove a pasta extraída (nada mudou no ar).
    ( schema_guard "$RELEASES/$top" "$prev" ) || { rm -rf "${RELEASES:?}/$top"; exit 1; }
    log "publicando $top (anterior: ${prev:+$(basename "$prev")})"
    switch_to "$RELEASES/$top"
    if healthy "$RELEASES/$top"; then
      log "OK $top no ar"; prune
    else
      log "health check falhou em $top"
      if [ -n "$prev" ]; then
        log "rollback automático para $(basename "$prev")"; switch_to "$prev"
        healthy "$prev" && log "rollback OK" || log "rollback também falhou: ver journalctl -u $SERVICE"
      fi
      exit 1
    fi ;;
  rollback)
    prev=$(previous_release); [ -n "$prev" ] || die "não há release anterior"
    cur=$(current_release)
    schema_guard "$prev" "$cur"
    log "rollback para $(basename "$prev")"; switch_to "$prev"
    if healthy "$prev"; then log "rollback OK"; else
      log "rollback falhou em $(basename "$prev") (ver journalctl -u $SERVICE); voltando para $(basename "$cur")"
      switch_to "$cur"; healthy "$cur" && log "restaurado $(basename "$cur")" || log "restauração também falhou"
      exit 1
    fi ;;
  applied)
    applied_migrations || die "não foi possível ler _prisma_migrations" ;;
  check)
    t=${2:?pasta da release}; schema_guard "$t" "${3:-$(current_release)}" ;;
  status)
    log "current: $(basename "$(current_release)")"; ls -1t "$RELEASES"
    curl -fsS --max-time 3 "$HEALTH_URL" && echo
    systemctl --no-pager --lines=0 status "$SERVICE" | head -n 3 ;;
  *) die "uso: $0 publish <pkg> <sha256> | rollback | check <dir> | applied | status" ;;
esac

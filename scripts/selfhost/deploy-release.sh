#!/usr/bin/env bash
# OmniGestão Pro — publicação self-host com rollback automático (GOAL INFRA-OMNI-AWS-STAGING-005).
#
# Uso (no servidor, como root):
#   deploy-release.sh publish <pacote.tar.gz> <pacote.tar.gz.sha256>
#   deploy-release.sh rollback            # volta para a release anterior a `current`
#   deploy-release.sh status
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
    log "rollback para $(basename "$prev")"; switch_to "$prev"
    if healthy "$prev"; then log "rollback OK"; else
      log "rollback falhou em $(basename "$prev") (ver journalctl -u $SERVICE); voltando para $(basename "$cur")"
      switch_to "$cur"; healthy "$cur" && log "restaurado $(basename "$cur")" || log "restauração também falhou"
      exit 1
    fi ;;
  status)
    log "current: $(basename "$(current_release)")"; ls -1t "$RELEASES"
    curl -fsS --max-time 3 "$HEALTH_URL" && echo
    systemctl --no-pager --lines=0 status "$SERVICE" | head -n 3 ;;
  *) die "uso: $0 publish <pkg> <sha256> | rollback | status" ;;
esac

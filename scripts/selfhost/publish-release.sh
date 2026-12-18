#!/usr/bin/env bash
# OmniGestão Pro — publica no servidor self-host o pacote de um run do workflow
# `selfhost-linux-release.yml` (GOALs INFRA-OMNI-AWS-STAGING-005 / PRODUCTION-READINESS-006).
#
# Uso (máquina com `gh` autenticado e a chave SSH do alvo):
#   scripts/selfhost/publish-release.sh <staging|production> <run-id>
#   scripts/selfhost/publish-release.sh <staging|production> rollback | status | applied
#
# O servidor baixa o artefato direto do GitHub por uma URL assinada de curta duração
# (nenhum token vai para o servidor), confere o SHA-256 e chama `omni-deploy`, que confere
# código × schema (READ ONLY), troca o symlink, reinicia e volta sozinho se o health check falhar.
# Não compila, não executa migration, não lê segredos.
#
# Produção, além disso, exige: artefato gerado com deploy_env=production; commit contido em
# origin/main; OMNI_PRODUCTION_SSH explícito (sem padrão); OMNI_CONFIRM_PRODUCTION=<sha12>.
set -euo pipefail

TARGET=${1:-}; shift || true
case "$TARGET" in
  staging)
    HOST=${OMNI_STAGING_SSH:-ubuntu@staging.omnigestaopro.tech}
    KEY=${OMNI_STAGING_KEY:-$HOME/.ssh/omni_staging_ed25519}
    SUFFIX=-linux-x64-preview ;;
  production)
    HOST=${OMNI_PRODUCTION_SSH:?defina OMNI_PRODUCTION_SSH (ex.: ubuntu@app.omnigestaopro.tech)}
    KEY=${OMNI_PRODUCTION_KEY:-$HOME/.ssh/omni_production_ed25519}
    SUFFIX=-linux-x64-production ;;
  *) echo "uso: $0 <staging|production> <run-id> | rollback | status | applied" >&2; exit 2 ;;
esac
REPO=${OMNI_REPO:-$(gh repo view --json nameWithOwner -q .nameWithOwner)}
ssh_() { ssh -i "$KEY" -o BatchMode=yes "$HOST" "$@"; }

case "${1:-}" in
  rollback|status|applied) ssh_ sudo /usr/local/sbin/omni-deploy "$1"; exit ;;
  ''|-*) echo "uso: $0 $TARGET <run-id> | rollback | status | applied" >&2; exit 2 ;;
esac

RUN=$1
[ "$(gh run view "$RUN" -R "$REPO" --json conclusion -q .conclusion)" = success ] || { echo "run $RUN não concluiu com sucesso" >&2; exit 1; }
read -r ART_ID ART_NAME < <(gh api "repos/$REPO/actions/runs/$RUN/artifacts" \
  -q '.artifacts[] | select(.name|startswith("omni-selfhost-")) | select(.expired|not) | "\(.id) \(.name)"' | head -n1)
[ -n "${ART_ID:-}" ] || { echo "artefato do run $RUN não encontrado ou expirado: rode o workflow de novo" >&2; exit 1; }
case "$ART_NAME" in *"$SUFFIX") ;; *) echo "artefato $ART_NAME não serve para $TARGET (esperado *$SUFFIX)" >&2; exit 1 ;; esac

if [ "$TARGET" = production ]; then
  SHA=$(gh run view "$RUN" -R "$REPO" --json headSha -q .headSha)
  git fetch -q origin main
  git merge-base --is-ancestor "$SHA" origin/main || { echo "commit ${SHA:0:12} não está na origin/main: produção só recebe código da main" >&2; exit 1; }
  [ "${OMNI_CONFIRM_PRODUCTION:-}" = "${SHA:0:12}" ] || { echo "confirme com OMNI_CONFIRM_PRODUCTION=${SHA:0:12}" >&2; exit 1; }
fi

# URL assinada (expira em ~1 min); só ela vai para o servidor.
# `gh api` segue o redirect; curl sem -L devolve o 302 com a URL assinada. O token não sai daqui.
URL=$(curl -sS -o /dev/null -D - -H "Authorization: Bearer $(gh auth token)" -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/$REPO/actions/artifacts/$ART_ID/zip" | tr -d '\r' | awk 'tolower($1)=="location:"{print $2; exit}')
[ -n "$URL" ] || { echo "não foi possível obter a URL do artefato" >&2; exit 1; }

echo "publicando $ART_NAME (run $RUN) em $HOST ($TARGET)"
ssh_ "set -euo pipefail; D=\$(mktemp -d); trap 'rm -rf \$D' EXIT
  curl -fsSL --max-time 300 -o \$D/a.zip '$URL'
  cd \$D && unzip -q a.zip && rm a.zip
  sudo /usr/local/sbin/omni-deploy publish \$D/*.tar.gz \$D/*.tar.gz.sha256"

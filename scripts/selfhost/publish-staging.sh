#!/usr/bin/env bash
# OmniGestão Pro — publica no staging self-host o pacote de um run do workflow
# `selfhost-linux-release.yml` (GOAL INFRA-OMNI-AWS-STAGING-005).
#
# Uso (máquina com `gh` autenticado e chave SSH do staging):
#   scripts/selfhost/publish-staging.sh <run-id>          # publica
#   scripts/selfhost/publish-staging.sh rollback          # volta para a release anterior
#   scripts/selfhost/publish-staging.sh status
#
# O servidor baixa o artefato direto do GitHub por uma URL assinada de curta duração
# (nenhum token vai para o servidor), confere o SHA-256 e chama `omni-deploy`, que troca
# o symlink, reinicia e faz rollback automático se o health check falhar.
# Não compila, não executa migration, não lê segredos.
set -euo pipefail

HOST=${OMNI_STAGING_SSH:-ubuntu@staging.omnigestaopro.tech}
KEY=${OMNI_STAGING_KEY:-$HOME/.ssh/omni_staging_ed25519}
REPO=${OMNI_REPO:-$(gh repo view --json nameWithOwner -q .nameWithOwner)}
ssh_() { ssh -i "$KEY" -o BatchMode=yes "$HOST" "$@"; }

case "${1:-}" in
  rollback) ssh_ sudo /usr/local/sbin/omni-deploy rollback; exit ;;
  status)   ssh_ sudo /usr/local/sbin/omni-deploy status; exit ;;
  ''|-*)    echo "uso: $0 <run-id> | rollback | status" >&2; exit 2 ;;
esac

RUN=$1
[ "$(gh run view "$RUN" -R "$REPO" --json conclusion -q .conclusion)" = success ] || { echo "run $RUN não concluiu com sucesso" >&2; exit 1; }
read -r ART_ID ART_NAME < <(gh api "repos/$REPO/actions/runs/$RUN/artifacts" \
  -q '.artifacts[] | select(.name|startswith("omni-selfhost-")) | select(.expired|not) | "\(.id) \(.name)"' | head -n1)
[ -n "${ART_ID:-}" ] || { echo "artefato do run $RUN não encontrado ou expirado: rode o workflow de novo" >&2; exit 1; }
case "$ART_NAME" in *-linux-x64-*) ;; *) echo "artefato $ART_NAME não é linux-x64" >&2; exit 1 ;; esac

# URL assinada (expira em ~1 min); só ela vai para o servidor.
# `gh api` segue o redirect; curl sem -L devolve o 302 com a URL assinada. O token não sai daqui.
URL=$(curl -sS -o /dev/null -D - -H "Authorization: Bearer $(gh auth token)" -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/$REPO/actions/artifacts/$ART_ID/zip" | tr -d '\r' | awk 'tolower($1)=="location:"{print $2; exit}')
[ -n "$URL" ] || { echo "não foi possível obter a URL do artefato" >&2; exit 1; }

echo "publicando $ART_NAME (run $RUN) em $HOST"
ssh_ "set -euo pipefail; D=\$(mktemp -d); trap 'rm -rf \$D' EXIT
  curl -fsSL --max-time 300 -o \$D/a.zip '$URL'
  cd \$D && unzip -q a.zip && rm a.zip
  sudo /usr/local/sbin/omni-deploy publish \$D/*.tar.gz \$D/*.tar.gz.sha256"

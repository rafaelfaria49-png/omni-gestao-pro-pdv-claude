#!/usr/bin/env bash
# MARKETPLACE-MELI-AWS-QA-FULL-SETUP-004 — instala uma release QA já construída no CI (sem build no host).
#
# ANTES (na máquina do operador, com gh autenticado), provar a origem do artefato:
#   gh attestation verify meli-qa-runtime-linux-x64.tgz --repo rafaelfaria49-png/omni-gestao-pro-pdv-claude \
#     --signer-workflow rafaelfaria49-png/omni-gestao-pro-pdv-claude/.github/workflows/marketplace-meli.yml \
#     --deny-self-hosted-runners --format json --jq '.[].verificationResult.signature.certificate.runInvocationURI'
#   A saída precisa terminar em /actions/runs/<run-id>/attempts/N. Em PR, a atestação registra o commit de MERGE
#   (github.sha), não o head; o vínculo com o head é o run-id, conferido abaixo pela API (head_sha == SHA).
#
# No host (como ubuntu): deploy-release.sh <sha-completo> <run-id> <dir com .tgz e .sha256>
# Confere: run do workflow oficial, deste repositório, concluído com sucesso para o SHA (API pública);
# checksum; tree do checkout = tree do artefato; tarball só com .next/ e generated/prisma/, sem links nem "..".
set -euo pipefail
SHA="$1"; RUN="$2"; ART="$3"
OWNER_REPO=rafaelfaria49-png/omni-gestao-pro-pdv-claude
REPO="https://github.com/$OWNER_REPO.git"
TGZ="$ART/meli-qa-runtime-linux-x64.tgz"
[[ "$SHA" =~ ^[0-9a-f]{40}$ && "$RUN" =~ ^[0-9]{1,20}$ ]] || { echo "SHA completo e run-id numérico obrigatórios"; exit 1; }
DEST="/srv/omni-meli-qa/releases/$SHA-$RUN"
STAGE="/home/ubuntu/stage/rel-$SHA-$RUN"
# /srv/omni-meli-qa é 0750 root:omni-qa: só o sudo enxerga o conteúdo.
sudo test -e "$DEST" && { echo "RELEASE_JA_EXISTE (não sobrescreve a release em uso)"; exit 1; }

# 1. Origem: run público do workflow oficial, sucesso, mesmo head e mesmo repositório (sem forks).
curl -fsS -m 20 -H "Accept: application/vnd.github+json" "https://api.github.com/repos/$OWNER_REPO/actions/runs/$RUN" |
  node -e '
    let s = ""; process.stdin.on("data", (c) => (s += c)).on("end", () => {
      const r = JSON.parse(s); const [sha, repo] = process.argv.slice(1)
      const ok = r.head_sha === sha && r.head_repository?.full_name === repo && r.repository?.full_name === repo &&
        r.path === ".github/workflows/marketplace-meli.yml" && r.status === "completed" && r.conclusion === "success" &&
        ["pull_request", "workflow_dispatch"].includes(r.event)
      if (!ok) { console.error("RUN_NAO_CONFERE"); process.exit(1) }
    })' "$SHA" "$OWNER_REPO"

# 2. Integridade e conteúdo do tarball.
(cd "$ART" && sha256sum -c meli-qa-runtime-linux-x64.tgz.sha256 >/dev/null) || { echo "CHECKSUM_DIVERGENTE"; exit 1; }
if tar -tzvf "$TGZ" | awk '{print substr($1,1,1)}' | grep -qv '^[d-]'; then echo "TARBALL_COM_LINKS"; exit 1; fi
if tar -tzf "$TGZ" | grep -Ev '^(\.next|generated/prisma)(/|$)' | grep -q .; then echo "TARBALL_FORA_DO_ESCOPO"; exit 1; fi
if tar -tzf "$TGZ" | grep -Eq '(^|/)\.\.(/|$)|^/'; then echo "TARBALL_COM_CAMINHO_INSEGURO"; exit 1; fi

# 3. Código do commit exato e conferência da tree.
rm -rf "$STAGE"
git clone -q --filter=blob:none --no-checkout "$REPO" "$STAGE"
git -C "$STAGE" checkout -q "$SHA"
MANIFEST=$(tar -xzOf "$TGZ" .next/QA_SOURCE_COMMIT)
TREE=$(git -C "$STAGE" rev-parse 'HEAD^{tree}')
grep -qx "head=$SHA" <<<"$MANIFEST" && grep -qx "tree=$TREE" <<<"$MANIFEST" || { echo "ARTEFATO_DE_OUTRA_ARVORE"; exit 1; }
(cd "$STAGE" && npm ci --ignore-scripts --no-audit --no-fund --loglevel=error >/dev/null)
tar -xzf "$TGZ" --no-same-owner -C "$STAGE" .next generated/prisma
rm -rf "$STAGE/.next/cache" && ln -s /var/lib/omni-meli-qa/next-cache "$STAGE/.next/cache"
rm -rf "$STAGE/.git"

# 4. Instalação somente leitura para o serviço e troca atômica do link.
sudo mv -T "$STAGE" "$DEST"
sudo chown -R root:omni-qa "$DEST"
sudo chmod -R u=rwX,g=rX,o= "$DEST"
sudo install -d -m 0750 -o omni-qa -g omni-qa /var/lib/omni-meli-qa/next-cache
sudo find /var/lib/omni-meli-qa/next-cache -mindepth 1 -delete
sudo ln -sfn "$DEST" /srv/omni-meli-qa/current.new && sudo mv -T /srv/omni-meli-qa/current.new /srv/omni-meli-qa/current
echo "RELEASE_INSTALADA $SHA run=$RUN tree=$TREE (reiniciar: sudo systemctl restart omni-meli-qa)"

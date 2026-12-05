#!/usr/bin/env bash
# MARKETPLACE-MELI-AWS-QA-FULL-SETUP-004 — instala uma release QA já construída no CI (sem build no host).
# Uso (como ubuntu): deploy-release.sh <sha-do-head> <dir-com-meli-qa-runtime-linux-x64.tgz e .sha256>
# Confere checksum, commit e tree do artefato contra o checkout; instala dependências sem scripts; troca o link atômico.
set -euo pipefail
SHA="$1"; ART="$2"
REPO=https://github.com/rafaelfaria49-png/omni-gestao-pro-pdv-claude.git
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || { echo "SHA completo obrigatório"; exit 1; }
STAGE="/home/ubuntu/stage/rel-$SHA"
DEST="/srv/omni-meli-qa/releases/$SHA"
(cd "$ART" && sha256sum -c meli-qa-runtime-linux-x64.tgz.sha256 >/dev/null) || { echo "CHECKSUM_DIVERGENTE"; exit 1; }
rm -rf "$STAGE"
git clone -q --filter=blob:none --no-checkout "$REPO" "$STAGE"
git -C "$STAGE" checkout -q "$SHA"
MANIFEST=$(tar -xzOf "$ART/meli-qa-runtime-linux-x64.tgz" .next/QA_SOURCE_COMMIT)
TREE=$(git -C "$STAGE" rev-parse 'HEAD^{tree}')
grep -qx "tree=$TREE" <<<"$MANIFEST" || { echo "ARTEFATO_DE_OUTRA_ARVORE"; exit 1; }
(cd "$STAGE" && npm ci --ignore-scripts --no-audit --no-fund --loglevel=error >/dev/null)
tar -xzf "$ART/meli-qa-runtime-linux-x64.tgz" -C "$STAGE"
rm -rf "$STAGE/.next/cache" && ln -s /var/lib/omni-meli-qa/next-cache "$STAGE/.next/cache"
rm -rf "$STAGE/.git"
sudo rm -rf "$DEST"
sudo mv "$STAGE" "$DEST"
sudo chown -R root:omni-qa "$DEST"
sudo chmod -R u=rwX,g=rX,o= "$DEST"
sudo install -d -m 0750 -o omni-qa -g omni-qa /var/lib/omni-meli-qa/next-cache
sudo ln -sfn "$DEST" /srv/omni-meli-qa/current.new && sudo mv -T /srv/omni-meli-qa/current.new /srv/omni-meli-qa/current
echo "RELEASE_INSTALADA $SHA tree=$TREE"

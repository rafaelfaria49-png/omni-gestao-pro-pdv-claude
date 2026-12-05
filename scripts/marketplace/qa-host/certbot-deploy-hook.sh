#!/bin/sh
# Instalar em /etc/letsencrypt/renewal-hooks/deploy/omni-meli-qa.sh (0755 root).
# Roda só quando o certbot emite/renova: copia o par para o diretório do serviço e reinicia o runtime.
set -eu
[ -n "${RENEWED_LINEAGE:-}" ] || exit 0
install -m 0640 -o root -g omni-qa "$RENEWED_LINEAGE/fullchain.pem" /etc/omni-meli-qa/tls/fullchain.pem
install -m 0640 -o root -g omni-qa "$RENEWED_LINEAGE/privkey.pem" /etc/omni-meli-qa/tls/privkey.pem
systemctl try-restart omni-meli-qa.service

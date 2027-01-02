#!/usr/bin/env bash
# MARKETPLACE-MELI-AWS-PUBLIC-HTTPS-005 — emite o certificado Let's Encrypt do host QA e o entrega ao Node
# (primeiro terminador TLS). Rodar no host como ubuntu, com TCP 80 já liberado no Security Group e o hostname já
# resolvendo para o Elastic IP. A 443 só deve ser aberta no SG DEPOIS de este script terminar com HTTPS_CERT_OK.
#
#   enable-https.sh <hostname> <email-de-aviso|-> staging   # ensaio no ambiente staging (não consome limite)
#   enable-https.sh <hostname> <email-de-aviso|-> production
#
# Porta 80: só o servidor embutido do certbot (--standalone) escuta, apenas nos segundos da validação/renovação.
# Nada de login, sessão ou callback em HTTP; nenhum proxy na frente do Node.
set -euo pipefail
HOST="$1"; MAIL="$2"; MODE="$3"
[[ "$HOST" =~ ^[a-z0-9-]+(\.[a-z0-9-]+)+$ ]] || { echo "HOSTNAME_INVALIDO"; exit 1; }
[[ "$MODE" == staging || "$MODE" == production ]] || { echo "MODO_INVALIDO"; exit 1; }

# 1. O nome precisa resolver para o IPv4 público desta instância (IMDSv2).
TOKEN=$(curl -fsS -X PUT -H "X-aws-ec2-metadata-token-ttl-seconds: 60" http://169.254.169.254/latest/api/token)
PUB=$(curl -fsS -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/public-ipv4)
DNS=$(getent ahostsv4 "$HOST" | awk 'NR==1{print $1}')
[[ "$DNS" == "$PUB" ]] || { echo "DNS_NAO_APONTA_PARA_ESTA_INSTANCIA ($HOST -> ${DNS:-nada}, instancia $PUB)"; exit 1; }

ACCOUNT=(--register-unsafely-without-email)
[[ "$MAIL" != "-" ]] && ACCOUNT=(-m "$MAIL")
COMMON=(certonly --standalone --preferred-challenges http --non-interactive --agree-tos "${ACCOUNT[@]}"
  --key-type ecdsa --cert-name omni-meli-qa -d "$HOST")

if [[ "$MODE" == staging ]]; then
  # --dry-run usa o staging e não grava nada em /etc/letsencrypt/live.
  sudo certbot "${COMMON[@]}" --dry-run
  echo "HTTPS_STAGING_OK $HOST"
  exit 0
fi

# 2. Emissão real. O certbot só roda os hooks de renewal-hooks/deploy/ no `renew`, nunca no `certonly`:
#    na primeira emissão o hook (copia o par para /etc/omni-meli-qa/tls 0640 root:omni-qa) é chamado aqui.
LIVE=/etc/letsencrypt/live/omni-meli-qa
sudo certbot "${COMMON[@]}"
sudo env RENEWED_LINEAGE="$LIVE" /etc/letsencrypt/renewal-hooks/deploy/omni-meli-qa.sh
sudo cmp -s "$LIVE/fullchain.pem" /etc/omni-meli-qa/tls/fullchain.pem || { echo "HOOK_NAO_INSTALOU_O_PAR"; exit 1; }

# 3. Origem pública do runtime (mesma origem para sessão, HUB e callback).
sudo sed -i "s|^MELI_QA_ORIGIN=.*|MELI_QA_ORIGIN=https://$HOST|" /etc/omni-meli-qa/qa.env
sudo systemctl restart omni-meli-qa
for _ in $(seq 1 45); do
  sudo journalctl -u omni-meli-qa --since "-2min" -o cat | grep -q MARKETPLACE_QA_HTTPS_LISTENING && break
  sleep 2
done

# 4. Validação local da cadeia (sem -k), conectando no IP privado onde o Node escuta.
PRIV=$(curl -fsS -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/local-ipv4)
CODE=$(curl -sS --max-time 20 --resolve "$HOST:443:$PRIV" -o /dev/null -w '%{http_code}' "https://$HOST/")
[[ "$CODE" == 200 ]] || { echo "HTTPS_LOCAL_FALHOU ($CODE)"; exit 1; }
sudo openssl x509 -in /etc/omni-meli-qa/tls/fullchain.pem -noout -issuer -enddate
sudo certbot renew --dry-run --cert-name omni-meli-qa >/dev/null && echo "RENOVACAO_SIMULADA_OK"
echo "HTTPS_CERT_OK https://$HOST (liberar agora a 443 no Security Group)"

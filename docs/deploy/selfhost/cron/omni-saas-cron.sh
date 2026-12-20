#!/usr/bin/env bash
# OmniGestão Pro — cron comercial do SaaS no self-host (OMNI-SAAS-006A-AWS-RECONCILIATION-001).
# Equivale à entrada de vercel.json `{"path":"/api/cron/saas","schedule":"0 9 * * *"}`, que NÃO
# roda fora da Vercel. Chama a rota pelo loopback (sem passar pelo Nginx nem pela internet).
#
# Segredo: CRON_SECRET vem do EnvironmentFile da unidade (/etc/omni-gestao/runtime.env) e vai para
# o curl por stdin (`-H @-`): nunca aparece em argv/`ps` nem no journal.
# Sem CRON_SECRET a rota responde 503 e não toca o banco (inofensivo). Resposta = só contagens.
# Envio real continua impossível: REGUA_ENVIO_REAL_AUTORIZADO / WHATSAPP_PLATAFORMA_ATIVO são
# literais false no código; email sem SAAS_EMAIL_ENVIO=on fica em modo registro.
set -u
TAG=omni-saas-cron
url=${OMNI_SAAS_CRON_URL:-http://127.0.0.1:3000/api/cron/saas}
case "$url" in http://127.0.0.1:*|http://localhost:*) ;; *) logger -t $TAG -p user.err "url fora do loopback recusada"; exit 2 ;; esac
if [ -z "${CRON_SECRET:-}" ]; then
  logger -t $TAG -p user.warning "CRON_SECRET ausente: cron desligado"
  exit 0
fi
body=$(printf 'Authorization: Bearer %s\n' "$CRON_SECRET" | curl -s --max-time 70 -H @- -w '\n%{http_code}' "$url" || printf '\n000')
code=${body##*$'\n'}
if [ "$code" = 200 ]; then
  logger -t $TAG -p user.info "ok ${body%$'\n'*}"
  exit 0
fi
logger -t $TAG -p user.err "falhou http=$code"
exit 1

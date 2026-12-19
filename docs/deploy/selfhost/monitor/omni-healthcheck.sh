#!/usr/bin/env bash
# OmniGestão Pro — health check leve (INFRA-OMNI-AWS-STAGING-005).
# Bate só em /api/version (sem banco: não acorda o compute do Neon) e checa disco e memória.
# Falha vai para o journal com prioridade "err" (journalctl -t omni-health -p err).
set -u
TAG=omni-health
url=${OMNI_HEALTH_URL:-http://127.0.0.1:3000/api/version}
ok=1
code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$url" || echo 000)
[ "$code" = 200 ] || { logger -t $TAG -p user.err "app http=$code"; ok=0; }
systemctl is-active --quiet nginx || { logger -t $TAG -p user.err "nginx inativo"; ok=0; }
disk=$(df --output=pcent / | tail -1 | tr -dc 0-9)
[ "$disk" -lt 85 ] || { logger -t $TAG -p user.err "disco ${disk}%"; ok=0; }
avail=$(awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo)
[ "$avail" -gt 300 ] || { logger -t $TAG -p user.err "memoria disponivel ${avail}MB"; ok=0; }
cert=/etc/letsencrypt/live/staging.omnigestaopro.tech/fullchain.pem
if [ -r "$cert" ] && ! openssl x509 -checkend 1209600 -noout -in "$cert" >/dev/null; then
  logger -t $TAG -p user.err "certificado TLS vence em menos de 14 dias"; ok=0
fi
[ $ok = 1 ] && logger -t $TAG -p user.info "ok http=$code disco=${disk}% mem_disp=${avail}MB"
exit $((1 - ok))

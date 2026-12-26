#!/usr/bin/env bash
# Prova `scripts/selfhost/gestor-money-whatsapp.sh` num systemd REAL (runner ubuntu-24.04 descartável, mesmo systemd 255 do
# servidor): unidade da loja verdadeira, com programas substitutos no lugar do Next e do worker (sem banco, sem rede).
# Só roda no GitHub Actions: cria usuário e unidades na máquina.
set -euo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] && [ "$(id -u)" = 0 ] || { echo "somente no GitHub Actions, como root" >&2; exit 2; }
AQUI=$(cd "$(dirname "$0")/../../.." && pwd)
CTL=(bash "$AQUI/scripts/selfhost/gestor-money-whatsapp.sh") SVC=omni-gestor-money-worker SINAL=/var/lib/omni-gestor-money/acordar
REL=/srv/omni-gestao/releases/teste
passo() { echo "== $*"; }
falha() { echo "FALHOU: $*" >&2; journalctl -u omni-gestao -u "$SVC.service" -u "$SVC.path" -n 80 --no-pager >&2 || true; exit 1; }
espera() { for _ in $(seq 1 "$2"); do eval "$1" && return 0; sleep 1; done; falha "$3"; }
web() { curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:3000$1"; }
atendidos() { journalctl -u "$SVC.service" -o cat --no-pager | grep -c '^ATENDEU' || true; }

id omni >/dev/null 2>&1 || useradd --system --no-create-home omni
[ -x /usr/bin/node ] || ln -s "$(command -v node)" /usr/bin/node
mkdir -p "$REL"/{workers/gastos,scripts/selfhost} /etc/omni-gestao
ln -sfn "$REL" /srv/omni-gestao/current
echo 'process.exit(0)' > "$REL/scripts/selfhost/preflight.mjs"
cat > "$REL/server.js" <<'JS'
const fs = require('fs')
require('http').createServer((q, r) => {
  if (q.url === '/avisar') { try { fs.closeSync(fs.openSync(process.env.GESTOR_MONEY_WHATSAPP_SINAL, 'a')); r.statusCode = 204 } catch { r.statusCode = 500 } }
  else if (q.url.startsWith('/api/gestor-money')) r.statusCode = process.env.GESTOR_MONEY_WHATSAPP_GESTAO === 'ligado' ? 403 : 404
  r.end()
}).listen(3000, '127.0.0.1')
JS
SERVICO="const fs=require('fs');const s=process.env.GESTOR_MONEY_WHATSAPP_SINAL;if(process.argv.includes('--once')){console.log('UMA_VEZ '+process.env.GASTOS_WORKER_MODE);process.exit(0)}
let t=Date.now();console.log('INICIO');setInterval(()=>{try{fs.unlinkSync(s);t=Date.now();console.log('ATENDEU')}catch{}if(Date.now()-t>2000){console.log('OCIOSO');process.exit(0)}},100)"
echo "$SERVICO" > "$REL/workers/gastos/index.cjs"
echo "console.log('OPS '+process.argv.slice(2).join(' ')+' '+Boolean(process.env.GASTOS_OPERATOR_DATABASE_URL))" > "$REL/workers/gastos/ops.cjs"
B='127.0.0.1:1/banco'
printf '%s\n' "DATABASE_URL=\"postgresql://loja:x@$B?sslmode=require&connect_timeout=15\"" WHATSAPP_ACCESS_TOKEN=t WHATSAPP_APP_SECRET=s GESTOR_MONEY_ENABLED=true > /etc/omni-gestao/runtime.env
chown root:omni /etc/omni-gestao/runtime.env; chmod 0640 /etc/omni-gestao/runtime.env
cp "$AQUI/docs/deploy/selfhost/omni-gestao.service" /etc/systemd/system/
systemctl daemon-reload; systemctl start omni-gestao
espera '[ "$(web /api/version)" = 200 ]' 20 "loja não subiu"
[ "$(web /api/gestor-money/whatsapp/webhook)" = 404 ] || falha "webhook deveria nascer desligado"

passo "configurar, instalar, verificar, ops"
printf '%s\n' "GESTOR_MONEY_INGRESS_DATABASE_URL=postgresql://omni_gastos_ingress:x@$B" "GASTOS_WORKER_DATABASE_URL=postgresql://omni_gastos_worker:x@$B" \
  "GASTOS_OPERATOR_DATABASE_URL=postgresql://omni_gastos_operator:x@$B" "GASTOS_WORKER_APP_DATABASE_URL=postgresql://omni_gestor_app:x@$B" GESTOR_MONEY_WHATSAPP_REMETENTES=+5511999990000 GESTOR_MONEY_WHATSAPP_NUMERO_EXIBICAO=+5511999990001 | "${CTL[@]}" configurar
[ "$(stat -c '%a %U' /etc/omni-gestao/gestor-money-worker.env)" = "600 root" ] || falha "arquivo de ambiente exposto"
"${CTL[@]}" instalar
[ "$("${CTL[@]}" verificar)" = "UMA_VEZ OFICIAL" ] || falha "verificar"
[ "$("${CTL[@]}" ops activate-channel --versao=1)" = "OPS activate-channel --versao=1 true" ] || falha "ops"
[ "$(web /api/gestor-money/whatsapp/webhook)" = 404 ] || falha "instalar não pode ligar"

passo "ligar; mensagem acorda, serviço dorme sozinho"
"${CTL[@]}" ligar
# Ao ligar, o timer dá uma passada na hora (a máquina já passou dos 3 min de OnBootSec) e o serviço dorme.
espera '[ "$(systemctl is-active '"$SVC"'.service || true)" = inactive ]' 10 "não dormiu depois da passada inicial"
[ "$(atendidos)" = 0 ] || falha "atendeu sem mensagem"
[ "$(web /avisar)" = 204 ] || falha "a loja não consegue criar o aviso"
espera '[ "$(atendidos)" -ge 1 ]' 10 "não acordou"
espera '[ "$(systemctl is-active '"$SVC"'.service || true)" = inactive ]' 10 "não dormiu"
[ ! -e "$SINAL" ] || falha "aviso ficou para trás"

passo "avisos no instante de dormir não se perdem"
for i in 1 2 3 4 5 6; do
  web /avisar >/dev/null; sleep "1.$((i + 3))"; web /avisar >/dev/null; sleep "2.0$i"
done
espera '[ ! -e '"$SINAL"' ]' 10 "aviso perdido"

passo "falha: tenta de novo espaçado e se recupera; a loja nem percebe"
espera '[ "$(systemctl is-active '"$SVC"'.service || true)" = inactive ]' 10 "não dormiu"
echo 'process.exit(1)' > "$REL/workers/gastos/index.cjs"; ANTES=$(atendidos)
web /avisar >/dev/null; sleep 8
[ "$(systemctl show "$SVC.service" -p SubState --value)" = auto-restart ] || falha "deveria estar esperando para tentar de novo"
[ "$(systemctl show "$SVC.service" -p NRestarts --value)" -le 2 ] || falha "tentativas sem espaçamento"
[ "$(web /api/version)" = 200 ] || falha "loja afetada"
echo "$SERVICO" > "$REL/workers/gastos/index.cjs"
espera '[ "$(atendidos)" -gt "$ANTES" ]' 60 "não se recuperou"
"${CTL[@]}" status

passo "arquivo do assistente sumiu: a loja continua de pé"
mv /etc/omni-gestao/gestor-money-whatsapp.env /tmp/gm.env; systemctl restart omni-gestao
espera '[ "$(web /api/version)" = 200 ]' 20 "loja não voltou"
mv /tmp/gm.env /etc/omni-gestao/gestor-money-whatsapp.env

passo "desligar"
"${CTL[@]}" desligar
[ "$(web /api/gestor-money/whatsapp/webhook)" = 404 ] || falha "webhook continua ligado"
[ "$(systemctl is-active "$SVC.path" || true)" = inactive ] || falha "aviso continua armado"
[ ! -e /etc/systemd/system/omni-gestao.service.d ] || falha "configuração extra ficou para trás"
systemctl stop omni-gestao
echo "SYSTEMD_SOB_DEMANDA_OK"

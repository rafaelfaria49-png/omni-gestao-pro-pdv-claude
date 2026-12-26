#!/usr/bin/env bash
# OmniGestão Pro — Gestor Money pelo WhatsApp no servidor self-host: liga, desliga e confere.
# Roteiro completo (ordem, custos, volta): docs/deploy/selfhost/GESTOR_MONEY_WHATSAPP.md
#
# Instalar no servidor como root em /usr/local/sbin/omni-gestor-whatsapp (0755 root:root), como o omni-deploy:
#   git show origin/main:scripts/selfhost/gestor-money-whatsapp.sh | ssh <servidor> 'sudo install -m 0755 -o root -g root /dev/stdin /usr/local/sbin/omni-gestor-whatsapp'
#
# Comandos:
#   configurar   lê KEY=VALUE do stdin e escreve os 3 arquivos de ambiente (nunca imprime valor). Não liga nada.
#   instalar     escreve as unidades do systemd, desligadas.
#   verificar    roda o serviço uma vez, sem plantão: confere banco, permissões e configuração.
#   ligar        libera o webhook no sistema da loja (reinicia, ~5 s) e deixa o serviço de prontidão.
#   desligar     fecha o webhook e para o serviço; se o sistema da loja não voltar, avisa com erro.
#   status       situação em uma tela, sem dado de cliente.
#   ops ...      ferramenta do operador (cadastrar canal, ligar/desligar canal, inscrever/cancelar na Meta).
#
# `runtime.env` da loja é só LIDO. Desligar = remover um arquivo; os dados e o resto do sistema não mudam.
set -euo pipefail

ETC=${OMNI_ETC:-/etc/omni-gestao}              # OMNI_ETC só existe para o teste automático de `configurar`
APP=/srv/omni-gestao/current
UNIT=/etc/systemd/system
DROPIN=$UNIT/omni-gestao.service.d/gestor-money-whatsapp.conf
SVC=omni-gestor-money-worker
SINAL=/var/lib/omni-gestor-money/acordar
WEB_ENV=$ETC/gestor-money-whatsapp.env WORKER_ENV=$ETC/gestor-money-worker.env OPS_ENV=$ETC/gestor-money-operador.env

die() { echo "ERRO $*" >&2; exit 1; }
[ -n "${OMNI_ETC:-}" ] || [ "$(id -u)" = 0 ] || die "rode com sudo"

configurar() {
  [ ! -t 0 ] || die "envie as configurações por stdin (nunca digite segredo no terminal)"
  local entrada; entrada=$(cat)
  umask 077
  ENTRADA="$entrada" SINAL="$SINAL" ETC="$ETC" node - <<'JS'
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto')
const { ETC, SINAL } = process.env
const erro = (m) => { console.error('ERRO ' + m); process.exit(1) }
const semAspas = (v) => v.replace(/^(["'])(.*)\1$/, '$2')
const ler = (arq) => fs.existsSync(arq) ? new Map(fs.readFileSync(arq, 'utf8').split(/\r?\n/)
  .map((l) => /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]])) : new Map()
const arq = { web: path.join(ETC, 'gestor-money-whatsapp.env'), worker: path.join(ETC, 'gestor-money-worker.env'), ops: path.join(ETC, 'gestor-money-operador.env') }
const loja = ler(path.join(ETC, 'runtime.env'))
const antes = { web: ler(arq.web), worker: ler(arq.worker), ops: ler(arq.ops) }

const ACEITAS = ['GESTOR_MONEY_INGRESS_DATABASE_URL', 'GASTOS_WORKER_DATABASE_URL', 'GASTOS_OPERATOR_DATABASE_URL', 'GESTOR_MONEY_WHATSAPP_REMETENTES',
  'GESTOR_MONEY_WHATSAPP_NUMERO_EXIBICAO', 'GESTOR_MONEY_WHATSAPP_APP_SECRET', 'WHATSAPP_CANAL_TOKEN_GESTAO_PROD']
const nova = new Map()
for (const l of process.env.ENTRADA.split(/\r?\n/).filter((x) => x.trim())) {
  const m = /^([A-Z][A-Z0-9_]*)=(\S+)$/.exec(l)
  if (!m || !ACEITAS.includes(m[1])) erro('entrada recusada' + (m ? ': ' + m[1] : ': linha fora do formato'))
  nova.set(m[1], m[2])
}
// Valor novo > valor já configurado > valor equivalente da loja.
const valor = (nome, onde, ...daLoja) => nova.get(nome) ?? antes[onde].get(nome) ?? daLoja.map((n) => loja.get(n)).find(Boolean)

const bancoLoja = semAspas(loja.get('DATABASE_URL') ?? '')
let app
try { app = new URL(bancoLoja) } catch { erro('DATABASE_URL da loja ausente ou inválida') }
// O serviço só aceita estes parâmetros; os demais (ex.: connect_timeout) são da conexão da loja.
const aceitos = ['channel_binding', 'pgbouncer', 'schema'].filter((k) => app.searchParams.has(k)).map((k) => [k, app.searchParams.get(k)])
app.search = new URLSearchParams([['sslmode', app.searchParams.get('sslmode') === 'verify-full' ? 'verify-full' : 'require'],
  ...aceitos, ['connection_limit', '3'], ['pool_timeout', '20']]).toString()

const segredoVerificacao = antes.web.get('GESTOR_MONEY_WHATSAPP_VERIFY_TOKEN') ?? crypto.randomBytes(32).toString('base64url')
const comum = {
  GESTOR_MONEY_WHATSAPP_GESTAO: 'ligado',
  GESTOR_MONEY_WHATSAPP_REMETENTES: valor('GESTOR_MONEY_WHATSAPP_REMETENTES', 'web'),
  GESTOR_MONEY_WHATSAPP_SINAL: SINAL,
}
const web = { ...comum,
  GESTOR_MONEY_INGRESS_DATABASE_URL: valor('GESTOR_MONEY_INGRESS_DATABASE_URL', 'web'),
  GESTOR_MONEY_WHATSAPP_APP_SECRET: valor('GESTOR_MONEY_WHATSAPP_APP_SECRET', 'web', 'WHATSAPP_APP_SECRET'),
  GESTOR_MONEY_WHATSAPP_VERIFY_TOKEN: segredoVerificacao,
  GESTOR_MONEY_WHATSAPP_NUMERO_EXIBICAO: valor('GESTOR_MONEY_WHATSAPP_NUMERO_EXIBICAO', 'web') }
const token = valor('WHATSAPP_CANAL_TOKEN_GESTAO_PROD', 'worker', 'WHATSAPP_ACCESS_TOKEN')
// IA, fotos e lojas liberadas: as mesmas da loja, só pelo nome.
const herdadas = Object.fromEntries([...loja].filter(([k]) => /^(GESTOR_MONEY_(?!WHATSAPP_|INGRESS_|COEX_)[A-Z0-9_]+|OPENAI_[A-Z0-9_]+|R2_[A-Z0-9_]+|CONTADOR_STORAGE_PROVIDER|CLOUDFLARE_R2_AUDIT_API_TOKEN)$/.test(k)))
const worker = { ...herdadas, ...comum,
  GASTOS_WORKER_ENV: 'producao', GASTOS_WORKER_MODE: 'OFICIAL', GASTOS_WORKER_PROD_CONFIRMED: 'true', GASTOS_WORKER_ASSISTENTE: 'ligado',
  GASTOS_WORKER_APPROVED_DATABASE: app.pathname.slice(1), GASTOS_WORKER_OCIOSO_MS: '180000',
  GASTOS_WORKER_DATABASE_URL: valor('GASTOS_WORKER_DATABASE_URL', 'worker'), GASTOS_WORKER_APP_DATABASE_URL: app.toString(),
  GESTOR_MONEY_WHATSAPP_ENVIO_REAL: 'habilitado', WHATSAPP_CANAL_TOKEN_GESTAO_PROD: token, WHATSAPP_API_VERSION: 'v25.0' }
const ops = { GASTOS_OPERATOR_DATABASE_URL: valor('GASTOS_OPERATOR_DATABASE_URL', 'ops'), WHATSAPP_CANAL_TOKEN_GESTAO_PROD: token,
  GESTOR_MONEY_WHATSAPP_VERIFY_TOKEN: segredoVerificacao, GESTOR_MONEY_COEX_GRAPH_VERSION: 'v25.0' }

const faltando = [web, worker, ops].flatMap((o) => Object.entries(o).filter(([, v]) => !v).map(([k]) => k))
if (worker.GESTOR_MONEY_ENABLED === undefined) faltando.push('GESTOR_MONEY_ENABLED (na loja)')
if (faltando.length) erro('faltam: ' + [...new Set(faltando)].sort().join(', '))
if (!semAspas(comum.GESTOR_MONEY_WHATSAPP_REMETENTES).split(',').every((t) => /^\+[1-9]\d{7,14}$/.test(t))) erro('REMETENTES fora do formato +55...')
for (const [quem, u, papel] of [['ingress', web.GESTOR_MONEY_INGRESS_DATABASE_URL, 'omni_gastos_ingress'],
  ['worker', worker.GASTOS_WORKER_DATABASE_URL, 'omni_gastos_worker'], ['operator', ops.GASTOS_OPERATOR_DATABASE_URL, 'omni_gastos_operator']]) {
  let url; try { url = new URL(u) } catch { erro('conexão inválida: ' + quem) }
  const base = (h) => h.replace(/-pooler\./, '.')
  if (url.username !== papel || url.pathname !== app.pathname || base(url.hostname) !== base(app.hostname)) erro('conexão de outro banco ou papel: ' + quem)
}
for (const [nome, dados] of [['web', web], ['worker', worker], ['ops', ops]]) {
  const tmp = arq[nome] + '.novo'
  fs.writeFileSync(tmp, Object.entries(dados).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 })
  fs.renameSync(tmp, arq[nome])
  console.log(`${path.basename(arq[nome])}: ${Object.keys(dados).length} nomes`)
}
JS
}

instalar() {
  local props='User=omni
Group=omni
WorkingDirectory=/srv/omni-gestao/current
EnvironmentFile=/etc/omni-gestao/gestor-money-worker.env
Environment=NODE_ENV=production
Environment=TZ=UTC
StateDirectory=omni-gestor-money
StateDirectoryMode=0750'
  cat > "$UNIT/$SVC.service" <<EOF
# Gerado por omni-gestor-whatsapp (scripts/selfhost/gestor-money-whatsapp.sh). Não editar à mão.
[Unit]
Description=Gestor Money pelo WhatsApp (acorda com mensagem, dorme parado)
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
Type=simple
$props
ExecStart=/usr/bin/node --conditions=react-server --max-old-space-size=320 workers/gastos/index.cjs
# Falha que não passa: tenta de novo cada vez mais espaçado, até 15 min, sem prender o banco acordado.
Restart=on-failure
RestartSec=5
RestartSteps=6
RestartMaxDelaySec=15min
TimeoutStopSec=45
KillSignal=SIGTERM
# A loja tem prioridade na máquina.
MemoryMax=512M
CPUWeight=50
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
LockPersonality=true
CapabilityBoundingSet=
AmbientCapabilities=
EOF
  cat > "$UNIT/$SVC.path" <<EOF
# Gerado por omni-gestor-whatsapp. O sistema da loja cria este arquivo quando grava uma mensagem.
[Unit]
Description=Aviso de mensagem nova do Gestor Money

[Path]
PathExists=$SINAL
Unit=$SVC.service

[Install]
WantedBy=multi-user.target
EOF
  cat > "$UNIT/$SVC.timer" <<EOF
# Gerado por omni-gestor-whatsapp. Rede de segurança: uma passada por dia, ao ligar a máquina e ao ligar o assistente.
[Unit]
Description=Conferência diária da fila do Gestor Money

[Timer]
OnBootSec=3min
OnCalendar=*-*-* 11:30:00 UTC
Persistent=true
Unit=$SVC.service

[Install]
WantedBy=timers.target
EOF
  systemd-analyze verify "$UNIT/$SVC.service" "$UNIT/$SVC.path" "$UNIT/$SVC.timer"
  systemctl daemon-reload
  echo "unidades instaladas (desligadas)"
}

rodar_uma_vez() { # <arquivo de ambiente> <script> [args]
  local env=$1; shift
  [ -f "$env" ] || die "falta configurar"
  [ -f "$APP/$1" ] || die "a versão publicada não traz $1"
  systemd-run --quiet --wait --pipe --collect -p User=omni -p Group=omni -p WorkingDirectory="$APP" -p EnvironmentFile="$env" \
    -p MemoryMax=512M -p NoNewPrivileges=true -p ProtectSystem=strict -p ProtectHome=true -p PrivateTmp=true -E NODE_ENV=production -E TZ=UTC \
    /usr/bin/node --conditions=react-server "$@"
}
verificar() { rodar_uma_vez "$WORKER_ENV" workers/gastos/index.cjs --once; }
ops() {
  case "${1:-}" in health|disconnections) rodar_uma_vez "$WORKER_ENV" workers/gastos/ops.cjs "$@" ;; *) rodar_uma_vez "$OPS_ENV" workers/gastos/ops.cjs "$@" ;; esac
}

loja_de_pe() { for _ in $(seq 1 30); do sleep 2; curl -fsS -o /dev/null http://127.0.0.1:3000/api/version && return 0; done; return 1; }
webhook() { curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/api/gestor-money/whatsapp/webhook || true; }

desligar() {
  systemctl disable --now "$SVC.path" "$SVC.timer" 2>/dev/null || true
  systemctl stop "$SVC.service" 2>/dev/null || true
  if [ -f "$DROPIN" ]; then
    rm -f "$DROPIN"; rmdir "$(dirname "$DROPIN")" 2>/dev/null || true
    systemctl daemon-reload; systemctl restart omni-gestao
    loja_de_pe || die "o sistema da loja não respondeu depois de desligar: ver journalctl -u omni-gestao"
  fi
  echo "desligado (webhook $(webhook), esperado 404)"
}

ligar() {
  [ -f "$WEB_ENV" ] && [ -f "$WORKER_ENV" ] && [ -f "$UNIT/$SVC.service" ] || die "rode configurar e instalar antes"
  [ -f "$APP/workers/gastos/index.cjs" ] || die "a versão publicada não traz o serviço"
  mkdir -p "$(dirname "$DROPIN")"
  # O "-" é de propósito: se o arquivo sumir, o assistente fica desligado e a loja continua de pé.
  printf '%s\n' '# Gerado por omni-gestor-whatsapp. Apagar este arquivo desliga o webhook.' '[Service]' "EnvironmentFile=-$WEB_ENV" \
    'StateDirectory=omni-gestor-money' 'StateDirectoryMode=0750' > "$DROPIN"
  systemctl daemon-reload; systemctl restart omni-gestao || true
  local codigo=000
  if loja_de_pe; then codigo=$(webhook); fi
  # Sem o segredo de verificação a rota ligada responde 403; desligada, 404.
  if [ "$codigo" != 403 ]; then echo "webhook respondeu $codigo: voltando" >&2; desligar; exit 1; fi
  systemctl enable --now "$SVC.path" "$SVC.timer"
  echo "ligado (webhook $codigo, esperado 403 sem segredo)"
}

status() {
  echo "webhook: $(webhook) (404 desligado, 403 ligado)"
  for u in path timer service; do echo "$u: $(systemctl is-active "$SVC.$u" || true)"; done
  [ -e "$SINAL" ] && echo "aviso pendente: sim" || echo "aviso pendente: não"
  journalctl -u "$SVC.service" -n 200 -o cat --no-pager 2>/dev/null | grep -v '"PULSO"' | tail -n 12 || true
}

case "${1:-}" in
  configurar|instalar|verificar|ligar|desligar|status) "$1" ;;
  ops) shift; ops "$@" ;;
  *) echo "uso: $0 configurar|instalar|verificar|ligar|desligar|status|ops ..." >&2; exit 2 ;;
esac

#!/usr/bin/env bash
# Transferência segura de credenciais para /etc/omni-gestao/runtime.env (INFRA-OMNI-PRODUCTION-CUTOVER-007).
#
#   OMNI_TARGET_SSH=ubuntu@<host> scripts/selfhost/transfer-runtime-env.sh <production|preview> <arquivo.env> [--apply]
#
# - Nenhum valor é impresso: só nomes, contagens e códigos do preflight.
# - O arquivo local (ex.: `vercel env pull --environment=production`) é filtrado em memória e enviado por
#   stdin do ssh; nada de segredo vai para disco local, argumento de linha de comando ou log.
# - Descartados do arquivo: VERCEL*/NEXT_PUBLIC_VERCEL_*/TURBO_*/NX_* (o preflight recusa VERCEL* no
#   self-host) e MIGRATION_AUTHORITY_ENABLED (migration nunca roda pelo runtime).
# - Do servidor (não vêm do arquivo): OMNI_*, NEXTAUTH_URL, AUTH_URL, NEXT_PUBLIC_APP_URL, AUTH_TRUST_HOST.
#   A identidade e o domínio são do host; os segredos são do arquivo.
# - O candidato é validado pelo preflight da release no ar, com o mesmo parser do systemd
#   (systemd-run + EnvironmentFile), antes de qualquer troca. Sem --apply nada muda e o candidato é apagado.
# - Com --apply: backup 0640, troca, restart e conferência; se o serviço não subir, restaura e reinicia.
set -euo pipefail

die() { echo "ERRO: $*" >&2; exit 1; }
[ $# -ge 2 ] || die "uso: OMNI_TARGET_SSH=ubuntu@host $0 <production|preview> <arquivo.env> [--apply]"
MODE=$1 FILE=$2 APPLY=${3:-}
case $MODE in production|preview) ;; *) die "ambiente inválido: $MODE";; esac
[ -z "$APPLY" ] || [ "$APPLY" = --apply ] || die "terceiro argumento só pode ser --apply"
[ -f "$FILE" ] || die "arquivo não encontrado: $FILE"
: "${OMNI_TARGET_SSH:?defina OMNI_TARGET_SSH=ubuntu@host}"
SSH_KEY=${OMNI_SSH_KEY:-$HOME/.ssh/omni_staging_ed25519}
ssh_t() { ssh -i "$SSH_KEY" -o BatchMode=yes "$OMNI_TARGET_SSH" "$@"; }

# Filtro local. stdout = conteúdo filtrado (só em pipe); stderr = relatório de nomes.
# FILTER_MODE=check: não emite conteúdo; sai 1 se houver erro de formato ou obrigatória ausente.
filter() {
  FILTER_MODE=$1 ENV_MODE=$MODE node - "$FILE" <<'JS'
const fs = require('fs')
const DROP = /^(VERCEL|NEXT_PUBLIC_VERCEL_|TURBO_|NX_)|^MIGRATION_AUTHORITY_ENABLED$/
const SERVER_OWNED = /^(OMNI_[A-Z0-9_]*|NEXTAUTH_URL|AUTH_URL|NEXT_PUBLIC_APP_URL|AUTH_TRUST_HOST|NODE_ENV|HOSTNAME|PORT|TZ)$/
// Nomes de produção na Vercel (ENV_MANIFEST §4), menos os descartados/do servidor.
const REQUIRED = {
  production: ['ADMIN_DEFAULT_PASSWORD', 'ASSISTEC_SUBSCRIPTION_SECRET', 'AUTH_SECRET', 'DATABASE_URL',
    'SALE_SERVER_NUMBERING_ENABLED', 'R2_ACCESS_KEY_ID', 'R2_ACCOUNT_ID', 'R2_BUCKET', 'R2_SECRET_ACCESS_KEY',
    'CONTADOR_STORAGE_PROVIDER', 'CONTADOR_SESSION_SECRET', 'WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_APP_SECRET',
    'WHATSAPP_VERIFY_TOKEN', 'OPENAI_API_KEY'],
  preview: ['AUTH_SECRET', 'DATABASE_URL'],
}[process.env.ENV_MODE]
const out = [], names = [], dropped = [], owned = [], empty = [], escaped = [], bad = []
fs.readFileSync(process.argv[2], 'utf8').split(/\r?\n/).forEach((line, i) => {
  if (!line.trim() || line.trim().startsWith('#')) return
  const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line)
  if (!m) return bad.push(`linha ${i + 1}`)
  const [, k, v] = m
  if (DROP.test(k)) return dropped.push(k)
  if (SERVER_OWNED.test(k)) return owned.push(k)
  const raw = v.replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1')
  if (raw === '') empty.push(k)
  if (raw.includes('\\n')) escaped.push(k)
  if (names.includes(k)) { const at = out.findIndex((l) => l.startsWith(k + '=')); out.splice(at, 1); names.splice(names.indexOf(k), 1) }
  names.push(k); out.push(`${k}=${v}`)
})
const missing = REQUIRED.filter((k) => !names.includes(k))
const log = (label, list) => list.length && console.error(`${label} (${list.length}): ${[...new Set(list)].sort().join(' ')}`)
console.error(`enviadas (${names.length}): ${[...names].sort().join(' ')}`)
log('descartadas (Vercel/build/migration)', dropped)
log('ignoradas (do servidor)', owned)
log('AVISO vazias', empty)
log('AVISO com \\n literal (conferir parser do systemd)', escaped)
log('ERRO formato inválido', bad)
log('ERRO obrigatórias ausentes', missing)
if (process.env.FILTER_MODE === 'emit') process.stdout.write(out.join('\n') + '\n')
process.exitCode = bad.length || missing.length ? 1 : 0
JS
}

echo "== conferência local (somente nomes)"
filter check || die "arquivo recusado; nada foi enviado"

echo "== envio por stdin para $OMNI_TARGET_SSH (sem gravar segredo local)"
filter emit 2>/dev/null | ssh_t "sudo sh -c 'umask 077; cat > /etc/omni-gestao/runtime.env.incoming'"

echo "== composição e preflight no servidor"
ssh_t "sudo APPLY='$APPLY' bash -s" <<'REMOTE'
set -euo pipefail
D=/etc/omni-gestao CUR=/etc/omni-gestao/runtime.env INC=/etc/omni-gestao/runtime.env.incoming CAND=/etc/omni-gestao/runtime.env.candidate
OWN='^(OMNI_[A-Z0-9_]*|NEXTAUTH_URL|AUTH_URL|NEXT_PUBLIC_APP_URL|AUTH_TRUST_HOST)='
cleanup() { rm -f "$INC"; [ "${KEEP_CAND:-0}" = 1 ] || rm -f "$CAND"; }
trap cleanup EXIT
umask 077
{ grep -E '^#' "$CUR" || true; grep -E "$OWN" "$CUR" || true; grep -vE "$OWN" "$INC" | grep -E '^[A-Za-z_]' || true; } > "$CAND"
chown root:omni "$CAND"; chmod 0640 "$CAND"
names() { grep -oE '^[A-Za-z_][A-Za-z0-9_]*' "$1" | sort -u; }
val() { sed -n "s/^$2=//p" "$1" | tail -n 1; }
added=$(comm -13 <(names "$CUR") <(names "$CAND") | tr '\n' ' ')
removed=$(comm -23 <(names "$CUR") <(names "$CAND") | tr '\n' ' ')
changed=""; for k in $(comm -12 <(names "$CUR") <(names "$CAND")); do [ "$(val "$CUR" "$k")" = "$(val "$CAND" "$k")" ] || changed+="$k "; done
echo "novas: ${added:-—}"; echo "removidas: ${removed:-—}"; echo "alteradas: ${changed:-—}"
props=(-p User=omni -p WorkingDirectory=/srv/omni-gestao/current -p EnvironmentFile="$CAND")
for e in $(systemctl show omni-gestao -p Environment --value); do props+=(-E "$e"); done
if ! systemd-run --quiet --wait --pipe --collect "${props[@]}" /usr/bin/node scripts/selfhost/preflight.mjs; then
  echo "preflight RECUSOU o candidato; runtime.env atual intocado"; exit 1
fi
if [ "$APPLY" != --apply ]; then echo "validação OK; sem --apply nada foi trocado (candidato apagado)"; exit 0; fi
BAK="$CUR.bak-$(date -u +%Y%m%dT%H%M%SZ)"; cp -p "$CUR" "$BAK"
mv "$CAND" "$CUR"
systemctl restart omni-gestao || true
for _ in $(seq 1 30); do sleep 2; curl -fsS -o /dev/null http://127.0.0.1:3000/api/version && { echo "aplicado; backup em $BAK"; exit 0; }; done
echo "serviço não respondeu: restaurando $BAK"; cp -p "$BAK" "$CUR"; systemctl restart omni-gestao; exit 1
REMOTE

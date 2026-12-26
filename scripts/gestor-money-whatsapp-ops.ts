/**
 * Ferramenta operacional do canal oficial WhatsApp GESTAO (Gestor Money · G006/G007).
 *
 * - Não carrega `.env` automaticamente e nunca imprime credenciais ou PII.
 * - `health`: exige `GASTOS_WORKER_DATABASE_URL` (`omni_gastos_worker`) e consulta pulso/fila.
 * - `register-channel` / `activate-channel` / `deactivate-channel` / `reprocess` / `reconcile`:
 *   exigem `GASTOS_OPERATOR_DATABASE_URL` (`omni_gastos_operator`).
 *
 * Uso:
 *   npx tsx scripts/gestor-money-whatsapp-ops.ts health
 *   npx tsx scripts/gestor-money-whatsapp-ops.ts register-channel --phone-number-id=... --waba-id=... --app-id=... --e164=+55... --cred-ref=WHATSAPP_CANAL_TOKEN_GESTAO_PROD
 *   npx tsx scripts/gestor-money-whatsapp-ops.ts activate-channel --canal-id=... --versao=1
 *   npx tsx scripts/gestor-money-whatsapp-ops.ts deactivate-channel --canal-id=... --versao=2
 *   npx tsx scripts/gestor-money-whatsapp-ops.ts reprocess --job-id=... --motivo=CONFIG_CORRIGIDA|PROVEDOR_RESTAURADO|REVISAO_TECNICA
 *   npx tsx scripts/gestor-money-whatsapp-ops.ts reconcile --job-id=... --canal-id=... --estado=ENTREGUE|ACEITO|NAO_ENVIADO --evidencia=... [--wamid=...]
 *   npx tsx scripts/gestor-money-whatsapp-ops.ts disconnections            (Coexistence: canais com account_update de desconexão)
 *
 * Coexistence (Meta Graph, sem banco; token lido da env indicada em --cred-ref, nunca impresso):
 *   npx tsx scripts/gestor-money-whatsapp-ops.ts meta-check --cred-ref=WHATSAPP_CANAL_TOKEN_FOUNDER_SHARED --waba-id=... --phone-number-id=...
 *   npx tsx scripts/gestor-money-whatsapp-ops.ts meta-subscribe-override --cred-ref=... --waba-id=... --phone-number-id=... --app-id=...
 *     --callback-url=https://<dominio>/api/gestor-money/whatsapp/webhook [--destino=0730|3858] [--confirmar=INSCREVER_OVERRIDE_FINANCEIRO]
 *     (sem --confirmar só simula; exige GESTOR_MONEY_WHATSAPP_VERIFY_TOKEN; --destino padrão: 0730)
 *   npx tsx scripts/gestor-money-whatsapp-ops.ts meta-unsubscribe --cred-ref=... --waba-id=... --phone-number-id=... --app-id=...
 *     --destino=0730|3858 [--confirmar=CANCELAR_INSCRICAO_FINANCEIRA]
 *
 * No servidor Linux esta mesma ferramenta vai compilada no pacote (`workers/gastos/ops.cjs`), usada por
 * `scripts/selfhost/gestor-money-whatsapp.sh`.
 */
import { PrismaClient } from "../generated/prisma"
import { configurarCanal, exigirPapelSql, registrarCanal } from "../lib/gastos/channels"
import { cancelarInscricao, DESTINOS_FINANCEIROS, inscreverComOverride, verificarNumeroFinanceiro, type FinalDestinoFinanceiro } from "../lib/gestor-money-assistente/whatsapp/coexistencia/operacao-meta"
import type { FetchGraph } from "../lib/gestor-money-assistente/whatsapp/coexistencia/onboarding"
import { codigoRedigido, MensageriaError } from "../lib/gastos/messaging-types"
import { reconciliarEnvio } from "../lib/gastos/outbox"
import { reprocessarJob } from "../lib/gastos/queue"
import { carregarConfigWorker, healthWorker } from "../lib/gastos/worker"

const MOTIVOS_REPROCESSO = ["CONFIG_CORRIGIDA", "PROVEDOR_RESTAURADO", "REVISAO_TECNICA"] as const
type MotivoReprocesso = (typeof MOTIVOS_REPROCESSO)[number]

const ESTADOS_RECONCILIACAO = ["NAO_ENVIADO", "ACEITO", "ENTREGUE"] as const
type EstadoReconciliacao = (typeof ESTADOS_RECONCILIACAO)[number]

function arg(nome: string): string {
  const prefix = `--${nome}=`
  const found = process.argv.find((a) => a.startsWith(prefix))
  return found ? found.slice(prefix.length).trim() : ""
}

function exigirArg(nome: string): string {
  const v = arg(nome)
  if (!v) throw new MensageriaError("CONFIG_INVALIDA")
  return v
}

function exigirVersao(): number {
  const raw = exigirArg("versao")
  if (!/^[1-9][0-9]*$/.test(raw)) throw new MensageriaError("CONFIG_INVALIDA")
  const v = Number(raw)
  if (!Number.isSafeInteger(v) || v < 1) throw new MensageriaError("CONFIG_INVALIDA")
  return v
}

function exigirMotivo(): MotivoReprocesso {
  const v = exigirArg("motivo")
  if (!(MOTIVOS_REPROCESSO as readonly string[]).includes(v)) throw new MensageriaError("CONFIG_INVALIDA")
  return v as MotivoReprocesso
}

function exigirEstado(): EstadoReconciliacao {
  const v = exigirArg("estado")
  if (!(ESTADOS_RECONCILIACAO as readonly string[]).includes(v)) throw new MensageriaError("CONFIG_INVALIDA")
  return v as EstadoReconciliacao
}

async function main() {
  const cmd = process.argv[2] ?? ""
  if (cmd === "health") {
    const config = carregarConfigWorker(process.env)
    const db = new PrismaClient({ datasources: { db: { url: config.databaseUrl } }, log: [] })
    try {
      await db.$connect()
      const status = await healthWorker(db, config)
      process.stdout.write(JSON.stringify(status) + "\n")
      if (!status.ok) process.exitCode = 1
    } finally {
      await db.$disconnect()
    }
    return
  }

  if (cmd === "disconnections") {
    // Leitura com o papel do WORKER (o operador só vê id/canalId do inbox). Sem PII: IDs técnicos e evento.
    const config = carregarConfigWorker(process.env)
    const db = new PrismaClient({ datasources: { db: { url: config.databaseUrl } }, log: [] })
    try {
      await db.$connect()
      await exigirPapelSql(db, "omni_gastos_worker")
      const canais = await db.whatsAppCanal.findMany({ where: { papel: "GESTAO" }, select: { canalId: true, versao: true, ativo: true } })
      const desconectados = []
      for (const c of canais) {
        const m = await db.whatsAppGestaoInbox.findFirst({ where: { canalId: c.canalId, canalVersao: c.versao,
          conteudo: { path: ["desconexaoMeta"], equals: true } }, select: { conteudo: true, ocorridoEm: true } })
        if (m) desconectados.push({ canalId: c.canalId, versao: c.versao, ativo: c.ativo,
          evento: (m.conteudo as { evento?: string }).evento ?? null, ocorridoEm: m.ocorridoEm.toISOString() })
      }
      process.stdout.write(JSON.stringify({ ok: true, desconectados,
        acao: desconectados.length ? "deactivate-channel --canal-id=<id> --versao=<versao> (papel operador)" : null }) + "\n")
    } finally {
      await db.$disconnect()
    }
    return
  }

  // Coexistence (Meta, sem banco). `meta-check` só lê; `meta-subscribe-override` simula sem
  // `--confirmar=INSCREVER_OVERRIDE_FINANCEIRO` e recusa número comercial, WABA compartilhada ou outro app inscrito.
  if (cmd === "meta-check" || cmd === "meta-subscribe-override" || cmd === "meta-unsubscribe") {
    const credRef = exigirArg("cred-ref")
    if (!/^WHATSAPP_CANAL_TOKEN_[A-Z0-9_]{1,100}$/.test(credRef)) throw new MensageriaError("CONFIG_INVALIDA")
    const token = process.env[credRef]?.trim()
    if (!token) throw new MensageriaError("CONFIG_INVALIDA")
    const graphVersion = process.env.GESTOR_MONEY_COEX_GRAPH_VERSION?.trim() || "v25.0"
    const fetchFn: FetchGraph = async (url, init) => {
      const r = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) })
      return { status: r.status, json: () => r.json() }
    }
    const ids = { wabaId: exigirArg("waba-id"), phoneNumberId: exigirArg("phone-number-id"), token, graphVersion }
    if (cmd === "meta-check") {
      // O número completo fica só na comparação interna; a saída mostra os 4 finais.
      const { telefoneCompleto: _omitido, ...verificacao } = await verificarNumeroFinanceiro(ids, fetchFn)
      void _omitido
      process.stdout.write(JSON.stringify({ ok: true, verificacao }) + "\n")
      return
    }
    const final = cmd === "meta-unsubscribe" ? exigirArg("destino") : arg("destino") || "0730"
    if (!Object.hasOwn(DESTINOS_FINANCEIROS, final)) throw new MensageriaError("CONFIG_INVALIDA")
    const alvo = { ...ids, ...DESTINOS_FINANCEIROS[final as FinalDestinoFinanceiro], appId: exigirArg("app-id"), confirmacao: arg("confirmar") }
    const r = cmd === "meta-unsubscribe" ? await cancelarInscricao(alvo, fetchFn)
      : await inscreverComOverride({ ...alvo, callbackUrl: exigirArg("callback-url"),
        verifyToken: process.env.GESTOR_MONEY_WHATSAPP_VERIFY_TOKEN?.trim() ?? "" }, fetchFn)
    process.stdout.write(JSON.stringify(r.ok ? { ...r, verificacao: { ...r.verificacao, telefoneCompleto: undefined } } : r) + "\n")
    if (!r.ok) process.exitCode = 1
    return
  }

  // Valida comando e argumentos ANTES de abrir conexão com o banco.
  const comandosOperador = new Set(["register-channel", "activate-channel", "deactivate-channel", "reprocess", "reconcile"])
  if (!comandosOperador.has(cmd)) throw new MensageriaError("CONFIG_INVALIDA")

  const opUrl = process.env.GASTOS_OPERATOR_DATABASE_URL?.trim()
  if (!opUrl) throw new MensageriaError("CONFIG_INVALIDA")

  let acao: (db: PrismaClient) => Promise<void>
  if (cmd === "register-channel") {
    const input = {
      phoneNumberId: exigirArg("phone-number-id"),
      wabaId: exigirArg("waba-id"),
      appId: exigirArg("app-id"),
      telefoneE164: exigirArg("e164"),
      papel: "GESTAO" as const,
      storeId: null,
      credencialRef: exigirArg("cred-ref"),
    }
    acao = async (db) => {
      const canal = await registrarCanal(db, input)
      process.stdout.write(
        JSON.stringify({ ok: true, canalId: canal.canalId, versao: canal.versao, ativo: canal.ativo }) + "\n"
      )
    }
  } else if (cmd === "activate-channel" || cmd === "deactivate-channel") {
    const canalId = exigirArg("canal-id")
    const versao = exigirVersao()
    const credRef = arg("cred-ref") || undefined
    const ativo = cmd === "activate-channel"
    acao = async (db) => {
      const canal = await configurarCanal(db, canalId, versao, ativo, credRef)
      process.stdout.write(
        JSON.stringify({ ok: true, canalId: canal.canalId, versao: canal.versao, ativo: canal.ativo }) + "\n"
      )
    }
  } else if (cmd === "reprocess") {
    const jobId = exigirArg("job-id")
    const motivo = exigirMotivo()
    acao = async (db) => {
      await reprocessarJob(db, jobId, motivo)
      process.stdout.write(JSON.stringify({ ok: true, acao: "reprocess", jobId }) + "\n")
    }
  } else {
    const estado = exigirEstado()
    const jobId = exigirArg("job-id")
    const canalId = exigirArg("canal-id")
    const evidenciaRef = exigirArg("evidencia")
    const externalMessageId = arg("wamid") || undefined
    acao = async (db) => {
      await reconciliarEnvio(db, jobId, async () => ({
        modo: "META",
        jobId,
        canalId,
        evidenciaRef,
        estado,
        ...(externalMessageId ? { externalMessageId } : {}),
      }))
      process.stdout.write(JSON.stringify({ ok: true, acao: "reconcile", jobId, estado }) + "\n")
    }
  }

  const db = new PrismaClient({ datasources: { db: { url: opUrl } }, log: [] })
  try {
    await db.$connect()
    await acao(db)
  } finally {
    await db.$disconnect()
  }
}

main().catch((err) => {
  process.stderr.write(JSON.stringify({ ok: false, codigo: codigoRedigido(err) }) + "\n")
  process.exitCode = 1
})

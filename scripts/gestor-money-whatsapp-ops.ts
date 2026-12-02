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
 */
import { PrismaClient } from "../generated/prisma"
import { configurarCanal, registrarCanal } from "../lib/gastos/channels"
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

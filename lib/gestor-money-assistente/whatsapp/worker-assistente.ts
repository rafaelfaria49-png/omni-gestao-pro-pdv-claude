/**
 * Bootstrap G007/G008 no entrypoint OFICIAL do worker G006 (`workers/gastos/index.ts`). Opt-in explícito:
 * `GASTOS_WORKER_ASSISTENTE=ligado`. Sem ele, o worker G006 segue idêntico.
 *
 * Exigências (falha fechada com CONFIG_INVALIDA, sem detalhe de segredo):
 * - processo iniciado com `--conditions=react-server` (os serviços G001–G005 importam `server-only`);
 * - modo `SIMULADO` em `teste` OU modo `OFICIAL` em `homologacao`/`producao` com todos os gates ligados;
 * - SEGUNDA conexão `GASTOS_WORKER_APP_DATABASE_URL` (runtime da aplicação, para G001–G005 e `gm_assist_*`),
 *   distinta da conexão do papel `omni_gastos_worker`, apontando para o MESMO banco/host compatível, aprovada
 *   pelo Datasource Guard do worker e com papel restrito: não superusuário, sem BYPASSRLS, sem CREATEROLE/CREATEDB,
 *   não é papel G006, com DML nas tabelas do assistente e não dono de tabela alguma (dono ignora RLS).
 */
import { PrismaClient } from "@/generated/prisma"
import type { DocumentoStoragePort } from "@/lib/gastos/documentos-fixture"
import { MensageriaError } from "@/lib/gastos/messaging-types"
import { autorizarDatasourceWorker, type ConfigWorker } from "@/lib/gastos/worker"

export function condicaoReactServer(execArgv: readonly string[] = process.execArgv, nodeOptions = process.env.NODE_OPTIONS ?? "") {
  const args = [...execArgv, ...nodeOptions.split(/\s+/)]
  return args.some((a, i) => a === "--conditions=react-server" || a === "-C=react-server"
    || ((a === "--conditions" || a === "-C") && args[i + 1] === "react-server"))
}

function hostBaseSemPooler(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/-pooler\./, ".")
}

export function mesmaBaseWorkerEApp(workerUrlStr: string, appUrlStr: string): boolean {
  try {
    const w = new URL(workerUrlStr)
    const a = new URL(appUrlStr)
    if (w.pathname !== a.pathname) return false
    return hostBaseSemPooler(w.hostname) === hostBaseSemPooler(a.hostname)
  } catch {
    return false
  }
}

export type EventoAssistenteWorker = {
  evento: "ASSISTENTE_PRONTO" | "ENVIO_SIMULADO" | "ENVIO_META" | "ASSISTENTE_FALHA"
  codigo?: string
  ref?: string
  versao: "g008-1"
}

export async function prepararAssistenteWorker(db: PrismaClient, config: ConfigWorker, env: Record<string, string | undefined>,
  observar: (e: EventoAssistenteWorker) => void = () => {}) {
  const invalida = () => new MensageriaError("CONFIG_INVALIDA")
  if (!condicaoReactServer()) throw invalida()
  const modoSimuladoValido = config.modo === "SIMULADO" && config.ambiente === "teste"
  const modoOficialValido =
    config.modo === "OFICIAL" &&
    (config.ambiente === "homologacao" || config.ambiente === "producao") &&
    env.GESTOR_MONEY_ENABLED === "true" &&
    env.GESTOR_MONEY_WHATSAPP_GESTAO === "ligado" &&
    env.GESTOR_MONEY_WHATSAPP_ENVIO_REAL === "habilitado"
  if (!modoSimuladoValido && !modoOficialValido) throw invalida()
  const appUrl = env.GASTOS_WORKER_APP_DATABASE_URL?.trim()
  if (!appUrl || appUrl === config.databaseUrl) throw invalida()
  if (!mesmaBaseWorkerEApp(config.databaseUrl, appUrl)) throw invalida()
  try { autorizarDatasourceWorker(config.ambiente, appUrl) } catch { throw invalida() }
  if ((env.DATABASE_URL && env.DATABASE_URL !== appUrl) || (env.DIRECT_URL && env.DIRECT_URL !== appUrl)) throw invalida()
  process.env.DATABASE_URL = appUrl
  process.env.DIRECT_URL = appUrl

  const globalPrisma = globalThis as unknown as { omniRuntimePrisma?: PrismaClient }
  let appClientProprio: PrismaClient | null = null
  let prismaApp: PrismaClient

  if (config.ambiente === "producao") {
    // Worker standalone fora da Vercel: conecta explicitamente com o runtime restrito validado abaixo,
    // sem alterar lib/prisma.ts nem lib/db/datasource-policy.mjs globalmente.
    appClientProprio = new PrismaClient({ datasources: { db: { url: appUrl } }, log: [] })
    prismaApp = appClientProprio
  } else {
    // Importação tardia: só depois do guard; módulos server-only sob a condição react-server.
    prismaApp = (await import("@/lib/prisma")).prisma
  }

  try {
    const [papel] = await prismaApp.$queryRaw<Array<{ papel: string; sup: boolean; byp: boolean; cria: boolean; dml: boolean; dono: boolean }>>`
      SELECT current_user AS papel, r.rolsuper AS sup, r.rolbypassrls AS byp, (r.rolcreaterole OR r.rolcreatedb) AS cria,
        (has_table_privilege(current_user,'public.gm_assist_conversas','INSERT,UPDATE,SELECT')
          AND has_table_privilege(current_user,'public.gm_assist_respostas','INSERT,UPDATE,SELECT')) AS dml,
        EXISTS(SELECT 1 FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relowner=r.oid) AS dono
      FROM pg_roles r WHERE r.rolname=current_user`
    // Dono de tabela ignora RLS: o runtime do assistente nunca pode ser dono do schema.
    if (!papel || papel.sup || papel.byp || papel.cria || papel.dono || !papel.dml || papel.papel.startsWith("omni_gastos_")) {
      throw invalida()
    }
    if (appClientProprio) {
      globalPrisma.omniRuntimePrisma = appClientProprio
    }
  } catch (err) {
    if (appClientProprio) {
      await appClientProprio.$disconnect().catch(() => undefined)
    }
    throw err
  }

  const { cicloGestao, processadorStagingGestao, verificadorVinculoG006 } = await import("./gateway")
  const { transporteMetaGestao, transporteResultadoG006, transporteSimulado } = await import("./transporte")
  const transporte = modoOficialValido ? transporteMetaGestao({ env }) : transporteSimulado()
  const envioOriginal = transporte.enviar.bind(transporte)
  transporte.enviar = async (m, signal) => {
    const r = await envioOriginal(m, signal)
    // Sem conteúdo, sem telefone: só a identidade técnica do envio.
    if (r.tipo === "ACEITO") {
      observar({ evento: modoOficialValido ? "ENVIO_META" : "ENVIO_SIMULADO", ref: r.externalMessageId, versao: "g008-1" })
    }
    return r
  }
  // Integração fail-closed com R2 privado G003 (ativado pela missão OpenAI/R2):
  // só injeta o port R2 quando o gate G003-STORAGE estiver liberado no runtime; caso contrário permanece null.
  let storageDocumentos: DocumentoStoragePort | null = null
  try {
    const { diagnosticarStorageComprovantes } = await import("@/lib/gestor-money/server/documents-adapter")
    if (diagnosticarStorageComprovantes(env).runtimeLiberado) {
      const { resolverStorageDocumentosG003 } = await import("@/lib/gastos/documentos-storage")
      const { criarVerificadorPrivacidadeR2Real } = await import("@/lib/gastos/documentos-storage-verificador")
      storageDocumentos = resolverStorageDocumentosG003({
        env,
        verificadorPrivacidade: criarVerificadorPrivacidadeR2Real(env),
      })
    }
  } catch {
    storageDocumentos = null
  }
  const { manterLojasLiberadas } = await import("@/lib/gestor-money/liberacao/lojas")
  const pararLojas = await manterLojasLiberadas(prismaApp)
  observar({ evento: "ASSISTENTE_PRONTO", versao: "g008-1" })
  const depsGateway = { app: prismaApp, env, storageDocumentos }
  return {
    staging: processadorStagingGestao(depsGateway),
    aposCiclo: cicloGestao(db, transporte, env, depsGateway),
    envio: { verificarVinculo: verificadorVinculoG006(prismaApp, env),
      transporte: transporteResultadoG006(transporte, { app: prismaApp, fila: db, env }), env },
    encerrar: async () => {
      pararLojas()
      if (appClientProprio && globalPrisma.omniRuntimePrisma === appClientProprio) {
        globalPrisma.omniRuntimePrisma = undefined
      }
      await prismaApp.$disconnect()
    },
  }
}

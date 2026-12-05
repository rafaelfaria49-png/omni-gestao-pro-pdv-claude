"use server"
/**
 * Embedded Signup v5 (Coexistence) do canal financeiro do Gestor Money — Server Actions administrativas.
 *
 * - DESLIGADO por padrão: exige `GESTOR_MONEY_ENABLED=true` e `GESTOR_MONEY_COEX_SIGNUP=ligado`.
 * - Somente SUPER_ADMIN com autoridade de plataforma; identidade vem da sessão, nunca do formulário.
 * - O token de negócio nasce e morre no servidor (`concluirOnboardingCoex`); a resposta traz só IDs e verificações.
 * - Nada aqui cadastra canal, inscreve app, registra número, sincroniza histórico ou envia mensagem: o resultado
 *   orienta o operador (`scripts/gestor-money-whatsapp-ops.ts`), que executa os passos com papel próprio.
 * Erros voltam como resultado (Server Action mascara exceções em produção).
 */
import { prisma } from "@/lib/prisma"
import { requireEnterpriseSession } from "@/lib/auth/guard-enterprise"
import { isPlatformSession } from "@/lib/auth/access-policy"
import { interpretarEventoSignup } from "@/lib/gestor-money-assistente/whatsapp/coexistencia/evento-signup"
import { emitirSessaoCoex, hashAuditoria, verificarSessaoCoex } from "@/lib/gestor-money-assistente/whatsapp/coexistencia/sessao"
import { AUDITORIA_COEX, concluirOnboardingCoex, configuracaoCoex, type CodigoRecusa, type FetchGraph }
  from "@/lib/gestor-money-assistente/whatsapp/coexistencia/onboarding"

type Resultado<T> = { ok: true; dados: T } | { ok: false; erro: string; codigo?: string }

const MENSAGENS: Record<CodigoRecusa | "SESSAO", string> = {
  CONFIG: "Configuração do onboarding indisponível neste ambiente.",
  EVENTO_INVALIDO: "A Meta não confirmou um número ativo no WhatsApp Business App.",
  CODE_INVALIDO: "Autorização da Meta ausente ou inválida. Reinicie o processo.",
  REPLAY: "Esta autorização já foi usada. Reinicie o processo.",
  TROCA_FALHOU: "A autorização da Meta expirou ou foi recusada. Reinicie o processo.",
  TOKEN_INVALIDO: "A Meta não validou a autorização concedida.",
  APP_DIVERGENTE: "A autorização pertence a outro aplicativo Meta.",
  ESCOPO_AUSENTE: "Faltam permissões de WhatsApp na autorização concedida.",
  WABA_NAO_AUTORIZADA: "A conta WhatsApp escolhida não foi autorizada para este aplicativo.",
  WABA_NAO_EXCLUSIVA: "A conta WhatsApp escolhida tem outros números. Use uma conta exclusiva para o número financeiro.",
  NUMERO_DIVERGENTE: "O número conectado não é o número financeiro autorizado.",
  NUMERO_FORA_DO_APP: "O número não está em Coexistence com o WhatsApp Business App.",
  NUMERO_COMERCIAL: "O número comercial de atendimento não pode ser conectado ao Gestor Money.",
  CONFLITO_COMERCIAL: "O número ou a conta já pertence ao atendimento comercial do ERP.",
  GRAPH_INDISPONIVEL: "A Meta não respondeu agora. Tente novamente em instantes.",
  SESSAO: "Sessão de onboarding inválida ou expirada. Reinicie o processo.",
}

async function superAdmin(): Promise<string | null> {
  if (!configuracaoCoex(process.env)) return null
  const s = await requireEnterpriseSession()
  if (!s.ok) return null
  if (String(s.session.user.role).toUpperCase() !== "SUPER_ADMIN" || !isPlatformSession(s.session)) return null
  return s.session.user.id
}

export async function iniciarOnboardingCoexistencia(): Promise<Resultado<{
  estado: string; expiraEm: string; appId: string; configId: string; graphVersion: string
}>> {
  const userId = await superAdmin()
  const config = configuracaoCoex(process.env)
  if (!userId || !config) return { ok: false, erro: "Indisponível." }
  const sessao = emitirSessaoCoex(userId, process.env)
  if (!sessao) return { ok: false, erro: MENSAGENS.CONFIG, codigo: "CONFIG" }
  return { ok: true, dados: { estado: sessao.estado, expiraEm: new Date(sessao.expiraEm).toISOString(),
    appId: config.appId, configId: config.configId, graphVersion: config.graphVersion } }
}

const fetchGraph: FetchGraph = async (url, init) => {
  const r = await fetch(url, { method: init?.method ?? "GET", headers: init?.headers, body: init?.body,
    signal: init?.signal ?? AbortSignal.timeout(10_000), cache: "no-store" })
  return { status: r.status, json: () => r.json() }
}

export async function concluirOnboardingCoexistencia(input: { estado: string; origem: string; evento: unknown; code: string }):
  Promise<Resultado<{ phoneNumberId: string; wabaId: string; telefoneMascarado: string; isolamentoInscricao: "EXCLUSIVO" | "REVISAR";
    outrosAppsInscritos: string[] }>> {
  const userId = await superAdmin()
  if (!userId) return { ok: false, erro: "Indisponível." }
  const v = verificarSessaoCoex(input?.estado, userId, process.env)
  if (!v.ok) return { ok: false, erro: MENSAGENS.SESSAO, codigo: v.falha }
  // O servidor reinterpreta o evento; origem e dados do navegador são pista, não prova (a prova é a Graph API).
  const evento = interpretarEventoSignup(String(input?.origem ?? ""), input?.evento)
  try {
    const r = await concluirOnboardingCoex({ sessao: v.sessao, evento, code: input?.code }, { env: process.env, db: prisma, fetchFn: fetchGraph })
    if (!r.ok) return { ok: false, erro: MENSAGENS[r.codigo], codigo: r.codigo }
    const { phoneNumberId, wabaId, telefoneMascarado, isolamentoInscricao, outrosAppsInscritos } = r.dados
    return { ok: true, dados: { phoneNumberId, wabaId, telefoneMascarado, isolamentoInscricao, outrosAppsInscritos } }
  } catch {
    return { ok: false, erro: "Não foi possível concluir agora." }
  }
}

/** Cancelamento/erro no popup da Meta: só auditoria (sem dado sensível); a sessão continua de uso único. */
export async function registrarDesfechoSignupCoexistencia(input: { estado: string; origem: string; evento: unknown }):
  Promise<Resultado<{ registrado: boolean }>> {
  const userId = await superAdmin()
  if (!userId) return { ok: false, erro: "Indisponível." }
  const v = verificarSessaoCoex(input?.estado, userId, process.env)
  if (!v.ok) return { ok: false, erro: MENSAGENS.SESSAO, codigo: v.falha }
  const evento = interpretarEventoSignup(String(input?.origem ?? ""), input?.evento)
  if (evento.tipo !== "CANCELADO" && evento.tipo !== "ERRO") return { ok: true, dados: { registrado: false } }
  await prisma.logsAuditoria.create({ data: { action: AUDITORIA_COEX.recusado, userLabel: `coex:r:${evento.tipo}`,
    detail: `admin:${hashAuditoria(userId).slice(0, 12)}`, source: "gestor-money-coex" } }).catch(() => undefined)
  return { ok: true, dados: { registrado: true } }
}

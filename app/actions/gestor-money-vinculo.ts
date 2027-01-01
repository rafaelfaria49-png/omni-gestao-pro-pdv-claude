"use server"
/**
 * G007 — onboarding do vínculo WhatsApp do Gestor Money, iniciado pelo usuário AUTENTICADO.
 * Identidade vem só da sessão (nunca do formulário). DESLIGADO sem `GESTOR_MONEY_ENABLED=true` e
 * `GESTOR_MONEY_WHATSAPP_GESTAO=ligado`. Erros voltam como resultado (Server Action mascara exceções em produção).
 * Sem UI nesta entrega: a interface (Antigravity, #418) consome estas actions — contrato em
 * docs/ai-execution/_evidence/OMNI-GESTOR-MONEY-G007-G008-FINAL-INTEGRATION-002/CONTRATOS_PAREAMENTO_PR418.md.
 */
import { prisma } from "@/lib/prisma"
import { requireEnterpriseSession } from "@/lib/auth/guard-enterprise"
import { canalGestaoLigado } from "@/lib/gestor-money-assistente/whatsapp/webhook"
import { cancelarPareamento, CONSENTIMENTO_PILOTO_FOUNDER, CONSENTIMENTO_VERSAO_ATUAL, iniciarPareamento, revogarVinculo, situacaoVinculo, VinculoError } from "@/lib/gestor-money-assistente/whatsapp/vinculo"
import { configuracaoPilotoFounder, sessaoFounder } from "@/lib/gestor-money-assistente/whatsapp/piloto-founder"
import { e164 } from "@/lib/gastos/messaging-types"
import { pessoaComWhatsAppLiberado } from "@/lib/gestor-money/liberacao/telefones"
import { remetentePermitido } from "@/lib/gestor-money-assistente/whatsapp/remetentes"

type Resultado<T> = { ok: true; dados: T } | { ok: false; erro: string }
const MENSAGENS: Record<string, string> = {
  TELEFONE_INVALIDO: "Informe o telefone no formato internacional, por exemplo +5511999990000.",
  CONSENTIMENTO_AUSENTE: "É preciso aceitar os termos de uso do assistente pelo WhatsApp.",
  LIMITE_DESAFIOS: "Muitos códigos gerados na última hora. Tente novamente mais tarde.",
  USUARIO_INVALIDO: "Sua conta não pode vincular o WhatsApp agora.",
  SEM_VINCULO: "Não há WhatsApp vinculado à sua conta.",
}

async function usuario(): Promise<string | null> {
  if (!canalGestaoLigado(process.env)) return null
  const s = await requireEnterpriseSession()
  if (!s.ok) return null
  const userId = s.session.user.id
  if (process.env.GESTOR_MONEY_WHATSAPP_PILOTO_FOUNDER === "ligado" && configuracaoPilotoFounder(process.env)?.userId !== userId) return null
  return userId
}

function falha(e: unknown): { ok: false; erro: string } {
  return { ok: false, erro: e instanceof VinculoError ? MENSAGENS[e.codigo] : "Não foi possível concluir agora." }
}

export async function gerarCodigoVinculoWhatsApp(input: { telefoneE164: string; aceitouConsentimento: boolean; consentimentoVersao?: string }):
  Promise<Resultado<{ codigo: string; expiraEm: string; telefoneMascarado: string }>> {
  const userId = await usuario()
  if (!userId) return { ok: false, erro: "Indisponível." }
  const piloto = configuracaoPilotoFounder(process.env)
  if (piloto && input?.telefoneE164 !== piloto.remetente) return { ok: false, erro: "Telefone indisponível para o piloto." }
  if (piloto && input?.consentimentoVersao !== CONSENTIMENTO_PILOTO_FOUNDER) {
    return { ok: false, erro: "Atualize a página e aceite os termos do piloto." }
  }
  // Sem isto a pessoa receberia um código que o canal ignoraria em silêncio.
  const telefone = String(input?.telefoneE164 ?? "").trim()
  try {
    if (!piloto && e164.test(telefone) && !remetentePermitido(process.env, telefone) && !await pessoaComWhatsAppLiberado(prisma, [userId])) {
      return { ok: false, erro: "Este telefone ainda não está liberado para usar o assistente pelo WhatsApp." }
    }
    const r = await iniciarPareamento(prisma, { userId, telefoneE164: input?.telefoneE164,
      consentimentoVersao: input?.aceitouConsentimento === true
        ? piloto ? CONSENTIMENTO_PILOTO_FOUNDER : CONSENTIMENTO_VERSAO_ATUAL
        : "" })
    return { ok: true, dados: { codigo: r.codigo, expiraEm: r.expiraEm.toISOString(), telefoneMascarado: r.telefoneMascarado } }
  } catch (e) { return falha(e) }
}

export async function revogarVinculoWhatsApp(): Promise<Resultado<{ revogado: true }>> {
  const s = await requireEnterpriseSession()
  if (!s.ok) return { ok: false, erro: "Indisponível." }
  const userId = s.session.user.id
  try {
    const encerrarPiloto = process.env.GESTOR_MONEY_WHATSAPP_PILOTO_USER_ID === userId ||
      Boolean(await prisma.gmAssistVinculo.findFirst({ where: { ativoUsuario: userId, consentimentoVersao: CONSENTIMENTO_PILOTO_FOUNDER },
        select: { id: true } })) ||
      Boolean(await prisma.gmAssistDesafio.findFirst({ where: { pendenteUsuario: userId, consentimentoVersao: CONSENTIMENTO_PILOTO_FOUNDER },
        select: { id: true } }))
    if (!encerrarPiloto && !canalGestaoLigado(process.env)) return { ok: false, erro: "Indisponível." }
    await revogarVinculo(prisma, { userId, motivo: "USUARIO", encerrarPiloto })
    return { ok: true, dados: { revogado: true } }
  } catch (e) { return falha(e) }
}

/** Estado para a tela; a confirmação acontece no WhatsApp, então a UI consulta isto até VINCULADO/EXPIRADO. */
export async function situacaoVinculoWhatsApp() {
  const userId = await usuario()
  if (!userId) return { ok: false as const, erro: "Indisponível." }
  try {
    // Número do assistente só para exibição (o roteamento real é por whatsapp_canais, inacessível ao runtime web).
    const numero = process.env.GESTOR_MONEY_WHATSAPP_NUMERO_EXIBICAO?.trim() || null
    const situacao = await situacaoVinculo(prisma, userId)
    const piloto = configuracaoPilotoFounder(process.env)
    if (piloto) {
      const ativa = await sessaoFounder(prisma, piloto)
      return { ok: true as const, dados: { ...situacao, estado: !ativa && situacao.vinculado ? "EXPIRADO" as const : situacao.estado,
        consentimentoVersao: CONSENTIMENTO_PILOTO_FOUNDER, numeroAssistente: piloto.telefone, pilotoFounder: true } }
    }
    return { ok: true as const, dados: { ...situacao, numeroAssistente: numero } }
  } catch { return { ok: false as const, erro: "Não foi possível concluir agora." } }
}

export async function cancelarPareamentoWhatsApp(): Promise<Resultado<{ cancelado: boolean }>> {
  const userId = await usuario()
  if (!userId) return { ok: false, erro: "Indisponível." }
  try { return { ok: true, dados: await cancelarPareamento(prisma, userId) } } catch (e) { return falha(e) }
}

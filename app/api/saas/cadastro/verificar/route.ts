import { enviarTransacionaisAgora, json, lerCorpo, prepararRota, prisma } from "@/lib/saas/cadastro/http"
import { confirmarVerificacao, consultarVerificacao } from "@/lib/saas/cadastro/servico"
import { consumirLimites } from "@/lib/saas/rate-limit"
import { hmacIdentificador } from "@/lib/saas/tokens"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST /api/saas/cadastro/verificar — `{ token, acao: "consultar" | "confirmar", senha? }`.
 * "confirmar" exige a senha escolhida no cadastro (contra pré-sequestro de conta).
 * O token vem do FRAGMENTO do link (`#t=`), lido pela página e enviado no corpo: nunca em URL,
 * Referer ou log de acesso. "consultar" só lê (mostra qual conta será criada); "confirmar"
 * consome o token e provisiona numa transação única — repetir devolve o mesmo resultado.
 * Sem login automático: a resposta leva o email para preencher /login.
 */
export async function POST(req: Request) {
  const prep = await prepararRota(req)
  if (!prep.ok) return prep.resposta
  const { corpo, grande } = await lerCorpo(req)
  if (grande || !corpo || typeof corpo !== "object") return json({ ok: false, codigo: "INVALIDO" }, 400)
  const { token, acao, senha } = corpo as { token?: unknown; acao?: unknown; senha?: unknown }
  if (acao !== "consultar" && acao !== "confirmar") return json({ ok: false, codigo: "INVALIDO" }, 400)
  try {
    // Contra tentativa de adivinhar tokens: 60/10 min por origem.
    const lim = await consumirLimites(prisma, [{ escopo: "verificar:ip", chave: hmacIdentificador(prep.ctx.segredo, "ip", prep.ctx.ip), limite: 60, janelaSegundos: 600 }])
    if (!lim.permitido) return json({ ok: false, codigo: "LIMITE", mensagem: "Muitas tentativas. Aguarde alguns minutos." }, 429)
    const r = acao === "consultar" ? await consultarVerificacao(prisma, token) : await confirmarVerificacao(prisma, token, senha)
    if (acao === "confirmar" && (r.estado === "concluido" || r.estado === "nao_concluido")) await enviarTransacionaisAgora()
    return json({ ok: true, ...r }, 200)
  } catch {
    return json({ ok: false, codigo: "INDISPONIVEL", mensagem: "Não conseguimos confirmar agora. Nada foi criado. Tente de novo em instantes — o mesmo link continua valendo." }, 503)
  }
}

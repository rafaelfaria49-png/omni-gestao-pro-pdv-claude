import { type AcessoPerfilError, criarPerfilPessoal } from "@/lib/gastos/membros"
import {
  exigirGestorMoneyHabilitado,
  listarPerfisAutorizadosServidor,
  respostaPrivadaJson,
} from "@/lib/gestor-money/server/auth-boundary"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

/**
 * Lista perfis financeiros (PESSOAL e EMPRESA) autorizados exclusivamente
 * a partir da sessão do servidor e vínculos reais no PostgreSQL (G001).
 */
export async function GET() {
  const res = await listarPerfisAutorizadosServidor()
  if (!res.ok) return res.response
  return respostaPrivadaJson({ ok: true, perfis: res.perfis }, 200)
}

/** Cria o perfil pessoal de quem está na conta. Não recebe nada do navegador: o dono é a sessão. */
export async function POST() {
  const desligado = exigirGestorMoneyHabilitado()
  if (desligado) return desligado
  try {
    await criarPerfilPessoal()
  } catch (e) {
    const { code, status } = e as Partial<AcessoPerfilError>
    return respostaPrivadaJson({ ok: false, code, error: code ? "Sua conta não pode criar um perfil pessoal." : "Não foi possível criar agora. Tente de novo." }, code ? status ?? 403 : 503)
  }
  return GET()
}

import { NextResponse } from "next/server"
import { gestorMoneyAtivo } from "@/lib/gastos/ativacao"
import { respostaFinanceiraPrivada } from "@/lib/gastos/read-scope"
import type { IntegrationContractStatus } from "@/lib/gestor-money/contracts"
import { diagnosticarStorageComprovantes } from "@/lib/gestor-money/server/documents-adapter"
import { canalGestaoLigado } from "@/lib/gestor-money-assistente/whatsapp/webhook"
import { lerCanalGestaoRegistrado } from "@/lib/gestor-money-assistente/whatsapp/ingress-db"
import { diagnosticarCapacidadesMultimodais } from "@/lib/gestor-money-assistente/multimodal/contratos"
import { requireEnterpriseSession } from "@/lib/auth/guard-enterprise"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

/**
 * Sonda somente leitura de prontidão da integração real do Gestor Money (G001–G006 + G003-STORAGE).
 *
 * - Não executa escrita nem migration.
 * - Não altera flags hospedadas.
 * - Não expõe segredos ou dados financeiros (apenas flags e nomes de variáveis faltantes).
 * - Com `GESTOR_MONEY_ENABLED !== "true"` (padrão em Production), informa
 *   honestamente `MODULE_DISABLED` e todas as rotas operacionais respondem 404.
 */
export async function GET(req?: Request) {
  const moduleEnabled = gestorMoneyAtivo()
  const foundationMerged = true
  const resumo = {
    ok: true, moduleEnabled, foundationMerged,
    state: moduleEnabled ? "READY" : "MODULE_DISABLED",
    mensagem: moduleEnabled ? "Gestor Money disponível." : "Gestor Money desativado.",
  }
  if (!req || new URL(req.url).searchParams.get("diagnostico") !== "1") {
    return respostaFinanceiraPrivada(NextResponse.json({ ...resumo, contratos: [] }))
  }
  const auth = await requireEnterpriseSession()
  if (!auth.ok || !["ADMIN", "SUPER_ADMIN"].includes(auth.session.user.role)) {
    return respostaFinanceiraPrivada(NextResponse.json({ ok: false, error: "Acesso administrativo necessário." }, {
      status: !auth.ok && auth.status === 401 ? 401 : 403,
    }))
  }
  const storageG003 = diagnosticarStorageComprovantes()
  const canalFlagLigada = canalGestaoLigado(process.env)
  const envioRealHabilitado = process.env.GESTOR_MONEY_WHATSAPP_ENVIO_REAL === "habilitado"
  const templateRetomadaConfigurado = Boolean(process.env.GESTOR_MONEY_WHATSAPP_TEMPLATE_RETOMADA?.trim())
  const canal = canalFlagLigada ? await lerCanalGestaoRegistrado().catch(() => null) : null
  const multimodal = diagnosticarCapacidadesMultimodais(process.env, {
    canalOficialDisponivel: canal?.ativo === true,
    storagePermanenteDisponivel: storageG003.runtimeLiberado,
    storagePrivacidadeComprovada: storageG003.privacidadeComprovadaNoRuntime,
    storageMotivo: storageG003.motivo,
  })

  const contratos: IntegrationContractStatus[] = [
    {
      id: "G001",
      nome: "Perfis & Autorização (PESSOAL sem storeId / EMPRESA com storeId)",
      disponivelNoRuntime: moduleEnabled,
      origem: "lib/gastos/access.ts + rls-contexto.ts",
      detalhe: moduleEnabled
        ? "Ativo no runtime: contexto opaco emitido exclusivamente no servidor com RLS transacional."
        : "Integrado ao código; dormente enquanto GESTOR_MONEY_ENABLED !== 'true'.",
    },
    {
      id: "G002",
      nome: "Writers de Contas, Categorias e Movimentos",
      disponivelNoRuntime: moduleEnabled,
      origem: "lib/gastos/contas.ts + categorias.ts + financeiro-scope.ts",
      detalhe: moduleEnabled
        ? "Ativo para PESSOAL e EMPRESA sem loja fictícia."
        : "Integrado ao código; aguardando ativação controlada.",
    },
    {
      id: "G003",
      nome: "Readers & Comprovantes Privados (Gate G003-STORAGE)",
      disponivelNoRuntime: moduleEnabled,
      origem: "lib/gastos/documentos.ts + documentos-storage.ts + read-scope.ts",
      detalhe: !moduleEnabled
        ? "Integrado ao código (com gate fail-closed G003-STORAGE); dormente enquanto GESTOR_MONEY_ENABLED !== 'true'."
        : storageG003.privacidadeComprovadaNoRuntime
          ? "Ativo no runtime: storage privado R2 comprovado (G003-STORAGE) com download assinado <= 60s."
          : storageG003.runtimeLiberado
            ? "Configurado no runtime; privacidade real do Cloudflare R2 verificada antes de cada operação (download assinado <= 60s)."
            : `Leitura de metadados ativa; upload/download bloqueados (fail-closed · ${storageG003.bloqueioCodigo ?? "privacidade_bucket_nao_comprovada"}) até comprovação real da privacidade do bucket R2.`,
    },
    {
      id: "G004",
      nome: "Operações Atômicas (Despesas, Dívidas, Pagamentos, Transferências, Cartões, Limites e Faturas)",
      disponivelNoRuntime: moduleEnabled,
      origem: "lib/gastos/operacoes.ts + apply.ts + cartoes.ts",
      detalhe: moduleEnabled
        ? "Ativo com revisão/confirmação, idempotência, TRANSFERENCIA_INTERNA (PESSOAL/EMPRESA), limites canônicos de cartões, histórico imutável e bloqueio de limite insuficiente."
        : "Integrado ao código (incluindo limites canônicos de cartões e TRANSFERENCIA_INTERNA); rotas bloqueadas enquanto GESTOR_MONEY_ENABLED !== 'true'.",
    },
    {
      id: "G005",
      nome: "Consultas Consolidadas (CAIXA_REALIZADO / Centavos / Cartões por Ciclo)",
      disponivelNoRuntime: moduleEnabled,
      origem: "lib/gastos/query.ts + cartoes.ts",
      detalhe: moduleEnabled
        ? "Ativo em transação RepeatableRead somente leitura, incluindo projeção canônica de limites e faturas por ciclo."
        : "Integrado ao código; aguardando ativação controlada.",
    },
    {
      id: "G006",
      nome: "Canais, Fila e Outbox WhatsApp GESTAO",
      disponivelNoRuntime: canal?.ativo === true && envioRealHabilitado,
      origem: "lib/gastos/channels.ts + outbox.ts + worker.ts",
      detalhe:
        canal?.ativo === true && envioRealHabilitado
          ? `Canal GESTAO ativo (v${canal.versao}) com envio oficial habilitado${templateRetomadaConfigurado ? " e template 24h configurado" : " (sem template 24h)"}. Saúde do worker persistente verificada via workers/gastos/index.ts --health.`
          : canalFlagLigada
            ? "Ingresso habilitado, mas canal ativo ou envio real (GESTOR_MONEY_WHATSAPP_ENVIO_REAL=habilitado) ainda pendente."
            : "Fundação dormente; canal de gestão e envio oficial desligados por padrão.",
    },
    {
      id: "G007",
      nome: "Vínculo de Telefone WhatsApp & Webhook Oficial",
      disponivelNoRuntime: canal?.ativo === true,
      origem: "app/actions/gestor-money-vinculo.ts + lib/gestor-money-assistente/whatsapp/",
      detalhe:
        canal?.ativo
          ? "Canal ativo no cadastro de ingresso (/api/gestor-money/whatsapp/webhook com HMAC obrigatório). Entrega de mensagens e saúde do worker exigem verificação própria."
          : canalFlagLigada ? "Canal ativo não confirmado pelo ingresso." : "Canal desligado pela configuração.",
    },
  ]

  return respostaFinanceiraPrivada(
    NextResponse.json(
      {
        ...resumo,
        contratos,
        storageG003,
        multimodal,
        operacaoProvedores: "NAO_VERIFICADA_POR_ESTA_SONDA",
      },
      { status: 200 }
    )
  )
}

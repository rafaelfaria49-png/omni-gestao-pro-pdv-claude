import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import {
  DEFINICOES_ACOES_ADMINISTRATIVAS,
  calcularResumoVisaoGeral,
  consultarClientesLocal,
  motivoAuditoriaValido,
  papelPodeExecutarAcaoProposta,
  resolverDemoPlataformaPermitido,
  type CategoriaPendencia,
  type SituacaoComercial,
} from "@/components/platform/comercial/contratos"
import {
  CLIENTES_DETALHE_DEMO,
  DATA_REFERENCIA_DEMO,
  PENDENCIAS_DEMO,
  obterResumoVisaoGeralDemo,
} from "@/components/platform/comercial/demo-fixtures"
import { CentralClientesComercial } from "@/components/platform/comercial/central-clientes"
import { CentralPendenciasComercial } from "@/components/platform/comercial/central-pendencias"
import { DetalheClienteWorkspace } from "@/components/platform/comercial/detalhe-cliente"
import { PainelComercialHub } from "@/components/platform/comercial/painel-comercial-hub"
import { VisaoGeralComercial } from "@/components/platform/comercial/visao-geral"

describe("SAAS-004A — isolamento de demonstracao e seguranca", () => {
  it("Production (VERCEL_ENV=production) NUNCA permite modo demonstracao, mesmo com flag ligada", () => {
    expect(resolverDemoPlataformaPermitido({ VERCEL_ENV: "production" })).toBe(false)
    expect(resolverDemoPlataformaPermitido({ VERCEL_ENV: "production", SAAS_PLATAFORMA_DEMO: "on" })).toBe(false)
    expect(resolverDemoPlataformaPermitido({ VERCEL_ENV: "production", NODE_ENV: "development" })).toBe(false)
  })

  it("modo real e padrao fora de Production; DEMO exige SAAS_PLATAFORMA_DEMO=on explicito", () => {
    expect(resolverDemoPlataformaPermitido({ VERCEL_ENV: "preview" })).toBe(false)
    expect(resolverDemoPlataformaPermitido({ NODE_ENV: "development" })).toBe(false)
    expect(resolverDemoPlataformaPermitido({ NODE_ENV: "production", SAAS_PLATAFORMA_DEMO: "on" })).toBe(true)
    expect(resolverDemoPlataformaPermitido({ VERCEL_ENV: "preview", SAAS_PLATAFORMA_DEMO: "on" })).toBe(true)
    expect(resolverDemoPlataformaPermitido({ NODE_ENV: "production" })).toBe(false)
  })

  it("fixtures DEMO sao inequivocamente sinteticas e nao expoem tokens, segredos, senhaHash ou cartao", () => {
    const serializado = JSON.stringify({ clientes: CLIENTES_DETALHE_DEMO, pendencias: PENDENCIAS_DEMO })
    expect(serializado).not.toMatch(/\$aact_|sk_live_|pk_live_|whsec_|senhaHash|tokenHash|password/i)
    // Nenhum PAN de 16 digitos
    expect(serializado).not.toMatch(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/)
    for (const d of CLIENTES_DETALHE_DEMO) {
      expect(d.cliente.empresa).toContain("[DEMO]")
      expect(d.cliente.email.endsWith(".demo.omni.invalid")).toBe(true)
      for (const c of d.cobrancas) expect(c.sintetica).toBe(true)
    }
  })

  it("PainelComercialHub com demoPermitido=false entra em modo REAL sem seletores simulados nem dados DEMO", () => {
    const html = renderToStaticMarkup(
      React.createElement(PainelComercialHub, {
        demoPermitido: false,
        operadorPapel: "PLATFORM_ADMIN",
        operadorNome: "Operador Real",
      }),
    )
    expect(html).toContain("comercial-hub-real")
    expect(html).toContain("PLATFORM_ADMIN")
    expect(html).not.toContain("demo-seletor-papel")
    expect(html).not.toContain("demo-seletor-estado")
    expect(html).not.toContain("[DEMO]")
    expect(html).not.toContain("Padaria Sol Nascente")
    expect(html).not.toContain("demo.omni.invalid")
  })
})

describe("SAAS-004A — KPIs, estados comerciais, pendencias e D-12", () => {
  it("MRR soma exclusivamente assinaturas active; teste gratuito nunca soma em receita; pendente e separado", () => {
    const resumo = obterResumoVisaoGeralDemo("30d")
    const mrrEsperado = CLIENTES_DETALHE_DEMO.filter((d) => d.cliente.situacao === "active").reduce(
      (acc, d) => acc + d.cliente.valorContratadoCentavos,
      0,
    )
    expect(resumo.mrrContratadoCentavos).toBe(mrrEsperado)
    expect(resumo.mrrContratadoCentavos).toBe(6990 * 3) // 2 lojas + 1 loja ativas
    expect(resumo.receitaRecebidaPeriodoCentavos).toBe(6990 * 4)
    expect(resumo.valoresPendentesCentavos).toBe(6990 * 2)
    expect(resumo.receitaRecebidaPeriodoCentavos).not.toBe(resumo.valoresPendentesCentavos)

    // Base com somente testes ativos -> MRR e receita recebida = 0, conversao = null (nao inventa metrica)
    const soTestes = CLIENTES_DETALHE_DEMO.filter((d) => d.cliente.situacao === "trialing")
    const resumoSoTestes = calcularResumoVisaoGeral(soTestes, "30d", DATA_REFERENCIA_DEMO)
    expect(resumoSoTestes.mrrContratadoCentavos).toBe(0)
    expect(resumoSoTestes.receitaRecebidaPeriodoCentavos).toBe(0)
    expect(resumoSoTestes.taxaConversaoPct).toBeNull()
  })

  it("cobre todos os 9 estados comerciais (§5) e todas as 8 categorias de pendencia (§8)", () => {
    const situacoesEsperadas: SituacaoComercial[] = [
      "trialing",
      "trial_expired",
      "pending_payment",
      "active",
      "past_due",
      "canceled",
      "suspended",
    ]
    const presentes = new Set(CLIENTES_DETALHE_DEMO.map((d) => d.cliente.situacao))
    for (const s of situacoesEsperadas) expect(presentes.has(s)).toBe(true)

    const alertas = new Set(CLIENTES_DETALHE_DEMO.map((d) => d.cliente.alertaConciliacao))
    expect(alertas.has("resultado_desconhecido")).toBe(true)
    expect(alertas.has("divergencia_conciliacao")).toBe(true)

    const categoriasEsperadas: CategoriaPendencia[] = [
      "cadastro_nao_verificado",
      "provisionamento_falha",
      "email_falha",
      "cobranca_divergente",
      "webhook_pendente",
      "operacao_desconhecida",
      "conciliacao_revisao",
      "teste_proximo_vencimento",
    ]
    const catsPresentes = new Set(PENDENCIAS_DEMO.map((p) => p.categoria))
    for (const c of categoriasEsperadas) expect(catsPresentes.has(c)).toBe(true)
  })

  it("busca, filtra, ordena e pagina clientes de forma deterministica", () => {
    const base = CLIENTES_DETALHE_DEMO.map((d) => d.cliente)
    const filtrados = consultarClientesLocal(base, {
      busca: "sol nascente",
      situacao: "active",
      alertaConciliacao: "todos",
      ordenarPor: "empresa",
      direcao: "asc",
      pagina: 1,
      tamanhoPagina: 10,
    })
    expect(filtrados.total).toBe(1)
    expect(filtrados.itens[0].organizationId).toBe("demo-org-01")

    const paginado = consultarClientesLocal(base, {
      busca: "",
      situacao: "todas",
      alertaConciliacao: "todos",
      ordenarPor: "valorContratadoCentavos",
      direcao: "desc",
      pagina: 1,
      tamanhoPagina: 3,
    })
    expect(paginado.itens).toHaveLength(3)
    expect(paginado.totalPaginas).toBe(Math.ceil(base.length / 3))
    expect(paginado.itens[0].valorContratadoCentavos).toBeGreaterThanOrEqual(paginado.itens[1].valorContratadoCentavos)
  })

  it("todas as 11 acoes exigem motivo, confirmacao e auditoria; matriz D-12 distingue ADMIN e SUPORTE", () => {
    expect(DEFINICOES_ACOES_ADMINISTRATIVAS).toHaveLength(11)
    for (const acao of DEFINICOES_ACOES_ADMINISTRATIVAS) {
      expect(acao.exigeMotivo).toBe(true)
      expect(acao.exigeConfirmacao).toBe(true)
      expect(acao.gravaAuditoria).toBe(true)
      expect(papelPodeExecutarAcaoProposta("PLATFORM_ADMIN", acao.id)).toBe(true)
    }
    expect(papelPodeExecutarAcaoProposta("PLATFORM_SUPORTE", "estender_teste")).toBe(true)
    expect(papelPodeExecutarAcaoProposta("PLATFORM_SUPORTE", "reenviar_comunicacao")).toBe(true)
    // SAAS-004B §4: conciliacao manual restrita a PLATFORM_ADMIN porque pode alterar direito de uso.
    expect(papelPodeExecutarAcaoProposta("PLATFORM_SUPORTE", "consultar_cobranca")).toBe(false)
    expect(papelPodeExecutarAcaoProposta("PLATFORM_SUPORTE", "suspender_acesso")).toBe(false)
    expect(papelPodeExecutarAcaoProposta("PLATFORM_SUPORTE", "alterar_preco")).toBe(false)
    expect(papelPodeExecutarAcaoProposta("PLATFORM_SUPORTE", "conceder_cortesia")).toBe(false)
    expect(motivoAuditoriaValido("curto")).toBe(false)
    expect(motivoAuditoriaValido("Motivo valido de auditoria comercial")).toBe(true)
  })
})

describe("SAAS-004A — renderizacao SSR dos componentes em todos os estados", () => {
  const resumo = obterResumoVisaoGeralDemo("30d")
  const baseClientes = CLIENTES_DETALHE_DEMO.map((d) => d.cliente)
  const pag = consultarClientesLocal(baseClientes, {
    busca: "",
    situacao: "todas",
    alertaConciliacao: "todos",
    ordenarPor: "vencimento",
    direcao: "asc",
    pagina: 1,
    tamanhoPagina: 10,
  })

  it("renderiza PainelComercialHub DEMO com faixa inequivoca e sub-abas", () => {
    const html = renderToStaticMarkup(React.createElement(PainelComercialHub, { demoPermitido: true }))
    expect(html).toContain("MODO DEMONSTRAÇÃO")
    expect(html).toContain("Visão geral")
    expect(html).toContain("Clientes")
    expect(html).toContain("Pendências")
    expect(html).toContain("Ações e papéis D-12")
  })

  it("renderiza VisaoGeralComercial nos estados pronto, carregando, vazio e erro", () => {
    const comum = {
      resumo,
      periodo: "30d" as const,
      onPeriodoChange: () => {},
      situacaoFiltro: "todas" as const,
      onSituacaoFiltroChange: () => {},
      onIrParaClientesComFiltro: () => {},
      ehDemo: true,
    }
    expect(renderToStaticMarkup(React.createElement(VisaoGeralComercial, { ...comum, estadoTela: "pronto" }))).toContain("MRR contratado")
    expect(renderToStaticMarkup(React.createElement(VisaoGeralComercial, { ...comum, estadoTela: "carregando" }))).toContain("visao-geral-loading")
    expect(renderToStaticMarkup(React.createElement(VisaoGeralComercial, { ...comum, estadoTela: "vazio" }))).toContain("visao-geral-vazio")
    expect(renderToStaticMarkup(React.createElement(VisaoGeralComercial, { ...comum, estadoTela: "erro" }))).toContain("visao-geral-erro")
  })

  it("renderiza CentralClientesComercial nos 4 estados e com todas as 13 colunas", () => {
    const comum = {
      resultado: pag,
      filtro: {
        busca: "",
        situacao: "todas" as const,
        alertaConciliacao: "todos" as const,
        ordenarPor: "vencimento" as const,
        direcao: "asc" as const,
        pagina: 1,
        tamanhoPagina: 10,
      },
      onFiltroChange: () => {},
      onLimparFiltros: () => {},
      onSelecionarCliente: () => {},
    }
    const pronto = renderToStaticMarkup(React.createElement(CentralClientesComercial, { ...comum, estadoTela: "pronto" }))
    for (const col of ["Empresa", "Titular", "E-mail", "Telefone", "Cadastro", "Situação comercial", "Plano", "Lojas", "Usuários", "Fim do teste", "Próx. mensalidade", "Valor contratado", "Última atividade"]) {
      expect(pronto).toContain(col)
    }
    expect(renderToStaticMarkup(React.createElement(CentralClientesComercial, { ...comum, estadoTela: "carregando" }))).toContain("clientes-loading")
    expect(renderToStaticMarkup(React.createElement(CentralClientesComercial, { ...comum, estadoTela: "vazio" }))).toContain("clientes-vazio")
    expect(renderToStaticMarkup(React.createElement(CentralClientesComercial, { ...comum, estadoTela: "erro" }))).toContain("clientes-erro")
  })

  it("renderiza DetalheClienteWorkspace com as 8 abas e alertas de conciliacao/suspensao", () => {
    const inadimplente = CLIENTES_DETALHE_DEMO.find((d) => d.cliente.alertaConciliacao === "divergencia_conciliacao")!
    const html = renderToStaticMarkup(
      React.createElement(DetalheClienteWorkspace, {
        detalhe: inadimplente,
        papelVisual: "PLATFORM_ADMIN",
        onVoltar: () => {},
        onAbrirAcao: () => {},
        ehDemo: true,
      }),
    )
    for (const aba of ["Resumo", "Organização e lojas", "Usuários", "Assinatura", "Cobranças", "Histórico comercial", "Notificações", "Auditoria"]) {
      expect(html).toContain(aba)
    }
    expect(html).toContain("detalhe-alerta-conciliacao")
  })

  it("renderiza CentralPendenciasComercial nos 4 estados", () => {
    const comum = {
      pendencias: PENDENCIAS_DEMO,
      onAbrirOrganizacao: () => {},
      onAbrirAcao: () => {},
    }
    expect(renderToStaticMarkup(React.createElement(CentralPendenciasComercial, { ...comum, estadoTela: "pronto" }))).toContain("pendencias-lista")
    expect(renderToStaticMarkup(React.createElement(CentralPendenciasComercial, { ...comum, estadoTela: "carregando" }))).toContain("pendencias-loading")
    expect(renderToStaticMarkup(React.createElement(CentralPendenciasComercial, { ...comum, estadoTela: "vazio" }))).toContain("pendencias-vazio")
    expect(renderToStaticMarkup(React.createElement(CentralPendenciasComercial, { ...comum, estadoTela: "erro" }))).toContain("pendencias-erro")
  })
})

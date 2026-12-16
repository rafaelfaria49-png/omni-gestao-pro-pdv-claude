"use client"

import { useMemo, useState } from "react"
import {
  AlertCircle,
  BarChart3,
  FlaskConical,
  Lock,
  Shield,
  Users,
  Wrench,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { AcaoAdministrativaDialog } from "@/components/platform/comercial/acoes-administrativas-dialog"
import { CentralClientesComercial } from "@/components/platform/comercial/central-clientes"
import { CentralPendenciasComercial } from "@/components/platform/comercial/central-pendencias"
import {
  DEFINICOES_ACOES_ADMINISTRATIVAS,
  MATRIZ_PERMISSOES_D12,
  consultarClientesLocal,
  papelPodeExecutarAcaoProposta,
  type AcaoAdministrativaId,
  type DetalheClienteComercial,
  type FiltroClientesPlataforma,
  type PapelPlataformaProposto,
  type PeriodoVisaoGeral,
  type SituacaoComercial,
} from "@/components/platform/comercial/contratos"
import {
  CLIENTES_DETALHE_DEMO,
  PENDENCIAS_DEMO,
  obterDetalheClienteDemo,
  obterResumoVisaoGeralDemo,
} from "@/components/platform/comercial/demo-fixtures"
import { DetalheClienteWorkspace } from "@/components/platform/comercial/detalhe-cliente"
import { VisaoGeralComercial } from "@/components/platform/comercial/visao-geral"

type SubAba = "visao_geral" | "clientes" | "pendencias" | "acoes_d12"
type EstadoSimulado = "pronto" | "carregando" | "vazio" | "erro"

const FILTRO_INICIAL: FiltroClientesPlataforma = {
  busca: "",
  situacao: "todas",
  alertaConciliacao: "todos",
  ordenarPor: "vencimento",
  direcao: "asc",
  pagina: 1,
  tamanhoPagina: 10,
}

export function PainelComercialHub({ demoPermitido }: { demoPermitido: boolean }) {
  const [subAba, setSubAba] = useState<SubAba>("visao_geral")
  const [periodo, setPeriodo] = useState<PeriodoVisaoGeral>("30d")
  const [situacaoDestaque, setSituacaoDestaque] = useState<SituacaoComercial | "todas">("todas")
  const [filtroClientes, setFiltroClientes] = useState<FiltroClientesPlataforma>(FILTRO_INICIAL)
  const [clienteSelecionadoId, setClienteSelecionadoId] = useState<string | null>(null)
  const [papelVisual, setPapelVisual] = useState<PapelPlataformaProposto>("PLATFORM_ADMIN")
  const [estadoVisual, setEstadoVisual] = useState<EstadoSimulado>("pronto")
  const [acaoAberta, setAcaoAberta] = useState<{
    id: AcaoAdministrativaId
    detalhe: DetalheClienteComercial | null
  } | null>(null)

  const resumoDemo = useMemo(
    () => (demoPermitido ? obterResumoVisaoGeralDemo(periodo) : null),
    [demoPermitido, periodo],
  )

  const clientesResumoDemo = useMemo(
    () => (demoPermitido ? CLIENTES_DETALHE_DEMO.map((d) => d.cliente) : []),
    [demoPermitido],
  )

  const resultadoClientes = useMemo(
    () => consultarClientesLocal(clientesResumoDemo, filtroClientes),
    [clientesResumoDemo, filtroClientes],
  )

  const detalheSelecionado = useMemo(
    () => (demoPermitido && clienteSelecionadoId ? obterDetalheClienteDemo(clienteSelecionadoId) : null),
    [demoPermitido, clienteSelecionadoId],
  )

  // Isolamento absoluto de Production: sem dados fictícios fora do modo demonstração aprovado.
  if (!demoPermitido) {
    return (
      <section
        aria-labelledby="comercial-producao-titulo"
        className="flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-card p-6"
        data-testid="comercial-producao-aguardando"
      >
        <div className="flex min-w-0 items-start gap-3">
          <Lock className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="min-w-0">
            <h2 id="comercial-producao-titulo" className="text-base font-semibold text-foreground">
              Painel Comercial SaaS aguardando integração de dados reais (SAAS-004B)
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Os dados sintéticos de demonstração (SAAS-004A) permanecem desabilitados em Production. As abas de{" "}
              <strong>Solicitações e Pilotos</strong> continuam operando normalmente com dados reais.
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              Próxima etapa autorizada: conectar os endpoints autenticados <code className="font-mono">/api/platform/saas/*</code> com RBAC no servidor e auditoria em <code className="font-mono">PlatformAuditLog</code>.
            </p>
          </div>
        </div>
      </section>
    )
  }

  function irParaClientesComFiltro(situacao: SituacaoComercial | "todas") {
    setSituacaoDestaque(situacao)
    setFiltroClientes((prev) => ({ ...prev, situacao, pagina: 1 }))
    setClienteSelecionadoId(null)
    setSubAba("clientes")
  }

  function abrirOrganizacaoPorId(orgId: string) {
    setClienteSelecionadoId(orgId)
    setSubAba("clientes")
  }

  function abrirAcaoComOrg(id: AcaoAdministrativaId, orgId: string | null) {
    setAcaoAberta({
      id,
      detalhe: orgId ? obterDetalheClienteDemo(orgId) : null,
    })
  }

  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="comercial-hub-demo">
      {/* Faixa inequívoca de Modo Demonstração + Controles de prévia visual D-12 / estados */}
      <div
        role="status"
        data-testid="comercial-banner-demo"
        className="flex min-w-0 flex-col gap-3 rounded-lg border border-warning/45 bg-warning/12 p-3.5 text-xs text-foreground lg:flex-row lg:items-center lg:justify-between"
      >
        <div className="flex min-w-0 items-start gap-2.5">
          <FlaskConical className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <p className="font-semibold">
              MODO DEMONSTRAÇÃO · DADOS SINTÉTICOS (SAAS-004A)
            </p>
            <p className="mt-0.5 text-muted-foreground">
              Todos os clientes, valores e eventos abaixo são fictícios. Nenhuma mutação é gravada e nenhuma cobrança real existe; bloqueado automaticamente em Production.
            </p>
          </div>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <label htmlFor="demo-papel-d12" className="text-[11px] font-medium text-muted-foreground">
              Prévia D-12:
            </label>
            <select
              id="demo-papel-d12"
              value={papelVisual}
              onChange={(e) => setPapelVisual(e.target.value as PapelPlataformaProposto)}
              className="h-7 rounded-md border border-input bg-card px-2 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              data-testid="demo-seletor-papel"
            >
              <option value="PLATFORM_ADMIN">PLATFORM_ADMIN (proposta)</option>
              <option value="PLATFORM_SUPORTE">PLATFORM_SUPORTE (proposta)</option>
            </select>
          </div>

          <div className="flex min-w-0 items-center gap-1.5">
            <label htmlFor="demo-estado-tela" className="text-[11px] font-medium text-muted-foreground">
              Estado UI:
            </label>
            <select
              id="demo-estado-tela"
              value={estadoVisual}
              onChange={(e) => setEstadoVisual(e.target.value as EstadoSimulado)}
              className="h-7 rounded-md border border-input bg-card px-2 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              data-testid="demo-seletor-estado"
            >
              <option value="pronto">Dados DEMO</option>
              <option value="carregando">Loading</option>
              <option value="vazio">Empty state</option>
              <option value="erro">Erro</option>
            </select>
          </div>
        </div>
      </div>

      {/* Sub-navegação interna da área Comercial SaaS */}
      <Tabs
        value={subAba}
        onValueChange={(v) => {
          setSubAba(v as SubAba)
          if (v !== "clientes") setClienteSelecionadoId(null)
        }}
        className="min-w-0"
      >
        <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="w-full min-w-0 overflow-x-auto pb-1 sm:w-auto sm:pb-0">
            <TabsList className="inline-flex h-auto min-w-max flex-nowrap gap-1 p-1" aria-label="Áreas do painel comercial SaaS">
              <TabsTrigger value="visao_geral" data-testid="comercial-tab-visao-geral">
                <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
                Visão geral
              </TabsTrigger>
              <TabsTrigger value="clientes" data-testid="comercial-tab-clientes">
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                Clientes ({clientesResumoDemo.length})
              </TabsTrigger>
              <TabsTrigger value="pendencias" data-testid="comercial-tab-pendencias">
                <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                Pendências ({PENDENCIAS_DEMO.length})
              </TabsTrigger>
              <TabsTrigger value="acoes_d12" data-testid="comercial-tab-acoes-d12">
                <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                Ações e papéis D-12
              </TabsTrigger>
            </TabsList>
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => abrirAcaoComOrg("vincular_piloto", null)}
              data-testid="hub-acao-vincular-piloto"
            >
              Vincular piloto
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => abrirAcaoComOrg("criar_cliente_manual", null)}
              data-testid="hub-acao-criar-cliente"
            >
              Criar cliente manual
            </Button>
          </div>
        </div>

        <TabsContent value="visao_geral" className="mt-4">
          <VisaoGeralComercial
            resumo={resumoDemo}
            periodo={periodo}
            onPeriodoChange={setPeriodo}
            situacaoFiltro={situacaoDestaque}
            onSituacaoFiltroChange={setSituacaoDestaque}
            onIrParaClientesComFiltro={irParaClientesComFiltro}
            estadoTela={estadoVisual}
            onTentarNovamente={() => setEstadoVisual("pronto")}
            ehDemo
          />
        </TabsContent>

        <TabsContent value="clientes" className="mt-4">
          {detalheSelecionado && estadoVisual === "pronto" ? (
            <DetalheClienteWorkspace
              detalhe={detalheSelecionado}
              papelVisual={papelVisual}
              onVoltar={() => setClienteSelecionadoId(null)}
              onAbrirAcao={(id, det) => setAcaoAberta({ id, detalhe: det })}
              ehDemo
            />
          ) : (
            <CentralClientesComercial
              resultado={resultadoClientes}
              filtro={filtroClientes}
              onFiltroChange={(parcial) => setFiltroClientes((prev) => ({ ...prev, ...parcial }))}
              onLimparFiltros={() => setFiltroClientes(FILTRO_INICIAL)}
              onSelecionarCliente={(orgId) => setClienteSelecionadoId(orgId)}
              estadoTela={estadoVisual}
              onTentarNovamente={() => setEstadoVisual("pronto")}
            />
          )}
        </TabsContent>

        <TabsContent value="pendencias" className="mt-4">
          <CentralPendenciasComercial
            pendencias={PENDENCIAS_DEMO}
            estadoTela={estadoVisual}
            onTentarNovamente={() => setEstadoVisual("pronto")}
            onAbrirOrganizacao={abrirOrganizacaoPorId}
            onAbrirAcao={abrirAcaoComOrg}
          />
        </TabsContent>

        <TabsContent value="acoes_d12" className="mt-4 flex min-w-0 flex-col gap-5">
          {/* Matriz de Papéis D-12 (Proposta para aprovação humana) */}
          <section aria-labelledby="matriz-d12-titulo" className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-card p-4 sm:p-5" data-testid="comercial-matriz-d12">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 id="matriz-d12-titulo" className="text-base font-semibold text-foreground">
                  Papéis da plataforma — Proposta D-12
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {MATRIZ_PERMISSOES_D12.avisoAutoridade}
                </p>
              </div>
              <Badge variant="outline">Aguarda aprovação humana</Badge>
            </div>

            <div className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2">
              <div className={`min-w-0 rounded-md border p-3.5 ${papelVisual === "PLATFORM_ADMIN" ? "border-primary/45 bg-primary/8" : "border-border bg-surface/50"}`}>
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-foreground">PLATFORM_ADMIN</span>
                  {papelVisual === "PLATFORM_ADMIN" ? <Badge variant="secondary">Prévia ativa</Badge> : null}
                </div>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  {MATRIZ_PERMISSOES_D12.papeis.PLATFORM_ADMIN.resumo}
                </p>
              </div>

              <div className={`min-w-0 rounded-md border p-3.5 ${papelVisual === "PLATFORM_SUPORTE" ? "border-primary/45 bg-primary/8" : "border-border bg-surface/50"}`}>
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-foreground">PLATFORM_SUPORTE</span>
                  {papelVisual === "PLATFORM_SUPORTE" ? <Badge variant="secondary">Prévia ativa</Badge> : null}
                </div>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  {MATRIZ_PERMISSOES_D12.papeis.PLATFORM_SUPORTE.resumo}
                </p>
              </div>
            </div>
          </section>

          {/* Catálogo das 11 ações administrativas */}
          <section aria-labelledby="catalogo-acoes-titulo" className="flex min-w-0 flex-col gap-3" data-testid="comercial-catalogo-acoes">
            <div className="flex min-w-0 items-center gap-2">
              <Wrench className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <h3 id="catalogo-acoes-titulo" className="text-base font-semibold text-foreground">
                Ações administrativas previstas (11 fluxos com auditoria obrigatória)
              </h3>
            </div>
            <div className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2">
              {DEFINICOES_ACOES_ADMINISTRATIVAS.map((acao) => {
                const permitido = papelPodeExecutarAcaoProposta(papelVisual, acao.id)
                return (
                  <div key={acao.id} className="flex min-w-0 flex-col justify-between gap-3 rounded-lg border border-border bg-card p-4">
                    <div className="min-w-0">
                      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                        <h4 className="text-sm font-semibold text-foreground">{acao.titulo}</h4>
                        <div className="flex min-w-0 flex-wrap gap-1">
                          {acao.papeisPropostosD12.map((p) => (
                            <Badge key={p} variant="outline" className="font-mono text-[10px]">
                              {p}
                            </Badge>
                          ))}
                        </div>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">{acao.descricaoCurta}</p>
                      {acao.limiteSuporteD12 ? (
                        <p className="mt-1 text-[11px] text-muted-foreground">{acao.limiteSuporteD12}</p>
                      ) : null}
                      <p className="mt-1.5 font-mono text-[11px] text-muted-foreground">{acao.endpointPrevisto}</p>
                    </div>
                    <div className="flex min-w-0 items-center justify-between gap-2 border-t border-border pt-2.5">
                      <span className="text-[11px] text-muted-foreground">
                        Motivo + confirmação + PlatformAuditLog
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant={permitido ? "outline" : "ghost"}
                        onClick={() => abrirAcaoComOrg(acao.id, CLIENTES_DETALHE_DEMO[0]?.cliente.organizationId ?? null)}
                      >
                        Inspecionar modal
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>
          </section>
        </TabsContent>
      </Tabs>

      <AcaoAdministrativaDialog
        acaoId={acaoAberta?.id ?? null}
        detalhe={acaoAberta?.detalhe ?? null}
        papelVisual={papelVisual}
        onFechar={() => setAcaoAberta(null)}
      />
    </div>
  )
}

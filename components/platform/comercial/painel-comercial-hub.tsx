"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  FlaskConical,
  RefreshCw,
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
  type ClienteComercialResumo,
  type DetalheClienteComercial,
  type FiltroClientesPlataforma,
  type PapelPlataformaProposto,
  type PendenciaComercial,
  type PeriodoVisaoGeral,
  type RespostaPaginada,
  type ResumoVisaoGeralComercial,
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
type EstadoTela = "pronto" | "carregando" | "vazio" | "erro"

const FILTRO_INICIAL: FiltroClientesPlataforma = {
  busca: "",
  situacao: "todas",
  alertaConciliacao: "todos",
  ordenarPor: "vencimento",
  direcao: "asc",
  pagina: 1,
  tamanhoPagina: 10,
}

const PAGINA_VAZIA: RespostaPaginada<ClienteComercialResumo> = {
  itens: [],
  total: 0,
  pagina: 1,
  tamanhoPagina: 10,
  totalPaginas: 1,
}

/**
 * Painel Administrativo Comercial SaaS — OMNI-SAAS-004B.
 *
 * - Modo REAL (`demoPermitido = false`, padrão em todos os ambientes inclusive Production):
 *   conecta integralmente às APIs `/api/platform/saas/*` com RBAC D-12 resolvido no servidor.
 *   Remove seletores simulados de papel/estado e NUNCA usa fixtures DEMO como fallback de erro.
 * - Modo DEMO isolado (`demoPermitido = true`): reservado exclusivamente a prévias visuais com
 *   `SAAS_PLATAFORMA_DEMO=on` fora de Production.
 */
export function PainelComercialHub({
  demoPermitido,
  operadorPapel = "PLATFORM_ADMIN",
  operadorNome = "Plataforma",
}: {
  demoPermitido: boolean
  operadorPapel?: PapelPlataformaProposto
  operadorNome?: string
}) {
  const [subAba, setSubAba] = useState<SubAba>("visao_geral")
  const [periodo, setPeriodo] = useState<PeriodoVisaoGeral>("30d")
  const [situacaoDestaque, setSituacaoDestaque] = useState<SituacaoComercial | "todas">("todas")
  const [filtroClientes, setFiltroClientes] = useState<FiltroClientesPlataforma>(FILTRO_INICIAL)
  const [clienteSelecionadoId, setClienteSelecionadoId] = useState<string | null>(null)
  const [acaoAberta, setAcaoAberta] = useState<{
    id: AcaoAdministrativaId
    detalhe: DetalheClienteComercial | null
    signupRequestId?: string | null
  } | null>(null)

  // Controles de prévia visual — existem APENAS quando `demoPermitido === true`.
  const [papelDemo, setPapelDemo] = useState<PapelPlataformaProposto>("PLATFORM_ADMIN")
  const [estadoDemo, setEstadoDemo] = useState<EstadoTela>("pronto")

  // Estados REAIS (SAAS-004B)
  const [resumoReal, setResumoReal] = useState<ResumoVisaoGeralComercial | null>(null)
  const [estadoResumoReal, setEstadoResumoReal] = useState<EstadoTela>("carregando")
  const [erroPermissaoReal, setErroPermissaoReal] = useState<string | null>(null)

  const [clientesReal, setClientesReal] = useState<RespostaPaginada<ClienteComercialResumo>>(PAGINA_VAZIA)
  const [estadoClientesReal, setEstadoClientesReal] = useState<EstadoTela>("carregando")

  const [detalheReal, setDetalheReal] = useState<DetalheClienteComercial | null>(null)
  const [estadoDetalheReal, setEstadoDetalheReal] = useState<EstadoTela>("pronto")

  const [pendenciasReal, setPendenciasReal] = useState<PendenciaComercial[]>([])
  const [estadoPendenciasReal, setEstadoPendenciasReal] = useState<EstadoTela>("carregando")

  const papelEfetivo: PapelPlataformaProposto = demoPermitido ? papelDemo : operadorPapel

  const carregarResumo = useCallback(async () => {
    if (demoPermitido) return
    setEstadoResumoReal("carregando")
    setErroPermissaoReal(null)
    try {
      const r = await fetch(`/api/platform/saas/resumo?periodo=${encodeURIComponent(periodo)}`, {
        cache: "no-store",
      })
      const data = await r.json().catch(() => ({}))
      if (r.status === 401 || r.status === 403) {
        setErroPermissaoReal(data.error ?? "Permissão insuficiente para consultar o painel comercial.")
        setResumoReal(null)
        setEstadoResumoReal("erro")
        return
      }
      if (!r.ok || !data.ok || !data.resumo) {
        setResumoReal(null)
        setEstadoResumoReal("erro")
        return
      }
      const res = data.resumo as ResumoVisaoGeralComercial
      setResumoReal(res)
      setEstadoResumoReal(res.totalOrganizacoes === 0 ? "vazio" : "pronto")
    } catch {
      setResumoReal(null)
      setEstadoResumoReal("erro")
    }
  }, [demoPermitido, periodo])

  const carregarClientes = useCallback(async () => {
    if (demoPermitido) return
    setEstadoClientesReal("carregando")
    try {
      const params = new URLSearchParams({
        busca: filtroClientes.busca,
        situacao: filtroClientes.situacao,
        alertaConciliacao: filtroClientes.alertaConciliacao,
        ordenarPor: filtroClientes.ordenarPor,
        direcao: filtroClientes.direcao,
        pagina: String(filtroClientes.pagina),
        tamanhoPagina: String(filtroClientes.tamanhoPagina),
      })
      const r = await fetch(`/api/platform/saas/clientes?${params.toString()}`, { cache: "no-store" })
      const data = await r.json().catch(() => ({}))
      if (r.status === 401 || r.status === 403) {
        setErroPermissaoReal(data.error ?? "Permissão insuficiente para consultar clientes comerciais.")
        setClientesReal(PAGINA_VAZIA)
        setEstadoClientesReal("erro")
        return
      }
      if (!r.ok || !data.ok) {
        setClientesReal(PAGINA_VAZIA)
        setEstadoClientesReal("erro")
        return
      }
      const pag: RespostaPaginada<ClienteComercialResumo> = {
        itens: data.itens ?? [],
        total: data.total ?? 0,
        pagina: data.pagina ?? 1,
        tamanhoPagina: data.tamanhoPagina ?? filtroClientes.tamanhoPagina,
        totalPaginas: data.totalPaginas ?? 1,
      }
      setClientesReal(pag)
      setEstadoClientesReal(pag.total === 0 && !filtroClientes.busca && filtroClientes.situacao === "todas" && filtroClientes.alertaConciliacao === "todos" ? "vazio" : "pronto")
    } catch {
      setClientesReal(PAGINA_VAZIA)
      setEstadoClientesReal("erro")
    }
  }, [demoPermitido, filtroClientes])

  const carregarPendencias = useCallback(async () => {
    if (demoPermitido) return
    setEstadoPendenciasReal("carregando")
    try {
      const r = await fetch("/api/platform/saas/pendencias", { cache: "no-store" })
      const data = await r.json().catch(() => ({}))
      if (r.status === 401 || r.status === 403) {
        setErroPermissaoReal(data.error ?? "Permissão insuficiente para consultar pendências.")
        setPendenciasReal([])
        setEstadoPendenciasReal("erro")
        return
      }
      if (!r.ok || !data.ok) {
        setPendenciasReal([])
        setEstadoPendenciasReal("erro")
        return
      }
      const itens = (data.itens ?? []) as PendenciaComercial[]
      setPendenciasReal(itens)
      setEstadoPendenciasReal(itens.length === 0 ? "vazio" : "pronto")
    } catch {
      setPendenciasReal([])
      setEstadoPendenciasReal("erro")
    }
  }, [demoPermitido])

  const carregarDetalhe = useCallback(
    async (orgId: string) => {
      if (demoPermitido) return
      setEstadoDetalheReal("carregando")
      try {
        const r = await fetch(`/api/platform/saas/clientes/${encodeURIComponent(orgId)}`, { cache: "no-store" })
        const data = await r.json().catch(() => ({}))
        if (!r.ok || !data.ok || !data.detalhe) {
          setDetalheReal(null)
          setEstadoDetalheReal("erro")
          return
        }
        setDetalheReal(data.detalhe as DetalheClienteComercial)
        setEstadoDetalheReal("pronto")
      } catch {
        setDetalheReal(null)
        setEstadoDetalheReal("erro")
      }
    },
    [demoPermitido],
  )

  const recarregarTudoReal = useCallback(async () => {
    const orgDoModal = acaoAberta?.detalhe?.cliente.organizationId ?? null
    await Promise.all([
      carregarResumo(),
      carregarClientes(),
      carregarPendencias(),
      clienteSelecionadoId ? carregarDetalhe(clienteSelecionadoId) : Promise.resolve(),
      orgDoModal
        ? fetch(`/api/platform/saas/clientes/${encodeURIComponent(orgDoModal)}`, { cache: "no-store" })
            .then((r) => r.json())
            .then((d) => {
              if (d?.ok && d.detalhe) {
                setAcaoAberta((prev) =>
                  prev && prev.detalhe?.cliente.organizationId === orgDoModal
                    ? { ...prev, detalhe: d.detalhe as DetalheClienteComercial }
                    : prev,
                )
              }
            })
            .catch(() => {})
        : Promise.resolve(),
    ])
  }, [carregarResumo, carregarClientes, carregarPendencias, carregarDetalhe, clienteSelecionadoId, acaoAberta])

  useEffect(() => {
    if (!demoPermitido) void carregarResumo()
  }, [demoPermitido, carregarResumo])

  useEffect(() => {
    if (!demoPermitido) void carregarClientes()
  }, [demoPermitido, carregarClientes])

  useEffect(() => {
    if (!demoPermitido) void carregarPendencias()
  }, [demoPermitido, carregarPendencias])

  useEffect(() => {
    if (!demoPermitido && clienteSelecionadoId) {
      void carregarDetalhe(clienteSelecionadoId)
    } else if (!clienteSelecionadoId) {
      setDetalheReal(null)
    }
  }, [demoPermitido, clienteSelecionadoId, carregarDetalhe])

  // Fixtures DEMO — usadas EXCLUSIVAMENTE quando `demoPermitido === true`, NUNCA como fallback de erro.
  const resumoDemo = useMemo(
    () => (demoPermitido ? obterResumoVisaoGeralDemo(periodo) : null),
    [demoPermitido, periodo],
  )
  const clientesResumoDemo = useMemo(
    () => (demoPermitido ? CLIENTES_DETALHE_DEMO.map((d) => d.cliente) : []),
    [demoPermitido],
  )
  const resultadoClientesDemo = useMemo(
    () => (demoPermitido ? consultarClientesLocal(clientesResumoDemo, filtroClientes) : PAGINA_VAZIA),
    [demoPermitido, clientesResumoDemo, filtroClientes],
  )
  const detalheDemo = useMemo(
    () => (demoPermitido && clienteSelecionadoId ? obterDetalheClienteDemo(clienteSelecionadoId) : null),
    [demoPermitido, clienteSelecionadoId],
  )

  const resumoAtivo = demoPermitido ? resumoDemo : resumoReal
  const estadoResumoAtivo = demoPermitido ? estadoDemo : estadoResumoReal
  const resultadoClientesAtivo = demoPermitido ? resultadoClientesDemo : clientesReal
  const estadoClientesAtivo = demoPermitido ? estadoDemo : estadoClientesReal
  const pendenciasAtivas = demoPermitido ? PENDENCIAS_DEMO : pendenciasReal
  const estadoPendenciasAtivo = demoPermitido ? estadoDemo : estadoPendenciasReal
  const detalheAtivo = demoPermitido ? detalheDemo : detalheReal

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

  async function abrirAcaoComOrg(id: AcaoAdministrativaId, orgId: string | null, pendenciaId?: string) {
    const signupRequestId = pendenciaId?.startsWith("signup:") ? pendenciaId.slice("signup:".length) : null
    if (demoPermitido) {
      setAcaoAberta({
        id,
        detalhe: orgId ? obterDetalheClienteDemo(orgId) : null,
        signupRequestId,
      })
      return
    }
    if (!orgId) {
      setAcaoAberta({ id, detalhe: null, signupRequestId })
      return
    }
    if (detalheReal && detalheReal.cliente.organizationId === orgId) {
      setAcaoAberta({ id, detalhe: detalheReal, signupRequestId })
      return
    }
    try {
      const r = await fetch(`/api/platform/saas/clientes/${encodeURIComponent(orgId)}`, { cache: "no-store" })
      const data = await r.json().catch(() => ({}))
      setAcaoAberta({ id, detalhe: data?.ok ? (data.detalhe as DetalheClienteComercial) : null, signupRequestId })
    } catch {
      setAcaoAberta({ id, detalhe: null, signupRequestId })
    }
  }

  const podeAdmin = papelEfetivo === "PLATFORM_ADMIN"

  return (
    <div
      className="flex min-w-0 flex-col gap-5"
      data-testid={demoPermitido ? "comercial-hub-demo" : "comercial-hub-real"}
    >
      {/* Cabeçalho de estado real vs faixa DEMO isolada */}
      {demoPermitido ? (
        <div
          role="status"
          data-testid="comercial-banner-demo"
          className="flex min-w-0 flex-col gap-3 rounded-lg border border-warning/45 bg-warning/12 p-3.5 text-xs text-foreground lg:flex-row lg:items-center lg:justify-between"
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <FlaskConical className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-semibold">MODO DEMONSTRAÇÃO · DADOS SINTÉTICOS (SAAS-004A)</p>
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
                value={papelDemo}
                onChange={(e) => setPapelDemo(e.target.value as PapelPlataformaProposto)}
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
                value={estadoDemo}
                onChange={(e) => setEstadoDemo(e.target.value as EstadoTela)}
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
      ) : (
        <div
          className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-4 py-2.5 text-xs"
          data-testid="comercial-barra-operador-real"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Shield className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="font-medium text-foreground">Operador autenticado: {operadorNome}</span>
            <Badge variant="secondary" className="font-mono text-[10px]" data-testid="operador-papel-servidor">
              {operadorPapel}
            </Badge>
            {resumoReal?.ambienteCobranca ? (
              <Badge variant="outline" className="font-mono text-[10px]">
                ambiente: {resumoReal.ambienteCobranca}
              </Badge>
            ) : null}
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => void recarregarTudoReal()}
            data-testid="comercial-recarregar-real"
          >
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Atualizar dados
          </Button>
        </div>
      )}

      {erroPermissaoReal ? (
        <div
          role="alert"
          data-testid="comercial-erro-permissao"
          className="flex items-start gap-2.5 rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-foreground"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
          <p>{erroPermissaoReal}</p>
        </div>
      ) : null}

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
                Clientes ({resultadoClientesAtivo.total})
              </TabsTrigger>
              <TabsTrigger value="pendencias" data-testid="comercial-tab-pendencias">
                <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                Pendências ({pendenciasAtivas.length})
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
              disabled={!demoPermitido && !podeAdmin}
              onClick={() => void abrirAcaoComOrg("vincular_piloto", null)}
              data-testid="hub-acao-vincular-piloto"
            >
              Vincular piloto
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!demoPermitido && !podeAdmin}
              onClick={() => void abrirAcaoComOrg("criar_cliente_manual", null)}
              data-testid="hub-acao-criar-cliente"
            >
              Criar cliente manual
            </Button>
          </div>
        </div>

        <TabsContent value="visao_geral" className="mt-4">
          <VisaoGeralComercial
            resumo={resumoAtivo}
            periodo={periodo}
            onPeriodoChange={setPeriodo}
            situacaoFiltro={situacaoDestaque}
            onSituacaoFiltroChange={setSituacaoDestaque}
            onIrParaClientesComFiltro={irParaClientesComFiltro}
            estadoTela={estadoResumoAtivo}
            onTentarNovamente={() => (demoPermitido ? setEstadoDemo("pronto") : void carregarResumo())}
            ehDemo={demoPermitido}
          />
        </TabsContent>

        <TabsContent value="clientes" className="mt-4">
          {clienteSelecionadoId && !demoPermitido && estadoDetalheReal === "carregando" ? (
            <div className="rounded-lg border border-border bg-card p-6 text-sm text-muted-foreground" data-testid="detalhe-carregando">
              Carregando ficha comercial da organização…
            </div>
          ) : clienteSelecionadoId && !demoPermitido && estadoDetalheReal === "erro" ? (
            <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-5 text-sm" data-testid="detalhe-erro">
              <span>Não foi possível carregar o detalhe desta organização.</span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setClienteSelecionadoId(null)}>
                  Voltar
                </Button>
                <Button size="sm" variant="outline" onClick={() => void carregarDetalhe(clienteSelecionadoId)}>
                  Tentar novamente
                </Button>
              </div>
            </div>
          ) : detalheAtivo && (demoPermitido ? estadoDemo === "pronto" : estadoDetalheReal === "pronto") ? (
            <DetalheClienteWorkspace
              detalhe={detalheAtivo}
              papelVisual={papelEfetivo}
              onVoltar={() => setClienteSelecionadoId(null)}
              onAbrirAcao={(id, det) => setAcaoAberta({ id, detalhe: det })}
              ehDemo={demoPermitido}
            />
          ) : (
            <CentralClientesComercial
              resultado={resultadoClientesAtivo}
              filtro={filtroClientes}
              onFiltroChange={(parcial) => setFiltroClientes((prev) => ({ ...prev, ...parcial }))}
              onLimparFiltros={() => setFiltroClientes(FILTRO_INICIAL)}
              onSelecionarCliente={(orgId) => setClienteSelecionadoId(orgId)}
              estadoTela={estadoClientesAtivo}
              onTentarNovamente={() => (demoPermitido ? setEstadoDemo("pronto") : void carregarClientes())}
            />
          )}
        </TabsContent>

        <TabsContent value="pendencias" className="mt-4">
          <CentralPendenciasComercial
            pendencias={pendenciasAtivas}
            estadoTela={estadoPendenciasAtivo}
            onTentarNovamente={() => (demoPermitido ? setEstadoDemo("pronto") : void carregarPendencias())}
            onAbrirOrganizacao={abrirOrganizacaoPorId}
            onAbrirAcao={(id, orgId, pendenciaId) => void abrirAcaoComOrg(id, orgId, pendenciaId)}
          />
        </TabsContent>

        <TabsContent value="acoes_d12" className="mt-4 flex min-w-0 flex-col gap-5">
          <section aria-labelledby="matriz-d12-titulo" className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-card p-4 sm:p-5" data-testid="comercial-matriz-d12">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 id="matriz-d12-titulo" className="text-base font-semibold text-foreground">
                  Papéis da plataforma — D-12 (aplicado no servidor)
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {demoPermitido
                    ? MATRIZ_PERMISSOES_D12.avisoAutoridade
                    : "Autorização aplicada no servidor a partir do papel persistido em platform_operator_roles (D-12)."}
                </p>
              </div>
              <Badge variant="outline">{demoPermitido ? "Aguarda aprovação humana" : "Enforce no servidor"}</Badge>
            </div>

            <div className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2">
              <div className={`min-w-0 rounded-md border p-3.5 ${papelEfetivo === "PLATFORM_ADMIN" ? "border-primary/45 bg-primary/8" : "border-border bg-surface/50"}`}>
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-foreground">PLATFORM_ADMIN</span>
                  {papelEfetivo === "PLATFORM_ADMIN" ? <Badge variant="secondary">{demoPermitido ? "Prévia ativa" : "Seu papel atual"}</Badge> : null}
                </div>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  {MATRIZ_PERMISSOES_D12.papeis.PLATFORM_ADMIN.resumo}
                </p>
              </div>

              <div className={`min-w-0 rounded-md border p-3.5 ${papelEfetivo === "PLATFORM_SUPORTE" ? "border-primary/45 bg-primary/8" : "border-border bg-surface/50"}`}>
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-foreground">PLATFORM_SUPORTE</span>
                  {papelEfetivo === "PLATFORM_SUPORTE" ? <Badge variant="secondary">{demoPermitido ? "Prévia ativa" : "Seu papel atual"}</Badge> : null}
                </div>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  {MATRIZ_PERMISSOES_D12.papeis.PLATFORM_SUPORTE.resumo}
                </p>
              </div>
            </div>
          </section>

          <section aria-labelledby="catalogo-acoes-titulo" className="flex min-w-0 flex-col gap-3" data-testid="comercial-catalogo-acoes">
            <div className="flex min-w-0 items-center gap-2">
              <Wrench className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <h3 id="catalogo-acoes-titulo" className="text-base font-semibold text-foreground">
                Ações administrativas (11 fluxos com auditoria obrigatória)
              </h3>
            </div>
            <div className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2">
              {DEFINICOES_ACOES_ADMINISTRATIVAS.map((acao) => {
                const permitido = papelPodeExecutarAcaoProposta(papelEfetivo, acao.id)
                const acaoSemOrg = acao.id === "criar_cliente_manual" || acao.id === "vincular_piloto"
                // Em modo real (P2-6), nunca pre-seleciona silenciosamente o 1º cliente da lista.
                const orgAlvo = demoPermitido
                  ? CLIENTES_DETALHE_DEMO[0]?.cliente.organizationId ?? null
                  : detalheReal?.cliente.organizationId ?? null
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
                      {demoPermitido || acaoSemOrg || orgAlvo ? (
                        <Button
                          type="button"
                          size="sm"
                          variant={permitido ? "outline" : "ghost"}
                          onClick={() => void abrirAcaoComOrg(acao.id, acaoSemOrg ? null : orgAlvo)}
                        >
                          {demoPermitido ? "Inspecionar modal" : "Abrir fluxo"}
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setSubAba("clientes")}
                        >
                          Selecionar cliente
                        </Button>
                      )}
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
        signupRequestId={acaoAberta?.signupRequestId ?? null}
        papelVisual={papelEfetivo}
        ehDemo={demoPermitido}
        onFechar={() => setAcaoAberta(null)}
        onConcluido={demoPermitido ? undefined : recarregarTudoReal}
        onRecarregarConflito={demoPermitido ? undefined : recarregarTudoReal}
      />
    </div>
  )
}

"use client"

import { AlertTriangle, ArrowDown, ArrowUp, ChevronLeft, ChevronRight, RefreshCw, Search, SlidersHorizontal, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  BadgeAlertaConciliacao,
  BadgeSituacaoComercial,
} from "@/components/platform/comercial/badges-status"
import {
  formatarDataCurta,
  formatarDataHoraCurta,
  formatarMoedaBrl,
  type AlertaConciliacao,
  type ClienteComercialResumo,
  type FiltroClientesPlataforma,
  type OrdenacaoClientesCampo,
  type RespostaPaginada,
  type SituacaoComercial,
} from "@/components/platform/comercial/contratos"

type EstadoTela = "pronto" | "carregando" | "vazio" | "erro"

type Props = {
  resultado: RespostaPaginada<ClienteComercialResumo>
  filtro: FiltroClientesPlataforma
  onFiltroChange: (parcial: Partial<FiltroClientesPlataforma>) => void
  onLimparFiltros: () => void
  onSelecionarCliente: (organizationId: string) => void
  estadoTela: EstadoTela
  onTentarNovamente?: () => void
}

const OPCOES_SITUACAO: { id: SituacaoComercial | "todas"; rotulo: string }[] = [
  { id: "todas", rotulo: "Todas as situações" },
  { id: "trialing", rotulo: "Teste ativo" },
  { id: "trial_expired", rotulo: "Teste vencido" },
  { id: "pending_payment", rotulo: "Pagamento pendente" },
  { id: "active", rotulo: "Assinatura ativa" },
  { id: "past_due", rotulo: "Inadimplente" },
  { id: "canceled", rotulo: "Cancelada" },
  { id: "suspended", rotulo: "Suspensa" },
]

const OPCOES_ALERTA: { id: AlertaConciliacao | "todos"; rotulo: string }[] = [
  { id: "todos", rotulo: "Qualquer conciliação" },
  { id: "resultado_desconhecido", rotulo: "Resultado desconhecido" },
  { id: "divergencia_conciliacao", rotulo: "Divergência em conciliação" },
  { id: "nenhum", rotulo: "Sem pendência de conciliação" },
]

const OPCOES_ORDENACAO: { id: OrdenacaoClientesCampo; rotulo: string }[] = [
  { id: "vencimento", rotulo: "Próximo vencimento" },
  { id: "cadastradoEm", rotulo: "Data de cadastro" },
  { id: "valorContratadoCentavos", rotulo: "Valor contratado" },
  { id: "ultimaAtividadeEm", rotulo: "Última atividade" },
  { id: "empresa", rotulo: "Nome da empresa" },
]

export function CentralClientesComercial({
  resultado,
  filtro,
  onFiltroChange,
  onLimparFiltros,
  onSelecionarCliente,
  estadoTela,
  onTentarNovamente,
}: Props) {
  const temFiltroAtivo =
    filtro.busca.trim().length > 0 ||
    filtro.situacao !== "todas" ||
    filtro.alertaConciliacao !== "todos"

  return (
    <section aria-labelledby="central-clientes-titulo" className="flex min-w-0 flex-col gap-4" data-testid="comercial-central-clientes">
      <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h2 id="central-clientes-titulo" className="text-lg font-semibold tracking-tight text-foreground">
            Central de clientes
          </h2>
          <p className="text-sm text-muted-foreground">
            Organizações comerciais com busca, filtros, ordenação e paginação prontos para consulta no servidor (SAAS-004B).
          </p>
        </div>
        <span className="text-xs tabular-nums text-muted-foreground" data-testid="clientes-contagem">
          {estadoTela === "pronto" ? `${resultado.total} ${resultado.total === 1 ? "organização" : "organizações"}` : "—"}
        </span>
      </div>

      {/* Barra de busca, filtros e ordenação */}
      <div className="flex min-w-0 flex-col gap-2.5 rounded-lg border border-border bg-card p-3">
        <div className="grid min-w-0 grid-cols-1 gap-2 md:grid-cols-12">
          <div className="relative min-w-0 md:col-span-5">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <label htmlFor="clientes-busca" className="sr-only">
              Buscar por empresa, titular, e-mail, telefone ou protocolo
            </label>
            <Input
              id="clientes-busca"
              type="search"
              placeholder="Buscar empresa, titular, e-mail, telefone ou protocolo…"
              value={filtro.busca}
              onChange={(e) => onFiltroChange({ busca: e.target.value, pagina: 1 })}
              className="pl-8"
              data-testid="clientes-busca"
            />
          </div>

          <div className="min-w-0 md:col-span-3">
            <label htmlFor="clientes-filtro-situacao" className="sr-only">
              Filtrar por situação comercial
            </label>
            <select
              id="clientes-filtro-situacao"
              value={filtro.situacao}
              onChange={(e) => onFiltroChange({ situacao: e.target.value as SituacaoComercial | "todas", pagina: 1 })}
              className="h-8 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              data-testid="clientes-filtro-situacao"
            >
              {OPCOES_SITUACAO.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.rotulo}
                </option>
              ))}
            </select>
          </div>

          <div className="min-w-0 md:col-span-2">
            <label htmlFor="clientes-filtro-alerta" className="sr-only">
              Filtrar por conciliação
            </label>
            <select
              id="clientes-filtro-alerta"
              value={filtro.alertaConciliacao}
              onChange={(e) => onFiltroChange({ alertaConciliacao: e.target.value as AlertaConciliacao | "todos", pagina: 1 })}
              className="h-8 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {OPCOES_ALERTA.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.rotulo}
                </option>
              ))}
            </select>
          </div>

          <div className="flex min-w-0 items-center gap-1.5 md:col-span-2">
            <label htmlFor="clientes-ordenar" className="sr-only">
              Ordenar clientes
            </label>
            <select
              id="clientes-ordenar"
              value={filtro.ordenarPor}
              onChange={(e) => onFiltroChange({ ordenarPor: e.target.value as OrdenacaoClientesCampo, pagina: 1 })}
              className="h-8 w-full min-w-0 rounded-md border border-input bg-background px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {OPCOES_ORDENACAO.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.rotulo}
                </option>
              ))}
            </select>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-8 w-8 shrink-0"
              aria-label={filtro.direcao === "asc" ? "Ordem crescente — alternar para decrescente" : "Ordem decrescente — alternar para crescente"}
              onClick={() => onFiltroChange({ direcao: filtro.direcao === "asc" ? "desc" : "asc", pagina: 1 })}
            >
              {filtro.direcao === "asc" ? <ArrowUp className="h-3.5 w-3.5" /> : <ArrowDown className="h-3.5 w-3.5" />}
            </Button>
          </div>
        </div>

        {temFiltroAtivo ? (
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-border pt-2 text-xs text-muted-foreground">
            <span className="flex min-w-0 items-center gap-1.5">
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Filtros ativos aplicados
            </span>
            <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={onLimparFiltros}>
              <X className="mr-1 h-3 w-3" aria-hidden="true" />
              Limpar filtros
            </Button>
          </div>
        ) : null}
      </div>

      {/* Estados: loading / erro / vazio / tabela */}
      {estadoTela === "carregando" ? (
        <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card p-4" data-testid="clientes-loading" aria-busy="true">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="grid min-w-0 grid-cols-4 gap-3 py-2">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-4 w-1/2" />
            </div>
          ))}
        </div>
      ) : null}

      {estadoTela === "erro" ? (
        <div
          role="alert"
          data-testid="clientes-erro"
          className="flex min-w-0 flex-col items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-5 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground">Falha ao consultar a lista de clientes</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Não foi possível obter a página solicitada de organizações comerciais. Tente novamente ou verifique a conexão.
              </p>
            </div>
          </div>
          {onTentarNovamente ? (
            <Button variant="outline" size="sm" onClick={onTentarNovamente}>
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Tentar novamente
            </Button>
          ) : null}
        </div>
      ) : null}

      {estadoTela === "vazio" || (estadoTela === "pronto" && resultado.itens.length === 0) ? (
        <div
          data-testid="clientes-vazio"
          className="flex min-w-0 flex-col items-start gap-2 rounded-lg border border-dashed border-border bg-surface/60 p-6"
        >
          <p className="text-sm font-semibold text-foreground">
            {temFiltroAtivo ? "Nenhum cliente encontrado para os filtros aplicados" : "Nenhuma organização cadastrada"}
          </p>
          <p className="text-xs text-muted-foreground">
            {temFiltroAtivo
              ? "Revise o termo de busca, a situação comercial ou o filtro de conciliação."
              : "Novas contas provisionadas ou vinculadas aparecerão nesta central."}
          </p>
          {temFiltroAtivo ? (
            <Button type="button" variant="outline" size="sm" className="mt-1" onClick={onLimparFiltros}>
              Limpar filtros
            </Button>
          ) : null}
        </div>
      ) : null}

      {estadoTela === "pronto" && resultado.itens.length > 0 ? (
        <>
          {/* Mobile (< md): lista empilhada sem overflow horizontal */}
          <div className="flex min-w-0 flex-col gap-2.5 md:hidden" data-testid="clientes-lista-mobile">
            {resultado.itens.map((c) => (
              <article
                key={c.organizationId}
                className="flex min-w-0 flex-col gap-2.5 rounded-lg border border-border bg-card p-3.5"
              >
                <div className="flex min-w-0 items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-semibold text-foreground">{c.empresa}</h3>
                    <p className="truncate text-xs text-muted-foreground">
                      {c.titular} · {c.protocolo}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    onClick={() => onSelecionarCliente(c.organizationId)}
                  >
                    Abrir
                  </Button>
                </div>

                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <BadgeSituacaoComercial situacao={c.situacao} />
                  <BadgeAlertaConciliacao alerta={c.alertaConciliacao} />
                </div>

                <dl className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                  <div className="min-w-0">
                    <dt className="text-muted-foreground">E-mail</dt>
                    <dd className="truncate text-foreground">{c.email}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-muted-foreground">Telefone</dt>
                    <dd className="truncate tabular-nums text-foreground">{c.telefone}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-muted-foreground">Plano / Lojas</dt>
                    <dd className="truncate text-foreground">
                      {c.planoNome} · {c.quantidadeLojas} {c.quantidadeLojas === 1 ? "loja" : "lojas"}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-muted-foreground">Usuários</dt>
                    <dd className="tabular-nums text-foreground">
                      {c.usuariosUtilizados}/{c.usuariosLimite}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-muted-foreground">Valor contratado</dt>
                    <dd className="font-medium tabular-nums text-foreground">
                      {formatarMoedaBrl(c.valorContratadoCentavos)}/mês
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-muted-foreground">Teste / Mensalidade</dt>
                    <dd className="tabular-nums text-foreground">
                      {formatarDataCurta(c.proximaMensalidadeEm ?? c.trialEndsAt)}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-muted-foreground">Cadastro</dt>
                    <dd className="tabular-nums text-foreground">{formatarDataCurta(c.cadastradoEm)}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-muted-foreground">Última atividade</dt>
                    <dd className="tabular-nums text-foreground">{formatarDataHoraCurta(c.ultimaAtividadeEm)}</dd>
                  </div>
                </dl>
              </article>
            ))}
          </div>

          {/* Desktop (>= md): tabela completa com todas as 13 colunas, scroll contido no wrapper */}
          <div className="hidden min-w-0 overflow-hidden rounded-lg border border-border bg-card md:block" data-testid="clientes-tabela-desktop">
            <div className="w-full min-w-0 overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-surface/70 hover:bg-surface/70">
                    <TableHead className="min-w-[180px]">Empresa</TableHead>
                    <TableHead className="min-w-[140px]">Titular</TableHead>
                    <TableHead className="min-w-[180px]">E-mail</TableHead>
                    <TableHead className="min-w-[125px]">Telefone</TableHead>
                    <TableHead className="min-w-[100px]">Cadastro</TableHead>
                    <TableHead className="min-w-[175px]">Situação comercial</TableHead>
                    <TableHead className="min-w-[130px]">Plano</TableHead>
                    <TableHead className="text-right">Lojas</TableHead>
                    <TableHead className="text-right">Usuários</TableHead>
                    <TableHead className="min-w-[110px]">Fim do teste</TableHead>
                    <TableHead className="min-w-[120px]">Próx. mensalidade</TableHead>
                    <TableHead className="min-w-[115px] text-right">Valor contratado</TableHead>
                    <TableHead className="min-w-[135px]">Última atividade</TableHead>
                    <TableHead className="text-right">Detalhe</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {resultado.itens.map((c) => (
                    <TableRow
                      key={c.organizationId}
                      className="cursor-pointer transition-colors hover:bg-surface/70"
                      onClick={() => onSelecionarCliente(c.organizationId)}
                      data-testid={`cliente-row-${c.organizationId}`}
                    >
                      <TableCell className="font-medium text-foreground">
                        <div className="flex min-w-0 flex-col">
                          <span className="truncate">{c.empresa}</span>
                          <span className="font-mono text-[11px] text-muted-foreground">{c.protocolo}</span>
                        </div>
                      </TableCell>
                      <TableCell className="text-foreground">{c.titular}</TableCell>
                      <TableCell className="max-w-[210px] truncate text-muted-foreground">{c.email}</TableCell>
                      <TableCell className="tabular-nums text-muted-foreground">{c.telefone}</TableCell>
                      <TableCell className="tabular-nums text-muted-foreground">{formatarDataCurta(c.cadastradoEm)}</TableCell>
                      <TableCell>
                        <div className="flex min-w-0 flex-col items-start gap-1">
                          <BadgeSituacaoComercial situacao={c.situacao} />
                          <BadgeAlertaConciliacao alerta={c.alertaConciliacao} />
                        </div>
                      </TableCell>
                      <TableCell className="text-foreground">{c.planoNome}</TableCell>
                      <TableCell className="text-right tabular-nums text-foreground">{c.quantidadeLojas}</TableCell>
                      <TableCell className="text-right tabular-nums text-foreground">
                        {c.usuariosUtilizados}/{c.usuariosLimite}
                      </TableCell>
                      <TableCell className="tabular-nums text-muted-foreground">{formatarDataCurta(c.trialEndsAt)}</TableCell>
                      <TableCell className="tabular-nums text-muted-foreground">{formatarDataCurta(c.proximaMensalidadeEm)}</TableCell>
                      <TableCell className="text-right font-medium tabular-nums text-foreground">
                        {formatarMoedaBrl(c.valorContratadoCentavos)}
                      </TableCell>
                      <TableCell className="tabular-nums text-muted-foreground">{formatarDataHoraCurta(c.ultimaAtividadeEm)}</TableCell>
                      <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => onSelecionarCliente(c.organizationId)}
                          data-testid={`cliente-abrir-${c.organizationId}`}
                        >
                          Inspecionar
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>

          {/* Paginação server-ready */}
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="tabular-nums">
              Página <strong className="text-foreground">{resultado.pagina}</strong> de{" "}
              <strong className="text-foreground">{resultado.totalPaginas}</strong> · {resultado.total} registros
            </span>
            <div className="flex min-w-0 items-center gap-2">
              <label htmlFor="clientes-por-pagina" className="sr-only">
                Registros por página
              </label>
              <select
                id="clientes-por-pagina"
                value={filtro.tamanhoPagina}
                onChange={(e) => onFiltroChange({ tamanhoPagina: Number(e.target.value), pagina: 1 })}
                className="h-8 rounded-md border border-input bg-card px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value={5}>5 / página</option>
                <option value={10}>10 / página</option>
                <option value={25}>25 / página</option>
              </select>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={resultado.pagina <= 1}
                onClick={() => onFiltroChange({ pagina: resultado.pagina - 1 })}
              >
                <ChevronLeft className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                Anterior
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={resultado.pagina >= resultado.totalPaginas}
                onClick={() => onFiltroChange({ pagina: resultado.pagina + 1 })}
              >
                Próxima
                <ChevronRight className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          </div>
        </>
      ) : null}
    </section>
  )
}

"use client"

import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bell,
  Building2,
  CreditCard,
  FileText,
  History,
  Receipt,
  ShieldCheck,
  Users,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  BadgeAlertaConciliacao,
  BadgeModoAcesso,
  BadgeSituacaoComercial,
  BadgeStatusCobranca,
} from "@/components/platform/comercial/badges-status"
import {
  formatarDataCurta,
  formatarDataHoraCurta,
  formatarMoedaBrl,
  papelPodeExecutarAcaoProposta,
  type AcaoAdministrativaId,
  type DetalheClienteComercial,
  type PapelPlataformaProposto,
} from "@/components/platform/comercial/contratos"

type Props = {
  detalhe: DetalheClienteComercial
  papelVisual: PapelPlataformaProposto
  onVoltar: () => void
  onAbrirAcao: (acao: AcaoAdministrativaId, detalhe: DetalheClienteComercial) => void
  ehDemo: boolean
}

const ACOES_RAPIDAS: { id: AcaoAdministrativaId; rotulo: string }[] = [
  { id: "estender_teste", rotulo: "Estender teste" },
  { id: "conceder_cortesia", rotulo: "Conceder cortesia" },
  { id: "consultar_cobranca", rotulo: "Conciliar cobrança" },
  { id: "reenviar_comunicacao", rotulo: "Reenviar comunicação" },
  { id: "alterar_preco", rotulo: "Alterar preço" },
  { id: "conceder_desconto", rotulo: "Conceder desconto" },
  { id: "revogar_cortesia", rotulo: "Revogar cortesia" },
  { id: "suspender_acesso", rotulo: "Suspender acesso" },
  { id: "reativar_assinatura", rotulo: "Reativar assinatura" },
]

export function DetalheClienteWorkspace({
  detalhe,
  papelVisual,
  onVoltar,
  onAbrirAcao,
  ehDemo,
}: Props) {
  const { cliente, assinatura } = detalhe

  return (
    <section
      aria-labelledby="detalhe-cliente-titulo"
      className="flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-card p-4 sm:p-5"
      data-testid="comercial-detalhe-cliente"
    >
      {/* Cabeçalho do workspace */}
      <div className="flex min-w-0 flex-col gap-3 border-b border-border pb-4">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onVoltar}
            className="-ml-2 h-8 px-2"
            data-testid="detalhe-voltar"
          >
            <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Voltar para clientes
          </Button>
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {ehDemo ? <Badge variant="outline">DEMO sintético</Badge> : null}
            <Badge variant="outline" className="font-mono text-[11px]">
              {cliente.protocolo}
            </Badge>
            <BadgeModoAcesso modo={assinatura.modoEfetivo} />
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-2 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h2 id="detalhe-cliente-titulo" className="text-lg font-semibold tracking-tight text-foreground">
                {cliente.empresa}
              </h2>
              <BadgeSituacaoComercial situacao={cliente.situacao} />
              <BadgeAlertaConciliacao alerta={cliente.alertaConciliacao} />
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              Titular: <span className="text-foreground">{cliente.titular}</span> · {cliente.email} · {cliente.telefone}
            </p>
          </div>

          <div className="flex min-w-0 flex-wrap gap-1.5">
            {ACOES_RAPIDAS.slice(0, 4).map((acao) => {
              const permitido = papelPodeExecutarAcaoProposta(papelVisual, acao.id)
              return (
                <Button
                  key={acao.id}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onAbrirAcao(acao.id, detalhe)}
                  title={!permitido ? "Proposta D-12: reservada ao PLATFORM_ADMIN (clique para ver requisitos)." : undefined}
                  data-testid={`detalhe-acao-${acao.id}`}
                >
                  {acao.rotulo}
                </Button>
              )
            })}
          </div>
        </div>

        {assinatura.alertaConciliacao !== "nenhum" && assinatura.detalheAlertaConciliacao ? (
          <div
            role="status"
            data-testid="detalhe-alerta-conciliacao"
            className={`flex min-w-0 items-start gap-2.5 rounded-md border px-3 py-2.5 text-xs ${
              assinatura.alertaConciliacao === "divergencia_conciliacao"
                ? "border-destructive/40 bg-destructive/10 text-foreground"
                : "border-warning/45 bg-warning/15 text-foreground"
            }`}
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0">{assinatura.detalheAlertaConciliacao}</p>
          </div>
        ) : null}

        {assinatura.status === "suspended" && assinatura.suspendedReason ? (
          <div
            role="status"
            className="flex min-w-0 items-start gap-2.5 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-foreground"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
            <p className="min-w-0">
              <strong>Suspensão administrativa ({assinatura.suspendedMode}):</strong> {assinatura.suspendedReason} · Estado preservado:{" "}
              <code className="font-mono">{assinatura.statusAntesSuspensao ?? "—"}</code>.
            </p>
          </div>
        ) : null}
      </div>

      {/* 8 Abas do workspace */}
      <Tabs defaultValue="resumo" className="min-w-0">
        <div className="w-full min-w-0 overflow-x-auto pb-1">
          <TabsList className="inline-flex h-auto min-w-max flex-nowrap gap-1 p-1" aria-label="Seções do detalhe do cliente">
            <TabsTrigger value="resumo" data-testid="detalhe-tab-resumo">
              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
              Resumo
            </TabsTrigger>
            <TabsTrigger value="lojas" data-testid="detalhe-tab-lojas">
              <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
              Organização e lojas ({detalhe.lojas.length})
            </TabsTrigger>
            <TabsTrigger value="usuarios" data-testid="detalhe-tab-usuarios">
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              Usuários ({detalhe.usuarios.length})
            </TabsTrigger>
            <TabsTrigger value="assinatura" data-testid="detalhe-tab-assinatura">
              <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
              Assinatura
            </TabsTrigger>
            <TabsTrigger value="cobrancas" data-testid="detalhe-tab-cobrancas">
              <Receipt className="h-3.5 w-3.5" aria-hidden="true" />
              Cobranças ({detalhe.cobrancas.length})
            </TabsTrigger>
            <TabsTrigger value="historico" data-testid="detalhe-tab-historico">
              <History className="h-3.5 w-3.5" aria-hidden="true" />
              Histórico comercial ({detalhe.historico.length})
            </TabsTrigger>
            <TabsTrigger value="notificacoes" data-testid="detalhe-tab-notificacoes">
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
              Notificações ({detalhe.notificacoes.length})
            </TabsTrigger>
            <TabsTrigger value="auditoria" data-testid="detalhe-tab-auditoria">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Auditoria ({detalhe.auditoria.length})
            </TabsTrigger>
          </TabsList>
        </div>

        {/* Aba 1: Resumo */}
        <TabsContent value="resumo" className="mt-3 flex min-w-0 flex-col gap-4">
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <DadoCard rotulo="Valor contratado" valor={`${formatarMoedaBrl(assinatura.precoContratadoCentavos)}/mês`} nota={`${cliente.quantidadeLojas} loja(s) × ${formatarMoedaBrl(assinatura.precoPorLojaCentavos)}`} />
            <DadoCard rotulo="Usuários / Limite" valor={`${cliente.usuariosUtilizados} / ${cliente.usuariosLimite}`} nota="Contagem total nas lojas da organização" />
            <DadoCard rotulo="Vendas (7d / 30d)" valor={`${detalhe.usoAgregado.vendasUltimos7Dias} / ${detalhe.usoAgregado.vendasUltimos30Dias}`} nota="Agregado por contagem (sem ler itens)" />
            <DadoCard rotulo="Último login" valor={formatarDataHoraCurta(detalhe.usoAgregado.ultimoLoginEm)} nota={`Caixas abertos agora: ${detalhe.usoAgregado.caixasAbertosAgora}`} />
          </div>

          <div className="rounded-md border border-border bg-surface/60 p-4">
            <h3 className="text-sm font-semibold text-foreground">Ações administrativas disponíveis para esta organização</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Todas exigem motivo obrigatório, confirmação explícita e registro em <code className="font-mono">PlatformAuditLog</code>.
              {ehDemo ? " Execução real desabilitada no modo DEMO." : " Operações auditadas no servidor com CAS."}
            </p>
            <div className="mt-3 flex min-w-0 flex-wrap gap-2">
              {ACOES_RAPIDAS.map((acao) => {
                const permitidoD12 = papelPodeExecutarAcaoProposta(papelVisual, acao.id)
                return (
                  <Button
                    key={acao.id}
                    type="button"
                    size="sm"
                    variant={permitidoD12 ? "outline" : "ghost"}
                    onClick={() => onAbrirAcao(acao.id, detalhe)}
                    className={!permitidoD12 ? "border border-dashed border-border text-muted-foreground" : undefined}
                  >
                    {acao.rotulo}
                    {!permitidoD12 ? " (Admin)" : ""}
                  </Button>
                )
              })}
            </div>
          </div>
        </TabsContent>

        {/* Aba 2: Organização e lojas */}
        <TabsContent value="lojas" className="mt-3 flex min-w-0 flex-col gap-3">
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3">
            <DadoCard rotulo="Organização ID" valor={cliente.organizationId} nota={`Origem: ${cliente.origem}`} mono />
            <DadoCard rotulo="Documento fiscal" valor={detalhe.documentoMascarado ?? "Não informado"} nota="Sempre mascarado na interface" mono />
            <DadoCard rotulo="Cadastrada em" valor={formatarDataHoraCurta(cliente.cadastradoEm)} nota={`Protocolo ${cliente.protocolo}`} />
          </div>

          <div className="flex min-w-0 flex-col gap-2">
            {detalhe.lojas.map((loja) => (
              <div key={loja.storeId} className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-surface/50 p-3.5">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">{loja.nome}</p>
                    <p className="text-xs text-muted-foreground">
                      {loja.ramo} · <code className="font-mono">{loja.storeId}</code> · criada em {formatarDataCurta(loja.criadaEm)}
                    </p>
                  </div>
                  <Badge variant="outline" className="tabular-nums">
                    Usuários {loja.usuariosAtivos}/{loja.usuariosLimite}
                  </Badge>
                </div>
                <div className="flex min-w-0 flex-wrap gap-1">
                  {loja.modulosAtivos.map((m) => (
                    <span key={m} className="rounded-sm border border-border bg-card px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                      {m}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </TabsContent>

        {/* Aba 3: Usuários */}
        <TabsContent value="usuarios" className="mt-3 flex min-w-0 flex-col gap-2">
          <p className="text-xs text-muted-foreground">
            Listagem segura: nunca expõe <code className="font-mono">senhaHash</code>, tokens ou sessões.
          </p>
          <div className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
            {detalhe.usuarios.map((u) => (
              <div key={u.userId} className="flex min-w-0 flex-wrap items-center justify-between gap-2 p-3 text-sm">
                <div className="min-w-0">
                  <p className="font-medium text-foreground">{u.nome}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {u.email} · Loja: {u.lojaNome}
                  </p>
                </div>
                <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
                  <Badge variant="outline">{u.role}</Badge>
                  {u.papelOrganizacao ? <Badge variant="secondary">{u.papelOrganizacao}</Badge> : null}
                  <Badge variant="outline" className={u.ativo ? "border-success/35 bg-success/10" : "bg-muted text-muted-foreground"}>
                    {u.ativo ? "Ativo" : "Inativo"}
                  </Badge>
                  <span className="tabular-nums text-muted-foreground">Login: {formatarDataHoraCurta(u.ultimoLoginEm)}</span>
                </div>
              </div>
            ))}
          </div>
        </TabsContent>

        {/* Aba 4: Assinatura */}
        <TabsContent value="assinatura" className="mt-3">
          <dl className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <DadoCard rotulo="Status comercial" valor={assinatura.status} nota={`Motivo entitlement: ${assinatura.motivoModo}`} mono />
            <DadoCard rotulo="Versão (CAS) / Geração" valor={`v${assinatura.versao} · gen ${assinatura.geracaoCobranca}`} nota="Controle otimista de concorrência" mono />
            <DadoCard rotulo="Provedor / Ambiente" valor={assinatura.provedor ? `${assinatura.provedor} (${assinatura.provedorAmbiente})` : "Sem provedor"} nota={`Método: ${assinatura.metodoPagamento ?? "não contratado"}`} />
            <DadoCard rotulo="Teste grátis" valor={`${formatarDataCurta(assinatura.trialStartedAt)} → ${formatarDataCurta(assinatura.trialEndsAt)}`} nota="Fronteira semiaberta controlada pelo servidor" />
            <DadoCard rotulo="Período pago atual" valor={`${formatarDataCurta(assinatura.currentPeriodStart)} → ${formatarDataCurta(assinatura.currentPeriodEnd)}`} nota={assinatura.cancelAtPeriodEnd ? `Cancelamento agendado em ${formatarDataCurta(assinatura.canceledAt)}` : "Renovação regular"} />
            <DadoCard rotulo="Carência / Cortesia" valor={formatarDataCurta(assinatura.graceEndsAt)} nota={`Cortesia até: ${formatarDataCurta(assinatura.cortesiaAte)}`} />
            <DadoCard rotulo="Limited since" valor={formatarDataHoraCurta(assinatura.limitedSince)} nota="Referência da janela de 24h do caixa aberto" />
            <DadoCard rotulo="Última conciliação" valor={formatarDataHoraCurta(assinatura.ultimaConciliacaoEm)} nota="Reconsulta idempotente no provedor" />
            <DadoCard rotulo="Status antes suspensão" valor={assinatura.statusAntesSuspensao ?? "—"} nota="Preservado durante suspensão administrativa" mono />
            <DadoCard
              rotulo="Preço personalizado / Desconto"
              valor={
                assinatura.precoPersonalizadoPorLojaCentavos
                  ? `${formatarMoedaBrl(assinatura.precoPersonalizadoPorLojaCentavos)}/loja`
                  : `${formatarMoedaBrl(assinatura.precoPorLojaCentavos)}/loja (padrão)`
              }
              nota={
                assinatura.descontoTipo && assinatura.descontoValor
                  ? `Desconto: ${assinatura.descontoTipo === "percentual" ? `${assinatura.descontoValor}%` : formatarMoedaBrl(assinatura.descontoValor)} (${assinatura.descontoEscopo ?? "por_loja"})${assinatura.descontoValidoAte ? ` até ${formatarDataCurta(assinatura.descontoValidoAte)}` : ""}`
                  : assinatura.provedorSubscriptionIdAtiva
                    ? "Recorrência ativa no provedor (alteração remota bloqueada até homologação Sandbox)"
                    : "Sem desconto comercial ativo"
              }
            />
          </dl>
        </TabsContent>

        {/* Aba 5: Cobranças */}
        <TabsContent value="cobrancas" className="mt-3 flex min-w-0 flex-col gap-2">
          {detalhe.cobrancas.length === 0 ? (
            <EstadoAbaVazio texto="Nenhuma cobrança registrada para esta organização." />
          ) : (
            <div className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
              {detalhe.cobrancas.map((c) => (
                <div key={c.chargeId} className="flex min-w-0 flex-wrap items-center justify-between gap-2 p-3 text-sm">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 font-medium text-foreground">
                      <span className="font-mono text-xs">{c.referenciaCurta}</span>
                      <span>· {c.metodo === "pix" ? "Pix" : c.metodo === "cartao" ? "Cartão hospedado" : "Indefinido"}</span>
                      {c.sintetica ? <Badge variant="outline">sintética</Badge> : null}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Vencimento: {formatarDataCurta(c.venceEm)} · Pago em: {formatarDataHoraCurta(c.pagoEm)} · Reconsultada: {formatarDataHoraCurta(c.reconsultadaEm)}
                    </p>
                    {c.divergencia ? (
                      <p className="mt-1 text-xs font-medium text-destructive">Divergência: {c.divergencia}</p>
                    ) : null}
                  </div>
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="font-semibold tabular-nums text-foreground">{formatarMoedaBrl(c.valorCentavos)}</span>
                    <BadgeStatusCobranca status={c.status} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </TabsContent>

        {/* Aba 6: Histórico comercial */}
        <TabsContent value="historico" className="mt-3">
          {detalhe.historico.length === 0 ? (
            <EstadoAbaVazio texto="Nenhuma transição registrada em subscription_history." />
          ) : (
            <ol className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
              {detalhe.historico.map((h) => (
                <li key={h.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 p-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">
                      <code className="font-mono text-xs">{h.de}</code> → <code className="font-mono text-xs">{h.para}</code>{" "}
                      <span className="font-normal text-muted-foreground">({h.motivo})</span>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Ator: <code className="font-mono">{h.ator}</code> · Versão v{h.versao}
                    </p>
                  </div>
                  <span className="text-xs tabular-nums text-muted-foreground">{formatarDataHoraCurta(h.criadoEm)}</span>
                </li>
              ))}
            </ol>
          )}
        </TabsContent>

        {/* Aba 7: Notificações (SAAS-004B + SAAS-005 §9) */}
        <TabsContent value="notificacoes" className="mt-3">
          {detalhe.notificacoes.length === 0 ? (
            <EstadoAbaVazio texto="Nenhuma notificação enfileirada na outbox para esta organização." />
          ) : (
            <div className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
              {detalhe.notificacoes.map((n) => (
                <div key={n.id} className="flex min-w-0 flex-wrap items-start justify-between gap-2 p-3 text-sm">
                  <div className="min-w-0 space-y-1">
                    <p className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">
                      <code className="font-mono text-xs">{n.modelo}</code>
                      <span className="text-xs font-normal text-muted-foreground">· canal {n.canal}</span>
                      {n.ehReenvio ? (
                        <Badge variant="outline" className="text-[10px]">
                          Reenvio auditado
                        </Badge>
                      ) : null}
                      {n.resultadoDesconhecido || n.status === "enviando" ? (
                        <Badge variant="outline" className="border-amber-500/50 bg-amber-500/10 text-[10px] text-amber-700 dark:text-amber-300">
                          Resultado desconhecido
                        </Badge>
                      ) : n.status === "pendente" ? (
                        <Badge variant="outline" className="text-[10px] text-muted-foreground">
                          Aguardando envio
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-[10px] text-muted-foreground">
                          Resultado conhecido
                        </Badge>
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Destino: {n.destinoMascarado} · Tentativas {n.tentativas}/{n.maxTentativas}
                      {n.criadoEm ? ` · Criada: ${formatarDataHoraCurta(n.criadoEm)}` : ""}
                      {n.agendadoPara ? ` · Agendada: ${formatarDataHoraCurta(n.agendadoPara)}` : ""}
                    </p>
                    {n.suprimidoMotivo ? (
                      <p className="text-xs text-muted-foreground">
                        Suprimida por inelegibilidade: <code className="font-mono">{n.suprimidoMotivo}</code>
                      </p>
                    ) : null}
                    {n.ultimoErroCurto ? (
                      <p className="text-xs text-destructive">
                        Motivo da falha: {n.ultimoErroCurto}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex min-w-0 items-center gap-2">
                    <Badge
                      variant="outline"
                      className={
                        n.status === "falhou"
                          ? "border-destructive/45 bg-destructive/12"
                          : n.status === "suprimido"
                            ? "border-muted-foreground/40 bg-muted/50 text-muted-foreground"
                            : ""
                      }
                    >
                      {n.status}
                    </Badge>
                    <span className="text-xs tabular-nums text-muted-foreground">{formatarDataHoraCurta(n.atualizadoEm)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </TabsContent>

        {/* Aba 8: Auditoria */}
        <TabsContent value="auditoria" className="mt-3">
          {detalhe.auditoria.length === 0 ? (
            <EstadoAbaVazio texto="Nenhuma ação administrativa registrada em PlatformAuditLog para esta organização." />
          ) : (
            <div className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
              {detalhe.auditoria.map((a) => (
                <div key={a.id} className="flex min-w-0 flex-col gap-1 p-3 text-sm">
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-2 font-medium text-foreground">
                      <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <code className="font-mono text-xs">{a.acao}</code>
                      <Badge variant="outline">{a.atorPapel}</Badge>
                    </span>
                    <span className="text-xs tabular-nums text-muted-foreground">{formatarDataHoraCurta(a.criadoEm)}</span>
                  </div>
                  <p className="text-xs text-foreground">
                    <strong>Motivo:</strong> {a.motivo}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Ator: {a.atorNome} · {a.resumoMudanca}
                  </p>
                </div>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </section>
  )
}

function DadoCard({ rotulo, valor, nota, mono }: { rotulo: string; valor: string; nota: string; mono?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-md border border-border bg-surface/50 p-3">
      <dt className="text-xs text-muted-foreground">{rotulo}</dt>
      <dd className={`truncate text-sm font-semibold text-foreground ${mono ? "font-mono text-xs" : "tabular-nums"}`}>
        {valor}
      </dd>
      <span className="text-[11px] text-muted-foreground">{nota}</span>
    </div>
  )
}

function EstadoAbaVazio({ texto }: { texto: string }) {
  return (
    <div className="rounded-md border border-dashed border-border bg-surface/50 p-5 text-xs text-muted-foreground">
      {texto}
    </div>
  )
}

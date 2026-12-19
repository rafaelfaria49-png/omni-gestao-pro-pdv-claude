"use client"

import { useEffect, useState } from "react"
import { AlertTriangle, CheckCircle2, Copy, Loader2, Lock, RefreshCw, ShieldCheck } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  DEFINICOES_ACOES_ADMINISTRATIVAS,
  MAX_DIAS_EXTENSAO_SUPORTE_D12,
  MIN_CARACTERES_MOTIVO,
  TETO_TESTE_TOTAL_DIAS,
  formatarMoedaBrl,
  motivoAuditoriaValido,
  papelPodeExecutarAcaoProposta,
  type AcaoAdministrativaId,
  type DetalheClienteComercial,
  type PapelPlataformaProposto,
} from "@/components/platform/comercial/contratos"

type PreviaPilotoDto = {
  storeId: string
  storeName: string
  jaVinculada: boolean
  modulosAtuais: string[]
  modulosDoPlano: string[]
  modulosRestringidos: string[]
  modulosPreservados: string[]
  usuariosAtivosAtuais: number
  limiteUsuariosPlano: number
  excedenteUsuarios: number
  caixasAbertosAgora: number
  vendasUltimos30Dias: number
  exigeConfirmacaoImpacto: boolean
  observacao: string
}

type ResultadoExecucao = {
  ok: boolean
  codigo?: string
  mensagem: string
  conflitoVersao?: boolean
  senhaTemporaria?: string | null
  detalhesExtras?: string[]
}

type Props = {
  acaoId: AcaoAdministrativaId | null
  detalhe: DetalheClienteComercial | null
  signupRequestId?: string | null
  papelVisual: PapelPlataformaProposto
  ehDemo?: boolean
  onFechar: () => void
  onConcluido?: () => void | Promise<void>
  onRecarregarConflito?: () => void | Promise<void>
}

const RAMOS_OPCOES = [
  { id: "comercio", rotulo: "Comércio em geral" },
  { id: "variedades", rotulo: "Variedades / presentes" },
  { id: "moda", rotulo: "Roupas e calçados" },
  { id: "supermercado", rotulo: "Supermercado / conveniência" },
  { id: "padaria", rotulo: "Padaria" },
  { id: "acessorios", rotulo: "Acessórios" },
  { id: "assistencia", rotulo: "Assistência técnica" },
  { id: "agropecuaria", rotulo: "Agropecuária" },
] as const

/** Parser estrito pt-BR/US para centavos inteiros: evita "1.200,00" virar 120 centavos (P2-3). */
function parseMoedaBrlParaCentavos(texto: string): number | null {
  const limpo = texto.trim().replace(/^R\$\s*/i, "").replace(/\s+/g, "")
  if (!limpo) return null
  let normalizado = limpo
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(limpo)) {
    normalizado = limpo.replace(/\./g, "").replace(",", ".")
  } else if (/^\d+(,\d{1,2})?$/.test(limpo)) {
    normalizado = limpo.replace(",", ".")
  } else if (!/^\d+(\.\d{1,2})?$/.test(limpo)) {
    return null
  }
  const num = Number(normalizado)
  if (!Number.isFinite(num) || num <= 0) return null
  return Math.round(num * 100)
}

function fimDoDiaSaoPauloIso(dataYmd: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dataYmd)) return null
  const d = new Date(`${dataYmd}T23:59:59-03:00`)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

/**
 * Modais de ações administrativas do Painel Comercial SaaS (SAAS-004B).
 *
 * - Em modo REAL (`ehDemo = false`): dispara requisições HTTP autenticadas para `/api/platform/saas/*`,
 *   exigindo motivo (10–500 caracteres), confirmação explícita e `expectedVersion` (CAS).
 * - Nunca exibe sucesso simulado: o resultado só aparece após resposta real do servidor.
 * - Em modo DEMO isolado (`ehDemo = true`): botão permanece desabilitado sem mutação.
 */
export function AcaoAdministrativaDialog({
  acaoId,
  detalhe,
  signupRequestId = null,
  papelVisual,
  ehDemo = false,
  onFechar,
  onConcluido,
  onRecarregarConflito,
}: Props) {
  const [motivo, setMotivo] = useState("")
  const [confirmado, setConfirmado] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [resultado, setResultado] = useState<ResultadoExecucao | null>(null)
  const [copiado, setCopiado] = useState(false)
  const [chaveIdempotencia, setChaveIdempotencia] = useState("")

  // Campos por ação
  const [diasExtensao, setDiasExtensao] = useState("7")
  const [dataCortesia, setDataCortesia] = useState("")
  const [novoPrecoReais, setNovoPrecoReais] = useState("69.90")
  const [descontoTipo, setDescontoTipo] = useState<"percentual" | "valor_fixo_centavos">("percentual")
  const [descontoEscopo, setDescontoEscopo] = useState<"por_loja" | "total_assinatura">("por_loja")
  const [descontoValor, setDescontoValor] = useState("10")
  const [descontoValidoAte, setDescontoValidoAte] = useState("")
  const [modoSuspensao, setModoSuspensao] = useState<"limitado" | "bloqueado">("limitado")
  const [modeloNotificacao, setModeloNotificacao] = useState<"verificacao_cadastro" | "aviso_teste_vencendo" | "cobranca_pagamento_pendente">(
    "aviso_teste_vencendo",
  )

  // Criar cliente manual
  const [novoClienteNome, setNovoClienteNome] = useState("")
  const [novoTitularNome, setNovoTitularNome] = useState("")
  const [novoClienteEmail, setNovoClienteEmail] = useState("")
  const [novoClienteWhatsapp, setNovoClienteWhatsapp] = useState("")
  const [novoClienteRamo, setNovoClienteRamo] = useState<string>("comercio")

  // Vincular piloto (laboratório)
  const [lojaPilotoId, setLojaPilotoId] = useState("")
  const [pilotoEmail, setPilotoEmail] = useState("")
  const [pilotoWhatsapp, setPilotoWhatsapp] = useState("")
  const [pilotoConfirmouImpacto, setPilotoConfirmouImpacto] = useState(false)
  const [previaPiloto, setPreviaPiloto] = useState<PreviaPilotoDto | null>(null)
  const [lojasElegiveis, setLojasElegiveis] = useState<{ storeId: string; nome: string; ramo: string }[]>([])
  const [carregandoPrevia, setCarregandoPrevia] = useState(false)
  const [erroPrevia, setErroPrevia] = useState<string | null>(null)

  const def = acaoId ? DEFINICOES_ACOES_ADMINISTRATIVAS.find((a) => a.id === acaoId) ?? null : null
  const permitidoD12 = acaoId ? papelPodeExecutarAcaoProposta(papelVisual, acaoId) : false
  const motivoOk = motivoAuditoriaValido(motivo)

  const detalheOrgId = detalhe?.cliente.organizationId ?? null
  const detalhePrecoInicial = detalhe?.assinatura.precoPorLojaCentavos ?? null

  useEffect(() => {
    setResultado(null)
    setCopiado(false)
    setErroPrevia(null)
    setPreviaPiloto(null)
    setPilotoConfirmouImpacto(false)
    setChaveIdempotencia(
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? `ui-${crypto.randomUUID().slice(0, 24)}`
        : `ui-${Date.now().toString(36)}`,
    )
    if (detalhePrecoInicial !== null) {
      setNovoPrecoReais((detalhePrecoInicial / 100).toFixed(2))
    }
    if (signupRequestId) {
      setModeloNotificacao("verificacao_cadastro")
    } else if (acaoId === "reenviar_comunicacao") {
      setModeloNotificacao("aviso_teste_vencendo")
    }
    if (!ehDemo && acaoId === "vincular_piloto") {
      void fetch("/api/platform/saas/pilotos/vincular", { cache: "no-store" })
        .then((r) => r.json())
        .then((d) => {
          if (d?.ok && Array.isArray(d.lojasElegiveis)) setLojasElegiveis(d.lojasElegiveis)
        })
        .catch(() => {})
    }
    // Intencionalmente indexado por `detalheOrgId` (e não pelo objeto `detalhe`) para que o reload
    // pós-mutação atualize `detalhe.assinatura.versao` sem apagar o banner de resultado nem a chave de idempotência (P2-R1).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acaoId, detalheOrgId, signupRequestId, ehDemo])

  function fecharELimpar() {
    setMotivo("")
    setConfirmado(false)
    setResultado(null)
    setEnviando(false)
    setPreviaPiloto(null)
    setErroPrevia(null)
    onFechar()
  }

  async function carregarPreviaPiloto() {
    if (!lojaPilotoId.trim()) return
    setCarregandoPrevia(true)
    setErroPrevia(null)
    setPreviaPiloto(null)
    try {
      const r = await fetch(`/api/platform/saas/pilotos/vincular?storeId=${encodeURIComponent(lojaPilotoId.trim())}`, {
        cache: "no-store",
      })
      const data = await r.json().catch(() => ({}))
      if (!r.ok || !data.ok) {
        setErroPrevia(data.error ?? "Não foi possível calcular a prévia de impacto.")
      } else {
        setPreviaPiloto(data.previa as PreviaPilotoDto)
      }
    } catch {
      setErroPrevia("Falha de rede ao consultar prévia de impacto.")
    } finally {
      setCarregandoPrevia(false)
    }
  }

  async function executarAcaoReal() {
    if (!def || ehDemo || enviando) return
    setEnviando(true)
    setResultado(null)
    try {
      const orgId = detalhe?.cliente.organizationId
      const expectedVersion = detalhe?.assinatura.versao
      const temVersao = typeof expectedVersion === "number" && Number.isInteger(expectedVersion) && expectedVersion >= 0
      const baseMotivo = { motivo: motivo.trim(), confirmacao: true as const }

      let url = ""
      let method: "POST" | "PATCH" = "POST"
      let payload: Record<string, unknown> = {}
      const extraHeaders: Record<string, string> = {}

      switch (def.id) {
        case "criar_cliente_manual":
          url = "/api/platform/saas/clientes"
          payload = {
            storeName: novoClienteNome.trim(),
            name: novoTitularNome.trim() || novoClienteNome.trim(),
            email: novoClienteEmail.trim(),
            whatsapp: novoClienteWhatsapp.trim(),
            branch: novoClienteRamo,
            ...baseMotivo,
          }
          break
        case "vincular_piloto":
          url = "/api/platform/saas/pilotos/vincular"
          payload = {
            storeId: lojaPilotoId.trim(),
            contatoEmail: pilotoEmail.trim(),
            contatoWhatsapp: pilotoWhatsapp.trim(),
            confirmacaoImpacto: pilotoConfirmouImpacto,
            ...baseMotivo,
          }
          break
        case "estender_teste":
          if (!orgId || !temVersao) throw new Error("Selecione uma organização antes de estender o teste.")
          url = `/api/platform/saas/clientes/${encodeURIComponent(orgId)}/estender-teste`
          payload = { dias: Number.parseInt(diasExtensao, 10), expectedVersion, ...baseMotivo }
          break
        case "conceder_cortesia": {
          if (!orgId || !temVersao) throw new Error("Selecione uma organização.")
          const ateIso = fimDoDiaSaoPauloIso(dataCortesia)
          if (!ateIso) throw new Error("Informe uma data final válida para a cortesia.")
          url = `/api/platform/saas/clientes/${encodeURIComponent(orgId)}/cortesia`
          payload = { ate: ateIso, expectedVersion, ...baseMotivo }
          break
        }
        case "revogar_cortesia":
          if (!orgId || !temVersao) throw new Error("Selecione uma organização.")
          url = `/api/platform/saas/clientes/${encodeURIComponent(orgId)}/cortesia/revogar`
          payload = { expectedVersion, ...baseMotivo }
          break
        case "alterar_preco": {
          if (!orgId || !temVersao) throw new Error("Selecione uma organização.")
          const centavos = parseMoedaBrlParaCentavos(novoPrecoReais)
          if (centavos === null || centavos < 100) {
            throw new Error("Informe um preço válido em reais (ex.: 69,90 ou 1.200,00; mínimo R$ 1,00).")
          }
          url = `/api/platform/saas/clientes/${encodeURIComponent(orgId)}/preco`
          method = "PATCH"
          payload = { precoPorLojaCentavos: centavos, expectedVersion, ...baseMotivo }
          break
        }
        case "conceder_desconto": {
          if (!orgId || !temVersao) throw new Error("Selecione uma organização.")
          const valorInt =
            descontoTipo === "percentual"
              ? Number.parseInt(descontoValor, 10)
              : parseMoedaBrlParaCentavos(descontoValor)
          if (valorInt === null || !Number.isInteger(valorInt) || valorInt < 1) {
            throw new Error("Informe um valor de desconto válido.")
          }
          const validoAteIso = descontoValidoAte ? fimDoDiaSaoPauloIso(descontoValidoAte) : null
          if (descontoValidoAte && !validoAteIso) {
            throw new Error("Informe uma data de validade válida.")
          }
          url = `/api/platform/saas/clientes/${encodeURIComponent(orgId)}/desconto`
          payload = {
            tipo: descontoTipo,
            valor: valorInt,
            escopo: descontoEscopo,
            validoAte: validoAteIso,
            expectedVersion,
            ...baseMotivo,
          }
          break
        }
        case "suspender_acesso":
          if (!orgId || !temVersao) throw new Error("Selecione uma organização.")
          url = `/api/platform/saas/clientes/${encodeURIComponent(orgId)}/suspender`
          payload = { modo: modoSuspensao, expectedVersion, ...baseMotivo }
          break
        case "reativar_assinatura":
          if (!orgId || !temVersao) throw new Error("Selecione uma organização.")
          url = `/api/platform/saas/clientes/${encodeURIComponent(orgId)}/reativar`
          payload = { expectedVersion, ...baseMotivo }
          break
        case "reenviar_comunicacao": {
          const destinoOrg = orgId ?? (signupRequestId ? "_cadastro" : null)
          if (!destinoOrg) throw new Error("Selecione uma organização ou cadastro pendente.")
          url = `/api/platform/saas/clientes/${encodeURIComponent(destinoOrg)}/notificacoes/reenviar`
          if (chaveIdempotencia) extraHeaders["Idempotency-Key"] = chaveIdempotencia
          payload = {
            modelo: modeloNotificacao,
            ...(signupRequestId ? { signupRequestId } : {}),
            ...(chaveIdempotencia ? { idempotencyKey: chaveIdempotencia } : {}),
            ...baseMotivo,
          }
          break
        }
        case "consultar_cobranca":
          if (!orgId) throw new Error("Selecione uma organização para conciliar.")
          url = `/api/platform/saas/clientes/${encodeURIComponent(orgId)}/conciliar`
          payload = { ...baseMotivo }
          break
      }

      const resp = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json", ...extraHeaders },
        cache: "no-store",
        body: JSON.stringify(payload),
      })
      const data = await resp.json().catch(() => ({}))

      if (!resp.ok || !data.ok) {
        setResultado({
          ok: false,
          codigo: data.codigo,
          conflitoVersao: resp.status === 409 && data.codigo === "CONFLITO_VERSAO",
          mensagem: data.error ?? `A operação foi recusada pelo servidor (HTTP ${resp.status}).`,
        })
        return
      }

      const detalhesExtras: string[] = []
      let temRevisoes = false
      if (typeof data.novaVersao === "number") detalhesExtras.push(`Nova versão CAS: v${data.novaVersao}`)
      if (typeof data.precoContratadoCentavos === "number") {
        detalhesExtras.push(`Valor contratado efetivo: ${formatarMoedaBrl(data.precoContratadoCentavos)}/mês`)
      }
      if (typeof data.nota === "string") detalhesExtras.push(data.nota)
      if (data.resultado && typeof data.resultado === "object" && "cobrancas" in data.resultado) {
        const res = data.resultado as { cobrancas: number; transicoes: number; revisoes: string[] }
        detalhesExtras.push(
          `Cobranças conferidas: ${res.cobrancas} · Transições: ${res.transicoes} · Revisões pendentes: ${res.revisoes.length}`,
        )
        if (res.revisoes.length > 0) {
          temRevisoes = true
          detalhesExtras.push(`Atenção — códigos em revisão: ${res.revisoes.slice(0, 5).join(", ")}`)
        }
      }

      setResultado({
        ok: true,
        mensagem: temRevisoes
          ? "Conciliação auditada, mas há pendências marcadas para revisão manual."
          : "Operação concluída e gravada com auditoria em PlatformAuditLog.",
        senhaTemporaria: data.cliente?.temporaryPassword ?? null,
        detalhesExtras,
      })
      await onConcluido?.()
    } catch (erro) {
      setResultado({
        ok: false,
        mensagem: erro instanceof Error ? erro.message : "Falha de comunicação ao executar a ação.",
      })
    } finally {
      setEnviando(false)
    }
  }

  const podeSubmeterReal =
    !ehDemo &&
    permitidoD12 &&
    motivoOk &&
    confirmado &&
    !enviando &&
    !(def?.id === "vincular_piloto" && previaPiloto?.exigeConfirmacaoImpacto && !pilotoConfirmouImpacto)

  return (
    <Dialog open={def !== null} onOpenChange={(aberto) => (!aberto ? fecharELimpar() : undefined)}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto" data-testid="acao-administrativa-dialog">
        {def ? (
          <>
            <DialogHeader>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <DialogTitle className="text-base">{def.titulo}</DialogTitle>
                <Badge variant="outline">{ehDemo ? "Prévia UI · SAAS-004A" : "Operação auditada"}</Badge>
              </div>
              <DialogDescription>{def.descricaoCurta}</DialogDescription>
            </DialogHeader>

            <div className="flex min-w-0 flex-col gap-3.5 text-sm">
              {ehDemo ? (
                <div
                  role="status"
                  data-testid="acao-dialog-aviso-demo"
                  className="flex min-w-0 items-start gap-2.5 rounded-md border border-warning/45 bg-warning/15 p-3 text-xs text-foreground"
                >
                  <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="font-semibold">Ação desabilitada nesta prévia visual (DEMO)</p>
                    <p className="mt-0.5 text-muted-foreground">
                      Nenhuma mutação é gravada no modo demonstração. Endpoint real:{" "}
                      <code className="font-mono text-foreground">{def.endpointPrevisto}</code>.
                    </p>
                  </div>
                </div>
              ) : null}

              {!permitidoD12 ? (
                <div
                  role="alert"
                  data-testid="acao-dialog-bloqueio-d12"
                  className="flex min-w-0 items-start gap-2.5 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-foreground"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
                  <p className="min-w-0">
                    <strong>Autorização D-12:</strong> o papel <code className="font-mono">{papelVisual}</code> não tem
                    permissão para esta ação (restrita a <code className="font-mono">PLATFORM_ADMIN</code>). O servidor
                    também recusa qualquer tentativa direta com HTTP 403.
                  </p>
                </div>
              ) : null}

              {detalhe ? (
                <div className="rounded-md border border-border bg-surface/60 p-3 text-xs">
                  <p className="font-medium text-foreground">{detalhe.cliente.empresa}</p>
                  <p className="mt-0.5 text-muted-foreground">
                    Situação: <strong className="text-foreground">{detalhe.cliente.situacao}</strong> · Versão CAS:{" "}
                    <code className="font-mono">v{detalhe.assinatura.versao}</code> · Contratado:{" "}
                    <span className="tabular-nums">{formatarMoedaBrl(detalhe.assinatura.precoContratadoCentavos)}/mês</span>
                  </p>
                </div>
              ) : null}

              {/* Campos específicos */}
              {def.id === "criar_cliente_manual" ? (
                <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <Label htmlFor="acao-novo-nome">Nome da empresa / loja</Label>
                    <Input id="acao-novo-nome" value={novoClienteNome} onChange={(e) => setNovoClienteNome(e.target.value)} placeholder="Ex.: Padaria Modelo" />
                  </div>
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <Label htmlFor="acao-novo-titular">Nome do titular ADMIN</Label>
                    <Input id="acao-novo-titular" value={novoTitularNome} onChange={(e) => setNovoTitularNome(e.target.value)} placeholder="Ex.: Maria Oliveira" />
                  </div>
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <Label htmlFor="acao-novo-email">E-mail do titular</Label>
                    <Input id="acao-novo-email" type="email" value={novoClienteEmail} onChange={(e) => setNovoClienteEmail(e.target.value)} placeholder="titular@empresa.com" />
                  </div>
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <Label htmlFor="acao-novo-whatsapp">WhatsApp (com DDD)</Label>
                    <Input id="acao-novo-whatsapp" value={novoClienteWhatsapp} onChange={(e) => setNovoClienteWhatsapp(e.target.value)} placeholder="11999990000" />
                  </div>
                  <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
                    <Label htmlFor="acao-novo-ramo">Ramo da loja</Label>
                    <select
                      id="acao-novo-ramo"
                      value={novoClienteRamo}
                      onChange={(e) => setNovoClienteRamo(e.target.value)}
                      className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                    >
                      {RAMOS_OPCOES.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.rotulo}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ) : null}

              {def.id === "vincular_piloto" ? (
                <div className="flex min-w-0 flex-col gap-2.5">
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <Label htmlFor="acao-piloto-id">Loja piloto elegível (somente laboratório; loja-1/loja-2 bloqueadas)</Label>
                    <div className="flex gap-2">
                      {lojasElegiveis.length > 0 ? (
                        <select
                          id="acao-piloto-id"
                          value={lojaPilotoId}
                          onChange={(e) => setLojaPilotoId(e.target.value)}
                          className="h-9 flex-1 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                        >
                          <option value="">Selecione uma loja sem organização…</option>
                          {lojasElegiveis.map((l) => (
                            <option key={l.storeId} value={l.storeId}>
                              {l.nome} ({l.storeId})
                            </option>
                          ))}
                        </select>
                      ) : (
                        <Input
                          id="acao-piloto-id"
                          value={lojaPilotoId}
                          onChange={(e) => setLojaPilotoId(e.target.value)}
                          placeholder="ID da loja sintética sem organização"
                        />
                      )}
                      {!ehDemo ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={!lojaPilotoId.trim() || carregandoPrevia}
                          onClick={() => void carregarPreviaPiloto()}
                          data-testid="piloto-calcular-previa"
                        >
                          {carregandoPrevia ? <Loader2 className="h-4 w-4 animate-spin" /> : "Ver impacto"}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  {erroPrevia ? (
                    <p role="alert" className="text-xs text-destructive">
                      {erroPrevia}
                    </p>
                  ) : null}
                  {previaPiloto ? (
                    <div className="rounded-md border border-border bg-surface/60 p-3 text-xs" data-testid="piloto-previa-impacto">
                      <p className="font-semibold text-foreground">Prévia de impacto · {previaPiloto.storeName}</p>
                      <ul className="mt-1 space-y-0.5 text-muted-foreground">
                        <li>Usuários ativos: {previaPiloto.usuariosAtivosAtuais} (limite do plano: {previaPiloto.limiteUsuariosPlano}; excedente: {previaPiloto.excedenteUsuarios})</li>
                        <li>Módulos restringidos sob enforcement: {previaPiloto.modulosRestringidos.length > 0 ? previaPiloto.modulosRestringidos.join(", ") : "nenhum"}</li>
                        <li>Caixas abertos agora: {previaPiloto.caixasAbertosAgora} · Vendas (30d): {previaPiloto.vendasUltimos30Dias}</li>
                      </ul>
                      <p className="mt-1.5 text-[11px] text-muted-foreground">{previaPiloto.observacao}</p>
                      {previaPiloto.exigeConfirmacaoImpacto ? (
                        <label className="mt-2 flex cursor-pointer items-start gap-2 text-foreground">
                          <Checkbox
                            checked={pilotoConfirmouImpacto}
                            onCheckedChange={(v) => setPilotoConfirmouImpacto(v === true)}
                            data-testid="piloto-confirmar-impacto"
                          />
                          <span>Confirmo ciência do impacto em módulos/usuários/caixas acima.</span>
                        </label>
                      ) : null}
                    </div>
                  ) : null}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div className="flex flex-col gap-1">
                      <Label htmlFor="acao-piloto-email">E-mail de contato</Label>
                      <Input id="acao-piloto-email" type="email" value={pilotoEmail} onChange={(e) => setPilotoEmail(e.target.value)} placeholder="contato@piloto.com" />
                    </div>
                    <div className="flex flex-col gap-1">
                      <Label htmlFor="acao-piloto-whatsapp">WhatsApp</Label>
                      <Input id="acao-piloto-whatsapp" value={pilotoWhatsapp} onChange={(e) => setPilotoWhatsapp(e.target.value)} placeholder="11999990000" />
                    </div>
                  </div>
                </div>
              ) : null}

              {def.id === "estender_teste" ? (
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Label htmlFor="acao-dias-extensao">Dias adicionais de teste</Label>
                  <Input
                    id="acao-dias-extensao"
                    type="number"
                    min={1}
                    max={papelVisual === "PLATFORM_SUPORTE" ? MAX_DIAS_EXTENSAO_SUPORTE_D12 : TETO_TESTE_TOTAL_DIAS}
                    value={diasExtensao}
                    onChange={(e) => setDiasExtensao(e.target.value)}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Teto total: {TETO_TESTE_TOTAL_DIAS} dias desde o início do teste (D-05).{" "}
                    {papelVisual === "PLATFORM_SUPORTE"
                      ? `PLATFORM_SUPORTE limitado a até ${MAX_DIAS_EXTENSAO_SUPORTE_D12} dias por operação.`
                      : "Recusado se o teste já estiver contratado com 1º vencimento fixado."}
                  </p>
                </div>
              ) : null}

              {def.id === "conceder_cortesia" ? (
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Label htmlFor="acao-cortesia-ate">Cortesia válida até</Label>
                  <Input id="acao-cortesia-ate" type="date" value={dataCortesia} onChange={(e) => setDataCortesia(e.target.value)} />
                  <p className="text-[11px] text-muted-foreground">
                    Recusada em assinaturas suspensas (suspensão administrativa tem precedência).
                  </p>
                </div>
              ) : null}

              {def.id === "alterar_preco" ? (
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Label htmlFor="acao-novo-preco">Novo preço mensal por loja (R$)</Label>
                  <Input id="acao-novo-preco" inputMode="decimal" value={novoPrecoReais} onChange={(e) => setNovoPrecoReais(e.target.value)} />
                  <p className="text-[11px] text-muted-foreground">
                    Convertido em centavos inteiros no servidor; faturas anteriores permanecem imutáveis. Bloqueado se houver recorrência ativa no provedor.
                  </p>
                </div>
              ) : null}

              {def.id === "conceder_desconto" ? (
                <div className="grid min-w-0 grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="acao-desconto-tipo">Tipo</Label>
                    <select
                      id="acao-desconto-tipo"
                      value={descontoTipo}
                      onChange={(e) => setDescontoTipo(e.target.value as "percentual" | "valor_fixo_centavos")}
                      className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                    >
                      <option value="percentual">Percentual (%)</option>
                      <option value="valor_fixo_centavos">Valor fixo (R$)</option>
                    </select>
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="acao-desconto">
                      {descontoTipo === "percentual" ? "Percentual (1 a 99%)" : "Valor fixo (R$)"}
                    </Label>
                    <Input id="acao-desconto" inputMode="decimal" value={descontoValor} onChange={(e) => setDescontoValor(e.target.value)} />
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="acao-desconto-escopo">Escopo</Label>
                    <select
                      id="acao-desconto-escopo"
                      value={descontoEscopo}
                      onChange={(e) => setDescontoEscopo(e.target.value as "por_loja" | "total_assinatura")}
                      className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                    >
                      <option value="por_loja">Por loja</option>
                      <option value="total_assinatura">Total da assinatura</option>
                    </select>
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="acao-desconto-validade">Válido até (opcional)</Label>
                    <Input id="acao-desconto-validade" type="date" value={descontoValidoAte} onChange={(e) => setDescontoValidoAte(e.target.value)} />
                  </div>
                </div>
              ) : null}

              {def.id === "suspender_acesso" ? (
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Label htmlFor="acao-modo-suspensao">Modo de suspensão</Label>
                  <select
                    id="acao-modo-suspensao"
                    value={modoSuspensao}
                    onChange={(e) => setModoSuspensao(e.target.value as "limitado" | "bloqueado")}
                    className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                  >
                    <option value="limitado">Limitado (mantém consultas, relatórios e regularização)</option>
                    <option value="bloqueado">Bloqueado (mantém apenas fechamento de caixa e conta)</option>
                  </select>
                </div>
              ) : null}

              {def.id === "reenviar_comunicacao" ? (
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Label htmlFor="acao-modelo-notif">Modelo transacional</Label>
                  <select
                    id="acao-modelo-notif"
                    value={modeloNotificacao}
                    onChange={(e) => setModeloNotificacao(e.target.value as typeof modeloNotificacao)}
                    className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                  >
                    {signupRequestId ? <option value="verificacao_cadastro">Verificação de cadastro (gera novo token)</option> : null}
                    <option value="aviso_teste_vencendo">Aviso de teste vencendo (outbox interno)</option>
                    <option value="cobranca_pagamento_pendente">Aviso de pagamento pendente (outbox interno)</option>
                  </select>
                  <p className="text-[11px] text-muted-foreground">
                    Registra intenção idempotente e auditada na outbox sem envio externo real nesta etapa.
                  </p>
                </div>
              ) : null}

              {/* Motivo obrigatório + confirmação */}
              <div className="flex min-w-0 flex-col gap-1.5">
                <Label htmlFor="acao-motivo-auditoria">
                  Motivo obrigatório (gravado em <code className="font-mono text-xs">PlatformAuditLog</code>)
                </Label>
                <Textarea
                  id="acao-motivo-auditoria"
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                  placeholder="Descreva o contexto comercial ou chamado de suporte (mínimo 10 caracteres)…"
                  rows={3}
                  data-testid="acao-motivo-input"
                />
                <span className="text-[11px] text-muted-foreground">
                  {motivo.trim().length}/{MIN_CARACTERES_MOTIVO} caracteres mínimos ·{" "}
                  {motivoOk ? "Motivo válido" : "Preencha o motivo para auditoria"}
                </span>
              </div>

              <label className="flex min-w-0 cursor-pointer items-start gap-2.5 rounded-md border border-border bg-surface/50 p-3 text-xs">
                <Checkbox
                  checked={confirmado}
                  onCheckedChange={(v) => setConfirmado(v === true)}
                  data-testid="acao-confirmacao-checkbox"
                />
                <span className="min-w-0 text-foreground">
                  Confirmo que esta ação gera registro imutável de auditoria (<code className="font-mono">antes/depois</code> + ator + motivo) e respeita controle otimista de versão (CAS).
                </span>
              </label>

              {/* Resultado real do servidor */}
              {resultado ? (
                <div
                  role={resultado.ok ? "status" : "alert"}
                  data-testid={resultado.ok ? "acao-resultado-sucesso" : "acao-resultado-erro"}
                  className={`flex min-w-0 flex-col gap-2 rounded-md border p-3 text-xs ${
                    resultado.ok
                      ? "border-success/40 bg-success/10 text-foreground"
                      : "border-destructive/40 bg-destructive/10 text-foreground"
                  }`}
                >
                  <div className="flex items-start gap-2">
                    {resultado.ok ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">{resultado.mensagem}</p>
                      {resultado.codigo ? (
                        <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">Código: {resultado.codigo}</p>
                      ) : null}
                      {resultado.detalhesExtras?.map((linha, i) => (
                        <p key={i} className="mt-0.5 text-muted-foreground">
                          {linha}
                        </p>
                      ))}
                    </div>
                  </div>
                  {resultado.senhaTemporaria ? (
                    <div className="flex items-center justify-between gap-2 rounded border border-border bg-card px-2.5 py-1.5">
                      <span className="font-mono text-xs">
                        Senha temporária: <strong data-testid="acao-senha-temporaria">{resultado.senhaTemporaria}</strong>
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          void navigator.clipboard?.writeText(resultado.senhaTemporaria ?? "")
                          setCopiado(true)
                        }}
                      >
                        <Copy className="mr-1 h-3.5 w-3.5" />
                        {copiado ? "Copiada" : "Copiar"}
                      </Button>
                    </div>
                  ) : null}
                  {resultado.conflitoVersao && onRecarregarConflito ? (
                    <div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          void onRecarregarConflito()
                          setResultado(null)
                        }}
                        data-testid="acao-recarregar-conflito"
                      >
                        <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                        Recarregar versão atual
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                  <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    {ehDemo
                      ? "Resultado previsto no SAAS-004B: resposta HTTP auditada + atualização da versão da assinatura sem bypass."
                      : `Endpoint autenticado: ${def.endpointPrevisto}`}
                  </span>
                </div>
              )}
            </div>

            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={fecharELimpar}>
                Fechar
              </Button>
              {ehDemo ? (
                <Button
                  type="button"
                  disabled
                  aria-disabled="true"
                  data-testid="acao-executar-desabilitado"
                  title="Execução real desabilitada no modo DEMO"
                >
                  Executar (modo DEMO)
                </Button>
              ) : (
                <Button
                  type="button"
                  disabled={!podeSubmeterReal}
                  onClick={() => void executarAcaoReal()}
                  data-testid="acao-executar-real"
                >
                  {enviando ? (
                    <>
                      <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                      Executando…
                    </>
                  ) : (
                    "Confirmar e executar"
                  )}
                </Button>
              )}
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

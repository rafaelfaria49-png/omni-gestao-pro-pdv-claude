"use client"

import { useState } from "react"
import { AlertTriangle, Lock, ShieldCheck } from "lucide-react"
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

type Props = {
  acaoId: AcaoAdministrativaId | null
  detalhe: DetalheClienteComercial | null
  papelVisual: PapelPlataformaProposto
  onFechar: () => void
}

/**
 * Modais de ações administrativas (SAAS-004A — somente camada visual e contrato).
 *
 * REGRAS INEGOCIÁVEIS:
 * - Nenhuma mutação real é disparada nesta etapa.
 * - Botão de execução permanece explicitamente DESABILITADO (aguarda SAAS-004B).
 * - Nenhum toast de sucesso simulando operação persistida.
 * - Motivo obrigatório, confirmação explícita e referência à auditoria (`PlatformAuditLog`) em todos os fluxos.
 */
export function AcaoAdministrativaDialog({ acaoId, detalhe, papelVisual, onFechar }: Props) {
  const [motivo, setMotivo] = useState("")
  const [confirmado, setConfirmado] = useState(false)
  const [diasExtensao, setDiasExtensao] = useState("7")
  const [dataCortesia, setDataCortesia] = useState("")
  const [novoPrecoReais, setNovoPrecoReais] = useState(
    detalhe ? (detalhe.assinatura.precoContratadoCentavos / 100).toFixed(2) : "69.90",
  )
  const [descontoValor, setDescontoValor] = useState("10")
  const [modoSuspensao, setModoSuspensao] = useState<"limitado" | "bloqueado">("limitado")
  const [modeloNotificacao, setModeloNotificacao] = useState("verificacao_cadastro")
  const [lojaPilotoId, setLojaPilotoId] = useState("")
  const [novoClienteNome, setNovoClienteNome] = useState("")
  const [novoClienteEmail, setNovoClienteEmail] = useState("")

  const def = acaoId ? DEFINICOES_ACOES_ADMINISTRATIVAS.find((a) => a.id === acaoId) ?? null : null
  const permitidoD12 = acaoId ? papelPodeExecutarAcaoProposta(papelVisual, acaoId) : false
  const motivoOk = motivoAuditoriaValido(motivo)

  function fecharELimpar() {
    setMotivo("")
    setConfirmado(false)
    onFechar()
  }

  return (
    <Dialog open={def !== null} onOpenChange={(aberto) => (!aberto ? fecharELimpar() : undefined)}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto" data-testid="acao-administrativa-dialog">
        {def ? (
          <>
            <DialogHeader>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <DialogTitle className="text-base">{def.titulo}</DialogTitle>
                <Badge variant="outline">Prévia UI · SAAS-004A</Badge>
              </div>
              <DialogDescription>{def.descricaoCurta}</DialogDescription>
            </DialogHeader>

            <div className="flex min-w-0 flex-col gap-3.5 text-sm">
              {/* Banner de honestidade: sem backend conectado */}
              <div
                role="status"
                data-testid="acao-dialog-aviso-demo"
                className="flex min-w-0 items-start gap-2.5 rounded-md border border-warning/45 bg-warning/15 p-3 text-xs text-foreground"
              >
                <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="font-semibold">Ação desabilitada nesta etapa visual (SAAS-004A)</p>
                  <p className="mt-0.5 text-muted-foreground">
                    Nenhuma mutação é gravada no banco. Integração prevista para{" "}
                    <code className="font-mono text-foreground">{def.endpointPrevisto}</code> no SAAS-004B.
                  </p>
                </div>
              </div>

              {/* Aviso D-12 se o papel visualizado for PLATFORM_SUPORTE em ação restrita */}
              {!permitidoD12 ? (
                <div
                  role="alert"
                  data-testid="acao-dialog-bloqueio-d12"
                  className="flex min-w-0 items-start gap-2.5 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-foreground"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
                  <p className="min-w-0">
                    <strong>Proposta D-12:</strong> o papel <code className="font-mono">{papelVisual}</code> não tem
                    permissão proposta para esta ação (restrita a <code className="font-mono">PLATFORM_ADMIN</code>). O
                    controle efetivo será validado no servidor no SAAS-004B.
                  </p>
                </div>
              ) : null}

              {/* Contexto da organização alvo */}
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

              {/* Campos específicos por ação */}
              {def.id === "criar_cliente_manual" ? (
                <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <Label htmlFor="acao-novo-nome">Nome da empresa / loja</Label>
                    <Input id="acao-novo-nome" value={novoClienteNome} onChange={(e) => setNovoClienteNome(e.target.value)} placeholder="Ex.: Padaria Modelo" />
                  </div>
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <Label htmlFor="acao-novo-email">E-mail do titular ADMIN</Label>
                    <Input id="acao-novo-email" type="email" value={novoClienteEmail} onChange={(e) => setNovoClienteEmail(e.target.value)} placeholder="titular@empresa.com" />
                  </div>
                </div>
              ) : null}

              {def.id === "vincular_piloto" ? (
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Label htmlFor="acao-piloto-id">ID da loja piloto legada (organizationId NULL)</Label>
                  <Input id="acao-piloto-id" value={lojaPilotoId} onChange={(e) => setLojaPilotoId(e.target.value)} placeholder="Ex.: cliente-uuid-..." />
                  <p className="text-[11px] text-muted-foreground">
                    Cria Organization + Subscription sem alterar lojas legadas não selecionadas (SAAS-ADR-07).
                  </p>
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
                      ? `Proposta D-12 limita PLATFORM_SUPORTE a até ${MAX_DIAS_EXTENSAO_SUPORTE_D12} dias.`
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
                  <Label htmlFor="acao-novo-preco">Novo preço mensal contratado (R$)</Label>
                  <Input id="acao-novo-preco" inputMode="decimal" value={novoPrecoReais} onChange={(e) => setNovoPrecoReais(e.target.value)} />
                  <p className="text-[11px] text-muted-foreground">
                    Convertido em centavos inteiros no servidor; faturas anteriores permanecem inalteradas.
                  </p>
                </div>
              ) : null}

              {def.id === "conceder_desconto" ? (
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Label htmlFor="acao-desconto">Percentual de desconto (%)</Label>
                  <Input id="acao-desconto" type="number" min={1} max={100} value={descontoValor} onChange={(e) => setDescontoValor(e.target.value)} />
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
                    onChange={(e) => setModeloNotificacao(e.target.value)}
                    className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                  >
                    <option value="verificacao_cadastro">Verificação de cadastro</option>
                    <option value="aviso_teste_vencendo">Aviso de teste vencendo</option>
                    <option value="cobranca_pagamento_pendente">Aviso de pagamento pendente</option>
                  </select>
                </div>
              ) : null}

              {/* Motivo obrigatório + auditoria */}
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
                  {motivoOk ? "Motivo pronto para validação no servidor" : "Preencha o motivo para auditoria"}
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

              <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Resultado previsto no SAAS-004B: resposta HTTP auditada + atualização da versão da assinatura sem bypass.
                </span>
              </div>
            </div>

            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={fecharELimpar}>
                Fechar
              </Button>
              <Button
                type="button"
                disabled
                aria-disabled="true"
                data-testid="acao-executar-desabilitado"
                title="Execução real desabilitada no SAAS-004A — será conectada no SAAS-004B"
              >
                Executar (aguarda SAAS-004B)
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

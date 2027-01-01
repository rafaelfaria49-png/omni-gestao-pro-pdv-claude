"use client"

import { useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers"
import { normalizeDocDigits } from "@/lib/cpf"

type Props = {
  storeId: string
  cliente: { id: string; name: string }
  /** Só é chamado depois que o servidor gravou o documento no cadastro. */
  onSalvo: (clienteId: string, documento: string) => void
}

type Resposta = { ok?: boolean; error?: string; outcome?: string; candidateIds?: string[] } | null

const ERRO_POR_RESULTADO: Record<string, string> = {
  EXACT_DOCUMENT_MATCH: "Este CPF/CNPJ já está em outro cadastro da loja. Confira os números ou escolha o outro cliente.",
  IDENTITY_CONFLICT:
    "Outro cliente, com CPF/CNPJ diferente, usa o mesmo telefone ou e-mail. Corrija o contato em Cadastros e tente de novo.",
  AMBIGUOUS: "Mais de um cadastro usa este documento, telefone ou e-mail. Revise os clientes em Cadastros.",
}

/**
 * CPF/CNPJ que falta no cadastro, pedido na venda a prazo / carnê. Grava no cadastro do cliente
 * antes de liberar a venda; enquanto não gravar, o quadro continua na tela.
 */
export function CapturaDocumentoCliente({ storeId, cliente, onSalvo }: Props) {
  const [documento, setDocumento] = useState("")
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  /** Outros clientes com o mesmo contato: a pessoa confirma de quem é o documento. */
  const [candidatos, setCandidatos] = useState<string[] | null>(null)

  const digitos = normalizeDocDigits(documento)
  const completo = digitos.length === 11 || digitos.length === 14

  const salvar = async () => {
    if (!completo || salvando) return
    setSalvando(true)
    setErro(null)
    try {
      const res = await fetch(`/api/clientes/${encodeURIComponent(cliente.id)}/documento`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json", [ASSISTEC_LOJA_HEADER]: storeId },
        body: JSON.stringify({ document: digitos, ...(candidatos ? { candidatosConfirmados: candidatos } : {}) }),
      })
      const data = (await res.json().catch(() => null)) as Resposta
      if (res.ok && data?.ok) {
        onSalvo(cliente.id, digitos)
        return
      }
      if (data?.outcome === "POSSIBLE_CONTACT_MATCH" && data.candidateIds?.length) {
        setCandidatos(data.candidateIds)
        setErro(`Outro cliente tem o mesmo telefone ou e-mail. Este documento é mesmo de ${cliente.name}?`)
        return
      }
      setCandidatos(null)
      setErro(
        ERRO_POR_RESULTADO[data?.outcome ?? ""] ??
          data?.error ??
          "Não foi possível salvar o CPF/CNPJ. Tente de novo.",
      )
    } catch {
      setErro("Sem conexão: o CPF/CNPJ não foi salvo. Tente de novo.")
    } finally {
      setSalvando(false)
    }
  }

  return (
    <Card className="border-warning/50 bg-warning/10">
      <CardHeader className="pb-2">
        <CardTitle className="text-base text-foreground">
          CPF ou CNPJ obrigatório (carnê / à prazo)
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Falta o documento de <strong>{cliente.name}</strong>. Informe o CPF (11 dígitos) ou CNPJ (14 dígitos) e salve
          para continuar.
        </p>
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1 space-y-1">
            <Label htmlFor="captura-documento-cliente">CPF ou CNPJ</Label>
            <Input
              id="captura-documento-cliente"
              className="h-11 bg-background"
              placeholder="Somente números"
              value={documento}
              disabled={salvando}
              aria-invalid={erro ? true : undefined}
              onChange={(e) => {
                setDocumento(e.target.value)
                setErro(null)
                setCandidatos(null)
              }}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return
                // O Enter daqui salva o documento; não pode chegar ao "Confirmar" da janela.
                e.preventDefault()
                e.stopPropagation()
                void salvar()
              }}
              inputMode="numeric"
              autoComplete="off"
            />
          </div>
          <Button type="button" className="shrink-0" disabled={!completo || salvando} onClick={() => void salvar()}>
            {salvando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {candidatos ? "Sim, salvar" : "Salvar no cadastro"}
          </Button>
        </div>
        {erro && (
          <p role="alert" className="text-sm text-destructive">
            {erro}
          </p>
        )}
      </CardContent>
    </Card>
  )
}

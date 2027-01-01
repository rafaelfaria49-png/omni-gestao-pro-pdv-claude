"use client"

/** WhatsApp HUB · Resposta automática: a loja escolhe os assuntos, ensaia sem enviar e desliga com um toque. */
import { useCallback, useEffect, useState } from "react"
import { Switch } from "@/components/ui/switch"
import {
  ASSUNTOS, MAXIMO_POR_CONVERSA, NOME_ASSUNTO, PAUSA_APOS_ATENDENTE_MS, problemaDoAjuste, TEXTO_HORARIO_MAX,
  type AjusteAutomatico, type Assunto, type Modo,
} from "@/lib/whatsapp/resposta-automatica/regra"
import type { RegistroAutomatico } from "@/lib/whatsapp/resposta-automatica/servico"
import { cn } from "@/lib/utils"
import { botao, campo, corDoTom, link, quando, semNegrito } from "./comum"

type Dados = { ajuste: AjusteAutomatico; registros: RegistroAutomatico[]; envioLiberado: boolean; podeEditar: boolean }

const MODO: Record<Modo, { nome: string; texto: string }> = {
  desligado: { nome: "Desligada", texto: "Toda mensagem espera uma pessoa da loja." },
  ensaio: { nome: "Ensaio", texto: "Nada é enviado. Cada resposta que ela daria aparece aqui embaixo para você conferir." },
  ligado: { nome: "Ligada", texto: "Responde o cliente na hora, só nos assuntos marcados." },
}
const COMO: Record<Assunto, string> = {
  precoTela: "Usa a tabela de telas. Se faltar o modelo, pergunta qual é.",
  produto: "Só quando acha um único produto com foto, preço e estoque.",
  statusOs: "Só para o telefone que está no cadastro do cliente.",
  garantia: "Diz até quando vale. Também só para o telefone do cadastro.",
  horario: "Manda o texto que você escrever aqui.",
}
const RESULTADO: Record<RegistroAutomatico["resultado"], { texto: string; tom: keyof typeof corDoTom }> = {
  ensaio: { texto: "Não enviada, só ensaio", tom: "neutro" },
  enviada: { texto: "Enviada", tom: "bom" },
  falhou: { texto: "Não saiu. Responda você", tom: "problema" },
}

export function RespostaAutomatica({ apiHeaders, onAbrir }: { apiHeaders: Record<string, string>; onAbrir: (conversaId: string) => void }) {
  const [dados, setDados] = useState<Dados | null>(null)
  const [ajuste, setAjuste] = useState<AjusteAutomatico | null>(null)
  const [falhou, setFalhou] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [aviso, setAviso] = useState<{ tom: "bom" | "problema"; texto: string } | null>(null)

  const carregar = useCallback(async () => {
    setFalhou(false)
    const d = await fetch("/api/whatsapp/respostas-automaticas", { headers: apiHeaders }).then((r) => (r.ok ? (r.json() as Promise<Dados>) : null)).catch(() => null)
    if (!d) return setFalhou(true)
    setDados(d)
    setAjuste(d.ajuste)
  }, [apiHeaders])
  useEffect(() => { void carregar() }, [carregar])

  if (falhou) {
    return (
      <div className="py-8 text-center text-sm text-muted-foreground">
        <p role="alert">Não consegui abrir a resposta automática.</p>
        <button type="button" onClick={() => void carregar()} className={cn(botao.contorno, "mt-3")}>Tentar de novo</button>
      </div>
    )
  }
  if (!dados || !ajuste) return <p role="status" className="py-8 text-center text-sm text-muted-foreground">Carregando…</p>

  const { config, modo } = ajuste
  const mudou = JSON.stringify(ajuste) !== JSON.stringify(dados.ajuste)
  const problema = problemaDoAjuste(ajuste)
  const travado = !dados.podeEditar || salvando
  const mudar = (novo: AjusteAutomatico) => { setAjuste(novo); setAviso(null) }
  const mudarConfig = (c: Partial<AjusteAutomatico["config"]>) => mudar({ ...ajuste, config: { ...config, ...c } })

  const salvar = async (novo: AjusteAutomatico) => {
    setSalvando(true)
    const r = await fetch("/api/whatsapp/respostas-automaticas", { method: "PUT", headers: apiHeaders, body: JSON.stringify(novo) }).catch(() => null)
    const d = (await r?.json().catch(() => null)) as { ajuste?: AjusteAutomatico; error?: string } | null
    setSalvando(false)
    if (!r?.ok || !d?.ajuste) return setAviso({ tom: "problema", texto: d?.error ?? "Sem conexão. Nada mudou." })
    setDados({ ...dados, ajuste: d.ajuste })
    setAjuste(d.ajuste)
    setAviso({ tom: "bom", texto: d.ajuste.modo === "desligado" ? "Resposta automática desligada." : "Salvo." })
  }

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-72">
          <h2 className="text-lg font-semibold text-foreground">Resposta automática</h2>
          <p className="mt-1 text-sm text-muted-foreground">Responde perguntas simples com os dados da loja, mesmo com a loja fechada.</p>
        </div>
        {dados.ajuste.modo === "ligado" && dados.podeEditar && (
          <button type="button" disabled={salvando} onClick={() => void salvar({ ...dados.ajuste, modo: "desligado" })} className={cn(botao.contorno, corDoTom.problema, "shrink-0")}>Desligar agora</button>
        )}
      </div>

      <fieldset disabled={travado} className="min-w-0">
        <legend className="sr-only">Situação da resposta automática</legend>
        <div className="grid min-w-0 grid-cols-3 gap-1 rounded-2xl bg-foreground/[0.06] p-1">
          {(Object.keys(MODO) as Modo[]).map((m) => (
            <label key={m} className={cn(
              "flex min-h-11 min-w-0 cursor-pointer items-center justify-center rounded-xl px-2 text-sm font-semibold transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
              m === modo ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
            )}>
              <input type="radio" name="modo-automatico" value={m} checked={m === modo} onChange={() => mudar({ ...ajuste, modo: m })} className="sr-only" />
              {MODO[m].nome}
            </label>
          ))}
        </div>
        <p className="mt-2 text-sm text-foreground">{MODO[modo].texto}</p>
        {modo === "ligado" && !dados.envioLiberado && <p className={cn("mt-1 text-sm", corDoTom.atencao)}>O envio ainda não foi liberado neste sistema. Até lá, ela funciona como ensaio.</p>}
      </fieldset>

      <section aria-labelledby="assuntos-automaticos" className="min-w-0">
        <h3 id="assuntos-automaticos" className="text-[15px] font-semibold text-foreground">O que ela pode responder</h3>
        <ul className="mt-3 min-w-0 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {ASSUNTOS.map((a) => (
            <li key={a} className="min-w-0 px-4 py-3">
              <label className="flex min-w-0 cursor-pointer items-center justify-between gap-4">
                <span className="min-w-0">
                  <span className="block text-[15px] font-semibold text-foreground">{NOME_ASSUNTO[a]}</span>
                  <span className="block text-sm text-muted-foreground">{COMO[a]}</span>
                </span>
                <span className="flex min-h-11 shrink-0 items-center">
                  <Switch disabled={travado} checked={config.assuntos[a]} onCheckedChange={(v) => mudarConfig({ assuntos: { ...config.assuntos, [a]: v } })} aria-label={NOME_ASSUNTO[a]} />
                </span>
              </label>
              {a === "horario" && config.assuntos.horario && (
                <textarea
                  value={config.textoHorario} disabled={travado} rows={3} maxLength={TEXTO_HORARIO_MAX} aria-label="Horário e endereço da loja"
                  placeholder="Exemplo: Abrimos de segunda a sexta, das 8h às 18h, e sábado até as 13h. Rua das Flores, 120, Centro."
                  onChange={(e) => mudarConfig({ textoHorario: e.target.value })}
                  className={cn(campo, "field-sizing-content mt-2 max-h-60 w-full px-3 py-2.5 leading-normal")}
                />
              )}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm text-muted-foreground">
          Desconto, cobrança, cancelamento, reclamação e pedido de atendente ficam sempre para uma pessoa. São no máximo {MAXIMO_POR_CONVERSA} respostas
          por conversa em 24 horas, e ela espera {PAUSA_APOS_ATENDENTE_MS / 3_600_000} horas depois que alguém da loja escreve.
        </p>
      </section>

      <div className="min-w-0">
        {!dados.podeEditar ? <p className="text-sm text-muted-foreground">Só um administrador da loja muda estas opções.</p> : (
          <button type="button" disabled={salvando || !mudou || problema !== null} onClick={() => void salvar(ajuste)} className={cn(botao.principal, "w-full @min-[720px]/hub:w-auto")}>{salvando ? "Salvando…" : "Salvar"}</button>
        )}
        {mudou && problema && <p className={cn("mt-2 text-sm", corDoTom.atencao)}>{problema}</p>}
        {aviso && <p role={aviso.tom === "bom" ? "status" : "alert"} className={cn("mt-2 text-sm font-medium", corDoTom[aviso.tom])}>{aviso.texto}</p>}
      </div>

      {(dados.registros.length > 0 || dados.ajuste.modo !== "desligado") && (
        <section aria-labelledby="registros-automaticos" className="min-w-0">
          <h3 id="registros-automaticos" className="text-[15px] font-semibold text-foreground">Últimas respostas</h3>
          {!dados.registros.length ? <p className="mt-2 text-sm text-muted-foreground">Nenhuma ainda. Aparecem aqui quando um cliente perguntar sobre os assuntos marcados.</p> : (
            <ul className="mt-3 min-w-0 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
              {dados.registros.map((r) => (
                <li key={r.id} className="min-w-0 px-4 py-3.5">
                  <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
                    <p className="min-w-0 truncate text-[15px] font-semibold text-foreground">{r.cliente || "Cliente"}</p>
                    <p className={cn("shrink-0 text-[13px] font-medium", corDoTom[RESULTADO[r.resultado].tom])}>{RESULTADO[r.resultado].texto}, {quando(r.em).toLowerCase()}</p>
                  </div>
                  <p className="mt-1 break-words text-sm text-muted-foreground">Perguntou: {r.pergunta}</p>
                  <p className="mt-1.5 whitespace-pre-line break-words border-l-2 border-border pl-3 text-sm text-foreground">{semNegrito(r.resposta)}</p>
                  {r.conversaId && <button type="button" onClick={() => onAbrir(r.conversaId)} className={cn(link, "mt-1 min-h-11 text-sm")}>Abrir conversa</button>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}

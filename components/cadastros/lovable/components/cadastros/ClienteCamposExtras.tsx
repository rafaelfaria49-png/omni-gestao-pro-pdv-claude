/** Campos da ficha completa do cliente: outros contatos, dados pessoais, fiado e atendimento. */
import { useState, type ReactNode } from "react"
import type { OpcoesFichaCliente } from "@/app/actions/cadastros"
import { CARTEIRAS_ANTIGAS, GENEROS_CLIENTE, ORIGENS_CLIENTE, type CampoExtra, type ClienteExtras } from "@/lib/cadastros/client-extras"
import { dataCurta } from "@/lib/cadastros/cliente-ficha-modelo"
import { validClientPhone } from "@/lib/cadastros/natural-text/cliente"
import { normalizeClientPhoneDigits } from "@/lib/cadastros/client-identity/phone"
import { parseBRLInput } from "@/lib/operacoes-v3/money-brl"
import { formatPhoneBrDisplay } from "@/lib/phone-br"
import { Escolhas } from "./ficha-comum"
import { fmtBRL } from "./listas"
import { AreaTexto, Campo, Entrada, Linha, Seletor } from "./produto-ficha/estrutura"

export type EstadoExtras = {
  extras: ClienteExtras
  mudar: <K extends CampoExtra>(campo: K, valor: ClienteExtras[K]) => void
  erros: Partial<Record<CampoExtra, string>>
  desabilitado: boolean
  /** Prefixo dos ids da ficha. */
  id: string
}
const SIM_NAO = [{ value: "nao", label: "Não" }, { value: "sim", label: "Sim" }] as const
const ORIGEM_ROTULO: Record<string, string> = { "Indicação": "Indicação de cliente", Instagram: "Instagram e redes sociais", Google: "Google e buscas", Panfletagem: "Panfleto ou passou na frente", Outros: "Outros" }

function CampoTexto({ e, campo, rotulo, ...extra }: { e: EstadoExtras; campo: Exclude<CampoExtra, "permiteFiado" | "limiteCredito">; rotulo: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const erro = e.erros[campo]
  return (
    <Campo rotulo={rotulo} htmlFor={`${e.id}-${campo}`}>
      <Entrada id={`${e.id}-${campo}`} value={e.extras[campo]} erro={!!erro} disabled={e.desabilitado} aria-describedby={erro ? `${e.id}-${campo}-erro` : undefined} onChange={(ev) => e.mudar(campo, ev.target.value)} {...extra} />
      {erro && <Erro id={`${e.id}-${campo}-erro`}>{erro}</Erro>}
    </Campo>
  )
}
const Erro = ({ id, children }: { id: string; children: ReactNode }) => <p id={id} className="mt-1.5 text-[13px] leading-[18px] text-destructive">{children}</p>

function CampoLista({ e, campo, rotulo, vazio, opcoes }: { e: EstadoExtras; campo: "genero" | "carteiraPadrao" | "origem" | "tecnicoResponsavel"; rotulo: string; vazio: string; opcoes: readonly { value: string; label: string }[] }) {
  const atual = e.extras[campo]
  // Valor gravado que saiu das opções (técnico que foi embora, conta apagada) continua escolhido.
  const todas = atual && !opcoes.some((o) => o.value === atual) ? [...opcoes, { value: atual, label: CARTEIRAS_ANTIGAS[atual] ?? (campo === "carteiraPadrao" ? "Conta que não existe mais" : atual) }] : opcoes
  return (
    <Campo rotulo={rotulo} htmlFor={`${e.id}-${campo}`}>
      <Seletor id={`${e.id}-${campo}`} value={atual} disabled={e.desabilitado} onChange={(ev) => e.mudar(campo, ev.target.value)}>
        <option value="">{vazio}</option>
        {todas.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </Seletor>
    </Campo>
  )
}

/** Telefone escrito de qualquer jeito vira (14) 99999-0000 ao sair do campo. */
const arrumarTelefone = (e: EstadoExtras, campo: "whatsapp" | "telefoneSecundario") => () => {
  const v = e.extras[campo]
  if (v && validClientPhone(v)) e.mudar(campo, formatPhoneBrDisplay(normalizeClientPhoneDigits(v)))
}

export function ComplementoEndereco({ e }: { e: EstadoExtras }) {
  return (
    <div className="grid min-w-0 items-start gap-3 sm:grid-cols-2 sm:gap-3.5">
      <CampoTexto e={e} campo="complemento" rotulo="Complemento" maxLength={120} />
      <CampoTexto e={e} campo="referencia" rotulo="Ponto de referência" maxLength={200} />
    </div>
  )
}

const juntar = (partes: readonly (string | false)[], vazio: string) => partes.filter(Boolean).join(", ") || vazio

export function LinhasExtras({ e, empresa, opcoes, vip, inadimplente, onMarcar }: {
  e: EstadoExtras; empresa: boolean; opcoes: OpcoesFichaCliente
  /** VIP e inadimplente são etiquetas: marcar aqui muda a etiqueta, e vice-versa. */
  vip: boolean; inadimplente: boolean; onMarcar: (marca: "vip" | "inadimplente", ligado: boolean) => void
}) {
  const x = e.extras
  const [limite, setLimite] = useState(() => (x.limiteCredito > 0 ? x.limiteCredito.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ""))
  return (
    <>
      <Linha titulo="Outros contatos" resumo={juntar([x.whatsapp && `WhatsApp ${x.whatsapp}`, x.telefoneSecundario], "Só o telefone principal")}>
        <div className="grid min-w-0 items-start gap-3.5 sm:grid-cols-2">
          <CampoTexto e={e} campo="whatsapp" rotulo="WhatsApp, se for outro número" type="tel" inputMode="tel" maxLength={30} placeholder="O mesmo do telefone" onBlur={arrumarTelefone(e, "whatsapp")} />
          <CampoTexto e={e} campo="telefoneSecundario" rotulo="Segundo telefone" type="tel" inputMode="tel" maxLength={30} placeholder="Opcional" onBlur={arrumarTelefone(e, "telefoneSecundario")} />
        </div>
      </Linha>
      <Linha titulo={empresa ? "Inscrição estadual" : "Dados pessoais"} resumo={empresa ? x.rgIe || "Não informada" : juntar([x.rgIe && `RG ${x.rgIe}`, x.nascimento && `nascimento ${dataCurta(x.nascimento)}`, x.genero], "Não informados")}>
        <div className="grid min-w-0 items-start gap-3.5 sm:grid-cols-3">
          <CampoTexto e={e} campo="rgIe" rotulo={empresa ? "Inscrição estadual" : "RG"} maxLength={40} />
          {!empresa && <>
            <CampoTexto e={e} campo="nascimento" rotulo="Data de nascimento" type="date" />
            <CampoLista e={e} campo="genero" rotulo="Gênero" vazio="Não informado" opcoes={GENEROS_CLIENTE.map((g) => ({ value: g, label: g }))} />
          </>}
        </div>
      </Linha>
      <Linha titulo="Fiado" resumo={juntar([x.permiteFiado ? (x.limiteCredito > 0 ? `Pode comprar, até ${fmtBRL(x.limiteCredito)}` : "Pode comprar, sem limite anotado") : "Não compra fiado", inadimplente && "inadimplente"], "")}>
        <div className="flex min-w-0 flex-col gap-3.5">
          <div className="grid min-w-0 items-start gap-3.5 sm:grid-cols-2">
            <Escolhas rotulo="Pode comprar fiado" valor={x.permiteFiado ? "sim" : "nao"} desabilitado={e.desabilitado} opcoes={SIM_NAO} onMudar={(v) => e.mudar("permiteFiado", v === "sim")} />
            <Escolhas rotulo="Pagamentos" valor={inadimplente ? "sim" : "nao"} desabilitado={e.desabilitado} opcoes={[{ value: "nao", label: "Em dia" }, { value: "sim", label: "Inadimplente" }]} onMudar={(v) => onMarcar("inadimplente", v === "sim")} />
            <Campo rotulo="Limite de crédito" htmlFor={`${e.id}-limiteCredito`}>
              <Entrada id={`${e.id}-limiteCredito`} value={limite} inputMode="decimal" placeholder="0,00" disabled={e.desabilitado} erro={!!e.erros.limiteCredito} aria-describedby={e.erros.limiteCredito ? `${e.id}-limiteCredito-erro` : undefined}
                onChange={(ev) => { setLimite(ev.target.value); e.mudar("limiteCredito", parseBRLInput(ev.target.value) ?? 0) }} />
              {e.erros.limiteCredito && <Erro id={`${e.id}-limiteCredito-erro`}>{e.erros.limiteCredito}</Erro>}
            </Campo>
            <CampoLista e={e} campo="carteiraPadrao" rotulo="Conta para receber" vazio="Nenhuma definida" opcoes={opcoes.carteiras.map((c) => ({ value: c.id, label: c.nome }))} />
          </div>
          <Campo rotulo="Observação financeira" htmlFor={`${e.id}-obsFinanceiras`}>
            <AreaTexto id={`${e.id}-obsFinanceiras`} value={x.obsFinanceiras} maxLength={1000} rows={2} disabled={e.desabilitado} onChange={(ev) => e.mudar("obsFinanceiras", ev.target.value)} />
          </Campo>
          <p className="text-[13px] leading-[18px] text-muted-foreground">São anotações da loja. O PDV não bloqueia a venda por causa delas.</p>
        </div>
      </Linha>
      <Linha titulo="Atendimento" resumo={juntar([vip && "Cliente VIP", x.origem && `veio por ${(ORIGEM_ROTULO[x.origem] ?? x.origem).toLowerCase().replace("instagram", "Instagram").replace("google", "Google")}`, x.tecnicoResponsavel && `responsável ${x.tecnicoResponsavel}`], "Nada anotado")}>
        <div className="grid min-w-0 items-start gap-3.5 sm:grid-cols-3">
          <Escolhas rotulo="Cliente VIP" valor={vip ? "sim" : "nao"} desabilitado={e.desabilitado} opcoes={SIM_NAO} onMudar={(v) => onMarcar("vip", v === "sim")} />
          <CampoLista e={e} campo="origem" rotulo="De onde veio" vazio="Não informado" opcoes={ORIGENS_CLIENTE.map((o) => ({ value: o, label: ORIGEM_ROTULO[o] ?? o }))} />
          <CampoLista e={e} campo="tecnicoResponsavel" rotulo="Técnico responsável" vazio="Ninguém definido" opcoes={opcoes.tecnicos.map((t) => ({ value: t, label: t }))} />
        </div>
      </Linha>
    </>
  )
}

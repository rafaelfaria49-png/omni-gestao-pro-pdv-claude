"use client"

import * as React from "react"
import { Loader2, UserRound } from "lucide-react"
import type { PessoaDoPerfil } from "@/lib/gestor-money/contracts"
import type { GestorMoneyGateway } from "@/lib/gestor-money/gateway"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { CARTAO, Erro, Folha, Linha, TituloTela } from "./pecas"

const CARGOS: Record<string, string> = { SUPER_ADMIN: "Administrador", ADMIN: "Administrador", GERENTE: "Gerente", OPERADOR: "Operador" }
const mensagemDe = (e: unknown) => e instanceof Error ? e.message : "Não foi possível concluir agora. Tente de novo."

/** Quem da equipe vê e lança no perfil da empresa. */
export function EquipeView({ storeId, gateway }: { storeId: string; gateway: GestorMoneyGateway }) {
  const [pessoas, setPessoas] = React.useState<PessoaDoPerfil[] | null>(null)
  const [erro, setErro] = React.useState<string | null>(null)
  const [mudando, setMudando] = React.useState<string | null>(null)
  const [tirando, setTirando] = React.useState<PessoaDoPerfil | null>(null)
  const ultima = React.useRef(tirando)
  if (tirando) ultima.current = tirando

  React.useEffect(() => {
    let ativo = true
    gateway.obterEquipe(storeId).then(p => { if (ativo) setPessoas(p) }, e => { if (ativo) setErro(mensagemDe(e)) })
    return () => { ativo = false }
  }, [gateway, storeId])

  const mudar = async (pessoa: PessoaDoPerfil, acesso: boolean) => {
    setMudando(pessoa.id)
    setErro(null)
    try { setPessoas(await gateway.mudarAcesso(storeId, pessoa.id, acesso)) } catch (e) { setErro(mensagemDe(e)) } finally {
      setMudando(null)
      setTirando(null)
    }
  }

  return (
    <div className="mx-auto max-w-2xl" data-testid="equipe-view">
      <TituloTela titulo="Quem tem acesso" />
      <p className="mb-4 text-[15px] text-muted-foreground">Quem está ligado vê e lança tudo no perfil da empresa. Seu perfil pessoal continua só seu.</p>
      {erro && <div className="mb-3"><Erro testid="equipe-erro">{erro}</Erro></div>}
      {!pessoas && !erro && <p role="status" className="flex min-h-16 items-center gap-2 text-[15px] text-muted-foreground"><Loader2 aria-hidden="true" className="size-5 motion-safe:animate-spin" />Carregando…</p>}
      {pessoas && (
        <ul className={CARTAO}>
          {pessoas.map(p => (
            <li key={p.id} className="border-b border-border last:border-0">
              <Linha testid={`equipe-${p.id}`} icone={<UserRound />} titulo={p.voce ? `${p.nome} (você)` : p.nome} detalhe={CARGOS[p.papel] ?? p.papel}
                valor={<Switch aria-label={`Acesso de ${p.nome}`} checked={p.temAcesso} disabled={mudando !== null} className="gm-toque-menor"
                  onCheckedChange={ligar => ligar ? void mudar(p, true) : setTirando(p)} />} />
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-sm text-muted-foreground">Não achou a pessoa? Cadastre em Administração, Equipe, com um cargo que veja o Financeiro.</p>
      <Folha aberta={Boolean(tirando)} onFechar={() => setTirando(null)} titulo={`Tirar o acesso de ${ultima.current?.nome ?? ""}?`} descricao="Confirme para tirar o acesso desta pessoa ao perfil da empresa." testid="dialog-tirar-acesso">
        <p className="text-[15px] text-muted-foreground">{ultima.current?.voce ? "Você deixa de ver este perfil na hora." : "A pessoa deixa de ver este perfil na hora, também pelo WhatsApp."} O que já foi lançado continua.</p>
        <div className="gm-toque mt-4 grid gap-2">
          <Button type="button" variant="destructive" disabled={mudando !== null} onClick={() => ultima.current && void mudar(ultima.current, false)}>{mudando ? "Tirando…" : "Tirar acesso"}</Button>
          <Button type="button" variant="outline" disabled={mudando !== null} onClick={() => setTirando(null)}>Manter</Button>
        </div>
      </Folha>
    </div>
  )
}

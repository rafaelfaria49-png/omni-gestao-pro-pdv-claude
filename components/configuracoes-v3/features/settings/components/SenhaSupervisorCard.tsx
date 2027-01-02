"use client"

import { useState } from "react"
import { useSession } from "next-auth/react"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useEnterprisePermissions } from "@/lib/auth/use-enterprise-permissions"
import { usesClientExperience } from "@/lib/navigation/client-experience"
import { useSenhaSupervisor, type PessoaSupervisor } from "@/lib/use-senha-supervisor"
import { SettingsCard } from "./SettingsCard"

const dataCurta = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })

/**
 * Senha do supervisor na loja do cliente: cada pessoa cria a própria (confirmando a senha da conta) e o
 * administrador da loja libera quem pode autorizar. As regras são do servidor
 * (`lib/auth/supervisor-credentials-admin.ts`); aqui é só a tela. As lojas internas continuam no PIN
 * da Gestão da Rede.
 */
export function SenhaSupervisorCard() {
  const { data: session } = useSession()
  const permissoes = useEnterprisePermissions()
  const papel = String(session?.user?.role ?? "").toUpperCase()
  const mostrar = usesClientExperience(permissoes) === true && (papel === "ADMIN" || papel === "GERENTE")
  if (!mostrar) return null
  return <Conteudo euId={session?.user?.id ?? ""} />
}

function Conteudo({ euId }: { euId: string }) {
  const { storeId, situacao, erro, recarregar, enviar } = useSenhaSupervisor(true)
  const [senhaConta, setSenhaConta] = useState("")
  const [nova, setNova] = useState("")
  const [repetida, setRepetida] = useState("")
  const [trocando, setTrocando] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const [falha, setFalha] = useState("")
  const [aviso, setAviso] = useState("")
  const [retirar, setRetirar] = useState<PessoaSupervisor | null>(null)

  const minha = situacao?.minhaCredencial ?? null
  const vencida = Boolean(minha?.expiraEm && new Date(minha.expiraEm).getTime() <= Date.now())
  const cancelada = Boolean(minha?.temPin && !minha.ativa)
  const valeAqui = Boolean(situacao?.supervisores.some((s) => s.id === euId))
  const formulario = Boolean(situacao) && !cancelada && (!minha?.temPin || vencida || trocando)

  async function executar(acao: () => Promise<string | null>, sucesso: string) {
    setOcupado(true); setFalha(""); setAviso("")
    const erroAcao = await acao()
    await recarregar()
    setOcupado(false)
    if (erroAcao) { setFalha(erroAcao); return false }
    setAviso(sucesso)
    return true
  }

  async function salvar() {
    if (ocupado || !situacao) return
    setFalha(""); setAviso("")
    if (!/^\d{6,12}$/.test(nova)) { setFalha("A senha do supervisor precisa ter de 6 a 12 números."); return }
    if (nova !== repetida) { setFalha("As duas senhas do supervisor não são iguais."); return }
    const podeLiberar = situacao.podeLiberar
    const ok = await executar(async () => {
      const erroPin = await enviar({ op: "definir_pin", senhaAtual: senhaConta, novoPin: nova })
      if (erroPin) return erroPin
      setSenhaConta(""); setNova(""); setRepetida(""); setTrocando(false)
      // Quem administra a loja já sai autorizado nela; o gerente depende da liberação.
      if (!podeLiberar || valeAqui) return null
      return enviar({ op: "conceder_loja", adminUserId: euId })
    }, podeLiberar || valeAqui ? "Senha do supervisor salva. Já pode ser usada no caixa." : "Senha salva. Agora peça ao administrador da loja para liberar o uso.")
    if (!ok) setSenhaConta("")
  }

  const liberar = (p: PessoaSupervisor) =>
    executar(() => enviar({ op: "conceder_loja", adminUserId: p.id }), `${p.id === euId ? "Sua senha" : `A senha de ${p.nome}`} já vale nesta loja.`)

  return (
    <SettingsCard
      title="Senha do supervisor"
      description="O sistema pede esta senha para dar desconto, corrigir ou cancelar uma venda e liberar outras ações protegidas."
    >
      <div className="space-y-5" data-testid="senha-supervisor">
        {!storeId ? (
          <p className="text-sm text-muted-foreground">Selecione a loja para continuar.</p>
        ) : erro && !situacao ? (
          <div className="flex flex-wrap items-center gap-3">
            <p role="alert" className="text-sm text-destructive">Não foi possível consultar a senha do supervisor.</p>
            <Button type="button" size="sm" variant="outline" onClick={() => void recarregar()}>Tentar de novo</Button>
          </div>
        ) : !situacao ? (
          <p role="status" className="text-sm text-muted-foreground">Carregando…</p>
        ) : !situacao.instalado ? (
          <p className="text-sm text-muted-foreground">Este recurso ainda não está ligado neste sistema. Fale com o responsável.</p>
        ) : (
          <>
            <p className="text-sm text-foreground" data-testid="minha-situacao">
              {cancelada
                ? "Sua senha de supervisor foi cancelada. Fale com o responsável pelo sistema."
                : !minha?.temPin
                  ? "Você ainda não criou a sua."
                  : vencida
                    ? "Sua senha de supervisor venceu. Crie uma nova."
                    : valeAqui
                      ? `Sua senha está valendo nesta loja${minha.expiraEm ? ` até ${dataCurta(minha.expiraEm)}` : ""}.`
                      : situacao.podeLiberar
                        ? "Você já criou a sua, mas ela ainda não vale nesta loja."
                        : "Você já criou a sua. Falta o administrador da loja liberar."}
            </p>

            {formulario && (
              <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void salvar() }}>
                <div className="space-y-2">
                  <Label htmlFor="supervisor-conta">Senha que você usa para entrar no sistema</Label>
                  <Input id="supervisor-conta" type="password" autoComplete="current-password" value={senhaConta} onChange={(e) => setSenhaConta(e.target.value)} required maxLength={200} />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="min-w-0 space-y-2">
                    <Label htmlFor="supervisor-nova">Nova senha do supervisor</Label>
                    <Input id="supervisor-nova" type="password" inputMode="numeric" autoComplete="off" value={nova} onChange={(e) => setNova(e.target.value.replace(/\D/g, ""))} required maxLength={12} aria-describedby="supervisor-ajuda" />
                  </div>
                  <div className="min-w-0 space-y-2">
                    <Label htmlFor="supervisor-repetida">Repita a senha do supervisor</Label>
                    <Input id="supervisor-repetida" type="password" inputMode="numeric" autoComplete="off" value={repetida} onChange={(e) => setRepetida(e.target.value.replace(/\D/g, ""))} required maxLength={12} />
                  </div>
                </div>
                <p id="supervisor-ajuda" className="text-xs text-muted-foreground">De 6 a 12 números, sem sequência nem repetição. Vale por 180 dias. Não passe esta senha para outra pessoa.</p>
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" disabled={ocupado}>{ocupado ? "Salvando…" : minha?.temPin ? "Salvar nova senha" : "Criar senha do supervisor"}</Button>
                  {trocando && <Button type="button" variant="ghost" disabled={ocupado} onClick={() => { setTrocando(false); setFalha(""); setSenhaConta(""); setNova(""); setRepetida("") }}>Cancelar</Button>}
                </div>
              </form>
            )}
            {!formulario && !cancelada && (
              <Button type="button" variant="outline" disabled={ocupado} onClick={() => { setTrocando(true); setAviso(""); setFalha("") }}>Trocar minha senha de supervisor</Button>
            )}

            {falha && <p role="alert" className="text-sm text-destructive">{falha}</p>}
            {aviso && <p role="status" className="text-sm text-foreground">{aviso}</p>}

            <div className="space-y-2 border-t border-border pt-4">
              <h4 className="text-sm font-medium text-foreground">Quem pode autorizar nesta loja</h4>
              {situacao.supervisores.length === 0 ? (
                <p className="text-sm text-muted-foreground">Ninguém ainda. Enquanto isso, desconto e correção de venda ficam bloqueados.</p>
              ) : (
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {situacao.supervisores.map((s) => (
                    <li key={s.id} className="flex min-w-0 items-center justify-between gap-3 px-3 py-2 text-sm">
                      <span className="min-w-0 truncate">{s.nome}{s.id === euId ? " (você)" : ""}</span>
                      {situacao.podeLiberar && s.id !== euId && <Button type="button" size="sm" variant="ghost" disabled={ocupado} onClick={() => setRetirar(s)}>Retirar</Button>}
                    </li>
                  ))}
                </ul>
              )}
              {situacao.aguardando.length > 0 && (
                <>
                  <h4 className="pt-2 text-sm font-medium text-foreground">Esperando liberação</h4>
                  <ul className="divide-y divide-border rounded-lg border border-border">
                    {situacao.aguardando.map((s) => (
                      <li key={s.id} className="flex min-w-0 items-center justify-between gap-3 px-3 py-2 text-sm">
                        <span className="min-w-0 truncate">{s.nome}{s.id === euId ? " (você)" : ""}</span>
                        <Button type="button" size="sm" variant="outline" disabled={ocupado} onClick={() => void liberar(s)}>Liberar</Button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </>
        )}
      </div>

      <AlertDialog open={retirar !== null} onOpenChange={(open) => { if (!open && !ocupado) setRetirar(null) }}>
        <AlertDialogContent className="border-border bg-card text-foreground sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Retirar {retirar?.nome}?</AlertDialogTitle>
            <AlertDialogDescription>A senha de supervisor desta pessoa deixa de valer nesta loja na hora. Você pode liberar de novo depois.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={ocupado}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={ocupado}
              onClick={(e) => {
                e.preventDefault()
                const alvo = retirar
                if (!alvo) return
                void executar(() => enviar({ op: "revogar_loja", adminUserId: alvo.id, motivo: "Retirado pelo administrador da loja" }), `${alvo.nome} não autoriza mais nesta loja.`).then(() => setRetirar(null))
              }}
            >
              {ocupado ? "Retirando…" : "Retirar"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsCard>
  )
}

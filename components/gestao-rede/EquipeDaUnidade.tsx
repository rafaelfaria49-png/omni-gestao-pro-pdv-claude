"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Copy, KeyRound, Pencil, RefreshCw, UserPlus, Users } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { gerarSenhaTemporaria, paraMembroDaEquipe, type ContaDaEquipe, type MembroDaEquipe } from "@/lib/equipe-da-unidade";
import { cn } from "@/lib/utils";

const USUARIOS_PATH = "/dashboard/configuracoes?sec=usuarios";

/** Quem tem acesso à unidade escolhida em Gestão da Rede e a troca de senha de cada pessoa. */
export function EquipeDaUnidade({ unidadeId, unidadeNome }: { unidadeId: string; unidadeNome: string }) {
  const { toast } = useToast();
  const [equipe, setEquipe] = useState<MembroDaEquipe[]>([]);
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [alvo, setAlvo] = useState<MembroDaEquipe | null>(null);
  const [gerando, setGerando] = useState(false);
  const [senhaGerada, setSenhaGerada] = useState<string | null>(null);
  /** Só a consulta mais recente vale: a resposta atrasada de uma unidade não aparece na outra. */
  const consulta = useRef(0);

  const carregar = useCallback(async () => {
    const atual = ++consulta.current;
    setLoading(true);
    setErro(null);
    try {
      const r = await fetch(`/api/admin/users?storeId=${encodeURIComponent(unidadeId)}`, {
        credentials: "include",
        cache: "no-store",
      });
      const j = (await r.json().catch(() => ({}))) as { users?: ContaDaEquipe[]; error?: string };
      if (!r.ok) throw new Error(j.error || "Falha ao consultar a equipe.");
      if (atual !== consulta.current) return;
      setEquipe((j.users ?? []).map(paraMembroDaEquipe));
    } catch (e) {
      if (atual !== consulta.current) return;
      setEquipe([]);
      setErro(e instanceof Error ? e.message : "Falha ao consultar a equipe.");
    } finally {
      if (atual === consulta.current) setLoading(false);
    }
  }, [unidadeId]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const fechar = () => {
    setAlvo(null);
    setSenhaGerada(null);
  };

  const redefinirSenha = async () => {
    if (!alvo) return;
    setGerando(true);
    const senha = gerarSenhaTemporaria();
    try {
      const r = await fetch(`/api/admin/users/${encodeURIComponent(alvo.id)}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: senha }),
      });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!r.ok || j.ok !== true) throw new Error(j.error || "Falha ao redefinir a senha.");
      setSenhaGerada(senha);
    } catch (e) {
      toast({
        variant: "destructive",
        title: "Não foi possível redefinir a senha",
        description: e instanceof Error ? e.message : "Tente de novo.",
      });
      fechar();
    } finally {
      setGerando(false);
    }
  };

  const copiarSenha = async () => {
    try {
      await navigator.clipboard.writeText(senhaGerada ?? "");
      toast({ title: "Senha copiada" });
    } catch {
      toast({ variant: "destructive", title: "Não foi possível copiar", description: "Anote a senha antes de fechar." });
    }
  };

  return (
    <section
      aria-label="Equipe da unidade"
      className="min-w-0 rounded-2xl border border-border bg-card p-6 shadow-card"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Users className="h-5 w-5" aria-hidden />
          </div>
          <div className="min-w-0">
            <h3 className="text-base font-semibold tracking-tight text-foreground">Equipe da unidade</h3>
            <p className="mt-0.5 break-words text-sm text-muted-foreground">
              Quem entra no sistema em <span className="font-medium text-foreground">{unidadeNome}</span>
            </p>
          </div>
        </div>
        <Button size="sm" variant="outline" asChild>
          <Link href={USUARIOS_PATH}>
            <UserPlus className="mr-1.5 h-4 w-4" />
            Adicionar usuário
          </Link>
        </Button>
      </header>

      <div className="mt-5">
        {loading ? (
          <div className="flex flex-col items-center gap-3 py-10 text-center" aria-busy="true">
            <RefreshCw className="h-6 w-6 animate-spin text-muted-foreground" />
            <p className="text-sm text-muted-foreground">Carregando a equipe…</p>
          </div>
        ) : erro ? (
          <div
            role="alert"
            className="flex flex-col items-center gap-3 rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-8 text-center"
          >
            <AlertTriangle className="h-6 w-6 text-destructive" />
            <p className="text-sm font-medium text-foreground">Não foi possível carregar a equipe</p>
            <p className="text-xs text-muted-foreground">{erro}</p>
            <Button size="sm" variant="outline" onClick={() => void carregar()}>
              Tentar novamente
            </Button>
          </div>
        ) : equipe.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
            Ninguém tem acesso a esta unidade ainda.
          </p>
        ) : (
          <ul className="space-y-2">
            {equipe.map((m) => (
              <li
                key={m.id}
                className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-muted/20 p-3"
              >
                <Avatar className={cn("h-10 w-10 shrink-0", !m.ativo && "opacity-60")}>
                  <AvatarFallback className="bg-muted text-xs font-bold text-foreground">{m.iniciais}</AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1 basis-44">
                  <p className="truncate text-sm font-semibold text-foreground">{m.nome}</p>
                  <p className="truncate text-xs text-muted-foreground" title={m.email}>
                    {m.email}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <Badge variant="outline" className="font-medium">
                      {m.papel}
                    </Badge>
                    {m.todasAsUnidades ? (
                      <Badge variant="outline" className="font-normal text-muted-foreground">
                        Todas as unidades
                      </Badge>
                    ) : null}
                    {m.ativo ? null : (
                      <Badge variant="secondary" className="font-normal">
                        Inativo
                      </Badge>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap gap-1">
                  {/* O servidor recusa trocar por aqui a senha do responsável pelo sistema. */}
                  {m.todasAsUnidades ? null : (
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={`Redefinir senha de ${m.nome}`}
                      onClick={() => {
                        setSenhaGerada(null);
                        setAlvo(m);
                      }}
                    >
                      <KeyRound className="mr-1.5 h-4 w-4" />
                      Redefinir senha
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" asChild>
                    <Link href={USUARIOS_PATH} aria-label={`Editar ${m.nome}`}>
                      <Pencil className="mr-1.5 h-4 w-4" />
                      Editar
                    </Link>
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <AlertDialog open={alvo !== null} onOpenChange={(open) => !open && !gerando && fechar()}>
        <AlertDialogContent className="border-border bg-card text-foreground sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>{senhaGerada ? "Senha temporária gerada" : "Redefinir senha?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {senhaGerada
                ? `Entregue esta senha a ${alvo?.nome} em particular. Ela não aparece de novo depois de fechar.`
                : `A senha atual de ${alvo?.nome} (${alvo?.email}) deixa de funcionar e a sessão aberta é encerrada. No próximo acesso, o sistema pede uma senha nova.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {senhaGerada ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2">
              <code className="min-w-0 break-all font-mono text-sm text-foreground">{senhaGerada}</code>
              <Button type="button" size="sm" variant="outline" onClick={() => void copiarSenha()}>
                <Copy className="mr-1.5 h-3.5 w-3.5" />
                Copiar
              </Button>
            </div>
          ) : null}
          <AlertDialogFooter>
            {senhaGerada ? (
              <AlertDialogAction onClick={fechar}>Fechar</AlertDialogAction>
            ) : (
              <>
                <AlertDialogCancel disabled={gerando}>Cancelar</AlertDialogCancel>
                <AlertDialogAction
                  disabled={gerando}
                  onClick={(e) => {
                    e.preventDefault();
                    void redefinirSenha();
                  }}
                >
                  {gerando ? "Gerando…" : "Gerar senha temporária"}
                </AlertDialogAction>
              </>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

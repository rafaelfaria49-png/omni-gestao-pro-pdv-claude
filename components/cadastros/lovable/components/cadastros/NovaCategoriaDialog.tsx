"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { buscarEmpresaPorCnpj } from "@/app/actions/cadastro-consultas";
import { mascararCnpj, type EmpresaPorCnpj } from "@/lib/cadastros/consulta-publica";
import { chaveNomeCadastro, digitosCadastro, padronizarNomeCadastro } from "@/lib/cadastros/nome-cadastro";
import { nomePadrao, nomesParecidos } from "@/lib/cadastros/nomes-parecidos";
import { isValidCnpj } from "@/lib/fiscal/fiscal-validators";
import { grupoDoNome } from "@/lib/loyalty/category-groups";
import { cn } from "@/lib/utils";
import { CLUBE_SEM_RESPOSTA, ESCOLHA_O_GRUPO, PerguntaClube, precisaDeGrupo, SEM_CASHBACK, useClubeDasCategorias } from "./clube-categoria";
import { botao, Campo, Entrada } from "./produto-ficha/estrutura";
import { TEXTOS, type TipoEscolha } from "./produto-ficha/escolha-nome";

/** `grupo`: grupo do Clube escolhido para a categoria. */
export type NovoNome = { nome: string; cnpj?: string; whatsapp?: string; empresa?: EmpresaPorCnpj; grupo?: string };
export type NovoNomeResult = { ok: true } | { ok: false; message: string };

const DO_NOME: Record<TipoEscolha, { campo: string; vazio: string; salvar: string; descricao: string }> = {
  categoria: { campo: "Nome da categoria", vazio: "Informe o nome da categoria.", salvar: "Salvar categoria", descricao: "A categoria fica salva nesta loja e passa a aparecer na lista." },
  marca: { campo: "Nome da marca", vazio: "Informe o nome da marca.", salvar: "Salvar marca", descricao: "A marca fica salva nesta loja e passa a aparecer na lista." },
  fornecedor: { campo: "Nome do fornecedor", vazio: "Informe o nome do fornecedor.", salvar: "Salvar fornecedor", descricao: "Só o nome é obrigatório. O resto você completa depois, em Fornecedores." },
};

/**
 * Cadastro rápido de categoria, marca ou fornecedor sem sair do produto. Só informa sucesso
 * depois que `onSubmit` confirma a gravação; a ficha por trás continua montada, então o
 * rascunho não se perde ao abrir ou cancelar.
 */
export function NovoNomeDialog({ tipo, open, initialName, storeId, opcoes, onOpenChange, onUsar, onSubmit, returnFocusTo }: {
  tipo: TipoEscolha; open: boolean; initialName: string; storeId: string; opcoes: readonly string[];
  onOpenChange: (open: boolean) => void;
  /** Escolher um nome que já existe no lugar de criar outro parecido. */
  onUsar: (nome: string) => void;
  onSubmit: (novo: NovoNome) => Promise<NovoNomeResult>;
  /** Sem `DialogTrigger` o Radix não sabe quem abriu a janela; o foco volta para este elemento. */
  returnFocusTo?: () => HTMLElement | null;
}) {
  const id = useId();
  const texto = DO_NOME[tipo];
  const [name, setName] = useState(initialName);
  const [comoDigitei, setComoDigitei] = useState(false);
  const [cnpj, setCnpj] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [empresa, setEmpresa] = useState<EmpresaPorCnpj | null>(null);
  const [recadoCnpj, setRecadoCnpj] = useState("");
  const [buscando, setBuscando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [grupo, setGrupo] = useState("");
  const { clube, esperar } = useClubeDasCategorias(storeId, open && tipo === "categoria");
  // Trava síncrona: dois cliques/Enter no mesmo tick não disparam duas gravações.
  const lockRef = useRef(false);
  const buscaRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    setName(initialName); setComoDigitei(false); setCnpj(""); setWhatsapp(""); setEmpresa(null); setRecadoCnpj(""); setError(null); setGrupo("");
    return () => { buscaRef.current += 1; setBuscando(false); };
  }, [open, initialName]);

  const digitado = name.trim();
  // Marca e fornecedor são nomes próprios: ficam como a pessoa escreveu.
  const padrao = tipo === "categoria" ? nomePadrao(digitado) : digitado;
  const final = comoDigitei ? digitado : padrao;
  const mostrarEscrita = padrao !== digitado && padronizarNomeCadastro(digitado, "rotulo") !== padrao;
  const parecidos = nomesParecidos(digitado, opcoes, 2);
  const erroNoClube = error === ESCOLHA_O_GRUPO || error === CLUBE_SEM_RESPOSTA;
  // Repetir um nome da lista é a mesma categoria, com a grafia que ela já tem.
  const naLoja = opcoes.find((o) => chaveNomeCadastro(o) === chaveNomeCadastro(final)) ?? final;

  const close = (next: boolean) => {
    if (!next && lockRef.current) return;
    onOpenChange(next);
  };

  const buscarEmpresa = async () => {
    const doc = digitosCadastro(cnpj);
    if (!isValidCnpj(doc)) { setRecadoCnpj(doc ? "Esse CNPJ não é válido. Confira os 14 números." : "Digite o CNPJ para buscar."); return; }
    const pedido = ++buscaRef.current;
    setBuscando(true); setRecadoCnpj("");
    try {
      const r = await buscarEmpresaPorCnpj(storeId, doc);
      if (pedido !== buscaRef.current) return;
      if (!r.ok) { setRecadoCnpj(r.message); return; }
      setEmpresa(r.empresa);
      if (!digitado) setName(r.empresa.nomeFantasia || r.empresa.razaoSocial);
      setRecadoCnpj(`Empresa encontrada: ${r.empresa.razaoSocial}.`);
      setError(null);
    } catch {
      if (pedido === buscaRef.current) setRecadoCnpj("A busca de empresa não respondeu. Salve só com o nome ou tente de novo.");
    } finally {
      if (pedido === buscaRef.current) setBuscando(false);
    }
  };

  const submit = async () => {
    if (lockRef.current) return;
    if (!final) { setError(texto.vazio); return; }
    lockRef.current = true;
    setPending(true);
    setError(null);
    try {
      // Quem salva antes de o Clube responder ainda recebe a pergunta.
      const noClube = clube === "carregando" ? await esperar() : clube;
      if (noClube === "falhou" && clube !== "falhou") { setError(CLUBE_SEM_RESPOSTA); return; }
      const pergunta = noClube !== "falhou" && precisaDeGrupo(noClube, naLoja);
      if (pergunta && !grupo) { setError(ESCOLHA_O_GRUPO); return; }
      // Mesma categoria com outra escrita (só nos produtos): a grafia nova herda o grupo da antiga.
      const herdado = noClube !== "falhou" && precisaDeGrupo(noClube, final) ? grupoDoNome(noClube, naLoja)?.code : undefined;
      const noGrupo = pergunta ? (grupo === SEM_CASHBACK ? undefined : grupo) : herdado;
      const result = await onSubmit({ nome: final, ...(noGrupo ? { grupo: noGrupo } : {}), ...(tipo === "fornecedor" ? { cnpj: cnpj.trim(), whatsapp: whatsapp.trim(), ...(empresa ? { empresa } : {}) } : {}) });
      if (result.ok) {
        lockRef.current = false;
        onOpenChange(false);
        return;
      }
      setError(result.message);
    } finally {
      lockRef.current = false;
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        className="sm:max-w-md"
        aria-describedby={`${id}-descricao`}
        showCloseButton={!pending}
        onEscapeKeyDown={(event) => { if (lockRef.current) event.preventDefault(); }}
        onInteractOutside={(event) => { if (lockRef.current) event.preventDefault(); }}
        onCloseAutoFocus={(event) => {
          const target = returnFocusTo?.();
          if (target?.isConnected) {
            event.preventDefault();
            target.focus();
          }
        }}
      >
        <form className="grid min-w-0 gap-4" onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); void submit(); }}>
          <DialogHeader>
            <DialogTitle className="font-display text-lg">{TEXTOS[tipo].novo}</DialogTitle>
            <DialogDescription id={`${id}-descricao`}>{texto.descricao} O produto em edição continua aberto.</DialogDescription>
          </DialogHeader>
          <Campo rotulo={texto.campo} htmlFor={`${id}-nome`}>
            <Entrada
              id={`${id}-nome`} autoFocus maxLength={120} value={name} disabled={pending} erro={error !== null && !erroNoClube} aria-describedby={error ? `${id}-erro` : undefined}
              onChange={(event) => { setName(event.target.value); if (error) setError(null); }}
            />
            {mostrarEscrita && (
              <p className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 text-[13px] leading-[18px] text-muted-foreground">
                <span className="min-w-0">Vai ficar <strong className="font-semibold text-foreground">{final}</strong></span>
                <button type="button" onClick={() => setComoDigitei((v) => !v)} className="min-h-6 font-medium text-foreground underline underline-offset-2">{comoDigitei ? "Usar a escrita padrão" : "Manter como digitei"}</button>
              </p>
            )}
            {parecidos.length > 0 && (
              <div role="status" className="mt-2 min-w-0 rounded-[10px] bg-warning/15 px-3 py-2.5 text-[13px] leading-[19px] text-foreground">
                <p>Já existe um nome parecido. Se for o mesmo, use o que já está na lista.</p>
                <div className="mt-2 flex min-w-0 flex-wrap gap-2">
                  {parecidos.map((nome) => <button key={nome} type="button" disabled={pending} onClick={() => { onUsar(nome); onOpenChange(false); }} className={cn(botao.escuro, "h-9 max-w-full px-3 text-[13px]")}><span className="truncate">Usar {nome}</span></button>)}
                </div>
              </div>
            )}
          </Campo>
          {clube && typeof clube === "object" && <PerguntaClube clube={clube} nome={naLoja} valor={grupo} desabilitado={pending} erro={error === ESCOLHA_O_GRUPO} onMudar={(g) => { setGrupo(g); setError(null); }} />}
          {clube === "falhou" && !error && <p role="status" className="min-w-0 text-[13px] leading-[18px] text-muted-foreground">{CLUBE_SEM_RESPOSTA}</p>}
          {tipo === "fornecedor" && (
            <>
              <Campo rotulo="CNPJ (opcional)" htmlFor={`${id}-cnpj`}>
                <div className="flex min-w-0 gap-2">
                  <Entrada
                    id={`${id}-cnpj`} value={cnpj} disabled={pending} inputMode="numeric" placeholder="00.000.000/0000-00" aria-describedby={`${id}-cnpj-recado`}
                    onChange={(event) => { buscaRef.current += 1; setBuscando(false); setEmpresa(null); setRecadoCnpj(""); setCnpj(mascararCnpj(event.target.value)); }}
                    onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void buscarEmpresa(); } }}
                  />
                  <button type="button" disabled={pending || buscando} onClick={() => void buscarEmpresa()} className={cn(botao.contorno, "h-[46px] shrink-0 gap-2 px-4")}>
                    {buscando && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />}{buscando ? "Buscando" : "Buscar"}
                  </button>
                </div>
                <p id={`${id}-cnpj-recado`} role="status" className="mt-1.5 min-w-0 break-words text-[13px] leading-[18px] text-muted-foreground empty:hidden">{recadoCnpj}</p>
              </Campo>
              <Campo rotulo="WhatsApp (opcional)" htmlFor={`${id}-whatsapp`}>
                <Entrada id={`${id}-whatsapp`} value={whatsapp} disabled={pending} inputMode="tel" placeholder="(00) 00000-0000" onChange={(event) => setWhatsapp(event.target.value)} />
              </Campo>
            </>
          )}
          {error && <p id={`${id}-erro`} role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter className="gap-2">
            <button type="button" disabled={pending} onClick={() => close(false)} className={cn(botao.leve, "h-11 px-4")}>Cancelar</button>
            <button type="submit" disabled={pending} aria-busy={pending || undefined} className={cn(botao.primario, "h-11 px-5")}>
              {pending && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />}
              {pending ? "Salvando…" : texto.salvar}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

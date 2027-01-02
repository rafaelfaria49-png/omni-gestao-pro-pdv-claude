"use client";

// ============================================================================
// Operações V3: novo atendimento falando ou digitando.
// ----------------------------------------------------------------------------
// Três passos: dizer, conferir e mandar a mensagem. Nada é salvo nem enviado sem o toque da
// pessoa. Quem grava são as mesmas ações do Orçamento e da Nova O.S.; digitar não usa IA.
// ============================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { ArrowLeft, Camera, Keyboard, Loader2, Mic, Square, X } from "lucide-react";
import { useMediaCapture } from "@/components/gestor-money/useMediaCapture";
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers";
import { getPermissionsFromSession } from "@/lib/auth/enterprise-permissions";
import { apoiarAtendimentoFaladoV3, lerAtendimentoFaladoV3, salvarAtendimentoFaladoV3 } from "@/lib/operacoes-v3/atendimento-falado-actions";
import { FRASE_MAX } from "@/lib/operacoes-v3/atendimento-falado/frase";
import { donoDoTelefone, oQueFalta, paraOrcamento, paraOS, rascunhoDaLeitura, type AtendimentoRascunho, type CampoAtendimento, type DestinoAtendimento } from "@/lib/operacoes-v3/atendimento-falado/rascunho";
import { TELEFONE_JA_USADO, type ApoioAtendimento, type LeituraAtendimento } from "@/lib/operacoes-v3/atendimento-falado/tipos";
import { validadeConfiguradaDiasV3 } from "@/lib/operacoes-v3/orcamento-model";
import { adicionarFotoEntradaV3 } from "@/lib/operacoes-v3/prova-entrada-actions";
import { useStoreSettings } from "@/lib/store-settings-provider";
import { cn } from "@/lib/utils";
import type { OrdemServico } from "@/types/os";
import { useFocoPresoV3 } from "../../hooks/use-foco-preso";
import { comprimirImagemV3 } from "../../lib/comprimir-imagem";
import { valorOuErroV3 } from "../../lib/resultado";
import { ButtonV3 } from "../UiV3";
import skin from "../../operacoes-v3-skin.module.css";
import styles from "./falado.module.css";
import { AtendimentoSalvo } from "./AtendimentoSalvo";
import { ConferirAtendimento } from "./ConferirAtendimento";
import { Erro, explicar, FOTOS_MAX, type AtendimentoGravado } from "./pecas";

interface Props {
  open: boolean;
  storeId: string | null;
  onClose: () => void;
  /** Gravou: a lista de O.S. precisa reler. */
  onSalvo: () => void;
  onAbrirOrcamento: (osId: string) => void;
  onAbrirOS: (osId: string) => void;
}

export function AtendimentoFaladoV3({ open, storeId, ...rest }: Props) {
  const [vez, setVez] = useState(0);
  if (!open || !storeId) return null;
  return <Atendimento key={vez} storeId={storeId} onOutro={() => setVez((v) => v + 1)} {...rest} />;
}

function Atendimento({ storeId, onClose, onSalvo, onAbrirOrcamento, onAbrirOS, onOutro }: Omit<Props, "open" | "storeId"> & { storeId: string; onOutro: () => void }) {
  const { data: session } = useSession();
  const { pdvParams } = useStoreSettings();
  const temVoz = useMemo(() => getPermissionsFromSession(session ?? null, storeId).modules?.ai === true, [session, storeId]);

  const [texto, setTexto] = useState("");
  const [lendo, setLendo] = useState<"audio" | "frase" | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [fotos, setFotos] = useState<string[]>([]);
  const [leitura, setLeitura] = useState<LeituraAtendimento | null>(null);
  const [rascunho, setRascunho] = useState<AtendimentoRascunho | null>(null);
  const [apoio, setApoio] = useState<ApoioAtendimento | null>(null);
  const [conferindo, setConferindo] = useState(false);
  const [aberto, setAberto] = useState<CampoAtendimento | "prazo" | "defeito" | null>(null);
  const [servicoAberto, setServicoAberto] = useState<string | null>(null);
  const [salvando, setSalvando] = useState<DestinoAtendimento | null>(null);
  const [gravado, setGravado] = useState<AtendimentoGravado | null>(null);
  const [querSair, setQuerSair] = useState(false);
  // Salva uma vez só, mesmo que a resposta se perca e a pessoa toque de novo. Mudou algo, é outro pedido.
  const tentativa = useRef({ conteudo: "", id: "", quando: new Date() });
  const trava = useRef(false);
  const dialogo = useRef<HTMLDivElement>(null);
  const campoTexto = useRef<HTMLTextAreaElement>(null);
  const escolherFoto = useRef<HTMLInputElement>(null);

  const ler = useCallback(
    async (frase: string, porVoz: boolean) => {
      setLendo("frase");
      setErro(null);
      try {
        const l = valorOuErroV3(await lerAtendimentoFaladoV3(storeId, frase, porVoz));
        const f = l.frase;
        if (!f.nome && !f.aparelho && !f.telefone && !f.servicos.length) {
          setErro("Não achei o atendimento nessa frase. Diga o nome, o aparelho e o serviço.");
          return;
        }
        const r = rascunhoDaLeitura(l);
        setLeitura(l);
        setApoio(l);
        setRascunho(r);
        setConferindo(true);
        setAberto(null);
      } catch (e) {
        setErro(explicar(e, "Não foi possível ler agora. Tente de novo."));
      } finally {
        setLendo(null);
      }
    },
    [storeId],
  );

  const ouvir = async (_tipo: string, arquivo: File) => {
    setLendo("audio");
    setErro(null);
    try {
      const res = await fetch("/api/ops/atendimento-falado/voz", { method: "POST", headers: { [ASSISTEC_LOJA_HEADER]: storeId, "content-type": arquivo.type }, body: arquivo });
      const corpo = (await res.json().catch(() => ({}))) as { texto?: string; error?: string };
      if (!res.ok || !corpo.texto) throw new Error(corpo.error || "Não consegui ouvir agora. Grave de novo ou digite.");
      // Fala em cima de um texto que já estava lá: completa, não apaga.
      const frase = [texto.trim(), corpo.texto].filter(Boolean).join(", ").slice(0, FRASE_MAX);
      setTexto(frase);
      await ler(frase, true);
    } catch (e) {
      setLendo(null);
      setErro(explicar(e, "Não consegui ouvir agora. Confira a internet, ou digite."));
    }
  };
  const captura = useMediaCapture(ouvir, (m) => setErro(`${m.split(". ")[0]!.replace(/\.$/, "")}. Tente de novo, ou digite.`));
  const gravando = captura.estado === "gravando";
  const segundos = useSegundos(gravando);

  const fecharDeVez = () => {
    captura.cancelar();
    onClose();
  };
  const pedirParaFechar = () => {
    if (salvando) return;
    if (!gravado && (texto.trim() || rascunho || fotos.length) && !querSair) setQuerSair(true);
    else fecharDeVez();
  };
  const teclado = useFocoPresoV3(dialogo, pedirParaFechar);

  const guardarFoto = async (arquivos: FileList | null) => {
    setErro(null);
    try {
      const novas = await Promise.all(Array.from(arquivos ?? []).slice(0, FOTOS_MAX - fotos.length).map((a) => comprimirImagemV3(a)));
      setFotos((f) => [...f, ...novas].slice(0, FOTOS_MAX));
    } catch (e) {
      setErro(explicar(e, "Não foi possível usar esta foto."));
    }
  };

  const salvar = async (destino: DestinoAtendimento) => {
    if (!rascunho || trava.current) return;
    const falta = oQueFalta(rascunho, destino);
    if (falta) {
      setErro(falta.mensagem);
      setAberto(falta.campo);
      setServicoAberto(falta.servicoId);
      return;
    }
    if (donoDoTelefone(rascunho, apoio?.clientes ?? [])) {
      setErro(TELEFONE_JA_USADO);
      setAberto("telefone");
      return;
    }
    trava.current = true;
    setSalvando(destino);
    setErro(null);
    try {
      const conteudo = JSON.stringify([destino, rascunho]);
      if (tentativa.current.conteudo !== conteudo) tentativa.current = { conteudo, id: crypto.randomUUID(), quando: new Date() };
      const os = await gravar(storeId, rascunho, destino, tentativa.current, validadeConfiguradaDiasV3(pdvParams.validadeOrcamentoDias));
      let fotosPerdidas = 0;
      for (const dataUrl of fotos) {
        try {
          await adicionarFotoEntradaV3(storeId, os.id, { categoria: "defeito", nome: "Atendimento", dataUrl });
        } catch {
          fotosPerdidas += 1;
        }
      }
      setGravado({ destino, os, rascunho, fotosPerdidas });
      onSalvo();
    } catch (e) {
      const aviso = explicar(e, "Não foi possível salvar agora. Confira a internet e tente de novo.");
      setErro(aviso);
      if (aviso === TELEFONE_JA_USADO) {
        // Cadastraram este telefone enquanto a pessoa conferia: mostra quem é.
        setAberto("telefone");
        const { nome, telefone } = rascunho;
        const res = await apoiarAtendimentoFaladoV3(storeId, { nome, telefone, marca: "", modelo: "", servico: "" }).catch(() => null);
        if (res?.ok) setApoio(res.valor);
      }
    } finally {
      trava.current = false;
      setSalvando(null);
    }
  };

  const titulo = gravado ? (gravado.destino === "os" ? "O.S. aberta" : "Orçamento salvo") : conferindo ? "Confira" : "Novo atendimento";
  const primeiro: DestinoAtendimento = leitura?.frase.tipo === "os" ? "os" : "orcamento";

  return (
    <div className="fixed inset-0 z-[60] flex items-stretch justify-center sm:items-center sm:p-6">
      <button type="button" aria-label="Fechar" tabIndex={-1} className="absolute inset-0 hidden bg-foreground/40 backdrop-blur-sm sm:block" onClick={pedirParaFechar} />
      <div
        ref={dialogo}
        role="dialog"
        aria-modal="true"
        aria-labelledby="falado-titulo"
        tabIndex={-1}
        onKeyDown={teclado}
        className={cn(skin.popIn, "relative flex h-dvh w-full min-w-0 flex-col overflow-hidden bg-[var(--ops-v3-surface)] text-[var(--ops-v3-body)] outline-none sm:h-auto sm:max-h-[92vh] sm:max-w-[520px] sm:rounded-2xl sm:border sm:border-[var(--ops-v3-line)] sm:shadow-2xl")}
      >
        <header className="flex flex-none items-center gap-1 border-b border-[var(--ops-v3-line)] px-2 py-1.5">
          {conferindo && !gravado ? (
            <BotaoRedondo rotulo="Voltar" onClick={() => setConferindo(false)} disabled={!!salvando}><ArrowLeft className="h-5 w-5" aria-hidden /></BotaoRedondo>
          ) : null}
          <h2 id="falado-titulo" className="min-w-0 flex-1 truncate px-2 text-[17px] font-bold tracking-tight text-[var(--ops-v3-ink)]">{titulo}</h2>
          <BotaoRedondo rotulo="Fechar" onClick={pedirParaFechar} disabled={!!salvando}><X className="h-5 w-5" aria-hidden /></BotaoRedondo>
        </header>

        {querSair && !gravado ? (
          <div role="alertdialog" aria-label="Sair sem salvar" className="flex flex-none flex-wrap items-center gap-2 border-b border-[var(--ops-v3-warning-bd)] bg-[var(--ops-v3-warning-bg)] px-4 py-2.5 text-sm text-[var(--ops-v3-warning-fg)]">
            <span className="min-w-0 flex-1 font-medium">Sair sem salvar este atendimento?</span>
            <ButtonV3 className="v3-mtap" onClick={() => setQuerSair(false)}>Continuar</ButtonV3>
            <ButtonV3 variant="danger" className="v3-mtap" onClick={fecharDeVez}>Sair</ButtonV3>
          </div>
        ) : null}

        {gravado ? (
          <AtendimentoSalvo storeId={storeId} gravado={gravado} onOutro={onOutro} onAbrirOrcamento={onAbrirOrcamento} onAbrirOS={onAbrirOS} onAtualizado={onSalvo} />
        ) : conferindo && rascunho ? (
          <ConferirAtendimento
            storeId={storeId}
            rascunho={rascunho}
            aoMudar={(f) => { setRascunho(f); setErro(null); }}
            avisos={leitura?.frase.avisos ?? []}
            outrosAparelhos={leitura?.frase.outrosAparelhos ?? []}
            apoio={apoio}
            aoAchar={setApoio}
            aberto={aberto}
            servicoAberto={servicoAberto}
            aoAbrir={(c, servicoId) => { setAberto(c); setServicoAberto(servicoId ?? null); setErro(null); }}
            fotos={fotos}
            aoPedirFoto={() => escolherFoto.current?.click()}
            aoTirarFoto={(i) => setFotos((f) => f.filter((_, x) => x !== i))}
            erro={erro}
            salvando={salvando}
            primeiro={primeiro}
            aoSalvar={salvar}
          />
        ) : (
          <>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-5">
              <div className="flex flex-col items-center gap-3 text-center">
                <p className="text-[15px] font-medium text-[var(--ops-v3-body)]">{temVoz ? "Fale ou escreva do seu jeito" : "Escreva do seu jeito"}</p>
                {temVoz ? (
                  <>
                    <button
                      type="button"
                      onClick={() => (gravando ? captura.concluirAudio() : void captura.iniciar("audio"))}
                      disabled={!!lendo || captura.estado === "permissao" || captura.estado === "finalizando"}
                      aria-pressed={gravando}
                      className={cn(
                        "relative my-2 flex h-28 w-28 items-center justify-center rounded-full shadow-lg transition-transform active:scale-95 disabled:opacity-60",
                        gravando ? cn(styles.ouvindo, "bg-[var(--ops-v3-danger)] text-[var(--ops-v3-surface)]") : "bg-[var(--ops-v3-action)] text-[var(--ops-v3-action-fg)]",
                      )}
                    >
                      {lendo ? <Loader2 className="h-11 w-11 animate-spin" aria-hidden /> : gravando ? <Square className="h-10 w-10 fill-current" aria-hidden /> : <Mic className="h-12 w-12" aria-hidden />}
                      <span className="sr-only">{gravando ? "Terminar de falar" : "Tocar para falar"}</span>
                    </button>
                    <p role="status" className="min-h-5 text-sm text-[var(--ops-v3-muted)] tabular-nums">
                      {lendo === "audio" ? "Entendendo o que você disse…" : lendo ? "Preenchendo…" : gravando ? `Ouvindo ${segundos}. Toque para terminar.` : captura.estado === "permissao" ? "Libere o microfone." : "Toque para falar"}
                    </p>
                  </>
                ) : null}
              </div>

              <div className="flex min-w-0 flex-col gap-2">
                <label htmlFor="falado-texto" className="sr-only">O que o cliente precisa</label>
                <textarea
                  id="falado-texto"
                  ref={campoTexto}
                  value={texto}
                  onChange={(e) => setTexto(e.target.value)}
                  maxLength={FRASE_MAX}
                  rows={4}
                  disabled={!!lendo}
                  placeholder="Ex.: Orçamento para o João, 99111-0001, iPhone 11, trocar a tela, 350, fica pronto amanhã"
                  className="min-h-[116px] w-full min-w-0 resize-none rounded-xl border border-[var(--ops-v3-input)] bg-[var(--ops-v3-soft)] px-3.5 py-3 text-base leading-relaxed text-[var(--ops-v3-ink)] placeholder:text-[var(--ops-v3-subtle)]"
                />
                <p className="text-[13px] leading-snug text-[var(--ops-v3-muted)]">Nome, telefone, aparelho, serviço, valor e prazo. O que faltar, você completa depois.</p>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <ButtonV3 className="h-12 min-w-0 text-[15px]" disabled={!!lendo || fotos.length >= FOTOS_MAX} onClick={() => escolherFoto.current?.click()}>
                  <Camera className="h-[18px] w-[18px]" aria-hidden />Foto{fotos.length ? ` (${fotos.length})` : ""}
                </ButtonV3>
                <ButtonV3 className="h-12 min-w-0 text-[15px]" disabled={!!lendo} onClick={() => campoTexto.current?.focus()}>
                  <Keyboard className="h-[18px] w-[18px]" aria-hidden />Digitar
                </ButtonV3>
              </div>
              {erro ? <Erro texto={erro} /> : null}
            </div>
            <footer className={cn(styles.rodape, "flex-none border-t border-[var(--ops-v3-line)] px-4 pt-3")}>
              <ButtonV3 variant="primary" className="h-12 w-full text-base" disabled={!texto.trim() || !!lendo || gravando} onClick={() => void ler(texto, false)}>
                {lendo === "frase" ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : null}Continuar
              </ButtonV3>
            </footer>
          </>
        )}
        <input
          ref={escolherFoto}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          aria-hidden
          tabIndex={-1}
          onChange={(e) => {
            void guardarFoto(e.target.files);
            e.target.value = "";
          }}
        />
      </div>
    </div>
  );
}

async function gravar(storeId: string, r: AtendimentoRascunho, destino: DestinoAtendimento, vez: { id: string; quando: Date }, validadeDias: number): Promise<OrdemServico> {
  const o = destino === "orcamento" ? paraOrcamento(r, undefined, validadeDias) : paraOS(r, vez.quando);
  if (!o.ok) throw new Error(o.mensagem);
  return valorOuErroV3(await salvarAtendimentoFaladoV3(storeId, "input" in o ? { destino: "orcamento", input: o.input } : { destino: "os", draft: o.draft }, vez.id)).os;
}

function useSegundos(ligado: boolean): string {
  const [s, setS] = useState(0);
  useEffect(() => {
    if (!ligado) return;
    const inicio = Date.now();
    const t = window.setInterval(() => setS(Math.floor((Date.now() - inicio) / 1000)), 250);
    return () => {
      window.clearInterval(t);
      setS(0);
    };
  }, [ligado]);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function BotaoRedondo({ rotulo, children, ...rest }: { rotulo: string; children: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" aria-label={rotulo} className="flex h-11 w-11 flex-none items-center justify-center rounded-full text-[var(--ops-v3-muted)] hover:bg-[var(--ops-v3-muted-bg)] hover:text-[var(--ops-v3-ink)] disabled:opacity-50" {...rest}>
      {children}
    </button>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileText, Plus, Search } from "lucide-react";
import type { OrdemServico } from "@/types/os";
import { useLojaAtiva } from "@/lib/loja-ativa";
import { mensagemErroCadastro } from "@/lib/cadastros/nome-cadastro";
import { mudarStatusOSV3ComResultado } from "@/lib/operacoes-v3/acoes-resultado-actions";
import { centralCorrecaoLigadaV3 } from "@/lib/operacoes-v3/correcao-pos-finalizacao-actions";
import type { DocumentoTipoV3 } from "@/lib/operacoes-v3/documentos";
import { pendenciasDaOSV3, type AbaOSV3, type PendenciaOSV3 } from "@/lib/operacoes-v3/os-abas-model";
import { aPrazoVisivelV3, lerPagamentoV3 } from "@/lib/operacoes-v3/payment-model";
import type { EmpresaPrintInputV3 } from "@/lib/operacoes-v3/print-model";
import type { OperacaoStatusV3 } from "@/lib/operacoes-v3/status-machine";
import { lerRecepcaoV3 } from "@/lib/operacoes-v3/workspace-model";
import { CancelarOSDialogV3 } from "../components/CancelarOSDialogV3";
import { CentralCorrecaoOSDialog } from "../components/CentralCorrecaoOSDialog";
import { CorrigirDatasModalV3 } from "../components/CorrigirDatasV3";
import { EdicaoCompletaOSDialog } from "../components/EdicaoCompletaOSDialog";
import { EmptyStateV3 } from "../components/EmptyStateV3";
import { OSCardV3 } from "../components/OSCardV3";
import { LoadingBlockV3, NoStoreBlockV3 } from "../components/ScreenStateV3";
import { SectionShellV3 } from "../components/SectionShellV3";
import { ButtonV3 } from "../components/UiV3";
import { AbasOS, PainelOS } from "../components/os/AbasOS";
import { CabecalhoOS, nomeDoAparelho } from "../components/os/CabecalhoOS";
import { ConsertoOS } from "../components/os/ConsertoOS";
import { EntradaOS, type EntradaRef } from "../components/os/EntradaOS";
import { EntregaOS } from "../components/os/EntregaOS";
import { HistoricoOS } from "../components/os/HistoricoOS";
import { RecebimentoOS } from "../components/os/RecebimentoOS";
import { ResumoOS } from "../components/os/ResumoOS";
import { ValoresOS } from "../components/os/ValoresOS";
import { PrintPreviewV3 } from "../components/print/PrintPreviewV3";
import { useOperacoesV3 } from "../context/OperacoesV3Context";
import { SCREEN_COPY } from "../data/screen-copy";
import { useGarantiaV3 } from "../hooks/use-garantia-v3";
import { useOrdemV3 } from "../hooks/use-ordem-v3";
import { useWorkspaceV3 } from "../hooks/use-workspace-v3";
import { matchOrdem } from "../lib/os-derive";

// ---------------------------------------------------------------------------

function Picker() {
  const { ordens, loading, primeiraCarga, openOS, navigate, abrirNovaOS } = useOperacoesV3();
  const [q, setQ] = useState("");
  const lista = useMemo(() => ordens.filter((o) => matchOrdem(o, q)).slice(0, 24), [ordens, q]);

  return (
    <SectionShellV3
      kicker="Prontuário · uma OS por vez"
      titulo={SCREEN_COPY.workspace.titulo}
      subtitulo={SCREEN_COPY.workspace.subtitulo}
      actions={
        <>
          <ButtonV3 variant="outline" onClick={() => navigate("fila")}>
            Ver fila completa
          </ButtonV3>
          <ButtonV3 variant="primary" onClick={abrirNovaOS}>
            <Plus className="h-4 w-4" aria-hidden />
            Nova OS
          </ButtonV3>
        </>
      }
    >
      <div className="mb-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ops-v3-subtle)]" aria-hidden />
          <input
            className="v3-mtap w-full rounded-lg border border-[var(--ops-v3-input)] bg-[var(--ops-v3-surface)] px-3 py-2 pl-9 text-sm text-[var(--ops-v3-body)] placeholder:text-[var(--ops-v3-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ops-v3-primary)]/20"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Selecione uma OS para abrir o prontuário…"
            aria-label="Buscar ordem de serviço"
          />
        </div>
      </div>
      {primeiraCarga && loading ? (
        <LoadingBlockV3 />
      ) : lista.length === 0 ? (
        <EmptyStateV3
          icon={<FileText className="h-8 w-8" />}
          titulo="Selecione uma ordem de serviço"
          descricao="Escolha uma OS na fila ou busque acima para abrir o prontuário completo do equipamento."
        />
      ) : (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {lista.map((os) => (
            <OSCardV3 key={os.id} os={os} onOpen={openOS} />
          ))}
        </div>
      )}
    </SectionShellV3>
  );
}

// ---------------------------------------------------------------------------

type JanelaOS = "editar" | "itens" | "corrigir" | "datas" | "cancelar";

function Workspace({ os, reloadOrdem, atualizando }: { os: OrdemServico; reloadOrdem: () => void; atualizando: boolean }) {
  const { navigate, openOS, storeId, ordens, reload: reloadLista, mudarStatus, notificar, podeVerCustos, osAbaInicial, consumirOsAbaInicial } = useOperacoesV3();
  const { empresaDocumentos } = useLojaAtiva();
  const [aba, setAba] = useState<AbaOSV3>(() => osAbaInicial ?? "resumo");
  const [janela, setJanela] = useState<JanelaOS | null>(null);
  const [cancelando, setCancelando] = useState(false);
  const [erroCancelar, setErroCancelar] = useState<string | null>(null);
  const [printTipo, setPrintTipo] = useState<DocumentoTipoV3 | null>(null);
  const entradaRef = useRef<EntradaRef>(null);

  useEffect(() => {
    if (osAbaInicial) consumirOsAbaInicial();
  }, [osAbaInicial, consumirOsAbaInicial]);

  // A Central de Correção só aparece quando está ligada no servidor; sem isso, itens se corrigem na edição.
  const [centralLigada, setCentralLigada] = useState(false);
  useEffect(() => {
    let vivo = true;
    centralCorrecaoLigadaV3().then((v) => vivo && setCentralLigada(v), () => undefined);
    return () => {
      vivo = false;
    };
  }, []);
  const abrirCentral = centralLigada ? () => setJanela("corrigir") : undefined;

  const pagamento = lerPagamentoV3(os);
  // Só conta como combinado quando cobre TODO o saldo — a mesma régua que libera a entrega no servidor.
  const aPrazo = (aPrazoVisivelV3(os, pagamento.saldo)?.valor ?? 0) >= pagamento.saldo - 0.009 && pagamento.saldo > 0;
  const pendencias = pendenciasDaOSV3(os, aPrazo ? 0 : pagamento.saldo);
  const recebidoPor = lerRecepcaoV3(os).recebidoPor;

  // Dados da empresa para o cabeçalho do documento (unidade ativa, com fallback honesto no helper).
  const empresaPrint = useMemo<EmpresaPrintInputV3>(
    () => ({
      nomeFantasia: empresaDocumentos.nomeFantasia,
      razaoSocial: empresaDocumentos.razaoSocial,
      cnpj: empresaDocumentos.cnpj,
      endereco: empresaDocumentos.endereco,
      contato: empresaDocumentos.contato,
      logoUrl: empresaDocumentos.identidadeVisual?.logoUrl,
      responsavel: recebidoPor,
    }),
    [empresaDocumentos, recebidoPor],
  );

  const refresh = useCallback(() => {
    reloadOrdem();
    reloadLista();
  }, [reloadOrdem, reloadLista]);

  const wsActions = useWorkspaceV3(storeId, os.id, refresh);
  const garantiaActions = useGarantiaV3(storeId, os.id, refresh);

  // Toda mudança de status passa pela máquina única (via contexto).
  const onMudarStatus = useCallback(
    async (to: OperacaoStatusV3): Promise<boolean> => {
      const ok = await mudarStatus(os.id, to);
      if (ok) reloadOrdem();
      return ok;
    },
    [mudarStatus, os.id, reloadOrdem],
  );

  // Cancelar exige motivo (GOAL OPS-V3-CANCELAR-OS-CONTRATO-SEGURO-019): por isso não passa
  // pelo `mudarStatus` do contexto, que é compartilhado com a Bancada e a Fila.
  const onCancelar = async (motivo: string) => {
    if (!storeId) {
      setErroCancelar("Selecione uma unidade ativa para cancelar.");
      return;
    }
    setCancelando(true);
    setErroCancelar(null);
    try {
      const r = await mudarStatusOSV3ComResultado(storeId, os.id, "cancelada", { motivo });
      if (!r.ok) throw new Error(r.mensagem);
      setJanela(null);
      refresh();
      notificar("O.S. cancelada.");
    } catch (e) {
      setErroCancelar(mensagemErroCadastro(e, "Não foi possível cancelar a O.S. Tente de novo."));
    } finally {
      setCancelando(false);
    }
  };

  const receber = () => setAba("recebimento");
  const abrirPdvCompleto = () => navigate("pdv-servico", os.id);
  const resolver = (p: PendenciaOSV3) => {
    if (p.id === "receber") return receber();
    // A foto abre a câmera no mesmo clique; os painéis ficam montados mesmo escondidos.
    if (p.id === "foto") entradaRef.current?.tirarFoto();
    if (p.id === "assinatura") entradaRef.current?.assinar();
    setAba(p.aba);
  };

  return (
    <div className="min-w-0 pb-24 sm:pb-2">
      <CabecalhoOS
        os={os}
        aba={aba}
        pagamento={pagamento}
        aPrazo={aPrazo}
        atualizando={atualizando}
        acoes={{
          onVoltar: () => navigate("fila"),
          onAtualizar: refresh,
          onReceber: receber,
          onEntregar: () => setAba("entrega"),
          onMudarStatus,
          onImprimir: setPrintTipo,
          onEditar: () => setJanela("editar"),
          onCorrigir: abrirCentral,
          onCorrigirDatas: () => setJanela("datas"),
          onCancelar: () => {
            setErroCancelar(null);
            setJanela("cancelar");
          },
        }}
      />
      <AbasOS aba={aba} onAba={setAba} pendencias={pendencias} />

      <PainelOS id="resumo" aba={aba}>
        <ResumoOS os={os} ordens={ordens} pendencias={pendencias.filter((p) => p.id !== "receber")} onPendencia={resolver} onAba={setAba} />
      </PainelOS>
      <PainelOS id="entrada" aba={aba}>
        <EntradaOS
          ref={entradaRef}
          os={os}
          storeId={storeId}
          onChanged={refresh}
          notificar={notificar}
          salvarLista={wsActions.salvarEntrada}
          salvandoLista={wsActions.pending === "entrada"}
          erroLista={wsActions.error}
        />
      </PainelOS>
      <PainelOS id="conserto" aba={aba}>
        <ConsertoOS
          os={os}
          storeId={storeId}
          ordens={ordens}
          onChanged={refresh}
          notificar={notificar}
          salvarDiagnostico={wsActions.salvarDiagnostico}
          salvandoDiagnostico={wsActions.pending === "diagnostico"}
          erroDiagnostico={wsActions.error}
          onVerValores={() => setAba("valores")}
          onCorrigirDatas={() => setJanela("datas")}
        />
      </PainelOS>
      <PainelOS id="valores" aba={aba}>
        <ValoresOS
          os={os}
          storeId={storeId}
          empresa={empresaPrint}
          podeVerCustos={podeVerCustos}
          onChanged={refresh}
          notificar={notificar}
          onReceber={receber}
          onEntregar={() => setAba("entrega")}
          onCorrigir={() => setJanela("itens")}
          onCorrigirDatas={() => setJanela("datas")}
        />
      </PainelOS>
      <PainelOS id="recebimento" aba={aba}>
        <RecebimentoOS
          os={os}
          storeId={storeId}
          onChanged={refresh}
          notificar={notificar}
          onIrParaEntrega={() => setAba("entrega")}
          onAbrirPdvCompleto={abrirPdvCompleto}
          onCorrigir={abrirCentral}
          onAvancarRecebida={() => onMudarStatus("recebida")}
        />
      </PainelOS>
      <PainelOS id="entrega" aba={aba}>
        <EntregaOS
          os={os}
          storeId={storeId}
          ordens={ordens}
          aPrazo={aPrazo}
          onChanged={refresh}
          notificar={notificar}
          onReceber={receber}
          onVerValores={() => setAba("valores")}
          onImprimirEntrega={() => setPrintTipo("termo_entrega")}
          onImprimirGarantia={() => setPrintTipo("termo_garantia")}
          onAbrirRetornos={() => navigate("retornos")}
          onCorrigirDatas={() => setJanela("datas")}
          salvarGarantia={garantiaActions.salvarGarantia}
          salvandoGarantia={garantiaActions.pending}
          erroGarantia={garantiaActions.error}
        />
      </PainelOS>
      <PainelOS id="historico" aba={aba}>
        <HistoricoOS os={os} ordens={ordens} onAbrirOS={openOS} onVerCliente={() => navigate("historico")} />
      </PainelOS>

      {(janela === "editar" || janela === "itens") && storeId ? (
        <EdicaoCompletaOSDialog
          key={`${storeId}:${os.id}`}
          open
          storeId={storeId}
          osId={os.id}
          onClose={() => setJanela(null)}
          onSaved={refresh}
          onOpenCorrigirDatas={() => setJanela("datas")}
          onOpenCentralCorrecao={abrirCentral}
          secaoInicial={janela === "itens" ? "itens" : "cliente"}
        />
      ) : null}
      {janela === "corrigir" && storeId ? (
        <CentralCorrecaoOSDialog
          open
          storeId={storeId}
          osId={os.id}
          deviceLabel={nomeDoAparelho(os)}
          onClose={() => setJanela(null)}
          onSaved={() => {
            refresh();
            notificar("Correção salva.");
          }}
        />
      ) : null}
      <CorrigirDatasModalV3
        open={janela === "datas"}
        os={os}
        storeId={storeId}
        onClose={() => setJanela(null)}
        onSalvo={() => {
          setJanela(null);
          refresh();
          notificar("Datas corrigidas.");
        }}
      />
      <CancelarOSDialogV3
        open={janela === "cancelar"}
        codigo={os.codigo}
        cancelando={cancelando}
        erro={erroCancelar}
        onOpenChange={(aberta) => (aberta ? undefined : setJanela(null))}
        onConfirmar={(motivo) => void onCancelar(motivo)}
      />
      <PrintPreviewV3 tipo={printTipo} os={os} empresa={empresaPrint} onClose={() => setPrintTipo(null)} onPrinted={(t) => garantiaActions.registrarImpressao(t)} podeVerCustos={podeVerCustos} />
    </div>
  );
}

// ---------------------------------------------------------------------------

export function OSWorkspaceV3() {
  const { storeId, selectedOsId, navigate } = useOperacoesV3();
  const { ordem, loading, error, reload } = useOrdemV3(storeId, selectedOsId);

  if (!storeId) {
    return (
      <SectionShellV3 titulo={SCREEN_COPY.workspace.titulo} subtitulo={SCREEN_COPY.workspace.subtitulo}>
        <NoStoreBlockV3 />
      </SectionShellV3>
    );
  }
  if (!selectedOsId) return <Picker />;
  if (loading && !ordem) {
    return (
      <SectionShellV3 titulo={SCREEN_COPY.workspace.titulo} subtitulo={SCREEN_COPY.workspace.subtitulo}>
        <LoadingBlockV3 label="Carregando OS…" />
      </SectionShellV3>
    );
  }
  if (!ordem) {
    return (
      <SectionShellV3 titulo={SCREEN_COPY.workspace.titulo} subtitulo={SCREEN_COPY.workspace.subtitulo}>
        <EmptyStateV3
          icon={<FileText className="h-8 w-8" />}
          titulo="OS não encontrada"
          descricao={error ?? "A ordem selecionada não existe nesta unidade ou foi removida."}
          acao={<ButtonV3 variant="outline" onClick={() => navigate("fila")}>Voltar à fila</ButtonV3>}
        />
      </SectionShellV3>
    );
  }
  return <Workspace key={`${storeId}:${ordem.id}`} os={ordem} reloadOrdem={reload} atualizando={loading} />;
}

"use client";

// ============================================================================
// Operações V3 — aba "Entrega e garantia"
// ----------------------------------------------------------------------------
// Registrar a entrega (com a data em que ela aconteceu de verdade), a garantia e
// os retornos. Não recebe dinheiro: receber é no PDV de Serviço.
// ============================================================================

import { useRef, useState } from "react";
import { Circle, CircleCheck, Loader2, PackageCheck, Pencil, PenLine, Printer, RotateCcw } from "lucide-react";
import { OsLoyaltyDeliveryLive } from "@/components/fidelizacao/os/OsLoyaltyLiveMount";
import type { OrdemServico } from "@/types/os";
import {
  campoAgoraV3,
  dataRetroativaV3,
  formatarDataOperacionalV3,
  hojeNaLojaV3,
  lerDataOperacionalV3,
  lerDatasOSV3,
  montarDataOperacionalV3,
  validarDataEntregaV3,
  type CampoDataOperacionalV3,
} from "@/lib/operacoes-v3/datas-operacionais-model";
import type { SalvarGarantiaInputV3 } from "@/lib/operacoes-v3/garantia-actions";
import { condicaoUnicaGarantiaV3 } from "@/lib/operacoes-v3/garantia-servicos-model";
import { dataCurtaV3 } from "@/lib/operacoes-v3/os-abas-model";
import type { EntregaSemCobrancaCategoriaV3 } from "@/lib/operacoes-v3/delivery-financial-guard";
import { orcamentoRealV3 } from "@/lib/operacoes-v3/orcamento-model";
import { lerPagamentoV3 } from "@/lib/operacoes-v3/payment-model";
import { GARANTIA_SITUACAO_META_V3, lerEntregaV3, lerGarantiaV3, lerRetornosV3, lerVinculoRetornoV3, motivoBloqueioGarantiaRetornoV3, retornosDoClienteV3 } from "@/lib/operacoes-v3/pos-venda-model";
import { statusV3FromOS } from "@/lib/operacoes-v3/status-machine";
import { identidadeAtualV4 } from "@/lib/operacoes-v4/identidade-aparelho";
import { usePosVendaV3 } from "../../hooks/use-pos-venda-v3";
import { formatBRL } from "../../lib/format";
import { DataOperacionalCampoV3 } from "../DataOperacionalCampoV3";
import { CoberturasGarantiaResumoV3, GarantiaEditorV3 } from "../GarantiaEditorV3";
import { SignaturePadV3 } from "../SignaturePadV3";
import { ButtonV3 } from "../UiV3";
import { botaoCls, Campo, campoCls, Cartao, clienteIdDaOS, Colunas, Dado, Erro, linkCls, Vazio } from "./partes";

export interface EntregaOSProps {
  os: OrdemServico;
  storeId: string | null;
  ordens: OrdemServico[];
  /** O que falta já foi combinado para pagar depois. */
  aPrazo: boolean;
  onChanged: () => void;
  notificar: (msg: string) => void;
  onReceber: () => void;
  onVerValores: () => void;
  onImprimirEntrega: () => void;
  onImprimirGarantia: () => void;
  onAbrirRetornos: () => void;
  /** Abre "Corrigir datas" (correção auditada; nunca refaz a entrega). */
  onCorrigirDatas: () => void;
  salvarGarantia: (input: SalvarGarantiaInputV3) => Promise<boolean>;
  salvandoGarantia: boolean;
  erroGarantia: string | null;
}

export function EntregaOS(props: EntregaOSProps) {
  const { os, storeId, onChanged, notificar } = props;
  const acoes = usePosVendaV3(storeId, os.id, onChanged);
  const pagamento = lerPagamentoV3(os);
  const { marca, modelo } = identidadeAtualV4(os);
  return (
    <Colunas
      principal={
        <>
          <Entrega {...props} acoes={acoes} />
          {/* Clube: só aparece na loja que usa. */}
          <OsLoyaltyDeliveryLive
            storeId={storeId}
            osId={os.id}
            clienteId={clienteIdDaOS(os)}
            memberName={os.cliente?.nome ?? "Cliente"}
            osTotalCentavos={Math.round(pagamento.total * 100)}
            paidCentavos={Math.round(pagamento.recebido * 100)}
            paidLabel={pagamento.ultimaForma ?? "Pago"}
            remainingCentavos={Math.round(pagamento.saldo * 100)}
            device={[marca, modelo].filter(Boolean).join(" ") || undefined}
            serviceDescription={os.equipamento?.defeitoRelatado ?? null}
            onFeedback={notificar}
          />
          <Retornos {...props} acoes={acoes} />
        </>
      }
      lado={<Garantia {...props} />}
    />
  );
}

type ComAcoes = EntregaOSProps & { acoes: ReturnType<typeof usePosVendaV3> };

/** Um retorno, uma cortesia ou um orçamento recusado: a entrega sai sem cobrar, com o motivo escrito. */
function situacaoSemCobranca(os: OrdemServico, ordens: OrdemServico[]) {
  const pagamento = lerPagamentoV3(os);
  const recusado = orcamentoRealV3(os)?.status === "recusado";
  const retorno = lerVinculoRetornoV3(os);
  const semCobrar = pagamento.recebido <= 0 && !pagamento.tituloLocalKey && (recusado || pagamento.status === "sem_cobranca");
  const origem = retorno ? ordens.find((o) => o.id === retorno.osOrigemId) ?? null : null;
  return { semCobrar, recusado, retorno, origem };
}

function Entrega({ os, ordens, aPrazo, notificar, onReceber, onVerValores, onImprimirEntrega, onAbrirRetornos, onCorrigirDatas, acoes }: ComAcoes) {
  const status = statusV3FromOS(os);
  const entrega = lerEntregaV3(os);
  const pagamento = lerPagamentoV3(os);
  const datasOS = lerDatasOSV3(os);
  const { semCobrar, recusado, retorno, origem } = situacaoSemCobranca(os, ordens);
  // Com o orçamento recusado não houve conserto: o aparelho volta sem passar por "Pronta".
  const pronta = status === "pronta" || status === "recebida" || (semCobrar && recusado);
  const [categoria, setCategoria] = useState<EntregaSemCobrancaCategoriaV3 | "">("");
  const categoriaFinal = recusado ? "sem_valor" : categoria || (retorno ? "garantia" : "");
  const [motivo, setMotivo] = useState("");
  const motivoFinal = motivo.trim() || (recusado ? "O cliente recusou o orçamento." : "");
  // O parecer fica na O.S. de origem; quando ela não está na lista, quem confere é o servidor.
  const faltaParecer = semCobrar && categoriaFinal && retorno?.retornoId && origem ? motivoBloqueioGarantiaRetornoV3(origem, retorno.retornoId, categoriaFinal) : null;
  const podeEntregar = pronta && (!semCobrar || (!!categoriaFinal && !!motivoFinal && !faltaParecer));

  const [quem, setQuem] = useState("");
  const [observacao, setObservacao] = useState("");
  const [assinatura, setAssinatura] = useState<string | null>(null);
  const [assinando, setAssinando] = useState(false);
  // Dia em que o aparelho saiu de verdade (fuso da loja): nasce "hoje, agora" e pode ser anterior.
  const [data, setData] = useState<CampoDataOperacionalV3>(() => campoAgoraV3());
  const [erroData, setErroData] = useState<string | null>(null);
  const dataRef = useRef<HTMLInputElement>(null);
  const montada = montarDataOperacionalV3(data);
  const dataLida = montada.ok ? lerDataOperacionalV3(montada.valor.iso, montada.valor.meta) : null;

  const entregar = async () => {
    // Mesma regra do servidor antes de enviar (nunca futura, nunca antes da entrada).
    const erro = !montada.ok ? montada.mensagem : validarDataEntregaV3({ entrega: dataLida, entrada: datasOS.entrada })[0]?.mensagem ?? null;
    if (erro) {
      setErroData(erro);
      window.requestAnimationFrame(() => dataRef.current?.focus());
      return;
    }
    // "Hoje, agora" sem ninguém mexer = horário exato do servidor.
    const informada = !(data.horaAutomatica && data.dia === hojeNaLojaV3());
    const ok = await acoes.entregar({
      recebidoPor: quem.trim() || undefined,
      observacao: observacao.trim() || undefined,
      assinaturaRetirada: assinatura ?? undefined,
      ...(informada && montada.ok ? { dataEntrega: montada.valor } : {}),
      ...(semCobrar && categoriaFinal ? { semCobranca: { categoria: categoriaFinal, motivo: motivoFinal } } : {}),
    });
    if (ok) {
      setQuem("");
      setObservacao("");
      setAssinatura(null);
      setData(campoAgoraV3());
      notificar(semCobrar ? "Entrega registrada sem cobrar." : "Entrega registrada.");
    }
  };
  const assinarDepois = async (dataUrl: string) => {
    if (await acoes.salvarAssinaturaRetirada(dataUrl, entrega.recebidoPor)) {
      setAssinando(false);
      notificar("Assinatura guardada.");
    }
  };

  if (entrega.entregue) {
    const dispensa = (os as { entregaSemCobrancaV3?: { motivo?: string; snapshotFinanceiro?: unknown } }).entregaSemCobrancaV3;
    const dispensaUsada = dispensa?.snapshotFinanceiro ? dispensa.motivo : null;
    const registradaDepois = datasOS.entregaRegistradaEm && datasOS.entrega && dataRetroativaV3(datasOS.entrega, new Date(datasOS.entregaRegistradaEm));
    return (
      <Cartao titulo="Entrega">
        <p className="flex items-center gap-2.5 rounded-[10px] bg-[var(--ops-v3-success-bg)] px-3.5 py-3 text-sm font-medium text-[var(--ops-v3-success-fg)]">
          <CircleCheck className="h-[18px] w-[18px] shrink-0" aria-hidden />
          Entregue em {formatarDataOperacionalV3(datasOS.entrega) || dataCurtaV3(entrega.entregueEm)}
        </p>
        {registradaDepois ? <p className="text-[13px] text-[var(--ops-v3-muted)]">Registrado no sistema em {dataCurtaV3(datasOS.entregaRegistradaEm)}.</p> : null}
        <dl className="grid grid-cols-2 gap-x-5 gap-y-3.5 @xl:grid-cols-3">
          <Dado rotulo="Quem veio buscar">{entrega.recebidoPor}</Dado>
          <Dado rotulo="Quem entregou">{entrega.entreguePor}</Dado>
          {entrega.observacao ? <Dado rotulo="Observação">{entrega.observacao}</Dado> : null}
          {dispensaUsada ? <Dado rotulo="Entregue sem cobrar">{dispensaUsada}</Dado> : null}
        </dl>
        {entrega.assinaturaRetiradaDataUrl ? <Assinatura dataUrl={entrega.assinaturaRetiradaDataUrl} /> : assinando ? <SignaturePadV3 onSave={assinarDepois} salvando={acoes.pending === "assinatura"} label="Salvar assinatura" height={120} /> : null}
        <div className="flex flex-wrap gap-2.5">
          {entrega.assinaturaRetiradaDataUrl || assinando ? null : (
            <ButtonV3 variant="outline" className={botaoCls} onClick={() => setAssinando(true)}>
              <PenLine className="h-4 w-4" aria-hidden /> Pegar assinatura
            </ButtonV3>
          )}
          <ButtonV3 variant="outline" className={botaoCls} onClick={onImprimirEntrega}>
            <Printer className="h-4 w-4" aria-hidden /> Imprimir termo de entrega
          </ButtonV3>
          <ButtonV3 variant="ghost" className={botaoCls} onClick={onCorrigirDatas}>
            Corrigir datas
          </ButtonV3>
        </div>
        <Avisos acoes={acoes} />
      </Cartao>
    );
  }
  if (status === "cancelada") {
    return (
      <Cartao titulo="Entrega">
        <Vazio>Esta O.S. foi cancelada. Não há entrega para registrar.</Vazio>
      </Cartao>
    );
  }

  const falta = [
    ...(pronta ? [] : ["Marcar como pronta"]),
    ...(!semCobrar && pagamento.status !== "sem_cobranca" && pagamento.saldo > 0 && !aPrazo ? [`Receber ${formatBRL(pagamento.saldo)} ou combinar para pagar depois`] : []),
  ];
  return (
    <Cartao titulo="Entrega">
      {falta.length > 0 ? (
        <div className="rounded-[10px] bg-[var(--ops-v3-warning-bg)] px-4 py-3.5 text-sm">
          <p className="font-semibold text-[var(--ops-v3-warning-fg)]">Para entregar, ainda falta</p>
          <ul className="mt-2 flex flex-col gap-2">
            {falta.map((f) => (
              <li key={f} className="flex items-start gap-2.5 text-[var(--ops-v3-ink)]">
                <Circle className="mt-0.5 h-[18px] w-[18px] shrink-0 text-[var(--ops-v3-warning-fg)]" aria-hidden /> {f}
              </li>
            ))}
          </ul>
          {pronta && !semCobrar ? (
            <ButtonV3 variant="outline" className={`${botaoCls} mt-3`} onClick={onReceber}>
              Receber agora
            </ButtonV3>
          ) : null}
        </div>
      ) : null}
      {semCobrar && pronta ? (
        <div className="flex min-w-0 flex-col gap-3 rounded-[10px] bg-[var(--ops-v3-soft)] px-4 py-3.5">
          <div>
            <p className="text-sm font-semibold text-[var(--ops-v3-ink)]">Entrega sem cobrar</p>
            <p className="mt-0.5 text-[13px] text-[var(--ops-v3-muted)]">
              {recusado
                ? "O cliente recusou o orçamento. O aparelho volta para ele e nada é cobrado."
                : retorno
                  ? `O aparelho voltou pela ${retorno.osOrigemCodigo ?? "O.S. anterior"}. O motivo fica guardado no histórico.`
                  : "Esta O.S. está sem valor. O motivo fica guardado no histórico."}{" "}
              {recusado ? null : (
                <button type="button" className={linkCls} onClick={onVerValores}>
                  Vou cobrar por este serviço
                </button>
              )}
            </p>
          </div>
          <div className="grid min-w-0 gap-3 @md:grid-cols-2">
            {recusado ? null : (
              <Campo rotulo="Por que não cobrar">
                <select className={campoCls} value={categoriaFinal} onChange={(e) => setCategoria(e.target.value as EntregaSemCobrancaCategoriaV3 | "")}>
                  <option value="">Escolha</option>
                  <option value="garantia">Garantia</option>
                  <option value="cortesia">Cortesia</option>
                  <option value="sem_valor">Não houve serviço para cobrar</option>
                </select>
              </Campo>
            )}
            <Campo rotulo="Motivo" className={recusado ? "@md:col-span-2" : undefined}>
              <input className={campoCls} value={motivo} maxLength={300} onChange={(e) => setMotivo(e.target.value)} placeholder={recusado ? "O cliente recusou o orçamento" : "O mesmo defeito voltou"} />
            </Campo>
          </div>
          {!recusado && (!categoriaFinal || !motivoFinal) ? <p className="text-[13px] text-[var(--ops-v3-muted)]">Para registrar a entrega, escolha por que não cobrar e escreva o motivo.</p> : null}
          {faltaParecer ? (
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-sm text-[var(--ops-v3-warning-fg)]">
              <p className="min-w-0">{faltaParecer}</p>
              <ButtonV3 variant="outline" className={botaoCls} onClick={onAbrirRetornos}>
                Abrir retornos
              </ButtonV3>
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="grid min-w-0 gap-3 @md:grid-cols-2">
        <Campo rotulo="Quem veio buscar">
          <input className={campoCls} value={quem} onChange={(e) => setQuem(e.target.value)} placeholder={os.cliente?.nome || "Nome de quem retirou"} />
        </Campo>
        <Campo rotulo="Observação">
          <input className={campoCls} value={observacao} onChange={(e) => setObservacao(e.target.value)} placeholder="Opcional" />
        </Campo>
      </div>
      {pronta ? (
        <div className="max-w-md">
          <DataOperacionalCampoV3
            ref={dataRef}
            id="posvenda-v3-entrega"
            rotulo="Data da entrega"
            ajuda="O dia em que o aparelho saiu da loja."
            obrigatorio
            maxDia={hojeNaLojaV3()}
            minDia={datasOS.entrada?.dia}
            valor={data}
            onChange={(c) => {
              setData(c);
              setErroData(null);
            }}
            erro={erroData}
            aviso={dataRetroativaV3(dataLida) ? "Entrega com data anterior. O histórico guarda também o horário real deste registro." : null}
          />
        </div>
      ) : null}
      {assinatura ? (
        <Assinatura dataUrl={assinatura} onRefazer={() => setAssinatura(null)} />
      ) : assinando ? (
        <SignaturePadV3
          onSave={(d) => {
            setAssinatura(d);
            setAssinando(false);
          }}
          label="Usar assinatura"
          hint="O cliente assina ao retirar o aparelho."
          height={120}
        />
      ) : null}
      <div className="flex flex-wrap gap-2.5">
        <ButtonV3 variant="primary" className={botaoCls} disabled={!podeEntregar || acoes.pending === "entrega"} onClick={() => void entregar()}>
          {acoes.pending === "entrega" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <PackageCheck className="h-4 w-4" aria-hidden />}
          {recusado && semCobrar ? "Registrar devolução" : "Registrar entrega"}
        </ButtonV3>
        {assinatura || assinando ? null : (
          <ButtonV3 variant="outline" className={botaoCls} onClick={() => setAssinando(true)}>
            <PenLine className="h-4 w-4" aria-hidden /> Pegar assinatura
          </ButtonV3>
        )}
        <ButtonV3 variant="outline" className={botaoCls} onClick={onImprimirEntrega}>
          <Printer className="h-4 w-4" aria-hidden /> Imprimir termo de entrega
        </ButtonV3>
      </div>
      <Avisos acoes={acoes} />
    </Cartao>
  );
}

function Avisos({ acoes }: { acoes: ComAcoes["acoes"] }) {
  return (
    <>
      <Erro>{acoes.error}</Erro>
      {acoes.aviso ? (
        <p role="status" className="text-[13px] text-[var(--ops-v3-warning-fg)]">
          {acoes.aviso}
        </p>
      ) : null}
    </>
  );
}

function Assinatura({ dataUrl, onRefazer }: { dataUrl: string; onRefazer?: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={dataUrl} alt="Assinatura de quem retirou o aparelho" className="h-14 rounded-lg border border-[var(--ops-v3-line)] bg-white object-contain px-2" />
      {onRefazer ? (
        <ButtonV3 variant="ghost" className={botaoCls} onClick={onRefazer}>
          Refazer
        </ButtonV3>
      ) : null}
    </div>
  );
}

function Retornos({ os, ordens, notificar, onAbrirRetornos, acoes }: ComAcoes) {
  const retornos = lerRetornosV3(os);
  const doCliente = retornosDoClienteV3(ordens, os);
  const [abrindo, setAbrindo] = useState(false);
  const [motivo, setMotivo] = useState("");

  const abrir = async () => {
    if (await acoes.abrirRetorno(motivo.trim())) {
      setMotivo("");
      setAbrindo(false);
      notificar("Retorno aberto.");
    }
  };
  const finalizar = async (id: string) => {
    if (await acoes.finalizarRetorno(id)) notificar("Retorno finalizado.");
  };

  return (
    <Cartao
      titulo="Retornos"
      lado={
        abrindo ? null : (
          <ButtonV3 variant="outline" className={botaoCls} onClick={() => setAbrindo(true)}>
            <RotateCcw className="h-4 w-4" aria-hidden /> Abrir retorno
          </ButtonV3>
        )
      }
    >
      {retornos.length === 0 && !abrindo ? <Vazio>O aparelho não voltou por esta O.S.</Vazio> : null}
      {retornos.map((r) => (
        <div key={r.id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--ops-v3-line)] pb-3 last:border-0 last:pb-0">
          <div className="min-w-0">
            <p className="break-words text-sm font-medium text-[var(--ops-v3-ink)]">{r.motivo}</p>
            <p className="text-[13px] text-[var(--ops-v3-muted)]">
              Aberto em {dataCurtaV3(r.criadoEm)}
              {r.criadoPor ? ` por ${r.criadoPor}` : ""}
              {r.garantiaAtivaNaAbertura === false ? ". Fora da garantia" : ""}
              {r.status === "finalizado" ? `. Finalizado${r.finalizadoEm ? ` em ${dataCurtaV3(r.finalizadoEm)}` : ""}` : ""}
            </p>
          </div>
          {r.status === "aberto" ? (
            <ButtonV3 variant="outline" className={botaoCls} disabled={acoes.pending === "finalizar"} onClick={() => void finalizar(r.id)}>
              {acoes.pending === "finalizar" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null} Finalizar retorno
            </ButtonV3>
          ) : null}
        </div>
      ))}
      {abrindo ? (
        <>
          <Campo rotulo="Por que o aparelho voltou">
            <input className={campoCls} autoFocus value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="A tela parou de responder" />
          </Campo>
          <div className="flex flex-wrap gap-2.5">
            <ButtonV3 variant="primary" className={botaoCls} disabled={!motivo.trim() || acoes.pending === "retorno"} onClick={() => void abrir()}>
              {acoes.pending === "retorno" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null} Abrir retorno
            </ButtonV3>
            <ButtonV3
              variant="ghost"
              className={botaoCls}
              onClick={() => {
                setAbrindo(false);
                setMotivo("");
              }}
            >
              Cancelar
            </ButtonV3>
          </div>
        </>
      ) : null}
      {doCliente.total > 0 ? (
        <button type="button" className={`${linkCls} self-start`} onClick={onAbrirRetornos}>
          Ver os retornos deste cliente ({doCliente.total})
        </button>
      ) : null}
    </Cartao>
  );
}

function Garantia({ os, storeId, onImprimirGarantia, salvarGarantia, salvandoGarantia, erroGarantia, notificar }: EntregaOSProps) {
  const [alterando, setAlterando] = useState(false);
  const garantia = lerGarantiaV3(os);
  const coberturas = garantia.coberturas ?? [];
  // Um serviço só, ou vários com a mesma condição: cabe numa frase. Senão, cada serviço com a sua.
  const unica = coberturas.length > 0 && condicaoUnicaGarantiaV3(coberturas) ? coberturas[0] : null;
  const situacao = garantia.situacao;
  const quando =
    situacao === "prevista"
      ? "Começa a contar no dia da entrega."
      : garantia.inicio && garantia.vencimento
        ? `De ${dataCurtaV3(garantia.inicio, true)} até ${dataCurtaV3(garantia.vencimento, true)}.${typeof garantia.diasRestantes === "number" ? (garantia.diasRestantes >= 0 ? ` Faltam ${garantia.diasRestantes} dias.` : ` Venceu há ${Math.abs(garantia.diasRestantes)} dias.`) : ""}`
        : GARANTIA_SITUACAO_META_V3[situacao].label;

  return (
    <Cartao titulo="Garantia">
      {!garantia.temGarantia && situacao === "nenhuma" ? (
        <Vazio>Ainda não foi escolhida.</Vazio>
      ) : coberturas.length > 0 && !unica ? (
        <CoberturasGarantiaResumoV3 os={os} condicoes />
      ) : (
        <>
          <div>
            <p className="font-display text-[26px] font-semibold leading-8 text-[var(--ops-v3-ink)]">{garantia.semCobertura || situacao === "sem_garantia" ? "Sem garantia" : `${unica?.prazoDias ?? garantia.prazoDias} dias`}</p>
            {situacao === "sem_garantia" ? null : <p className="text-sm text-[var(--ops-v3-muted)]">{quando}</p>}
          </div>
          <dl className="flex flex-col gap-3">
            <Dado rotulo="Tipo">{unica?.termo.titulo ?? garantia.label}</Dado>
            {coberturas.length > 1 ? <Dado rotulo="Vale para">{coberturas.map((c) => c.descricao).join(", ")}</Dado> : null}
            {unica && unica.termo.cobertura.length > 0 ? <Dado rotulo="Cobre">{unica.termo.cobertura.join(" ")}</Dado> : null}
          </dl>
          {unica && (unica.termo.exclusoes.length > 0 || unica.termo.observacao) ? (
            <details className="text-sm">
              <summary className="cursor-pointer text-[13px] font-semibold text-[var(--ops-v3-ink)] underline underline-offset-[3px]">Ver condições</summary>
              <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-[var(--ops-v3-body)]">
                {unica.termo.exclusoes.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
              {unica.termo.observacao ? <p className="mt-2 text-[var(--ops-v3-body)]">{unica.termo.observacao}</p> : null}
            </details>
          ) : null}
        </>
      )}
      {alterando ? (
        <div className="border-t border-[var(--ops-v3-line)] pt-3.5">
          <GarantiaEditorV3
            key={`${storeId}:${os.id}`}
            os={os}
            pending={salvandoGarantia}
            salvar={async (input) => {
              if (!storeId) {
                notificar("Selecione uma unidade ativa.");
                return false;
              }
              const ok = await salvarGarantia(input);
              if (ok) {
                setAlterando(false);
                notificar("Garantia salva.");
              }
              return ok;
            }}
          />
          <Erro>{erroGarantia}</Erro>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2.5">
        <ButtonV3 variant={alterando ? "ghost" : "outline"} className={botaoCls} aria-expanded={alterando} onClick={() => setAlterando((v) => !v)}>
          {alterando ? null : <Pencil className="h-4 w-4" aria-hidden />} {alterando ? "Cancelar" : garantia.temGarantia ? "Alterar" : "Escolher garantia"}
        </ButtonV3>
        <ButtonV3 variant="outline" className={botaoCls} onClick={onImprimirGarantia}>
          <Printer className="h-4 w-4" aria-hidden /> Imprimir termo
        </ButtonV3>
      </div>
    </Cartao>
  );
}

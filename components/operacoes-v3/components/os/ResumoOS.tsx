"use client";

// Resumo da O.S.: o que é o conserto, o aparelho, o que falta fazer e o prazo.
// Só leitura: cada informação é alterada na aba dela.

import type { OrdemServico } from "@/types/os";
import { LOCAL_FISICO_LABEL_V3, ORIGEM_LABEL_V3 } from "@/lib/operacoes-v3/dados-basicos-model";
import { construirHistoricoAparelhoV3 } from "@/lib/operacoes-v3/historico-aparelho-model";
import { linhaKind, orcamentoRealV3 } from "@/lib/operacoes-v3/orcamento-model";
import { deixouJuntoV3, faltaParaPrazoV3, prazoTextoV3, type AbaOSV3, type PendenciaOSV3 } from "@/lib/operacoes-v3/os-abas-model";
import { lerPrioridadeV3, PRIORIDADE_META_V3 } from "@/lib/operacoes-v3/producao-model";
import { lerProvaEntradaV3 } from "@/lib/operacoes-v3/prova-entrada-model";
import { statusMetaV3, statusV3FromOS } from "@/lib/operacoes-v3/status-machine";
import { lerDiagnosticoV3, lerRecepcaoV3 } from "@/lib/operacoes-v3/workspace-model";
import { identidadeAtualV4 } from "@/lib/operacoes-v4/identidade-aparelho";
import { ButtonV3 } from "../UiV3";
import { nomeDoAparelho } from "./CabecalhoOS";
import { SenhaGuardada } from "./SenhaGuardada";
import { Cartao, Colunas, Dado, Vazio, botaoCls, linkCls } from "./partes";

/** "Galaxy A54, troca de tela" — peças e serviços do orçamento que o cliente vê. */
function itensDoOrcamento(os: OrdemServico): string {
  const orc = orcamentoRealV3(os);
  const nomes = [...(orc?.servicos ?? []).map((s) => (linhaKind(s) === "interno" ? "" : s.descricao)), ...(orc?.pecas ?? []).map((p) => (linhaKind(p) === "interno" ? "" : p.nome))];
  return nomes.map((n) => n?.trim()).filter(Boolean).join(", ");
}

export function ResumoOS({
  os,
  ordens,
  pendencias,
  onPendencia,
  onAba,
}: {
  os: OrdemServico;
  ordens: OrdemServico[];
  /** Só o que se resolve dentro da O.S.; o que falta receber já está no topo. */
  pendencias: PendenciaOSV3[];
  onPendencia: (p: PendenciaOSV3) => void;
  onAba: (aba: AbaOSV3) => void;
}) {
  const diagnostico = lerDiagnosticoV3(os);
  const recepcao = lerRecepcaoV3(os);
  const identidade = identidadeAtualV4(os);
  const prova = lerProvaEntradaV3(os);
  const passagens = construirHistoricoAparelhoV3(os, ordens).anteriores.length;
  const falta = faltaParaPrazoV3(os);
  const aprovado = orcamentoRealV3(os)?.status === "aprovado";
  const achado = diagnostico.inicial || diagnostico.causa || diagnostico.final;
  const encerrada = statusMetaV3(statusV3FromOS(os)).final;

  return (
    <Colunas
      principal={
        <>
          <Cartao titulo="O conserto">
            <dl className="flex flex-col gap-3.5">
              <Dado rotulo="O que o cliente falou">{os.equipamento?.defeitoRelatado?.trim()}</Dado>
              <Dado rotulo="O que a bancada encontrou">
                {achado || (
                  <span className="font-normal text-[var(--ops-v3-muted)]">
                    Nada anotado ainda.{" "}
                    {encerrada ? null : (
                      <button type="button" className={linkCls} onClick={() => onAba("conserto")}>
                        Anotar
                      </button>
                    )}
                  </span>
                )}
              </Dado>
              <Dado rotulo={aprovado ? "Serviço aprovado" : "Serviço no orçamento"}>
                {itensDoOrcamento(os) || (
                  <span className="font-normal text-[var(--ops-v3-muted)]">
                    Sem orçamento.{" "}
                    {encerrada ? null : (
                      <button type="button" className={linkCls} onClick={() => onAba("valores")}>
                        Montar
                      </button>
                    )}
                  </span>
                )}
              </Dado>
            </dl>
          </Cartao>

          <Cartao titulo="O aparelho">
            <dl className="grid grid-cols-2 gap-x-5 gap-y-3.5 @xl:grid-cols-3">
              <Dado rotulo="Modelo">{nomeDoAparelho(os)}</Dado>
              <Dado rotulo={identidade.imei || !identidade.serial ? "IMEI" : "Número de série"}>{identidade.imei || identidade.serial}</Dado>
              <SenhaGuardada credenciais={prova.credenciais} />
              <Dado rotulo="Deixou junto">{deixouJuntoV3(os).join(", ") || <span className="font-normal text-[var(--ops-v3-muted)]">Nada anotado</span>}</Dado>
              <Dado rotulo="Está guardado em">{recepcao.localFisico ? LOCAL_FISICO_LABEL_V3[recepcao.localFisico] ?? recepcao.localFisico : ""}</Dado>
              <Dado rotulo="Já esteve aqui">
                {passagens > 0 ? (
                  <button type="button" className={linkCls} onClick={() => onAba("historico")}>
                    {passagens === 1 ? "1 vez" : `${passagens} vezes`}
                  </button>
                ) : (
                  "Primeira vez"
                )}
              </Dado>
            </dl>
          </Cartao>

          <Cartao titulo="O atendimento">
            <dl className="grid grid-cols-2 gap-x-5 gap-y-3.5 @xl:grid-cols-3">
              <Dado rotulo={recepcao.entradaRotulo ?? "Entrada"}>{recepcao.entradaTexto}</Dado>
              <Dado rotulo="Quem recebeu">{recepcao.recebidoPor}</Dado>
              <Dado rotulo="Por onde veio">{recepcao.origem ? ORIGEM_LABEL_V3[recepcao.origem] ?? recepcao.origem : ""}</Dado>
              <Dado rotulo="CPF ou CNPJ">{os.cliente?.documento}</Dado>
              <Dado rotulo="E-mail">{os.cliente?.email}</Dado>
            </dl>
          </Cartao>
        </>
      }
      lado={
        <>
          <Cartao titulo="Falta fazer" className="order-first">
            {pendencias.length === 0 ? (
              <Vazio>Nada pendente por aqui.</Vazio>
            ) : (
              <ul className="flex flex-col">
                {pendencias.map((p) => (
                  <li key={p.id} className="flex min-w-0 items-center justify-between gap-3 border-b border-[var(--ops-v3-line)] py-2 first:pt-0 last:border-0 last:pb-0">
                    <span className="min-w-0 text-sm text-[var(--ops-v3-ink)]">{p.label}</span>
                    <ButtonV3 variant="outline" className={`${botaoCls} shrink-0`} onClick={() => onPendencia(p)}>
                      {p.acao}
                    </ButtonV3>
                  </li>
                ))}
              </ul>
            )}
          </Cartao>

          <Cartao
            titulo="Prazo e responsável"
            lado={
              <button type="button" className={linkCls} onClick={() => onAba("conserto")}>
                Alterar
              </button>
            }
          >
            <dl className="grid grid-cols-2 gap-x-5 gap-y-3.5">
              <Dado rotulo="Prazo">{prazoTextoV3(os)}</Dado>
              <Dado rotulo={falta.atrasado ? "Situação" : "Faltam"}>
                {falta.texto ? <span className={falta.atrasado ? "text-[var(--ops-v3-danger-fg)]" : undefined}>{falta.atrasado ? `Atrasado ${falta.texto.replace("atrasado ", "")}` : falta.texto}</span> : <span className="font-normal text-[var(--ops-v3-muted)]">Sem contagem</span>}
              </Dado>
              <Dado rotulo="Técnico">{os.tecnico?.nome}</Dado>
              <Dado rotulo="Prioridade">{PRIORIDADE_META_V3[lerPrioridadeV3(os)].label}</Dado>
              {recepcao.prazoInternoTexto ? <Dado rotulo="Prazo interno">{recepcao.prazoInternoTexto}</Dado> : null}
            </dl>
          </Cartao>
        </>
      }
    />
  );
}

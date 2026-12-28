"use client";

// Aba "Histórico": tudo o que aconteceu nesta O.S., as passagens deste aparelho e o cliente.

import { useMemo, useState } from "react";
import Link from "next/link";
import { ListOrdered, Paperclip, UserRound } from "lucide-react";
import { cn } from "@/lib/utils";
import type { OrdemServico } from "@/types/os";
import { construirHistoricoAparelhoV3, ETAPA_APARELHO_LABEL_V3, timelineAparelhoV3, type AlertaAparelhoV3 } from "@/lib/operacoes-v3/historico-aparelho-model";
import { dataCurtaV3, textoDoEventoV3 } from "@/lib/operacoes-v3/os-abas-model";
import { clienteKeyV3, GARANTIA_SITUACAO_META_V3 } from "@/lib/operacoes-v3/pos-venda-model";
import { statusMetaV3 } from "@/lib/operacoes-v3/status-machine";
import { lerHistoricoV3 } from "@/lib/operacoes-v3/workspace-model";
import { ButtonV3 } from "../UiV3";
import { botaoCls, Cartao, clienteIdDaOS, Colunas, linkCls, linkFichaCliente, Vazio } from "./partes";

const POR_VEZ = 12;

const AVISO_CLS: Record<AlertaAparelhoV3["tom"], string> = {
  info: "bg-[var(--ops-v3-info-bg)] text-[var(--ops-v3-info-fg)]",
  warning: "bg-[var(--ops-v3-warning-bg)] text-[var(--ops-v3-warning-fg)]",
  danger: "bg-[var(--ops-v3-danger-bg)] text-[var(--ops-v3-danger-fg)]",
};

export function HistoricoOS({ os, ordens, onAbrirOS, onVerCliente }: { os: OrdemServico; ordens: OrdemServico[]; onAbrirOS: (osId: string) => void; onVerCliente: () => void }) {
  return (
    <Colunas
      principal={
        <>
          <Acontecimentos os={os} />
          <Anotacoes os={os} />
        </>
      }
      lado={
        <>
          <Aparelho os={os} ordens={ordens} onAbrirOS={onAbrirOS} />
          <Cliente os={os} ordens={ordens} onVerCliente={onVerCliente} />
        </>
      }
    />
  );
}

function Acontecimentos({ os }: { os: OrdemServico }) {
  const eventos = lerHistoricoV3(os);
  const [todos, setTodos] = useState(false);
  const visiveis = todos ? eventos : eventos.slice(0, POR_VEZ);
  return (
    <Cartao titulo="O que aconteceu nesta O.S.">
      {eventos.length === 0 ? (
        <Vazio>Nada registrado ainda.</Vazio>
      ) : (
        <ol className="flex flex-col">
          {visiveis.map((ev, i) => (
            <li key={ev.id} className="grid min-w-0 grid-cols-[84px_10px_minmax(0,1fr)] gap-x-3 sm:grid-cols-[104px_10px_minmax(0,1fr)]">
              <time dateTime={ev.criadoEm} className="text-[13px] leading-5 tabular-nums text-[var(--ops-v3-muted)] sm:text-sm">
                {dataCurtaV3(ev.criadoEm)}
              </time>
              <span aria-hidden className="flex flex-col items-center">
                <span className={cn("mt-[5px] h-2.5 w-2.5 shrink-0 rounded-full", i === 0 ? "bg-[var(--primary)]" : "bg-[var(--ops-v3-faint)]")} />
                {i < visiveis.length - 1 ? <span className="w-0.5 flex-1 bg-[var(--ops-v3-line)]" /> : null}
              </span>
              <div className="min-w-0 pb-4">
                <p className="break-words text-sm font-medium leading-5 text-[var(--ops-v3-ink)]">{textoDoEventoV3(ev)}</p>
                <p className="text-[13px] text-[var(--ops-v3-muted)]">{ev.autor}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
      {eventos.length > POR_VEZ ? (
        <button type="button" className={`${linkCls} self-start`} onClick={() => setTodos((v) => !v)}>
          {todos ? "Ver menos" : `Ver tudo (${eventos.length})`}
        </button>
      ) : null}
    </Cartao>
  );
}

/** Anotações e arquivos que a O.S. já traz (feitos na abertura ou em outra tela). Some quando não há nada. */
function Anotacoes({ os }: { os: OrdemServico }) {
  const anotacoes = os.observacoes ?? [];
  const arquivos = os.anexos ?? [];
  if (anotacoes.length === 0 && arquivos.length === 0) return null;
  return (
    <Cartao titulo={arquivos.length === 0 ? "Anotações" : anotacoes.length === 0 ? "Arquivos" : "Anotações e arquivos"}>
      {anotacoes.map((o) => (
        <div key={o.id} className="min-w-0 border-b border-[var(--ops-v3-line)] pb-3 last:border-0 last:pb-0">
          <p className="whitespace-pre-wrap break-words text-sm text-[var(--ops-v3-ink)]">{o.conteudo}</p>
          <p className="mt-0.5 text-[13px] text-[var(--ops-v3-muted)]">
            {o.autor}
            {o.interna ? ", só a loja vê" : ""}
          </p>
        </div>
      ))}
      {arquivos.map((a) => (
        <p key={a.id} className="flex min-w-0 items-center gap-2 text-sm text-[var(--ops-v3-ink)]">
          <Paperclip className="h-4 w-4 shrink-0 text-[var(--ops-v3-muted)]" aria-hidden />
          <span className="min-w-0 truncate">{a.nome}</span>
        </p>
      ))}
    </Cartao>
  );
}

function Aparelho({ os, ordens, onAbrirOS }: { os: OrdemServico; ordens: OrdemServico[]; onAbrirOS: (osId: string) => void }) {
  const [tudo, setTudo] = useState(false);
  const historico = useMemo(() => construirHistoricoAparelhoV3(os, ordens), [os, ordens]);
  const eventos = useMemo(() => timelineAparelhoV3(historico, new Map([...ordens, os].map((o) => [o.id, o]))), [historico, ordens, os]);

  return (
    <Cartao titulo={historico.temHistorico ? "Este aparelho já esteve aqui" : "Este aparelho"}>
      {historico.alertas.map((a) => (
        <p key={a.tipo} className={cn("rounded-[10px] px-3.5 py-2.5 text-sm", AVISO_CLS[a.tom])}>
          {a.mensagem}
        </p>
      ))}
      {historico.chave.tipo === "nenhum" ? (
        <Vazio>Anote o IMEI ou o número de série na aba Entrada para ver as passagens deste aparelho.</Vazio>
      ) : !historico.temHistorico ? (
        <Vazio>É a primeira vez deste aparelho na loja.</Vazio>
      ) : (
        <>
          <ul className="flex flex-col">
            {historico.anteriores.map((l) => (
              <li key={l.osId} className="min-w-0 border-b border-[var(--ops-v3-line)] py-2.5 text-sm text-[var(--ops-v3-ink)] first:pt-0 last:border-0">
                <button type="button" className={cn(linkCls, "text-sm")} onClick={() => onAbrirOS(l.osId)}>
                  {l.codigo}
                </button>
                <span className="text-[13px] text-[var(--ops-v3-muted)]"> {statusMetaV3(l.status).label}</span>
                <p className="break-words">{[l.servicos.join(", ") || l.defeito || "", dataCurtaV3(l.criadoEm, true)].filter(Boolean).join(", ")}</p>
                {l.garantia.situacao !== "nenhuma" ? <p className="text-[13px] text-[var(--ops-v3-muted)]">Garantia: {GARANTIA_SITUACAO_META_V3[l.garantia.situacao].label.toLowerCase()}</p> : null}
                {l.retornos.length > 0 ? <p className="text-[13px] text-[var(--ops-v3-danger-fg)]">{l.retornos.length === 1 ? "Voltou 1 vez" : `Voltou ${l.retornos.length} vezes`}</p> : null}
              </li>
            ))}
          </ul>
          {eventos.length > 0 ? (
            <button type="button" className={`${linkCls} self-start`} aria-expanded={tudo} onClick={() => setTudo((v) => !v)}>
              {tudo ? "Esconder o passo a passo" : "Ver o passo a passo do aparelho"}
            </button>
          ) : null}
          {tudo ? (
            <ol className="flex flex-col gap-2 border-l-2 border-[var(--ops-v3-line)] pl-3">
              {eventos.map((e, i) => (
                <li key={i} className="min-w-0 text-[13px] text-[var(--ops-v3-ink)]">
                  <span className="font-medium">{ETAPA_APARELHO_LABEL_V3[e.etapa]}</span>
                  <span className="text-[var(--ops-v3-muted)]"> {[e.osCodigo, dataCurtaV3(e.em, true)].filter(Boolean).join(", ")}</span>
                  {e.detalhe ? <p className="break-words text-[var(--ops-v3-muted)]">{e.detalhe}</p> : null}
                </li>
              ))}
            </ol>
          ) : null}
        </>
      )}
    </Cartao>
  );
}

function Cliente({ os, ordens, onVerCliente }: { os: OrdemServico; ordens: OrdemServico[]; onVerCliente: () => void }) {
  const id = clienteIdDaOS(os);
  const chave = clienteKeyV3(os);
  const total = chave ? new Set([os.id, ...ordens.filter((o) => clienteKeyV3(o) === chave).map((o) => o.id)]).size : 0;
  return (
    <Cartao titulo="Cliente">
      <p className="text-sm text-[var(--ops-v3-ink)]">
        {os.cliente?.nome || "Cliente não informado"}
        {total > 0 ? ` tem ${total} O.S. na loja.` : ""}
      </p>
      <div className="flex flex-wrap gap-2.5">
        {id ? (
          <Link
            href={linkFichaCliente(id)}
            className="inline-flex h-11 items-center gap-2 rounded-[10px] border border-[var(--ops-v3-input)] bg-[var(--ops-v3-surface)] px-3.5 text-sm font-semibold text-[var(--ops-v3-ink)] hover:bg-[var(--ops-v3-muted-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 sm:h-10"
          >
            <UserRound className="h-4 w-4" aria-hidden /> Abrir ficha do cliente
          </Link>
        ) : null}
        <ButtonV3 variant="outline" className={botaoCls} onClick={onVerCliente}>
          <ListOrdered className="h-4 w-4" aria-hidden /> Todas as O.S.
        </ButtonV3>
      </div>
    </Cartao>
  );
}

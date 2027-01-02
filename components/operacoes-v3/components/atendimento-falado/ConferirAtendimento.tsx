"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, Loader2, Plus, Trash2, UserCheck, X } from "lucide-react";
import { apoiarAtendimentoFaladoV3 } from "@/lib/operacoes-v3/atendimento-falado-actions";
import type { AparelhoLido } from "@/lib/operacoes-v3/atendimento-falado/aparelho";
import { prazoEscrito } from "@/lib/operacoes-v3/atendimento-falado/frase";
import {
  aplicarPrecoDaLoja, diasDeGarantia, donoDoTelefone, escolherOpcao, garantiaDoServico, novoServicoRascunho, oQueFalta, semDdd, totalDoAtendimento,
  type AtendimentoRascunho, type CampoAtendimento, type DestinoAtendimento, type ServicoRascunho,
} from "@/lib/operacoes-v3/atendimento-falado/rascunho";
import { TELEFONE_JA_USADO, type ApoioAtendimento } from "@/lib/operacoes-v3/atendimento-falado/tipos";
import { hojeNaLojaV3 } from "@/lib/operacoes-v3/datas-operacionais-model";
import { formatPhoneBrDisplay, formatPhoneBrInput, phoneDigitsAll } from "@/lib/phone-br";
import { cn } from "@/lib/utils";
import { MoneyInputBRL } from "../MoneyInputBRL";
import { ButtonV3 } from "../UiV3";
import styles from "./falado.module.css";
import { Aviso, CAMPO, Chip, Erro, FOTOS_MAX, Linha, reais, Rotulado } from "./pecas";

type Campo = CampoAtendimento | "prazo" | "defeito";

interface Props {
  storeId: string;
  rascunho: AtendimentoRascunho;
  aoMudar: (f: (r: AtendimentoRascunho | null) => AtendimentoRascunho | null) => void;
  avisos: string[];
  outrosAparelhos: AparelhoLido[];
  apoio: ApoioAtendimento | null;
  aoAchar: (a: ApoioAtendimento) => void;
  aberto: Campo | null;
  /** Qual dos serviços está aberto, quando o campo aberto é "servico" ou "valor". */
  servicoAberto: string | null;
  aoAbrir: (c: Campo | null, servicoId?: string) => void;
  fotos: string[];
  aoPedirFoto: () => void;
  aoTirarFoto: (indice: number) => void;
  erro: string | null;
  salvando: DestinoAtendimento | null;
  primeiro: DestinoAtendimento;
  aoSalvar: (d: DestinoAtendimento) => void;
}

const PRAZOS = ["Na hora", "Hoje", "Amanhã", "2 dias", "3 dias", "1 semana"];
const ACAO: Record<DestinoAtendimento, { primaria: string; secundaria: string }> = {
  orcamento: { primaria: "Salvar orçamento", secundaria: "Salvar só o orçamento" },
  os: { primaria: "Abrir O.S.", secundaria: "Já ficou aqui: abrir O.S." },
};

export function ConferirAtendimento({ storeId, rascunho: r, aoMudar, avisos, outrosAparelhos, apoio, aoAchar, aberto, servicoAberto, aoAbrir, fotos, aoPedirFoto, aoTirarFoto, erro, salvando, primeiro, aoSalvar }: Props) {
  const corpo = useRef<HTMLDivElement>(null);
  const segundo: DestinoAtendimento = primeiro === "os" ? "orcamento" : "os";
  const mudar = (parte: Partial<AtendimentoRascunho>) => aoMudar((x) => (x ? { ...x, ...parte } : x));
  const mudarServico = (id: string, f: (s: ServicoRascunho) => ServicoRascunho) => aoMudar((x) => (x ? { ...x, servicos: x.servicos.map((s) => (s.id === id ? f(s) : s)) } : x));

  useProcurarNoCadastro(storeId, r, aoMudar, aoAchar);

  // O botão de salvar acusou uma falta e abriu a linha dela: a pessoa já cai no campo certo.
  const falhou = useRef({ campo: aberto, servicoId: servicoAberto });
  useEffect(() => {
    falhou.current = { campo: aberto, servicoId: servicoAberto };
  }, [aberto, servicoAberto]);
  useEffect(() => {
    if (!erro) return;
    const { campo, servicoId } = falhou.current;
    const campos = [...(corpo.current?.querySelectorAll<HTMLInputElement>("[id$='-campos'] input") ?? [])];
    const alvo =
      (campo === "valor" ? corpo.current?.querySelector<HTMLElement>(`[data-opcoes="${servicoId}"] button`) : null) ??
      (campo === "telefone" ? campos.find((c) => c.inputMode === "numeric") ?? campos.find((c) => c.inputMode === "tel") : null) ??
      campos.find((c) => !c.value) ??
      campos[0];
    alvo?.scrollIntoView({ block: "center" });
    alvo?.focus({ preventScroll: true });
  }, [erro]);

  const falta = oQueFalta(r, primeiro);
  const tocar = (c: Campo) => aoAbrir(aberto === c ? null : c);
  const cliente = apoio?.clientes.find((c) => c.id === r.clienteId);
  const sugestoes = (apoio?.clientes ?? []).filter((c) => c.id !== r.clienteId);
  const dono = donoDoTelefone(r, apoio?.clientes ?? []);
  const trocarPessoa = (parte: Partial<AtendimentoRascunho>) => mudar({ ...parte, clienteId: null });
  const total = totalDoAtendimento(r);
  const servicoEditado = (s: ServicoRascunho) => (aberto === "servico" || aberto === "valor") && servicoAberto === s.id;

  return (
    <>
      <div ref={corpo} className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4">
        <p className="text-sm text-[var(--ops-v3-muted)]">Toque no que quiser mudar.</p>
        {avisos.map((a) => <Aviso key={a}>{a}</Aviso>)}

        <div className="min-w-0 flex-none overflow-hidden rounded-2xl border border-[var(--ops-v3-line)] bg-[var(--ops-v3-surface)]">
          <Linha
            id="falado-cliente"
            rotulo="Cliente"
            valor={r.nome}
            falta="Falta o nome"
            aberta={aberto === "cliente" || aberto === "telefone"}
            aoTocar={() => tocar(aberto === "telefone" ? "telefone" : "cliente")}
            nota={
              <>
                <span className={cn("tabular-nums", (semDdd(r.telefone) || (!r.telefone && primeiro === "orcamento" && !r.clienteId)) && "font-semibold text-[var(--ops-v3-warning-fg)]")}>{!r.telefone ? "Falta o WhatsApp" : semDdd(r.telefone) ? `Falta o DDD de ${r.telefone.slice(0, -4)}-${r.telefone.slice(-4)}` : formatPhoneBrDisplay(r.telefone)}</span>
                {r.nome ? (
                  <span className={cn("block", r.clienteId && "font-medium text-[var(--ops-v3-success-fg)]")}>
                    {r.clienteId ? <><UserCheck className="mr-1 inline h-3.5 w-3.5 align-[-2px]" aria-hidden />Já é cliente da loja</> : dono ? "Telefone de outro cadastro" : "Cliente novo: entra no cadastro ao salvar"}
                  </span>
                ) : null}
              </>
            }
          >
            <Rotulado rotulo="Nome">
              <input className={CAMPO} value={r.nome} autoComplete="off" autoCapitalize="words" onChange={(e) => trocarPessoa({ nome: e.target.value })} />
            </Rotulado>
            {semDdd(r.telefone) ? <CampoDdd aoCompletar={(ddd) => trocarPessoa({ telefone: formatPhoneBrInput(ddd + r.telefone) })} /> : null}
            <Rotulado rotulo="WhatsApp, com DDD">
              <input
                className={cn(CAMPO, "tabular-nums")}
                value={semDdd(r.telefone) || phoneDigitsAll(r.telefone).length > 11 ? r.telefone : formatPhoneBrInput(r.telefone)}
                inputMode="tel"
                autoComplete="off"
                placeholder="(14) 99999-9999"
                onChange={(e) => trocarPessoa({ telefone: formatPhoneBrInput(e.target.value) })}
              />
            </Rotulado>
            {cliente ? <p className="text-[13px] text-[var(--ops-v3-muted)]">Mudar o nome ou o número aqui faz um cadastro novo. O de {cliente.nome} não é alterado.</p> : null}
          </Linha>
          {!r.clienteId && sugestoes.length ? (
            <div className="flex min-w-0 flex-col gap-2 border-b border-[var(--ops-v3-line)] bg-[var(--ops-v3-primary-bg)] px-3.5 py-3">
              <p className={cn("text-[13px] font-medium", dono ? "text-[var(--ops-v3-warning-fg)]" : "text-[var(--ops-v3-body)]")}>
                {dono ? TELEFONE_JA_USADO : "Já tem no cadastro. É esta pessoa?"}
              </p>
              <div className="flex min-w-0 flex-wrap gap-2">
                {sugestoes.map((c) => (
                  <Chip key={c.id} onClick={() => mudar({ clienteId: c.id, nome: c.nome, telefone: c.telefone || r.telefone })}>
                    <span className="block truncate">{c.nome}</span>
                    {c.telefone ? <span className="block text-[13px] font-normal tabular-nums text-[var(--ops-v3-muted)]">{formatPhoneBrDisplay(c.telefone)}</span> : null}
                  </Chip>
                ))}
              </div>
            </div>
          ) : null}

          <Linha
            id="falado-aparelho"
            rotulo="Aparelho"
            valor={[r.modelo.toLowerCase().startsWith(r.marca.toLowerCase()) ? "" : r.marca, r.modelo].filter(Boolean).join(" ")}
            falta="Falta o aparelho"
            nota={r.modelo && !r.marca ? <span className="font-semibold text-[var(--ops-v3-warning-fg)]">Falta a marca</span> : undefined}
            aberta={aberto === "aparelho"}
            aoTocar={() => tocar("aparelho")}
          >
            {outrosAparelhos.length ? (
              <div className="flex min-w-0 flex-wrap gap-2">
                {outrosAparelhos.map((a) => (
                  <Chip key={`${a.marca} ${a.modelo}`} ligado={a.marca === r.marca && a.modelo === r.modelo} onClick={() => mudar({ marca: a.marca, modelo: a.modelo })}>{a.marca} {a.modelo}</Chip>
                ))}
              </div>
            ) : null}
            <div className="grid min-w-0 grid-cols-[2fr_3fr] gap-2">
              <Rotulado rotulo="Marca"><input className={CAMPO} value={r.marca} autoComplete="off" autoCapitalize="words" onChange={(e) => mudar({ marca: e.target.value })} /></Rotulado>
              <Rotulado rotulo="Modelo"><input className={CAMPO} value={r.modelo} autoComplete="off" autoCapitalize="words" onChange={(e) => mudar({ modelo: e.target.value })} /></Rotulado>
            </div>
          </Linha>

          {r.servicos.map((s, i) => (
            <LinhaServico
              key={s.id}
              servico={s}
              rotulo={r.servicos.length > 1 ? `Serviço ${i + 1}` : "Serviço"}
              aberta={servicoEditado(s)}
              aoTocar={() => (servicoEditado(s) ? aoAbrir(null) : aoAbrir("servico", s.id))}
              aoMudar={(f) => mudarServico(s.id, f)}
              aoTirar={r.servicos.length > 1 ? () => mudar({ servicos: r.servicos.filter((x) => x.id !== s.id) }) : undefined}
            />
          ))}
          <div className="flex min-w-0 items-center justify-between gap-3 border-b border-[var(--ops-v3-line)] px-1.5 py-0.5">
            <ButtonV3
              variant="ghost"
              className="v3-mtap text-[var(--ops-v3-primary)]"
              onClick={() => {
                const novo = novoServicoRascunho();
                mudar({ servicos: [...r.servicos, novo] });
                aoAbrir("servico", novo.id);
              }}
            >
              <Plus className="h-4 w-4" aria-hidden />Outro serviço
            </ButtonV3>
            {r.servicos.length > 1 && total > 0 ? <span className="px-2 text-[15px] font-bold tabular-nums text-[var(--ops-v3-ink)]">Total {reais(total)}</span> : null}
          </div>

          <LinhaPrazo r={r} aberta={aberto === "prazo"} aoTocar={() => tocar("prazo")} mudar={mudar} />

          <Linha id="falado-defeito" rotulo="Defeito" valor={r.defeito} aberta={aberto === "defeito"} aoTocar={() => tocar("defeito")}>
            <Rotulado rotulo="O que o cliente contou"><input className={CAMPO} value={r.defeito} maxLength={300} onChange={(e) => mudar({ defeito: e.target.value })} /></Rotulado>
          </Linha>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {fotos.map((f, i) => (
            <span key={f.slice(-40)} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element -- foto tirada agora, ainda só na memória */}
              <img src={f} alt={`Foto ${i + 1}`} className="h-16 w-16 rounded-xl border border-[var(--ops-v3-line)] object-cover" />
              <button type="button" aria-label={`Tirar a foto ${i + 1}`} onClick={() => aoTirarFoto(i)} className="absolute -right-2 -top-2 flex h-7 w-7 items-center justify-center rounded-full border border-[var(--ops-v3-line)] bg-[var(--ops-v3-surface)] text-[var(--ops-v3-body)] shadow-sm">
                <X className="h-4 w-4" aria-hidden />
              </button>
            </span>
          ))}
          {fotos.length < FOTOS_MAX ? (
            <ButtonV3 className="h-11" onClick={aoPedirFoto}><Camera className="h-[18px] w-[18px]" aria-hidden />{fotos.length ? "Outra foto" : "Foto do aparelho"}</ButtonV3>
          ) : null}
        </div>
      </div>

      <footer className={cn(styles.rodape, "flex flex-none flex-col gap-2 border-t border-[var(--ops-v3-line)] px-4 pt-3")}>
        <div aria-live="polite">{erro ? <Erro texto={erro} /> : null}</div>
        <ButtonV3 variant="primary" className={cn("h-12 w-full text-base", falta && "opacity-90")} disabled={!!salvando} onClick={() => aoSalvar(primeiro)}>
          {salvando === primeiro ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : null}{salvando === primeiro ? "Salvando…" : ACAO[primeiro].primaria}
        </ButtonV3>
        <ButtonV3 className="h-12 w-full text-[15px]" disabled={!!salvando} onClick={() => aoSalvar(segundo)}>
          {salvando === segundo ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : null}{salvando === segundo ? "Salvando…" : ACAO[segundo].secundaria}
        </ButtonV3>
      </footer>
    </>
  );
}

/** Nome, telefone, aparelho ou serviço corrigidos à mão: procura de novo o cadastro e o preço da loja. */
function useProcurarNoCadastro(storeId: string, r: AtendimentoRascunho, aoMudar: Props["aoMudar"], aoAchar: Props["aoAchar"]) {
  const servico = r.servicos[0];
  const pedido = JSON.stringify({ nome: r.nome.trim(), telefone: r.telefone, marca: r.marca.trim(), modelo: r.modelo.trim(), servico: servico?.nome.trim() ?? "" });
  const ultimo = useRef(pedido);
  const mudar = useRef({ aoMudar, aoAchar, servicoId: servico?.id });
  useEffect(() => {
    mudar.current = { aoMudar, aoAchar, servicoId: servico?.id };
  });
  useEffect(() => {
    if (ultimo.current === pedido) return;
    let vale = true;
    const t = window.setTimeout(async () => {
      ultimo.current = pedido;
      const res = await apoiarAtendimentoFaladoV3(storeId, JSON.parse(pedido)).catch(() => null);
      if (!vale || !res?.ok) return;
      const { aoAchar: achar, aoMudar: editar, servicoId } = mudar.current;
      achar(res.valor);
      editar((x) => (x ? { ...x, servicos: x.servicos.map((s) => (s.id === servicoId ? aplicarPrecoDaLoja(s, res.valor.precos) : s)) } : x));
    }, 600);
    return () => {
      vale = false;
      window.clearTimeout(t);
    };
  }, [storeId, pedido]);
}

function LinhaServico({ servico: s, rotulo, aberta, aoTocar, aoMudar, aoTirar }: {
  servico: ServicoRascunho;
  rotulo: string;
  aberta: boolean;
  aoTocar: () => void;
  aoMudar: (f: (s: ServicoRascunho) => ServicoRascunho) => void;
  aoTirar?: () => void;
}) {
  const { minimo } = garantiaDoServico(s.nome);
  const dias = diasDeGarantia(s.nome, s.garantiaDias);
  const prazos = [...new Set([minimo, 90, 180, 365, dias])].filter((d) => d >= minimo).sort((a, b) => a - b);
  const temOpcoes = s.opcoes.length > 0;
  return (
    <>
      <Linha
        id={`falado-servico-${s.id}`}
        rotulo={rotulo}
        valor={s.nome}
        falta="Falta o serviço"
        lado={temOpcoes ? undefined : s.valor ? reais(s.valor) : <span className="text-sm font-semibold text-[var(--ops-v3-warning-fg)]">Falta o valor</span>}
        nota={s.nome ? `${temOpcoes ? `${s.opcoes.length} opções` : `Garantia de ${dias} dias`}${s.daLoja ? " · preço do seu cadastro" : ""}` : undefined}
        aberta={aberta}
        aoTocar={aoTocar}
      >
        <Rotulado rotulo="O que vai ser feito">
          <input className={CAMPO} value={s.nome} placeholder="Ex.: Troca de tela" onChange={(e) => aoMudar((x) => ({ ...x, nome: e.target.value }))} />
        </Rotulado>
        {temOpcoes ? null : (
          <Rotulado rotulo="Valor para o cliente (R$)">
            <MoneyInputBRL
              value={s.valor}
              allowNull
              emptyWhenZero
              className="h-11 border-[var(--ops-v3-input)] bg-[var(--ops-v3-surface)] text-left font-sans text-base text-[var(--ops-v3-ink)]"
              onChange={(valor) => aoMudar((x) => (valor === x.valor ? x : { ...x, valor: valor || null, daLoja: false }))}
            />
          </Rotulado>
        )}
        {temOpcoes ? null : (
          <div className="flex min-w-0 flex-col gap-1.5">
            <span className="text-[13px] font-medium text-[var(--ops-v3-muted)]">Garantia</span>
            <div className="flex min-w-0 flex-wrap gap-2" role="group" aria-label="Garantia">
              {prazos.map((d) => <Chip key={d} ligado={d === dias} onClick={() => aoMudar((x) => ({ ...x, garantiaDias: d }))}>{d} dias</Chip>)}
            </div>
          </div>
        )}
        {aoTirar ? <ButtonV3 variant="ghost" className="v3-mtap self-start text-[var(--ops-v3-danger-fg)]" onClick={aoTirar}><Trash2 className="h-4 w-4" aria-hidden />Tirar este serviço</ButtonV3> : null}
      </Linha>
      {temOpcoes ? (
        <div className="flex min-w-0 flex-col gap-2 border-b border-[var(--ops-v3-line)] bg-[var(--ops-v3-soft)] px-3.5 py-3">
          <p className="text-[13px] leading-snug text-[var(--ops-v3-muted)]">As opções vão no orçamento, para o cliente escolher. Se ele já escolheu, toque nela.</p>
          <ul data-opcoes={s.id} className="flex min-w-0 flex-col gap-2">
            {s.opcoes.map((o) => (
              <li key={o.id} className="min-w-0">
                <button
                  type="button"
                  onClick={() => aoMudar((x) => escolherOpcao(x, o.id))}
                  className="flex min-h-11 w-full min-w-0 items-center justify-between gap-3 rounded-xl border border-[var(--ops-v3-input)] bg-[var(--ops-v3-surface)] px-3.5 py-2 text-left hover:border-[var(--ops-v3-primary)]"
                >
                  <span className="min-w-0">
                    <span className="block break-words text-[15px] font-semibold text-[var(--ops-v3-ink)]">{o.rotulo}</span>
                    <span className="block text-[13px] text-[var(--ops-v3-muted)]">Garantia de {diasDeGarantia(s.nome, o.garantiaDias)} dias</span>
                  </span>
                  <span className="flex-none text-base font-bold tabular-nums text-[var(--ops-v3-ink)]">{reais(o.valor)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}

function CampoDdd({ aoCompletar }: { aoCompletar: (ddd: string) => void }) {
  const [ddd, setDdd] = useState("");
  return (
    <Rotulado rotulo="DDD" className="max-w-24">
      <input
        className={cn(CAMPO, "tabular-nums")}
        value={ddd}
        inputMode="numeric"
        maxLength={2}
        onChange={(e) => {
          const v = e.target.value.replace(/\D/g, "");
          setDdd(v);
          if (/^[1-9]{2}$/.test(v)) aoCompletar(v);
        }}
      />
    </Rotulado>
  );
}

function LinhaPrazo({ r, aberta, aoTocar, mudar }: { r: AtendimentoRascunho; aberta: boolean; aoTocar: () => void; mudar: (p: Partial<AtendimentoRascunho>) => void }) {
  const [hoje] = useState(() => hojeNaLojaV3());
  return (
    <Linha id="falado-prazo" rotulo="Prazo" valor={r.prazoTexto} aberta={aberta} aoTocar={aoTocar}>
      <div className="flex min-w-0 flex-wrap gap-2" role="group" aria-label="Prazo">
        {PRAZOS.map((p) => {
          const lido = prazoEscrito(p, hoje);
          return <Chip key={p} ligado={r.prazoTexto === lido.prazoTexto} onClick={() => mudar(lido)}>{p}</Chip>;
        })}
      </div>
      <Rotulado rotulo="Ou escreva">
        <input className={CAMPO} value={r.prazoTexto} placeholder="Ex.: sexta às 15h" maxLength={80} onChange={(e) => mudar({ prazoTexto: e.target.value, previsaoDia: "", previsaoHora: "" })} onBlur={(e) => mudar(prazoEscrito(e.target.value, hoje))} />
      </Rotulado>
    </Linha>
  );
}

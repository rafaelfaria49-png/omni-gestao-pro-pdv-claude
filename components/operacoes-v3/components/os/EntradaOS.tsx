"use client";

// ============================================================================
// Operações V3 — aba "Entrada": como o aparelho chegou.
// ----------------------------------------------------------------------------
// Uma lista só (funciona + estado físico), fotos, marcas, o que veio junto, a
// senha, a assinatura e a identificação do aparelho. Cada cartão guarda o que
// está sendo alterado nele: salvar um não apaga o que foi digitado no outro.
// ============================================================================

import { useImperativeHandle, useRef, useState, type Ref } from "react";
import { Camera, Loader2, PenLine, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { OrdemServico } from "@/types/os";
import { contarEntradaV3, ESTADO_ENTRADA_LABEL_V3, lerEntradaUnicaV3, type MudancasEntradaV3 } from "@/lib/operacoes-v3/entrada-unica-model";
import { dataCurtaV3, deixouJuntoV3 } from "@/lib/operacoes-v3/os-abas-model";
import {
  acessorioEntradaLabelV3,
  FOTO_MAX_V3,
  lerProvaEntradaV3,
  OPERADORAS_V3,
  TIPOS_AVARIA_V3,
  tipoAvariaLabelV3,
  type AcessorioEntradaV3,
  type AvariaV3,
  type CategoriaFotoV3,
  type CredenciaisEntradaV3,
  type IdentificacaoV3,
  type SenhaTipoV3,
  type TipoAvariaV3,
} from "@/lib/operacoes-v3/prova-entrada-model";
import type { ChecklistEstadoV3 } from "@/lib/operacoes-v3/workspace-model";
import { patchTocadoCredenciais, patchTocadoIdentificacao, seedEntradaEditor, type EntradaCredenciaisEditorV4 } from "@/lib/operacoes-v4/entrada-form";
import { useProvaEntradaV3, type ProvaEntradaV3Actions } from "../../hooks/use-prova-entrada-v3";
import { comprimirImagemV3 } from "../../lib/comprimir-imagem";
import { PatternPadV3 } from "../PatternPadV3";
import { SignaturePadV3 } from "../SignaturePadV3";
import { ButtonV3 } from "../UiV3";
import { SenhaGuardada, useMostrarPorPouco } from "./SenhaGuardada";
import { botaoCls, Campo, campoCls, Cartao, Colunas, Dado, Erro, Vazio } from "./partes";

/** O que o cabeçalho e o Resumo pedem para esta aba. */
export interface EntradaRef {
  tirarFoto: () => void;
  assinar: () => void;
}

const ESTADOS: ChecklistEstadoV3[] = ["ok", "ruim", "nao_testado"];
const FOTOS: { categoria: CategoriaFotoV3; label: string }[] = [
  { categoria: "frontal", label: "Frente" },
  { categoria: "traseira", label: "Verso" },
  { categoria: "lateral", label: "Lado" },
  { categoria: "defeito", label: "Defeito" },
];

export function EntradaOS({
  ref,
  os,
  storeId,
  onChanged,
  notificar,
  salvarLista,
  salvandoLista,
  erroLista,
}: {
  ref?: Ref<EntradaRef>;
  os: OrdemServico;
  storeId: string | null;
  onChanged: () => void;
  notificar: (msg: string) => void;
  salvarLista: (mudancas: MudancasEntradaV3) => Promise<boolean>;
  salvandoLista: boolean;
  erroLista: string | null;
}) {
  const acoes = useProvaEntradaV3(storeId, os.id, onChanged);
  const prova = lerProvaEntradaV3(os);
  const [assinando, setAssinando] = useState(false);
  const [preparandoFoto, setPreparandoFoto] = useState(false);
  const arquivoRef = useRef<HTMLInputElement>(null);
  const categoriaRef = useRef<CategoriaFotoV3>("frontal");
  const assinaturaRef = useRef<HTMLDivElement>(null);

  const cheio = prova.fotos.length >= FOTO_MAX_V3;
  const ocupadoFoto = preparandoFoto || acoes.pending === "foto" || acoes.pending === "removerFoto";
  const proximaCategoria = () => FOTOS.find((f) => !prova.fotos.some((p) => p.categoria === f.categoria))?.categoria ?? "defeito";

  const escolherFoto = (categoria: CategoriaFotoV3) => {
    if (cheio) {
      notificar(`Esta O.S. já tem ${FOTO_MAX_V3} fotos. Apague uma para tirar outra.`);
      return;
    }
    categoriaRef.current = categoria;
    arquivoRef.current?.click();
  };
  const abrirAssinatura = () => {
    setAssinando(true);
    window.requestAnimationFrame(() => assinaturaRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }));
  };
  useImperativeHandle(ref, () => ({ tirarFoto: () => escolherFoto(proximaCategoria()), assinar: abrirAssinatura }));

  const enviarFoto = async (arquivo: File | undefined) => {
    if (!arquivo) return;
    setPreparandoFoto(true);
    try {
      const dataUrl = await comprimirImagemV3(arquivo);
      if (await acoes.adicionarFoto({ categoria: categoriaRef.current, nome: arquivo.name, dataUrl })) notificar("Foto guardada.");
    } catch (e) {
      notificar(e instanceof Error ? e.message : "Não foi possível abrir a imagem.");
    } finally {
      setPreparandoFoto(false);
      if (arquivoRef.current) arquivoRef.current.value = "";
    }
  };
  const apagarFoto = async (id: string) => {
    if (window.confirm("Apagar esta foto?") && (await acoes.removerFoto(id))) notificar("Foto apagada.");
  };
  const guardarAssinatura = async (dataUrl: string) => {
    if (await acoes.salvarAssinaturaCliente(dataUrl, os.cliente?.nome)) {
      setAssinando(false);
      notificar("Assinatura guardada.");
    }
  };

  const semFoto = FOTOS.filter((f) => f.categoria === "defeito" || !prova.fotos.some((p) => p.categoria === f.categoria));

  return (
    <>
      <input ref={arquivoRef} type="file" accept="image/*" capture="environment" className="hidden" aria-hidden tabIndex={-1} onChange={(e) => void enviarFoto(e.target.files?.[0])} />
      <div className="mb-3 grid grid-cols-2 gap-2.5 sm:hidden">
        <ButtonV3 variant="primary" className="h-12 rounded-[10px] font-semibold" disabled={ocupadoFoto} onClick={() => escolherFoto(proximaCategoria())}>
          <Camera className="h-[18px] w-[18px]" aria-hidden /> Tirar fotos
        </ButtonV3>
        <ButtonV3 variant="outline" className="h-12 rounded-[10px] font-semibold" onClick={abrirAssinatura}>
          <PenLine className="h-[18px] w-[18px]" aria-hidden /> Pegar assinatura
        </ButtonV3>
      </div>
      <Colunas
        principal={
          <>
            <ListaEntrada os={os} salvar={salvarLista} salvando={salvandoLista} erro={erroLista} notificar={notificar} />
            <Identificacao os={os} acoes={acoes} notificar={notificar} />
          </>
        }
        lado={
          <>
            <Cartao titulo="Fotos" lado={prova.fotos.length > 0 ? <span className="text-[13px] text-[var(--ops-v3-muted)]">{prova.fotos.length} de {FOTO_MAX_V3}</span> : null}>
              <div className="grid grid-cols-3 gap-2.5">
                {prova.fotos.map((f) => {
                  const label = FOTOS.find((c) => c.categoria === f.categoria)?.label ?? "Foto";
                  return (
                    <figure key={f.id} className="relative min-w-0 overflow-hidden rounded-[10px] border border-[var(--ops-v3-line)]">
                      <a href={f.dataUrl} download={f.nome || `${label}.jpg`} title="Baixar a foto">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={f.dataUrl} alt={`Foto da entrada: ${label}`} className="h-[92px] w-full object-cover" />
                      </a>
                      <figcaption className="flex items-center justify-between gap-1 bg-[var(--ops-v3-surface)] py-0.5 pl-2 text-[13px] text-[var(--ops-v3-ink)]">
                        <span className="min-w-0 truncate">{label}</span>
                        <button type="button" disabled={ocupadoFoto} onClick={() => void apagarFoto(f.id)} aria-label={`Apagar foto: ${label}`} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--ops-v3-muted)] hover:text-[var(--ops-v3-danger-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
                          <Trash2 className="h-4 w-4" aria-hidden />
                        </button>
                      </figcaption>
                    </figure>
                  );
                })}
                {cheio
                  ? null
                  : semFoto.map((f) => (
                      <button
                        key={f.categoria}
                        type="button"
                        disabled={ocupadoFoto}
                        onClick={() => escolherFoto(f.categoria)}
                        className="flex h-[92px] min-w-0 flex-col items-center justify-center gap-1.5 rounded-[10px] border border-dashed border-[var(--ops-v3-faint)] bg-[var(--ops-v3-soft)] text-[13px] font-medium text-[var(--ops-v3-body)] hover:border-[var(--ops-v3-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-60"
                      >
                        {ocupadoFoto && categoriaRef.current === f.categoria ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : <Camera className="h-5 w-5" aria-hidden />}
                        {f.label}
                      </button>
                    ))}
              </div>
            </Cartao>

            <Marcas os={os} acoes={acoes} notificar={notificar} />
            <JuntoESenha os={os} acoes={acoes} notificar={notificar} />

            <Cartao
              titulo="Assinatura"
              lado={
                assinando ? null : (
                  <ButtonV3 variant="outline" className={botaoCls} onClick={abrirAssinatura}>
                    <PenLine className="h-4 w-4" aria-hidden /> {prova.assinaturaCliente ? "Assinar de novo" : "Pegar assinatura"}
                  </ButtonV3>
                )
              }
            >
              <div ref={assinaturaRef} className="flex min-w-0 flex-col gap-3">
                {prova.assinaturaCliente ? (
                  <div>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={prova.assinaturaCliente.dataUrl} alt="Assinatura do cliente na entrada" className="h-16 rounded-lg border border-[var(--ops-v3-line)] bg-white object-contain px-2" />
                    <p className="mt-1 text-[13px] text-[var(--ops-v3-muted)]">{[prova.assinaturaCliente.por, dataCurtaV3(prova.assinaturaCliente.criadoEm)].filter(Boolean).join(", ")}</p>
                  </div>
                ) : assinando ? null : (
                  <Vazio>O cliente ainda não assinou.</Vazio>
                )}
                {assinando ? (
                  <>
                    <SignaturePadV3 onSave={guardarAssinatura} salvando={acoes.pending === "assinatura"} label="Salvar assinatura" hint="O cliente assina confirmando a entrada." />
                    <ButtonV3 variant="ghost" className={`${botaoCls} self-start`} onClick={() => setAssinando(false)}>
                      Agora não
                    </ButtonV3>
                  </>
                ) : null}
              </div>
            </Cartao>
            <Erro>{acoes.error}</Erro>
          </>
        }
      />
    </>
  );
}

// ----------------------------------------------------------------------------

function ListaEntrada({ os, salvar, salvando, erro, notificar }: { os: OrdemServico; salvar: (m: MudancasEntradaV3) => Promise<boolean>; salvando: boolean; erro: string | null; notificar: (msg: string) => void }) {
  const [mudancas, setMudancas] = useState<MudancasEntradaV3>({});
  const gravados = lerEntradaUnicaV3(os);
  const itens = gravados.map((i) => ({ ...i, estado: mudancas[i.id] ?? i.estado }));
  const { conferidos, total } = contarEntradaV3(itens);
  const n = Object.keys(mudancas).length;

  const marcar = (id: string, estado: ChecklistEstadoV3) =>
    setMudancas((m) => {
      const { [id]: _antes, ...resto } = m;
      return gravados.find((i) => i.id === id)?.estado === estado ? resto : { ...resto, [id]: estado };
    });
  const guardar = async () => {
    if (await salvar(mudancas)) {
      setMudancas({});
      notificar("Lista de entrada salva.");
    }
  };
  const condicao = (os as { aberturaV3?: { condicaoAparelho?: unknown } }).aberturaV3?.condicaoAparelho;

  return (
    <Cartao titulo="Como o aparelho chegou" lado={<span className="text-[13px] text-[var(--ops-v3-muted)]">{conferidos} de {total}<span className="max-sm:sr-only"> conferidos</span></span>}>
      {typeof condicao === "string" && condicao.trim() ? (
        <dl>
          <Dado rotulo="Anotado na abertura">{condicao}</Dado>
        </dl>
      ) : null}
      <div className="grid min-w-0 gap-x-7 @2xl:grid-cols-2">
        {itens.map((i) => (
          <fieldset key={i.id} className="flex min-w-0 items-center justify-between gap-2.5 border-b border-[var(--ops-v3-line)] py-1.5">
            <legend className="sr-only">{i.label}</legend>
            <span aria-hidden className="min-w-0 text-[15px] text-[var(--ops-v3-ink)] sm:text-sm">
              {i.label}
              {i.ausente || i.obs ? <span className="block text-[13px] text-[var(--ops-v3-muted)]">{[i.ausente ? "Não veio" : "", i.obs].filter(Boolean).join(". ")}</span> : null}
            </span>
            <span className="flex shrink-0 rounded-[10px] bg-[var(--ops-v3-muted-bg-2)] p-0.5">
              {ESTADOS.map((e) => (
                <label key={e} className="relative cursor-pointer">
                  <input type="radio" name={`entrada-${os.id}-${i.id}`} value={e} checked={i.estado === e} disabled={salvando} onChange={() => marcar(i.id, e)} className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0" />
                  <span
                    className={cn(
                      "flex h-10 items-center rounded-[9px] border border-transparent px-2 text-[13px] @2xl:px-1.5 text-[var(--ops-v3-muted)] peer-checked:font-semibold peer-focus-visible:ring-2 peer-focus-visible:ring-ring/60 sm:h-[30px]",
                      e === "ruim"
                        ? "peer-checked:border-[var(--ops-v3-danger-bd)] peer-checked:bg-[var(--ops-v3-danger-bg)] peer-checked:text-[var(--ops-v3-danger-fg)]"
                        : "peer-checked:border-[var(--ops-v3-faint)] peer-checked:bg-[var(--ops-v3-surface)] peer-checked:text-[var(--ops-v3-ink)]",
                    )}
                  >
                    {ESTADO_ENTRADA_LABEL_V3[e]}
                  </span>
                </label>
              ))}
            </span>
          </fieldset>
        ))}
      </div>
      <Erro>{n > 0 ? erro : null}</Erro>
      {n > 0 ? (
        <div className="sticky bottom-[84px] z-10 flex flex-wrap items-center gap-2.5 rounded-[12px] border border-[var(--ops-v3-line)] bg-[var(--ops-v3-surface)] p-2.5 shadow-md sm:bottom-3">
          <span role="status" className="min-w-0 flex-1 pl-1 text-sm text-[var(--ops-v3-body)]">
            {n === 1 ? "1 mudança para salvar" : `${n} mudanças para salvar`}
          </span>
          <ButtonV3 variant="ghost" className={botaoCls} disabled={salvando} onClick={() => setMudancas({})}>
            Descartar
          </ButtonV3>
          <ButtonV3 variant="primary" className={botaoCls} disabled={salvando} onClick={() => void guardar()}>
            {salvando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null} Salvar lista
          </ButtonV3>
        </div>
      ) : null}
    </Cartao>
  );
}

function AcoesEdicao({ salvando, onSalvar, onCancelar, rotulo = "Salvar" }: { salvando: boolean; onSalvar: () => void; onCancelar: () => void; rotulo?: string }) {
  return (
    <div className="flex flex-wrap gap-2.5">
      <ButtonV3 variant="primary" className={botaoCls} disabled={salvando} onClick={onSalvar}>
        {salvando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null} {rotulo}
      </ButtonV3>
      <ButtonV3 variant="ghost" className={botaoCls} disabled={salvando} onClick={onCancelar}>
        Cancelar
      </ButtonV3>
    </div>
  );
}

type DoCartao = { os: OrdemServico; acoes: ProvaEntradaV3Actions; notificar: (msg: string) => void };

const BotaoAlterar = ({ onClick }: { onClick: () => void }) => (
  <ButtonV3 variant="outline" className={botaoCls} onClick={onClick}>
    Alterar
  </ButtonV3>
);

function Marcas({ os, acoes, notificar }: DoCartao) {
  const atuais = lerProvaEntradaV3(os).avarias;
  // `vistas` é o que estava gravado quando a pessoa começou a alterar.
  const [edicao, setEdicao] = useState<{ vistas: AvariaV3[]; lista: AvariaV3[] } | null>(null);
  const [nova, setNova] = useState<{ tipo: TipoAvariaV3; local: string; descricao: string }>({ tipo: "risco", local: "", descricao: "" });

  const comNova = (lista: AvariaV3[]): AvariaV3[] =>
    nova.local.trim() ? [...lista, { id: crypto.randomUUID(), tipo: nova.tipo, local: nova.local.trim(), descricao: nova.descricao.trim() || undefined }] : lista;
  const limparNova = () => setNova({ tipo: "risco", local: "", descricao: "" });
  const adicionar = () => {
    if (!nova.local.trim()) {
      notificar("Escreva onde está a marca.");
      return;
    }
    setEdicao((e) => (e ? { ...e, lista: comNova(e.lista) } : e));
    limparNova();
  };
  const salvar = async () => {
    if (!edicao) return;
    // O que ficou escrito nos campos e não foi adicionado também entra.
    if (await acoes.salvarAvarias(comNova(edicao.lista), edicao.vistas)) {
      setEdicao(null);
      limparNova();
      notificar("Marcas e avarias salvas.");
    }
  };

  return (
    <Cartao titulo="Marcas e avarias" lado={edicao ? null : <BotaoAlterar onClick={() => setEdicao({ vistas: atuais, lista: atuais })} />}>
      {edicao ? (
        <>
          {edicao.lista.length > 0 ? (
            <ul className="flex flex-col">
              {edicao.lista.map((a) => (
                <li key={a.id} className="flex min-w-0 items-center justify-between gap-2 border-b border-[var(--ops-v3-line)] py-1 text-sm text-[var(--ops-v3-ink)]">
                  <span className="min-w-0 break-words">{textoAvaria(a)}</span>
                  <button type="button" aria-label={`Tirar: ${textoAvaria(a)}`} onClick={() => setEdicao({ ...edicao, lista: edicao.lista.filter((x) => x.id !== a.id) })} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-[var(--ops-v3-muted)] hover:text-[var(--ops-v3-danger-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="grid min-w-0 grid-cols-2 gap-3">
            <Campo rotulo="O que é">
              <select className={campoCls} value={nova.tipo} onChange={(e) => setNova({ ...nova, tipo: e.target.value as TipoAvariaV3 })}>
                {TIPOS_AVARIA_V3.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </Campo>
            <Campo rotulo="Onde">
              <input className={campoCls} value={nova.local} maxLength={80} placeholder="Canto de cima" onChange={(e) => setNova({ ...nova, local: e.target.value })} />
            </Campo>
            <Campo rotulo="Detalhe" className="col-span-2">
              <input className={campoCls} value={nova.descricao} maxLength={160} placeholder="Opcional" onChange={(e) => setNova({ ...nova, descricao: e.target.value })} />
            </Campo>
          </div>
          <ButtonV3 variant="outline" className={`${botaoCls} self-start`} onClick={adicionar}>
            Adicionar outra
          </ButtonV3>
          <AcoesEdicao
            salvando={acoes.pending === "avarias"}
            onSalvar={() => void salvar()}
            onCancelar={() => {
              setEdicao(null);
              limparNova();
            }}
          />
        </>
      ) : atuais.length > 0 ? (
        <ul className="flex flex-col gap-1 text-sm text-[var(--ops-v3-ink)]">
          {atuais.map((a) => (
            <li key={a.id} className="break-words">
              {textoAvaria(a)}
            </li>
          ))}
        </ul>
      ) : (
        <Vazio>Nenhuma marca anotada.</Vazio>
      )}
    </Cartao>
  );
}

const textoAvaria = (a: AvariaV3): string => `${tipoAvariaLabelV3(a.tipo)}: ${a.local}${a.descricao ? ` (${a.descricao})` : ""}`;

function JuntoESenha({ os, acoes, notificar }: DoCartao) {
  const [edicao, setEdicao] = useState<{ base: { credenciais: EntradaCredenciaisEditorV4; acessorios: AcessorioEntradaV3[] }; credenciais: CredenciaisEntradaV3; acessorios: AcessorioEntradaV3[] } | null>(null);
  const [visivel, alternar] = useMostrarPorPouco();
  const junto = deixouJuntoV3(os);

  const abrir = () => {
    const base = seedEntradaEditor(os);
    const { faceId, biometria, ...textos } = base.credenciais;
    setEdicao({ base, acessorios: base.acessorios, credenciais: { ...textos, ...(faceId === null ? {} : { faceId }), ...(biometria === null ? {} : { biometria }) } });
  };
  const mudar = (patch: Partial<CredenciaisEntradaV3>) => setEdicao((e) => (e ? { ...e, credenciais: { ...e.credenciais, ...patch } } : e));
  const salvar = async () => {
    if (!edicao) return;
    const mudouJunto = edicao.acessorios.some((a) => edicao.base.acessorios.find((b) => b.id === a.id)?.presente !== a.presente);
    if (mudouJunto && !(await acoes.salvarAcessorios(edicao.acessorios, edicao.base.acessorios))) return;
    const senha = patchTocadoCredenciais(edicao.credenciais, edicao.base.credenciais);
    if ((Object.keys(senha.valores).length > 0 || senha.limpar.length > 0) && !(await acoes.salvarCredenciais(senha))) {
      // O que veio junto já foi gravado: a nova tentativa parte daí.
      setEdicao((e) => (e ? { ...e, base: { ...e.base, acessorios: e.acessorios } } : e));
      return;
    }
    setEdicao(null);
    notificar("Salvo.");
  };

  const tipo = visivel ? "text" : "password";
  const segredo = (rotulo: string, campo: "pin" | "senha" | "contaGoogle" | "contaApple", maxLength: number) => (
    <Campo rotulo={rotulo}>
      <input className={campoCls} type={tipo} autoComplete="off" data-1p-ignore data-lpignore="true" maxLength={maxLength} value={edicao?.credenciais[campo] ?? ""} onChange={(e) => mudar({ [campo]: e.target.value })} />
    </Campo>
  );

  return (
    <Cartao titulo="Deixou junto e senha" lado={edicao ? null : <BotaoAlterar onClick={abrir} />}>
      {edicao ? (
        <>
          <fieldset className="grid min-w-0 grid-cols-2 gap-x-3">
            <legend className="mb-1 text-[13px] text-[var(--ops-v3-body)]">Deixou junto</legend>
            {edicao.acessorios.map((a) => (
              <label key={a.id} className="flex min-h-10 min-w-0 cursor-pointer items-center gap-2.5 text-sm text-[var(--ops-v3-ink)]">
                <input
                  type="checkbox"
                  className="h-[18px] w-[18px] shrink-0 accent-[var(--ops-v3-action)]"
                  checked={a.presente}
                  onChange={() => setEdicao({ ...edicao, acessorios: edicao.acessorios.map((x) => (x.id === a.id ? { ...x, presente: !x.presente } : x)) })}
                />
                {acessorioEntradaLabelV3(a.id)}
              </label>
            ))}
          </fieldset>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] text-[var(--ops-v3-body)]">Senhas do aparelho</span>
            <ButtonV3 variant="ghost" className="font-semibold" aria-pressed={visivel} onClick={alternar}>
              {visivel ? "Esconder" : "Mostrar"}
            </ButtonV3>
          </div>
          <div className="grid min-w-0 grid-cols-2 gap-3">
            <Campo rotulo="Tipo de senha">
              <select className={campoCls} value={edicao.credenciais.senhaTipo ?? "numerica"} onChange={(e) => {
                  // Senha digitada não vira desenho, nem o contrário: outro tipo começa vazio, e voltar traz a guardada.
                  const senhaTipo = e.target.value as SenhaTipoV3;
                  const { base } = edicao;
                  mudar({ senhaTipo, senha: senhaTipo === (base.credenciais.senhaTipo ?? "numerica") ? base.credenciais.senha : "" });
                }}>
                <option value="numerica">Números</option>
                <option value="texto">Letras e números</option>
                <option value="padrao">Desenho</option>
              </select>
            </Campo>
            {edicao.credenciais.senhaTipo === "padrao" ? null : segredo("Senha", "senha", 60)}
            {segredo("PIN", "pin", 20)}
            {segredo("Conta Google", "contaGoogle", 120)}
            {segredo("Conta Apple", "contaApple", 120)}
          </div>
          {edicao.credenciais.senhaTipo === "padrao" ? <PatternPadV3 value={edicao.credenciais.senha ?? ""} onChange={(senha) => mudar({ senha })} masked={!visivel} onToggleMask={alternar} /> : null}
          <div className="flex flex-wrap gap-x-6">
            {(["faceId", "biometria"] as const).map((campo) => (
              <label key={campo} className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm text-[var(--ops-v3-ink)]">
                <input type="checkbox" className="h-[18px] w-[18px] accent-[var(--ops-v3-action)]" checked={edicao.credenciais[campo] === true} onChange={(e) => mudar({ [campo]: e.target.checked })} />
                {campo === "faceId" ? "Usa Face ID" : "Usa digital"}
              </label>
            ))}
          </div>
          <p className="text-[13px] text-[var(--ops-v3-muted)]">A senha nunca sai impressa nem vai para o cliente.</p>
          <AcoesEdicao salvando={acoes.pending === "acessorios" || acoes.pending === "credenciais"} onSalvar={() => void salvar()} onCancelar={() => setEdicao(null)} />
        </>
      ) : (
        <dl className="grid grid-cols-2 gap-x-5 gap-y-3.5">
          <Dado rotulo="Deixou junto">{junto.join(", ") || <span className="font-normal text-[var(--ops-v3-muted)]">Nada anotado</span>}</Dado>
          <SenhaGuardada credenciais={lerProvaEntradaV3(os).credenciais} />
        </dl>
      )}
    </Cartao>
  );
}

const CAMPOS_IDENTIFICACAO: { campo: keyof IdentificacaoV3; label: string; maxLength: number }[] = [
  { campo: "modelo", label: "Modelo", maxLength: 60 },
  { campo: "cor", label: "Cor", maxLength: 30 },
  { campo: "imei", label: "IMEI", maxLength: 40 },
  { campo: "serial", label: "Número de série", maxLength: 40 },
  { campo: "operadora", label: "Operadora", maxLength: 30 },
];

function Identificacao({ os, acoes, notificar }: DoCartao) {
  const [edicao, setEdicao] = useState<{ base: Required<IdentificacaoV3>; valores: IdentificacaoV3 } | null>(null);
  const atual = seedEntradaEditor(os).identificacao as Required<IdentificacaoV3>;

  const salvar = async () => {
    if (!edicao) return;
    const mudou = patchTocadoIdentificacao(edicao.valores, edicao.base);
    if (Object.keys(mudou.valores).length === 0 && mudou.limpar.length === 0) {
      setEdicao(null);
      return;
    }
    if (await acoes.salvarIdentificacao(mudou)) {
      setEdicao(null);
      notificar("Dados do aparelho salvos.");
    }
  };

  return (
    <Cartao titulo="Dados do aparelho" lado={edicao ? null : <BotaoAlterar onClick={() => setEdicao({ base: atual, valores: atual })} />}>
      {edicao ? (
        <>
          <div className="grid min-w-0 grid-cols-1 gap-3 @md:grid-cols-2">
            {CAMPOS_IDENTIFICACAO.map(({ campo, label, maxLength }) => (
              <Campo key={campo} rotulo={label}>
                <input className={campoCls} value={edicao.valores[campo] ?? ""} maxLength={maxLength} list={campo === "operadora" ? "os-operadoras" : undefined} onChange={(e) => setEdicao({ ...edicao, valores: { ...edicao.valores, [campo]: e.target.value } })} />
              </Campo>
            ))}
            <datalist id="os-operadoras">
              {OPERADORAS_V3.map((o) => (
                <option key={o} value={o} />
              ))}
            </datalist>
          </div>
          <AcoesEdicao salvando={acoes.pending === "identificacao"} onSalvar={() => void salvar()} onCancelar={() => setEdicao(null)} />
        </>
      ) : (
        <dl className="grid grid-cols-2 gap-x-5 gap-y-3.5 @xl:grid-cols-3">
          {CAMPOS_IDENTIFICACAO.map(({ campo, label }) => (
            <Dado key={campo} rotulo={label}>
              {atual[campo]}
            </Dado>
          ))}
        </dl>
      )}
    </Cartao>
  );
}

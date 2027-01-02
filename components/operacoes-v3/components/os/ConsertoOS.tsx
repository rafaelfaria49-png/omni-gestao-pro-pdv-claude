"use client";

// Aba "Conserto": diagnóstico, testes antes de entregar e a situação na bancada.

import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { CHECKLIST_TECNICO_PADRAO, type OrdemServico } from "@/types/os";
import { LOCAL_FISICO_V3, type NovaOSLocalFisicoV3 } from "@/lib/operacoes-v3/dados-basicos-model";
import { linhaKind, orcamentoRealV3, type PecaV3 } from "@/lib/operacoes-v3/orcamento-model";
import { dataCurtaV3, prazoTextoV3 } from "@/lib/operacoes-v3/os-abas-model";
import { definirLocalFisicoV3ComResultado, salvarChecklistTecnicoV3ComResultado } from "@/lib/operacoes-v3/acoes-tela-resultado-actions";
import { lerPrioridadeV3, PRIORIDADE_META_V3, PRIORIDADES_V3, tecnicosConhecidosV3, type PrioridadeV3 } from "@/lib/operacoes-v3/producao-model";
import { lerDiagnosticoV3, lerRecepcaoV3 } from "@/lib/operacoes-v3/workspace-model";
import { createChecklistBurstSaver, toggleChecklistTecnicoItem } from "@/lib/operacoes-v4/checklist-tecnico-burst";
import { mensagemErroCadastro } from "@/lib/cadastros/nome-cadastro";
import { useProducaoV3 } from "../../hooks/use-producao-v3";
import { valorOuErroV3 } from "../../lib/resultado";
import { ButtonV3 } from "../UiV3";
import { botaoCls, Campo, campoCls, Cartao, Colunas, Erro, linkCls, Vazio } from "./partes";

type Diagnostico = { inicial: string; causa: string; solucao: string; final: string };

const CAMPOS_DIAGNOSTICO: { campo: keyof Diagnostico; label: string; dica: string }[] = [
  { campo: "inicial", label: "O que a bancada encontrou", dica: "Tela e toque quebrados. Placa e bateria em bom estado." },
  { campo: "causa", label: "Causa provável", dica: "Queda" },
  { campo: "solucao", label: "O que vai ser feito", dica: "Trocar a tela completa e testar o toque." },
  { campo: "final", label: "Como ficou depois do conserto", dica: "Preencha ao terminar" },
];

interface Props {
  os: OrdemServico;
  storeId: string | null;
  ordens: OrdemServico[];
  onChanged: () => void;
  notificar: (msg: string) => void;
  salvarDiagnostico: (d: Diagnostico) => Promise<boolean>;
  salvandoDiagnostico: boolean;
  erroDiagnostico: string | null;
  onVerValores: () => void;
  onCorrigirDatas: () => void;
}

export function ConsertoOS(props: Props) {
  return (
    <Colunas
      principal={
        <>
          <DiagnosticoOS {...props} />
          <TestesOS {...props} />
        </>
      }
      lado={
        <>
          <NaBancada {...props} />
          <PecasEServicos {...props} />
        </>
      }
    />
  );
}

function DiagnosticoOS({ os, notificar, salvarDiagnostico, salvandoDiagnostico, erroDiagnostico }: Props) {
  const gravado = lerDiagnosticoV3(os);
  // null = nada digitado: a tela mostra o que está gravado, mesmo depois de recarregar.
  const [rascunho, setRascunho] = useState<Diagnostico | null>(null);
  const valores: Diagnostico = rascunho ?? gravado;
  const { inicial, causa, solucao, final } = valores;

  const salvar = async () => {
    if (await salvarDiagnostico({ inicial, causa, solucao, final })) {
      setRascunho(null);
      notificar("Diagnóstico salvo.");
    }
  };

  return (
    <Cartao
      titulo="Diagnóstico"
      lado={gravado.atualizadoEm ? <span className="text-[13px] text-[var(--ops-v3-muted)]">{["Salvo", dataCurtaV3(gravado.atualizadoEm), gravado.atualizadoPor ? `por ${gravado.atualizadoPor}` : ""].filter(Boolean).join(" ")}</span> : null}
    >
      {CAMPOS_DIAGNOSTICO.map(({ campo, label, dica }) => (
        <Campo key={campo} rotulo={label}>
          <textarea className={`${campoCls} block resize-y`} rows={2} maxLength={1200} placeholder={dica} value={valores[campo]} onChange={(e) => setRascunho({ inicial, causa, solucao, final, [campo]: e.target.value })} />
        </Campo>
      ))}
      <Erro>{rascunho ? erroDiagnostico : null}</Erro>
      <div className="flex flex-wrap gap-2.5">
        <ButtonV3 variant="primary" className={botaoCls} disabled={!rascunho || salvandoDiagnostico} onClick={() => void salvar()}>
          {salvandoDiagnostico ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null} Salvar diagnóstico
        </ButtonV3>
        {rascunho ? (
          <ButtonV3 variant="ghost" className={botaoCls} disabled={salvandoDiagnostico} onClick={() => setRascunho(null)}>
            Descartar
          </ButtonV3>
        ) : null}
      </div>
    </Cartao>
  );
}

type ItemTeste = { id: string; label: string; ok: boolean };

const LABEL_TESTE: Record<string, string> = {
  liga: "Liga",
  touch_ok: "Toque",
  biometria_ok: "Biometria",
  camera_ok: "Câmeras",
  wifi_ok: "Wi-Fi",
  bluetooth_ok: "Bluetooth",
  carregando_ok: "Carregamento",
};

function TestesOS({ os, storeId, onChanged, notificar }: Props) {
  const gravados: ItemTeste[] = os.checklistTecnico?.length ? os.checklistTecnico : CHECKLIST_TECNICO_PADRAO.map((i) => ({ ...i, ok: false }));
  // O que foi marcado aqui aparece na hora; vale até a gravação terminar.
  const [marcados, setMarcados] = useState<ItemTeste[] | null>(null);
  const itens = marcados ?? gravados;
  const atual = useRef({ storeId, osId: os.id });
  useEffect(() => {
    atual.current = { storeId, osId: os.id };
  });
  // Marcar vários seguidos grava sempre o último estado, sem perder clique.
  const [fila] = useState(() =>
    createChecklistBurstSaver<ItemTeste[]>(async (lista) => {
      const { storeId: loja, osId } = atual.current;
      if (loja) valorOuErroV3(await salvarChecklistTecnicoV3ComResultado(loja, osId, lista));
    }),
  );

  const marcar = async (id: string) => {
    if (!storeId) return;
    const lista = toggleChecklistTecnicoItem(itens, id);
    setMarcados(lista);
    try {
      await fila.submit(lista);
      if (!fila.pending) onChanged();
    } catch (e) {
      setMarcados(null);
      notificar(mensagemErroCadastro(e, "Não foi possível salvar o teste. Tente de novo."));
    }
  };

  const feitos = itens.filter((i) => i.ok).length;
  return (
    <Cartao
      titulo="Testes antes de entregar"
      lado={
        <span className="text-[13px] text-[var(--ops-v3-muted)]">
          {feitos} de {itens.length} feitos
        </span>
      }
    >
      <div className="grid grid-cols-2 gap-x-5 @xl:grid-cols-3">
        {itens.map((i) => (
          <label key={i.id} className="flex min-h-11 min-w-0 cursor-pointer items-center gap-2.5 text-sm text-[var(--ops-v3-ink)] sm:min-h-10">
            <input type="checkbox" className="h-[18px] w-[18px] shrink-0 accent-[var(--ops-v3-action)]" checked={i.ok} onChange={() => void marcar(i.id)} />
            <span className="min-w-0 break-words">{LABEL_TESTE[i.id] ?? i.label}</span>
          </label>
        ))}
      </div>
    </Cartao>
  );
}

function NaBancada({ os, storeId, ordens, onChanged, notificar, onCorrigirDatas }: Props) {
  const { pending, error, atribuirTecnico, removerTecnico, definirPrioridade } = useProducaoV3(storeId, os.id, onChanged);
  const atual = os.tecnico?.nome ?? "";
  const [nome, setNome] = useState<string | null>(null);
  const [mudandoLocal, setMudandoLocal] = useState(false);
  const recepcao = lerRecepcaoV3(os);
  const prazo = prazoTextoV3(os);
  const mudou = nome !== null && nome.trim() !== atual;

  const salvarTecnico = async () => {
    if (nome === null) return;
    const novo = nome.trim();
    if (novo ? await atribuirTecnico(novo) : await removerTecnico()) {
      setNome(null);
      notificar(novo ? `Técnico: ${novo}.` : "O.S. sem técnico.");
    }
  };
  const mudarPrioridade = async (p: PrioridadeV3) => {
    if (await definirPrioridade(p)) notificar(`Prioridade: ${PRIORIDADE_META_V3[p].label}.`);
  };
  const mudarLocal = async (local: NovaOSLocalFisicoV3) => {
    if (!storeId) return;
    setMudandoLocal(true);
    try {
      valorOuErroV3(await definirLocalFisicoV3ComResultado(storeId, os.id, local));
      onChanged();
      notificar("Lugar do aparelho salvo.");
    } catch (e) {
      notificar(mensagemErroCadastro(e, "Não foi possível salvar o lugar do aparelho."));
    } finally {
      setMudandoLocal(false);
    }
  };

  return (
    <Cartao titulo="Na bancada">
      <div className="grid min-w-0 grid-cols-2 gap-3">
        <Campo rotulo="Técnico" className="col-span-2">
          <span className="flex min-w-0 gap-2">
            <input
              className={campoCls}
              list="os-tecnicos"
              placeholder="Nome do técnico"
              value={nome ?? atual}
              onChange={(e) => setNome(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && mudou) void salvarTecnico();
              }}
            />
            {mudou ? (
              <ButtonV3 variant="primary" className="h-11 rounded-[10px] px-3.5 font-semibold" disabled={pending === "tecnico"} onClick={() => void salvarTecnico()}>
                {pending === "tecnico" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null} {nome.trim() ? "Salvar" : "Tirar"}
              </ButtonV3>
            ) : null}
          </span>
        </Campo>
        <datalist id="os-tecnicos">
          {tecnicosConhecidosV3(ordens).map((t) => (
            <option key={t.id} value={t.nome} />
          ))}
        </datalist>
        <Campo rotulo="Prioridade">
          <select className={campoCls} value={lerPrioridadeV3(os)} disabled={pending === "prioridade"} onChange={(e) => void mudarPrioridade(e.target.value as PrioridadeV3)}>
            {PRIORIDADES_V3.map((p) => (
              <option key={p} value={p}>
                {PRIORIDADE_META_V3[p].label}
              </option>
            ))}
          </select>
        </Campo>
        <Campo rotulo="Está guardado em">
          <select className={campoCls} value={recepcao.localFisico ?? ""} disabled={mudandoLocal} onChange={(e) => void mudarLocal(e.target.value as NovaOSLocalFisicoV3)}>
            {recepcao.localFisico && LOCAL_FISICO_V3.some((l) => l.value === recepcao.localFisico) ? null : (
              <option value={recepcao.localFisico ?? ""} disabled>
                {recepcao.localFisico || "Escolha"}
              </option>
            )}
            {LOCAL_FISICO_V3.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </Campo>
        <div className="col-span-2 flex min-w-0 items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[13px] text-[var(--ops-v3-body)]">Prazo</p>
            <p className="mt-0.5 text-sm font-medium text-[var(--ops-v3-ink)]">{prazo || "Sem prazo"}</p>
          </div>
          <button type="button" className={linkCls} onClick={onCorrigirDatas}>
            {prazo ? "Mudar prazo" : "Definir prazo"}
          </button>
        </div>
      </div>
      <Erro>{error}</Erro>
    </Cartao>
  );
}

function PecasEServicos({ os, onVerValores }: Props) {
  const orc = orcamentoRealV3(os);
  const servicos = orc?.servicos ?? [];
  const pecas: PecaV3[] = orc?.pecas ?? (os.pecas as PecaV3[] | undefined) ?? [];
  const marca = (linha: Parameters<typeof linhaKind>[0]) => ({ cobrado: "", brinde: " (brinde)", interno: " (uso da loja)" })[linhaKind(linha)];
  const linhas = [
    ...pecas.map((p) => ({ id: p.id, texto: `${p.nome || "Peça"}, ${p.quantidade} ${p.quantidade === 1 ? "unidade" : "unidades"}${marca(p)}` })),
    ...servicos.map((s) => ({ id: s.id, texto: `${s.descricao || "Serviço"}${marca(s)}` })),
  ];
  return (
    <Cartao titulo="Peças e serviços">
      {linhas.length > 0 ? (
        <ul className="flex flex-col">
          {linhas.map((l) => (
            <li key={l.id} className="break-words border-b border-[var(--ops-v3-line)] py-2 text-sm text-[var(--ops-v3-ink)] first:pt-0 last:border-0">
              {l.texto}
            </li>
          ))}
        </ul>
      ) : (
        <Vazio>Nada lançado ainda.</Vazio>
      )}
      <button type="button" className={`${linkCls} self-start`} onClick={onVerValores}>
        Ver ou mudar em Valores
      </button>
    </Cartao>
  );
}

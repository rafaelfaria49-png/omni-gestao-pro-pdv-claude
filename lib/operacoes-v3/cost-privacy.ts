// ============================================================================
// Operações V3 — SEC-02 · Proteção server-side de custos internos, margem e
// metadados confidenciais (redação real antes de serializar ao cliente).
// ============================================================================

import type { EdicaoCompletaV3 } from "./edicao-completa-model";

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

const CAMPOS_CUSTO_ITEM = ["custoV3", "custoUnitario", "custoInterno", "custo"] as const;
const CAMPOS_CUSTO_RAIZ = ["custoTotal", "custoInterno", "lucroEstimado", "margemEstimada"] as const;

function redigirListaItens(lista: unknown): unknown {
  if (!Array.isArray(lista)) return lista;
  return lista.map((item) => {
    if (!isRecord(item)) return item;
    const copia: Record<string, unknown> = { ...item };
    for (const k of CAMPOS_CUSTO_ITEM) delete copia[k];
    return copia;
  });
}

function redigirOrcamento(orc: unknown): unknown {
  if (!isRecord(orc)) return orc;
  const out: Record<string, unknown> = { ...orc };
  if ("servicos" in out) out.servicos = redigirListaItens(out.servicos);
  if ("pecas" in out) out.pecas = redigirListaItens(out.pecas);
  for (const k of CAMPOS_CUSTO_RAIZ) delete out[k];
  return out;
}

function redigirAlteracoes(lista: unknown): unknown {
  if (!Array.isArray(lista)) return lista;
  return lista.map((alt) => {
    if (!isRecord(alt)) return alt;
    const redigeVal = (v: unknown): unknown => {
      if (Array.isArray(v)) return redigirListaItens(v);
      if (isRecord(v)) {
        const c: Record<string, unknown> = { ...v };
        for (const k of CAMPOS_CUSTO_ITEM) delete c[k];
        return c;
      }
      return v;
    };
    return {
      ...alt,
      antes: redigeVal(alt.antes),
      depois: redigeVal(alt.depois),
    };
  });
}

/**
 * Remove campos de custo interno, margem e lucro do DTO da OS quando o usuário
 * não possui `permissions.operacoes.verCustos`. Não muta o objeto de entrada.
 *
 * Também redige custos dentro de `orcamentoVersoesV3`, `documentosOSVersoesV3`,
 * `edicoesCompletasV3`, `aditivosEdicaoOSV3` e `timeline[*].metadata.alteracoes`
 * para impedir vazamento indireto por histórico ou snapshots.
 */
export function redigirCustosOSV3<T>(os: T, podeVerCustos: boolean): T {
  if (podeVerCustos || !isRecord(os)) return os;
  const out: Record<string, unknown> = { ...os };
  for (const k of CAMPOS_CUSTO_RAIZ) delete out[k];

  if ("orcamento" in out) out.orcamento = redigirOrcamento(out.orcamento);
  if ("pecas" in out) out.pecas = redigirListaItens(out.pecas);
  if ("servicosCatalogo" in out) out.servicosCatalogo = redigirListaItens(out.servicosCatalogo);

  // Snapshots de política de orçamento (`orcamento-policy-service`) carregam o orçamento integral.
  if ("orcamentoRevisaoAtual" in out) out.orcamentoRevisaoAtual = redigirOrcamento(out.orcamentoRevisaoAtual);
  if (Array.isArray(out.orcamentoHistorico)) {
    out.orcamentoHistorico = out.orcamentoHistorico.map((h) =>
      isRecord(h) ? { ...h, orcamento: redigirOrcamento(h.orcamento) } : h,
    );
  }

  if (Array.isArray(out.orcamentoVersoesV3)) {
    out.orcamentoVersoesV3 = out.orcamentoVersoesV3.map((v) =>
      isRecord(v) ? { ...v, snapshot: redigirOrcamento(v.snapshot) } : v,
    );
  }

  if (Array.isArray(out.documentosOSVersoesV3)) {
    out.documentosOSVersoesV3 = out.documentosOSVersoesV3.map((v) =>
      isRecord(v) ? { ...v, os: redigirCustosOSV3(v.os, false) } : v,
    );
  }

  for (const histKey of ["edicoesCompletasV3", "aditivosEdicaoOSV3"] as const) {
    if (Array.isArray(out[histKey])) {
      out[histKey] = (out[histKey] as unknown[]).map((reg) => {
        if (!isRecord(reg)) return reg;
        return {
          ...reg,
          antes: isRecord(reg.antes) ? redigirCustosEdicaoCompletaObjeto(reg.antes) : reg.antes,
          depois: isRecord(reg.depois) ? redigirCustosEdicaoCompletaObjeto(reg.depois) : reg.depois,
          alteracoes: redigirAlteracoes(reg.alteracoes),
        };
      });
    }
  }

  if (Array.isArray(out.timeline)) {
    out.timeline = out.timeline.map((ev) => {
      if (!isRecord(ev) || !isRecord(ev.metadata)) return ev;
      const meta: Record<string, unknown> = { ...ev.metadata };
      if ("alteracoes" in meta) meta.alteracoes = redigirAlteracoes(meta.alteracoes);
      for (const k of CAMPOS_CUSTO_RAIZ) delete meta[k];
      return { ...ev, metadata: meta };
    });
  }

  return out as T;
}

function redigirCustosEdicaoCompletaObjeto(d: Record<string, unknown>): Record<string, unknown> {
  return {
    ...d,
    servicos: redigirListaItens(d.servicos),
    pecas: redigirListaItens(d.pecas),
  };
}

/** Redige custos internos da carga do editor completo quando `!podeVerCustos`. */
export function redigirCustosEdicaoCompletaV3(d: EdicaoCompletaV3, podeVerCustos: boolean): EdicaoCompletaV3 {
  if (podeVerCustos) return d;
  return {
    ...d,
    servicos: d.servicos.map(({ custoV3: _c, ...rest }) => rest),
    pecas: d.pecas.map(({ custoUnitario: _c, ...rest }) => rest),
  };
}

/** Redige alterações de revisão quando `!podeVerCustos`. */
export function redigirPreviaEdicaoV3(
  alteracoes: Array<{ campo: string; antes: unknown; depois: unknown }>,
  podeVerCustos: boolean,
): Array<{ campo: string; antes: unknown; depois: unknown }> {
  if (podeVerCustos) return alteracoes;
  return redigirAlteracoes(alteracoes) as Array<{ campo: string; antes: unknown; depois: unknown }>;
}

/**
 * Quando um usuário SEM `verCustos` envia uma edição completa ou orçamento,
 * preserva integralmente os custos já persistidos no servidor (impede tanto
 * leitura quanto zeramento acidental ou malicioso de custos internos).
 */
export function preservarCustosPersistidosEdicaoV3(
  entrada: EdicaoCompletaV3,
  persistido: EdicaoCompletaV3,
): EdicaoCompletaV3 {
  const custosServ = new Map(persistido.servicos.map((s) => [s.id, s.custoV3]));
  const custosPeca = new Map(persistido.pecas.map((p) => [p.id, p.custoUnitario]));
  return {
    ...entrada,
    servicos: entrada.servicos.map((s) => {
      const prev = custosServ.get(s.id);
      const { custoV3: _ignored, ...rest } = s;
      return prev !== undefined ? { ...rest, custoV3: prev } : rest;
    }),
    pecas: entrada.pecas.map((p) => {
      const prev = custosPeca.get(p.id);
      const { custoUnitario: _ignored, ...rest } = p;
      return prev !== undefined ? { ...rest, custoUnitario: prev } : rest;
    }),
  };
}

/**
 * SEC-02 (C6): redige a OS contida no RESULTADO de uma action (`os`, `resultado.os`,
 * `recebimento.os`) ou a própria OS quando o resultado É a OS. Demais campos intactos.
 */
export function redigirOSDoResultadoV3<T>(r: T, podeVerCustos: boolean): T {
  if (podeVerCustos || !isRecord(r)) return r;
  const out: Record<string, unknown> = { ...r };
  let tocou = false;
  for (const k of ["os", "resultado", "recebimento"] as const) {
    const v = out[k];
    if (!isRecord(v)) continue;
    out[k] = k === "os" ? redigirCustosOSV3(v, false) : redigirOSDoResultadoV3(v, false);
    tocou = true;
  }
  return (tocou ? out : redigirCustosOSV3(r, false)) as T;
}

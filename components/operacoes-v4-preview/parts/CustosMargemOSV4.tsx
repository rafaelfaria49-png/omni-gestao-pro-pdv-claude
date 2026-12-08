/**
 * Operações V4 — "Custos e margem" da OS (VC-08 · ADR-0025).
 *
 * Lê e lança pelo endpoint comercial `/api/comercial/os/{id}/custos` (servidor é a autoridade:
 * loja, permissão, recurso `commercial.osCosts`, migration). Recurso desligado, migration ausente,
 * OS de outra loja ou sem permissão ⇒ o painel NÃO aparece (sem interface falsa). Nada aqui altera
 * orçamento, receita, recebíveis ou o payload da OS: a apropriação vive em lançamentos próprios.
 */
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { C } from "../tokens";
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers";
import { ProdutoLookupV4 } from "./ProdutoLookupV4";
import { RegularizarApropriacao } from "@/components/aparelhos/comercial/RegularizarApropriacao";
import {
  CATEGORIAS_POR_ORIGEM, CUSTO_CATEGORIA_LABEL, CUSTO_ORIGEM_LABEL, CUSTO_STATUS_LABEL,
  type AlertaApropriacao, type CustoCategoria, type CustoOrigem,
} from "@/lib/comercial/custos/contracts";
import { formatCentavos, parseCentavos } from "@/lib/comercial/custos/money";
import { SITUACAO_RECEITA_LABEL, type ComposicaoCustosOS } from "@/lib/comercial/os-custos-composicao";

type Lancamento = {
  id: string; categoria: string; origem: string; descricao: string; quantidade: number
  valorCentavos: number | null; custoStatus: string; status: string; motivoEstorno: string | null
  operador: string; createdAt: string; contaPagarTituloId: string | null
};
type Dados = {
  os: { id: string; codigo: string }
  lancamentos: Lancamento[]
  alertasApropriacao: AlertaApropriacao[]
  composicao: ComposicaoCustosOS | null
  baixaPendente: boolean
  permissoes: { lancarEstoque: boolean; definirCusto: boolean; financeiroView: boolean; financeiroEdit: boolean; verCusto: boolean }
};
type Titulo = { id: string; descricao: string; valorCentavos: number; quantidadeTotal: number | null; usadoCentavos: number; usadoQuantidade: number; numeroDocumento: string; excedenteCentavos: number };

/** Códigos que escondem o painel: o recurso não está disponível para esta OS/usuário. */
const OCULTAR = new Set(["RECURSO_DESATIVADO", "COMERCIAL_NAO_INSTALADO", "SEM_PERMISSAO", "OS_NAO_ENCONTRADA"]);

const novoOp = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().replace(/-/g, "") : `op${Date.now()}${Math.random().toString(36).slice(2, 10)}`);

const btn = { height: 30, padding: "0 12px", border: `1px solid ${C.inputBd}`, background: C.surface, color: C.body, borderRadius: 8, fontSize: 12, cursor: "pointer", flex: "none" } as const;
const field = { width: "100%", minWidth: 0, height: 32, padding: "0 10px", border: `1px solid ${C.inputBd}`, borderRadius: 8, fontSize: 12.5, color: C.body, background: C.surface } as const;
const label = { display: "flex", flexDirection: "column", gap: 4, minWidth: 0, fontSize: 10.5, fontWeight: 600, color: C.subtle } as const;

function cents(v: number | null | undefined): string {
  return v == null ? "Desconhecido" : formatCentavos(v);
}

export function CustosMargemOSV4({ storeId, osId }: { storeId: string | null | undefined; osId: string | null | undefined }) {
  const sid = (storeId ?? "").trim();
  const id = (osId ?? "").trim();
  const [dados, setDados] = useState<Dados | null>(null);
  const [oculto, setOculto] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const req = useRef(0);

  const chamar = useCallback(async (path: string, init?: RequestInit) => {
    const res = await fetch(`/api/comercial/os/${encodeURIComponent(id)}/custos${path}`, {
      ...init, credentials: "include", cache: "no-store",
      headers: { [ASSISTEC_LOJA_HEADER]: sid, "Content-Type": "application/json" },
    });
    const body = (await res.json().catch(() => null)) as (Record<string, unknown> & { ok?: boolean; code?: string; error?: string }) | null;
    return { res, body };
  }, [id, sid]);

  useEffect(() => {
    const atual = ++req.current;
    setDados(null); setErro(null); setOculto(false);
    if (!sid || !id) return;
    void chamar("").then(({ res, body }) => {
      if (req.current !== atual) return;
      if (res.ok && body?.ok) { setDados(body as unknown as Dados); return; }
      if (res.status === 401 || res.status === 404 || OCULTAR.has(String(body?.code ?? "")) || (res.status === 403 && !body?.code)) { setOculto(true); return; }
      setErro(body?.error ?? `Falha ao carregar custos da OS (HTTP ${res.status}).`);
    }).catch(() => { if (req.current === atual) setErro("Falha ao carregar custos da OS."); });
  }, [sid, id, chamar, nonce]);

  const recarregar = useCallback(() => setNonce((n) => n + 1), []);

  if (!sid || !id || oculto) return null;
  if (erro) {
    return (
      <section style={{ minWidth: 0, border: `1px solid ${C.line}`, borderRadius: 12, background: C.surface, padding: 12 }}>
        <div style={{ fontSize: 12, color: C.dangerFg }}>{erro}</div>
        <button type="button" onClick={recarregar} style={{ ...btn, marginTop: 8 }}>Tentar novamente</button>
      </section>
    );
  }
  if (!dados) return null;
  return <PainelCustos dados={dados} storeId={sid} chamar={chamar} recarregar={recarregar} />;
}

function PainelCustos({ dados, storeId, chamar, recarregar }: {
  dados: Dados
  storeId: string
  chamar: (path: string, init?: RequestInit) => Promise<{ res: Response; body: (Record<string, unknown> & { ok?: boolean; code?: string; error?: string }) | null }>
  recarregar: () => void
}) {
  const c = dados.composicao;
  const [form, setForm] = useState(false);
  const [estornando, setEstornando] = useState<string | null>(null);
  const [motivo, setMotivo] = useState("");
  const [msg, setMsg] = useState<{ tom: "erro" | "ok"; texto: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const estornar = async (lancamentoId: string) => {
    setOcupado(true); setMsg(null);
    try {
      const { res, body } = await chamar(`/${encodeURIComponent(lancamentoId)}/estorno`, { method: "POST", body: JSON.stringify({ motivo }) });
      if (!res.ok || !body?.ok) { setMsg({ tom: "erro", texto: body?.error ?? "Não foi possível estornar." }); return; }
      setEstornando(null); setMotivo("");
      setMsg({ tom: "ok", texto: typeof body.aviso === "string" ? `Custo estornado. ${body.aviso}` : "Custo estornado." });
      recarregar();
    } finally { setOcupado(false); }
  };

  const figuras: Array<{ rotulo: string; valor: string; detalhe?: string; tom?: string }> = c ? [
    { rotulo: "Receita do serviço", valor: cents(c.receita.valorCentavos), detalhe: SITUACAO_RECEITA_LABEL[c.receita.situacao] },
    { rotulo: "Custo dos materiais", valor: c.materiais.valorCentavos == null ? `≥ ${formatCentavos(c.materiais.conhecidoCentavos)}` : formatCentavos(c.materiais.valorCentavos), detalhe: c.materiais.desconhecidos ? `${c.materiais.desconhecidos} item(ns) de custo desconhecido` : dados.baixaPendente ? "Inclui peças ainda não baixadas (estimado)" : undefined },
    { rotulo: "Custo dos serviços", valor: c.servicos.valorCentavos == null ? `≥ ${formatCentavos(c.servicos.conhecidoCentavos)}` : formatCentavos(c.servicos.valorCentavos), detalhe: "Terceirizados, frete e outros" },
    { rotulo: "Custo gerencial", valor: c.gerencial.valorCentavos == null ? `≥ ${formatCentavos(c.gerencial.conhecidoCentavos)}` : formatCentavos(c.gerencial.valorCentavos), detalhe: "Mão de obra interna (sem pagamento)" },
    { rotulo: "Margem bruta", valor: c.margemBrutaCentavos == null ? "—" : formatCentavos(c.margemBrutaCentavos), detalhe: c.margemBrutaPercent == null ? (c.margemEstimadaCentavos != null ? "Ainda estimada" : "Não calculada") : `${c.margemBrutaPercent.toLocaleString("pt-BR")}% da receita`, tom: c.margemBrutaCentavos != null && c.margemBrutaCentavos < 0 ? C.dangerFg : undefined },
    { rotulo: "Margem estimada", valor: c.margemEstimadaCentavos == null ? "—" : formatCentavos(c.margemEstimadaCentavos), detalhe: c.margemEstimadaPercent == null ? (c.margemBrutaCentavos != null ? "Não se aplica" : "Não calculada") : `${c.margemEstimadaPercent.toLocaleString("pt-BR")}% da receita`, tom: c.margemEstimadaCentavos != null && c.margemEstimadaCentavos < 0 ? C.dangerFg : C.warnFg },
  ] : [];

  const podeLancar = dados.permissoes.lancarEstoque || dados.permissoes.definirCusto;

  return (
    <section aria-label="Custos e margem da OS" style={{ minWidth: 0, border: `1px solid ${C.line}`, borderRadius: 12, background: C.surface, overflow: "hidden" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", padding: "10px 14px 8px", borderBottom: `1px dashed ${C.line}` }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: C.subtle }}>Custos e margem</div>
          <div style={{ fontSize: 11.5, color: C.subtle, marginTop: 2 }}>Gerencial: não altera orçamento, cobrança nem recebimentos da OS.</div>
        </div>
        {podeLancar && !form ? <button type="button" onClick={() => { setForm(true); setMsg(null); }} style={btn}>Adicionar custo</button> : null}
      </div>

      {c ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 0 }}>
          {figuras.map((f) => (
            <div key={f.rotulo} style={{ minWidth: 0, padding: "10px 14px", borderBottom: `1px solid ${C.line}`, borderRight: `1px solid ${C.line}` }}>
              <div style={{ fontSize: 10.5, color: C.subtle, fontWeight: 600 }}>{f.rotulo}</div>
              <div style={{ fontSize: 15, fontWeight: 700, color: f.tom ?? C.ink, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.valor}</div>
              {f.detalhe ? <div style={{ fontSize: 10.5, color: C.subtle, marginTop: 2, lineHeight: 1.4 }}>{f.detalhe}</div> : null}
            </div>
          ))}
        </div>
      ) : (
        <div style={{ fontSize: 12, color: C.subtle, padding: "10px 14px" }}>Valores de custo visíveis só para gerente ou proprietário.</div>
      )}

      {c && c.avisos.length > 0 ? (
        <ul style={{ margin: 0, padding: "8px 14px 8px 28px", fontSize: 11.5, color: C.subtle, lineHeight: 1.5 }}>
          {c.avisos.map((a) => <li key={a}>{a}</li>)}
        </ul>
      ) : null}

      {msg ? <div role="status" style={{ margin: "0 14px 8px", fontSize: 12, color: msg.tom === "erro" ? C.dangerFg : C.successFg }}>{msg.texto}</div> : null}

      {form ? (
        <FormCusto dados={dados} chamar={chamar} onCancelar={() => setForm(false)} onSucesso={(texto) => { setForm(false); setMsg({ tom: "ok", texto }); recarregar(); }} />
      ) : null}

      <div style={{ padding: "6px 14px 12px", display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: C.subtle }}>Componentes</div>
        {c ? c.componentes.filter((x) => x.fonte !== "lancamento").map((x, i) => (
          <div key={`m-${i}`} style={{ display: "flex", gap: 10, alignItems: "baseline", justifyContent: "space-between", minWidth: 0, fontSize: 12 }}>
            <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>
              {x.quantidade}× {x.descricao}
              <span style={{ color: C.subtle }}> · {x.fonte === "previsto_os" ? "peça do orçamento (a baixar)" : x.fonte === "consumo_legado" ? "baixa antiga" : x.fonte === "sem_movimento_os" ? "peça sem movimento de estoque" : "baixada pela OS"} · {CUSTO_STATUS_LABEL[x.custoStatus]}</span>
            </span>
            <span style={{ flex: "none", fontWeight: 600 }}>{cents(x.valorCentavos)}</span>
          </div>
        )) : null}
        {dados.lancamentos.length === 0 && (!c || c.componentes.length === 0) ? <div style={{ fontSize: 12, color: C.subtle }}>Nenhum custo registrado nesta OS.</div> : null}
        {dados.lancamentos.map((l) => {
          const alerta = dados.alertasApropriacao?.find((a) => a.lancamentoId === l.id);
          return (
          <div key={l.id} style={{ minWidth: 0, borderTop: `1px solid ${C.line}`, paddingTop: 6 }}>
            <div style={{ display: "flex", gap: 10, alignItems: "baseline", justifyContent: "space-between", minWidth: 0, fontSize: 12 }}>
              <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", textDecoration: l.status === "estornado" ? "line-through" : undefined, color: l.status === "estornado" ? C.subtle : C.body }}>
                {l.quantidade > 1 ? `${l.quantidade}× ` : ""}{l.descricao}
                <span style={{ color: C.subtle }}> · {CUSTO_ORIGEM_LABEL[l.origem as CustoOrigem] ?? l.origem} · {CUSTO_CATEGORIA_LABEL[l.categoria as CustoCategoria] ?? l.categoria} · {l.status === "estornado" ? "Estornado" : CUSTO_STATUS_LABEL[l.custoStatus as keyof typeof CUSTO_STATUS_LABEL] ?? l.custoStatus}</span>
              </span>
              <span style={{ flex: "none", fontWeight: 600 }}>{dados.permissoes.verCusto ? cents(l.valorCentavos) : "—"}</span>
            </div>
            {l.status === "estornado" && l.motivoEstorno ? <div style={{ fontSize: 10.5, color: C.subtle }}>Motivo: {l.motivoEstorno}</div> : null}
            {alerta && <RegularizarApropriacao alerta={alerta} storeId={storeId}
              path={`/os/${encodeURIComponent(dados.os.id)}/custos/${encodeURIComponent(l.id)}/estorno`}
              permitido={dados.permissoes.definirCusto} onChanged={recarregar} />}
            {!alerta && l.status === "ativo" && podeLancar ? (
              estornando === l.id ? (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6, minWidth: 0 }}>
                  <input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Motivo do estorno (mín. 5 caracteres)" style={{ ...field, flex: "1 1 180px" }} />
                  <button type="button" disabled={ocupado || motivo.trim().length < 5} onClick={() => void estornar(l.id)} style={{ ...btn, border: `1px solid ${C.dangerBd}`, color: C.dangerFg, opacity: ocupado || motivo.trim().length < 5 ? 0.55 : 1 }}>Confirmar estorno</button>
                  <button type="button" onClick={() => { setEstornando(null); setMotivo(""); }} style={btn}>Cancelar</button>
                </div>
              ) : (
                <button type="button" onClick={() => { setEstornando(l.id); setMotivo(""); setMsg(null); }} style={{ ...btn, height: 26, marginTop: 4, fontSize: 11, color: C.dangerFg, border: `1px solid ${C.dangerBd}` }}>Estornar</button>
              )
            ) : null}
          </div>
          );
        })}
      </div>
    </section>
  );
}

function FormCusto({ dados, chamar, onCancelar, onSucesso }: {
  dados: Dados
  chamar: (path: string, init?: RequestInit) => Promise<{ res: Response; body: (Record<string, unknown> & { ok?: boolean; code?: string; error?: string }) | null }>
  onCancelar: () => void
  onSucesso: (texto: string) => void
}) {
  const p = dados.permissoes;
  const origens = useMemo(() => ([
    p.lancarEstoque ? "estoque" : null,
    p.definirCusto ? "preexistente" : null,
    p.definirCusto && p.financeiroView ? "vinculo_financeiro" : null,
    p.definirCusto && p.financeiroEdit ? "nova_compra" : null,
    p.definirCusto ? "gerencial" : null,
  ].filter(Boolean) as CustoOrigem[]), [p]);
  const [origem, setOrigem] = useState<CustoOrigem>(origens[0] ?? "estoque");
  const [categoria, setCategoria] = useState<CustoCategoria>(CATEGORIAS_POR_ORIGEM[origens[0] ?? "estoque"][0]);
  const [descricao, setDescricao] = useState("");
  const [quantidade, setQuantidade] = useState("1");
  const [valor, setValor] = useState("");
  const [estimado, setEstimado] = useState(false);
  const [justificativa, setJustificativa] = useState("");
  const [produto, setProduto] = useState<{ id: string; nome: string } | null>(null);
  const [buscandoProduto, setBuscandoProduto] = useState(false);
  const [titulos, setTitulos] = useState<Titulo[] | null>(null);
  const [tituloId, setTituloId] = useState("");
  const [quantidadeTotal, setQuantidadeTotal] = useState("");
  const [semEntrada, setSemEntrada] = useState(false);
  const [condicao, setCondicao] = useState<"a_vista" | "a_prazo">("a_vista");
  const [vencimento, setVencimento] = useState("");
  const [fornecedorNome, setFornecedorNome] = useState("");
  const [numeroDocumento, setNumeroDocumento] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  // Mesma operação até dar certo: repetir o envio (rede instável) é replay, não custo em dobro.
  const op = useRef(novoOp());

  useEffect(() => {
    if (origem !== "vinculo_financeiro" || titulos) return;
    void chamar("/origens").then(({ res, body }) => {
      if (res.ok && body?.ok) setTitulos((body.titulos as Titulo[]) ?? []);
      else { setTitulos([]); setErro(body?.error ?? "Não foi possível listar as compras registradas."); }
    });
  }, [origem, titulos, chamar]);

  const trocarOrigem = (o: CustoOrigem) => { setOrigem(o); setCategoria(CATEGORIAS_POR_ORIGEM[o][0]); setErro(null); op.current = novoOp(); };
  const titulo = titulos?.find((t) => t.id === tituloId) ?? null;

  const enviar = async () => {
    setErro(null);
    const qtd = Number(quantidade);
    const corpo: Record<string, unknown> = { operationId: op.current, origem, categoria, descricao: descricao.trim(), quantidade: Number.isInteger(qtd) ? qtd : NaN };
    if (origem === "estoque") {
      if (!produto) { setErro("Selecione o produto do estoque."); return; }
      corpo.produtoId = produto.id;
    }
    if (origem === "preexistente" || origem === "gerencial" || origem === "nova_compra") {
      const c = parseCentavos(valor);
      if (c == null) { setErro("Informe o valor (ex.: 120,50)."); return; }
      corpo.valorCentavos = c;
      corpo.custoStatus = origem !== "nova_compra" && estimado ? "estimado" : "conhecido";
    }
    if (origem === "preexistente") corpo.justificativa = justificativa.trim();
    if (origem === "vinculo_financeiro") {
      if (!titulo) { setErro("Selecione a compra registrada."); return; }
      const qt = Number(quantidadeTotal);
      corpo.origemFinanceira = { tipo: "conta_pagar", referenciaId: titulo.id, quantidadeTotal: titulo.quantidadeTotal ?? (Number.isInteger(qt) && qt > 0 ? qt : null), semEntradaEstoque: semEntrada };
      if (!corpo.descricao) corpo.descricao = titulo.descricao.slice(0, 160);
    }
    if (origem === "nova_compra") corpo.novaCompra = { condicao, vencimento, fornecedorNome: fornecedorNome.trim(), numeroDocumento: numeroDocumento.trim() };
    setEnviando(true);
    try {
      const { res, body } = await chamar("", { method: "POST", body: JSON.stringify(corpo) });
      if (!res.ok || !body?.ok) { setErro(body?.error ?? `Não foi possível lançar o custo (HTTP ${res.status}).`); return; }
      onSucesso(origem === "nova_compra" ? "Custo lançado. A obrigação ficou pendente em Contas a Pagar (pague pelo Financeiro)." : "Custo lançado na OS.");
    } finally { setEnviando(false); }
  };

  if (origens.length === 0) return null;
  const comValor = origem === "preexistente" || origem === "gerencial" || origem === "nova_compra";

  return (
    <div style={{ margin: "0 14px 10px", padding: 12, border: `1px solid ${C.primaryBd2}`, borderRadius: 10, display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 8, minWidth: 0 }}>
        <label style={label}>Origem
          <select value={origem} onChange={(e) => trocarOrigem(e.target.value as CustoOrigem)} style={field}>
            {origens.map((o) => <option key={o} value={o}>{CUSTO_ORIGEM_LABEL[o]}</option>)}
          </select>
        </label>
        <label style={label}>Categoria
          <select value={categoria} onChange={(e) => setCategoria(e.target.value as CustoCategoria)} style={field}>
            {CATEGORIAS_POR_ORIGEM[origem].map((k) => <option key={k} value={k}>{CUSTO_CATEGORIA_LABEL[k]}</option>)}
          </select>
        </label>
        <label style={label}>Quantidade
          <input inputMode="numeric" value={quantidade} onChange={(e) => setQuantidade(e.target.value.replace(/\D/g, ""))} style={field} />
        </label>
      </div>

      {origem === "estoque" ? (
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 11.5, color: C.subtle, lineHeight: 1.5 }}>Peça EXTRA, fora do orçamento. Peças do orçamento já são baixadas pela OS e não podem ser lançadas aqui. O custo vem do custo médio do estoque.</div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 6, minWidth: 0 }}>
            <span style={{ fontSize: 12.5, fontWeight: 600, color: C.ink, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{produto ? produto.nome : "Nenhum produto selecionado"}</span>
            <button type="button" onClick={() => setBuscandoProduto(true)} style={btn}>{produto ? "Trocar produto" : "Buscar produto"}</button>
          </div>
          {buscandoProduto ? <ProdutoLookupV4 onClose={() => setBuscandoProduto(false)} onSelect={(pr) => { setProduto({ id: pr.id, nome: pr.nome }); setBuscandoProduto(false); }} /> : null}
        </div>
      ) : null}

      {origem !== "estoque" ? (
        <label style={label}>Descrição
          <input value={descricao} onChange={(e) => setDescricao(e.target.value)} maxLength={160} placeholder={origem === "gerencial" ? "Ex.: troca de conector (técnico interno)" : "Ex.: tela original, frete do fornecedor"} style={field} />
        </label>
      ) : null}

      {comValor ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 8, minWidth: 0 }}>
          <label style={label}>Valor total (R$)
            <input inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="0,00" style={field} />
          </label>
          {origem !== "nova_compra" ? (
            <label style={{ ...label, flexDirection: "row", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 500, color: C.body }}>
              <input type="checkbox" checked={estimado} onChange={(e) => setEstimado(e.target.checked)} /> Valor estimado
            </label>
          ) : null}
        </div>
      ) : null}

      {origem === "preexistente" ? (
        <label style={label}>Origem do material (já pago, sem novo pagamento)
          <input value={justificativa} onChange={(e) => setJustificativa(e.target.value)} maxLength={500} placeholder="Ex.: tela comprada em 2025, antes do sistema" style={field} />
        </label>
      ) : null}

      {origem === "vinculo_financeiro" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
          <label style={label}>Compra registrada em Contas a Pagar
            <select value={tituloId} onChange={(e) => setTituloId(e.target.value)} style={field}>
              <option value="">{titulos == null ? "Carregando…" : titulos.length === 0 ? "Nenhuma compra disponível" : "Selecione"}</option>
              {(titulos ?? []).map((t) => (
                <option key={t.id} value={t.id} disabled={t.excedenteCentavos > 0}>
                  {t.descricao.slice(0, 60)} · {formatCentavos(t.valorCentavos)}{t.quantidadeTotal ? ` · ${t.quantidadeTotal - t.usadoQuantidade} de ${t.quantidadeTotal} disponíveis` : ""}
                  {t.excedenteCentavos > 0 ? ` · excedente de ${formatCentavos(t.excedenteCentavos)}` : ""}
                </option>
              ))}
            </select>
          </label>
          {titulo && titulo.quantidadeTotal == null ? (
            <label style={label}>Quantidade total comprada neste título
              <input inputMode="numeric" value={quantidadeTotal} onChange={(e) => setQuantidadeTotal(e.target.value.replace(/\D/g, ""))} style={field} />
            </label>
          ) : null}
          <label style={{ display: "flex", gap: 6, alignItems: "flex-start", fontSize: 12, color: C.body, lineHeight: 1.4, minWidth: 0 }}>
            <input type="checkbox" checked={semEntrada} onChange={(e) => setSemEntrada(e.target.checked)} style={{ marginTop: 2 }} />
            <span style={{ minWidth: 0 }}>Os itens desta compra NÃO deram entrada no estoque (se deram, use “Material do estoque”).</span>
          </label>
        </div>
      ) : null}

      {origem === "nova_compra" ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 8, minWidth: 0 }}>
          <label style={label}>Condição
            <select value={condicao} onChange={(e) => setCondicao(e.target.value as "a_vista" | "a_prazo")} style={field}>
              <option value="a_vista">À vista (vence hoje)</option>
              <option value="a_prazo">A prazo</option>
            </select>
          </label>
          {condicao === "a_prazo" ? (
            <label style={label}>Vencimento
              <input type="date" value={vencimento} onChange={(e) => setVencimento(e.target.value)} style={field} />
            </label>
          ) : null}
          <label style={label}>Fornecedor
            <input value={fornecedorNome} onChange={(e) => setFornecedorNome(e.target.value)} maxLength={120} style={field} />
          </label>
          <label style={label}>Nº do documento
            <input value={numeroDocumento} onChange={(e) => setNumeroDocumento(e.target.value)} maxLength={60} style={field} />
          </label>
          <div style={{ gridColumn: "1 / -1", fontSize: 11.5, color: C.subtle, lineHeight: 1.5 }}>Cria UMA obrigação pendente em Contas a Pagar. O dinheiro só sai quando o Financeiro pagar.</div>
        </div>
      ) : null}

      {erro ? <div role="alert" style={{ fontSize: 12, color: C.dangerFg }}>{erro}</div> : null}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
        <button type="button" onClick={onCancelar} style={btn}>Cancelar</button>
        <button type="button" disabled={enviando} onClick={() => void enviar()} style={{ ...btn, border: `1px solid ${C.primary}`, background: C.primary, color: C.white, opacity: enviando ? 0.6 : 1 }}>{enviando ? "Lançando…" : "Lançar custo"}</button>
      </div>
    </div>
  );
}

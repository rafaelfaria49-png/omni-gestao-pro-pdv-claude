/** Coberturas aditivas no JSON da OS; identidade é a linha aprovada, nunca o catálogo. */
import type { OrdemServico } from "@/types/os";
import { GARANTIA_CATALOGO_V3, garantiaCatalogoV3, gerarTermoGarantiaV3, type TermoGarantiaV3 } from "./garantia-textos";

type Obj = Record<string, unknown>;
/** Natureza do reparo para a garantia legal (CDC art. 26): durável 90 dias · não durável 30 dias. */
export type NaturezaReparoV3 = "duravel" | "nao_duravel";
export const objetoGarantiaV3 = (v: unknown): Obj => v && typeof v === "object" && !Array.isArray(v) ? v as Obj : {};
const texto = (v: unknown) => typeof v === "string" ? v.trim() : "";
const lista = (v: unknown): Obj[] => Array.isArray(v) ? v.map(objetoGarantiaV3) : [];
export interface CoberturaServicoV3 {
  linhaId: string;
  descricao: string;
  modeloId: string;
  prazoDias: number;
  termoCustom?: string;
  /** Natureza declarada/derivada na abertura (ausente em OS antigas). */
  natureza?: NaturezaReparoV3;
  origem: "servico" | "variante" | "legado" | "edicao";
  /** Marco comprovado de garantia legada, preservado numa reemissão explícita. */
  inicioOriginal?: string;
  vencimentoOriginal?: string;
}
export interface CoberturaServicoViewV3 extends CoberturaServicoV3 {
  termo: TermoGarantiaV3;
  inicio?: string;
  vencimento?: string;
  porDia?: boolean;
  situacao: "nenhuma" | "prevista" | "ativa" | "vencida" | "sem_garantia";
}
export function modeloGarantiaConhecidoV3(id: string): boolean {
  return GARANTIA_CATALOGO_V3.some((m) => m.id === id);
}
export function validarPrazoGarantiaServicoV3(modeloId: string, prazo?: number): number {
  if (!modeloGarantiaConhecidoV3(modeloId)) throw new Error("Modelo de garantia desconhecido. Confirme um modelo válido.");
  const m = garantiaCatalogoV3(modeloId);
  if (m.semCobertura) return 0;
  const n = prazo ?? m.prazoDiasPadrao;
  if (!Number.isSafeInteger(n) || n <= 0 || !Number.isFinite(new Date(Date.now() + n * 86400000).getTime())) {
    throw new Error("Prazo de garantia deve ser um inteiro positivo compatível com as datas do sistema.");
  }
  return n;
}
/**
 * Sem orçamento próprio: ausente, prévia montada só para a tela (`sintetizado`) ou casca vazia — a
 * leitura da tela troca a casca vazia pela prévia, então os dois lados precisam decidir igual.
 */
function semOrcamentoProprioV3(orc: Obj): boolean {
  return !orc.status || orc.sintetizado === true || (!lista(orc.servicos).length && !lista(orc.pecas).length && !(Number(orc.total) > 0));
}
const garantiaPrevistaEscolhida = (gp: Obj) => !!texto(gp.modelo) && !(texto(gp.modelo) === "sem_garantia" && !gp.prazoDias && !texto(gp.termo)) && texto(gp.modelo) !== "nao_definida";
/**
 * OS aberta já com o serviço e sem orçamento: valem as linhas lançadas na abertura. Linha sem modelo
 * próprio segue a garantia escolhida para a OS; 0 dias sem modelo é "não informado", nunca renúncia.
 */
function servicosLancadosGarantiaV3(p: Obj): Obj[] {
  // Garantia antiga (V2) já iniciada tem início e fim próprios: continua sendo ela que vale.
  const antiga = objetoGarantiaV3(p.garantia);
  if (antiga.ativa === true || antiga.inicioEm || antiga.fimEm) return [];
  const gp = objetoGarantiaV3(objetoGarantiaV3(p.aberturaV3).garantiaPrevista), escolhida = garantiaPrevistaEscolhida(gp);
  return lista(p.servicosCatalogo).filter((l) => texto(l.servicoId) && l.kindV3 !== "interno").map((l) => {
    // O.S. antiga, aberta sem nenhuma informação de garantia: o prazo solto da linha não vira promessa.
    const informada = !!texto(l.garantiaModeloId) || !!texto(gp.modelo) || Array.isArray(objetoGarantiaV3(p.aberturaV3).itensV3);
    const prazo = informada && typeof l.prazoGarantiaDias === "number" && l.prazoGarantiaDias > 0 ? l.prazoGarantiaDias : undefined;
    const herda = !texto(l.garantiaModeloId) && escolhida && (prazo === undefined || prazo === gp.prazoDias);
    const dias = prazo ?? (herda && typeof gp.prazoDias === "number" ? gp.prazoDias : undefined);
    return {
      id: l.servicoId, descricao: l.descricao, kindV3: l.kindV3, garantiaNaturezaV3: l.garantiaNaturezaV3,
      garantiaModeloId: herda ? gp.modelo : l.garantiaModeloId, termoGarantia: texto(l.termoGarantia) || (herda ? gp.termo : undefined),
      ...(dias !== undefined ? { prazoGarantiaDias: dias } : {}),
    };
  });
}
/** Só linhas aprovadas, visíveis ao cliente; opções não escolhidas não existem aqui. */
export function servicosAprovadosGarantiaV3(os: unknown): Obj[] {
  const p = objetoGarantiaV3(os), orc = objetoGarantiaV3(p.orcamento);
  if (semOrcamentoProprioV3(orc)) return servicosLancadosGarantiaV3(p);
  if (orc.status !== "aprovado") return [];
  return [...lista(orc.servicos), ...lista(orc.pecas).filter((l) => l.selecionadaV3 === true && typeof objetoGarantiaV3(l.varianteV3).garantiaDias === "number")].filter((l) => texto(l.id) && l.kindV3 !== "interno" && (!texto(l.grupoId) || l.selecionadaV3 === true));
}
/** Deriva padrões de snapshots estruturados. Descrição livre nunca escolhe modelo. */
export function padroesGarantiaServicosV3(os: unknown): CoberturaServicoV3[] {
  const p = objetoGarantiaV3(os), abertura = objetoGarantiaV3(p.aberturaV3), gp = objetoGarantiaV3(abertura.garantiaPrevista);
  const linhas = servicosAprovadosGarantiaV3(p);
  return linhas.map((l) => {
    const v = objetoGarantiaV3(l.varianteV3);
    const singular = linhas.length === 1;
    const prazo = typeof v.garantiaDias === "number" ? v.garantiaDias : typeof l.prazoGarantiaDias === "number" ? l.prazoGarantiaDias : singular && typeof gp.prazoDias === "number" ? gp.prazoDias : undefined;
    // 0 dias sem modelo explícito NÃO é renúncia: só a variante escolhida com 0 dias é "sem cobertura".
    // Estado inicial silencioso antigo (`sem_garantia`, 0 dias, sem termo) não é escolha: não herda.
    const gpEscolhida = garantiaPrevistaEscolhida(gp);
    const modeloId = texto(l.garantiaModeloId) || (singular && gpEscolhida ? texto(gp.modelo) : "") || (prazo === 0 && typeof v.garantiaDias === "number" ? "sem_garantia" : !prazo ? "nao_definida" : "personalizado");
    const conhecido = modeloGarantiaConhecidoV3(modeloId);
    return {
      linhaId: texto(l.id), descricao: texto(l.descricao) || texto(l.nome) || "Serviço não informado", modeloId,
      prazoDias: conhecido ? garantiaCatalogoV3(modeloId).semCobertura ? 0 : prazo ?? garantiaCatalogoV3(modeloId).prazoDiasPadrao : prazo ?? 0,
      ...(texto(l.termoGarantia) || (singular && texto(gp.termo)) ? { termoCustom: texto(l.termoGarantia) || texto(gp.termo) } : {}),
      ...(l.garantiaNaturezaV3 === "duravel" || l.garantiaNaturezaV3 === "nao_duravel" ? { natureza: l.garantiaNaturezaV3 } : {}),
      origem: typeof v.garantiaDias === "number" ? "variante" : "servico",
    };
  });
}
export function lerCoberturasGarantiaV3(os: unknown): CoberturaServicoV3[] {
  const p = objetoGarantiaV3(os), a = objetoGarantiaV3(p.aberturaV3);
  const salvas = lista(a.garantiasServicosV3) as unknown as CoberturaServicoV3[];
  const padroes = padroesGarantiaServicosV3(p);
  if (padroes.length) return padroes.map((d) => salvas.find((c) => c.linhaId === d.linhaId) ?? d);
  // Snapshot emitido ou garantia manual de OS legada sem orçamento estruturado.
  if (salvas.length && semOrcamentoProprioV3(objetoGarantiaV3(p.orcamento))) return salvas;
  return [];
}
/** O orçamento materializado cria linhas novas: a garantia já ajustada nas lançadas acompanha cada uma (mesma ordem). */
export function levarGarantiasAoOrcamentoV3<T extends object>(os: T, servicos: { id: string }[]): T {
  const p = objetoGarantiaV3(os), a = objetoGarantiaV3(p.aberturaV3), salvas = lista(a.garantiasServicosV3);
  if (!salvas.length) return os;
  const ids = new Map(lista(p.servicosCatalogo).map((l, i) => [texto(l.servicoId), servicos[i]?.id] as const));
  return { ...os, aberturaV3: { ...a, garantiasServicosV3: salvas.map((c) => ({ ...c, linhaId: ids.get(texto(c.linhaId)) ?? c.linhaId })) } };
}
export function condicaoUnicaGarantiaV3(coberturas: CoberturaServicoV3[]): CoberturaServicoV3 | null {
  const primeira = coberturas[0];
  return primeira && coberturas.every((c) => c.modeloId === primeira.modeloId && c.prazoDias === primeira.prazoDias && (c.termoCustom ?? "") === (primeira.termoCustom ?? "") && (c.inicioOriginal ?? "") === (primeira.inicioOriginal ?? "") && (c.vencimentoOriginal ?? "") === (primeira.vencimentoOriginal ?? "")) ? primeira : null;
}
export function gravarCoberturasGarantiaV3<T extends object>(os: T, coberturas: CoberturaServicoV3[]): T {
  const a = { ...objetoGarantiaV3(objetoGarantiaV3(os).aberturaV3), garantiasServicosV3: coberturas } as Obj;
  const unica = condicaoUnicaGarantiaV3(coberturas);
  if (unica) a.garantiaPrevista = { modelo: unica.modeloId, label: garantiaCatalogoV3(unica.modeloId).titulo, prazoDias: unica.prazoDias, ...(unica.termoCustom ? { termo: unica.termoCustom } : {}) };
  else delete a.garantiaPrevista;
  return { ...os, aberturaV3: a };
}
export function assinaturaGarantiasServicosV3(os: unknown): string {
  const p = objetoGarantiaV3(os);
  const coberturas = lerCoberturasGarantiaV3(p).slice().sort((a,b) => a.linhaId.localeCompare(b.linhaId));
  return JSON.stringify([coberturas, lista(p.termosGarantiaV3).length, objetoGarantiaV3(p.entregaV3).entregueEm ?? p.entregueEm ?? null,
    coberturas.length ? null : objetoGarantiaV3(p.aberturaV3).garantiaPrevista ?? p.garantia ?? null]);
}
export function termoCoberturaServicoV3(c: CoberturaServicoV3): TermoGarantiaV3 {
  if (c.modeloId === "nao_definida") return { modeloId: c.modeloId, titulo: "Garantia a definir", semCobertura: false, cobertura: [], exclusoes: [], observacao: "Modelo de garantia ainda não definido para este serviço; defina-o na garantia da OS." };
  if (!modeloGarantiaConhecidoV3(c.modeloId)) return { modeloId: c.modeloId, titulo: "Condição legada — modelo não identificado", prazoDias: c.prazoDias || undefined, semCobertura: c.modeloId !== "nao_definida" && c.prazoDias === 0, cobertura: c.termoCustom ? [c.termoCustom] : [], exclusoes: [], observacao: "Condições legadas preservadas; confirme antes de emitir." };
  return gerarTermoGarantiaV3({ modeloId: c.modeloId, prazoDias: c.prazoDias, termoCustom: c.termoCustom });
}
export function comPadroesGarantiaServicosV3(os: OrdemServico): OrdemServico {
  const coberturas = lerCoberturasGarantiaV3(os);
  return coberturas.length ? gravarCoberturasGarantiaV3(os, coberturas) : os;
}

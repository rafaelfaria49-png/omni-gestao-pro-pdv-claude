// ============================================================================
// A2-001 · F18b — Validação server-side e limites de tamanho das actions da V3
// ----------------------------------------------------------------------------
// As Server Actions são endpoints públicos: o navegador (ou qualquer cliente) pode mandar
// qualquer forma e tamanho, e tudo vai para o JSONB da OS. Os limites abaixo ficam bem
// acima do uso real das telas (os `maxLength` da UI continuam valendo) e só barram
// entrada absurda ou malformada — nenhuma regra comercial nova. Recusa = `Error` simples,
// com mensagem operacional (legível pelo contrato de `resultado-acao.ts`).
// ============================================================================

import { z } from "zod";

export const LIMITES_ENTRADA_V3 = {
  textoCurto: 200,
  textoLongo: 4000,
  senha: 128,
  itensChecklist: 100,
  acessorios: 50,
  linhasOrcamento: 150,
  gruposOrcamento: 50,
  valorMaximo: 10_000_000,
  quantidadeMaxima: 100_000,
  /** Teto do JSON inteiro recebido por uma action de edição (≈ 256 KB). */
  bytesEntrada: 256 * 1024,
} as const;

const L = LIMITES_ENTRADA_V3;
const textoCurto = z.string().max(L.textoCurto);
const textoLongo = z.string().max(L.textoLongo);
/** Número, quando vier número: finito e dentro do teto (forma/sinal seguem as regras de cada action). */
const valor = z.unknown().refine((v) => typeof v !== "number" || (Number.isFinite(v) && Math.abs(v) <= L.valorMaximo), { message: "too_big" });
const quantidade = z.unknown().refine((v) => typeof v !== "number" || (Number.isFinite(v) && Math.abs(v) <= L.quantidadeMaxima), { message: "too_big" });

export const checklistEntradaSchemaV3 = z
  .array(z.object({ id: z.union([z.string(), z.number()]), label: z.union([textoCurto, z.number()]), estado: z.unknown() }).passthrough())
  .max(L.itensChecklist);

/** Lista única da entrada: só os itens que mudaram (id → estado). */
export const entradaUnicaSchemaV3 = z
  .record(textoCurto, z.enum(["ok", "ruim", "nao_testado"]))
  .refine((m) => Object.keys(m).length <= L.itensChecklist, { message: "too_big" });

export const senhaAcessoriosSchemaV3 = z
  .object({ senha: z.string().max(L.senha).nullish(), senhaTipo: z.unknown(), acessorios: z.array(textoCurto).max(L.acessorios).nullish() })
  .passthrough();

export const diagnosticoSchemaV3 = z
  .object({ inicial: textoLongo.nullish(), final: textoLongo.nullish(), causa: textoLongo.nullish(), solucao: textoLongo.nullish() })
  .passthrough();

// Descrição/nome de linha: teto de texto LONGO e nulo aceito — linhas legadas ou vindas do catálogo
// (sem `maxLength` no editor) não podem travar o salvamento de um orçamento já existente.
const linhaOrcamento = z
  .object({
    descricao: textoLongo.nullish(),
    nome: textoLongo.nullish(),
    valor: valor.optional(),
    valorUnitario: valor.optional(),
    quantidade: quantidade.optional(),
    desconto: valor.optional(),
  })
  .passthrough();

export const salvarOrcamentoSchemaV3 = z
  .object({
    servicos: z.array(linhaOrcamento).max(L.linhasOrcamento).nullish(),
    pecas: z.array(linhaOrcamento).max(L.linhasOrcamento).nullish(),
    desconto: valor.optional(),
    observacao: textoLongo.nullish(),
    gruposV3: z.array(z.object({}).passthrough()).max(L.gruposOrcamento).optional(),
  })
  .passthrough();

export const tecnicoSchemaV3 = z.object({ id: textoCurto.nullish(), nome: textoCurto.nullish() }).passthrough().nullable();

export const checklistTecnicoSchemaV3 = z
  .array(z.object({ id: z.unknown(), label: z.unknown(), ok: z.unknown() }).passthrough())
  .max(L.itensChecklist);

/** Valida a entrada da action; falha = `Error` simples com o que corrigir. */
export function exigirEntradaValidaV3<T>(schema: z.ZodType<T>, entrada: unknown, rotulo: string): T {
  let bytes = 0;
  try {
    bytes = JSON.stringify(entrada ?? null).length;
  } catch {
    throw new Error(`Dados de ${rotulo} inválidos.`);
  }
  if (bytes > L.bytesEntrada) throw new Error(`Dados de ${rotulo} grandes demais. Reduza o conteúdo e tente de novo.`);
  const r = schema.safeParse(entrada);
  if (!r.success) {
    const problema = r.error.issues[0];
    const campo = problema?.path?.length ? ` (${problema.path.join(".")})` : "";
    const tipo = problema?.code === "too_big" || problema?.message === "too_big" ? "acima do limite" : "inválido";
    throw new Error(`Dados de ${rotulo} com campo ${tipo}${campo}.`);
  }
  return r.data;
}
